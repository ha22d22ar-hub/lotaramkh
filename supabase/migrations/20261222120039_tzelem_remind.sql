-- כל יום ב-18:00 תזכורת למי שממלא ספירת צל״ם. מי שכבר הגיש היום לא מקבל.
create function app.tick_tzelem(p_now timestamp) returns void language sql security definer set search_path = app, pg_temp as $$
  insert into app.notices (key, profile_id, title, body, url)
  select 'tzelem:' || p_now::date || ':' || x.id, x.id, 'למלא דוח צל״ם', 'תזכורת יומית: צריך למלא את ספירת הצל״ם של היום.', 'tzelem'
  from app.profiles x where x.active and x.role <> 'manager' and app.in_setting(x, 'tzelem_people') and p_now::time >= '18:00'
    and not exists (select 1 from app.records r where r.kind = 'report' and r.deleted_at is null and r.created_by = x.id and r.on_date = p_now::date and r.data->>'report_type' = 'tzelem')
  on conflict do nothing $$;
select app.extend('app.tick(timestamp)', 'perform app.tick_routines(p_now);', 'perform app.tick_tzelem(p_now); ');
revoke all on function app.tick_tzelem(timestamp) from public, anon, authenticated;
