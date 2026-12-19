-- Лист ожидания: оплаченный абонемент, который стартует позже, потому что нужное время сейчас занято
alter table school.subscriptions add column if not exists waitlist boolean not null default false;
