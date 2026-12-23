-- גם מפקדי צוותים שולחים הודעות, רק לצוותים שלהם ולמנהל המחלקה.
do $$ declare s text := pg_get_functiondef('public.send_message(uuid,text,boolean,uuid[],uuid[])'::regprocedure); r text[]; begin
  foreach r slice 1 in array array[
    ['if p.role <> ''manager'' then perform app.fail(''DENIED'',''רק מנהלי המחלקה יכולים לשלוח הודעות.'')', 'if p.role not in (''manager'',''team_lead'') then perform app.fail(''DENIED'',''רק מנהלים ומפקדי צוותים יכולים לשלוח הודעות.'')'],
    ['where x.id = i and app.mine(p, x.team_id))', 'where x.id = i and (app.mine(p, x.team_id) or x.id = app.manager()))'],
    ['אפשר לשלוח רק לאנשים בצוותים שלך.', 'אפשר לשלוח רק לצוות שלך או למנהל המחלקה.']] loop
    if array_length(string_to_array(s, r[1]), 1) <> 2 then raise exception 'send_message: %', r[1]; end if;
    s := replace(s, r[1], r[2]);
  end loop;
  execute s;
end $$;
select app.extend('public.sync_pull(bigint,text)', '''popups'', app.popups(p)', '''head'', app.manager(), ');
