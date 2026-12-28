-- שחרור ויום הולדת עברו לכרטיס האישי, וההתראה פותחת אותו ישר
CREATE OR REPLACE FUNCTION app.tick_dates(p_now timestamp without time zone)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'app', 'pg_temp'
AS $function$
  insert into app.notices (key, profile_id, title, body, url)
  select e.k || ':' || x.id || ':' || e.d, app.manager(), e.t || x.full_name,
    app.he_date(e.d) || case e.d - p_now::date when 0 then ', היום' when 1 then ', מחר' else ', בעוד ' || (e.d - p_now::date) || ' ימים' end, 'people/' || x.id
  from app.profiles x join app.releases r on r.profile_id = x.id
    cross join lateral (select 'release' k, r.day d, 'שחרור: ' t
      union all select 'bday', (r.birthday + make_interval(years => y))::date, 'יום הולדת: ' from generate_series(extract(year from p_now)::int - extract(year from r.birthday)::int, extract(year from p_now)::int - extract(year from r.birthday)::int + 1) y) e
  where x.active and p_now::time >= '08:00' and e.d between p_now::date and p_now::date + 7 and app.manager() is not null and x.id <> app.manager()
  on conflict do nothing $function$;
