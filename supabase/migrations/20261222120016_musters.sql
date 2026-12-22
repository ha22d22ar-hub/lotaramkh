-- מסדר שבועי: תזכורת לחיילים ולמפקדים, סימון מי לא הגיע, ושליחת התוצאה לאחראי.

create table app.musters (
  id uuid primary key,
  title text not null check (length(btrim(title)) between 2 and 80),
  dow int not null check (dow between 0 and 6),
  at time,
  remind time not null default '08:00',
  takers uuid[] not null check (cardinality(takers) > 0),
  report_to uuid not null references app.profiles,
  active boolean not null default true,
  version int not null default 1
);
create table app.muster_days (
  muster_id uuid not null references app.musters,
  day date not null,
  absent uuid[] not null,
  total int not null,
  note text not null default '',
  by_id uuid not null references app.profiles,
  sent_at timestamptz not null default now(),
  primary key (muster_id, day)
);
create index on app.musters (report_to);
create index on app.muster_days (by_id);
alter table app.musters enable row level security;
alter table app.muster_days enable row level security;
create trigger audit after insert or update on app.musters for each row execute function app.audit_row();
create trigger bump before update on app.musters for each row execute function app.bump_version();
create trigger no_delete before delete on app.musters for each row execute function app.forbid();
create trigger no_delete before delete on app.muster_days for each row execute function app.forbid();

create function app.muster_people() returns setof app.profiles language sql stable security definer set search_path = app, pg_temp as
$$ select * from app.profiles where active and role in ('soldier','team_lead') $$;

-- מה שמוצג היום במסך הבית
create function app.musters_today(p app.profiles) returns jsonb language sql stable security definer set search_path = app, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'title', m.title, 'at', to_char(m.at, 'HH24:MI'), 'mark', p.id = any(m.takers), 'sent', d.day is not null) order by m.at, m.title), '[]')
  from app.musters m left join app.muster_days d on d.muster_id = m.id and d.day = app.today()
  where m.active and m.dow = extract(dow from app.today()) and (p.id = any(m.takers) or p.role in ('soldier','team_lead')) $$;
select app.extend('public.sync_pull(bigint,text)', '''inbox'', app.inbox(p)', '''musters'', app.musters_today(p), ');

create function public.list_musters() returns jsonb language plpgsql stable security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me();
begin
  if p.role <> 'manager' and not exists (select 1 from app.musters where p.id = any(takers) or p.id = report_to) then perform app.fail('DENIED','המסך פתוח רק למי שמנהל את המסדר.'); end if;
  return jsonb_build_object(
    'people', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.full_name, 'team_id', x.team_id, 'team', t.name, 'away', x.avail = 'away' and coalesce(x.avail_until >= app.today(), true)) order by t.name nulls last, x.full_name), '[]') from app.muster_people() x left join app.teams t on t.id = x.team_id),
    'musters', (select coalesce(jsonb_agg(to_jsonb(m) || jsonb_build_object('at', to_char(m.at,'HH24:MI'), 'remind', to_char(m.remind,'HH24:MI'), 'mark', p.id = any(m.takers) or p.role = 'manager',
        'days', (select coalesce(jsonb_agg(jsonb_build_object('day', d.day, 'absent', d.absent, 'names', (select coalesce(jsonb_agg(x.full_name order by x.full_name), '[]') from app.profiles x where x.id = any(d.absent)), 'total', d.total, 'note', d.note, 'by', b.full_name, 'sent_at', d.sent_at) order by d.day desc), '[]')
          from (select * from app.muster_days where muster_id = m.id order by day desc limit 26) d join app.profiles b on b.id = d.by_id)) order by m.active desc, m.dow, m.title), '[]')
      from app.musters m where p.role = 'manager' or p.id = any(m.takers) or p.id = m.report_to));
end $$;

create function public.save_muster(p_id uuid, p_base int, p_title text, p_dow int, p_at text, p_remind text, p_takers uuid[], p_report_to uuid, p_active boolean) returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); m app.musters; hhmm text := '^([01][0-9]|2[0-3]):[0-5][0-9]$';
begin
  if p.role <> 'manager' then perform app.fail('DENIED','רק מנהל יכול להגדיר מסדר.'); end if;
  if length(btrim(coalesce(p_title,''))) not between 2 and 80 then perform app.fail('INVALID','חסר שם למסדר.'); end if;
  if p_dow is null or p_dow not between 0 and 6 then perform app.fail('INVALID','בחר באיזה יום המסדר.'); end if;
  if coalesce(p_remind,'') !~ hhmm or (nullif(p_at,'') is not null and p_at !~ hhmm) then perform app.fail('INVALID','השעה לא תקינה.'); end if;
  if coalesce(cardinality(p_takers),0) = 0 or exists (select 1 from unnest(p_takers) i where not exists (select 1 from app.profiles where id = i and active)) then perform app.fail('INVALID','בחר מי מסמן את הנוכחות.'); end if;
  if not exists (select 1 from app.profiles where id = p_report_to and active) then perform app.fail('INVALID','בחר למי נשלחת התוצאה.'); end if;
  select * into m from app.musters where id = p_id for update;
  if m.id is null then
    insert into app.musters (id, title, dow, at, remind, takers, report_to, active) values (p_id, btrim(p_title), p_dow, nullif(p_at,'')::time, p_remind::time, p_takers, p_report_to, coalesce(p_active, true));
  else
    if m.version <> p_base then perform app.fail('CONFLICT','מישהו אחר עדכן את המסדר בינתיים. פתח אותו שוב.'); end if;
    update app.musters set title = btrim(p_title), dow = p_dow, at = nullif(p_at,'')::time, remind = p_remind::time, takers = p_takers, report_to = p_report_to, active = coalesce(p_active, true) where id = p_id;
  end if;
end $$;

-- p_seen: מועד הדיווח שהמסמן ראה, כדי ששני מסמנים לא ידרסו זה את זה בלי לדעת
create function public.mark_muster(p_id uuid, p_day date, p_seen timestamptz, p_absent uuid[], p_note text) returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); m app.musters; o app.muster_days; who uuid[]; names text; old_names text; n int; txt text := left(btrim(coalesce(p_note,'')), 500);
begin
  select * into m from app.musters where id = p_id for update;
  if m.id is null or not (p.id = any(m.takers) or p.role = 'manager') then perform app.fail('DENIED','רק מי שנבחר לסמן נוכחות יכול לשלוח.'); end if;
  if p_day is null or p_day > app.today() or p_day < app.today() - 7 or extract(dow from p_day) <> m.dow then perform app.fail('INVALID','אפשר לסמן רק את המסדר האחרון.'); end if;
  select * into o from app.muster_days where muster_id = p_id and day = p_day;
  if o.sent_at is distinct from p_seen then perform app.fail('CONFLICT','מישהו אחר כבר שלח דיווח למסדר הזה. הרשימה עודכנה, בדוק אותה ושלח שוב אם צריך לתקן.'); end if;
  select count(*) into n from app.muster_people();
  -- מי שכבר דווח נשאר ברשימה גם אם הושבת בינתיים
  select coalesce(array_agg(x.id order by x.full_name), '{}'), string_agg(x.full_name, ', ' order by x.full_name) into who, names from app.profiles x where x.id = any(p_absent) and (x.id in (select id from app.muster_people()) or x.id = any(o.absent));
  if cardinality(who) <> (select count(distinct i) from unnest(p_absent) i) then perform app.fail('INVALID','אחד מהאנשים שסומנו לא נמצא ברשימה. רענן ונסה שוב.'); end if;
  select string_agg(full_name, ', ' order by full_name) into old_names from app.profiles where id = any(o.absent);
  insert into app.muster_days (muster_id, day, absent, total, note, by_id) values (p_id, p_day, who, n, txt, p.id)
    on conflict (muster_id, day) do update set absent = excluded.absent, total = excluded.total, note = excluded.note, by_id = excluded.by_id, sent_at = clock_timestamp();
  perform app.write_audit(case when o.day is null then 'create' else 'update' end, 'musters', p_id::text, m.title || ' ' || to_char(p_day, 'DD.MM.YY'),
    case when o.day is not null then jsonb_build_object('absent', coalesce(old_names, 'כולם הגיעו'), 'note', o.note) end, jsonb_build_object('absent', coalesce(names, 'כולם הגיעו'), 'note', txt));
  insert into app.notices (key, profile_id, title, body, url)
  select 'mustersent:' || gen_random_uuid(), m.report_to, case when o.day is null then '' else 'תיקון: ' end || m.title || case when names is null then ': כולם הגיעו' when cardinality(who) = 1 then ': אחד לא הגיע' else ': ' || cardinality(who) || ' לא הגיעו' end,
    left(concat_ws('. ', names, nullif(txt,''), 'סימן: ' || p.full_name), 300), 'musters' where m.report_to <> p.id;
end $$;

create function app.tick_musters(p_now timestamp) returns void language sql security definer set search_path = app, pg_temp as $$
  insert into app.notices (key, profile_id, title, body, url)
  select 'muster:' || m.id || ':' || p_now::date || ':' || x.id, x.id, 'היום יש ' || m.title,
    concat_ws('. ', 'בשעה ' || to_char(m.at, 'HH24:MI'), case when x.id = any(m.takers) then 'צריך לסמן מי לא הגיע' end), case when x.id = any(m.takers) then 'musters' else '' end
  from app.musters m join app.profiles x on x.active and (x.id = any(m.takers) or x.role in ('soldier','team_lead'))
  where m.active and m.dow = extract(dow from p_now) and p_now::time >= m.remind on conflict do nothing $$;
select app.extend('app.tick(timestamp)', 'perform app.tick_routines(p_now);', 'perform app.tick_musters(p_now); ');

revoke all on function app.muster_people(), app.musters_today(app.profiles), app.tick_musters(timestamp), public.list_musters(), public.save_muster(uuid,int,text,int,text,text,uuid[],uuid,boolean), public.mark_muster(uuid,date,timestamptz,uuid[],text) from public, anon, authenticated;
grant execute on function public.list_musters(), public.save_muster(uuid,int,text,int,text,text,uuid[],uuid,boolean), public.mark_muster(uuid,date,timestamptz,uuid[],text) to authenticated;
