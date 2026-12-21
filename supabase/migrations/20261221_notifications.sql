-- Этап В: статус доставки уведомлений преподавателям, подтверждения, повторы, запасной канал
create table if not exists school.notif_prefs (
  user_id uuid primary key references school.users(id) on delete cascade,
  email_dup boolean not null default false,   -- дублировать важное на почту сразу
  quiet_night boolean not null default false, -- не беспокоить 23:00–09:00 (информационные ждут утра, важные приходят без звука)
  updated_at timestamptz not null default now()
);
create table if not exists school.notif_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references school.users(id) on delete cascade,
  kind text not null check (kind in ('important','info')),
  text text not null,
  go text,
  status text not null default 'pending' check (status in ('pending','sent','failed','opened','confirmed')),
  attempts int not null default 0,
  next_try_at timestamptz not null default now(),
  last_error text,
  tg_message_id bigint,
  email_sent_at timestamptz,
  sent_at timestamptz,
  opened_at timestamptz,
  confirmed_at timestamptz,
  remind_count int not null default 0,
  manager_alerted boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists notif_log_due on school.notif_log (status, next_try_at);
create index if not exists notif_log_user on school.notif_log (user_id, created_at desc);
alter table school.notif_prefs enable row level security;
alter table school.notif_log enable row level security;
