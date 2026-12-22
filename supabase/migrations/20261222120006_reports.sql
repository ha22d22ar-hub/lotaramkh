-- דוחות: תזכורות לטלפון, סיכום שבועי מחלקתי ושליחתו. הפונקציה jobs קוראת ל-claim_jobs כל כמה דקות.

create table app.private (key text primary key, value text not null);
insert into app.private values ('cron_key', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''));

create table app.push_subs (
  endpoint text primary key,
  profile_id uuid not null references app.profiles,
  session_id uuid not null references app.sessions,
  sub jsonb not null,
  created_at timestamptz not null default now()
);
create table app.week_sends (
  record_id uuid primary key references app.records,
  claimed_at timestamptz,
  tries int not null default 0,
  error text
);
alter table app.private enable row level security;
alter table app.push_subs enable row level security;
alter table app.week_sends enable row level security;

insert into app.settings (key, value) values
  ('weekly', '{"day":4,"prepare":"12:00","time":"15:00","send":true,"deck":true,"greeting":"סיכום השבוע של המחלקה מצורף. שבוע טוב ותודה על העבודה.","site":""}');

create function app.week_start(d date) returns date language sql immutable as $$ select d - extract(dow from d)::int $$;
create function app.he_date(d date) returns text language sql immutable as $$ select to_char(d, 'FMDD.FMMM.YYYY') $$;

-- ───────────── התראות בטלפון ─────────────

create function public.push_key() returns text language plpgsql stable
security definer set search_path = app, pg_temp as $$
begin perform app.me(); return (select value from app.private where key = 'vapid_public'); end $$;

create function public.save_push(p_sub jsonb) returns void language plpgsql
security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me();
begin
  -- רק שירותי ההתראות של יצרני הדפדפנים, כדי שלא יהיה אפשר להפנות את השרת לכתובת אחרת
  if coalesce(p_sub->>'endpoint','') !~ '^https://([a-z0-9-]+\.)*(googleapis\.com|push\.apple\.com|mozilla\.com|windows\.com)/' or p_sub->'keys'->>'p256dh' is null or p_sub->'keys'->>'auth' is null then
    perform app.fail('INVALID','הדפדפן הזה לא תומך בהתראות.');
  end if;
  insert into app.push_subs (endpoint, profile_id, session_id, sub) values (p_sub->>'endpoint', p.id, app.sid(), p_sub)
  on conflict (endpoint) do update set profile_id = excluded.profile_id, session_id = excluded.session_id, sub = excluded.sub;
end $$;

-- ───────────── סיכום שבועי מחלקתי ─────────────

-- מזהה קבוע לכל שבוע, כך שהכפתור והתזמון לעולם לא יוצרים שניים
create function app.make_week(p_by uuid, p_day date) returns uuid language plpgsql
security definer set search_path = app, pg_temp as $$
declare w date := app.week_start(p_day); v uuid := md5('week:' || app.week_start(p_day))::uuid;
begin
  insert into app.records (id, kind, title, status, on_date, sensitive, data, created_by, updated_by)
  values (v, 'report', 'סיכום שבועי ' || app.he_date(w) || ' עד ' || app.he_date(w + 6), 'submitted', w + 4, true,
    jsonb_build_object('report_type','weekly','dept',true,'greeting',(select value->>'greeting' from app.settings where key = 'weekly')), p_by, p_by)
  on conflict (id) do nothing;
  return v;
end $$;

-- הסיכום מרכז מידע מכל המחלקה, ולכן פתוח רק למנהל ולסגן שאושר לו גם מידע רגיש
create function app.can_week(p app.profiles) returns boolean language sql immutable as
$$ select app.has(p,'report') and app.has(p,'sensitive') $$;

create function public.open_week(p_day date) returns uuid language plpgsql
security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); v uuid;
begin
  if not app.can_week(p) then perform app.fail('DENIED','הסיכום המחלקתי פתוח למנהל בלבד.'); end if;
  if p_day > app.today() then perform app.fail('INVALID','השבוע הזה עוד לא התחיל.'); end if;
  v := app.make_week(p.id, p_day);
  update app.records set deleted_at = null, updated_by = p.id where id = v and deleted_at is not null;
  return v;
end $$;

create function public.can_send_week(p_id uuid) returns uuid language plpgsql stable
security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me();
begin
  if not app.can_week(p) or not exists (select 1 from app.records r where r.id = p_id and r.data->'dept' = 'true' and app.can_read(p, r)) then
    perform app.fail('DENIED','רק מנהל יכול לשלוח את הסיכום.');
  end if;
  return p.id;
end $$;

-- ───────────── צד השרת בלבד (service_role) ─────────────

create function app.manager() returns uuid language sql stable security definer set search_path = app, pg_temp as
$$ select id from app.profiles where role = 'manager' and active order by created_at, id limit 1 $$;

-- יוצר את כל ההודעות שהגיע זמנן. אפשר להריץ שוב ושוב: key מונע כפילות.
create function app.tick(p_now timestamp) returns void language plpgsql
security definer set search_path = app, pg_temp as $$
declare a jsonb := (select value from app.settings where key = 'alerts'); w jsonb := (select value from app.settings where key = 'weekly');
  d date := p_now::date; at time := p_now::time; dow int := extract(dow from p_now)::int; v uuid; mgr uuid := app.manager();
begin
  if a->'daily_report_days' @> to_jsonb(dow) and at >= (a->>'daily_report_time')::time then
    insert into app.notices (key, profile_id, title, body, url)
    select case when at >= (a->>'daily_report_deadline')::time then 'daily2:' else 'daily1:' end || d || ':' || p.id, p.id,
      case when at >= (a->>'daily_report_deadline')::time then 'הדוח היומי עוד לא הוגש' else 'הגיע הזמן לדוח היומי' end,
      'לחץ כדי למלא. זה לוקח פחות משתי דקות.', 'new/report?type=daily'
    from app.profiles p where p.active and coalesce(p.access_until >= d, true) and a->'daily_report_people' ? p.id::text
      and not exists (select 1 from app.records r where r.kind = 'report' and r.data->>'report_type' = 'daily' and r.on_date = d and r.created_by = p.id and r.deleted_at is null)
    on conflict do nothing;
    if at >= (a->>'daily_report_deadline')::time then
      insert into app.notices (key, profile_id, title, body, url)
      select 'daily3:' || d || ':' || p.id || ':' || m.id, m.id, 'דוח יומי לא הוגש', p.full_name || ' עוד לא הגיש את הדוח של היום.', ''
      from app.profiles p, app.profiles m where p.active and coalesce(p.access_until >= d, true) and a->'daily_report_people' ? p.id::text and m.role = 'manager' and m.active and m.id <> p.id
        and not exists (select 1 from app.records r where r.kind = 'report' and r.data->>'report_type' = 'daily' and r.on_date = d and r.created_by = p.id and r.deleted_at is null)
      on conflict do nothing;
    end if;
  end if;

  -- טקסטיל: תיעוד שנתקע בביצוע, ותיעוד שממתין לאישור
  if at >= '09:00' then
    insert into app.notices (key, profile_id, title, body, url)
    select 'stale:' || r.id || ':' || d || ':' || x, x, 'עבודה שעדיין בביצוע', r.title, 'r/' || r.id
    from app.records r, unnest(case when r.assignees = '{}' then array[r.created_by] else r.assignees end) x
    where r.kind = 'textile' and r.status = 'in_progress' and r.deleted_at is null and r.on_date < d
      and mod(d - r.on_date, (select greatest((value->>'stale_days')::int, 1) from app.settings where key = 'textile')) = 0
    on conflict do nothing;
  end if;
  insert into app.notices (key, profile_id, title, body, url)
  select 'approve:' || r.id || ':' || p.id || ':' || r.version, p.id, 'תיעוד טקסטיל ממתין לאישורך', r.title, 'r/' || r.id
  from app.records r, app.profiles p where r.kind = 'textile' and r.status = 'waiting_approval' and r.deleted_at is null and p.active and p.role = 'manager'
    and r.updated_at > now() - interval '1 day'
  on conflict do nothing;

  if mgr is not null and dow = (w->>'day')::int and at >= (w->>'prepare')::time then
    v := app.make_week(mgr, d);
    if at < (w->>'time')::time or not (w->>'send')::boolean then
      insert into app.notices (key, profile_id, title, body, url)
      select 'week:' || v || ':' || p.id, p.id, 'הסיכום השבועי מוכן', case when (w->>'send')::boolean then 'אפשר לערוך עד ' || (w->>'time') || ', ואז הוא יישלח.' else 'אפשר לערוך ולשלוח.' end, 'r/' || v
      from app.profiles p where p.role = 'manager' and p.active
      on conflict do nothing;
    end if;
    if at >= (w->>'time')::time and (w->>'send')::boolean then
      insert into app.week_sends (record_id) select v from app.records where id = v and deleted_at is null and data->'sent_at' is null on conflict do nothing;
    end if;
  end if;
end $$;

create function public.claim_jobs(p_key text) returns jsonb language plpgsql
security definer set search_path = app, pg_temp as $$
declare pushes jsonb; weeks jsonb;
begin
  if not exists (select 1 from app.private where key = 'cron_key' and value = p_key) then perform app.fail('DENIED','מפתח שגוי'); end if;
  perform app.tick(now() at time zone 'Asia/Jerusalem');
  with n as (update app.notices set sent_at = now() where sent_at is null returning *)
  select coalesce(jsonb_agg(jsonb_build_object('title', n.title, 'body', n.body, 'url', n.url, 'sub', s.sub) order by n.id), '[]') into pushes
  from n join app.profiles p on p.id = n.profile_id and p.active and coalesce(p.access_until >= app.today(), true)
    join app.push_subs s on s.profile_id = n.profile_id join app.sessions x on x.session_id = s.session_id and x.revoked_at is null
  where n.created_at > now() - interval '6 hours';
  with c as (update app.week_sends set claimed_at = now(), tries = tries + 1
    where tries < 3 and (claimed_at is null or claimed_at < now() - interval '10 minutes')
      and exists (select 1 from app.records r where r.id = record_id and r.data->'sent_at' is null) returning record_id)
  select coalesce(jsonb_agg(record_id), '[]') into weeks from c;
  return jsonb_build_object('push', pushes, 'weeks', weeks,
    'vapid_public', (select value from app.private where key = 'vapid_public'), 'vapid_private', (select value from app.private where key = 'vapid_private'));
end $$;

create function public.set_vapid(p_public text, p_private text) returns void language sql
security definer set search_path = app, pg_temp as $$
  insert into app.private values ('vapid_public', p_public), ('vapid_private', p_private) on conflict do nothing $$;

create function public.drop_push(p_endpoints text[]) returns void language sql
security definer set search_path = app, pg_temp as $$ delete from app.push_subs where endpoint = any(p_endpoints) $$;

-- כל מה שצריך כדי לחשב שבוע אחד ואת השבוע שלפניו
create function public.week_data(p_id uuid) returns jsonb language plpgsql stable
security definer set search_path = app, pg_temp as $$
declare r app.records; w date;
begin
  select * into r from app.records where id = p_id and data->'dept' = 'true' and deleted_at is null;
  if r.id is null then perform app.fail('GONE','הסיכום לא נמצא.'); end if;
  w := app.week_start(r.on_date);
  return jsonb_build_object('record', app.rec_json(r), 'today', app.today(),
    'records', (select coalesce(jsonb_agg(app.rec_json(x)), '[]') from app.records x where x.deleted_at is null and (
      x.kind = 'inventory' or (x.kind = 'task' and (x.status not in ('done','cancelled') or x.updated_at >= w - 8))
      or (x.kind in ('textile','report','meeting','move') and (x.on_date >= w - 7 or x.done_date >= w - 7 or x.updated_at >= w - 7)))),
    'people', (select jsonb_agg(jsonb_build_object('id', id, 'full_name', full_name)) from app.profiles),
    'settings', (select jsonb_object_agg(key, value) from app.settings where key in ('weekly','presentation_template')),
    'to', (select coalesce(jsonb_agg(jsonb_build_object('name', full_name, 'email', email)), '[]') from app.profiles where role = 'manager' and active and email is not null));
end $$;

create function public.week_result(p_id uuid, p_by uuid, p_snapshot jsonb, p_to text[], p_error text) returns void language plpgsql
security definer set search_path = app, pg_temp as $$
begin
  if p_error is null then
    update app.records set data = data || jsonb_build_object('snapshot', p_snapshot, 'sent_at', now(), 'sent_to', to_jsonb(p_to)), updated_by = coalesce(p_by, created_by), last_op = null where id = p_id;
    delete from app.week_sends where record_id = p_id;
  else
    update app.week_sends set error = left(p_error, 500) where record_id = p_id;
    if p_by is null then
      insert into app.notices (key, profile_id, title, body, url)
      select 'weekfail:' || p_id || ':' || id, id, 'הסיכום השבועי לא נשלח', 'פתח את הסיכום ולחץ "שלח עכשיו".', 'r/' || p_id from app.profiles where role = 'manager' and active
      on conflict do nothing;
    end if;
  end if;
end $$;

do $$ declare f record; begin
  for f in select p.oid::regprocedure sig, n.nspname s, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'app' or p.proname in ('push_key','save_push','open_week','can_send_week','claim_jobs','set_vapid','drop_push','week_data','week_result') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.s = 'public' then
      execute format('grant execute on function %s to %s', f.sig, case when f.proname in ('push_key','save_push','open_week','can_send_week') then 'authenticated' else 'service_role' end);
    end if;
  end loop;
end $$;
