-- תיעוד אחד. אין יותר "תיעוד" ו"תיעוד טקסטיל": אותו טופס, אותו מסך ואותה הרשאה.
-- כמות ותמונה נשארות חובה לסגירה רק בצוות הטקסטיל.
create or replace function app.textile_complete(r app.records) returns boolean language sql stable
security definer set search_path = app, pg_temp as $$
  select case when not exists (select 1 from app.teams t where t.id = r.team_id and t.name like '%טקסטיל%') then true
    when jsonb_typeof(r.data->'qty') = 'number' then (r.data->>'qty')::numeric > 0 and app.has_photo(r) else false end $$;
create or replace function app.has(p app.profiles, perm text) returns boolean language sql immutable as $$
  select p.role = 'manager' or (p.role = 'deputy' and case perm when 'move' then 'inventory' when 'routine' then 'task' when 'textile' then 'doc' else perm end = any(p.perms)) $$;
update app.profiles set perms = array(select distinct case x when 'textile' then 'doc' else x end from unnest(perms) x) where 'textile' = any(perms);
do $do$
declare f regprocedure; s text; begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app' and p.prokind = 'f' and p.prosrc like '%''תיעוד טקסטיל%' loop
    s := pg_get_functiondef(f);
    execute replace(s, '''תיעוד טקסטיל', '''תיעוד');
  end loop;
end $do$;
