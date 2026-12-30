-- מערך מחזורי: דוחות, שיחות ומשימות שחוזרים לפי תדירות. האחריות שייכת לתפקיד, והאדם הוא מי שמחזיק בו עכשיו.
-- השמות והתדירויות הם נתונים ולא קוד. שני תפקידים מוכרים למערכת לפי key: commander (רואה הכול) ו-admin (מגדיר הכול).
create table app.posts (
  id uuid primary key default gen_random_uuid(), key text unique, name text not null check (length(btrim(name)) between 2 and 60),
  holder uuid references app.profiles, team_id uuid references app.teams, pos int not null default 100, version int not null default 1,
  check (holder is null or team_id is null));
create table app.post_terms (id bigint generated always as identity primary key, post_id uuid not null references app.posts, who text not null, from_at timestamptz not null default now(), to_at timestamptz, by_name text not null default '');
create table app.cycles (
  id uuid primary key default gen_random_uuid(), key text unique, title text not null check (length(btrim(title)) between 2 and 160), kind text not null check (kind in ('report','talk','task')),
  owner_post uuid not null references app.posts, ok_post uuid references app.posts, help_post uuid references app.posts, help_text text not null default '',
  every text not null check (every in ('week','week2','week3','month','month2','quarter','half')), first_on date, from_on date, due_time time,
  warn_owner int[] not null default '{}', warn_ok int[] not null default '{}', warn_at time not null default '08:00',
  auto text, link text not null default '', secret boolean not null default false, see_posts uuid[] not null default '{}', note text not null default '',
  pos int not null default 100, active boolean not null default true, version int not null default 1);
comment on column app.cycles.auto is 'סוג דוח קיים שהגשתו מסמנת הגשה; stock להשוואת מלאי; clear לשינויים בסיווגים; sheet לטבלת ספירה';
comment on column app.cycles.from_on is 'לא נוצרים מופעים לפני התאריך הזה, כדי ששינוי תדירות או הפעלה מחדש לא ייצרו איחורים מהעבר';
create table app.cycle_runs (
  id uuid primary key default gen_random_uuid(), cycle_id uuid not null references app.cycles, slot date not null, due date not null, state text not null default 'open' check (state in ('open','sent','done')),
  sent_by uuid references app.profiles, sent_at timestamptz, sent_note text not null default '', rec uuid references app.records, back_note text not null default '',
  ok_by uuid references app.profiles, ok_at timestamptz, ok_note text not null default '', help_by uuid references app.profiles, help_at timestamptz,
  files jsonb not null default '[]', sheet jsonb, snap jsonb, version int not null default 1, unique (cycle_id, slot));
create index on app.cycle_runs (due) where state <> 'done';
create table app.cycle_log (id bigint generated always as identity primary key, run_id uuid not null, cycle_id uuid not null references app.cycles, at timestamptz not null default clock_timestamp(),
  by_id uuid references app.profiles, by_name text not null, post text not null default '', action text not null, note text not null default '');
create index on app.cycle_log (run_id, id);
create trigger no_delete before delete on app.posts for each row execute function app.forbid();
create trigger no_delete before delete on app.cycles for each row execute function app.forbid();
create trigger immutable before delete or update on app.cycle_log for each row execute function app.forbid();
alter table app.posts enable row level security; alter table app.post_terms enable row level security; alter table app.cycles enable row level security; alter table app.cycle_runs enable row level security; alter table app.cycle_log enable row level security;

-- ───────────── תפקידים ─────────────
create function app.post_people(p_post uuid) returns uuid[] language sql stable security definer set search_path = app, pg_temp as $$
  select coalesce(array_agg(x.id order by x.full_name), '{}') from posts o join profiles x on (x.id = o.holder or x.team_id = o.team_id) where o.id = p_post and x.active and coalesce(x.access_until >= today(), true) $$;
create function app.has_post(p app.profiles, p_post uuid) returns boolean language sql stable security definer set search_path = app, pg_temp as $$ select coalesce(p.id = any(app.post_people(p_post)), false) $$;
create function app.has_post(p app.profiles, p_key text) returns boolean language sql stable security definer set search_path = app, pg_temp as $$ select coalesce((select app.has_post(p, id) from app.posts where key = p_key), false) $$;
-- תפקיד בלי מחזיק פעיל: ההתראות הולכות למנהל האפליקציה, כדי ששום דבר לא ייפול בין הכיסאות
create function app.post_tell(p_post uuid) returns uuid[] language sql stable security definer set search_path = app, pg_temp as $$
  select case when p_post is null then '{}' when cardinality(app.post_people(p_post)) > 0 then app.post_people(p_post)
    else (select coalesce(nullif(app.post_people((select id from app.posts where key = 'admin')), '{}'), array(select id from app.profiles where owner and active))) end $$;
create function app.post_who(p_post uuid) returns text language sql stable security definer set search_path = app, pg_temp as $$
  select case when cardinality(post_people(o.id)) = 0 then '' when o.team_id is not null then 'כל הצוות' else (select full_name from profiles where id = o.holder) end from posts o where o.id = p_post $$;
create function app.post_text(p_post uuid) returns text language sql stable security definer set search_path = app, pg_temp as $$
  select o.name || ' (' || coalesce(nullif(app.post_who(o.id), ''), 'אין מחזיק') || ')' from app.posts o where o.id = p_post $$;
create function app.cycle_admin(p app.profiles) returns boolean language sql stable security definer set search_path = app, pg_temp as $$ select coalesce(p.owner, false) or app.has_post(p, 'admin') $$;
create function app.cycle_all(p app.profiles) returns boolean language sql stable security definer set search_path = app, pg_temp as $$ select app.cycle_admin(p) or app.has_post(p, 'commander') $$;
-- פריט רגיש: התוכן פתוח רק לאחראי, למאשר ולמי שהוגדר במפורש. מנהל האפליקציה רואה רק מצב ומועדים.
create function app.opens_cycle(p app.profiles, c app.cycles) returns boolean language sql stable security definer set search_path = app, pg_temp as $$
  select app.has_post(p, c.owner_post) or app.has_post(p, c.ok_post) or exists (select 1 from unnest(c.see_posts) x where app.has_post(p, x)) or (not c.secret and (app.has_post(p, c.help_post) or app.cycle_all(p))) $$;
create function app.sees_cycle(p app.profiles, c app.cycles) returns boolean language sql stable security definer set search_path = app, pg_temp as $$ select app.opens_cycle(p, c) or app.cycle_all(p) $$;

-- ───────────── מועדים ─────────────
create function app.cycle_next(p_every text, p_first date, p_after date) returns date language plpgsql immutable set search_path = app, pg_temp as $$
declare w int := case p_every when 'week' then 7 when 'week2' then 14 when 'week3' then 21 end; m int := case p_every when 'month' then 1 when 'month2' then 2 when 'quarter' then 3 when 'half' then 6 end; k int; d date;
begin
  if p_after < p_first then return p_first; end if;
  if w is not null then return p_first + ((p_after - p_first) / w + 1) * w; end if;
  -- תמיד מהתאריך הראשון, כדי ש-31 בחודש לא יזלוג ל-28 אחרי פברואר
  k := greatest(((extract(year from p_after) - extract(year from p_first)) * 12 + extract(month from p_after) - extract(month from p_first))::int / m - 1, 0);
  loop d := (p_first + make_interval(months => k * m))::date; exit when d > p_after; k := k + 1; end loop;
  return d;
end $$;
create function app.make_runs(p_day date) returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare c app.cycles; d date; lim date;
begin
  perform pg_advisory_xact_lock(7201);
  for c in select * from app.cycles where active and first_on is not null loop
    lim := p_day + 1 + greatest(coalesce((select max(x) from unnest(c.warn_owner || c.warn_ok) x), 0), 0);
    select greatest(max(slot), c.from_on - 1, c.first_on - 1) into d from app.cycle_runs where cycle_id = c.id;
    -- תמיד יש מופע עתידי פתוח, גם כשהקרוב נסגר מוקדם
    while not exists (select 1 from app.cycle_runs where cycle_id = c.id and slot >= lim) or not exists (select 1 from app.cycle_runs where cycle_id = c.id and slot > p_day and state = 'open') loop
      d := app.cycle_next(c.every, c.first_on, d);
      insert into app.cycle_runs (cycle_id, slot, due) values (c.id, d, d) on conflict do nothing;
    end loop;
  end loop;
end $$;
create function app.now_il() returns timestamp language sql stable as $$ select now() at time zone 'Asia/Jerusalem' $$;
create function app.run_late(r app.cycle_runs, c app.cycles, p_now timestamp) returns boolean language sql immutable set search_path = app, pg_temp as $$ select r.state <> 'done' and p_now >= case when c.due_time is null then (r.due + 1)::timestamp else r.due + c.due_time end $$;
create function app.days_ago(n int) returns text language sql immutable as $$ select case when n <= 0 then 'היום' when n = 1 then 'לפני יום' when n = 2 then 'לפני יומיים' else 'לפני ' || n || ' ימים' end $$;
create function app.days_to(n int) returns text language sql immutable as $$ select case n when 0 then 'היום' when 1 then 'מחר' when 2 then 'בעוד יומיים' when 7 then 'בעוד שבוע' when 14 then 'בעוד שבועיים' else 'בעוד ' || n || ' ימים' end $$;
-- הסבר ברור של מה התפספס, מנקודת המבט של המאשר או של האחראי
create function app.late_text(r app.cycle_runs, c app.cycles, p_day date, p_ok boolean) returns text language sql stable security definer set search_path = app, pg_temp as $$
  select case when c.ok_post = c.owner_post or not p_ok and c.ok_post is null then 'חרגת מהזמן. עוד לא סומן שזה בוצע.'
    when not p_ok then 'חרגת מהזמן. עוד לא ' || case c.kind when 'report' then 'הגשת.' else 'סימנת ביצוע.' end
    when r.state = 'sent' then 'חרגת מהזמן. ' || case c.kind when 'report' then 'הדוח הוגש' else 'הביצוע סומן' end || ', אבל עוד לא אישרת.'
    else 'עבר הזמן. ' || app.post_text(c.owner_post) || case c.kind when 'report' then ' עוד לא הגיש את הדוח' else ' עוד לא סימן ביצוע' end || ', ולכן גם האישור שלך חסר.' end
    || ' היעד היה ' || to_char(r.due, 'DD.MM.YYYY') || ', ' || app.days_ago(p_day - r.due) || '.' $$;
create function app.log_run(p app.profiles, r app.cycle_runs, p_post text, p_action text, p_note text) returns void language sql security definer set search_path = app, pg_temp as $$
  insert into app.cycle_log (run_id, cycle_id, by_id, by_name, post, action, note) values (r.id, r.cycle_id, p.id, coalesce(p.full_name, 'מערכת'), coalesce(p_post, ''), p_action, left(coalesce(p_note, ''), 1000)) $$;
-- על מסך נעול לא כתוב שם של פריט רגיש
create function app.cycle_name(c app.cycles) returns text language sql immutable as $$ select case when c.secret then 'דוח רגיש' else c.title end $$;

create function app.tick_cycles(p_now timestamp) returns void language plpgsql security definer set search_path = app, pg_temp as $$
begin
  perform app.make_runs(p_now::date);
  insert into app.notices (key, profile_id, title, body, url)
  select 'cyc:' || r.id || ':' || r.due || ':o' || d || ':' || x, x, left(app.cycle_name(c) || ': ' || app.days_to(d), 200),
    case when c.ok_post = c.owner_post then 'לסמן שזה בוצע' when c.kind = 'report' then 'להגיש' else 'לבצע ולסמן' end || ' עד ' || to_char(r.due, 'DD.MM') || coalesce(' בשעה ' || to_char(c.due_time, 'HH24:MI'), '') || '.', 'cycles/' || r.id
  from app.cycle_runs r join app.cycles c on c.id = r.cycle_id, unnest(c.warn_owner) d, unnest(app.post_tell(c.owner_post)) x
  where c.active and r.state = 'open' and p_now::date = r.due - d and p_now::time >= c.warn_at on conflict do nothing;
  -- מי שעוזר: מקבל את אותן התראות, עם מה שהוא צריך לעשות
  insert into app.notices (key, profile_id, title, body, url)
  select 'cyc:' || r.id || ':' || r.due || ':h' || d || ':' || x, x, left(app.cycle_name(c) || ': ' || app.days_to(d), 200),
    case when c.help_text <> '' then 'לסימון שלך: ' || c.help_text || '. ' else '' end || 'באחריות ' || app.post_text(c.owner_post) || ', ' || to_char(r.due, 'DD.MM') || '.', 'cycles/' || r.id
  from app.cycle_runs r join app.cycles c on c.id = r.cycle_id, unnest(c.warn_owner) d, unnest(app.post_tell(c.help_post)) x
  where c.active and r.state = 'open' and r.help_at is null and p_now::date = r.due - d and p_now::time >= c.warn_at on conflict do nothing;
  insert into app.notices (key, profile_id, title, body, url)
  select 'cyc:' || r.id || ':' || r.due || ':a' || d || ':' || x, x, left(app.cycle_name(c) || ': ' || app.days_to(d), 200),
    case r.state when 'sent' then case c.kind when 'report' then 'הוגש' else 'סומן שבוצע' end || ', ומחכה לאישור שלך.' else case c.kind when 'report' then 'עוד לא הוגש' else 'עוד לא סומן שבוצע' end || '. באחריות ' || app.post_text(c.owner_post) || '.' end
      || ' היעד ' || to_char(r.due, 'DD.MM') || ', עוד לא עבר הזמן.', 'cycles/' || r.id
  from app.cycle_runs r join app.cycles c on c.id = r.cycle_id, unnest(c.warn_ok) d, unnest(app.post_tell(c.ok_post)) x
  where c.active and c.ok_post <> c.owner_post and r.state <> 'done' and p_now::date = r.due - d and p_now::time >= c.warn_at on conflict do nothing;
  insert into app.notices (key, profile_id, title, body, url)
  select 'cyclate:' || r.id || ':' || r.due || ':' || x.id, x.id, left('באיחור: ' || app.cycle_name(c), 200), app.late_text(r, c, p_now::date, x.ok), 'cycles/' || r.id
  from app.cycle_runs r join app.cycles c on c.id = r.cycle_id, lateral (
    select i id, true ok from unnest(app.post_tell(c.ok_post)) i union all select i, false from unnest(app.post_tell(c.owner_post)) i where r.state = 'open' and not i = any(app.post_tell(c.ok_post))) x
  where c.active and app.run_late(r, c, p_now) and p_now::time >= '07:00' on conflict do nothing;
end $$;
do $do$ declare s text := pg_get_functiondef('app.tick(timestamp)'::regprocedure); a text := 'perform app.tick_day(p_now);'; begin
  if array_length(string_to_array(s, a), 1) <> 2 then raise exception 'tick'; end if;
  execute replace(s, a, a || ' perform app.tick_cycles(p_now);');
end $do$;

do $do$ declare s text := pg_get_functiondef('app.boss_notice()'::regprocedure); a text := 'when ''plans'' then ''תוכניות 2027'''; begin
  if array_length(string_to_array(s, a), 1) <> 2 then raise exception 'boss_notice'; end if;
  execute replace(s, a, a || ' when ''posts'' then ''תפקיד'' when ''cycles'' then ''פריט בלוח המחזורי''');
end $do$;

-- ───────────── מה שמגיע לכל מסך ─────────────
-- האדום של המאשר, כולל דוחות רגילים שהוגשו ולא אושרו עד סוף היום
create function app.cycle_meta(p app.profiles) returns jsonb language sql stable security definer set search_path = app, pg_temp as $$
  with c as materialized (select c.* from cycles c where c.active and sees_cycle(p, c)),
  r as materialized (select x.id, x.state, x.due, x.help_at, c.title, c.ok_post = c.owner_post self, has_post(p, c.owner_post) own, has_post(p, c.ok_post) ok, has_post(p, c.help_post) and c.help_text <> '' help, run_late(x, cc, now_il()) late,
      late_text(x, cc, today(), has_post(p, c.ok_post)) txt from c join cycles cc on cc.id = c.id join cycle_runs x on x.cycle_id = c.id where x.state <> 'done'),
  old as (select r.id, r.title, r.on_date from records r where has_post(p, 'commander') and r.kind = 'report' and r.status = 'submitted' and r.deleted_at is null and r.on_date < today() and r.on_date > today() - 60 and not coalesce((r.data->>'dept')::boolean, false)
    and not exists (select 1 from cycle_runs z where z.rec = r.id and z.state <> 'done'))
  select case when exists (select 1 from c) or cycle_all(p) then jsonb_build_object('all', cycle_all(p), 'admin', cycle_admin(p), 'ok', cycle_all(p) or exists (select 1 from c where has_post(p, ok_post)),
    'wait', (select count(*) from r where ok and (state = 'sent' or self and due <= today())),
    'mine', (select count(*) from r where (own and not self and state = 'open' and due <= today() + 7) or help and help_at is null and due <= today() + 7),
    'red', (select coalesce(jsonb_agg(jsonb_build_object('url', u, 'title', t, 'text', x) order by d), '[]') from (
      select 'cycles/' || id u, title t, txt x, due d from r where late and (ok or own and state = 'open')
      union all select 'r/' || id, title, 'חרגת מהזמן. הדוח הוגש ב-' || to_char(on_date, 'DD.MM.YYYY') || ', אבל עוד לא אישרת אותו.', on_date from old) q),
    'empty', case when cycle_admin(p) then (select coalesce(jsonb_agg(o.name order by o.pos, o.name), '[]') from posts o where cardinality(post_people(o.id)) = 0 and exists (select 1 from cycles x where x.active and o.id in (x.owner_post, x.ok_post, x.help_post))) else '[]' end) end $$;
select app.extend('public.sync_pull(bigint,text)', '''inbox'', app.inbox(p)', '''cycles'', app.cycle_meta(p), ');

create function app.run_json(r app.cycle_runs, c app.cycles, p app.profiles) returns jsonb language sql stable security definer set search_path = app, pg_temp as $$
  select jsonb_build_object('id', r.id, 'cycle', c.id, 'due', r.due, 'slot', r.slot, 'state', r.state, 'late', run_late(r, c, now_il()), 'why', case when run_late(r, c, now_il()) then late_text(r, c, today(), has_post(p, c.ok_post) or not has_post(p, c.owner_post)) end, 'version', r.version, 'sent_at', r.sent_at, 'ok_at', r.ok_at, 'help_at', r.help_at,
    'sent_by', (select full_name from profiles where id = r.sent_by), 'ok_by', (select full_name from profiles where id = r.ok_by), 'help_by', (select full_name from profiles where id = r.help_by), 'rec', r.rec)
    || case when opens_cycle(p, c) then jsonb_build_object('sent_note', r.sent_note, 'ok_note', r.ok_note, 'back_note', r.back_note, 'files', r.files) else '{}' end $$;
create function app.cycle_json(c app.cycles, p app.profiles) returns jsonb language sql stable security definer set search_path = app, pg_temp as $$
  select to_jsonb(c) - 'from_on' - 'key' || jsonb_build_object('own', has_post(p, c.owner_post), 'ok', has_post(p, c.ok_post), 'help', has_post(p, c.help_post), 'open', opens_cycle(p, c),
    'owner_text', post_text(c.owner_post), 'ok_text', post_text(c.ok_post), 'help_name', post_text(c.help_post)) $$;
create function public.list_cycles() returns jsonb language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me();
begin
  if not (app.cycle_all(p) or exists (select 1 from app.cycles c where c.active and app.sees_cycle(p, c))) then perform app.fail('DENIED','אין לך תפקיד במערך הזה.'); end if;
  perform app.make_runs(app.today());
  return jsonb_build_object('admin', app.cycle_admin(p), 'all', app.cycle_all(p),
    'cycles', (select coalesce(jsonb_agg(app.cycle_json(c, p) order by c.pos, c.title), '[]') from app.cycles c where app.sees_cycle(p, c) and (c.active or app.cycle_admin(p))),
    'runs', (select coalesce(jsonb_agg(app.run_json(r, c, p) order by r.due), '[]') from app.cycle_runs r join app.cycles c on c.id = r.cycle_id
      where c.active and app.sees_cycle(p, c) and (r.state <> 'done' or r.id = (select z.id from app.cycle_runs z where z.cycle_id = c.id and z.state = 'done' order by z.slot desc limit 1))),
    'posts', case when app.cycle_admin(p) then (select jsonb_agg(to_jsonb(o) || jsonb_build_object('who', app.post_who(o.id), 'terms', (select coalesce(jsonb_agg(jsonb_build_object('who', t.who, 'from', t.from_at, 'to', t.to_at) order by t.id desc), '[]') from app.post_terms t where t.post_id = o.id),
      'open', (select count(*) from app.cycle_runs r join app.cycles c on c.id = r.cycle_id where c.active and r.state = 'open' and c.owner_post = o.id)) order by o.pos, o.name) from app.posts o) else '[]' end);
end $$;

-- מלאי מול מצאי, ישר מרשימות המלאי. "נספר" הוא הספירה האחרונה מתחילת החודש הקודם; בלי ספירה המצאי לא ידוע.
create function app.stock_compare() returns jsonb language sql stable security definer set search_path = app, pg_temp as $$
  with i as (select r.id, r.title, r.team_id, num(r.data, 'qty') qty, coalesce(num(r.data, 'repair'), 0) rep, coalesce(r.data->>'unit', '') unit, m.book, m.have, m.on_date from records r
    left join lateral (select num(m.data->'before', 'qty') book, num(m.data, 'qty') have, m.on_date from records m where m.kind = 'move' and m.status = 'applied' and m.deleted_at is null and m.data->>'type' = 'count' and m.data->>'item' = r.id::text
      and m.on_date >= (date_trunc('month', today()) - interval '1 month')::date order by m.on_date desc, m.seq desc limit 1) m on true
    where r.kind = 'inventory' and r.deleted_at is null and r.status <> 'retired'),
  s as (select r.on_date, r.data->'counts' l from records r where r.kind = 'report' and r.deleted_at is null and r.data->>'report_type' = 'stock' order by r.on_date desc, r.seq desc limit 1)
  select jsonb_build_object('at', now(),
    'teams', (select coalesce(jsonb_agg(to_jsonb(t) order by t.team), '[]') from (select coalesce((select name from teams where id = i.team_id), 'בלי צוות') team, count(*) items, sum(qty) qty, sum(rep) repair, count(have) counted, count(*) filter (where have is distinct from book and have is not null) diff,
      coalesce((select sum(z.qty) from signout_items z join signouts g on g.id = z.signout_id where g.team_id is not distinct from i.team_id and z.back_at is null), 0) signed from i group by i.team_id) t),
    'diff', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'title', title, 'book', book, 'have', have, 'unit', unit, 'on', on_date) order by title), '[]') from i where have is not null and have is distinct from book),
    'fixed', (select jsonb_build_object('on', s.on_date, 'items', jsonb_array_length(s.l), 'short', (select coalesce(jsonb_agg(jsonb_build_object('title', e->>'name', 'book', e->'want', 'have', e->'have') order by e->>'name'), '[]')
      from jsonb_array_elements(s.l) e where num(e, 'want') is distinct from num(e, 'have') and num(e, 'have') is not null)) from s where jsonb_typeof(s.l) = 'array')) $$;
-- מה השתנה בסיווגים, בשיוכים ובהצהרות מאז האישור הקודם
create function app.clear_changes(p_since timestamptz) returns jsonb language sql stable security definer set search_path = app, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('at', a.at, 'by', a.actor_name, 'name', a.label, 'old', a.old, 'new', a.new) order by a.id desc), '[]') from (select * from audit_log a where a.at > p_since
    and (a.entity = 'clearances' or a.entity = 'plans' and a.entity_id in (select id::text from plan_rows where sheet = 'people')) order by a.id desc limit 200) a $$;

create function public.get_cycle_run(p_id uuid) returns jsonb language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); r app.cycle_runs; c app.cycles; since timestamptz; full_ boolean;
begin
  select * into r from app.cycle_runs where id = p_id; select * into c from app.cycles where id = r.cycle_id;
  if r.id is null then perform app.fail('GONE','הפריט לא נמצא. ייתכן שהתדירות שלו השתנתה.'); end if;
  if not app.sees_cycle(p, c) then
    perform app.log_run(p, r, '', 'blocked', 'ניסיון לפתוח'); return jsonb_build_object('denied', 'אין לך תפקיד בפריט הזה. הניסיון נרשם.');
  end if;
  full_ := app.opens_cycle(p, c);
  if c.secret and full_ and not exists (select 1 from app.cycle_log where run_id = r.id and by_id = p.id and action = 'view' and at > now() - interval '5 minutes') then perform app.log_run(p, r, '', 'view', ''); end if;
  select max(ok_at) into since from app.cycle_runs where cycle_id = c.id and state = 'done' and slot < r.slot;
  return jsonb_build_object('admin', app.cycle_admin(p), 'cycle', app.cycle_json(c, p), 'run', app.run_json(r, c, p), 'late_text', case when app.run_late(r, c, app.now_il()) then app.late_text(r, c, app.today(), app.has_post(p, c.ok_post)) end,
    'history', (select coalesce(jsonb_agg(app.run_json(x, c, p) order by x.slot desc), '[]') from (select * from app.cycle_runs where cycle_id = c.id and id <> r.id and slot < r.slot order by slot desc limit 60) x))
    || case when not full_ then '{}' else jsonb_build_object('log', (select coalesce(jsonb_agg(jsonb_build_object('at', l.at, 'by', l.by_name, 'post', l.post, 'action', l.action, 'note', l.note) order by l.id), '[]') from app.cycle_log l where l.run_id = r.id))
      || case c.auto when 'stock' then jsonb_build_object('stock', coalesce(r.snap, app.stock_compare()))
        when 'clear' then jsonb_build_object('since', since, 'changes', case when app.sees_clearance(p) then coalesce(r.snap, app.clear_changes(coalesce(since, now() - interval '30 days'))) end)
        -- בתחילת חודש מופיעים שמות הפריטים והתקן מהחודש הקודם, בלי הספירה
        when 'sheet' then jsonb_build_object('sheet', coalesce(r.sheet, (select jsonb_agg(e - 'have' - 'note' || '{"have":null}') from jsonb_array_elements((select x.sheet from app.cycle_runs x where x.cycle_id = c.id and x.slot < r.slot and x.sheet is not null order by x.slot desc limit 1)) e), '[]'))
        else '{}' end end;
end $$;

create function public.act_cycle(p_id uuid, p_base int, p_do text, p_note text, p_files jsonb) returns jsonb language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); r app.cycle_runs; c app.cycles; post uuid; txt text := left(btrim(coalesce(p_note, '')), 1000); self boolean; f jsonb := coalesce(p_files, '[]'); e jsonb;
begin
  select * into r from app.cycle_runs where id = p_id for update; select * into c from app.cycles where id = r.cycle_id;
  if r.id is null then perform app.fail('GONE','הפריט לא נמצא. ייתכן שהתדירות שלו השתנתה.'); end if;
  self := c.ok_post is not distinct from c.owner_post;
  post := case p_do when 'send' then c.owner_post when 'ok' then c.ok_post when 'back' then c.ok_post when 'help' then case when c.help_text <> '' then c.help_post end end;
  if post is null or not app.has_post(p, post) then
    -- לא זורקים שגיאה, כי היא הייתה מבטלת גם את הרישום
    perform app.log_run(p, r, '', 'blocked', case p_do when 'send' then 'ניסיון לסמן ביצוע' when 'ok' then 'ניסיון לאשר' when 'back' then 'ניסיון להחזיר' else 'ניסיון לסמן' end);
    return jsonb_build_object('denied', 'רק מי שמחזיק בתפקיד ' || coalesce((select name from app.posts where id = post), 'המתאים') || ' יכול לעשות את זה. הניסיון נרשם.');
  end if;
  if r.version is distinct from p_base then perform app.fail('CONFLICT','מישהו עדכן את הפריט בינתיים. הוא רוענן, בדוק ונסה שוב.'); end if;
  if jsonb_typeof(f) <> 'array' or jsonb_array_length(f) > 5 then perform app.fail('INVALID','אפשר לצרף עד 5 קבצים.'); end if;
  if jsonb_array_length(f) > 0 and (c.secret or p_do <> 'send') then perform app.fail('INVALID','אי אפשר לצרף קובץ לפריט הזה.'); end if;
  for e in select * from jsonb_array_elements(f) loop
    if coalesce(e->>'id', '') !~ '^[0-9a-f-]{36}$' or length(coalesce(e->>'name', '')) not between 1 and 200 or not exists (select 1 from storage.objects where bucket_id = 'files' and name = r.id || '/' || (e->>'id')) then perform app.fail('INVALID','הקובץ לא נשמר. צרף אותו שוב.'); end if;
  end loop;
  if p_do = 'send' then
    if self then perform app.fail('INVALID','את הפריט הזה מאשרים ישר.'); end if;
    if r.state <> 'open' then perform app.fail('INVALID','זה כבר הוגש.'); end if;
    if c.auto = 'sheet' and (coalesce(jsonb_array_length(r.sheet), 0) = 0 or exists (select 1 from jsonb_array_elements(r.sheet) x where x->>'have' is null)) then perform app.fail('INVALID','צריך למלא את הספירה של כל הפריטים ולשמור לפני ההגשה.'); end if;
    update app.cycle_runs set state = case when c.ok_post is null then 'done' else 'sent' end, sent_by = p.id, sent_at = now(), sent_note = txt, files = (select coalesce(jsonb_agg(jsonb_build_object('id', x->>'id', 'name', x->>'name', 'size', x->'size')), '[]') from jsonb_array_elements(f) x), back_note = '', version = version + 1 where id = r.id;
    insert into app.notices (key, profile_id, title, body, url) select 'cycsent:' || gen_random_uuid(), x, left('ממתין לאישור שלך: ' || app.cycle_name(c), 200), case c.kind when 'report' then 'הוגש' else 'סומן שבוצע' end || ' על ידי ' || p.full_name || '. היעד ' || to_char(r.due, 'DD.MM.YYYY') || '.', 'cycles/' || r.id
      from unnest(app.post_tell(c.ok_post)) x where x <> p.id;
  elsif p_do = 'ok' then
    if r.state = 'done' then perform app.fail('INVALID','זה כבר אושר.'); end if;
    if not self and r.state <> 'sent' then perform app.fail('INVALID','אי אפשר לאשר לפני שהאחראי הגיש או סימן ביצוע.'); end if;
    if self and r.due > app.today() + 7 then perform app.fail('INVALID','מוקדם מדי. אפשר לאשר משבוע לפני היעד.'); end if;
    update app.cycle_runs set state = 'done', ok_by = p.id, ok_at = now(), ok_note = txt, version = version + 1,
      snap = case c.auto when 'stock' then app.stock_compare() when 'clear' then app.clear_changes(coalesce((select max(ok_at) from app.cycle_runs where cycle_id = c.id and state = 'done' and slot < r.slot), now() - interval '30 days')) end where id = r.id;
    if r.rec is not null then update app.records set status = 'approved', approved_by = p.id, approved_at = now(), updated_by = p.id where id = r.rec and status = 'submitted'; end if;
    if not self then insert into app.notices (key, profile_id, title, body, url) select 'cycok:' || gen_random_uuid(), x, left('אושר: ' || app.cycle_name(c), 200), 'אישור: ' || p.full_name || '.', 'cycles/' || r.id from unnest(app.post_people(c.owner_post)) x where x <> p.id and (x = r.sent_by or r.sent_by is null); end if;
  elsif p_do = 'back' then
    if r.state <> 'sent' then perform app.fail('INVALID','אפשר להחזיר רק משהו שהוגש.'); end if;
    if length(txt) < 2 then perform app.fail('INVALID','כתוב מה צריך לתקן.'); end if;
    update app.cycle_runs set state = 'open', back_note = txt, version = version + 1 where id = r.id;
    if r.rec is not null then update app.records set status = 'returned', data = data || jsonb_build_object('review_note', txt), updated_by = p.id where id = r.rec and status = 'submitted'; end if;
    insert into app.notices (key, profile_id, title, body, url) select 'cycback:' || gen_random_uuid(), x, left('הוחזר לתיקון: ' || app.cycle_name(c), 200), case when c.secret then 'הפרטים באפליקציה.' else left(txt, 200) end, 'cycles/' || r.id from unnest(app.post_tell(c.owner_post)) x where x <> p.id;
  else
    if r.help_at is not null then perform app.fail('INVALID','זה כבר סומן.'); end if;
    update app.cycle_runs set help_by = p.id, help_at = now(), version = version + 1 where id = r.id;
    insert into app.notices (key, profile_id, title, body, url) select 'cychelp:' || gen_random_uuid(), x, left('טופל: ' || app.cycle_name(c), 200), c.help_text || '. סימון: ' || p.full_name || '.', 'cycles/' || r.id from unnest(app.post_people(c.owner_post)) x where x <> p.id;
  end if;
  perform app.log_run(p, r, (select name from app.posts where id = post), p_do, case when p_do = 'help' then c.help_text else txt end);
  return '{}';
end $$;

create function public.save_cycle_sheet(p_id uuid, p_base int, p_rows jsonb) returns jsonb language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); r app.cycle_runs; c app.cycles; l jsonb; n int;
begin
  select * into r from app.cycle_runs where id = p_id for update; select * into c from app.cycles where id = r.cycle_id;
  if r.id is null or c.auto is distinct from 'sheet' then perform app.fail('GONE','הפריט לא נמצא.'); end if;
  if not app.has_post(p, c.owner_post) then perform app.log_run(p, r, '', 'blocked', 'ניסיון לערוך'); return jsonb_build_object('denied', 'רק האחראי על הדוח יכול לערוך אותו. הניסיון נרשם.'); end if;
  if r.version is distinct from p_base then perform app.fail('CONFLICT','מישהו עדכן את הדוח בינתיים. הוא רוענן, בדוק ונסה שוב.'); end if;
  if r.state <> 'open' then perform app.fail('INVALID','הדוח כבר הוגש. כדי לתקן, המאשר צריך להחזיר אותו.'); end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 300 then perform app.fail('INVALID','אפשר עד 300 שורות.'); end if;
  if exists (select 1 from jsonb_array_elements(p_rows) e where length(btrim(coalesce(e->>'name', ''))) not between 1 and 120 or length(coalesce(e->>'note', '')) > 200 or coalesce(e->>'want', '0') !~ '^[0-9]{1,8}$' or coalesce(e->>'have', '0') !~ '^[0-9]{1,8}$') then perform app.fail('INVALID','בכל שורה צריך שם, והכמויות הן מספרים שלמים.'); end if;
  select coalesce(jsonb_agg(jsonb_build_object('name', btrim(e->>'name'), 'want', (e->>'want')::int, 'have', (e->>'have')::int, 'note', btrim(coalesce(e->>'note', ''))) order by i), '[]') into l from jsonb_array_elements(p_rows) with ordinality t(e, i);
  select count(*) into n from (select e from jsonb_array_elements(l) e except select e from jsonb_array_elements(coalesce(r.sheet, '[]')) e) z;
  update app.cycle_runs set sheet = l, version = version + 1 where id = r.id;
  perform app.log_run(p, r, (select name from app.posts where id = c.owner_post), 'edit', 'שורות ששונו: ' || n);
  return '{}';
end $$;

-- ───────────── ניהול ─────────────
create function public.move_cycle_run(p_id uuid, p_base int, p_due date) returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); r app.cycle_runs;
begin
  if not app.cycle_admin(p) then perform app.fail('DENIED','רק מנהל האפליקציה יכול להזיז מועד.'); end if;
  select * into r from app.cycle_runs where id = p_id for update;
  if r.id is null then perform app.fail('GONE','הפריט לא נמצא.'); end if;
  if r.version is distinct from p_base then perform app.fail('CONFLICT','מישהו עדכן את הפריט בינתיים. הוא רוענן, בדוק ונסה שוב.'); end if;
  if r.state = 'done' then perform app.fail('INVALID','הפריט כבר נסגר.'); end if;
  if p_due is null or p_due < app.today() or p_due > app.today() + 366 then perform app.fail('INVALID','בחר תאריך מהיום והלאה.'); end if;
  update app.cycle_runs set due = p_due, version = version + 1 where id = p_id;
  perform app.log_run(p, r, 'מנהל האפליקציה', 'move', to_char(r.due, 'DD.MM.YYYY') || ' ← ' || to_char(p_due, 'DD.MM.YYYY'));
end $$;

create function public.save_post(p_id uuid, p_base int, p_name text, p_holder uuid, p_team uuid) returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); o app.posts; was text; n text := btrim(coalesce(p_name, '')); w text; k int;
begin
  if not app.cycle_admin(p) then perform app.fail('DENIED','רק מנהל האפליקציה יכול לשנות תפקידים.'); end if;
  if length(n) not between 2 and 60 then perform app.fail('INVALID','כתוב שם תפקיד, 2 עד 60 תווים.'); end if;
  if p_holder is not null and p_team is not null then perform app.fail('INVALID','בחר אדם או צוות, לא את שניהם.'); end if;
  if p_holder is not null and not exists (select 1 from app.profiles where id = p_holder and active) then perform app.fail('INVALID','האדם הזה לא פעיל באפליקציה.'); end if;
  if p_id is null then insert into app.posts (name) values (n) returning * into o; was := '';
  else
    select * into o from app.posts where id = p_id for update;
    if o.id is null then perform app.fail('GONE','התפקיד לא נמצא.'); end if;
    if o.version is distinct from p_base then perform app.fail('CONFLICT','מישהו עדכן את התפקיד בינתיים. הרשימה רועננה.'); end if;
    if o.key in ('admin', 'commander') and p_team is not null then perform app.fail('INVALID','בתפקיד הזה מחזיק אדם אחד.'); end if;
    was := app.post_text(o.id);
  end if;
  update app.posts set name = n, holder = p_holder, team_id = p_team, version = version + case when p_id is null then 0 else 1 end where id = o.id;
  if p_id is null or (o.holder, o.team_id) is distinct from (p_holder, p_team) then
    update app.post_terms set to_at = now() where post_id = o.id and to_at is null;
    select coalesce((select full_name from app.profiles where id = p_holder), 'צוות ' || (select name from app.teams where id = p_team)) into w;
    if w is not null then insert into app.post_terms (post_id, who, by_name) values (o.id, w, p.full_name); end if;
    select count(*) into k from app.cycle_runs r join app.cycles c on c.id = r.cycle_id where c.active and (r.state = 'open' and c.owner_post = o.id or r.state = 'sent' and c.ok_post = o.id);
    insert into app.notices (key, profile_id, title, body, url) select 'post:' || gen_random_uuid(), x, left('קיבלת את התפקיד: ' || n, 200), case k when 0 then 'אין כרגע פריטים פתוחים.' when 1 then 'פריט פתוח אחד עבר אליך.' else k || ' פריטים פתוחים עברו אליך.' end, 'cycles'
      from unnest(app.post_people(o.id)) x where x <> p.id and x is distinct from o.holder;
  end if;
  perform app.write_audit(case when p_id is null then 'create' else 'update' end, 'posts', o.id::text, n, case when p_id is not null then jsonb_build_object('post_holder', was) end, jsonb_build_object('post_holder', app.post_text(o.id)));
end $$;

create function public.save_cycle(p_id uuid, p_base int, p_row jsonb) returns uuid language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); o app.cycles; c app.cycles; a int[]; b int[]; t date := app.today();
begin
  if not app.cycle_admin(p) then perform app.fail('DENIED','רק מנהל האפליקציה יכול לשנות פריטים.'); end if;
  if p_id is not null then
    select * into o from app.cycles where id = p_id for update;
    if o.id is null then perform app.fail('GONE','הפריט לא נמצא.'); end if;
    if o.version is distinct from p_base then perform app.fail('CONFLICT','מישהו עדכן את הפריט בינתיים. הרשימה רועננה.'); end if;
  end if;
  begin
    c := jsonb_populate_record(coalesce(o, null::app.cycles), p_row - 'id' - 'key' - 'version' - 'from_on' - 'pos');
    select coalesce(array_agg(distinct x order by x desc), '{}') into a from unnest(c.warn_owner) x; select coalesce(array_agg(distinct x order by x desc), '{}') into b from unnest(c.warn_ok) x;
  exception when others then perform app.fail('INVALID','אחד השדות לא תקין.'); end;
  c.title := btrim(coalesce(c.title, '')); c.help_text := left(btrim(coalesce(c.help_text, '')), 120); c.note := left(btrim(coalesce(c.note, '')), 1000); c.warn_at := coalesce(c.warn_at, '08:00'); c.active := coalesce(c.active, true); c.secret := coalesce(c.secret, false);
  if length(c.title) not between 2 and 160 then perform app.fail('INVALID','כתוב שם לפריט.'); end if;
  if c.kind is null or c.kind not in ('report','talk','task') then perform app.fail('INVALID','בחר סוג.'); end if;
  if c.every is null or c.every not in ('week','week2','week3','month','month2','quarter','half') then perform app.fail('INVALID','בחר תדירות.'); end if;
  if c.owner_post is null then perform app.fail('INVALID','בחר תפקיד אחראי.'); end if;
  if c.auto is not null and c.auto not in ('infra','stock','clear','sheet','security','tzelem','stock_count') then perform app.fail('INVALID','סוג התוכן לא מוכר.'); end if;
  if cardinality(a) > 6 or cardinality(b) > 6 or exists (select 1 from unnest(a || b) x where x is null or x not between 0 and 60) then perform app.fail('INVALID','ימי התראה הם 0 עד 60, עד 6 התראות.'); end if;
  if c.first_on is not null and (c.first_on < t - 366 or c.first_on > t + 400) then perform app.fail('INVALID','תאריך היעד הראשון רחוק מדי.'); end if;
  if p_id is null then
    insert into app.cycles (title, kind, owner_post, ok_post, help_post, help_text, every, first_on, from_on, due_time, warn_owner, warn_ok, warn_at, auto, secret, see_posts, note, active)
      values (c.title, c.kind, c.owner_post, c.ok_post, c.help_post, c.help_text, c.every, c.first_on, t, c.due_time, a, b, c.warn_at, c.auto, c.secret, coalesce(c.see_posts, '{}'), c.note, c.active) returning id into p_id;
  else
    update app.cycles set title = c.title, kind = c.kind, owner_post = c.owner_post, ok_post = c.ok_post, help_post = c.help_post, help_text = c.help_text, every = c.every, first_on = c.first_on, due_time = c.due_time, warn_owner = a, warn_ok = b, warn_at = c.warn_at,
      auto = c.auto, secret = c.secret, see_posts = coalesce(c.see_posts, '{}'), note = c.note, active = c.active, version = version + 1, from_on = case when (o.every, o.first_on, o.active) is distinct from (c.every, c.first_on, c.active) then t else from_on end where id = p_id;
    -- שינוי מועד חל מהמופע הבא: מה שעוד לא הגיע ולא נגעו בו נוצר מחדש. מה שכבר קרה או באיחור נשאר.
    if (o.every, o.first_on, o.active) is distinct from (c.every, c.first_on, c.active) then
      delete from app.cycle_runs where cycle_id = p_id and state = 'open' and version = 1 and slot > t;
    end if;
  end if;
  perform app.make_runs(t);
  perform app.write_audit(case when o.id is null then 'create' else 'update' end, 'cycles', p_id::text, c.title, case when o.id is not null then jsonb_build_object('cyc_every', o.every, 'cyc_first', o.first_on, 'cyc_owner', app.post_text(o.owner_post), 'cyc_ok', app.post_text(o.ok_post), 'cyc_warn', array_to_string(o.warn_owner, ', '), 'cyc_warn_ok', array_to_string(o.warn_ok, ', '), 'cyc_secret', o.secret, 'cyc_see', (select string_agg(app.post_text(x), ', ') from unnest(o.see_posts) x), 'active', o.active) end,
    jsonb_build_object('cyc_every', c.every, 'cyc_first', c.first_on, 'cyc_owner', app.post_text(c.owner_post), 'cyc_ok', app.post_text(c.ok_post), 'cyc_warn', array_to_string(a, ', '), 'cyc_warn_ok', array_to_string(b, ', '), 'cyc_secret', c.secret, 'cyc_see', (select string_agg(app.post_text(x), ', ') from unnest(c.see_posts) x), 'active', c.active));
  return p_id;
end $$;

-- ───────────── חיבור למה שקיים ─────────────
-- מי שמחזיק בתפקיד והגיש את הדוח הרגיל באפליקציה, ההגשה נרשמת גם כאן
create function app.cycle_report() returns trigger language plpgsql security definer set search_path = app, pg_temp as $$
declare c app.cycles; r app.cycle_runs; p app.profiles; o text;
begin
  if tg_op = 'UPDATE' then
    if new.status = old.status then return null; end if;
    select * into p from app.profiles where id = new.updated_by;
    for r in select * from app.cycle_runs where rec = new.id and state <> 'done' for update loop
      select * into c from app.cycles where id = r.cycle_id; select name into o from app.posts where id = c.ok_post;
      if new.status = 'approved' and r.state = 'sent' and app.has_post(p, c.ok_post) then
        update app.cycle_runs set state = 'done', ok_by = p.id, ok_at = now(), version = version + 1 where id = r.id; perform app.log_run(p, r, o, 'ok', 'אושר דרך הדוח');
      elsif new.status = 'returned' and r.state = 'sent' then
        update app.cycle_runs set state = 'open', back_note = coalesce(new.data->>'review_note', ''), version = version + 1 where id = r.id; perform app.log_run(p, r, o, 'back', new.data->>'review_note');
      elsif new.status = 'submitted' and r.state = 'open' and app.has_post(p, c.owner_post) then
        update app.cycle_runs set state = 'sent', sent_by = p.id, sent_at = now(), back_note = '', version = version + 1 where id = r.id; perform app.log_run(p, r, (select name from app.posts where id = c.owner_post), 'send', 'הוגש שוב דרך הדוח');
      end if;
    end loop;
    return null;
  end if;
  select * into p from app.profiles where id = new.created_by;
  for c in select * from app.cycles where active and auto = new.data->>'report_type' and auto not in ('stock','clear','sheet') loop
    if not app.has_post(p, c.owner_post) then continue; end if;
    -- דוח שהוגש עד 6 ימים לפני היעד סוגר את המופע הזה. קודם המופע שבאיחור.
    select * into r from app.cycle_runs where cycle_id = c.id and state = 'open' and due - 6 <= new.on_date order by due limit 1 for update;
    if r.id is null then continue; end if;
    update app.cycle_runs set state = case when c.ok_post is null then 'done' else 'sent' end, sent_by = p.id, sent_at = now(), rec = new.id, back_note = '', version = version + 1 where id = r.id;
    perform app.log_run(p, r, (select name from app.posts where id = c.owner_post), 'send', 'הוגש דרך טופס הדוח');
    insert into app.notices (key, profile_id, title, body, url) select 'cycsent:' || gen_random_uuid(), x, left('ממתין לאישור שלך: ' || app.cycle_name(c), 200), 'הוגש על ידי ' || p.full_name || '.', 'cycles/' || r.id from unnest(app.post_tell(c.ok_post)) x where x <> p.id;
  end loop;
  return null;
end $$;
create trigger cycle_report after insert on app.records for each row when (new.kind = 'report') execute function app.cycle_report();
create trigger cycle_report_state after update of status on app.records for each row when (new.kind = 'report') execute function app.cycle_report();

create or replace function app.plan_last(p_cells jsonb) returns date language sql stable security definer set search_path = app, pg_temp as $$
  select greatest(nullif(p_cells->>'last','')::date, case when p_cells->>'auto' like 'cycle:%' then (select max((r.ok_at at time zone 'Asia/Jerusalem')::date) from app.cycle_runs r join app.cycles c on c.id = r.cycle_id where r.state = 'done' and c.key = substr(p_cells->>'auto', 7))
    when p_cells->>'auto' = 'cleaning' then (select max(day) from app.cleanings)
    when p_cells ? 'auto' then (select max(case when r.kind = 'report' then r.on_date else r.done_date end) from app.records r where r.deleted_at is null
      and ((r.kind = 'report' and r.data->>'report_type' = p_cells->>'auto') or (r.kind = 'task' and r.status = 'done' and r.data->>'routine' = p_cells->>'auto'))) end) $$;

-- קבצים מצורפים, בדלי הקיים ובתיקייה של המופע
create function public.can_cycle_file(p_name text, p_write boolean) returns boolean language plpgsql stable security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); r app.cycle_runs; c app.cycles;
begin
  if p_name !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}$' then return false; end if;
  select * into r from app.cycle_runs where id = split_part(p_name, '/', 1)::uuid; if r.id is null then return false; end if;
  select * into c from app.cycles where id = r.cycle_id;
  return not c.secret and case when p_write then r.state = 'open' and app.has_post(p, c.owner_post) else app.opens_cycle(p, c) end;
end $$;
create policy cycle_files_read on storage.objects for select to authenticated using (bucket_id = 'files' and public.can_cycle_file(name, false));
create policy cycle_files_add on storage.objects for insert to authenticated with check (bucket_id = 'files' and public.can_cycle_file(name, true));

do $$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p where p.pronamespace = 'app'::regnamespace loop execute format('revoke all on function %s from public, anon, authenticated', f.sig); end loop;
  for f in select p.oid::regprocedure sig from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('list_cycles','get_cycle_run','act_cycle','save_cycle_sheet','move_cycle_run','save_post','save_cycle','can_cycle_file') loop
    execute format('revoke all on function %s from public, anon', f.sig); execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
end $$;
