// UNDERFOUND: панель фаундера — воронки заявок, счётчики, затраты, зарплаты преподавателей, итоги.
// Самостоятельный модуль: подключается в index.ts (finActions) и даёт payrollFor для кабинета преподавателя.
import { addDays, db, fail, local, localToUtc, weekdayOf } from "./core.ts";
import { lessonPayout, privateFee, subDiscountTerms, type SubTerms, teacherPct } from "./pricing.ts";

type U = { id: string; roles: string[] } & Record<string, any>;
type Ctx = { user: U; s: Record<string, any>; p: Record<string, any> };
const has = (u: U, ...r: string[]) => r.some((x) => u.roles.includes(x));
const need = (u: U, ...r: string[]) => { if (!has(u, ...r)) fail("Нет доступа", 403); };
const ACTIVE_LESSON = ["scheduled", "hold", "done", "no_show"];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const EXP_CATS = ["utilities", "operating", "equipment_rent", "equipment_sale", "merch"];
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

// ---------- Выборки ----------
/** Постраничная выборка (в Supabase лимит 1000 строк за запрос) */
async function fetchAll(build: (a: number, b: number) => any): Promise<any[]> {
  const out: any[] = [];
  for (let i = 0; i < 30; i++) {
    const { data, error } = await build(i * 1000, i * 1000 + 999);
    if (error) throw error;
    out.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return out;
}
/** Выборка по списку id пачками (длина адреса ограничена) */
async function inChunks(table: string, select: string, col: string, ids: string[], extra?: (q: any) => any): Promise<any[]> {
  const out: any[] = []; const uniq = [...new Set(ids.filter(Boolean))];
  for (let i = 0; i < uniq.length; i += 80) {
    let q: any = db.from(table).select(select).in(col, uniq.slice(i, i + 80));
    if (extra) q = extra(q);
    const { data, error } = await q; if (error) throw error;
    out.push(...(data ?? []));
  }
  return out;
}
const PAY_RANK: Record<string, number> = { pending: 0, awaiting_receipt: 1, rejected: 2, approved: 3, cancelled: 4 };
/** Главный платёж для каждого объекта: сначала требующий действия, затем самый свежий */
async function paymentsFor(ids: string[], purposes: string[]) {
  const pays = await inChunks("payments", "id,ref_id,purpose,amount,status,receipt_path,reject_reason,created_at", "ref_id", ids, (q) => q.in("purpose", purposes));
  const m = new Map<string, any>();
  for (const x of pays) {
    const cur = m.get(x.ref_id);
    const r = PAY_RANK[x.status] ?? 5, rc = cur ? (PAY_RANK[cur.status] ?? 5) : 99;
    if (!cur || r < rc || (r === rc && x.created_at > cur.created_at)) m.set(x.ref_id, x);
  }
  return m;
}
async function withCounts(subs: any[]) {
  const ls = await inChunks("lessons", "subscription_id,status", "subscription_id", subs.map((x) => x.id));
  return subs.map((x) => {
    const mine = ls.filter((l) => l.subscription_id === x.id);
    return { ...x, used: mine.filter((l) => ["done", "no_show", "burned"].includes(l.status)).length, left: mine.filter((l) => ["scheduled", "hold"].includes(l.status)).length };
  });
}

const LESSON_SEL = "*, student:users!lessons_student_id_fkey(id,first_name,last_name,username,phone), teacher:teachers(display_name), setup:setups(name)";
const SUB_SEL = "*, student:users!subscriptions_student_id_fkey(id,first_name,last_name,username,phone), teacher:teachers(display_name), payment:payments!subscriptions_payment_id_fkey(id,status,amount,receipt_path,reject_reason)";
const RENT_SEL = "*, setup:setups(name), renter:users!rentals_renter_id_fkey(id,first_name,last_name,username,phone), payment:payments!rentals_payment_id_fkey(id,status,amount,receipt_path,reject_reason)";
const LEAD_SEL = "*, user:users(id,first_name,last_name,username,phone,roles)";

// ---------- Счётчики для меток в меню ----------
async function computeCounts() {
  const nowIso = new Date().toISOString();
  const cnt = async (t: string, f: (q: any) => any) => (await f(db.from(t).select("id", { count: "exact", head: true }))).count ?? 0;
  const [cNew, cDisc, iNew, iDisc, subsPend, courseHold, indivHold, rentHold, rentPend, gear, certPend, teacherReq, issues, refs, prodPays, prods, rr, rentNew, rentDisc, props, indivOpen, subsWait] = await Promise.all([
    cnt("leads", (q) => q.in("type", ["trial", "waitlist", "course"]).eq("status", "new")),
    cnt("leads", (q) => q.in("type", ["trial", "waitlist", "course"]).eq("status", "contacted")),
    cnt("leads", (q) => q.eq("type", "weekend_lesson").eq("status", "new")),
    cnt("leads", (q) => q.eq("type", "weekend_lesson").eq("status", "contacted")),
    cnt("subscriptions", (q) => q.eq("status", "pending_payment")),
    cnt("lessons", (q) => q.eq("status", "hold").not("subscription_id", "is", null)),
    cnt("lessons", (q) => q.eq("status", "hold").is("subscription_id", null)),
    cnt("rentals", (q) => q.eq("status", "hold").or(`hold_expires_at.is.null,hold_expires_at.gt.${nowIso}`)),
    cnt("rentals", (q) => q.eq("status", "pending")),
    cnt("equipment_requests", (q) => q.neq("status", "done")),
    cnt("certificates", (q) => q.eq("status", "pending")),
    cnt("teacher_requests", (q) => q.eq("status", "pending")),
    cnt("handovers", (q) => q.eq("has_issue", true).gte("created_at", new Date(Date.now() - 7 * 86400_000).toISOString())),
    db.from("refunds").select("kind").in("status", ["pending", "sent"]).limit(500),
    db.from("payments").select("ref_id").eq("purpose", "product").eq("status", "pending").limit(200),
    db.from("products").select("id,category").limit(500),
    db.from("rentals").select("status,requests").eq("status", "confirmed").gte("ends_at", nowIso).limit(500),
    cnt("leads", (q) => q.eq("type", "rental").eq("status", "new")),
    cnt("leads", (q) => q.eq("type", "rental").eq("status", "contacted")),
    db.from("proposals").select("kind,status").in("status", ["draft", "sent", "opened"]).limit(300),
    cnt("indiv_requests", (q) => q.eq("status", "open")),
    cnt("subscriptions", (q) => q.eq("status", "active").eq("waitlist", true)),
  ]);
  const pc = (kinds: string[]) => (props.data ?? []).filter((x: any) => kinds.includes(x.kind)).length;
  const pcDraft = (kinds: string[]) => (props.data ?? []).filter((x: any) => kinds.includes(x.kind) && x.status === "draft").length;
  const rentReq = (rr.data ?? []).filter((r: any) => Array.isArray(r.requests) && r.requests.some((x: any) => x.status === "pending")).length;
  const rk = (kinds: string[]) => (refs.data ?? []).filter((x: any) => kinds.includes(x.kind)).length;
  const cat = new Map((prods.data ?? []).map((x: any) => [x.id, x.category]));
  const prodBy = (c: string) => (prodPays.data ?? []).filter((x: any) => cat.get(x.ref_id) === c).length;
  const refundsTotal = (refs.data ?? []).length;
  return {
    // new — новые заявки; pay — ждём оплату; talk — обсуждаем; wait — лист ожидания (только обучение)
    course: { new: cNew, pay: subsPend + courseHold + (pc(["trial", "subscription"]) - pcDraft(["trial", "subscription"])), talk: cDisc + pcDraft(["trial", "subscription"]), wait: subsWait, closed: rk(["subscription", "trial"]) },
    indiv: { new: iNew, pay: indivHold + (pc(["indiv"]) - pcDraft(["indiv"])), talk: iDisc + indivOpen + pcDraft(["indiv"]), wait: 0, closed: rk(["weekend_lesson"]) },
    rent: { new: rentNew, pay: rentHold + rentPend + (pc(["rental"]) - pcDraft(["rental"])), talk: rentReq + rentDisc + pcDraft(["rental"]), wait: 0, closed: rk(["rental"]) },
    stock: { gear: gear + issues, sale: prodBy("shop"), merch: prodBy("merch") },
    team: { teachers: teacherReq },
    certs: { active: certPend, closed: rk(["certificate"]) },
    refunds: refundsTotal, open_equipment: gear, issues,
  };
}

// ---------- Деньги: аренда помещения, зарплаты ----------
const monthKey = (date: string) => date.slice(0, 7);
function monthsBetween(from: string, to: string): string[] {
  const out: string[] = []; let [y, m] = from.split("-").map(Number); const [ty, tm] = to.split("-").map(Number);
  while (y < ty || (y === ty && m <= tm)) { out.push(`${y}-${String(m).padStart(2, "0")}`); m++; if (m > 12) { m = 1; y++; } }
  return out;
}
/** Аренда за календарный месяц по графику (месяцы по кругу: 12→3 = дек–март) */
function rentForMonth(fin: any, monthNum: number): number {
  for (const r of fin?.rent ?? []) {
    const f = Number(r.from), t = Number(r.to);
    if (f <= t ? monthNum >= f && monthNum <= t : monthNum >= f || monthNum <= t) return Number(r.amount) || 0;
  }
  return 0;
}
/** Аренда помещения за период: по месяцам, неполный месяц — пропорционально дням; до месяца «rent_from» не считаем */
function rentBetween(fin: any, from: string, to: string): { month: string; amount: number }[] {
  const out: { month: string; amount: number }[] = [];
  for (const mk of monthsBetween(monthKey(from), monthKey(to))) {
    if (mk < (fin?.rent_from || "0000-00")) continue;
    const [y, m] = mk.split("-").map(Number);
    const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const first = `${mk}-01`, last = `${mk}-${String(dim).padStart(2, "0")}`;
    const a = first > from ? first : from, b = last < to ? last : to;
    const days = Math.round((Date.parse(b) - Date.parse(a)) / 86400_000) + 1;
    if (days > 0) out.push({ month: mk, amount: Math.round(rentForMonth(fin, m) * days / dim) });
  }
  return out;
}
/**
 * Зарплаты преподавателей за период [from; to] (локальные даты, включительно).
 * Пробный урок — вся оплата ученика уходит преподавателю. Урок абонемента — процент преподавателя (у него свой или базовый 50%) от оплаты ÷ число уроков.
 * Частный урок (Пт–Вс) — фиксированный гонорар преподавателя. Доплата за перенос идёт только школе. Если оплаты нет (по сертификату, бесплатно) — берём цену по прайсу.
 */
export async function payrollFor(s: any, from: string, to: string, onlyTeacher?: string) {
  const fromIso = localToUtc(from, 0).toISOString(), toIso = localToUtc(addDays(to, 1), 0).toISOString();
  const { data: teachers } = await db.from("teachers").select("user_id,display_name,pay_pct,private_fee,active");
  const lessons = await fetchAll((a, b) => {
    let q = db.from("lessons").select("id,teacher_id,subscription_id,starts_at,teacher_fee,discount_by,discount_amount,discount_status, student:users!lessons_student_id_fkey(first_name,last_name,username)")
      .in("status", ["done", "no_show"]).gte("starts_at", fromIso).lt("starts_at", toIso).order("starts_at").range(a, b);
    if (onlyTeacher) q = q.eq("teacher_id", onlyTeacher);
    return q;
  });
  const pr = s.prices ?? {};
  // абонементы и пробные
  const subs = await inChunks("subscriptions", "id,kind,lessons_total,payment_id,prepay_payment_id,teacher_pct,list_price,discount_by,discount_amount,discount_status", "id", lessons.map((l) => l.subscription_id));
  const subPays = await inChunks("payments", "id,amount,status", "id", subs.flatMap((x) => [x.payment_id, x.prepay_payment_id]));
  const payById = new Map(subPays.map((x) => [x.id, x]));
  const subBase = new Map<string, number>();
  // list — цена одного урока до скидки (от неё считается доля преподавателя), tdisc — скидка за счёт преподавателя на один урок (только согласованная)
  const subTerms = new Map<string, SubTerms>();
  for (const x of subs) {
    const total = Math.max(1, Number(x.lessons_total) || 1);
    // оплата абонемента может состоять из предоплаты и остатка
    const pays = [...new Set([x.payment_id, x.prepay_payment_id].filter(Boolean))].map((id) => payById.get(id)).filter(Boolean);
    const live = pays.filter((y: any) => ["approved", "pending"].includes(y.status));
    if (pays.length) subBase.set(x.id, sum(live.map((y: any) => y.amount)) / total);
    else subBase.set(x.id, x.list_price != null ? Math.max(0, x.list_price - (x.discount_amount ?? 0)) / total : x.kind === "trial" ? (pr.lesson ?? 0) * (pr.trial_pct ?? 100) / 100 : (pr.subscription ?? 0) / total);
    const terms = subDiscountTerms(x, sum(live.map((y: any) => y.amount)), pays.length > 0);
    if (terms) subTerms.set(x.id, terms);
  }
  // индивы: оплата первого урока в цепочке переносов
  const indiv = lessons.filter((l) => !l.subscription_id);
  const indivBase = new Map<string, number>();
  let frontier = indiv.map((l) => ({ id: l.id as string, cur: l.id as string }));
  for (let hop = 0; hop < 6 && frontier.length; hop++) {
    const pays = await inChunks("payments", "ref_id,amount,status", "ref_id", frontier.map((f) => f.cur), (q) => q.eq("purpose", "weekend_lesson").in("status", ["approved", "pending"]));
    const byRef = new Map(pays.map((x) => [x.ref_id, x.amount]));
    const rest = frontier.filter((f) => { if (byRef.has(f.cur)) { indivBase.set(f.id, byRef.get(f.cur)); return false; } return true; });
    if (!rest.length) break;
    const parents = await inChunks("lessons", "id,moved_from", "id", rest.map((f) => f.cur));
    const pm = new Map(parents.map((x) => [x.id, x.moved_from]));
    frontier = rest.map((f) => ({ id: f.id, cur: pm.get(f.cur) as string })).filter((f) => f.cur);
  }
  const by = new Map<string, any>();
  for (const t of teachers ?? []) by.set(t.user_id, { user_id: t.user_id, name: t.display_name, pay_pct: teacherPct(s, t), private_fee: privateFee(s, t), active: t.active, lessons: 0, base: 0, payout: 0, topup: 0, items: [] as any[] });
  const byMonth: Record<string, number> = {};
  const nm = (u: any) => [u?.first_name, u?.last_name].filter(Boolean).join(" ") || (u?.username ? "@" + u.username : "—");
  for (const l of lessons) {
    const t = by.get(l.teacher_id); if (!t) continue;
    let base = 0, kind = "indiv";
    if (l.subscription_id) { base = subBase.get(l.subscription_id) ?? 0; kind = subs.find((x) => x.id === l.subscription_id)?.kind === "trial" ? "trial" : "course"; }
    else base = indivBase.get(l.id) ?? (pr.weekend_lesson ?? 0);
    // пробный — вся оплата преподавателю; урок абонемента — процент от оплаты урока; частный урок — фиксированный гонорар.
    // Доплата за перенос в зарплату не входит: она целиком остаётся школе.
    // разовые правила записи (lessons.teacher_fee, subscriptions.teacher_pct) важнее условий преподавателя
    const own = l.subscription_id ? subs.find((x) => x.id === l.subscription_id) : null;
    // скидки: школьная и промо не уменьшают долю преподавателя, его собственная вычитается после согласия (см. pricing.ts)
    const { pay, disc, topup } = lessonPayout({ kind: kind as any, base, pct: Number(own?.teacher_pct ?? t.pay_pct), fee: Number(l.teacher_fee ?? t.private_fee), terms: own ? subTerms.get(own.id) ?? null : null, lesson: l });
    t.lessons++; t.base += Math.round(base); t.payout += pay; t.topup += topup;
    t.items.push({ at: l.starts_at, student: nm(l.student), kind, base: Math.round(base), pay, disc, topup });
    const mk = monthKey(local(new Date(l.starts_at)).date);
    byMonth[mk] = (byMonth[mk] ?? 0) + pay;
  }
  const list = [...by.values()].filter((t) => t.lessons || t.active).sort((a, b) => b.payout - a.payout || String(a.name).localeCompare(String(b.name)));
  return { teachers: list, total: sum(list.map((t) => t.payout)), topup: sum(list.map((t) => t.topup)), by_month: byMonth };
}

const uname = (u: any) => [u?.first_name, u?.last_name].filter(Boolean).join(" ") || (u?.username ? "@" + u.username : "—");

/** Мерч по товарам: выручка минус себестоимость проданных штук; списания (подарок, себе) показаны отдельно */
async function merchProfit(fromIso: string, toIso: string) {
  const pays = await fetchAll((a, b) => db.from("payments").select("ref_id,variant_id,amount").eq("purpose", "product").eq("status", "approved").gte("reviewed_at", fromIso).lt("reviewed_at", toIso).range(a, b));
  const pids = [...new Set(pays.map((x: any) => x.ref_id).filter(Boolean))] as string[];
  const vids = [...new Set(pays.map((x: any) => x.variant_id).filter(Boolean))] as string[];
  const prods = await inChunks("products", "id,title,price", "id", pids);
  const vars = await inChunks("merch_variants", "id,cost", "id", vids);
  const by = new Map<string, any>();
  for (const x of pays) {
    const pr = prods.find((y: any) => y.id === x.ref_id); if (!pr) continue;
    const units = Math.max(1, Math.round(x.amount / Math.max(1, pr.price)));
    const cost = x.variant_id ? vars.find((v: any) => v.id === x.variant_id)?.cost : null;
    const r = by.get(pr.id) ?? { title: pr.title, units: 0, revenue: 0, cost: 0, no_cost_units: 0 };
    r.units += units; r.revenue += x.amount;
    if (cost != null) r.cost += cost * units; else r.no_cost_units += units;
    by.set(pr.id, r);
  }
  const items = [...by.values()].map((r) => ({ ...r, profit: r.revenue - r.cost })).sort((a, b) => b.revenue - a.revenue);
  const { data: wo } = await db.from("merch_writeoffs").select("reason,qty,unit_cost").gte("created_at", fromIso).lt("created_at", toIso);
  const written: Record<string, { units: number; cost: number }> = { gift: { units: 0, cost: 0 }, self: { units: 0, cost: 0 }, other: { units: 0, cost: 0 } };
  for (const w of wo ?? []) { written[w.reason].units += w.qty; written[w.reason].cost += (w.unit_cost ?? 0) * w.qty; }
  return { items, revenue: sum(items.map((x) => x.revenue)), cost: sum(items.map((x) => x.cost)), profit: sum(items.map((x) => x.profit)), written_off: written };
}
/** «Деньги»: вместо начисленной зарплаты — аванс и выплаты, которые реально ушли за период */
async function cashPart(from: string, to: string, fromIso: string, toIso: string, accrued: number, net: number, expTotal: number) {
  const { data: adv } = await db.from("teacher_advances").select("amount").gte("created_at", fromIso).lt("created_at", toIso);
  const { data: po } = await db.from("teacher_payouts").select("paid,reimbursed").gte("paid_at", fromIso).lt("paid_at", toIso);
  const payrollOut = sum((adv ?? []).map((x: any) => x.amount)) + sum((po ?? []).map((x: any) => x.paid - x.reimbursed));
  const expense = expTotal - accrued + payrollOut;
  return { payroll_out: payrollOut, expense, profit: net - expense };
}
/** Доли партнёров поровну между фаундерами + что им должны за траты из личных денег */
async function partnersPart(profit: number, from: string, to: string) {
  const { data: owners } = await db.from("users").select("id,first_name,last_name,username").contains("roles", ["owner"]).order("created_at");
  const list = owners ?? [];
  if (!list.length) return [];
  const { data: open } = await db.from("expenses").select("paid_by,amount,spent_on,reimbursed_at").in("paid_by", list.map((o: any) => o.id));
  const n = list.length, base = Math.trunc(profit / n);
  return list.map((o: any, i: number) => {
    const mine = (open ?? []).filter((x: any) => x.paid_by === o.id);
    return {
      id: o.id, name: uname(o), share: i === 0 ? profit - base * (n - 1) : base,
      personal_period: sum(mine.filter((x: any) => x.spent_on >= from && x.spent_on <= to).map((x: any) => x.amount)),
      owed: sum(mine.filter((x: any) => !x.reimbursed_at).map((x: any) => x.amount)),
    };
  });
}

const checkRange = (from: unknown, to: unknown) => {
  if (!DATE_RE.test(String(from)) || !DATE_RE.test(String(to))) fail("Неверный период");
  if (String(from) > String(to)) fail("Начало периода позже конца");
  if ((Date.parse(String(to)) - Date.parse(String(from))) / 86400_000 > 800) fail("Период слишком длинный");
};
const lastDayOf = (mk: string) => { const [y, m] = mk.split("-").map(Number); return `${mk}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`; };

export const finActions: Record<string, (c: Ctx) => Promise<unknown>> = {
  // ===== Сводка и метки =====
  async admin_counts({ user }) {
    need(user, "admin", "owner");
    return await computeCounts();
  },
  async admin_dashboard({ user }) {
    need(user, "admin", "owner");
    const today = local(new Date()).date;
    const a = localToUtc(today, 0).toISOString(), b = localToUtc(addDays(today, 1), 0).toISOString();
    const { data: todayLessons } = await db.from("lessons").select("id,starts_at,status, student:users!lessons_student_id_fkey(first_name,last_name,username), teacher:teachers(display_name), setup:setups(name)")
      .gte("starts_at", a).lt("starts_at", b).in("status", ACTIVE_LESSON).order("starts_at");
    const { data: todayRentals } = await db.from("rentals").select("id,starts_at,ends_at,status, setup:setups(name), renter:users!rentals_renter_id_fkey(first_name,last_name,username)")
      .gte("starts_at", a).lt("starts_at", b).in("status", ["hold", "pending", "confirmed"]).order("starts_at");
    return { counts: await computeCounts(), today_lessons: todayLessons, today_rentals: todayRentals };
  },

  // ===== Воронки: Обучение / Индивы / Аренда зала =====
  async pipeline({ user, p }) {
    need(user, "admin", "owner");
    const g = String(p.group), st = String(p.stage);
    if (!["course", "indiv", "rent"].includes(g) || !["new", "pay", "talk", "wait", "enrolled", "closed"].includes(st)) fail("Неверный раздел");
    const nowIso = new Date().toISOString();
    const leadTypes = g === "course" ? ["trial", "waitlist", "course"] : g === "indiv" ? ["weekend_lesson"] : ["rental"];
    const kinds = g === "course" ? ["trial", "subscription"] : g === "indiv" ? ["indiv"] : ["rental"];
    const PROP_SEL = "*, student:users!proposals_student_id_fkey(id,first_name,last_name,username,phone), teacher:teachers!proposals_teacher_id_fkey(display_name), setup:setups(name)";
    const props = async (statuses: string[], days = 0) => {
      let q = db.from("proposals").select(PROP_SEL).in("kind", kinds).in("status", statuses).order("created_at", { ascending: false }).limit(100);
      if (days) q = q.gte("created_at", new Date(Date.now() - days * 86400_000).toISOString());
      return (await q).data ?? [];
    };
    const leads = async (statuses: string[]) => (await db.from("leads").select(LEAD_SEL).in("type", leadTypes).in("status", statuses).order("created_at", { ascending: false }).limit(150)).data ?? [];
    const lessonsOf = async (f: (q: any) => any) => {
      const rows = (await f(db.from("lessons").select(LESSON_SEL))).data ?? [];
      const pays = await paymentsFor(rows.map((x: any) => x.id), ["weekend_lesson", "transfer_fee"]);
      return rows.map((x: any) => ({ ...x, payment: pays.get(x.id) ?? null }));
    };
    const SENT = ["sent", "opened"];
    const indivReqs = async () => (await db.from("indiv_requests").select("*, topic:lesson_topics(name), teacher:teachers!indiv_requests_teacher_id_fkey(display_name), student:users!indiv_requests_student_id_fkey(id,first_name,last_name,username,phone)").eq("status", "open").order("created_at", { ascending: false }).limit(100)).data ?? [];
    if (g === "course") {
      if (st === "new") return { leads: await leads(["new"]) };
      // ждём оплату: абонементы без подтверждённой оплаты, доплаты за перенос, отправленные предложения
      if (st === "pay") {
        const subs = await withCounts((await db.from("subscriptions").select(SUB_SEL).eq("status", "pending_payment").order("created_at", { ascending: false }).limit(100)).data ?? []);
        const lessons = await lessonsOf((q) => q.eq("status", "hold").not("subscription_id", "is", null).order("starts_at").limit(100));
        return { subs, lessons, proposals: await props(SENT) };
      }
      if (st === "talk") return { leads: await leads(["contacted"]), proposals: await props(["draft"]) };
      // лист ожидания: оплачено, но старт позже — нужное время занято
      if (st === "wait") return { subs: await withCounts((await db.from("subscriptions").select(SUB_SEL).eq("status", "active").eq("waitlist", true).order("starts_on").limit(100)).data ?? []) };
      if (st === "enrolled") return { subs: await withCounts((await db.from("subscriptions").select(SUB_SEL).eq("status", "active").eq("waitlist", false).order("created_at", { ascending: false }).limit(200)).data ?? []) };
      return { leads: await leads(["lost"]), subs: (await db.from("subscriptions").select(SUB_SEL).eq("status", "cancelled").order("cancelled_at", { ascending: false }).limit(100)).data ?? [], proposals: await props(["expired", "cancelled"], 30) };
    }
    if (g === "indiv") {
      if (st === "new") return { leads: await leads(["new"]) };
      if (st === "pay") return { lessons: await lessonsOf((q) => q.eq("status", "hold").is("subscription_id", null).order("starts_at").limit(100)), proposals: await props(SENT) };
      if (st === "talk") return { leads: await leads(["contacted"]), proposals: await props(["draft"]), requests: await indivReqs() };
      if (st === "wait") return {};
      if (st === "enrolled") {
        const since = new Date(Date.now() - 14 * 86400_000).toISOString();
        return { lessons: await lessonsOf((q) => q.is("subscription_id", null).in("status", ["scheduled", "done", "no_show"]).gte("starts_at", since).order("starts_at").limit(300)) };
      }
      const since = new Date(Date.now() - 120 * 86400_000).toISOString();
      return { leads: await leads(["lost"]), lessons: await lessonsOf((q) => q.is("subscription_id", null).in("status", ["cancelled", "burned"]).gte("starts_at", since).order("starts_at", { ascending: false }).limit(150)), proposals: await props(["expired", "cancelled"], 30) };
    }
    // аренда зала
    const rent = async (f: (q: any) => any) => (await f(db.from("rentals").select(RENT_SEL))).data ?? [];
    if (st === "new") return { leads: await leads(["new"]) };
    if (st === "pay") {
      const hold = (await rent((q) => q.eq("status", "hold").order("starts_at").limit(100))).filter((r: any) => !r.hold_expires_at || r.hold_expires_at > nowIso);
      const pending = await rent((q) => q.eq("status", "pending").order("starts_at").limit(100));
      return { rentals: [...hold, ...pending].sort((a: any, b: any) => a.starts_at.localeCompare(b.starts_at)), proposals: await props(SENT) };
    }
    if (st === "talk") {
      const conf = await rent((q) => q.eq("status", "confirmed").gte("ends_at", nowIso).order("starts_at").limit(200));
      const withReq = conf.filter((r: any) => Array.isArray(r.requests) && r.requests.some((x: any) => x.status === "pending"));
      return { rentals: withReq, leads: await leads(["contacted"]), proposals: await props(["draft"]) };
    }
    if (st === "wait") return {};
    if (st === "enrolled") return { rentals: await rent((q) => q.eq("status", "confirmed").gte("ends_at", new Date(Date.now() - 14 * 86400_000).toISOString()).order("starts_at").limit(300)) };
    return { rentals: await rent((q) => q.in("status", ["cancelled", "expired"]).gte("starts_at", new Date(Date.now() - 90 * 86400_000).toISOString()).order("starts_at", { ascending: false }).limit(150)), leads: await leads(["lost"]), proposals: await props(["expired", "cancelled"], 30) };
  },

  // ===== Склад: товары (мерч и оборудование на продажу) =====
  async products_admin({ user, p }) {
    need(user, "admin", "owner");
    let q = db.from("products").select("*").order("sort").order("created_at", { ascending: false });
    if (p.category) q = q.eq("category", p.category);
    const { data } = await q; return data;
  },
  async product_upsert({ user, p }) {
    need(user, "admin", "owner");
    const title = String(p.title ?? "").trim();
    if (!title) fail("Укажите название");
    const price = Number(p.price);
    if (!(price >= 0)) fail("Укажите цену");
    const patch: Record<string, unknown> = { title: title.slice(0, 120), description: p.description ? String(p.description).slice(0, 1000) : null, price: Math.round(price), image_url: p.image_url ? String(p.image_url).slice(0, 500) : null, active: p.active !== false };
    patch.stock = p.stock === "" || p.stock == null ? null : Math.max(0, Math.round(Number(p.stock)));
    if (p.id) {
      const { data: cur } = await db.from("products").select("has_variants").eq("id", p.id).maybeSingle();
      if (cur?.has_variants) delete patch.stock; // остаток таких товаров считается по размерам
      await db.from("products").update(patch).eq("id", p.id); return { ok: true };
    }
    if (!["merch", "shop"].includes(p.category)) fail("Неверная категория");
    await db.from("products").insert({ ...patch, category: p.category });
    return { ok: true };
  },

  // ===== Затраты =====
  async expenses_list({ user, p }) {
    need(user, "admin", "owner");
    const cats = (Array.isArray(p.categories) ? p.categories : []).filter((c: string) => EXP_CATS.includes(c));
    if (!cats.length) fail("Не указана категория");
    checkRange(p.from, p.to);
    const { data } = await db.from("expenses").select("*").in("category", cats).gte("spent_on", p.from).lte("spent_on", p.to).order("spent_on", { ascending: false }).order("created_at", { ascending: false }).limit(500);
    const ids = [...new Set((data ?? []).flatMap((x: any) => [x.created_by, x.paid_by]).filter(Boolean))] as string[];
    const names = new Map<string, string>();
    if (ids.length) { const { data: us } = await db.from("users").select("id,first_name,last_name,username").in("id", ids); for (const u of us ?? []) names.set(u.id, uname(u)); }
    return (data ?? []).map((x: any) => ({ ...x, receipt_path: undefined, has_receipt: !!x.receipt_path, author: x.created_by ? names.get(x.created_by) ?? null : null, payer: x.paid_by ? names.get(x.paid_by) ?? null : null }));
  },
  /** Люди, которые могут заплатить из личных денег: фаундеры, администраторы, преподаватели */
  async expense_payers({ user }) {
    need(user, "admin", "owner");
    const { data } = await db.from("users").select("id,first_name,last_name,username,roles").overlaps("roles", ["owner", "admin", "teacher"]).order("first_name");
    return (data ?? []).map((u: any) => ({ id: u.id, name: uname(u), owner: u.roles.includes("owner") }));
  },
  async expense_upsert({ user, p }) {
    need(user, "admin", "owner");
    if (p.id && !has(user, "owner")) fail("Менять записи может только фаундер", 403);
    if (p.id) { const { data: ob } = await db.from("expenses").select("batch_id").eq("id", p.id).maybeSingle(); if (ob?.batch_id) fail("Это затрата из партии мерча: меняйте себестоимость в «Склад → Мерч → Приходы»"); }
    if (!EXP_CATS.includes(p.category)) fail("Неверная категория");
    const amount = Math.round(Number(p.amount));
    if (!(amount > 0)) fail("Укажите сумму");
    if (!DATE_RE.test(String(p.spent_on))) fail("Укажите дату");
    let paid_by: string | null = null;
    if (p.paid_by) {
      const { data: u } = await db.from("users").select("id,roles").eq("id", p.paid_by).maybeSingle();
      if (!u || !u.roles.some((r: string) => ["owner", "admin", "teacher"].includes(r))) fail("Выберите, кто заплатил");
      paid_by = u.id;
    }
    const row: Record<string, unknown> = { category: p.category, amount, spent_on: p.spent_on, title: p.title ? String(p.title).slice(0, 160) : null, note: p.note ? String(p.note).slice(0, 500) : null };
    if (p.id) {
      const { data: old } = await db.from("expenses").select("reimbursed_at").eq("id", p.id).maybeSingle();
      if (!old?.reimbursed_at) row.paid_by = paid_by; // после возврата денег плательщика не меняем
      await db.from("expenses").update(row).eq("id", p.id);
      return { ok: true, id: p.id };
    }
    const { data: ins } = await db.from("expenses").insert({ ...row, paid_by, created_by: user.id }).select("id").single();
    return { ok: true, id: ins?.id };
  },
  async expense_delete({ user, p }) {
    need(user, "owner");
    const { data: ob } = await db.from("expenses").select("batch_id").eq("id", p.id).maybeSingle();
    if (ob?.batch_id) fail("Это затрата из партии мерча: меняйте себестоимость в «Склад → Мерч → Приходы»");
    await db.from("expenses").delete().eq("id", p.id); return { ok: true };
  },
  /** Фаундер отмечает, что вернул деньги тому, кто заплатил из личных */
  async expense_reimburse({ user, p }) {
    need(user, "owner");
    const { data: x } = await db.from("expenses").select("id,paid_by,reimbursed_at").eq("id", p.id).maybeSingle();
    if (!x || !x.paid_by) fail("Запись не найдена");
    if (x.reimbursed_at) fail("Уже возвращено");
    await db.from("expenses").update({ reimbursed_at: new Date().toISOString(), reimbursed_by: user.id }).eq("id", p.id);
    return { ok: true };
  },
  async payroll_report({ user, s, p }) {
    need(user, "owner");
    const mk = String(p.month ?? "");
    if (!/^\d{4}-\d{2}$/.test(mk)) fail("Неверный месяц");
    return await payrollFor(s, `${mk}-01`, lastDayOf(mk));
  },

  // ===== Итоги: доход, расход, прибыль за период =====
  async finance_report({ user, s, p }) {
    need(user, "owner");
    checkRange(p.from, p.to);
    return await financeReport(s, String(p.from), String(p.to));
  },
};

/** Доход, расход и прибыль за период (и по занятиям, и «деньгами»), доли партнёров */
export async function financeReport(s: Record<string, any>, from: string, to: string) {
    const fromIso = localToUtc(from, 0).toISOString(), toIso = localToUtc(addDays(to, 1), 0).toISOString();
    const months = monthsBetween(monthKey(from), monthKey(to));
    const B: Record<string, Record<string, number>> = {};
    for (const m of months) B[m] = { income: 0, refunds: 0, payroll: 0, rent: 0, utilities: 0, operating: 0, equipment_rent: 0, equipment_sale: 0, merch: 0 };
    const GROUP: Record<string, string> = { trial: "course", subscription: "course", weekend_lesson: "indiv", transfer_fee: "fees", rental: "rent", certificate: "cert", product: "shop" };
    const by: Record<string, number> = { course: 0, indiv: 0, fees: 0, rent: 0, cert: 0, shop: 0 };
    const pays = await fetchAll((a, b) => db.from("payments").select("purpose,amount,reviewed_at").eq("status", "approved").gte("reviewed_at", fromIso).lt("reviewed_at", toIso).range(a, b));
    for (const x of pays) { by[GROUP[x.purpose] ?? "shop"] += x.amount; const m = monthKey(local(new Date(x.reviewed_at)).date); if (B[m]) B[m].income += x.amount; }
    const refs = await fetchAll((a, b) => db.from("refunds").select("amount,sent_at").in("status", ["sent", "confirmed"]).gte("sent_at", fromIso).lt("sent_at", toIso).range(a, b));
    for (const x of refs) { const m = monthKey(local(new Date(x.sent_at)).date); if (B[m]) B[m].refunds += x.amount; }
    const gross = sum(Object.values(by)), refundsTotal = sum(refs.map((x) => x.amount));
    // затраты
    const exp = await fetchAll((a, b) => db.from("expenses").select("category,amount,spent_on").gte("spent_on", from).lte("spent_on", to).range(a, b));
    const ex: Record<string, number> = { utilities: 0, operating: 0, equipment_rent: 0, equipment_sale: 0, merch: 0 };
    for (const x of exp) { ex[x.category] += x.amount; const m = monthKey(x.spent_on); if (B[m]) B[m][x.category] += x.amount; }
    const pay = await payrollFor(s, from, to);
    for (const [m, v] of Object.entries(pay.by_month)) if (B[m]) B[m].payroll += v;
    const rent = rentBetween(s.finance, from, to);
    for (const r of rent) if (B[r.month]) B[r.month].rent += r.amount;
    const rentTotal = sum(rent.map((r) => r.amount));
    const expTotal = pay.total + rentTotal + sum(Object.values(ex));
    // загрузка сетапов (уроки школы) за период
    let schoolDays = 0;
    for (let d = from; d <= to; d = addDays(d, 1)) if (s.schedule.school_days.includes(weekdayOf(d))) schoolDays++;
    const slots = Math.max(1, Math.floor((s.schedule.close_hour - s.schedule.open_hour) / (s.schedule.slot_minutes / 60)));
    const { data: setups } = await db.from("setups").select("id,name").eq("active", true);
    const ls = await fetchAll((a, b) => db.from("lessons").select("setup_id,status").in("status", ACTIVE_LESSON).gte("starts_at", fromIso).lt("starts_at", toIso).range(a, b));
    const load = (setups ?? []).map((st: any) => {
      const n = ls.filter((l) => l.setup_id === st.id).length, cap = schoolDays * slots;
      return { setup: st.name, lessons: n, capacity: cap, pct: cap ? Math.round(100 * n / cap) : 0 };
    });
    const merch = await merchProfit(fromIso, toIso);
    const cash = await cashPart(from, to, fromIso, toIso, pay.total, gross - refundsTotal, expTotal);
    const partners = await partnersPart(gross - refundsTotal - expTotal, from, to);
    return {
      from, to, cash, partners, merch,
      income: { gross, refunds: refundsTotal, net: gross - refundsTotal, by },
      expense: { total: expTotal, payroll: pay.total, rent: rentTotal, ...ex },
      profit: gross - refundsTotal - expTotal,
      months: months.map((m) => {
        const x = B[m]; const inc = x.income - x.refunds; const ee = x.payroll + x.rent + x.utilities + x.operating + x.equipment_rent + x.equipment_sale + x.merch;
        return { month: m, income: inc, expense: ee, profit: inc - ee };
      }),
      payroll_topup: pay.topup,
      payroll: pay.teachers.map((t: any) => ({ name: t.name, pay_pct: t.pay_pct, private_fee: t.private_fee, lessons: t.lessons, base: t.base, payout: t.payout })),
      rent, load,
    };
}
