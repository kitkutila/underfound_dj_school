create table if not exists school.merch_photos (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references school.products(id) on delete cascade,
  color text not null,
  path text not null,
  created_by uuid references school.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (product_id, color)
);
alter table school.merch_photos enable row level security;
