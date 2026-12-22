// ================= ПАНЕЛЬ ФАУНДЕРА И АДМИНИСТРАТОРА =================
// Загружается раньше app.js: на верхнем уровне здесь только литералы и объявления функций.
const PIPE = [["req", "Заявки"], ["enrolled", "Записаны"], ["closed", "Отказы и возвраты"]];
// Внутри «Заявок»: новые → ждём оплату → обсуждаем; лист ожидания только у обучения
const REQ_SUBS = (g) => [["new", "Новые"], ["pay", "Ждём оплату"], ["talk", "Обсуждаем"], ...(g === "course" ? [["wait", "Лист ожидания"]] : [])];
const REQ_KEYS = ["new", "pay", "talk", "wait"];
const GROUPS = [
  { id: "home", name: "Сводка", subs: [] },
  { id: "sched", name: "Расписание", subs: [["all", "Общее"], ["course", "Обучение"], ["indiv", "Индивы"], ["rent", "Аренда зала"]] },
  { id: "course", name: "Обучение", subs: PIPE },
  { id: "indiv", name: "Индивы", subs: PIPE },
  { id: "rent", name: "Аренда зала", subs: PIPE },
  { id: "stock", name: "Склад", subs: [["gear", "Оборудование для обучения и аренды"], ["sale", "Оборудование на продажу"], ["merch", "Мерч"]] },
  { id: "team", name: "Команда", subs: [["teachers", "Преподаватели"], ["admins", "Администраторы"], ["residents", "Резиденты"], ["log", "Журнал"], ["deliv", "Доставка уведомлений"], ["access", "Доступы", 1]] },
  { id: "certs", name: "Сертификаты", subs: [["active", "Активные"], ["used", "Использованные"], ["add", "Добавить сертификат"]] },
  { id: "costs", name: "Затраты", subs: [["payroll", "Зарплаты преподавателей", 1], ["admpay", "Зарплаты админов", 1], ["mypay", "Моя зарплата"], ["adv", "Авансы"], ["rent", "Аренда", 1], ["util", "Ком. услуги"], ["oper", "Оперативные затраты"], ["equip", "Покупка оборудования"], ["merch", "Изготовление мерча"]] },
  { id: "report", name: "Итоги", owner: 1, subs: [["income", "Доход"], ["expense", "Расход"], ["profit", "Прибыль"]] },
  { id: "debts", name: "Долги", subs: [] },
  { id: "settings", name: "Настройки", subs: [] },
];
const REFUND_ST = { pending: ["нужно вернуть", "warn"], sent: ["ждём подтверждения", "acc"], confirmed: ["получен клиентом", "ok"], not_needed: ["без возврата", ""] };
const rchip = (s) => { const [t, c] = REFUND_ST[s] || [s, ""]; return `<span class="chip ${c}">${t}</span>`; };
const KIND = { subscription: "Абонемент", trial: "Пробный урок", rental: "Аренда студии", weekend_lesson: "Урок Пт–Вс", certificate: "Сертификат", other: "Покупка" };
const REFUND_KINDS = { course: ["subscription", "trial"], indiv: ["weekend_lesson"], rent: ["rental"], certs: ["certificate"] };

const isOwner = () => S.role === "owner";
const gDef = (id) => GROUPS.find((g) => g.id === id);
const gSubs = (g) => g.subs.filter((s) => !s[2] || isOwner());
function adminGo(g, s) {
  S.sub.g = g; S.sub.gs ||= {}; S.sub.rs ||= {};
  // старые ссылки: «new», «discuss» и новые «pay/talk/wait» открывают нужную вкладку внутри «Заявок»
  if (["course", "indiv", "rent"].includes(g) && (REQ_KEYS.includes(s) || s === "discuss")) { S.sub.rs[g] = s === "discuss" ? "talk" : s; s = "req"; }
  if (s) S.sub.gs[g] = s;
  renderAdmin(); window.scrollTo(0, 0);
}
const bd = (n, cls = "acc") => n > 0 ? `<i class="bd ${cls}">${n}</i>` : "";
function badgeFor(gid, sid) {
  const c = S.counts; if (!c) return "";
  if (["course", "indiv", "rent"].includes(gid)) {
    const x = c[gid];
    const req = x.new + x.pay + x.talk + x.wait;
    if (!sid) return bd(req + x.closed, x.new ? "acc" : "warn");
    return sid === "req" ? bd(req, x.new ? "acc" : "warn") : sid === "closed" ? bd(x.closed, "warn") : "";
  }
  if (gid === "stock") return sid ? bd(c.stock[sid], "warn") : bd(c.stock.gear + c.stock.sale + c.stock.merch, "warn");
  if (gid === "team") return !sid || sid === "teachers" ? bd(c.team.teachers, "warn") : "";
  if (gid === "certs") return !sid ? bd(c.certs.active + c.certs.closed, "warn") : sid === "active" ? bd(c.certs.active, "warn") : sid === "used" ? bd(c.certs.closed, "warn") : "";
  return "";
}
function drawAdminSegs() {
  const g1 = q($app, "#g1"), g2 = q($app, "#g2");
  if (!g1 || !g2) return;
  const prev = [g1.scrollLeft, g2.scrollLeft];
  const g = gDef(S.sub.g), subs = gSubs(g);
  g1.innerHTML = GROUPS.filter((x) => !x.owner || isOwner()).map((x) => `<button data-g="${x.id}" class="${x.id === g.id ? "on" : ""}">${x.name}${badgeFor(x.id)}</button>`).join("");
  g2.style.display = subs.length ? "" : "none";
  g2.innerHTML = subs.map(([k, l]) => `<button data-s="${k}" class="${S.sub.gs[g.id] === k ? "on" : ""}">${l}${badgeFor(g.id, k)}</button>`).join("");
  g1.querySelectorAll("[data-g]").forEach((b) => b.onclick = () => adminGo(b.dataset.g));
  g2.querySelectorAll("[data-s]").forEach((b) => b.onclick = () => adminGo(g.id, b.dataset.s));
  g1.scrollLeft = prev[0]; g2.scrollLeft = prev[1];
  restoreSegs([g1.scrollLeft, g2.scrollLeft]);
}
async function renderAdmin() {
  S.sub.gs ||= {};
  let g = gDef(S.sub.g || "home");
  if (!g || (g.owner && !isOwner())) g = gDef("home");
  S.sub.g = g.id;
  const subs = gSubs(g);
  if (subs.length && !subs.some(([k]) => k === S.sub.gs[g.id])) S.sub.gs[g.id] = subs[0][0];
  const segPos = saveSegs();
  $app.innerHTML = `<div class="seg" id="g1"></div><div class="seg sub" id="g2"></div><div id="adm"><p class="muted">Загрузка…</p></div>`;
  const g1 = q($app, "#g1"), g2 = q($app, "#g2");
  drawAdminSegs();
  g1.scrollLeft = segPos[0] || 0; g2.scrollLeft = segPos[1] || 0;
  restoreSegs(segPos);
  const box = q($app, "#adm");
  api("admin_counts").then((c) => { S.counts = c; drawAdminSegs(); }).catch(() => {});
  const sid = S.sub.gs[g.id];
  const screens = { home: aHome, sched: aSched, course: aPipe, indiv: aPipe, rent: aPipe, stock: aStock, team: aTeam, certs: aCerts, costs: aCosts, report: aReport, debts: aDebts, settings: aSettings };
  try { await screens[g.id](box, sid, g.id); bindLinks(box); } catch (e) { box.innerHTML = `<div class="card">Ошибка: ${esc(e.message)}</div>`; }
}

// ---------- общие куски ----------
const section = (title, html, n) => html ? `<h3 style="margin-top:16px">${title}${n != null ? ` <span class="muted">${n}</span>` : ""}</h3>${html}` : "";
const empty = (t) => `<p class="muted">${t}</p>`;
const monthRange = (ym) => { const [y, m] = ym.split("-").map(Number); return [`${ym}-01`, `${ym}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`]; };
const monthShift = (ym, n) => { const [y, m] = ym.split("-").map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7); };
const monthName = (ym) => { const [y, m] = ym.split("-").map(Number); return new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString("ru-RU", { month: "long", year: "numeric" }); };
const openUrl = (u) => { if (u) { if (tg) tg.openLink(u); else window.open(u); } };

const PAY_UNDO = { certificate: "Сертификат будет отменён.", rental: "Бронь студии будет отменена, время освободится.", subscription: "Абонемент и все его уроки будут отменены.", trial: "Пробный урок будет отменён.", weekend_lesson: "Урок будет отменён, время освободится.", transfer_fee: "Перенос отменится, урок вернётся на прежнее время.", product: "Заказ будет закрыт." };
function payActions(p) {
  if (!p) return `<p class="small muted">Платежа нет — бесплатно или по сертификату.</p>`;
  const act = ["pending", "awaiting_receipt", "rejected"].includes(p.status);
  return `<div class="paybox"><div class="row between"><span class="small">Оплата: <b>${money(p.amount)}</b>${p.purpose === "transfer_fee" ? " · доплата за перенос" : ""}</span>${chip(p.status)}</div>
    ${p.reject_reason && p.status === "rejected" ? `<p class="small" style="color:var(--danger)">Причина отказа: ${esc(p.reject_reason)}</p>` : ""}
    ${p.status === "awaiting_receipt" ? `<p class="small muted">Ждём чек от клиента.</p>` : ""}
    <div class="row wrap" style="margin-top:6px">${p.receipt_path ? `<button class="btn sm" data-prc="${p.id}">Открыть чек</button>` : ""}
    ${act ? `<button class="btn sm primary" data-pok="${p.id}">${p.receipt_path ? "Подтвердить" : "Оплачено (без чека)"}</button>${p.status !== "rejected" ? `<button class="btn sm danger" data-pno="${p.id}">Отклонить</button>` : ""}<button class="btn sm ghost" data-prp="${p.id}">${p.receipt_path ? "Заменить чек" : "Прикрепить чек"}</button>${["rental", "weekend_lesson"].includes(p.purpose) && p.status !== "pending" ? `<button class="btn sm ghost" data-pdebt="${p.id}" data-pa="${p.amount}">В долг</button>` : ""}<button class="btn sm danger" data-pdl="${p.id}" data-pp="${p.purpose}" data-pa="${p.amount}">Удалить заявку</button>` : ""}</div></div>`;
}
function bindPayActions(root, after) {
  const done = after || renderAdmin;
  root.querySelectorAll("[data-prc]").forEach((b) => b.onclick = async () => { const r = await run(() => api("payment_receipt_url", { id: b.dataset.prc })); if (r) openUrl(r.url); });
  root.querySelectorAll("[data-prp]").forEach((b) => b.onclick = async () => {
    const f = await pickFile(); if (!f) return;
    toast("Загружаем чек…");
    await run(() => api("payment_admin_replace", { id: b.dataset.prp, file: f.data, mime: f.mime }), "Чек заменён, платёж на проверке"); done();
  });
  root.querySelectorAll("[data-pdl]").forEach((b) => b.onclick = () => sheet(`<h2>Удалить заявку?</h2>
    <p>${esc(PURPOSE[b.dataset.pp] || "Платёж")} · <b>${money(b.dataset.pa)}</b></p>
    <p class="small muted">${esc(PAY_UNDO[b.dataset.pp] || "")} Клиент получит уведомление. Это действие нельзя отменить.</p>
    <label>Причина (увидит клиент, необязательно)</label><input id="r">
    <button class="btn danger" id="go">Удалить заявку</button><button class="btn ghost" id="no">Отмена</button>`, (el) => {
    q(el, "#no").onclick = closeSheet;
    q(el, "#go").onclick = async () => { await run(() => api("payment_delete", { id: b.dataset.pdl, reason: val(el, "#r") }), "Заявка удалена"); closeSheet(); done(); };
  }));
  root.querySelectorAll("[data-pok]").forEach((b) => b.onclick = async () => { await run(() => api("payment_review", { id: b.dataset.pok, approve: true }), "Подтверждено"); done(); });
  root.querySelectorAll("[data-pdebt]").forEach((b) => b.onclick = () => sheet(`<h2>Записать в долг?</h2>
    <p><b>${money(b.dataset.pa)}</b> будет записано как долг ученика, урок или аренда подтвердятся. Запись пойдёт на ваше имя: если долг не вернут, сумму удержат из вашей зарплаты.</p>
    <label>Комментарий: почему в долг и когда обещали вернуть</label><input id="c" maxlength="300">
    <button class="btn danger" id="go">Записать в долг</button><button class="btn ghost" id="no">Отмена</button>`, (el) => {
    q(el, "#no").onclick = closeSheet;
    q(el, "#go").onclick = async () => { if (!val(el, "#c").trim()) return toast("Напишите комментарий", true); await run(() => api("debt_add", { payment_id: b.dataset.pdebt, comment: val(el, "#c") }), "Записано в долг"); closeSheet(); done(); };
  }));
  root.querySelectorAll("[data-pno]").forEach((b) => b.onclick = () => sheet(`<h2>Отклонить чек</h2><label>Причина (увидит клиент)</label><input id="r" value="Сумма или получатель не совпадают"><button class="btn danger" id="go">Отклонить</button>`, (el) => {
    q(el, "#go").onclick = async () => { await run(() => api("payment_review", { id: b.dataset.pno, approve: false, reason: val(el, "#r") }), "Отклонено"); closeSheet(); done(); };
  }));
}


// Карточка платежа: открывается из уведомления «Новый чек» — что куплено, кто, чек и кнопки решения
async function paymentSheet(id) {
  sheet(`<p class="muted">Загрузка…</p>`);
  let d;
  try { d = await api("payment_card", { id }); }
  catch (e) { sheet(`<h2>Платёж</h2><p>${esc(e.message)}</p><button class="btn ghost" id="x">Понятно</button>`, (el) => q(el, "#x").onclick = closeSheet); return; }
  const p = d.payment, u = p.user;
  sheet(`<h2>${PURPOSE[p.purpose] || "Платёж"} · ${money(p.amount)}</h2>
    <p>${esc(uname(u))}${ulink(u)}${u && u.phone ? " · " + esc(u.phone) : ""}</p>
    ${d.lines.map((l) => `<p class="small">${esc(l)}</p>`).join("")}
    <p class="small muted">${fdt(p.created_at)}</p>
    ${d.receipt_is_image && d.receipt_url ? `<img class="rcpt" src="${esc(d.receipt_url)}" alt="Чек">` : ""}
    ${payActions(p)}
    <button class="btn ghost" id="x">Закрыть</button>`, (el) => {
    bindPayActions(el, () => { closeSheet(); if (S.tab === "admin") renderAdmin(); });
    q(el, "#x").onclick = closeSheet;
  });
}
// Переход из уведомления: pay:<id> — карточка платежа, adm:<раздел>[:<подраздел>] — раздел панели
function openGo(go) {
  const [kind, a, b] = String(go || "").split(":");
  if (kind === "pay" && a) return paymentSheet(a);
  const g = kind === "adm" && a ? gDef(a) : null;
  if (g) { S.tab = "admin"; adminGo(a, b && g.subs.some((x) => x[0] === b) ? b : undefined); }
}

// ---------- заявки ----------
function leadCard(x, stage) {
  return `<div class="card"><div class="row between"><b>${LEAD[x.type]}</b>${chip(x.status)}</div>
    <p>${esc(x.name)}${ulink(x.user)}${x.phone ? " · " + esc(x.phone) : ""}</p>${x.preferences ? `<p class="small muted pre">${esc(x.preferences)}</p>` : ""}
    <p class="small muted">${fdt(x.created_at)}</p>
    <label>Заметка менеджера</label><textarea data-note="${x.id}">${esc(x.manager_note || "")}</textarea>
    <div class="row wrap" style="margin-top:8px">
      ${stage !== "closed" ? `<button class="btn sm primary" data-lofr="${x.id}">Оформить запись</button>` : ""}
      ${stage === "new" ? `<button class="btn sm" data-lst="${x.id}" data-to="contacted">В обсуждение</button>` : ""}
      ${stage === "closed" ? `<button class="btn sm" data-lst="${x.id}" data-to="contacted">Вернуть в работу</button>` : `<button class="btn sm danger" data-lst="${x.id}" data-to="lost">Отказ</button>`}
      <button class="btn sm ghost" data-lnote="${x.id}">Сохранить заметку</button></div></div>`;
}
function bindLeads(box, leads) {
  const note = (id) => q(box, `[data-note="${id}"]`).value;
  box.querySelectorAll("[data-lst]").forEach((b) => b.onclick = async () => { const id = b.dataset.lst; await run(() => api("lead_update", { id, status: b.dataset.to, manager_note: note(id) }), b.dataset.to === "lost" ? "Перенесено в отказы" : "Готово"); renderAdmin(); });
  box.querySelectorAll("[data-lnote]").forEach((b) => b.onclick = async () => { const id = b.dataset.lnote; await run(() => api("lead_update", { id, manager_note: note(id) }), "Заметка сохранена"); });
  box.querySelectorAll("[data-lofr]").forEach((b) => b.onclick = () => { const x = leads.find((y) => y.id === b.dataset.lofr); offerBuilder({ student: x.user, lead_id: x.id, kind: LEAD_KIND[x.type] || "subscription" }); });
}

// ---------- карточки Обучения / Индивов / Аренды ----------
/** Строка о скидке: кто её оплачивает и согласился ли преподаватель */
function discLine(x) {
  if (!x || !(x.discount_amount > 0)) return "";
  const st = x.discount_by === "teacher" ? ({ pending: " · ждёт согласия преподавателя, пока платит школа", agreed: " · преподаватель согласен", declined: " · преподаватель отказался, платит школа" }[x.discount_status] || "") : "";
  return `<p class="small">${{ school: "Скидка от школы", teacher: "Скидка от преподавателя", promo: "Промо-ученик" }[x.discount_by] || "Скидка"}: −${money(x.discount_amount)}${st}</p>`;
}
function subCard(s, stage) {
  const trial = s.kind === "trial";
  return `<div class="card"><div class="row between"><b>${esc(uname(s.student))}</b>${chip(s.status)}</div>
    <p class="small">${trial ? "Пробный урок" : `Абонемент · ${s.day_pair === "mon_wed" ? "Пн+Ср" : "Вт+Чт"} ${s.start_hour}:00`} · ${esc(s.teacher && s.teacher.display_name)}</p>
    <p class="small muted">${ulink(s.student)}${s.student && s.student.phone ? " · " + esc(s.student.phone) : ""}${s.starts_on ? ` · с ${fdate(s.starts_on)}` : ""}</p>
    ${stage === "enrolled" ? `<p class="small muted">Прошло: ${s.used} · осталось: ${s.left} · переносов: ${s.transfers_used}${s.expires_on ? ` · до ${fdate(s.expires_on)}` : ""}</p>` : ""}
    ${s.booking ? `<p class="small">${{ free: "Бесплатная бронь (без предоплаты)", prepay_wait: `Интерес от другого ученика, ответ до ${s.contest_deadline ? fdt(s.contest_deadline) : "—"}`, prepaid: `Предоплата внесена, остаток до ${s.rest_due_at ? fdt(s.rest_due_at) : "—"}`, full: "Оплачено полностью" }[s.booking] || ""}</p>` : ""}
    ${discLine(s)}
    ${stage === "pay" ? payActions(s.payment) : ""}
    ${stage === "wait" ? `<p class="small muted">Оплачено${s.payment ? " " + money(s.payment.amount) : ""} · ждёт, пока освободится время. Старт ${s.starts_on ? fdate(s.starts_on) : "—"}</p>` : ""}
    ${stage === "closed" ? `<p class="small muted">${s.cancel_reason ? "Причина: " + esc(s.cancel_reason) + " · " : ""}${s.cancelled_at ? fdt(s.cancelled_at) : ""}</p>` : ""}
    <div class="row wrap" style="margin-top:8px">${!trial && ["pay", "enrolled"].includes(stage) ? `<button class="btn sm" data-swl="${s.id}" data-on="1">В лист ожидания</button>` : ""}${stage === "wait" ? `<button class="btn sm primary" data-swl="${s.id}" data-on="0">Вернуть в «Записаны»</button>` : ""}${stage !== "closed" ? `<button class="btn sm danger" data-scx="${s.id}">Отменить</button>` : ""}</div></div>`;
}
function lessonCard(l, stage) {
  const pay = l.payment;
  return `<div class="card"><div class="row between"><b>${fdt(l.starts_at)}–${ftime(l.ends_at)}</b>${chip(l.status)}</div>
    <p>${esc(uname(l.student))}${ulink(l.student)} → ${esc(l.teacher && l.teacher.display_name)}</p>
    <p class="small muted">${l.setup ? esc(l.setup.name) : ""}${!l.subscription_id && l.xfer_max != null ? ` · перенос: ${l.xfer_used}/${l.xfer_max}, штраф ${l.xfer_pct}%, срок ${l.xfer_days} дн.` : ""}</p>
    ${l.subscription_id ? "" : discLine(l)}
    ${stage === "pay" || (pay && pay.status !== "approved" && stage === "enrolled") ? payActions(pay) : (pay ? `<p class="small muted">Оплачено ${money(pay.amount)}</p>` : "")}
    ${!l.subscription_id && ["scheduled", "hold"].includes(l.status) ? `<button class="btn sm danger" data-lcx="${l.id}" style="margin-top:8px">Отменить</button>` : ""}</div>`;
}
function rentCard(r, stage) {
  const rq = r.requests || [];
  return `<div class="card"><div class="row between"><b>${fdt(r.starts_at)}–${ftime(r.ends_at)}</b><span>${rq.some((x) => x.status === "pending") ? '<span class="chip warn">нужен ответ</span> ' : ""}${chip(r.status)}</span></div>
    <p>${esc(uname(r.renter))}${ulink(r.renter)}${r.setup ? " · " + esc(r.setup.name) : ""} · ${money(r.amount)}</p>
    ${r.status === "hold" && r.hold_expires_at ? `<p class="small muted">Бронь держится до ${ftime(r.hold_expires_at)} — ждём чек.</p>` : ""}
    ${(r.extras || []).length ? `<p class="small">+ ${r.extras.map((x) => esc(x.name)).join(", ")}</p>` : ""}${r.note ? `<p class="small muted pre">${esc(r.note)}</p>` : ""}
    ${rq.length ? `<div style="margin-top:6px"><p class="small muted" style="margin:0 0 2px">Дополнительно</p>${rq.map((x) => `<div class="list-item"><div class="row between"><span>${reqIcon(x)} ${esc(x.text)}</span><button class="btn sm ${x.status === "pending" ? "primary" : "ghost"}" data-rq="${r.id}" data-ri="${x.id}">${x.status === "pending" ? "Ответить" : "Изменить"}</button></div>${x.answer ? `<p class="small muted" style="margin:2px 0 0">${esc(x.answer)}</p>` : ""}</div>`).join("")}</div>` : ""}
    ${stage !== "enrolled" || (r.payment && r.payment.status !== "approved") ? payActions(r.payment) : ""}
    ${stage === "enrolled" ? `${r.finished_at ? `<p class="small muted">🏁 Арендатор завершил в ${ftime(r.finished_at)}${(r.moves_used || 0) ? ` · переносов: ${r.moves_used}` : ""}</p>` : ((r.moves_used || 0) ? `<p class="small muted">Переносов: ${r.moves_used}</p>` : "")}
      ${r.rating ? `<p class="small" style="color:${r.rating <= 3 ? "var(--danger)" : "var(--accent)"}">${starsTxt(r.rating)}${r.rating_comment ? ` <span style="color:var(--text)">«${esc(r.rating_comment)}»</span>` : ""}</p>` : ""}` : ""}
    ${["hold", "pending", "confirmed"].includes(r.status) ? `<button class="btn sm danger" data-rcx="${r.id}" style="margin-top:8px">Отменить</button>` : ""}</div>`;
}
const closedRow = (title, who, when, reason, st) => `<div class="card"><div class="row between"><b>${title}</b>${st ? chip(st) : ""}</div><p>${who}</p><p class="small muted">${reason ? esc(reason) + " · " : ""}${when ? fdt(when) : ""}</p></div>`;
function refundCard(r) {
  return `<div class="card"><div class="row between"><b>${KIND[r.kind] || r.kind} · ${money(r.amount)}</b>${rchip(r.status)}</div>
    <p>${esc(uname(r.user))}${ulink(r.user)}${r.user && r.user.phone ? " · " + esc(r.user.phone) : ""}</p>
    ${r.reason ? `<p class="small muted">Причина: ${esc(r.reason)}</p>` : ""}<p class="small muted">Отменено ${fdt(r.created_at)}${r.sent_at ? ` · отправлено ${fdt(r.sent_at)}` : ""}</p>
    ${r.note ? `<p class="small">${esc(r.note)}</p>` : ""}
    ${r.status === "pending" ? `<div class="row wrap"><button class="btn sm primary" data-sent="${r.id}">Возврат сделан</button><button class="btn sm ghost" data-nn="${r.id}">Возврат не нужен</button></div>` : ""}
    ${r.status === "sent" ? `<p class="small">Клиент должен подтвердить получение в приложении.</p>` : ""}</div>`;
}
function bindRefunds(box) {
  box.querySelectorAll("[data-sent]").forEach((b) => b.onclick = () => sheet(`<h2>Возврат сделан</h2><label>Комментарий для клиента (необязательно)</label><input id="n" placeholder="Например: Kaspi перевод на +7…"><button class="btn primary" id="go">Отметить и уведомить клиента</button>`, (el) => {
    q(el, "#go").onclick = async () => { await run(() => api("refund_mark_sent", { id: b.dataset.sent, note: val(el, "#n") }), "Клиент получил уведомление"); closeSheet(); renderAdmin(); };
  }));
  box.querySelectorAll("[data-nn]").forEach((b) => b.onclick = () => sheet(`<h2>Возврат не нужен?</h2><p class="muted">Например, деньги так и не поступили.</p><label>Комментарий</label><input id="n"><button class="btn danger" id="go">Закрыть без возврата</button>`, (el) => {
    q(el, "#go").onclick = async () => { await run(() => api("refund_not_needed", { id: b.dataset.nn, note: val(el, "#n") }), "Закрыто"); closeSheet(); renderAdmin(); };
  }));
}
function refundsBlock(all, kinds) {
  const mine = all.filter((r) => kinds.includes(r.kind));
  const open = mine.filter((r) => ["pending", "sent"].includes(r.status)), done = mine.filter((r) => !["pending", "sent"].includes(r.status));
  return section("Возвраты", open.map(refundCard).join(""), open.length || null)
    + (done.length ? `<details class="card"><summary>Закрытые возвраты (${done.length})</summary>${done.map((r) => `<div class="list-item"><div class="row between"><span>${KIND[r.kind] || r.kind} · ${esc(uname(r.user))} · ${money(r.amount)}</span>${rchip(r.status)}</div><p class="small muted">${fdt(r.created_at)}</p></div>`).join("")}</details>` : "")
    + (!mine.length ? `<p class="muted">Возвратов по этому разделу не было.</p>` : "");
}

// «Заявки»: четыре подгруппы-вкладки, дальше обычная вкладка раздела
async function aPipe(box, stage, group) {
  if (stage !== "req") return pipeBody(box, stage, group);
  S.sub.rs ||= {};
  const keys = REQ_SUBS(group);
  if (!S.counts) { try { S.counts = await api("admin_counts"); } catch (_) {} }
  const cnt = (S.counts && S.counts[group]) || {};
  if (!keys.some(([k]) => k === S.sub.rs[group])) S.sub.rs[group] = "new";
  const cur = S.sub.rs[group];
  box.innerHTML = `<div class="seg sub" id="rs">${keys.map(([k, l]) => `<button data-r="${k}" class="${k === cur ? "on" : ""}">${l}${bd(cnt[k] || 0, k === "new" ? "acc" : "warn")}</button>`).join("")}</div><div id="pb"></div>`;
  box.querySelectorAll("[data-r]").forEach((b) => b.onclick = () => { S.sub.rs[group] = b.dataset.r; renderAdmin(); });
  return pipeBody(q(box, "#pb"), cur, group);
}
async function pipeBody(box, stage, group) {
  const kinds = REFUND_KINDS[group];
  const [d, refunds] = await Promise.all([api("pipeline", { group, stage }), stage === "closed" ? api("refunds_list", { all: true }) : []]);
  const leads = d.leads || [], subs = d.subs || [], lessons = d.lessons || [], rents = d.rentals || [], props = d.proposals || [], reqs = d.requests || [];
  let html = stage !== "closed" ? `<button class="btn primary" id="new">+ Новая запись</button>` : "";
  if (stage === "new") {
    html += section("Заявки", leads.map((x) => leadCard(x, stage)).join(""));
    if (!leads.length) html += empty("Новых заявок нет.");
  } else if (stage === "pay") {
    html += section(group === "course" ? "Ждут оплаты абонемента" : "", subs.map((s) => subCard(s, stage)).join(""));
    html += section(group === "course" ? "Доплаты за перенос" : "Ждут оплаты", lessons.map((l) => lessonCard(l, stage)).join(""));
    html += section(group === "rent" ? "Бронь ждёт оплаты или проверки чека" : "", rents.map((r) => rentCard(r, stage)).join(""));
    html += section("Предложения без ответа", props.map(propCard).join(""), props.length || null);
    if (!subs.length && !lessons.length && !rents.length && !props.length) html += empty("Никто не ждёт оплаты.");
  } else if (stage === "talk") {
    html += section("Заявки в обсуждении", leads.map((x) => leadCard(x, stage)).join(""));
    html += section("Заявки на индив ждут преподавателя", reqs.map(reqRowHtml).join(""), reqs.length || null);
    html += section(group === "rent" ? "Запросы «Дополнительно»: нужен ответ" : "", rents.map((r) => rentCard(r, stage)).join(""));
    html += section("Черновики предложений", props.map(propCard).join(""), props.length || null);
    if (!leads.length && !reqs.length && !rents.length && !props.length) html += empty("Сейчас ничего не обсуждается.");
  } else if (stage === "wait") {
    const bo = group === "course" ? await api("booking_overview") : { queue: [] };
    html += section("Очередь на время", (bo.queue || []).map((x) => `<div class="card"><div class="row between"><b>${esc(x.student)}</b><span class="small muted">${fdt(x.created_at)}</span></div><p class="small">${esc(x.teacher)} · ${x.day_pair === "mon_wed" ? "Пн+Ср" : "Вт+Чт"} ${x.start_hour}:00 · старт ${fdate(x.start_date)}</p></div>`).join(""), (bo.queue || []).length || null);
    html += subs.map((s) => subCard(s, stage)).join("");
    if (!subs.length && !(bo.queue || []).length) html += empty("Лист ожидания пуст. Сюда попадают оплаченные абонементы, которые стартуют позже: нужное время пока занято.");
  } else if (stage === "enrolled") {
    html += subs.map((s) => subCard(s, stage)).join("") + lessons.map((l) => lessonCard(l, stage)).join("") + rents.map((r) => rentCard(r, stage)).join("");
    if (!subs.length && !lessons.length && !rents.length) html += empty(group === "rent" ? "Подтверждённых броней нет." : "Записанных нет.");
    if (group === "indiv") html += `<p class="small muted">Показаны индивы за последние 14 дней и будущие.</p>`;
  } else {
    html += refundsBlock(refunds, kinds);
    const cl = leads.map((x) => leadCard(x, stage)).join("")
      + subs.map((s) => subCard(s, stage)).join("")
      + lessons.map((l) => closedRow(`${fdt(l.starts_at)}`, `${esc(uname(l.student))} → ${esc(l.teacher && l.teacher.display_name)}`, null, "", l.status)).join("")
      + rents.map((r) => closedRow(`${fdt(r.starts_at)}–${ftime(r.ends_at)}`, esc(uname(r.renter)), r.cancelled_at, r.cancel_reason, r.status)).join("");
    html += section("Отказы и отмены", cl);
    html += section("Предложения без ответа", props.map(propCard).join(""), props.length || null);
  }
  box.innerHTML = html;
  const nb = q(box, "#new"); if (nb) nb.onclick = () => offerBuilder({ kind: { course: "subscription", indiv: "indiv", rent: "rental" }[group] });
  bindOffers(box, props, reqs);
  box.querySelectorAll("[data-swl]").forEach((b) => b.onclick = async () => { await run(() => api("subscription_waitlist", { id: b.dataset.swl, on: b.dataset.on === "1" }), b.dataset.on === "1" ? "Перенесено в лист ожидания" : "Возвращено в «Записаны»"); renderAdmin(); });
  bindLeads(box, leads); bindPayActions(box); bindRefunds(box);
  box.querySelectorAll("[data-scx]").forEach((b) => {
    const s = subs.find((x) => x.id === b.dataset.scx);
    b.onclick = () => cancelSheet({
      grp: "course", title: s.kind === "trial" ? "Отменить пробный урок" : "Отменить абонемент", text: "Будущие уроки будут отменены.", payment: s.payment,
      suggest: s.payment ? Math.round(s.payment.amount * s.left / Math.max(1, s.lessons_total)) : 0,
      hint: s.kind === "trial" ? "" : `Неиспользовано уроков: ${s.left} из ${s.lessons_total}.`,
      go: (reason, refund_amount) => api("subscription_cancel", { id: s.id, reason, refund_amount }),
    });
  });
  box.querySelectorAll("[data-lcx]").forEach((b) => {
    const l = lessons.find((x) => x.id === b.dataset.lcx);
    b.onclick = () => cancelSheet({
      grp: "indiv", title: "Отменить индив", text: `${fdt(l.starts_at)} · ${esc(uname(l.student))}`, payment: l.payment, suggest: l.payment ? l.payment.amount : 0,
      hint: "Сумма возврата — на ваше усмотрение: можно удержать штраф по шкале отмен.",
      go: (reason, refund_amount) => api("lesson_cancel", { lesson_id: l.id, staff: true, reason, refund_amount }),
    });
  });
  box.querySelectorAll("[data-rcx]").forEach((b) => {
    const r = rents.find((x) => x.id === b.dataset.rcx);
    b.onclick = () => cancelSheet({
      grp: "rent", title: "Отменить бронь студии", text: `${fdt(r.starts_at)}–${ftime(r.ends_at)}, ${esc(uname(r.renter))}`,
      payment: r.payment ? { ...r.payment, amount: r.amount } : null, suggest: r.amount,
      go: (reason, refund_amount) => api("rental_cancel", { id: r.id, reason, refund_amount, staff: true }),
    });
  });
  box.querySelectorAll("[data-rq]").forEach((b) => b.onclick = () => {
    const r = rents.find((x) => x.id === b.dataset.rq), x = r.requests.find((y) => y.id === b.dataset.ri);
    sheet(`<h2>Запрос арендатора</h2><p>«${esc(x.text)}»</p><p class="small muted">${esc(uname(r.renter))} · ${fdt(r.starts_at)}–${ftime(r.ends_at)}</p>
      <label>Комментарий (необязательно)</label><input id="an" maxlength="300" value="${esc(x.answer || "")}" placeholder="Например: возьмём из кладовой / платно, 3 000 ₸">
      <div class="row" style="gap:8px;margin-top:12px"><button class="btn primary" id="yes" style="flex:1">✅ Есть</button><button class="btn danger" id="no" style="flex:1">❌ Нет</button></div>`, (el) => {
      const send = (status) => async () => { await run(() => api("rental_request_answer", { rental_id: r.id, request_id: x.id, status, answer: val(el, "#an") }), "Ответ отправлен"); closeSheet(); renderAdmin(); };
      q(el, "#yes").onclick = send("yes"); q(el, "#no").onclick = send("no");
    });
  });
}

// ---------- расписание ----------
async function aSched(box, mode) {
  S.sub.week ||= (() => { const t = localDate(); const w = wd(t); return addDays(t, w === 0 ? -6 : 1 - w); })();
  const from = S.sub.week, to = addDays(from, 6);
  const d = await api("schedule_range", { from, to });
  const lessons = (d.lessons || []).filter((l) => mode === "all" || (mode === "course" && l.subscription_id) || (mode === "indiv" && !l.subscription_id));
  const rentals = mode === "all" || mode === "rent" ? (d.rentals || []) : [];
  const tag = (t) => mode === "all" ? `<span class="chip">${t}</span> ` : "";
  let html = `<div class="row between"><button class="btn sm ghost" id="pw">←</button><b>${fdate(from).slice(0, 5)} – ${fdate(to).slice(0, 5)}</b><button class="btn sm ghost" id="nw">→</button></div>`;
  for (let i = 0; i < 7; i++) {
    const day = addDays(from, i);
    const ls = lessons.filter((l) => localDate(new Date(l.starts_at)) === day);
    const rs = rentals.filter((r) => localDate(new Date(r.starts_at)) === day);
    html += `<div class="day-head">${WD[wd(day)]} ${fdate(day).slice(0, 5)}</div>`;
    html += ls.map((l) => `<div class="list-item"><b>${ftime(l.starts_at)}</b> ${tag(l.subscription_id ? "Курс" : "Индив")}${esc(uname(l.student))} · ${esc(l.teacher && l.teacher.display_name)} <span class="small muted">${l.setup ? esc(l.setup.name) : ""}</span> ${chip(l.status)}</div>`).join("");
    html += rs.map((r) => `<div class="list-item"><b>${ftime(r.starts_at)}–${ftime(r.ends_at)}</b> ${tag("Аренда")}${mode === "all" ? "" : "Аренда · "}${esc(uname(r.renter))} <span class="small muted">${r.setup ? esc(r.setup.name) : ""}</span> ${chip(r.status)}</div>`).join("");
    if (!ls.length && !rs.length) html += `<p class="small muted">—</p>`;
  }
  box.innerHTML = html;
  q(box, "#pw").onclick = () => { S.sub.week = addDays(from, -7); renderAdmin(); };
  q(box, "#nw").onclick = () => { S.sub.week = addDays(from, 7); renderAdmin(); };
}

// ---------- сводка ----------
async function aHome(box) {
  const mr = monthRange(localDate().slice(0, 7));
  const [d, fin] = await Promise.all([api("admin_dashboard"), isOwner() ? api("finance_report", { from: mr[0], to: mr[1] }) : null]);
  const c = d.counts; S.counts = c; drawAdminSegs();
  const tile = (title, main, sub, g, s) => `<div class="stat tap" data-go="${g}:${s || ""}"><span class="muted small">${title}</span><b>${main}</b><span class="small muted">${sub}</span></div>`;
  const pick = (x) => x.new ? "new" : x.pay ? "pay" : x.talk ? "talk" : x.wait ? "wait" : x.closed ? "closed" : "new";
  const refTarget = c.course.closed ? ["course", "closed"] : c.indiv.closed ? ["indiv", "closed"] : c.rent.closed ? ["rent", "closed"] : c.certs.closed ? ["certs", "used"] : ["course", "closed"];
  box.innerHTML = `<div class="grid2">
    ${tile("Обучение", c.course.new + c.course.pay + c.course.talk + c.course.wait, `${c.course.new} новых · ${c.course.pay} ждут оплату · ${c.course.talk} обсуждаем`, "course", pick(c.course))}
    ${tile("Индивы", c.indiv.new + c.indiv.pay + c.indiv.talk + c.indiv.wait, `${c.indiv.new} новых · ${c.indiv.pay} ждут оплату · ${c.indiv.talk} обсуждаем`, "indiv", pick(c.indiv))}
    ${tile("Аренда зала", c.rent.new + c.rent.pay + c.rent.talk + c.rent.wait, `${c.rent.new} новых · ${c.rent.pay} ждут оплату · ${c.rent.talk} обсуждаем`, "rent", pick(c.rent))}
    ${tile("Возвраты", c.refunds, "нужно вернуть или дождаться", refTarget[0], refTarget[1])}
    ${tile("Склад", c.stock.gear + c.stock.sale + c.stock.merch, `${c.open_equipment} заявок по технике · ${c.issues} замечаний · ${c.stock.sale + c.stock.merch} заказов`, "stock", c.stock.gear ? "gear" : c.stock.sale ? "sale" : c.stock.merch ? "merch" : "gear")}
    ${tile("Сертификаты", c.certs.active, "ждут проверки оплаты", "certs", "active")}</div>
    ${fin ? `<h2>Этот месяц</h2><div class="grid2">
      <div class="stat tap" data-go="report:income"><span class="muted small">Доход</span><b>${money(fin.income.net)}</b></div>
      <div class="stat tap" data-go="report:expense"><span class="muted small">Расход</span><b>${money(fin.expense.total)}</b></div></div>
      <div class="stat tap" data-go="report:profit" style="margin-top:10px"><span class="muted small">Прибыль</span><b style="color:${fin.profit < 0 ? "var(--danger)" : "var(--accent)"}">${money(fin.profit)}</b></div>` : ""}
    <button class="btn primary" id="new" style="margin-top:14px">+ Новая запись</button>
    <h2>Сегодня</h2>
    ${(d.today_lessons || []).map((l) => `<div class="card"><div class="row between"><b>${ftime(l.starts_at)}</b>${chip(l.status)}</div><p>${esc(uname(l.student))} → ${esc(l.teacher && l.teacher.display_name)}</p><p class="small muted">${l.setup ? esc(l.setup.name) : ""}</p></div>`).join("")}
    ${(d.today_rentals || []).map((r) => `<div class="card"><div class="row between"><b>Аренда ${ftime(r.starts_at)}–${ftime(r.ends_at)}</b>${chip(r.status)}</div><p>${esc(uname(r.renter))}${r.setup ? ` <span class="small muted">· ${esc(r.setup.name)}</span>` : ""}</p></div>`).join("")}
    ${!(d.today_lessons || []).length && !(d.today_rentals || []).length ? `<p class="muted">Сегодня пусто.</p>` : ""}`;
  box.querySelectorAll("[data-go]").forEach((b) => b.onclick = () => { const [g, s] = b.dataset.go.split(":"); adminGo(g, s); });
  q(box, "#new").onclick = () => offerBuilder({});
}

// ---------- запись на урок: то же окно, что и «Новая запись» ----------
function enrollSheet(pre) { return offerBuilder({ ...pre, kind: pre.kind === "weekend" ? "indiv" : pre.kind }); }

// ---------- отмены ----------
function cancelSheet({ title, text, payment, suggest, hint, go, grp }) {
  const paid = payment && ["approved", "pending"].includes(payment.status);
  sheet(`<h2>${title}</h2><p class="muted">${text || ""}</p>
    <label>Причина (увидит клиент)</label><input id="rs" placeholder="Например: по просьбе клиента">
    ${paid ? `<div class="card" style="background:var(--card2)"><p>Оплачено: <b>${money(payment.amount)}</b>${payment.status === "pending" ? " (чек на проверке)" : ""}</p>${hint ? `<p class="small muted">${hint}</p>` : ""}
      <label>Сумма возврата, ₸ (0 — без возврата)</label><input id="ra" type="number" min="0" max="${payment.amount}" value="${suggest}"></div>`
      : `<p class="small muted">Оплаты не было — возврат не нужен.</p>`}
    <button class="btn danger" id="go">Отменить</button><button class="btn ghost" id="no">Назад</button>`, (el) => {
    q(el, "#no").onclick = closeSheet;
    q(el, "#go").onclick = async () => {
      const r = await run(() => go(val(el, "#rs"), paid ? val(el, "#ra") : 0), "Отменено");
      closeSheet();
      if (r && r.refund && r.refund.status === "pending" && grp) { toast("Возврат добавлен в «Отказы и возвраты»"); S.sub.gs ||= {}; S.sub.g = grp; S.sub.gs[grp] = "closed"; }
      renderAdmin();
    };
  });
}
