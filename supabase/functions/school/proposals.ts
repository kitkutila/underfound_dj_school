// Предложения («офферы») от менеджера: админ собирает смету → ссылка/сообщение → резидент принимает и платит.
// Время держится на срок ожидания (по умолчанию 2 ч), за 15 мин напоминаем и один раз можно продлить ещё на 2 ч.
import { db, esc, fail, fmtDateTime, local, localToUtc, notifyUser, weekdayOf } from "./core.ts";
import { hoursMs, indivMinutes, lessonStudio, privateFee, privatePrice, rentalPrice, rentRate, ruleNum, subPrice } from "./pricing.ts";

const HOUR = 3600_000, NIL = "00000000-0000-0000-0000-000000000000";
const KINDS = ["trial", "subscription", "indiv", "rental"];
export const proposalCfg = (s: any) => ({ hold_minutes: 120, extend_minutes: 120, remind_before_minutes: 15, ...(s?.proposal ?? {}) });
const rule = (v: unknown, what: string, max = 10_000_000): number | null => { try { return ruleNum(v, max, what); } catch (e) { return fail((e as Error).message); } };
const durTxt = (m: number) => m % 60 === 0 ? `${m / 60} ч` : m < 60 ? `${m} мин` : `${Math.floor(m / 60)} ч ${m % 60} мин`;
const money = (n: number) => Number(n).toLocaleString("ru-RU") + " ₸";
const uname = (u: any) => [u?.first_name, u?.last_name].filter(Boolean).join(" ") || (u?.username ? "@" + u.username : "Резидент");
const overlap = (a1: number, a2: number, b1: number, b2: number) => a1 < b2 && b1 < a2;
function genPCode() {
  const a = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789", r = crypto.getRandomValues(new Uint8Array(8)); let c = "OF-";
  for (let i = 0; i < 8; i++) c += a[r[i] % a.length] + (i === 3 ? "-" : "");
  return c;
}
const KIND_RU: Record<string, string> = { trial: "Пробный урок", subscription: "Абонемент 8 уроков", indiv: "Индивидуальный урок", rental: "Аренда студии" };
const describe = (pr: any) => `${KIND_RU[pr.kind]} · ${fmtDateTime(pr.slots[0].starts_at)}`;

/** Предложение просрочено: снимаем время и сообщаем обеим сторонам */
export async function expireProposal(p: any) {
  const { data: u } = await db.from("proposals").update({ status: "expired" }).eq("id", p.id).in("status", ["sent", "opened"]).select("id").maybeSingle();
  if (!u) return;
  if (p.student_id) await notifyUser(p.student_id, `⌛️ Время по предложению (${esc(describe(p))}) освободилось. Если ещё актуально — напишите менеджеру.`);
  await notifyUser(p.created_by, `⌛️ Предложение ${p.code} (${esc(describe(p))}) истекло — резидент не ответил. Время снова свободно.`);
}
export async function proposalsCron(s: any, now: Date) {
  const c = proposalCfg(s), nowIso = now.toISOString(); let reminded = 0, expired = 0;
  const { data: rem } = await db.from("proposals").select("*").in("status", ["sent", "opened"]).eq("reminded", false).gt("hold_until", nowIso).lte("hold_until", new Date(+now + c.remind_before_minutes * 60_000).toISOString());
  for (const p of rem ?? []) {
    const mins = Math.max(1, Math.round((+new Date(p.hold_until) - +now) / 60_000));
    if (p.student_id) await notifyUser(p.student_id, `⏳ Предложение (${esc(describe(p))}) держится ещё ~${mins} мин.${p.extended ? "" : ` Откройте его: можно принять или продлить ещё на ${Math.round(c.extend_minutes / 60)} ч.`}`, true, `proposal=${p.code}`);
    await db.from("proposals").update({ reminded: true }).eq("id", p.id); reminded++;
  }
  const { data: ex } = await db.from("proposals").select("*").in("status", ["sent", "opened"]).lte("hold_until", nowIso);
  for (const p of ex ?? []) { await expireProposal(p); expired++; }
  return { proposals_reminded: reminded, proposals_expired: expired };
}

export function makeProposals(H: any) {
  const { need, isStaff, busyIn, lessonFree, lessonBlockMs, price, pairDates, rentalBufMs, policyOf, actions } = H;

  /** Из параметров админа считаем занимаемые блоки времени, итог и смету по строкам */
  async function build(s: any, kind: string, pr: any, override: any) {
    const slots: { starts_at: string; ends_at: string }[] = [], lines: { t: string; a: number }[] = [];
    let teacher_id: string | null = null, setup_id: string | null = null, params: Record<string, any> = {};
    const sc = s.schedule, h = Number(pr.start_hour);
    const dOk = (v: any) => /^\d{4}-\d{2}-\d{2}$/.test(String(v ?? "")) && !isNaN(+new Date(String(v) + "T00:00:00Z"));
    if (!dOk(kind === "subscription" ? pr.start_date : pr.date)) fail("Укажите дату");
    if (kind === "rental") {
      const date = String(pr.date), n = Number(pr.hours);
      if (!sc.rental_days.includes(weekdayOf(date))) fail("В этот день аренды нет");
      if (!Number.isInteger(h) || !Number.isInteger(n) || n < sc.min_rental_hours) fail(`Минимум ${sc.min_rental_hours} ч`);
      if (h < sc.open_hour || h + n > sc.close_hour) fail("Вне часов работы студии");
      const { data: su } = await db.from("setups").select("id,name").eq("id", pr.setup_id || NIL).eq("active", true).maybeSingle();
      if (!su) return fail("Выберите сетап");
      const st = localToUtc(date, h), end = new Date(+localToUtc(date, h + n) - rentalBufMs(sc));
      slots.push({ starts_at: st.toISOString(), ends_at: end.toISOString() });
      setup_id = su.id;
      const ids: string[] = Array.isArray(pr.extras) ? pr.extras : [];
      const { data: ex } = ids.length ? await db.from("rental_extras").select("*").in("id", ids).eq("active", true) : { data: [] };
      const rp = rule(pr.rental_price, "стоимость аренды");
      lines.push(rp !== null ? { t: `Студия «${su.name}», ${n} ч`, a: rp } : { t: `Студия «${su.name}», ${n} ч${n >= 3 ? ` × ${money(rentRate(s, n))}` : ""}`, a: rentalPrice(s, n) });
      for (const x of ex ?? []) lines.push({ t: x.name + (x.price_type === "per_hour" ? `, ${n} ч` : ""), a: x.price_type === "per_hour" ? x.price * n : x.price });
      params = { date, start_hour: h, hours: n, setup_id: su.id, extras: (ex ?? []).map((x: any) => x.id), ...(rp !== null ? { rental_price: rp } : {}) };
    } else {
      const { data: t } = await db.from("teachers").select("user_id,setup_id,display_name,sub_price,private_fee").eq("user_id", pr.teacher_id || NIL).maybeSingle();
      if (!t) return fail("Выберите преподавателя");
      teacher_id = t.user_id; setup_id = t.setup_id;
      if (!Number.isInteger(h) || h < sc.open_hour || h >= sc.close_hour) fail("Выберите время");
      if (kind === "subscription") {
        const dates = pairDates(String(pr.day_pair), String(pr.start_date), 8);
        for (const d of dates) { const st = localToUtc(d, h); slots.push({ starts_at: st.toISOString(), ends_at: new Date(+st + sc.lesson_minutes * 60_000).toISOString() }); }
        lines.push({ t: `Абонемент: ${dates.length} уроков, старт ${fmtDateTime(slots[0].starts_at)}, срок ${sc.subscription_days} дн.`, a: rule(pr.price, "стоимость абонемента") ?? subPrice(s, t) });
        const pct = rule(pr.teacher_pct, "процент преподавателя", 100);
        const own = rule(pr.price, "стоимость абонемента");
        params = { teacher_id, day_pair: pr.day_pair, start_date: pr.start_date, start_hour: h, ...(own !== null ? { price: own } : {}), ...(pct !== null ? { teacher_pct: pct } : {}) };
      } else if (kind === "trial") {
        const st = localToUtc(String(pr.date), h);
        slots.push({ starts_at: st.toISOString(), ends_at: new Date(+st + sc.lesson_minutes * 60_000).toISOString() });
        lines.push({ t: `Пробный урок, ${sc.lesson_minutes} мин (${s.prices.trial_pct}% цены урока)`, a: price(s, "trial") });
        params = { teacher_id, date: pr.date, start_hour: h };
      } else {
        const date = String(pr.date), hrs = pr.hours != null && pr.hours !== "" ? Number(pr.hours) : indivMinutes(s) / 60;
        if (!sc.rental_days.includes(weekdayOf(date))) fail("Индив можно поставить только в Пт–Вс");
        if (!(hrs >= 0.5 && hrs <= 6)) fail("Длительность — от 0,5 до 6 ч");
        const pol = policyOf(s), num = (v: any, d: number, mn: number, mx: number) => v == null || v === "" || isNaN(Number(v)) ? d : Math.max(mn, Math.min(mx, Math.round(Number(v))));
        const st = localToUtc(date, h);
        slots.push({ starts_at: st.toISOString(), ends_at: new Date(+st + hoursMs(hrs)).toISOString() });
        // разовое правило: аренда студии + гонорар преподавателя = стоимость урока (ученику показывается только итог)
        const fee = rule(pr.fee, "гонорар преподавателя"), studio = rule(pr.studio, "аренда студии");
        const ruled = fee !== null || studio !== null;
        lines.push({ t: `Индивидуальный урок, ${durTxt(Math.round(hrs * 60))}`, a: ruled ? (studio ?? lessonStudio(s)) + (fee ?? privateFee(s, t)) : privatePrice(s, t) });
        params = { ...(ruled ? { fee: fee ?? privateFee(s, t), studio: studio ?? lessonStudio(s) } : {}), teacher_id, date, start_hour: h, hours: hrs, xfer_max: num(pr.xfer_max, pol.indiv_xfer_max, 0, 10), xfer_pct: num(pr.xfer_pct, pol.indiv_xfer_pct, 0, 100), xfer_days: num(pr.xfer_days, pol.indiv_xfer_days, 0, 90) };
      }
    }
    const sum = lines.reduce((a, x) => a + x.a, 0);
    const amount = override != null && override !== "" && !isNaN(Number(override)) ? Math.max(0, Math.round(Number(override))) : sum;
    // сумма ниже сметы — скидка: за счёт школы, преподавателя (после его согласия) или промо-условия; в аренде преподавателя нет
    const by = amount < sum ? (kind !== "rental" && ["teacher", "promo"].includes(String(pr.discount_by)) ? String(pr.discount_by) : "school") : null;
    if (amount !== sum) lines.push({ t: amount > sum ? "Корректировка менеджера" : by === "promo" ? "Промо-условия" : "Скидка", a: amount - sum });
    if (by) params = { ...params, discount_by: by };
    return { slots, lines, amount, teacher_id, setup_id, params };
  }

  async function conflictOf(s: any, kind: string, b: any, ignoreId?: string) {
    const from = b.slots[0].starts_at, to = new Date(+new Date(b.slots[b.slots.length - 1].ends_at) + 6 * HOUR).toISOString();
    const busy = await busyIn(from, to);
    const keep = (x: any) => !(ignoreId && String(x.id).startsWith("prop:" + ignoreId));
    busy.lessons = busy.lessons.filter(keep); busy.rentals = busy.rentals.filter(keep);
    for (const sl of b.slots) {
      const st = new Date(sl.starts_at);
      if (+st < Date.now()) return "Это время уже прошло";
      if (kind === "rental") {
        const blockEnd = +new Date(sl.ends_at) + rentalBufMs(s.schedule);
        const bad = busy.rentals.some((r: any) => (!r.setup_id || r.setup_id === b.setup_id) && overlap(+st, blockEnd, +new Date(r.starts_at), +new Date(r.ends_at)))
          || busy.lessons.some((l: any) => l.setup_id === b.setup_id && overlap(+st, blockEnd, +new Date(l.starts_at), +new Date(l.starts_at) + lessonBlockMs(s, l)));
        if (bad) return `Время ${fmtDateTime(st)} занято`;
      } else if (!lessonFree(s, busy, b.teacher_id, b.setup_id, st, undefined, lessonBlockMs(s, sl))) return `Время ${fmtDateTime(st)} занято`;
    }
    return null;
  }

  async function who(p: any) {
    if (p.student_id) {
      const { data: u } = await db.from("users").select("id,username").eq("id", p.student_id).maybeSingle();
      if (!u) return fail("Резидент не найден");
      return { id: u.id as string | null, username: (u.username ?? "").toLowerCase() || null };
    }
    const un = String(p.username ?? "").trim().replace(/^@/, "").toLowerCase();
    if (!/^[a-z0-9_]{4,32}$/.test(un)) fail("Укажите резидента или его @ник в Telegram");
    const { data: u } = await db.from("users").select("id").ilike("username", un.replace(/[\\_%]/g, "\\$&")).maybeSingle();
    return { id: (u?.id ?? null) as string | null, username: un };
  }
  const getPr = async (id: string) => {
    const { data } = await db.from("proposals").select("*").eq("id", id).maybeSingle();
    if (!data) fail("Предложение не найдено", 404);
    return data;
  };
  const linkOf = (s: any, code: string) => `https://t.me/${s.internal?.bot_username ?? "BOT"}?start=prop_${code}`;
  async function names(pr: any) {
    const [t, su] = await Promise.all([
      pr.teacher_id ? db.from("teachers").select("display_name").eq("user_id", pr.teacher_id).maybeSingle() : { data: null },
      pr.setup_id ? db.from("setups").select("name").eq("id", pr.setup_id).maybeSingle() : { data: null },
    ]);
    return { teacher: t.data?.display_name ?? null, setup: su.data?.name ?? null };
  }

  const act: Record<string, (c: any) => Promise<unknown>> = {
    async proposal_create({ user, s, p }) {
      need(user, "admin", "owner");
      const kind = String(p.kind);
      if (!KINDS.includes(kind)) fail("Неверный тип предложения");
      let prev: any = null;
      if (p.id) { prev = await getPr(p.id); if (prev.status !== "draft") fail("Редактировать можно только черновик"); }
      const st = await who(p);
      const b = await build(s, kind, p.params ?? {}, p.amount);
      const bad = await conflictOf(s, kind, b, prev?.id); if (bad) fail(bad);
      const row = { kind, student_id: st.id, student_username: st.username, lead_id: p.lead_id || null, params: b.params, slots: b.slots, teacher_id: b.teacher_id, setup_id: b.setup_id, amount: b.amount, lines: b.lines, note: p.note ? String(p.note).slice(0, 500) : null };
      if (prev) { const { data } = await db.from("proposals").update(row).eq("id", prev.id).select("*").single(); return data; }
      const { data, error } = await db.from("proposals").insert({ ...row, code: genPCode(), created_by: user.id }).select("*").single();
      if (error) throw error;
      return data;
    },
    async proposal_send({ user, s, p }) {
      need(user, "admin", "owner");
      const pr = await getPr(p.id), c = proposalCfg(s);
      if (!["draft", "sent", "opened"].includes(pr.status)) fail("Предложение уже закрыто");
      let cur = pr;
      if (pr.status === "draft") {
        const bad = await conflictOf(s, pr.kind, pr, pr.id); if (bad) fail(bad);
        const { data } = await db.from("proposals").update({ status: "sent", sent_at: new Date().toISOString(), hold_until: new Date(Date.now() + c.hold_minutes * 60_000).toISOString() }).eq("id", pr.id).eq("status", "draft").select("*").single();
        cur = data;
        if (pr.lead_id) await db.from("leads").update({ status: "contacted" }).eq("id", pr.lead_id).eq("status", "new");
      }
      const nm = await names(cur);
      if (cur.student_id) {
        await notifyUser(cur.student_id, `🎧 Вам подготовили предложение UNDERFOUND\n<b>${esc(describe(cur))}</b>${nm.teacher ? "\nПреподаватель: " + esc(nm.teacher) : ""}\nИтого: ${money(cur.amount)}\n\nВремя держим за вами ${Math.round(c.hold_minutes / 60)} ч. Откройте, чтобы посмотреть смету и оплатить.`, true, `proposal=${cur.code}`);
      }
      return { code: cur.code, link: linkOf(s, cur.code), dm: !!cur.student_id, hold_until: cur.hold_until, username: cur.student_username };
    },
    async proposal_cancel({ user, p }) {
      need(user, "admin", "owner");
      const pr = await getPr(p.id);
      const { data: u } = await db.from("proposals").update({ status: "cancelled" }).eq("id", pr.id).in("status", ["draft", "sent", "opened"]).select("id").maybeSingle();
      if (!u) fail("Предложение уже закрыто");
      if (pr.status !== "draft" && pr.student_id) await notifyUser(pr.student_id, `❌ Предложение (${esc(describe(pr))}) отменено менеджером.`);
      return { ok: true };
    },
    async proposal_view({ user, p }) {
      const code = String(p.code ?? "").trim().toUpperCase();
      let { data: pr } = await db.from("proposals").select("*").eq("code", code).maybeSingle();
      if (!pr || pr.status === "draft") fail("Предложение не найдено", 404);
      const staff = isStaff(user);
      if (!staff) {
        let who = user;
        let mine = !pr.student_id ? (pr.student_username && (user.username ?? "").toLowerCase() === pr.student_username) : pr.student_id === user.id;
        // предложение выписано на карточку без Telegram: новый человек (только «гость») открыл личную ссылку — привязываем его Telegram к карточке
        if (!mine && pr.student_id && user.tg_id && user.roles.every((r: string) => r === "guest")) {
          const { data: card } = await db.from("users").select("id,tg_id,link_code").eq("id", pr.student_id).maybeSingle();
          if (card && !card.tg_id && card.link_code) {
            const { data: r } = await db.rpc("link_telegram", { p_code: card.link_code, p_tg: user.tg_id, p_username: user.username, p_first: user.first_name, p_last: user.last_name });
            if (r?.status === "linked") { who = { ...user, id: card.id }; mine = true; }
          }
        }
        if (!mine) fail("Это предложение выписано на другой аккаунт", 403);
        if (!pr.student_id) await db.from("proposals").update({ student_id: who.id }).eq("id", pr.id);
        if (pr.status === "sent") { await db.from("proposals").update({ status: "opened", opened_at: new Date().toISOString() }).eq("id", pr.id); pr = { ...pr, status: "opened" }; }
      }
      if (["sent", "opened"].includes(pr.status) && new Date(pr.hold_until) <= new Date()) { await expireProposal(pr); pr = { ...pr, status: "expired" }; }
      const nm = await names(pr);
      let payment = null;
      if (pr.status === "accepted" && pr.result?.payment_id) payment = (await db.from("payments").select("*").eq("id", pr.result.payment_id).maybeSingle()).data;
      return { id: pr.id, code: pr.code, kind: pr.kind, status: pr.status, amount: pr.amount, lines: pr.lines, note: pr.note, slots: pr.slots, params: (({ fee: _f, studio: _s, teacher_pct: _p, rental_price: _r, discount_by: _d, ...rest }: any) => rest)(pr.params ?? {}), hold_until: pr.hold_until, extended: pr.extended, teacher: nm.teacher, setup: nm.setup, payment };
    },
    async proposal_extend({ user, s, p }) {
      const c = proposalCfg(s), code = String(p.code ?? "").trim().toUpperCase();
      const { data: pr } = await db.from("proposals").select("*").eq("code", code).maybeSingle();
      if (!pr || pr.student_id !== user.id) fail("Предложение не найдено", 404);
      if (!["sent", "opened"].includes(pr.status) || new Date(pr.hold_until) <= new Date()) fail("Срок предложения уже истёк");
      if (pr.extended) fail("Продлить можно только один раз");
      const until = new Date(+new Date(pr.hold_until) + c.extend_minutes * 60_000).toISOString();
      const { data: u } = await db.from("proposals").update({ hold_until: until, extended: true }).eq("id", pr.id).eq("extended", false).select("id").maybeSingle();
      if (!u) fail("Продлить можно только один раз");
      await notifyUser(pr.created_by, `⏱ Резидент продлил предложение ${pr.code} (${esc(describe(pr))}) ещё на ${Math.round(c.extend_minutes / 60)} ч.`);
      return { hold_until: until, extended: true };
    },
    async proposal_accept({ user, s, p }) {
      const code = String(p.code ?? "").trim().toUpperCase();
      const { data: pr } = await db.from("proposals").select("*").eq("code", code).maybeSingle();
      if (!pr || pr.student_id !== user.id) fail("Предложение не найдено", 404);
      const { data: claim } = await db.from("proposals").update({ status: "accepted", accepted_at: new Date().toISOString() }).eq("id", pr.id).in("status", ["sent", "opened"]).gt("hold_until", new Date().toISOString()).select("id").maybeSingle();
      if (!claim) fail("Срок предложения истёк или оно уже принято");
      try {
        let adminU = (await db.from("users").select("*").eq("id", pr.created_by).single()).data;
        if (!isStaff(adminU)) adminU = (await db.from("users").select("*").contains("roles", ["owner"]).limit(1).single()).data;
        const P = pr.params ?? {};
        let result: any;
        if (pr.kind === "trial" || pr.kind === "subscription") {
          const r: any = await actions.subscription_create({ user: adminU, s, p: { student_id: user.id, teacher_id: pr.teacher_id, kind: pr.kind, day_pair: P.day_pair, start_date: P.start_date, date: P.date, start_hour: P.start_hour, amount: pr.amount, teacher_pct: P.teacher_pct, price: P.price, discount_by: P.discount_by } });
          result = { payment_id: r.payment?.id ?? null, ref: r.subscription?.id };
        } else if (pr.kind === "indiv") {
          const r: any = await actions.weekend_lesson_create({ user: adminU, s, p: { student_id: user.id, teacher_id: pr.teacher_id, date: P.date, start_hour: P.start_hour, hours: P.hours, amount: pr.amount, fee: P.fee, studio: P.studio, discount_by: P.discount_by, xfer_max: P.xfer_max, xfer_pct: P.xfer_pct, xfer_days: P.xfer_days } });
          result = { payment_id: r.payment?.id ?? null, ref: r.lesson?.id };
        } else {
          const r: any = await actions.rental_create({ user, s, p: { date: P.date, start_hour: P.start_hour, hours: P.hours, setup_id: P.setup_id, extras: P.extras } });
          if (r.rental.amount !== pr.amount) {
            await db.from("rentals").update({ amount: pr.amount }).eq("id", r.rental.id);
            await db.from("payments").update({ amount: pr.amount }).eq("id", r.payment.id);
            r.payment.amount = pr.amount;
          }
          result = { payment_id: r.payment?.id ?? null, ref: r.rental?.id };
        }
        await db.from("proposals").update({ result }).eq("id", pr.id);
        if (pr.lead_id) await db.from("leads").update({ status: "converted" }).eq("id", pr.lead_id);
        await notifyUser(pr.created_by, `✅ ${esc(uname(user))} принял предложение ${pr.code} (${esc(describe(pr))}). Ждём чек.`);
        const payment = result.payment_id ? (await db.from("payments").select("*").eq("id", result.payment_id).single()).data : null;
        return { kind: pr.kind, payment };
      } catch (e) {
        await db.from("proposals").update({ status: "opened", accepted_at: null }).eq("id", pr.id);
        throw e;
      }
    },
    async proposals_my({ user }) {
      const { data } = await db.from("proposals").select("code,kind,amount,slots,hold_until,status").eq("student_id", user.id).in("status", ["sent", "opened"]).gt("hold_until", new Date().toISOString()).order("created_at", { ascending: false });
      return data;
    },
  };
  return act;
}
