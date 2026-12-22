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
$$ select p.role = 'manager' or (p.role = 'deputy' and case perm when 'move' then 'inventory' else perm end = any(p.perms)) $$;

create function app.can_read(p app.profiles, r app.records) returns boolean language sql immutable as $$
  select r.deleted_at is null and coalesce(case
    when p.role = 'manager' then true
    when p.id = any(r.shared_with) or r.created_by = p.id then true
    when p.role = 'reservist' then false            -- רק מה שאושר לו במפורש
    when p.id = any(r.assignees) or r.data->>'holder' = p.id::text then true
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
    else j end - array['version','seq','updated_at','updated_by','last_op','created_at','data.thumb','data.snapshot'] $$;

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
