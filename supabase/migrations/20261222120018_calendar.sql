-- חיבור אישי ל-Google Calendar. ליומן יוצאים רק שם ושעה, ומידע רגיש לא יוצא.
-- המסד מחשב מה צריך להיות ביומן של כל אחד ומה השתנה, והפונקציה calendar מעבירה ל-Google.

create table app.calendar_links (
  profile_id uuid primary key references app.profiles,
  -- skip: דילג, on: מחובר, lost: Google ביטלה את ההרשאה, drop: ממתין למחיקת היומן, off: נותק
  state text not null check (state in ('skip','on','lost','drop','off')),
  token text, calendar_id text,
  tries int not null default 0, retry_at timestamptz, changed_at timestamptz not null default now(),
  check (state not in ('on','drop') or (token is not null and calendar_id is not null))
);
create table app.calendar_events (
  profile_id uuid not null references app.calendar_links,
  id text not null, hash text not null,
  primary key (profile_id, id)
);
create table app.calendar_starts (state text primary key, profile_id uuid not null references app.profiles, expires_at timestamptz not null);
create index on app.calendar_starts (profile_id);
alter table app.calendar_links enable row level security;
alter table app.calendar_events enable row level security;
alter table app.calendar_starts enable row level security;

create function app.calendar_ready() returns boolean language sql stable security definer set search_path = app, pg_temp as
$$ select exists (select 1 from app.private where key = 'calendar_ready' and value = 'true') $$;

create function app.calendar_meta(p app.profiles) returns jsonb language sql stable security definer set search_path = app, pg_temp as
$$ select jsonb_build_object('ready', app.calendar_ready(), 'state', coalesce((select state from app.calendar_links where profile_id = p.id), 'none')) $$;
select app.extend('public.sync_pull(bigint,text)', '''inbox'', app.inbox(p)', '''calendar'', app.calendar_meta(p), ');

create function app.calendar_at(d date, t text, len interval) returns jsonb language sql immutable set search_path = app, pg_temp as $$
  select case when coalesce(t,'') ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    then jsonb_build_object('start', jsonb_build_object('dateTime', to_char(d + t::time, 'YYYY-MM-DD"T"HH24:MI:SS'), 'timeZone', 'Asia/Jerusalem'),
      'end', jsonb_build_object('dateTime', to_char(d + t::time + len, 'YYYY-MM-DD"T"HH24:MI:SS'), 'timeZone', 'Asia/Jerusalem'))
    else jsonb_build_object('start', jsonb_build_object('date', d), 'end', jsonb_build_object('date', d + 1)) end $$;

-- כל מה שצריך להיות ביומן של אדם. מזהה האירוע קבוע, ולכן שליחה חוזרת לא יוצרת כפילות.
create function app.calendar_want(p app.profiles) returns table (id text, event jsonb) language sql stable security definer set search_path = app, pg_temp as $$
  select md5('r:' || r.id || ':' || p.id), app.calendar_at(r.due_date, r.data->>'due_time', interval '30 minutes') || jsonb_build_object('summary', 'משימה: ' || r.title)
    from app.records r where app.task_open(r) and p.id = any(r.assignees) and r.due_date >= app.today() - 30 and not r.sensitive
  union all
  select md5('r:' || r.id || ':' || p.id), app.calendar_at(r.on_date, r.data->>'time', interval '1 hour') || jsonb_build_object('summary', 'פגישה: ' || r.title)
    from app.records r where r.kind = 'meeting' and r.deleted_at is null and r.status <> 'cancelled' and r.on_date >= app.today() - 30 and not r.sensitive
      and (p.id = any(r.assignees) or p.id = any(r.shared_with) or r.created_by = p.id)
  union all
  select md5('m:' || m.id || ':' || p.id), app.calendar_at(date '2026-12-20' + m.dow, to_char(m.at, 'HH24:MI'), interval '30 minutes') || jsonb_build_object('summary', m.title, 'recurrence', jsonb_build_array('RRULE:FREQ=WEEKLY'))
    from app.musters m where m.active and (p.role in ('soldier','team_lead') or p.id = any(m.takers)) $$;

create function public.calendar_start() returns text language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); s text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  if not app.calendar_ready() then perform app.fail('INVALID','החיבור ליומן עוד לא הופעל.'); end if;
  delete from app.calendar_starts where profile_id = p.id or expires_at < now();
  insert into app.calendar_starts values (s, p.id, now() + interval '15 minutes');
  return s;
end $$;

create function public.calendar_skip() returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me();
begin insert into app.calendar_links (profile_id, state) values (p.id, 'skip') on conflict do nothing; end $$;

-- ניתוק: היומן נמחק מהחשבון של Google בסיבוב הקרוב
create function public.calendar_off() returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me();
begin
  update app.calendar_links set state = case when state = 'on' then 'drop' else 'off' end, tries = 0, retry_at = null, changed_at = now(),
    token = case when state = 'on' then token end where profile_id = p.id and state in ('on','lost');
end $$;

-- ───────────── צד השרת בלבד (service_role) ─────────────

create function public.calendar_claim(p_state text) returns jsonb language plpgsql security definer set search_path = app, pg_temp as $$
declare s app.calendar_starts; p app.profiles;
begin
  delete from app.calendar_starts where state = p_state returning * into s;
  if s.state is null or s.expires_at < now() then return null; end if;
  select * into p from app.profiles where id = s.profile_id; perform app.check_account(p);
  return jsonb_build_object('profile', p.id, 'calendar', (select calendar_id from app.calendar_links where profile_id = p.id));
end $$;

create function public.calendar_link(p_profile uuid, p_token text, p_calendar text) returns void language plpgsql security definer set search_path = app, pg_temp as $$
begin
  if exists (select 1 from app.calendar_links where profile_id = p_profile and calendar_id is distinct from p_calendar) then delete from app.calendar_events where profile_id = p_profile; end if;
  insert into app.calendar_links (profile_id, state, token, calendar_id) values (p_profile, 'on', p_token, p_calendar)
    on conflict (profile_id) do update set state = 'on', token = p_token, calendar_id = p_calendar, tries = 0, retry_at = null, changed_at = now();
end $$;

-- p_profile: סנכרון של אדם אחד, מיד אחרי חיבור. בלעדיו צריך את מפתח התזמון.
create function public.calendar_work(p_key text, p_ready boolean, p_profile uuid default null) returns jsonb language plpgsql security definer set search_path = app, pg_temp as $$
begin
  if p_profile is null then
    if not exists (select 1 from app.private where key = 'cron_key' and value = p_key) then perform app.fail('DENIED','מפתח שגוי'); end if;
    insert into app.private values ('calendar_ready', p_ready::text) on conflict (key) do update set value = excluded.value where app.private.value <> excluded.value;
  end if;
  if not p_ready then return '[]'; end if;
  -- מי שהגישה שלו נגמרה מאבד גם את היומן
  update app.calendar_links l set state = 'drop', tries = 0, retry_at = null, changed_at = now() from app.profiles p
    where p.id = l.profile_id and l.state = 'on' and (not p.active or p.access_until < app.today());
  return (select coalesce(jsonb_agg(w), '[]') from (
    select jsonb_build_object('profile', l.profile_id, 'token', l.token, 'calendar', l.calendar_id, 'drop', l.state = 'drop', 'put', d.put, 'del', d.del) w
    from app.calendar_links l join app.profiles p on p.id = l.profile_id
      cross join lateral (select
        (select coalesce(jsonb_agg(x), '[]') from (select jsonb_build_object('id', w.id, 'event', w.event, 'hash', md5(w.event::text), 'old', e.id is not null) x
          from app.calendar_want(p) w left join app.calendar_events e on e.profile_id = p.id and e.id = w.id where e.hash is distinct from md5(w.event::text) limit 60) a) put,
        (select coalesce(jsonb_agg(e.id), '[]') from (select e.id from app.calendar_events e where e.profile_id = p.id and not exists (select 1 from app.calendar_want(p) w where w.id = e.id) limit 60) e) del) d
    where l.state in ('on','drop') and (p_profile is null or l.profile_id = p_profile) and (l.retry_at is null or l.retry_at <= now())
      and (l.state = 'drop' or d.put <> '[]' or d.del <> '[]') order by l.changed_at limit 25) q);
end $$;

-- p_result: ok, retry (תקלה זמנית), lost (Google ביטלה את ההרשאה), gone (היומן נמחק)
create function public.calendar_done(p_profile uuid, p_calendar text, p_put jsonb, p_del text[], p_result text) returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare l app.calendar_links;
begin
  select * into l from app.calendar_links where profile_id = p_profile for update;
  -- בינתיים חובר יומן אחר
  if l.calendar_id is distinct from p_calendar then return; end if;
  insert into app.calendar_events select p_profile, x->>'id', x->>'hash' from jsonb_array_elements(p_put) x on conflict (profile_id, id) do update set hash = excluded.hash;
  delete from app.calendar_events where profile_id = p_profile and id = any(p_del);
  if p_result = 'retry' then
    update app.calendar_links set tries = tries + 1, retry_at = now() + least(power(2, tries) * interval '5 minutes', interval '12 hours') where profile_id = p_profile;
  elsif p_result = 'ok' then update app.calendar_links set tries = 0, retry_at = null where profile_id = p_profile;
  elsif p_result = 'lost' and l.state = 'on' then
    update app.calendar_links set state = 'lost', token = null, changed_at = now() where profile_id = p_profile;
    insert into app.notices (key, profile_id, title, body, url) values ('callost:' || gen_random_uuid(), p_profile, 'החיבור ל-Google Calendar התנתק', 'כדי שהיומן ימשיך להתעדכן, חבר אותו שוב', 'more');
  elsif p_result in ('gone','lost') then
    delete from app.calendar_events where profile_id = p_profile;
    update app.calendar_links set state = 'off', token = null, calendar_id = null, changed_at = now() where profile_id = p_profile;
  end if;
end $$;

revoke all on function app.calendar_ready(), app.calendar_meta(app.profiles), app.calendar_at(date,text,interval), app.calendar_want(app.profiles), public.calendar_start(), public.calendar_skip(), public.calendar_off(),
  public.calendar_claim(text), public.calendar_link(uuid,text,text), public.calendar_work(text,boolean,uuid), public.calendar_done(uuid,text,jsonb,text[],text) from public, anon, authenticated;
grant execute on function public.calendar_start(), public.calendar_skip(), public.calendar_off() to authenticated;
grant execute on function public.calendar_claim(text), public.calendar_link(uuid,text,text), public.calendar_work(text,boolean,uuid), public.calendar_done(uuid,text,jsonb,text[],text) to service_role;
