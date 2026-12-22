// Цены и условия: базовые условия школы (settings.payroll и settings.prices) и индивидуальные условия преподавателя.
// Пустое (null) поле у преподавателя означает «как в базовых условиях».
export const PAYROLL_DEFAULT = { teacher_pct: 50, private_fee: 20000 };
export const payrollBase = (s: any) => ({ ...PAYROLL_DEFAULT, ...(s?.payroll ?? {}) });
const num = (v: unknown): number | null => (v === null || v === undefined || v === "" || isNaN(Number(v)) ? null : Number(v));

/** Цена абонемента (8 уроков): у преподавателя своя, иначе общая */
export const subPrice = (s: any, t?: any) => { const v = num(t?.sub_price); return v !== null && v > 0 ? v : Number(s?.prices?.subscription ?? 0); };
/** Процент преподавателя от оплаты урока абонемента */
export const teacherPct = (s: any, t?: any) => num(t?.pay_pct) ?? payrollBase(s).teacher_pct;
/** Гонорар преподавателя за один частный урок */
export const privateFee = (s: any, t?: any) => num(t?.private_fee) ?? payrollBase(s).private_fee;
/** Длительность частного урока, мин: студия берётся на 2 часа = 110 мин урока + 10 мин на уборку (курсовые уроки — отдельно, schedule.lesson_minutes) */
export const indivMinutes = (s: any) => Number(s?.schedule?.indiv_minutes ?? 110) || 110;
/** Миллисекунды из часов с округлением до минуты (110 мин = 1,8333… ч не должно давать дрейф) */
export const hoursMs = (h: number | string) => Math.round(Number(h) * 60) * 60_000;
/** Студия на частный урок = аренда на 2 часа (по прайсу аренды) */
export const lessonStudio = (s: any) => rentalPrice(s, 2);
/** Цена частного урока = гонорар преподавателя + студия */
export const privatePrice = (s: any, t?: any) => privateFee(s, t) + lessonStudio(s);

/** Ставка за час при аренде от 3 часов: 3–5 ч, 6–9 ч, 10–12 ч (действует на ВСЕ часы, в том числе первый и второй) */
export function rentRate(s: any, hours: number): number {
  const p = s?.prices ?? {};
  return hours >= 10 ? Number(p.rate_10_12 ?? 7500) : hours >= 6 ? Number(p.rate_6_9 ?? 8000) : Number(p.rate_3_5 ?? 9000);
}
/** Аренда студии на n часов: 1 ч — своя цена, 2 ч — своя цена, от 3 ч — часы × ставка диапазона */
export function rentalPrice(s: any, hours: number): number {
  const p = s?.prices ?? {};
  if (hours <= 1) return Math.round(hours * Number(p.rental_hour ?? 15000));
  if (hours === 2) return Number(p.rental_2h ?? 20000);
  return Math.round(hours * rentRate(s, hours));
}
/** Число из разового правила: пусто → null, неверное → ошибка текстом */
export function ruleNum(v: unknown, max: number, what: string): number | null {
  if (v === null || v === undefined || v === "") return null;
  const x = Number(v);
  if (isNaN(x) || x < 0 || x > max) throw new Error(`Правило: проверьте «${what}»`);
  return Math.round(x);
}

// ---------- скидки в расчёте выплаты преподавателю (чистые функции, без базы) ----------
export type SubTerms = { list: number; tdisc: number; by: string | null };
/**
 * Абонемент со скидкой: цена одного урока до скидки и скидка за счёт преподавателя на один урок.
 * Пока оплачена только часть (например, предоплата), доля начисляется в той же пропорции.
 * Скидка преподавателя без его согласия считается школьной. Без скидки возвращает null: доля считается от оплаты.
 */
export function subDiscountTerms(x: any, livePaid: number, hasPays: boolean): SubTerms | null {
  const disc = Number(x.discount_amount ?? 0);
  if (x.list_price == null || !(disc > 0)) return null;
  const total = Math.max(1, Number(x.lessons_total) || 1);
  const due = Math.max(0, Number(x.list_price) - disc);
  const frac = hasPays && due > 0 ? Math.min(1, livePaid / due) : 1;
  const agreed = x.discount_by === "teacher" && x.discount_status === "agreed";
  return { list: frac * Number(x.list_price) / total, tdisc: agreed ? frac * disc / total : 0, by: x.discount_by === "teacher" && !agreed ? "school" : x.discount_by };
}
/**
 * Выплата преподавателю за один урок.
 * Школьная скидка и промо не уменьшают долю преподавателя: она считается от полной цены, недостающее школа доплачивает (topup).
 * Скидка за счёт преподавателя вычитается из его доли только после его согласия.
 */
export function lessonPayout(o: { kind: "trial" | "course" | "indiv"; base: number; pct: number; fee: number; terms: SubTerms | null; lesson?: any }) {
  const l = o.lesson ?? {};
  const ldiscAgreed = o.kind === "indiv" && l.discount_by === "teacher" && l.discount_status === "agreed";
  const pct = o.kind === "trial" ? 100 : o.pct;
  const pay = o.kind === "indiv" ? Math.max(0, o.fee - (ldiscAgreed ? Number(l.discount_amount ?? 0) : 0))
    : o.terms ? Math.max(0, Math.round(o.terms.list * pct / 100 - o.terms.tdisc))
    : Math.round(o.base * pct / 100);
  const disc = o.kind !== "indiv" ? (o.terms ? o.terms.by : null)
    : Number(l.discount_amount ?? 0) > 0 ? (l.discount_by === "teacher" && !ldiscAgreed ? "school" : l.discount_by) : null;
  return { pay, disc, topup: Math.max(0, pay - Math.round(o.base)) };
}
