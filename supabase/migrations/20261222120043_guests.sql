-- 1. החתמת חיילים שלא מהמחלקה על ציוד של צוות: מספר אישי, שם וטלפון נשמרים בנפרד ומוצגים רק למחתימים.
-- 2. סנכרון יומן מיידי אחרי שינוי בלו״ז.
insert into app.settings (key, value) values ('guest_desks', '{}') on conflict (key) do nothing;
alter table app.signouts alter column holder drop not null;
create table app.signout_guests (
  signout_id uuid primary key references app.signouts,
  num text not null check (num ~ '^[0-9]{5,9}$'), first text not null, last text not null, phone text not null
);
alter table app.signout_guests enable row level security;
create trigger no_delete before delete on app.signout_guests for each row execute function app.forbid();
create trigger no_change before update on app.signout_guests for each row execute function app.forbid();

-- מנהלים, מפקד הצוות ומי שנבחר בהגדרות
create function app.guest_boss(p app.profiles, t uuid) returns boolean language sql stable security definer set search_path = app, pg_temp as $$
  select coalesce((select value ? t::text from app.settings where key = 'guest_desks') and p.role <> 'reservist'
    and (p.role = 'manager' or (p.role = 'team_lead' and app.mine(p, t)) or (select value->t::text ? p.id::text from app.settings where key = 'guest_desks')), false) $$;

-- מפקד הצוות והאחראים שנבחרו תמיד מקבלים, ומהמנהלים מי שנבחר לקבל דיווח על חתימות
create function app.guest_tell(p_team uuid, p_but uuid, p_title text, p_body text) returns void language sql security definer set search_path = app, pg_temp as $$
  insert into app.notices (key, profile_id, title, body, url)
  select 'signout:' || gen_random_uuid(), x.id, p_title, left(p_body, 300), 'guests?t=' || p_team
  from app.profiles x, (select value->'report_to' r from app.settings where key = 'signouts') s
  where x.active and x.id <> p_but and app.guest_boss(x, p_team) and (x.role <> 'manager' or s.r ? x.id::text
    or not exists (select 1 from app.profiles y where y.active and s.r ? y.id::text)) $$;

create function public.guest_sign(p_id uuid, p_team uuid, p_guest jsonb, p_items jsonb, p_note text, p_signature text) returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); h app.profiles; g app.signout_guests; tel text := app.norm_phone(p_guest->>'phone');
begin
  if not app.guest_boss(p, p_team) then perform app.fail('DENIED','אין לך הרשאה להחתמות האלה.'); end if;
  g.num := btrim(coalesce(p_guest->>'num','')); g.first := btrim(coalesce(p_guest->>'first','')); g.last := btrim(coalesce(p_guest->>'last',''));
  if g.num !~ '^[0-9]{5,9}$' then perform app.fail('INVALID','המספר האישי צריך להיות 5 עד 9 ספרות.'); end if;
  if length(g.first) not between 2 and 40 then perform app.fail('INVALID','כתוב שם פרטי.'); end if;
  if length(g.last) not between 2 and 40 then perform app.fail('INVALID','כתוב שם משפחה.'); end if;
  if coalesce(tel,'') !~ '^\+[0-9]{10,14}$' or (tel like '+972%' and tel !~ '^\+9725[0-9]{8}$') then perform app.fail('INVALID','מספר הטלפון לא תקין.'); end if;
  if exists (select 1 from app.signouts where id = p_id) then
    if exists (select 1 from app.signouts s join app.signout_guests x on x.signout_id = s.id where s.id = p_id and s.by_id = p.id and x.num = g.num) then return; end if;
    perform app.fail('CONFLICT','החתימה כבר קיימת. פתח חתימה חדשה.');
  end if;
  h.full_name := g.first || ' ' || g.last;
  perform app.do_sign(p, h, p_id, p_team, p_items, p_note, p_signature);
  insert into app.signout_guests values (p_id, g.num, g.first, g.last, tel);
end $$;

create function public.list_guests(p_team uuid) returns jsonb language plpgsql stable security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me();
begin
  if not app.guest_boss(p, p_team) then perform app.fail('DENIED','אין לך הרשאה להחתמות האלה.'); end if;
  return jsonb_build_object('people', '[]'::jsonb,
    'taken', (select coalesce(jsonb_object_agg(title, n), '{}') from (select i.title, sum(i.qty) n from app.signout_items i join app.signouts s on s.id = i.signout_id where s.team_id = p_team and i.state <> 'back' group by i.title) z),
    'signouts', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'holder', null, 'name', g.first || ' ' || g.last, 'guest', jsonb_build_object('num', g.num, 'first', g.first, 'last', g.last, 'phone', g.phone), 'by', b.full_name,
        'team_id', s.team_id, 'team', t.name, 'signature', s.signature, 'note', s.note, 'signed_at', s.signed_at, 'confirm', true,
        'items', (select jsonb_agg(jsonb_build_object('id', i.id, 'title', i.title, 'qty', i.qty, 'serial', i.serial, 'state', i.state, 'back_by', y.full_name, 'back_at', i.back_at) order by i.n) from app.signout_items i left join app.profiles y on y.id = i.back_by where i.signout_id = s.id)) order by s.signed_at desc), '[]')
      from (select s.*, exists (select 1 from app.signout_items i where i.signout_id = s.id and i.state <> 'back') live from app.signouts s where s.team_id = p_team and s.holder is null order by live desc, s.signed_at desc limit 300) s
        join app.signout_guests g on g.signout_id = s.id join app.teams t on t.id = s.team_id left join app.profiles b on b.id = s.by_id));
end $$;

create function public.guest_return(p_signout uuid, p_items uuid[]) returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); s app.signouts; who text; txt text; n int;
begin
  select * into s from app.signouts where id = p_signout and holder is null;
  if s.id is null or not app.guest_boss(p, s.team_id) then perform app.fail('DENIED','אין לך הרשאה לחתימה הזו.'); end if;
  perform 1 from app.signout_items where signout_id = s.id order by id for update;
  select count(*) into n from app.signout_items where signout_id = s.id and id = any(p_items) and state <> 'back';
  if n = 0 or n <> (select count(distinct i) from unnest(p_items) i) then perform app.fail('CONFLICT','המצב של הציוד השתנה בינתיים. הרשימה עודכנה, בדוק ונסה שוב.'); end if;
  update app.signout_items set state = 'back', back_by = p.id, back_at = now() where id = any(p_items);
  select first || ' ' || last into who from app.signout_guests where signout_id = s.id; txt := app.signout_text(p_items);
  perform app.write_audit('update', 'signouts', s.id::text, who, jsonb_build_object('signed', txt, 'sign_state', 'out'), jsonb_build_object('signed', txt, 'sign_state', 'back'));
  perform app.guest_tell(s.team_id, p.id, 'ציוד הוחזר: ' || who, txt || '. אישר קבלה: ' || p.full_name);
end $$;

-- מחזיר את מי לסנכרן עכשיו, או ריק כשלא מחובר או כשסונכרן ממש עכשיו
alter table app.calendar_links add column asked_at timestamptz;
create function public.calendar_now(p_who uuid default null) returns uuid language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); x app.profiles; r uuid;
begin
  select * into x from app.profiles where id = coalesce(p_who, p.id) and active;
  if x.id is null or not (x.id = p.id or app.leads_person(p, x)) then return null; end if;
  update app.calendar_links set asked_at = now() where profile_id = x.id and state = 'on' and (p_who is not null or asked_at is null or asked_at < now() - interval '20 seconds') returning profile_id into r;
  return r;
end $$;

do $$ declare r text[]; s text; begin
  foreach r slice 1 in array array[
    ['app.do_sign(app.profiles,app.profiles,uuid,uuid,jsonb,text,text)', '  perform app.signout_tell(p_team, p.id, h.full_name || '': חתימה על ציוד של '' || tname, concat_ws(''. '', txt, nullif(note, '''')));',
      '  if h.id is null then perform app.guest_tell(p_team, p.id, h.full_name || '' (לא מהמחלקה): חתימה על ציוד של '' || tname, concat_ws(''. '', txt, nullif(note, ''''), ''החתים: '' || p.full_name)); return; end if;
  perform app.signout_tell(p_team, p.id, h.full_name || '': חתימה על ציוד של '' || tname, concat_ws(''. '', txt, nullif(note, '''')));'],
    ['app.do_sign(app.profiles,app.profiles,uuid,uuid,jsonb,text,text)', 'nullif(p.id, h.id))', 'case when h.id is distinct from p.id then p.id end)'],
    ['public.return_equipment(uuid,uuid[],boolean)', 'if s.id is null or not (', 'if s.id is null or s.holder is null or not ('],
    ['public.save_setting(text,int,jsonb)', '(p_key = ''sign_desks'' and (', '(p_key in (''sign_desks'',''guest_desks'') and ('],
    ['public.save_setting(text,int,jsonb)', '(p_key in (''tzelem_people'',''sign_desks'') and length', '(p_key in (''tzelem_people'',''sign_desks'',''guest_desks'') and length']] loop
    s := pg_get_functiondef(r[1]::regprocedure);
    if array_length(string_to_array(s, r[2]), 1) <> 2 then raise exception 'לא נמצא פעם אחת ב-%: %', r[1], r[2]; end if;
    execute replace(s, r[2], r[3]);
  end loop;
end $$;

revoke all on function app.guest_boss(app.profiles,uuid), app.guest_tell(uuid,uuid,text,text), public.guest_sign(uuid,uuid,jsonb,jsonb,text,text), public.list_guests(uuid), public.guest_return(uuid,uuid[]), public.calendar_now(uuid) from public, anon, authenticated;
grant execute on function public.guest_sign(uuid,uuid,jsonb,jsonb,text,text), public.list_guests(uuid), public.guest_return(uuid,uuid[]), public.calendar_now(uuid) to authenticated;
