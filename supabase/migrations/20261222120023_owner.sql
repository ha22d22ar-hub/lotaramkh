-- בעלים: מעל מנהל המחלקה. רק הבעלים משנה מנהלים, ממנה מנהלים ועורך את האפליקציה (שמות, סדר ומי רואה כל כפתור).
-- head: מנהל המחלקה עצמו, כשיש כמה אנשים עם הרשאות מנהל. אליו הולכות ההתראות שמיועדות למנהל אחד.

alter table app.profiles add column owner boolean not null default false, add column head boolean not null default false,
  add constraint owner_is_manager check (not owner or (role = 'manager' and active)),
  add constraint head_is_manager check (not head or role = 'manager');
create unique index one_owner on app.profiles ((true)) where owner;
create unique index one_head on app.profiles ((true)) where head;

create or replace function app.manager() returns uuid language sql stable security definer set search_path = app, pg_temp as
$$ select id from app.profiles where role = 'manager' and active order by head desc, owner, created_at, id limit 1 $$;

-- מנהל אחר משנה רק הבעלים. כל עוד לא נקבעו בעלים, כל מנהל יכול.
create function app.can_admin(p app.profiles, t app.profiles) returns boolean language sql stable security definer set search_path = app, pg_temp as $$
  select app.can_admin(p, t.role) and (t.role <> 'manager' or p.owner or t.id = p.id or not exists (select 1 from app.profiles where owner)) $$;

do $$ declare f text; s text; begin
  foreach f in array array['public.disconnect_user(uuid)','public.reset_login_code(uuid)','public.access_target(uuid)','public.make_invite(uuid)'] loop
    s := pg_get_functiondef(f::regprocedure);
    if array_length(string_to_array(s, 'app.can_admin(p, t.role)'), 1) <> 2 then raise exception 'לא נמצא פעם אחת: %', f; end if;
    execute replace(s, 'app.can_admin(p, t.role)', 'app.can_admin(p, t)');
  end loop;
end $$;
select app.extend('public.save_user(uuid,int,jsonb)', '  if coalesce(length(n.full_name),0) < 2', '  if (not is_new and not app.can_admin(p, r)) or (n.role = ''manager'' and (is_new or r.role <> ''manager'') and not p.owner and exists (select 1 from app.profiles where owner)) then
    perform app.fail(''DENIED'',''רק הבעלים יכול לשנות או למנות מנהלים.'');
  end if;
  if r.owner and (n.role <> ''manager'' or not n.active) then perform app.fail(''INVALID'',''אי אפשר להוריד או להשבית את הבעלים.''); end if;
  if r.head and n.role <> ''manager'' then n.head := false; end if;
');
do $$ declare s text := pg_get_functiondef('public.save_user(uuid,int,jsonb)'::regprocedure); begin
  if array_length(string_to_array(s, 'update app.profiles set full_name=n.full_name,'), 1) <> 2 then raise exception 'save_user'; end if;
  execute replace(s, 'update app.profiles set full_name=n.full_name,', 'update app.profiles set head=n.head, full_name=n.full_name,');
end $$;
select app.extend('app.people(app.profiles)', '''active'',x.active,', '''owner'',x.owner,');

insert into app.settings (key, value) values ('app', '{"title":"","banner":"","names":{},"who":{},"order":[]}');
select app.extend('public.save_setting(text,int,jsonb)', '  update app.settings set value', '  if p_key = ''app'' then
    if not p.owner then perform app.fail(''DENIED'',''רק הבעלים יכול לערוך את האפליקציה.''); end if;
    if jsonb_typeof(p_value->''names'') is distinct from ''object'' or jsonb_typeof(p_value->''who'') is distinct from ''object'' or jsonb_typeof(p_value->''order'') is distinct from ''array''
      or length(coalesce(p_value->>''title'','''')) > 40 or length(coalesce(p_value->>''banner'','''')) > 300 or length(p_value::text) > 20000
      or exists (select 1 from jsonb_each(p_value->''names'') where jsonb_typeof(value) <> ''string'' or length(value #>> ''{}'') > 40)
      or exists (select 1 from jsonb_each_text(p_value->''who'') where value not in (''lead'',''manager'',''owner''))
      or exists (select 1 from jsonb_array_elements(p_value->''order'') where jsonb_typeof(value) <> ''string'') then perform app.fail(''INVALID'',''אחד השדות לא תקין. שם של כפתור יכול להיות עד 40 תווים.''); end if;
  end if;
');

-- רק מעורך ה-SQL
create function app.make_owner(p_id uuid) returns void language plpgsql set search_path = app, pg_temp as $$
begin
  update app.profiles set owner = false where owner and id <> p_id;
  update app.profiles set role = 'manager', owner = true, perms = '{}', extra_teams = '{}', access_until = null where id = p_id and active;
  if not found then raise exception 'לא נמצא משתמש פעיל'; end if;
end $$;
revoke all on function app.make_owner(uuid), app.can_admin(app.profiles, app.profiles) from public, anon, authenticated;
