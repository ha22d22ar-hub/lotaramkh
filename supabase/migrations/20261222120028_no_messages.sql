-- הודעות לחיילים הוסרו מהאפליקציה: אי אפשר לשלוח או לפתוח אותן, ומה שחיכה לאישור לא קופץ יותר.
-- ההודעות שכבר נשלחו נשארות שמורות. ack_message נשאר פתוח כדי שאישור שחיכה במכשיר לא יתקע את הסנכרון.
create or replace function app.popups(p app.profiles) returns jsonb language sql stable security definer set search_path = app, pg_temp as $$ select '[]'::jsonb $$;
revoke execute on function public.send_message(uuid,text,boolean,uuid[],uuid[]), public.remind_message(uuid), public.end_message(uuid), public.list_messages(timestamptz) from authenticated;
