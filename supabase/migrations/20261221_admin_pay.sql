-- Зарплата админов: фикс в месяц + бонусы, которые вручную добавляет фаундер; при выплате вычитаются авансы и долги
create table if not exists school.admin_pay_terms (
  user_id uuid primary key references school.users(id) on delete cascade,
  salary integer not null default 0 check (salary >= 0),
  updated_at timestamptz not null default now()
);
create table if not exists school.admin_payouts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references school.users(id) on delete cascade,
  month text not null,
  salary integer not null,
  bonus integer not null default 0,
  advances integer not null default 0,
  debts integer not null default 0,
  reimbursed integer not null default 0,
  paid integer not null,
  note text,
  paid_by uuid references school.users(id) on delete set null,
  paid_at timestamptz not null default now(),
  unique (user_id, month)
);
create table if not exists school.admin_bonuses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references school.users(id) on delete cascade,
  month text not null,
  amount integer not null check (amount > 0),
  comment text,
  created_by uuid references school.users(id) on delete set null,
  payout_id uuid references school.admin_payouts(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists admin_bonuses_user on school.admin_bonuses (user_id, month);
alter table school.admin_pay_terms enable row level security;
alter table school.admin_payouts enable row level security;
alter table school.admin_bonuses enable row level security;
