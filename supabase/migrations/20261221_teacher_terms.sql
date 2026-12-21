-- Условия преподавателя: контакты и индивидуальные условия поверх базовых (settings.payroll и settings.prices).
-- null в числовых полях = «как в базовых условиях».
alter table school.teachers
  add column if not exists phone text,
  add column if not exists instagram text,
  add column if not exists sub_price integer,
  add column if not exists private_fee integer,
  add column if not exists rent_discount_pct integer;
alter table school.teachers alter column pay_pct drop not null;
alter table school.teachers alter column pay_pct drop default;
update school.teachers set pay_pct = null where pay_pct = 0;
-- условия, заданные при добавлении преподавателя администратором (применяются, когда фаундер одобрит)
alter table school.teacher_requests add column if not exists terms jsonb;
