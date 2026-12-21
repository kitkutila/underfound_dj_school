// Вход в браузере без мини-приложения: кнопка «Войти через Telegram» и код на почту.
// Сессия — случайный токен; в базе хранится только его хеш (school.sessions).
import { BOT_TOKEN, db, fail, sha256Hex, upsertTgUser } from "./core.ts";
import { accessFail, accessLog } from "./audit.ts";

type P = { s: Record<string, any>; p: Record<string, any>; token: string; ip?: string };

/** Ограничение по адресу: за окно не больше max запросов данного вида. Хранится только хеш адреса. */
async function limitIp(ip: string | undefined, kind: string, max: number, windowMin: number) {
  if (!ip || ip === "unknown") return;
  const h = await sha256Hex(enc.encode(`${ip}|${BOT_TOKEN.slice(-12)}`));
  const { data } = await db.rpc("ip_limit", { p_ip: h, p_kind: kind, p_max: max, p_window_min: windowMin });
  if (data === false) fail("Слишком много попыток с вашего адреса. Подождите час и попробуйте снова.", 429);
}
const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");

async function rpc(fn: string, args: Record<string, unknown>) {
  const { data, error } = await db.rpc(fn, args);
  if (error) fail(error.message || "Ошибка базы");
  return data;
}

// Проверка данных виджета Telegram Login: HMAC-SHA256, ключ — SHA256(токен бота)
const WIDGET_KEYS = ["auth_date", "first_name", "id", "last_name", "photo_url", "username"];
async function verifyWidget(d: Record<string, any>) {
  if (!BOT_TOKEN) fail("Бот ещё не подключён", 503);
  if (!d?.hash || !d?.id) fail("Нет подписи Telegram", 401);
  const dcs = WIDGET_KEYS.filter((k) => d[k] !== undefined && d[k] !== null).map((k) => `${k}=${d[k]}`).join("\n");
  const key = await crypto.subtle.importKey("raw", await crypto.subtle.digest("SHA-256", enc.encode(BOT_TOKEN)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  if (hex(await crypto.subtle.sign("HMAC", key, enc.encode(dcs))) !== String(d.hash)) fail("Подпись Telegram не прошла проверку", 401);
  if (Date.now() / 1000 - Number(d.auth_date ?? 0) > 86400) fail("Вход устарел, попробуйте ещё раз", 401);
  return { id: Number(d.id), username: d.username, first_name: d.first_name, last_name: d.last_name };
}

const mailKey = () => Deno.env.get("RESEND_API_KEY") || "";
async function sendCode(email: string, code: string, name: string, purpose: "login" | "attach") {
  const from = Deno.env.get("MAIL_FROM") || `${name} <login@underfound.school>`;
  const attach = purpose === "attach";
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${mailKey()}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from, to: [email], subject: attach ? `${code} — подтверждение почты в ${name}` : `${code} — код входа в ${name}`,
      text: attach
        ? `Код для подтверждения почты в ${name}: ${code}\n\nКод действует 10 минут. Если вы не добавляли эту почту, просто не отвечайте на это письмо.`
        : `Код для входа в ${name}: ${code}\n\nКод действует 10 минут. Если вы не запрашивали вход, просто не отвечайте на это письмо.`,
    }),
  });
  if (!r.ok) { console.error("mail", r.status, await r.text()); fail("Не удалось отправить письмо. Попробуйте позже.", 502); }
}

/** Выслать код на почту (вход или подтверждение почты в профиле). Если письмо не ушло, код удаляем — можно сразу повторить. */
export async function emailCodeStart(s: Record<string, any>, email: string, purpose: "login" | "attach" = "login") {
  if (!mailKey()) fail(purpose === "login" ? "Вход по почте пока не подключён. Войдите через Telegram." : "Почта пока не подключена. Напишите менеджеру.", 503);
  const r = await rpc("login_code_create", { p_email: email });
  if (r.status === "bad") fail("Проверьте адрес почты");
  if (r.status === "wait") fail("Код уже отправлен. Новый можно запросить через минуту.", 429);
  if (r.status === "limit") fail("Слишком много попыток. Попробуйте через час.", 429);
  try {
    await sendCode(r.email, r.code, s.school?.name ?? "UNDERFOUND", purpose);
  } catch (e) {
    await db.from("login_codes").delete().eq("email", r.email).is("used_at", null).gte("created_at", new Date(Date.now() - 60_000).toISOString());
    throw e;
  }
}

/** Пользователь по токену сессии из заголовка x-session (или null) */
export async function sessionUser(token: string) {
  if (!token) return null;
  const { data } = await db.rpc("session_user", { p_token: token });
  return data?.id ? data : null;
}

// Действия, доступные без входа
export const publicActions: Record<string, (c: P) => Promise<unknown>> = {
  async auth_config({ s }) {
    return { name: s.school?.name ?? "UNDERFOUND", bot: s.internal?.bot_username ?? null, email: !!mailKey() };
  },
  async auth_tg({ p, ip }) {
    await limitIp(ip, "tg", 60, 60);
    const u = await upsertTgUser(await verifyWidget(p));
    await accessLog(u, "telegram-browser");
    return { token: await rpc("session_create", { p_user: u.id, p_method: "telegram" }) };
  },
  async auth_email_start({ s, p, ip }) {
    await limitIp(ip, "email_start", 10, 60);
    await emailCodeStart(s, String(p.email ?? ""));
    return { ok: true };
  },
  async auth_email_verify({ p, ip }) {
    await limitIp(ip, "email_verify", 30, 60);
    const r = await rpc("login_code_verify", { p_email: String(p.email ?? ""), p_code: String(p.code ?? "") });
    if (r.status === "expired") fail("Код устарел. Запросите новый.", 401);
    if (r.status === "locked") { await accessFail(String(p.email ?? ""), "код заблокирован после неверных попыток"); fail("Слишком много неверных попыток. Запросите новый код.", 401); }
    if (r.status === "wrong") { await accessFail(String(p.email ?? ""), "неверный код"); fail(`Неверный код. Осталось попыток: ${r.left}`, 401); }
    await accessLog(r.user_id, "email");
    return { token: await rpc("session_create", { p_user: r.user_id, p_method: "email" }), created: r.created };
  },
  async auth_logout({ token }) {
    if (token) await rpc("session_delete", { p_token: token });
    return { ok: true };
  },
};
