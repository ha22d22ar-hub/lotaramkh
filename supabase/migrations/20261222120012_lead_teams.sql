-- מפקד של כמה צוותים. team_id הוא הצוות הראשי, ו-extra_teams הם הצוותים הנוספים שבאחריותו.

alter table app.profiles add column extra_teams uuid[] not null default '{}',
  add constraint extra_teams_for_lead check (role = 'team_lead' or extra_teams = '{}');

create function app.mine(p app.profiles, t uuid) returns boolean language sql immutable as
$$ select coalesce(t = p.team_id or (p.role = 'team_lead' and t = any(p.extra_teams)), false) $$;

-- כל מקום שבו נבדק "הצוות שלי" עובר לבדיקה אחת
do $$ declare f record; s text; begin
  for f in select p.oid, n.nspname || '.' || p.proname name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname || '.' || p.proname in ('app.can_approve_task','app.can_manage','app.can_read','app.file_can','app.folders_json','app.people','app.save_file','public.save_record','public.set_availability') loop
    s := regexp_replace(pg_get_functiondef(f.oid), '\m(\w+)\.team_id is distinct from p\.team_id', 'not app.mine(p, \1.team_id)', 'g');
    s := regexp_replace(s, '\m(\w+)\.team_id = p\.team_id', 'app.mine(p, \1.team_id)', 'g');
    if s = pg_get_functiondef(f.oid) then raise exception 'לא נמצאה בדיקת צוות ב-%', f.name; end if;
    execute s;
  end loop;
end $$;

create or replace function app.in_aud(p app.profiles, a jsonb) returns boolean language sql immutable as $$
  select coalesce(a->'people' ? p.id::text or (p.role <> 'reservist' and (a->'all' = 'true' or coalesce(a->'teams' ? p.team_id::text, false) or a->'teams' ?| p.extra_teams::text[])), false) $$;
create or replace function app.team_members(p_team uuid) returns uuid[] language sql stable security definer set search_path = app, pg_temp as $$
  select coalesce(array_agg(x.id order by x.id), '{}') from app.profiles x where app.mine(x, p_team) and x.active and coalesce(x.access_until >= app.today(), true) $$;

select app.extend('app.people(app.profiles)', '''active'',x.active,', '''extra_teams'',x.extra_teams,');
-- אנשי הצוות רואים גם מפקד שהצוות הזה הוא הצוות הנוסף שלו
select app.extend('app.people(app.profiles)', '     or x.id in (select id from seen)', '     or (p.role <> ''reservist'' and app.mine(x, p.team_id))
');

do $$ declare s text := pg_get_functiondef('public.save_user(uuid,int,jsonb)'::regprocedure); pair text[]; begin
  foreach pair slice 1 in array array[
    ['''job'',''name_login'')', '''job'',''name_login'',''extra_teams'')'],
    ['  if n.role <> ''reservist'' then n.access_until := null; end if;', '  if n.role <> ''reservist'' then n.access_until := null; end if;
  n.extra_teams := case when n.role = ''team_lead'' then array(select id from app.teams where id = any(n.extra_teams) and id is distinct from n.team_id order by id) else ''{}'' end;'],
    ['perms, job, name_login)', 'perms, job, name_login, extra_teams)'],
    ['n.perms, n.job, n.name_login)', 'n.perms, n.job, n.name_login, n.extra_teams)'],
    ['name_login=n.name_login,', 'name_login=n.name_login, extra_teams=n.extra_teams,']] loop
    if array_length(string_to_array(s, pair[1]), 1) <> 2 then raise exception 'לא נמצא פעם אחת: %', pair[1]; end if;
    s := replace(s, pair[1], pair[2]);
  end loop;
  execute s;
end $$;

revoke all on function app.mine(app.profiles, uuid) from public, anon, authenticated;
