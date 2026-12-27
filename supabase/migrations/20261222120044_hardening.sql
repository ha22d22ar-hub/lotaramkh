-- מה שייווצר בעתיד סגור כברירת מחדל, גם אם נשכחה שורת ההרשאות
alter default privileges revoke execute on functions from public;
alter default privileges in schema public revoke all on functions from anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
-- מסך הסיום של חיבור היומן מראה למי חובר, כדי שאי אפשר יהיה לחבר בלי לשים לב יומן למשתמש אחר
do $$ declare s text := pg_get_functiondef('public.calendar_claim(text)'::regprocedure); a text := 'jsonb_build_object(''profile'', p.id,'; begin
  if array_length(string_to_array(s, a), 1) <> 2 then raise exception 'calendar_claim'; end if;
  execute replace(s, a, a || ' ''name'', p.full_name,');
end $$;
