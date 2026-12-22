-- קוד אישי לנכנסים בשם פרטי. בכניסה הראשונה בוחרים קוד, ומאז השם לבדו לא מספיק.

create table app.login_codes (
  profile_id uuid primary key references app.profiles,
  hash text not null,
  set_at timestamptz not null default now(),
  fails int not null default 0,
  blocked_until timestamptz
);
alter table app.login_codes enable row level security;

drop function public.name_target(text);
create function public.name_target(p_name text, p_code text default null) returns jsonb language plpgsql
security definer set search_path = app, extensions, pg_temp as $$
declare t app.profiles; c app.login_codes; n int; q text := trim(coalesce(p_name,''));
begin
  delete from app.login_tries where at < now() - interval '1 day';
  if (select count(*) from app.login_tries where not ok and at > now() - interval '10 minutes') >= 30 then
    return jsonb_build_object('error', 'היו יותר מדי ניסיונות. חכה עשר דקות ונסה שוב.');
  end if;
  select * into t from app.profiles where name_login and active and coalesce(access_until >= app.today(), true) and split_part(full_name,' ',1) = q;
  insert into app.login_tries (ok) values (t.id is not null);
  if t.id is null then return jsonb_build_object('error', 'השם לא מוכר. כתוב שם פרטי בלבד, או בקש מהמנהל קישור כניסה.'); end if;
  select * into c from app.login_codes where profile_id = t.id for update;
  if found then
    if c.blocked_until > now() then return jsonb_build_object('error', 'היו יותר מדי ניסיונות. אפשר לנסות שוב ב-' || to_char(c.blocked_until at time zone 'Asia/Jerusalem', 'HH24:MI') || ', או לבקש מהמנהל לאפס את הקוד.'); end if;
    if coalesce(p_code,'') = '' then return '{"need_code":true}'; end if;
    if extensions.crypt(p_code, c.hash) <> c.hash then
      n := c.fails + 1;
      update app.login_codes set fails = n, blocked_until = case when n % 5 = 0 then now() + least(interval '10 minutes' * power(2, n / 5 - 1), interval '24 hours') end where profile_id = t.id;
      return jsonb_build_object('error', case when n % 5 = 0 then 'הקוד שגוי. הכניסה ננעלה לזמן מה.' else 'הקוד שגוי. שכחת? בקש מהמנהל לאפס אותו.' end);
    end if;
    update app.login_codes set fails = 0, blocked_until = null where profile_id = t.id;
  end if;
  return jsonb_build_object('id', t.id, 'phone', t.phone, 'email', t.email, 'auth_user_id', t.auth_user_id);
end $$;

create function app.needs_code(p app.profiles) returns boolean language sql stable security definer set search_path = app, pg_temp as
$$ select p.name_login and not exists (select 1 from app.login_codes where profile_id = p.id) $$;

-- בחירת קוד פעם אחת. קוד קיים מוחלף רק אחרי איפוס של מנהל.
create function public.set_login_code(p_code text) returns void language plpgsql security definer set search_path = app, extensions, pg_temp as $$
declare p app.profiles := app.me(); n int;
begin
  if coalesce(p_code,'') !~ '^[0-9]{6}$' then perform app.fail('INVALID','הקוד צריך להיות בן 6 ספרות.'); end if;
  if p_code ~ '^(\d)\1{5}$' or p_code in ('123456','654321','012345') then perform app.fail('INVALID','הקוד קל מדי לניחוש. בחר קוד אחר.'); end if;
  insert into app.login_codes (profile_id, hash) values (p.id, extensions.crypt(p_code, extensions.gen_salt('bf', 8))) on conflict do nothing;
  get diagnostics n = row_count;
  if n = 0 then perform app.fail('INVALID','כבר נבחר קוד. כדי להחליף אותו צריך לבקש מהמנהל לאפס.'); end if;
  -- מי שנכנס קודם רק עם השם מנותק
  update app.sessions set revoked_at = now() where profile_id = p.id and revoked_at is null and session_id <> app.sid();
  perform app.write_audit('code_set', 'profiles', p.id::text, p.full_name, null, null);
end $$;

create function public.reset_login_code(p_id uuid) returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); t app.profiles;
begin
  select * into t from app.profiles where id = p_id;
  if t.id is null or not app.can_admin(p, t.role) then perform app.fail('DENIED','אין לך הרשאה לאפס את הקוד הזה.'); end if;
  delete from app.login_codes where profile_id = p_id;
  perform public.disconnect_user(p_id);
  perform app.write_audit('code_reset', 'profiles', t.id::text, t.full_name, null, null);
end $$;

do $$ declare s text := pg_get_functiondef('public.sync_pull(bigint,text)'::regprocedure); a text := '''me'', to_jsonb(p) - ''auth_user_id'' - ''sessions_revoked_at'''; begin
  if array_length(string_to_array(s, a), 1) <> 2 then raise exception 'sync_pull'; end if;
  execute replace(s, a, a || ' || jsonb_build_object(''needs_code'', app.needs_code(p))');
end $$;
select app.extend('public.list_users()', '''last_seen'', s.last_seen,', '''has_code'', exists (select 1 from app.login_codes c where c.profile_id = x.id), ');

revoke all on function public.name_target(text, text), app.needs_code(app.profiles), public.set_login_code(text), public.reset_login_code(uuid) from public, anon, authenticated;
grant execute on function public.name_target(text, text) to service_role;
grant execute on function public.set_login_code(text), public.reset_login_code(uuid) to authenticated;
