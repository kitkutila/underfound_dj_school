// UNDERFOUND: выплаты преподавателям (1 или 2 раза в месяц), авансы, недельная сводка и напоминания фаундерам.
import { addDays, db, esc, fail, local, notifyUser } from "./core.ts";
import { financeReport, payrollFor } from "./fin.ts";

type U = { id: string; roles: string[] } & Record<string, any>;
type Ctx = { user: U; s: Record<string, any>; p: Record<string, any> };
const has = (u: U, ...r: string[]) => r.some((x) => u.roles.includes(x));
const need = (u: U, ...r: string[]) => { if (!has(u, ...r)) fail("Нет доступа", 403); };
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const uname = (u: any) => [u?.first_name, u?.last_name].filter(Boolean).join(" ") || (u?.username ? "@" + u.username : "—");
const money = (n: number) => `${Math.round(n).toLocaleString("ru-RU")} ₸`;
const ROLE_LBL: Record<string, string> = { owner: "фаундер", admin: "админ", teacher: "преподаватель" };
const nameWithRole = (u: any) => `${uname(u)} · ${["owner", "admin", "teacher"].filter((r) => (u.roles ?? []).includes(r)).map((r) => ROLE_LBL[r]).join(", ")}`;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const lastDay = (mk: string) => { const [y, m] = mk.split("-").map(Number); return `${mk}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`; };

/** Периоды выплаты в месяце: раз в месяц — весь месяц; два раза — 1–15 и 16–конец */
export const payPeriods = (mk: string, freq: string): [string, string][] =>
  freq === "twice" ? [[`${mk}-01`, `${mk}-15`], [`${mk}-16`, lastDay(mk)]] : [[`${mk}-01`, lastDay(mk)]];

async function owners(): Promise<string[]> {
  const { data } = await db.from("users").select("id").contains("roles", ["owner"]);
  return (data ?? []).map((x: any) => x.id);
}

export const payoutActions: Record<string, (c: Ctx) => Promise<unknown>> = {
  // ===== Авансы =====
  async advance_add({ user, p }) {
    need(user, "admin", "owner");
    const amount = Math.round(Number(p.amount));
    if (!(amount > 0) || amount > 10_000_000) fail("Укажите сумму аванса");
    const { data: t0 } = await db.from("users").select("id,first_name,last_name,username,roles").eq("id", p.user_id ?? p.teacher_id).maybeSingle();
    if (!t0 || !(t0.roles ?? []).some((r: string) => ["teacher", "admin", "owner"].includes(r))) fail("Выберите сотрудника");
    if (!has(user, "owner") && (t0.roles ?? []).some((r: string) => r === "admin" || r === "owner")) fail("Аванс админу или фаундеру записывает только фаундер");
    const t = { user_id: t0.id, display_name: uname(t0) };
    const comment = p.comment ? String(p.comment).trim().slice(0, 300) : null;
    const { data: ins } = await db.from("teacher_advances").insert({ teacher_id: t!.user_id, amount, left_amount: amount, comment, created_by: user.id }).select("id").single();
    if (!has(user, "owner")) {
      for (const o of await owners()) await notifyUser(o, `💸 ${esc(uname(user))} записал(а) аванс: <b>${esc(t!.display_name ?? "преподаватель")}</b>, ${money(amount)}${comment ? ` (${esc(comment)})` : ""}. Вычтется из ближайшей выплаты.`);
    }
    return { ok: true, id: ins?.id };
  },
  /** Список авансов: открытые и использованные, с именами */
  async advance_list({ user, p }) {
    need(user, "admin", "owner");
    let q = db.from("teacher_advances").select("*").order("created_at", { ascending: false }).limit(200);
    if (p.teacher_id) q = q.eq("teacher_id", p.teacher_id);
    if (!has(user, "owner")) q = q.eq("created_by", user.id); // админ видит только те авансы, которые записал сам
    const { data } = await q;
    const ids = [...new Set((data ?? []).flatMap((x: any) => [x.teacher_id, x.created_by]).filter(Boolean))] as string[];
    const names = new Map<string, string>();
    if (ids.length) { const { data: us } = await db.from("users").select("id,first_name,last_name,username").in("id", ids); for (const u of us ?? []) names.set(u.id, uname(u)); }
    const { data: staff } = await db.from("users").select("id,first_name,last_name,username,roles").overlaps("roles", has(user, "owner") ? ["teacher", "admin", "owner"] : ["teacher"]);
    const ts = (staff ?? []).map((u: any) => ({ user_id: u.id, display_name: nameWithRole(u), active: true }));
    const rows = (data ?? []).map((x: any) => ({ ...x, teacher: names.get(x.teacher_id) ?? "—", author: x.created_by ? names.get(x.created_by) ?? null : null }));
    const left = new Map<string, number>();
    for (const x of data ?? []) left.set(x.teacher_id, (left.get(x.teacher_id) ?? 0) + x.left_amount);
    return {
      rows,
      teachers: (ts ?? []).filter((t: any) => t.active || left.get(t.user_id)).map((t: any) => ({ id: t.user_id, name: t.display_name ?? names.get(t.user_id) ?? "—", left: left.get(t.user_id) ?? 0 })),
    };
  },
  async advance_delete({ user, p }) {
    need(user, "owner");
    const { data: a } = await db.from("teacher_advances").select("amount,left_amount").eq("id", p.id).maybeSingle();
    if (!a) fail("Аванс не найден");
    if (a!.left_amount !== a!.amount) fail("Аванс уже вычтен из выплаты — удалить нельзя");
    await db.from("teacher_advances").delete().eq("id", p.id);
    return { ok: true };
  },

  // ===== Выплаты =====
  /** Месяц: у каждого преподавателя периоды выплаты, начислено, аванс, траты из личных, статус */
  async payout_overview({ user, s, p }) {
    need(user, "owner");
    const mk = String(p.month ?? "");
    if (!/^\d{4}-\d{2}$/.test(mk)) fail("Неверный месяц");
    const from = `${mk}-01`, to = lastDay(mk), today = local(new Date()).date;
    const pay = await payrollFor(s, from, to);
    const [{ data: tr }, { data: advs }, { data: reimb }, { data: paid }] = await Promise.all([
      db.from("teachers").select("user_id,pay_freq"),
      db.from("teacher_advances").select("teacher_id,left_amount").gt("left_amount", 0),
      db.from("expenses").select("id,paid_by,amount,title,spent_on").not("paid_by", "is", null).is("reimbursed_at", null),
      db.from("teacher_payouts").select("*").gte("period_from", from).lte("period_to", to),
    ]);
    const freq = new Map((tr ?? []).map((t: any) => [t.user_id, t.pay_freq]));
    const teachers = pay.teachers.map((t: any) => {
      const f = freq.get(t.user_id) ?? "monthly";
      const periods = payPeriods(mk, f).map(([a, b]) => {
        const items = t.items.filter((i: any) => { const d = local(new Date(i.at)).date; return d >= a && d <= b; });
        const row = (paid ?? []).find((x: any) => x.teacher_id === t.user_id && x.period_from === a && x.period_to === b);
        return { from: a, to: b, lessons: items.length, accrued: sum(items.map((i: any) => i.pay)), ended: b < today, paid: row ? { paid: row.paid, advances: row.advances, reimbursed: row.reimbursed, paid_at: row.paid_at, note: row.note } : null };
      });
      const mine = (reimb ?? []).filter((x: any) => x.paid_by === t.user_id);
      return {
        user_id: t.user_id, name: t.name, freq: f, pay_pct: t.pay_pct, private_fee: t.private_fee, lessons: t.lessons, total: t.payout, items: t.items,
        periods, advances_left: sum((advs ?? []).filter((x: any) => x.teacher_id === t.user_id).map((x: any) => x.left_amount)),
        reimb: { sum: sum(mine.map((x: any) => x.amount)), items: mine.map((x: any) => ({ title: x.title, amount: x.amount, spent_on: x.spent_on })) },
      };
    });
    return { month: mk, teachers, total: pay.total };
  },
  /** Выплатить за законченный период: вычесть аванс, добавить траты из личных */
  async payout_do({ user, s, p }) {
    need(user, "owner");
    const tid = String(p.teacher_id ?? ""), from = String(p.from ?? ""), to = String(p.to ?? "");
    if (!DATE_RE.test(from) || !DATE_RE.test(to)) fail("Неверный период");
    if (to >= local(new Date()).date) fail("Период ещё не закончился");
    const { data: t } = await db.from("teachers").select("user_id,pay_freq,display_name").eq("user_id", tid).maybeSingle();
    if (!t) fail("Преподаватель не найден");
    if (!payPeriods(from.slice(0, 7), t!.pay_freq).some(([a, b]) => a === from && b === to)) fail("Период не совпадает с графиком выплат преподавателя");
    const { data: dup } = await db.from("teacher_payouts").select("id").eq("teacher_id", tid).eq("period_from", from).eq("period_to", to).limit(1);
    if (dup?.length) fail("За этот период уже выплачено");
    const pay = await payrollFor(s, from, to, tid);
    const accrued = pay.teachers.find((x: any) => x.user_id === tid)?.payout ?? 0;
    const { data: advs } = await db.from("teacher_advances").select("id,left_amount").eq("teacher_id", tid).gt("left_amount", 0).order("created_at");
    let rest = Math.min(sum((advs ?? []).map((a: any) => a.left_amount)), accrued), applied = 0;
    for (const a of advs ?? []) {
      if (rest <= 0) break;
      const take = Math.min(a.left_amount, rest);
      await db.from("teacher_advances").update({ left_amount: a.left_amount - take }).eq("id", a.id);
      rest -= take; applied += take;
    }
    const { data: re } = await db.from("expenses").select("id,amount").eq("paid_by", tid).is("reimbursed_at", null);
    const reimbSum = sum((re ?? []).map((x: any) => x.amount));
    if (accrued <= 0 && reimbSum <= 0) fail("За этот период нечего выплачивать");
    const paid = accrued - applied + reimbSum;
    await db.from("teacher_payouts").insert({ teacher_id: tid, period_from: from, period_to: to, accrued, advances: applied, reimbursed: reimbSum, paid, note: p.note ? String(p.note).slice(0, 300) : null, paid_by: user.id });
    if (re?.length) await db.from("expenses").update({ reimbursed_at: new Date().toISOString(), reimbursed_by: user.id }).in("id", re.map((x: any) => x.id));
    await notifyUser(tid, `💸 Выплата за ${from.slice(8)}–${to.slice(8)}.${to.slice(5, 7)}: начислено ${money(accrued)}${applied ? `, вычтен аванс ${money(applied)}` : ""}${reimbSum ? `, возмещены траты ${money(reimbSum)}` : ""}. <b>К получению: ${money(paid)}</b>.`);
    return { ok: true, paid, accrued, advances: applied, reimbursed: reimbSum, amount: paid };
  },
};

// ===== Недельная сводка и напоминания (cron) =====
const fmtD = (d: string) => `${d.slice(8)}.${d.slice(5, 7)}`;
const sign = (n: number) => (n > 0 ? "+" : n < 0 ? "−" : "") + money(Math.abs(n));

async function marks(): Promise<Record<string, string>> {
  const { data } = await db.from("settings").select("value").eq("key", "cron_marks").maybeSingle();
  return (data?.value as Record<string, string>) ?? {};
}
async function setMark(m: Record<string, string>, k: string, v: string) {
  await db.from("settings").upsert({ key: "cron_marks", value: { ...m, [k]: v } });
}

/** Каждый понедельник после 9:00 — итоги прошлой недели фаундерам; 1-го и 16-го — кому и сколько выплатить */
export async function financeCron(s: Record<string, any>, now: Date): Promise<Record<string, number>> {
  const l = local(now), out: Record<string, number> = {};
  if (l.hour < 9) return out;
  const m = await marks();
  const ow = await owners();
  if (l.weekday === 1 && m.weekly !== l.date && ow.length) {
    await setMark(m, "weekly", l.date); m.weekly = l.date;
    const from = addDays(l.date, -7), to = addDays(l.date, -1);
    const cur = await financeReport(s, from, to), prev = await financeReport(s, addDays(from, -7), addDays(from, -1));
    const b = cur.income.by;
    const parts = [["Курсы", b.course], ["Индивы", b.indiv], ["Аренда", b.rent], ["Доплаты", b.fees], ["Сертификаты", b.cert], ["Мерч", b.shop]].filter(([, v]) => v);
    const d = cur.profit - prev.profit;
    const text = `📊 <b>Неделя ${fmtD(from)}–${fmtD(to)}</b>\n` +
      `Доход: <b>${money(cur.income.net)}</b>${parts.length ? ` (${parts.map(([k, v]) => `${k} ${money(v as number)}`).join(", ")})` : ""}${cur.income.refunds ? `, возвраты −${money(cur.income.refunds)}` : ""}\n` +
      `Расход: <b>${money(cur.expense.total)}</b> (зарплаты ${money(cur.expense.payroll)}, аренда ${money(cur.expense.rent)}, прочее ${money(cur.expense.total - cur.expense.payroll - cur.expense.rent)})\n` +
      `Прибыль: <b>${money(cur.profit)}</b> по проведённым занятиям · деньгами ${money(cur.cash.profit)}\n` +
      `К прошлой неделе: ${sign(d)}\n` +
      cur.partners.map((x: any) => `${esc(x.name)}: доля ${money(x.share)}${x.owed ? `, вернуть из личных ${money(x.owed)}` : ""}`).join("\n");
    for (const o of ow) await notifyUser(o, text);
    out.weekly_digest = ow.length;
  }
  const day = Number(l.date.slice(8));
  if ((day === 1 || day === 16) && m.payouts !== l.date && ow.length) {
    await setMark(m, "payouts", l.date);
    const mk = day === 1 ? addDays(l.date, -1).slice(0, 7) : l.date.slice(0, 7);
    const pay = await payrollFor(s, `${mk}-01`, day === 1 ? lastDay(mk) : `${mk}-15`);
    const [{ data: tr }, { data: advs }, { data: reimb }, { data: done }] = await Promise.all([
      db.from("teachers").select("user_id,pay_freq"),
      db.from("teacher_advances").select("teacher_id,left_amount").gt("left_amount", 0),
      db.from("expenses").select("paid_by,amount").not("paid_by", "is", null).is("reimbursed_at", null),
      db.from("teacher_payouts").select("teacher_id,period_from,period_to").gte("period_from", `${mk}-01`).lte("period_to", lastDay(mk)),
    ]);
    const lines: string[] = [];
    for (const t of pay.teachers) {
      const f = (tr ?? []).find((x: any) => x.user_id === t.user_id)?.pay_freq ?? "monthly";
      if (day === 16 && f !== "twice") continue;
      const [a, b] = day === 16 ? [`${mk}-01`, `${mk}-15`] : f === "twice" ? [`${mk}-16`, lastDay(mk)] : [`${mk}-01`, lastDay(mk)];
      if ((done ?? []).some((x: any) => x.teacher_id === t.user_id && x.period_from === a && x.period_to === b)) continue;
      const accrued = sum(t.items.filter((i: any) => { const dd = local(new Date(i.at)).date; return dd >= a && dd <= b; }).map((i: any) => i.pay));
      const adv = sum((advs ?? []).filter((x: any) => x.teacher_id === t.user_id).map((x: any) => x.left_amount));
      const rb = sum((reimb ?? []).filter((x: any) => x.paid_by === t.user_id).map((x: any) => x.amount));
      if (accrued <= 0) continue;
      const take = Math.min(adv, accrued);
      lines.push(`• ${esc(t.name)} (${fmtD(a)}–${fmtD(b)}): начислено ${money(accrued)}${take ? `, аванс −${money(take)}` : ""}${rb ? `, траты из личных +${money(rb)}` : ""} → <b>${money(accrued - take + rb)}</b>`);
    }
    if (lines.length) {
      const text = `💸 <b>Пора выплатить преподавателям</b>\n${lines.join("\n")}\nОтметить выплату: «Затраты → Зарплаты преподавателей».`;
      for (const o of ow) await notifyUser(o, text);
      out.payout_reminder = ow.length;
    }
  }
  return out;
}
