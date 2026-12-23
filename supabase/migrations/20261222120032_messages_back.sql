-- ההודעות חוזרות לאפליקציה. שולחים רק מנהלים, לא מפקדי צוותים.
create or replace function app.popups(p app.profiles) returns jsonb language sql stable security definer set search_path = app, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'body', m.body, 'at', m.created_at, 'from', s.full_name) order by m.created_at, m.id), '[]')
  from app.message_people x join app.messages m on m.id = x.message_id join app.profiles s on s.id = m.created_by
  where x.profile_id = p.id and x.acked_at is null and m.ended_at is null $$;

do $$ declare s text := pg_get_functiondef('public.send_message(uuid,text,boolean,uuid[],uuid[])'::regprocedure); a text := 'if p.role not in (''manager'',''team_lead'') then perform app.fail(''DENIED'',''רק מנהל המחלקה ומפקדים יכולים לשלוח הודעות.'')'; begin
  if array_length(string_to_array(s, a), 1) <> 2 then raise exception 'send_message'; end if;
  execute replace(s, a, 'if p.role <> ''manager'' then perform app.fail(''DENIED'',''רק מנהלי המחלקה יכולים לשלוח הודעות.'')');
end $$;

grant execute on function public.send_message(uuid,text,boolean,uuid[],uuid[]), public.remind_message(uuid), public.end_message(uuid), public.list_messages(timestamptz) to authenticated;
