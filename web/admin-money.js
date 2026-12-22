// ================= ЗАТРАТЫ · ИТОГИ · НАСТРОЙКИ (деньги — только фаундер, кроме цен) =================
const MON = ["Янв", "Фев", "Мар", "Апр", "Май", "Июн", "Июл", "Авг", "Сен", "Окт", "Ноя", "Дек"];
const ymLabel = (ym) => { const [y, m] = ym.split("-").map(Number); return `${MON[m - 1]} ${y}`; };
const barRow = (label, val, max, extra = "", color = "") => `<div class="list-item"><div class="row between"><span>${label}</span><b>${money(val)}</b></div><div class="bar"><i style="width:${max > 0 ? Math.max(2, Math.min(100, Math.round(val / max * 100))) : 0}%;${color ? `background:${color}` : ""}"></i></div>${extra}</div>`;
function monthBar(key, step = 1) {
  const ym = S.sub[key] ||= localDate().slice(0, 7);
  return `<div class="row between"><button class="btn sm ghost" id="pm">←</button><b>${monthName(ym)}</b><button class="btn sm ghost" id="nm">→</button></div>`;
}
function bindMonthBar(box, key) {
  q(box, "#pm").onclick = () => { S.sub[key] = monthShift(S.sub[key], -1); renderAdmin(); };
  q(box, "#nm").onclick = () => { S.sub[key] = monthShift(S.sub[key], 1); renderAdmin(); };
}

// ---------- ЗАТРАТЫ ----------
async function aCosts(box, sid) {
  if (sid === "payroll") return costsPayroll(box);
  if (sid === "admpay") return costsAdminPay(box);
  if (sid === "mypay") return costsMyPay(box);
  if (sid === "adv") return costsAdvances(box);
  if (sid === "rent") return costsRent(box);
  return costsExpenses(box, sid);
}
const PAY_KIND = { course: "курс", trial: "пробный", indiv: "индив" };
const FREQ_LBL = { monthly: "раз в месяц", twice: "2 раза в месяц" };
async function costsPayroll(box) {
  const ym = (S.sub.cm ||= localDate().slice(0, 7));
  const d = await api("payout_overview", { month: ym });
  const noPct = d.teachers.filter((t) => t.lessons > 0 && t.items.some((i) => !i.pay));
  const net = (t, per) => { const take = Math.min(t.advances_left, per.accrued); return { take, rb: t.reimb.sum, pay: per.accrued - take + t.reimb.sum }; };
  box.innerHTML = monthBar("cm") + `<div class="stat" style="margin-top:10px"><span class="muted small">Начислено преподавателям за месяц</span><b>${money(d.total)}</b></div>
    <p class="small muted">Начисление — по проведённым урокам: за урок абонемента процент преподавателя (оплата ÷ 8), за пробный — вся оплата ученика, за частный урок — гонорар. Курсы и частные уроки копятся и выплачиваются вместе по графику преподавателя. Доплата за перенос в зарплату не входит.</p>
    ${noPct.length ? `<div class="card" style="border-color:#4d3a1a"><p>У ${noPct.map((t) => esc(t.name)).join(", ")} есть уроки без начисления: нулевое начисление (нет оплаты или процент 0).</p><button class="btn sm primary" id="toTeam">Задать в «Команда → Преподаватели»</button></div>` : ""}
    ${d.teachers.map((t) => `<details class="card" data-k="pr-${t.user_id}" ${isOpen("pr-" + t.user_id) ? "open" : ""}><summary>${esc(t.name)} · ${FREQ_LBL[t.freq]} · ${t.lessons} ур. · <b>${money(t.total)}</b></summary>
      ${t.periods.map((per) => { const n = net(t, per); return `<div class="list-item"><div class="row between"><span>${fdate(per.from)} – ${fdate(per.to)} · ${per.lessons} ур.</span><b>${money(per.accrued)}</b></div>
        ${per.paid ? `<p class="small"><span class="chip ok">Выплачено ${money(per.paid.paid)}</span> <span class="muted">${fdate(String(per.paid.paid_at).slice(0, 10))}${per.paid.advances ? ` · аванс −${money(per.paid.advances)}` : ""}${per.paid.reimbursed ? ` · траты +${money(per.paid.reimbursed)}` : ""}</span></p>`
          : !per.ended ? `<p class="small muted">Период ещё идёт — выплата после ${fdate(per.to)}.</p>`
          : per.accrued > 0 || t.reimb.sum ? `<p class="small muted">${n.take ? `аванс −${money(n.take)} · ` : ""}${n.rb ? `траты из личных +${money(n.rb)} · ` : ""}к выплате <b>${money(n.pay)}</b></p><button class="btn sm primary" data-pay="${t.user_id}|${per.from}|${per.to}">Выплатить</button>` : `<p class="small muted">Начислений нет.</p>`}</div>`; }).join("")}
      ${t.advances_left ? `<p class="small">Невычтенный аванс: <b>${money(t.advances_left)}</b> — вычтется из ближайшей выплаты.</p>` : ""}
      ${t.reimb.sum ? `<p class="small">Заплатил(а) из личных: <b>${money(t.reimb.sum)}</b> — добавится к ближайшей выплате (${t.reimb.items.map((x) => esc(x.title || "расход")).join(", ")}).</p>` : ""}
      <details class="card" data-k="pri-${t.user_id}" ${isOpen("pri-" + t.user_id) ? "open" : ""}><summary>Уроки месяца</summary>
      ${t.items.map((i) => `<div class="list-item"><div class="row between"><span>${fdt(i.at)} · ${esc(i.student)}</span><b>${money(i.pay)}</b></div><p class="small muted">${PAY_KIND[i.kind] || i.kind}, база ${money(i.base)}${i.disc ? " · " + ({ school: "скидка от школы", teacher: "скидка за счёт преподавателя", promo: "промо-ученик" }[i.disc] || "скидка") : ""}${i.topup ? ` · школа доплачивает ${money(i.topup)}` : ""}</p></div>`).join("") || `<p class="small muted">Проведённых уроков нет.</p>`}</details></details>`).join("") || empty("Преподавателей нет.")}`;
  bindMonthBar(box, "cm"); bindOpen(box);
  const tt = q(box, "#toTeam"); if (tt) tt.onclick = () => adminGo("team", "teachers");
  box.querySelectorAll("[data-pay]").forEach((b) => b.onclick = () => {
    const [tid, from, to] = b.dataset.pay.split("|"), t = d.teachers.find((x) => x.user_id === tid), per = t.periods.find((x) => x.from === from), n = net(t, per);
    sheet(`<h2>Выплата: ${esc(t.name)}</h2><p class="muted small">${fdate(from)} – ${fdate(to)}</p>
      <div class="list-item row between"><span>Начислено по урокам</span><b>${money(per.accrued)}</b></div>
      ${n.take ? `<div class="list-item row between"><span>Вычитается аванс</span><b>−${money(n.take)}</b></div>` : ""}
      ${n.rb ? `<div class="list-item row between"><span>Траты из личных</span><b>+${money(n.rb)}</b></div>` : ""}
      <div class="stat" style="margin-top:8px"><span class="muted small">К выплате</span><b>${money(n.pay)}</b></div>
      <p class="small muted">Приложение только фиксирует выплату и уведомляет преподавателя — деньги переводите сами. Отменить отметку нельзя.</p>
      <label>Заметка (необязательно)</label><input id="n"><button class="btn primary" id="go">Выплатил — записать</button>`, (el) => {
      q(el, "#go").onclick = async () => { await run(() => api("payout_do", { teacher_id: tid, from, to, note: val(el, "#n") }), "Выплата записана"); closeSheet(); renderAdmin(); };
    });
  });
}

// авансы сотрудникам (преподавателям, админам, фаундерам): вводит администратор или фаундер
async function costsAdvances(box) {
  const d = await api("advance_list", {});
  const open = d.teachers.filter((t) => t.left > 0);
  box.innerHTML = `<p class="small muted">Если сотрудник (преподаватель, админ или фаундер) просит деньги заранее, запишите аванс. Он сам вычтется из ближайшей выплаты зарплаты. У фаундера выплаты нет, его аванс просто остаётся в учёте.</p>
    <button class="btn primary" id="add">+ Записать аванс</button>
    ${open.length ? `<div class="card"><b>Ещё не вычтено</b>${open.map((t) => `<div class="list-item row between"><span>${esc(t.name)}</span><b>${money(t.left)}</b></div>`).join("")}</div>` : ""}
    <h3 style="margin-top:14px">История</h3>
    ${d.rows.map((x) => `<div class="card"><div class="row between"><b>${esc(x.teacher)}</b><b>${money(x.amount)}</b></div>
      <p class="small muted">${fdate(String(x.created_at).slice(0, 10))}${x.author ? " · внёс: " + esc(x.author) : ""}${x.comment ? " · " + esc(x.comment) : ""}</p>
      <p class="small">${x.left_amount === 0 ? `<span class="chip ok">Вычтен из выплаты</span>` : x.left_amount === x.amount ? `<span class="chip">Ждёт вычета</span>` : `<span class="chip">Вычтено частично, осталось ${money(x.left_amount)}</span>`}</p>
      ${isOwner() && x.left_amount === x.amount ? `<button class="btn sm danger" data-del="${x.id}">Удалить</button>` : ""}</div>`).join("") || empty("Авансов пока нет.")}`;
  q(box, "#add").onclick = () => sheet(`<h2>Аванс сотруднику</h2>
    <label>Кому</label><select id="tt">${d.teachers.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join("")}</select>
    <label>Сумма, ₸</label><input id="am" type="number" min="1">
    <label>Комментарий</label><input id="cm" placeholder="Например: просил к 10-му числу">
    <button class="btn primary" id="go">Записать</button>`, (el) => {
    q(el, "#go").onclick = async () => {
      await run(() => api("advance_add", { user_id: val(el, "#tt"), amount: val(el, "#am"), comment: val(el, "#cm") }), "Аванс записан");
      closeSheet(); renderAdmin();
    };
  });
  box.querySelectorAll("[data-del]").forEach((b) => b.onclick = async () => {
    if (b.dataset.sure !== "1") { b.dataset.sure = "1"; b.textContent = "Точно удалить?"; return; }
    await run(() => api("advance_delete", { id: b.dataset.del }), "Удалено"); renderAdmin();
  });
}

// аренда помещения
const rentFor = (fin, n) => { for (const r of fin.rent || []) { const ok = r.from <= r.to ? n >= r.from && n <= r.to : n >= r.from || n <= r.to; if (ok) return Number(r.amount) || 0; } return 0; };
async function costsRent(box) {
  const st = await api("settings_get");
  const fin = st.finance || { rent_from: localDate().slice(0, 7), rent: [] };
  const rows = (fin.rent || []).map((r) => ({ ...r }));
  const monthOpts = (sel) => MON.map((m, i) => `<option value="${i + 1}" ${sel === i + 1 ? "selected" : ""}>${m}</option>`).join("");
  const draw = () => {
    const now = localDate().slice(0, 7); let ym = fin.rent_from > now ? fin.rent_from : now;
    const list = []; for (let i = 0; i < 12; i++) { list.push([ym, rentFor({ rent: rows }, Number(ym.slice(5)))]); ym = monthShift(ym, 1); }
    box.innerHTML = `<div class="card"><h3>График аренды помещения</h3>
      <label>Считать с месяца</label><input type="month" id="rf" value="${esc(fin.rent_from)}">
      <p class="small muted">До этого месяца аренда в итоги не попадает. Первый месяц считается пропорционально дням.</p>
      <div id="rr">${rows.map((r, i) => `<div class="card" style="background:var(--card2)" data-i="${i}"><div class="grid2"><div><label>С месяца</label><select data-f="from">${monthOpts(r.from)}</select></div><div><label>По месяц (включительно)</label><select data-f="to">${monthOpts(r.to)}</select></div></div>
        <label>Сумма в месяц, ₸</label><input data-f="amount" type="number" value="${r.amount}"><button class="btn sm danger" data-del="${i}" style="margin-top:8px">Убрать</button></div>`).join("")}</div>
      <button class="btn sm" id="addR">+ Добавить период</button>
      <button class="btn primary" id="sv">Сохранить</button></div>
      <h3 style="margin-top:16px">Ближайшие 12 месяцев</h3><div class="card">${list.map(([m, a]) => `<div class="list-item row between"><span>${ymLabel(m)}</span><b>${a ? money(a) : "—"}</b></div>`).join("")}
      <div class="list-item row between"><span>Итого за 12 месяцев</span><b>${money(list.reduce((s, x) => s + x[1], 0))}</b></div></div>`;
    const sync = () => { fin.rent_from = val(box, "#rf") || fin.rent_from; box.querySelectorAll("[data-i]").forEach((c) => { const r = rows[Number(c.dataset.i)]; c.querySelectorAll("[data-f]").forEach((i) => r[i.dataset.f] = Number(i.value)); }); };
    box.querySelectorAll("[data-i] [data-f], #rf").forEach((i) => i.onchange = () => { sync(); draw(); });
    box.querySelectorAll("[data-del]").forEach((b) => b.onclick = () => { sync(); rows.splice(Number(b.dataset.del), 1); draw(); });
    q(box, "#addR").onclick = () => { sync(); rows.push({ from: 1, to: 12, amount: 0 }); draw(); };
    q(box, "#sv").onclick = async () => { sync(); await run(() => api("settings_set", { key: "finance", value: { rent_from: fin.rent_from, rent: rows } }), "График аренды сохранён"); renderAdmin(); };
  };
  draw();
}

// ком. услуги / оперативные / оборудование / мерч
const EXP = {
  util: { cats: ["utilities"], title: "Ком. услуги", ph: "Электричество, вода, интернет…", hint: "Вносятся вручную раз в месяц." },
  oper: { cats: ["operating"], title: "Оперативные затраты", ph: "Расходники, уборка, реклама…", hint: "Каждая затрата вносится отдельной строкой и сразу попадает в итоги." },
  equip: { cats: ["equipment_rent", "equipment_sale"], title: "Покупка оборудования", ph: "Контроллер, наушники…", hint: "Отметьте, для чего куплено: для аренды/уроков или на продажу." },
  merch: { cats: ["merch"], title: "Изготовление мерча", ph: "Футболки, стикеры…", hint: "Затраты на производство мерча для продажи." },
};
const EQ_TAG = { equipment_rent: "для аренды", equipment_sale: "для продажи" };
async function costsExpenses(box, sid) {
  const cfg = EXP[sid], ym = (S.sub.cm ||= localDate().slice(0, 7)), [from, to] = monthRange(ym);
  const [list, payers] = await Promise.all([api("expenses_list", { categories: cfg.cats, from, to }), api("expense_payers")]);
  const total = list.reduce((s, x) => s + x.amount, 0);
  const missing = sid === "util" && !list.length && ym <= localDate().slice(0, 7);
  const owner = isOwner();
  box.innerHTML = monthBar("cm") + `<div class="stat" style="margin-top:10px"><span class="muted small">${cfg.title} за месяц</span><b>${money(total)}</b></div>
    <p class="small muted">${cfg.hint} Запись хранит, кто её внёс; чек прикладывайте, если он есть. Подписки и хостинг вносите в день списания.</p>
    ${missing ? `<div class="card" style="border-color:#4d3a1a"><p>За ${monthName(ym)} коммунальные услуги ещё не внесены.</p></div>` : ""}
    <button class="btn primary" id="add">+ Добавить</button>
    ${list.map((x) => `<div class="card ${owner && !x.batch_id ? "tap" : ""}" data-e="${x.id}"><div class="row between"><b>${esc(x.title || cfg.title)}</b><b>${money(x.amount)}</b></div>
      <p class="small muted">${fdate(x.spent_on)}${EQ_TAG[x.category] ? ` · <span class="chip acc">${EQ_TAG[x.category]}</span>` : ""}${x.note ? " · " + esc(x.note) : ""}${x.author ? " · внёс: " + esc(x.author) : ""}${x.batch_id ? ` · <span class="chip acc">из партии мерча</span>` : ""}</p>
      ${x.payer ? `<p class="small"><span class="chip acc">из личных: ${esc(x.payer)}</span> ${x.reimbursed_at ? `<span class="chip ok">возвращено</span>` : `<span class="muted">ждёт возврата</span>`}</p>` : ""}
      <div class="row wrap">${x.has_receipt ? `<button class="btn sm" data-erc="${x.id}">Чек</button>` : ""}
      ${owner && x.payer && !x.reimbursed_at ? `<button class="btn sm primary" data-rb="${x.id}">Деньги возвращены</button>` : ""}</div></div>`).join("") || (missing ? "" : empty("Записей за этот месяц нет."))}`;
  bindMonthBar(box, "cm");
  const form = (x) => {
    const today = localDate(), defDate = ym === today.slice(0, 7) ? today : from;
    let askDel = false, rc = null;
    sheet(`<h2>${x ? "Изменить" : "Новая"} запись</h2><p class="muted small">${cfg.title}</p>
      <label>Название</label><input id="t" value="${esc(x ? x.title || "" : "")}" placeholder="${cfg.ph}">
      <label>Сумма, ₸</label><input id="a" type="number" min="1" value="${x ? x.amount : ""}">
      <label>Дата</label><input id="d" type="date" value="${x ? x.spent_on : defDate}">
      ${sid === "equip" ? `<label>Для чего</label><select id="c"><option value="equipment_rent">Для аренды и уроков</option><option value="equipment_sale">На продажу</option></select>` : ""}
      <label>Кто заплатил</label><select id="pb" ${x && x.reimbursed_at ? "disabled" : ""}><option value="">Школа (из общих денег)</option>${payers.map((u) => `<option value="${u.id}">Из личных: ${esc(u.name)}</option>`).join("")}</select>
      <p class="small muted">Если заплатили из своих — выберите человека: сумма учтётся при расчёте выплат и долей.</p>
      <label>Заметка (необязательно)</label><input id="n" value="${esc(x ? x.note || "" : "")}">
      <label>Чек</label><div class="row wrap"><button class="btn sm" id="rcb">Прикрепить чек</button>${x && x.has_receipt ? `<button class="btn sm ghost" id="rco">Открыть текущий</button>` : ""}<span class="small muted" id="rcn"></span></div>
      <button class="btn primary" id="go">Сохранить</button>${x && owner ? `<button class="btn danger" id="del">Удалить</button>` : ""}`, (el) => {
      if (x && sid === "equip") q(el, "#c").value = x.category;
      if (x && x.payer) { const o = payers.find((u) => u.name === x.payer); if (o) q(el, "#pb").value = o.id; }
      q(el, "#rcb").onclick = async () => { const f = await pickFile(); if (f) { rc = f; q(el, "#rcn").textContent = "Файл выбран"; } };
      const ro = q(el, "#rco"); if (ro) ro.onclick = async () => { const r = await run(() => api("expense_receipt_url", { id: x.id })); if (r) openUrl(r.url); };
      q(el, "#go").onclick = async () => {
        const r = await run(() => api("expense_upsert", { id: x && x.id, category: sid === "equip" ? val(el, "#c") : cfg.cats[0], amount: val(el, "#a"), spent_on: val(el, "#d"), title: val(el, "#t"), note: val(el, "#n"), paid_by: val(el, "#pb") }));
        if (!r) return;
        if (rc) await run(() => api("expense_receipt_set", { id: r.id, file: rc.data, mime: rc.mime }));
        toast("Сохранено"); closeSheet(); renderAdmin();
      };
      if (x && owner) q(el, "#del").onclick = async () => {
        if (!askDel) { askDel = true; q(el, "#del").textContent = "Точно удалить?"; return; }
        await run(() => api("expense_delete", { id: x.id }), "Удалено"); closeSheet(); renderAdmin();
      };
    });
  };
  q(box, "#add").onclick = () => form(null);
  box.querySelectorAll("[data-e]").forEach((c) => c.onclick = (ev) => { const ex = list.find((x) => x.id === c.dataset.e); if (owner && !(ex && ex.batch_id) && !ev.target.closest("button")) form(list.find((x) => x.id === c.dataset.e)); });
  box.querySelectorAll("[data-erc]").forEach((b) => b.onclick = async () => { const r = await run(() => api("expense_receipt_url", { id: b.dataset.erc })); if (r) openUrl(r.url); });
  box.querySelectorAll("[data-rb]").forEach((b) => b.onclick = async () => { await run(() => api("expense_reimburse", { id: b.dataset.rb }), "Отмечено"); renderAdmin(); });
}

// ---------- ИТОГИ ----------
const weekStart = (d) => { const wd = new Date(d + "T00:00:00Z").getUTCDay(); return addDays(d, -((wd + 6) % 7)); };
function reportRange() {
  const rp = (S.sub.rp ||= { mode: "month", ym: localDate().slice(0, 7), from: "", to: "" });
  if (rp.mode === "week") { rp.wk ||= weekStart(localDate()); return [rp.wk, addDays(rp.wk, 6)]; }
  if (rp.mode === "month") return monthRange(rp.ym);
  if (rp.mode === "3m") return [monthRange(monthShift(rp.ym, -2))[0], monthRange(rp.ym)[1]];
  if (rp.mode === "year") { const y = rp.ym.slice(0, 4); return [`${y}-01-01`, `${y}-12-31`]; }
  return [rp.from || monthRange(rp.ym)[0], rp.to || localDate()];
}
function reportLabel() {
  const rp = S.sub.rp;
  if (rp.mode === "week") return `${fdate(rp.wk).slice(0, 5)} – ${fdate(addDays(rp.wk, 6)).slice(0, 5)}`;
  if (rp.mode === "month") return monthName(rp.ym);
  if (rp.mode === "3m") return `${ymLabel(monthShift(rp.ym, -2))} – ${ymLabel(rp.ym)}`;
  if (rp.mode === "year") return `${rp.ym.slice(0, 4)} год`;
  return "";
}
const INC = [["course", "Обучение: абонементы и пробные"], ["indiv", "Индивы"], ["fees", "Доплаты за переносы"], ["rent", "Аренда зала"], ["cert", "Сертификаты"], ["shop", "Оборудование и мерч"]];
const EXPL = [["payroll", "Зарплаты преподавателей"], ["rent", "Аренда помещения"], ["utilities", "Ком. услуги"], ["operating", "Оперативные затраты"], ["equipment_rent", "Оборудование для аренды и уроков"], ["equipment_sale", "Оборудование на продажу"], ["merch", "Изготовление мерча"]];
const monthsTable = (months, cols) => months.length > 1 ? `<details class="card" data-k="rp-m" ${isOpen("rp-m", true) ? "open" : ""}><summary>По месяцам</summary>${months.map((m) => `<div class="list-item"><div class="row between"><b>${ymLabel(m.month)}</b>${cols(m)}</div></div>`).join("")}</details>` : "";
async function aReport(box, sid) {
  const rp = (S.sub.rp ||= { mode: "month", ym: localDate().slice(0, 7), from: "", to: "" });
  const [from, to] = reportRange();
  const [d, pv] = await Promise.all([api("finance_report", { from, to }), rp.mode === "week" ? api("finance_report", { from: addDays(from, -7), to: addDays(from, -1) }) : null]);
  const modes = [["week", "Неделя"], ["month", "Месяц"], ["3m", "3 месяца"], ["year", "Год"], ["custom", "Свой период"]];
  const step = rp.mode === "month" ? 1 : rp.mode === "3m" ? 3 : 12;
  let body = "";
  if (sid === "income") {
    const max = Math.max(...INC.map(([k]) => d.income.by[k] || 0), 1);
    body = `<div class="stat"><span class="muted small">Доход (чистый)</span><b>${money(d.income.net)}</b></div>
      <div class="grid2" style="margin-top:10px"><div class="stat"><span class="muted small">Получено</span><b>${money(d.income.gross)}</b></div><div class="stat"><span class="muted small">Возвраты клиентам</span><b>−${money(d.income.refunds)}</b></div></div>
      <h3 style="margin-top:16px">Откуда доход</h3><div class="card">${INC.map(([k, l]) => barRow(l, d.income.by[k] || 0, max)).join("")}</div>
      ${monthsTable(d.months, (m) => `<b>${money(m.income)}</b>`)}
      <p class="small muted">Доход считается по дате подтверждения оплаты; возвраты вычитаются по дате отправки.</p>`;
  } else if (sid === "expense") {
    const e = d.expense, max = Math.max(...EXPL.map(([k]) => e[k] || 0), 1);
    body = `<div class="stat"><span class="muted small">Расход</span><b>${money(e.total)}</b></div>
      <h3 style="margin-top:16px">На что ушло</h3><div class="card">${EXPL.map(([k, l]) => barRow(l, e[k] || 0, max, e.total > 0 && e[k] ? `<p class="small muted" style="margin:2px 0 0">${Math.round(e[k] / e.total * 100)}% расходов</p>` : "")).join("")}</div>
      ${d.payroll.length ? `<details class="card" data-k="rp-p" ${isOpen("rp-p") ? "open" : ""}><summary>Зарплаты по преподавателям</summary>${d.payroll_topup ? `<p class="small muted">В том числе школа доплатила из своих по скидкам и промо: <b>${money(d.payroll_topup)}</b></p>` : ""}${d.payroll.map((t) => `<div class="list-item"><div class="row between"><span>${esc(t.name)} · ${t.pay_pct}% · ${t.lessons} ур.</span><b>${money(t.payout)}</b></div></div>`).join("")}</details>` : ""}
      ${d.rent.length ? `<details class="card" data-k="rp-r" ${isOpen("rp-r") ? "open" : ""}><summary>Аренда по месяцам</summary>${d.rent.map((r) => `<div class="list-item row between"><span>${ymLabel(r.month)}</span><b>${money(r.amount)}</b></div>`).join("")}</details>` : ""}
      ${monthsTable(d.months, (m) => `<b>${money(m.expense)}</b>`)}`;
  } else {
    const net = d.income.net, margin = net > 0 ? Math.round(d.profit / net * 100) : null;
    const pc = (n) => `color:${n < 0 ? "var(--danger)" : "var(--accent)"}`;
    body = `<div class="stat"><span class="muted small">Прибыль по проведённым занятиям</span><b style="${pc(d.profit)}">${money(d.profit)}</b>${margin != null ? `<span class="small muted">рентабельность ${margin}%</span>` : ""}</div>
      <div class="stat" style="margin-top:10px"><span class="muted small">Прибыль деньгами (зарплаты — по факту выплат и авансов)</span><b style="${pc(d.cash.profit)}">${money(d.cash.profit)}</b></div>
      ${pv ? `<p class="small muted" style="margin:8px 0 0">Прошлая неделя: ${money(pv.profit)} · разница ${d.profit - pv.profit >= 0 ? "+" : "−"}${money(Math.abs(d.profit - pv.profit))}</p>` : ""}
      <div class="grid2" style="margin-top:10px"><div class="stat tap" data-go="income"><span class="muted small">Доход</span><b>${money(net)}</b></div><div class="stat tap" data-go="expense"><span class="muted small">Расход</span><b>${money(d.expense.total)}</b></div></div>
      ${monthsTable(d.months, (m) => `<span><span class="small muted">${money(m.income)} − ${money(m.expense)} = </span><b style="color:${m.profit < 0 ? "var(--danger)" : "var(--ok)"}">${money(m.profit)}</b></span>`)}
      <h3 style="margin-top:16px">Доли партнёров</h3><div class="card">${d.partners.map((x) => `<div class="list-item"><div class="row between"><span>${esc(x.name)}</span><b>${money(x.share)}</b></div>${x.owed ? `<p class="small muted">Заплатил(а) из личных, ещё не возвращено: <b>${money(x.owed)}</b> → к получению ${money(x.share + x.owed)}</p>` : ""}${x.personal_period ? `<p class="small muted">Трат из личных за период: ${money(x.personal_period)}</p>` : ""}</div>`).join("") || `<p class="small muted">Нет фаундеров.</p>`}<p class="small muted">Прибыль делится поровну между фаундерами. Траты из личных уже учтены в расходах; пока деньги не возвращены, они добавляются к сумме на руки.</p></div>
      ${d.merch && (d.merch.items.length || Object.values(d.merch.written_off).some((x) => x.units)) ? `<h3 style="margin-top:16px">Мерч по товарам</h3><div class="card">${d.merch.items.map((x) => `<div class="list-item"><div class="row between"><span>${esc(x.title)} · ${x.units} шт.</span><b style="color:${x.profit < 0 ? "var(--danger)" : "var(--ok)"}">${money(x.profit)}</b></div><p class="small muted">выручка ${money(x.revenue)} − себестоимость ${money(x.cost)}${x.no_cost_units ? ` · у ${x.no_cost_units} шт. себестоимость не введена` : ""}</p></div>`).join("") || `<p class="small muted">Продаж за период нет.</p>`}
        ${Object.entries({ gift: "Подарки", self: "Себе", other: "Другое" }).filter(([k]) => d.merch.written_off[k].units).map(([k, l]) => `<div class="list-item row between"><span>Списано: ${l} · ${d.merch.written_off[k].units} шт.</span><b>−${money(d.merch.written_off[k].cost)}</b></div>`).join("")}
        <p class="small muted">Это прибыль по проданным штукам. В общую прибыль закупка идёт целиком, в день прихода партии, поэтому цифры не складываются.</p></div>` : ""}
      <h3 style="margin-top:16px">Загрузка сетапов</h3><div class="card">${d.load.map((l) => `<div class="list-item"><div class="row between"><span>${esc(l.setup)}</span><span>${l.lessons}/${l.capacity} · ${l.pct}%</span></div><div class="bar"><i style="width:${Math.min(100, l.pct)}%"></i></div></div>`).join("") || `<p class="muted">Добавьте сетапы</p>`}</div>
      <p class="small muted">Доход — по дате оплаты, зарплаты — по дате урока, аренда — пропорционально дням.</p>`;
  }
  box.innerHTML = `<div class="seg">${modes.map(([k, l]) => `<button data-m="${k}" class="${rp.mode === k ? "on" : ""}">${l}</button>`).join("")}</div>
    ${rp.mode === "custom" ? `<div class="grid2"><div><label>С</label><input type="date" id="df" value="${from}"></div><div><label>По</label><input type="date" id="dt" value="${to}"></div></div>`
      : `<div class="row between" style="margin-bottom:10px"><button class="btn sm ghost" id="pm">←</button><b>${reportLabel()}</b><button class="btn sm ghost" id="nm">→</button></div>`}
    ${body}`;
  bindOpen(box);
  box.querySelectorAll("[data-m]").forEach((b) => b.onclick = () => { rp.mode = b.dataset.m; if (rp.mode === "custom") { rp.from = from; rp.to = to; } renderAdmin(); });
  if (rp.mode === "custom") {
    const ch = () => { rp.from = val(box, "#df"); rp.to = val(box, "#dt"); if (rp.from && rp.to && rp.from <= rp.to) renderAdmin(); else toast("Начало периода позже конца", true); };
    q(box, "#df").onchange = ch; q(box, "#dt").onchange = ch;
  } else {
    q(box, "#pm").onclick = () => { if (rp.mode === "week") rp.wk = addDays(rp.wk, -7); else rp.ym = monthShift(rp.ym, -step); renderAdmin(); };
    q(box, "#nm").onclick = () => { if (rp.mode === "week") rp.wk = addDays(rp.wk, 7); else rp.ym = monthShift(rp.ym, step); renderAdmin(); };
  }
  box.querySelectorAll("[data-go]").forEach((b) => b.onclick = () => adminGo("report", b.dataset.go));
}

// ---------- НАСТРОЙКИ ----------
const PRICE_FIELDS = [["lesson", "Урок (база для пробного и доплат за перенос)"], ["subscription", "Абонемент 8 уроков (базовая цена)"], ["trial_pct", "Пробный, % от урока"], ["transfer_fee_pct", "Доплата за 2-й перенос, %"], ["rental_hour", "Аренда студии, 1 час"],
  ["rental_2h", "Аренда студии, 2 часа"], ["rate_3_5", "Аренда 3–5 ч: цена за час (на все часы)"], ["rate_6_9", "Аренда 6–9 ч: цена за час (на все часы)"], ["rate_10_12", "Аренда 10–12 ч: цена за час (на все часы)"]];
const PRICE_DEF = { rental_2h: 20000, rate_3_5: 9000, rate_6_9: 8000, rate_10_12: 7500 };
async function aSettings(box) {
  const st = await api("settings_get"), F = isOwner();
  box.innerHTML = `<div class="card" id="pr"><h3>Цены, ₸</h3>${PRICE_FIELDS.map(([k, l]) => `<label>${l}</label><input type="number" data-k="${k}" value="${st.prices[k] ?? PRICE_DEF[k] ?? 0}">`).join("")}
      <p class="small muted">Частный урок (Пт–Вс) для ученика = гонорар преподавателя + студия на урок. Гонорар задаётся в базовых условиях и в анкете преподавателя.</p>
      <button class="btn primary" data-save="prices">Сохранить цены</button></div>`
    + (!F ? `<p class="small muted">Остальные настройки школы меняет фаундер.</p>` : `
    <div class="card" id="sc"><h3>Расписание</h3>
      ${[["open_hour", "Открытие, час"], ["close_hour", "Закрытие, час"], ["min_rental_hours", "Мин. аренда, ч"], ["rental_buffer_minutes", "Запас после аренды, мин"], ["hold_minutes", "Бронь до чека, мин"], ["transfer_notice_hours", "Перенос не позже чем за, ч"], ["subscription_days", "Срок абонемента, дней"], ["indiv_minutes", "Частный урок, мин (студия на 2 ч: урок + 10 мин уборки)"]].map(([k, l]) => `<label>${l}</label><input type="number" data-k="${k}" value="${st.schedule[k] ?? (k === "indiv_minutes" ? 110 : "")}">`).join("")}
      <button class="btn primary" data-save="schedule">Сохранить расписание</button></div>
    <div class="card" id="pol"><h3>Отмены и переносы</h3>
      <p class="small muted">Отмена индива и аренды: штраф зависит от того, за сколько часов до начала. Границы — по убыванию.</p>
      ${[["cancel_h1", "Бесплатно, если до начала не меньше, ч"], ["cancel_p2", "Штраф, если меньше первой границы, %"], ["cancel_h2", "Вторая граница, ч"], ["cancel_p3", "Штраф, если меньше второй границы, %"], ["cancel_h3", "Третья граница, ч"], ["cancel_p4", "Штраф, если меньше третьей границы, %"],
        ["indiv_xfer_max", "Индивы: переносов по умолчанию"], ["indiv_xfer_pct", "Индивы: штраф за перенос, %"], ["indiv_xfer_days", "Индивы: макс. срок переноса, дн."],
        ["rental_xfer_max", "Аренда: переносов (без штрафа)"], ["rental_xfer_days", "Аренда: макс. срок переноса, дн."], ["problem_minutes_before", "Кнопка «Проблема» за … мин до начала аренды"]].map(([k, l]) => `<label>${l}</label><input type="number" data-k="${k}" value="${(S.settings.policy || {})[k] ?? ""}">`).join("")}
      <button class="btn primary" data-save="policy">Сохранить правила</button></div>
    <div class="card" id="sch"><h3>О школе</h3>
      <label>Название</label><input data-k="name" value="${esc(st.school.name)}"><label>Описание (на главной не показывается)</label><textarea data-k="about">${esc(st.school.about)}</textarea>
      <label>Адрес</label><input data-k="address" value="${esc(st.school.address)}"><label>Контакты (текст)</label><input data-k="contacts" value="${esc(st.school.contacts)}">
      <p class="small muted">Иконки на главной у гостя. Заполните ник или ссылку — пустое не показывается.</p>
      <label>Менеджер в Telegram (@ник)</label><input data-k="manager_tg" value="${esc(st.school.manager_tg)}" placeholder="@manager">
      <label>Менеджер в WhatsApp (номер с кодом страны)</label><input data-k="manager_wa" value="${esc(st.school.manager_wa)}" placeholder="77001234567">
      <label>Instagram (ник или ссылка)</label><input data-k="instagram" value="${esc(st.school.instagram)}">
      <label>TikTok (ник или ссылка)</label><input data-k="tiktok" value="${esc(st.school.tiktok)}">
      <label>YouTube (ник или ссылка)</label><input data-k="youtube" value="${esc(st.school.youtube)}">
      <label>Канал в Telegram (ник или ссылка)</label><input data-k="telegram_channel" value="${esc(st.school.telegram_channel)}">
      <button class="btn primary" data-save="school">Сохранить</button></div>
    <div class="card" id="team"><h3>Команда</h3><label class="check"><input type="checkbox" id="appr" ${st.team && st.team.teacher_approval ? "checked" : ""}> Новых преподавателей от администратора согласует фаундер</label>
      <button class="btn primary" id="saveTeam">Сохранить</button></div>
    <div class="card" id="ind"><h3>Индивы: подбор преподавателей</h3>
      <p class="small muted">Резидент выбирает время, система находит подходящих преподавателей (по темам, окнам и свободной студии) и сначала предлагает тем, у кого меньше всего индивов за период.</p>
      ${[["first_count", "Сколько преподавателей получают заявку сразу"], ["first_minutes", "Через сколько минут подключаем остальных"], ["total_minutes", "Сколько всего ждём ответа, мин"], ["min_lead_hours", "Записаться можно не позже чем за, ч"], ["window_days", "Окно записи вперёд, дн."], ["max_slots", "Вариантов времени в одной заявке"], ["max_open", "Активных заявок у одного резидента"], ["fair_days", "Период для справедливой раздачи, дн."]].map(([k, l]) => `<label>${l}</label><input type="number" data-k="${k}" value="${(st.indiv || {})[k] ?? ""}">`).join("")}
      <button class="btn primary" data-save="indiv">Сохранить</button></div>
    <div class="card" id="prl"><h3>Базовые условия преподавателей</h3>
      <p class="small muted">Подставляются каждому новому преподавателю; в его анкете любое условие можно изменить. Цена абонемента — в блоке «Цены» выше.</p>
      <label>Процент преподавателя от абонемента, %</label><input type="number" data-k="teacher_pct" value="${(st.payroll || {}).teacher_pct ?? 50}">
      <label>Гонорар за 1 частный урок, ₸</label><input type="number" data-k="private_fee" value="${(st.payroll || {}).private_fee ?? 20000}">
      <p class="small muted">За пробный урок вся оплата ученика уходит преподавателю. Доплата за перенос целиком остаётся школе.</p>
      <button class="btn primary" data-save="payroll">Сохранить</button></div>
    <div class="card" id="prp"><h3>Предложения менеджера</h3>
      ${[["hold_minutes", "Держим время после отправки, мин"], ["extend_minutes", "Продление (один раз), мин"], ["remind_before_minutes", "Напомнить за … мин до конца"]].map(([k, l]) => `<label>${l}</label><input type="number" data-k="${k}" value="${(st.proposal || {})[k] ?? ""}">`).join("")}
      <button class="btn primary" data-save="proposal">Сохранить</button></div>
    <div class="card" id="pay"><h3>Реквизиты для оплаты</h3><textarea data-k="details">${esc(st.payment.details)}</textarea><button class="btn primary" data-save="payment">Сохранить</button></div>
    <div class="card" id="of"><h3>Оферта (версия ${st.offer.version})</h3><textarea data-k="text" style="min-height:160px">${esc(st.offer.text)}</textarea>
      <label class="check"><input type="checkbox" id="bump"> Новая версия — попросить всех принять заново</label><button class="btn primary" data-save="offer">Сохранить оферту</button></div>`);
  const st2 = q(box, "#saveTeam");
  if (st2) st2.onclick = async () => {
    await run(() => api("settings_set", { key: "team", value: { ...(st.team || {}), teacher_approval: q(box, "#appr").checked } }), "Сохранено");
    const me = await api("me"); S.settings = me.settings;
  };
  const cardOf = { prices: "#pr", schedule: "#sc", policy: "#pol", school: "#sch", payment: "#pay", offer: "#of", indiv: "#ind", proposal: "#prp", payroll: "#prl" };
  box.querySelectorAll("[data-save]").forEach((b) => b.onclick = async () => {
    const key = b.dataset.save; const c = q(box, cardOf[key]);
    const value = { ...(key === "policy" ? S.settings.policy : st[key]) };
    c.querySelectorAll("[data-k]").forEach((i) => value[i.dataset.k] = i.type === "number" ? Number(i.value) : i.value);
    if (key === "offer" && q(box, "#bump").checked) value.version = (st.offer.version || 1) + 1;
    await run(() => api("settings_set", { key, value }), "Сохранено");
    const me = await api("me"); S.settings = me.settings;
  });
  await notifySettings(box);
  await topicsSettings(box);
}

// Уведомления бота: у каждого администратора свои переключатели; фаундер видит и меняет всех
async function notifySettings(box) {
  let d; try { d = await api("notify_prefs_get"); } catch (_) { return; }
  if (!d || !Array.isArray(d.staff) || !d.events) return;
  const card = document.createElement("div"); card.className = "card"; card.id = "ntf";
  const staff = [...d.staff].sort((a, b) => (b.me - a.me) || a.name.localeCompare(b.name));
  card.innerHTML = `<h3>Уведомления</h3><p class="small muted">Что присылает бот. По умолчанию всё включено. Сообщения ученикам и преподавателям (подтверждения, напоминания) не отключаются.</p>`
    + staff.map((u) => `<details class="card" data-u="${u.id}"><summary><b>${esc(u.name)}</b>${u.me ? " (вы)" : ""}${u.tg ? "" : ` <span class="chip warn">нет Telegram</span>`}<span class="small muted" data-cnt> · выключено: ${u.off.length}</span></summary>
      ${Object.entries(d.events).map(([k, l]) => `<label class="check"><input type="checkbox" data-ev="${k}" ${u.off.includes(k) ? "" : "checked"}> <span>${esc(l)}</span></label>`).join("")}
      <button class="btn sm primary" data-sv>Сохранить</button></details>`).join("");
  box.appendChild(card);
  card.querySelectorAll("[data-u]").forEach((c) => q(c, "[data-sv]").onclick = async () => {
    const off = [...c.querySelectorAll("[data-ev]")].filter((x) => !x.checked).map((x) => x.dataset.ev);
    await run(() => api("notify_prefs_set", { user_id: c.dataset.u, off }), "Сохранено");
    q(c, "[data-cnt]").textContent = ` · выключено: ${off.length}`;
  });
}


// ---------- Долги ----------
async function aDebts(box) {
  const st = S.sub.debt ||= { status: "open" };
  box.innerHTML = `<p class="muted">Загрузка…</p>`;
  const d = await api("debts_list", { status: st.status || undefined });
  const KIND = { rental: "Аренда", weekend_lesson: "Индив" }, ST = { open: ["не возвращён", "warn"], paid: ["погашен", "ok"], charged: ["к удержанию из зарплаты админа", "bad"], deducted: ["списан из зарплаты админа", "bad"], covered: ["админ закрыл сам", "ok"] };
  box.innerHTML = `<div class="seg sub" id="ds">${[["open", "Открытые"], ["", "Все"]].map(([k, n]) => `<button data-s="${k}" class="${(st.status || "") === k ? "on" : ""}">${n}</button>`).join("")}</div>
    <div class="card"><div class="row between"><b>Открытые долги</b><b>${money(d.open_total)}</b></div>
    ${isOwner() && d.by_admin.length ? d.by_admin.map((a) => `<p class="small muted" style="margin:2px 0">${esc(a.name)}: открыто ${money(a.open)}${a.charged ? `, <b>к удержанию из зп ${money(a.charged)}</b>` : ""}${a.deducted ? `, списано ${money(a.deducted)}` : ""}</p>`).join("") : ""}</div>
    ${d.rows.map((x) => `<div class="card"><div class="row between"><b>${esc(x.debtor)}</b><b>${money(x.amount)}</b></div>
      <p class="small muted">${esc(KIND[x.purpose] || "Платёж")} · записал(а): ${esc(x.added_by_name)} · ${fdt(x.created_at)}</p>
      <p class="small">${esc(x.comment || "")}</p>
      <p class="small"><span class="chip ${ST[x.status][1]}">${ST[x.status][0]}</span>${x.closed_by_name ? ` <span class="muted">${esc(x.closed_by_name)}${x.note ? ": " + esc(x.note) : ""}</span>` : ""}</p>
      ${isOwner() && x.status === "charged" ? `<button class="btn sm" data-dv="${x.id}">Админ закрыл сам</button>` : ""}
      ${x.status === "open" ? `<div class="row wrap"><button class="btn sm primary" data-ds="${x.id}">Долг погашен</button>${isOwner() ? `<button class="btn sm" data-dv="${x.id}">Админ закрыл сам</button><button class="btn sm danger" data-dc="${x.id}">Удержать из зарплаты админа</button>` : ""}</div>` : ""}</div>`).join("") || empty("Долгов нет.")}`;
  box.querySelectorAll("[data-s]").forEach((b) => b.onclick = () => { st.status = b.dataset.s; aDebts(box); });
  box.querySelectorAll("[data-ds]").forEach((b) => b.onclick = async () => { await run(() => api("debt_settle", { id: b.dataset.ds }), "Долг закрыт"); aDebts(box); });
  box.querySelectorAll("[data-dv]").forEach((b) => b.onclick = () => sheet(`<h2>Админ закрыл долг сам?</h2><p class="small muted">Админ внёс эту сумму школе до выплаты зарплаты. Долг считается закрытым и из зарплаты не удерживается.</p>
    <label>Комментарий</label><input id="n"><button class="btn primary" id="go">Да, закрыт</button><button class="btn ghost" id="no">Отмена</button>`, (el) => {
    q(el, "#no").onclick = closeSheet;
    q(el, "#go").onclick = async () => { await run(() => api("debt_cover", { id: b.dataset.dv, note: val(el, "#n") }), "Долг закрыт"); closeSheet(); aDebts(box); };
  }));
  box.querySelectorAll("[data-dc]").forEach((b) => b.onclick = () => sheet(`<h2>Удержать из зарплаты админа?</h2><p class="small muted">Долг считается полученным. Администратор получит уведомление, сумму удержите при расчёте его зарплаты.</p>
    <label>Комментарий</label><input id="n"><button class="btn danger" id="go">Удержать</button><button class="btn ghost" id="no">Отмена</button>`, (el) => {
    q(el, "#no").onclick = closeSheet;
    q(el, "#go").onclick = async () => { await run(() => api("debt_charge_admin", { id: b.dataset.dc, note: val(el, "#n") }), "Записано"); closeSheet(); aDebts(box); };
  }));
}

// зарплаты админов: оклад + бонусы (вручную) − аванс − долги
async function costsAdminPay(box) {
  const ym = (S.sub.cm ||= localDate().slice(0, 7));
  const d = await api("admin_pay_overview", { month: ym });
  box.innerHTML = monthBar("cm") + `<div class="stat" style="margin-top:10px"><span class="muted small">Начислено админам за месяц (оклады и бонусы, ещё не выплаченные)</span><b>${money(d.total)}</b></div>
    <p class="small muted">Оклад фиксированный, бонусы вы добавляете вручную. При выплате вычитаются авансы и долги, которые админ записал и ученик не вернул. Приложение только фиксирует выплату, деньги переводите сами. Отменить отметку нельзя.</p>
    ${d.admins.map((a) => `<div class="card"><div class="row between"><b>${esc(a.name)}</b><b>${money(a.paid ? a.paid.paid : a.net)}</b></div>
      <p class="small">Оклад: <b>${money(a.salary)}</b> <button class="btn sm ghost" data-sal="${a.user_id}" data-v="${a.salary}">Изменить</button></p>
      ${a.bonuses.map((b) => `<div class="list-item row between"><span>Бонус: ${esc(b.comment || "")}</span><span><b>+${money(b.amount)}</b> ${a.paid ? "" : `<button class="btn sm ghost" data-bd="${b.id}">×</button>`}</span></div>`).join("")}
      ${a.paid ? `<p class="small"><span class="chip ok">Выплачено ${money(a.paid.paid)}</span> <span class="muted">${fdate(String(a.paid.paid_at).slice(0, 10))}${a.paid.bonus ? ` · бонусы +${money(a.paid.bonus)}` : ""}${a.paid.advances ? ` · аванс −${money(a.paid.advances)}` : ""}${a.paid.debts ? ` · долги −${money(a.paid.debts)}` : ""}</span></p>` : `
      ${a.adv ? `<p class="small">Аванс к вычету: <b>−${money(a.adv)}</b></p>` : ""}
      ${a.debts ? `<p class="small">Долги к удержанию: <b>−${money(a.debts)}</b>${a.debts_all > a.debts ? ` (ещё ${money(a.debts_all - a.debts)} не поместились в этот месяц)` : ""}</p>` : ""}
      ${a.reimb ? `<p class="small">Траты из личных: <b>+${money(a.reimb)}</b></p>` : ""}
      <div class="row wrap"><button class="btn sm" data-ba="${a.user_id}">+ Бонус</button>${a.ended ? (a.net > 0 || a.salary > 0 ? `<button class="btn sm primary" data-pd="${a.user_id}">Выплатить ${money(a.net)}</button>` : "") : `<span class="small muted">Выплата после конца месяца</span>`}</div>`}</div>`).join("") || empty("Администраторов пока нет.")}`;
  bindMonthBar(box, "cm");
  box.querySelectorAll("[data-sal]").forEach((b) => b.onclick = () => sheet(`<h2>Оклад в месяц</h2><label>Сумма, ₸</label><input id="v" type="number" min="0" value="${b.dataset.v}"><button class="btn primary" id="go">Сохранить</button>`, (el) => {
    q(el, "#go").onclick = async () => { await run(() => api("admin_pay_terms_set", { user_id: b.dataset.sal, salary: val(el, "#v") }), "Оклад сохранён"); closeSheet(); renderAdmin(); };
  }));
  box.querySelectorAll("[data-ba]").forEach((b) => b.onclick = () => sheet(`<h2>Бонус за ${monthName(ym)}</h2><label>Сумма, ₸</label><input id="v" type="number" min="1"><label>За что</label><input id="c"><button class="btn primary" id="go">Добавить</button>`, (el) => {
    q(el, "#go").onclick = async () => { await run(() => api("admin_bonus_add", { user_id: b.dataset.ba, month: ym, amount: val(el, "#v"), comment: val(el, "#c") }), "Бонус добавлен"); closeSheet(); renderAdmin(); };
  }));
  box.querySelectorAll("[data-bd]").forEach((b) => b.onclick = async () => { await run(() => api("admin_bonus_delete", { id: b.dataset.bd }), "Удалено"); renderAdmin(); });
  box.querySelectorAll("[data-pd]").forEach((b) => b.onclick = () => {
    const a = d.admins.find((x) => x.user_id === b.dataset.pd);
    sheet(`<h2>Выплата: ${esc(a.name)}</h2><p class="muted small">${monthName(ym)}</p>
      <div class="list-item row between"><span>Оклад</span><b>${money(a.salary)}</b></div>
      ${a.bonus ? `<div class="list-item row between"><span>Бонусы</span><b>+${money(a.bonus)}</b></div>` : ""}
      ${a.adv ? `<div class="list-item row between"><span>Аванс</span><b>−${money(a.adv)}</b></div>` : ""}
      ${a.debts ? `<div class="list-item row between"><span>Долги</span><b>−${money(a.debts)}</b></div>` : ""}
      ${a.reimb ? `<div class="list-item row between"><span>Траты из личных</span><b>+${money(a.reimb)}</b></div>` : ""}
      <div class="stat" style="margin-top:8px"><span class="muted small">К выплате</span><b>${money(a.net)}</b></div>
      <label>Заметка (необязательно)</label><input id="n"><button class="btn primary" id="go">Выплатил, записать</button>`, (el) => {
      q(el, "#go").onclick = async () => { await run(() => api("admin_pay_do", { user_id: a.user_id, month: ym, note: val(el, "#n") }), "Выплата записана"); closeSheet(); renderAdmin(); };
    });
  });
}

// своя зарплата: каждый видит только свою
async function costsMyPay(box) {
  const d = await api("my_pay");
  box.innerHTML = `<div class="card"><div class="row between"><b>Оклад</b><b>${money(d.salary)}</b></div>
    ${d.bonuses.map((b) => `<div class="list-item row between"><span>Бонус: ${esc(b.comment || "")}</span><b>+${money(b.amount)}</b></div>`).join("")}
    ${d.adv_left ? `<p class="small">Аванс к вычету: <b>−${money(d.adv_left)}</b></p>` : ""}
    ${d.debts.length ? `<p class="small">Невозвращённые долги, которые вы записали: <b>${money(d.debts.reduce((s, x) => s + x.amount, 0))}</b>. Если ученик не вернёт, сумма удерживается из зарплаты. Можно закрыть самому, сообщите фаундеру.</p>` : ""}
    <p class="small muted">Расчёт за текущий месяц, выплата после его конца. К выплате примерно: <b>${money(d.net)}</b></p></div>
    <h3 style="margin-top:14px">Выплаты</h3>
    ${d.history.map((h) => `<div class="card"><div class="row between"><b>${ymLabel(h.month)}</b><b>${money(h.paid)}</b></div><p class="small muted">оклад ${money(h.salary)}${h.bonus ? ` · бонусы +${money(h.bonus)}` : ""}${h.advances ? ` · аванс −${money(h.advances)}` : ""}${h.debts ? ` · долги −${money(h.debts)}` : ""}</p></div>`).join("") || empty("Выплат пока не было.")}`;
}
