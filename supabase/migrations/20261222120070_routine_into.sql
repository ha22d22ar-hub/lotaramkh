-- שגרות: לאן כל שגרה נכנסת (דוחות או מדדים), ו"בוצע לאחרונה" שמתעדכן לבד כשהדבר כבר נרשם באפליקציה.
-- cells.auto: סוג דוח, 'cleaning' למסדר, או המזהה של פעולה יומית.
create or replace function app.plan_keys(p_sheet text) returns text[] language sql immutable set search_path = app, pg_temp as $$
  select case p_sheet when 'projects' then array['lead','step','due','days_plan','days_done','status','need']
    when 'tasks' then array['commander','lead','tp','goal','due','status','need'] when 'routines' then array['into','owner','last','note']
    when 'metrics' then array['m1','m2','m3','m4','m5','m6','m7','m8','m9','m10','m11','m12']
    when 'people' then array['clear_until','license_until','coi','coi_at'] when 'demos' then array['topic','status'] else '{}' end $$;

create function app.plan_last(p_cells jsonb) returns date language sql stable security definer set search_path = app, pg_temp as $$
  select greatest(nullif(p_cells->>'last','')::date, case when p_cells->>'auto' = 'cleaning' then (select max(day) from app.cleanings)
    when p_cells ? 'auto' then (select max(case when r.kind = 'report' then r.on_date else r.done_date end) from app.records r where r.deleted_at is null
      and ((r.kind = 'report' and r.data->>'report_type' = p_cells->>'auto') or (r.kind = 'task' and r.status = 'done' and r.data->>'routine' = p_cells->>'auto'))) end) $$;
revoke all on function app.plan_last(jsonb) from public, anon, authenticated;

create or replace function public.list_plan_rows(p_year int) returns jsonb language plpgsql stable security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me();
begin
  if not app.sees_plans(p) then perform app.fail('DENIED','אין לך הרשאה לתוכניות.'); end if;
  return (select coalesce(jsonb_agg(to_jsonb(x) - 'updated_at' - 'year' - 'pos' || case when x.cells ? 'auto' then jsonb_build_object('cells', x.cells || jsonb_build_object('last', coalesce(app.plan_last(x.cells)::text, ''))) else '{}' end order by x.sheet, x.pos), '[]') from app.plan_rows x where x.year = p_year);
end $$;

select app.extend('public.save_plan_row(uuid,int,jsonb)', $a$      elsif k = 'coi' and v not in$a$, $b$      elsif k = 'into' and v not in ('דוח','מדד') then perform app.fail('INVALID','בחר אם השגרה נכנסת לדוחות או למדדים.');
$b$);
