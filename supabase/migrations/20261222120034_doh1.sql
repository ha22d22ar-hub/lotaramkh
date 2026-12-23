-- כל שבת ב-19:30 תזכורת לכל המשתמשים למלא דוח 1.
create function app.tick_doh1(p_now timestamp) returns void language sql security definer set search_path = app, pg_temp as $$
  insert into app.notices (key, profile_id, title, body, url)
  select 'doh1:' || p_now::date || ':' || x.id, x.id, 'למלא דוח 1', 'תזכורת שבועית: צריך למלא עכשיו דוח 1.', ''
  from app.profiles x where x.active and coalesce(x.access_until >= p_now::date, true) and extract(dow from p_now) = 6 and p_now::time >= '19:30'
  on conflict do nothing $$;
select app.extend('app.tick(timestamp)', 'perform app.tick_routines(p_now);', 'perform app.tick_doh1(p_now); ');
revoke all on function app.tick_doh1(timestamp) from public, anon, authenticated;
