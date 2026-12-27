-- מנהל המחלקה מקבל התראה על כל פעולה שנרשמת ביומן, חוץ מפעולות של הבעלים ושל עצמו.
-- רץ בסוף הפעולה: אם היא כבר שלחה לו התראה מפורטת, לא נשלחת עוד אחת.
create function app.boss_notice() returns trigger language plpgsql security definer set search_path = app, pg_temp as $$
declare boss uuid := app.manager(); r app.records;
begin
  if boss is null or new.actor_id = boss or exists (select 1 from app.profiles where id = new.actor_id and owner)
    or exists (select 1 from app.notices where profile_id = boss and created_at = now()) then return null; end if;
  if new.entity in ('task','doc','textile','report','meeting','inventory','move','file','routine') then select * into r from app.records where id::text = new.entity_id; end if;
  insert into app.notices (key, profile_id, title, body, url) values ('act:' || new.id, boss,
    left(new.actor_name || ': ' || case new.action when 'login' then 'כניסה לאפליקציה' when 'face_on' then 'הפעלת זיהוי במכשיר' when 'face_off' then 'ביטול זיהוי במכשיר' when 'code_set' then 'בחירת קוד כניסה' when 'code_reset' then 'איפוס קוד כניסה' else
      case new.action when 'create' then 'הוספה' when 'update' then 'עדכון' when 'delete' then 'מחיקה' when 'restore' then 'שחזור' when 'approve' then 'אישור' when 'disable' then 'השבתה' when 'enable' then 'הפעלה מחדש' when 'disconnect' then 'ניתוק מכשירים' when 'invite' then 'קישור אישי' else 'פעולה' end
      || ', ' || case new.entity when 'task' then 'משימה' when 'doc' then 'תיעוד' when 'textile' then 'תיעוד טקסטיל' when 'report' then 'דוח' when 'meeting' then 'פגישה' when 'inventory' then 'פריט מלאי' when 'move' then 'תנועת מלאי' when 'file' then 'מסמך' when 'routine' then 'פעולה חוזרת'
        when 'profiles' then 'משתמש' when 'teams' then 'צוות' when 'folders' then 'תיקייה' when 'settings' then 'הגדרות' when 'musters' then 'מסדר' when 'cleanings' then 'מסדר ניקיון' when 'signouts' then 'חתימה על ציוד' when 'events' then 'לו״ז אישי' when 'releases' then 'תאריכים אישיים'
        when 'requests' then 'בקשה' when 'clearances' then 'סיווג' when 'plans' then 'תוכניות 2027' else 'פריט' end end, 200),
    -- ההתראה מוצגת גם במסך נעול, לכן בלי שמות של פריטים רגישים
    left(case when new.entity in ('plans','clearances','settings') then '' when r.sensitive then 'פריט רגיש. ' when new.action in ('login','face_on','face_off','code_set') then '' else coalesce(nullif(new.label,'') || '. ', '') end
      || to_char(new.at at time zone 'Asia/Jerusalem', 'DD.MM.YYYY HH24:MI'), 300),
    case when r.id is not null and r.deleted_at is null then 'r/' || r.id when new.entity = 'plans' then 'plans' else 'audit' end) on conflict do nothing;
  return null;
end $$;
revoke all on function app.boss_notice() from public, anon, authenticated;
create constraint trigger boss_notice after insert on app.audit_log deferrable initially deferred for each row when (new.actor_id is not null) execute function app.boss_notice();

-- דוחות וחתימות על ציוד שהבעלים עשה לא נשלחים למנהל המחלקה. בקשות והודעות שמחכות לתשובה כן.
create function app.skip_owner_notice() returns trigger language plpgsql security definer set search_path = app, pg_temp as $$
begin
  if new.profile_id = app.manager() and exists (select 1 from app.profiles where auth_user_id = auth.uid() and owner) then return null; end if;
  return new;
end $$;
revoke all on function app.skip_owner_notice() from public, anon, authenticated;
create trigger skip_owner before insert on app.notices for each row when (new.key like 'report:%' or new.key like 'signout:%') execute function app.skip_owner_notice();
