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
