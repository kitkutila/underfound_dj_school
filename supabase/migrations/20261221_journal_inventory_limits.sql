-- Защита журнала от правок, лимиты по IP, инвентаризация мерча

-- Журнал: менять нельзя (кроме обнуления ссылки на человека при его удалении), удалять только через audit_purge
create or replace function school.audit_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    if (new.id, new.at, new.category, new.action, new.label, new.ref_id, new.amount, new.details)
       is distinct from (old.id, old.at, old.category, old.action, old.label, old.ref_id, old.amount, old.details) then
      raise exception 'Журнал нельзя изменять';
    end if;
    return new;
  end if;
  if coalesce(current_setting('school.audit_purge', true), '') <> 'on' then
    raise exception 'Журнал нельзя удалять';
  end if;
  return old;
end $$;
drop trigger if exists audit_guard_upd on school.audit_log;
create trigger audit_guard_upd before update on school.audit_log for each row execute function school.audit_guard();
drop trigger if exists audit_guard_del on school.audit_log;
create trigger audit_guard_del before delete on school.audit_log for each row execute function school.audit_guard();

-- Очистка старых записей (деньги не трогаем): вызывается только из ежемесячной задачи после архива
create or replace function school.audit_purge(p_before timestamptz) returns int language plpgsql security definer set search_path = school as $$
declare n int;
begin
  perform set_config('school.audit_purge', 'on', true);
  delete from school.audit_log where at < p_before and category <> 'money';
  get diagnostics n = row_count;
  return n;
end $$;

-- Лимиты по IP (в базе только хеш адреса)
create table if not exists school.ip_hits (
  id bigint generated always as identity primary key,
  ip_hash text not null,
  kind text not null,
  at timestamptz not null default now()
);
create index if not exists ip_hits_idx on school.ip_hits (ip_hash, kind, at desc);
alter table school.ip_hits enable row level security;

create or replace function school.ip_limit(p_ip text, p_kind text, p_max int, p_window_min int) returns boolean
language plpgsql security definer set search_path = school as $$
declare n int;
begin
  select count(*) into n from school.ip_hits where ip_hash = p_ip and kind = p_kind and at > now() - make_interval(mins => p_window_min);
  if n >= p_max then return false; end if;
  insert into school.ip_hits (ip_hash, kind) values (p_ip, p_kind);
  return true;
end $$;

-- Инвентаризация мерча
create table if not exists school.merch_inventories (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  created_by uuid references school.users(id) on delete set null,
  note text,
  shortage_units int not null default 0,
  surplus_units int not null default 0,
  shortage_cost integer not null default 0
);
create table if not exists school.merch_inventory_items (
  id uuid primary key default gen_random_uuid(),
  inventory_id uuid not null references school.merch_inventories(id) on delete cascade,
  variant_id uuid references school.merch_variants(id) on delete set null,
  product_id uuid,
  title text not null,
  color text not null,
  size text not null,
  expected int not null,
  counted int not null,
  unit_cost integer
);
create index if not exists merch_inv_items_idx on school.merch_inventory_items (inventory_id);
alter table school.merch_inventories enable row level security;
alter table school.merch_inventory_items enable row level security;
