-- מלאי: ציוד קבוע ומשתנה. כמות משתנה רק דרך תנועה (kind = 'move'), וכל תנועה שומרת את המצב לפני ואחרי.

alter table app.records drop constraint records_kind_check, drop constraint status_fits_kind, drop constraint dated;
alter table app.records
  add constraint records_kind_check check (kind in ('task','doc','textile','report','meeting','inventory','move','file')),
  add constraint status_fits_kind check (status = any (case kind
    when 'task' then array['open','in_progress','waiting','done','cancelled']
    when 'textile' then array['in_progress','done','waiting_material','waiting_approval','cancelled']
    when 'doc' then array['recorded','approved']
    when 'report' then array['submitted','returned','approved']
    when 'meeting' then array['planned','held','cancelled']
    when 'inventory' then array['ok','repair','missing','worn','retired']
    when 'move' then array['requested','applied','rejected']
    else array['active'] end)),
  add constraint dated check (kind not in ('doc','textile','report','meeting','move') or on_date is not null);
create index records_moves on app.records ((data->>'item')) where kind = 'move';

-- הודעות יוצאות. key מונע שליחה כפולה של אותה תזכורת.
create table app.notices (
  id bigint generated always as identity primary key,
  key text not null unique,
  profile_id uuid not null references app.profiles,
  title text not null,
  body text not null default '',
  url text not null default '',
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index on app.notices (id) where sent_at is null;
alter table app.notices enable row level security;

create function app.num(d jsonb, k text) returns numeric language sql immutable as
$$ select case when jsonb_typeof(d->k) = 'number' then (d->>k)::numeric end $$;

create function app.item_state(r app.records) returns jsonb language sql immutable as $$
  select jsonb_build_object('qty', coalesce(app.num(r.data,'qty'),0), 'repair', coalesce(app.num(r.data,'repair'),0), 'status', r.status,
    'min_qty', r.data->'min_qty', 'holder', r.data->'holder', 'store', r.data->'store', 'shelf', r.data->'shelf', 'cabinet', r.data->'cabinet') $$;

create function app.is_short(r app.records) returns boolean language sql immutable as $$
  select coalesce(r.status in ('missing','repair','worn') or (r.status <> 'retired' and r.data->>'type' = 'consumable'
    and coalesce(app.num(r.data,'qty'),0) - coalesce(app.num(r.data,'repair'),0) < app.num(r.data,'min_qty')), false) $$;

create function app.notify_short(o app.records, n app.records) returns void language sql
security definer set search_path = app, pg_temp as $$
  insert into app.notices (key, profile_id, title, body, url)
  select 'short:' || n.id || ':' || (n.version + 1) || ':' || p.id, p.id, 'חוסר במלאי: ' || n.title,
    case when n.status in ('missing','repair','worn') then 'המצב עודכן ל' || case n.status when 'missing' then 'חסר' when 'repair' then 'בתיקון' else 'בלאי' end
      else 'נשארו ' || coalesce(app.num(n.data,'qty'),0) - coalesce(app.num(n.data,'repair'),0) || ' ' || coalesce(n.data->>'unit','') || ', המינימום הוא ' || app.num(n.data,'min_qty') end,
    'r/' || n.id
  from app.profiles p
  where app.is_short(n) and not app.is_short(o) and p.active and (p.role = 'manager' or p.id = any(n.assignees)) and app.can_read(p, n)
  on conflict do nothing $$;

create function app.check_item(r app.records, n app.records, is_new boolean) returns app.records language plpgsql stable
security definer set search_path = app, pg_temp as $$
declare k text;
begin
  if coalesce(n.data->>'type','') not in ('fixed','consumable') then perform app.fail('INVALID','בחר אם הציוד קבוע או משתנה.'); end if;
  if coalesce(app.num(n.data,'min_qty'),0) < 0 then perform app.fail('INVALID','סף המינימום לא יכול להיות שלילי.'); end if;
  if is_new then
    if coalesce(app.num(n.data,'qty'),-1) < 0 then perform app.fail('INVALID','חסרה כמות במלאי.'); end if;
    if not app.has_photo(n) then perform app.fail('INVALID','חסרה תמונה. צלם את הפריט ושמור שוב.'); end if;
  else
    foreach k in array array['qty','store','shelf','cabinet'] loop
      if nullif(n.data->k,'null') is distinct from nullif(r.data->k,'null') then
        perform app.fail('INVALID','כמות ומיקום מעדכנים דרך "תנועה חדשה", כדי שיישאר תיעוד.');
      end if;
    end loop;
  end if;
  return n;
end $$;

create function app.log_move(p app.profiles, it app.records, p_type text, p_reason text, p_date date, p_data jsonb, p_before jsonb, p_after jsonb)
returns void language sql security definer set search_path = app, pg_temp as $$
  insert into app.records (id, kind, title, body, status, on_date, team_id, assignees, shared_with, sensitive, data, created_by, updated_by)
  values (gen_random_uuid(), 'move', it.title, p_reason, 'applied', p_date, it.team_id, it.assignees, it.shared_with, it.sensitive,
    p_data || jsonb_build_object('item', it.id, 'type', p_type, 'qty', p_after->'qty', 'before', p_before, 'after', p_after), p.id, p.id) $$;

-- מחיל תנועה על הפריט ומחזיר את נתוני התנועה עם המצב לפני ואחרי
create function app.apply_move(p app.profiles, it app.records, d jsonb, p_date date) returns jsonb language plpgsql
security definer set search_path = app, pg_temp as $$
declare n app.records := it; q numeric := app.num(d,'qty'); have numeric := coalesce(app.num(it.data,'qty'),0); rep numeric := coalesce(app.num(it.data,'repair'),0);
  t text := d->>'type'; fixed boolean := it.data->>'type' = 'fixed'; x jsonb := '{}'; k text;
begin
  if it.status = 'retired' then perform app.fail('INVALID','הפריט הוצא משימוש. שנה קודם את המצב שלו.'); end if;
  if t in ('repair_out','scrap') or (t = 'out' and not fixed) then
    if q > have - rep and not (t = 'scrap' and q <= have) then
      perform app.fail('INVALID', format('ב"%s" זמינים רק %s. בדוק את הכמות.', it.title, trim_scale(have - rep)));
    end if;
  end if;
  if t = 'in' then have := have + q;
  elsif t = 'out' and fixed then
    if not exists (select 1 from app.profiles where id::text = d->>'holder' and active) then perform app.fail('INVALID','בחר מי לוקח את הציוד.'); end if;
    x := jsonb_build_object('holder', d->'holder');
  elsif t = 'out' then have := have - q;
  elsif t = 'back' then x := '{"holder":null}';
  elsif t = 'transfer' then
    x := jsonb_build_object('store', d->'store', 'shelf', d->'shelf', 'cabinet', d->'cabinet');
    if x = jsonb_build_object('store', it.data->'store', 'shelf', it.data->'shelf', 'cabinet', it.data->'cabinet') then perform app.fail('INVALID','המיקום החדש זהה לקיים.'); end if;
  elsif t = 'repair_out' then rep := rep + q; if rep >= have then n.status := 'repair'; end if;
  elsif t = 'repair_in' then
    if q > greatest(rep, case when it.status = 'repair' then have else 0 end) then perform app.fail('INVALID','הכמות גדולה ממה שנמצא בתיקון.'); end if;
    rep := greatest(rep - q, 0);
    if it.status = 'repair' then n.status := 'ok'; end if;
  elsif t = 'scrap' then have := have - q; rep := least(rep, have);
    if fixed and have = 0 then n.status := 'retired'; x := '{"holder":null}'; end if;
  elsif t = 'count' then have := q; rep := least(rep, have);
  elsif t = 'service' then
    x := jsonb_build_object('last_check', p_date, 'next_check', d->'next_check');
    if d->>'condition' in ('ok','repair','missing','worn','retired') then n.status := d->>'condition'; end if;
  end if;
  n.data := it.data || x || jsonb_build_object('qty', have, 'repair', rep);
  update app.records set data = n.data, status = n.status, updated_by = p.id, last_op = null where id = it.id;
  perform app.notify_short(it, n);
  return d || jsonb_build_object('before', app.item_state(it), 'after', app.item_state(n));
end $$;

-- מי שמורשה לנהל את הפריט מבצע מיד. כל מי שרואה את הפריט יכול לבקש, והמורשה מאשר.
create function app.save_move(p app.profiles, r app.records, p_id uuid, p_patch jsonb, p_op uuid) returns app.records language plpgsql
security definer set search_path = app, pg_temp as $$
declare it app.records; n app.records := r; d jsonb; t text; ok boolean; want text := p_patch->>'status';
begin
  select * into it from app.records where id::text = coalesce(r.data, p_patch->'data')->>'item' and kind = 'inventory' for update;
  if it.id is null or not app.can_read(p, it) then perform app.fail('GONE','הפריט נמחק או שאין לך הרשאה אליו.'); end if;
  ok := app.can_manage(p, it);

  if r.id is not null then
    if r.status <> 'requested' then perform app.fail('DENIED','התנועה כבר נרשמה ואי אפשר לשנות אותה. אפשר לרשום תנועה מתקנת.'); end if;
    if want = 'applied' and ok then d := app.apply_move(p, it, r.data, r.on_date);
    elsif want = 'rejected' and (ok or r.created_by = p.id) then d := r.data;
    else perform app.fail('DENIED','רק מורשה מלאי יכול לאשר תנועה.');
    end if;
    update app.records set status = want, data = d, approved_by = p.id, approved_at = now(), updated_by = p.id, last_op = p_op where id = p_id returning * into n;
    return n;
  end if;

  t := p_patch->'data'->>'type';
  if t is null or t not in ('in','out','back','transfer','repair_out','repair_in','scrap','count','service') then perform app.fail('INVALID','בחר סוג תנועה.'); end if;
  if t in ('in','repair_out','repair_in','scrap') or (t = 'out' and it.data->>'type' <> 'fixed') then
    if coalesce(app.num(p_patch->'data','qty'),0) <= 0 then perform app.fail('INVALID','חסרה כמות.'); end if;
  elsif t = 'count' and coalesce(app.num(p_patch->'data','qty'),-1) < 0 then perform app.fail('INVALID','חסרה הכמות שנספרה.');
  end if;
  if length(trim(coalesce(p_patch->>'body',''))) = 0 then perform app.fail('INVALID','חסרה סיבה לתנועה.'); end if;
  select coalesce(jsonb_object_agg(key,value),'{}') into d from jsonb_each(p_patch->'data')
    where key in ('item','type','qty','holder','store','shelf','cabinet','next_check','condition') and value <> 'null';
  -- ההרשאה נקבעת כאן ולא לפי מה שהמכשיר ביקש
  if ok then d := app.apply_move(p, it, d, coalesce((p_patch->>'on_date')::date, app.today())); end if;
  insert into app.records (id, kind, title, body, status, on_date, team_id, assignees, shared_with, sensitive, data, created_by, updated_by, last_op)
  values (p_id, 'move', it.title, trim(p_patch->>'body'), case when ok then 'applied' else 'requested' end, coalesce((p_patch->>'on_date')::date, app.today()),
    it.team_id, it.assignees, it.shared_with, it.sensitive, d, p.id, p.id, p_op) returning * into n;
  if not ok then
    insert into app.notices (key, profile_id, title, body, url)
    select 'move:' || p_id || ':' || x.id, x.id, 'בקשה לתנועת מלאי', p.full_name || ': ' || it.title, 'r/' || it.id
    from app.profiles x where x.active and app.can_manage(x, it);
  end if;
  return n;
end $$;

insert into app.settings (key, value) values ('inventory', '{"check_days":30}');

do $$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app' loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;
