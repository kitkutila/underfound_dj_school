-- Долг, который админ закрыл сам до выплаты зарплаты
alter table school.debts drop constraint if exists debts_status_check;
alter table school.debts add constraint debts_status_check check (status in ('open','paid','charged','deducted','covered'));
