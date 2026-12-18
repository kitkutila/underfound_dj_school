# UNDERFOUND — школа диджеинга

Telegram Mini App + бот для школы: ученики, преподаватели, администратор, владелец, арендаторы студии.

- `web/` — Mini App (статический сайт, деплоится на Netlify).
- `supabase/functions/api/` — серверная функция Supabase (`api`): API приложения, вебхук бота (`/api/bot`), фоновые задачи (`/api/cron`, вызывается pg_cron каждые 10 минут).

Проект Supabase: `DJ_SCHOOL` (`wuzbafxpjpnjbjlsjmhf`). Токен бота хранится в секретах Supabase (`TELEGRAM_BOT_TOKEN` или `TELEGRAM_BOT_TOKEN_UND_DJ`). Адрес Mini App задаётся в `settings.internal.app_url`; после смены адреса откройте `…/functions/v1/api/bot?setup=1`.
