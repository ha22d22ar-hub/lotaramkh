-- ארבע התראות למשימה: בפתיחה, שבוע לפני, שלושה ימים לפני ויום לפני. בלי תזכורות ביום היעד, באיחור ועל אישור קבלה למי שמבצע.
CREATE OR REPLACE FUNCTION app.tick_tasks(p_now timestamp without time zone)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'app', 'pg_temp'
AS $function$
declare c jsonb := (select value from app.settings where key = 'tasks'); d date := p_now::date; at time := p_now::time; morning time := (c->>'morning')::time;
  r app.records; nx date; st date; step text;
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
      (r.data - array['log','acks','done_time','done_phone','result','review_note','checklist','photos','files']) || jsonb_strip_nulls(jsonb_build_object('series', coalesce(r.data->>'series', r.id::text), 'acks', '{}'::jsonb,
        'log', jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'name', 'נפתחה אוטומטית', 'at', now(), 'status', 'open')),
        'checklist', (select jsonb_agg(x - array['done','by','at'] order by i) from jsonb_array_elements(r.data->'checklist') with ordinality t(x, i)),
        'photos', (select jsonb_agg(jsonb_build_object('rec', r.id) || x order by i) from jsonb_array_elements(r.data->'photos') with ordinality t(x, i)),
        'files', (select jsonb_agg(jsonb_build_object('rec', r.id) || x order by i) from jsonb_array_elements(r.data->'files') with ordinality t(x, i)))),
      r.created_by, r.created_by) on conflict (id) do nothing;
    update app.records set data = data || '{"repeated":true}' where id = r.id;
  end loop;

  -- שבוע, שלושה ימים ויום לפני היעד. יחד עם ההתראה בפתיחה אלה ארבע ההתראות של מי שמבצע. שינוי מועד פותח סבב חדש.
  insert into app.notices (key, profile_id, title, body, url)
  select 'taskpre' || (t.due_date - d) || ':' || t.id || ':' || t.due_date || ':' || x.id, x.id,
    case t.due_date - d when 7 then 'נשאר שבוע: ' when 3 then 'נשארו 3 ימים: ' else 'נשאר יום: ' end || app.task_title(t), app.due_text(t), 'r/' || t.id
  from app.records t join app.profiles x on x.id = any(t.assignees) and x.active and coalesce(x.access_until >= d, true) and app.can_read(x, t)
  where app.task_open(t) and t.due_date - d in (7, 3, 1) and (t.created_at at time zone 'Asia/Jerusalem')::date < d
  on conflict do nothing;

  -- איחור: רק למי שפתח את המשימה ולמפקדים
  insert into app.notices (key, profile_id, title, body, url)
  select 'tasklateb:' || t.id || ':' || t.due_date || coalesce(t.data->>'due_time','') || ':' || b, b, 'באיחור: ' || app.task_title(t),
    concat_ws('. ', (select string_agg(full_name, ', ' order by full_name) from app.profiles where id = any(t.assignees)), app.due_text(t)), 'r/' || t.id
  from app.records t, app.task_bosses(t, true) b
  where app.task_open(t) and p_now >= t.due_date + coalesce((t.data->>'due_time')::interval, interval '24 hours') and b <> all(t.assignees)
  on conflict do nothing;

  -- מי שלא אישר קבלה: התראה למי שפתח את המשימה. בדחופה אחרי שעה.
  if at >= morning + interval '1 hour' then
    with miss as (
      select t.id, x.id person, x.full_name from app.records t join app.profiles x on x.id = any(t.assignees) and x.active and coalesce(x.access_until >= d, true) and app.can_read(x, t)
        join lateral (select max(created_at) at from app.notices where key like 'tasknew:' || t.id || ':%' and profile_id = x.id) s on true
      where app.task_open(t) and not coalesce(t.data->'acks' ? x.id::text, false)
        and s.at <= (p_now at time zone 'Asia/Jerusalem') - make_interval(hours => case t.data->>'priority' when 'urgent' then 1 else (c->>'ack_hours')::int end)
    )
    insert into app.notices (key, profile_id, title, body, url)
    select 'taskackb:' || t.id || ':' || b, b, 'לא אושרה קבלה: ' || app.task_title(t), (select string_agg(full_name, ', ' order by full_name) from miss where miss.id = t.id), 'r/' || t.id
    from app.records t, app.task_bosses(t, false) b where t.id in (select id from miss) and b <> all(t.assignees)
    on conflict do nothing;
  end if;

  -- סיכום בוקר למנהלים
  if at < '12:00' then
    insert into app.notices (key, profile_id, title, body, url)
    select 'morning:' || d || ':' || x.id, x.id, 'בוקר טוב. ' || case when s.today + s.late = 0 then 'אין לך משימות להיום' else concat_ws(', ', case when s.today > 0 then s.today || ' להיום' end, case when s.late > 0 then s.late || ' באיחור' end) end,
      concat_ws('. ', s.names, case when g.n > 0 then 'בכל המחלקה: ' || g.today || ' להיום, ' || g.late || ' באיחור' end), ''
    from app.profiles x
      cross join lateral (select count(*) filter (where t.due_date = d) today, count(*) filter (where t.due_date < d) late, left(string_agg(app.task_title(t), ', ' order by t.due_date, t.data->>'due_time'), 160) names
        from app.records t where app.task_open(t) and t.due_date <= d and x.id = any(t.assignees) and app.can_read(x, t)) s
      cross join lateral (select count(*) n, count(*) filter (where t.due_date = d) today, count(*) filter (where t.due_date < d) late
        from app.records t where x.role = 'manager' and app.task_open(t) and t.due_date <= d) g
    where x.role = 'manager' and x.active and coalesce(x.access_until >= d, true) and s.today + s.late + g.n > 0
    on conflict do nothing;
  end if;
end $function$;
