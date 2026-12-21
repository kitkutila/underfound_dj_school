-- Журнал действий и приглашения по ссылке
create table if not exists school.audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  category text not null,
  action text not null,
  label text not null,
  actor_id uuid references school.users(id) on delete set null,
  subject_id uuid references school.users(id) on delete set null,
  ref_id text,
  amount integer,
  details jsonb
);
create index if not exists audit_log_at_idx on school.audit_log (at desc);
create index if not exists audit_log_cat_idx on school.audit_log (category, at desc);
create index if not exists audit_log_subject_idx on school.audit_log (subject_id, at desc);
alter table school.audit_log enable row level security;

create table if not exists school.invites (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  role text not null check (role in ('admin','teacher')),
  note text,
  created_by uuid references school.users(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_by uuid references school.users(id) on delete set null,
  used_at timestamptz,
  revoked_at timestamptz
);
alter table school.invites enable row level security;
