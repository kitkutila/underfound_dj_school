-- Выплаты преподавателям (1 или 2 раза в месяц), авансы, личные траты и доли партнёров
alter table school.teachers add column if not exists pay_freq text not null default 'monthly' check (pay_freq in ('monthly','twice'));

alter table school.expenses add column if not exists paid_by uuid references school.users(id) on delete set null;
alter table school.expenses add column if not exists receipt_path text;
alter table school.expenses add column if not exists reimbursed_at timestamptz;
alter table school.expenses add column if not exists reimbursed_by uuid references school.users(id) on delete set null;

create table if not exists school.teacher_advances (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references school.users(id) on delete cascade,
  amount integer not null check (amount > 0),
  left_amount integer not null check (left_amount >= 0),
  comment text,
  created_by uuid references school.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists teacher_advances_teacher_idx on school.teacher_advances (teacher_id, created_at);
alter table school.teacher_advances enable row level security;

create table if not exists school.teacher_payouts (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references school.users(id) on delete cascade,
  period_from date not null,
  period_to date not null,
  accrued integer not null,
  advances integer not null default 0,
  reimbursed integer not null default 0,
  paid integer not null,
  note text,
  paid_by uuid references school.users(id) on delete set null,
  paid_at timestamptz not null default now()
);
create index if not exists teacher_payouts_teacher_idx on school.teacher_payouts (teacher_id, period_to);
alter table school.teacher_payouts enable row level security;
