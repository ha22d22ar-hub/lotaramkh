-- 1. לו״ז אישי: כל אחד רואה וממלא את שלו. מפקד מוסיף לאנשי הצוות שלו, ומנהל לכולם.
-- 2. סטטוס סיווגים: רק מנהלים ומי שנבחר בהגדרות. מי נבחר נשמר רק במסד.
insert into app.settings (key, value) values ('clearance_people', '[]') on conflict (key) do nothing;

create table app.events (
  id uuid primary key,
  profile_id uuid not null references app.profiles,
  kind text not null check (kind in ('meeting','task','other')),
  title text not null check (length(title) between 1 and 200),
  day date not null,
  from_time time,
  to_time time,
  place text not null default '',
  note text not null default '',
  version int not null default 1,
  created_by uuid not null references app.profiles,
  deleted_at timestamptz,
  check (to_time is null or (from_time is not null and to_time > from_time))
);
create index on app.events (profile_id, day);
create index on app.events (created_by);
alter table app.events enable row level security;
create trigger no_delete before delete on app.events for each row execute function app.forbid();

create table app.clearances (
  profile_id uuid primary key references app.profiles,
  state text not null check (state in ('none','process','ok','denied')),
  level text not null default '',
  until date,
  note text not null default '',
  version int not null default 1,
  updated_at timestamptz not null default now()
);
alter table app.clearances enable row level security;
create trigger no_delete before delete on app.clearances for each row execute function app.forbid();

create function app.leads_person(p app.profiles, x app.profiles) returns boolean language sql stable security definer set search_path = app, pg_temp as
$$ select coalesce(p.role = 'manager' or (p.role = 'team_lead' and app.mine(p, x.team_id)), false) $$;

create function public.list_events(p_from date, p_to date) returns jsonb language plpgsql stable security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me();
begin
  if p_from is null or p_to is null or p_to - p_from not between 0 and 62 then perform app.fail('INVALID','טווח התאריכים לא תקין.'); end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'who', x.id, 'name', x.full_name, 'kind', e.kind, 'title', e.title, 'day', e.day, 'from', to_char(e.from_time,'HH24:MI'), 'to', to_char(e.to_time,'HH24:MI'),
      'place', e.place, 'note', e.note, 'version', e.version, 'by', case when e.created_by <> x.id then c.full_name end, 'edit', e.created_by = p.id or app.leads_person(p, x)) order by e.day, e.from_time nulls first, e.title), '[]')
    from app.events e join app.profiles x on x.id = e.profile_id join app.profiles c on c.id = e.created_by
    where e.deleted_at is null and e.day between p_from and p_to and (x.id = p.id or (x.active and app.leads_person(p, x))));
end $$;

-- p_base 0: אירוע חדש. p_event ריק: ביטול האירוע.
create function public.save_event(p_id uuid, p_base int, p_event jsonb) returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); e app.events; n app.events; x app.profiles; tm text := '^([01][0-9]|2[0-3]):[0-5][0-9]$'; act text; was jsonb; now_ jsonb;
begin
  select * into e from app.events where id = p_id for update;
  if p_base = 0 and e.id is not null then if e.created_by = p.id then return; end if; perform app.fail('CONFLICT','האירוע כבר קיים.'); end if; -- שליחה חוזרת אחרי ניתוק
  if p_base <> 0 and (e.id is null or e.deleted_at is not null) then perform app.fail('GONE','האירוע כבר בוטל.'); end if;
  if e.id is null and p_event is null then perform app.fail('INVALID','חסרים פרטי האירוע.'); end if;
  select * into x from app.profiles where id::text = coalesce(e.profile_id::text, p_event->>'who') and active;
  if x.id is null or not (case when e.id is null then x.id = p.id else e.created_by = p.id and x.id = p.id end or app.leads_person(p, x)) then
    perform app.fail('DENIED', case when e.id is null then 'אפשר להוסיף רק ללו״ז שלך או של אנשים בצוותים שלך.' else 'רק מי שהוסיף את האירוע, מפקד או מנהל יכולים לשנות אותו.' end); end if;
  if e.id is not null and e.version <> p_base then perform app.fail('CONFLICT','מישהו שינה את האירוע בינתיים. הלו״ז עודכן, בדוק ונסה שוב.'); end if;
  if e.id is not null then was := jsonb_build_object('ev_title', e.title, 'ev_day', e.day, 'ev_time', concat_ws('-', to_char(e.from_time,'HH24:MI'), to_char(e.to_time,'HH24:MI')), 'ev_place', e.place, 'note', e.note); end if;
  if p_event is null then
    update app.events set deleted_at = now(), version = version + 1 where id = p_id; n := e; act := 'delete';
  else
    if length(btrim(coalesce(p_event->>'title',''))) not between 1 and 200 then perform app.fail('INVALID','כתוב מה האירוע.'); end if;
    if coalesce(p_event->>'kind','') not in ('meeting','task','other') then perform app.fail('INVALID','בחר סוג אירוע.'); end if;
    if coalesce(p_event->>'day','') !~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}$' then perform app.fail('INVALID','בחר תאריך.'); end if;
    if coalesce(p_event->>'from','') !~ ('^$|' || tm) or coalesce(p_event->>'to','') !~ ('^$|' || tm) then perform app.fail('INVALID','השעה לא תקינה.'); end if;
    if coalesce(p_event->>'to','') <> '' and coalesce(p_event->>'from','') >= p_event->>'to' then perform app.fail('INVALID','שעת הסיום צריכה להיות אחרי שעת ההתחלה.'); end if;
    if coalesce(p_event->>'to','') <> '' and coalesce(p_event->>'from','') = '' then perform app.fail('INVALID','חסרה שעת התחלה.'); end if;
    n.kind := p_event->>'kind'; n.title := btrim(p_event->>'title'); n.from_time := nullif(p_event->>'from','')::time; n.to_time := nullif(p_event->>'to','')::time;
    begin n.day := (p_event->>'day')::date; exception when others then perform app.fail('INVALID','התאריך לא תקין.'); end;
    n.place := left(btrim(coalesce(p_event->>'place','')), 200); n.note := left(btrim(coalesce(p_event->>'note','')), 1000);
    if e.id is null then insert into app.events (id, profile_id, kind, title, day, from_time, to_time, place, note, created_by) values (p_id, x.id, n.kind, n.title, n.day, n.from_time, n.to_time, n.place, n.note, p.id); act := 'create';
    else update app.events set kind = n.kind, title = n.title, day = n.day, from_time = n.from_time, to_time = n.to_time, place = n.place, note = n.note, version = version + 1 where id = p_id; act := 'update'; end if;
    now_ := jsonb_build_object('ev_title', n.title, 'ev_day', n.day, 'ev_time', concat_ws('-', to_char(n.from_time,'HH24:MI'), to_char(n.to_time,'HH24:MI')), 'ev_place', n.place, 'note', n.note);
  end if;
  perform app.write_audit(act, 'events', p_id::text, x.full_name, was, now_);
  if x.id <> p.id then insert into app.notices (key, profile_id, title, body, url) values ('event:' || gen_random_uuid(), x.id,
    case act when 'create' then 'אירוע חדש בלו״ז שלך' when 'update' then 'אירוע בלו״ז שלך השתנה' else 'אירוע בלו״ז שלך בוטל' end,
    left(concat_ws(', ', n.title, to_char(n.day,'DD.MM.YYYY'), to_char(n.from_time,'HH24:MI'), nullif(n.place,'')) || '. ' || p.full_name, 300), 'schedule?d=' || n.day); end if;
end $$;

create function app.sees_clearance(p app.profiles) returns boolean language sql stable security definer set search_path = app, pg_temp as
$$ select p.role = 'manager' or (p.role <> 'reservist' and app.in_setting(p, 'clearance_people')) $$;
create function public.list_clearances() returns jsonb language plpgsql stable security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me();
begin
  if not app.sees_clearance(p) then perform app.fail('DENIED','אין לך הרשאה לראות סיווגים.'); end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.full_name, 'team', t.name, 'state', c.state, 'level', coalesce(c.level,''), 'until', c.until, 'note', coalesce(c.note,''), 'version', coalesce(c.version,0)) order by t.name nulls last, x.full_name), '[]')
    from app.profiles x left join app.teams t on t.id = x.team_id left join app.clearances c on c.profile_id = x.id where x.active and x.role <> 'manager');
end $$;
create function public.save_clearance(p_id uuid, p_base int, p_row jsonb) returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); x app.profiles; c app.clearances; d date; lv text := left(btrim(coalesce(p_row->>'level','')), 60); nt text := left(btrim(coalesce(p_row->>'note','')), 500);
begin
  if not app.sees_clearance(p) then perform app.fail('DENIED','אין לך הרשאה לעדכן סיווגים.'); end if;
  select * into x from app.profiles where id = p_id and active and role <> 'manager' for update;
  if x.id is null then perform app.fail('GONE','המשתמש לא נמצא.'); end if;
  if coalesce(p_row->>'state','') not in ('none','process','ok','denied') then perform app.fail('INVALID','בחר סטטוס.'); end if;
  if coalesce(p_row->>'until','') <> '' then
    if p_row->>'until' !~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}$' then perform app.fail('INVALID','התאריך לא תקין.'); end if;
    begin d := (p_row->>'until')::date; exception when others then perform app.fail('INVALID','התאריך לא תקין.'); end;
  end if;
  select * into c from app.clearances where profile_id = p_id;
  if coalesce(c.version, 0) <> p_base then perform app.fail('CONFLICT','מישהו עדכן את הסיווג בינתיים. הרשימה עודכנה, בדוק ונסה שוב.'); end if;
  insert into app.clearances (profile_id, state, level, until, note) values (p_id, p_row->>'state', lv, d, nt)
    on conflict (profile_id) do update set state = excluded.state, level = excluded.level, until = excluded.until, note = excluded.note, version = app.clearances.version + 1, updated_at = now();
  perform app.write_audit(case when c.profile_id is null then 'create' else 'update' end, 'clearances', p_id::text, x.full_name,
    case when c.profile_id is not null then jsonb_build_object('clear_state', c.state, 'clear_level', c.level, 'clear_until', c.until, 'note', c.note) end, jsonb_build_object('clear_state', p_row->>'state', 'clear_level', lv, 'clear_until', d, 'note', nt));
end $$;

select app.extend('public.save_setting(text,int,jsonb)', '  update app.settings set value', '  if p_key = ''clearance_people'' then
    if p.role <> ''manager'' then perform app.fail(''DENIED'',''רק מנהל בוחר מי רואה סיווגים.''); end if;
    if jsonb_typeof(p_value) is distinct from ''array'' or length(p_value::text) > 10000 then perform app.fail(''INVALID'',''הרשימה לא תקינה.''); end if;
  end if;
');

revoke all on function app.leads_person(app.profiles,app.profiles), app.sees_clearance(app.profiles), public.list_events(date,date), public.save_event(uuid,int,jsonb), public.list_clearances(), public.save_clearance(uuid,int,jsonb) from public, anon, authenticated;
grant execute on function public.list_events(date,date), public.save_event(uuid,int,jsonb), public.list_clearances(), public.save_clearance(uuid,int,jsonb) to authenticated;
