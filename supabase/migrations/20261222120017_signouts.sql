-- חתימה על ציוד: חייל חותם בטלפון, והודעה נשלחת למפקדי המחלקה שהציוד שייך לה ולאחראי שנבחר בהגדרות.

create table app.signouts (
  id uuid primary key,
  holder uuid not null references app.profiles,
  team_id uuid not null references app.teams,
  signature text not null check (length(signature) between 20 and 20000 and signature ~ '^[ML0-9 ]+$'),
  note text not null default '',
  signed_at timestamptz not null default now()
);
-- out: אצל החותם, asked: החותם דיווח שהחזיר, back: מפקד אישר שקיבל
create table app.signout_items (
  id uuid primary key default gen_random_uuid(),
  signout_id uuid not null references app.signouts,
  n int not null,
  title text not null,
  qty int not null check (qty between 1 and 9999),
  serial text not null default '',
  state text not null default 'out' check (state in ('out','asked','back')),
  back_by uuid references app.profiles,
  back_at timestamptz
);
create index on app.signouts (holder);
create index on app.signouts (team_id);
create index on app.signout_items (signout_id);
create index on app.signout_items (back_by);
alter table app.signouts enable row level security;
alter table app.signout_items enable row level security;
create trigger no_delete before delete on app.signouts for each row execute function app.forbid();
create trigger no_change before update on app.signouts for each row execute function app.forbid();
create trigger no_delete before delete on app.signout_items for each row execute function app.forbid();

-- רשימה ריקה: ההודעה נשלחת לכל המנהלים
insert into app.settings (key, value) values ('signouts', '{"report_to":[]}');

create function app.signout_boss(p app.profiles, t uuid) returns boolean language sql immutable security definer set search_path = app, pg_temp as
$$ select p.role = 'manager' or (p.role = 'team_lead' and app.mine(p, t)) $$;

create function app.signout_tell(p_team uuid, p_but uuid, p_title text, p_body text) returns void language sql security definer set search_path = app, pg_temp as $$
  insert into app.notices (key, profile_id, title, body, url)
  select 'signout:' || gen_random_uuid(), x.id, p_title, left(p_body, 300), 'signouts'
  from app.profiles x, (select value->'report_to' r from app.settings where key = 'signouts') s
  where x.active and x.id <> p_but and ((x.role = 'team_lead' and app.mine(x, p_team)) or s.r ? x.id::text
    or (x.role = 'manager' and not exists (select 1 from app.profiles y where y.active and s.r ? y.id::text))) $$;

create function app.signout_text(p_ids uuid[]) returns text language sql stable security definer set search_path = app, pg_temp as $$
  select string_agg(title || case when qty > 1 then ' ×' || qty else '' end || case when serial <> '' then ' (' || serial || ')' else '' end, ', ' order by signout_id, n) from app.signout_items where id = any(p_ids) $$;

create function app.signout_counts(p app.profiles) returns jsonb language sql stable security definer set search_path = app, pg_temp as $$
  select jsonb_build_object('mine', count(*) filter (where s.holder = p.id and i.state <> 'back'),
    'confirm', count(*) filter (where i.state = 'asked' and app.signout_boss(p, s.team_id) and (s.holder <> p.id or p.role = 'manager')))
  from app.signout_items i join app.signouts s on s.id = i.signout_id $$;
select app.extend('public.sync_pull(bigint,text)', '''inbox'', app.inbox(p)', '''signouts'', app.signout_counts(p), ');

create function public.list_signouts() returns jsonb language plpgsql stable security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me();
begin
  if p.role = 'reservist' then perform app.fail('DENIED','החתימה על ציוד פתוחה לאנשי המחלקה.'); end if;
  return jsonb_build_object(
    'teams', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'leads', (select coalesce(jsonb_agg(x.full_name order by x.full_name), '[]') from app.profiles x where x.active and x.role = 'team_lead' and app.mine(x, t.id))) order by t.name), '[]') from app.teams t where t.active),
    'known', (select coalesce(jsonb_agg(k order by k->>'title'), '[]') from (
        select distinct on (title, serial) jsonb_build_object('title', title, 'serial', serial, 'team_id', team_id) k from (
          select r.title, coalesce(r.data->>'sku','') serial, r.team_id, 0 o from app.records r where r.kind = 'inventory' and r.deleted_at is null and r.status <> 'retired' and app.can_read(p, r)
          union all select i.title, '', s.team_id, 1 from app.signout_items i join app.signouts s on s.id = i.signout_id where s.holder = p.id or app.signout_boss(p, s.team_id)) a
        order by title, serial, o limit 500) z),
    'signouts', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'holder', s.holder, 'name', h.full_name, 'team_id', s.team_id, 'team', t.name, 'signature', s.signature, 'note', s.note, 'signed_at', s.signed_at,
        'confirm', app.signout_boss(p, s.team_id) and (s.holder <> p.id or p.role = 'manager'),
        'items', (select jsonb_agg(jsonb_build_object('id', i.id, 'title', i.title, 'qty', i.qty, 'serial', i.serial, 'state', i.state, 'back_by', b.full_name, 'back_at', i.back_at) order by i.n) from app.signout_items i left join app.profiles b on b.id = i.back_by where i.signout_id = s.id)) order by s.signed_at desc), '[]')
      from (select s.*, exists (select 1 from app.signout_items i where i.signout_id = s.id and i.state <> 'back') live from app.signouts s join app.profiles h on h.id = s.holder
          where s.holder = p.id or app.signout_boss(p, s.team_id) or (p.role = 'team_lead' and app.mine(p, h.team_id)) order by live desc, s.signed_at desc limit 300) s
        join app.profiles h on h.id = s.holder join app.teams t on t.id = s.team_id));
end $$;

create function public.sign_equipment(p_id uuid, p_team uuid, p_items jsonb, p_note text, p_signature text) returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); o app.signouts; tname text; x jsonb; k int := 0; txt text;
begin
  if p.role = 'reservist' then perform app.fail('DENIED','החתימה על ציוד פתוחה לאנשי המחלקה.'); end if;
  -- שליחה חוזרת אחרי ניתוק לא יוצרת חתימה כפולה
  select * into o from app.signouts where id = p_id;
  if o.id is not null then if o.holder = p.id then return; end if; perform app.fail('CONFLICT','החתימה כבר קיימת. פתח חתימה חדשה.'); end if;
  select name into tname from app.teams where id = p_team and active;
  if tname is null then perform app.fail('INVALID','בחר לאיזו מחלקה הציוד שייך.'); end if;
  if jsonb_typeof(p_items) is distinct from 'array' then perform app.fail('INVALID','הוסף לפחות פריט אחד.'); end if;
  if jsonb_array_length(p_items) not between 1 and 30 then perform app.fail('INVALID','אפשר לחתום על 1 עד 30 פריטים בכל פעם.'); end if;
  if coalesce(p_signature,'') !~ '^[ML0-9 ]+$' or length(p_signature) not between 20 and 20000 then perform app.fail('INVALID','חסרה חתימה. חתום עם האצבע במסגרת.'); end if;
  insert into app.signouts (id, holder, team_id, signature, note) values (p_id, p.id, p_team, p_signature, left(btrim(coalesce(p_note,'')), 500));
  for x in select value from jsonb_array_elements(p_items) loop
    k := k + 1;
    if length(btrim(coalesce(x->>'title',''))) not between 2 and 100 then perform app.fail('INVALID','כתוב את שם הציוד בכל שורה.'); end if;
    if coalesce(x->>'qty','') !~ '^[1-9][0-9]{0,3}$' then perform app.fail('INVALID','הכמות צריכה להיות מספר שלם, 1 או יותר.'); end if;
    insert into app.signout_items (signout_id, n, title, qty, serial) values (p_id, k, btrim(x->>'title'), (x->>'qty')::int, left(btrim(coalesce(x->>'serial','')), 60));
  end loop;
  txt := app.signout_text(array(select id from app.signout_items where signout_id = p_id));
  perform app.write_audit('create', 'signouts', p_id::text, p.full_name, null, jsonb_build_object('signed', txt, 'team_id', p_team, 'note', left(btrim(coalesce(p_note,'')), 500)));
  perform app.signout_tell(p_team, p.id, p.full_name || ': חתימה על ציוד של ' || tname, concat_ws('. ', txt, nullif(btrim(coalesce(p_note,'')), '')));
end $$;

-- p_ok: null כשהחותם מדווח שהחזיר. true או false כשמפקד מאשר שקיבל או שלא קיבל.
create function public.return_equipment(p_signout uuid, p_items uuid[], p_ok boolean) returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); s app.signouts; who text; tname text; txt text; n int;
begin
  select * into s from app.signouts where id = p_signout;
  if s.id is null or not (s.holder = p.id or app.signout_boss(p, s.team_id)) then perform app.fail('DENIED','אין לך הרשאה לחתימה הזו.'); end if;
  if p_ok is null and s.holder <> p.id then perform app.fail('DENIED','רק מי שחתם יכול לדווח שהחזיר.'); end if;
  if p_ok is not null and not (app.signout_boss(p, s.team_id) and (s.holder <> p.id or p.role = 'manager')) then perform app.fail('DENIED','מפקד אחר או מנהל צריך לאשר שהציוד הוחזר.'); end if;
  perform 1 from app.signout_items where signout_id = s.id order by id for update;
  select count(*) into n from app.signout_items where signout_id = s.id and id = any(p_items)
    and case when p_ok is null then state = 'out' when p_ok then state in ('out','asked') else state = 'asked' end;
  if n = 0 or n <> (select count(distinct i) from unnest(p_items) i) then perform app.fail('CONFLICT','המצב של הציוד השתנה בינתיים. הרשימה עודכנה, בדוק ונסה שוב.'); end if;
  update app.signout_items set state = case when p_ok is null then 'asked' when p_ok then 'back' else 'out' end,
    back_by = case when p_ok then p.id end, back_at = case when p_ok then now() end where id = any(p_items);
  select full_name into who from app.profiles where id = s.holder; select name into tname from app.teams where id = s.team_id; txt := app.signout_text(p_items);
  perform app.write_audit('update', 'signouts', s.id::text, who, jsonb_build_object('signed', txt, 'sign_state', case when p_ok is null then 'out' when p_ok then 'out' else 'asked' end),
    jsonb_build_object('signed', txt, 'sign_state', case when p_ok is null then 'asked' when p_ok then 'back' else 'out' end));
  if p_ok is null then perform app.signout_tell(s.team_id, p.id, who || ': החזרת ציוד של ' || tname, txt || '. צריך לאשר שהציוד התקבל');
  else
    if p_ok then perform app.signout_tell(s.team_id, p.id, 'ציוד הוחזר: ' || who, txt || '. אישר קבלה: ' || p.full_name); end if;
    insert into app.notices (key, profile_id, title, body, url)
    select 'signout:' || gen_random_uuid(), s.holder, case when p_ok then 'ההחזרה אושרה' else 'ההחזרה לא אושרה' end, left(txt || case when p_ok then '. הציוד כבר לא חתום עליך' else '. הציוד עדיין חתום עליך. דבר עם ' || p.full_name end, 300), 'signouts'
    where s.holder <> p.id and not (p_ok and exists (select 1 from app.profiles h, app.settings g where h.id = s.holder and g.key = 'signouts' and (app.mine(h, s.team_id) and h.role = 'team_lead' or g.value->'report_to' ? h.id::text)));
  end if;
end $$;

revoke all on function app.signout_boss(app.profiles,uuid), app.signout_tell(uuid,uuid,text,text), app.signout_text(uuid[]), app.signout_counts(app.profiles), public.list_signouts(), public.sign_equipment(uuid,uuid,jsonb,text,text), public.return_equipment(uuid,uuid[],boolean) from public, anon, authenticated;
grant execute on function public.list_signouts(), public.sign_equipment(uuid,uuid,jsonb,text,text), public.return_equipment(uuid,uuid[],boolean) to authenticated;
