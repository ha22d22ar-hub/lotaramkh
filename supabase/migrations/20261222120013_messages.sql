-- הודעות מנהלים: קופצות על המסך עד שהנמען מאשר, והשולח רואה מי אישר ומתי.

create table app.messages (
  id uuid primary key,
  body text not null check (length(btrim(body)) between 1 and 1000),
  audience text not null,
  created_by uuid not null references app.profiles,
  created_at timestamptz not null default now(),
  reminded_at timestamptz,
  ended_at timestamptz
);
create table app.message_people (
  message_id uuid not null references app.messages,
  profile_id uuid not null references app.profiles,
  acked_at timestamptz,
  primary key (message_id, profile_id)
);
create index on app.message_people (profile_id, message_id);
create index on app.messages (created_at desc);
create index on app.messages (created_by);
alter table app.messages enable row level security;
alter table app.message_people enable row level security;
create trigger no_delete before delete on app.messages for each row execute function app.forbid();
create trigger no_delete before delete on app.message_people for each row execute function app.forbid();

create function app.popups(p app.profiles) returns jsonb language sql stable security definer set search_path = app, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'body', m.body, 'at', m.created_at, 'from', s.full_name) order by m.created_at, m.id), '[]')
  from app.message_people x join app.messages m on m.id = x.message_id join app.profiles s on s.id = m.created_by
  where x.profile_id = p.id and x.acked_at is null and m.ended_at is null $$;
select app.extend('public.sync_pull(bigint,text)', '''inbox'', app.inbox(p)', '''popups'', app.popups(p), ');

create function app.notify_message(m app.messages, p_key text, p_from text) returns void language sql security definer set search_path = app, pg_temp as $$
  insert into app.notices (key, profile_id, title, body, url)
  select p_key || ':' || m.id || ':' || x.profile_id || ':' || extract(epoch from now())::bigint, x.profile_id, 'הודעה חדשה מ' || p_from, 'צריך לפתוח את האפליקציה ולאשר.', 'messages'
  from app.message_people x join app.profiles t on t.id = x.profile_id and t.active where x.message_id = m.id and x.acked_at is null on conflict do nothing $$;

-- מנהל המחלקה שולח לכולם. מפקד שולח רק לאנשי הצוותים שלו.
create function public.send_message(p_id uuid, p_body text, p_all boolean, p_teams uuid[], p_people uuid[]) returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); m app.messages; boss boolean := p.role = 'manager'; who uuid[]; label text;
begin
  if p.role not in ('manager','team_lead') then perform app.fail('DENIED','רק מנהל המחלקה ומפקדים יכולים לשלוח הודעות.'); end if;
  select * into m from app.messages where id = p_id;
  if found then
    if m.created_by <> p.id then perform app.fail('DENIED','אין הרשאה לפעולה הזאת.'); end if;
    return; -- שליחה חוזרת אחרי ניתוק
  end if;
  if length(btrim(coalesce(p_body,''))) not between 1 and 1000 then perform app.fail('INVALID','צריך לכתוב הודעה, עד 1,000 תווים.'); end if;
  if not boss and (coalesce(p_all, false)
      or exists (select 1 from unnest(p_teams) t where not app.mine(p, t))
      or exists (select 1 from unnest(p_people) i where not exists (select 1 from app.profiles x where x.id = i and app.mine(p, x.team_id)))) then
    perform app.fail('DENIED','אפשר לשלוח רק לאנשים בצוותים שלך.');
  end if;
  -- מילואימניק מקבל רק כשבחרו אותו בשמו
  select array_agg(x.id) into who from app.profiles x where x.id <> p.id and x.active and coalesce(x.access_until >= app.today(), true)
    and (x.id = any(p_people) or (x.role <> 'reservist' and (coalesce(p_all, false) or exists (select 1 from unnest(p_teams) t where app.mine(x, t)))));
  if who is null then perform app.fail('INVALID','צריך לבחור למי לשלוח.'); end if;
  label := case when p_all then 'כל המחלקה' else concat_ws(', ', (select string_agg(name, ', ' order by name) from app.teams where id = any(p_teams)),
    (select string_agg(full_name, ', ' order by full_name) from app.profiles where id = any(p_people) and id = any(who))) end;
  insert into app.messages (id, body, audience, created_by) values (p_id, btrim(p_body), label, p.id) returning * into m;
  insert into app.message_people (message_id, profile_id) select p_id, unnest(who);
  perform app.notify_message(m, 'msg', p.full_name);
end $$;

-- האישור יכול להגיע באיחור ממכשיר שהיה בלי קליטה, ולכן נשמר מועד הלחיצה
create function public.ack_message(p_id uuid, p_at timestamptz) returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me();
begin
  update app.message_people x set acked_at = greatest(least(coalesce(p_at, now()), now()), m.created_at)
  from app.messages m where m.id = x.message_id and x.message_id = p_id and x.profile_id = p.id and x.acked_at is null;
end $$;

create function app.own_message(p app.profiles, p_id uuid) returns app.messages language plpgsql security definer set search_path = app, pg_temp as $$
declare m app.messages;
begin
  select * into m from app.messages where id = p_id for update;
  if m.id is null or (p.role <> 'manager' and (p.role <> 'team_lead' or m.created_by <> p.id)) then perform app.fail('DENIED','אין הרשאה לפעולה הזאת.'); end if;
  if m.ended_at is not null then perform app.fail('INVALID','ההודעה כבר הופסקה.'); end if;
  return m;
end $$;
create function public.remind_message(p_id uuid) returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); m app.messages := app.own_message(p, p_id);
begin
  if greatest(m.created_at, m.reminded_at) > now() - interval '5 minutes' then perform app.fail('INVALID','אפשר לשלוח תזכורת אחת בכל 5 דקות.'); end if;
  update app.messages set reminded_at = now() where id = p_id;
  perform app.notify_message(m, 'msgagain', (select full_name from app.profiles where id = m.created_by));
end $$;
create function public.end_message(p_id uuid) returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); m app.messages := app.own_message(p, p_id);
begin update app.messages set ended_at = now() where id = m.id; end $$;

-- השולח ומנהל המחלקה רואים מי אישר. נמען רואה רק את ההודעה ואת האישור שלו.
create function public.list_messages(p_before timestamptz) returns jsonb language plpgsql stable security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me();
begin
  return (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'body', m.body, 'at', m.created_at, 'from', s.full_name, 'ended_at', m.ended_at, 'audience', case when m.own then m.audience end,
      'mine', (select jsonb_build_object('acked_at', x.acked_at) from app.message_people x where x.message_id = m.id and x.profile_id = p.id),
      'people', case when m.own then (select jsonb_agg(jsonb_build_object('name', t.full_name, 'active', t.active, 'acked_at', x.acked_at) order by x.acked_at nulls first, t.full_name)
        from app.message_people x join app.profiles t on t.id = x.profile_id where x.message_id = m.id) end) order by m.created_at desc), '[]')
    from (select y.*, p.role = 'manager' or (p.role = 'team_lead' and y.created_by = p.id) own from app.messages y
      where (p_before is null or y.created_at < p_before)
        and (p.role = 'manager' or (p.role = 'team_lead' and y.created_by = p.id) or exists (select 1 from app.message_people x where x.message_id = y.id and x.profile_id = p.id))
      order by y.created_at desc limit 30) m join app.profiles s on s.id = m.created_by);
end $$;

do $$ declare f record; begin
  for f in select p.oid::regprocedure sig, n.nspname s from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where (n.nspname = 'app' and p.proname in ('popups','notify_message','own_message')) or (n.nspname = 'public' and p.proname in ('send_message','ack_message','remind_message','end_message','list_messages')) loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.s = 'public' then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;
