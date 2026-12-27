-- גם אירועים מהלו״ז האישי עוברים ליומן של Google: שם ושעה בלבד.
do $$ declare s text := pg_get_functiondef('app.calendar_want(app.profiles)'::regprocedure); a text := '  select md5(''m:'' || m.id'; begin
  if array_length(string_to_array(s, a), 1) <> 2 then raise exception 'calendar_want'; end if;
  execute replace(s, a, '  select md5(''e:'' || e.id || '':'' || p.id), app.calendar_at(e.day, to_char(e.from_time, ''HH24:MI''), coalesce(e.to_time - e.from_time, interval ''1 hour'')) || jsonb_build_object(''summary'', e.title)
    from app.events e where e.profile_id = p.id and e.deleted_at is null and e.day >= app.today() - 30
  union all
' || a);
end $$;
