-- הקלטה קולית בהודעות. הקובץ נשמר באחסון הפרטי, ורק מי שרואה את ההודעה יכול לשמוע אותו.
alter table app.messages add column voice jsonb;

do $$ declare s text := pg_get_functiondef('public.send_message(uuid,text,boolean,uuid[],uuid[])'::regprocedure); x text[];
begin
  foreach x slice 1 in array array[
    [')' || chr(10) || ' RETURNS', ', p_voice jsonb DEFAULT NULL)' || chr(10) || ' RETURNS'],
    ['  if length(btrim(coalesce(p_body,''''))) not between', '  if p_voice is not null then
    if p_voice->>''id'' is null or p_voice->>''id'' !~ ''^[0-9a-f-]{36}$'' or jsonb_typeof(p_voice->''voice'') is distinct from ''number'' or (p_voice->>''voice'')::numeric not between 1 and 180
      or coalesce(p_voice->>''type'','''') not in (''audio/mp4'',''audio/webm'',''audio/ogg'')
      or not exists (select 1 from storage.objects o where o.bucket_id = ''files'' and o.name = p_id::text || ''/'' || (p_voice->>''id'')) then
      perform app.fail(''INVALID'',''ההקלטה לא הגיעה לשרת. נסה לשלוח שוב.'');
    end if;
    p_voice := jsonb_build_object(''id'', p_voice->''id'', ''voice'', p_voice->''voice'', ''type'', p_voice->''type'');
    p_body := coalesce(nullif(btrim(p_body), ''''), ''הודעה קולית'');
  end if;
  if length(btrim(coalesce(p_body,''''))) not between'],
    ['(id, body, audience, created_by) values (p_id, btrim(p_body), label, p.id)', '(id, body, audience, created_by, voice) values (p_id, btrim(p_body), label, p.id, p_voice)']]
  loop
    if array_length(string_to_array(s, x[1]), 1) <> 2 then raise exception 'נקודת ההרחבה לא נמצאה: %', x[1]; end if;
    s := replace(s, x[1], x[2]);
  end loop;
  drop function public.send_message(uuid,text,boolean,uuid[],uuid[]);
  execute s;
end $$;
revoke all on function public.send_message(uuid,text,boolean,uuid[],uuid[],jsonb) from public, anon, authenticated;
grant execute on function public.send_message(uuid,text,boolean,uuid[],uuid[],jsonb) to authenticated;

select app.extend('app.popups(app.profiles)', '''from'', s.full_name', '''voice'', m.voice, ');
select app.extend('public.list_messages(timestamptz)', '''from'', s.full_name', '''voice'', m.voice, ');
select app.extend('public.can_photo(text,boolean)', '  if not found then return p_write; end if;', '  -- הקלטה של הודעה: אחרי השליחה אי אפשר להוסיף, ורק מי שרואה את ההודעה שומע
  if not found and exists (select 1 from app.messages m where m.id = split_part(p_name,''/'',1)::uuid) then
    return not p_write and exists (select 1 from app.messages m where m.id = split_part(p_name,''/'',1)::uuid and m.voice->>''id'' = split_part(p_name,''/'',2)
      and (p.role = ''manager'' or (p.role in (''team_lead'',''soldier'') and m.created_by = p.id) or exists (select 1 from app.message_people x where x.message_id = m.id and x.profile_id = p.id)));
  end if;
');
