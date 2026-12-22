// ================= АДМИН: ПРЕДЛОЖЕНИЯ ДЛЯ РЕЗИДЕНТОВ, ЗАЯВКИ НА ИНДИВ, ТЕМЫ =================
// Загружается раньше app.js: на верхнем уровне только объявления.
const LEAD_KIND = { trial: "trial", waitlist: "subscription", course: "subscription", weekend_lesson: "indiv", rental: "rental" };
const botLink = (code) => `https://t.me/${S.settings.bot || "BOT"}?start=prop_${code}`;

function propCard(x) {
  const who = x.student ? esc(uname(x.student)) + ulink(x.student) : `@${esc(x.student_username || "?")} <span class="chip">ещё не открывал бота</span>`;
  const live = ["sent", "opened"].includes(x.status);
  return `<div class="card"><div class="row between"><b>${PROP_KIND[x.kind]}</b>${chip(x.status)}</div>
    <p>${who}</p>
    <p class="small muted">${x.teacher ? esc(x.teacher.display_name) + " · " : ""}${x.setup ? esc(x.setup.name) + " · " : ""}${fdt(x.slots[0].starts_at)} · <b>${money(x.amount)}</b></p>
    ${live ? `<p class="small muted">Время держится до ${ftime(x.hold_until)}${x.extended ? " (продлено)" : ""}${x.status === "opened" ? " · резидент открыл" : ""}</p>` : ""}
    <div class="row wrap" style="margin-top:8px">
      ${x.status === "draft" ? `<button class="btn sm primary" data-psend="${x.id}">Отправить</button><button class="btn sm" data-pedit="${x.id}">Изменить</button>` : ""}
      ${live ? `<button class="btn sm" data-plink="${x.id}">Ссылка</button>` : ""}
      ${["draft", "sent", "opened"].includes(x.status) ? `<button class="btn sm danger" data-pcx="${x.id}">${x.status === "draft" ? "Удалить" : "Отменить"}</button>` : ""}
    </div></div>`;
}
function reqRowHtml(r) {
  const nm = (u) => esc([u && u.first_name, u && u.last_name].filter(Boolean).join(" ") || (u && u.username ? "@" + u.username : "Резидент"));
  return `<div class="card"><div class="row between"><b>${esc(r.topic ? r.topic.name : "Любая тема")}</b>${chip(r.status)}</div>
    <p>${nm(r.student)}${ulink(r.student)} → ${esc(r.teacher ? r.teacher.display_name : "любой преподаватель")}</p>
    <p class="small muted">${(r.slots || []).map((s) => fdt(s)).join(" · ")}</p>
    <p class="small muted">Ждём преподавателей до ${ftime(r.expires_at)}</p>
    <button class="btn sm danger" data-rqx="${r.id}">Отменить заявку</button></div>`;
}
function bindOffers(box, props, reqs) {
  const find = (id) => props.find((x) => x.id === id);
  box.querySelectorAll("[data-psend]").forEach((b) => b.onclick = () => sendProposal(b.dataset.psend));
  box.querySelectorAll("[data-pedit]").forEach((b) => b.onclick = () => { const x = find(b.dataset.pedit); offerBuilder({ draft: x, student: x.student, kind: x.kind }); });
  box.querySelectorAll("[data-plink]").forEach((b) => b.onclick = () => { const x = find(b.dataset.plink); offerLinkSheet({ code: x.code, link: botLink(x.code), dm: !!x.student_id, username: x.student_username || (x.student && x.student.username), title: "Ссылка на предложение" }); });
  box.querySelectorAll("[data-pcx]").forEach((b) => b.onclick = async () => { await run(() => api("proposal_cancel", { id: b.dataset.pcx }), "Предложение снято"); renderAdmin(); });
  box.querySelectorAll("[data-rqx]").forEach((b) => b.onclick = async () => { await run(() => api("indiv_request_cancel", { id: b.dataset.rqx }), "Заявка отменена"); renderAdmin(); });
}
async function sendProposal(id, pr) {
  const r = await run(() => api("proposal_send", { id }));
  if (!r) return;
  offerLinkSheet({ ...r, link: r.link, title: "Предложение отправлено", pr });
  renderAdmin();
}
function offerLinkSheet({ code, link, dm, username, title, pr }) {
  const text = `Привет! Подготовили для тебя предложение UNDERFOUND со сметой и оплатой: ${link}`;
  sheet(`<h2>${title}</h2>
    ${pr ? `<div class="card">${kv((pr.lines || []).map((l) => [esc(l.t), money(l.a)]))}<div class="row between" style="margin-top:8px"><b>Итого</b><b>${money(pr.amount)}</b></div></div>` : ""}
    ${dm ? `<p>Резиденту ушло сообщение в бот с кнопкой «Открыть предложение».</p><p class="small muted">Если нужно, продублируйте ссылку сами:</p>`
      : `<p>Бот не может написать первым человеку, который его ещё не открывал. Отправьте ему ссылку сами — по ней он попадёт в бот и увидит смету.</p>`}
    <div class="card"><p class="small" style="word-break:break-all">${esc(link)}</p><p class="small muted">Код: ${esc(code)}</p></div>
    <button class="btn primary" id="cp">Скопировать сообщение со ссылкой</button>
    ${username ? `<a class="btn" href="#" data-open="https://t.me/${esc(username)}" style="display:block;text-align:center;text-decoration:none">Открыть чат с @${esc(username)}</a>` : ""}
    <button class="btn ghost" id="cl">Закрыть</button>`, (el) => {
    q(el, "#cl").onclick = closeSheet;
    q(el, "#cp").onclick = async () => { try { await navigator.clipboard.writeText(text); toast("Скопировано"); } catch (_) { sheet(`<p>Скопируйте текст:</p><textarea readonly onclick="this.select()">${esc(text)}</textarea>`); } };
  });
}

// ---------- конструктор предложения ----------
async function offerBuilder(pre = {}) {
  sheet(`<p class="muted">Загрузка…</p>`);
  const [teachers0, setups, extras, cfg] = await Promise.all([api("teachers_admin_list"), api("setups_list"), api("rental_extras_list").catch(() => []), api("settings_get")]);
  const base = baseTerms(cfg);
  const teachers = teachers0.filter((t) => t.active);
  const d = pre.draft || null, P = (d && d.params) || {};
  let student = pre.student || (d && d.student_username ? { id: null, username: d.student_username } : null);
  let hour = P.start_hour ?? null, rentHours = [];
  const kind0 = pre.kind || (d && d.kind) || "subscription";
  const indH = (S.settings.schedule.indiv_minutes ?? 110) / 60;
  const hrOpt = [1, 1.5, indH, 3].map((h) => `<option value="${h}" ${Math.abs(Number(P.hours ?? indH) - h) < 0.001 ? "selected" : ""}>${hrsTxt(h)}</option>`).join("");
  const pol = S.settings.policy || {};
  const hasRule = ["fee", "studio", "teacher_pct", "rental_price", "price"].some((k) => P[k] != null);
  sheet(`<h2>${d ? "Изменить предложение" : "Новая запись"}</h2>
    <p class="small muted"><b>Записать</b> — урок сразу попадает в расписание, резидент получает уведомление. <b>Отправить предложение</b> — резидент получает смету со ссылкой и оплачивает сам, время держится ${Math.round(((S.settings.proposal || {}).hold_minutes || 120) / 60 * 10) / 10} ч.</p>
    <label>Кому</label><div id="stu"></div>
    <label>Что предлагаем</label><select id="kind">${Object.entries(PROP_KIND).map(([k, v]) => `<option value="${k}" ${k === kind0 ? "selected" : ""}>${v}</option>`).join("")}</select>
    <div id="tBox"><label>Преподаватель</label><select id="t">${teachers.map((t) => `<option value="${t.user_id}" ${t.user_id === (P.teacher_id || (d && d.teacher_id)) ? "selected" : ""}>${esc(t.display_name)}${t.setup ? " · " + esc(t.setup.name) : ""}</option>`).join("")}</select></div>
    <div id="pairBox"><label>Дни</label><select id="pair"><option value="mon_wed" ${P.day_pair === "mon_wed" ? "selected" : ""}>Пн + Ср</option><option value="tue_thu" ${P.day_pair === "tue_thu" ? "selected" : ""}>Вт + Чт</option></select></div>
    <div id="suBox"><label>Сетап</label><select id="su">${setups.filter((x) => x.active !== false).map((x) => `<option value="${x.id}" ${x.id === P.setup_id ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select></div>
    <label class="check" id="wlBox"><input type="checkbox" id="wl"><span>Лист ожидания: нужное время занято, старт позже</span></label>
    <label id="dl">Дата</label><input type="date" id="date" value="${P.date || P.start_date || pre.date || localDate()}">
    <div id="hrBox"><label>Длительность</label><select id="hrs">${hrOpt}</select></div>
    <div id="nBox"><label>Сколько часов аренды</label><input id="n" type="number" min="${S.settings.schedule.min_rental_hours}" max="12" value="${P.hours || 2}"></div>
    <button class="btn" id="find">Найти свободное время</button><div id="slots"></div>
    <div id="exBox">${extras.length ? `<label>Доп. оборудование</label><div class="card" style="padding:6px 14px">${extras.map((x) => `<label class="check"><input type="checkbox" data-ex="${x.id}" ${(P.extras || []).includes(x.id) ? "checked" : ""}><span style="flex:1">${esc(x.name)}</span><b class="small">+${money(x.price)}${x.price_type === "per_hour" ? "/ч" : ""}</b></label>`).join("")}</div>` : ""}</div>
    <div id="xfBox"><label>Переносов (0 — нельзя)</label><input id="xm" type="number" min="0" max="10" value="${P.xfer_max ?? pol.indiv_xfer_max ?? 1}">
      <label>Штраф за перенос, %</label><input id="xp" type="number" min="0" max="100" value="${P.xfer_pct ?? pol.indiv_xfer_pct ?? 0}">
      <label>Новая дата не позже чем через, дн.</label><input id="xd" type="number" min="0" max="90" value="${P.xfer_days ?? pol.indiv_xfer_days ?? 14}"></div>
    <details id="rule" style="border:1px solid var(--line,#333);border-radius:12px;padding:10px 12px;margin:10px 0" ${hasRule ? "open" : ""}><summary><b>Разовое правило</b> <span class="small muted">— свои условия только для этой записи</span></summary>
      <div id="rIndiv"><p class="small muted">Стоимость урока = аренда студии + гонорар преподавателя.</p>
        <label>Аренда студии, ₸</label><input id="ruStudio" type="number" min="0" value="${P.studio ?? ""}">
        ${isOwner() ? `<label>Гонорар преподавателя, ₸</label><input id="ruFee" type="number" min="0" value="${P.fee ?? ""}">` : ""}
        <p class="small" id="ruSum"></p></div>
      <div id="rRent"><label>Стоимость аренды, ₸</label><input id="ruRent" type="number" min="0" value="${P.rental_price ?? ""}"><p class="small muted">Доп. оборудование добавится сверху.</p></div>
      <div id="rSub"><label>Стоимость абонемента, ₸</label><input id="ruPrice" type="number" min="0" value="${P.price ?? ""}">
        ${isOwner() ? `<label>Процент преподавателя, %</label><input id="ruPct" type="number" min="0" max="100" value="${P.teacher_pct ?? ""}">` : ""}
        <p class="small muted">Преподаватель, день и время выбраны выше.</p></div>
      <p class="small muted">Пустое поле — как обычно (серым показано, сколько получится).</p></details>
    <label>Скидка</label><select id="dby"><option value="">Нет, по цене</option><option value="school">От школы</option><option value="teacher">От преподавателя</option><option value="promo">Промо-ученик</option></select>
    <div id="dBox" style="display:none"><div class="grid2"><div><label>Скидка, %</label><input id="dpc" type="number" min="0" max="100" step="any"></div><div><label>К оплате, ₸</label><input id="amt" type="number" min="0" value=""></div></div>
      <p class="small muted" id="dHint"></p></div>
    <label>Сообщение резиденту (необязательно)</label><textarea id="note" maxlength="500" placeholder="Например: подобрали время под ваши пожелания">${esc((d && d.note) || "")}</textarea>
    <div class="row wrap" style="margin-top:14px"><button class="btn primary" id="enr" disabled>Записать</button><button class="btn" id="go" disabled>Отправить предложение</button></div>`, (el) => {
    const drawStu = () => {
      q(el, "#stu").innerHTML = student ? `<div class="row between card" style="margin:0"><span>${student.id ? esc(uname(student)) + (student.username ? " · @" + esc(student.username) : "") : "@" + esc(student.username)}</span><button class="btn sm ghost" id="chg">Сменить</button></div>`
        : `<input id="sq" placeholder="Имя, @username или телефон"><div id="sr"></div>`;
      if (student) { q(el, "#chg").onclick = () => { student = null; drawStu(); }; return; }
      let tmo; q(el, "#sq").oninput = () => { clearTimeout(tmo); tmo = setTimeout(async () => {
        const txt = val(el, "#sq").trim(), nick = txt.replace(/^@/, "");
        const r = txt ? await api("users_list", { q: nick }) : [];
        q(el, "#sr").innerHTML = r.slice(0, 8).map((u) => `<div class="list-item tap" data-u="${u.id}">${esc(uname(u))} ${u.username ? "@" + esc(u.username) : ""}${noTgChip(u)}</div>`).join("")
          + (/^[A-Za-z0-9_]{4,32}$/.test(nick) && !r.some((u) => (u.username || "").toLowerCase() === nick.toLowerCase()) ? `<div class="list-item tap" data-nick="${esc(nick)}">Использовать @${esc(nick)} (ещё не открывал бота)</div>` : "")
          + `<button class="btn sm ghost" id="mk">+ Нет в списке — завести без Telegram</button>`;
        q(el, "#sr").querySelectorAll("[data-u]").forEach((x) => x.onclick = () => { student = r.find((u) => u.id === x.dataset.u); drawStu(); });
        q(el, "#sr").querySelectorAll("[data-nick]").forEach((x) => x.onclick = () => { student = { id: null, username: x.dataset.nick }; drawStu(); });
        q(el, "#mk").onclick = () => {
          const isPhone = /^[+\d][\d\s()-]{5,}$/.test(txt);
          q(el, "#sr").innerHTML = `<div class="card" style="margin:8px 0 0"><p class="small muted">Карточка человека без бота. Telegram можно привязать позже: Команда → Доступы.</p>
            <label>Имя</label><input id="cfn" value="${isPhone ? "" : esc(txt)}"><label>Телефон</label><input id="cph" inputmode="tel" placeholder="+7 ..." value="${isPhone ? esc(txt) : ""}">
            <button class="btn sm primary" id="cgo">Создать и выбрать</button></div>`;
          q(el, "#cgo").onclick = async () => {
            if (!val(el, "#cfn").trim()) return toast("Укажите имя", true);
            const c = await run(() => api("user_card_create", { first_name: val(el, "#cfn"), phone: val(el, "#cph") }), "Карточка создана");
            if (c) { student = c.user; drawStu(); }
          };
        };
      }, 300); };
    };
    drawStu();
    const opt = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== "" && v != null));
    const setGo = (on) => { q(el, "#go").disabled = !on; q(el, "#enr").disabled = !on; };
    // серым показываем, сколько получится без правила (по условиям преподавателя и прайсу)
    const ruleHints = () => {
      const tt = teachers.find((x) => x.user_id === val(el, "#t")) || {}, studio = rentSum(2), fee = isOwner() ? (tt.private_fee ?? base.fee) : Math.max(0, (tt.private_price ?? 0) - studio), n = Number(val(el, "#n")) || 0;
      q(el, "#ruStudio").placeholder = studio; if (q(el, "#ruFee")) q(el, "#ruFee").placeholder = fee;
      q(el, "#ruRent").placeholder = rentSum(n); q(el, "#ruPrice").placeholder = tt.sub_price ?? base.sub; if (q(el, "#ruPct")) q(el, "#ruPct").placeholder = tt.pay_pct ?? base.pct;
      const sum = (Number(val(el, "#ruStudio")) || (val(el, "#ruStudio") === "0" ? 0 : studio)) + ((q(el, "#ruFee") && Number(val(el, "#ruFee"))) || (q(el, "#ruFee") && val(el, "#ruFee") === "0" ? 0 : fee));
      q(el, "#ruSum").innerHTML = `Стоимость урока: <b>${money(sum)}</b>`;
    };
    const numOr = (sel, def) => { const i = q(el, sel); return i && i.value !== "" && !isNaN(Number(i.value)) ? Number(i.value) : def; };
    // цена до скидки: как её посчитает сервер (прайс, условия преподавателя или разовое правило)
    const listPrice = () => {
      const k = val(el, "#kind"), tt = teachers.find((x) => x.user_id === val(el, "#t")) || {}, n = Number(val(el, "#n")) || 0;
      if (k === "subscription") return numOr("#ruPrice", tt.sub_price ?? base.sub);
      if (k === "trial") { const p = S.settings.prices; return Math.round((p.lesson ?? 0) * (p.trial_pct ?? 100) / 100); }
      if (k === "rental") return numOr("#ruRent", rentSum(n)) + extras.filter((x) => { const c = el.querySelector(`[data-ex="${x.id}"]`); return c && c.checked; }).reduce((a, x) => a + (x.price_type === "per_hour" ? x.price * n : x.price), 0);
      const studio = rentSum(2), fee = isOwner() ? (tt.private_fee ?? base.fee) : Math.max(0, (tt.private_price ?? 0) - studio);
      return q(el, "#ruStudio").value !== "" || (q(el, "#ruFee") && q(el, "#ruFee").value !== "") ? numOr("#ruStudio", studio) + numOr("#ruFee", fee) : (tt.private_price ?? studio + fee);
    };
    const discHints = (src) => {
      const by = val(el, "#dby"), k = val(el, "#kind"), list = listPrice();
      q(el, "#dBox").style.display = by ? "" : "none";
      if (!by) return;
      if (src === "pct" && val(el, "#dpc") !== "") q(el, "#amt").value = Math.max(0, Math.round(list * (1 - Math.min(100, Number(val(el, "#dpc")) || 0) / 100)));
      else if (val(el, "#amt") !== "") q(el, "#dpc").value = list > 0 ? Math.round((1 - Number(val(el, "#amt")) / list) * 1000) / 10 : 0;
      if (val(el, "#amt") === "") return void (q(el, "#dHint").textContent = `Цена без скидки: ${money(list)}. Укажите процент или сумму к оплате.`);
      const amount = Math.max(0, Number(val(el, "#amt")) || 0), disc = list - amount;
      if (disc <= 0) return void (q(el, "#dHint").textContent = `Сумма не ниже цены (${money(list)}): это не скидка. Чтобы поднять цену, используйте разовое правило.`);
      const who = { school: "Разницу оплачивает школа: преподаватель получает свою долю от полной цены.", teacher: "Вычитается из выплаты преподавателя после его согласия в боте. Пока согласия нет или он отказался, разницу оплачивает школа.", promo: "Промо-ученик: сначала уменьшается доход школы. Если его не хватает, школа доплачивает преподавателю из своих." }[by];
      let split = "";
      if (isOwner() && k !== "rental") {
        const tt = teachers.find((x) => x.user_id === val(el, "#t")) || {};
        const share = k === "indiv" ? numOr("#ruFee", tt.private_fee ?? base.fee) : k === "trial" ? list : Math.round(list * numOr("#ruPct", tt.pay_pct ?? base.pct) / 100);
        const tch = by === "teacher" ? Math.max(0, share - disc) : share, school = amount - tch;
        split = `<br><b>Ученик платит ${money(amount)}</b> · преподавателю ${money(tch)} · ${school >= 0 ? `школе ${money(school)}` : `доход школы 0, школа доплачивает преподавателю ${money(-school)}`}`;
      }
      q(el, "#dHint").innerHTML = `Цена ${money(list)}, скидка ${money(disc)}. ${who}${split}`;
    };
    q(el, "#dby").onchange = () => discHints(); q(el, "#dpc").oninput = () => discHints("pct"); q(el, "#amt").oninput = () => discHints("amt");
    ["#ruStudio", "#ruFee", "#ruRent", "#ruPrice", "#ruPct", "#t", "#n", "#kind"].forEach((s) => q(el, s) && q(el, s).addEventListener("input", () => discHints(val(el, "#dpc") !== "" ? "pct" : "amt")));
    el.querySelectorAll("[data-ex]").forEach((c) => c.addEventListener("change", () => discHints(val(el, "#dpc") !== "" ? "pct" : "amt")));
    ["#ruStudio", "#ruFee", "#ruRent", "#ruPrice", "#ruPct", "#t", "#n"].forEach((s) => q(el, s) && q(el, s).addEventListener("input", ruleHints));
    q(el, "#t").addEventListener("change", ruleHints);
    const sync = () => {
      const k = val(el, "#kind"), isR = k === "rental";
      q(el, "#tBox").style.display = isR ? "none" : ""; q(el, "#suBox").style.display = isR ? "" : "none";
      q(el, "#pairBox").style.display = k === "subscription" ? "" : "none"; q(el, "#wlBox").style.display = k === "subscription" ? "" : "none"; q(el, "#hrBox").style.display = k === "indiv" ? "" : "none";
      q(el, "#nBox").style.display = isR ? "" : "none"; q(el, "#exBox").style.display = isR ? "" : "none"; q(el, "#xfBox").style.display = k === "indiv" ? "" : "none";
      q(el, "#dl").textContent = k === "subscription" ? "Начать с" : "Дата";
      q(el, "#rule").style.display = k === "trial" ? "none" : "";
      q(el, "#rIndiv").style.display = k === "indiv" ? "" : "none"; q(el, "#rRent").style.display = isR ? "" : "none"; q(el, "#rSub").style.display = k === "subscription" ? "" : "none";
      ruleHints();
      const tOpt = q(el, '#dby option[value="teacher"]'), pOpt = q(el, '#dby option[value="promo"]');
      tOpt.hidden = tOpt.disabled = isR; pOpt.hidden = pOpt.disabled = isR;
      if (isR && ["teacher", "promo"].includes(val(el, "#dby"))) q(el, "#dby").value = "school";
      discHints(val(el, "#dpc") !== "" ? "pct" : "amt");
      hour = null; q(el, "#slots").innerHTML = ""; setGo(false);
      q(el, "#enr").style.display = d ? "none" : "";
    };
    q(el, "#kind").onchange = sync; sync();
    hour = d ? (P.start_hour ?? null) : (pre.hour ?? null);
    if (pre.amount === 0) { q(el, "#dby").value = "school"; q(el, "#amt").value = "0"; }
    else if (d && P.discount_by) { q(el, "#dby").value = P.discount_by; q(el, "#amt").value = d.amount; }
    discHints("amt");
    // сумма к оплате и вид скидки для отправки; null — скидка выбрана, но не заполнена
    const discOut = () => { const by = val(el, "#dby"); if (!by) return { amount: "", discount_by: undefined }; if (val(el, "#amt") === "") { toast("Укажите скидку: процент или сумму к оплате", true); return null; } return { amount: val(el, "#amt"), discount_by: by }; };
    ["#t", "#pair", "#su", "#date", "#hrs", "#n"].forEach((s) => { const i = q(el, s); if (i) i.addEventListener("change", () => { hour = null; q(el, "#slots").innerHTML = ""; setGo(false); }); });
    const pick = (b) => { q(el, "#slots").querySelectorAll(".slot").forEach((x) => x.classList.remove("on")); b.classList.add("on"); hour = Number(b.dataset.h); setGo(true); haptic(); };
    q(el, "#find").onclick = async () => {
      const k = val(el, "#kind"), date = val(el, "#date");
      if (!date) return toast("Укажите дату", true);
      if (["indiv", "rental"].includes(k) && !S.settings.schedule.rental_days.includes(wd(date))) return toast("Индивы и аренда — только Пт–Вс", true);
      if (k === "rental") {
        const n = Number(val(el, "#n")), r = await run(() => api("rental_slots", { date, setup_id: val(el, "#su") }));
        const free = new Map(r.hours.map((h) => [h.hour, h.free]));
        rentHours = r.hours.map((h) => h.hour).filter((h) => n >= r.min_hours && Array.from({ length: n }, (_, i) => free.get(h + i)).every(Boolean));
        q(el, "#slots").innerHTML = rentHours.length ? `<div class="slots">${rentHours.map((h) => `<button class="slot" data-h="${h}">${hhmm(h)}</button>`).join("")}</div>` : `<p class="muted">В этот день нет свободных ${n} ч подряд.</p>`;
      } else {
        const r = await run(() => api("free_slots", { teacher_id: val(el, "#t"), kind: k === "indiv" ? "weekend" : k, day_pair: val(el, "#pair"), start_date: date, date, hours: val(el, "#hrs") }));
        q(el, "#slots").innerHTML = (k === "subscription" && r.slots[0] ? `<p class="small muted">Даты: ${r.slots[0].dates.map((x) => fdate(x).slice(0, 5)).join(", ")}</p>` : "")
          + `<div class="slots">${r.slots.map((s) => `<button class="slot ${s.ok ? "" : "off"}" data-h="${s.hour}" ${s.ok ? "" : "disabled"} title="${(s.conflicts || []).join(", ")}">${hhmm(s.hour)}</button>`).join("")}</div>`;
      }
      q(el, "#slots").querySelectorAll("[data-h]").forEach((b) => { b.onclick = () => pick(b); if (hour != null && Number(b.dataset.h) === hour) pick(b); });
    };
    if (d || (pre.date && pre.hour != null)) q(el, "#find").click();
    q(el, "#go").onclick = async () => {
      if (!student) return toast("Выберите резидента или введите его @ник", true);
      const k = val(el, "#kind"), date = val(el, "#date");
      const dsc = discOut(); if (!dsc) return;
      const params0 = k === "rental" ? { date, start_hour: hour, hours: Number(val(el, "#n")), setup_id: val(el, "#su"), extras: [...el.querySelectorAll("[data-ex]")].filter((c) => c.checked).map((c) => c.dataset.ex), ...opt({ rental_price: val(el, "#ruRent") }) }
        : k === "subscription" ? { teacher_id: val(el, "#t"), day_pair: val(el, "#pair"), start_date: date, start_hour: hour, ...opt({ price: val(el, "#ruPrice"), teacher_pct: val(el, "#ruPct") }) }
        : k === "trial" ? { teacher_id: val(el, "#t"), date, start_hour: hour }
        : { teacher_id: val(el, "#t"), date, start_hour: hour, hours: Number(val(el, "#hrs")), xfer_max: val(el, "#xm"), xfer_pct: val(el, "#xp"), xfer_days: val(el, "#xd"), ...opt({ fee: val(el, "#ruFee"), studio: val(el, "#ruStudio") }) };
      const params = { ...params0, ...opt({ discount_by: dsc.discount_by }) };
      const body = { id: d ? d.id : undefined, kind: k, params, amount: dsc.amount, note: val(el, "#note"), lead_id: pre.lead_id || (d && d.lead_id) || undefined };
      if (student.id) body.student_id = student.id; else body.username = student.username;
      const pr = await run(() => api("proposal_create", body));
      if (pr) await sendProposal(pr.id, pr);
    };
    q(el, "#enr").onclick = async () => {
      if (!student) return toast("Выберите резидента", true);
      if (!student.id) return toast("Записать можно только того, кто уже открывал бота или заведён карточкой. Отправьте ему предложение", true);
      const k = val(el, "#kind"), date = val(el, "#date");
      const dsc = discOut(); if (!dsc) return;
      const base = { student_id: student.id, teacher_id: val(el, "#t"), start_hour: hour, amount: dsc.amount, lead_id: pre.lead_id, ...opt({ discount_by: dsc.discount_by }) };
      if (k === "rental") await run(() => api("rental_create", { student_id: student.id, lead_id: pre.lead_id, date, start_hour: hour, hours: Number(val(el, "#n")), setup_id: val(el, "#su"), amount: dsc.amount, ...opt({ rental_price: val(el, "#ruRent") }), extras: [...el.querySelectorAll("[data-ex]")].filter((c) => c.checked).map((c) => c.dataset.ex) }), "Студия забронирована, резиденту отправлено уведомление");
      else if (k === "indiv")
        await run(() => api("weekend_lesson_create", { ...base, date, hours: val(el, "#hrs"), xfer_max: val(el, "#xm"), xfer_pct: val(el, "#xp"), xfer_days: val(el, "#xd"), ...opt({ fee: val(el, "#ruFee"), studio: val(el, "#ruStudio") }) }), "Записано");
      else await run(() => api("subscription_create", { ...base, kind: k, day_pair: val(el, "#pair"), start_date: date, date, waitlist: k === "subscription" && q(el, "#wl").checked, ...(k === "subscription" ? opt({ teacher_pct: val(el, "#ruPct"), price: val(el, "#ruPrice") }) : {}) }), "Записано, резиденту отправлено уведомление");
      closeSheet(); renderAdmin();
    };
  });
}
// ---------- темы индивов (настройки) ----------
async function topicsSettings(box) {
  const cat = { topics: [], ...(await api("indiv_catalog", { all: true }).catch(() => ({}))) };
  const card = document.createElement("div");
  card.className = "card"; card.id = "tps";
  card.innerHTML = `<h3>Темы индивов</h3><p class="small muted">Преподаватели отмечают, какие темы ведут, и заявки приходят только им. «Любая тема» есть всегда.</p>
    ${cat.topics.map((t) => `<div class="row between list-item"><span>${esc(t.name)}${t.active ? "" : ' <span class="chip">скрыта</span>'}</span><button class="btn sm ghost" data-ta="${t.id}" data-on="${t.active ? 1 : 0}">${t.active ? "Скрыть" : "Показать"}</button></div>`).join("")}
    <div class="row" style="margin-top:8px"><input id="tn" maxlength="40" placeholder="Новая тема, например «Сведение»"><button class="btn sm primary" id="tadd">Добавить</button></div>`;
  box.appendChild(card);
  card.querySelectorAll("[data-ta]").forEach((b) => b.onclick = async () => { await run(() => api("topic_upsert", { id: b.dataset.ta, name: cat.topics.find((t) => t.id === b.dataset.ta).name, active: b.dataset.on !== "1" })); renderAdmin(); });
  q(card, "#tadd").onclick = async () => { const n = val(card, "#tn").trim(); if (!n) return; await run(() => api("topic_upsert", { name: n }), "Тема добавлена"); renderAdmin(); };
}
