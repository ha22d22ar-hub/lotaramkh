-- צליל בתוך האפליקציה לפקודות של הבעלים, רק אצל מי שהבעלים בחר. האנשים עצמם נשמרים רק במסד.
insert into app.settings (key, value) values ('cmd_sound', '{"people":[],"sound":"horn"}') on conflict (key) do nothing;

select app.extend('public.save_setting(text,int,jsonb)', '  update app.settings set value', '  if p_key = ''cmd_sound'' then
    if not p.owner then perform app.fail(''DENIED'',''רק הבעלים בוחר את הצליל לפקודות שלו.''); end if;
    if coalesce(p_value->>''sound'','''') not in (''horn'',''bugle'',''siren'',''bell'') or jsonb_typeof(p_value->''people'') is distinct from ''array'' or length(p_value::text) > 10000 then perform app.fail(''INVALID'',''הצליל או האנשים לא תקינים.''); end if;
  end if;
');

create or replace function app.popups(p app.profiles) returns jsonb language sql stable security definer set search_path = app, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'body', m.body, 'at', m.created_at, 'from', s.full_name,
    'sound', case when s.owner then (select value->>'sound' from app.settings where key = 'cmd_sound' and value->'people' ? p.id::text) end) order by m.created_at, m.id), '[]')
  from app.message_people x join app.messages m on m.id = x.message_id join app.profiles s on s.id = m.created_by
  where x.profile_id = p.id and x.acked_at is null and m.ended_at is null $$;
