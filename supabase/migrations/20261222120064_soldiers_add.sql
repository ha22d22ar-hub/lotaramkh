-- כל חייל מצרף חיילים, מכל הצוותים, למשימה שהוא נמצא בה. רק הוספה: מי שמפקד שם לא יורד. למשימה רגישה אי אפשר לצרף.
do $do$
declare f regprocedure := 'public.save_record(uuid,int,jsonb,uuid,uuid[],timestamptz)'::regprocedure; s text := pg_get_functiondef(f); x text[]; begin
  foreach x slice 1 in array array[
    ['if n.kind = ''task'' and not app.task_giver(p) then n.assignees := array[p.id]; end if;',
     'if n.kind = ''task'' and not app.task_giver(p) then n.assignees := array[p.id] || case when p.role = ''soldier'' then array(select distinct a from unnest(n.assignees) a where a <> p.id) else ''{}'' end; end if;'],
    ['(r.kind = ''task'' and ''assignees'' = any(changed) and not app.task_giver(p))',
     '(r.kind = ''task'' and ''assignees'' = any(changed) and not app.task_giver(p) and not (p.role = ''soldier'' and p.id = any(n.assignees)))'],
    ['if not (changed <@ array[''status'',''done_date''] and',
     'if not (changed <@ (array[''status'',''done_date''] || case when p.role = ''soldier'' and not r.sensitive and r.status not in (''done'',''cancelled'') and r.assignees <@ n.assignees then ''{assignees}'' else ''{}'' end::text[]) and'],
    ['if n.kind = ''task'' and app.task_giver(p) and (is_new', 'if n.kind = ''task'' and p.role = ''soldier'' and (is_new'],
    ['where (is_new or a <> all(r.assignees)) and not exists', 'where a <> p.id and (is_new or a <> all(r.assignees)) and not exists'],
    ['x.id = a and x.active and x.role = ''soldier'' and x.team_id = p.team_id)', 'x.id = a and x.active and x.role = ''soldier'')'],
    ['אפשר לתת משימה רק לחיילי הצוות שלך.', 'אפשר לצרף למשימה רק חיילים, לא מפקדים.']
  ] loop
    if array_length(string_to_array(s, x[1]), 1) <> 2 then raise exception 'לא נמצא פעם אחת: %', x[1]; end if;
    s := replace(s, x[1], x[2]);
  end loop;
  execute s;
end $do$;
-- כדי לבחור צריך לראות את השמות של שאר החיילים. טלפון ומייל לא נשלחים.
select app.extend('app.people(app.profiles)', '     or x.id in (select id from seen)', '     or (p.role = ''soldier'' and x.role = ''soldier'' and x.active)
');
