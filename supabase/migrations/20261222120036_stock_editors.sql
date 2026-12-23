-- חייל שמנהל בחר רואה ועורך את כל המלאי של הצוות שלו, ורק אותו. מי נבחר נשמר רק במסד.
insert into app.settings (key, value) values ('stock_editors', '[]') on conflict (key) do nothing;

create function app.stock_editor(p app.profiles, t uuid) returns boolean language sql stable security definer set search_path = app, pg_temp as $$
  select coalesce(p.role = 'soldier' and t = p.team_id and exists (select 1 from app.settings where key = 'stock_editors' and value ? p.id::text), false) $$;
revoke all on function app.stock_editor(app.profiles, uuid) from public, anon, authenticated;

do $$ declare r text[]; s text; begin
  foreach r slice 1 in array array[
    ['app.can_read(app.profiles,app.records)', '    when r.sensitive and not app.has(p,''sensitive'') then false', '    when r.sensitive and not app.has(p,''sensitive'') then false
    when r.kind in (''inventory'',''move'') and app.stock_editor(p, r.team_id) then true'],
    ['app.can_manage(app.profiles,app.records)', '(p.role = ''team_lead'' and app.mine(p, r.team_id))', '(p.role = ''team_lead'' and app.mine(p, r.team_id)) or (r.kind in (''inventory'',''move'') and app.stock_editor(p, r.team_id))'],
    ['public.save_record(uuid,int,jsonb,uuid,uuid[],timestamptz)', '    else
      perform app.fail(''DENIED'',''אין לך הרשאה ליצור פריט מהסוג הזה.'');', '    elsif n.kind = ''inventory'' and app.stock_editor(p, p.team_id) then n.team_id := p.team_id;
    else
      perform app.fail(''DENIED'',''אין לך הרשאה ליצור פריט מהסוג הזה.'');'],
    ['public.save_record(uuid,int,jsonb,uuid,uuid[],timestamptz)', '  if p.role = ''team_lead'' and (is_new or app.can_manage(p, r)) then', '  if p.role = ''soldier'' and n.kind = ''inventory'' and n.team_id is distinct from p.team_id then
    perform app.fail(''DENIED'',''אפשר לשמור רק פריטים של הצוות שלך.'');
  end if;
  if p.role = ''team_lead'' and (is_new or app.can_manage(p, r)) then'],
    ['public.save_setting(text,int,jsonb)', '  update app.settings set value', '  if p_key = ''stock_editors'' and (jsonb_typeof(p_value) is distinct from ''array'' or length(p_value::text) > 10000) then perform app.fail(''INVALID'',''הרשימה לא תקינה.''); end if;
  update app.settings set value']] loop
    s := pg_get_functiondef(r[1]::regprocedure);
    if array_length(string_to_array(s, r[2]), 1) <> 2 then raise exception 'לא נמצא פעם אחת ב-%: %', r[1], r[2]; end if;
    execute replace(s, r[2], r[3]);
  end loop;
end $$;
