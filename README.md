# UNDERFOUND — школа диджеинга

Telegram Mini App + бот для школы: ученики, преподаватели, администратор, владелец, арендаторы студии.

- `web/` — Mini App (статический сайт, деплоится на Netlify).
- `supabase/functions/school/` — серверная функция Supabase (`school`): API приложения, вебхук бота (`/school/bot`), фоновые задачи (`/school/cron`, вызывается pg_cron каждые 10 минут).

Проект Supabase: `EVENT_PROJECT` (`tnqforeahuidxgbuexfs`), общий с событийным сервисом. Таблицы школы лежат в схеме `school`, файлы — в хранилище `school-files`. Токен бота хранится в секретах Supabase под именем `TELEGRAM_BOT_TOKEN_UND_DJ` (имя `TELEGRAM_BOT_TOKEN` в этом проекте занято другим ботом).

До 19.12.2026 школа жила в отдельном проекте `DJ_SCHOOL` (`wuzbafxpjpnjbjlsjmhf`). Его функция `api` теперь только пересылает запросы на новую; таблицы там — устаревшая копия. Адрес Mini App задаётся в `settings.internal.app_url`; после смены адреса откройте `…/functions/v1/school/bot?setup=1`.
