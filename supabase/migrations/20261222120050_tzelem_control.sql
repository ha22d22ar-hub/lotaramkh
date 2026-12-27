-- מי שנבחר לספירת צל״ם שולט בדוח הזה כמו מנהל: עריכה, אישור, החזרה לתיקון ומחיקה. לא בדוחות אחרים.
create function app.runs_tzelem(p app.profiles, r app.records) returns boolean language sql stable security definer set search_path = app, pg_temp as
$$ select coalesce(r.kind = 'report' and r.data->>'report_type' = 'tzelem' and p.role <> 'reservist' and app.in_setting(p, 'tzelem_people') and app.can_read(p, r), false) $$;
revoke all on function app.runs_tzelem(app.profiles,app.records) from public, anon, authenticated;
do $$ declare r text[]; s text; f text := 'public.save_record(uuid,int,jsonb,uuid,uuid[],timestamptz)'; begin
  foreach r slice 1 in array array[
    ['app.can_manage(app.profiles,app.records)', 'app.stock_editor(p, r.team_id))', 'app.stock_editor(p, r.team_id)) or app.runs_tzelem(p, r)'],
    [f, '  is_new := not found;', '  is_new := not found;
  approver := approver or (not is_new and app.runs_tzelem(p, r));'],
    [f, 'if not (app.has(p, r.kind) or (', 'if not (app.has(p, r.kind) or app.runs_tzelem(p, r) or ('],
    [f, '  elsif app.can_manage(p, r) then null;', '  elsif app.can_manage(p, r) then
    if not app.has(p, r.kind) and app.runs_tzelem(p, r) and (n.team_id is distinct from r.team_id or n.data->>''report_type'' is distinct from ''tzelem'') then
      perform app.fail(''DENIED'',''אי אפשר לשנות את הצוות או את סוג הדוח.''); end if;'],
    [f, 'and (is_new or app.can_manage(p, r)) then', 'and (is_new or (app.can_manage(p, r) and not app.runs_tzelem(p, r))) then']] loop
    s := pg_get_functiondef(r[1]::regprocedure);
    if array_length(string_to_array(s, r[2]), 1) <> 2 then raise exception 'לא נמצא פעם אחת ב-%: %', r[1], r[2]; end if;
    execute replace(s, r[2], r[3]);
  end loop;
end $$;
