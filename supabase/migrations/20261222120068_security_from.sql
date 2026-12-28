-- מי שנבחר אחרי שעת ההגשה מתחיל מהיום הבא, כדי שלא יקבל "עבר הזמן" על יום שלא היה באחריותו
do $do$ declare s text := pg_get_functiondef('app.tick_security(timestamp)'::regprocedure); a text := 'and c.v->''by'' ? p.id::text'; begin
  if array_length(string_to_array(s, a), 1) <> 2 then raise exception 'tick_security'; end if;
  execute replace(s, a, a || ' and coalesce(c.v->>''from'', '''') <= p_now::date::text');
end $do$;
