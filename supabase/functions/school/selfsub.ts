// Самостоятельная запись на абонемент (8 уроков): гость выбирает дни, время, преподавателя, уровень и сетап в любом порядке,
// варианты каждого поля сужаются по остальным. Время закрепляется за гостем на срок оплаты, чек подтверждает администратор.
import { addDays, db, esc, fail, fmtDateTime, local, localToUtc, notifyStaff, notifyUser, weekdayOf } from "./core.ts";
import { proposalCfg } from "./proposals.ts";
import { subPrice } from "./pricing.ts";

export const LEVELS: Record<string, string> = { zero: "С нуля", continue: "Продолжающий", scratch: "Освоить скрэтчинг" };
export const SETUP_KINDS: Record<string, string> = { controller: "Контроллер", cdj: "Сидюки", turntable: "Вертаки" };
const PAIR_DAYS: Record<string, number[]> = { mon_wed: [1, 3], tue_thu: [2, 4] };
const LEAD_HOURS = 24;   // первый урок не раньше чем через сутки
const SEARCH_DAYS = 21;  // ищем дату старта в пределах трёх недель
const LESSONS = 8;

type Combo = { amount: number; teacher_id: string; teacher: string; setup_id: string; setup: string; setup_kind: string | null; levels: string[]; day_pair: string; hour: number; start_date: string; load: number; contested?: boolean };
type Sel = { days: string | null; hour: number | null; teacher: string | null; level: string | null; setup: string | null };

/** Бесплатные брони без предоплаты: время за ними держится, но другой ученик может встать в очередь на него */
export async function softLessons() {
  const { data: subs } = await db.from("subscriptions").select("id").eq("status", "pending_payment").in("booking", ["free", "prepay_wait"]);
  const ids = (subs ?? []).map((x: any) => x.id);
  if (!ids.length) return [] as any[];
  const { data } = await db.from("lessons").select("id,teacher_id,setup_id,starts_at,ends_at,subscription_id").in("subscription_id", ids).eq("status", "hold");
  return data ?? [];
}

/** Все реально возможные варианты: преподаватель × пара дней × час, где свободны 8 уроков подряд (самая ранняя дата старта) */
export async function buildCombos(s: any, H: any, count = LESSONS): Promise<Combo[]> {
  const [{ data: ts }, { data: av }, { data: su }] = await Promise.all([
    db.from("teachers").select("user_id,display_name,setup_id,levels,sub_price").eq("active", true),
    db.from("teacher_availability").select("*"),
    db.from("setups").select("id,name,kind,active"),
  ]);
  const setups = new Map<string, any>((su ?? []).map((x: any) => [x.id, x]));
  const today = local(new Date()).date;
  const busy = await H.busyIn(localToUtc(today, 0).toISOString(), localToUtc(addDays(today, SEARCH_DAYS + 70), 0).toISOString());
  // бесплатные брони не считаем занятыми: такое время показываем с пометкой «можно встать в очередь»
  const soft = new Set((await softLessons()).map((x: any) => x.id));
  const busySoft = { ...busy, lessons: (busy.lessons ?? []).filter((l: any) => !soft.has(l.id)) };
  const slotH = s.schedule.slot_minutes / 60;
  const earliest = Date.now() + LEAD_HOURS * 3600_000;
  const hours: number[] = H.startHours(s);
  const out: Combo[] = [];
  for (const t of ts ?? []) {
    const setup = t.setup_id ? setups.get(t.setup_id) : null;
    const windows = (av ?? []).filter((a: any) => a.teacher_id === t.user_id);
    if (!setup || !setup.active || windows.length === 0) continue; // без сетапа и без окон записать нельзя
    const free = (d: string, h: number) => windows.some((a: any) => a.weekday === weekdayOf(d) && a.start_hour <= h && a.end_hour >= h + slotH) && H.lessonFree(s, busySoft, t.user_id, t.setup_id, localToUtc(d, h));
    const load = (busy.lessons ?? []).filter((l: any) => l.teacher_id === t.user_id).length;
    for (const pair of Object.keys(PAIR_DAYS)) for (const h of hours) {
      for (let i = 0; i <= SEARCH_DAYS; i++) {
        const d = addDays(today, i);
        if (!PAIR_DAYS[pair].includes(weekdayOf(d)) || localToUtc(d, h).getTime() < earliest) continue;
        const dates: string[] = H.pairDates(pair, d, count);
        if (dates.length === count && dates.every((x) => free(x, h))) {
          out.push({ amount: subPrice(s, t), teacher_id: t.user_id, teacher: t.display_name ?? "Преподаватель", setup_id: setup.id, setup: setup.name, setup_kind: setup.kind ?? null, levels: t.levels ?? [], day_pair: pair, hour: h, start_date: d, load, contested: soft.size > 0 && !dates.every((x) => H.lessonFree(s, busy, t.user_id, t.setup_id, localToUtc(x, h))) });
          break;
        }
      }
    }
  }
  return out;
}

function parseSel(p: any): Sel {
  const str = (v: unknown) => (v == null || v === "" ? null : String(v));
  return { days: str(p.days), hour: p.hour == null || p.hour === "" ? null : Number(p.hour), teacher: str(p.teacher_id), level: str(p.level), setup: str(p.setup) };
}
/** Вариант подходит под выбор; skip — поле, которое не учитываем (чтобы показать его варианты при уже выбранных остальных) */
const fits = (c: Combo, sel: Sel, skip?: keyof Sel) =>
  (skip === "days" || !sel.days || c.day_pair === sel.days) &&
  (skip === "hour" || sel.hour == null || c.hour === sel.hour) &&
  (skip === "teacher" || !sel.teacher || c.teacher_id === sel.teacher) &&
  (skip === "level" || !sel.level || c.levels.includes(sel.level)) &&
  (skip === "setup" || !sel.setup || c.setup_kind === sel.setup);
const best = (list: Combo[]) => [...list].sort((a, b) => a.start_date.localeCompare(b.start_date) || a.load - b.load || a.hour - b.hour)[0] ?? null;

export const bookingCfg = (s: any) => ({ prepay_pct: 30, contest_hours: 24, rest_hours_before: 24, refund_days: 14, free_release_hours: 24, ...(s.booking ?? {}) });

/** Бесплатная бронь: 8 уроков в статусе «бронь» без срока; держится, пока на это время не появится интерес */
export async function createFreeBooking(s: any, H: any, studentId: string, c: Combo) {
  const owner = (await db.from("users").select("*").contains("roles", ["owner"]).limit(1).single()).data;
  if (!owner) fail("Школа ещё не настроена", 503);
  const r: any = await H.actions.subscription_create({ user: owner, s, p: { student_id: studentId, teacher_id: c.teacher_id, kind: "subscription", day_pair: c.day_pair, start_date: c.start_date, date: c.start_date, start_hour: c.hour, amount: c.amount, no_payment: true } });
  const prepay = Math.round(c.amount * bookingCfg(s).prepay_pct / 100);
  const { data: sub } = await db.from("subscriptions").update({ booking: "free", total_amount: c.amount, prepay_amount: prepay }).eq("id", r.subscription.id).select("*").single();
  await db.from("lessons").update({ status: "hold", hold_expires_at: null }).eq("subscription_id", r.subscription.id).eq("status", "scheduled");
  return sub;
}

/** Время занято бесплатной бронью: встаём в очередь, держателю даём сутки закрепить время предоплатой или отказаться */
async function queueFor(s: any, H: any, user: any, c: Combo) {
  const cfg = bookingCfg(s);
  const dates: string[] = H.pairDates(c.day_pair, c.start_date, LESSONS);
  const soft = await softLessons();
  const holders = new Set<string>();
  for (const d of dates) for (const l of soft) {
    if (!H.lessonFree(s, { lessons: [l], rentals: [] }, c.teacher_id, c.setup_id, localToUtc(d, c.hour))) holders.add(l.subscription_id);
  }
  const list = [...holders];
  const { data: ent } = await db.from("booking_queue").insert({ student_id: user.id, teacher_id: c.teacher_id, day_pair: c.day_pair, start_hour: c.hour, start_date: c.start_date, amount: c.amount, holder_sub_id: list[0] ?? null }).select("*").single();
  const deadline = new Date(Date.now() + cfg.contest_hours * 3600_000);
  for (const hid of list) {
    const { data: h } = await db.from("subscriptions").select("*").eq("id", hid).maybeSingle();
    if (!h || h.booking !== "free") continue;
    await db.from("subscriptions").update({ booking: "prepay_wait", contest_deadline: deadline.toISOString() }).eq("id", hid);
    await notifyUser(h.student_id, `👀 На время, которое вы забронировали, есть другой желающий.\nЗакрепите его предоплатой <b>${(h.prepay_amount ?? 0).toLocaleString("ru-RU")} ₸</b> (${cfg.prepay_pct}%) или откажитесь до <b>${fmtDateTime(deadline)}</b>. Если оплаты не будет, бронь снимется.`);
  }
  const { count } = await db.from("booking_queue").select("id", { count: "exact", head: true }).eq("status", "waiting").eq("teacher_id", c.teacher_id).eq("day_pair", c.day_pair).eq("start_hour", c.hour).eq("start_date", c.start_date).lte("created_at", ent!.created_at);
  await notifyStaff(`⏳ Очередь на время: <b>${esc([user.first_name, user.last_name].filter(Boolean).join(" ") || (user.username ? "@" + user.username : "Гость"))}</b> хочет ${esc(c.teacher)} · ${fmtDateTime(localToUtc(c.start_date, c.hour))}. Время забронировано другим, ему дали ${cfg.contest_hours} ч.`, "lead", "adm:course");
  return { queued: true, position: count ?? 1, deadline: deadline.toISOString(), start_date: c.start_date, teacher: c.teacher, hour: c.hour, day_pair: c.day_pair };
}

export function makeSelfSub(H: any) {
  const actions: Record<string, (c: any) => Promise<unknown>> = {
    async sub_self_options({ s, p }) {
      const trial = p.kind === "trial", n = trial ? 1 : LESSONS;
      const all = await buildCombos(s, H, n);
      const sel = parseSel(p);
      const uniq = <T>(a: T[]) => [...new Set(a)];
      const forField = (f: keyof Sel) => all.filter((c) => fits(c, sel, f));
      const teachers = new Map<string, string>(); for (const c of forField("teacher")) teachers.set(c.teacher_id, c.teacher);
      const matching = all.filter((c) => fits(c, sel));
      const pick = best(matching);
      return {
        options: {
          days: uniq(forField("days").map((c) => c.day_pair)),
          hours: uniq(forField("hour").map((c) => c.hour)).sort((a, b) => a - b),
          teachers: [...teachers].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
          levels: Object.keys(LEVELS).filter((k) => forField("level").some((c) => c.levels.includes(k))),
          setups: [],
        },
        catalog: { levels: LEVELS, setups: SETUP_KINDS },
        count: matching.length,
        pick: pick && { teacher_id: pick.teacher_id, teacher: pick.teacher, setup: pick.setup, setup_kind: pick.setup_kind, day_pair: pick.day_pair, hour: pick.hour, start_date: pick.start_date, dates: H.pairDates(pick.day_pair, pick.start_date, n).map((d: string) => localToUtc(d, pick.hour).toISOString()) },
        // Готовые предложения: ближайшие по дате старта (у каждого — своё время, преподаватель и даты)
        offers: [...matching].sort((a, b) => a.start_date.localeCompare(b.start_date) || a.load - b.load || a.hour - b.hour).slice(0, 8).map((c) => {
          const ds: string[] = H.pairDates(c.day_pair, c.start_date, n);
          return { teacher_id: c.teacher_id, teacher: c.teacher, setup: c.setup, day_pair: c.day_pair, hour: c.hour, start_date: c.start_date, first: ds[0], last: ds[ds.length - 1], lessons: n, amount: trial ? H.price(s, "trial") : c.amount, contested: !!c.contested };
        }),
        amount: H.price(s, trial ? "trial" : "subscription"),
        slot_minutes: s.schedule.slot_minutes, lessons: n,
      };
    },

    // Запись: создаём абонемент и 8 уроков со статусом «бронь», время держится на срок оплаты (как у предложений менеджера)
    async sub_self_create({ user, s, p }) {
      const trial = p.kind === "trial";
      const { data: held } = await db.from("lessons").select("id,hold_expires_at").eq("student_id", user.id).eq("status", "hold").not("subscription_id", "is", null).limit(20);
      if ((held ?? []).some((l: any) => !l.hold_expires_at || new Date(l.hold_expires_at) > new Date())) fail("У вас уже есть неоплаченная запись на абонемент. Загрузите чек или дождитесь снятия брони.");
      if (trial) {
        const { data: prev } = await db.from("subscriptions").select("id,status").eq("student_id", user.id).in("status", ["pending_payment", "active", "finished"]).limit(1);
        if ((prev ?? []).length) fail("Пробный урок доступен только новым ученикам. Запишитесь на абонемент.");
      }
      const all = await buildCombos(s, H, trial ? 1 : LESSONS);
      const c = all.find((x) => x.teacher_id === p.teacher_id && x.day_pair === p.day_pair && x.hour === Number(p.start_hour));
      if (!c || c.start_date !== p.start_date) fail("Это время только что заняли. Выберите заново.", 409);
      if (!trial) {
        const { data: inq } = await db.from("booking_queue").select("id").eq("student_id", user.id).eq("status", "waiting").limit(1);
        if ((inq ?? []).length) fail("Вы уже стоите в очереди на время. Выйдите из очереди на вкладке «Курс», чтобы выбрать другое.");
        if (c.contested) return await queueFor(s, H, user, c);
        const sub = await createFreeBooking(s, H, user.id, c);
        await notifyStaff(`🆕 Бесплатная бронь времени (абонемент): <b>${esc([user.first_name, user.last_name].filter(Boolean).join(" ") || (user.username ? "@" + user.username : "Гость"))}</b>\n${esc(c.teacher)} · ${fmtDateTime(localToUtc(c.start_date, c.hour))}`, "lead", "adm:course");
        return { subscription: sub, booking: "free", total: c.amount, prepay_amount: sub.prepay_amount };
      }
      let admin = (await db.from("users").select("*").contains("roles", ["owner"]).limit(1).single()).data;
      if (!admin) fail("Школа ещё не настроена", 503);
      const r: any = await H.actions.subscription_create({ user: admin, s, p: { student_id: user.id, teacher_id: c.teacher_id, kind: "trial", day_pair: c.day_pair, start_date: c.start_date, date: c.start_date, start_hour: c.hour } });
      const holdUntil = new Date(Date.now() + proposalCfg(s).hold_minutes * 60_000).toISOString();
      await db.from("lessons").update({ status: "hold", hold_expires_at: holdUntil }).eq("subscription_id", r.subscription.id).eq("status", "scheduled");
      await notifyStaff(`🆕 Запись из приложения (пробный урок): <b>${esc([user.first_name, user.last_name].filter(Boolean).join(" ") || (user.username ? "@" + user.username : "Гость"))}</b>\n${esc(c.teacher)} · ${fmtDateTime(localToUtc(c.start_date, c.hour))}`, "lead", "adm:course");
      return { subscription: r.subscription, payment: r.payment, hold_until: holdUntil };
    },
  };
  return actions;
}
