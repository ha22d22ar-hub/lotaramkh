-- מורץ פעם אחת ב-Supabase בלבד, אחרי פריסת הפונקציה jobs. לא חלק מהמיגרציות כי pg_cron לא קיים בפיתוח המקומי.
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.schedule('jobs', '*/5 * * * *', $$
  select net.http_post(url := 'https://zqchxqsztiosqbxdjfqe.supabase.co/functions/v1/jobs',
    headers := jsonb_build_object('content-type', 'application/json', 'x-cron-key', (select value from app.private where key = 'cron_key')),
    body := '{}'::jsonb, timeout_milliseconds := 60000) $$);
-- הפעימות עצמן לא נשמרות לאורך זמן
select cron.schedule('jobs-clean', '17 3 * * *', $$ delete from cron.job_run_details where end_time < now() - interval '3 days' $$);

-- משימה חדשה או שינוי מועד נשלחים מיד, בלי לחכות לפעימה הבאה. auth.uid() ריק בפעימה עצמה, ולכן אין לולאה.
create or replace function app.kick() returns trigger language plpgsql security definer set search_path = app, pg_temp as $$
begin
  if auth.uid() is not null and exists (select 1 from fresh) then
    perform net.http_post(url := 'https://zqchxqsztiosqbxdjfqe.supabase.co/functions/v1/jobs',
      headers := jsonb_build_object('content-type', 'application/json', 'x-cron-key', (select value from app.private where key = 'cron_key')),
      body := '{}'::jsonb, timeout_milliseconds := 60000);
  end if;
  return null;
end $$;
revoke all on function app.kick() from public, anon, authenticated;
create or replace trigger kick after insert on app.notices referencing new table as fresh for each statement execute function app.kick();
