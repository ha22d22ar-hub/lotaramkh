-- מי מגיש את דוח האבטחה בכל יום ועד מתי. תזכורת 3 שעות וחצי שעה לפני, והתראה לכל המנהלים אם עבר הזמן.
insert into app.settings (key, value) values ('security_duty', '{"by":[],"due":"12:00"}') on conflict (key) do nothing;
select app.extend('public.save_setting(text,int,jsonb)', '  if p_key = ''clearance_people'' then', '  if p_key = ''security_duty'' and not coalesce(jsonb_typeof(p_value->''by'') = ''array'' and length(p_value::text) < 10000 and p_value->>''due'' ~ ''^([01][0-9]|2[0-3]):[0-5][0-9]$'' and p_value->>''due'' between ''06:00'' and ''21:45'', false) then
    perform app.fail(''INVALID'',''בחר מי מגיש, ושעה בין 06:00 ל-21:45.''); end if;
');
create function app.tick_security(p_now timestamp) returns void language sql security definer set search_path = app, pg_temp as $$
  with c as (select value v, (value->>'due')::time due from app.settings where key = 'security_duty'),
    x as (select p.id, p.full_name from app.profiles p, c where p.active and coalesce(p.access_until >= p_now::date, true) and c.v->'by' ? p.id::text),
    s as (select case when p_now::time >= due then 'late' when p_now::time >= due - interval '30 minutes' then 'soon' when p_now::time >= due - interval '3 hours' then 'go' end s, to_char(due, 'HH24:MI') due from c)
  insert into app.notices (key, profile_id, title, body, url)
  select 'security:' || s.s || ':' || p_now::date || ':' || n.id, n.id, n.title, n.body, n.url
  from s, lateral (
    select x.id, case s.s when 'late' then 'דוח אבטחה עוד לא הוגש' else 'להגיש דוח אבטחה' end title, case s.s when 'late' then 'היה צריך להגיש עד ' || s.due else 'להגיש היום עד ' || s.due end body, 'new/report?type=security' url from x
    union all
    select b.id, 'דוח אבטחה לא הוגש עד ' || s.due, 'אחראי: ' || (select string_agg(full_name, ', ' order by full_name) from x), 'routines' from app.profiles b
      where s.s = 'late' and b.role = 'manager' and b.active and coalesce(b.access_until >= p_now::date, true) and exists (select 1 from x) and b.id not in (select id from x)) n
  where s.s is not null and n.id is not null
    and not exists (select 1 from app.records r where r.kind = 'report' and r.deleted_at is null and r.on_date = p_now::date and r.data->>'report_type' = 'security')
  on conflict do nothing $$;
revoke all on function app.tick_security(timestamp) from public, anon, authenticated;
-- הדוח היומי: מי אחראי, ואם הוגש אחרי השעה
do $do$ declare s text; x text[]; f regprocedure; begin
  foreach x slice 1 in array array[
    ['app.tick(timestamp)', 'perform app.tick_day(p_now);', 'perform app.tick_security(p_now); perform app.tick_day(p_now);'],
    ['app.day_items(date)', 'case when k.t = ''tzelem'' then (select string_agg(full_name, '', '' order by full_name) from profiles p where p.active and in_setting(p, ''tzelem_people'')) end',
      '(select string_agg(full_name, '', '' order by full_name) from profiles p where p.active and case k.t when ''tzelem'' then in_setting(p, ''tzelem_people'') else exists (select 1 from settings where key = ''security_duty'' and value->''by'' ? p.id::text) end)'],
    ['app.day_items(date)', E'      null, r.at, coalesce(''r/''', E'      case when k.t = ''security'' then (select ''הוגש אחרי '' || (value->>''due'') from settings where key = ''security_duty'' and r.at > (d + (value->>''due'')::time) at time zone ''Asia/Jerusalem'') end, r.at, coalesce(''r/'''],
    ['app.day_items(date)', 'max(r.created_at) at', 'min(r.created_at) at']
  ] loop
    f := x[1]::regprocedure; s := pg_get_functiondef(f);
    if array_length(string_to_array(s, x[2]), 1) <> 2 then raise exception 'לא נמצא פעם אחת: %', x[2]; end if;
    execute replace(s, x[2], x[3]);
  end loop;
end $do$;
