-- כניסה זמנית עם שם פרטי בלבד, רק למי שהמנהל סימן. אין כאן אימות: מי שיודע את השם נכנס. השמות נשמרים במסד בלבד.

alter table app.profiles alter column phone drop not null, add column name_login boolean not null default false;
create table app.login_tries (at timestamptz not null default now(), ok boolean not null);
create index on app.login_tries (at);
alter table app.login_tries enable row level security;

create function public.name_target(p_name text) returns jsonb language plpgsql
security definer set search_path = app, pg_temp as $$
declare t app.profiles; q text := trim(coalesce(p_name,''));
begin
  delete from app.login_tries where at < now() - interval '1 day';
  if (select count(*) from app.login_tries where not ok and at > now() - interval '10 minutes') >= 30 then
    return jsonb_build_object('error', 'היו יותר מדי ניסיונות. חכה עשר דקות ונסה שוב.');
  end if;
  select * into t from app.profiles where name_login and active and coalesce(access_until >= app.today(), true) and split_part(full_name,' ',1) = q;
  insert into app.login_tries (ok) values (t.id is not null);
  if t.id is null then return jsonb_build_object('error', 'השם לא מוכר. כתוב שם פרטי בלבד, או בקש מהמנהל קישור כניסה.'); end if;
  return jsonb_build_object('id', t.id, 'phone', t.phone, 'email', t.email, 'auth_user_id', t.auth_user_id);
end $$;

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
    where key in ('full_name','role','team_id','phone','email','active','access_until','perms','job','name_login');
  n := jsonb_populate_record(r, patch);
  n.id := p_id; n.full_name := trim(n.full_name); n.phone := app.norm_phone(n.phone);
  n.email := nullif(lower(trim(n.email)),''); n.active := coalesce(n.active,true); n.name_login := coalesce(n.name_login,false); n.job := left(trim(coalesce(n.job,'')),60);
  n.perms := case when n.role = 'deputy' then coalesce(n.perms,'{}') else '{}' end;
  if n.role <> 'reservist' then n.access_until := null; end if;

  if not app.can_admin(p, n.role) or (not is_new and not app.can_admin(p, r.role)) then
    perform app.fail('DENIED','אין לך הרשאה לנהל משתמש בתפקיד הזה.');
  end if;
  if coalesce(length(n.full_name),0) < 2 then perform app.fail('INVALID','חסר שם מלא.'); end if;
  if (n.phone is null and not n.name_login) or n.phone !~ '^\+[0-9]{9,15}$' then perform app.fail('INVALID','מספר הטלפון לא תקין. לדוגמה: 050-1234567.'); end if;
  if n.role = 'reservist' and n.access_until is null then perform app.fail('INVALID','למילואימניק חייבים לקבוע תאריך סיום גישה.'); end if;
  if n.role = 'team_lead' and n.team_id is null then perform app.fail('INVALID','למפקד צוות חייבים לבחור צוות.'); end if;
  if exists (select 1 from app.profiles where phone = n.phone and id <> p_id) then
    perform app.fail('INVALID','כבר קיים משתמש עם מספר הטלפון הזה.');
  end if;
  if n.name_login and n.active and exists (select 1 from app.profiles where name_login and active and id <> p_id and split_part(full_name,' ',1) = split_part(n.full_name,' ',1)) then
    perform app.fail('INVALID','כבר יש מי שנכנס עם השם הפרטי הזה.');
  end if;
  if not is_new and r.role = 'manager' and r.active and (n.role <> 'manager' or not n.active)
     and not exists (select 1 from app.profiles where role='manager' and active and id <> p_id) then
    perform app.fail('INVALID','זה המנהל הפעיל היחיד. מנה קודם מנהל נוסף.');
  end if;

  if is_new then
    insert into app.profiles (id, full_name, role, team_id, phone, email, active, access_until, perms, job, name_login)
    values (n.id, n.full_name, n.role, n.team_id, n.phone, n.email, n.active, n.access_until, n.perms, n.job, n.name_login);
  else
    -- השבתה או החלפת טלפון מנתקות מיד את כל המכשירים
    if (r.active and not n.active) or r.phone is distinct from n.phone or (r.name_login and not n.name_login) then
      n.sessions_revoked_at := now();
      update app.sessions set revoked_at = now() where profile_id = p_id and revoked_at is null;
    end if;
    update app.profiles set full_name=n.full_name, role=n.role, team_id=n.team_id, phone=n.phone, email=n.email,
      active=n.active, access_until=n.access_until, perms=n.perms, job=n.job, name_login=n.name_login, sessions_revoked_at=n.sessions_revoked_at where id = p_id;
  end if;
  return p_id;
end $$;

revoke all on function public.name_target(text) from public, anon, authenticated;
grant execute on function public.name_target(text) to service_role;
