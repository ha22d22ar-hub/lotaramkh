-- בקשות: כרטיס נסיעה (נהגים ומפקדים) ויציאה לעגלה (כל אנשי המחלקה). ההתראה נשלחת לאחראי שנבחר בהגדרות, ומנהל מאשר או דוחה.

create table app.requests (
  id uuid primary key,
  kind text not null check (kind in ('card','cart')),
  by_id uuid not null references app.profiles,
  day date not null,
  at time not null,
  place text not null default '' check (length(place) <= 100),
  note text not null default '' check (length(note) <= 300),
  state text not null default 'asked' check (state in ('asked','approved','denied','canceled')),
  answer text not null default '' check (length(answer) <= 300),
  asked_at timestamptz not null default now(),
  done_by uuid references app.profiles,
  done_at timestamptz
);
create index on app.requests (by_id);
create index on app.requests (done_by);
create index on app.requests (day);
alter table app.requests enable row level security;
create trigger no_delete before delete on app.requests for each row execute function app.forbid();

-- drivers: מי מבקש כרטיס נסיעה חוץ ממפקדים ומנהלים. report_to ריק: ההתראה נשלחת לכל המנהלים
insert into app.settings (key, value) values ('requests', '{"drivers":[],"report_to":[]}');

create function app.can_drive(p app.profiles) returns boolean language sql stable security definer set search_path = app, pg_temp as
$$ select p.role in ('manager','team_lead') or (p.role <> 'reservist' and coalesce((select value->'drivers' ? p.id::text from app.settings where key = 'requests'), false)) $$;
create function app.request_to() returns setof uuid language sql stable security definer set search_path = app, pg_temp as $$
  select x.id from app.profiles x, (select value->'report_to' r from app.settings where key = 'requests') s
  where x.active and (s.r ? x.id::text or (x.role = 'manager' and not exists (select 1 from app.profiles y where y.active and s.r ? y.id::text))) $$;
-- מנהל עונה לכולם. לבקשה של עצמו עונה רק מי שהבקשות נשלחות אליו
create function app.can_answer(p app.profiles, r app.requests) returns boolean language sql stable security definer set search_path = app, pg_temp as
$$ select p.role = 'manager' and (r.by_id <> p.id or p.id in (select app.request_to())) $$;
create function app.request_meta(p app.profiles) returns jsonb language sql stable security definer set search_path = app, pg_temp as $$
  select jsonb_build_object('drive', app.can_drive(p), 'wait', (select count(*) from app.requests r where p.role = 'manager' and r.state = 'asked' and r.day >= app.today() and app.can_answer(p, r))) $$;
select app.extend('public.sync_pull(bigint,text)', '''inbox'', app.inbox(p)', '''requests'', app.request_meta(p), ');

create function app.request_json(p app.profiles, r app.requests) returns jsonb language sql stable security definer set search_path = app, pg_temp as $$
  select jsonb_build_object('id', r.id, 'kind', r.kind, 'by', r.by_id, 'name', x.full_name, 'day', r.day, 'at', to_char(r.at,'HH24:MI'), 'place', r.place, 'note', r.note, 'state', r.state, 'answer', r.answer,
    'asked_at', r.asked_at, 'done_by', d.full_name, 'done_at', r.done_at, 'live', r.day >= app.today(), 'can', app.can_answer(p, r) and r.day >= app.today() and r.state <> 'canceled')
  from app.profiles x left join app.profiles d on d.id = r.done_by where x.id = r.by_id $$;

create function public.list_requests() returns jsonb language plpgsql stable security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me();
begin
  if p.role = 'reservist' then perform app.fail('DENIED','הבקשות פתוחות לאנשי המחלקה.'); end if;
  return (select coalesce(jsonb_agg(app.request_json(p, r) order by r.asked_at desc), '[]') from (
    select r.* from app.requests r join app.profiles x on x.id = r.by_id
    where r.by_id = p.id or p.role = 'manager' or (p.role = 'team_lead' and app.mine(p, x.team_id)) order by r.asked_at desc limit 200) r);
end $$;

create function public.ask_request(p_id uuid, p_kind text, p_day date, p_at text, p_place text, p_note text) returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); o app.requests; d date := case when p_kind = 'cart' then app.today() else p_day end; what text;
begin
  if p.role = 'reservist' then perform app.fail('DENIED','הבקשות פתוחות לאנשי המחלקה.'); end if;
  if p_kind is null or p_kind not in ('card','cart') then perform app.fail('INVALID','בחר סוג בקשה.'); end if;
  if p_kind = 'card' and not app.can_drive(p) then perform app.fail('DENIED','רק נהגים ומפקדים מבקשים כרטיס נסיעה.'); end if;
  -- שליחה חוזרת אחרי ניתוק לא יוצרת בקשה כפולה
  select * into o from app.requests where id = p_id;
  if o.id is not null then if o.by_id = p.id then return; end if; perform app.fail('CONFLICT','הבקשה כבר קיימת. פתח בקשה חדשה.'); end if;
  if coalesce(p_at,'') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then perform app.fail('INVALID','בחר שעת יציאה.'); end if;
  if d is null or d < app.today() or d > app.today() + 60 then perform app.fail('INVALID','בחר תאריך מהיום ועד 60 יום קדימה.'); end if;
  if p_kind = 'card' and length(btrim(coalesce(p_place,''))) < 2 then perform app.fail('INVALID','כתוב לאן נוסעים.'); end if;
  perform 1 from app.profiles where id = p.id for update;
  if p_kind = 'cart' and exists (select 1 from app.requests where by_id = p.id and kind = 'cart' and state = 'asked' and day = d) then perform app.fail('INVALID','כבר שלחת בקשה ליציאה לעגלה. היא מחכה לתשובה.'); end if;
  insert into app.requests (id, kind, by_id, day, at, place, note) values (p_id, p_kind, p.id, d, p_at::time, case when p_kind = 'card' then left(btrim(p_place),100) else '' end, left(btrim(coalesce(p_note,'')),300)) returning * into o;
  what := case when p_kind = 'card' then 'כרטיס נסיעה' else 'יציאה לעגלה' end;
  perform app.write_audit('create', 'requests', o.id::text, p.full_name, null, jsonb_build_object('req_kind', o.kind, 'req_day', o.day, 'req_at', p_at, 'req_place', nullif(o.place,''), 'note', nullif(o.note,''), 'req_state', 'asked'));
  insert into app.notices (key, profile_id, title, body, url)
  select 'request:' || gen_random_uuid(), t, p.full_name || ': בקשה ל' || what, left(concat_ws('. ', nullif(o.place,''), case when d = app.today() then 'היום' else to_char(d,'DD/MM') end || ' בשעה ' || p_at, nullif(o.note,'')), 300), 'requests'
  from app.request_to() t where t <> p.id;
end $$;

-- p_from: המצב שהמשתמש ראה, כדי ששני מנהלים לא ידרסו זה את זה
create function public.answer_request(p_id uuid, p_from text, p_state text, p_answer text) returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); r app.requests; what text;
begin
  select * into r from app.requests where id = p_id for update;
  if r.id is null then perform app.fail('DENIED','אין לך הרשאה לבקשה הזו.'); end if;
  if p_state = 'canceled' then
    if r.by_id <> p.id then perform app.fail('DENIED','רק מי ששלח את הבקשה יכול לבטל אותה.'); end if;
  elsif p_state in ('approved','denied') then
    if not app.can_answer(p, r) then perform app.fail('DENIED','רק מנהל יכול לענות לבקשה.'); end if;
  else perform app.fail('INVALID','בחר אישור או דחייה.'); end if;
  if r.day < app.today() then perform app.fail('CONFLICT','היום של הבקשה כבר עבר.'); end if;
  if r.state is distinct from p_from or r.state = 'canceled' or r.state = p_state or (p_state = 'canceled' and r.state = 'denied') then perform app.fail('CONFLICT','הבקשה השתנתה בינתיים. הרשימה עודכנה, בדוק שוב.'); end if;
  update app.requests set state = p_state, answer = case when p_state = 'canceled' then answer else left(btrim(coalesce(p_answer,'')),300) end, done_by = p.id, done_at = now() where id = r.id;
  what := case when r.kind = 'card' then 'כרטיס נסיעה' else 'יציאה לעגלה' end;
  perform app.write_audit('update', 'requests', r.id::text, (select full_name from app.profiles where id = r.by_id), jsonb_build_object('req_kind', null, 'req_state', r.state), jsonb_build_object('req_kind', r.kind, 'req_state', p_state, 'note', nullif(btrim(coalesce(p_answer,'')),'')));
  if p_state = 'canceled' then
    insert into app.notices (key, profile_id, title, body, url)
    select 'request:' || gen_random_uuid(), t, p.full_name || ': הבקשה ל' || what || ' בוטלה', to_char(r.day,'DD/MM') || ' בשעה ' || to_char(r.at,'HH24:MI'), 'requests' from app.request_to() t where t <> p.id;
  elsif r.by_id <> p.id then
    insert into app.notices (key, profile_id, title, body, url)
    values ('request:' || gen_random_uuid(), r.by_id, what || ': ' || case when p_state = 'approved' then 'הבקשה אושרה' else 'הבקשה נדחתה' end, left(concat_ws('. ', to_char(r.day,'DD/MM') || ' בשעה ' || to_char(r.at,'HH24:MI'), 'ענה: ' || p.full_name, nullif(btrim(coalesce(p_answer,'')),'')),300), 'requests');
  end if;
end $$;

-- פרופיל מלא: מה חתום על האדם, מסדרים שלא הגיע אליהם ובקשות. למנהל, למפקד הצוות ולאדם עצמו.
create function public.person_more(p_id uuid) returns jsonb language plpgsql stable security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); x app.profiles;
begin
  select * into x from app.profiles where id = p_id;
  if x.id is null or not (p.role = 'manager' or x.id = p.id or (p.role = 'team_lead' and app.mine(p, x.team_id))) then perform app.fail('DENIED','הפרופיל המלא פתוח למנהלים ולמפקד הצוות.'); end if;
  return jsonb_build_object(
    'gear', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'title', i.title, 'qty', i.qty, 'serial', i.serial, 'asked', i.state = 'asked', 'at', s.signed_at) order by s.signed_at desc, i.n), '[]') from app.signout_items i join app.signouts s on s.id = i.signout_id where s.holder = x.id and i.state <> 'back'),
    'musters', (select jsonb_build_object('total', count(*), 'absent', coalesce(jsonb_agg(jsonb_build_object('title', m.title, 'day', d.day) order by d.day desc) filter (where x.id = any(d.absent)), '[]')) from app.muster_days d join app.musters m on m.id = d.muster_id where d.day > app.today() - 365 and d.sent_at >= x.created_at),
    'requests', (select coalesce(jsonb_agg(app.request_json(p, r) order by r.asked_at desc), '[]') from (select * from app.requests where by_id = x.id order by asked_at desc limit 10) r));
end $$;

revoke all on function app.can_drive(app.profiles), app.request_to(), app.can_answer(app.profiles,app.requests), app.request_meta(app.profiles), app.request_json(app.profiles,app.requests),
  public.list_requests(), public.ask_request(uuid,text,date,text,text,text), public.answer_request(uuid,text,text,text), public.person_more(uuid) from public, anon, authenticated;
grant execute on function public.list_requests(), public.ask_request(uuid,text,date,text,text,text), public.answer_request(uuid,text,text,text), public.person_more(uuid) to authenticated;
