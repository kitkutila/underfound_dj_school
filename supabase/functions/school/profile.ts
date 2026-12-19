// Профиль человека: подтверждение почты кодом и привязка Telegram по личной ссылке.
// Имя и телефон меняет profile_update (index.ts). Логику слияния карточек выполняют функции базы.
import { db, fail } from "./core.ts";
import { emailCodeStart } from "./auth.ts";
import { linkUrl } from "./people.ts";

type C = { user: any; s: Record<string, any>; p: Record<string, any> };

async function rpc(fn: string, args: Record<string, unknown> = {}) {
  const { data, error } = await db.rpc(fn, args);
  if (error) fail(error.message || "Ошибка базы");
  return data;
}
function mail(v: unknown): string {
  const e = String(v ?? "").trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(e) || e.length > 200) fail("Проверьте адрес почты");
  return e;
}

export const profileActions: Record<string, (c: C) => Promise<unknown>> = {
  // Выслать код на новую (или ещё не подтверждённую) почту
  async profile_email_start({ user, s, p }) {
    const email = mail(p.email);
    if (user.email && user.email.toLowerCase() === email) {
      const st = await rpc("contact_state", { p_user: user.id });
      if (st?.email_verified) fail("Эта почта уже подтверждена");
    }
    await emailCodeStart(s, email, "attach");
    return { ok: true };
  },
  // Проверить код: почта привязывается к профилю; если она была у другой карточки без Telegram, карточки объединяются
  async profile_email_verify({ user, p }) {
    const r = await rpc("email_attach_verify", { p_user: user.id, p_email: mail(p.email), p_code: String(p.code ?? "") });
    if (r.status === "expired") fail("Код устарел. Запросите новый.", 400);
    if (r.status === "locked") fail("Слишком много неверных попыток. Запросите новый код.", 400);
    if (r.status === "wrong") fail(`Неверный код. Осталось попыток: ${r.left}`, 400);
    if (r.status === "conflict") fail(r.message || "Эту почту нельзя привязать", 409);
    if (r.status !== "ok") fail("Не удалось подтвердить почту");
    return { ok: true, email: r.email, merged: !!r.merged };
  },
  // Личная ссылка на бота: после /start Telegram привязывается к этому профилю (bot.ts → link_telegram)
  async profile_tg_link({ user, s }) {
    if (user.tg_id) fail("Telegram уже привязан");
    let code = user.link_code;
    if (!code) {
      code = crypto.randomUUID().replaceAll("-", "").slice(0, 16);
      const { error } = await db.from("users").update({ link_code: code }).eq("id", user.id);
      if (error) fail(error.message);
    }
    const link = linkUrl(s, code);
    if (!link) fail("Бот ещё не подключён", 503);
    return { link };
  },
};
