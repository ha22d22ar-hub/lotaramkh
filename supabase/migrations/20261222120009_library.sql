-- ספריית מסמכים: תיקיות, הרשאות צפייה/עריכה/הורדה, גרסאות, סל מחזור, קישורים חיצוניים, יומן ייצוא,
-- ומרכז התראות בתוך האפליקציה.

create table app.folders (
  id uuid primary key,
  name text not null check (length(trim(name)) > 0),
  parent_id uuid references app.folders,
  team_id uuid references app.teams,
  -- acl: מה שהוגדר לתיקייה עצמה. eff: מה שתקף בפועל אחרי ירושה מתיקיית האם.
  acl jsonb,
  eff jsonb not null default '{}',
  version int not null default 1,
  deleted_at timestamptz
);
-- הטקסט שבתוך הקבצים, לחיפוש לפי תוכן. לא יורד למכשירים.
create table app.file_text (
  version_id uuid primary key,
  record_id uuid not null references app.records,
  text text not null
);
create index on app.file_text (record_id);
create table app.shares (
  id uuid primary key default gen_random_uuid(),
  token text not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  record_id uuid not null references app.records,
  version_id uuid not null,
  pass text,
  created_by uuid not null references app.profiles,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  opens int not null default 0,
  fails int not null default 0,
  blocked_until timestamptz
);
create index on app.shares (record_id);
create table app.exports (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  client_at timestamptz,
  actor_id uuid,
  actor_name text not null,
  device text,
  action text not null,
  record_id uuid,
  title text not null,
  sensitive boolean not null default false,
  detail jsonb not null default '{}'
);
create index on app.exports (at desc);
alter table app.folders enable row level security;
alter table app.file_text enable row level security;
alter table app.shares enable row level security;
alter table app.exports enable row level security;
create trigger audit after insert or update on app.folders for each row execute function app.audit_row();
create trigger bump before update of name on app.folders for each row execute function app.bump_version();
create trigger no_delete before delete on app.folders for each row execute function app.forbid();
create trigger immutable before update or delete on app.exports for each row execute function app.forbid();
create trigger no_truncate before truncate on app.exports execute function app.forbid();

insert into app.settings (key, value) values
  ('library', '{"max_mb":45}'),
  ('file_categories', '["מצגות","נהלים","חומרי הדרכה","דוחות","תמונות"]');
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('library', 'library', false, 52428800, array['application/octet-stream']);

create or replace function app.flat(j jsonb) returns jsonb language sql immutable as $$
  select case when jsonb_typeof(j->'data') = 'object'
    then (j - 'data') || coalesce((select jsonb_object_agg('data.'||key, value) from jsonb_each(j->'data')), '{}')
    else j end - array['version','seq','updated_at','updated_by','last_op','created_at','data.thumb','data.snapshot','data.versions','data.cur','eff'] $$;

-- ───────────── הרשאות ─────────────

-- קהל: כולם, צוותים או אנשים. מילואימניק נכלל רק כשנבחר בשמו.
create function app.in_aud(p app.profiles, a jsonb) returns boolean language sql immutable as $$
  select coalesce(a->'people' ? p.id::text or (p.role <> 'reservist' and (a->'all' = 'true' or a->'teams' ? p.team_id::text)), false) $$;

create function app.clean_aud(a jsonb) returns jsonb language sql stable security definer set search_path = app, pg_temp as $$
  select jsonb_build_object('all', coalesce(a->'all' = 'true', false),
    'teams', (select coalesce(jsonb_agg(id order by id), '[]') from app.teams where a->'teams' ? id::text),
    'people', (select coalesce(jsonb_agg(id order by id), '[]') from app.profiles where a->'people' ? id::text)) $$;
create function app.clean_acl(j jsonb) returns jsonb language sql stable security definer set search_path = app, pg_temp as $$
  select case when jsonb_typeof(j) = 'object' then jsonb_build_object('see', app.clean_aud(j->'see'), 'edit', app.clean_aud(j->'edit'), 'get', app.clean_aud(j->'get')) end $$;

-- רק מנהל המחלקה פותח מידע למילואימניקים
create function app.check_guests(p app.profiles, o jsonb, n jsonb) returns void language plpgsql stable security definer set search_path = app, pg_temp as $$
begin
  if p.role <> 'manager' and exists (select 1 from app.profiles x, unnest(array['see','edit','get']) k
      where x.role = 'reservist' and n->k->'people' ? x.id::text and not coalesce(o->k->'people' ? x.id::text, false)) then
    perform app.fail('DENIED','רק מנהל המחלקה יכול לפתוח מסמכים למילואימניקים.');
  end if;
end $$;

create function app.file_can(p app.profiles, r app.records, what text) returns boolean language plpgsql stable
security definer set search_path = app, pg_temp as $$
declare own jsonb := nullif(r.data->'acl', 'null'); e jsonb;
begin
  if p.role = 'manager' or r.created_by = p.id then return true; end if;
  if r.sensitive and not app.has(p,'sensitive') then
    -- קובץ רגיש נפתח רק למי שנבחר בשמו בקובץ עצמו
    e := jsonb_build_object('see', jsonb_build_object('people', own->'see'->'people'), 'edit', jsonb_build_object('people', own->'edit'->'people'), 'get', jsonb_build_object('people', own->'get'->'people'));
  else
    if app.has(p,'file') or (p.role = 'team_lead' and r.team_id = p.team_id) then return true; end if;
    e := coalesce(own, (select eff from app.folders where id = (r.data->>'folder')::uuid and deleted_at is null));
  end if;
  return case what
    when 'see' then p.id = any(r.shared_with) or app.in_aud(p, e->'see') or app.in_aud(p, e->'edit') or app.in_aud(p, e->'get')
    when 'edit' then app.in_aud(p, e->'edit')
    when 'get' then app.in_aud(p, e->'get') or app.in_aud(p, e->'edit')
    else false end;
end $$;

create or replace function app.can_read(p app.profiles, r app.records) returns boolean language sql stable as $$
  select r.deleted_at is null and coalesce(case
    when p.role = 'manager' then true
    when r.kind = 'file' then app.file_can(p, r, 'see')
    when p.id = any(r.shared_with) or r.created_by = p.id then true
    when p.role = 'reservist' then false            -- רק מה שאושר לו במפורש
    when p.id = any(r.assignees) or r.data->>'holder' = p.id::text then true
    when r.sensitive and not app.has(p,'sensitive') then false
    when p.role = 'deputy' then app.has(p, r.kind)
    when p.role = 'team_lead' then r.team_id = p.team_id
    else false end, false) $$;
create or replace function app.can_manage(p app.profiles, r app.records) returns boolean language sql stable as $$
  select case when r.kind = 'file' then r.deleted_at is null and app.file_can(p, r, 'edit')
    else coalesce(app.has(p, r.kind) or (p.role = 'team_lead' and r.team_id = p.team_id), false) and app.can_read(p, r) end $$;

create function public.can_library(p_name text, p_how text) returns boolean language plpgsql stable
security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); r app.records;
begin
  if p_name !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}$' then return false; end if;
  select * into r from app.records where id = split_part(p_name,'/',1)::uuid;
  -- הקובץ עולה לפני הפריט עצמו
  if not found then return p_how = 'add'; end if;
  if r.kind <> 'file' then return false; end if;
  return case p_how when 'add' then app.can_manage(p, r) when 'drop' then p.role = 'manager' and r.data ? 'purged'
    else p.role = 'manager' or app.can_read(p, r) end;
end $$;
create policy library_read on storage.objects for select to authenticated using (bucket_id = 'library' and public.can_library(name, 'see'));
create policy library_add on storage.objects for insert to authenticated with check (bucket_id = 'library' and public.can_library(name, 'add'));
create policy library_drop on storage.objects for delete to authenticated using (bucket_id = 'library' and public.can_library(name, 'drop'));

-- ───────────── תיקיות ─────────────

create function app.refold(p_id uuid) returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare c uuid;
begin
  update app.folders f set eff = coalesce(f.acl, (select x.eff from app.folders x where x.id = f.parent_id),
      jsonb_build_object('see', a.v, 'get', a.v, 'edit', '{}'::jsonb))
    from (select case when team_id is null then '{"all":true}'::jsonb else jsonb_build_object('teams', jsonb_build_array(team_id)) end v from app.folders where id = p_id) a
    where f.id = p_id;
  for c in select id from app.folders where parent_id = p_id and deleted_at is null loop perform app.refold(c); end loop;
end $$;

create function public.save_folder(p_id uuid, p_base int, p_name text, p_parent uuid, p_team uuid, p_acl jsonb) returns void language plpgsql
security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); o app.folders; a jsonb := app.clean_acl(p_acl); up uuid := p_parent;
begin
  perform pg_advisory_xact_lock(7202);
  if not app.has(p,'file') then perform app.fail('DENIED','רק מנהל יכול לשנות תיקיות.'); end if;
  if length(trim(coalesce(p_name,''))) = 0 then perform app.fail('INVALID','חסר שם לתיקייה.'); end if;
  select * into o from app.folders where id = p_id and deleted_at is null;
  while up is not null loop
    if up = p_id then perform app.fail('INVALID','אי אפשר להעביר תיקייה לתוך עצמה.'); end if;
    select parent_id into up from app.folders where id = up and deleted_at is null;
    if not found then perform app.fail('GONE','תיקיית האם נמחקה. בחר מקום אחר.'); end if;
  end loop;
  if exists (select 1 from app.folders where parent_id is not distinct from p_parent and name = trim(p_name) and id <> p_id and deleted_at is null) then
    perform app.fail('INVALID','כבר יש כאן תיקייה בשם הזה.');
  end if;
  perform app.check_guests(p, o.acl, a);
  if p_base = 0 then insert into app.folders (id, name, parent_id, team_id, acl) values (p_id, left(trim(p_name),80), p_parent, p_team, a);
  else
    update app.folders set name = left(trim(p_name),80), parent_id = p_parent, team_id = p_team, acl = a where id = p_id and version = p_base and deleted_at is null;
    if not found then perform app.fail('CONFLICT','מישהו אחר עדכן את התיקייה בינתיים. צא, היכנס שוב ובדוק.'); end if;
  end if;
  perform app.refold(p_id);
end $$;

create function public.delete_folder(p_id uuid) returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me();
begin
  if not app.has(p,'file') then perform app.fail('DENIED','רק מנהל יכול למחוק תיקיות.'); end if;
  if exists (select 1 from app.records where kind = 'file' and deleted_at is null and data->>'folder' = p_id::text)
     or exists (select 1 from app.folders where parent_id = p_id and deleted_at is null) then
    perform app.fail('INVALID','התיקייה לא ריקה. העבר או מחק קודם את מה שבתוכה.');
  end if;
  update app.folders set deleted_at = now() where id = p_id;
end $$;

create function app.folders_json(p app.profiles) returns jsonb language sql stable security definer set search_path = app, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name, 'parent_id', f.parent_id, 'team_id', f.team_id, 'version', f.version,
      'edit', c.boss or app.in_aud(p, f.eff->'edit'), 'get', c.boss or app.in_aud(p, f.eff->'edit') or app.in_aud(p, f.eff->'get'))
    || case when app.has(p,'file') then jsonb_build_object('acl', f.acl, 'eff', f.eff) else '{}' end order by f.name), '[]')
  from app.folders f cross join lateral (select app.has(p,'file') or (p.role = 'team_lead' and coalesce(f.team_id = p.team_id, false)) boss) c
  where f.deleted_at is null and (c.boss or app.in_aud(p, f.eff->'see') or app.in_aud(p, f.eff->'edit') or app.in_aud(p, f.eff->'get')) $$;

-- ───────────── שמירת קובץ ─────────────

create function app.save_file(p app.profiles, r app.records, p_id uuid, p_patch jsonb, p_op uuid, p_at timestamptz) returns jsonb language plpgsql
security definer set search_path = app, storage, pg_temp as $$
declare
  n app.records := r; is_new boolean := r.id is null; boss boolean := app.has(p,'file'); d jsonb := coalesce(p_patch->'data','{}'); u jsonb := d->'upload';
  f app.folders; v jsonb; vs jsonb := coalesce(r.data->'versions','[]'); o jsonb; k int; lim int := (select (value->>'max_mb')::int from app.settings where key = 'library');
begin
  if p_patch->'deleted' = 'true' and not is_new then
    if not app.file_can(p, r, 'delete') then perform app.fail('DENIED','אין לך הרשאה למחוק את המסמך. פנה למנהל המחלקה.'); end if;
    update app.shares set revoked_at = now() where record_id = p_id and revoked_at is null;
    update app.records set deleted_at = now(), updated_by = p.id, last_op = p_op where id = p_id;
    return jsonb_build_object('deleted', true);
  end if;
  if is_new then
    n.id := p_id; n.kind := 'file'; n.status := 'active'; n.body := ''; n.assignees := '{}'; n.shared_with := '{}'; n.sensitive := false; n.data := '{}';
    n.created_by := p.id; n.created_at := now(); n.updated_at := now(); n.version := 1; n.seq := nextval('app.record_seq'); n.team_id := p.team_id;
  elsif not app.file_can(p, r, 'edit') then perform app.fail('DENIED','המסמך פתוח לך לצפייה בלבד.');
  end if;
  if p_patch ? 'title' then n.title := left(trim(coalesce(p_patch->>'title','')), 200); end if;
  if length(coalesce(n.title,'')) = 0 then perform app.fail('INVALID','חסר שם למסמך.'); end if;
  if p_patch ? 'body' then n.body := left(coalesce(p_patch->>'body',''), 4000); end if;
  if boss and p_patch ? 'team_id' then n.team_id := (p_patch->>'team_id')::uuid; end if;
  if coalesce((p_patch->>'sensitive')::boolean, n.sensitive) <> n.sensitive then
    if not app.has(p,'sensitive') then perform app.fail('DENIED','אין לך הרשאה לסמן מידע כרגיש.'); end if;
    n.sensitive := not n.sensitive;
  end if;

  n.data := n.data || (select coalesce(jsonb_object_agg(key, value), '{}') from jsonb_each(d) where key in ('category','tags','links','week','thumb','url','folder','acl'));
  n.data := jsonb_strip_nulls(n.data - array['acl','tags','links']) || jsonb_build_object(
    'tags', (select coalesce(jsonb_agg(distinct left(trim(x),30)), '[]') from jsonb_array_elements_text(case when jsonb_typeof(n.data->'tags') = 'array' then n.data->'tags' else '[]' end) x where trim(x) <> ''),
    'links', (select coalesce(jsonb_agg(x), '[]') from jsonb_array_elements_text(case when jsonb_typeof(n.data->'links') = 'array' then n.data->'links' else '[]' end) x where x ~ '^[0-9a-f-]{36}$'));
  if coalesce(n.data->>'week','') !~ '^\d{4}-\d\d-\d\d$' then n.data := n.data - 'week'; end if;
  if coalesce(n.data->>'url','') !~* '^https?://' then n.data := n.data - 'url'; end if;
  if coalesce(n.data->>'thumb','') !~ '^data:image/' or length(n.data->>'thumb') > 40000 then n.data := n.data - 'thumb'; end if;

  if is_new or n.data->>'folder' is distinct from r.data->>'folder' then
    if n.data->>'folder' is not null then
      select * into f from app.folders where id = (n.data->>'folder')::uuid and deleted_at is null;
      if not found then perform app.fail('GONE','התיקייה נמחקה. בחר תיקייה אחרת.'); end if;
      if not (boss or app.in_aud(p, f.eff->'edit') or (p.role = 'team_lead' and coalesce(f.team_id = p.team_id, false))) then perform app.fail('DENIED','אין לך הרשאה להעלות לתיקייה הזו.'); end if;
      if is_new and not (boss and p_patch ? 'team_id') then n.team_id := coalesce(f.team_id, n.team_id); end if;
    elsif is_new and p.role = 'reservist' then perform app.fail('DENIED','בחר תיקייה שהמנהל פתח לך להעלאה.');
    end if;
  end if;
  -- ההרשאות של הקובץ עצמו. בלי הגדרה הוא מקבל את של התיקייה.
  o := nullif(r.data->'acl','null'); v := case when d ? 'acl' then app.clean_acl(d->'acl') else o end;
  if v is distinct from o then
    if not boss then perform app.fail('DENIED','רק מנהל יכול לשנות מי רואה את המסמך.'); end if;
    perform app.check_guests(p, o, v);
  end if;
  if v is not null then n.data := n.data || jsonb_build_object('acl', v); end if;

  if u is not null and u <> 'null' and not vs @> jsonb_build_array(jsonb_build_object('id', u->>'id')) then
    select to_jsonb(x) into o from storage.objects x where bucket_id = 'library' and name = p_id || '/' || (u->>'id');
    if o is null then perform app.fail('INVALID','הקובץ לא הגיע לשרת. העלה אותו שוב.'); end if;
    if lower(coalesce(u->>'ext','')) not in ('pptx','ppt','ppsx','docx','doc','pdf','xlsx','xls','csv','txt','jpg','jpeg','png','webp','gif','heic','mp4','m4v','mov','webm') then
      perform app.fail('INVALID','סוג הקובץ לא נתמך. אפשר להעלות מצגות, Word, PDF, Excel, תמונות וסרטונים.');
    end if;
    if coalesce((o->'metadata'->>'size')::bigint, (u->>'size')::bigint, 0) > lim::bigint * 1048576 then perform app.fail('INVALID','הקובץ גדול מ-' || lim || 'MB. הקטן אותו או פצל אותו לכמה קבצים.'); end if;
    k := jsonb_array_length(vs) + 1;
    vs := vs || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('id', u->>'id', 'n', k, 'name', left(coalesce(nullif(trim(u->>'name'),''), n.title || '.' || (u->>'ext')),200), 'ext', lower(u->>'ext'),
      'size', coalesce((o->'metadata'->>'size')::bigint, (u->>'size')::bigint), 'orig', (u->>'orig')::bigint, 'note', nullif(left(trim(coalesce(u->>'note','')),300),''), 'by', p.id, 'who', p.full_name, 'at', least(coalesce(p_at, now()), now()))));
    n.data := n.data || jsonb_build_object('versions', vs, 'cur', u->>'id', 'ver', k, 'ext', lower(u->>'ext'));
  elsif d->>'revert' is not null then
    select x into o from jsonb_array_elements(vs) x where x->>'id' = d->>'revert';
    if o is null then perform app.fail('INVALID','הגרסה לא נמצאה.'); end if;
    n.data := (n.data - 'thumb') || jsonb_build_object('cur', o->>'id', 'ver', o->'n', 'ext', o->>'ext');
  end if;
  n.updated_by := p.id; n.last_op := p_op;

  if is_new then insert into app.records select (n).*;
  else update app.records set title = n.title, body = n.body, team_id = n.team_id, sensitive = n.sensitive, data = n.data, updated_by = n.updated_by, last_op = n.last_op where id = p_id;
  end if;
  if length(coalesce(u->>'text','')) > 0 then
    insert into app.file_text values ((u->>'id')::uuid, p_id, left(u->>'text', 200000)) on conflict do nothing;
  end if;
  select * into n from app.records where id = p_id;
  return jsonb_build_object('record', app.rec_json(n));
end $$;

create function public.search_files(p_q text) returns uuid[] language plpgsql stable security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); w text[] := array(select '%' || replace(replace(replace(x,'\','\\'),'%','\%'),'_','\_') || '%' from regexp_split_to_table(trim(coalesce(p_q,'')), '\s+') x where length(x) > 1);
begin
  if w = '{}' then return '{}'; end if;
  return array(select r.id from app.file_text t join app.records r on r.id = t.record_id and r.data->>'cur' = t.version_id::text
    where t.text ilike all(w) and app.can_read(p, r) limit 200);
end $$;

-- ───────────── סל מחזור ─────────────

create or replace function public.restore_record(p_id uuid) returns void language plpgsql
security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); r app.records;
begin
  select * into r from app.records where id = p_id for update;
  if not (p.role = 'manager' or (r.kind = 'file' and app.has(p,'file') and (not r.sensitive or app.has(p,'sensitive')))) then perform app.fail('DENIED','רק מנהל המחלקה יכול לשחזר פריט שנמחק.'); end if;
  if r.data ? 'purged' then perform app.fail('GONE','הקובץ נמחק סופית ואי אפשר לשחזר אותו.'); end if;
  if r.deleted_at is null then perform app.fail('GONE','הפריט כבר שוחזר.'); end if;
  update app.records set deleted_at = null, updated_by = p.id, last_op = null,
    data = case when kind = 'file' and not exists (select 1 from app.folders where id::text = r.data->>'folder' and deleted_at is null) then data - 'folder' else data end where id = p_id;
  update app.records set deleted_at = null, updated_by = p.id where kind = 'move' and data->>'item' = p_id::text and deleted_at is not null;
end $$;

create function public.list_trash() returns jsonb language plpgsql stable security definer set search_path = app, storage, pg_temp as $$
declare p app.profiles := app.me();
begin
  if not app.has(p,'file') then perform app.fail('DENIED','סל המחזור פתוח למנהל בלבד.'); end if;
  return jsonb_build_object(
    'files', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'title', r.title, 'ext', r.data->>'ext', 'deleted_at', r.deleted_at, 'by', (select full_name from app.profiles where id = r.updated_by),
        'size', (select sum((x->>'size')::bigint) from jsonb_array_elements(coalesce(r.data->'versions','[]')) x), 'due', r.deleted_at < now() - interval '30 days') order by r.deleted_at desc), '[]')
      from app.records r where r.kind = 'file' and r.deleted_at is not null and not r.data ? 'purged' and (not r.sensitive or app.has(p,'sensitive'))),
    -- קבצים שהמחיקה הסופית שלהם מהאחסון נקטעה באמצע
    'left', case when p.role = 'manager' then (select coalesce(jsonb_agg(o.name), '[]') from storage.objects o join app.records r on r.id::text = split_part(o.name,'/',1) and r.data ? 'purged' where o.bucket_id = 'library') else '[]' end);
end $$;

create function public.purge_file(p_id uuid) returns jsonb language plpgsql security definer set search_path = app, storage, pg_temp as $$
declare p app.profiles := app.me();
begin
  if p.role <> 'manager' then perform app.fail('DENIED','רק מנהל המחלקה יכול למחוק סופית.'); end if;
  update app.records set data = jsonb_strip_nulls(jsonb_build_object('purged', now(), 'ext', data->'ext')), body = '', updated_by = p.id
    where id = p_id and kind = 'file' and deleted_at is not null and not data ? 'purged';
  if not found then perform app.fail('GONE','הקובץ כבר לא בסל המחזור.'); end if;
  delete from app.file_text where record_id = p_id;
  return (select coalesce(jsonb_agg(name), '[]') from storage.objects where bucket_id = 'library' and name like p_id || '/%');
end $$;

create function public.library_stats() returns jsonb language plpgsql stable security definer set search_path = app, storage, pg_temp as $$
declare p app.profiles := app.me();
begin
  if not app.has(p,'file') then return null; end if;
  return (select jsonb_build_object('used', coalesce(sum((to_jsonb(o)->'metadata'->>'size')::bigint), 0),
    'trash', (select count(*) from app.records where kind = 'file' and deleted_at is not null and not data ? 'purged')) from storage.objects o);
end $$;

-- ───────────── יומן ייצוא ─────────────

create function app.put_export(p app.profiles, r app.records, p_action text, p_title text, p_detail jsonb, p_at timestamptz) returns void language plpgsql security definer set search_path = app, pg_temp as $$
begin
  insert into app.exports (client_at, actor_id, actor_name, device, action, record_id, title, sensitive, detail)
  values (p_at, p.id, coalesce(p.full_name, 'מי שקיבל את הקישור'), (select device from app.sessions where session_id = app.sid()), p_action, r.id, left(coalesce(r.title, p_title, ''), 200), coalesce(r.sensitive, false), coalesce(p_detail, '{}'));
  if r.sensitive and p_action in ('link','mail','send') then
    insert into app.notices (key, profile_id, title, body, url)
    select 'leak:' || gen_random_uuid(), x.id, case r.kind when 'file' then 'קובץ רגיש' else 'מידע רגיש' end || ' שותף החוצה', p.full_name || ', ' || case p_action when 'link' then 'בקישור חיצוני' when 'mail' then 'במייל' else 'מהטלפון' end, 'library/log'
    from app.profiles x where x.role = 'manager' and x.active and x.id is distinct from p.id;
  end if;
end $$;

-- נקרא לפני שהקובץ יוצא מהאפליקציה. בלי הרשאת הורדה הקריאה נדחית.
create function public.log_export(p_ids uuid[], p_action text, p_title text, p_detail jsonb, p_at timestamptz) returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); r app.records; n int := 0;
begin
  if p_action not in ('download','zip','print','mail','send','export') then perform app.fail('INVALID','פעולה לא מוכרת.'); end if;
  for r in select * from app.records where id = any(p_ids) loop
    if not app.can_read(p, r) or (r.kind = 'file' and not app.file_can(p, r, 'get')) then perform app.fail('DENIED','"' || r.title || '" פתוח לך לצפייה בלבד, בלי הורדה או שליחה.'); end if;
    if p.role = 'reservist' and p_action in ('mail','send') then perform app.fail('DENIED','אין לך הרשאה לשלוח מסמכים החוצה.'); end if;
    perform app.put_export(p, r, p_action, null, p_detail, p_at); n := n + 1;
  end loop;
  if cardinality(p_ids) > n then perform app.fail('GONE','אחד המסמכים נמחק או שאין לך גישה אליו.'); end if;
  if n = 0 then perform app.put_export(p, null, p_action, p_title, p_detail, p_at); end if;
end $$;

create function public.export_log(p_q text, p_actor uuid, p_action text, p_from date, p_to date, p_before bigint) returns jsonb language plpgsql stable security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); q text := '%' || replace(replace(replace(coalesce(p_q,''),'\','\\'),'%','\%'),'_','\_') || '%';
begin
  if p.role <> 'manager' then perform app.fail('DENIED','יומן הייצוא פתוח למנהל בלבד.'); end if;
  return (select coalesce(jsonb_agg(to_jsonb(x) order by x.id desc), '[]') from (select e.* from app.exports e
    where (p_before is null or e.id < p_before) and (p_actor is null or e.actor_id = p_actor) and (p_action is null or e.action = p_action)
      and (p_from is null or (e.at at time zone 'Asia/Jerusalem')::date >= p_from) and (p_to is null or (e.at at time zone 'Asia/Jerusalem')::date <= p_to)
      and (coalesce(p_q,'') = '' or e.title ilike q or e.actor_name ilike q or e.detail::text ilike q)
    order by e.id desc limit 50) x);
end $$;

-- ───────────── קישורים חיצוניים ─────────────

create function public.create_share(p_file uuid, p_hours int, p_pass text) returns jsonb language plpgsql security definer set search_path = app, extensions, pg_temp as $$
declare p app.profiles := app.me(); r app.records; s app.shares;
begin
  select * into r from app.records where id = p_file and kind = 'file';
  if r.id is null or not app.can_read(p, r) then perform app.fail('GONE','המסמך לא נמצא.'); end if;
  if p.role = 'reservist' or not app.file_can(p, r, 'get') then perform app.fail('DENIED','אין לך הרשאה לשתף את המסמך החוצה.'); end if;
  if r.data->>'cur' is null then perform app.fail('INVALID','אין קובץ לשתף.'); end if;
  if p_hours is null or p_hours not between 1 and 720 then perform app.fail('INVALID','תוקף הקישור הוא בין שעה ל-30 יום.'); end if;
  if length(coalesce(p_pass,'')) between 1 and 3 then perform app.fail('INVALID','הסיסמה קצרה מדי. בחר לפחות 4 תווים.'); end if;
  insert into app.shares (record_id, version_id, pass, created_by, expires_at)
  values (p_file, (r.data->>'cur')::uuid, case when p_pass <> '' then extensions.crypt(p_pass, extensions.gen_salt('bf', 8)) end, p.id, now() + make_interval(hours => p_hours)) returning * into s;
  perform app.put_export(p, r, 'link', null, jsonb_build_object('hours', p_hours, 'password', s.pass is not null), null);
  return jsonb_build_object('id', s.id, 'token', s.token, 'expires_at', s.expires_at);
end $$;

create function public.list_shares(p_file uuid) returns jsonb language plpgsql stable security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me();
begin
  return (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'token', s.token, 'file', r.id, 'title', r.title, 'by', x.full_name, 'created_at', s.created_at, 'expires_at', s.expires_at, 'password', s.pass is not null, 'opens', s.opens) order by s.created_at desc), '[]')
    from app.shares s join app.records r on r.id = s.record_id join app.profiles x on x.id = s.created_by
    where s.revoked_at is null and s.expires_at > now() and (p_file is null or s.record_id = p_file) and app.can_read(p, r) and (s.created_by = p.id or app.has(p,'file')));
end $$;

create function public.revoke_share(p_id uuid) returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); r app.records;
begin
  update app.shares set revoked_at = now() where id = p_id and revoked_at is null and (created_by = p.id or app.has(p,'file')) returning record_id into r.id;
  if not found then perform app.fail('GONE','הקישור כבר בוטל.'); end if;
  select * into r from app.records where id = r.id;
  perform app.put_export(p, r, 'unlink', null, '{}', null);
end $$;

-- נקרא רק מפונקציית הקצה share. שגיאות מוחזרות ולא נזרקות, כדי שספירת הניסיונות תישמר.
create function public.open_share(p_token text, p_pass text, p_get boolean) returns jsonb language plpgsql security definer set search_path = app, extensions, pg_temp as $$
declare s app.shares; r app.records; v jsonb;
begin
  select x.* into s from app.shares x join app.profiles b on b.id = x.created_by and b.active where x.token = p_token for update of x;
  select * into r from app.records where id = s.record_id and deleted_at is null;
  if s.id is null or r.id is null or s.revoked_at is not null then return jsonb_build_object('error', 'הקישור בוטל או לא קיים. בקש קישור חדש ממי ששלח לך אותו.'); end if;
  if s.expires_at <= now() then return jsonb_build_object('error', 'תוקף הקישור הסתיים. בקש קישור חדש ממי ששלח לך אותו.'); end if;
  if s.pass is not null then
    if s.blocked_until > now() then return jsonb_build_object('error', 'יותר מדי ניסיונות. נסה שוב בעוד רבע שעה.', 'password', true); end if;
    if coalesce(p_pass,'') = '' then return jsonb_build_object('password', true); end if;
    if extensions.crypt(p_pass, s.pass) <> s.pass then
      update app.shares set fails = fails + 1, blocked_until = case when (fails + 1) % 5 = 0 then now() + interval '15 minutes' end where id = s.id;
      return jsonb_build_object('error', 'הסיסמה לא נכונה.', 'password', true);
    end if;
  end if;
  select x into v from jsonb_array_elements(r.data->'versions') x where x->>'id' = s.version_id::text;
  update app.shares set opens = opens + case when p_get then 0 else 1 end, fails = 0, blocked_until = null where id = s.id;
  perform app.put_export(null, r, case when p_get then 'link_get' else 'link_open' end, null, jsonb_build_object('sent_by', (select full_name from app.profiles where id = s.created_by)), null);
  return jsonb_build_object('path', r.id || '/' || s.version_id, 'title', r.title, 'name', v->>'name', 'ext', v->>'ext', 'size', v->'size', 'expires_at', s.expires_at);
end $$;

-- בדיקה לפני שליחת קובץ מצורף במייל
create function public.mail_target(p_id uuid) returns jsonb language plpgsql stable security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); r app.records; v jsonb;
begin
  select * into r from app.records where id = p_id and kind = 'file';
  if r.id is null or not app.can_read(p, r) or not app.file_can(p, r, 'get') or p.role = 'reservist' then perform app.fail('DENIED','אין לך הרשאה לשלוח את המסמך החוצה.'); end if;
  select x into v from jsonb_array_elements(r.data->'versions') x where x->>'id' = r.data->>'cur';
  if v is null then perform app.fail('INVALID','אין קובץ לשלוח.'); end if;
  if (select count(*) from app.exports where actor_id = p.id and action = 'mail' and at > now() - interval '1 hour') >= 20 then perform app.fail('INVALID','נשלחו כבר 20 מיילים בשעה האחרונה. נסה שוב מאוחר יותר.'); end if;
  return jsonb_build_object('path', p_id || '/' || (v->>'id'), 'title', r.title, 'name', v->>'name', 'size', v->'size', 'by', p.full_name);
end $$;

-- ───────────── מרכז התראות ─────────────

alter table app.notices add column read_at timestamptz;
create index on app.notices (profile_id, id desc);

-- אומר לאפליקציה הפתוחה למשוך עדכון עכשיו. לא נשלח שום תוכן.
create function app.ping() returns trigger language plpgsql security definer set search_path = app, pg_temp as $$
begin
  if to_regprocedure('realtime.send(jsonb,text,text,boolean)') is not null then
    begin execute 'select realtime.send(''{}''::jsonb, ''ping'', $1, false)' using 'u-' || new.profile_id; exception when others then null; end;
  end if;
  return null;
end $$;
create trigger ping after insert on app.notices for each row execute function app.ping();

create function app.inbox(p app.profiles) returns jsonb language sql stable security definer set search_path = app, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'title', title, 'body', body, 'url', url, 'at', created_at, 'read', read_at is not null) order by id desc), '[]')
  from (select * from app.notices where profile_id = p.id and created_at > now() - interval '14 days' order by id desc limit 40) x $$;

create function public.read_notices(p_upto bigint) returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me();
begin update app.notices set read_at = now() where profile_id = p.id and id <= p_upto and read_at is null; end $$;

-- פעם בשבוע: תזכורת למנהל לרוקן קבצים שעברו 30 יום בסל. שום דבר לא נמחק לבד.
create function app.tick_library(p_now timestamp) returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare n int;
begin
  if p_now::time < '09:00' then return; end if;
  select count(*) into n from app.records where kind = 'file' and deleted_at < now() - interval '30 days' and not data ? 'purged';
  if n > 0 then
    insert into app.notices (key, profile_id, title, body, url)
    select 'trash:' || app.week_start(p_now::date) || ':' || id, id, 'סל המחזור מחכה לאישור שלך', n || ' קבצים עברו 30 יום ואפשר למחוק אותם סופית', 'library/trash' from app.profiles where role = 'manager' and active
    on conflict do nothing;
  end if;
end $$;
create or replace function app.tick(p_now timestamp) returns void language plpgsql security definer set search_path = app, pg_temp as $$
begin perform app.tick_reports(p_now); perform app.tick_tasks(p_now); perform app.tick_library(p_now); end $$;

-- ───────────── הרחבת פונקציות קיימות בנקודה אחת ─────────────

create function app.extend(p_fn text, p_at text, p_add text) returns void language plpgsql as $$
declare s text := pg_get_functiondef(p_fn::regprocedure);
begin
  if array_length(string_to_array(s, p_at), 1) <> 2 then raise exception 'נקודת ההרחבה לא נמצאה פעם אחת ב-%', p_fn; end if;
  execute replace(s, p_at, p_add || p_at);
end $$;
select app.extend('public.save_record(uuid,int,jsonb,uuid,uuid[],timestamptz)', '  -- תנועת מלאי מעדכנת גם את הפריט עצמו', '  if coalesce(r.kind, p_patch->>''kind'') = ''file'' then return app.save_file(p, r, p_id, p_patch, p_op, p_client_at); end if;
');
select app.extend('public.sync_pull(bigint,text)', '''settings'', (select', '''folders'', app.folders_json(p), ''inbox'', app.inbox(p),
    ');

do $$ declare f record; begin
  for f in select p.oid::regprocedure sig, n.nspname s, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'app' or p.proname in ('can_library','save_folder','delete_folder','search_files','restore_record','list_trash','purge_file','library_stats','log_export','export_log','create_share','list_shares','revoke_share','open_share','mail_target','read_notices') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.s = 'public' then execute format('grant execute on function %s to %s', f.sig, case f.proname when 'open_share' then 'service_role' else 'authenticated' end); end if;
  end loop;
end $$;
