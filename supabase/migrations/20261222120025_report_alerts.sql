-- כל פעולה בדוח נרשמת ביומן הביקורת. מכאן יוצאת גם התראה למנהל המחלקה: מי, מה, באיזה תאריך ובאיזו שעה.
create function app.report_notice() returns trigger language plpgsql security definer set search_path = app, pg_temp as $$
declare boss uuid := app.manager(); t timestamp := new.at at time zone 'Asia/Jerusalem'; c timestamp := new.client_at at time zone 'Asia/Jerusalem';
begin
  if boss is null or new.actor_id = boss then return null; end if;
  insert into app.notices (key, profile_id, title, body, url) values ('report:' || new.id, boss,
    left(case when new.action = 'create' then 'דוח הוגש' when new.action = 'approve' then 'דוח אושר' when new.action = 'delete' then 'דוח נמחק' when new.action = 'restore' then 'דוח שוחזר'
      when new.new->>'status' = 'returned' then 'דוח הוחזר לתיקון' when new.new->>'status' = 'submitted' then 'דוח הוגש שוב' else 'דוח נערך' end || ': ' || new.label, 200),
    new.actor_name || ', ' || to_char(t, 'DD.MM.YYYY') || ' בשעה ' || to_char(t, 'HH24:MI')
      || case when abs(extract(epoch from t - c)) > 120 then '. בוצע בלי רשת ב-' || to_char(c, 'DD.MM HH24:MI') else '' end,
    case when new.action = 'delete' then 'report-log' else 'r/' || new.entity_id end) on conflict do nothing;
  return null;
end $$;
revoke all on function app.report_notice() from public;
create trigger report_notice after insert on app.audit_log for each row when (new.entity = 'report') execute function app.report_notice();
