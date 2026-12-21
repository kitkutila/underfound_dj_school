// Telegram-бот UNDERFOUND: /start, кнопка приложения, первичная настройка вебхука
import { BOT_TOKEN, cors, db, dropSettingsCache, esc, getSettings, json, notifyStaff, sha256Hex, tgApi, upsertTgUser } from "./core.ts";

async function webhookSecret() {
  return (await sha256Hex(new TextEncoder().encode("uf-webhook:" + BOT_TOKEN))).slice(0, 48);
}

export async function handleBot(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (!BOT_TOKEN) return json({ ok: false, error: "TELEGRAM_BOT_TOKEN не задан в секретах Supabase" }, 503);
  const url = new URL(req.url);
  const s = await getSettings();
  const appUrl: string | undefined = s.internal?.app_url;

  // Один раз открыть в браузере: .../functions/v1/school/bot?setup=1
  if (req.method === "GET" && url.searchParams.get("setup")) {
    const hookUrl = `${Deno.env.get("SUPABASE_URL")}/functions/v1/school/bot`;
    const r1 = await tgApi("setWebhook", { url: hookUrl, secret_token: await webhookSecret(), allowed_updates: ["message"] });
    const r2 = appUrl ? await tgApi("setChatMenuButton", { menu_button: { type: "web_app", text: "UNDERFOUND", web_app: { url: appUrl } } }) : null;
    const r3 = await tgApi("setMyCommands", { commands: [{ command: "start", description: "Открыть школу UNDERFOUND" }] });
    const me = await tgApi("getMe", {});
    if (me?.result?.username) await db.from("settings").update({ value: { ...(s.internal ?? {}), bot_username: me.result.username } }).eq("key", "internal"); dropSettingsCache();
    return json({ webhook: r1, menu: r2, commands: r3, bot: me?.result?.username });
  }

  if (req.headers.get("x-telegram-bot-api-secret-token") !== await webhookSecret()) return new Response("forbidden", { status: 403 });
  const update = await req.json().catch(() => ({}));
  const msg = update.message;
  if (!msg?.from) return json({ ok: true });
  const name = s.school?.name ?? "UNDERFOUND";
  // Личная ссылка привязки: t.me/<bot>?start=link_CODE. Проверяем до создания пользователя, чтобы не появился дубль.
  const lm = /^\/start\s+link_([A-Za-z0-9]+)/.exec(msg.text ?? "");
  if (lm) {
    const { data: r } = await db.rpc("relink_telegram", {
      p_code: lm[1], p_tg: msg.from.id, p_username: msg.from.username ?? null,
      p_first: msg.from.first_name ?? null, p_last: msg.from.last_name ?? null,
    });
    const st = r?.status;
    if (st !== "linked" && st !== "changed" && st !== "already") await upsertTgUser(msg.from);
    const lt = st === "changed"
      ? `✅ Готово! Профиль в <b>${name}</b> теперь привязан к этому Telegram. Прежний аккаунт отвязан.`
      : st === "linked"
      ? `✅ Готово${r.first_name ? ", " + esc(r.first_name) : ""}! Telegram привязан к вашему профилю в <b>${name}</b>. Расписание, оплаты и напоминания теперь здесь 👇`
      : st === "already" ? "Этот Telegram уже привязан к вашему профилю 👇"
      : "Ссылка недействительна или уже использована, либо профили нельзя объединить автоматически. Напишите менеджеру — поможем.";
    await tgApi("sendMessage", {
      chat_id: msg.chat.id, text: lt, parse_mode: "HTML",
      reply_markup: appUrl ? { inline_keyboard: [[{ text: `Открыть ${name}`, web_app: { url: appUrl } }]] } : undefined,
    });
    if (st === "linked" || st === "changed") await notifyStaff(`🔗 ${esc(r.first_name ?? "Человек")} ${st === "changed" ? "сменил Telegram" : "привязал Telegram"} у своей карточки${r.merged ? " (профили объединены)" : ""}.`, "system");
    return json({ ok: true });
  }
  const me = await upsertTgUser(msg.from);
  // Ссылка на сертификат: t.me/<bot>?start=cert_CODE
  const m = /^\/start\s+cert_([A-Za-z0-9-]+)/.exec(msg.text ?? "");
  if (m && appUrl) {
    const code = m[1].toUpperCase();
    const { data: c } = await db.from("certificates").select("kind,value,recipient_name,recipient_username,status").eq("code", code).maybeSingle();
    if (c) {
      const what = c.kind === "trial" ? "пробный урок" : c.kind === "subscription" ? "абонемент на 8 уроков" : `${c.value.toLocaleString("ru-RU")} ₸`;
      const forName = c.recipient_name ? `, ${c.recipient_name}` : "";
      await tgApi("sendMessage", {
        chat_id: msg.chat.id, parse_mode: "HTML",
        text: `🎁 Привет${forName}! Вам подарочный сертификат <b>${name}</b>: ${what}.\n\nОткройте его и выберите удобное время 👇`,
        reply_markup: { inline_keyboard: [[{ text: "Открыть сертификат", web_app: { url: `${appUrl}?cert=${encodeURIComponent(code)}` } }]] },
      });
      return json({ ok: true });
    }
  }
  // Приглашение сотрудника: t.me/<bot>?start=inv_CODE
  const im = /^\/start\s+inv_([A-Za-z0-9]+)/.exec(msg.text ?? "");
  if (im && appUrl) {
    await tgApi("sendMessage", {
      chat_id: msg.chat.id, parse_mode: "HTML",
      text: `👋 Вас приглашают в команду <b>${name}</b>. Откройте приложение — доступ откроется сразу.`,
      reply_markup: { inline_keyboard: [[{ text: "Принять приглашение", web_app: { url: `${appUrl}${appUrl.includes("?") ? "&" : "?"}inv=${encodeURIComponent(im[1])}` } }]] },
    });
    return json({ ok: true });
  }
  // Предложение от менеджера: t.me/<bot>?start=prop_CODE
  const pm = /^\/start\s+prop_([A-Za-z0-9-]+)/.exec(msg.text ?? "");
  if (pm && appUrl) {
    const code = pm[1].toUpperCase();
    const { data: pr } = await db.from("proposals").select("id,status").eq("code", code).maybeSingle();
    if (pr) {
      await tgApi("sendMessage", {
        chat_id: msg.chat.id, parse_mode: "HTML",
        text: `🎧 Привет! Для вас подготовили предложение <b>${name}</b>: время, цена и оплата.\n\nОткройте его 👇`,
        reply_markup: { inline_keyboard: [[{ text: "Открыть предложение", web_app: { url: `${appUrl}${appUrl.includes("?") ? "&" : "?"}proposal=${encodeURIComponent(code)}` } }]] },
      });
      return json({ ok: true });
    }
  }
  const kb = appUrl ? { inline_keyboard: [[{ text: `Открыть ${name}`, web_app: { url: appUrl } }]] } : undefined;
  const text = (msg.text ?? "").startsWith("/start")
    ? `Привет! Это <b>${name}</b> — школа диджеинга.\n\nЗдесь можно записаться на пробный урок, посмотреть расписание, арендовать студию и оплатить занятия.`
    : "Всё управление — в приложении 👇";
  await tgApi("sendMessage", { chat_id: msg.chat.id, text, parse_mode: "HTML", reply_markup: kb });
  return json({ ok: true });
}
