// Обработчик HTTP-запросов функции: CORS, бот, cron и единый эндпоинт действий.
// Вынесен из index.ts, чтобы index.ts можно было передавать в деплой по ссылке.
import { cors, fail, getSettings, HttpError, json, upsertTgUser, verifyInitData } from "./core.ts";
import { handleBot } from "./bot.ts";
import { handleCron } from "./cron.ts";
import { publicActions, sessionUser } from "./auth.ts";

type U = { id: string; tg_id: number | null; roles: string[]; first_name: string | null; last_name: string | null; username: string | null; offer_version: number | null; phone: string | null };

export function makeServe(actions: Record<string, any>) {
  return async (req: Request) => {
    if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
    const path = new URL(req.url).pathname;
    if (path.endsWith("/bot")) return await handleBot(req);
    if (path.endsWith("/cron")) return await handleCron(req);
    try {
      const body = await req.json().catch(() => ({}));
      const action = body.action as string;
      // вход в браузере: действия без авторизации (кнопка Telegram, код на почту)
      const pub = publicActions[action];
      if (pub) return json({ ok: true, data: await pub({ s: await getSettings(), p: body.params ?? {}, token: req.headers.get("x-session") ?? "" }) });
      const fn = actions[action];
      if (!fn) fail("Неизвестное действие: " + action, 404);
      // Тестовый вход: работает только пока в settings.internal есть test_key (удаляется после проверки)
      const testKey = req.headers.get("x-test-key");
      const initData = req.headers.get("x-init-data") ?? body.initData ?? "";
      const sess = req.headers.get("x-session") ?? "";
      let tg: Record<string, any> | null = null;
      let user: U | null = null;
      if (testKey) {
        const s0 = await getSettings();
        if (!s0.internal?.test_key || testKey !== s0.internal.test_key) fail("Неверный тестовый ключ", 401);
        tg = body.test_user;
      } else if (!initData && sess) {
        // браузер: сессия после входа через кнопку Telegram или по коду на почту
        user = await sessionUser(sess) as U | null;
        if (!user) fail("Сессия истекла, войдите заново", 401);
      } else tg = await verifyInitData(initData);
      if (!user) user = await upsertTgUser(tg as any) as U;
      const s = await getSettings();
      const result = await fn({ user, s, p: body.params ?? {} });
      return json({ ok: true, data: result });
    } catch (e) {
      if (e instanceof HttpError) return json({ ok: false, error: e.message }, e.status);
      console.error(e);
      return json({ ok: false, error: "Ошибка сервера: " + ((e as Error)?.message ?? String(e)) }, 500);
    }
  };
}
