-- גם מ-Google לאפליקציה: היומן הראשי של מי שחיבר מופיע בלו״ז האישי. מפקדים רואים רק "תפוס" ושעות.
alter table app.calendar_links add column reads boolean not null default false, add column pulled_at timestamptz, add column pull_hash text;
create table app.google_events (
  profile_id uuid not null references app.calendar_links,
  n int not null,
  title text not null, day date not null, from_time time, to_time time, busy boolean not null default true,
  primary key (profile_id, n)
);
create index on app.google_events (profile_id, day);
alter table app.google_events enable row level security;

-- פתיחה הדרגתית: כשיש רשימה, רק מי שבה רואה את החיבור. בלי רשימה כולם.
create function app.calendar_open(p app.profiles) returns boolean language sql stable security definer set search_path = app, pg_temp as
$$ select app.calendar_ready() and coalesce((select value::jsonb ? p.id::text from app.private where key = 'calendar_people'), true) $$;
create or replace function app.calendar_meta(p app.profiles) returns jsonb language sql stable security definer set search_path = app, pg_temp as
$$ select jsonb_build_object('ready', app.calendar_open(p), 'state', coalesce((select state from app.calendar_links where profile_id = p.id), 'none'), 'reads', coalesce((select reads from app.calendar_links where profile_id = p.id), false)) $$;

drop function public.calendar_link(uuid,text,text);
create function public.calendar_link(p_profile uuid, p_token text, p_calendar text, p_reads boolean default false) returns void language plpgsql security definer set search_path = app, pg_temp as $$
begin
  if exists (select 1 from app.calendar_links where profile_id = p_profile and calendar_id is distinct from p_calendar) then delete from app.calendar_events where profile_id = p_profile; end if;
  delete from app.google_events where profile_id = p_profile;
  insert into app.calendar_links (profile_id, state, token, calendar_id, reads) values (p_profile, 'on', p_token, p_calendar, p_reads)
    on conflict (profile_id) do update set state = 'on', token = p_token, calendar_id = p_calendar, reads = p_reads, pulled_at = null, pull_hash = null, tries = 0, retry_at = null, changed_at = now();
end $$;

-- p_busy: כל האירועים מ-Google לתקופה, או ריק כשלא נקרא
alter function public.calendar_done(uuid,text,jsonb,text[],text) rename to calendar_done_old;
alter function public.calendar_done_old(uuid,text,jsonb,text[],text) set schema app;
create function public.calendar_done(p_profile uuid, p_calendar text, p_put jsonb, p_del text[], p_result text, p_busy jsonb default null) returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare l app.calendar_links; h text := md5(p_busy::text);
begin
  perform app.calendar_done_old(p_profile, p_calendar, p_put, p_del, p_result);
  select * into l from app.calendar_links where profile_id = p_profile for update;
  if l.state <> 'on' then
    delete from app.google_events where profile_id = p_profile; update app.calendar_links set reads = false, pulled_at = null, pull_hash = null where profile_id = p_profile;
  elsif l.calendar_id = p_calendar and l.reads and jsonb_typeof(p_busy) = 'array' then
    if h is distinct from l.pull_hash then
      delete from app.google_events where profile_id = p_profile;
      insert into app.google_events select p_profile, o, left(coalesce(x->>'title',''), 200), (x->>'day')::date, (x->>'from')::time, (x->>'to')::time, coalesce((x->>'busy')::boolean, true) from jsonb_array_elements(p_busy) with ordinality a(x, o);
    end if;
    update app.calendar_links set pulled_at = now(), pull_hash = h where profile_id = p_profile;
  end if;
end $$;

do $$ declare r text[]; s text; begin
  foreach r slice 1 in array array[
    ['public.calendar_start()', 'if not app.calendar_ready() then', 'if not app.calendar_open(p) then'],
    ['public.calendar_off()', 'begin
', 'begin
  delete from app.google_events where profile_id = p.id;
'],
    ['public.calendar_work(text,boolean,uuid)', '''del'', d.del) w', '''del'', d.del, ''pull'', l.state = ''on'' and l.reads and (p_profile is not null or l.pulled_at is null or l.pulled_at < now() - interval ''9 minutes'')) w'],
    ['public.calendar_work(text,boolean,uuid)', 'or d.del <> ''[]'') order by l.changed_at', 'or d.del <> ''[]'' or (l.reads and (p_profile is not null or l.pulled_at is null or l.pulled_at < now() - interval ''9 minutes''))) order by coalesce(l.pulled_at, l.changed_at)'],
    ['public.list_events(date,date)', '''edit'', e.created_by = p.id or app.leads_person(p, x)) order by e.day, e.from_time nulls first, e.title), ''[]'')', '''edit'', e.created_by = p.id or app.leads_person(p, x)) order by e.day, e.from_time nulls first, e.title), ''[]'')
    || (select coalesce(jsonb_agg(jsonb_build_object(''id'', ''g'' || g.n || '':'' || x.id, ''who'', x.id, ''name'', x.full_name, ''kind'', ''google'', ''title'', case when x.id = p.id then coalesce(nullif(g.title, ''''), ''בלי שם'') else ''תפוס'' end,
        ''day'', g.day, ''from'', to_char(g.from_time,''HH24:MI''), ''to'', to_char(g.to_time,''HH24:MI''), ''place'', '''', ''note'', '''', ''version'', 0, ''by'', null, ''edit'', false) order by g.day, g.from_time nulls first, g.n), ''[]'')
      from app.google_events g join app.profiles x on x.id = g.profile_id where g.day between p_from and p_to and (x.id = p.id or (g.busy and x.active and app.leads_person(p, x))))']] loop
    s := pg_get_functiondef(r[1]::regprocedure);
    if array_length(string_to_array(s, r[2]), 1) <> 2 then raise exception 'לא נמצא פעם אחת ב-%: %', r[1], r[2]; end if;
    execute replace(s, r[2], r[3]);
  end loop;
end $$;

revoke all on function app.calendar_open(app.profiles), app.calendar_done_old(uuid,text,jsonb,text[],text), public.calendar_link(uuid,text,text,boolean), public.calendar_done(uuid,text,jsonb,text[],text,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.calendar_link(uuid,text,text,boolean), public.calendar_done(uuid,text,jsonb,text[],text,jsonb) to service_role;
