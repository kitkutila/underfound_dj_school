// ================= ЗАПИСЬ НА АБОНЕМЕНТ: самостоятельно (сужающийся подбор) или через менеджера =================
// Загружается раньше app.js: на верхнем уровне только объявления функций и литералов.
const SUB_DAYS = { mon_wed: "Пн–Ср", tue_thu: "Вт–Чт" };

// Окно «Записаться через менеджера»: выбор WhatsApp или Telegram, текст сообщения подставляется
const LEAD_BY_CTX = { "абонемент": "course", "пробный урок": "trial", "урок в выходной": "weekend_lesson", "аренда студии": "rental" };
function managerSheet(ctx, fullText, prefs) {
  const links = contactLinks((S.settings && S.settings.school) || {}).filter((x) => x[3]);
  const nm = uname(S.me);
  const text = fullText || `Здравствуйте! Хочу записаться: ${ctx}.` + (nm && nm !== "Без имени" && nm !== "—" ? ` Меня зовут ${nm}.` : "");
  const withText = (u) => u + (u.includes("?") ? "&" : "?") + "text=" + encodeURIComponent(text);
  const by = Object.fromEntries(links.map((x) => [x[0], x[2]]));
  // менеджеру в «Новые заявки» падает заявка с пожеланиями, даже если человек просто написал в мессенджер
  const type = !fullText && LEAD_BY_CTX[ctx];
  const note = () => { if (type) api("lead_create", { type, auto: true, preferences: prefs || ctx }).catch(() => {}); };
  sheet(`<h2>${fullText ? "Написать администратору" : "Записаться через менеджера"}</h2>
    <p class="small muted">${fullText ? "Опишите ситуацию — администратор проверит оплату." : "Напишите менеджеру — подберёт время, пришлёт смету и ссылку на оплату."}</p>
    ${by.wa ? `<button class="btn primary" data-open="${esc(withText(by.wa))}">Написать в WhatsApp</button>` : ""}
    ${by.tg ? `<button class="btn ${by.wa ? "" : "primary"}" data-open="${esc(withText(by.tg))}">Написать в Telegram</button>` : ""}
    ${links.length ? "" : `<p class="muted">Контакты менеджера пока не указаны. Попробуйте позже.</p>`}
    <button class="btn ghost" id="x">Закрыть</button>`, (el) => { q(el, "#x").onclick = closeSheet; el.querySelectorAll("[data-open]").forEach((b) => b.addEventListener("click", note)); });
}

// Экран «Абонемент»: выбор способа записи
function subscriptionSheet() {
  const p = S.settings.prices;
  sheet(`<h2>Абонемент</h2>
    <p class="muted">${esc(String(8))} занятий, два раза в неделю · ${money(p.subscription)}</p>
    <button class="btn primary" id="self">Записаться самостоятельно</button>
    <button class="btn ghost" id="mgr">Записаться через менеджера</button>`, (el) => {
    q(el, "#self").onclick = () => subPicker("subscription");
    q(el, "#mgr").onclick = () => managerSheet("абонемент");
  });
}

// Экраны выбора способа записи для остальных плиток главной
function trialSheet() {
  const p = S.settings.prices;
  sheet(`<h2>Пробный урок</h2>
    <p class="muted">Одно занятие · ${money(p.lesson * p.trial_pct / 100)}</p>
    <button class="btn primary" id="self">Записаться самостоятельно</button>
    <button class="btn ghost" id="mgr">Записаться через менеджера</button>`, (el) => {
    q(el, "#self").onclick = () => subPicker("trial");
    q(el, "#mgr").onclick = () => managerSheet("пробный урок");
  });
}
function weekendSheet() {
  const p = S.settings.prices;
  sheet(`<h2>Урок в выходной</h2>
    <p class="muted">Индивидуальное занятие в Пт–Вс · от ${money(p.weekend_lesson)}</p>
    <button class="btn primary" id="self">Записаться самостоятельно</button>
    <button class="btn ghost" id="mgr">Записаться через менеджера</button>`, (el) => {
    q(el, "#self").onclick = indivRequestSheet;
    q(el, "#mgr").onclick = () => managerSheet("урок в выходной");
  });
}
function rentSheet() {
  const p = S.settings.prices;
  sheet(`<h2>Аренда студии</h2>
    <p class="muted">${money(p.rental_hour)} в час · Пт–Вс</p>
    <button class="btn primary" id="self">Записаться самостоятельно</button>
    <button class="btn ghost" id="mgr">Записаться через менеджера</button>`, (el) => {
    q(el, "#self").onclick = () => { closeSheet(); S.sub.rentBack = "home"; S.tab = "rent"; render(); window.scrollTo(0, 0); };
    q(el, "#mgr").onclick = () => managerSheet("аренда студии");
  });
}

// Самостоятельная запись: поля в любом порядке, варианты остальных полей сужаются
async function subPicker(kind = "subscription") {
  const trial = kind === "trial";
  const st = { days: "", hour: "", teacher_id: "", level: "", setup: "" };
  let data = null, seq = 0, loading = false;
  const params = () => ({ kind, days: st.days || null, hour: st.hour === "" ? null : Number(st.hour), teacher_id: st.teacher_id || null, level: st.level || null, setup: st.setup || null });
  sheet(`<p class="muted">Подбираем свободное время…</p>`);
  async function load() {
    const my = ++seq; loading = true;
    let d = null;
    for (let i = 0; i < 3; i++) {
      try { d = await api("sub_self_options", params()); } catch (e) { toast(e.message, true); loading = false; if (!data) closeSheet(); return; }
      if (my !== seq) return;
      const o = d.options; let bad = false;
      if (st.days && !o.days.includes(st.days)) { st.days = ""; bad = true; }
      if (st.hour !== "" && !o.hours.includes(Number(st.hour))) { st.hour = ""; bad = true; }
      if (st.teacher_id && !o.teachers.some((t) => t.id === st.teacher_id)) { st.teacher_id = ""; bad = true; }
      if (st.level && !o.levels.includes(st.level)) { st.level = ""; bad = true; }
      if (st.setup && !o.setups.includes(st.setup)) { st.setup = ""; bad = true; }
      if (!bad) break;
    }
    data = d; loading = false; draw();
  }
  function draw() {
    const o = data.options, cat = data.catalog, h2 = data.slot_minutes / 60, pk = data.pick;
    const chips = (field, items, any) => `<div class="opts">${[["", any], ...items].map(([v, l]) => `<button data-f="${field}" data-v="${esc(String(v))}" class="${String(st[field]) === String(v) ? "on" : ""}">${esc(l)}</button>`).join("")}</div>`;
    const dayName = (iso) => new Date(iso).toLocaleDateString("ru-RU", { timeZone: TZ, weekday: "short", day: "numeric", month: "long" });
    const any = Object.values(st).some((v) => v !== "");
    const result = !data.count
      ? `<div class="card"><b>Нет подходящих вариантов</b><p class="small muted">${any ? "Измените условия или запишитесь через менеджера." : "Свободного времени для самостоятельной записи пока нет — запишитесь через менеджера."}</p></div>`
      : `<div class="card" id="pick"><div class="small muted">Вам подойдёт</div>
          <b>${esc(pk.teacher)}</b> · ${trial ? esc(dayName(pk.dates[0])) : SUB_DAYS[pk.day_pair]} · ${hhmm(pk.hour)}–${hhmm(pk.hour + h2)}
          <div class="small muted">${trial ? "Урок" : `Первый урок ${esc(dayName(pk.dates[0]))}, последний ${esc(dayName(pk.dates[pk.dates.length - 1]))}`}${pk.setup ? ` · ${esc(pk.setup)}` : ""}</div>
          ${data.count > 1 ? `<div class="small muted">Подходит вариантов: ${data.count}. Уточните условия выше, если нужно другое.</div>` : ""}</div>`;
    const body = document.querySelector("#sheet .sheet-body"), top = body.scrollTop;
    body.innerHTML = `<h2>${trial ? "Запись на пробный урок" : "Запись на абонемент"}</h2>
      <p class="small muted">Выбирайте в любом порядке: варианты сужаются под ваш выбор.</p>
      <label>Дни</label>${chips("days", o.days.map((d) => [d, SUB_DAYS[d]]), "Любые")}
      <label>Время</label>${chips("hour", o.hours.map((h) => [h, `${h}–${h + h2}`]), "Любое")}
      <label>Преподаватель</label>${chips("teacher_id", o.teachers.map((t) => [t.id, t.name]), "Любой")}
      <label>Уровень</label>${chips("level", o.levels.map((k) => [k, cat.levels[k]]), "Любой")}
      <label>Сетап</label>${chips("setup", o.setups.map((k) => [k, cat.setups[k]]), "Любой")}
      ${any ? `<button class="btn sm ghost" id="reset" style="margin:8px 0">Сбросить выбор</button>` : ""}
      ${result}
      <button class="btn primary" id="go" ${data.count ? "" : "disabled"}>Записаться самостоятельно · ${money(data.amount)}</button>
      <p class="small muted">Время закрепляется за вами на время оплаты. Загрузите чек — администратор подтвердит запись.</p>
      <button class="btn ghost" id="mgr">Записаться через менеджера</button>`;
    body.scrollTop = top;
    bindLinks(body);
    body.querySelectorAll("[data-f]").forEach((b) => b.onclick = () => { if (loading) return; st[b.dataset.f] = b.dataset.v; load(); });
    const rs = q(body, "#reset"); if (rs) rs.onclick = () => { Object.keys(st).forEach((k) => st[k] = ""); load(); };
    q(body, "#mgr").onclick = () => managerSheet(trial ? "пробный урок" : "абонемент", null, "Пожелания: " + (["days", "hour", "teacher_id", "level", "setup"].map((k) => st[k] ? (k === "hour" ? `время ${st[k]}:00` : `${{ days: "дни", teacher_id: "преподаватель", level: "уровень", setup: "сетап" }[k]} ${k === "days" ? SUB_DAYS[st[k]] || st[k] : k === "teacher_id" ? ((data.options.teachers.find((t) => t.id === st[k]) || {}).name || st[k]) : k === "level" ? ((cat.levels || {})[st[k]] || st[k]) : ((cat.setups || {})[st[k]] || st[k])}`) : "").filter(Boolean).join(", ") || "не выбраны"));
    q(body, "#go").onclick = async () => {
      if (loading || !data.pick) return;
      if (!(await ensureOffer())) { subPicker(kind); return; }
      let r;
      try { r = await api("sub_self_create", { kind, teacher_id: pk.teacher_id, day_pair: pk.day_pair, start_hour: pk.hour, start_date: pk.start_date }); }
      catch (e) { toast(e.message, true); return load(); }
      subSelfDone(r, pk, trial);
    };
  }
  load();
}

function subSelfDone(r, pk, trial) {
  const until = new Date(r.hold_until).toLocaleTimeString("ru-RU", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
  sheet(`<h2>Место за вами</h2>
    <p class="muted">${esc(pk.teacher)} · ${trial ? "пробный урок" : SUB_DAYS[pk.day_pair]} · ${hhmm(pk.hour)}. Время закреплено до ${until}: оплатите и загрузите чек, иначе бронь снимется.</p>
    ${payBlock({ ...r.payment, status: r.payment.status || "awaiting_receipt" })}
    <button class="btn ghost" id="x">Позже</button>`, (el) => {
    bindPay(el, () => { closeSheet(); render(); });
    q(el, "#x").onclick = () => { closeSheet(); render(); };
  });
}
