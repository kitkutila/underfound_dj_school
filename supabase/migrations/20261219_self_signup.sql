-- Самостоятельная запись на абонемент: уровни, которые ведёт преподаватель, и тип сетапа.
-- Применено через apply_migration в проект EVENT_PROJECT.
alter table school.teachers add column if not exists levels text[] not null default '{}';
alter table school.setups add column if not exists kind text;
alter table school.setups add constraint setups_kind_check check (kind is null or kind in ('controller', 'cdj', 'turntable'));
