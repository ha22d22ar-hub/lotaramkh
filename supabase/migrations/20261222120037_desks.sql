-- 1. מי שנבחר רואה את כל ספירות הצל״ם וממלא. 2. חיילים שולחים הודעה למפקד הצוות שלהם או למנהלים.
-- 3. החתמות נפרדות לצוות: רק מי שנבחר ומנהלים מחתימים, במכשיר שלהם, ומאשרים החזרה. מי נבחר נשמר רק במסד.
insert into app.settings (key, value) values ('tzelem_people', '[]'), ('sign_desks', '{}') on conflict (key) do nothing;
alter table app.signouts add column by_id uuid references app.profiles;
create index on app.signouts (by_id);

create function app.in_setting(p app.profiles, k text) returns boolean language sql stable security definer set search_path = app, pg_temp as
$$ select exists (select 1 from app.settings where key = k and value ? p.id::text) $$;
create function app.is_desk(t uuid) returns boolean language sql stable security definer set search_path = app, pg_temp as
$$ select coalesce((select value ? t::text from app.settings where key = 'sign_desks'), false) $$;
create or replace function app.signout_boss(p app.profiles, t uuid) returns boolean language sql stable security definer set search_path = app, pg_temp as $$
  select coalesce(p.role = 'manager' or case when app.is_desk(t) then p.role <> 'reservist' and (select value->t::text ? p.id::text from app.settings where key = 'sign_desks')
    else p.role = 'team_lead' and app.mine(p, t) end, false) $$;

create or replace function app.signout_tell(p_team uuid, p_but uuid, p_title text, p_body text) returns void language sql security definer set search_path = app, pg_temp as $$
  insert into app.notices (key, profile_id, title, body, url)
  select 'signout:' || gen_random_uuid(), x.id, p_title, left(p_body, 300), case when app.is_desk(p_team) and app.signout_boss(x, p_team) then 'desk?t=' || p_team else 'signouts' end
  from app.profiles x, (select value->'report_to' r from app.settings where key = 'signouts') s
  where x.active and x.id <> p_but and ((x.role <> 'manager' and app.signout_boss(x, p_team)) or s.r ? x.id::text
    or (x.role = 'manager' and not exists (select 1 from app.profiles y where y.active and s.r ? y.id::text))) $$;

create or replace function app.signout_counts(p app.profiles) returns jsonb language sql stable security definer set search_path = app, pg_temp as $$
  select jsonb_build_object('mine', count(*) filter (where s.holder = p.id and i.state <> 'back'), 'confirm', count(*) filter (where ask and not app.is_desk(s.team_id)))
    || case when bool_or(ask and app.is_desk(s.team_id)) then jsonb_build_object('desk', count(*) filter (where ask and app.is_desk(s.team_id))) else '{}' end
  from app.signout_items i join app.signouts s on s.id = i.signout_id
    cross join lateral (select i.state = 'asked' and app.signout_boss(p, s.team_id) and (s.holder <> p.id or p.role = 'manager') ask) a $$;

-- רושם חתימה. p: מי שפעל, h: על מי הציוד.
create function app.do_sign(p app.profiles, h app.profiles, p_id uuid, p_team uuid, p_items jsonb, p_note text, p_signature text) returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare o app.signouts; tname text; x jsonb; k int := 0; txt text; note text := left(btrim(coalesce(p_note,'')), 500);
begin
  -- שליחה חוזרת אחרי ניתוק לא יוצרת חתימה כפולה
  select * into o from app.signouts where id = p_id;
  if o.id is not null then if o.holder = h.id and coalesce(o.by_id, o.holder) = p.id then return; end if; perform app.fail('CONFLICT','החתימה כבר קיימת. פתח חתימה חדשה.'); end if;
  select name into tname from app.teams where id = p_team and active;
  if tname is null then perform app.fail('INVALID','בחר לאיזו מחלקה הציוד שייך.'); end if;
  if jsonb_typeof(p_items) is distinct from 'array' then perform app.fail('INVALID','הוסף לפחות פריט אחד.'); end if;
  if jsonb_array_length(p_items) not between 1 and 30 then perform app.fail('INVALID','אפשר לחתום על 1 עד 30 פריטים בכל פעם.'); end if;
  if coalesce(p_signature,'') !~ '^[ML0-9 ]+$' or length(p_signature) not between 20 and 20000 then perform app.fail('INVALID','חסרה חתימה. חתום עם האצבע במסגרת.'); end if;
  insert into app.signouts (id, holder, team_id, signature, note, by_id) values (p_id, h.id, p_team, p_signature, note, nullif(p.id, h.id));
  for x in select value from jsonb_array_elements(p_items) loop
    k := k + 1;
    if length(btrim(coalesce(x->>'title',''))) not between 2 and 100 then perform app.fail('INVALID','כתוב את שם הציוד בכל שורה.'); end if;
    if coalesce(x->>'qty','') !~ '^[1-9][0-9]{0,3}$' then perform app.fail('INVALID','הכמות צריכה להיות מספר שלם, 1 או יותר.'); end if;
    insert into app.signout_items (signout_id, n, title, qty, serial) values (p_id, k, btrim(x->>'title'), (x->>'qty')::int, left(btrim(coalesce(x->>'serial','')), 60));
  end loop;
  txt := app.signout_text(array(select id from app.signout_items where signout_id = p_id));
  perform app.write_audit('create', 'signouts', p_id::text, h.full_name, null, jsonb_build_object('signed', txt, 'team_id', p_team, 'note', note));
  perform app.signout_tell(p_team, p.id, h.full_name || ': חתימה על ציוד של ' || tname, concat_ws('. ', txt, nullif(note, '')));
  -- מי שהוחתם במכשיר של אחר תמיד יודע על זה
  if h.id <> p.id then insert into app.notices (key, profile_id, title, body, url) values ('signout:' || gen_random_uuid(), h.id, 'חתמת על ציוד של ' || tname, left(txt || '. החתים: ' || p.full_name || '. לא חתמת? פנה למנהל המחלקה.', 300), 'signouts'); end if;
end $$;

create or replace function public.sign_equipment(p_id uuid, p_team uuid, p_items jsonb, p_note text, p_signature text) returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me();
begin
  if p.role = 'reservist' then perform app.fail('DENIED','החתימה על ציוד פתוחה לאנשי המחלקה.'); end if;
  if app.is_desk(p_team) then perform app.fail('INVALID','לציוד של הצוות הזה יש החתמות נפרדות. פנה לאחראים בצוות.'); end if;
  perform app.do_sign(p, p, p_id, p_team, p_items, p_note, p_signature);
end $$;

create function public.desk_sign(p_id uuid, p_team uuid, p_holder uuid, p_items jsonb, p_note text, p_signature text) returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); h app.profiles;
begin
  if not app.is_desk(p_team) or not app.signout_boss(p, p_team) then perform app.fail('DENIED','אין לך הרשאה להחתמות של הצוות הזה.'); end if;
  select * into h from app.profiles where id = p_holder and active and coalesce(access_until >= app.today(), true);
  if h.id is null then perform app.fail('INVALID','בחר מי לוקח את הציוד.'); end if;
  perform app.do_sign(p, h, p_id, p_team, p_items, p_note, p_signature);
end $$;

create function public.list_desk(p_team uuid) returns jsonb language plpgsql stable security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me();
begin
  if not app.is_desk(p_team) or not app.signout_boss(p, p_team) then perform app.fail('DENIED','אין לך הרשאה להחתמות של הצוות הזה.'); end if;
  return jsonb_build_object('people', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', full_name) order by full_name), '[]') from app.profiles where active and coalesce(access_until >= app.today(), true)),
    'signouts', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'holder', s.holder, 'name', h.full_name, 'by', b.full_name, 'team_id', s.team_id, 'team', t.name, 'signature', s.signature, 'note', s.note, 'signed_at', s.signed_at,
        'confirm', s.holder <> p.id or p.role = 'manager',
        'items', (select jsonb_agg(jsonb_build_object('id', i.id, 'title', i.title, 'qty', i.qty, 'serial', i.serial, 'state', i.state, 'back_by', y.full_name, 'back_at', i.back_at) order by i.n) from app.signout_items i left join app.profiles y on y.id = i.back_by where i.signout_id = s.id)) order by s.signed_at desc), '[]')
      from (select s.*, exists (select 1 from app.signout_items i where i.signout_id = s.id and i.state <> 'back') live from app.signouts s where s.team_id = p_team order by live desc, s.signed_at desc limit 300) s
        join app.profiles h on h.id = s.holder join app.teams t on t.id = s.team_id left join app.profiles b on b.id = s.by_id));
end $$;

do $$ declare r text[]; s text; begin
  foreach r slice 1 in array array[
    ['public.list_signouts()', 'from app.teams t where t.active)', 'from app.teams t where t.active and not app.is_desk(t.id))'],
    ['public.list_signouts()', 'r.status <> ''retired'' and app.can_read(p, r)', 'r.status <> ''retired'' and not app.is_desk(r.team_id) and app.can_read(p, r)'],
    ['public.list_signouts()', 'where s.holder = p.id or app.signout_boss(p, s.team_id)) a', 'where (s.holder = p.id or app.signout_boss(p, s.team_id)) and not app.is_desk(s.team_id)) a'],
    ['public.list_signouts()', 'where s.holder = p.id or app.signout_boss(p, s.team_id) or (p.role', 'where s.holder = p.id or (app.signout_boss(p, s.team_id) and not app.is_desk(s.team_id)) or (p.role'],
    ['app.can_read(app.profiles,app.records)', '    when r.sensitive and not app.has(p,''sensitive'') then false', '    when r.sensitive and not app.has(p,''sensitive'') then false
    when r.kind = ''report'' and r.data->>''report_type'' = ''tzelem'' and app.in_setting(p, ''tzelem_people'') then true'],
    -- אנשי המחלקה רואים מי המנהלים, כדי שיהיה למי לשלוח
    ['app.people(app.profiles)', '     or x.id in (select id from seen)', '     or (p.role <> ''reservist'' and x.role = ''manager'' and x.active)
     or x.id in (select id from seen)'],
    ['app.own_message(app.profiles,uuid)', '(p.role <> ''team_lead'' or m.created_by <> p.id)', '(p.role not in (''team_lead'',''soldier'') or m.created_by <> p.id)'],
    ['app.popups(app.profiles)', '''sound'', case', '''cmd'', s.role <> ''soldier'', ''sound'', case'],
    ['public.list_messages(timestamptz)', '''from'', s.full_name,', '''from'', s.full_name, ''cmd'', s.role <> ''soldier'','],
    ['public.list_messages(timestamptz)', 'select y.*, p.role = ''manager'' or (p.role = ''team_lead'' and y.created_by = p.id) own', 'select y.*, p.role = ''manager'' or (p.role in (''team_lead'',''soldier'') and y.created_by = p.id) own'],
    ['public.list_messages(timestamptz)', 'and (p.role = ''manager'' or (p.role = ''team_lead'' and y.created_by = p.id) or exists', 'and (p.role = ''manager'' or (p.role in (''team_lead'',''soldier'') and y.created_by = p.id) or exists'],
    ['public.send_message(uuid,text,boolean,uuid[],uuid[])', 'if p.role not in (''manager'',''team_lead'') then perform app.fail(''DENIED'',''רק מנהלים ומפקדי צוותים יכולים לשלוח הודעות.'')', 'if p.role not in (''manager'',''team_lead'',''soldier'') then perform app.fail(''DENIED'',''אין לך הרשאה לשלוח הודעות.'')'],
    ['public.send_message(uuid,text,boolean,uuid[],uuid[])', '  if not boss and (', '  if p.role = ''soldier'' then
    if coalesce(p_all, false) or cardinality(p_teams) > 0 or exists (select 1 from unnest(p_people) i where not exists (select 1 from app.profiles x where x.id = i and ((x.role = ''team_lead'' and app.mine(x, p.team_id)) or (x.role = ''manager'' and not x.owner)))) then
      perform app.fail(''DENIED'',''אפשר לשלוח רק למפקד הצוות שלך או למנהלי המחלקה.'');
    end if;
  elsif not boss and ('],
    ['public.save_setting(text,int,jsonb)', '  update app.settings set value', '  if (p_key = ''tzelem_people'' and jsonb_typeof(p_value) is distinct from ''array'') or (p_key = ''sign_desks'' and (jsonb_typeof(p_value) is distinct from ''object'' or exists (select 1 from jsonb_each(p_value) e where jsonb_typeof(e.value) <> ''array'')))
    or (p_key in (''tzelem_people'',''sign_desks'') and length(p_value::text) > 10000) then perform app.fail(''INVALID'',''הרשימה לא תקינה.''); end if;
  update app.settings set value']] loop
    s := pg_get_functiondef(r[1]::regprocedure);
    if array_length(string_to_array(s, r[2]), 1) <> 2 then raise exception 'לא נמצא פעם אחת ב-%: %', r[1], r[2]; end if;
    execute replace(s, r[2], r[3]);
  end loop;
end $$;

revoke all on function app.in_setting(app.profiles,text), app.is_desk(uuid), app.do_sign(app.profiles,app.profiles,uuid,uuid,jsonb,text,text), public.desk_sign(uuid,uuid,uuid,jsonb,text,text), public.list_desk(uuid) from public, anon, authenticated;
grant execute on function public.desk_sign(uuid,uuid,uuid,jsonb,text,text), public.list_desk(uuid) to authenticated;
