// ================= ИНДИВЫ (заявка → преподаватели), ПРЕДЛОЖЕНИЯ МЕНЕДЖЕРА, КАБИНЕТ ПРЕПОДАВАТЕЛЯ =================
// Загружается раньше app.js: на верхнем уровне только объявления функций и литералов.
const pad2 = (n) => String(n).padStart(2, "0");
const hhmm = (h) => `${pad2(h)}:00`;
const PROP_KIND = { trial: "Пробный урок", subscription: "Абонемент · 8 уроков", indiv: "Индивидуальный урок", rental: "Аренда студии" };

// ---------- резидент: заявка на индив ----------
async function indivRequestSheet() {
  sheet(`<p class="muted">Загрузка…</p>`);
  let cat;
  try { cat = await api("indiv_catalog"); } catch (e) { sheet(`<h2>Индив</h2><p>${esc(e.message)}</p><button class="btn ghost" id="x">Понятно</button>`, (el) => q(el, "#x").onclick = closeSheet); return; }
  const cfg = cat.cfg, st = { teacher: "", topic: "", date: cat.dates[0] || "", slots: [] };
  const teacherObj = () => cat.teachers.find((t) => t.user_id === st.teacher);
  const topicsFor = () => cat.topics.filter((t) => !st.teacher || (teacherObj().topic_ids || []).includes(t.id));
  sheet(`<h2>Индив с преподавателем</h2>
    <p class="small muted">Пт–Вс · ${hrsTxt(cat.hours)} · <span id="pr">${money(cat.price)}</span>. Выберите, с кем и когда: мы предложим время подходящим преподавателям, первый свободный подтвердит.</p>
    <label>1. Преподаватель</label><div class="seg" id="s1"></div>
    <div id="s2box"><label>2. Тема</label><div class="seg" id="s2"></div></div>
    <label>3. Когда удобно <span class="muted">(до ${cfg.max_slots} вариантов)</span></label>
    <div class="seg" id="s3"></div><div id="hh"></div><div id="sel"></div>
    <button class="btn primary" id="go" disabled>Отправить заявку</button>
    <p class="small muted">Первые преподаватели отвечают в течение ${cfg.first_minutes} мин, всего ждём до ${Math.round(cfg.total_minutes / 60 * 10) / 10} ч. После подтверждения время держится ${S.settings.schedule.hold_minutes} мин — нужно оплатить и загрузить чек.</p>
    <button class="btn ghost" id="mgr">Записаться через менеджера</button>`, (el) => {
    const drawT = () => {
      const prices = cat.teachers.map((t) => t.price ?? cat.price), t0 = teacherObj();
      q(el, "#pr").textContent = (t0 ? "" : (new Set(prices).size > 1 ? "от " : "")) + money(t0 ? (t0.price ?? cat.price) : Math.min(cat.price, ...prices));
      q(el, "#s1").innerHTML = [`<button data-t="" class="${st.teacher === "" ? "on" : ""}">Любой</button>`, ...cat.teachers.map((t) => `<button data-t="${t.user_id}" class="${st.teacher === t.user_id ? "on" : ""}">${esc(t.display_name)}</button>`)].join("");
      el.querySelectorAll("[data-t]").forEach((b) => b.onclick = () => { st.teacher = b.dataset.t; if (st.topic && !topicsFor().some((x) => x.id === st.topic)) st.topic = ""; st.slots = []; haptic(); drawT(); drawP(); drawH(); drawSel(); });
    };
    const drawP = () => {
      const list = topicsFor();
      q(el, "#s2box").style.display = cat.topics.length ? "" : "none";
      q(el, "#s2").innerHTML = [`<button data-p="" class="${st.topic === "" ? "on" : ""}">Любая</button>`, ...list.map((t) => `<button data-p="${t.id}" class="${st.topic === t.id ? "on" : ""}">${esc(t.name)}</button>`)].join("");
      el.querySelectorAll("[data-p]").forEach((b) => b.onclick = () => { st.topic = b.dataset.p; st.slots = []; haptic(); drawP(); drawH(); drawSel(); });
    };
    const drawD = () => {
      q(el, "#s3").innerHTML = cat.dates.map((d) => `<button data-d="${d}" class="${d === st.date ? "on" : ""}">${WD[wd(d)]} ${fdate(d).slice(0, 5)}</button>`).join("") || `<span class="muted small">Нет доступных дней</span>`;
      el.querySelectorAll("[data-d]").forEach((b) => b.onclick = () => { st.date = b.dataset.d; drawD(); drawH(); });
    };
    let tok = 0;
    const drawH = async () => {
      const my = ++tok;
      if (!st.date) { q(el, "#hh").innerHTML = ""; return; }
      q(el, "#hh").innerHTML = `<p class="muted small">Ищем свободные часы…</p>`;
      let r;
      try { r = await api("indiv_slots", { date: st.date, teacher_id: st.teacher || undefined, topic_id: st.topic || undefined }); }
      catch (e) { if (my === tok) q(el, "#hh").innerHTML = `<p class="muted">${esc(e.message)}</p>`; return; }
      if (my !== tok) return;
      const any = r.hours.some((h) => h.free);
      q(el, "#hh").innerHTML = `<div class="slots">${r.hours.map((h) => `<button class="slot ${h.free ? "" : "off"} ${st.slots.includes(h.iso) ? "on" : ""}" data-iso="${h.iso}" ${h.free ? "" : "disabled"}>${hhmm(h.hour)}</button>`).join("")}</div>
        ${any ? "" : `<p class="small muted">В этот день никто не подходит под ваш выбор. Попробуйте другой день, тему или «Любой» преподаватель — либо запишитесь через менеджера.</p>`}`;
      el.querySelectorAll("[data-iso]").forEach((b) => b.onclick = () => {
        const i = st.slots.indexOf(b.dataset.iso);
        if (i >= 0) st.slots.splice(i, 1);
        else if (st.slots.length >= cfg.max_slots) return toast(`Не больше ${cfg.max_slots} вариантов`, true);
        else st.slots.push(b.dataset.iso);
        haptic(); b.classList.toggle("on", st.slots.includes(b.dataset.iso)); drawSel();
      });
    };
    const drawSel = () => {
      st.slots.sort();
      q(el, "#sel").innerHTML = st.slots.length ? `<div class="card" style="margin-top:10px"><p class="small muted" style="margin:0 0 4px">Выбрано:</p>${st.slots.map((s) => `<div class="row between list-item"><span>${fdt(s)}</span><button class="btn sm ghost" data-rm="${s}">✕</button></div>`).join("")}</div>` : `<p class="small muted">Нажмите на удобные часы — можно в разные дни.</p>`;
      el.querySelectorAll("[data-rm]").forEach((b) => b.onclick = () => { st.slots = st.slots.filter((x) => x !== b.dataset.rm); drawSel(); drawH(); });
      q(el, "#go").disabled = !st.slots.length;
    };
    drawT(); drawP(); drawD(); drawH(); drawSel();
    q(el, "#mgr").onclick = () => managerSheet("урок в выходной");
    q(el, "#go").onclick = async () => {
      const r = await run(() => api("indiv_request", { teacher_id: st.teacher || undefined, topic_id: st.topic || undefined, slots: st.slots }));
      S.sub.schedTab = "indiv";
      sheet(`<h2>Заявка отправлена</h2><p>Её получили преподаватели, которые подходят по теме и времени (${r.matched}). Как только кто-то подтвердит — напишем вам в Telegram, а в «Расписании → Индивы» появится урок с оплатой.</p>
        <p class="small muted">Ждём ответа до ${Math.round(cfg.total_minutes / 60 * 10) / 10} ч. Если никто не успеет, заявка уйдёт менеджеру, и он свяжется с вами.</p><button class="btn primary" id="ok">Понятно</button>`, (e2) => q(e2, "#ok").onclick = () => { closeSheet(); if (S.tab === "sched") renderSchedule(); });
    };
  });
}
function reqCardHtml(r) {
  const open = r.status === "open";
  return `<div class="card"><div class="row between"><b>${esc(r.topic ? r.topic.name : "Любая тема")}</b>${chip(r.status)}</div>
    <p class="small muted">${esc(r.teacher ? r.teacher.display_name : "Любой преподаватель")}</p>
    <p class="small">${(r.slots || []).map((s) => fdt(s)).join(" · ")}</p>
    ${open ? `<p class="small muted">Ждём ответа преподавателей до ${ftime(r.expires_at)}. После подтверждения время держится ${S.settings.schedule.hold_minutes} мин на оплату.</p><button class="btn sm danger" data-rqx="${r.id}">Отменить заявку</button>` : ""}
    ${r.status === "to_admin" ? `<p class="small muted">Никто не успел подтвердить — заявку передали менеджеру, он напишет вам в Telegram.</p>` : ""}
    ${r.status === "expired" ? `<p class="small muted">Преподаватель не ответил вовремя. Выберите другое время или запишитесь через менеджера.</p>` : ""}</div>`;
}
const reqsToShow = (list) => (list || []).filter((r) => r.status === "open" || (["to_admin", "expired"].includes(r.status) && Date.now() - new Date(r.closed_at || r.created_at) < 3 * 86400e3));

// ---------- предложения менеджера (смета по ссылке) ----------
function bannerHtml(list) {
  if (!(list || []).length) return "";
  return list.map((p) => `<div class="card" style="border-color:#3d4d10"><div class="row between"><b>Предложение от менеджера</b><span class="chip warn">до ${ftime(p.hold_until)}</span></div>
    <p class="small muted">${PROP_KIND[p.kind]} · ${fdt(p.slots[0].starts_at)} · ${money(p.amount)}</p>
    <button class="btn sm primary" data-prop="${p.code}">Открыть смету</button></div>`).join("");
}
function bindBanner(root) { root.querySelectorAll("[data-prop]").forEach((b) => b.onclick = () => proposalSheet(b.dataset.prop)); }
function proposalTerms(p) {
  const pol = S.settings.policy || {}, pr = p.params || {}, sc = S.settings.schedule;
  const scale = `Отмена: бесплатно за ${pol.cancel_h1 ?? 72} ч и раньше, ${pol.cancel_p2 ?? 30}% — за ${pol.cancel_h2 ?? 24}–${pol.cancel_h1 ?? 72} ч, ${pol.cancel_p3 ?? 50}% — за ${pol.cancel_h3 ?? 3}–${pol.cancel_h2 ?? 24} ч, ${pol.cancel_p4 ?? 100}% — позже.`;
  if (p.kind === "indiv") return `${pr.xfer_max > 0 ? `Переносов: ${pr.xfer_max} (штраф ${pr.xfer_pct}%, новая дата не позже чем через ${pr.xfer_days} дн.).` : "Перенос не предусмотрен."} ${scale}`;
  if (p.kind === "rental") return `${pol.rental_xfer_max ?? 1} перенос без штрафа. ${scale}`;
  return `1 бесплатный перенос и 1 с доплатой ${S.settings.prices.transfer_fee_pct}% от урока; переносить можно не позже чем за ${sc.transfer_notice_hours} ч, иначе урок сгорает.`;
}
async function proposalSheet(code) {
  sheet(`<p class="muted">Открываем предложение…</p>`);
  let p;
  try { p = await api("proposal_view", { code }); }
  catch (e) { sheet(`<h2>Предложение</h2><p>${esc(e.message)}</p><button class="btn ghost" id="x">Понятно</button>`, (el) => q(el, "#x").onclick = closeSheet); return; }
  const live = ["sent", "opened"].includes(p.status) && new Date(p.hold_until) > new Date();
  const ext = Math.round((S.settings.proposal || {}).extend_minutes / 60 * 10) / 10 || 2;
  const when = p.kind === "subscription" ? `<p class="small">8 уроков: ${p.slots.map((s) => fdt(s.starts_at)).join(" · ")}</p>` : `<p class="small">${fdt(p.slots[0].starts_at)} – ${ftime(p.slots[0].ends_at)}</p>`;
  const stText = { accepted: "Принято — осталось оплатить.", expired: "Срок предложения истёк, время снова свободно. Напишите менеджеру, если ещё актуально.", cancelled: "Менеджер отменил это предложение." }[p.status] || "";
  sheet(`<h2>Ваше предложение</h2>
    <div class="card"><div class="row between"><b>${PROP_KIND[p.kind]}</b>${live ? `<span class="chip warn">до ${ftime(p.hold_until)}</span>` : chip(p.status)}</div>
      ${when}${p.teacher ? `<p class="small muted">Преподаватель: ${esc(p.teacher)}${p.setup ? " · " + esc(p.setup) : ""}</p>` : p.setup ? `<p class="small muted">${esc(p.setup)}</p>` : ""}
      ${p.note ? `<p class="small pre">${esc(p.note)}</p>` : ""}</div>
    <div class="card"><h3>Смета</h3>${kv((p.lines || []).map((l) => [esc(l.t), money(l.a)]))}
      <div class="row between" style="margin-top:8px"><b>Итого</b><b>${money(p.amount)}</b></div></div>
    <p class="small muted">${esc(proposalTerms(p))}</p>
    ${stText ? `<p>${stText}</p>` : ""}
    ${live ? `<p class="small muted">Время зарезервировано за вами до ${ftime(p.hold_until)}. Дальше бронь снимется.</p>
      <button class="btn primary" id="acc">Принять и перейти к оплате</button>${p.extended ? "" : `<button class="btn ghost" id="ext">Продлить ожидание ещё на ${ext} ч</button>`}` : ""}
    ${p.status === "accepted" && p.payment ? payBlock(p.payment) : ""}
    <button class="btn ghost" id="cl">Закрыть</button>`, (el) => {
    q(el, "#cl").onclick = closeSheet;
    bindPay(el, () => { render(); });
    const a = q(el, "#acc");
    if (a) a.onclick = async () => {
      if (!(await ensureOffer())) return;
      const r = await run(() => api("proposal_accept", { code }));
      sheet(`<h2>Предложение принято</h2><p>${r.payment ? "Оплатите и загрузите чек — после проверки менеджер подтвердит запись." : "Готово — запись создана."}</p>${r.payment ? payBlock(r.payment) : ""}<button class="btn ghost" id="cl">Закрыть</button>`, (e2) => {
        q(e2, "#cl").onclick = () => { closeSheet(); render(); };
        bindPay(e2, () => { render(); });
      });
      render();
    };
    const x = q(el, "#ext");
    if (x) x.onclick = async () => { await run(() => api("proposal_extend", { code }), "Ожидание продлено"); proposalSheet(code); };
  });
}

// ---------- преподаватель: предложения индивов, темы, окна ----------
function teacherOffersHtml(offers) {
  if (!(offers || []).length) return "";
  return `<h2>Новые индивы <span class="muted">${offers.length}</span></h2><p class="small muted">Кто первым выберет время, тот и ведёт урок.</p>` + offers.map((o) => `<div class="card" style="border-color:#3d4d10">
    <div class="row between"><b>${esc(o.topic || "Любая тема")}</b><span class="chip acc">${money(o.price)}</span></div>
    <p class="small">${esc(o.student)} · ${hrsTxt(o.hours)}${o.specific ? " · заявка лично вам" : ""}</p>
    <p class="small muted">Ответить до ${ftime(o.expires_at)}</p>
    <div class="slots" style="grid-template-columns:repeat(auto-fill,minmax(130px,1fr))">${o.slots.map((s) => `<button class="slot" data-take="${o.id}" data-st="${s}">${fdt(s)}</button>`).join("")}</div>
    <button class="btn sm ghost" data-decl="${o.id}" style="margin-top:8px">Не могу</button></div>`).join("");
}
function bindTeacherOffers(root, offers, after) {
  root.querySelectorAll("[data-take]").forEach((b) => b.onclick = () => {
    const o = offers.find((x) => x.id === b.dataset.take);
    sheet(`<h2>Взять индив?</h2><p>${fdt(b.dataset.st)} · ${esc(o.student)} · ${esc(o.topic || "любая тема")}</p><p class="small muted">Урок закрепится за вами, резидент получит уведомление и оплатит.</p>
      <button class="btn primary" id="y">Беру</button><button class="btn ghost" id="n">Назад</button>`, (el) => {
      q(el, "#n").onclick = closeSheet;
      q(el, "#y").onclick = async () => { await run(() => api("indiv_offer_take", { offer_id: o.id, starts_at: b.dataset.st }), "Индив за вами"); closeSheet(); after(); };
    });
  });
  root.querySelectorAll("[data-decl]").forEach((b) => b.onclick = async () => { await run(() => api("indiv_offer_decline", { offer_id: b.dataset.decl }), "Отказ отправлен"); after(); });
}
function teacherTopicsHtml(topics, mine, hasWeekend) {
  return `<div class="card" id="tpc"><h3>Индивы: что я преподаю</h3>
    <p class="small muted">Заявки приходят только по отмеченным темам и только в ваши окна Пт–Вс.</p>
    ${topics.map((t) => `<label class="check"><input type="checkbox" data-tp="${t.id}" ${mine.includes(t.id) ? "checked" : ""}> <span>${esc(t.name)}</span></label>`).join("") || `<p class="muted small">Темы ещё не добавлены администратором.</p>`}
    ${hasWeekend ? "" : `<p class="small" style="color:var(--warn)">Окна в Пт–Вс не заданы — индивы вам не придут. Откройте «Мои окна».</p>`}
    ${topics.length ? `<button class="btn sm primary" id="tpsave">Сохранить темы</button>` : ""}</div>`;
}
function bindTeacherTopics(root) {
  const b = q(root, "#tpsave");
  if (b) b.onclick = async () => { await run(() => api("teacher_topics_set", { topic_ids: [...root.querySelectorAll("[data-tp]")].filter((c) => c.checked).map((c) => c.dataset.tp) }), "Темы сохранены"); };
}
function availabilitySheet(av) {
  const sc = S.settings.schedule;
  const hours = []; for (let h = sc.open_hour; h <= sc.close_hour; h++) hours.push(h);
  const opt = (sel) => hours.map((h) => `<option value="${h}" ${h === sel ? "selected" : ""}>${h}:00</option>`).join("");
  const day = (d) => { const a = av.find((x) => x.weekday === d); return `<div class="card"><label class="check"><input type="checkbox" data-wd="${d}" ${a ? "checked" : ""}> <b>${WD[d]}</b></label>
      <div class="grid2"><select data-from="${d}">${opt(a ? a.start_hour : sc.open_hour)}</select><select data-to="${d}">${opt(a ? a.end_hour : sc.close_hour)}</select></div></div>`; };
  const wk = [...sc.rental_days].sort((a, b) => (a || 7) - (b || 7));
  sheet(`<h2>Мои окна</h2><p class="small muted">Это часы, в которые вы можете принять. Если окон на день нет — на этот день вам ничего не придёт. Время считается по Алматы.</p>
    <h3>Курс (переносы): Пн–Чт</h3><p class="small muted">Резиденты смогут перенести урок только в эти окна и только если свободны студия и ваш сетап.</p>${sc.school_days.map(day).join("")}
    <h3>Индивы: Пт–Вс</h3><p class="small muted">В эти окна вам будут предлагать индивы. Отметьте дни и часы, когда готовы вести.</p>${wk.map(day).join("")}
    <button class="btn primary" id="go">Сохранить</button>`, (el) => {
    q(el, "#go").onclick = async () => {
      const items = [...el.querySelectorAll("[data-wd]")].filter((c) => c.checked).map((c) => ({ weekday: c.dataset.wd, start_hour: q(el, `[data-from="${c.dataset.wd}"]`).value, end_hour: q(el, `[data-to="${c.dataset.wd}"]`).value }));
      await run(() => api("availability_set", { items }), "Сохранено"); closeSheet(); render();
    };
  });
}
