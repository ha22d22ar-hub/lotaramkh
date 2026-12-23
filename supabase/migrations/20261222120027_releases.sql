-- תאריכי שחרור. נשמרים בנפרד מהפרופיל, ורק מנהלים רואים וממלאים אותם.
create table app.releases (
  profile_id uuid primary key references app.profiles,
  day date check (day between '2020-01-01' and '2099-12-31'),
  updated_at timestamptz not null default now()
);
alter table app.releases enable row level security;
create trigger no_delete before delete on app.releases for each row execute function app.forbid();

create function public.list_releases() returns jsonb language plpgsql stable security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me();
begin
  if p.role <> 'manager' then perform app.fail('DENIED','המסך פתוח למנהלים בלבד.'); end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.full_name, 'team', t.name, 'day', r.day) order by t.name nulls last, x.full_name), '[]')
    from app.profiles x left join app.teams t on t.id = x.team_id left join app.releases r on r.profile_id = x.id where x.active);
end $$;

-- p_rows: [{id, day, was}]. was: התאריך שהיה על המסך, כדי ששני מנהלים לא ידרסו זה את זה בלי לדעת
create function public.save_releases(p_rows jsonb) returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); r jsonb; x app.profiles; o date; n date; w date;
begin
  if p.role <> 'manager' then perform app.fail('DENIED','רק מנהל יכול למלא תאריכי שחרור.'); end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 500 then perform app.fail('INVALID','הנתונים לא תקינים.'); end if;
  perform pg_advisory_xact_lock(hashtext('app.releases'));
  for r in select value from jsonb_array_elements(p_rows) loop
    begin n := nullif(r->>'day','')::date; w := nullif(r->>'was','')::date; select * into x from app.profiles where id = (r->>'id')::uuid and active;
    exception when data_exception then perform app.fail('INVALID','אחד התאריכים לא תקין.'); end;
    if x.id is null then perform app.fail('INVALID','אחד האנשים כבר לא פעיל. פתח את המסך שוב.'); end if;
    if n not between '2020-01-01' and '2099-12-31' then perform app.fail('INVALID','התאריך של ' || x.full_name || ' לא תקין.'); end if;
    o := (select day from app.releases where profile_id = x.id);
    continue when o is not distinct from n;
    if o is distinct from w then perform app.fail('CONFLICT','מישהו אחר שינה בינתיים את התאריך של ' || x.full_name || '. פתח את המסך שוב.'); end if;
    insert into app.releases (profile_id, day) values (x.id, n) on conflict (profile_id) do update set day = excluded.day, updated_at = now();
    perform app.write_audit(case when o is null then 'create' else 'update' end, 'releases', x.id::text, x.full_name, case when o is not null then jsonb_build_object('release_day', o) end, jsonb_build_object('release_day', n));
  end loop;
end $$;

revoke all on function public.list_releases(), public.save_releases(jsonb) from public, anon, authenticated;
grant execute on function public.list_releases(), public.save_releases(jsonb) to authenticated;
