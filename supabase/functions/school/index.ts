// UNDERFOUND API: один эндпоинт, действия по ролям. Авторизация — подпись Telegram initData.
import { notifyDj } from "./notif.ts";
import { NOTIFY_EVENTS, tgSendDocument,
  addDays, cors, db, dropSettingsCache, esc, fail, fmtDateTime, getSettings, HttpError, json, local, localToUtc,
  auditWrite, notifyStaff, notifyUser, sha256Hex, upsertTgUser, verifyInitData, weekdayOf,
} from "./core.ts";
import { handleBot } from "./bot.ts";
import { handleCron } from "./cron.ts";
import { finActions, payrollFor } from "./fin.ts";
import { payoutActions } from "./payouts.ts";
import { merchActions, merchPhotos, merchPhotoSave, recomputeStock } from "./merch.ts";
import { peopleActions } from "./people.ts";
import { profileActions } from "./profile.ts";
import { publicActions, sessionUser } from "./auth.ts";
import { indivCfg, makeIndiv } from "./indiv.ts";
import { makeProposals } from "./proposals.ts";
import { LEVELS, makeSelfSub, SETUP_KINDS } from "./selfsub.ts";
import { makeBooking } from "./booking.ts";
import { makeNotif } from "./notif.ts";
import { makeAdminPay } from "./adminpay.ts";
import { makeDebts } from "./debts.ts";
import { askTeacherDiscount, discountOf, makeDiscounts } from "./discounts.ts";
import { hoursMs, indivMinutes, lessonStudio, privateFee, privatePrice, rentalPrice, ruleNum, subPrice, teacherPct } from "./pricing.ts";
import { makeServe } from "./serve.ts";
import { makeAudit } from "./audit.ts";

type U = { id: string; tg_id: number | null; roles: string[]; first_name: string | null; last_name: string | null; username: string | null; offer_version: number | null; phone: string | null };
type Ctx = { user: U; s: Record<string, any>; p: Record<string, any> };

const ACTIVE_LESSON = ["scheduled", "hold", "done", "no_show"];
const has = (u: U, ...roles: string[]) => roles.some((r) => u.roles.includes(r));
const need = (u: U, ...roles: string[]) => { if (!has(u, ...roles)) fail("Нет доступа", 403); };
const isStaff = (u: U) => has(u, "admin", "owner");
const uname = (u: any) => [u?.first_name, u?.last_name].filter(Boolean).join(" ") || (u?.username ? "@" + u.username : "Без имени");

// ---------- Слоты ----------
function startHours(s: any): number[] {
  const sc = s.schedule; const step = sc.slot_minutes / 60; const out: number[] = [];
  for (let h = sc.open_hour; h + step <= sc.close_hour; h += step) out.push(h);
  return out;
}
// Запас после аренды (мин): последние минуты брони уходят на подготовку к следующей аренде
const rentalBufMs = (sched: any) => (Number(sched?.rental_buffer_minutes ?? 10) || 0) * 60_000;
async function busyIn(fromIso: string, toIso: string) {
  const now = Date.now();
  const { data: schRow } = await db.from("settings").select("value").eq("key", "schedule").maybeSingle();
  const buf = rentalBufMs(schRow?.value);
  const { data: lessons } = await db.from("lessons").select("id,teacher_id,setup_id,starts_at,ends_at,status,hold_expires_at")
    .gte("starts_at", new Date(new Date(fromIso).getTime() - 6 * 3600_000).toISOString()).lt("starts_at", toIso).in("status", ACTIVE_LESSON);
  const { data: rentals } = await db.from("rentals").select("id,setup_id,starts_at,ends_at,status,hold_expires_at")
    .lt("starts_at", toIso).gt("ends_at", new Date(new Date(fromIso).getTime() - buf).toISOString()).in("status", ["hold", "pending", "confirmed"]);
  const alive = (x: any) => !(x.status === "hold" && x.hold_expires_at && new Date(x.hold_expires_at).getTime() < now);
  // занятость аренды = до конца брони + запас на подготовку
  const rentalsBusy = (rentals ?? []).filter(alive).map((r: any) => ({ ...r, ends_at: new Date(new Date(r.ends_at).getTime() + buf).toISOString() }));
  const lessonsBusy = (lessons ?? []).filter(alive);
  // предложения менеджера держат время, пока не истёк срок ожидания (черновик время не держит)
  const { data: props } = await db.from("proposals").select("id,kind,teacher_id,setup_id,slots").in("status", ["sent", "opened"]).gt("hold_until", new Date(now).toISOString());
  const f = new Date(fromIso).getTime() - 6 * 3600_000, t = new Date(toIso).getTime();
  for (const pr of props ?? []) {
    (pr.slots ?? []).forEach((sl: any, i: number) => {
      const a = new Date(sl.starts_at).getTime(), e = new Date(sl.ends_at).getTime();
      if (a >= t || e + buf <= f) return;
      if (pr.kind === "rental") rentalsBusy.push({ id: `prop:${pr.id}:${i}`, setup_id: pr.setup_id, starts_at: sl.starts_at, ends_at: new Date(e + buf).toISOString(), status: "hold", hold_expires_at: null });
      else lessonsBusy.push({ id: `prop:${pr.id}:${i}`, teacher_id: pr.teacher_id, setup_id: pr.setup_id, starts_at: sl.starts_at, ends_at: sl.ends_at, status: "hold", hold_expires_at: null });
    });
  }
  return { lessons: lessonsBusy, rentals: rentalsBusy };
}
const overlap = (a1: number, a2: number, b1: number, b2: number) => a1 < b2 && b1 < a2;
/** Сколько занимает урок в календаре: длительность + запас слота (обычно 90 мин + 30 = 120). */
function lessonBlockMs(s: any, l: any): number {
  const slot = s.schedule.slot_minutes * 60_000;
  const dur = l?.ends_at ? new Date(l.ends_at).getTime() - new Date(l.starts_at).getTime() : 0;
  // курсовой урок (≤ lesson_minutes): длительность + запас слота (90 + 30 = 120);
  // частный (длиннее): длительность + запас аренды (110 + 10 = 120, как аренда на 2 часа)
  if (dur > s.schedule.lesson_minutes * 60_000) return Math.max(slot, dur + rentalBufMs(s.schedule));
  const pad = Math.max(0, slot - s.schedule.lesson_minutes * 60_000);
  return Math.max(slot, dur + pad);
}
// Правила отмен и переносов (настраивает фаундер): шкала штрафов и условия переносов
const POLICY_DEFAULT = { cancel_h1: 72, cancel_h2: 24, cancel_h3: 3, cancel_p2: 30, cancel_p3: 50, cancel_p4: 100, indiv_xfer_max: 1, indiv_xfer_pct: 0, indiv_xfer_days: 14, rental_xfer_max: 1, rental_xfer_days: 14, problem_minutes_before: 5 };
const policyOf = (s: any) => ({ ...POLICY_DEFAULT, ...(s?.policy ?? {}) });
/** Штраф за отмену в процентах: 72+ ч — 0, 24–72 — 30, 3–24 — 50, меньше 3 — 100 */
function cancelPct(hoursLeft: number, pol: any): number {
  return hoursLeft >= pol.cancel_h1 ? 0 : hoursLeft >= pol.cancel_h2 ? pol.cancel_p2 : hoursLeft >= pol.cancel_h3 ? pol.cancel_p3 : pol.cancel_p4;
}

function lessonFree(s: any, busy: any, teacherId: string, setupId: string | null, start: Date, ignoreId?: string, blockMs?: number) {
  const slotMs = blockMs ?? s.schedule.slot_minutes * 60_000;
  const a1 = start.getTime(), a2 = a1 + slotMs;
  for (const l of busy.lessons) {
    if (l.id === ignoreId) continue;
    const b1 = new Date(l.starts_at).getTime();
    if (!overlap(a1, a2, b1, b1 + lessonBlockMs(s, l))) continue;
    return false; // в студии идёт один урок за раз: сэтап и преподаватель значения не имеют
  }
  for (const r of busy.rentals) {
    if (r.setup_id && setupId && r.setup_id !== setupId) continue; // аренда другого сетапа не мешает
    if (overlap(a1, a2, new Date(r.starts_at).getTime(), new Date(r.ends_at).getTime())) return false;
  }
  return true;
}
async function teacherAvailable(teacherId: string, weekday: number, hour: number, s: any, strict = false) {
  const { data } = await db.from("teacher_availability").select("*").eq("teacher_id", teacherId);
  if (!data || data.length === 0) return !strict; // окна не заданы: для записи админом — свободен, для переносов — нет
  const end = hour + s.schedule.slot_minutes / 60;
  return data.some((a) => a.weekday === weekday && a.start_hour <= hour && a.end_hour >= end);
}
const PAIRS: Record<string, number[]> = { mon_wed: [1, 3], tue_thu: [2, 4] };
function pairDates(pair: string, startDate: string, count: number): string[] {
  const days = PAIRS[pair]; if (!days) fail("Неверная пара дней");
  const out: string[] = []; let d = startDate;
  for (let i = 0; i < 120 && out.length < count; i++, d = addDays(d, 1)) if (days.includes(weekdayOf(d))) out.push(d);
  return out;
}
function price(s: any, what: string, extra = 0): number {
  const p = s.prices;
  switch (what) {
    case "trial": return Math.round(p.lesson * p.trial_pct / 100);
    case "subscription": return p.subscription;
    case "transfer_fee": return Math.round(p.lesson * p.transfer_fee_pct / 100);
    case "rental": return rentalPrice(s, extra);
    case "weekend_lesson": return privatePrice(s);
  }
  return 0;
}
async function createPayment(userId: string, purpose: string, amount: number, refId: string | null) {
  const { data, error } = await db.from("payments").insert({ user_id: userId, purpose, amount, ref_id: refId }).select("*").single();
  if (error) throw error; return data;
}
/** После загрузки чека бронь под этот платёж больше не истекает по таймеру */
async function releaseHolds(pay: any) {
  if (pay.purpose === "rental") await db.from("rentals").update({ status: "pending", hold_expires_at: null }).eq("id", pay.ref_id).in("status", ["hold"]);
  if (pay.purpose === "transfer_fee" || pay.purpose === "weekend_lesson") await db.from("lessons").update({ hold_expires_at: null }).eq("id", pay.ref_id).eq("status", "hold");
  if (pay.purpose === "subscription" || pay.purpose === "trial") await db.from("lessons").update({ hold_expires_at: null }).eq("subscription_id", pay.ref_id).eq("status", "hold");
}
/** Куда открыть приложение по кнопке в уведомлении о возврате или заявке */
const PAY_CAT: Record<string, string> = { subscription: "course", trial: "course", transfer_fee: "course", rental: "rent", weekend_lesson: "indiv", certificate: "cert", product: "other" };
const PAY_CAT_RU: Record<string, string> = { course: "Обучение", rent: "Аренда зала", indiv: "Индивы", cert: "Сертификаты", other: "Покупки" };
/** Покупки пользователя: фильтры p.from / p.to (даты) и p.kinds (course, rent, indiv, cert); без kinds — все */
async function purchasesRows(user: U, p: any) {
  const { data } = await db.from("payments").select("id,created_at,purpose,amount,status,ref_id").eq("user_id", user.id).order("created_at", { ascending: false }).limit(1000);
  const all = data ?? [];
  const ids = (purpose: string[]) => all.filter((x: any) => purpose.includes(x.purpose) && x.ref_id).map((x: any) => x.ref_id);
  const load = async (table: string, cols: string, list: string[]) => list.length ? (await db.from(table).select(cols).in("id", list)).data ?? [] : [];
  const [rentals, lessons, subs, certs, prods] = await Promise.all([
    load("rentals", "id,starts_at", ids(["rental"])), load("lessons", "id,starts_at", ids(["weekend_lesson", "transfer_fee"])),
    load("subscriptions", "id,starts_on,kind", ids(["subscription", "trial"])), load("certificates", "id,kind,value", ids(["certificate"])), load("products", "id,title", ids(["product"])),
  ]);
  const by = (arr: any[]) => new Map<string, any>(arr.map((x: any) => [x.id, x]));
  const R = by(rentals), L = by(lessons), S = by(subs), C = by(certs), P = by(prods);
  const kinds: string[] = Array.isArray(p?.kinds) ? p.kinds.map(String) : [];
  const from = /^\d{4}-\d{2}-\d{2}$/.test(p?.from ?? "") ? p.from : null, to = /^\d{4}-\d{2}-\d{2}$/.test(p?.to ?? "") ? p.to : null;
  const rows = all.map((x: any) => {
    const cat = PAY_CAT[x.purpose] ?? "other", d = local(new Date(x.created_at)).date;
    const when = (iso?: string) => iso ? " · " + fmtDateTime(iso) : "";
    const title = x.purpose === "rental" ? "Аренда студии" + when(R.get(x.ref_id)?.starts_at)
      : x.purpose === "weekend_lesson" ? "Урок в выходной" + when(L.get(x.ref_id)?.starts_at)
      : x.purpose === "transfer_fee" ? "Доплата за перенос" + when(L.get(x.ref_id)?.starts_at)
      : x.purpose === "subscription" ? "Абонемент" + (x.part === "prepay" ? " · предоплата" : x.part === "rest" ? " · остаток" : "") + (S.get(x.ref_id) ? " · старт " + S.get(x.ref_id).starts_on.split("-").reverse().join(".") : "")
      : x.purpose === "trial" ? "Пробный урок"
      : x.purpose === "certificate" ? "Сертификат" + (C.get(x.ref_id) ? " · " + ({ trial: "пробный урок", subscription: "абонемент", amount: "на сумму" } as Record<string, string>)[C.get(x.ref_id).kind] : "")
      : (P.get(x.ref_id)?.title ?? "Покупка");
    return { id: x.id, date: d.split("-").reverse().join("."), day: d, created_at: x.created_at, category: cat, category_ru: PAY_CAT_RU[cat], title, amount: x.amount, status: x.status };
  }).filter((r: any) => (!kinds.length || kinds.includes(r.category)) && (!from || r.day >= from) && (!to || r.day <= to));
  return { rows, paid_total: rows.filter((r: any) => r.status === "approved").reduce((s: number, r: any) => s + r.amount, 0) };
}
const refundGo = (kind: string) => kind === "rental" ? "adm:rent:closed" : kind === "weekend_lesson" ? "adm:indiv:closed" : kind === "certificate" ? "adm:certs:used" : "adm:course:closed";
const leadGo = (type: string) => type === "rental" ? "adm:rent:new" : type === "weekend_lesson" ? "adm:indiv:new" : "adm:course:new";
const KIND_RU: Record<string, string> = { subscription: "абонемента", trial: "пробного урока", rental: "аренды студии", weekend_lesson: "урока", certificate: "сертификата", other: "покупки" };
/** Отмена с возвратом: если деньги пришли или чек на проверке — создаём возврат. */
async function refundForPayment(paymentId: string | null, kind: string, refId: string, amount: number | null, reason: string, by: string) {
  if (!paymentId) return null;
  const { data: pay } = await db.from("payments").select("*").eq("id", paymentId).maybeSingle();
  if (!pay) return null;
  if (["awaiting_receipt", "rejected"].includes(pay.status)) { await db.from("payments").update({ status: "cancelled" }).eq("id", pay.id); return null; }
  if (!["approved", "pending"].includes(pay.status)) return null;
  if (pay.status === "pending") await db.from("payments").update({ status: "cancelled" }).eq("id", pay.id);
  const sum = amount == null || isNaN(amount) ? pay.amount : Math.max(0, Math.min(amount, pay.amount));
  const { data: r } = await db.from("refunds").insert({
    payment_id: pay.id, user_id: pay.user_id, kind, ref_id: refId, amount: sum, reason: reason || null,
    status: sum > 0 ? "pending" : "not_needed", created_by: by,
  }).select("*").single();
  if (sum > 0) {
    await notifyUser(pay.user_id, `↩️ Отмена ${KIND_RU[kind] ?? "покупки"}${reason ? `: ${esc(reason)}` : ""}.\nОформляем возврат ${sum.toLocaleString("ru-RU")} ₸ — сообщим, когда отправим.`);
    await notifyStaff(`↩️ Нужен возврат ${sum.toLocaleString("ru-RU")} ₸ (${KIND_RU[kind] ?? "покупка"}). Панель → «Отказы и возвраты».`, "refund", refundGo(kind));
  }
  return r;
}
/** Платёж за индив-урок: идём по цепочке переносов к исходному уроку */
async function indivPayment(lessonId: string) {
  const chain: string[] = []; let cur: string | null = lessonId;
  for (let i = 0; cur && i < 6; i++) {
    chain.push(cur);
    const res: any = await db.from("lessons").select("moved_from").eq("id", cur).maybeSingle();
    cur = res.data?.moved_from ?? null;
  }
  const { data: pays } = await db.from("payments").select("*").eq("purpose", "weekend_lesson").in("ref_id", chain)
    .in("status", ["awaiting_receipt", "pending", "approved"]).order("created_at", { ascending: false }).limit(1);
  return pays?.[0] ?? null;
}
/** Расчёт штрафа за отмену по шкале: платёж есть → штраф от оплаченной суммы, нет — без штрафа */
async function cancelQuote(s: any, kind: "rental" | "lesson", row: any) {
  const pol = policyOf(s);
  const hoursLeft = (new Date(row.starts_at).getTime() - Date.now()) / 3600_000;
  let pay: any = null;
  if (kind === "rental") { if (row.payment_id) pay = (await db.from("payments").select("*").eq("id", row.payment_id).maybeSingle()).data; }
  else pay = await indivPayment(row.id);
  const paid = pay && ["approved", "pending"].includes(pay.status) ? pay.amount : 0;
  const scalePct = cancelPct(hoursLeft, pol);
  const pct = paid > 0 ? scalePct : 0;
  const penalty = Math.round(paid * pct / 100);
  return { pay, hours_left: hoursLeft, started: hoursLeft <= 0, scale_pct: scalePct, pct, paid, penalty, refund: paid - penalty };
}
async function addRole(userId: string, role: string) {
  const { data: u } = await db.from("users").select("roles").eq("id", userId).single();
  if (u && !u.roles.includes(role)) await db.from("users").update({ roles: [...u.roles, role] }).eq("id", userId);
}
function decodeB64(b64: string): Uint8Array {
  const clean = b64.includes(",") ? b64.split(",")[1] : b64;
  const bin = atob(clean); const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  if (out.length > 10 * 1024 * 1024) fail("Файл больше 10 МБ");
  return out;
}
async function uploadFile(path: string, b64: string, mime: string) {
  const bytes = decodeB64(b64);
  const { error } = await db.storage.from("school-files").upload(path, bytes, { contentType: mime || "application/octet-stream", upsert: true });
  if (error) throw error;
  return bytes;
}
async function signed(path: string | null) {
  if (!path) return null;
  const { data } = await db.storage.from("school-files").createSignedUrl(path, 3600);
  return data?.signedUrl ?? null;
}
const extOf = (mime: string) => mime?.includes("pdf") ? "pdf" : mime?.includes("png") ? "png" : "jpg";
function genCode() {
  const a = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; let c = "UF-";
  const r = crypto.getRandomValues(new Uint8Array(8));
  for (let i = 0; i < 8; i++) c += a[r[i] % a.length] + (i === 3 ? "-" : "");
  return c;
}
function publicSettings(s: any) {
  return { school: s.school, schedule: s.schedule, prices: { ...s.prices, weekend_lesson: privatePrice(s) }, policy: policyOf(s), payment: s.payment, offer: s.offer, team: s.team ?? { teacher_approval: true }, bot: s.internal?.bot_username ?? null, indiv: { max_slots: indivCfg(s).max_slots, min_lead_hours: indivCfg(s).min_lead_hours, first_minutes: indivCfg(s).first_minutes, total_minutes: indivCfg(s).total_minutes }, proposal: { hold_minutes: (s.proposal?.hold_minutes ?? 120), extend_minutes: (s.proposal?.extend_minutes ?? 120) } };
}
/** Число из разового правила: пусто → null, неверное → понятная ошибка */
const rule = (v: unknown, max: number, what: string) => { try { return ruleNum(v, max, what); } catch (e) { return fail((e as Error).message); } };
/** Контакты и индивидуальные условия преподавателя; пустое значение — «как в базовых условиях» */
function termsPatch(p: any): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of ["display_name", "phone", "instagram"]) if (p?.[k] !== undefined) out[k] = String(p[k] ?? "").trim().slice(0, 120) || null;
  if (p?.pay_freq !== undefined) { if (!["monthly", "twice"].includes(p.pay_freq)) fail("Выплаты: раз в месяц или два раза"); out.pay_freq = p.pay_freq; }
  const lim: Record<string, number> = { sub_price: 10_000_000, pay_pct: 100, private_fee: 10_000_000 };
  for (const [k, mx] of Object.entries(lim)) {
    if (p?.[k] === undefined) continue;
    if (p[k] === "" || p[k] === null) { out[k] = null; continue; }
    const x = Number(p[k]); if (isNaN(x) || x < 0 || x > mx) fail("Условия: проверьте числа");
    out[k] = Math.round(x);
  }
  return out;
}
async function makeTeacher(userId: string, terms?: any) {
  const { data: u } = await db.from("users").select("*").eq("id", userId).single();
  if (!u.roles.includes("teacher")) await db.from("users").update({ roles: [...u.roles, "teacher"] }).eq("id", userId);
  const { data: t } = await db.from("teachers").select("user_id").eq("user_id", userId).maybeSingle();
  const tp = termsPatch(terms);
  if (!t) await db.from("teachers").insert({ user_id: userId, display_name: uname(u), ...tp });
  else await db.from("teachers").update({ active: true, ...tp }).eq("user_id", userId);
  return u;
}
/** Свободные слоты для выбора времени по сертификату: есть хотя бы один свободный преподаватель */
async function certSlots(s: any) {
  const { data: teachers } = await db.from("teachers").select("user_id,setup_id").eq("active", true);
  const today = local(new Date()).date, end = addDays(today, 21);
  const busy = await busyIn(new Date().toISOString(), localToUtc(addDays(end, 1), 0).toISOString());
  const out: { starts_at: string; label: string }[] = [];
  for (let d = addDays(today, 1); d <= end; d = addDays(d, 1)) {
    if (!s.schedule.school_days.includes(weekdayOf(d))) continue;
    for (const h of startHours(s)) {
      const st = localToUtc(d, h);
      let ok = false;
      for (const t of teachers ?? []) {
        if (lessonFree(s, busy, t.user_id, t.setup_id, st) && await teacherAvailable(t.user_id, weekdayOf(d), h, s)) { ok = true; break; }
      }
      if (ok) out.push({ starts_at: st.toISOString(), label: fmtDateTime(st) });
    }
  }
  return out;
}
async function certPublic(code: string) {
  const { data: c } = await db.from("certificates").select("*").eq("code", String(code || "").trim().toUpperCase()).maybeSingle();
  if (!c || !c.code) fail("Сертификат не найден", 404);
  return c;
}

// ---------- Действия ----------
const actions: Record<string, (c: Ctx) => Promise<unknown>> = {
  // ===== Общие =====
  async me({ user, s }) {
    const { data: t } = await db.from("teachers").select("*").eq("user_id", user.id).maybeSingle();
    const { data: contacts } = await db.rpc("contact_state", { p_user: user.id });
    return { user, teacher: t, settings: publicSettings(s), contacts: contacts ?? { email_verified: false } };
  },
  async info({ s }) {
    const { data: setups } = await db.from("setups").select("id,name,description").eq("active", true).order("name");
    const { data: teachers } = await db.from("teachers").select("user_id,display_name,bio,style,mix_links,instagram,setup_id").eq("active", true);
    return { settings: publicSettings(s), setups, teachers };
  },
  async accept_offer({ user, s }) {
    await db.from("users").update({ offer_version: s.offer.version, offer_accepted_at: new Date().toISOString() }).eq("id", user.id);
    return { ok: true };
  },
  async profile_update({ user, p }) {
    const patch: Record<string, unknown> = {};
    if (p.first_name !== undefined || p.last_name !== undefined) {
      const first = String(p.first_name ?? "").trim().slice(0, 80);
      if (!first) fail("Укажите имя");
      // своё имя не перезаписывается именем из Telegram при следующем входе
      Object.assign(patch, { first_name: first, last_name: String(p.last_name ?? "").trim().slice(0, 80) || null, name_locked: true });
    }
    if (p.phone !== undefined) patch.phone = String(p.phone ?? "").trim().slice(0, 40) || null;
    if (Object.keys(patch).length) {
      const { error } = await db.from("users").update(patch).eq("id", user.id);
      if (error) fail(error.message);
    }
    // человек указал телефон, который уже есть у другой записи (например, у карточки без Telegram) — подсказка администратору
    if (p.phone && p.phone !== user.phone) {
      const { data: groups } = await db.rpc("user_dupes");
      const g = (groups ?? []).find((x: any) => x.users.some((u: any) => u.id === user.id));
      if (g) await notifyStaff(`👥 Возможный дубль: один телефон у профилей ${g.users.map((u: any) => "«" + esc(uname(u)) + "»").join(" и ")}. Объединить: Панель → Команда → Доступы.`, "system", "adm:team:access");
    }
    return { ok: true };
  },
  async lead_create({ user, p }) {
    if (!["trial", "waitlist", "weekend_lesson", "course", "rental"].includes(p.type)) fail("Неверный тип заявки");
    const phone = p.phone ? String(p.phone).trim().slice(0, 30) : null;
    if (!p.auto && !user.username && !phone && !user.phone) fail("У вас нет @username в Telegram — оставьте телефон, чтобы менеджер мог связаться");
    // «Записаться через менеджера» нажали повторно: не плодим заявки
    if (p.auto) {
      const { data: dup } = await db.from("leads").select("*").eq("user_id", user.id).eq("type", p.type).in("status", ["new", "contacted"]).gte("created_at", new Date(Date.now() - 86400_000).toISOString()).limit(1).maybeSingle();
      if (dup) { if (p.preferences) await db.from("leads").update({ preferences: String(p.preferences).slice(0, 600) }).eq("id", dup.id); return dup; }
    }
    const { data } = await db.from("leads").insert({ user_id: user.id, type: p.type, name: p.name || uname(user), phone: phone || user.phone || null, preferences: p.preferences ? String(p.preferences).slice(0, 600) : null }).select("*").single();
    if (phone) await db.from("users").update({ phone }).eq("id", user.id);
    const label = { trial: "пробный урок", waitlist: "лист ожидания", weekend_lesson: "индив (через менеджера)", course: "курс (через менеджера)", rental: "аренда студии (через менеджера)" }[p.type as string];
    await notifyStaff(`🆕 Заявка: <b>${label}</b>\n${esc(data.name)} ${user.username ? "@" + esc(user.username) : ""}\nТел: ${esc(phone || user.phone || "—")}\n${esc(p.preferences || "")}\nОткройте заявку и нажмите «Оформить запись».`, "lead", leadGo(p.type));
    return data;
  },
  async my_payments({ user }) {
    const { data } = await db.from("payments").select("*").eq("user_id", user.id).order("created_at", { ascending: false }).limit(50);
    const ids = (data ?? []).filter((x: any) => x.purpose === "product").map((x: any) => x.ref_id);
    const { data: prs } = ids.length ? await db.from("products").select("id,title").in("id", ids) : { data: [] };
    return (data ?? []).map((x: any) => ({ ...x, title: (prs ?? []).find((p: any) => p.id === x.ref_id)?.title ?? null }));
  },
  async payment_upload({ user, s, p }) {
    if ((user.offer_version ?? 0) < s.offer.version) fail("Сначала примите оферту");
    const { data: pay } = await db.from("payments").select("*").eq("id", p.payment_id).maybeSingle();
    if (!pay || pay.user_id !== user.id) fail("Платёж не найден", 404);
    if (!["awaiting_receipt", "rejected"].includes(pay.status)) fail("Чек уже на проверке или платёж закрыт");
    const path = `receipts/${pay.id}/${Date.now()}.${extOf(p.mime)}`;
    const bytes = await uploadFile(path, p.file, p.mime);
    const hash = await sha256Hex(bytes);
    const { data: dup } = await db.from("payments").select("id").eq("receipt_hash", hash).neq("id", pay.id).limit(1);
    await db.from("payments").update({ receipt_path: path, receipt_hash: hash, status: "pending", reject_reason: null }).eq("id", pay.id);
    await releaseHolds(pay);
    const purposeRu: Record<string, string> = { trial: "пробный", subscription: "абонемент", transfer_fee: "доплата за перенос", rental: "аренда", certificate: "сертификат", weekend_lesson: "урок Пт–Вс" };
    await notifyStaff(`🧾 Новый чек на проверку: <b>${purposeRu[pay.purpose]}</b>, ${pay.amount.toLocaleString("ru-RU")} ₸\nОт: ${esc(uname(user))}${dup && dup.length ? "\n⚠️ Такой же файл чека уже присылали раньше!" : ""}`, "receipt", `pay:${pay.id}`);
    return { ok: true, duplicate: !!(dup && dup.length) };
  },

  // ===== Аренда =====
  async rental_slots({ s, p }) {
    const date: string = p.date;
    if (!s.schedule.rental_days.includes(weekdayOf(date))) fail("В этот день аренды нет");
    const from = localToUtc(date, 0).toISOString(), to = localToUtc(addDays(date, 1), 0).toISOString();
    const sid: string = p.setup_id;
    if (!sid) fail("Выберите сетап");
    const busy = await busyIn(from, to);
    const hours = [];
    for (let h = s.schedule.open_hour; h < s.schedule.close_hour; h++) {
      const a1 = localToUtc(date, h).getTime(), a2 = a1 + 3600_000;
      const taken = busy.rentals.some((r: any) => r.id !== p.exclude_id && (!r.setup_id || r.setup_id === sid) && overlap(a1, a2, new Date(r.starts_at).getTime(), new Date(r.ends_at).getTime()))
        || busy.lessons.some((l: any) => overlap(a1, a2, new Date(l.starts_at).getTime(), new Date(l.starts_at).getTime() + lessonBlockMs(s, l)));
      hours.push({ hour: h, free: !taken && a1 > Date.now() });
    }
    return { date, hours, rental_hour: s.prices.rental_hour, min_hours: s.schedule.min_rental_hours, buffer_min: Math.round(rentalBufMs(s.schedule) / 60_000) };
  },
  async rental_create({ user: caller, s, p }) {
    // Администратор может забронировать студию за резидента (student_id); резидент — только за себя
    const forOther = !!p.student_id && p.student_id !== caller.id;
    if (forOther) need(caller, "admin", "owner");
    const user = forOther ? (await db.from("users").select("*").eq("id", p.student_id).maybeSingle()).data : caller;
    if (!user) fail("Резидент не найден", 404);
    const date: string = p.date; const h = Number(p.start_hour); const n = Number(p.hours);
    if (!s.schedule.rental_days.includes(weekdayOf(date))) fail("В этот день аренды нет");
    if (!Number.isInteger(h) || !Number.isInteger(n) || n < 1) fail("Выберите время");
    if (n < s.schedule.min_rental_hours) fail(`Минимум ${s.schedule.min_rental_hours} ч`);
    if (h < s.schedule.open_hour || h + n > s.schedule.close_hour) fail("Вне часов работы студии");
    // Бронь занимает n полных часов, но первый час считается за (60 − запас) мин: конец брони на запас раньше, запас остаётся занятым
    const start = localToUtc(date, h), blockEnd = localToUtc(date, h + n), end = new Date(blockEnd.getTime() - rentalBufMs(s.schedule));
    if (start.getTime() < Date.now()) fail("Это время уже прошло");
    const { data: setup } = await db.from("setups").select("id").eq("id", p.setup_id || "00000000-0000-0000-0000-000000000000").eq("active", true).maybeSingle();
    if (!setup) fail("Выберите сетап");
    const sid = setup!.id;
    const busy = await busyIn(start.toISOString(), blockEnd.toISOString());
    const conflict = busy.rentals.some((r: any) => (!r.setup_id || r.setup_id === sid) && overlap(start.getTime(), blockEnd.getTime(), new Date(r.starts_at).getTime(), new Date(r.ends_at).getTime()))
      || busy.lessons.some((l: any) => overlap(start.getTime(), blockEnd.getTime(), new Date(l.starts_at).getTime(), new Date(l.starts_at).getTime() + lessonBlockMs(s, l)));
    if (conflict) fail("Это время уже занято");
    // Доп. оборудование
    const extraIds: string[] = Array.isArray(p.extras) ? p.extras : [];
    const { data: exRows } = extraIds.length ? await db.from("rental_extras").select("*").in("id", extraIds).eq("active", true) : { data: [] };
    const extras = (exRows ?? []).map((x: any) => ({ id: x.id, name: x.name, price: x.price_type === "per_hour" ? x.price * n : x.price, price_type: x.price_type }));
    // разовое правило администратора: своя стоимость аренды (доп. оборудование добавляется сверху)
    const rentRule = forOther ? rule(p.rental_price, 10_000_000, "стоимость аренды") : null;
    const listed = (rentRule ?? rentalPrice(s, n)) + extras.reduce((sum: number, x: any) => sum + x.price, 0);
    const amount = forOther && p.amount != null && p.amount !== "" ? Math.max(0, Math.round(Number(p.amount)) || 0) : listed;
    // «Дополнительно»: позиции, о которых админ ответит «есть / нет»
    const wishes: string[] = (Array.isArray(p.wishes) ? p.wishes : []).map((x: any) => String(x ?? "").trim().slice(0, 200)).filter(Boolean).slice(0, 10);
    const requests = wishes.map((text) => ({ id: crypto.randomUUID(), text, status: "pending", answer: null, answered_at: null }));
    const free = forOther && amount === 0;
    const holdUntil = free ? null : new Date(Date.now() + s.schedule.hold_minutes * 60_000).toISOString();
    const { data: rental, error } = await db.from("rentals").insert({ renter_id: user.id, setup_id: sid, starts_at: start.toISOString(), ends_at: end.toISOString(), amount, extras, requests, hold_expires_at: holdUntil, ...(free ? { status: "confirmed" } : {}) }).select("*").single();
    if (error) throw error;
    const pay = free ? null : await createPayment(user.id, "rental", amount, rental.id);
    if (pay) await db.from("rentals").update({ payment_id: pay.id }).eq("id", rental.id);
    if (forOther && p.lead_id) await db.from("leads").update({ status: "converted" }).eq("id", p.lead_id);
    if (forOther) await notifyUser(user.id, `🏠 Вам забронирована студия ${fmtDateTime(start.toISOString())}–${fmtDateTime(end.toISOString()).slice(-5)}.${amount > 0 ? ` К оплате: ${amount.toLocaleString("ru-RU")} ₸ — загрузите чек в приложении.` : " Оплата не требуется."}`);
    if (requests.length) await notifyStaff(`🛠 Запрос по аренде: ${esc(uname(user))}\n${fmtDateTime(start.toISOString())}–${fmtDateTime(end.toISOString()).slice(-5)}\n\nНужно:\n${requests.map((r) => "• " + esc(r.text)).join("\n")}\n\nОтветьте «есть / нет»: Панель → Аренда.`, "rental", `pay:${pay.id}`);
    return { rental: { ...rental, payment_id: pay ? pay.id : null }, payment: pay };
  },
  async rental_request_answer({ user, p }) {
    need(user, "admin", "owner");
    const { data: r } = await db.from("rentals").select("id,renter_id,starts_at,status,requests").eq("id", p.rental_id).maybeSingle();
    if (!r) fail("Бронь не найдена", 404);
    if (!["hold", "pending", "confirmed"].includes(r!.status)) fail("Бронь уже неактивна");
    if (!["yes", "no"].includes(p.status)) fail("Выберите «Есть» или «Нет»");
    const list: any[] = Array.isArray(r!.requests) ? r!.requests : [];
    const item = list.find((x) => x.id === p.request_id);
    if (!item) fail("Позиция не найдена", 404);
    item.status = p.status; item.answer = String(p.answer ?? "").trim().slice(0, 300) || null; item.answered_at = new Date().toISOString();
    await db.from("rentals").update({ requests: list }).eq("id", r!.id);
    await notifyUser(r!.renter_id, `🛠 Ответ по аренде ${fmtDateTime(r!.starts_at)}\n«${esc(item.text)}» — ${p.status === "yes" ? "✅ есть" : "❌ нет"}${item.answer ? `\n${esc(item.answer)}` : ""}`);
    return { ok: true };
  },
  async rental_extras_list() {
    const { data } = await db.from("rental_extras").select("id,name,description,price,price_type").eq("active", true).order("sort").order("name");
    return data;
  },
  async rental_extras_admin({ user }) {
    need(user, "admin", "owner");
    const { data } = await db.from("rental_extras").select("*").order("sort").order("name");
    return data;
  },
  async rental_extra_upsert({ user, p }) {
    need(user, "admin", "owner");
    if (!p.name) fail("Укажите название");
    const row = { name: p.name, description: p.description || null, price: Math.max(0, Number(p.price) || 0), price_type: p.price_type === "per_hour" ? "per_hour" : "per_rental", active: p.active !== false };
    if (p.id) await db.from("rental_extras").update(row).eq("id", p.id); else await db.from("rental_extras").insert(row);
    return { ok: true };
  },
  async rental_rate({ user, p }) {
    const { data: r } = await db.from("rentals").select("*, setup:setups(name)").eq("id", p.id).maybeSingle();
    if (!r || r.renter_id !== user.id) fail("Бронь не найдена", 404);
    if (r.status !== "confirmed" || (new Date(r.ends_at).getTime() > Date.now() && !r.finished_at)) fail("Оценить можно после окончания аренды");
    if (r.rating) fail("Вы уже оценили эту аренду");
    const rating = Math.round(Number(p.rating));
    if (!(rating >= 1 && rating <= 5)) fail("Поставьте оценку от 1 до 5");
    await db.from("rentals").update({ rating, rating_comment: p.comment || null, rated_at: new Date().toISOString() }).eq("id", r.id);
    const stars = "★".repeat(rating) + "☆".repeat(5 - rating);
    await notifyStaff(`${rating <= 3 ? "⚠️ Низкая оценка аренды" : "⭐️ Оценка аренды"}: ${stars}\n${esc(uname(user))} · ${fmtDateTime(r.starts_at)}${r.setup ? " · " + esc(r.setup.name) : ""}${p.comment ? "\n«" + esc(p.comment) + "»" : ""}`, "rating", "adm:rent");
    return { ok: true };
  },
  async my_rentals({ user }) {
    const { data } = await db.from("rentals").select("*, setup:setups(name), payment:payments!rentals_payment_id_fkey(id,status,amount,reject_reason)").eq("renter_id", user.id).order("starts_at", { ascending: false }).limit(30);
    return data;
  },
  async cancel_quote({ user, s, p }) {
    const pol = policyOf(s);
    const scale = { h1: pol.cancel_h1, h2: pol.cancel_h2, h3: pol.cancel_h3, p2: pol.cancel_p2, p3: pol.cancel_p3, p4: pol.cancel_p4 };
    if (p.kind === "rental") {
      const { data: r } = await db.from("rentals").select("*").eq("id", p.id).maybeSingle();
      if (!r || r.renter_id !== user.id) fail("Не найдено", 404);
      const { pay: _p, ...q } = await cancelQuote(s, "rental", r);
      return { ...q, scale };
    }
    const { data: l } = await db.from("lessons").select("*").eq("id", p.id).maybeSingle();
    if (!l || l.student_id !== user.id || l.subscription_id) fail("Не найдено", 404);
    const { pay: _p, ...q } = await cancelQuote(s, "lesson", l);
    return { ...q, scale };
  },
  async rental_cancel({ user, s, p }) {
    const { data: r } = await db.from("rentals").select("*, setup:setups(name)").eq("id", p.id).maybeSingle();
    if (!r || (r.renter_id !== user.id && !isStaff(user))) fail("Не найдено", 404);
    if (!["hold", "pending", "confirmed"].includes(r.status)) fail("Бронь уже отменена");
    const byStaff = isStaff(user) && (p.staff === true || r.renter_id !== user.id);
    let reason = p.reason || (byStaff ? "Отменено администратором" : "Отменено клиентом");
    let refundAmount: number | null = null; let q: any = null;
    if (!byStaff) {
      q = await cancelQuote(s, "rental", r);
      if (q.started) fail("Аренда уже началась — отменить нельзя");
      if (q.paid > 0) { refundAmount = q.refund; if (q.pct) reason += ` (штраф ${q.pct}%: ${q.penalty.toLocaleString("ru-RU")} ₸)`; }
    } else if (p.refund_amount !== undefined && p.refund_amount !== "") refundAmount = Number(p.refund_amount);
    await db.from("rentals").update({ status: "cancelled", cancel_reason: reason, cancelled_at: new Date().toISOString(), cancelled_by: user.id }).eq("id", r.id);
    const refund = await refundForPayment(r.payment_id, "rental", r.id, refundAmount, reason, user.id);
    if (r.renter_id !== user.id) await notifyUser(r.renter_id, `❌ Бронь студии ${fmtDateTime(r.starts_at)} отменена${reason ? `: ${esc(reason)}` : ""}.`);
    else await notifyStaff(`❌ Аренда отменена резидентом: ${esc(uname(user))}\n${fmtDateTime(r.starts_at)}${r.setup ? " · " + esc(r.setup.name) : ""}${q && q.pct ? `\nШтраф ${q.pct}%: ${q.penalty.toLocaleString("ru-RU")} ₸` : ""}${q && q.refund > 0 && q.paid > 0 ? `\nК возврату: ${q.refund.toLocaleString("ru-RU")} ₸` : ""}`, "rental", "adm:rent");
    return { ok: true, refund, penalty: q?.penalty ?? 0, pct: q?.pct ?? 0 };
  },
  async rental_move({ user, s, p }) {
    const pol = policyOf(s);
    const { data: r } = await db.from("rentals").select("*, setup:setups(name)").eq("id", p.id).maybeSingle();
    if (!r || r.renter_id !== user.id) fail("Бронь не найдена", 404);
    if (!["hold", "pending", "confirmed"].includes(r.status)) fail("Эту бронь нельзя перенести");
    const notice = s.schedule.transfer_notice_hours;
    if ((new Date(r.starts_at).getTime() - Date.now()) / 3600_000 < notice) fail(`Перенос возможен не позже чем за ${notice} ч до аренды`);
    if ((r.moves_used ?? 0) >= pol.rental_xfer_max) fail("Лимит переносов по этой аренде исчерпан");
    const date: string = p.date; const h = Number(p.start_hour);
    const buf = rentalBufMs(s.schedule);
    const n = Math.round((new Date(r.ends_at).getTime() + buf - new Date(r.starts_at).getTime()) / 3600_000);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isInteger(h)) fail("Выберите дату и время");
    if (!s.schedule.rental_days.includes(weekdayOf(date))) fail("В этот день аренды нет");
    if (h < s.schedule.open_hour || h + n > s.schedule.close_hour) fail("Вне часов работы студии");
    const orig = r.orig_starts_at ?? r.starts_at;
    const until = addDays(local(new Date(orig)).date, pol.rental_xfer_days);
    if (date > until) fail(`Новую дату можно выбрать не позже ${until.split("-").reverse().join(".")} (до ${pol.rental_xfer_days} дн. от исходной)`);
    const start = localToUtc(date, h), blockEnd = localToUtc(date, h + n), end = new Date(blockEnd.getTime() - buf);
    if (start.getTime() < Date.now()) fail("Это время уже прошло");
    const busy = await busyIn(start.toISOString(), blockEnd.toISOString());
    const sid = r.setup_id;
    const conflict = busy.rentals.some((x: any) => x.id !== r.id && (!x.setup_id || x.setup_id === sid) && overlap(start.getTime(), blockEnd.getTime(), new Date(x.starts_at).getTime(), new Date(x.ends_at).getTime()))
      || busy.lessons.some((l: any) => overlap(start.getTime(), blockEnd.getTime(), new Date(l.starts_at).getTime(), new Date(l.starts_at).getTime() + lessonBlockMs(s, l)));
    if (conflict) fail("Это время уже занято");
    await db.from("rentals").update({ starts_at: start.toISOString(), ends_at: end.toISOString(), moves_used: (r.moves_used ?? 0) + 1, orig_starts_at: orig, reminded: false }).eq("id", r.id);
    await notifyStaff(`🔁 Перенос аренды: ${esc(uname(user))}${r.setup ? " · " + esc(r.setup.name) : ""}\nБыло: ${fmtDateTime(r.starts_at)}\nСтало: ${fmtDateTime(start.toISOString())}`, "rental", "adm:rent");
    return { ok: true, starts_at: start.toISOString(), ends_at: end.toISOString() };
  },
  async rental_finish({ user, s, p }) {
    const pol = policyOf(s);
    const { data: r } = await db.from("rentals").select("*").eq("id", p.id).maybeSingle();
    if (!r || r.renter_id !== user.id) fail("Бронь не найдена", 404);
    if (r.status !== "confirmed") fail("Аренда не подтверждена");
    if (r.finished_at) fail("Аренда уже завершена");
    if (Date.now() < new Date(r.starts_at).getTime() - pol.problem_minutes_before * 60_000) fail("Аренда ещё не началась");
    const note = String(p.note ?? "").trim().slice(0, 500);
    await actions.handover_create({ user, s, p: { kind: "checkout", rental_id: r.id, note, has_issue: !!note, checklist: {}, photos: Array.isArray(p.photos) ? p.photos.slice(0, 6) : [] } });
    await db.from("rentals").update({ finished_at: new Date().toISOString() }).eq("id", r.id);
    return { ok: true };
  },

  // ===== Сертификаты =====
  async cert_buy({ user, s, p }) {
    const kind = p.kind; let value = 0;
    if (kind === "trial") value = price(s, "trial");
    else if (kind === "subscription") value = price(s, "subscription");
    else if (kind === "amount") { value = Number(p.value); if (!(value >= 5000)) fail("Минимальная сумма 5 000 ₸"); }
    else fail("Неверный тип сертификата");
    const { data: cert } = await db.from("certificates").insert({ kind, value, buyer_id: user.id, recipient_name: p.recipient_name || null }).select("*").single();
    const pay = await createPayment(user.id, "certificate", value, cert.id);
    await db.from("certificates").update({ payment_id: pay.id }).eq("id", cert.id);
    return { certificate: cert, payment: pay };
  },
  // Резидент отменяет свой неоплаченный сертификат (оплата отменяется; если чек уже был — оформляется возврат)
  async certificate_cancel({ user, p }) {
    const { data: c } = await db.from("certificates").select("*").eq("id", p.id).maybeSingle();
    if (!c || c.buyer_id !== user.id) fail("Сертификат не найден", 404);
    if (c.status !== "pending") fail("Отменить можно только сертификат, который ещё не оплачен. Оплаченный — через администратора");
    await db.from("certificates").update({ status: "cancelled", cancelled_by: user.id }).eq("id", c.id);
    await refundForPayment(c.payment_id, "certificate", c.id, null, "Сертификат отменён резидентом", user.id);
    await notifyStaff(`❌ Сертификат ${c.value.toLocaleString("ru-RU")} ₸ отменён резидентом: ${esc(uname(user))}`, "cert", "adm:certs");
    return { ok: true };
  },
  // История покупок: список и выгрузка с фильтрами (период, категории)
  async purchases_list({ user, p }) { return await purchasesRows(user, p); },
  async purchases_export({ user, p }) {
    const { rows } = await purchasesRows(user, p);
    const st: Record<string, string> = { awaiting_receipt: "ждёт чека", pending: "на проверке", approved: "оплачено", rejected: "чек отклонён", cancelled: "отменено" };
    const cell = (v: unknown) => `"${String(v ?? "").replaceAll('"', '""')}"`;
    const csv = "\uFEFF" + ["Дата;Категория;Покупка;Сумма, ₸;Статус", ...rows.map((r: any) => [r.date, r.category_ru, r.title, r.amount, st[r.status] ?? r.status].map(cell).join(";"))].join("\r\n");
    const filename = `underfound-pokupki-${local(new Date()).date}.csv`;
    if (p.send && user.tg_id && await tgSendDocument(user.tg_id, filename, csv, `История покупок: ${rows.length} шт.`)) return { sent: true, count: rows.length };
    return { sent: false, count: rows.length, csv, filename };
  },
  async my_certificates({ user }) {
    const { data } = await db.from("certificates").select("*").eq("buyer_id", user.id).order("created_at", { ascending: false });
    return data;
  },
  async products_list() {
    const { data } = await db.from("products").select("*").eq("active", true).or("stock.is.null,stock.gt.0").order("category").order("sort");
    const vids = (data ?? []).filter((x: any) => x.has_variants).map((x: any) => x.id);
    const { data: vs } = vids.length ? await db.from("merch_variants").select("id,product_id,color,size,qty").in("product_id", vids).gt("qty", 0) : { data: [] };
    const photos = await merchPhotos(vids);
    return (data ?? []).map((x: any) => x.has_variants ? { ...x, variants: (vs ?? []).filter((v: any) => v.product_id === x.id), photos: photos[x.id] ?? {} } : x);
  },
  async product_buy({ user, p }) {
    const { data: pr } = await db.from("products").select("*").eq("id", p.id).eq("active", true).maybeSingle();
    if (!pr) fail("Товар не найден");
    const qty = Math.max(1, Math.min(20, Number(p.qty) || 1));
    let variant: any = null;
    if (pr.has_variants) {
      const { data: v } = await db.from("merch_variants").select("*").eq("id", p.variant_id ?? "").eq("product_id", pr.id).maybeSingle();
      if (!v) fail("Выберите цвет и размер");
      if (v.qty < qty) fail("Этого размера уже нет в наличии");
      variant = v;
    }
    const pay = await createPayment(user.id, "product", pr.price * qty, pr.id);
    if (variant) await db.from("payments").update({ variant_id: variant.id }).eq("id", pay.id);
    const label = variant ? `${pr.title}, ${variant.color}, ${variant.size}` : pr.title;
    await notifyStaff(`🛍 Заказ: <b>${esc(label)}</b> × ${qty} = ${(pr.price * qty).toLocaleString("ru-RU")} ₸\n${esc(uname(user))} ${user.username ? "@" + esc(user.username) : ""}\nОжидаем оплату.`, "order", `pay:${pay.id}`);
    return { payment: pay };
  },
  async cert_view({ user, p }) {
    const c = await certPublic(p.code);
    const expired = c.expires_on && c.expires_on < local(new Date()).date;
    const forOther = !!(c.recipient_username && (user.username ?? "").toLowerCase() !== c.recipient_username.toLowerCase());
    return {
      code: c.code, kind: c.kind, value: c.value, recipient_name: c.recipient_name, recipient_username: c.recipient_username,
      status: expired && c.status === "active" ? "expired" : c.status, expires_on: c.expires_on, preferred_at: c.preferred_at,
      mine: c.redeemed_by === user.id, for_other: forOther,
    };
  },
  async cert_slots({ user, s, p }) {
    await certPublic(p.code);
    return { slots: await certSlots(s) };
  },
  async cert_claim_time({ user, s, p }) {
    const c = await certPublic(p.code);
    if (c.status !== "active") fail(c.status === "redeemed" ? "Сертификат уже использован" : "Сертификат не активен");
    if (c.expires_on && c.expires_on < local(new Date()).date) fail("Срок действия сертификата истёк");
    if (c.recipient_username && (user.username ?? "").toLowerCase() !== c.recipient_username.toLowerCase()) fail(`Сертификат выписан на @${c.recipient_username}`, 403);
    const slots = await certSlots(s);
    if (!slots.some((x) => x.starts_at === p.starts_at)) fail("Это время уже занято, выберите другое");
    await db.from("certificates").update({ status: "redeemed", redeemed_by: user.id, redeemed_at: new Date().toISOString(), preferred_at: p.starts_at, redeem_comment: p.comment || null }).eq("id", c.id);
    if (p.phone) await db.from("users").update({ phone: p.phone }).eq("id", user.id);
    const kindRu = { trial: "пробный урок", subscription: "абонемент", amount: `${c.value.toLocaleString("ru-RU")} ₸` }[c.kind as string];
    await notifyStaff(`🎁 По сертификату ${esc(c.code)} (${kindRu}) выбрано время: <b>${fmtDateTime(p.starts_at)}</b>\n${esc(uname(user))} ${user.username ? "@" + esc(user.username) : ""}${p.phone ? " · " + esc(p.phone) : ""}${p.comment ? "\n" + esc(p.comment) : ""}\nНазначьте преподавателя: Панель → Сертификаты.`, "cert", "adm:certs");
    return { ok: true };
  },
  async cert_redeem({ user, p }) {
    const code = String(p.code || "").trim().toUpperCase();
    const { data: c } = await db.from("certificates").select("*").eq("code", code).maybeSingle();
    if (!c || c.status !== "active") fail("Сертификат не найден или уже использован");
    if (c.expires_on && c.expires_on < local(new Date()).date) fail("Срок действия сертификата истёк");
    await db.from("certificates").update({ status: "redeemed", redeemed_by: user.id, redeemed_at: new Date().toISOString() }).eq("id", c.id);
    const kindRu = { trial: "пробный урок", subscription: "абонемент", amount: `${c.value} ₸` }[c.kind as string];
    await notifyStaff(`🎁 Активирован сертификат ${esc(code)} (${kindRu})\nРезидент: ${esc(uname(user))} ${user.username ? "@" + esc(user.username) : ""}\nСвяжитесь и запишите на урок.`, "cert", "adm:certs");
    return { ok: true, kind: c.kind, value: c.value };
  },

  // ===== Резидент =====
  async my_student({ user }) {
    const { data: subs } = await db.from("subscriptions").select("*, teacher:teachers(display_name,user_id), setup:setups(name), payment:payments!subscriptions_payment_id_fkey(id,status,amount,reject_reason)")
      .eq("student_id", user.id).in("status", ["pending_payment", "active"]).order("created_at", { ascending: false });
    const { data: lessons } = await db.from("lessons").select("*, teacher:teachers(display_name), setup:setups(name)")
      .eq("student_id", user.id).order("starts_at", { ascending: true }).limit(200);
    const { data: pays } = await db.from("payments").select("*").eq("user_id", user.id).in("status", ["awaiting_receipt", "pending", "rejected"]);
    const { data: q } = await db.from("booking_queue").select("*").eq("student_id", user.id).eq("status", "waiting").order("created_at");
    const tids = [...new Set((q ?? []).map((x: any) => x.teacher_id))];
    const { data: tn } = tids.length ? await db.from("teachers").select("user_id,display_name").in("user_id", tids) : { data: [] };
    const queue = (q ?? []).map((x: any) => ({ ...x, teacher: (tn ?? []).find((t: any) => t.user_id === x.teacher_id)?.display_name ?? "Преподаватель" }));
    return { subscriptions: subs, lessons, open_payments: pays, queue };
  },
  async transfer_options({ user, s, p }) {
    const { data: l } = await db.from("lessons").select("*, sub:subscriptions(*)").eq("id", p.lesson_id).maybeSingle();
    if (!l || l.student_id !== user.id) fail("Урок не найден", 404);
    if (l.status !== "scheduled") fail("Этот урок нельзя перенести");
    const hoursLeft = (new Date(l.starts_at).getTime() - Date.now()) / 3600_000;
    const used = l.sub?.transfers_used ?? 0;
    const late = hoursLeft < s.schedule.transfer_notice_hours;
    const fee = used === 1 ? price(s, "transfer_fee") : 0;
    if (late || used >= 2) return { allowed: false, late, used, notice_hours: s.schedule.transfer_notice_hours, slots: [] };
    const { count: windows } = await db.from("teacher_availability").select("id", { count: "exact", head: true }).eq("teacher_id", l.teacher_id);
    if (!windows) return { allowed: false, no_windows: true, used, slots: [] };
    // Ищем слоты до конца абонемента
    const { data: subLessons } = await db.from("lessons").select("starts_at").eq("subscription_id", l.subscription_id).order("starts_at", { ascending: false }).limit(1);
    const today = local(new Date()).date;
    const limit = l.sub?.expires_on ?? addDays(local(new Date(subLessons?.[0]?.starts_at ?? l.starts_at)).date, 7);
    const busy = await busyIn(new Date().toISOString(), localToUtc(addDays(limit, 1), 0).toISOString());
    const slots: { starts_at: string; label: string }[] = [];
    for (let d = today; d <= limit && slots.length < 60; d = addDays(d, 1)) {
      if (!s.schedule.school_days.includes(weekdayOf(d))) continue;
      for (const h of startHours(s)) {
        const st = localToUtc(d, h);
        if (st.getTime() < Date.now() + 2 * 3600_000) continue;
        if (!(await teacherAvailable(l.teacher_id, weekdayOf(d), h, s, true))) continue;
        if (lessonFree(s, busy, l.teacher_id, l.setup_id, st, l.id)) slots.push({ starts_at: st.toISOString(), label: fmtDateTime(st) });
      }
    }
    return { allowed: true, used, fee, slots };
  },
  async transfer_do({ user, s, p }) {
    const opt: any = await actions.transfer_options({ user, s, p });
    if (!opt.allowed) fail(opt.no_windows ? "Преподаватель ещё не открыл окна для переносов" : opt.late ? `Перенос возможен не позже чем за ${s.schedule.transfer_notice_hours} ч до урока` : "Лимит переносов исчерпан");
    if (!opt.slots.some((x: any) => x.starts_at === p.starts_at)) fail("Этот слот уже занят, выберите другой");
    const { data: l } = await db.from("lessons").select("*").eq("id", p.lesson_id).single();
    const st = new Date(p.starts_at);
    const withFee = opt.used === 1;
    const { data: nl } = await db.from("lessons").insert({
      subscription_id: l.subscription_id, student_id: l.student_id, teacher_id: l.teacher_id, setup_id: l.setup_id,
      starts_at: st.toISOString(), ends_at: new Date(st.getTime() + s.schedule.lesson_minutes * 60_000).toISOString(),
      status: withFee ? "hold" : "scheduled", moved_from: l.id,
      hold_expires_at: withFee ? new Date(Date.now() + s.schedule.hold_minutes * 60_000).toISOString() : null,
    }).select("*").single();
    await db.from("lessons").update({ status: "moved" }).eq("id", l.id);
    if (l.subscription_id) await db.from("subscriptions").update({ transfers_used: opt.used + 1 }).eq("id", l.subscription_id);
    let pay = null;
    if (withFee) pay = await createPayment(user.id, "transfer_fee", opt.fee, nl.id);
    await notifyDj(l.teacher_id, `🔁 Перенос урока: ${esc(uname(user))}\nБыло: ${fmtDateTime(l.starts_at)}\nСтало: ${fmtDateTime(st)}${withFee ? "\n(ожидается доплата)" : ""}`, { important: true });
    return { lesson: nl, payment: pay };
  },
  async lesson_cancel({ user, s, p }) {
    const { data: l } = await db.from("lessons").select("*").eq("id", p.lesson_id).maybeSingle();
    if (!l || (l.student_id !== user.id && !isStaff(user))) fail("Урок не найден", 404);
    if (!["scheduled", "hold"].includes(l.status)) fail("Урок нельзя отменить");
    if (l.subscription_id) { // урок курса: отмена = сгорает
      await db.from("lessons").update({ status: "burned" }).eq("id", l.id);
      await notifyDj(l.teacher_id, `❌ Урок ${fmtDateTime(l.starts_at)} отменён резидентом ${esc(uname(user))} (сгорел).`, { important: true });
      return { ok: true };
    }
    // индив: отмена по шкале штрафов, возврат за вычетом штрафа
    const byStaff = isStaff(user) && (p.staff === true || l.student_id !== user.id);
    let reason = byStaff ? (p.reason || "Отменено администратором") : "Отменено резидентом";
    let refundAmount: number | null = null; let q: any = null;
    if (byStaff && p.refund_amount !== undefined && p.refund_amount !== "") refundAmount = Number(p.refund_amount);
    if (!byStaff) {
      if (l.status === "hold") fail("Сначала оплатите перенос или дождитесь снятия брони");
      q = await cancelQuote(s, "lesson", l);
      if (q.started) fail("Урок уже начался — отменить нельзя");
      if (q.paid > 0) { refundAmount = q.refund; if (q.pct) reason += ` (штраф ${q.pct}%: ${q.penalty.toLocaleString("ru-RU")} ₸)`; }
    }
    await db.from("lessons").update({ status: "cancelled" }).eq("id", l.id);
    const pay = q?.pay ?? await indivPayment(l.id);
    const refund = pay ? await refundForPayment(pay.id, "weekend_lesson", l.id, refundAmount, reason, user.id) : null;
    await notifyDj(l.teacher_id, `❌ Индив ${fmtDateTime(l.starts_at)} отменён (${esc(uname(user))}).`, { important: true });
    if (byStaff && l.student_id !== user.id && !(refund && refund.status === "pending")) await notifyUser(l.student_id, `❌ Урок ${fmtDateTime(l.starts_at)} отменён: ${esc(reason)}.`);
    if (!byStaff) await notifyStaff(`❌ Индив отменён резидентом: ${esc(uname(user))}\n${fmtDateTime(l.starts_at)}${q && q.pct ? `\nШтраф ${q.pct}%: ${q.penalty.toLocaleString("ru-RU")} ₸` : ""}`, "indiv", "adm:indiv");
    return { ok: true, refund, penalty: q?.penalty ?? 0, pct: q?.pct ?? 0 };
  },
  async indiv_transfer_options({ user, s, p }) {
    const { data: l } = await db.from("lessons").select("*").eq("id", p.lesson_id).maybeSingle();
    if (!l || l.student_id !== user.id || l.subscription_id) fail("Урок не найден", 404);
    if (l.status !== "scheduled") fail("Этот урок нельзя перенести");
    const notice = s.schedule.transfer_notice_hours;
    const hoursLeft = (new Date(l.starts_at).getTime() - Date.now()) / 3600_000;
    const origDate = local(new Date(l.orig_starts_at ?? l.starts_at)).date;
    const until = addDays(origDate, l.xfer_days);
    const basePay = await indivPayment(l.id);
    const base = basePay?.amount ?? price(s, "weekend_lesson");
    const fee = l.xfer_pct > 0 ? Math.round(base * l.xfer_pct / 100) : 0;
    const info = { used: l.xfer_used, max: l.xfer_max, pct: l.xfer_pct, days: l.xfer_days, fee, until, notice_hours: notice };
    if (hoursLeft < notice) return { allowed: false, late: true, ...info, slots: [] };
    if (l.xfer_used >= l.xfer_max) return { allowed: false, limit_reached: true, ...info, slots: [] };
    const blockMs = lessonBlockMs(s, l);
    const { data: avail } = await db.from("teacher_availability").select("*").eq("teacher_id", l.teacher_id);
    const fits = (wd: number, h: number) => {
      const day = (avail ?? []).filter((a: any) => a.weekday === wd);
      return day.length === 0 || day.some((a: any) => a.start_hour <= h && a.end_hour >= h + s.schedule.slot_minutes / 60);
    };
    const today = local(new Date()).date;
    const busy = await busyIn(new Date().toISOString(), localToUtc(addDays(until, 1), 0).toISOString());
    const slots: { starts_at: string; label: string }[] = [];
    for (let d = today; d <= until && slots.length < 60; d = addDays(d, 1)) {
      if (!s.schedule.rental_days.includes(weekdayOf(d))) continue;
      for (const h of startHours(s)) {
        const st = localToUtc(d, h);
        if (st.getTime() < Date.now() + 2 * 3600_000 || st.getTime() === new Date(l.starts_at).getTime()) continue;
        if (!fits(weekdayOf(d), h)) continue;
        if (lessonFree(s, busy, l.teacher_id, l.setup_id, st, l.id, blockMs)) slots.push({ starts_at: st.toISOString(), label: fmtDateTime(st) });
      }
    }
    return { allowed: true, ...info, slots };
  },
  async indiv_transfer_do({ user, s, p }) {
    const opt: any = await actions.indiv_transfer_options({ user, s, p });
    if (!opt.allowed) fail(opt.late ? `Перенос возможен не позже чем за ${opt.notice_hours} ч до урока` : "Лимит переносов исчерпан");
    if (!opt.slots.some((x: any) => x.starts_at === p.starts_at)) fail("Это время уже занято, выберите другое");
    const { data: l } = await db.from("lessons").select("*").eq("id", p.lesson_id).single();
    const st = new Date(p.starts_at); const dur = new Date(l.ends_at).getTime() - new Date(l.starts_at).getTime();
    const orig = l.orig_starts_at ?? l.starts_at;
    let nl = l; let pay = null;
    if (opt.fee > 0) {
      const ins = await db.from("lessons").insert({
        student_id: l.student_id, teacher_id: l.teacher_id, setup_id: l.setup_id, starts_at: st.toISOString(), ends_at: new Date(st.getTime() + dur).toISOString(),
        status: "hold", moved_from: l.id, hold_expires_at: new Date(Date.now() + s.schedule.hold_minutes * 60_000).toISOString(),
        xfer_max: l.xfer_max, xfer_pct: l.xfer_pct, xfer_days: l.xfer_days, xfer_used: l.xfer_used + 1, orig_starts_at: orig, teacher_fee: l.teacher_fee,
        list_price: l.list_price, discount_by: l.discount_by, discount_amount: l.discount_amount ?? 0, discount_status: l.discount_status, discount_decided_at: l.discount_decided_at,
      }).select("*").single();
      nl = ins.data;
      await db.from("lessons").update({ status: "moved" }).eq("id", l.id);
      pay = await createPayment(user.id, "transfer_fee", opt.fee, nl.id);
    } else {
      const up = await db.from("lessons").update({ starts_at: st.toISOString(), ends_at: new Date(st.getTime() + dur).toISOString(), xfer_used: l.xfer_used + 1, orig_starts_at: orig, reminded_24: false, reminded_2: false }).eq("id", l.id).select("*").single();
      nl = up.data;
    }
    await notifyDj(l.teacher_id, `🔁 Перенос индива: ${esc(uname(user))}\nБыло: ${fmtDateTime(l.starts_at)}\nСтало: ${fmtDateTime(st)}${opt.fee > 0 ? "\n(ожидается оплата штрафа за перенос)" : ""}`, { important: true });
    return { lesson: nl, payment: pay };
  },

  // ===== Преподаватель =====
  async teacher_home({ user }) {
    need(user, "teacher", "admin", "owner");
    const { data: t } = await db.from("teachers").select("*, setup:setups(name)").eq("user_id", user.id).maybeSingle();
    const since = new Date(Date.now() - 21 * 86400_000).toISOString();
    const { data: lessons } = await db.from("lessons").select("*, student:users!lessons_student_id_fkey(id,first_name,last_name,username,phone), setup:setups(name)")
      .eq("teacher_id", user.id).gte("starts_at", since).in("status", ["scheduled", "hold", "done", "no_show"]).order("starts_at").limit(300);
    const { data: avail } = await db.from("teacher_availability").select("*").eq("teacher_id", user.id).order("weekday");
    const now = new Date(); const l = local(now);
    const monthStart = localToUtc(l.date.slice(0, 8) + "01", 0);
    const { count } = await db.from("lessons").select("id", { count: "exact", head: true }).eq("teacher_id", user.id).in("status", ["done", "no_show"]).gte("starts_at", monthStart.toISOString());
    const s = await getSettings();
    const pr = await payrollFor(s, l.date.slice(0, 8) + "01", l.date, user.id);
    return { teacher: t, lessons, availability: avail, month_lessons: count ?? 0, month_payout: pr.total, pay_pct: teacherPct(s, t), private_fee: privateFee(s, t) };
  },
  async lesson_mark({ user, p }) {
    const { data: l } = await db.from("lessons").select("*").eq("id", p.lesson_id).maybeSingle();
    if (!l) fail("Урок не найден", 404);
    if (l.teacher_id !== user.id && !isStaff(user)) fail("Нет доступа", 403);
    const patch: Record<string, unknown> = {};
    if (p.status) { if (!["done", "no_show", "scheduled"].includes(p.status)) fail("Неверный статус"); patch.status = p.status; }
    if (p.teacher_note !== undefined) patch.teacher_note = p.teacher_note;
    if (p.homework !== undefined) patch.homework = p.homework;
    await db.from("lessons").update(patch).eq("id", l.id);
    if (p.homework || p.teacher_note) {
      await notifyUser(l.student_id, `📝 Итоги урока ${fmtDateTime(l.starts_at)}${p.teacher_note ? `\n\n${esc(p.teacher_note)}` : ""}${p.homework ? `\n\n<b>Домашка:</b> ${esc(p.homework)}` : ""}`);
    }
    if (l.subscription_id) await maybeFinishSub(l.subscription_id);
    return { ok: true, lesson: { id: l.id, student_id: l.student_id } };
  },
  async teacher_set_setup({ user, p }) {
    need(user, "teacher");
    const { data: st } = await db.from("setups").select("id,name").eq("id", p.setup_id).eq("active", true).maybeSingle();
    if (!st) fail("Сетап не найден");
    await db.from("teachers").update({ setup_id: st!.id }).eq("user_id", user.id);
    return { ok: true, setup: st };
  },
  async availability_set({ user, p }) {
    need(user, "teacher");
    await db.from("teacher_availability").delete().eq("teacher_id", user.id);
    const rows = (p.items ?? []).map((a: any) => ({ teacher_id: user.id, weekday: Number(a.weekday), start_hour: Number(a.start_hour), end_hour: Number(a.end_hour) }));
    if (rows.length) await db.from("teacher_availability").insert(rows);
    return { ok: true };
  },

  // ===== Оборудование и приёмка =====
  async equipment_create({ user, s, p }) {
    const text = String(p.text ?? "").trim().slice(0, 1000);
    let rental: any = null;
    if (p.rental_id) {
      const { data: r } = await db.from("rentals").select("*, setup:setups(name)").eq("id", p.rental_id).maybeSingle();
      if (!r || (r.renter_id !== user.id && !isStaff(user))) fail("Бронь не найдена", 404);
      if (r.status !== "confirmed") fail("Аренда не подтверждена");
      const pol = policyOf(s); const now = Date.now();
      if (now < new Date(r.starts_at).getTime() - pol.problem_minutes_before * 60_000) fail(`Сообщить о проблеме можно за ${pol.problem_minutes_before} мин до начала аренды`);
      if (r.finished_at || now > new Date(r.ends_at).getTime() + rentalBufMs(s.schedule) + 30 * 60_000) fail("Аренда уже завершена");
      if (!text && !p.photo) fail("Опишите проблему или приложите фото");
      rental = r;
    } else if (!text) fail("Опишите проблему");
    const { data: r } = await db.from("equipment_requests").insert({ author_id: user.id, setup_id: p.setup_id || rental?.setup_id || null, type: p.type || (rental ? "broken" : "other"), text: text || "Фото без описания", rental_id: rental?.id ?? null }).select("*").single();
    if (p.photo) { const path = `equipment/${r.id}.${extOf(p.mime)}`; await uploadFile(path, p.photo, p.mime); await db.from("equipment_requests").update({ photo_path: path }).eq("id", r.id); }
    const t = { broken: "Сломалось", buy: "Нужно купить", repair: "Нужен ремонт", other: "Другое" }[p.type as string] ?? (rental ? "Проблема" : "Запрос");
    await notifyStaff(`🎛 Оборудование: <b>${t}</b>\n${esc(text || "Фото без описания")}${p.photo ? "\n📷 Фото приложено — Панель → Склад" : ""}\nОт: ${esc(uname(user))}${rental ? `\nАренда: ${fmtDateTime(rental.starts_at)}${rental.setup ? " · " + esc(rental.setup.name) : ""}` : ""}`, "equipment", "adm:stock:gear");
    return r;
  },
  async handover_create({ user, p }) {
    if (!has(user, "teacher", "admin", "owner")) {
      if (!p.rental_id) fail("Нет доступа", 403);
      const { data: r } = await db.from("rentals").select("renter_id,status").eq("id", p.rental_id).maybeSingle();
      if (!r || r.renter_id !== user.id || r.status !== "confirmed") fail("Нет доступа", 403);
    }
    const { data: h } = await db.from("handovers").insert({ user_id: user.id, kind: p.kind, lesson_id: p.lesson_id || null, rental_id: p.rental_id || null, checklist: p.checklist ?? {}, has_issue: !!p.has_issue, note: p.note || null }).select("*").single();
    const paths: string[] = [];
    for (let i = 0; i < (p.photos ?? []).length && i < 6; i++) {
      const ph = p.photos[i]; const path = `handover/${h.id}/${i}.${extOf(ph.mime)}`;
      await uploadFile(path, ph.data, ph.mime); paths.push(path);
    }
    if (paths.length) await db.from("handovers").update({ photos: paths }).eq("id", h.id);
    if (h.has_issue) await notifyStaff(`⚠️ ${p.kind === "checkin" ? "Приёмка" : "Сдача"} кабинета с замечанием\n${esc(uname(user))}: ${esc(p.note || "")}`, "equipment", "adm:stock:gear");
    return { ok: true };
  },

  // ===== Администратор =====
  async lead_update({ user, p }) {
    need(user, "admin", "owner");
    const patch: Record<string, unknown> = {};
    if (p.status) patch.status = p.status; if (p.manager_note !== undefined) patch.manager_note = p.manager_note;
    await db.from("leads").update(patch).eq("id", p.id); return { ok: true };
  },
  async users_list({ user, p }) {
    need(user, "admin", "owner");
    let q = db.from("users").select("*").order("created_at", { ascending: false }).limit(100);
    if (p.q) q = q.or(`first_name.ilike.%${p.q}%,last_name.ilike.%${p.q}%,username.ilike.%${p.q}%,phone.ilike.%${p.q}%`);
    if (p.role) q = q.contains("roles", [p.role]);
    const { data } = await q; return data;
  },
  async user_roles_set({ user, p }) {
    need(user, "owner");
    const roles: string[] = (p.roles ?? []).filter((r: string) => ["student", "teacher", "admin", "owner"].includes(r));
    if (p.user_id === user.id && !roles.includes("owner")) fail("Нельзя снять с себя роль фаундера");
    const { data: before } = await db.from("users").select("roles").eq("id", p.user_id).maybeSingle();
    await db.from("users").update({ roles }).eq("id", p.user_id);
    {
      const was: string[] = before?.roles ?? [], RN: Record<string, string> = { admin: "администратор", teacher: "преподаватель", owner: "фаундер", student: "ученик" };
      for (const r of roles.filter((x) => !was.includes(x))) await auditWrite({ category: "staff", action: "role_add", label: `Назначена роль: ${RN[r] ?? r}`, actor_id: user.id, subject_id: p.user_id });
      for (const r of was.filter((x) => !roles.includes(x))) await auditWrite({ category: "staff", action: "role_remove", label: `Снята роль: ${RN[r] ?? r}`, actor_id: user.id, subject_id: p.user_id });
    }
    if (roles.includes("admin") && !(before?.roles ?? []).includes("admin")) await notifyUser(p.user_id, "🛠 Вас добавили администратором UNDERFOUND. Откройте приложение и выберите роль «Администратор».");
    if (roles.includes("teacher")) await makeTeacher(p.user_id);
    return { ok: true };
  },
  async teacher_add({ user, s, p }) {
    need(user, "admin", "owner");
    const { data: u } = await db.from("users").select("*").eq("id", p.user_id).maybeSingle();
    if (!u) fail("Пользователь не найден");
    if (u.roles.includes("teacher")) fail("Уже преподаватель");
    const needApproval = (s.team?.teacher_approval ?? true) && !has(user, "owner");
    const terms = termsPatch(has(user, "owner") ? p : { ...p, pay_pct: undefined, private_fee: undefined, pay_freq: undefined });
    if (!needApproval) { await makeTeacher(u.id, terms); await notifyUser(u.id, "🎧 Вас добавили преподавателем UNDERFOUND. Откройте приложение и выберите роль «Преподаватель»."); return { status: "added" }; }
    const { data: ex } = await db.from("teacher_requests").select("id").eq("user_id", u.id).eq("status", "pending").maybeSingle();
    if (ex) fail("Заявка уже на согласовании у фаундера");
    await db.from("teacher_requests").insert({ user_id: u.id, requested_by: user.id, note: p.note || null, terms });
    const { data: owners } = await db.from("users").select("id").contains("roles", ["owner"]);
    for (const o of owners ?? []) await notifyUser(o.id, `🧑‍🏫 ${esc(uname(user))} предлагает добавить преподавателя: <b>${esc(uname(u))}</b>${u.username ? " @" + esc(u.username) : ""}${p.note ? "\n" + esc(p.note) : ""}\nСогласуйте: Панель → Команда → Преподаватели.`);
    return { status: "pending" };
  },
  async teacher_requests_list({ user }) {
    need(user, "admin", "owner");
    const { data } = await db.from("teacher_requests").select("*, user:users!teacher_requests_user_id_fkey(id,first_name,last_name,username,phone), by:users!teacher_requests_requested_by_fkey(first_name,last_name,username)")
      .eq("status", "pending").order("created_at");
    return data;
  },
  async teacher_request_decide({ user, p }) {
    need(user, "owner");
    const { data: r } = await db.from("teacher_requests").select("*").eq("id", p.id).single();
    if (r.status !== "pending") fail("Заявка уже рассмотрена");
    await db.from("teacher_requests").update({ status: p.approve ? "approved" : "rejected", decided_by: user.id, decided_at: new Date().toISOString() }).eq("id", r.id);
    const { data: u } = await db.from("users").select("*").eq("id", r.user_id).single();
    if (p.approve) { await makeTeacher(r.user_id, r.terms); await notifyUser(r.user_id, "🎧 Вас добавили преподавателем UNDERFOUND. Откройте приложение и выберите роль «Преподаватель»."); }
    if (r.requested_by) await notifyUser(r.requested_by, `${p.approve ? "✅ Фаундер одобрил" : "❌ Фаундер отклонил"} преподавателя ${esc(uname(u))}.`);
    return { ok: true };
  },
  async teachers_admin_list({ user, s }) {
    need(user, "admin", "owner");
    const { data } = await db.from("teachers").select("*, user:users(first_name,last_name,username), setup:setups(name)").order("display_name");
    const { data: tt } = await db.from("teacher_topics").select("*");
    const since = new Date(Date.now() - indivCfg(s).fair_days * 24 * 3600_000).toISOString();
    const { data: ls } = await db.from("lessons").select("teacher_id").is("subscription_id", null).is("moved_from", null).in("status", ["scheduled", "hold", "done", "no_show"]).gte("created_at", since).limit(5000);
    const cnt = new Map<string, number>(); for (const l of ls ?? []) cnt.set(l.teacher_id, (cnt.get(l.teacher_id) ?? 0) + 1);
    const owner = has(user, "owner");
    const hide = (t: any) => owner ? t : { ...t, pay_pct: undefined, private_fee: undefined, pay_freq: undefined, private_price: privatePrice(s, t) };
    return (data ?? []).map((t: any) => hide({ ...t, topic_ids: (tt ?? []).filter((x: any) => x.teacher_id === t.user_id).map((x: any) => x.topic_id), indiv_30d: cnt.get(t.user_id) ?? 0 }));
  },
  async teacher_upsert({ user, p }) {
    need(user, "admin", "owner");
    const patch: Record<string, unknown> = { user_id: p.user_id };
    for (const k of ["display_name", "bio", "style", "mix_links", "active"]) if (p[k] !== undefined) patch[k] = p[k] === "" ? null : p[k];
    if (Array.isArray(p.levels)) patch.levels = p.levels.filter((k: string) => k in LEVELS);
    // контакты и условия: меняют администратор и фаундер; пустое значение возвращает базовое условие
    Object.assign(patch, termsPatch(Object.fromEntries(["phone", "instagram", "sub_price", ...(has(user, "owner") ? ["pay_pct", "private_fee", "pay_freq"] : [])].filter((k) => p[k] !== undefined).map((k) => [k, p[k]]))));
    await db.from("teachers").upsert(patch); return { ok: true };
  },
  async setups_list({ user }) {
    need(user, "admin", "owner", "teacher");
    const { data } = await db.from("setups").select("*").order("name"); return data;
  },
  async setup_upsert({ user, p }) {
    need(user, "admin", "owner");
    const kind = p.kind && p.kind in SETUP_KINDS ? p.kind : null;
    if (p.id) await db.from("setups").update({ name: p.name, description: p.description, active: p.active ?? true, kind }).eq("id", p.id);
    else await db.from("setups").insert({ name: p.name, description: p.description, kind });
    return { ok: true };
  },
  async free_slots({ user, s, p }) {
    need(user, "admin", "owner");
    const { data: t } = await db.from("teachers").select("*").eq("user_id", p.teacher_id).single();
    const out: any[] = [];
    if (p.kind === "trial" || p.kind === "weekend") {
      const d = p.date; const busy = await busyIn(localToUtc(d, 0).toISOString(), localToUtc(addDays(d, 1), 0).toISOString());
      const hrs = p.kind === "weekend" ? (p.hours ? Number(p.hours) : indivMinutes(s) / 60) : s.schedule.lesson_minutes / 60;
      for (const h of startHours(s)) {
        const st = localToUtc(d, h);
        const blk = lessonBlockMs(s, { starts_at: st.toISOString(), ends_at: new Date(st.getTime() + hoursMs(hrs)).toISOString() });
        const ok = st.getTime() > Date.now() && lessonFree(s, busy, t.user_id, t.setup_id, st, undefined, blk) && (p.kind === "weekend" || await teacherAvailable(t.user_id, weekdayOf(d), h, s));
        out.push({ hour: h, ok, dates: [d] });
      }
      return { slots: out };
    }
    const dates = pairDates(p.day_pair, p.start_date, 8);
    const busy = await busyIn(localToUtc(dates[0], 0).toISOString(), localToUtc(addDays(dates[dates.length - 1], 1), 0).toISOString());
    for (const h of startHours(s)) {
      const conflicts: string[] = [];
      for (const d of dates) {
        const st = localToUtc(d, h);
        if (st.getTime() < Date.now() || !lessonFree(s, busy, t.user_id, t.setup_id, st) || !(await teacherAvailable(t.user_id, weekdayOf(d), h, s))) conflicts.push(d);
      }
      out.push({ hour: h, ok: conflicts.length === 0, conflicts, dates });
    }
    return { slots: out };
  },
  async subscription_create({ user, s, p }) {
    need(user, "admin", "owner");
    const { data: t } = await db.from("teachers").select("*").eq("user_id", p.teacher_id).single();
    if (!t) fail("Преподаватель не найден");
    const kind = p.kind === "trial" ? "trial" : "subscription";
    const dates = kind === "trial" ? [p.date] : pairDates(p.day_pair, p.start_date, 8);
    const h = Number(p.start_hour);
    const busy = await busyIn(localToUtc(dates[0], 0).toISOString(), localToUtc(addDays(dates[dates.length - 1], 1), 0).toISOString());
    for (const d of dates) if (!lessonFree(s, busy, t.user_id, t.setup_id, localToUtc(d, h))) fail(`Слот ${d} ${h}:00 занят`);
    // цена (у преподавателя своя, общая или разовое правило) и скидка: кто оплачивает разницу до суммы к оплате
    const listed = kind === "subscription" ? (rule(p.price, 10_000_000, "стоимость абонемента") ?? subPrice(s, t)) : price(s, kind);
    const dc = discountOf(listed, p.amount, p.discount_by);
    const amount = dc.amount;
    const { data: sub, error } = await db.from("subscriptions").insert({
      list_price: dc.list_price, discount_by: dc.discount_by, discount_amount: dc.discount_amount, discount_status: dc.discount_status,
      student_id: p.student_id, teacher_id: t.user_id, setup_id: t.setup_id, kind, day_pair: kind === "trial" ? null : p.day_pair,
      start_hour: h, lessons_total: dates.length, starts_on: dates[0], created_by: user.id, waitlist: kind === "subscription" && !!p.waitlist, teacher_pct: kind === "subscription" ? rule(p.teacher_pct, 100, "процент преподавателя") : null,
    }).select("*").single();
    if (error) throw error;
    await db.from("lessons").insert(dates.map((d) => {
      const st = localToUtc(d, h);
      return { subscription_id: sub.id, student_id: p.student_id, teacher_id: t.user_id, setup_id: t.setup_id, starts_at: st.toISOString(), ends_at: new Date(st.getTime() + s.schedule.lesson_minutes * 60_000).toISOString() };
    }));
    let pay = null;
    if (p.no_payment && amount > 0) return { subscription: sub, payment: null }; // бесплатная бронь: оплата будет позже, уведомления тоже
    if (amount > 0) { pay = await createPayment(p.student_id, kind, amount, sub.id); await db.from("subscriptions").update({ payment_id: pay.id }).eq("id", sub.id); }
    else { await db.from("subscriptions").update({ status: "active", expires_on: addDays(dates[0], s.schedule.subscription_days) }).eq("id", sub.id); }
    if (amount <= 0) await addRole(p.student_id, "student");
    if (p.lead_id) await db.from("leads").update({ status: kind === "trial" ? "scheduled" : "converted" }).eq("id", p.lead_id);
    await notifyUser(p.student_id, `🎧 Вы записаны: <b>${kind === "trial" ? "пробный урок" : "абонемент 8 уроков"}</b>\nПреподаватель: ${esc(t.display_name)}\nПервый урок: ${fmtDateTime(localToUtc(dates[0], h))}${amount > 0 ? `\n\nК оплате: ${amount.toLocaleString("ru-RU")} ₸. Откройте приложение, чтобы загрузить чек.` : ""}`);
    await notifyDj(t.user_id, `👤 Новый резидент${kind === "trial" ? " (пробный)" : ""}. Первый урок: ${fmtDateTime(localToUtc(dates[0], h))}`, { important: true });
    await askTeacherDiscount("sub", sub);
    return { subscription: sub, payment: pay };
  },
  // Лист ожидания: оплаченный абонемент стартует позже, потому что нужное время занято. Админ переносит запись туда и обратно
  async subscription_waitlist({ user, p }) {
    need(user, "admin", "owner");
    const { data: sub } = await db.from("subscriptions").select("id,kind,status").eq("id", p.id).maybeSingle();
    if (!sub || sub.kind !== "subscription") fail("Абонемент не найден", 404);
    if (!["pending_payment", "active"].includes(sub!.status)) fail("Абонемент уже закрыт");
    await db.from("subscriptions").update({ waitlist: !!p.on }).eq("id", sub!.id);
    return { ok: true };
  },
  async weekend_lesson_create({ user, s, p }) {
    need(user, "admin", "owner");
    if (!s.schedule.rental_days.includes(weekdayOf(p.date))) fail("Доп. урок можно поставить только в Пт–Вс");
    const { data: t } = await db.from("teachers").select("*").eq("user_id", p.teacher_id).single();
    const pol = policyOf(s);
    const hours = p.hours != null && p.hours !== "" ? Number(p.hours) : indivMinutes(s) / 60;
    if (!(hours >= 0.5 && hours <= 6)) fail("Длительность — от 0,5 до 6 ч");
    const num = (v: any, def: number, min: number, max: number) => v == null || v === "" || isNaN(Number(v)) ? def : Math.max(min, Math.min(max, Math.round(Number(v))));
    const xfer_max = num(p.xfer_max, pol.indiv_xfer_max, 0, 10), xfer_pct = num(p.xfer_pct, pol.indiv_xfer_pct, 0, 100), xfer_days = num(p.xfer_days, pol.indiv_xfer_days, 0, 90);
    const st = localToUtc(p.date, Number(p.start_hour));
    const en = new Date(st.getTime() + hoursMs(hours));
    const busy = await busyIn(localToUtc(p.date, 0).toISOString(), localToUtc(addDays(p.date, 1), 0).toISOString());
    if (!lessonFree(s, busy, t.user_id, t.setup_id, st, undefined, lessonBlockMs(s, { starts_at: st.toISOString(), ends_at: en.toISOString() }))) fail("Слот занят");
    const listed = (p.fee != null && p.fee !== "") || (p.studio != null && p.studio !== "") ? (rule(p.studio, 10_000_000, "аренда студии") ?? lessonStudio(s)) + (rule(p.fee, 10_000_000, "гонорар преподавателя") ?? privateFee(s, t)) : privatePrice(s, t);
    const dc = discountOf(listed, p.amount, p.discount_by);
    const { data: l } = await db.from("lessons").insert({ student_id: p.student_id, teacher_id: t.user_id, setup_id: t.setup_id, starts_at: st.toISOString(), ends_at: en.toISOString(), xfer_max, xfer_pct, xfer_days, teacher_fee: rule(p.fee, 10_000_000, "гонорар преподавателя"),
      list_price: dc.list_price, discount_by: dc.discount_by, discount_amount: dc.discount_amount, discount_status: dc.discount_status }).select("*").single();
    const amount = dc.amount;
    const pay = amount > 0 ? await createPayment(p.student_id, "weekend_lesson", amount, l.id) : null;
    const terms = xfer_max > 0 ? `\nПеренос: до ${xfer_max} раз, штраф ${xfer_pct}%, новая дата — не позже чем через ${xfer_days} дн.` : "\nПеренос не предусмотрен.";
    if (p.lead_id) await db.from("leads").update({ status: "converted" }).eq("id", p.lead_id);
    await notifyUser(p.student_id, `🎧 Урок ${fmtDateTime(st)} с ${esc(t.display_name)}.${amount > 0 ? ` К оплате: ${amount.toLocaleString("ru-RU")} ₸` : ""}${terms}`);
    await askTeacherDiscount("lesson", l);
    return { lesson: l, payment: pay };
  },
  async subscription_cancel({ user, p }) {
    need(user, "admin", "owner");
    const { data: sub } = await db.from("subscriptions").select("*").eq("id", p.id).single();
    if (!["pending_payment", "active"].includes(sub.status)) fail("Абонемент уже закрыт");
    const reason = p.reason || "Отменено администратором";
    await db.from("subscriptions").update({ status: "cancelled", cancel_reason: reason, cancelled_at: new Date().toISOString(), cancelled_by: user.id }).eq("id", p.id);
    await db.from("lessons").update({ status: "cancelled" }).eq("subscription_id", p.id).in("status", ["scheduled", "hold"]);
    const refund = await refundForPayment(sub.payment_id, sub.kind, sub.id, p.refund_amount !== undefined && p.refund_amount !== "" ? Number(p.refund_amount) : null, reason, user.id);
    // предоплата за бронь: возвращаем по правилу (за 14 и более дней до старта), админ может указать сумму сам
    if (sub.prepay_payment_id && sub.prepay_payment_id !== sub.payment_id) {
      await refundForPayment(sub.prepay_payment_id, sub.kind, sub.id, p.prepay_refund_amount !== undefined && p.prepay_refund_amount !== "" ? Number(p.prepay_refund_amount) : await booking.prepayRefundByRule(sub), reason, user.id);
    }
    try { await booking.promote(); } catch (e) { console.error("promote", (e as Error)?.message); }
    if (!refund || refund.status !== "pending") await notifyUser(sub.student_id, `❌ ${sub.kind === "trial" ? "Пробный урок" : "Абонемент"} отменён${reason ? `: ${esc(reason)}` : ""}.`);
    return { ok: true, refund };
  },
  async refunds_list({ user, p }) {
    need(user, "admin", "owner");
    let q = db.from("refunds").select("*, user:users!refunds_user_id_fkey(first_name,last_name,username,phone), payment:payments(purpose,amount,created_at)").order("created_at", { ascending: false }).limit(200);
    q = p.all ? q : q.in("status", ["pending", "sent"]);
    const { data } = await q; return data;
  },
  async refund_mark_sent({ user, p }) {
    need(user, "admin", "owner");
    const { data: r } = await db.from("refunds").select("*").eq("id", p.id).single();
    if (r.status !== "pending") fail("Возврат уже отмечен");
    await db.from("refunds").update({ status: "sent", sent_by: user.id, sent_at: new Date().toISOString(), note: p.note || null }).eq("id", r.id);
    await notifyUser(r.user_id, `💸 Мы отправили возврат ${r.amount.toLocaleString("ru-RU")} ₸${p.note ? ` (${esc(p.note)})` : ""}.\nКогда деньги придут, подтвердите получение в приложении: вкладка «Я».`);
    return { ok: true };
  },
  async refund_not_needed({ user, p }) {
    need(user, "admin", "owner");
    await db.from("refunds").update({ status: "not_needed", note: p.note || null, sent_by: user.id, sent_at: new Date().toISOString() }).eq("id", p.id).eq("status", "pending");
    return { ok: true };
  },
  async my_refunds({ user }) {
    const { data } = await db.from("refunds").select("*").eq("user_id", user.id).in("status", ["pending", "sent"]).order("created_at", { ascending: false });
    return data;
  },
  async refund_confirm({ user, p }) {
    const { data: r } = await db.from("refunds").select("*").eq("id", p.id).maybeSingle();
    if (!r || r.user_id !== user.id) fail("Не найдено", 404);
    if (r.status !== "sent") fail("Возврат ещё не отправлен");
    await db.from("refunds").update({ status: "confirmed", confirmed_at: new Date().toISOString() }).eq("id", r.id);
    await notifyStaff(`✅ ${esc(uname(user))} подтвердил получение возврата ${r.amount.toLocaleString("ru-RU")} ₸.`, "refund", "adm:home");
    return { ok: true };
  },
  async schedule_range({ user, p }) {
    need(user, "admin", "owner", "teacher");
    const from = localToUtc(p.from, 0).toISOString(), to = localToUtc(addDays(p.to, 1), 0).toISOString();
    let lq = db.from("lessons").select("*, student:users!lessons_student_id_fkey(first_name,last_name,username), teacher:teachers(display_name), setup:setups(name)")
      .gte("starts_at", from).lt("starts_at", to).in("status", ACTIVE_LESSON).order("starts_at");
    if (!isStaff(user)) lq = lq.eq("teacher_id", user.id);
    const { data: lessons } = await lq;
    const { data: rentals } = await db.from("rentals").select("*, setup:setups(name), renter:users!rentals_renter_id_fkey(first_name,last_name,username)")
      .gte("starts_at", from).lt("starts_at", to).in("status", ["hold", "pending", "confirmed"]).order("starts_at");
    return { lessons, rentals: isStaff(user) ? rentals : (rentals ?? []).map((r: any) => ({ id: r.id, starts_at: r.starts_at, ends_at: r.ends_at, status: r.status, setup: r.setup })) };
  },
  async payments_list({ user, p }) {
    need(user, "admin", "owner");
    let q = db.from("payments").select("*, user:users!payments_user_id_fkey(first_name,last_name,username,phone)").order("created_at", { ascending: false }).limit(100);
    if (p.status) q = q.eq("status", p.status);
    if (Array.isArray(p.statuses) && p.statuses.length) q = q.in("status", p.statuses);
    if (p.purpose) q = q.eq("purpose", p.purpose);
    const { data } = await q;
    if (p.purpose !== "product") return data;
    const ids = (data ?? []).map((x: any) => x.ref_id).filter(Boolean);
    const { data: prs } = ids.length ? await db.from("products").select("id,title,category").in("id", ids) : { data: [] };
    const vids = (data ?? []).map((x: any) => x.variant_id).filter(Boolean);
    const { data: vs } = vids.length ? await db.from("merch_variants").select("id,color,size").in("id", vids) : { data: [] };
    return (data ?? []).map((x: any) => ({ ...x, product: (prs ?? []).find((y: any) => y.id === x.ref_id) ?? null, variant: (vs ?? []).find((v: any) => v.id === x.variant_id) ?? null }));
  },
  /** Фото цвета мерча: админ или фаундер загружает снимок (заменяет прежний) */
  async merch_photo_set({ user, p }) {
    need(user, "admin", "owner");
    if (!p.file) fail("Выберите фото");
    if (!String(p.mime ?? "").startsWith("image/")) fail("Нужна картинка");
    const path = `merch/${String(p.product_id).slice(0, 36)}/${Date.now()}.${extOf(p.mime)}`;
    await uploadFile(path, p.file, p.mime);
    await merchPhotoSave(String(p.product_id), String(p.color ?? ""), path, user.id);
    return { ok: true };
  },
  /** Чек к записи о затрате: прикрепляет тот, кто внёс запись, или фаундер */
  async expense_receipt_set({ user, p }) {
    need(user, "admin", "owner");
    const { data: x } = await db.from("expenses").select("id,created_by").eq("id", p.id).maybeSingle();
    if (!x) fail("Запись не найдена", 404);
    if (!user.roles.includes("owner") && x!.created_by !== user.id) fail("Нет доступа", 403);
    const path = `expenses/${x!.id}/${Date.now()}.${extOf(p.mime)}`;
    await uploadFile(path, p.file, p.mime);
    await db.from("expenses").update({ receipt_path: path }).eq("id", x!.id);
    return { ok: true };
  },
  async expense_receipt_url({ user, p }) {
    need(user, "admin", "owner");
    const { data } = await db.from("expenses").select("receipt_path").eq("id", p.id).maybeSingle();
    return { url: await signed(data?.receipt_path ?? null) };
  },
  async payment_receipt_url({ user, p }) {
    need(user, "admin", "owner");
    const { data } = await db.from("payments").select("receipt_path").eq("id", p.id).single();
    return { url: await signed(data?.receipt_path) };
  },
  async payment_review({ user, s, p }) {
    need(user, "admin", "owner");
    const { data: pay } = await db.from("payments").select("*").eq("id", p.id).single();
    if (!["awaiting_receipt", "pending", "rejected"].includes(pay.status)) fail("Платёж уже обработан");
    if (!p.approve) {
      await db.from("payments").update({ status: "rejected", reject_reason: p.reason || "Чек не подошёл", reviewed_by: user.id, reviewed_at: new Date().toISOString() }).eq("id", pay.id);
      await notifyUser(pay.user_id, `❗️ Чек на ${pay.amount.toLocaleString("ru-RU")} ₸ отклонён: ${esc(p.reason || "проверьте сумму и получателя")}.\nЗагрузите новый чек в приложении.`);
      return { ok: true };
    }
    await db.from("payments").update({ status: "approved", reviewed_by: user.id, reviewed_at: new Date().toISOString(), reject_reason: null }).eq("id", pay.id);
    let msg = `✅ Оплата ${pay.amount.toLocaleString("ru-RU")} ₸ подтверждена.`;
    await addRole(pay.user_id, "student"); // резидент после первой подтверждённой покупки
    if (pay.purpose === "subscription" && pay.part === "prepay") {
      msg = await booking.afterPrepay(s, pay);
    } else if (pay.purpose === "subscription" || pay.purpose === "trial") {
      const { data: sub } = await db.from("subscriptions").select("*").eq("id", pay.ref_id).single();
      await db.from("subscriptions").update({ status: "active", expires_on: addDays(sub.starts_on, s.schedule.subscription_days), ...(sub.booking ? { booking: "full" } : {}) }).eq("id", sub.id);
      await db.from("lessons").update({ status: "scheduled", hold_expires_at: null }).eq("subscription_id", sub.id).eq("status", "hold");
      msg += pay.purpose === "trial" ? " Ждём вас на пробном уроке!" : ` Абонемент активен до ${addDays(sub.starts_on, s.schedule.subscription_days).split("-").reverse().join(".")}.`;
    } else if (pay.purpose === "transfer_fee" || pay.purpose === "weekend_lesson") {
      await db.from("lessons").update({ status: "scheduled", hold_expires_at: null }).eq("id", pay.ref_id);
      msg += " Урок подтверждён.";
    } else if (pay.purpose === "rental") {
      const { data: r } = await db.from("rentals").update({ status: "confirmed", hold_expires_at: null }).eq("id", pay.ref_id).select("*").single();
      msg += ` Бронь студии ${fmtDateTime(r.starts_at)} подтверждена.`;
    } else if (pay.purpose === "product") {
      const { data: pr } = await db.from("products").select("title,price,stock").eq("id", pay.ref_id).maybeSingle();
      let vlabel = "";
      if (pay.variant_id) {
        const { data: v } = await db.from("merch_variants").select("id,color,size,qty").eq("id", pay.variant_id).maybeSingle();
        if (v) {
          await db.from("merch_variants").update({ qty: Math.max(0, v.qty - Math.max(1, Math.round(pay.amount / Math.max(1, pr?.price ?? 1)))) }).eq("id", v.id);
          await recomputeStock(pay.ref_id); vlabel = `, ${v.color}, ${v.size}`;
        }
      } else if (pr && pr.stock != null) await db.from("products").update({ stock: Math.max(0, pr.stock - Math.max(1, Math.round(pay.amount / Math.max(1, pr.price)))) }).eq("id", pay.ref_id);
      msg += ` Заказ «${esc(pr?.title ?? "товар")}${esc(vlabel)}» подтверждён — заберите его в студии.`;
    } else if (pay.purpose === "certificate") {
      const code = genCode();
      const exp = addDays(local(new Date()).date, 180);
      await db.from("certificates").update({ status: "active", code, expires_on: exp }).eq("id", pay.ref_id);
      msg += `\n🎁 Код сертификата: <code>${code}</code>\nДействует до ${exp.split("-").reverse().join(".")}.`;
    }
    await notifyUser(pay.user_id, msg);
    return { ok: true };
  },
  // Админ: заменить файл чека (клиент прислал не тот или не смог загрузить) — платёж уходит на проверку
  async payment_admin_replace({ user, p }) {
    need(user, "admin", "owner");
    const { data: pay } = await db.from("payments").select("*").eq("id", p.id).maybeSingle();
    if (!pay) fail("Платёж не найден", 404);
    if (!["awaiting_receipt", "pending", "rejected"].includes(pay!.status)) fail("Платёж уже обработан");
    if (!p.file) fail("Выберите файл чека");
    const path = `receipts/${pay!.id}/${Date.now()}.${extOf(p.mime)}`;
    const bytes = await uploadFile(path, p.file, p.mime);
    const hash = await sha256Hex(bytes);
    await db.from("payments").update({ receipt_path: path, receipt_hash: hash, status: "pending", reject_reason: null }).eq("id", pay!.id);
    await releaseHolds(pay);
    await notifyUser(pay!.user_id, `🧾 Администратор прикрепил чек к вашему платежу на ${pay!.amount.toLocaleString("ru-RU")} ₸ — проверяем.`);
    return { ok: true };
  },
  // Админ: удалить заявку (не подтверждённую) — откатывает связанную запись: сертификат, бронь, урок, абонемент
  async payment_delete({ user, p }) {
    need(user, "admin", "owner");
    const { data: pay } = await db.from("payments").select("*").eq("id", p.id).maybeSingle();
    if (!pay) fail("Платёж не найден", 404);
    if (!["awaiting_receipt", "pending", "rejected"].includes(pay!.status)) fail("Подтверждённый или уже удалённый платёж так не удаляется — оформите отмену или возврат");
    const reason = String(p.reason || "").trim().slice(0, 300);
    const now = new Date().toISOString();
    const rid = pay!.ref_id;
    if (pay!.purpose === "certificate") await db.from("certificates").update({ status: "cancelled", cancelled_by: user.id }).eq("id", rid).eq("status", "pending");
    else if (pay!.purpose === "rental") await db.from("rentals").update({ status: "cancelled", cancel_reason: reason || "Заявка удалена администратором", cancelled_at: now, cancelled_by: user.id }).eq("id", rid).in("status", ["hold", "pending"]);
    else if (pay!.purpose === "subscription" || pay!.purpose === "trial") {
      await db.from("subscriptions").update({ status: "cancelled", cancel_reason: reason || "Заявка удалена администратором", cancelled_at: now, cancelled_by: user.id }).eq("id", rid).eq("status", "pending_payment");
      await db.from("lessons").update({ status: "cancelled" }).eq("subscription_id", rid).in("status", ["hold", "scheduled"]);
    } else if (pay!.purpose === "weekend_lesson") await db.from("lessons").update({ status: "cancelled" }).eq("id", rid).in("status", ["hold", "scheduled"]);
    else if (pay!.purpose === "transfer_fee") {
      const { data: l } = await db.from("lessons").select("*").eq("id", rid).maybeSingle();
      if (l && ["hold", "scheduled"].includes(l.status)) {
        await db.from("lessons").update({ status: "cancelled" }).eq("id", l.id);
        if (l.moved_from) {
          await db.from("lessons").update({ status: "scheduled" }).eq("id", l.moved_from).eq("status", "moved");
          if (l.subscription_id) {
            const { data: sub } = await db.from("subscriptions").select("transfers_used").eq("id", l.subscription_id).single();
            await db.from("subscriptions").update({ transfers_used: Math.max(0, (sub?.transfers_used ?? 1) - 1) }).eq("id", l.subscription_id);
          }
        }
      }
    }
    await db.from("payments").update({ status: "cancelled", reject_reason: reason || null, reviewed_by: user.id, reviewed_at: now }).eq("id", pay!.id);
    await notifyUser(pay!.user_id, `🗑 Заявка на ${pay!.amount.toLocaleString("ru-RU")} ₸ удалена администратором${reason ? `: ${esc(reason)}` : ""}.\nЕсли это ошибка — напишите администратору.`);
    return { ok: true };
  },
  // Карточка платежа для админа: что куплено, кто, чек — открывается из уведомления
  async payment_card({ user, p }) {
    need(user, "admin", "owner");
    const { data: pay } = await db.from("payments").select("*, user:users!payments_user_id_fkey(id,first_name,last_name,username,phone)").eq("id", p.id).maybeSingle();
    if (!pay) fail("Платёж не найден", 404);
    const lines: string[] = [], rid = pay!.ref_id;
    if (pay!.purpose === "rental") {
      const { data: r } = await db.from("rentals").select("starts_at,ends_at,requests,status,setup:setups(name)").eq("id", rid).maybeSingle();
      if (r) {
        lines.push(`Аренда: ${fmtDateTime(r.starts_at)}–${fmtDateTime(r.ends_at).slice(-5)}${(r as any).setup ? " · " + (r as any).setup.name : ""}`);
        for (const x of Array.isArray(r.requests) ? r.requests : []) lines.push("Запрос: " + (x.text ?? ""));
      }
    } else if (pay!.purpose === "subscription" || pay!.purpose === "trial") {
      const { data: sb } = await db.from("subscriptions").select("starts_on,start_hour,lessons_total,teacher_id,status").eq("id", rid).maybeSingle();
      if (sb) {
        const { data: t } = await db.from("teachers").select("display_name").eq("user_id", sb.teacher_id).maybeSingle();
        lines.push(`${pay!.purpose === "trial" ? "Пробный урок" : "Абонемент, уроков: " + sb.lessons_total}: старт ${sb.starts_on.split("-").reverse().join(".")} в ${sb.start_hour}:00${t ? " · " + t.display_name : ""}`);
      }
    } else if (pay!.purpose === "weekend_lesson" || pay!.purpose === "transfer_fee") {
      const { data: l } = await db.from("lessons").select("starts_at,teacher_id").eq("id", rid).maybeSingle();
      if (l) { const { data: t } = await db.from("teachers").select("display_name").eq("user_id", l.teacher_id).maybeSingle(); lines.push(`${pay!.purpose === "transfer_fee" ? "Доплата за перенос" : "Урок"}: ${fmtDateTime(l.starts_at)}${t ? " · " + t.display_name : ""}`); }
    } else if (pay!.purpose === "certificate") {
      const { data: c } = await db.from("certificates").select("kind,value,recipient_name").eq("id", rid).maybeSingle();
      if (c) lines.push(`Сертификат: ${{ trial: "пробный урок", subscription: "абонемент", amount: "на сумму" }[c.kind as string] ?? c.kind}, ${c.value.toLocaleString("ru-RU")} ₸${c.recipient_name ? " · для " + c.recipient_name : ""}`);
    } else if (pay!.purpose === "product") {
      const { data: pr } = await db.from("products").select("title").eq("id", rid).maybeSingle();
      if (pr) lines.push(`Товар: ${pr.title}`);
    }
    const path: string | null = pay!.receipt_path ?? null;
    return { payment: pay, lines, receipt_url: path ? await signed(path) : null, receipt_is_image: !!path && /\.(jpe?g|png|webp|gif)$/i.test(path) };
  },
  // Настройки уведомлений: кто какие события получает (по умолчанию всё включено)
  async notify_prefs_get({ user, s }) {
    need(user, "admin", "owner");
    let q = db.from("users").select("id,first_name,last_name,username,tg_id,roles").overlaps("roles", ["admin", "owner"]);
    if (!has(user, "owner")) q = q.eq("id", user.id);
    const { data } = await q;
    const off: Record<string, string[]> = s.notify?.off ?? {};
    return { events: NOTIFY_EVENTS, staff: (data ?? []).map((u: any) => ({ id: u.id, name: uname(u), tg: !!u.tg_id, owner: u.roles.includes("owner"), me: u.id === user.id, off: (off[u.id] ?? []).filter((k) => k in NOTIFY_EVENTS) })) };
  },
  async notify_prefs_set({ user, s, p }) {
    need(user, "admin", "owner");
    const uid = String(p.user_id || user.id);
    if (uid !== user.id && !has(user, "owner")) fail("Чужие уведомления настраивает фаундер", 403);
    const { data: target } = await db.from("users").select("id,roles").eq("id", uid).maybeSingle();
    if (!target || !target.roles.some((r: string) => ["admin", "owner"].includes(r))) fail("Уведомления настраиваются для администраторов и фаундера");
    const offList = (Array.isArray(p.off) ? p.off : []).map(String).filter((k: string) => k in NOTIFY_EVENTS);
    await db.from("settings").upsert({ key: "notify", value: { off: { ...(s.notify?.off ?? {}), [uid]: offList } } }); dropSettingsCache();
    return { ok: true };
  },
  async equipment_list({ user }) {
    need(user, "admin", "owner", "teacher");
    const { data } = await db.from("equipment_requests").select("*, author:users(first_name,last_name,username), setup:setups(name)").order("created_at", { ascending: false }).limit(100);
    return await Promise.all((data ?? []).map(async (r: any) => ({ ...r, photo_url: await signed(r.photo_path) })));
  },
  async equipment_update({ user, p }) {
    need(user, "admin", "owner");
    await db.from("equipment_requests").update({ status: p.status }).eq("id", p.id); return { ok: true };
  },
  async handovers_list({ user }) {
    need(user, "admin", "owner");
    const { data } = await db.from("handovers").select("*, user:users(first_name,last_name,username)").order("created_at", { ascending: false }).limit(60);
    return await Promise.all((data ?? []).map(async (h: any) => ({ ...h, photo_urls: await Promise.all(h.photos.map((x: string) => signed(x))) })));
  },
  async certificates_list({ user }) {
    need(user, "admin", "owner");
    const { data } = await db.from("certificates").select("*, buyer:users!certificates_buyer_id_fkey(first_name,last_name,username), redeemer:users!certificates_redeemed_by_fkey(id,first_name,last_name,username,phone)").order("created_at", { ascending: false }).limit(100);
    return data;
  },
  async certificate_issue({ user, s, p }) {
    need(user, "admin", "owner");
    const value = p.kind === "trial" ? price(s, "trial") : p.kind === "subscription" ? price(s, "subscription") : Number(p.value);
    if (!(value > 0)) fail("Укажите сумму");
    if (!["cash", "cashless"].includes(p.method)) fail("Отметьте способ оплаты: нал или безнал");
    if (p.method === "cashless" && !p.receipt) fail("Для безнала прикрепите чек");
    const code = genCode();
    const recipientUsername = String(p.recipient_username || "").trim().replace(/^@/, "") || null;
    const { data: cert, error } = await db.from("certificates").insert({
      kind: p.kind, value, recipient_name: p.recipient_name || null, recipient_username: recipientUsername, status: "active", code,
      expires_on: addDays(local(new Date()).date, 180), buyer_id: user.id, issued_by: user.id, payment_method: p.method,
    }).select("*").single();
    if (error) throw error;
    let receiptPath: string | null = null;
    if (p.receipt) { receiptPath = `certificates/${cert.id}.${extOf(p.mime)}`; await uploadFile(receiptPath, p.receipt, p.mime); }
    const { data: pay } = await db.from("payments").insert({
      user_id: user.id, purpose: "certificate", ref_id: cert.id, amount: value, status: "approved", method: p.method,
      receipt_path: receiptPath, reviewed_by: user.id, reviewed_at: new Date().toISOString(),
    }).select("*").single();
    await db.from("certificates").update({ payment_id: pay.id, receipt_path: receiptPath }).eq("id", cert.id);
    return { ...cert, receipt_path: receiptPath };
  },
  async certificate_receipt_url({ user, p }) {
    need(user, "admin", "owner");
    const { data } = await db.from("certificates").select("receipt_path").eq("id", p.id).single();
    return { url: await signed(data?.receipt_path) };
  },

  // ===== Владелец =====
  async settings_get({ user, s }) {
    need(user, "owner", "admin");
    const { internal: _i, finance, payroll, ...rest } = s;
    return has(user, "owner") ? { ...rest, finance, payroll } : { ...rest };
  },
  async settings_set({ user, p }) {
    need(user, "owner", "admin");
    if (!["school", "schedule", "prices", "policy", "payment", "offer", "bootstrap", "team", "finance", "indiv", "proposal", "payroll"].includes(p.key)) fail("Нельзя менять этот раздел");
    if (p.key !== "prices" && !has(user, "owner")) fail("Этот раздел меняет только фаундер", 403);
    let value = p.value;
    if (p.key === "school") {
      // название, адрес и контакты: ссылки на менеджера и соцсети показываются на главной
      const lim: Record<string, number> = { name: 80, about: 600, address: 200, contacts: 200, manager_tg: 100, manager_wa: 100, instagram: 200, tiktok: 200, youtube: 200, telegram_channel: 200 };
      value = Object.fromEntries(Object.entries(lim).map(([k, n]) => [k, String(value?.[k] ?? "").trim().slice(0, n)]));
    }
    if (p.key === "finance") {
      const rows = (Array.isArray(value?.rent) ? value.rent : []).map((r: any) => ({ from: Number(r.from), to: Number(r.to), amount: Math.max(0, Math.round(Number(r.amount) || 0)) }));
      if (rows.some((r: any) => !(r.from >= 1 && r.from <= 12 && r.to >= 1 && r.to <= 12))) fail("Месяцы аренды — от 1 до 12");
      if (value?.rent_from && !/^\d{4}-\d{2}$/.test(value.rent_from)) fail("Неверный месяц начала аренды");
      value = { rent: rows, rent_from: value?.rent_from || "0000-00" };
    }
    if (p.key === "payroll") {
      // базовые условия преподавателей (у конкретного преподавателя можно задать свои); гостям не показываются
      const n = (v: any, d: number, mx: number) => { const x = Number(v); return v === "" || v == null || isNaN(x) ? d : Math.max(0, Math.min(mx, Math.round(x))); };
      value = { teacher_pct: n(value?.teacher_pct, 50, 100), private_fee: n(value?.private_fee, 20000, 10_000_000) };
    }
    if (p.key === "indiv" || p.key === "proposal") {
      const n = (v: any, d: number, mn: number, mx: number) => { const x = Number(v); return isNaN(x) || v === "" || v == null ? d : Math.max(mn, Math.min(mx, Math.round(x))); };
      value = p.key === "indiv"
        ? { first_minutes: n(value?.first_minutes, 15, 1, 120), total_minutes: n(value?.total_minutes, 180, 15, 1440), first_count: n(value?.first_count, 2, 1, 20), min_lead_hours: n(value?.min_lead_hours, 4, 0, 72), window_days: n(value?.window_days, 21, 1, 90), max_slots: n(value?.max_slots, 5, 1, 10), max_open: n(value?.max_open, 3, 1, 10), fair_days: n(value?.fair_days, 30, 7, 365) }
        : { hold_minutes: n(value?.hold_minutes, 120, 15, 2880), extend_minutes: n(value?.extend_minutes, 120, 15, 2880), remind_before_minutes: n(value?.remind_before_minutes, 15, 5, 240) };
    }
    await db.from("settings").upsert({ key: p.key, value }); dropSettingsCache(); return { ok: true };
  },
};

Object.assign(actions, finActions, payoutActions, merchActions, peopleActions, profileActions);
const H = { need, isStaff, busyIn, lessonFree, lessonBlockMs, startHours, policyOf, price, createPayment, pairDates, rentalBufMs, actions, refundForPayment };
const booking = makeBooking(H);
Object.assign(actions, makeIndiv(H), makeProposals(H), makeSelfSub(H), makeAudit({ makeTeacher }), booking.actions, makeDebts(H), makeNotif(H), makeAdminPay(H), makeDiscounts(H));
// условия оплаты преподавателей назначает только фаундер: у остальных правила гонорара и процента отбрасываются
for (const name of ["proposal_create", "subscription_create", "weekend_lesson_create"]) {
  const fn = (actions as any)[name]; if (!fn) continue;
  (actions as any)[name] = (c: any) => {
    if (!has(c.user, "owner")) {
      const strip = (o: any) => { if (o && typeof o === "object") { delete o.fee; delete o.teacher_pct; } };
      strip(c.p); strip(c.p?.params);
    }
    return fn(c);
  };
}

async function maybeFinishSub(subId: string) {
  const { data: ls } = await db.from("lessons").select("status").eq("subscription_id", subId);
  if (ls && ls.length && !ls.some((l: any) => ["scheduled", "hold"].includes(l.status))) await db.from("subscriptions").update({ status: "finished" }).eq("id", subId).eq("status", "active");
}

Deno.serve(makeServe(actions));
