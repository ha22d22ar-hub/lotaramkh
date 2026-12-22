-- מודול תיעוד ביצוע משימות לטקסטיל, כולל תמונות וקריאת טופס מצולם

alter table app.records drop constraint records_kind_check, drop constraint status_fits_kind, drop constraint dated;
alter table app.records
  add constraint records_kind_check check (kind in ('task','doc','textile','report','meeting','inventory','file')),
  add constraint status_fits_kind check (status = any (case kind
    when 'task' then array['open','in_progress','waiting','done','cancelled']
    when 'textile' then array['in_progress','done','waiting_material','waiting_approval','cancelled']
    when 'doc' then array['recorded','approved']
    when 'report' then array['submitted','returned','approved']
    when 'meeting' then array['planned','held','cancelled']
    else array['active'] end)),
  add constraint dated check (kind not in ('doc','textile','report','meeting') or on_date is not null);

create function app.has_photo(r app.records) returns boolean language plpgsql stable
security definer set search_path = app, pg_temp as $$
begin
  if jsonb_typeof(r.data->'photos') is distinct from 'array' then return false; end if;
  return exists (select 1 from jsonb_array_elements(r.data->'photos') x
    join storage.objects o on o.bucket_id = 'photos' and o.name = r.id::text || '/' || (x->>'id') || '.jpg');
end $$;

-- תנאי הסגירה: כמות חיובית ולפחות תמונה אחת שבאמת הגיעה לשרת
create function app.textile_complete(r app.records) returns boolean language sql stable
security definer set search_path = app, pg_temp as $$
  select case when jsonb_typeof(r.data->'qty') = 'number' then (r.data->>'qty')::numeric > 0 and app.has_photo(r) else false end $$;
-- תמונות: תיקייה לכל פריט, והגישה אליה זהה לגישה לפריט
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', false, 4194304, array['image/jpeg']);

create function public.can_photo(p_name text, p_write boolean) returns boolean language plpgsql stable
security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); r app.records;
begin
  if p_name !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.jpg$' then return false; end if;
  select * into r from app.records where id = split_part(p_name,'/',1)::uuid;
  -- התמונות עולות לפני הפריט עצמו, ולכן מותר להעלות לפריט שעוד לא קיים
  if not found then return p_write; end if;
  if not p_write then return app.can_read(p, r); end if;
  return app.can_manage(p, r) or (app.can_read(p, r) and (r.created_by = p.id or p.id = any(r.assignees)));
end $$;
create policy photos_read on storage.objects for select to authenticated using (bucket_id = 'photos' and public.can_photo(name, false));
create policy photos_add on storage.objects for insert to authenticated with check (bucket_id = 'photos' and public.can_photo(name, true));

-- קריאת טופס ב-AI: בדיקת משתמש, מכסה יומית והרשימות שמהן בוחרים ערכים
create table app.form_reads (
  id bigint generated always as identity primary key,
  profile_id uuid not null references app.profiles,
  at timestamptz not null default now()
);
create index on app.form_reads (profile_id, at);
alter table app.form_reads enable row level security;

create function public.start_form_read() returns jsonb language plpgsql
security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me();
begin
  if (select count(*) from app.form_reads where profile_id = p.id and at > now() - interval '1 day') >= 40 then
    perform app.fail('INVALID','הגעת למכסת הקריאות היומית. אפשר להמשיך למלא ידנית.');
  end if;
  insert into app.form_reads (profile_id) values (p.id);
  return jsonb_build_object('today', app.today(),
    'work_types', (select value from app.settings where key = 'work_types'),
    'teams', (select coalesce(jsonb_agg(name),'[]') from app.teams where active and (p.role <> 'reservist' or id = p.team_id)));
end $$;

insert into app.settings (key, value) values ('textile', '{"stale_days":3}');

revoke all on function app.textile_complete(app.records), app.has_photo(app.records) from public, anon, authenticated;
revoke all on function public.can_photo(text, boolean), public.start_form_read() from public, anon, authenticated;
grant execute on function public.can_photo(text, boolean), public.start_form_read() to authenticated;
