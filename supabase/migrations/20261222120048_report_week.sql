-- כל יום חמישי ב-20:00 מנהל המחלקה מקבל סיכום של הדוחות שהוגשו מיום ראשון, וגם מה לא הוגש.
create function app.tick_report_week(p_now timestamp) returns void language sql security definer set search_path = app, pg_temp as $$
  with k(t, name, n) as (values ('infra','סיור בתשתיות אימון',1), ('tzelem','ספירת צל״ם',2), ('stock','ספירת מלאי בינוי מבצעי',3), ('security','ניהול אבטחה',4)),
  c as (select k.name, k.n, (select count(*) from app.records r where r.kind = 'report' and r.deleted_at is null and r.data->>'report_type' = k.t and r.on_date between p_now::date - 4 and p_now::date) q from k)
  insert into app.notices (key, profile_id, title, body, url)
  select 'repweek:' || p_now::date, app.manager(), 'סיכום הדוחות השבועי',
    (select concat_ws('. ', 'הוגשו השבוע ' || sum(q) || ' דוחות', string_agg(name || ': ' || q, ', ' order by n) filter (where q > 0), 'לא הוגשו: ' || string_agg(name, ', ' order by n) filter (where q = 0)) from c),
    'report-week?d=' || p_now::date
  where extract(dow from p_now) = 4 and p_now::time >= '20:00' and app.manager() is not null
  on conflict do nothing $$;
select app.extend('app.tick(timestamp)', 'perform app.tick_routines(p_now);', 'perform app.tick_report_week(p_now); ');
revoke all on function app.tick_report_week(timestamp) from public, anon, authenticated;
