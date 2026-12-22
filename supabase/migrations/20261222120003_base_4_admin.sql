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
 ('alerts', '{"daily_report_time":"16:30","daily_report_deadline":"19:00","daily_report_days":[0,1,2,3,4],"daily_report_people":[],"due_soon_days":2,"meetings_ahead_days":7}'),
 ('weekly_template', '["מה בוצע השבוע","מה לא הושלם ולמה","תקלות וחסרים","תוכנית לשבוע הבא","נושאים להחלטת מנהל"]'),
 ('presentation_template', '{"open":"סיכום שבוע","metrics":"מדדי השבוע","photos":"תמונות מהשבוע","done":"מה הושלם","problems":"חוסרים ובעיות","moves":"תנועות מלאי","plan":"תוכנית לשבוע הבא"}'),
 ('daily_template', '["מה בוצע היום","מה לא בוצע ולמה","חוסרים ותקלות","ציוד חסר","מה מתוכנן למחר"]'),
 ('work_types', '["ייצור","תיקון","התאמה","גזירה","תפירה","אחר"]'),
 ('inventory_categories', '["כלי עבודה","מכונות","חומרי גלם","ציוד בטיחות","אחר"]'),
 ('meeting_partners', '["מחלקת טקסטיל","פגישת צוות","ספק","יחידה אחרת"]');
