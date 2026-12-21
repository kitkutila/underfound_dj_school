-- Разовые правила для конкретной записи (вводит администратор или фаундер вручную):
-- гонорар преподавателя за частный урок и процент преподавателя по абонементу.
alter table school.lessons add column if not exists teacher_fee integer;
alter table school.subscriptions add column if not exists teacher_pct integer;
