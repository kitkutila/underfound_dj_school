// Люди без Telegram: карточки, привязка Telegram по личной ссылке, объединение дублей.
// Вся логика — в функциях базы (card_create, merge_users, user_dupes, link_telegram), здесь только проверка прав.
import { db, fail } from "./core.ts";

type C = { user: any; s: Record<string, any>; p: Record<string, any> };
const isOwner = (u: any) => u.roles.includes("owner");
const needStaff = (u: any) => { if (!u.roles.includes("admin") && !isOwner(u)) fail("Нет доступа", 403); };
const txt = (v: unknown, max: number) => { const t = String(v ?? "").trim().slice(0, max); return t || null; };

async function rpc(fn: string, args: Record<string, unknown> = {}) {
  const { data, error } = await db.rpc(fn, args);
  if (error) fail(error.message || "Ошибка базы");
  return data;
}
// почта для входа по коду: одна почта — один профиль
function mail(v: unknown): string | null {
  const e = String(v ?? "").trim().toLowerCase();
  if (!e) return null;
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(e) || e.length > 200) fail("Проверьте адрес почты");
  return e;
}
async function setEmail(userId: string, email: string | null) {
  const { error } = await db.from("users").update({ email }).eq("id", userId);
  if (error) fail(error.code === "23505" ? "Эта почта уже привязана к другому профилю" : error.message);
}
export const linkUrl = (s: any, code: string | null) =>
  code && s.internal?.bot_username ? `https://t.me/${s.internal.bot_username}?start=link_${code}` : null;

export const peopleActions: Record<string, (c: C) => Promise<unknown>> = {
  async user_card_create({ user, s, p }) {
    needStaff(user);
    const email = mail(p.email);
    const u = await rpc("card_create", { p_first: txt(p.first_name, 80) ?? "", p_last: txt(p.last_name, 80), p_phone: txt(p.phone, 40), p_by: user.id });
    if (email) { await setEmail(u.id, email); u.email = email; }
    return { user: u, link: linkUrl(s, u.link_code) };
  },
  async user_update({ user, p }) {
    needStaff(user);
    const first = txt(p.first_name, 80);
    if (!first) fail("Укажите имя");
    const email = mail(p.email);
    const { error } = await db.from("users").update({ first_name: first, last_name: txt(p.last_name, 80), phone: txt(p.phone, 40), name_locked: true }).eq("id", p.user_id);
    if (error) fail(error.message);
    if (p.email !== undefined) await setEmail(p.user_id, email);
    return { ok: true };
  },
  async user_link({ user, s, p }) {
    needStaff(user);
    const { data: u } = await db.from("users").select("id,tg_id,link_code").eq("id", p.user_id).maybeSingle();
    if (!u) fail("Профиль не найден");
    if (u.tg_id) fail("Telegram уже привязан");
    let code = u.link_code;
    if (!code) {
      code = crypto.randomUUID().replaceAll("-", "").slice(0, 16);
      await db.from("users").update({ link_code: code }).eq("id", u.id);
    }
    return { link: linkUrl(s, code) };
  },
  async users_dupes({ user }) {
    needStaff(user);
    return await rpc("user_dupes");
  },
  async users_merge({ user, p }) {
    needStaff(user);
    if (!p.keep_id || !p.drop_id) fail("Выберите оба профиля");
    if (p.drop_id === user.id) fail("Свой профиль нельзя поглотить — выберите его основным");
    const { data: d } = await db.from("users").select("roles").eq("id", p.drop_id).maybeSingle();
    if (!d) fail("Профиль не найден");
    // роли переходят к основному профилю, поэтому сотрудников объединяет только фаундер
    if (!isOwner(user) && (d.roles.includes("admin") || d.roles.includes("owner"))) fail("Профиль сотрудника может объединить только фаундер", 403);
    await rpc("merge_users", { p_keep: p.keep_id, p_drop: p.drop_id });
    return { ok: true };
  },
};
