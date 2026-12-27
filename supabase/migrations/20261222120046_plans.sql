-- תוכניות עבודה שנתיות: נושא גדול ובתוכו תתי-נושאים. רק מנהלים. התוכן עצמו נשמר רק במסד.
create table app.plans (
  id uuid primary key default gen_random_uuid(),
  year int not null check (year between 2020 and 2099),
  topic text not null check (length(topic) between 1 and 100),
  pos int not null,
  title text not null check (length(title) between 1 and 300),
  kind text not null default '',
  cluster text not null default '',
  priority text not null default '',
  goal text not null default '',
  lead text not null default '',
  step text not null default '',
  due date,
  days_plan int,
  days_done int check (days_done between 0 and 9999),
  status text not null default 'none' check (status in ('none','green','yellow','red','done')),
  note text not null default '',
  version int not null default 1,
  updated_at timestamptz not null default now(),
  unique (year, pos)
);
alter table app.plans enable row level security;
create trigger no_delete before delete on app.plans for each row execute function app.forbid();

create function public.list_plans(p_year int) returns jsonb language plpgsql stable security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me();
begin
  if p.role <> 'manager' then perform app.fail('DENIED','התוכניות פתוחות למנהלים בלבד.'); end if;
  return (select coalesce(jsonb_agg(to_jsonb(x) - 'updated_at' - 'year' order by x.pos), '[]') from app.plans x where x.year = p_year);
end $$;

create function public.save_plan(p_id uuid, p_base int, p_row jsonb) returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); x app.plans; n app.plans;
begin
  if p.role <> 'manager' then perform app.fail('DENIED','התוכניות פתוחות למנהלים בלבד.'); end if;
  select * into x from app.plans where id = p_id for update;
  if x.id is null then perform app.fail('GONE','הנושא לא נמצא.'); end if;
  if x.version is distinct from p_base then perform app.fail('CONFLICT','מישהו עדכן את הנושא בינתיים. הרשימה עודכנה, בדוק ונסה שוב.'); end if;
  if coalesce(p_row->>'status','') not in ('none','green','yellow','red','done') then perform app.fail('INVALID','בחר סטטוס.'); end if;
  if coalesce(p_row->>'due','') !~ '^$|^20[0-9]{2}-[0-9]{2}-[0-9]{2}$' then perform app.fail('INVALID','התאריך לא תקין.'); end if;
  if coalesce(p_row->>'days_done','') !~ '^[0-9]{0,4}$' then perform app.fail('INVALID','מספר הימים לא תקין.'); end if;
  begin n.due := nullif(p_row->>'due','')::date; exception when others then perform app.fail('INVALID','התאריך לא תקין.'); end;
  n.lead := left(btrim(coalesce(p_row->>'lead','')), 100); n.step := left(btrim(coalesce(p_row->>'step','')), 300); n.note := left(btrim(coalesce(p_row->>'note','')), 1000);
  n.days_done := nullif(p_row->>'days_done','')::int; n.status := p_row->>'status';
  update app.plans set status = n.status, lead = n.lead, step = n.step, due = n.due, days_done = n.days_done, note = n.note, version = version + 1, updated_at = now() where id = p_id;
  perform app.write_audit('update', 'plans', p_id::text, x.title,
    jsonb_build_object('plan_status', x.status, 'plan_lead', x.lead, 'plan_step', x.step, 'plan_due', x.due, 'plan_days', x.days_done, 'note', x.note),
    jsonb_build_object('plan_status', n.status, 'plan_lead', n.lead, 'plan_step', n.step, 'plan_due', n.due, 'plan_days', n.days_done, 'note', n.note));
end $$;

revoke all on function public.list_plans(int), public.save_plan(uuid,int,jsonb) from public, anon, authenticated;
grant execute on function public.list_plans(int), public.save_plan(uuid,int,jsonb) to authenticated;
