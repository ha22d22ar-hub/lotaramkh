-- סגירת פרצות: כניסה ראשונה רק בקישור אישי, חסימה בשרת עד שנבחר קוד, הגבלת ניסיונות לפי מכשיר, ומועד ביצוע לפי שעון השרת.

create table app.invites (
  profile_id uuid primary key references app.profiles,
  hash text not null unique,
  until timestamptz not null default now() + interval '7 days'
);
create table app.login_devices (
  profile_id uuid not null references app.profiles,
  device text not null,
  fails int not null default 0,
  blocked_until timestamptz,
  primary key (profile_id, device)
);
alter table app.invites enable row level security;
alter table app.login_devices enable row level security;
alter table app.login_tries add column ip text not null default '';

create function app.digest(t text) returns text language sql immutable set search_path = extensions, pg_temp as
$$ select encode(extensions.digest(t, 'sha256'), 'hex') $$;

-- ───────────── חסימה בשרת עד שנבחר קוד ─────────────
do $$ declare s text := pg_get_functiondef('app.me()'::regprocedure); begin
  execute replace(s, 'FUNCTION app.me()', 'FUNCTION app.me_any()');
end $$;
create or replace function app.me() returns app.profiles language plpgsql stable security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me_any();
begin
  if app.needs_code(p) then perform app.fail('NO_CODE','צריך לבחור קוד אישי לפני שממשיכים.'); end if;
  return p;
end $$;

create function pg_temp.swap(p_fn text, p_old text, p_new text) returns void language plpgsql as $$
declare s text := pg_get_functiondef(p_fn::regprocedure);
begin
  if array_length(string_to_array(s, p_old), 1) <> 2 then raise exception 'לא נמצא פעם אחת ב-%: %', p_fn, p_old; end if;
  execute replace(s, p_old, p_new);
end $$;
select pg_temp.swap('public.set_login_code(text)', 'app.me()', 'app.me_any()');
select app.extend('public.set_login_code(text)', '  -- מי שנכנס קודם רק עם השם מנותק', '  delete from app.invites where profile_id = p.id;
');
select app.extend('public.reset_login_code(uuid)', '  delete from app.login_codes where profile_id = p_id;', '  delete from app.login_devices where profile_id = p_id;
  delete from app.invites where profile_id = p_id;
');

-- ───────────── קישור אישי לכניסה הראשונה ─────────────
create function app.new_invite(p_id uuid) returns text language plpgsql security definer set search_path = app, pg_temp as $$
declare t text := encode(extensions.gen_random_bytes(20), 'hex');
begin
  insert into app.invites (profile_id, hash) values (p_id, app.digest(t))
    on conflict (profile_id) do update set hash = excluded.hash, until = excluded.until;
  return t;
end $$;
create function public.make_invite(p_id uuid) returns text language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); t app.profiles;
begin
  select * into t from app.profiles where id = p_id;
  if t.id is null or not app.can_admin(p, t.role) then perform app.fail('DENIED','אין לך הרשאה להפיק קישור למשתמש הזה.'); end if;
  perform app.check_account(t);
  if not app.needs_code(t) then perform app.fail('INVALID','כבר נבחר קוד אישי. אם הקוד נשכח, אפס אותו ואז הפק קישור.'); end if;
  perform app.write_audit('invite', 'profiles', t.id::text, t.full_name, null, null);
  return app.new_invite(t.id);
end $$;
-- לעורך ה-SQL בלבד: קישורים למנהלים שעוד לא בחרו קוד. כל הרצה מבטלת את הקישורים הקודמים.
create function app.first_links(p_site text default 'https://ha22d22ar-hub.github.io/lotaramkh/docs/') returns table (name text, link text)
language sql security definer set search_path = app, pg_temp as
$$ select x.full_name, p_site || '#/login?i=' || app.new_invite(x.id) from app.profiles x where x.role = 'manager' and x.active and app.needs_code(x) order by 1 $$;

drop function public.name_target(text, text);
create function public.name_target(p_name text, p_code text default null, p_device text default null, p_ip text default null, p_invite text default null) returns jsonb language plpgsql
security definer set search_path = app, extensions, pg_temp as $$
declare t app.profiles; c app.login_codes; d app.login_devices; n int; wait timestamptz; q text := trim(coalesce(p_name,'')); dev text := case when length(p_device) >= 20 then app.digest(p_device) end; v_ip text := case when p_ip <> '' then app.digest('ip:' || p_ip) else '' end;
begin
  delete from app.login_tries where at < now() - interval '1 day';
  if p_invite is not null then
    select x.* into t from app.invites i join app.profiles x on x.id = i.profile_id
      where i.hash = app.digest(p_invite) and i.until > now() and x.active and coalesce(x.access_until >= app.today(), true) and app.needs_code(x);
    if t.id is null then return jsonb_build_object('error', 'הקישור כבר נוצל או שפג תוקפו. אם כבר בחרת קוד, היכנס עם השם והקוד. אם לא, בקש קישור חדש מהמנהל.'); end if;
    if dev is not null then insert into app.login_devices (profile_id, device) values (t.id, dev) on conflict do nothing; end if;
    return jsonb_build_object('id', t.id, 'phone', t.phone, 'email', t.email, 'auth_user_id', t.auth_user_id);
  end if;

  select * into t from app.profiles where name_login and active and coalesce(access_until >= app.today(), true) and split_part(full_name,' ',1) = q;
  if t.id is not null then select * into c from app.login_codes where profile_id = t.id for update; end if;
  select * into d from app.login_devices where profile_id = t.id and device = dev for update;
  -- מכשיר שכבר נכנס בעבר לא נחסם בגלל ניסיונות של אחרים
  if d.device is null and (select count(*) from app.login_tries where not ok and ip = v_ip and at > now() - interval '10 minutes') >= 20 then
    return jsonb_build_object('error', 'היו יותר מדי ניסיונות מהחיבור הזה. חכה עשר דקות ונסה שוב.');
  end if;
  if t.id is null then
    insert into app.login_tries (ok, ip) values (false, v_ip);
    return jsonb_build_object('error', 'השם לא מוכר. כתוב שם פרטי בלבד, או בקש מהמנהל קישור כניסה.');
  end if;
  if c.profile_id is null then
    return jsonb_build_object('error', 'בכניסה הראשונה נכנסים בקישור אישי. בקש אותו מהמנהל, ואחריו תבחר קוד.');
  end if;
  wait := case when d.device is null then c.blocked_until else d.blocked_until end;
  if wait > now() then
    return jsonb_build_object('error', 'היו יותר מדי ניסיונות. אפשר לנסות שוב ב-' || to_char(wait at time zone 'Asia/Jerusalem', 'HH24:MI') || ', או לבקש מהמנהל לאפס את הקוד.');
  end if;
  if coalesce(p_code,'') = '' then return '{"need_code":true}'; end if;
  if extensions.crypt(p_code, c.hash) <> c.hash then
    insert into app.login_tries (ok, ip) values (false, v_ip);
    n := case when d.device is null then c.fails else d.fails end + 1;
    if d.device is null then
      update app.login_codes set fails = n, blocked_until = case when n % 5 = 0 then now() + least(interval '10 minutes' * power(2, n / 5 - 1), interval '24 hours') end where profile_id = t.id;
    else
      update app.login_devices set fails = n, blocked_until = case when n % 5 = 0 then now() + least(interval '10 minutes' * power(2, n / 5 - 1), interval '24 hours') end where profile_id = t.id and device = dev;
    end if;
    return jsonb_build_object('error', case when n % 5 = 0 then 'הקוד שגוי. הכניסה ננעלה לזמן מה.' else 'הקוד שגוי. שכחת? בקש מהמנהל לאפס אותו.' end);
  end if;
  if d.device is null then update app.login_codes set fails = 0, blocked_until = null where profile_id = t.id; end if;
  if dev is not null then
    insert into app.login_devices (profile_id, device) values (t.id, dev) on conflict (profile_id, device) do update set fails = 0, blocked_until = null;
  end if;
  return jsonb_build_object('id', t.id, 'phone', t.phone, 'email', t.email, 'auth_user_id', t.auth_user_id);
end $$;
select app.extend('public.list_users()', '''last_seen'', s.last_seen,', '''invited_until'', (select i.until from app.invites i where i.profile_id = x.id and i.until > now()), ');

-- ───────────── המועד הרשמי הוא שעון השרת ─────────────
-- השעה שהטלפון טען נשמרת לידו, רק כשהיא מוקדמת ביותר מעשר דקות (שעון שהוזז, או דיווח שחיכה לקליטה)
create function app.phone_at(p_at timestamptz) returns timestamptz language sql stable set search_path = app, pg_temp as
$$ select case when p_at < now() - interval '10 minutes' then p_at end $$;

do $do$ declare f text := 'app.check_task(app.profiles,app.records,app.records,boolean,jsonb,timestamptz)'; begin
  perform pg_temp.swap(f, 'ts timestamptz := least(coalesce(p_client_at, now()), now());', 'ts timestamptz := now(); late timestamptz := app.phone_at(p_client_at);');
  perform pg_temp.swap(f, 'if ts < coalesce(r.created_at, now() - interval ''30 days'') then ts := now(); end if;', 'if late < coalesce(r.created_at, now() - interval ''30 days'') then late := null; end if;');
  perform pg_temp.swap(f, 'n.data := n.data - ''review_note'' - ''done_time'';', 'n.data := (n.data - ''review_note'' - ''done_time'' - ''done_phone'') || jsonb_strip_nulls(jsonb_build_object(''done_phone'', late));');
  perform pg_temp.swap(f, 'n.data := n.data - ''done_time''; n.approved_by := null; n.approved_at := null;', 'n.data := n.data - ''done_time'' - ''done_phone''; n.approved_by := null; n.approved_at := null;
  elsif not boss then n.done_date := r.done_date;');
  perform app.extend(f, '  n.data := n.data || jsonb_build_object(''log'', log || added);', '  if late is not null then added := (select coalesce(jsonb_agg(y.v || jsonb_build_object(''phone'', late) order by y.i), ''[]'') from jsonb_array_elements(added) with ordinality y(v, i)); end if;
');
end $do$;
select pg_temp.swap('public.save_record(uuid,int,jsonb,uuid,uuid[],timestamptz)', '#- ''{data,done_time}''', '#- ''{data,done_time}'' #- ''{data,done_phone}''');

do $do$ declare f text := 'app.finish_run(app.profiles,app.records,jsonb,uuid,timestamptz)'; begin
  perform pg_temp.swap(f, 'declare ts timestamptz', 'declare late timestamptz; ts timestamptz');
  perform app.extend(f, '  if exists (select 1 from jsonb_array_elements(r.data->''checklist'') c where jsonb_typeof(x->''items''', '  late := app.phone_at(ts); ts := now(); loc := ts at time zone ''Asia/Jerusalem'';
');
  perform pg_temp.swap(f, 'data = (data - ''missed'') ||', 'data = (data - ''missed'' - ''done_phone'') || jsonb_strip_nulls(jsonb_build_object(''done_phone'', late)) ||');
  perform pg_temp.swap(f, '''at'', ts, ''status'', ''done'', ''text''', '''at'', ts, ''phone'', late, ''status'', ''done'', ''text''');
  perform pg_temp.swap(f, '|| to_char(loc,''HH24:MI'') || case bad', '|| to_char(loc,''HH24:MI'') || coalesce('' (לפי הטלפון בוצע ב-'' || to_char(late at time zone ''Asia/Jerusalem'', ''FMDD.FMMM HH24:MI'') || '')'', '''') || case bad');
end $do$;
do $do$ declare s text := pg_get_functiondef('app.tick_tasks(timestamp)'::regprocedure); begin
  if strpos(s, '''done_time'',') = 0 then raise exception 'tick_tasks'; end if;
  execute replace(s, '''done_time'',', '''done_time'',''done_phone'',');
end $do$;
select pg_temp.swap('public.ack_message(uuid,timestamptz)', 'greatest(least(coalesce(p_at, now()), now()), m.created_at)', 'now()');

revoke all on function app.me_any(), app.me(), app.digest(text), app.new_invite(uuid), app.first_links(text), app.phone_at(timestamptz), public.make_invite(uuid), public.name_target(text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.make_invite(uuid) to authenticated;
grant execute on function public.name_target(text,text,text,text,text) to service_role;

-- מי שנכנס רק עם שם ועוד לא בחר קוד מנותק, וייכנס שוב בקישור אישי
update app.sessions s set revoked_at = now() from app.profiles p where p.id = s.profile_id and s.revoked_at is null and app.needs_code(p);
