-- שליטה במשימות: אישור קבלה, תיעוד ביצוע, אישור מנהל, משימות חוזרות, התראות, וזמינות אנשים.

alter table app.records drop constraint status_fits_kind;
update app.records set status = 'waiting_material' where kind = 'task' and status = 'waiting';
alter table app.records add constraint status_fits_kind check (status = any (case kind
    when 'task' then array['open','received','in_progress','waiting_material','waiting_approval','done','cancelled']
    when 'textile' then array['in_progress','done','waiting_material','waiting_approval','cancelled']
    when 'doc' then array['recorded','approved']
    when 'report' then array['submitted','returned','approved']
    when 'meeting' then array['planned','held','cancelled']
    when 'inventory' then array['ok','repair','missing','worn','retired']
    when 'move' then array['requested','applied','rejected']
    else array['active'] end));
create index records_series on app.records ((data->>'series')) where kind = 'task';

alter table app.notices add column ack boolean not null default false;
alter table app.profiles
  add column job text not null default '',
  add column avail text not null default 'available' check (avail in ('available','partial','away')),
  add column avail_until date,
  add column avail_note text not null default '';

insert into app.settings (key, value) values
  ('tasks', '{"morning":"07:30","before_days":1,"day_time":"12:00","near_hours":2,"day_end":"17:00","ack_hours":4,"max_per_day":3}');

-- קבצים מצורפים, עם אותן הרשאות של התמונות
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('files', 'files', false, 10485760, array['application/octet-stream']);

-- ───────────── עזר ─────────────

create function app.team_members(p_team uuid) returns uuid[] language sql stable security definer set search_path = app, pg_temp as $$
  select coalesce(array_agg(id order by id), '{}') from app.profiles where team_id = p_team and active and coalesce(access_until >= app.today(), true) $$;

create function app.task_open(r app.records) returns boolean language sql immutable as
$$ select r.kind = 'task' and r.deleted_at is null and r.status not in ('done','cancelled') $$;

-- מי שמאשר ביצוע: מנהל, סגן מורשה, או המפקד שפתח את המשימה לצוות שלו
create function app.can_approve_task(p app.profiles, r app.records) returns boolean language sql immutable as
$$ select coalesce(app.has(p,'task') or (p.role = 'team_lead' and r.created_by = p.id and r.team_id = p.team_id), false) $$;

create function app.next_date(d date, p_repeat text, p_day int) returns date language sql immutable as $$
  select case p_repeat when 'daily' then d + 1 when 'weekly' then d + 7
    when 'workdays' then d + case extract(dow from d)::int when 4 then 3 when 5 then 2 else 1 end
    when 'monthly' then (date_trunc('month', d) + interval '1 month')::date
      + least(p_day, extract(day from date_trunc('month', d) + interval '2 months' - interval '1 day')::int) - 1 end $$;

-- צילום ביצוע שבאמת הגיע לשרת
create function app.task_photo(p_id uuid, p_log jsonb) returns boolean language sql stable security definer set search_path = app, pg_temp as $$
  select exists (select 1 from jsonb_array_elements(p_log) e, jsonb_array_elements(coalesce(e->'photos','[]')) x
    join storage.objects o on o.bucket_id = 'photos' and o.name = p_id::text || '/' || (x->>'id') || '.jpg') $$;

-- הכללים של משימה. ack, log_add ו-checks הם תוספות שהמבצע שולח; היומן עצמו נכתב רק כאן.
create function app.check_task(p app.profiles, r app.records, n app.records, is_new boolean, p_patch jsonb, p_client_at timestamptz)
returns app.records language plpgsql stable security definer set search_path = app, pg_temp as $$
declare
  boss boolean := app.can_approve_task(p, n); ts timestamptz := least(coalesce(p_client_at, now()), now()); x jsonb; e jsonb; added jsonb := '[]';
  log jsonb := coalesce(r.data->'log','[]'); acks jsonb := coalesce(r.data->'acks','{}'); extra jsonb := '{}'; acts boolean; base date;
begin
  if ts < coalesce(r.created_at, now() - interval '30 days') then ts := now(); end if;
  -- צוות שלם: הרשימה נקבעת בשרת לפי מי ששייך לצוות עכשיו
  if n.data->'whole_team' = 'true' and not (app.has(p,'task') or p.role = 'team_lead') then n.data := n.data - 'whole_team'; end if;
  if n.data->'whole_team' = 'true' and (is_new or p_patch ? 'assignees' or p_patch ? 'team_id' or p_patch->'data' ? 'whole_team') then
    if n.team_id is null then perform app.fail('INVALID','בחר לאיזה צוות המשימה.'); end if;
    n.assignees := app.team_members(n.team_id);
  end if;
  if is_new then
    if length(trim(n.body)) = 0 then perform app.fail('INVALID','חסר תיאור. כתוב בקצרה מה צריך לעשות.'); end if;
    if n.assignees = '{}' then perform app.fail('INVALID','בחר מי מבצע את המשימה.'); end if;
  end if;
  if coalesce(n.data->>'priority','') not in ('normal','high','urgent') then n.data := n.data || '{"priority":"normal"}'; end if;
  if n.due_date is null or coalesce(n.data->>'due_time','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then n.data := n.data - 'due_time'; end if;
  if coalesce(n.data->>'repeat','') not in ('daily','workdays','weekly','monthly') then n.data := n.data - 'repeat' - 'repeat_day';
  else
    if coalesce(n.on_date, n.due_date) is null then n.on_date := app.today(); end if;
    base := coalesce(n.on_date, n.due_date);
    if is_new or base is distinct from coalesce(r.on_date, r.due_date) or n.data->'repeat' is distinct from r.data->'repeat' then
      n.data := n.data || jsonb_build_object('repeat_day', extract(day from base)::int);
    end if;
  end if;

  -- רשימת הסעיפים: מי סימן ומתי נקבע בשרת
  if jsonb_typeof(n.data->'checklist') = 'array' then
    n.data := n.data || jsonb_build_object('checklist', (select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', c->>'id', 'text', left(trim(c->>'text'),300), 'who', nullif(c->>'who','')))
        || case when coalesce(k.v, o.old->'done', 'false') <> 'true' then '{}'
             when o.old->'done' = 'true' then jsonb_build_object('done', true, 'by', o.old->'by', 'at', o.old->'at')
             else jsonb_build_object('done', true, 'by', p.id, 'at', ts) end order by i), '[]')
      from jsonb_array_elements(n.data->'checklist') with ordinality t(c, i)
      left join lateral (select y as old from jsonb_array_elements(case when jsonb_typeof(r.data->'checklist') = 'array' then r.data->'checklist' else '[]' end) y where y->>'id' = c->>'id' limit 1) o on true
      left join lateral (select p_patch->'checks'->(c->>'id') v) k on true
      where length(trim(coalesce(c->>'text',''))) > 0));
  else n.data := n.data - 'checklist'; end if;

  -- אישור קבלה: במפורש, או כשהמבצע מתחיל לפעול
  acts := p_patch->'ack' = 'true' or p_patch ? 'log_add' or p_patch ? 'checks' or n.status is distinct from r.status;
  if p.id = any(n.assignees) and (acts or is_new) then
    if not acks ? p.id::text then acks := acks || jsonb_build_object(p.id::text, ts); end if;
    if n.status = 'open' and not is_new then n.status := 'received'; end if;
  end if;
  n.data := n.data || jsonb_build_object('acks', acks);

  -- סיום, אישור והחזרה
  n.approved_by := r.approved_by; n.approved_at := r.approved_at;
  if r.approved_by is not null and not boss then perform app.fail('DENIED','הביצוע כבר אושר ונעול לעריכה. פנה למנהל כדי לשנות.'); end if;
  if n.data->'review_note' is distinct from r.data->'review_note' and not boss then perform app.fail('DENIED','רק מנהל יכול להחזיר משימה.'); end if;
  for x in select * from jsonb_array_elements(case when jsonb_typeof(p_patch->'log_add') = 'array' then p_patch->'log_add' else '[]' end) loop
    if coalesce(x->>'id','') !~ '^[0-9a-f-]{36}$' or exists (select 1 from jsonb_array_elements(log) y where y->>'id' = x->>'id') then continue; end if;
    added := added || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('id', x->>'id', 'by', p.id, 'name', p.full_name, 'at', ts, 'text', nullif(left(trim(coalesce(x->>'text','')),4000),''),
      'photos', (select jsonb_agg(jsonb_build_object('id', ph->>'id', 'type', 'product')) from jsonb_array_elements(case when jsonb_typeof(x->'photos') = 'array' then x->'photos' else '[]' end) ph where ph->>'id' ~ '^[0-9a-f-]{36}$'))));
  end loop;
  if n.status = 'done' and r.status is distinct from 'done' then
    if not boss or not p_patch ? 'done_date' then n.done_date := (ts at time zone 'Asia/Jerusalem')::date; end if;
    n.data := n.data - 'review_note' - 'done_time';
    if n.done_date = (ts at time zone 'Asia/Jerusalem')::date then n.data := n.data || jsonb_build_object('done_time', to_char(ts at time zone 'Asia/Jerusalem', 'HH24:MI')); end if;
    if n.data->'need_photo' = 'true' and not boss and not app.task_photo(n.id, log || added) then
      perform app.fail('INVALID','חסרה תמונת סיום. צלם את מה שבוצע וסמן שוב שהמשימה הושלמה.');
    end if;
    if boss then n.approved_by := p.id; n.approved_at := now(); end if;
  elsif n.status <> 'done' then
    n.data := n.data - 'done_time'; n.approved_by := null; n.approved_at := null;
  end if;
  if p_patch->'approve' = 'true' then
    if not boss then perform app.fail('DENIED','רק מנהל יכול לאשר ביצוע.'); end if;
    if n.status <> 'done' then perform app.fail('INVALID','אפשר לאשר רק משימה שהושלמה.'); end if;
    if r.approved_by is null then n.approved_by := p.id; n.approved_at := now(); extra := extra || '{"approved":true}'; end if;
  end if;

  -- כל שינוי סטטוס או מועד נרשם ביומן, ביחד עם ההערה שנשלחה איתו
  if n.status is distinct from r.status then extra := extra || jsonb_build_object('status', n.status); end if;
  if not is_new and (n.due_date is distinct from r.due_date or n.data->'due_time' is distinct from r.data->'due_time') then
    extra := extra || jsonb_build_object('due', concat_ws(' ', n.due_date, n.data->>'due_time'));
  end if;
  if r.status = 'done' and n.status = 'in_progress' and n.data->>'review_note' is not null then extra := extra || jsonb_build_object('returned', true, 'text', n.data->>'review_note'); end if;
  if extra <> '{}' then
    if added = '[]' then added := jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'by', p.id, 'name', p.full_name, 'at', ts) || extra);
    else e := added->-1; added := (added - (jsonb_array_length(added) - 1)) || jsonb_build_array(e || extra); end if;
  end if;
  n.data := n.data || jsonb_build_object('log', log || added);
  return n;
end $$;

-- ───────────── התראות על שינויים ─────────────

create function app.due_text(r app.records) returns text language sql immutable as
$$ select case when r.due_date is null then '' else 'עד ' || to_char(r.due_date, 'FMDD.FMMM') || coalesce(' בשעה ' || (r.data->>'due_time'), '') end $$;

-- משימה רגישה לא חושפת את תוכנה במסך הנעילה
create function app.task_title(r app.records) returns text language sql immutable as
$$ select case when r.sensitive then 'משימה רגישה' else r.title end $$;

create function app.task_bosses(r app.records, p_all boolean) returns setof uuid language sql stable security definer set search_path = app, pg_temp as $$
  with c as (select x.id from app.profiles x where x.id = r.created_by and x.active and (app.has(x,'task') or x.role = 'team_lead'))
  select id from c union select id from app.profiles where role = 'manager' and active and (p_all or not exists (select 1 from c)) $$;

create function app.task_notices() returns trigger language plpgsql security definer set search_path = app, pg_temp as $$
declare o app.records; who uuid; actor text; t text; note text;
begin
  if new.kind <> 'task' or new.deleted_at is not null then return null; end if;
  if tg_op = 'UPDATE' then o := old; end if;
  select id, full_name into who, actor from app.profiles where auth_user_id = auth.uid();
  t := app.task_title(new); note := case when new.sensitive then '' else left(coalesce(new.data->'log'->-1->>'text',''), 120) end;
  if app.task_open(new) then
    insert into app.notices (key, profile_id, title, body, url, ack)
    select 'tasknew:' || new.id || ':' || new.version || ':' || x.id, x.id,
      case new.data->>'priority' when 'urgent' then 'משימה דחופה: ' else 'משימה חדשה: ' end || t,
      concat_ws('. ', nullif(app.due_text(new),''), case when not new.sensitive then left(new.body, 120) end), 'r/' || new.id, true
    from app.profiles x where x.id = any(new.assignees) and x.active and x.id is distinct from who and app.can_read(x, new)
      and not (tg_op = 'UPDATE' and x.id = any(o.assignees) and app.can_read(x, o))
    on conflict do nothing;
  end if;
  if tg_op = 'INSERT' then return null; end if;
  if app.task_open(new) and app.task_open(o) and (new.due_date is distinct from o.due_date or new.data->'due_time' is distinct from o.data->'due_time') then
    insert into app.notices (key, profile_id, title, body, url)
    select 'taskdue:' || new.id || ':' || new.version || ':' || x.id, x.id, 'המועד השתנה: ' || t, coalesce(nullif(app.due_text(new),''), 'אין יותר תאריך יעד'), 'r/' || new.id
    from app.profiles x where x.id = any(new.assignees) and x.id = any(o.assignees) and x.active and x.id is distinct from who and app.can_read(x, new) on conflict do nothing;
  end if;
  if new.status is distinct from o.status and new.status = 'cancelled' or o.status = 'done' and new.status = 'in_progress' and new.data ? 'review_note' then
    insert into app.notices (key, profile_id, title, body, url)
    select 'taskback:' || new.id || ':' || new.version || ':' || x.id, x.id, case new.status when 'cancelled' then 'המשימה בוטלה: ' else 'הוחזרה אליך לתיקון: ' end || t, note, 'r/' || new.id
    from app.profiles x where x.id = any(new.assignees) and x.active and x.id is distinct from who and app.can_read(x, new) on conflict do nothing;
  elsif new.status is distinct from o.status and new.status in ('done','waiting_material','waiting_approval') then
    insert into app.notices (key, profile_id, title, body, url)
    select 'taskdone:' || new.id || ':' || new.version || ':' || b, b, case new.status when 'done' then 'הושלמה: ' when 'waiting_material' then 'ממתינה לחומר: ' else 'ממתינה לאישור: ' end || t,
      concat_ws('. ', actor, nullif(note,'')), 'r/' || new.id
    from app.task_bosses(new, false) b where b is distinct from who on conflict do nothing;
  end if;
  return null;
end $$;
create trigger notices after insert or update on app.records for each row execute function app.task_notices();

-- ───────────── תזמון ─────────────

alter function app.tick(timestamp) rename to tick_reports;

create function app.tick_tasks(p_now timestamp) returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare c jsonb := (select value from app.settings where key = 'tasks'); d date := p_now::date; at time := p_now::time; morning time := (c->>'morning')::time;
  r app.records; nx date; st date; step text; near interval := make_interval(hours => (c->>'near_hours')::int);
begin
  -- מי שהצטרף לצוות מקבל את המשימות הצוותיות הפתוחות, ומי שעזב יורד מהן
  update app.records t set assignees = app.team_members(t.team_id),
      shared_with = array(select s from unnest(t.shared_with) s where not (s = any(t.assignees) and s <> all(app.team_members(t.team_id))))
    where app.task_open(t) and t.data->'whole_team' = 'true' and t.team_id is not null and t.assignees is distinct from app.team_members(t.team_id) and app.team_members(t.team_id) <> '{}';
  if at < morning then return; end if;

  -- משימות חוזרות. אם התזמון לא רץ כמה ימים, נפתח רק המופע האחרון.
  for r in select * from app.records where kind = 'task' and deleted_at is null and data ? 'repeat' and not data ? 'repeated' loop
    step := r.data->>'repeat'; st := coalesce(r.on_date, r.due_date); nx := app.next_date(st, step, (r.data->>'repeat_day')::int);
    if nx is null or nx > d then continue; end if;
    while app.next_date(nx, step, (r.data->>'repeat_day')::int) <= d loop nx := app.next_date(nx, step, (r.data->>'repeat_day')::int); end loop;
    insert into app.records (id, kind, title, body, status, team_id, on_date, due_date, assignees, shared_with, sensitive, data, created_by, updated_by)
    values (md5('repeat:' || coalesce(r.data->>'series', r.id::text) || ':' || nx)::uuid, 'task', r.title, r.body, 'open', r.team_id, case when r.on_date is not null then nx end, r.due_date + (nx - st),
      case when r.data->'whole_team' = 'true' then app.team_members(r.team_id) else array(select id from app.profiles where id = any(r.assignees) and active and coalesce(access_until >= d, true) order by id) end,
      r.shared_with, r.sensitive,
      (r.data - array['log','acks','done_time','result','review_note','checklist','photos','files']) || jsonb_strip_nulls(jsonb_build_object('series', coalesce(r.data->>'series', r.id::text), 'acks', '{}'::jsonb,
        'log', jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'name', 'נפתחה אוטומטית', 'at', now(), 'status', 'open')),
        'checklist', (select jsonb_agg(x - array['done','by','at'] order by i) from jsonb_array_elements(r.data->'checklist') with ordinality t(x, i)),
        'photos', (select jsonb_agg(jsonb_build_object('rec', r.id) || x order by i) from jsonb_array_elements(r.data->'photos') with ordinality t(x, i)),
        'files', (select jsonb_agg(jsonb_build_object('rec', r.id) || x order by i) from jsonb_array_elements(r.data->'files') with ordinality t(x, i)))),
      r.created_by, r.created_by) on conflict (id) do nothing;
    update app.records set data = data || '{"repeated":true}' where id = r.id;
  end loop;

  -- לפני היעד, ביום היעד, כשמתקרב איחור, ובאיחור. שינוי מועד פותח סבב חדש.
  insert into app.notices (key, profile_id, title, body, url)
  select k.key || ':' || t.id || ':' || t.due_date || coalesce(t.data->>'due_time','') || ':' || x.id, x.id, k.title || app.task_title(t), app.due_text(t), 'r/' || t.id
  from app.records t
    cross join lateral (select t.due_date + coalesce((t.data->>'due_time')::time, (c->>'day_end')::time) due, t.due_date + coalesce((t.data->>'due_time')::interval, interval '24 hours') late) m
    cross join lateral (values
      ('taskpre', 'מתקרב המועד: ', t.due_date > d and t.due_date - d <= (c->>'before_days')::int),
      ('taskday', 'להיום: ', t.due_date = d and at >= (c->>'day_time')::time and p_now < m.due - near),
      ('tasknear', 'עוד מעט באיחור: ', t.due_date = d and p_now >= m.due - near and p_now < m.due),
      ('tasklate', 'המשימה באיחור: ', p_now >= m.late)) k(key, title, hit)
    join app.profiles x on x.id = any(t.assignees) and x.active and coalesce(x.access_until >= d, true) and app.can_read(x, t)
  where app.task_open(t) and t.due_date is not null and k.hit
  on conflict do nothing;

  insert into app.notices (key, profile_id, title, body, url)
  select 'tasklateb:' || t.id || ':' || t.due_date || coalesce(t.data->>'due_time','') || ':' || b, b, 'באיחור: ' || app.task_title(t),
    concat_ws('. ', (select string_agg(full_name, ', ' order by full_name) from app.profiles where id = any(t.assignees)), app.due_text(t)), 'r/' || t.id
  from app.records t, app.task_bosses(t, true) b
  where app.task_open(t) and p_now >= t.due_date + coalesce((t.data->>'due_time')::interval, interval '24 hours') and b <> all(t.assignees)
  on conflict do nothing;

  -- מי שלא אישר קבלה: תזכורת אליו, והתראה למי שפתח את המשימה. בדחופה אחרי שעה.
  if at >= morning + interval '1 hour' then
    with miss as (
      select t.id, x.id person, x.full_name from app.records t join app.profiles x on x.id = any(t.assignees) and x.active and coalesce(x.access_until >= d, true) and app.can_read(x, t)
        join lateral (select max(created_at) at from app.notices where key like 'tasknew:' || t.id || ':%' and profile_id = x.id) s on true
      where app.task_open(t) and not coalesce(t.data->'acks' ? x.id::text, false)
        and s.at <= (p_now at time zone 'Asia/Jerusalem') - make_interval(hours => case t.data->>'priority' when 'urgent' then 1 else (c->>'ack_hours')::int end)
    ), a as (
      insert into app.notices (key, profile_id, title, body, url, ack)
      select 'taskack:' || t.id || ':' || miss.person, miss.person, 'עוד לא אישרת קבלה: ' || app.task_title(t), app.due_text(t), 'r/' || t.id, true
      from miss join app.records t on t.id = miss.id on conflict do nothing)
    insert into app.notices (key, profile_id, title, body, url)
    select 'taskackb:' || t.id || ':' || b, b, 'לא אושרה קבלה: ' || app.task_title(t), (select string_agg(full_name, ', ' order by full_name) from miss where miss.id = t.id), 'r/' || t.id
    from app.records t, app.task_bosses(t, false) b where t.id in (select id from miss) and b <> all(t.assignees)
    on conflict do nothing;
  end if;

  -- סיכום בוקר אישי. למנהל נוספת שורה על כל המחלקה.
  if at < '12:00' then
    insert into app.notices (key, profile_id, title, body, url)
    select 'morning:' || d || ':' || x.id, x.id, 'בוקר טוב. ' || case when s.today + s.late = 0 then 'אין לך משימות להיום' else concat_ws(', ', case when s.today > 0 then s.today || ' להיום' end, case when s.late > 0 then s.late || ' באיחור' end) end,
      concat_ws('. ', s.names, case when g.n > 0 then 'בכל המחלקה: ' || g.today || ' להיום, ' || g.late || ' באיחור' end), ''
    from app.profiles x
      cross join lateral (select count(*) filter (where t.due_date = d) today, count(*) filter (where t.due_date < d) late, left(string_agg(app.task_title(t), ', ' order by t.due_date, t.data->>'due_time'), 160) names
        from app.records t where app.task_open(t) and t.due_date <= d and x.id = any(t.assignees) and app.can_read(x, t)) s
      cross join lateral (select count(*) n, count(*) filter (where t.due_date = d) today, count(*) filter (where t.due_date < d) late
        from app.records t where x.role = 'manager' and app.task_open(t) and t.due_date <= d) g
    where x.active and coalesce(x.access_until >= d, true) and s.today + s.late + g.n > 0
    on conflict do nothing;
  end if;
end $$;

create function app.tick(p_now timestamp) returns void language plpgsql security definer set search_path = app, pg_temp as $$
begin perform app.tick_reports(p_now); perform app.tick_tasks(p_now); end $$;

-- ───────────── זמינות ─────────────

-- כל אחד מעדכן את עצמו, מפקד את הצוות שלו, ומנהל את כולם
create function public.set_availability(p_id uuid, p_state text, p_until date, p_note text) returns void language plpgsql
security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); t app.profiles;
begin
  select * into t from app.profiles where id = p_id;
  if t.id is null or not (t.id = p.id or p.role = 'manager' or app.has(p,'users') or (p.role = 'team_lead' and t.team_id = p.team_id)) then
    perform app.fail('DENIED','אין לך הרשאה לעדכן את הזמינות של האדם הזה.');
  end if;
  if p_state not in ('available','partial','away') then perform app.fail('INVALID','מצב הזמינות לא מוכר.'); end if;
  if p_until < app.today() then perform app.fail('INVALID','התאריך כבר עבר.'); end if;
  update app.profiles set avail = p_state, avail_until = case when p_state <> 'available' then p_until end,
    avail_note = case when p_state <> 'available' then left(trim(coalesce(p_note,'')),120) else '' end where id = p_id;
end $$;

-- ───────────── פונקציות קיימות שהורחבו ─────────────

create or replace function public.save_record(p_id uuid, p_base int, p_patch jsonb, p_op uuid, p_ops uuid[], p_client_at timestamptz)
returns jsonb language plpgsql security definer set search_path = app, pg_temp as $$
declare
  p app.profiles := app.me();
  r app.records; n app.records; is_new boolean; patch jsonb; changed text[]; data_changed text[];
  approver boolean := app.has(p,'approve');
begin
  perform set_config('app.client_at', coalesce(p_client_at::text,''), true);
  select * into r from app.records where id = p_id for update;
  is_new := not found;

  if not is_new then
    if r.last_op = p_op then return jsonb_build_object('record', app.rec_json(r)); end if;
    if not app.can_read(p, r) then
      perform app.fail('GONE','הפריט נמחק או שאין לך יותר הרשאה אליו. השינוי שלך לא נשמר בשרת.');
    end if;
    -- אישור קבלה, הערה וסימון סעיף רק מתווספים, ולכן לא מתנגשים עם עריכה של אחרים
    if r.version <> p_base and not coalesce(r.last_op = any(p_ops), false) and not (r.kind = 'task' and p_patch - array['ack','log_add','checks'] = '{}') then
      return jsonb_build_object('conflict', app.rec_json(r),
        'by', (select full_name from app.profiles where id = r.updated_by));
    end if;
  elsif p_base <> 0 then
    perform app.fail('GONE','הפריט לא נמצא בשרת.');
  end if;

  -- תנועת מלאי מעדכנת גם את הפריט עצמו
  if coalesce(r.kind, p_patch->>'kind') = 'move' then
    return jsonb_build_object('record', app.rec_json(app.save_move(p, r, p_id, p_patch, p_op)));
  end if;

  if not is_new and p_patch->'deleted' = 'true' then
    if not (app.has(p, r.kind) or (p.role='team_lead' and r.kind='task' and r.created_by=p.id and r.team_id=p.team_id)) then
      perform app.fail('DENIED','אין לך הרשאה למחוק. פנה למנהל המחלקה.');
    end if;
    if r.kind = 'inventory' then
      if exists (select 1 from app.records where kind = 'move' and data->>'item' = p_id::text and data->'opening' is null) then
        perform app.fail('INVALID','אי אפשר למחוק פריט שיש לו היסטוריית תנועות. אפשר לסמן אותו כ"הוצא משימוש".');
      end if;
      update app.records set deleted_at = now(), updated_by = p.id where kind = 'move' and data->>'item' = p_id::text;
    end if;
    update app.records set deleted_at = now(), updated_by = p.id, last_op = p_op where id = p_id;
    return jsonb_build_object('deleted', true);
  end if;

  -- שדות שרק השרת קובע
  p_patch := p_patch #- '{data,snapshot}' #- '{data,sent_at}' #- '{data,sent_to}' #- '{data,dept}' #- '{data,holder}' #- '{data,repair}'
    #- '{data,log}' #- '{data,acks}' #- '{data,done_time}' #- '{data,series}' #- '{data,repeated}' #- '{data,repeat_day}';
  select coalesce(jsonb_object_agg(key,value),'{}') into patch from jsonb_each(p_patch)
    where key in ('title','body','status','team_id','on_date','due_date','done_date','assignees','shared_with','sensitive')
       or (is_new and key = 'kind');

  if is_new then
    n := jsonb_populate_record(null::app.records, patch);
    n.id := p_id; n.created_by := p.id; n.created_at := now(); n.updated_at := now(); n.version := 1;
    n.seq := nextval('app.record_seq');
    n.body := coalesce(n.body,''); n.assignees := coalesce(n.assignees,'{}'); n.shared_with := coalesce(n.shared_with,'{}');
    n.sensitive := coalesce(n.sensitive,false); n.data := coalesce(p_patch->'data','{}');
    n.status := coalesce(n.status, case n.kind when 'task' then 'open' when 'textile' then 'in_progress' when 'doc' then 'recorded'
      when 'report' then 'submitted' when 'meeting' then 'planned' when 'inventory' then 'ok' else 'active' end);
  else
    n := jsonb_populate_record(r, patch);
    n.data := r.data || coalesce(p_patch->'data','{}');
  end if;
  if length(trim(coalesce(n.title,''))) = 0 then perform app.fail('INVALID','חסרה כותרת. הוסף כותרת ושמור שוב.'); end if;
  n.updated_by := p.id; n.last_op := p_op;
  -- סגירת משימה תמיד מקבלת תאריך ביצוע
  if n.kind = 'task' then
    n.done_date := case when n.status = 'done' then coalesce(n.done_date, app.today()) end;
  elsif n.kind = 'textile' and n.status = 'done' then
    n.done_date := coalesce(n.done_date, app.today());
  end if;

  -- הרשאות
  if is_new then
    if app.has(p, n.kind) then null;
    elsif p.role = 'team_lead' then
      n.team_id := coalesce(n.team_id, p.team_id);
    elsif n.kind in ('doc','report','textile') or (n.kind = 'task' and p.role <> 'reservist') then
      n.team_id := p.team_id;
      if n.kind = 'task' then n.assignees := array[p.id]; end if;
    else
      perform app.fail('DENIED','אין לך הרשאה ליצור פריט מהסוג הזה.');
    end if;
  elsif app.can_manage(p, r) then null;
  else
    select coalesce(array_agg(k),'{}') into changed from (select jsonb_object_keys(to_jsonb(n)) k) x
      where to_jsonb(n)->k is distinct from to_jsonb(r)->k and k not in ('updated_by','last_op','data');
    select coalesce(array_agg(k),'{}') into data_changed from (select jsonb_object_keys(n.data) k) x
      where n.data->k is distinct from r.data->k;
    if (r.created_by = p.id and r.kind in ('task','doc','report','textile')) or (r.kind = 'textile' and p.id = any(r.assignees)) then
      if changed && array['team_id','shared_with','sensitive'] or (r.kind = 'task' and 'assignees' = any(changed)) then
        perform app.fail('DENIED','אין לך הרשאה לשנות שיוך או צפייה בפריט הזה.');
      end if;
    elsif r.kind = 'task' and p.id = any(r.assignees) then
      if not (changed <@ array['status','done_date'] and data_changed <@ array['result']) or (n.status in ('open','cancelled') and n.status <> r.status) then
        perform app.fail('DENIED','במשימה הזו אפשר לעדכן רק סטטוס ותוצאה.');
      end if;
    else
      perform app.fail('DENIED','הפריט פתוח לך לצפייה בלבד.');
    end if;
  end if;

  if p.role = 'team_lead' and (is_new or app.can_manage(p, r)) then
    if n.team_id is distinct from p.team_id then
      perform app.fail('DENIED','אפשר לשמור רק פריטים של הצוות שלך.');
    end if;
    if n.kind = 'task' and exists (select 1 from unnest(n.assignees) a left join app.profiles x on x.id = a
        where x.team_id is distinct from p.team_id and (is_new or a <> all(r.assignees))) then
      perform app.fail('DENIED','אפשר לשייך משימה רק לחיילי הצוות שלך.');
    end if;
  end if;
  if not app.has(p, n.kind) and (case when is_new then n.shared_with <> '{}' else n.shared_with <> r.shared_with end) then
    perform app.fail('DENIED','רק מנהל יכול לפתוח פריט לצפייה.');
  end if;
  if n.sensitive is distinct from coalesce(r.sensitive,false) and not app.has(p,'sensitive') then
    perform app.fail('DENIED','אין לך הרשאה לסמן מידע כרגיש.');
  end if;
  if exists (select 1 from unnest(n.assignees || n.shared_with) a where not exists (select 1 from app.profiles x where x.id = a)) then
    perform app.fail('INVALID','אחד האנשים שנבחרו לא קיים במערכת.');
  end if;

  -- אישור
  if (r.status = 'approved' or (r.kind = 'textile' and r.approved_by is not null)) and not approver then
    perform app.fail('DENIED','הפריט כבר אושר ונעול לעריכה. פנה למנהל כדי לשנות.');
  end if;
  if n.status in ('approved','returned') and n.status is distinct from r.status then
    if not approver then perform app.fail('DENIED','רק מנהל יכול לאשר או להחזיר.'); end if;
  end if;
  if n.kind = 'textile' then
    if coalesce(p_patch->'approve','false') = 'true' then
      if not approver then perform app.fail('DENIED','רק מנהל יכול לאשר ביצוע.'); end if;
      n.status := 'done'; n.done_date := coalesce(n.done_date, app.today()); n.approved_by := p.id; n.approved_at := now();
    elsif n.status <> 'done' then n.approved_by := null; n.approved_at := null;
    end if;
    if n.data->'exception' = 'true' and r.data->'exception' is distinct from 'true' and not approver then
      perform app.fail('DENIED','רק מנהל יכול לאשר סגירה חריגה.');
    end if;
    if length(trim(n.body)) = 0 then perform app.fail('INVALID','חסר תיאור הביצוע. כתוב מה נעשה בפועל ושמור שוב.'); end if;
    if n.status = 'done' and n.data->'exception' is distinct from 'true' and not app.textile_complete(n) then
      perform app.fail('INVALID','כדי לסגור כהושלם צריך כמות ותמונה. השלם אותן, או שלח לאישור מנהל.');
    end if;
  elsif n.kind = 'task' then n := app.check_task(p, r, n, is_new, p_patch, p_client_at);
  elsif n.status = 'approved' then
    if r.status is distinct from 'approved' then n.approved_by := p.id; n.approved_at := now(); end if;
  else n.approved_by := null; n.approved_at := null;
  end if;

  if n.kind = 'inventory' then n := app.check_item(r, n, is_new); end if;

  -- מילואימניק רואה משימה רק אחרי שמנהל שייך אותה או אישר; הסרה מהמשימה סוגרת גם את הצפייה
  if not is_new and not (p_patch ? 'shared_with') then
    n.shared_with := array(select s from unnest(n.shared_with) s
      where not (s = any(r.assignees) and s <> all(n.assignees)));
  end if;
  if app.has(p, n.kind) and (is_new or p_patch ? 'assignees' or n.assignees is distinct from r.assignees) then
    n.shared_with := array(select distinct s from unnest(n.shared_with || array(
      select x.id from app.profiles x where x.id = any(n.assignees) and x.role = 'reservist'
        and (is_new or x.id <> all(r.assignees)))) s);
  end if;

  if is_new then
    insert into app.records select (n).*;
    if n.kind = 'inventory' then
      perform app.log_move(p, n, 'in', 'מלאי פתיחה', app.today(), '{"opening":true}', app.item_state(n) || '{"qty":0}', app.item_state(n));
    end if;
  else
    update app.records set title=n.title, body=n.body, status=n.status, team_id=n.team_id, on_date=n.on_date,
      due_date=n.due_date, done_date=n.done_date, assignees=n.assignees, shared_with=n.shared_with,
      sensitive=n.sensitive, data=n.data, approved_by=n.approved_by, approved_at=n.approved_at,
      updated_by=n.updated_by, last_op=n.last_op where id = p_id;
    if n.kind = 'inventory' then
      -- מי שרואה את הפריט רואה גם את התנועות שלו
      if (n.team_id, n.assignees, n.shared_with, n.sensitive) is distinct from (r.team_id, r.assignees, r.shared_with, r.sensitive) then
        update app.records set team_id=n.team_id, assignees=n.assignees, shared_with=n.shared_with, sensitive=n.sensitive, updated_by=p.id
          where kind = 'move' and data->>'item' = p_id::text;
      end if;
      if n.status is distinct from r.status then
        perform app.log_move(p, n, 'state', 'עדכון מצב', app.today(), '{}', app.item_state(r), app.item_state(n));
      end if;
      perform app.notify_short(r, n);
    end if;
  end if;
  select * into r from app.records where id = p_id;
  return jsonb_build_object('record', app.rec_json(r));
end $$;

create or replace function app.audit_row() returns trigger language plpgsql
security definer set search_path = app, pg_temp as $$
declare o jsonb; n jsonb; od jsonb; nd jsonb; act text; ent text;
begin
  n := app.flat(to_jsonb(new));
  ent := case tg_table_name when 'records' then n->>'kind' else tg_table_name end;
  if tg_op = 'INSERT' then
    act := 'create';
    select jsonb_object_agg(key,value) into nd from jsonb_each(n)
      where value not in ('null','""','[]','{}') and key <> 'id';
  else
    o := app.flat(to_jsonb(old));
    select jsonb_object_agg(k, o->k), jsonb_object_agg(k, n->k) into od, nd
      from (select jsonb_object_keys(o || n) k) x where (o->k) is distinct from (n->k);
    if nd is null then return new; end if;
    -- מהיומן של המשימה נרשם רק מה שנוסף
    if nd ? 'data.log' then
      nd := nd || jsonb_build_object('data.log', (select coalesce(jsonb_agg(x order by i), '[]') from jsonb_array_elements(n->'data.log') with ordinality t(x, i)
        where i > coalesce(jsonb_array_length(o->'data.log'), 0)));
      od := od - 'data.log';
    end if;
    act := case
      when tg_table_name = 'records' and nd ? 'deleted_at' then
        case when n->>'deleted_at' is null then 'restore' else 'delete' end
      when nd->>'active' = 'false' then 'disable'
      when nd->>'active' = 'true' then 'enable'
      when nd->>'status' = 'approved' then 'approve'
      when nd ? 'sessions_revoked_at' then 'disconnect'
      else 'update' end;
  end if;
  perform app.write_audit(act, ent, coalesce(n->>'id', n->>'key'),
    coalesce(n->>'title', n->>'full_name', n->>'name', n->>'key'), od, nd);
  return new;
end $$;

create or replace function app.people(p app.profiles) returns jsonb language sql stable
security definer set search_path = app, pg_temp as $$
  with seen as (
    select unnest(r.assignees || r.created_by || r.updated_by) id from app.records r where app.can_read(p, r)
  )
  select coalesce(jsonb_agg(
    jsonb_build_object('id',x.id,'full_name',x.full_name,'role',x.role,'team_id',x.team_id,'active',x.active,
      'job',x.job,'avail',x.avail,'avail_until',x.avail_until)
    || case when x.id = p.id or app.has(p,'users') or (p.role='team_lead' and x.team_id = p.team_id)
       then jsonb_build_object('phone',x.phone,'email',x.email,'avail_note',x.avail_note,'access_until',x.access_until) else '{}' end
    order by x.full_name, x.id), '[]')
  from app.profiles x
  where p.role in ('manager','deputy') or x.id = p.id
     or (p.role <> 'reservist' and x.team_id = p.team_id)
     or x.id in (select id from seen) $$;

create or replace function public.save_user(p_id uuid, p_base int, p_patch jsonb) returns uuid language plpgsql
security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); r app.profiles; n app.profiles; is_new boolean; patch jsonb;
begin
  -- מנעול אחד לשינויי משתמשים, כדי ששני מנהלים לא ישביתו זה את זה במקביל
  perform pg_advisory_xact_lock(7201);
  select * into r from app.profiles where id = p_id for update;
  is_new := not found;
  if is_new and p_base <> 0 then perform app.fail('GONE','המשתמש לא נמצא.'); end if;
  if not is_new and r.version <> p_base then
    perform app.fail('CONFLICT','מישהו אחר עדכן את המשתמש הזה בינתיים. רענן את הרשימה ובדוק לפני שמירה.');
  end if;
  select coalesce(jsonb_object_agg(key,value),'{}') into patch from jsonb_each(p_patch)
    where key in ('full_name','role','team_id','phone','email','active','access_until','perms','job');
  n := jsonb_populate_record(r, patch);
  n.id := p_id; n.full_name := trim(n.full_name); n.phone := app.norm_phone(n.phone);
  n.email := nullif(lower(trim(n.email)),''); n.active := coalesce(n.active,true); n.job := left(trim(coalesce(n.job,'')),60);
  n.perms := case when n.role = 'deputy' then coalesce(n.perms,'{}') else '{}' end;
  if n.role <> 'reservist' then n.access_until := null; end if;

  if not app.can_admin(p, n.role) or (not is_new and not app.can_admin(p, r.role)) then
    perform app.fail('DENIED','אין לך הרשאה לנהל משתמש בתפקיד הזה.');
  end if;
  if coalesce(length(n.full_name),0) < 2 then perform app.fail('INVALID','חסר שם מלא.'); end if;
  if n.phone is null or n.phone !~ '^\+[0-9]{9,15}$' then perform app.fail('INVALID','מספר הטלפון לא תקין. לדוגמה: 050-1234567.'); end if;
  if n.role = 'reservist' and n.access_until is null then perform app.fail('INVALID','למילואימניק חייבים לקבוע תאריך סיום גישה.'); end if;
  if n.role = 'team_lead' and n.team_id is null then perform app.fail('INVALID','למפקד צוות חייבים לבחור צוות.'); end if;
  if exists (select 1 from app.profiles where phone = n.phone and id <> p_id) then
    perform app.fail('INVALID','כבר קיים משתמש עם מספר הטלפון הזה.');
  end if;
  if not is_new and r.role = 'manager' and r.active and (n.role <> 'manager' or not n.active)
     and not exists (select 1 from app.profiles where role='manager' and active and id <> p_id) then
    perform app.fail('INVALID','זה המנהל הפעיל היחיד. מנה קודם מנהל נוסף.');
  end if;

  if is_new then
    insert into app.profiles (id, full_name, role, team_id, phone, email, active, access_until, perms, job)
    values (n.id, n.full_name, n.role, n.team_id, n.phone, n.email, n.active, n.access_until, n.perms, n.job);
  else
    -- השבתה או החלפת טלפון מנתקות מיד את כל המכשירים
    if (r.active and not n.active) or r.phone <> n.phone then
      n.sessions_revoked_at := now();
      update app.sessions set revoked_at = now() where profile_id = p_id and revoked_at is null;
    end if;
    update app.profiles set full_name=n.full_name, role=n.role, team_id=n.team_id, phone=n.phone, email=n.email,
      active=n.active, access_until=n.access_until, perms=n.perms, job=n.job, sessions_revoked_at=n.sessions_revoked_at where id = p_id;
  end if;
  return p_id;
end $$;

create or replace function public.claim_jobs(p_key text) returns jsonb language plpgsql
security definer set search_path = app, pg_temp as $$
declare pushes jsonb; weeks jsonb;
begin
  if not exists (select 1 from app.private where key = 'cron_key' and value = p_key) then perform app.fail('DENIED','מפתח שגוי'); end if;
  perform app.tick(now() at time zone 'Asia/Jerusalem');
  with n as (update app.notices set sent_at = now() where sent_at is null returning *)
  select coalesce(jsonb_agg(jsonb_build_object('title', n.title, 'body', n.body, 'url', n.url, 'ack', n.ack, 'sub', s.sub) order by n.id), '[]') into pushes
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

create or replace function public.can_photo(p_name text, p_write boolean) returns boolean language plpgsql stable
security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); r app.records;
begin
  if p_name !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}(\.jpg)?$' then return false; end if;
  select * into r from app.records where id = split_part(p_name,'/',1)::uuid;
  -- התמונות עולות לפני הפריט עצמו, ולכן מותר להעלות לפריט שעוד לא קיים
  if not found then return p_write; end if;
  if not p_write then
    -- הקבצים המצורפים של משימה חוזרת נשמרים אצל המשימה הראשונה, ומי שקיבל מופע מאוחר רואה אותם
    return app.can_read(p, r) or (r.kind = 'task' and exists (select 1 from app.records x where x.kind = 'task' and x.data->>'series' = coalesce(r.data->>'series', r.id::text) and app.can_read(p, x)
      and (x.data->'photos' @> jsonb_build_array(jsonb_build_object('id', left(split_part(p_name,'/',2), 36))) or x.data->'files' @> jsonb_build_array(jsonb_build_object('id', split_part(p_name,'/',2))))));
  end if;
  return app.can_manage(p, r) or (app.can_read(p, r) and (r.created_by = p.id or p.id = any(r.assignees)));
end $$;

create policy files_read on storage.objects for select to authenticated using (bucket_id = 'files' and public.can_photo(name, false));
create policy files_add on storage.objects for insert to authenticated with check (bucket_id = 'files' and public.can_photo(name, true));

do $$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app' or (n.nspname = 'public' and p.proname = 'set_availability') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;
grant execute on function public.set_availability(uuid, text, date, text) to authenticated;
