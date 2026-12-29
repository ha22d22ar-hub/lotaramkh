-- צ'אט בין שני אנשים בלבד. מי הם השניים נקבע רק מעורך ה-SQL. לכל אחד אחר אין שום סימן בנתונים שהוא קיים:
-- לא ברשימות, לא בהגדרות, לא ביומן הביקורת, לא בייצוא ולא בהתראות.
create table app.dm_pair (one boolean primary key default true check (one), a uuid not null references app.profiles, b uuid not null references app.profiles, check (a <> b));
create table app.dm (
  seq bigint generated always as identity primary key,
  id uuid not null unique,
  sender uuid not null references app.profiles,
  recipient uuid not null references app.profiles,
  body text not null check (length(body) between 1 and 4000),
  created_at timestamptz not null default now(),
  read_at timestamptz,
  check (sender <> recipient)
);
create index on app.dm (recipient, seq) where read_at is null;
create index on app.dm (sender, seq);
alter table app.dm_pair enable row level security;
alter table app.dm enable row level security;
revoke all on app.dm_pair, app.dm from public, anon, authenticated;

-- הצד השני, או כלום למי שלא אחד מהשניים
create function app.dm_peer(p app.profiles) returns uuid language sql stable security definer set search_path = app, pg_temp as $$
  select case p.id when a then b when b then a end from app.dm_pair where p.id in (a, b) $$;

create function app.dm_meta(p app.profiles) returns jsonb language sql stable security definer set search_path = app, pg_temp as $$
  select jsonb_build_object('dm', jsonb_build_object('name', x.full_name,
    'unread', (select count(*) from app.dm where sender = x.id and recipient = p.id and read_at is null),
    'last', (select max(seq) from app.dm where (sender = x.id and recipient = p.id) or (sender = p.id and recipient = x.id)),
    'seen', (select max(seq) from app.dm where sender = p.id and recipient = x.id and read_at is not null)))
  from app.profiles x where x.id = app.dm_peer(p) $$;

create function public.list_dm(p_before bigint default null) returns jsonb language plpgsql stable security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); o uuid := app.dm_peer(p);
begin
  if o is null then perform app.fail('DENIED','הפריט לא נמצא.'); end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('seq', seq, 'id', id, 'mine', sender = p.id, 'body', body, 'at', created_at, 'read', read_at is not null) order by seq), '[]')
    from (select * from app.dm where ((sender = p.id and recipient = o) or (sender = o and recipient = p.id)) and (p_before is null or seq < p_before) order by seq desc limit 50) x);
end $$;

create function public.send_dm(p_id uuid, p_body text) returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); o uuid := app.dm_peer(p); t text := btrim(coalesce(p_body,''), E' \t\r\n'); n bigint;
begin
  if o is null then perform app.fail('DENIED','הפריט לא נמצא.'); end if;
  if p_id is null or t = '' then perform app.fail('INVALID','ההודעה ריקה.'); end if;
  if length(t) > 4000 then perform app.fail('INVALID','ההודעה ארוכה מדי. אפשר עד 4000 תווים.'); end if;
  insert into app.dm (id, sender, recipient, body) values (p_id, p.id, o, t) on conflict (id) do nothing returning seq into n;
  if n is null then return; end if; -- שליחה חוזרת אחרי ניתוק
  -- התראה אחת לכל היותר, בלי תוכן ובלי שם, כי היא מופיעה גם על מסך נעול
  delete from app.notices where profile_id = o and key like 'dm:%';
  insert into app.notices (key, profile_id, title, body, url) values ('dm:' || n, o, 'יש לך עדכון חדש', '', 'app-check');
end $$;

create function public.read_dm(p_upto bigint) returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); o uuid := app.dm_peer(p);
begin
  if o is null then perform app.fail('DENIED','הפריט לא נמצא.'); end if;
  update app.dm set read_at = now() where recipient = p.id and sender = o and seq <= p_upto and read_at is null;
  if not exists (select 1 from app.dm where recipient = p.id and sender = o and read_at is null) then
    delete from app.notices where profile_id = p.id and key like 'dm:%';
  end if;
end $$;

-- השדה נוסף רק לשניים. לכל השאר התשובה זהה לגמרי למה שהייתה.
select app.extend('public.sync_pull(bigint,text)', '  return jsonb_build_object(''records'', recs', '  meta := meta || coalesce(app.dm_meta(p), ''{}'');
');

revoke all on function app.dm_peer(app.profiles), app.dm_meta(app.profiles), public.list_dm(bigint), public.send_dm(uuid,text), public.read_dm(bigint) from public, anon, authenticated;
grant execute on function public.list_dm(bigint), public.send_dm(uuid,text), public.read_dm(bigint) to authenticated;
