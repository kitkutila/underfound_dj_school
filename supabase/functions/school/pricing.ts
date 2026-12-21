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
/** Студия на частный урок (90 минут, бронь 120) */
export const lessonStudio = (s: any) => Number(s?.prices?.lesson_studio ?? 20000);
/** Цена частного урока = гонорар преподавателя + студия */
export const privatePrice = (s: any, t?: any) => privateFee(s, t) + lessonStudio(s);

/** Скидка на аренду в зависимости от числа часов: 2–3 ч, 4–6 ч, 7–12 ч */
export function tierPct(s: any, hours: number): number {
  const p = s?.prices ?? {};
  return hours >= 7 ? Number(p.disc_7_12 ?? 30) : hours >= 4 ? Number(p.disc_4_6 ?? 20) : hours >= 2 ? Number(p.disc_2_3 ?? 10) : 0;
}
/** Аренда студии на n часов: n × цена часа, минус скидка за длительность */
export function rentalPrice(s: any, hours: number): number {
  return Math.round(hours * Number(s?.prices?.rental_hour ?? 0) * (1 - tierPct(s, hours) / 100));
}
/** Число из разового правила: пусто → null, неверное → ошибка текстом */
export function ruleNum(v: unknown, max: number, what: string): number | null {
  if (v === null || v === undefined || v === "") return null;
  const x = Number(v);
  if (isNaN(x) || x < 0 || x > max) throw new Error(`Правило: проверьте «${what}»`);
  return Math.round(x);
}
