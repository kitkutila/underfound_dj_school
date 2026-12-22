// UNDERFOUND: скидки. Разницу между ценой и суммой к оплате несёт школа (обычная скидка или промо-ученик) либо преподаватель.
// Школа: преподаватель получает свою долю от полной цены; если оплаты ученика на неё не хватает, школа доплачивает из своих.
// Преподаватель: скидка вычитается из его доли, но только после его согласия. Пока согласия нет или он отказался, разницу несёт школа.
import { db, esc, fail, fmtDateTime, getSettings, notifyStaff, tgApi } from "./core.ts";
import { privateFee, teacherPct } from "./pricing.ts";

type Ctx = { user: any; s: Record<string, any>; p: Record<string, any> };
export const DISCOUNT_BY = ["school", "teacher", "promo"];
export const DISCOUNT_LBL: Record<string, string> = { school: "скидка от школы", teacher: "скидка от преподавателя", promo: "промо-ученик" };
const money = (n: number) => `${Math.round(n).toLocaleString("ru-RU")} ₸`;
const nameOf = (u: any) => [u?.first_name, u?.last_name].filter(Boolean).join(" ") || (u?.username ? "@" + u.username : "—");

/** Цена и сумма к оплате → поля скидки. Сумма не ниже цены считается ценой (наценка), скидки нет. */
export function discountOf(list: number, amountRaw: unknown, byRaw: unknown) {
  const listed = Math.max(0, Math.round(Number(list) || 0));
  const given = amountRaw != null && amountRaw !== "" && !isNaN(Number(amountRaw));
  const amount = given ? Math.max(0, Math.round(Number(amountRaw))) : listed;
  if (amount >= listed) return { amount, list_price: amount, discount_by: null, discount_amount: 0, discount_status: null };
  const by = DISCOUNT_BY.includes(String(byRaw)) ? String(byRaw) : "school";
  return { amount, list_price: listed, discount_by: by, discount_amount: listed - amount, discount_status: by === "teacher" ? "pending" : null };
}

/** Что теряет преподаватель при своей скидке: было и станет */
async function teacherLoss(s: any, kind: "sub" | "lesson", row: any) {
  const { data: t } = await db.from("teachers").select("user_id,pay_pct,private_fee").eq("user_id", row.teacher_id).maybeSingle();
  const was = kind === "lesson" ? Number(row.teacher_fee ?? privateFee(s, t))
    : Math.round(Number(row.list_price ?? 0) * (row.kind === "trial" ? 100 : Number(row.teacher_pct ?? teacherPct(s, t))) / 100);
  return { was, now: Math.max(0, was - Number(row.discount_amount ?? 0)) };
}
async function describe(s: any, kind: "sub" | "lesson", row: any) {
  const { data: st } = await db.from("users").select("first_name,last_name,username").eq("id", row.student_id).maybeSingle();
  const what = kind === "lesson" ? `индив ${fmtDateTime(row.starts_at)}` : row.kind === "trial" ? "пробный урок" : `абонемент ${row.lessons_total} уроков`;
  const loss = await teacherLoss(s, kind, row);
  return { kind, id: row.id, student: nameOf(st), what, discount: row.discount_amount, was: loss.was, now: loss.now };
}

/** Просим согласие преподавателя на скидку за его счёт: кнопки в боте, плюс блок в его кабинете */
export async function askTeacherDiscount(kind: "sub" | "lesson", row: any) {
  if (row?.discount_by !== "teacher" || row.discount_status !== "pending") return;
  try {
    const s = await getSettings();
    const d = await describe(s, kind, row);
    const { data: u } = await db.from("users").select("tg_id").eq("id", row.teacher_id).maybeSingle();
    if (!u?.tg_id) return void await notifyStaff(`⚠️ Скидка за счёт преподавателя ждёт его согласия, но у него нет Telegram: ${esc(d.student)}, ${d.what}. Он может ответить в своём кабинете.`);
    const k = kind === "sub" ? "s" : "l";
    await tgApi("sendMessage", {
      chat_id: u.tg_id, parse_mode: "HTML",
      text: `🤝 <b>Скидка за ваш счёт</b>\n${esc(d.student)} · ${d.what}\nСкидка: ${money(d.discount)}\nВаша выплата: <b>${money(d.now)}</b> вместо ${money(d.was)}\n\nСогласны? Пока вы не ответили, скидку оплачивает школа.`,
      reply_markup: { inline_keyboard: [[{ text: "✅ Согласен", callback_data: `dsc:y.${k}.${row.id}` }, { text: "❌ Не согласен", callback_data: `dsc:n.${k}.${row.id}` }]] },
    });
  } catch (e) { console.error("askTeacherDiscount", e); }
}

export function makeDiscounts(H: any) {
  return {
    /** Скидки за счёт преподавателя, которые ждут его решения */
    async discount_pending({ user, s }: Ctx) {
      H.need(user, "teacher");
      const [{ data: subs }, { data: ls }] = await Promise.all([
        db.from("subscriptions").select("*").eq("teacher_id", user.id).eq("discount_by", "teacher").eq("discount_status", "pending").in("status", ["pending_payment", "active"]),
        db.from("lessons").select("*").eq("teacher_id", user.id).eq("discount_by", "teacher").eq("discount_status", "pending").is("subscription_id", null).in("status", ["scheduled", "hold"]),
      ]);
      const out = [];
      for (const x of subs ?? []) out.push(await describe(s, "sub", x));
      for (const x of ls ?? []) out.push(await describe(s, "lesson", x));
      return out;
    },
    /** Решение преподавателя: согласен — скидка вычитается из его выплаты; нет — её оплачивает школа */
    async discount_decide({ user, s, p }: Ctx) {
      H.need(user, "teacher");
      const kind = p.kind === "lesson" ? "lesson" : "sub";
      const table = kind === "lesson" ? "lessons" : "subscriptions";
      const { data: row } = await db.from(table).select("*").eq("id", p.id).maybeSingle();
      if (!row || row.teacher_id !== user.id || row.discount_by !== "teacher") fail("Скидка не найдена", 404);
      if (row.discount_status !== "pending") fail("Решение уже принято");
      const status = p.agree ? "agreed" : "declined";
      const { data: upd } = await db.from(table).update({ discount_status: status, discount_decided_at: new Date().toISOString() }).eq("id", row.id).eq("discount_status", "pending").select("id");
      if (!upd?.length) fail("Решение уже принято");
      const d = await describe(s, kind, row);
      await notifyStaff(p.agree
        ? `🤝 Преподаватель согласился на скидку за свой счёт: ${esc(d.student)}, ${d.what}, ${money(d.discount)}.`
        : `⚠️ Преподаватель <b>не согласился</b> на скидку за свой счёт: ${esc(d.student)}, ${d.what}, ${money(d.discount)}. Скидку оплачивает школа. Если это не подходит, отмените запись и оформите заново.`);
      return { ok: true, status, student: d.student, what: d.what, amount: d.discount };
    },
  };
}
