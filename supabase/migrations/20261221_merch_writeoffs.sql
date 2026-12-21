create table if not exists school.merch_writeoffs (
  id uuid primary key default gen_random_uuid(),
  variant_id uuid references school.merch_variants(id) on delete set null,
  product_id uuid not null references school.products(id) on delete cascade,
  color text not null,
  size text not null,
  qty integer not null check (qty > 0),
  reason text not null check (reason in ('gift','self','other')),
  comment text,
  unit_cost integer,
  created_by uuid references school.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists merch_writeoffs_created_idx on school.merch_writeoffs (created_at desc);
alter table school.merch_writeoffs enable row level security;
