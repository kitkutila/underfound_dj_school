-- Скидки: кто оплачивает разницу между ценой и суммой к оплате.
-- school — за счёт школы; promo — промо-ученик (тоже школа, может уйти в минус и доплатить преподавателю);
-- teacher — за счёт преподавателя, действует только после его согласия (до согласия разницу несёт школа).
alter table school.subscriptions
  add column if not exists list_price integer,
  add column if not exists discount_by text check (discount_by in ('school','teacher','promo')),
  add column if not exists discount_amount integer not null default 0,
  add column if not exists discount_status text check (discount_status in ('pending','agreed','declined')),
  add column if not exists discount_decided_at timestamptz;
alter table school.lessons
  add column if not exists list_price integer,
  add column if not exists discount_by text check (discount_by in ('school','teacher','promo')),
  add column if not exists discount_amount integer not null default 0,
  add column if not exists discount_status text check (discount_status in ('pending','agreed','declined')),
  add column if not exists discount_decided_at timestamptz;
