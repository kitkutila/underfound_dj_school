// Фоновые задачи: снятие просроченных броней, напоминания, закрытие абонементов. Вызывается pg_cron.
import { notifyDj } from "./notif.ts";
import { db, esc, fmtDateTime, getSettings, json, local, notifyStaff, notifyUser } from "./core.ts";
import { indivCron } from "./indiv.ts";
import { proposalsCron } from "./proposals.ts";
import { financeCron } from "./payouts.ts";
import { auditCron } from "./audit.ts";
import { bookingCron } from "./booking.ts";
import { notifCron } from "./notif.ts";

export async function handleCron(req: Request): Promise<Response> {
  const s = await getSettings();
  if (!s.internal?.cron_key || req.headers.get("x-cron-key") !== s.internal.cron_key) return new Response("forbidden", { status: 403 });
  const now = new Date(); const nowIso = now.toISOString();
  const log: Record<string, number> = {};

  // 1. Просроченные брони аренды
  const { data: rh } = await db.from("rentals").select("*").eq("status", "hold").lt("hold_expires_at", nowIso);
  for (const r of rh ?? []) {
    await db.from("rentals").update({ status: "expired" }).eq("id", r.id);
    if (r.payment_id) await db.from("payments").update({ status: "cancelled" }).eq("id", r.payment_id).eq("status", "awaiting_receipt");
    await notifyUser(r.renter_id, `⌛️ Бронь студии ${fmtDateTime(r.starts_at)} снята: чек не был загружен вовремя.`);
  }
  log.rentals_expired = rh?.length ?? 0;

  // 2. Просроченные переносы с доплатой: возвращаем исходный урок
  const { data: lh } = await db.from("lessons").select("*").eq("status", "hold").lt("hold_expires_at", nowIso);
  for (const l of lh ?? []) {
    await db.from("lessons").update({ status: "cancelled" }).eq("id", l.id);
    await db.from("payments").update({ status: "cancelled" }).eq("ref_id", l.id).eq("status", "awaiting_receipt");
    if (l.moved_from) {
      await db.from("lessons").update({ status: "scheduled" }).eq("id", l.moved_from).eq("status", "moved");
      if (l.subscription_id) {
        const { data: sub } = await db.from("subscriptions").select("transfers_used").eq("id", l.subscription_id).single();
        await db.from("subscriptions").update({ transfers_used: Math.max(0, (sub?.transfers_used ?? 1) - 1) }).eq("id", l.subscription_id);
      }
      await notifyUser(l.student_id, `⌛️ Перенос не подтверждён (нет чека доплаты). Урок остаётся в прежнее время.`);
    } else if (!l.subscription_id) {
      await notifyUser(l.student_id, `⌛️ Индив ${fmtDateTime(l.starts_at)} снят: чек не был загружен вовремя. Запишитесь снова в приложении.`);
      await notifyDj(l.teacher_id, `ℹ️ Индив ${fmtDateTime(l.starts_at)} снят: резидент не оплатил вовремя. Время снова свободно.`);
    }
  }
  // абонементы, записанные самостоятельно и не оплаченные вовремя: снимаем бронь целиком
  const subIds = [...new Set((lh ?? []).filter((l: any) => l.subscription_id && !l.moved_from).map((l: any) => l.subscription_id as string))];
  for (const id of subIds) {
    const { data: sub } = await db.from("subscriptions").select("*").eq("id", id).maybeSingle();
    if (!sub || sub.status !== "pending_payment") continue;
    await db.from("subscriptions").update({ status: "cancelled", cancel_reason: "Не оплачено вовремя", cancelled_at: new Date().toISOString() }).eq("id", id);
    await db.from("payments").update({ status: "cancelled" }).eq("ref_id", id).eq("status", "awaiting_receipt");
    await notifyUser(sub.student_id, `⌛️ Бронь снята: чек не был загружен вовремя. Запишитесь снова в приложении.`);
  }
  log.lesson_holds_expired = lh?.length ?? 0;

  // 3. Напоминания об уроках за 24 ч и за 2 ч
  const in24 = new Date(now.getTime() + 24 * 3600_000).toISOString();
  const in2 = new Date(now.getTime() + 2 * 3600_000).toISOString();
  const { data: r24 } = await db.from("lessons").select("*, teacher:teachers(display_name)").eq("status", "scheduled").eq("reminded_24", false)
    .gt("starts_at", new Date(now.getTime() + 3 * 3600_000).toISOString()).lte("starts_at", in24);
  for (const l of r24 ?? []) {
    await notifyUser(l.student_id, `⏰ Напоминание: завтра урок ${fmtDateTime(l.starts_at)} с ${esc(l.teacher?.display_name)}.`);
    await db.from("lessons").update({ reminded_24: true }).eq("id", l.id);
  }
  const { data: r2 } = await db.from("lessons").select("*, teacher:teachers(display_name)").eq("status", "scheduled").eq("reminded_2", false)
    .gt("starts_at", nowIso).lte("starts_at", in2);
  for (const l of r2 ?? []) {
    await notifyUser(l.student_id, `🎧 Через 2 часа урок (${fmtDateTime(l.starts_at)}). До встречи!`);
    await notifyDj(l.teacher_id, `🎧 Через 2 часа урок ${fmtDateTime(l.starts_at)}. Не забудьте приёмку кабинета.`);
    await db.from("lessons").update({ reminded_2: true, reminded_24: true }).eq("id", l.id);
  }
  log.reminders = (r24?.length ?? 0) + (r2?.length ?? 0);

  // 4. Напоминание арендаторам за 24 ч
  const { data: rr } = await db.from("rentals").select("*").eq("status", "confirmed").eq("reminded", false).gt("starts_at", nowIso).lte("starts_at", in24);
  for (const r of rr ?? []) {
    await notifyUser(r.renter_id, `⏰ Напоминание: аренда студии ${fmtDateTime(r.starts_at)}. После занятия нажмите «Закончить аренду» (можно приложить фото). Если что-то не так с оборудованием — кнопка «Проблема с оборудованием» в приложении.`);
    await db.from("rentals").update({ reminded: true }).eq("id", r.id);
  }

  // 5. Абонементы с истёкшим сроком
  const today = local(now).date;
  const { data: exp } = await db.from("subscriptions").select("id,student_id").eq("status", "active").lt("expires_on", today);
  for (const sub of exp ?? []) {
    await db.from("subscriptions").update({ status: "finished" }).eq("id", sub.id);
    await db.from("lessons").update({ status: "burned" }).eq("subscription_id", sub.id).eq("status", "scheduled").lt("starts_at", nowIso);
  }
  log.subs_finished = exp?.length ?? 0;

  // 6. Индивы: второй круг преподавателей и закрытие заявок; предложения менеджера: напоминания и снятие времени
  Object.assign(log, await indivCron(now), await proposalsCron(s, now));

  // 7. Утренняя сводка персоналу (в 9:xx по Алматы, один раз)
  const l = local(now);
  if (l.hour === 9 && l.minute < 5) {
    const { count: pend } = await db.from("payments").select("id", { count: "exact", head: true }).eq("status", "pending");
    const { count: leads } = await db.from("leads").select("id", { count: "exact", head: true }).eq("status", "new");
    if ((pend ?? 0) + (leads ?? 0) > 0) await notifyStaff(`☀️ Доброе утро! Чеков на проверке: ${pend ?? 0}, новых заявок: ${leads ?? 0}.`, "digest", "adm:home");
  }
  // 8. Недельная сводка и напоминания о выплатах фаундерам
  try { Object.assign(log, await financeCron(s, now)); } catch (e) { console.error("finance cron", (e as Error)?.message); }
  try { Object.assign(log, await bookingCron(s, now)); } catch (e) { console.error("booking cron", (e as Error)?.message); }
  try { Object.assign(log, await notifCron(now)); } catch (e) { console.error("notif cron", (e as Error)?.message); }
  try { Object.assign(log, await auditCron(s, now)); } catch (e) { console.error("audit cron", (e as Error)?.message); }
  return json({ ok: true, ...log });
}
