-- פעולות יומיות חוזרות. ההגדרה היא פריט מסוג routine, וכל יום נפתחת ממנה משימה נפרדת עם data.routine.

alter table app.records drop constraint records_kind_check, drop constraint status_fits_kind;
alter table app.records
  add constraint records_kind_check check (kind in ('task','doc','textile','report','meeting','inventory','move','file','routine')),
  add constraint status_fits_kind check (status = any (case kind
    when 'task' then array['open','received','in_progress','waiting_material','waiting_approval','done','cancelled']
    when 'textile' then array['in_progress','done','waiting_material','waiting_approval','cancelled']
    when 'doc' then array['recorded','approved']
    when 'report' then array['submitted','returned','approved']
    when 'meeting' then array['planned','held','cancelled']
    when 'inventory' then array['ok','repair','missing','worn','retired']
    when 'move' then array['requested','applied','rejected']
    when 'routine' then array['active','paused']
    else array['active'] end));
create index records_routine on app.records ((data->>'routine'), due_date) where kind = 'task';
create index records_fault on app.records ((data->>'fault')) where kind = 'task';

update app.settings set value = value || '{"routines":"פעולות יומיות"}' where key = 'presentation_template';

create or replace function app.has(p app.profiles, perm text) returns boolean language sql immutable as
$$ select p.role = 'manager' or (p.role = 'deputy' and case perm when 'move' then 'inventory' when 'routine' then 'task' else perm end = any(p.perms)) $$;

-- לפעולה יומית יש תזכורות משלה, ולכן התזכורות הרגילות של משימות מדלגות עליה
create or replace function app.task_open(r app.records) returns boolean language sql immutable as
$$ select r.kind = 'task' and r.deleted_at is null and r.status not in ('done','cancelled') and not r.data ? 'routine' $$;
create function app.run_open(r app.records) returns boolean language sql immutable as
$$ select r.kind = 'task' and r.deleted_at is null and r.status not in ('done','cancelled') and r.data ? 'routine' $$;

create function app.check_routine(p app.profiles, n app.records) returns app.records language plpgsql stable security definer set search_path = app, pg_temp as $$
declare d jsonb := n.data; hhmm text := '^([01][0-9]|2[0-3]):[0-5][0-9]$'; keep date := app.today() - 1;
begin
  if not app.has(p,'task') then perform app.fail('DENIED','רק מנהל יכול להגדיר פעולה חוזרת.'); end if;
  if jsonb_typeof(d->'days') is distinct from 'array' or d->'days' = '[]' or not d->'days' <@ '[0,1,2,3,4,5,6]' then perform app.fail('INVALID','בחר באילו ימים הפעולה מתבצעת.'); end if;
  if coalesce(d->>'start','') !~ hhmm or coalesce(d->>'due_time','') !~ hhmm then perform app.fail('INVALID','חסרה שעת ביצוע או שעה אחרונה לביצוע.'); end if;
  if d->>'due_time' <= d->>'start' then perform app.fail('INVALID','השעה האחרונה לביצוע צריכה להיות אחרי שעת הביצוע.'); end if;
  if n.assignees = '{}' then perform app.fail('INVALID','בחר מי אחראי על הפעולה.'); end if;
  if coalesce(d->>'rota','') not in ('fixed','day','week') then perform app.fail('INVALID','בחר אחראי קבוע או מתחלף.'); end if;
  if d->>'fix_to' is not null and not exists (select 1 from app.profiles where id::text = d->>'fix_to') then perform app.fail('INVALID','מי שמטפל בתקלות לא נמצא במערכת.'); end if;
  n.on_date := coalesce(n.on_date, app.today()); n.due_date := null; n.done_date := null;
  n.data := jsonb_strip_nulls(jsonb_build_object('days', d->'days', 'start', d->'start', 'due_time', d->'due_time', 'rota', d->'rota', 'fix_to', d->'fix_to', 'need_photo', coalesce(d->'need_photo' = 'true', false),
    'checklist', (select coalesce(jsonb_agg(jsonb_build_object('id', c->>'id', 'text', left(trim(c->>'text'),200)) order by i), '[]') from jsonb_array_elements(case when jsonb_typeof(d->'checklist') = 'array' then d->'checklist' else '[]' end) with ordinality t(c, i)
      where trim(coalesce(c->>'text','')) <> '' and c->>'id' ~ '^[0-9a-f-]{36}$'),
    -- החלפות ליום מסוים
    'roster', (select coalesce(jsonb_object_agg(e.key, e.value), '{}') from jsonb_each_text(case when jsonb_typeof(d->'roster') = 'object' then d->'roster' else '{}' end) e
      join app.profiles x on x.id::text = e.value where e.key ~ '^\d{4}-\d\d-\d\d$' and e.key >= keep::text)));
  return n;
end $$;

-- מי תורן ביום מסוים. זהה ל-dutyOn בצד האפליקציה.
create function app.duty(r app.records, d date) returns uuid language plpgsql stable security definer set search_path = app, pg_temp as $$
declare k int; n int := cardinality(r.assignees); w uuid; first uuid;
begin
  select id into w from app.profiles where id::text = r.data->'roster'->>d::text and active and coalesce(access_until >= d, true);
  if w is not null then return w; end if;
  k := case r.data->>'rota' when 'day' then (select count(*) from generate_series(r.on_date, d - 1, interval '1 day') g where r.data->'days' @> to_jsonb(extract(dow from g)::int))
    when 'week' then (app.week_start(d) - app.week_start(r.on_date)) / 7 else 0 end;
  for i in 0 .. n - 1 loop
    select x.id into w from app.profiles x where x.id = r.assignees[(k + i) % n + 1] and x.active and coalesce(x.access_until >= d, true);
    if w is null then continue; end if;
    first := coalesce(first, w);
    if r.data->>'rota' = 'fixed' or not exists (select 1 from app.profiles where id = w and avail = 'away' and coalesce(avail_until >= d, true)) then return w; end if;
  end loop;
  return coalesce(first, case when exists (select 1 from app.profiles where id = r.created_by and active) then r.created_by else app.manager() end);
end $$;

-- פותח או מעדכן את המשימה של היום לפי ההגדרה הנוכחית
create function app.open_run(r app.records, p_now timestamp) returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare d date := p_now::date; v uuid := md5('routine:' || r.id || ':' || d)::uuid; t app.records; who uuid; guests uuid[];
  want boolean := r.status = 'active' and r.deleted_at is null and r.data->'days' @> to_jsonb(extract(dow from d)::int) and r.on_date <= d; nd jsonb;
begin
  select * into t from app.records where id = v;
  if not want then
    if app.run_open(t) then update app.records set status = 'cancelled', updated_by = r.updated_by where id = v; end if;
    return;
  end if;
  if t.id is not null and not app.run_open(t) and not (t.status = 'cancelled' and not t.data ? 'missed' and t.deleted_at is null) then return; end if;
  -- פעולה שהוגדרה אחרי השעה האחרונה מתחילה מהפעם הבאה
  if t.id is null and p_now::time >= (r.data->>'due_time')::time and (r.updated_at at time zone 'Asia/Jerusalem')::date = d then return; end if;
  who := app.duty(r, d);
  guests := array(select id from app.profiles where id = who and role = 'reservist');
  nd := jsonb_build_object('routine', r.id, 'priority', 'normal', 'start', r.data->'start', 'due_time', r.data->'due_time', 'need_photo', r.data->'need_photo', 'checklist', coalesce(r.data->'checklist', '[]'));
  if t.id is null then
    insert into app.records (id, kind, title, body, status, team_id, on_date, due_date, assignees, shared_with, sensitive, data, created_by, updated_by)
    values (v, 'task', r.title, r.body, 'open', r.team_id, d, d, array[who], guests, r.sensitive, nd || '{"acks":{},"log":[]}', r.created_by, r.created_by) on conflict (id) do nothing;
  elsif (t.title, t.body, t.status, t.team_id, t.assignees, t.sensitive, t.data) is distinct from (r.title, r.body, 'open'::text, r.team_id, array[who], r.sensitive, t.data || nd) then
    update app.records set title = r.title, body = r.body, status = 'open', team_id = r.team_id, assignees = array[who], shared_with = guests, sensitive = r.sensitive, data = data || nd, updated_by = r.updated_by where id = v;
  end if;
end $$;
create function app.routine_changed() returns trigger language plpgsql security definer set search_path = app, pg_temp as $$
begin
  if new.kind = 'routine' then perform app.open_run(new, now() at time zone 'Asia/Jerusalem'); end if;
  return null;
end $$;
create trigger routine_changed after insert or update on app.records for each row execute function app.routine_changed();

create function app.photo_ids(j jsonb) returns uuid[] language sql immutable as $$
  select coalesce(array_agg((x->>'id')::uuid), '{}') from jsonb_array_elements(case when jsonb_typeof(j) = 'array' then j else '[]' end) x where x->>'id' ~ '^[0-9a-f-]{36}$' $$;
create function app.photo_refs(p_rec uuid, j jsonb) returns jsonb language sql immutable as $$
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', x, 'type', 'product', 'rec', p_rec))), '[]') from unnest(app.photo_ids(j)) x $$;

-- אישור ביצוע: סימון כל הסעיפים, פתיחת משימות טיפול לתקלות והודעה מיידית למנהל
create function app.finish_run(p app.profiles, r app.records, x jsonb, p_op uuid, p_at timestamptz) returns jsonb language plpgsql security definer set search_path = app, storage, pg_temp as $$
declare ts timestamptz := least(coalesce(p_at, now()), now()); loc timestamp; pics uuid[]; list jsonb; f record; v uuid; old app.records; fixer uuid; tasks uuid[] := '{}'; def app.records; bad int := 0; free text := left(trim(coalesce(x->>'fault','')), 2000); entry jsonb;
begin
  if not (p.id = any(r.assignees) or app.has(p,'task')) then perform app.fail('DENIED','רק האחראי היום או המנהל יכולים לאשר ביצוע.'); end if;
  if r.status = 'done' then
    if r.data->'log' @> jsonb_build_array(jsonb_build_object('id', x->>'id')) then return jsonb_build_object('record', app.rec_json(r)); end if;
    perform app.fail('INVALID','הפעולה של היום כבר אושרה.');
  end if;
  if ts < r.created_at then ts := now(); end if;
  loc := ts at time zone 'Asia/Jerusalem';
  if r.status = 'cancelled' and not (r.data ? 'missed' and loc::date = r.due_date) or loc::date > r.due_date then perform app.fail('INVALID','היום הזה כבר נסגר, והפעולה נרשמה כלא בוצעה.'); end if;
  if exists (select 1 from jsonb_array_elements(r.data->'checklist') c where jsonb_typeof(x->'items'->(c->>'id')->'ok') is distinct from 'boolean') then
    perform app.fail('INVALID','נשארו סעיפים שלא סומנו. סמן כל סעיף כתקין או תקול.');
  end if;
  select coalesce(array_agg(i), '{}') into pics from (select unnest(app.photo_ids(x->'photos')) i union select unnest(app.photo_ids(e.value->'photos')) from jsonb_each(coalesce(x->'items','{}')) e) q;
  if r.data->'need_photo' = 'true' and not exists (select 1 from storage.objects where bucket_id = 'photos' and name = any(array(select r.id || '/' || i || '.jpg' from unnest(pics) i))) then
    perform app.fail('INVALID','חסרה תמונה. צלם ושלח שוב.');
  end if;
  select coalesce(jsonb_agg(jsonb_strip_nulls(c || jsonb_build_object('done', true, 'ok', i.v->'ok', 'by', p.id, 'at', ts, 'note', nullif(left(trim(coalesce(i.v->>'note','')),500),''), 'photos', nullif(app.photo_refs(null, i.v->'photos'), '[]'))) order by o), '[]') into list
    from jsonb_array_elements(r.data->'checklist') with ordinality t(c, o) cross join lateral (select x->'items'->(c->>'id') v) i;

  select * into def from app.records where id = (r.data->>'routine')::uuid;
  select id into fixer from app.profiles where id::text = def.data->>'fix_to' and active and coalesce(access_until >= app.today(), true);
  fixer := coalesce(fixer, (select id from app.profiles where id = r.created_by and active), app.manager());
  for f in select c->>'id' k, 'תקלה: ' || (c->>'text') title, coalesce(c->>'note', '') note, c->'photos' photos from jsonb_array_elements(list) c where c->'ok' = 'false'
      union all select null, 'תקלה: ' || r.title, free, x->'photos' where free <> '' loop
    bad := bad + 1; old := null;
    entry := jsonb_strip_nulls(jsonb_build_object('id', gen_random_uuid(), 'by', p.id, 'name', p.full_name, 'at', ts, 'text', 'דווח שוב' || coalesce(': ' || nullif(f.note,''), ''), 'photos', nullif(app.photo_refs(r.id, f.photos), '[]')));
    if f.k is not null then
      select * into old from app.records t where t.data->>'fault' = def.id || ':' || f.k and app.task_open(t) order by created_at desc limit 1 for update;
    end if;
    if old.id is not null then
      -- התקלה כבר בטיפול: מוסיפים ליומן שלה ולא פותחים כפילות
      update app.records set data = data || jsonb_build_object('log', coalesce(data->'log','[]') || jsonb_build_array(entry), 'from', coalesce(data->'from','[]') || to_jsonb(r.id)), updated_by = p.id where id = old.id;
      tasks := tasks || old.id;
    else
      v := md5('fault:' || r.id || ':' || coalesce(f.k, 'free'))::uuid;
      insert into app.records (id, kind, title, body, status, team_id, assignees, shared_with, sensitive, data, created_by, updated_by)
      values (v, 'task', left(f.title,200), coalesce(nullif(f.note,''), 'דווחה תקלה בפעולה היומית.') || E'\nדווח על ידי ' || p.full_name || ', ' || to_char(loc, 'FMDD.FMMM HH24:MI') || ', במסגרת ' || r.title || '.', 'open',
        coalesce((select team_id from app.profiles where id = fixer), r.team_id), array[fixer], array(select id from app.profiles where id = fixer and role = 'reservist'), r.sensitive,
        jsonb_strip_nulls(jsonb_build_object('priority', 'high', 'fault', def.id || ':' || coalesce(f.k, r.id::text), 'from', jsonb_build_array(r.id), 'links', jsonb_build_array(r.id), 'photos', nullif(app.photo_refs(r.id, f.photos), '[]'))) || '{"acks":{}}'
          || jsonb_build_object('log', jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'name', p.full_name, 'by', p.id, 'at', ts, 'status', 'open'))),
        r.created_by, p.id) on conflict (id) do nothing;
      tasks := tasks || v;
    end if;
  end loop;

  update app.records set status = 'done', done_date = loc::date, updated_by = p.id, last_op = p_op, data = (data - 'missed') || jsonb_build_object('checklist', list, 'done_time', to_char(loc,'HH24:MI'), 'faults', bad, 'links', to_jsonb(tasks),
      'acks', coalesce(data->'acks','{}') || jsonb_build_object(p.id::text, ts), 'done_by', p.id,
      'log', coalesce(data->'log','[]') || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('id', x->>'id', 'by', p.id, 'name', p.full_name, 'at', ts, 'status', 'done', 'text', nullif(left(concat_ws(E'\n', nullif(trim(coalesce(x->>'note','')),''), 'תקלה: ' || nullif(free,'')),4000),''), 'photos', nullif(app.photo_refs(null, x->'photos'),'[]')))))
    where id = r.id;
  insert into app.notices (key, profile_id, title, body, url)
  select 'rundone:' || r.id || ':' || b, b, 'בוצע: ' || app.task_title(r), p.full_name || ', בשעה ' || to_char(loc,'HH24:MI') || case bad when 0 then '' when 1 then '. דווחה תקלה אחת' else '. דווחו ' || bad || ' תקלות' end, 'r/' || r.id
  from app.task_bosses(r, true) b where b <> p.id on conflict do nothing;
  select * into r from app.records where id = r.id;
  return jsonb_build_object('record', app.rec_json(r));
end $$;

create function app.tick_routines(p_now timestamp) returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare d date := p_now::date; at time := p_now::time; r app.records;
begin
  -- יום שעבר בלי אישור נסגר כ"לא בוצע"
  update app.records t set status = 'cancelled', data = data || '{"missed":true}', updated_by = created_by where app.run_open(t) and t.due_date < d;
  for r in select * from app.records x where x.kind = 'routine' and x.deleted_at is null and x.status = 'active'
      and not exists (select 1 from app.records t where t.id = md5('routine:' || x.id || ':' || d)::uuid) loop
    perform app.open_run(r, p_now);
    insert into app.notices (key, profile_id, title, body, url)
    select 'runaway:' || t.id || ':' || b, b, 'האחראי לא זמין היום: ' || app.task_title(t), x.full_name || '. אפשר לבחור מחליף', 'r/' || t.id
    from app.records t join app.profiles x on x.id = t.assignees[1] and x.avail = 'away' and coalesce(x.avail_until >= d, true), app.task_bosses(t, true) b
    where t.id = md5('routine:' || r.id || ':' || d)::uuid and app.run_open(t) on conflict do nothing;
  end loop;
  insert into app.notices (key, profile_id, title, body, url)
  select 'rungo:' || t.id || ':' || x.id, x.id, 'הגיע הזמן: ' || app.task_title(t), 'לבצע ולאשר עד ' || (t.data->>'due_time'), 'r/' || t.id
  from app.records t join app.profiles x on x.id = any(t.assignees) and x.active
  where app.run_open(t) and t.due_date = d and at >= (t.data->>'start')::time and at < (t.data->>'due_time')::time on conflict do nothing;
  insert into app.notices (key, profile_id, title, body, url)
  select 'runlate:' || t.id || ':' || x.id, x.id, 'עוד לא אישרת ביצוע: ' || app.task_title(t), 'היה צריך לבצע עד ' || (t.data->>'due_time'), 'r/' || t.id
  from app.records t join app.profiles x on x.id = any(t.assignees) and x.active
  where app.run_open(t) and t.due_date = d and at >= (t.data->>'due_time')::time on conflict do nothing;
  insert into app.notices (key, profile_id, title, body, url)
  select 'runmiss:' || t.id || ':' || b, b, 'לא בוצע עד ' || (t.data->>'due_time') || ': ' || app.task_title(t), (select string_agg(full_name, ', ') from app.profiles where id = any(t.assignees)), 'r/' || t.id
  from app.records t, app.task_bosses(t, true) b
  where app.run_open(t) and t.due_date = d and at >= (t.data->>'due_time')::time and b <> all(t.assignees) on conflict do nothing;
end $$;
create or replace function app.tick(p_now timestamp) returns void language plpgsql security definer set search_path = app, pg_temp as $$
begin perform app.tick_reports(p_now); perform app.tick_tasks(p_now); perform app.tick_library(p_now); perform app.tick_routines(p_now); end $$;

select app.extend('public.save_record(uuid,int,jsonb,uuid,uuid[],timestamptz)', '    -- אישור קבלה, הערה וסימון סעיף רק מתווספים', '    if r.kind = ''task'' and r.data ? ''routine'' and not p_patch ? ''deleted'' then
      if p_patch ? ''run'' then return app.finish_run(p, r, p_patch->''run'', p_op, p_client_at); end if;
      perform app.fail(''INVALID'',''פעולה יומית מעדכנים דרך אישור הביצוע או בהגדרת הפעולה.'');
    end if;
');
select app.extend('public.save_record(uuid,int,jsonb,uuid,uuid[],timestamptz)', '  select coalesce(jsonb_object_agg(key,value),''{}'') into patch from jsonb_each(p_patch)', '  if coalesce(r.kind, p_patch->>''kind'') = ''task'' then p_patch := p_patch #- ''{data,routine}'' #- ''{data,fault}'' #- ''{data,from}'' #- ''{data,missed}''; end if;
');
select app.extend('public.save_record(uuid,int,jsonb,uuid,uuid[],timestamptz)', '  if n.kind = ''inventory'' then n := app.check_item', '  if n.kind = ''routine'' then n := app.check_routine(p, n); end if;
');
select app.extend('app.task_notices()', '  if tg_op = ''UPDATE'' then o := old; end if;', '  if new.data ? ''routine'' then return null; end if;
');
-- מי שמטפל בתקלה רואה את התמונות שצולמו בפעולה היומית
select app.extend('public.can_photo(text,boolean)', '    return app.can_read(p, r) or', '    if r.data ? ''routine'' and exists (select 1 from app.records x where x.kind = ''task'' and x.data->''from'' ? r.id::text and app.can_read(p, x)) then return true; end if;
');

do $$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app' loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;
