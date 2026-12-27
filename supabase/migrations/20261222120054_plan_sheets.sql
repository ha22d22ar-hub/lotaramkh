-- תוכנית העבודה נשמרת במבנה של קובץ האקסל: גיליון, פרק, שורה ועמודות. התוכן עצמו רק במסד.
create table app.plan_rows (
  id uuid primary key default gen_random_uuid(),
  year int not null check (year between 2020 and 2099),
  sheet text not null check (sheet in ('projects','tasks','routines','metrics','people','demos')),
  section text not null default '',
  pos int not null,
  n int not null, -- המספור שבאקסל
  title text not null check (length(title) between 1 and 300),
  cells jsonb not null default '{}',
  version int not null default 1,
  updated_at timestamptz not null default now(),
  unique (year, sheet, pos)
);
alter table app.plan_rows enable row level security;
create trigger no_delete before delete on app.plan_rows for each row execute function app.forbid();

-- העמודות שממלאים (הצהובות באקסל). שאר העמודות קבועות.
create function app.plan_keys(p_sheet text) returns text[] language sql immutable set search_path = app, pg_temp as $$
  select case p_sheet when 'projects' then array['lead','step','due','days_plan','days_done','status','need']
    when 'tasks' then array['commander','lead','tp','goal','due','status','need'] when 'routines' then array['owner','last','note']
    when 'metrics' then array['m1','m2','m3','m4','m5','m6','m7','m8','m9','m10','m11','m12']
    when 'people' then array['clear_until','license_until','coi','coi_at'] when 'demos' then array['topic','status'] else '{}' end $$;

create function public.list_plan_rows(p_year int) returns jsonb language plpgsql stable security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me();
begin
  if not app.sees_plans(p) then perform app.fail('DENIED','אין לך הרשאה לתוכניות.'); end if;
  return (select coalesce(jsonb_agg(to_jsonb(x) - 'updated_at' - 'year' - 'pos' order by x.sheet, x.pos), '[]') from app.plan_rows x where x.year = p_year);
end $$;

create function public.save_plan_row(p_id uuid, p_base int, p_cells jsonb) returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); x app.plan_rows; k text; v text; c jsonb; a jsonb := '{}'; b jsonb := '{}';
begin
  if not app.sees_plans(p) then perform app.fail('DENIED','אין לך הרשאה לתוכניות.'); end if;
  select * into x from app.plan_rows where id = p_id for update;
  if x.id is null then perform app.fail('GONE','השורה לא נמצאה.'); end if;
  if x.version is distinct from p_base then perform app.fail('CONFLICT','מישהו עדכן את השורה בינתיים. הרשימה עודכנה, בדוק ונסה שוב.'); end if;
  c := x.cells;
  for k, v in select * from jsonb_each_text(p_cells) loop
    v := btrim(coalesce(v, ''));
    if not k = any(app.plan_keys(x.sheet)) then perform app.fail('INVALID','אי אפשר לשנות את העמודה הזאת.'); end if;
    if length(v) > 1000 then perform app.fail('INVALID','הטקסט ארוך מדי, עד 1,000 תווים.'); end if;
    if v <> '' then
      if k in ('due','last','clear_until','license_until','coi_at') then
        begin if v !~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}$' then raise exception 'x'; end if; perform v::date; exception when others then perform app.fail('INVALID','התאריך לא תקין.'); end;
      elsif k in ('days_plan','days_done') and v !~ '^[0-9]{1,4}$' then perform app.fail('INVALID','מספר הימים לא תקין.');
      elsif k = 'status' and x.sheet in ('projects','tasks') and v not in ('טרם התחיל','ירוק','צהוב','אדום','הושלם','מוקפא') then perform app.fail('INVALID','בחר סטטוס.');
      elsif k = 'coi' and v not in ('נחתם','לא נחתם','בטיפול') then perform app.fail('INVALID','בחר מצב הצהרה.');
      elsif x.sheet = 'metrics' and v not in ('הוגש','לא הוגש') and v !~ '^-?[0-9]{1,9}([.][0-9]{1,2})?$' then perform app.fail('INVALID','כתוב מספר בלבד.');
      end if;
    end if;
    if coalesce(c->>k, '') <> v then
      -- פרטי המוביל לא נכנסים ליומן
      a := a || jsonb_build_object('plan_' || k, case when k = 'tp' then 'לפני השינוי' else coalesce(c->>k, '') end); b := b || jsonb_build_object('plan_' || k, case when k = 'tp' then 'עודכן' else v end);
      c := c || jsonb_build_object(k, v);
    end if;
  end loop;
  if b = '{}' then return; end if;
  update app.plan_rows set cells = c, version = version + 1, updated_at = now() where id = p_id;
  perform app.write_audit('update', 'plans', p_id::text, x.title, a, b);
end $$;
revoke all on function app.plan_keys(text), public.list_plan_rows(int), public.save_plan_row(uuid,int,jsonb) from public, anon, authenticated;
grant execute on function public.list_plan_rows(int), public.save_plan_row(uuid,int,jsonb) to authenticated;
