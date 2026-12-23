-- כניסה ראשונה של חיילים ומפקדי צוותים עם השם בלבד, בלי קישור. מנהלים, סגנים ומילואימניקים עדיין צריכים קישור אישי.
-- ותאריך שחרור ויום הולדת שכל אחד ממלא בכניסה, עם תזכורת למנהל המחלקה שבוע לפני.
select app.extend('public.name_target(text,text,text,text,text)', '    return jsonb_build_object(''error'', ''בכניסה הראשונה', '    if t.role in (''soldier'',''team_lead'') then return jsonb_build_object(''id'', t.id, ''phone'', t.phone, ''email'', t.email, ''auth_user_id'', t.auth_user_id); end if;
');
-- כשנבחר קוד המנהלים יודעים מי נכנס, כדי שכניסה בשם של מישהו אחר תתגלה מיד
select app.extend('public.set_login_code(text)', '  perform app.write_audit(''code_set''', '  insert into app.notices (key, profile_id, title, body, url)
    select ''first:'' || p.id || '':'' || extract(epoch from clock_timestamp()), x.id, ''כניסה ראשונה: '' || p.full_name, ''נבחר קוד אישי. אם הכניסה לא מוכרת, אפס את הקוד במסך של המשתמש.'', ''users/'' || p.id
    from app.profiles x where x.active and (x.owner or x.id = app.manager()) and x.id <> p.id on conflict do nothing;
');

alter table app.releases add column birthday date check (birthday between '1930-01-01' and '2099-12-31');

-- מה עוד חסר. must: חובה, ask: אפשר לדלג
create function app.need_dates(p app.profiles) returns jsonb language sql stable security definer set search_path = app, pg_temp as $$
  select case when p.role <> 'reservist' and (r.birthday is null or (r.day is null and p.role in ('soldier','team_lead')))
    then jsonb_build_object('birthday', r.birthday is null, 'release', case when r.day is not null then null when p.role in ('soldier','team_lead') then 'must' else 'ask' end) end
  from (select 1) o left join app.releases r on r.profile_id = p.id $$;
select app.extend('public.sync_pull(bigint,text)', '''needs_code'', app.needs_code(p)', '''need_dates'', app.need_dates(p), ');

create function app.check_birthday(d date, who text) returns void language plpgsql stable set search_path = app, pg_temp as $$
begin
  if d not between '1930-01-01' and (app.today() - interval '15 years')::date then perform app.fail('INVALID', 'יום ההולדת' || who || ' לא תקין. צריך תאריך לידה מלא, כולל שנה.'); end if;
end $$;

-- כל אחד ממלא רק מה שחסר לו. תיקון אחר כך רק אצל מנהל.
create function public.save_my_dates(p_birthday date, p_release date) returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); o app.releases; b date; d date;
begin
  if p.role = 'reservist' then perform app.fail('DENIED','אין צורך למלא תאריכים.'); end if;
  perform pg_advisory_xact_lock(hashtext('app.releases'));
  select * into o from app.releases where profile_id = p.id;
  b := coalesce(o.birthday, p_birthday); d := coalesce(o.day, p_release);
  if b is null then perform app.fail('INVALID','חסר תאריך לידה.'); end if;
  if d is null and p.role in ('soldier','team_lead') then perform app.fail('INVALID','חסר תאריך שחרור.'); end if;
  if o.birthday is null then perform app.check_birthday(b, ''); end if;
  if d not between '2020-01-01' and '2099-12-31' then perform app.fail('INVALID','תאריך השחרור לא תקין.'); end if;
  if b is not distinct from o.birthday and d is not distinct from o.day then return; end if;
  insert into app.releases (profile_id, day, birthday) values (p.id, d, b) on conflict (profile_id) do update set day = excluded.day, birthday = excluded.birthday, updated_at = now();
  perform app.write_audit(case when o.profile_id is null then 'create' else 'update' end, 'releases', p.id::text, p.full_name,
    case when o.profile_id is not null then jsonb_build_object('release_day', o.day, 'birthday', o.birthday) end, jsonb_build_object('release_day', d, 'birthday', b));
end $$;

create or replace function public.list_releases() returns jsonb language plpgsql stable security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me();
begin
  if p.role <> 'manager' then perform app.fail('DENIED','המסך פתוח למנהלים בלבד.'); end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.full_name, 'team', t.name, 'day', r.day, 'birthday', r.birthday) order by t.name nulls last, x.full_name), '[]')
    from app.profiles x left join app.teams t on t.id = x.team_id left join app.releases r on r.profile_id = x.id where x.active);
end $$;

-- p_rows: [{id, day, was, bday, bwas}]. נשמר רק תאריך שנשלח. was, bwas: מה שהיה על המסך, כדי ששני מנהלים לא ידרסו זה את זה בלי לדעת
create or replace function public.save_releases(p_rows jsonb) returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); r jsonb; x app.profiles; o app.releases; n date; w date; b date; bw date;
begin
  if p.role <> 'manager' then perform app.fail('DENIED','רק מנהל יכול למלא תאריכי שחרור.'); end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 500 then perform app.fail('INVALID','הנתונים לא תקינים.'); end if;
  perform pg_advisory_xact_lock(hashtext('app.releases'));
  for r in select value from jsonb_array_elements(p_rows) loop
    begin n := nullif(r->>'day','')::date; w := nullif(r->>'was','')::date; b := nullif(r->>'bday','')::date; bw := nullif(r->>'bwas','')::date; select * into x from app.profiles where id = (r->>'id')::uuid and active;
    exception when data_exception then perform app.fail('INVALID','אחד התאריכים לא תקין.'); end;
    if x.id is null then perform app.fail('INVALID','אחד האנשים כבר לא פעיל. פתח את המסך שוב.'); end if;
    select * into o from app.releases where profile_id = x.id;
    if not r ? 'day' then n := o.day; w := o.day; end if;
    if not r ? 'bday' then b := o.birthday; bw := o.birthday; end if;
    if n not between '2020-01-01' and '2099-12-31' then perform app.fail('INVALID','התאריך של ' || x.full_name || ' לא תקין.'); end if;
    if b is distinct from o.birthday then perform app.check_birthday(b, ' של ' || x.full_name); end if;
    continue when o.day is not distinct from n and o.birthday is not distinct from b;
    if (o.day is distinct from n and o.day is distinct from w) or (o.birthday is distinct from b and o.birthday is distinct from bw) then perform app.fail('CONFLICT','מישהו אחר שינה בינתיים את התאריך של ' || x.full_name || '. פתח את המסך שוב.'); end if;
    insert into app.releases (profile_id, day, birthday) values (x.id, n, b) on conflict (profile_id) do update set day = excluded.day, birthday = excluded.birthday, updated_at = now();
    perform app.write_audit(case when o.profile_id is null then 'create' else 'update' end, 'releases', x.id::text, x.full_name,
      case when o.profile_id is not null then jsonb_build_object('release_day', o.day, 'birthday', o.birthday) end, jsonb_build_object('release_day', n, 'birthday', b));
  end loop;
end $$;

-- שבוע לפני, משמונה בבוקר. תאריך שמולא כשנשאר פחות משבוע נשלח מיד. מי שנולד ב-29.2 נחגג ב-28.2 בשנה רגילה.
create function app.tick_dates(p_now timestamp) returns void language sql security definer set search_path = app, pg_temp as $$
  insert into app.notices (key, profile_id, title, body, url)
  select e.k || ':' || x.id || ':' || e.d, app.manager(), e.t || x.full_name,
    app.he_date(e.d) || case e.d - p_now::date when 0 then ', היום' when 1 then ', מחר' else ', בעוד ' || (e.d - p_now::date) || ' ימים' end, 'releases'
  from app.profiles x join app.releases r on r.profile_id = x.id
    cross join lateral (select 'release' k, r.day d, 'שחרור: ' t
      union all select 'bday', (r.birthday + make_interval(years => y))::date, 'יום הולדת: ' from generate_series(extract(year from p_now)::int - extract(year from r.birthday)::int, extract(year from p_now)::int - extract(year from r.birthday)::int + 1) y) e
  where x.active and p_now::time >= '08:00' and e.d between p_now::date and p_now::date + 7 and app.manager() is not null and x.id <> app.manager()
  on conflict do nothing $$;
select app.extend('app.tick(timestamp)', 'perform app.tick_routines(p_now);', 'perform app.tick_dates(p_now); ');

revoke all on function app.need_dates(app.profiles), app.check_birthday(date,text), app.tick_dates(timestamp), public.save_my_dates(date,date) from public, anon, authenticated;
grant execute on function public.save_my_dates(date,date) to authenticated;
