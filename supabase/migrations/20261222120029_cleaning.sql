-- מסדר ניקיון יומי, קטן או גדול. מי שנבחר מסמן שנעשה, ואם לא סומן עד השעה שנקבעה נשלחת התראה למנהל. וגם לו״ז שבועי קבוע.
-- הפרקים, האנשים והלו״ז עצמו נשמרים רק במסד, לא בקוד.
insert into app.settings (key, value) values
  ('cleaning', '{"small":[],"big":[],"days":{},"girls":[],"boys":[],"by":[],"report_to":null,"from":null}'),
  ('week_plan', '{}') on conflict (key) do nothing;

create table app.cleanings (
  day date primary key,
  kind text not null check (kind in ('small','big')),
  items jsonb not null,
  note text not null default '',
  by_id uuid not null references app.profiles,
  done_at timestamptz not null default now()
);
create index on app.cleanings (by_id);
alter table app.cleanings enable row level security;
create trigger no_delete before delete on app.cleanings for each row execute function app.forbid();

create function app.cleaning_ok(v jsonb) returns boolean language sql immutable set search_path = app, pg_temp as $$
  select coalesce(length(v::text) < 30000 and jsonb_typeof(v->'days') = 'object'
    and (select bool_and(jsonb_typeof(v->k) = 'array') from unnest(array['small','big','girls','boys','by']) k)
    and not exists (select 1 from unnest(array['small','big']) k, jsonb_array_elements(case when jsonb_typeof(v->k) = 'array' then v->k else '[]' end) e where jsonb_typeof(e) <> 'string' or length(btrim(e #>> '{}')) not between 1 and 200)
    and not exists (select 1 from unnest(array['girls','boys','by']) k, jsonb_array_elements(case when jsonb_typeof(v->k) = 'array' then v->k else '[]' end) e where (e #>> '{}') !~ '^[0-9a-f-]{36}$')
    and coalesce(v->>'report_to','') ~ '^([0-9a-f-]{36})?$' and coalesce(v->>'from','') ~ '^(\d{4}-\d{2}-\d{2})?$'
    and not exists (select 1 from jsonb_each(case when jsonb_typeof(v->'days') = 'object' then v->'days' else '{}' end) d
      where d.key !~ '^[0-6]$' or coalesce(d.value->>'kind','') not in ('small','big') or coalesce(d.value->>'who','') not in ('girls','boys','all') or length(coalesce(d.value->>'place','')) > 80
        or coalesce(d.value->>'remind','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or coalesce(d.value->>'due','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
        or d.value->>'due' > '23:45' or d.value->>'remind' >= d.value->>'due'
        or jsonb_array_length(case when jsonb_typeof(v->(d.value->>'kind')) = 'array' then v->(d.value->>'kind') else '[]' end) = 0), false) $$;
select app.extend('public.save_setting(text,int,jsonb)', '  update app.settings set value', '  if p_key = ''cleaning'' and not app.cleaning_ok(p_value) then perform app.fail(''INVALID'',''אחד השדות לא תקין. לכל יום צריך תזכורת לפני שעת הסיום, סיום עד 23:45, ורשימת פרקים שלא ריקה.''); end if;
  if p_key = ''week_plan'' and (jsonb_typeof(p_value) is distinct from ''object'' or length(p_value::text) > 30000) then perform app.fail(''INVALID'',''הלו״ז לא תקין או ארוך מדי.''); end if;
');

-- ההגדרה של יום מסוים, או null אם אין בו מסדר
create function app.cleaning_day(p_day date) returns jsonb language sql stable security definer set search_path = app, pg_temp as $$
  select value->'days'->(extract(dow from p_day)::int::text) from app.settings where key = 'cleaning' and p_day >= coalesce(nullif(value->>'from','')::date, p_day) $$;
create function app.cleaning_by(p app.profiles) returns boolean language sql stable security definer set search_path = app, pg_temp as $$
  select p.owner or exists (select 1 from app.settings where key = 'cleaning' and value->'by' ? p.id::text) $$;

create function app.cleaning_today(p app.profiles) returns jsonb language sql stable security definer set search_path = app, pg_temp as $$
  select case when p.role <> 'reservist' and app.cleaning_day(app.today()) is not null then jsonb_build_object('day', app.today(), 'mark', app.cleaning_by(p),
    'done', (select jsonb_build_object('items', c.items, 'note', c.note, 'by', b.full_name, 'at', c.done_at) from app.cleanings c join app.profiles b on b.id = c.by_id where c.day = app.today())) end $$;
select app.extend('public.sync_pull(bigint,text)', '''inbox'', app.inbox(p)', '''cleaning'', app.cleaning_today(p), ');

create function public.list_cleanings() returns jsonb language plpgsql stable security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me();
begin
  if p.role = 'reservist' then perform app.fail('DENIED','המסך פתוח לאנשי המחלקה בלבד.'); end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('day', d::date, 'kind', coalesce(c.kind, app.cleaning_day(d::date)->>'kind'), 'done', c.day is not null, 'by', b.full_name, 'at', c.done_at, 'note', c.note,
      'missed', (select coalesce(jsonb_agg(e->>'t'), '[]') from jsonb_array_elements(c.items) e where not (e->>'ok')::boolean)) order by d desc), '[]')
    from generate_series(app.today() - 30, app.today() - 1, interval '1 day') d left join app.cleanings c on c.day = d::date left join app.profiles b on b.id = c.by_id
    where c.day is not null or (app.cleaning_day(d::date) is not null and (select nullif(value->>'from','') is not null from app.settings where key = 'cleaning')));
end $$;

-- p_seen: מועד הסימון שהיה על המסך, כדי ששני מסמנים לא ידרסו זה את זה בלי לדעת
create function public.mark_cleaning(p_day date, p_seen timestamptz, p_done text[], p_note text) returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); d jsonb; o app.cleanings; its jsonb; miss text; boss uuid; k text; label text;
begin
  if not app.cleaning_by(p) then perform app.fail('DENIED','רק מי שאחראי על המסדר מסמן שהוא נעשה.'); end if;
  if p_day is distinct from app.today() then perform app.fail('INVALID','אפשר לסמן רק את המסדר של היום.'); end if;
  d := app.cleaning_day(p_day); if d is null then perform app.fail('INVALID','אין היום מסדר.'); end if;
  k := d->>'kind'; label := case k when 'big' then 'מסדר גדול ' else 'מסדר קטן ' end || app.he_date(p_day);
  perform pg_advisory_xact_lock(hashtext('app.cleanings'));
  select * into o from app.cleanings where day = p_day;
  if o.done_at is distinct from p_seen then perform app.fail('CONFLICT','המסדר כבר סומן על ידי מישהו אחר. בדוק מה נרשם.'); end if;
  select jsonb_agg(jsonb_build_object('t', t, 'ok', t = any(coalesce(p_done,'{}'))) order by i), string_agg(t, ', ' order by i) filter (where not t = any(coalesce(p_done,'{}')))
    into its, miss from app.settings, jsonb_array_elements_text(value->k) with ordinality x(t, i) where key = 'cleaning';
  if not exists (select 1 from jsonb_array_elements(its) e where (e->>'ok')::boolean) then perform app.fail('INVALID','סמן קודם מה נעשה.'); end if;
  insert into app.cleanings (day, kind, items, note, by_id) values (p_day, k, its, left(btrim(coalesce(p_note,'')), 500), p.id)
    on conflict (day) do update set kind = excluded.kind, items = excluded.items, note = excluded.note, by_id = excluded.by_id, done_at = clock_timestamp();
  perform app.write_audit(case when o.day is null then 'create' else 'update' end, 'cleanings', p_day::text, label,
    case when o.day is not null then jsonb_build_object('clean_missed', (select coalesce(jsonb_agg(e->>'t'), '[]') from jsonb_array_elements(o.items) e where not (e->>'ok')::boolean), 'note', o.note) end,
    jsonb_build_object('clean_missed', (select coalesce(jsonb_agg(e->>'t'), '[]') from jsonb_array_elements(its) e where not (e->>'ok')::boolean), 'note', left(btrim(coalesce(p_note,'')), 500)));
  if miss is not null then
    select coalesce((select x.id from app.profiles x where x.active and x.id::text = value->>'report_to'), app.manager()) into boss from app.settings where key = 'cleaning';
    insert into app.notices (key, profile_id, title, body, url) select 'cleanpart:' || p_day || ':' || md5(miss), boss, 'המסדר נעשה, אבל לא הכול', left('לא סומן: ' || miss, 300), 'musters' where boss <> p.id on conflict do nothing;
  end if;
end $$;

create function app.tick_cleaning(p_now timestamp) returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare c jsonb; d jsonb := app.cleaning_day(p_now::date); t text; info text; boss uuid;
begin
  if d is null or exists (select 1 from app.cleanings where day = p_now::date) then return; end if;
  select value into c from app.settings where key = 'cleaning';
  t := case d->>'kind' when 'big' then 'מסדר גדול' else 'מסדר קטן' end;
  info := concat_ws(', ', case d->>'who' when 'girls' then 'בנות' when 'boys' then 'בנים' else 'כולם' end, nullif(d->>'place',''));
  if p_now::time >= (d->>'remind')::time and p_now::time < (d->>'due')::time then
    insert into app.notices (key, profile_id, title, body, url)
    select 'clean:' || p_now::date || ':' || x.id, x.id, 'היום ' || t, info || '. ' || case when c->'by' ? x.id::text then 'צריך לסמן שנעשה עד ' || (d->>'due') else 'לסיים עד ' || (d->>'due') end, 'musters'
    from app.profiles x where x.active and (c->'by' ? x.id::text or case when d->>'who' = 'all' then x.role in ('soldier','team_lead') else (c->(d->>'who')) ? x.id::text end) on conflict do nothing;
  elsif p_now::time >= (d->>'due')::time then
    select coalesce((select x.id from app.profiles x where x.active and x.id::text = c->>'report_to'), app.manager()) into boss;
    insert into app.notices (key, profile_id, title, body, url)
    select 'cleanmiss:' || p_now::date, boss, 'לא נעשה מסדר', t || ' (' || info || ') לא סומן עד ' || (d->>'due') || coalesce('. אחראי: ' || (select string_agg(full_name, ', ' order by full_name) from app.profiles where active and c->'by' ? id::text), ''), 'musters'
    where boss is not null on conflict do nothing;
  end if;
end $$;
select app.extend('app.tick(timestamp)', 'perform app.tick_routines(p_now);', 'perform app.tick_cleaning(p_now); ');

revoke all on function app.cleaning_ok(jsonb), app.cleaning_day(date), app.cleaning_by(app.profiles), app.cleaning_today(app.profiles), app.tick_cleaning(timestamp), public.list_cleanings(), public.mark_cleaning(date,timestamptz,text[],text) from public, anon, authenticated;
grant execute on function public.list_cleanings(), public.mark_cleaning(date,timestamptz,text[],text) to authenticated;
