-- כניסה עם זיהוי פנים, אצבע או סיסמת המכשיר. במסד נשמר רק מפתח ציבורי: שום נתון ביומטרי לא יוצא מהמכשיר.

create table app.passkeys (
  cred text primary key check (length(cred) between 10 and 1500),
  profile_id uuid not null references app.profiles,
  alg int not null check (alg in (-7, -257)),
  key text not null check (length(key) between 50 and 2000),
  device text not null default '',
  created_at timestamptz not null default now(),
  used_at timestamptz
);
create index on app.passkeys (profile_id);
create table app.passkey_used (challenge text primary key, at timestamptz not null default now());
alter table app.passkeys enable row level security;
alter table app.passkey_used enable row level security;

-- הוספה דורשת גם את הקוד האישי, כדי שמי שתפס מכשיר פתוח לא יוסיף את עצמו
create function public.passkey_add(p_cred text, p_alg int, p_key text, p_device text, p_code text) returns jsonb language plpgsql security definer set search_path = app, extensions, pg_temp as $$
declare p app.profiles := app.me(); c app.login_codes; n int;
begin
  select * into c from app.login_codes where profile_id = p.id for update;
  if found then
    if c.blocked_until > now() then return jsonb_build_object('error', 'היו יותר מדי ניסיונות. אפשר לנסות שוב ב-' || to_char(c.blocked_until at time zone 'Asia/Jerusalem', 'HH24:MI') || '.'); end if;
    if extensions.crypt(coalesce(p_code,''), c.hash) <> c.hash then
      n := c.fails + 1;
      update app.login_codes set fails = n, blocked_until = case when n % 5 = 0 then now() + least(interval '10 minutes' * power(2, n / 5 - 1), interval '24 hours') end where profile_id = p.id;
      return '{"error":"הקוד האישי שגוי."}';
    end if;
    update app.login_codes set fails = 0, blocked_until = null where profile_id = p.id;
  end if;
  if exists (select 1 from app.passkeys where cred = p_cred) then perform app.fail('INVALID','המכשיר כבר רשום.'); end if;
  insert into app.passkeys (cred, profile_id, alg, key, device) values (p_cred, p.id, p_alg, p_key, left(coalesce(p_device,''),120));
  delete from app.passkeys where profile_id = p.id and cred not in (select cred from app.passkeys where profile_id = p.id order by created_at desc, cred limit 8);
  perform app.write_audit('face_on', 'profiles', p.id::text, p.full_name, null, null);
  return '{"ok":true}';
end $$;
create function public.passkey_remove(p_cred text) returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me();
begin
  delete from app.passkeys where cred = p_cred and profile_id = p.id;
  if found then perform app.write_audit('face_off', 'profiles', p.id::text, p.full_name, null, null); end if;
end $$;

-- לפונקציית הקצה passkey בלבד
create function public.passkey_get(p_cred text) returns jsonb language sql stable security definer set search_path = app, pg_temp as $$
  select jsonb_build_object('alg', k.alg, 'key', k.key, 'id', x.id, 'email', x.email, 'auth_user_id', x.auth_user_id)
  from app.passkeys k join app.profiles x on x.id = k.profile_id
  where k.cred = p_cred and x.active and coalesce(x.access_until >= app.today(), true) and x.auth_user_id is not null and not app.needs_code(x) $$;
create function public.passkey_use(p_cred text, p_challenge text) returns boolean language plpgsql security definer set search_path = app, pg_temp as $$
begin
  delete from app.passkey_used where at < now() - interval '1 hour';
  insert into app.passkey_used (challenge) values (p_challenge) on conflict do nothing;
  if not found then return false; end if;
  update app.passkeys set used_at = now() where cred = p_cred;
  return found;
end $$;

-- ניתוק מכל המכשירים ואיפוס קוד מבטלים גם את הזיהוי
select app.extend('public.disconnect_user(uuid)', '  update app.sessions set revoked_at = now()', '  delete from app.passkeys where profile_id = p_id;
');

revoke all on function public.passkey_add(text,int,text,text,text), public.passkey_remove(text), public.passkey_get(text), public.passkey_use(text,text) from public, anon, authenticated;
grant execute on function public.passkey_add(text,int,text,text,text), public.passkey_remove(text) to authenticated;
grant execute on function public.passkey_get(text), public.passkey_use(text,text) to service_role;
