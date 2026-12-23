-- כולם נכנסים בפעם הראשונה עם השם בלבד, מאותה כתובת. החלטת הבעלים.
do $$ declare s text := pg_get_functiondef('public.name_target(text,text,text,text,text)'::regprocedure); a text := 'if t.role in (''soldier'',''team_lead'') then return'; begin
  if array_length(string_to_array(s, a), 1) <> 2 then raise exception 'name_target'; end if;
  execute replace(s, a, 'if t.id is not null then return');
end $$;
