-- בסיס אפליקציית ניהול המחלקה.
-- הטבלאות יושבות בסכמה app שאינה חשופה ל-API. כל גישה עוברת דרך פונקציות
-- public.* שבודקות הרשאה, ולכן אין דרך לעקוף את הכללים מהדפדפן.

create schema if not exists app;
revoke all on schema app from public;

-- ───────────── טבלאות ─────────────

create table app.teams (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (length(trim(name)) > 0),
  active boolean not null default true,
  version int not null default 1
);

create table app.profiles (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique,
  full_name text not null check (length(trim(full_name)) >= 2),
  role text not null check (role in ('manager','deputy','team_lead','soldier','reservist')),
  team_id uuid references app.teams,
  phone text not null unique check (phone ~ '^\+[0-9]{9,15}$'),
  email text,
  active boolean not null default true,
  access_until date,
  -- רלוונטי לסגן: אילו מודולים ופעולות המנהל אישר
  perms text[] not null default '{}',
  sessions_revoked_at timestamptz,
  version int not null default 1,
  created_at timestamptz not null default now(),
  constraint reservist_needs_end check (role <> 'reservist' or access_until is not null),
  constraint lead_needs_team check (role <> 'team_lead' or team_id is not null)
);

create table app.sessions (
  session_id uuid primary key,
  profile_id uuid not null references app.profiles,
  device text not null default '',
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  revoked_at timestamptz
);
create index on app.sessions (profile_id, last_seen desc);

create sequence app.record_seq;

-- טבלה אחת לכל סוגי הפעילות: חיפוש, היסטוריה, ביקורת וסנכרון זהים לכולם.
-- שדות ייחודיים לסוג נשמרים ב-data.
create table app.records (
  id uuid primary key,
  kind text not null check (kind in ('task','doc','report','meeting','inventory','file')),
  title text not null check (length(trim(title)) > 0),
  body text not null default '',
  status text not null,
  team_id uuid references app.teams,
  on_date date,
  due_date date,
  done_date date,
  assignees uuid[] not null default '{}',
  shared_with uuid[] not null default '{}',
  sensitive boolean not null default false,
  data jsonb not null default '{}',
  approved_by uuid references app.profiles,
  approved_at timestamptz,
  created_by uuid not null references app.profiles,
  created_at timestamptz not null default now(),
  updated_by uuid not null references app.profiles,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  version int not null default 1,
  seq bigint not null default nextval('app.record_seq'),
  last_op uuid,
  constraint status_fits_kind check (status = any (case kind
    when 'task' then array['open','in_progress','waiting','done','cancelled']
    when 'doc' then array['recorded','approved']
    when 'report' then array['submitted','returned','approved']
    when 'meeting' then array['planned','held','cancelled']
    else array['active'] end)),
  constraint dated check (kind not in ('doc','report','meeting') or on_date is not null),
  constraint report_type check (kind <> 'report' or coalesce(data->>'report_type','') in ('daily','weekly'))
);
create index on app.records (seq);

create table app.settings (
  key text primary key,
  value jsonb not null,
  version int not null default 1
);

create table app.audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  client_at timestamptz,
  actor_id uuid,
  actor_name text not null,
  device text,
  action text not null,
  entity text not null,
  entity_id text not null,
  label text not null default '',
  old jsonb,
  new jsonb
);
create index on app.audit_log (at desc);
create index on app.audit_log (entity_id);

alter table app.teams enable row level security;
alter table app.profiles enable row level security;
alter table app.sessions enable row level security;
alter table app.records enable row level security;
alter table app.settings enable row level security;
alter table app.audit_log enable row level security;

-- ───────────── עזר ─────────────

create function app.fail(p_code text, p_msg text) returns void language plpgsql as $$
begin raise exception '%', p_msg using hint = p_code; end $$;

create function app.today() returns date language sql stable as
$$ select (now() at time zone 'Asia/Jerusalem')::date $$;

create function app.norm_phone(p text) returns text language sql immutable as $$
  select case
    when d = '' then null
    when left(d,2) = '00' then '+' || substr(d,3)
    when left(d,1) = '0' then '+972' || substr(d,2)
    else '+' || d end
  from (select regexp_replace(coalesce(p,''), '\D', '', 'g') d) x $$;

create function app.sid() returns uuid language sql stable as
$$ select nullif(auth.jwt()->>'session_id','')::uuid $$;

create function app.check_account(p app.profiles) returns void language plpgsql stable as $$
begin
  if p.id is null then
    perform app.fail('NO_PROFILE','החשבון לא מוכר במערכת. פנה למנהל המחלקה כדי שיוסיף אותך.');
  elsif not p.active then
    perform app.fail('DISABLED','החשבון הושבת. אם זו טעות, פנה למנהל המחלקה.');
  elsif p.access_until < app.today() then
    perform app.fail('EXPIRED','תקופת הגישה שלך הסתיימה. להארכה פנה למנהל המחלקה.');
  end if;
end $$;

-- המשתמש הנוכחי. כל פונקציה ציבורית מתחילה כאן.
create function app.me() returns app.profiles language plpgsql stable
security definer set search_path = app, pg_temp as $$
declare p app.profiles;
begin
  if auth.uid() is null then perform app.fail('AUTH','צריך להתחבר מחדש.'); end if;
  select * into p from app.profiles where auth_user_id = auth.uid();
  perform app.check_account(p);
  if not exists (select 1 from app.sessions s
      where s.session_id = app.sid() and s.profile_id = p.id and s.revoked_at is null) then
    perform app.fail('REVOKED','החיבור במכשיר הזה נותק. התחבר מחדש.');
  end if;
  return p;
end $$;

create function app.has(p app.profiles, perm text) returns boolean language sql immutable as
$$ select p.role = 'manager' or (p.role = 'deputy' and perm = any(p.perms)) $$;

create function app.can_read(p app.profiles, r app.records) returns boolean language sql immutable as $$
  select r.deleted_at is null and coalesce(case
    when p.role = 'manager' then true
    when p.id = any(r.shared_with) or r.created_by = p.id then true
    when p.role = 'reservist' then false            -- רק מה שאושר לו במפורש
    when p.id = any(r.assignees) then true
    when r.sensitive and not app.has(p,'sensitive') then false
    when p.role = 'deputy' then app.has(p, r.kind)
    when p.role = 'team_lead' then r.team_id = p.team_id
    else false end, false) $$;

-- עריכה מלאה (להבדיל מעדכון התקדמות של מבצע)
create function app.can_manage(p app.profiles, r app.records) returns boolean language sql immutable as $$
  select coalesce(app.has(p, r.kind) or (p.role = 'team_lead' and r.team_id = p.team_id), false)
     and app.can_read(p, r) $$;

create function app.rec_json(r app.records) returns jsonb language sql immutable as
$$ select to_jsonb(r) - 'seq' - 'last_op' - 'deleted_at' $$;

-- ───────────── יומן ביקורת ─────────────

create function app.flat(j jsonb) returns jsonb language sql immutable as $$
  select case when jsonb_typeof(j->'data') = 'object'
    then (j - 'data') || coalesce((select jsonb_object_agg('data.'||key, value) from jsonb_each(j->'data')), '{}')
    else j end - array['version','seq','updated_at','updated_by','last_op','created_at'] $$;

create function app.write_audit(p_action text, p_entity text, p_id text, p_label text, p_old jsonb, p_new jsonb)
returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles;
begin
  select * into p from app.profiles where auth_user_id = auth.uid();
  insert into app.audit_log (client_at, actor_id, actor_name, device, action, entity, entity_id, label, old, new)
  values (nullif(current_setting('app.client_at', true),'')::timestamptz, p.id, coalesce(p.full_name,'מערכת'),
    (select device from app.sessions where session_id = app.sid()),
    p_action, p_entity, p_id, coalesce(p_label,''), p_old, p_new);
end $$;

create function app.audit_row() returns trigger language plpgsql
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

create trigger audit after insert or update on app.records for each row execute function app.audit_row();
create trigger audit after insert or update on app.profiles for each row execute function app.audit_row();
create trigger audit after insert or update on app.teams for each row execute function app.audit_row();
create trigger audit after insert or update on app.settings for each row execute function app.audit_row();

-- אין מחיקה פיזית, והיומן אינו ניתן לשינוי
create function app.forbid() returns trigger language plpgsql as $$
begin raise exception 'אי אפשר למחוק או לשנות את % ישירות', tg_table_name; end $$;
create trigger no_delete before delete on app.records for each row execute function app.forbid();
create trigger no_delete before delete on app.profiles for each row execute function app.forbid();
create trigger no_delete before delete on app.teams for each row execute function app.forbid();
create trigger no_delete before delete on app.settings for each row execute function app.forbid();
create trigger immutable before update or delete on app.audit_log for each row execute function app.forbid();
create trigger no_truncate before truncate on app.audit_log execute function app.forbid();
create trigger no_truncate before truncate on app.records execute function app.forbid();

create function app.bump_record() returns trigger language plpgsql as $$
begin
  new.version := old.version + 1;
  new.seq := nextval('app.record_seq');
  new.updated_at := now();
  return new;
end $$;
create trigger bump before update on app.records for each row execute function app.bump_record();

create function app.bump_version() returns trigger language plpgsql as $$
begin new.version := old.version + 1; return new; end $$;
-- הפקת קישור או ניתוק אינם עריכה, ולכן לא מקדמים גרסה
create trigger bump before update of full_name on app.profiles for each row execute function app.bump_version();
create trigger bump before update on app.teams for each row execute function app.bump_version();
create trigger bump before update on app.settings for each row execute function app.bump_version();

-- ───────────── כניסה ─────────────

create function public.start_session(p_device text) returns void language plpgsql
security definer set search_path = app, pg_temp as $$
declare p app.profiles; s app.sessions; v_sid uuid := app.sid(); v_auth_at bigint; v_phone text;
begin
  if auth.uid() is null or v_sid is null then perform app.fail('AUTH','צריך להתחבר מחדש.'); end if;
  select * into p from app.profiles where auth_user_id = auth.uid();
  perform app.check_account(p);
  -- מספר שהוחלף בכרטיס המשתמש לא יכול להמשיך לשמש לכניסה
  v_phone := regexp_replace(coalesce(auth.jwt()->>'phone',''), '\D', '', 'g');
  if v_phone <> '' and '+' || v_phone <> p.phone then
    perform app.fail('REVOKED','מספר הטלפון שלך עודכן. בקש מהמנהל קישור כניסה חדש.');
  end if;
  select * into s from app.sessions where session_id = v_sid;
  if found then
    if s.revoked_at is not null or s.profile_id <> p.id then
      perform app.fail('REVOKED','החיבור במכשיר הזה נותק. התחבר מחדש.');
    end if;
    update app.sessions set last_seen = now(), device = left(p_device,120) where session_id = v_sid;
    return;
  end if;
  v_auth_at := coalesce((auth.jwt()->'amr'->0->>'timestamp')::bigint, 0);
  if v_auth_at < floor(extract(epoch from p.sessions_revoked_at)) then
    perform app.fail('REVOKED','החיבור במכשיר הזה נותק. התחבר מחדש.');
  end if;
  insert into app.sessions (session_id, profile_id, device) values (v_sid, p.id, left(p_device,120));
  perform app.write_audit('login','profiles', p.id::text, p.full_name, null, jsonb_build_object('device', left(p_device,120)));
end $$;

-- ───────────── סנכרון ─────────────

create function app.checksum(p app.profiles) returns bigint language sql stable
security definer set search_path = app, pg_temp as $$
  select coalesce(sum(('x'||left(r.id::text,8))::bit(32)::bigint + r.version),0)::bigint
  from app.records r where app.can_read(p, r) $$;

-- אנשים שמותר לראות: מנהל/סגן מורשה הכול; אחרים את הצוות ואת מי שמופיע בפריטים הגלויים להם
create function app.people(p app.profiles) returns jsonb language sql stable
security definer set search_path = app, pg_temp as $$
  with seen as (
    select unnest(r.assignees || r.created_by || r.updated_by) id from app.records r where app.can_read(p, r)
  )
  select coalesce(jsonb_agg(
    jsonb_build_object('id',x.id,'full_name',x.full_name,'role',x.role,'team_id',x.team_id,'active',x.active)
    || case when x.id = p.id or app.has(p,'users') or (p.role='team_lead' and x.team_id = p.team_id)
       then jsonb_build_object('phone',x.phone,'email',x.email) else '{}' end
    order by x.full_name, x.id), '[]')
  from app.profiles x
  where p.role in ('manager','deputy') or x.id = p.id
     or (p.role <> 'reservist' and x.team_id = p.team_id)
     or x.id in (select id from seen) $$;

create function public.sync_pull(p_cursor bigint, p_meta text) returns jsonb language plpgsql
security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); recs jsonb; n int; last_seq bigint; meta jsonb; top bigint;
begin
  update app.sessions set last_seen = now() where session_id = app.sid() and last_seen < now() - interval '5 minutes';
  select coalesce(max(seq),0) into top from app.records;
  select coalesce(jsonb_agg(app.rec_json(x::app.records)),'[]'), count(*), max(x.seq) into recs, n, last_seq
  from (select r.* from app.records r where r.seq > p_cursor and app.can_read(p, r) order by r.seq limit 300) x;
  meta := jsonb_build_object(
    'me', to_jsonb(p) - 'auth_user_id' - 'sessions_revoked_at',
    'people', app.people(p),
    'teams', (select coalesce(jsonb_agg(to_jsonb(t) order by t.name),'[]') from app.teams t
              where p.role <> 'reservist' or t.id = p.team_id),
    'settings', (select coalesce(jsonb_object_agg(key, jsonb_build_object('value',value,'version',version)),'{}') from app.settings));
  return jsonb_build_object('records', recs, 'more', n = 300,
    'cursor', case when n = 300 then last_seq else greatest(top, p_cursor) end,
    'checksum', app.checksum(p), 'meta_hash', md5(meta::text),
    'meta', case when md5(meta::text) is distinct from p_meta then meta end);
end $$;

-- נקרא רק כשסכום הביקורת לא תואם (למשל אחרי שינוי הרשאה או מחיקה)
create function public.visible_index() returns jsonb language plpgsql stable
security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me();
begin
  return (select coalesce(jsonb_object_agg(r.id, r.version),'{}') from app.records r where app.can_read(p, r));
end $$;

create function public.fetch_records(p_ids uuid[]) returns jsonb language plpgsql stable
security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me();
begin
  return (select coalesce(jsonb_agg(app.rec_json(r)),'[]') from app.records r where r.id = any(p_ids) and app.can_read(p, r));
end $$;

-- ───────────── שמירת פריט ─────────────
-- p_base: הגרסה שהמשתמש ראה. אם מישהו שינה מאז, מוחזר conflict ולא נשמר דבר.
-- p_ops: מזהי ניסיונות קודמים של אותו מכשיר, למקרה שהתשובה אבדה ברשת.
create function public.save_record(p_id uuid, p_base int, p_patch jsonb, p_op uuid, p_ops uuid[], p_client_at timestamptz)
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
    if r.version <> p_base and not coalesce(r.last_op = any(p_ops), false) then
      return jsonb_build_object('conflict', app.rec_json(r),
        'by', (select full_name from app.profiles where id = r.updated_by));
    end if;
  elsif p_base <> 0 then
    perform app.fail('GONE','הפריט לא נמצא בשרת.');
  end if;

  if not is_new and p_patch->'deleted' = 'true' then
    if not (app.has(p, r.kind) or (p.role='team_lead' and r.kind='task' and r.created_by=p.id and r.team_id=p.team_id)) then
      perform app.fail('DENIED','אין לך הרשאה למחוק. פנה למנהל המחלקה.');
    end if;
    update app.records set deleted_at = now(), updated_by = p.id, last_op = p_op where id = p_id;
    return jsonb_build_object('deleted', true);
  end if;

  select coalesce(jsonb_object_agg(key,value),'{}') into patch from jsonb_each(p_patch)
    where key in ('title','body','status','team_id','on_date','due_date','done_date','assignees','shared_with','sensitive')
       or (is_new and key = 'kind');

  if is_new then
    n := jsonb_populate_record(null::app.records, patch);
    n.id := p_id; n.created_by := p.id; n.created_at := now(); n.updated_at := now(); n.version := 1;
    n.seq := nextval('app.record_seq');
    n.body := coalesce(n.body,''); n.assignees := coalesce(n.assignees,'{}'); n.shared_with := coalesce(n.shared_with,'{}');
    n.sensitive := coalesce(n.sensitive,false); n.data := coalesce(p_patch->'data','{}');
    n.status := coalesce(n.status, case n.kind when 'task' then 'open' when 'doc' then 'recorded'
      when 'report' then 'submitted' when 'meeting' then 'planned' else 'active' end);
  else
    n := jsonb_populate_record(r, patch);
    n.data := r.data || coalesce(p_patch->'data','{}');
  end if;
  if length(trim(coalesce(n.title,''))) = 0 then perform app.fail('INVALID','חסרה כותרת. הוסף כותרת ושמור שוב.'); end if;
  n.updated_by := p.id; n.last_op := p_op;
  -- סגירת משימה תמיד מקבלת תאריך ביצוע
  if n.kind = 'task' then
    n.done_date := case when n.status = 'done' then coalesce(n.done_date, app.today()) end;
  end if;

  -- הרשאות
  if is_new then
    if app.has(p, n.kind) then null;
    elsif p.role = 'team_lead' then
      n.team_id := coalesce(n.team_id, p.team_id);
    elsif n.kind in ('doc','report') or (n.kind = 'task' and p.role <> 'reservist') then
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
    if r.created_by = p.id and r.kind in ('task','doc','report') then
      if changed && array['team_id','shared_with','sensitive'] or (r.kind = 'task' and 'assignees' = any(changed)) then
        perform app.fail('DENIED','אין לך הרשאה לשנות שיוך או צפייה בפריט הזה.');
      end if;
    elsif r.kind = 'task' and p.id = any(r.assignees) then
      if not (changed <@ array['status','done_date'] and data_changed <@ array['result']) or n.status = 'cancelled' then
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
  if r.status = 'approved' and not approver then
    perform app.fail('DENIED','הפריט כבר אושר ונעול לעריכה. פנה למנהל כדי לשנות.');
  end if;
  if n.status in ('approved','returned') and n.status is distinct from r.status then
    if not approver then perform app.fail('DENIED','רק מנהל יכול לאשר או להחזיר.'); end if;
  end if;
  if n.status = 'approved' then
    if r.status is distinct from 'approved' then n.approved_by := p.id; n.approved_at := now(); end if;
  else n.approved_by := null; n.approved_at := null;
  end if;

  -- מילואימניק רואה משימה רק אחרי שמנהל שייך אותה או אישר; הסרה מהמשימה סוגרת גם את הצפייה
  if not is_new and not (p_patch ? 'shared_with') then
    n.shared_with := array(select s from unnest(n.shared_with) s
      where not (s = any(r.assignees) and s <> all(n.assignees)));
  end if;
  if app.has(p, n.kind) and (is_new or p_patch ? 'assignees') then
    n.shared_with := array(select distinct s from unnest(n.shared_with || array(
      select x.id from app.profiles x where x.id = any(n.assignees) and x.role = 'reservist'
        and (is_new or x.id <> all(r.assignees)))) s);
  end if;

  if is_new then
    insert into app.records select (n).*;
  else
    update app.records set title=n.title, body=n.body, status=n.status, team_id=n.team_id, on_date=n.on_date,
      due_date=n.due_date, done_date=n.done_date, assignees=n.assignees, shared_with=n.shared_with,
      sensitive=n.sensitive, data=n.data, approved_by=n.approved_by, approved_at=n.approved_at,
      updated_by=n.updated_by, last_op=n.last_op where id = p_id;
  end if;
  select * into r from app.records where id = p_id;
  return jsonb_build_object('record', app.rec_json(r));
end $$;

create function public.restore_record(p_id uuid) returns void language plpgsql
security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me();
begin
  if p.role <> 'manager' then perform app.fail('DENIED','רק מנהל המחלקה יכול לשחזר פריט שנמחק.'); end if;
  update app.records set deleted_at = null, updated_by = p.id, last_op = null where id = p_id and deleted_at is not null;
  if not found then perform app.fail('GONE','הפריט כבר שוחזר.'); end if;
end $$;

-- ───────────── ניהול משתמשים ─────────────

-- סגן עם הרשאת משתמשים לא יכול לגעת במנהלים ובסגנים (מונע הרחבת הרשאות עצמית)
create function app.can_admin(p app.profiles, target_role text) returns boolean language sql immutable as
$$ select p.role = 'manager' or (app.has(p,'users') and target_role not in ('manager','deputy')) $$;

create function public.list_users() returns jsonb language plpgsql stable
security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me();
begin
  if not app.has(p,'users') then perform app.fail('DENIED','המסך פתוח למנהלים בלבד.'); end if;
  return (select coalesce(jsonb_agg(to_jsonb(x) - 'auth_user_id' - 'sessions_revoked_at' || jsonb_build_object(
      'last_seen', s.last_seen, 'device', s.device,
      'open_sessions', (select count(*) from app.sessions o where o.profile_id = x.id and o.revoked_at is null))
      order by x.active desc, x.full_name), '[]')
    from app.profiles x left join lateral (select last_seen, device from app.sessions
      where profile_id = x.id order by last_seen desc limit 1) s on true);
end $$;

create function public.save_user(p_id uuid, p_base int, p_patch jsonb) returns uuid language plpgsql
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
    where key in ('full_name','role','team_id','phone','email','active','access_until','perms');
  n := jsonb_populate_record(r, patch);
  n.id := p_id; n.full_name := trim(n.full_name); n.phone := app.norm_phone(n.phone);
  n.email := nullif(lower(trim(n.email)),''); n.active := coalesce(n.active,true);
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
    insert into app.profiles (id, full_name, role, team_id, phone, email, active, access_until, perms)
    values (n.id, n.full_name, n.role, n.team_id, n.phone, n.email, n.active, n.access_until, n.perms);
  else
    -- השבתה או החלפת טלפון מנתקות מיד את כל המכשירים
    if (r.active and not n.active) or r.phone <> n.phone then
      n.sessions_revoked_at := now();
      update app.sessions set revoked_at = now() where profile_id = p_id and revoked_at is null;
    end if;
    update app.profiles set full_name=n.full_name, role=n.role, team_id=n.team_id, phone=n.phone, email=n.email,
      active=n.active, access_until=n.access_until, perms=n.perms, sessions_revoked_at=n.sessions_revoked_at where id = p_id;
  end if;
  return p_id;
end $$;

create function public.disconnect_user(p_id uuid) returns void language plpgsql
security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); t app.profiles;
begin
  select * into t from app.profiles where id = p_id;
  if t.id is null or not app.can_admin(p, t.role) then perform app.fail('DENIED','אין לך הרשאה לנתק את המשתמש הזה.'); end if;
  update app.profiles set sessions_revoked_at = now() where id = p_id;
  update app.sessions set revoked_at = now() where profile_id = p_id and revoked_at is null;
end $$;

-- משמש את פונקציית הקצה user-access: בודק שמותר להפיק קישור כניסה למשתמש
create function public.access_target(p_id uuid) returns jsonb language plpgsql stable
security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); t app.profiles;
begin
  select * into t from app.profiles where id = p_id;
  if t.id is null or not app.can_admin(p, t.role) then perform app.fail('DENIED','אין לך הרשאה להפיק קישור למשתמש הזה.'); end if;
  perform app.check_account(t);
  return jsonb_build_object('id',t.id,'phone',t.phone,'email',t.email,'auth_user_id',t.auth_user_id);
end $$;

create function public.link_auth_user(p_id uuid, p_auth uuid) returns void language sql
security definer set search_path = app, pg_temp as
$$ update app.profiles set auth_user_id = p_auth where id = p_id $$;

-- מנהל ראשון. מורץ פעם אחת מתוך עורך ה-SQL, אחרי יצירת המשתמש ב-Authentication.
create function app.bootstrap_manager(p_auth uuid, p_name text, p_phone text, p_email text) returns uuid
language plpgsql as $$
declare v uuid;
begin
  if exists (select 1 from app.profiles where role = 'manager') then raise exception 'כבר קיים מנהל'; end if;
  insert into app.profiles (auth_user_id, full_name, role, phone, email)
  values (p_auth, p_name, 'manager', app.norm_phone(p_phone), lower(p_email)) returning id into v;
  return v;
end $$;

-- ───────────── הגדרות וצוותים ─────────────

create function public.save_setting(p_key text, p_base int, p_value jsonb) returns void language plpgsql
security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me();
begin
  if not app.has(p,'settings') then perform app.fail('DENIED','אין לך הרשאה לשנות הגדרות.'); end if;
  update app.settings set value = p_value where key = p_key and version = p_base;
  if not found then perform app.fail('CONFLICT','מישהו אחר עדכן את ההגדרה הזו בינתיים. צא מהמסך, היכנס שוב ובדוק.'); end if;
end $$;

create function public.save_team(p_id uuid, p_base int, p_name text, p_active boolean) returns void language plpgsql
security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me();
begin
  if not app.has(p,'settings') then perform app.fail('DENIED','אין לך הרשאה לנהל צוותים.'); end if;
  if length(trim(coalesce(p_name,''))) = 0 then perform app.fail('INVALID','חסר שם צוות.'); end if;
  if exists (select 1 from app.teams where name = trim(p_name) and id <> p_id) then perform app.fail('INVALID','כבר קיים צוות בשם הזה.'); end if;
  if p_base = 0 then insert into app.teams (id, name) values (p_id, trim(p_name));
  else
    update app.teams set name = trim(p_name), active = p_active where id = p_id and version = p_base;
    if not found then perform app.fail('CONFLICT','מישהו אחר עדכן את הצוות בינתיים. נסה שוב.'); end if;
  end if;
end $$;

-- ───────────── ביקורת ─────────────

create function app.audit_json(a app.audit_log) returns jsonb language sql immutable as $$ select to_jsonb(a) $$;

create function public.search_audit(p_q text, p_actor uuid, p_entity text, p_action text, p_from date, p_to date, p_before bigint)
returns jsonb language plpgsql stable security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); q text := '%' || replace(replace(replace(coalesce(p_q,''),'\','\\'),'%','\%'),'_','\_') || '%';
begin
  if not app.has(p,'audit') then perform app.fail('DENIED','יומן הביקורת פתוח למנהלים בלבד.'); end if;
  return (select coalesce(jsonb_agg(app.audit_json(x::app.audit_log) order by x.id desc),'[]') from (
    select a.* from app.audit_log a
    where (p_before is null or a.id < p_before)
      and (p_actor is null or a.actor_id = p_actor)
      and (p_entity is null or a.entity = p_entity)
      and (p_action is null or a.action = p_action)
      and (p_from is null or (a.at at time zone 'Asia/Jerusalem')::date >= p_from)
      and (p_to is null or (a.at at time zone 'Asia/Jerusalem')::date <= p_to)
      and (coalesce(p_q,'') = '' or a.label ilike q or a.actor_name ilike q or a.old::text ilike q or a.new::text ilike q)
      and (p.role = 'manager' or a.entity in ('profiles','teams','settings')
           or exists (select 1 from app.records r where r.id::text = a.entity_id and app.can_read(p, r)))
    order by a.id desc limit 50) x);
end $$;

create function public.record_history(p_id uuid) returns jsonb language plpgsql stable
security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me();
begin
  if not exists (select 1 from app.records r where r.id = p_id and app.can_read(p, r)) then
    perform app.fail('DENIED','אין לך הרשאה לפריט הזה.');
  end if;
  return (select coalesce(jsonb_agg(app.audit_json(a) order by a.id desc),'[]') from app.audit_log a where a.entity_id = p_id::text);
end $$;

-- ───────────── הרשאות הרצה ─────────────

do $$ declare f record; begin
  for f in select p.oid::regprocedure sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'app' or (n.nspname = 'public' and p.proname in ('start_session','sync_pull','visible_index','fetch_records',
      'save_record','restore_record','list_users','save_user','disconnect_user','access_target','link_auth_user',
      'save_setting','save_team','search_audit','record_history'))
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.sig::text not like 'app.%' then
      execute format('grant execute on function %s to %s', f.sig,
        case f.proname when 'link_auth_user' then 'service_role' else 'authenticated' end);
    end if;
  end loop;
end $$;

-- ───────────── ברירות מחדל ─────────────

insert into app.settings (key, value) values
 ('alerts', '{"daily_report_time":"17:00","daily_report_days":[0,1,2,3,4],"daily_report_roles":["team_lead","soldier"],"due_soon_days":2,"meetings_ahead_days":7}'),
 ('weekly_template', '["מה בוצע השבוע","מה לא הושלם ולמה","תקלות וחסרים","תוכנית לשבוע הבא","נושאים להחלטת מנהל"]'),
 ('presentation_template', '["שער","תמונת מצב","משימות שהושלמו","תפוקות ומספרים","פערים וחסמים","תוכנית להמשך"]'),
 ('work_types', '["ייצור","תיקון","התאמה","גזירה","תפירה","אחר"]'),
 ('inventory_categories', '["ציוד","חומרי גלם","כלי עבודה","מתכלים","אחר"]'),
 ('meeting_partners', '["מחלקת טקסטיל","פגישת צוות","ספק","יחידה אחרת"]');
