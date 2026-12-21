-- Бронь времени с предоплатой, очередь и долги
alter table school.subscriptions
  add column if not exists booking text check (booking in ('free','prepay_wait','prepaid','full')),
  add column if not exists total_amount integer,
  add column if not exists prepay_amount integer,
  add column if not exists prepay_payment_id uuid references school.payments(id) on delete set null,
  add column if not exists contest_deadline timestamptz,
  add column if not exists contest_reminded boolean not null default false,
  add column if not exists rest_due_at timestamptz,
  add column if not exists rest_reminded boolean not null default false,
  add column if not exists rest_overdue_notified boolean not null default false;
alter table school.payments add column if not exists part text check (part in ('prepay','rest'));

create table if not exists school.booking_queue (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references school.users(id) on delete cascade,
  teacher_id uuid not null,
  day_pair text not null,
  start_hour int not null,
  start_date date not null,
  amount integer,
  status text not null default 'waiting' check (status in ('waiting','promoted','cancelled','expired')),
  holder_sub_id uuid references school.subscriptions(id) on delete set null,
  created_at timestamptz not null default now(),
  closed_at timestamptz
);
create index if not exists booking_queue_idx on school.booking_queue (status, created_at);
alter table school.booking_queue enable row level security;

-- Долги: платёж за индив или аренду, который администратор лично записал в долг
alter table school.payments drop constraint if exists payments_status_check;
alter table school.payments add constraint payments_status_check check (status in ('awaiting_receipt','pending','approved','rejected','cancelled','debt'));
create table if not exists school.debts (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references school.payments(id) on delete cascade,
  debtor_id uuid not null references school.users(id) on delete cascade,
  amount integer not null,
  comment text,
  added_by uuid references school.users(id) on delete set null,
  status text not null default 'open' check (status in ('open','paid','charged')),
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  closed_by uuid references school.users(id) on delete set null,
  note text
);
create unique index if not exists debts_payment_uidx on school.debts (payment_id);
alter table school.debts enable row level security;
