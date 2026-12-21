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
    <p class="muted">1 ч — ${money(p.rental_hour)}, 2 ч — ${money(p.rental_2h ?? 20000)}, от 3 ч дешевле · Пт–Вс</p>
    <button class="btn primary" id="self">Записаться самостоятельно</button>
    <button class="btn ghost" id="mgr">Записаться через менеджера</button>`, (el) => {
    q(el, "#self").onclick = () => { closeSheet(); S.sub.rentBack = "home"; S.tab = "rent"; render(); window.scrollTo(0, 0); };
    q(el, "#mgr").onclick = () => managerSheet("аренда студии");
  });
}

const DAYS_FULL = { mon_wed: "Понедельник – Среда", tue_thu: "Вторник – Четверг" };
const fmtD = (iso) => iso.split("-").reverse().join(".");
const wdName = (iso) => new Date(iso + "T12:00:00").toLocaleDateString("ru-RU", { weekday: "long" });

// Правила школы: показываем перед каждой записью, запись создаётся только после подтверждения
function rulesSheet(offer, trial, amount, h2, onConfirm, onBack) {
  const s = S.settings, pol = s.policy || {}, pr = s.prices || {}, notice = (s.schedule || {}).transfer_notice_hours;
  const fee = Math.round((pr.lesson || 0) * (pr.transfer_fee_pct || 0) / 100);
  sheet(`<h2>Правила школы</h2>
    <div class="card"><b>${trial ? "Пробный урок" : "Абонемент"}</b><div class="small">${trial ? `${esc(wdName(offer.first))}, ${fmtD(offer.first)}` : `${DAYS_FULL[offer.day_pair]}`} · ${hhmm(offer.hour)}–${hhmm(offer.hour + h2)}<br>${esc(offer.teacher)}${trial ? "" : ` · ${offer.lessons} занятий · ${fmtD(offer.first)} – ${fmtD(offer.last)}`}</div><div style="margin-top:6px"><b>${money(amount)}</b></div></div>
    <p class="small"><b>Коротко о главном</b></p>
    <ul class="small" style="margin:0 0 10px 18px;padding:0">
      <li>Занятия идут в закреплённое за вами время, в одни и те же дни и час.</li>
      ${trial ? `<li>Время закрепляется на срок оплаты. Оплата переводом, загрузите чек — администратор подтвердит запись.</li>` : `<li>Бронь бесплатная: время держится за вами, пока на него не появится другой желающий. Тогда у вас будет 24 часа, чтобы закрепить его предоплатой ${(s.booking && s.booking.prepay_pct) || 30}% или отказаться. Остаток вносится не позже чем за сутки до первого урока. Предоплата возвращается, если до начала обучения осталось 14 дней и больше.</li>`}
      ${trial ? "" : `<li>Перенос урока — не позже чем за ${notice ?? 24} ч. Первый перенос бесплатный, второй — доплата ${money(fee)}, дальше урок сгорает.</li>`}
      <li>Отмена: за ${pol.cancel_h1 ?? 72} ч и раньше — без штрафа; ${pol.cancel_h2 ?? 24}–${pol.cancel_h1 ?? 72} ч — ${pol.cancel_p2 ?? 30}%; ${pol.cancel_h3 ?? 3}–${pol.cancel_h2 ?? 24} ч — ${pol.cancel_p3 ?? 50}%; менее ${pol.cancel_h3 ?? 3} ч — ${pol.cancel_p4 ?? 100}% стоимости.</li>
    </ul>
    <p class="small"><b>Публичная оферта</b> (версия ${s.offer.version})</p>
    <div class="card pre small" style="max-height:34vh;overflow:auto">${esc(s.offer.text)}</div>
    <label class="check"><input type="checkbox" id="ok"> Я ознакомился(ась) с правилами школы и условиями оферты и принимаю их</label>
    <button class="btn primary" id="yes" disabled>Подтверждаю и записываюсь · ${money(amount)}</button>
    <button class="btn ghost" id="back">Назад</button>`, (el) => {
    const ok = q(el, "#ok"), yes = q(el, "#yes");
    ok.onchange = () => { yes.disabled = !ok.checked; };
    q(el, "#back").onclick = onBack;
    yes.onclick = async () => {
      if (!ok.checked) return;
      yes.disabled = true;
      try { if ((S.me.offer_version || 0) < s.offer.version) { await api("accept_offer"); S.me.offer_version = s.offer.version; } }
      catch (e) { toast(e.message, true); yes.disabled = false; return; }
      onConfirm();
    };
  });
}

// Самостоятельная запись: поля в любом порядке, варианты остальных полей сужаются
async function subPicker(kind = "subscription") {
  const trial = kind === "trial";
  // Фильтр «сетап» убран из подбора (вернём при необходимости): setup всегда пустой
  const st = { days: "", hour: "", teacher_id: "", level: "", setup: "" };
  let data = null, seq = 0, loading = false, detOpen = false;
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
    const offers = (data.offers || []).map((o, i) => `<div class="card offer" data-o="${i}" style="cursor:pointer">
        <div class="row" style="justify-content:space-between;gap:8px"><b>${trial ? esc(wdName(o.first)) : DAYS_FULL[o.day_pair]}</b><b>${money(o.amount)}</b></div>
        <div>${esc(o.teacher)} · ${hhmm(o.hour)}–${hhmm(o.hour + h2)}</div>
        <div class="small muted">${trial ? `Урок ${fmtD(o.first)}` : `${o.lessons} занятий · ${fmtD(o.first)} – ${fmtD(o.last)}`}</div>
        ${o.contested ? `<div class="small" style="color:var(--warn);margin-top:4px">Время сейчас забронировано другим. Можно встать в очередь: мы спросим держателя брони.</div>` : ""}
        <button class="btn sm primary" data-o="${i}" style="margin-top:8px">${o.contested ? "Встать в очередь" : "Выбрать"}</button></div>`).join("");
    const result = !data.count
      ? `<div class="card"><b>Нет подходящих вариантов</b><p class="small muted">${any ? "Измените условия или запишитесь через менеджера." : "Свободного времени для самостоятельной записи пока нет — запишитесь через менеджера."}</p></div>`
      : `<p class="small muted">${data.count > data.offers.length ? `Ближайшие ${data.offers.length} из ${data.count}. Уточните условия ниже, чтобы увидеть другие.` : "Готовые предложения — выберите подходящее."}</p>${offers}`;
    const body = document.querySelector("#sheet .sheet-body"), top = body.scrollTop;
    body.innerHTML = `<h2>${trial ? "Запись на пробный урок" : "Запись на абонемент"}</h2>
      ${result}
      <details class="card" id="flt" ${any || detOpen ? "open" : ""}><summary><b>Подобрать по своим условиям</b></summary>
        <p class="small muted">Выбирайте в любом порядке: предложения выше сужаются под ваш выбор.</p>
        <label>Дни</label>${chips("days", o.days.map((d) => [d, SUB_DAYS[d]]), "Любые")}
        <label>Время</label>${chips("hour", o.hours.map((h) => [h, `${h}–${h + h2}`]), "Любое")}
        <label>Преподаватель</label>${chips("teacher_id", o.teachers.map((t) => [t.id, t.name]), "Любой")}
        <label>Уровень</label>${chips("level", o.levels.map((k) => [k, cat.levels[k]]), "Любой")}
        ${any ? `<button class="btn sm ghost" id="reset" style="margin:8px 0">Сбросить выбор</button>` : ""}
      </details>
      <p class="small muted">После выбора вы увидите правила школы и оферту. ${trial ? "Время закрепляется за вами на время оплаты, администратор подтвердит запись по чеку." : "Бронь бесплатная. Чтобы закрепить время за собой, внесите предоплату 30%."}</p>
      <button class="btn ghost" id="mgr">Записаться через менеджера</button>`;
    body.scrollTop = top;
    bindLinks(body);
    body.querySelectorAll("[data-f]").forEach((b) => b.onclick = () => { if (loading) return; st[b.dataset.f] = b.dataset.v; load(); });
    const rs = q(body, "#reset"); if (rs) rs.onclick = () => { Object.keys(st).forEach((k) => st[k] = ""); load(); };
    q(body, "#mgr").onclick = () => managerSheet(trial ? "пробный урок" : "абонемент", null, "Пожелания: " + (["days", "hour", "teacher_id", "level"].map((k) => st[k] ? (k === "hour" ? `время ${st[k]}:00` : `${{ days: "дни", teacher_id: "преподаватель", level: "уровень", setup: "сетап" }[k]} ${k === "days" ? SUB_DAYS[st[k]] || st[k] : k === "teacher_id" ? ((data.options.teachers.find((t) => t.id === st[k]) || {}).name || st[k]) : k === "level" ? ((cat.levels || {})[st[k]] || st[k]) : ((cat.setups || {})[st[k]] || st[k])}`) : "").filter(Boolean).join(", ") || "не выбраны"));
    q(body, "#flt").ontoggle = (e) => { detOpen = e.target.open; };
    body.querySelectorAll("button[data-o]").forEach((b) => b.onclick = (ev) => { ev.stopPropagation(); chooseOffer(Number(b.dataset.o)); });
    body.querySelectorAll("div.offer").forEach((c) => c.onclick = () => chooseOffer(Number(c.dataset.o)));
    function chooseOffer(i) {
      if (loading) return;
      const of = data.offers[i];
      rulesSheet(of, trial, of.amount, h2, async () => {
        let r;
        try { r = await api("sub_self_create", { kind, teacher_id: of.teacher_id, day_pair: of.day_pair, start_hour: of.hour, start_date: of.start_date }); }
        catch (e) { toast(e.message, true); subPicker(kind); return; }
        subSelfDone(r, { teacher: of.teacher, hour: of.hour, day_pair: of.day_pair }, trial);
      }, () => draw());
    }
  }
  load();
}

function subSelfDone(r, pk, trial) {
  if (r.queued) {
    const dl = new Date(r.deadline).toLocaleString("ru-RU", { timeZone: TZ, day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
    return sheet(`<h2>Вы в очереди</h2>
      <p class="muted">${esc(pk.teacher)} · ${SUB_DAYS[pk.day_pair]} · ${hhmm(pk.hour)} · старт ${fmtD(r.start_date)}.</p>
      <p>Это время сейчас забронировано другим учеником. Мы спросили его: у него есть сутки (до ${dl}), чтобы закрепить время предоплатой или отказаться. Вы ${r.position}-й в очереди на это время.</p>
      <p class="small muted">Как только время освободится, бронь достанется вам, и мы сообщим. Если оно будет закреплено предоплатой, вы останетесь в очереди на случай отмены. Пока можно выбрать другое время.</p>
      <button class="btn" id="ok">Понятно</button>`, (el) => { q(el, "#ok").onclick = () => { closeSheet(); render(); }; });
  }
  if (r.booking === "free") {
    return sheet(`<h2>Время забронировано</h2>
      <p class="muted">${esc(pk.teacher)} · ${SUB_DAYS[pk.day_pair]} · ${hhmm(pk.hour)} · старт ${fmtD(r.subscription.starts_on)}.</p>
      <p>Бронь бесплатная: время держится за вами, пока на него не появится другой желающий. Тогда у вас будет 24 часа, чтобы закрепить его или отказаться.</p>
      <p><b>Закрепить время за собой: предоплата ${money(r.prepay_amount)}</b> (30% от ${money(r.total)}). Остаток вносится не позже чем за сутки до первого урока.</p>
      <button class="btn primary" id="pp">Закрепить предоплатой</button><button class="btn ghost" id="x">Позже</button>`, (el) => {
      q(el, "#pp").onclick = async () => {
        const d = await run(() => api("booking_prepay_start", { id: r.subscription.id })); if (!d) return;
        sheet(`<h2>Предоплата</h2><p class="muted">Переведите сумму и загрузите чек. После проверки время будет закреплено.</p>${payBlock({ ...d.payment, status: d.payment.status || "awaiting_receipt" })}<button class="btn ghost" id="x2">Позже</button>`, (e2) => {
          bindPay(e2, () => { closeSheet(); render(); }); q(e2, "#x2").onclick = () => { closeSheet(); render(); };
        });
      };
      q(el, "#x").onclick = () => { closeSheet(); render(); };
    });
  }
  const until = new Date(r.hold_until).toLocaleTimeString("ru-RU", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
  sheet(`<h2>Место за вами</h2>
    <p class="muted">${esc(pk.teacher)} · ${trial ? "пробный урок" : SUB_DAYS[pk.day_pair]} · ${hhmm(pk.hour)}. Время закреплено до ${until}: оплатите и загрузите чек, иначе бронь снимется.</p>
    ${payBlock({ ...r.payment, status: r.payment.status || "awaiting_receipt" })}
    <button class="btn ghost" id="x">Позже</button>`, (el) => {
    bindPay(el, () => { closeSheet(); render(); });
    q(el, "#x").onclick = () => { closeSheet(); render(); };
  });
}
