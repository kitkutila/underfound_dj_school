// Общие утилиты UNDERFOUND: база, Telegram, время Алматы
import { createClient, SupabaseClient } from "npm:@supabase/supabase-js@2";

export const TZ_OFFSET_H = 5; // Алматы, UTC+5
export const BOT_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN_UND_DJ") || "";

export const db: SupabaseClient<any, "school", "school"> = createClient<any, "school", "school">(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false }, db: { schema: "school" } },
);

export const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, x-init-data, x-session, authorization, apikey, x-client-info",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
  "Access-Control-Max-Age": "86400", // браузер запоминает ответ на предзапрос и не делает его перед каждым нажатием
};

export function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...cors, "Content-Type": "application/json; charset=utf-8" },
  });
}

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export function fail(msg: string, status = 400): never { throw new HttpError(status, msg); }

// ---------- Время ----------
/** Локальная дата (Алматы) YYYY-MM-DD + час → Date (UTC) */
export function localToUtc(date: string, hour: number, minute = 0): Date {
  const hh = String(hour).padStart(2, "0");
  const mm = String(minute).padStart(2, "0");
  return new Date(`${date}T${hh}:${mm}:00+05:00`);
}
/** Date → локальные компоненты Алматы */
export function local(d: Date) {
  const x = new Date(d.getTime() + TZ_OFFSET_H * 3600_000);
  return {
    date: x.toISOString().slice(0, 10),
    weekday: x.getUTCDay(),
    hour: x.getUTCHours(),
    minute: x.getUTCMinutes(),
  };
}
export function addDays(date: string, n: number): string {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export function weekdayOf(date: string): number {
  return new Date(date + "T00:00:00Z").getUTCDay();
}
export function fmtDateTime(iso: string | Date): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  const l = local(d);
  const days = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];
  const [y, m, dd] = l.date.split("-");
  return `${days[l.weekday]} ${dd}.${m} в ${String(l.hour).padStart(2, "0")}:${String(l.minute).padStart(2, "0")}`;
}

// ---------- Настройки ----------
// Настройки читаются на каждый запрос, поэтому держим копию в памяти на 20 секунд (после своей записи сбрасываем сразу)
let settingsCache: { at: number; value: Record<string, any> } | null = null;
export function dropSettingsCache() { settingsCache = null; }
export async function getSettings(): Promise<Record<string, any>> {
  if (settingsCache && Date.now() - settingsCache.at < 20_000) return settingsCache.value;
  const { data, error } = await db.from("settings").select("key,value");
  if (error) throw error;
  const out: Record<string, any> = {};
  for (const r of data ?? []) out[r.key] = r.value;
  settingsCache = { at: Date.now(), value: out };
  return out;
}

// ---------- Telegram ----------
export async function tgApi(method: string, body: Record<string, unknown>) {
  if (!BOT_TOKEN) return null;
  try {
    const r = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return await r.json();
  } catch (_e) {
    return null;
  }
}

export async function notifyUser(userId: string, text: string, withAppButton = true, query = "") {
  const { data: u } = await db.from("users").select("tg_id").eq("id", userId).maybeSingle();
  if (!u?.tg_id) return; // карточка без Telegram: писать некуда
  await notifyTg(u.tg_id, text, withAppButton, query);
}

export async function notifyTg(tgId: number, text: string, withAppButton = true, query = "") {
  const s = await getSettings();
  const base = s.internal?.app_url;
  const url = base && query ? base + (base.includes("?") ? "&" : "?") + query : base;
  const body: Record<string, unknown> = { chat_id: tgId, text, parse_mode: "HTML", disable_web_page_preview: true };
  if (withAppButton && url) {
    body.reply_markup = { inline_keyboard: [[{ text: "Открыть UNDERFOUND", web_app: { url } }]] };
  }
  await tgApi("sendMessage", body);
}

/** События, о которых уведомляют админов и фаундера: у каждого человека их можно выключить (Настройки → Уведомления) */
export const NOTIFY_EVENTS: Record<string, string> = {
  receipt: "Новые чеки на проверку", lead: "Новые заявки и записи из приложения", rental: "Аренда: запросы, отмены, переносы", rating: "Оценки аренды",
  indiv: "Индивы: без преподавателя, отмены", cert: "Сертификаты", order: "Заказы товаров", refund: "Возвраты",
  equipment: "Оборудование и замечания при приёмке", system: "Дубли профилей и привязка Telegram", digest: "Утренняя сводка",
};
/** event — тип события для настроек; go — куда открыть приложение по кнопке (pay:<id> или adm:<раздел>[:<подраздел>]) */
/** Файл в личный чат с ботом (в Telegram Mini App файлы напрямую не скачиваются) */
export async function tgSendDocument(chatId: number, filename: string, content: string, caption: string): Promise<boolean> {
  if (!BOT_TOKEN) return false;
  try {
    const fd = new FormData();
    fd.append("chat_id", String(chatId)); fd.append("caption", caption);
    fd.append("document", new Blob([content], { type: "text/csv" }), filename);
    const r = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendDocument`, { method: "POST", body: fd });
    return r.ok;
  } catch (_) { return false; }
}

export async function notifyStaff(text: string, event?: string, go?: string) {
  const { data } = await db.from("users").select("id,tg_id,roles").overlaps("roles", ["admin", "owner"]);
  const s = event ? await getSettings() : {};
  const off: Record<string, string[]> = s.notify?.off ?? {};
  for (const u of data ?? []) {
    if (!u.tg_id) continue;
    if (event && (off[u.id] ?? []).includes(event)) continue;
    await notifyTg(u.tg_id, text, true, go ? "go=" + encodeURIComponent(go) : "");
  }
}

export function esc(s: unknown): string {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// ---------- Проверка Telegram initData ----------
async function hmac(key: Uint8Array | string, msg: string): Promise<Uint8Array> {
  const k = typeof key === "string" ? new TextEncoder().encode(key) : key;
  const ck = await crypto.subtle.importKey("raw", k as BufferSource, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", ck, new TextEncoder().encode(msg)));
}
const hex = (b: Uint8Array) => Array.from(b).map((x) => x.toString(16).padStart(2, "0")).join("");

export async function verifyInitData(initData: string): Promise<Record<string, any>> {
  if (!BOT_TOKEN) fail("Бот ещё не подключён: не задан TELEGRAM_BOT_TOKEN", 503);
  if (!initData) fail("Откройте приложение через Telegram", 401);
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash) fail("Нет подписи Telegram", 401);
  params.delete("hash");
  const dcs = [...params.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join("\n");
  const secret = await hmac("WebAppData", BOT_TOKEN);
  const calc = hex(await hmac(secret, dcs));
  if (calc !== hash) fail("Подпись Telegram не прошла проверку", 401);
  const authDate = Number(params.get("auth_date") ?? 0);
  if (Date.now() / 1000 - authDate > 7 * 24 * 3600) fail("Сессия устарела, откройте приложение заново", 401);
  const user = JSON.parse(params.get("user") ?? "null");
  if (!user?.id) fail("Нет данных пользователя", 401);
  return user;
}

export async function sha256Hex(data: Uint8Array): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", data as BufferSource)));
}

/** Создать или обновить пользователя по данным Telegram, выдать роль владельца по списку */
export async function upsertTgUser(tg: { id: number; username?: string; first_name?: string; last_name?: string }) {
  const { data: existing } = await db.from("users").select("*").eq("tg_id", tg.id).maybeSingle();
  const s = await getSettings();
  const owners: string[] = (s.bootstrap?.owner_usernames ?? []).map((x: string) => x.toLowerCase());
  const isBootOwner = tg.username && owners.includes(tg.username.toLowerCase());
  if (existing) {
    const patch: Record<string, unknown> = { username: tg.username ?? null };
    // имя, заданное администратором, не перезаписываем именем из Telegram
    if (!existing.name_locked) { patch.first_name = tg.first_name ?? null; patch.last_name = tg.last_name ?? null; }
    if (isBootOwner && !existing.roles.includes("owner")) patch.roles = [...new Set([...existing.roles, "owner", "admin"])];
    const { data } = await db.from("users").update(patch).eq("id", existing.id).select("*").single();
    return data;
  }
  const { data, error } = await db.from("users").insert({
    tg_id: tg.id,
    username: tg.username ?? null,
    first_name: tg.first_name ?? null,
    last_name: tg.last_name ?? null,
    roles: isBootOwner ? ["owner", "admin"] : [],
  }).select("*").single();
  if (error) throw error;
  await auditWrite({ category: "reg", action: "register_tg", label: "Новый пользователь: вход через Telegram", subject_id: data.id, details: { username: tg.username ?? null } });
  return data;
}

// ===== Журнал действий =====
export type AuditRec = { category: string; action: string; label: string; actor_id?: string | null; subject_id?: string | null; ref_id?: string | null; amount?: number | null; details?: Record<string, unknown> | null };
/** Запись в журнал. Никогда не ломает основное действие: ошибка записи только пишется в лог функции. */
export async function auditWrite(r: AuditRec) {
  try {
    const { error } = await db.from("audit_log").insert({
      category: r.category, action: r.action, label: r.label, actor_id: r.actor_id ?? null, subject_id: r.subject_id ?? null,
      ref_id: r.ref_id ? String(r.ref_id) : null, amount: r.amount != null && !isNaN(Number(r.amount)) ? Math.round(Number(r.amount)) : null, details: r.details ?? null,
    });
    if (error) console.error("audit", error.message);
  } catch (e) { console.error("audit", (e as Error)?.message); }
}
