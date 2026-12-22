-- כספת סיסמאות וקודים, למנהל המחלקה בלבד.
-- הסיסמאות מוצפנות ב-AES-256. מפתח ההצפנה שמור ב-Supabase Vault, ולא בטבלאות של האפליקציה.
-- ניסיון לא מורשה מוחזר כתשובה ולא כשגיאה, כדי שהרישום ביומן לא יתבטל.

select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'safe_key', 'מפתח ההצפנה של כספת הסיסמאות');

create table app.safe_codes (
  profile_id uuid primary key references app.profiles,
  hash text not null,
  set_at timestamptz not null default now(),
  fails int not null default 0,
  blocked_until timestamptz
);
create table app.safe_open (session_id uuid primary key references app.sessions, profile_id uuid not null references app.profiles, until timestamptz not null);
create table app.safe_items (
  id uuid primary key,
  name text not null check (length(trim(name)) > 0),
  descr text not null default '',
  place text not null default '',
  category text not null default '',
  secret bytea,
  changed_at timestamptz not null default now(),
  created_by uuid not null references app.profiles,
  updated_at timestamptz not null default now(),
  version int not null default 1,
  deleted_at timestamptz,
  constraint wiped check ((secret is null) = (deleted_at is not null))
);
create table app.safe_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor_id uuid,
  actor_name text not null,
  device text,
  action text not null,
  item_id uuid,
  label text not null default ''
);
alter table app.safe_codes enable row level security;
alter table app.safe_open enable row level security;
alter table app.safe_items enable row level security;
alter table app.safe_log enable row level security;
create trigger immutable before update or delete on app.safe_log for each row execute function app.forbid();
create trigger no_truncate before truncate on app.safe_log execute function app.forbid();
create trigger no_delete before delete on app.safe_items for each row execute function app.forbid();

create function app.safe_note(p app.profiles, p_action text, p_item uuid, p_label text) returns void language sql security definer set search_path = app, pg_temp as $$
  insert into app.safe_log (actor_id, actor_name, device, action, item_id, label)
  values (p.id, p.full_name, (select device from app.sessions where session_id = app.sid()), p_action, p_item, coalesce(p_label,'')) $$;
create function app.safe_alarm(p app.profiles, p_title text) returns void language sql security definer set search_path = app, pg_temp as $$
  insert into app.notices (key, profile_id, title, body, url)
  select 'safe:' || gen_random_uuid(), id, p_title, concat_ws(', ', p.full_name, (select nullif(device,'') from app.sessions where session_id = app.sid())), 'safe'
  from app.profiles where role = 'manager' and active $$;

-- null כשמותר להמשיך
create function app.safe_gate(p app.profiles, p_open boolean) returns jsonb language plpgsql security definer set search_path = app, pg_temp as $$
begin
  if p.role <> 'manager' then
    perform app.safe_note(p, 'denied', null, '');
    perform app.safe_alarm(p, 'ניסיון גישה לכספת בלי הרשאה');
    return '{"denied":true}';
  end if;
  if p_open then
    update app.safe_open set until = now() + interval '5 minutes' where session_id = app.sid() and profile_id = p.id and until > now();
    if not found then return '{"locked":true}'; end if;
  end if;
  return null;
end $$;

-- בדיקת הקוד האישי. מחזיר null כשהוא נכון.
create function app.safe_check(p app.profiles, p_code text) returns jsonb language plpgsql security definer set search_path = app, extensions, pg_temp as $$
declare c app.safe_codes; n int;
begin
  select * into c from app.safe_codes where profile_id = p.id for update;
  if c.blocked_until > now() then return jsonb_build_object('error', 'הכספת נעולה בגלל ניסיונות שגויים. אפשר לנסות שוב ב-' || to_char(c.blocked_until at time zone 'Asia/Jerusalem', 'HH24:MI') || '.'); end if;
  if extensions.crypt(coalesce(p_code,''), c.hash) = c.hash then
    update app.safe_codes set fails = 0, blocked_until = null where profile_id = p.id;
    return null;
  end if;
  n := c.fails + 1;
  update app.safe_codes set fails = n, blocked_until = case when n % 5 = 0 then now() + least(interval '15 minutes' * power(2, n / 5 - 1), interval '24 hours') end where profile_id = p.id;
  perform app.safe_note(p, 'wrong', null, '');
  perform app.safe_alarm(p, 'הוקלד קוד שגוי בכספת');
  return jsonb_build_object('error', case when n % 5 = 0 then 'הקוד שגוי. הכספת ננעלה לזמן מה.' else 'הקוד שגוי. נשארו ' || 5 - n % 5 || ' ניסיונות.' end);
end $$;
create function app.safe_start(p app.profiles) returns jsonb language plpgsql security definer set search_path = app, pg_temp as $$
begin
  insert into app.safe_open values (app.sid(), p.id, now() + interval '5 minutes') on conflict (session_id) do update set profile_id = excluded.profile_id, until = excluded.until;
  perform app.safe_note(p, 'open', null, '');
  return '{"ok":true}';
end $$;

create function public.safe_state() returns jsonb language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); g jsonb := app.safe_gate(p, false);
begin
  if g is not null then return g; end if;
  return jsonb_build_object('code', exists (select 1 from app.safe_codes where profile_id = p.id));
end $$;

create function public.safe_code(p_old text, p_new text) returns jsonb language plpgsql security definer set search_path = app, extensions, pg_temp as $$
declare p app.profiles := app.me(); g jsonb := app.safe_gate(p, false); had boolean;
begin
  if g is not null then return g; end if;
  if length(coalesce(p_new,'')) < 6 or p_new ~ '^(.)\1*$' or position(p_new in '01234567890123456789') > 0 or position(p_new in '98765432109876543210') > 0 then
    return jsonb_build_object('error', 'בחר קוד של 6 תווים לפחות, שלא קל לנחש. רצף כמו 123456 לא מתאים.');
  end if;
  had := exists (select 1 from app.safe_codes where profile_id = p.id);
  if had then g := app.safe_check(p, p_old); if g is not null then return g; end if; end if;
  insert into app.safe_codes (profile_id, hash) values (p.id, extensions.crypt(p_new, extensions.gen_salt('bf', 10)))
    on conflict (profile_id) do update set hash = excluded.hash, set_at = now(), fails = 0, blocked_until = null;
  delete from app.safe_open where profile_id = p.id;
  perform app.safe_note(p, 'code', null, '');
  perform app.safe_alarm(p, case when had then 'קוד הכספת הוחלף' else 'הוגדר קוד לכספת' end);
  return app.safe_start(p);
end $$;

create function public.safe_unlock(p_code text) returns jsonb language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); g jsonb := app.safe_gate(p, false);
begin
  if g is null then g := app.safe_check(p, p_code); end if;
  return coalesce(g, app.safe_start(p));
end $$;
create function public.safe_lock() returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me();
begin delete from app.safe_open where session_id = app.sid() and profile_id = p.id; end $$;

create function public.safe_list() returns jsonb language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); g jsonb := app.safe_gate(p, true);
begin
  if g is not null then return g; end if;
  return jsonb_build_object('items', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'descr', descr, 'place', place, 'category', category, 'changed_at', changed_at, 'version', version) order by name), '[]') from app.safe_items where deleted_at is null));
end $$;

create function public.safe_get(p_id uuid, p_how text) returns jsonb language plpgsql security definer set search_path = app, extensions, pg_temp as $$
declare p app.profiles := app.me(); g jsonb := app.safe_gate(p, true); i app.safe_items;
begin
  if g is not null then return g; end if;
  select * into i from app.safe_items where id = p_id and deleted_at is null;
  if i.id is null then return jsonb_build_object('error', 'הסיסמה נמחקה.'); end if;
  perform app.safe_note(p, case p_how when 'copy' then 'copy' else 'view' end, i.id, i.name);
  return jsonb_build_object('secret', extensions.pgp_sym_decrypt(i.secret, (select decrypted_secret from vault.decrypted_secrets where name = 'safe_key')));
end $$;

create function public.safe_save(p_id uuid, p_base int, p_name text, p_descr text, p_place text, p_category text, p_secret text) returns jsonb language plpgsql security definer set search_path = app, extensions, pg_temp as $$
declare p app.profiles := app.me(); g jsonb := app.safe_gate(p, true); s bytea;
begin
  if g is not null then return g; end if;
  if trim(coalesce(p_name,'')) = '' then return jsonb_build_object('error', 'חסר שם.'); end if;
  if coalesce(p_secret,'') <> '' then s := extensions.pgp_sym_encrypt(left(p_secret, 2000), (select decrypted_secret from vault.decrypted_secrets where name = 'safe_key'), 'cipher-algo=aes256'); end if;
  if p_base = 0 then
    if s is null then return jsonb_build_object('error', 'חסרים הסיסמה או הקוד.'); end if;
    insert into app.safe_items (id, name, descr, place, category, secret, created_by) values (p_id, left(trim(p_name),120), left(coalesce(p_descr,''),1000), left(coalesce(p_place,''),200), left(coalesce(p_category,''),60), s, p.id);
  else
    update app.safe_items set name = left(trim(p_name),120), descr = left(coalesce(p_descr,''),1000), place = left(coalesce(p_place,''),200), category = left(coalesce(p_category,''),60),
      secret = coalesce(s, secret), changed_at = case when s is null then changed_at else now() end, updated_at = now(), version = version + 1 where id = p_id and version = p_base and deleted_at is null;
    if not found then return jsonb_build_object('error', 'הסיסמה עודכנה או נמחקה בינתיים. צא מהעריכה ובדוק שוב.'); end if;
  end if;
  perform app.safe_note(p, case when p_base = 0 then 'add' when s is null then 'edit' else 'change' end, p_id, trim(p_name));
  return '{"ok":true}';
end $$;

create function public.safe_delete(p_id uuid) returns jsonb language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); g jsonb := app.safe_gate(p, true); n text;
begin
  if g is not null then return g; end if;
  update app.safe_items set deleted_at = now(), secret = null, version = version + 1 where id = p_id and deleted_at is null returning name into n;
  if found then perform app.safe_note(p, 'delete', p_id, n); end if;
  return '{"ok":true}';
end $$;

create function public.safe_history(p_item uuid, p_before bigint) returns jsonb language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); g jsonb := app.safe_gate(p, true);
begin
  if g is not null then return g; end if;
  return jsonb_build_object('rows', (select coalesce(jsonb_agg(to_jsonb(x) order by x.id desc), '[]') from (select * from app.safe_log where (p_before is null or id < p_before) and (p_item is null or item_id = p_item) order by id desc limit 50) x));
end $$;

do $$ declare f record; begin
  for f in select p.oid::regprocedure sig, n.nspname s from pg_proc p join pg_namespace n on n.oid = p.pronamespace where p.proname like 'safe\_%' and n.nspname in ('app','public') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.s = 'public' then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;
