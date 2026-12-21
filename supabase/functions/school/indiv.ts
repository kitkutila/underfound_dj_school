// Индивидуальные уроки: резидент выбирает преподавателя, тему и время → предложение подходящим преподавателям.
// Справедливость: первые N минут предложение видят преподаватели с наименьшей загрузкой за 30 дней, потом все подходящие.
import { notifyDj } from "./notif.ts";
import { db, esc, fail, fmtDateTime, local, localToUtc, notifyStaff, notifyUser, weekdayOf } from "./core.ts";
import { hoursMs, indivMinutes, privatePrice } from "./pricing.ts";

const HOUR = 3600_000;
export const indivCfg = (s: any) => ({ first_minutes: 15, total_minutes: 180, first_count: 2, min_lead_hours: 4, window_days: 21, max_slots: 5, max_open: 3, fair_days: 30, ...(s?.indiv ?? {}) });
const uname = (u: any) => [u?.first_name, u?.last_name].filter(Boolean).join(" ") || (u?.username ? "@" + u.username : "Резидент");
const same = (a: string, b: string) => new Date(a).getTime() === new Date(b).getTime();
const whenText = (slots: string[]) => slots.map((x) => fmtDateTime(x)).join(" · ");

async function topicName(id: string | null) {
  if (!id) return null;
  const { data } = await db.from("lesson_topics").select("name").eq("id", id).maybeSingle();
  return data?.name ?? null;
}
async function notifyOffer(teacherId: string, req: any, slots: string[]) {
  const t = await topicName(req.topic_id);
  await notifyDj(teacherId, `🎧 Новое предложение: индивидуальный урок${t ? " · " + esc(t) : ""}\n${esc(whenText(slots))}\n\nОткройте «Предложения» и нажмите «Беру», пока не забрал другой преподаватель.`, { important: true });
}

/** Закрыть заявку, которую никто не взял: «любой» → менеджеру, конкретному → сообщаем резиденту */
export async function finishRequest(r: any, why: "timeout" | "declined") {
  const { data: upd } = await db.from("indiv_requests").update({ status: r.teacher_id ? "expired" : "to_admin", closed_at: new Date().toISOString() }).eq("id", r.id).eq("status", "open").select("id").maybeSingle();
  if (!upd) return;
  await db.from("indiv_offers").update({ status: "lost" }).eq("request_id", r.id).eq("status", "pending");
  const { data: st } = await db.from("users").select("first_name,last_name,username,phone").eq("id", r.student_id).single();
  const when = whenText(r.slots as string[]);
  if (r.teacher_id) {
    await notifyUser(r.student_id, `⌛️ Преподаватель не смог провести урок в выбранное время (${esc(when)}). Можно выбрать «любого преподавателя» или записаться через менеджера — откройте приложение.`);
    return;
  }
  const t = await topicName(r.topic_id);
  await db.from("leads").insert({ user_id: r.student_id, type: "weekend_lesson", name: uname(st), phone: st?.phone ?? null, preferences: `Запрос индива: ${why === "declined" ? "все преподаватели отказались" : "никто не взял вовремя"}. Тема: ${t ?? "любая"}. Время: ${when}.` });
  await notifyStaff(`🕓 Индив без преподавателя: ${esc(uname(st))}${st?.username ? " @" + esc(st.username) : ""}\n${esc(when)}${t ? "\nТема: " + esc(t) : ""}\nЗаявка в «Индивы → Новые заявки».`, "indiv", "adm:indiv:new");
  await notifyUser(r.student_id, `🕓 Пока никто из преподавателей не подтвердил урок (${esc(when)}). Менеджер подберёт время и напишет вам.`);
}

/** Фоновая часть: уведомить второй круг преподавателей и закрыть просроченные заявки */
export async function indivCron(now: Date) {
  const nowIso = now.toISOString(); let notified = 0, finished = 0;
  const { data: offs } = await db.from("indiv_offers").select("*, request:indiv_requests(id,status,topic_id,slots)").eq("status", "pending").is("notified_at", null).lte("visible_from", nowIso);
  for (const o of offs ?? []) {
    if (o.request?.status !== "open") continue;
    await notifyOffer(o.teacher_id, o.request, o.slots);
    await db.from("indiv_offers").update({ notified_at: nowIso }).eq("id", o.id); notified++;
  }
  const { data: ex } = await db.from("indiv_requests").select("*").eq("status", "open").lt("expires_at", nowIso);
  for (const r of ex ?? []) { await finishRequest(r, "timeout"); finished++; }
  return { offers_notified: notified, requests_finished: finished };
}

export function makeIndiv(H: any) {
  const { need, isStaff, busyIn, lessonFree, lessonBlockMs, startHours, policyOf, price, createPayment } = H;

  function checkSlots(s: any, conf: any, raw: any): string[] {
    const arr = Array.isArray(raw) ? raw : [];
    if (!arr.length) fail("Выберите хотя бы одно время");
    if (arr.length > conf.max_slots) fail(`Не больше ${conf.max_slots} вариантов времени`);
    const sc = s.schedule, hrs = startHours(s), out: string[] = [];
    for (const x of arr) {
      const d = new Date(x); if (isNaN(+d)) fail("Неверное время");
      const L = local(d);
      if (L.minute !== 0 || !sc.rental_days.includes(L.weekday) || !hrs.includes(L.hour)) fail("Это время недоступно для индива");
      if (L.hour + sc.slot_minutes / 60 > sc.close_hour) fail("Урок не помещается в часы работы");
      if (+d < Date.now() + conf.min_lead_hours * HOUR) fail(`Записаться можно не позже чем за ${conf.min_lead_hours} ч до урока`);
      if (+d > Date.now() + conf.window_days * 24 * HOUR) fail("Слишком далеко вперёд");
      out.push(d.toISOString());
    }
    return [...new Set(out)].sort();
  }

  /** Подбор: какие преподаватели подходят под тему и время (окна, занятость, сетап, аренды, уроки самого резидента) */
  async function match(s: any, o: { teacherId?: string | null; topicId?: string | null; slots: string[]; studentId: string; hours: number }) {
    let q = db.from("teachers").select("user_id,display_name,setup_id,joined_at").eq("active", true);
    if (o.teacherId) q = q.eq("user_id", o.teacherId);
    let { data: ts } = await q;
    ts = (ts ?? []).filter((t: any) => t.user_id !== o.studentId);
    if (o.topicId) {
      const { data: tt } = await db.from("teacher_topics").select("teacher_id").eq("topic_id", o.topicId);
      const ok = new Set((tt ?? []).map((x: any) => x.teacher_id));
      ts = ts.filter((t: any) => ok.has(t.user_id));
    }
    if (!ts.length || !o.slots.length) return [];
    const { data: av } = await db.from("teacher_availability").select("*").in("teacher_id", ts.map((t: any) => t.user_id));
    const times = o.slots.map((x) => new Date(x)).sort((a, b) => +a - +b);
    const from = new Date(+times[0] - HOUR).toISOString(), to = new Date(+times[times.length - 1] + 6 * HOUR).toISOString();
    const busy = await busyIn(from, to);
    const { data: mine } = await db.from("lessons").select("starts_at,ends_at").eq("student_id", o.studentId).in("status", ["scheduled", "hold"]).gte("starts_at", new Date(+times[0] - 6 * HOUR).toISOString()).lt("starts_at", to);
    const out: { teacher: any; slots: string[] }[] = [];
    for (const t of ts) {
      const fit: string[] = [];
      for (const st of times) {
        const L = local(st);
        const blockMs = lessonBlockMs(s, { starts_at: st.toISOString(), ends_at: new Date(+st + hoursMs(o.hours)).toISOString() });
        const end = L.hour + blockMs / HOUR;
        if (!(av ?? []).some((a: any) => a.teacher_id === t.user_id && a.weekday === L.weekday && a.start_hour <= L.hour && a.end_hour >= end)) continue;
        if (!lessonFree(s, busy, t.user_id, t.setup_id, st, undefined, blockMs)) continue;
        if ((mine ?? []).some((m: any) => +st < +new Date(m.starts_at) + blockMs && +new Date(m.starts_at) < +st + blockMs)) continue;
        fit.push(st.toISOString());
      }
      if (fit.length) out.push({ teacher: t, slots: fit });
    }
    return out;
  }

  /** Загрузка преподавателей: индивов, полученных за fair_days (переносы не считаются) */
  async function fairStats(conf: any) {
    const since = new Date(Date.now() - conf.fair_days * 24 * HOUR).toISOString();
    const [{ data: ls }, { data: ts }] = await Promise.all([
      db.from("lessons").select("teacher_id,created_at").is("subscription_id", null).is("moved_from", null).in("status", ["scheduled", "hold", "done", "no_show"]).gte("created_at", since).limit(5000),
      db.from("teachers").select("user_id,display_name,joined_at,active").eq("active", true).order("display_name"),
    ]);
    const cnt = new Map<string, number>(), last = new Map<string, string>();
    for (const l of ls ?? []) { cnt.set(l.teacher_id, (cnt.get(l.teacher_id) ?? 0) + 1); if (!last.get(l.teacher_id) || l.created_at > last.get(l.teacher_id)!) last.set(l.teacher_id, l.created_at); }
    const all = ts ?? [];
    return all.map((t: any) => {
      const c = cnt.get(t.user_id) ?? 0;
      const others = all.filter((x: any) => x.user_id !== t.user_id);
      const avg = others.length ? Math.floor(others.reduce((a: number, x: any) => a + (cnt.get(x.user_id) ?? 0), 0) / others.length) : 0;
      const isNew = Date.now() - new Date(t.joined_at).getTime() < conf.fair_days * 24 * HOUR;
      return { user_id: t.user_id, display_name: t.display_name, count: c, eff: isNew ? Math.max(c, avg) : c, last_at: last.get(t.user_id) ?? null, is_new: isNew };
    });
  }
  async function rank(conf: any, cands: { teacher: any; slots: string[] }[]) {
    const st = new Map((await fairStats(conf)).map((x: any) => [x.user_id, x]));
    return cands.map((c) => ({ ...c, eff: st.get(c.teacher.user_id)?.eff ?? 0, last: st.get(c.teacher.user_id)?.last_at ?? "", rnd: Math.random() }))
      .sort((a, b) => a.eff - b.eff || a.last.localeCompare(b.last) || a.rnd - b.rnd);
  }

  const act: Record<string, (c: any) => Promise<unknown>> = {
    async indiv_catalog({ user, s, p }) {
      const conf = indivCfg(s);
      const all = isStaff(user) && p.all;
      const [{ data: topics }, { data: ts }, { data: tt }] = await Promise.all([
        db.from("lesson_topics").select("*").order("sort").order("name"),
        db.from("teachers").select("user_id,display_name,bio,style,active,private_fee").eq("active", true).order("display_name"),
        db.from("teacher_topics").select("*"),
      ]);
      const today = local(new Date()).date, dates: string[] = [];
      for (let i = 0; i <= conf.window_days; i++) {
        const d = new Date(Date.parse(today + "T00:00:00Z") + i * 24 * HOUR).toISOString().slice(0, 10);
        if (s.schedule.rental_days.includes(weekdayOf(d))) dates.push(d);
      }
      return {
        topics: (topics ?? []).filter((t: any) => all || t.active),
        teachers: (ts ?? []).filter((t: any) => t.user_id !== user.id).map(({ private_fee: _pf, ...t }: any) => ({ ...t, price: privatePrice(s, { private_fee: _pf }), topic_ids: (tt ?? []).filter((x: any) => x.teacher_id === t.user_id).map((x: any) => x.topic_id) })),
        dates, price: privatePrice(s), hours: indivMinutes(s) / 60,
        cfg: { max_slots: conf.max_slots, min_lead_hours: conf.min_lead_hours, first_minutes: conf.first_minutes, total_minutes: conf.total_minutes },
      };
    },
    /** Какие часы выбранного дня подходят хотя бы одному преподавателю */
    async indiv_slots({ user, s, p }) {
      const conf = indivCfg(s), hrs = startHours(s);
      const date = String(p.date ?? "");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !s.schedule.rental_days.includes(weekdayOf(date))) fail("Выберите день Пт–Вс");
      const slots: string[] = [];
      for (const h of hrs) {
        const st = localToUtc(date, h);
        if (h + s.schedule.slot_minutes / 60 > s.schedule.close_hour) continue;
        if (+st < Date.now() + conf.min_lead_hours * HOUR || +st > Date.now() + conf.window_days * 24 * HOUR) continue;
        slots.push(st.toISOString());
      }
      const cands = slots.length ? await match(s, { teacherId: p.teacher_id || null, topicId: p.topic_id || null, slots, studentId: user.id, hours: indivMinutes(s) / 60 }) : [];
      const free = new Set(cands.flatMap((c) => c.slots));
      return { date, hours: hrs.map((h: number) => { const iso = localToUtc(date, h).toISOString(); return { hour: h, iso, free: free.has(iso) }; }) };
    },
    async indiv_request({ user, s, p }) {
      const conf = indivCfg(s);
      const { count: open } = await db.from("indiv_requests").select("id", { count: "exact", head: true }).eq("student_id", user.id).eq("status", "open");
      if ((open ?? 0) >= conf.max_open) fail(`Уже есть ${conf.max_open} активные заявки — дождитесь ответа или отмените одну`);
      const slots = checkSlots(s, conf, p.slots);
      const teacherId = p.teacher_id || null, topicId = p.topic_id || null;
      if (topicId) { const { data: tp } = await db.from("lesson_topics").select("id").eq("id", topicId).eq("active", true).maybeSingle(); if (!tp) fail("Тема не найдена"); }
      const hours = indivMinutes(s) / 60;
      const cands = await match(s, { teacherId, topicId, slots, studentId: user.id, hours });
      if (!cands.length) fail("Сейчас никто не подходит — выберите другие часы или запишитесь через менеджера");
      const now = Date.now();
      const ranked = teacherId ? cands.map((c) => ({ ...c, eff: 0, last: "", rnd: 0 })) : await rank(conf, cands);
      const firstN = teacherId ? ranked.length : conf.first_count;
      const firstUntil = ranked.length > firstN ? new Date(now + conf.first_minutes * 60_000) : null;
      const expires = new Date(Math.max(now + 30 * 60_000, Math.min(now + conf.total_minutes * 60_000, +new Date(slots[0]) - 2 * HOUR)));
      const { data: req, error } = await db.from("indiv_requests").insert({ student_id: user.id, teacher_id: teacherId, topic_id: topicId, slots, hours, first_until: firstUntil?.toISOString() ?? null, expires_at: expires.toISOString() }).select("*").single();
      if (error) throw error;
      const nowIso = new Date(now).toISOString();
      const rows = ranked.map((c: any, i: number) => ({ request_id: req.id, teacher_id: c.teacher.user_id, slots: c.slots, wave: i < firstN ? 1 : 2, visible_from: i < firstN ? nowIso : firstUntil!.toISOString(), notified_at: i < firstN ? nowIso : null }));
      await db.from("indiv_offers").insert(rows);
      for (const r of rows) if (r.wave === 1) await notifyOffer(r.teacher_id, req, r.slots);
      return { request: req, matched: ranked.length };
    },
    async indiv_requests_my({ user }) {
      const since = new Date(Date.now() - 14 * 24 * HOUR).toISOString();
      const { data } = await db.from("indiv_requests").select("*, topic:lesson_topics(name), teacher:teachers!indiv_requests_teacher_id_fkey(display_name), taker:teachers!indiv_requests_taken_by_fkey(display_name)")
        .eq("student_id", user.id).gte("created_at", since).order("created_at", { ascending: false }).limit(30);
      return data;
    },
    async indiv_request_cancel({ user, p }) {
      const { data: r } = await db.from("indiv_requests").select("*").eq("id", p.id).maybeSingle();
      if (!r || (r.student_id !== user.id && !isStaff(user))) fail("Заявка не найдена", 404);
      const { data: upd } = await db.from("indiv_requests").update({ status: "cancelled", closed_at: new Date().toISOString() }).eq("id", r.id).eq("status", "open").select("id").maybeSingle();
      if (!upd) fail("Заявка уже закрыта");
      await db.from("indiv_offers").update({ status: "lost" }).eq("request_id", r.id).eq("status", "pending");
      return { ok: true };
    },
    /** Предложения, которые сейчас видит преподаватель (с проверкой, что время всё ещё свободно) */
    async indiv_offers_my({ user, s }) {
      need(user, "teacher");
      const { data: offs } = await db.from("indiv_offers").select("*, request:indiv_requests(*, topic:lesson_topics(name), student:users!indiv_requests_student_id_fkey(first_name,last_name,username))")
        .eq("teacher_id", user.id).eq("status", "pending").lte("visible_from", new Date().toISOString());
      const out: any[] = [];
      for (const o of (offs ?? []).filter((x: any) => x.request?.status === "open" && new Date(x.request.expires_at) > new Date())) {
        const { data: me } = await db.from("teachers").select("private_fee").eq("user_id", user.id).maybeSingle();
        const fit = await match(s, { teacherId: user.id, topicId: o.request.topic_id, slots: o.slots, studentId: o.request.student_id, hours: Number(o.request.hours) });
        const slots = fit[0]?.slots ?? [];
        if (slots.length) out.push({ id: o.id, topic: o.request.topic?.name ?? null, slots, student: uname(o.request.student), hours: Number(o.request.hours), price: privatePrice(s, me), expires_at: o.request.expires_at, specific: !!o.request.teacher_id });
      }
      return out;
    },
    async indiv_offer_take({ user, s, p }) {
      need(user, "teacher");
      const { data: o } = await db.from("indiv_offers").select("*, request:indiv_requests(*)").eq("id", p.offer_id).maybeSingle();
      if (!o || o.teacher_id !== user.id) fail("Предложение не найдено", 404);
      const r = o.request;
      if (o.status !== "pending" || r.status !== "open" || new Date(r.expires_at) < new Date()) fail("Это предложение уже неактуально");
      if (!(o.slots as string[]).some((x) => same(x, p.starts_at))) fail("Этого времени нет в предложении");
      const at = new Date(p.starts_at);
      const fit = await match(s, { teacherId: user.id, topicId: r.topic_id, slots: [at.toISOString()], studentId: r.student_id, hours: Number(r.hours) });
      if (!fit.length) fail("Это время уже занято — выберите другое");
      const { data: claim } = await db.from("indiv_requests").update({ status: "taken", taken_by: user.id, closed_at: new Date().toISOString() }).eq("id", r.id).eq("status", "open").select("id").maybeSingle();
      if (!claim) fail("Это предложение уже забрал другой преподаватель");
      try {
        const { data: t } = await db.from("teachers").select("setup_id,display_name,private_fee").eq("user_id", user.id).single();
        if (!t) return fail("Преподаватель не найден");
        const pol = policyOf(s), amount = privatePrice(s, t);
        const { data: l, error } = await db.from("lessons").insert({
          student_id: r.student_id, teacher_id: user.id, setup_id: t.setup_id, starts_at: at.toISOString(), ends_at: new Date(+at + hoursMs(r.hours)).toISOString(),
          status: amount > 0 ? "hold" : "scheduled", hold_expires_at: amount > 0 ? new Date(Date.now() + s.schedule.hold_minutes * 60_000).toISOString() : null,
          xfer_max: pol.indiv_xfer_max, xfer_pct: pol.indiv_xfer_pct, xfer_days: pol.indiv_xfer_days,
        }).select("*").single();
        if (error) throw error;
        const pay = amount > 0 ? await createPayment(r.student_id, "weekend_lesson", amount, l.id) : null;
        await db.from("indiv_requests").update({ lesson_id: l.id }).eq("id", r.id);
        await db.from("indiv_offers").update({ status: "taken", responded_at: new Date().toISOString() }).eq("id", o.id);
        await db.from("indiv_offers").update({ status: "lost" }).eq("request_id", r.id).neq("id", o.id).eq("status", "pending");
        const tp = await topicName(r.topic_id);
        await notifyUser(r.student_id, `🎧 Ваш индив подтверждён: <b>${esc(fmtDateTime(at))}</b>${tp ? " · " + esc(tp) : ""}\nПреподаватель: ${esc(t.display_name)}${amount > 0 ? `\n\nК оплате: ${amount.toLocaleString("ru-RU")} ₸. Загрузите чек в приложении в течение ${s.schedule.hold_minutes} мин — иначе время снимется.` : ""}`);
        return { lesson: l, payment: pay };
      } catch (e) {
        await db.from("indiv_requests").update({ status: "open", taken_by: null, closed_at: null }).eq("id", r.id);
        throw e;
      }
    },
    async indiv_offer_decline({ user, p }) {
      need(user, "teacher");
      const { data: o } = await db.from("indiv_offers").select("*").eq("id", p.offer_id).maybeSingle();
      if (!o || o.teacher_id !== user.id) fail("Предложение не найдено", 404);
      if (o.status !== "pending") return { ok: true };
      await db.from("indiv_offers").update({ status: "declined", responded_at: new Date().toISOString() }).eq("id", o.id);
      const nowIso = new Date().toISOString();
      const { data: left } = await db.from("indiv_offers").select("id,visible_from").eq("request_id", o.request_id).eq("status", "pending");
      if (!left?.length) { const { data: r } = await db.from("indiv_requests").select("*").eq("id", o.request_id).maybeSingle(); if (r && r.status === "open") await finishRequest(r, "declined"); }
      // все, кто видел заявку, отказались — второй круг показываем сразу (уведомит фоновая задача)
      else if (!left.some((x: any) => x.visible_from <= nowIso)) await db.from("indiv_offers").update({ visible_from: nowIso }).eq("request_id", o.request_id).eq("status", "pending");
      return { ok: true };
    },
    async teacher_topics_set({ user, p }) {
      const tid = p.teacher_id && p.teacher_id !== user.id ? p.teacher_id : user.id;
      if (tid === user.id) need(user, "teacher"); else need(user, "admin", "owner");
      const { data: tp } = await db.from("lesson_topics").select("id").in("id", Array.isArray(p.topic_ids) && p.topic_ids.length ? p.topic_ids : ["00000000-0000-0000-0000-000000000000"]);
      await db.from("teacher_topics").delete().eq("teacher_id", tid);
      if (tp?.length) await db.from("teacher_topics").insert(tp.map((x: any) => ({ teacher_id: tid, topic_id: x.id })));
      return { ok: true };
    },
    async topic_upsert({ user, p }) {
      need(user, "admin", "owner");
      const name = String(p.name ?? "").trim().slice(0, 40); if (!name) fail("Укажите название темы");
      const row: Record<string, unknown> = { name };
      if (p.active !== undefined) row.active = !!p.active;
      if (p.sort !== undefined) row.sort = Math.round(Number(p.sort) || 0);
      if (p.id) await db.from("lesson_topics").update(row).eq("id", p.id); else await db.from("lesson_topics").insert(row);
      return { ok: true };
    },
    async indiv_stats({ user, s }) {
      need(user, "admin", "owner");
      return await fairStats(indivCfg(s));
    },
  };
  return act;
}
