// UNDERFOUND: зарплата администраторов. Фикс в месяц + бонусы, которые вручную добавляет фаундер.
// При выплате вычитаются авансы и долги, записанные админом и не возвращённые («к удержанию»); траты из личных возмещаются.
import { db, esc, fail, local, notifyUser } from "./core.ts";

type Ctx = { user: any; s: Record<string, any>; p: Record<string, any> };
const money = (n: number) => `${Math.round(n).toLocaleString("ru-RU")} ₸`;
const nameOf = (u: any) => [u?.first_name, u?.last_name].filter(Boolean).join(" ") || (u?.username ? "@" + u.username : "—");
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const MK = /^\d{4}-\d{2}$/;

/** Что получится при выплате: начислено, вычеты, к выплате. Долги вычитаются целиком, в порядке записи, пока хватает суммы */
async function calc(uid: string, mk: string) {
  const [{ data: terms }, { data: bon }, { data: advs }, { data: debts }, { data: re }, { data: paid }] = await Promise.all([
    db.from("admin_pay_terms").select("salary").eq("user_id", uid).maybeSingle(),
    db.from("admin_bonuses").select("id,amount,comment,created_at").eq("user_id", uid).eq("month", mk).is("payout_id", null).order("created_at"),
    db.from("teacher_advances").select("id,left_amount").eq("teacher_id", uid).gt("left_amount", 0).order("created_at"),
    db.from("debts").select("id,amount").eq("added_by", uid).eq("status", "charged").order("created_at"),
    db.from("expenses").select("id,amount").eq("paid_by", uid).is("reimbursed_at", null),
    db.from("admin_payouts").select("*").eq("user_id", uid).eq("month", mk).maybeSingle(),
  ]);
  const salary = terms?.salary ?? 0, bonus = sum((bon ?? []).map((b: any) => b.amount));
  const gross = salary + bonus;
  const advLeft = sum((advs ?? []).map((a: any) => a.left_amount));
  const adv = Math.min(advLeft, gross);
  let room = gross - adv; const chosen: any[] = [];
  for (const d of debts ?? []) if (d.amount <= room) { chosen.push(d); room -= d.amount; }
  const debtSum = sum(chosen.map((d) => d.amount)), reimb = sum((re ?? []).map((x: any) => x.amount));
  return { salary, bonus, bonuses: bon ?? [], gross, adv, advLeft, debtSum, debtsAll: sum((debts ?? []).map((d: any) => d.amount)), chosen, reimb, reimbIds: (re ?? []).map((x: any) => x.id), advs: advs ?? [], net: gross - adv - debtSum + reimb, paid };
}

export function makeAdminPay(H: any) {
  return {
    async admin_pay_overview({ user, p }: Ctx) {
      H.need(user, "owner");
      const mk = String(p.month ?? ""); if (!MK.test(mk)) fail("Неверный месяц");
      const [{ data: adm }, { data: tm }] = await Promise.all([
        db.from("users").select("id,first_name,last_name,username").contains("roles", ["admin"]),
        db.from("admin_pay_terms").select("user_id").gt("salary", 0),
      ]);
      const ids = new Set<string>([...(adm ?? []).map((u: any) => u.id), ...(tm ?? []).map((t: any) => t.user_id)]);
      const { data: us } = ids.size ? await db.from("users").select("id,first_name,last_name,username").in("id", [...ids]) : { data: [] };
      const ended = mk < local(new Date()).date.slice(0, 7);
      const admins = [];
      for (const u of us ?? []) {
        const c = await calc(u.id, mk);
        admins.push({ user_id: u.id, name: nameOf(u), salary: c.salary, bonuses: c.bonuses, bonus: c.bonus, adv: c.adv, adv_left: c.advLeft, debts: c.debtSum, debts_all: c.debtsAll, reimb: c.reimb, net: c.net, ended, paid: c.paid ? { paid: c.paid.paid, paid_at: c.paid.paid_at, advances: c.paid.advances, debts: c.paid.debts, bonus: c.paid.bonus, salary: c.paid.salary } : null });
      }
      return { month: mk, admins, total: sum(admins.filter((a) => !a.paid).map((a) => a.salary + a.bonus)) };
    },
    /** Своя зарплата: каждый сотрудник видит только свою */
    async my_pay({ user }: Ctx) {
      H.need(user, "admin", "owner");
      const mk = local(new Date()).date.slice(0, 7);
      const c = await calc(user.id, mk);
      const { data: hist } = await db.from("admin_payouts").select("month,salary,bonus,advances,debts,reimbursed,paid,paid_at").eq("user_id", user.id).order("month", { ascending: false }).limit(12);
      const { data: debts } = await db.from("debts").select("amount,status,created_at,comment").eq("added_by", user.id).in("status", ["open", "charged"]).order("created_at", { ascending: false });
      return { month: mk, salary: c.salary, bonuses: c.bonuses.map((b: any) => ({ amount: b.amount, comment: b.comment })), bonus: c.bonus, adv_left: c.advLeft, debts: debts ?? [], net: c.net, history: hist ?? [] };
    },
    async admin_pay_terms_set({ user, p }: Ctx) {
      H.need(user, "owner");
      const salary = Math.round(Number(p.salary));
      if (!(salary >= 0) || salary > 100_000_000) fail("Укажите оклад");
      const { data: u } = await db.from("users").select("id,roles").eq("id", p.user_id).maybeSingle();
      if (!u) fail("Администратор не найден");
      await db.from("admin_pay_terms").upsert({ user_id: u!.id, salary, updated_at: new Date().toISOString() });
      return { ok: true };
    },
    async admin_bonus_add({ user, p }: Ctx) {
      H.need(user, "owner");
      const amount = Math.round(Number(p.amount)), mk = String(p.month ?? "");
      if (!(amount > 0) || amount > 10_000_000) fail("Укажите сумму бонуса");
      if (!MK.test(mk)) fail("Неверный месяц");
      const comment = String(p.comment ?? "").trim().slice(0, 300);
      if (!comment) fail("Укажите, за что бонус");
      const { data: u } = await db.from("users").select("id").eq("id", p.user_id).maybeSingle();
      if (!u) fail("Администратор не найден");
      const { data: done } = await db.from("admin_payouts").select("id").eq("user_id", u!.id).eq("month", mk).maybeSingle();
      if (done) fail("За этот месяц зарплата уже выплачена");
      await db.from("admin_bonuses").insert({ user_id: u!.id, month: mk, amount, comment, created_by: user.id });
      await notifyUser(u!.id, `🎁 Вам начислен бонус ${money(amount)}: ${esc(comment)}. Он войдёт в зарплату за ${mk.slice(5)}.${mk.slice(0, 4)}.`, false);
      return { ok: true };
    },
    async admin_bonus_delete({ user, p }: Ctx) {
      H.need(user, "owner");
      const { data: b } = await db.from("admin_bonuses").select("id,payout_id").eq("id", p.id).maybeSingle();
      if (!b) fail("Бонус не найден");
      if (b!.payout_id) fail("Бонус уже выплачен");
      await db.from("admin_bonuses").delete().eq("id", b!.id);
      return { ok: true };
    },
    /** Выплатить зарплату за законченный месяц: вычесть авансы и долги, вернуть траты из личных */
    async admin_pay_do({ user, p }: Ctx) {
      H.need(user, "owner");
      const mk = String(p.month ?? ""); if (!MK.test(mk)) fail("Неверный месяц");
      if (mk >= local(new Date()).date.slice(0, 7)) fail("Месяц ещё не закончился");
      const uid = String(p.user_id ?? "");
      const c = await calc(uid, mk);
      if (c.paid) fail("За этот месяц уже выплачено");
      if (c.gross <= 0 && c.reimb <= 0) fail("Нечего выплачивать: оклад не задан");
      const { data: pay, error } = await db.from("admin_payouts").insert({ user_id: uid, month: mk, salary: c.salary, bonus: c.bonus, advances: c.adv, debts: c.debtSum, reimbursed: c.reimb, paid: c.net, note: p.note ? String(p.note).slice(0, 300) : null, paid_by: user.id }).select("id").single();
      if (error || !pay) fail("За этот месяц уже выплачено");
      let rest = c.adv;
      for (const a of c.advs) { if (rest <= 0) break; const take = Math.min(a.left_amount, rest); await db.from("teacher_advances").update({ left_amount: a.left_amount - take }).eq("id", a.id); rest -= take; }
      if (c.chosen.length) await db.from("debts").update({ status: "deducted", deducted_at: new Date().toISOString(), deducted_by: user.id }).in("id", c.chosen.map((d: any) => d.id)).eq("status", "charged");
      if (c.bonuses.length) await db.from("admin_bonuses").update({ payout_id: pay!.id }).in("id", c.bonuses.map((b: any) => b.id));
      if (c.reimbIds.length) await db.from("expenses").update({ reimbursed_at: new Date().toISOString(), reimbursed_by: user.id }).in("id", c.reimbIds);
      await notifyUser(uid, `💸 Зарплата за ${mk.slice(5)}.${mk.slice(0, 4)}: оклад ${money(c.salary)}${c.bonus ? `, бонусы +${money(c.bonus)}` : ""}${c.adv ? `, аванс −${money(c.adv)}` : ""}${c.debtSum ? `, долги −${money(c.debtSum)}` : ""}${c.reimb ? `, траты из личных +${money(c.reimb)}` : ""}. К выплате: <b>${money(c.net)}</b>.`, false);
      return { ok: true, paid: c.net, deducted: c.debtSum };
    },
  } as Record<string, (c: Ctx) => Promise<unknown>>;
}
