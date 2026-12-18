// Telegram-бот UNDERFOUND: /start, кнопка приложения, первичная настройка вебхука
import { BOT_TOKEN, cors, getSettings, json, sha256Hex, tgApi, upsertTgUser } from "./core.ts";

async function webhookSecret() {
  return (await sha256Hex(new TextEncoder().encode("uf-webhook:" + BOT_TOKEN))).slice(0, 48);
}

export async function handleBot(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (!BOT_TOKEN) return json({ ok: false, error: "TELEGRAM_BOT_TOKEN не задан в секретах Supabase" }, 503);
  const url = new URL(req.url);
  const s = await getSettings();
  const appUrl: string | undefined = s.internal?.app_url;

  // Один раз открыть в браузере: .../functions/v1/api/bot?setup=1
  if (req.method === "GET" && url.searchParams.get("setup")) {
    const hookUrl = `${Deno.env.get("SUPABASE_URL")}/functions/v1/api/bot`;
    const r1 = await tgApi("setWebhook", { url: hookUrl, secret_token: await webhookSecret(), allowed_updates: ["message"] });
    const r2 = appUrl ? await tgApi("setChatMenuButton", { menu_button: { type: "web_app", text: "UNDERFOUND", web_app: { url: appUrl } } }) : null;
    const r3 = await tgApi("setMyCommands", { commands: [{ command: "start", description: "Открыть школу UNDERFOUND" }] });
    const me = await tgApi("getMe", {});
    return json({ webhook: r1, menu: r2, commands: r3, bot: me?.result?.username });
  }

  if (req.headers.get("x-telegram-bot-api-secret-token") !== await webhookSecret()) return new Response("forbidden", { status: 403 });
  const update = await req.json().catch(() => ({}));
  const msg = update.message;
  if (!msg?.from) return json({ ok: true });
  await upsertTgUser(msg.from);
  const name = s.school?.name ?? "UNDERFOUND";
  const kb = appUrl ? { inline_keyboard: [[{ text: `Открыть ${name}`, web_app: { url: appUrl } }]] } : undefined;
  const text = (msg.text ?? "").startsWith("/start")
    ? `Привет! Это <b>${name}</b> — школа диджеинга.\n\nЗдесь можно записаться на пробный урок, посмотреть расписание, арендовать студию и оплатить занятия.`
    : "Всё управление — в приложении 👇";
  await tgApi("sendMessage", { chat_id: msg.chat.id, text, parse_mode: "HTML", reply_markup: kb });
  return json({ ok: true });
}
