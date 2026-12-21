-- Долг, удержанный из выплаченной зарплаты админа: charged (к удержанию) -> deducted (списан при выплате)
alter table school.debts drop constraint if exists debts_status_check;
alter table school.debts add constraint debts_status_check check (status in ('open','paid','charged','deducted'));
alter table school.debts add column if not exists deducted_at timestamptz;
alter table school.debts add column if not exists deducted_by uuid;
