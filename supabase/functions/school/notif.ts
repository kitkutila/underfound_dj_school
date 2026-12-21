// UNDERFOUND: уведомления преподавателям с учётом доставки.
// Важные («новый урок», перенос, отмена, предложение) требуют подтверждения кнопкой; информационные считаются прочитанными, когда человек открыл приложение по кнопке.
// Если Telegram не доставил: повторы через 1, 5 и 30 минут, затем письмо на почту и сообщение владельцам. Неподтверждённое важное напоминаем через 3 часа, через 12 часов говорим владельцам.
import { addDays, db, esc, fail, getSettings, local, localToUtc, notifyUser, tgApi } from "./core.ts";

type Ctx = { user: any; s: Record<string, any>; p: Record<string, any> };
const RETRY_MIN = [1, 5, 30];
const REMIND_H = 3, ALERT_H = 12, KEEP_DAYS = 90;
const mailKey = () => Deno.env.get("RESEND_API_KEY") || "";
const nameOf = (u: any) => [u?.first_name, u?.last_name].filter(Boolean).join(" ") || (u?.username ? "@" + u.username : "—");
const plain = (t: string) => t.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const isNight = (d: Date) => { const h = local(d).hour; return h >= 23 || h < 9; };
const nextMorning = (d: Date) => { const l = local(d); return localToUtc(l.hour < 9 ? l.date : addDays(l.date, 1), 9); };

async function appKeyboard(n: { id: string; kind: string; go: string | null }, withAck: boolean) {
  const s = await getSettings();
  const base: string | undefined = s.internal?.app_url;
  const rows: any[] = [];
  if (withAck) rows.push([{ text: "✅ Подтверждаю", callback_data: "ack:" + n.id }]);
  if (base) {
    const url = base + (base.includes("?") ? "&" : "?") + "n=" + n.id + (n.go ? "&go=" + encodeURIComponent(n.go) : "");
    rows.push([{ text: "Открыть UNDERFOUND", web_app: { url } }]);
  }
  return rows.length ? { inline_keyboard: rows } : undefined;
}

async function sendMail(email: string, subject: string, text: string): Promise<boolean> {
  if (!mailKey() || !email) return false;
  try {
    const from = Deno.env.get("MAIL_FROM") || "UNDERFOUND <login@underfound.school>";
    const r = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${mailKey()}`, "Content-Type": "application/json" }, body: JSON.stringify({ from, to: [email], subject, text }) });
    return r.ok;
  } catch (_) { return false; }
}

async function owners(): Promise<string[]> {
  const { data } = await db.from("users").select("id").contains("roles", ["owner"]);
  return (data ?? []).map((x: any) => x.id);
}

/** Письмо-копия важного уведомления */
async function mailCopy(n: any): Promise<boolean> {
  if (n.email_sent_at) return true;
  const { data: u } = await db.from("users").select("email").eq("id", n.user_id).maybeSingle();
  const ok = await sendMail(u?.email ?? "", "UNDERFOUND: важное уведомление", `${plain(n.text)}\n\nОткройте приложение UNDERFOUND и подтвердите, что увидели.`);
  if (ok) await db.from("notif_log").update({ email_sent_at: new Date().toISOString() }).eq("id", n.id);
  return ok;
}

/** Не удалось доставить окончательно: письмо на почту и сообщение владельцам (только для важных) */
async function giveUp(n: any, reason: string) {
  await db.from("notif_log").update({ status: "failed", last_error: reason.slice(0, 200) }).eq("id", n.id);
  if (n.kind !== "important" || n.manager_alerted) return;
  const mailed = await mailCopy(n);
  const { data: u } = await db.from("users").select("first_name,last_name,username").eq("id", n.user_id).maybeSingle();
  for (const o of await owners()) await notifyUser(o, `⚠️ Важное уведомление не дошло в Telegram: <b>${esc(nameOf(u))}</b> (${esc(reason.slice(0, 80))}). ${mailed ? "Копия отправлена на почту." : "Почты нет или письмо не ушло: свяжитесь лично."}\n\n${n.text.slice(0, 300)}`, false);
  await db.from("notif_log").update({ manager_alerted: true }).eq("id", n.id);
}

/** Одна попытка отправки записи журнала */
async function attempt(id: string) {
  const { data: n } = await db.from("notif_log").select("*").eq("id", id).maybeSingle();
  if (!n || n.status !== "pending") return;
  const [{ data: u }, { data: pr }] = await Promise.all([db.from("users").select("tg_id").eq("id", n.user_id).maybeSingle(), db.from("notif_prefs").select("*").eq("user_id", n.user_id).maybeSingle()]);
  const now = new Date();
  const quiet = !!pr?.quiet_night && isNight(now);
  if (quiet && n.kind === "info") { await db.from("notif_log").update({ next_try_at: nextMorning(now).toISOString() }).eq("id", id); return; }
  if (!u?.tg_id) return await giveUp(n, "нет Telegram");
  const r = await tgApi("sendMessage", { chat_id: u.tg_id, text: n.text, parse_mode: "HTML", disable_web_page_preview: true, disable_notification: quiet, reply_markup: await appKeyboard(n, n.kind === "important") });
  if (r?.ok) {
    await db.from("notif_log").update({ status: "sent", attempts: n.attempts + 1, sent_at: now.toISOString(), tg_message_id: r.result?.message_id ?? null, last_error: null }).eq("id", id);
    return;
  }
  const code = r?.error_code as number | undefined;
  const reason = r ? `Telegram ${code}: ${String(r.description ?? "").slice(0, 100)}` : "нет связи с Telegram";
  const permanent = code === 403 || code === 400;
  const tries = n.attempts + 1;
  if (permanent || tries > RETRY_MIN.length) {
    await db.from("notif_log").update({ attempts: tries }).eq("id", id);
    return await giveUp({ ...n, attempts: tries }, reason);
  }
  await db.from("notif_log").update({ attempts: tries, last_error: reason.slice(0, 200), next_try_at: new Date(Date.now() + RETRY_MIN[tries - 1] * 60_000).toISOString() }).eq("id", id);
}

/** Уведомление преподавателю с учётом доставки. important: нужно подтвердить кнопкой; иначе достаточно открыть приложение */
export async function notifyDj(userId: string, text: string, opts: { important?: boolean; go?: string } = {}) {
  const { data: n } = await db.from("notif_log").insert({ user_id: userId, kind: opts.important ? "important" : "info", text, go: opts.go ?? null }).select("*").single();
  if (!n) return;
  try {
    await attempt(n.id);
    if (opts.important) {
      const { data: pr } = await db.from("notif_prefs").select("email_dup").eq("user_id", userId).maybeSingle();
      if (pr?.email_dup) await mailCopy(n);
    }
  } catch (e) { console.error("notifyDj", e); }
}

/** Подтверждение важного (кнопкой в боте или в приложении) */
export async function ackNotif(id: string, userId: string): Promise<boolean> {
  const { data: n } = await db.from("notif_log").select("*").eq("id", id).eq("user_id", userId).eq("kind", "important").maybeSingle();
  if (!n) return false;
  if (n.status !== "confirmed") {
    await db.from("notif_log").update({ status: "confirmed", confirmed_at: new Date().toISOString(), opened_at: n.opened_at ?? new Date().toISOString() }).eq("id", id);
    if (n.tg_message_id) {
      const { data: u } = await db.from("users").select("tg_id").eq("id", userId).maybeSingle();
      if (u?.tg_id) await tgApi("editMessageText", { chat_id: u.tg_id, message_id: n.tg_message_id, text: n.text + "\n\n✅ Подтверждено", parse_mode: "HTML", disable_web_page_preview: true });
    }
  }
  return true;
}

/** Фоновая обработка: повторы, напоминания, оповещение владельцев, чистка */
export async function notifCron(now: Date): Promise<Record<string, number>> {
  const iso = now.toISOString(), out: Record<string, number> = {};
  const { data: due } = await db.from("notif_log").select("id").eq("status", "pending").lte("next_try_at", iso).limit(50);
  for (const d of due ?? []) { try { await attempt(d.id); } catch (e) { console.error("retry", e); } }
  out.retries = due?.length ?? 0;
  const { data: rem } = await db.from("notif_log").select("*").eq("kind", "important").in("status", ["sent", "opened"]).eq("remind_count", 0).lt("sent_at", new Date(now.getTime() - REMIND_H * 3600_000).toISOString()).limit(30);
  for (const n of rem ?? []) {
    const { data: u } = await db.from("users").select("tg_id").eq("id", n.user_id).maybeSingle();
    if (u?.tg_id) await tgApi("sendMessage", { chat_id: u.tg_id, text: "🔔 Напоминание: подтвердите, что увидели.\n\n" + n.text, parse_mode: "HTML", disable_web_page_preview: true, reply_markup: await appKeyboard(n, true) });
    await db.from("notif_log").update({ remind_count: 1 }).eq("id", n.id);
  }
  out.reminders = rem?.length ?? 0;
  const { data: al } = await db.from("notif_log").select("*").eq("kind", "important").neq("status", "confirmed").eq("manager_alerted", false).lt("created_at", new Date(now.getTime() - ALERT_H * 3600_000).toISOString()).limit(30);
  for (const n of al ?? []) {
    const { data: u } = await db.from("users").select("first_name,last_name,username").eq("id", n.user_id).maybeSingle();
    for (const o of await owners()) await notifyUser(o, `⚠️ <b>${esc(nameOf(u))}</b> не подтвердил(а) важное уведомление уже ${ALERT_H} ч:\n\n${n.text.slice(0, 300)}`, false);
    await db.from("notif_log").update({ manager_alerted: true }).eq("id", n.id);
  }
  out.alerts = al?.length ?? 0;
  await db.from("notif_log").delete().lt("created_at", new Date(now.getTime() - KEEP_DAYS * 86400_000).toISOString());
  return out;
}

export function makeNotif(H: any) {
  return {
    /** Человек открыл приложение по кнопке из уведомления: информационное считается прочитанным */
    async notif_open({ user, p }: Ctx) {
      if (!p.id) return { ok: true };
      await db.from("notif_log").update({ status: "opened", opened_at: new Date().toISOString() }).eq("id", p.id).eq("user_id", user.id).in("status", ["pending", "sent", "failed"]);
      return { ok: true };
    },
    async notif_ack({ user, p }: Ctx) {
      if (!(await ackNotif(String(p.id), user.id))) fail("Уведомление не найдено", 404);
      return { ok: true };
    },
    /** Важные, которые ещё не подтверждены */
    async notif_pending({ user }: Ctx) {
      const since = new Date(Date.now() - 14 * 86400_000).toISOString();
      const { data } = await db.from("notif_log").select("id,text,created_at,status").eq("user_id", user.id).eq("kind", "important").neq("status", "confirmed").gte("created_at", since).order("created_at", { ascending: false }).limit(20);
      return data ?? [];
    },
    async notif_prefs_get({ user }: Ctx) {
      const [{ data: pr }, { data: u }] = await Promise.all([db.from("notif_prefs").select("*").eq("user_id", user.id).maybeSingle(), db.from("users").select("email").eq("id", user.id).maybeSingle()]);
      return { email: u?.email ?? null, email_dup: !!pr?.email_dup, quiet_night: !!pr?.quiet_night };
    },
    async notif_prefs_set({ user, p }: Ctx) {
      const { data: pr } = await db.from("notif_prefs").select("*").eq("user_id", user.id).maybeSingle();
      const row = { user_id: user.id, email_dup: p.email_dup == null ? !!pr?.email_dup : !!p.email_dup, quiet_night: p.quiet_night == null ? !!pr?.quiet_night : !!p.quiet_night, updated_at: new Date().toISOString() };
      await db.from("notif_prefs").upsert(row);
      return { ok: true };
    },
    /** Для админов: что доставлено, что нет, кто не подтвердил */
    async notif_overview({ user }: Ctx) {
      H.need(user, "admin", "owner");
      const { data } = await db.from("notif_log").select("id,user_id,kind,status,attempts,last_error,created_at,confirmed_at,opened_at,email_sent_at,text").order("created_at", { ascending: false }).limit(100);
      const ids = [...new Set((data ?? []).map((x: any) => x.user_id))];
      const { data: us } = ids.length ? await db.from("users").select("id,first_name,last_name,username").in("id", ids) : { data: [] };
      const nm = (id: string) => nameOf((us ?? []).find((u: any) => u.id === id));
      const rows = (data ?? []).map((x: any) => ({ ...x, who: nm(x.user_id), text: plain(x.text).slice(0, 140) }));
      return { rows, unconfirmed: rows.filter((x: any) => x.kind === "important" && x.status !== "confirmed").length, failed: rows.filter((x: any) => x.status === "failed").length };
    },
  } as Record<string, (c: Ctx) => Promise<unknown>>;
}
