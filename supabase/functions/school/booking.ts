// UNDERFOUND: бронь времени на абонемент. Бесплатная бронь держится, пока на это время не появится интерес;
// тогда у держателя сутки, чтобы закрепить время предоплатой (30%) или отказаться. Остаток вносится не позже чем за сутки до первого урока.
import { notifyDj } from "./notif.ts";
import { addDays, db, esc, fail, fmtDateTime, getSettings, local, localToUtc, notifyStaff, notifyUser } from "./core.ts";
import { bookingCfg, buildCombos, createFreeBooking } from "./selfsub.ts";

type Ctx = { user: any; s: Record<string, any>; p: Record<string, any> };
const money = (n: number) => `${Math.round(n).toLocaleString("ru-RU")} ₸`;
const dmy = (d: string) => d.split("-").reverse().join(".");
const nameOf = (u: any) => [u?.first_name, u?.last_name].filter(Boolean).join(" ") || (u?.username ? "@" + u.username : "Ученик");

let HH: any = null;

/** Бронь закрыта: уроки и неоплаченные платежи отменены */
async function closeSub(sub: any, reason: string) {
  const now = new Date().toISOString();
  await db.from("subscriptions").update({ status: "cancelled", cancel_reason: reason, cancelled_at: now }).eq("id", sub.id).eq("status", "pending_payment");
  await db.from("lessons").update({ status: "cancelled" }).eq("subscription_id", sub.id).in("status", ["hold", "scheduled"]);
  await db.from("payments").update({ status: "cancelled" }).eq("ref_id", sub.id).eq("purpose", "subscription").eq("status", "awaiting_receipt");
}

/** Предоплата возвращается, если до начала занятий осталось 14 дней и больше */
export function prepayRefundByRule(s: any, sub: any): number {
  const cfg = bookingCfg(s);
  const days = Math.round((new Date(sub.starts_on + "T00:00:00Z").getTime() - new Date(local(new Date()).date + "T00:00:00Z").getTime()) / 86400_000);
  return days >= cfg.refund_days ? (sub.prepay_amount ?? 0) : 0;
}

/** Освободилось время: первый в очереди получает бесплатную бронь, ему и менеджеру приходит уведомление */
async function promote(s: any) {
  const { data: waiting } = await db.from("booking_queue").select("*").eq("status", "waiting").order("created_at");
  if (!(waiting ?? []).length) return 0;
  const today = local(new Date()).date;
  let n = 0;
  for (const w of waiting!) {
    if (w.start_date <= today) {
      await db.from("booking_queue").update({ status: "expired", closed_at: new Date().toISOString() }).eq("id", w.id);
      await notifyUser(w.student_id, `⌛ Очередь на время сгорела: дата старта ${dmy(w.start_date)} уже наступила. Выберите новое время в приложении.`);
      continue;
    }
    const { data: has } = await db.from("subscriptions").select("id").eq("student_id", w.student_id).eq("status", "pending_payment").eq("kind", "subscription").limit(1);
    if ((has ?? []).length) continue;
    const all = await buildCombos(s, HH, 8);
    const c = all.find((x) => x.teacher_id === w.teacher_id && x.day_pair === w.day_pair && x.hour === w.start_hour && x.start_date === w.start_date && !x.contested);
    if (!c) continue;
    const sub = await createFreeBooking(s, HH, w.student_id, c);
    await db.from("booking_queue").update({ status: "promoted", closed_at: new Date().toISOString() }).eq("id", w.id);
    const cfg = bookingCfg(s);
    await notifyUser(w.student_id, `🎉 Время освободилось и закреплено за вами бесплатной бронью: ${esc(c.teacher)} · ${fmtDateTime(localToUtc(c.start_date, c.hour))}.\nЗакрепите его предоплатой <b>${money(sub.prepay_amount ?? 0)}</b> (${cfg.prepay_pct}%) во вкладке «Курс». Если на это время появится другой желающий, у вас будет ${cfg.contest_hours} ч.`);
    const { data: u } = await db.from("users").select("first_name,last_name,username").eq("id", w.student_id).maybeSingle();
    await notifyStaff(`✅ Из очереди выдана бронь: <b>${esc(nameOf(u))}</b> · ${esc(c.teacher)} · ${fmtDateTime(localToUtc(c.start_date, c.hour))}`, "lead", "adm:course");
    n++;
  }
  return n;
}

export function makeBooking(H: any) {
  HH = H;
  const actions: Record<string, (c: Ctx) => Promise<unknown>> = {
    /** Закрепить бронь: создаём платёж на предоплату, чек загружается как обычно */
    async booking_prepay_start({ user, p }) {
      const { data: sub } = await db.from("subscriptions").select("*").eq("id", p.id).maybeSingle();
      if (!sub || sub.student_id !== user.id) fail("Бронь не найдена", 404);
      if (sub.status !== "pending_payment" || !["free", "prepay_wait"].includes(sub.booking ?? "")) fail("Эта бронь уже закреплена или закрыта");
      if (sub.prepay_payment_id) {
        const { data: ex } = await db.from("payments").select("*").eq("id", sub.prepay_payment_id).maybeSingle();
        if (ex && ["awaiting_receipt", "pending", "rejected"].includes(ex.status)) return { payment: ex };
      }
      const amount = sub.prepay_amount ?? Math.round((sub.total_amount ?? 0) * bookingCfg({}).prepay_pct / 100);
      if (!(amount > 0)) fail("Не удалось определить сумму предоплаты. Напишите менеджеру.");
      const pay = await H.createPayment(user.id, "subscription", amount, sub.id);
      await db.from("payments").update({ part: "prepay" }).eq("id", pay.id);
      await db.from("subscriptions").update({ payment_id: pay.id, prepay_payment_id: pay.id }).eq("id", sub.id);
      return { payment: { ...pay, part: "prepay" } };
    },

    /** Отказ от брони или отмена до начала обучения; предоплата возвращается по правилу */
    async booking_decline({ user, s, p }) {
      const { data: sub } = await db.from("subscriptions").select("*").eq("id", p.id).maybeSingle();
      if (!sub || sub.student_id !== user.id) fail("Бронь не найдена", 404);
      if (sub.status !== "pending_payment" || !sub.booking) fail("Эту запись отменяет администратор. Напишите менеджеру.");
      if (sub.payment_id) {
        const { data: cur } = await db.from("payments").select("status,part").eq("id", sub.payment_id).maybeSingle();
        if (cur?.status === "pending") fail("Ваш чек на проверке. Напишите менеджеру, он поможет с отменой.");
      }
      let refund: any = null;
      if (sub.booking === "prepaid" && sub.prepay_payment_id) {
        const amount = prepayRefundByRule(s, sub);
        refund = await H.refundForPayment(sub.prepay_payment_id, "subscription", sub.id, amount, "Отказ от брони", user.id);
        await closeSub(sub, "Отказ ученика после предоплаты");
        await notifyStaff(`↩️ Ученик отказался от брони после предоплаты: <b>${esc(nameOf(user))}</b>. ${amount > 0 ? `Предоплата ${money(amount)} подлежит возврату.` : "До начала меньше " + bookingCfg(s).refund_days + " дней: предоплата не возвращается."}`, "refund", "adm:course");
      } else {
        await closeSub(sub, "Отказ от брони");
        await notifyStaff(`↩️ Ученик отказался от брони: <b>${esc(nameOf(user))}</b> · ${fmtDateTime(localToUtc(sub.starts_on, sub.start_hour))}`, "lead", "adm:course");
      }
      try { await promote(s); } catch (e) { console.error("promote", (e as Error)?.message); }
      return { ok: true, refund_amount: refund?.amount ?? 0 };
    },

    async queue_cancel({ user, p }) {
      await db.from("booking_queue").update({ status: "cancelled", closed_at: new Date().toISOString() }).eq("id", p.id).eq("student_id", user.id).eq("status", "waiting");
      return { ok: true };
    },

    /** Админ: бронь и очередь для панели */
    async booking_overview({ user }) {
      H.need(user, "admin", "owner");
      const { data: subs } = await db.from("subscriptions").select("id,student_id,teacher_id,starts_on,start_hour,booking,contest_deadline,rest_due_at,prepay_amount,total_amount").eq("status", "pending_payment").not("booking", "is", null).order("starts_on");
      const { data: q } = await db.from("booking_queue").select("*").eq("status", "waiting").order("created_at");
      const uids = [...new Set([...(subs ?? []).map((x: any) => x.student_id), ...(q ?? []).map((x: any) => x.student_id)])];
      const { data: us } = uids.length ? await db.from("users").select("id,first_name,last_name,username").in("id", uids) : { data: [] };
      const tids = [...new Set([...(subs ?? []).map((x: any) => x.teacher_id), ...(q ?? []).map((x: any) => x.teacher_id)])];
      const { data: ts } = tids.length ? await db.from("teachers").select("user_id,display_name").in("user_id", tids) : { data: [] };
      const un = (id: string) => nameOf((us ?? []).find((u: any) => u.id === id));
      const tn = (id: string) => (ts ?? []).find((t: any) => t.user_id === id)?.display_name ?? "—";
      return {
        bookings: (subs ?? []).map((x: any) => ({ ...x, student: un(x.student_id), teacher: tn(x.teacher_id) })),
        queue: (q ?? []).map((x: any) => ({ ...x, student: un(x.student_id), teacher: tn(x.teacher_id) })),
      };
    },
  };

  return {
    actions,
    promote: async () => await promote(await getSettings()),
    prepayRefundByRule: async (sub: any) => prepayRefundByRule(await getSettings(), sub),
    /** Предоплата подтверждена: время закреплено, создаём платёж на остаток */
    async afterPrepay(s: any, pay: any): Promise<string> {
      const { data: sub } = await db.from("subscriptions").select("*").eq("id", pay.ref_id).single();
      const cfg = bookingCfg(s);
      const rest = Math.max(0, (sub.total_amount ?? 0) - pay.amount);
      const first = localToUtc(sub.starts_on, sub.start_hour);
      // обычно за сутки до первого урока; если запись срочная, даём 12 часов, но не позже чем за 2 часа до урока
      const due = new Date(Math.max(first.getTime() - cfg.rest_hours_before * 3600_000, Math.min(first.getTime() - 2 * 3600_000, Date.now() + 12 * 3600_000)));
      await db.from("lessons").update({ status: "scheduled", hold_expires_at: null }).eq("subscription_id", sub.id).eq("status", "hold");
      let restPay: any = null;
      if (rest > 0) { restPay = await H.createPayment(sub.student_id, "subscription", rest, sub.id); await db.from("payments").update({ part: "rest" }).eq("id", restPay.id); }
      await db.from("subscriptions").update({
        booking: restPay ? "prepaid" : "full", prepay_payment_id: pay.id, payment_id: restPay?.id ?? pay.id, rest_due_at: restPay ? due.toISOString() : null, contest_deadline: null,
        ...(restPay ? {} : { status: "active", expires_on: addDays(sub.starts_on, s.schedule.subscription_days) }),
      }).eq("id", sub.id);
      const { data: waiting } = await db.from("booking_queue").select("student_id").eq("status", "waiting").eq("holder_sub_id", sub.id);
      for (const w of waiting ?? []) await notifyUser(w.student_id, `ℹ️ Время, на которое вы встали в очередь, закреплено предоплатой. Вы остаётесь в очереди на случай, если оно освободится, или выберите другое время в приложении.`);
      await notifyDj(sub.teacher_id, `👤 Новый резидент (предоплата внесена). Первый урок: ${fmtDateTime(first)}`, { important: true });
      return `✅ Предоплата ${pay.amount.toLocaleString("ru-RU")} ₸ подтверждена. Время закреплено за вами.${restPay ? `\nОстаток <b>${money(rest)}</b> нужно внести до <b>${fmtDateTime(due)}</b> (за ${cfg.rest_hours_before} ч до первого урока). Оплата во вкладке «Курс».` : ""}`;
    },
  };
}

/** Плановые задачи: сутки на ответ держателю, напоминания, остаток, сгоревшая очередь */
export async function bookingCron(s: Record<string, any>, now: Date) {
  if (!HH) return {};
  const cfg = bookingCfg(s), out: Record<string, number> = { booking_released: 0, booking_reminders: 0 };
  const nowIso = now.toISOString();
  // 1. Бронь без предоплаты: сутки вышли, либо до первого урока осталось меньше суток
  const { data: soft } = await db.from("subscriptions").select("*").eq("status", "pending_payment").in("booking", ["free", "prepay_wait"]);
  let freed = false;
  for (const sub of soft ?? []) {
    const first = localToUtc(sub.starts_on, sub.start_hour).getTime();
    let payStatus: string | null = null;
    if (sub.prepay_payment_id) { const { data: pp } = await db.from("payments").select("status").eq("id", sub.prepay_payment_id).maybeSingle(); payStatus = pp?.status ?? null; }
    const paying = payStatus === "pending" || payStatus === "approved";
    if (paying) continue; // чек на проверке: время не снимаем
    const expired = sub.booking === "prepay_wait" && sub.contest_deadline && new Date(sub.contest_deadline).getTime() < now.getTime();
    const tooLate = first - now.getTime() < cfg.free_release_hours * 3600_000;
    if (expired || tooLate) {
      await closeSub(sub, expired ? "Предоплата не внесена в срок" : "До первого урока осталось мало времени, предоплата не внесена");
      await notifyUser(sub.student_id, `⌛ Бронь снята: ${expired ? `предоплата не внесена в течение ${cfg.contest_hours} ч` : "до первого урока осталось меньше ${cfg.free_release_hours} ч, а предоплаты нет"}. Выберите время заново в приложении.`);
      out.booking_released++; freed = true;
    } else if (sub.booking === "prepay_wait" && sub.contest_deadline && !sub.contest_reminded && new Date(sub.contest_deadline).getTime() - now.getTime() < 3 * 3600_000) {
      await notifyUser(sub.student_id, `⏰ Осталось меньше 3 часов: закрепите бронь предоплатой ${money(sub.prepay_amount ?? 0)} или откажитесь, иначе она снимется (до ${fmtDateTime(sub.contest_deadline)}).`);
      await db.from("subscriptions").update({ contest_reminded: true }).eq("id", sub.id);
      out.booking_reminders++;
    }
  }
  // 2. Остаток 70%
  const { data: pre } = await db.from("subscriptions").select("*").eq("status", "pending_payment").eq("booking", "prepaid");
  for (const sub of pre ?? []) {
    if (!sub.rest_due_at || !sub.payment_id) continue;
    const { data: rp } = await db.from("payments").select("status,amount").eq("id", sub.payment_id).maybeSingle();
    if (!rp || ["pending", "approved"].includes(rp.status)) continue;
    const due = new Date(sub.rest_due_at).getTime();
    if (!sub.rest_reminded && due - now.getTime() < 24 * 3600_000) {
      await notifyUser(sub.student_id, `💳 Напоминание: остаток <b>${money(rp.amount)}</b> за абонемент нужно внести до <b>${fmtDateTime(sub.rest_due_at)}</b>.`);
      await db.from("subscriptions").update({ rest_reminded: true }).eq("id", sub.id); out.booking_reminders++;
    }
    if (!sub.rest_overdue_notified && due < now.getTime()) {
      const { data: u } = await db.from("users").select("first_name,last_name,username").eq("id", sub.student_id).maybeSingle();
      await notifyUser(sub.student_id, `❗️ Срок оплаты остатка (${money(rp.amount)}) прошёл. Оплатите как можно скорее или напишите менеджеру, иначе мы не сможем сохранить время.`);
      await notifyStaff(`❗️ Остаток не оплачен в срок: <b>${esc(nameOf(u))}</b>, ${money(rp.amount)}, первый урок ${fmtDateTime(localToUtc(sub.starts_on, sub.start_hour))}. Решите вручную: напомнить или отменить.`, "receipt", "adm:course");
      await db.from("subscriptions").update({ rest_overdue_notified: true }).eq("id", sub.id);
    }
  }
  // 3. Очередь: раз в час и после освобождения времени
  const l = local(now);
  if (freed || l.minute < 5) { try { out.booking_promoted = await promote(s); } catch (e) { console.error("promote", (e as Error)?.message); } }
  return out;
}
