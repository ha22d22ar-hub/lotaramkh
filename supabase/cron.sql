-- מורץ פעם אחת ב-Supabase בלבד, אחרי פריסת הפונקציה jobs. לא חלק מהמיגרציות כי pg_cron לא קיים בפיתוח המקומי.
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.schedule('jobs', '*/5 * * * *', $$
  select net.http_post(url := 'https://zqchxqsztiosqbxdjfqe.supabase.co/functions/v1/jobs',
    headers := jsonb_build_object('content-type', 'application/json', 'x-cron-key', (select value from app.private where key = 'cron_key')),
    body := '{}'::jsonb, timeout_milliseconds := 60000) $$);
-- הפעימות עצמן לא נשמרות לאורך זמן
select cron.schedule('jobs-clean', '17 3 * * *', $$ delete from cron.job_run_details where end_time < now() - interval '3 days' $$);
