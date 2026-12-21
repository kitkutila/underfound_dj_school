-- Мерч с вариантами: тип + модель (товар), цвет и размер (остаток), приходы-партии и себестоимость
alter table school.products add column if not exists kind text;
alter table school.products add column if not exists model text;
alter table school.products add column if not exists has_variants boolean not null default false;

create table if not exists school.merch_variants (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references school.products(id) on delete cascade,
  color text not null,
  size text not null,
  qty integer not null default 0 check (qty >= 0),
  cost integer,
  created_at timestamptz not null default now(),
  unique (product_id, color, size)
);
create table if not exists school.merch_batches (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references school.products(id) on delete cascade,
  color text not null,
  note text,
  created_by uuid references school.users(id) on delete set null,
  created_at timestamptz not null default now(),
  cost_total integer,
  cost_mode text check (cost_mode in ('same','lump','sizes')),
  cost_set_by uuid references school.users(id) on delete set null,
  cost_set_at timestamptz
);
create table if not exists school.merch_batch_items (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references school.merch_batches(id) on delete cascade,
  size text not null,
  qty integer not null check (qty > 0),
  blank_cost integer,
  print_cost integer,
  extra_cost integer
);
create index if not exists merch_batches_created_idx on school.merch_batches (created_at desc);
create index if not exists merch_batch_items_batch_idx on school.merch_batch_items (batch_id);
alter table school.payments add column if not exists variant_id uuid references school.merch_variants(id) on delete set null;
alter table school.expenses add column if not exists batch_id uuid references school.merch_batches(id) on delete set null;
create unique index if not exists expenses_batch_uniq on school.expenses (batch_id) where batch_id is not null;
alter table school.merch_variants enable row level security;
alter table school.merch_batches enable row level security;
alter table school.merch_batch_items enable row level security;
