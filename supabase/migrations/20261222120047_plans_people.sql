-- התוכניות פתוחות רק למנהלים ששמם ברשימה. הרשימה (מזהים) נשמרת רק במסד; בלי רשימה: כל המנהלים.
create function app.sees_plans(p app.profiles) returns boolean language sql stable security definer set search_path = app, pg_temp as
$$ select coalesce(p.role = 'manager' and coalesce((select value::jsonb ? p.id::text from app.private where key = 'plans_people'), true), false) $$;
revoke all on function app.sees_plans(app.profiles) from public, anon, authenticated;
do $$ declare f text; s text; a text := 'if p.role <> ''manager'' then perform app.fail(''DENIED'',''התוכניות פתוחות למנהלים בלבד.'')'; begin
  foreach f in array array['public.list_plans(int)', 'public.save_plan(uuid,int,jsonb)'] loop
    s := pg_get_functiondef(f::regprocedure);
    if array_length(string_to_array(s, a), 1) <> 2 then raise exception '%', f; end if;
    execute replace(s, a, 'if not app.sees_plans(p) then perform app.fail(''DENIED'',''אין לך הרשאה לתוכניות.'')');
  end loop;
end $$;
