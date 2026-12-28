-- חייל שמנהל בחר נותן משימות לחיילי הצוות שלו, ורק להם. מי נבחר נשמר רק במסד.
insert into app.settings (key, value) values ('task_givers', '[]') on conflict (key) do nothing;

create function app.task_giver(p app.profiles) returns boolean language sql stable security definer set search_path = app, pg_temp as $$
  select coalesce(p.active and p.role = 'soldier' and p.team_id is not null and app.in_setting(p, 'task_givers'), false) $$;
revoke all on function app.task_giver(app.profiles) from public, anon, authenticated;

do $$ declare r text[]; s text; begin
  foreach r slice 1 in array array[
    ['public.save_record(uuid,int,jsonb,uuid,uuid[],timestamptz)', 'if n.kind = ''task'' then n.assignees := array[p.id]; end if;', 'if n.kind = ''task'' and not app.task_giver(p) then n.assignees := array[p.id]; end if;'],
    ['public.save_record(uuid,int,jsonb,uuid,uuid[],timestamptz)', '(r.kind = ''task'' and ''assignees'' = any(changed))', '(r.kind = ''task'' and ''assignees'' = any(changed) and not app.task_giver(p))'],
    ['public.save_record(uuid,int,jsonb,uuid,uuid[],timestamptz)', '  if p.role = ''soldier'' and n.kind = ''inventory''', '  if n.kind = ''task'' and app.task_giver(p) and (is_new or n.assignees is distinct from r.assignees) then
    if n.assignees = ''{}'' then perform app.fail(''INVALID'',''בחר מי מבצע את המשימה.''); end if;
    if exists (select 1 from unnest(n.assignees) a where (is_new or a <> all(r.assignees)) and not exists (select 1 from app.profiles x where x.id = a and x.active and x.role = ''soldier'' and x.team_id = p.team_id)) then
      perform app.fail(''DENIED'',''אפשר לתת משימה רק לחיילי הצוות שלך.'');
    end if;
  end if;
  if p.role = ''soldier'' and n.kind = ''inventory'''],
    -- מי שנתן את המשימה מקבל הודעה כשהיא הושלמה, בנוסף למנהלים שמאשרים
    ['app.task_bosses(app.records,boolean)', 'select id from c union', 'select id from c union select x.id from app.profiles x where x.id = r.created_by and app.task_giver(x) union'],
    ['public.save_setting(text,int,jsonb)', 'if p_key = ''stock_editors'' and (', 'if p_key in (''stock_editors'',''task_givers'') and (']] loop
    s := pg_get_functiondef(r[1]::regprocedure);
    if array_length(string_to_array(s, r[2]), 1) <> 2 then raise exception 'לא נמצא פעם אחת ב-%: %', r[1], r[2]; end if;
    execute replace(s, r[2], r[3]);
  end loop;
end $$;
