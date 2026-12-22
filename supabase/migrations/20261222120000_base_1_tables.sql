-- בסיס אפליקציית ניהול המחלקה.
-- הטבלאות יושבות בסכמה app שאינה חשופה ל-API. כל גישה עוברת דרך פונקציות
-- public.* שבודקות הרשאה, ולכן אין דרך לעקוף את הכללים מהדפדפן.

create schema if not exists app;
revoke all on schema app from public;

-- ───────────── טבלאות ─────────────

create table app.teams (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (length(trim(name)) > 0),
  active boolean not null default true,
  version int not null default 1
);

create table app.profiles (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique,
  full_name text not null check (length(trim(full_name)) >= 2),
  role text not null check (role in ('manager','deputy','team_lead','soldier','reservist')),
  team_id uuid references app.teams,
  phone text not null unique check (phone ~ '^\+[0-9]{9,15}$'),
  email text,
  active boolean not null default true,
  access_until date,
  -- רלוונטי לסגן: אילו מודולים ופעולות המנהל אישר
  perms text[] not null default '{}',
  sessions_revoked_at timestamptz,
  version int not null default 1,
  created_at timestamptz not null default now(),
  constraint reservist_needs_end check (role <> 'reservist' or access_until is not null),
  constraint lead_needs_team check (role <> 'team_lead' or team_id is not null)
);

create table app.sessions (
  session_id uuid primary key,
  profile_id uuid not null references app.profiles,
  device text not null default '',
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  revoked_at timestamptz
);
create index on app.sessions (profile_id, last_seen desc);

create sequence app.record_seq;

-- טבלה אחת לכל סוגי הפעילות: חיפוש, היסטוריה, ביקורת וסנכרון זהים לכולם.
-- שדות ייחודיים לסוג נשמרים ב-data.
create table app.records (
  id uuid primary key,
  kind text not null check (kind in ('task','doc','report','meeting','inventory','file')),
  title text not null check (length(trim(title)) > 0),
  body text not null default '',
  status text not null,
  team_id uuid references app.teams,
  on_date date,
  due_date date,
  done_date date,
  assignees uuid[] not null default '{}',
  shared_with uuid[] not null default '{}',
  sensitive boolean not null default false,
  data jsonb not null default '{}',
  approved_by uuid references app.profiles,
  approved_at timestamptz,
  created_by uuid not null references app.profiles,
  created_at timestamptz not null default now(),
  updated_by uuid not null references app.profiles,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  version int not null default 1,
  seq bigint not null default nextval('app.record_seq'),
  last_op uuid,
  constraint status_fits_kind check (status = any (case kind
    when 'task' then array['open','in_progress','waiting','done','cancelled']
    when 'doc' then array['recorded','approved']
    when 'report' then array['submitted','returned','approved']
    when 'meeting' then array['planned','held','cancelled']
    else array['active'] end)),
  constraint dated check (kind not in ('doc','report','meeting') or on_date is not null),
  constraint report_type check (kind <> 'report' or coalesce(data->>'report_type','') in ('daily','weekly'))
);
create index on app.records (seq);

create table app.settings (
  key text primary key,
  value jsonb not null,
  version int not null default 1
);

create table app.audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  client_at timestamptz,
  actor_id uuid,
  actor_name text not null,
  device text,
  action text not null,
  entity text not null,
  entity_id text not null,
  label text not null default '',
  old jsonb,
  new jsonb
);
create index on app.audit_log (at desc);
create index on app.audit_log (entity_id);

alter table app.teams enable row level security;
alter table app.profiles enable row level security;
alter table app.sessions enable row level security;
alter table app.records enable row level security;
alter table app.settings enable row level security;
alter table app.audit_log enable row level security;
