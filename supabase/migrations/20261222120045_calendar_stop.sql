-- ביטול הסנכרון ל-Google Calendar: החיבור לא מוצע יותר לאף אחד, ומי שכבר חובר מנותק —
-- היומן "המחלקה" יימחק מ-Google וההרשאה תבוטל בסבב הקרוב של התזמון. אפשר להחזיר בעתיד בלי להגדיר מחדש את Google.
insert into app.private (key, value) values ('calendar_stopped', 'true') on conflict (key) do update set value = 'true';
-- ניתוק מי שחובר: התזמון (שעדיין קורא את הסודות) ימחק את היומן ב-Google ויבטל את ההרשאה
update app.calendar_links set state = 'drop', tries = 0, retry_at = null, changed_at = now() where state = 'on';
-- כל עוד הדגל קיים, החיבור כבוי לכולם — גם אם הסודות של Google עדיין מוגדרים
create or replace function app.calendar_ready() returns boolean language sql stable security definer set search_path = app, pg_temp as
$$ select exists (select 1 from app.private where key = 'calendar_ready' and value = 'true')
   and not exists (select 1 from app.private where key = 'calendar_stopped' and value = 'true') $$;
