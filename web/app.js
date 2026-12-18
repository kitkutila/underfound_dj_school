/* UNDERFOUND — Telegram Mini App школы диджеинга */
const API = "https://wuzbafxpjpnjbjlsjmhf.supabase.co/functions/v1/api";
const tg = window.Telegram && window.Telegram.WebApp;
const S = { me: null, teacher: null, settings: null, info: null, tab: "home", sub: {} };
const $app = document.getElementById("app");
const $tabs = document.getElementById("tabs");

// ---------- утилиты ----------
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (n) => (Number(n) || 0).toLocaleString("ru-RU") + " ₸";
const TZ = "Asia/Almaty";
const fdt = (iso) => new Date(iso).toLocaleString("ru-RU", { timeZone: TZ, weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const ftime = (iso) => new Date(iso).toLocaleTimeString("ru-RU", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
const fday = (iso) => new Date(iso).toLocaleDateString("ru-RU", { timeZone: TZ, weekday: "long", day: "numeric", month: "long" });
const fdate = (d) => d ? d.split("-").reverse().join(".") : "";
const localDate = (d = new Date()) => new Date(d.getTime() + 5 * 3600e3).toISOString().slice(0, 10);
const addDays = (date, n) => { const d = new Date(date + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const wd = (date) => new Date(date + "T00:00:00Z").getUTCDay();
const WD = ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"];
const uname = (u) => u ? ([u.first_name, u.last_name].filter(Boolean).join(" ") || (u.username ? "@" + u.username : "Без имени")) : "—";
const ulink = (u) => u && u.username ? ` <a href="#" data-open="https://t.me/${esc(u.username)}">@${esc(u.username)}</a>` : "";
const has = (...r) => S.me && r.some((x) => S.me.roles.includes(x));
const ROLE_ORDER = ["owner", "admin", "teacher", "student"];
const ROLE_NAME = { owner: "Фаундер", admin: "Администратор", teacher: "Преподаватель", student: "Резидент", guest: "Гость" };
const ROLE_HINT = { owner: "Всё: деньги, настройки, доступы", admin: "Записи, цены, оплаты", teacher: "Мои уроки и резиденты", student: "Расписание, витрина, покупки", guest: "Школа и запись" };
// Роли для входа. У сотрудника без покупок есть вход «Резидент» — он ведёт на окно первой покупки (гость).
const myRoles = () => {
  const r = ROLE_ORDER.filter((x) => S.me.roles.includes(x));
  if (!r.length) return ["guest"];
  if (!r.includes("student")) r.push("guest");
  return r;
};
const roleLabel = (r) => r === "guest" && myRoles().length > 1 ? "Резидент" : ROLE_NAME[r];
const roleHint = (r) => r === "guest" && myRoles().length > 1 ? "Пока нет покупок — пробный урок, аренда, сертификат" : ROLE_HINT[r];
function drawRoleBar() {
  const bar = document.getElementById("rolebar");
  if (!S.me || myRoles().length < 2 || !S.role) { bar.className = ""; bar.innerHTML = ""; return; }
  bar.className = "on";
  bar.innerHTML = `<span class="small muted">Вы вошли как</span><button id="rb">${roleLabel(S.role)} · сменить ⇄</button>`;
  bar.querySelector("#rb").onclick = () => { haptic(); rolePicker(); };
}
const haptic = (t = "light") => { try { tg.HapticFeedback.impactOccurred(t); } catch (_) {} };

async function api(action, params = {}) {
  const r = await fetch(API, {
    method: "POST",
    headers: { "content-type": "application/json", "x-init-data": tg ? tg.initData : "" },
    body: JSON.stringify({ action, params }),
  });
  const j = await r.json().catch(() => ({ ok: false, error: "Сервер недоступен" }));
  if (!j.ok) throw new Error(j.error || "Ошибка");
  return j.data;
}
let toastT;
function toast(msg, err = false) {
  const t = document.getElementById("toast");
  t.textContent = msg; t.className = "toast" + (err ? " err" : "");
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.add("hidden"), 2600);
  if (err) { try { tg.HapticFeedback.notificationOccurred("error"); } catch (_) {} }
}
async function run(fn, okMsg) {
  try { const r = await fn(); if (okMsg) toast(okMsg); return r; } catch (e) { toast(e.message, true); throw e; }
}
function sheet(html, mount) {
  const el = document.getElementById("sheet");
  el.querySelector(".sheet-body").innerHTML = html;
  el.classList.remove("hidden");
  el.querySelector(".sheet-bg").onclick = closeSheet;
  bindLinks(el);
  if (mount) mount(el.querySelector(".sheet-body"));
}
function closeSheet() { document.getElementById("sheet").classList.add("hidden"); }
function bindLinks(root) {
  root.querySelectorAll("[data-open]").forEach((a) => a.onclick = (e) => { e.preventDefault(); const u = a.dataset.open; if (tg && u.startsWith("https://t.me/")) tg.openTelegramLink(u); else if (tg) tg.openLink(u); else window.open(u); });
}
const q = (root, sel) => root.querySelector(sel);
const val = (root, sel) => (root.querySelector(sel) || {}).value;

function pickFile(accept = "image/*,application/pdf", multiple = false) {
  return new Promise((resolve) => {
    const inp = document.createElement("input");
    inp.type = "file"; inp.accept = accept; inp.multiple = multiple;
    inp.onchange = async () => {
      const files = [...inp.files];
      const out = [];
      for (const f of files) out.push(await readFile(f));
      resolve(multiple ? out : out[0]);
    };
    inp.click();
  });
}
function readFile(f) {
  return new Promise((resolve) => {
    if (f.type.startsWith("image/")) {
      const img = new Image(); const url = URL.createObjectURL(f);
      img.onload = () => {
        const k = Math.min(1, 1600 / Math.max(img.width, img.height));
        const c = document.createElement("canvas"); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        resolve({ data: c.toDataURL("image/jpeg", 0.82), mime: "image/jpeg", preview: c.toDataURL("image/jpeg", 0.5) });
        URL.revokeObjectURL(url);
      };
      img.src = url;
    } else {
      const r = new FileReader(); r.onload = () => resolve({ data: r.result, mime: f.type || "application/pdf" }); r.readAsDataURL(f);
    }
  });
}

const STATUS = {
  awaiting_receipt: ["ждём чек", "warn"], pending: ["на проверке", "acc"], approved: ["оплачено", "ok"], rejected: ["чек отклонён", "bad"], cancelled: ["отменён", ""],
  pending_payment: ["ждёт оплаты", "warn"], active: ["активен", "ok"], finished: ["завершён", ""],
  scheduled: ["запланирован", "acc"], hold: ["ждёт доплаты", "warn"], done: ["проведён", "ok"], no_show: ["не пришёл", "bad"], burned: ["сгорел", "bad"], moved: ["перенесён", ""],
  confirmed: ["подтверждена", "ok"], expired: ["истекла", ""],
  new: ["новая", "acc"], contacted: ["связались", "warn"], converted: ["купил", "ok"], lost: ["отказ", ""],
  open: ["открыт", "warn"], in_progress: ["в работе", "acc"], redeemed: ["использован", ""],
};
const chip = (s) => { const [t, c] = STATUS[s] || [s, ""]; return `<span class="chip ${c}">${esc(t)}</span>`; };
const PURPOSE = { product: "Покупка", trial: "Пробный урок", subscription: "Абонемент", transfer_fee: "Доплата за перенос", rental: "Аренда студии", certificate: "Сертификат", weekend_lesson: "Урок Пт–Вс" };
const LEAD = { trial: "Пробный урок", waitlist: "Лист ожидания", weekend_lesson: "Урок в Пт–Вс" };

// ---------- оплата ----------
function payBlock(p) {
  if (!p) return "";
  const canUpload = ["awaiting_receipt", "rejected"].includes(p.status);
  return `<div class="card" style="background:var(--card2)">
    <div class="row between"><b>${money(p.amount)}</b>${chip(p.status)}</div>
    ${p.reject_reason && p.status === "rejected" ? `<p class="small" style="color:var(--danger)">Причина: ${esc(p.reject_reason)}</p>` : ""}
    ${canUpload ? `<p class="small muted pre">${esc(S.settings.payment.details)}</p><button class="btn primary" data-upload="${p.id}">Загрузить чек</button>` : ""}
    ${p.status === "pending" ? `<p class="small muted">Администратор проверит чек и пришлёт уведомление.</p>` : ""}
  </div>`;
}
function bindPay(root, after) {
  root.querySelectorAll("[data-upload]").forEach((b) => b.onclick = () => uploadReceipt(b.dataset.upload, after));
}
async function ensureOffer() {
  if ((S.me.offer_version || 0) >= S.settings.offer.version) return true;
  return new Promise((resolve) => {
    sheet(`<h2>Оферта</h2><div class="card pre small" style="max-height:50vh;overflow:auto">${esc(S.settings.offer.text)}</div>
      <button class="btn primary" id="acc">Принимаю условия</button><button class="btn ghost" id="no">Отмена</button>`, (el) => {
      q(el, "#acc").onclick = async () => { await run(() => api("accept_offer")); S.me.offer_version = S.settings.offer.version; closeSheet(); resolve(true); };
      q(el, "#no").onclick = () => { closeSheet(); resolve(false); };
    });
  });
}
async function uploadReceipt(paymentId, after) {
  if (!(await ensureOffer())) return;
  const f = await pickFile();
  if (!f) return;
  toast("Загружаем чек…");
  const r = await run(() => api("payment_upload", { payment_id: paymentId, file: f.data, mime: f.mime }), "Чек отправлен на проверку");
  if (r && r.duplicate) toast("Этот чек уже загружали раньше — администратор проверит", true);
  closeSheet();
  if (after) after(); else render();
}

// ---------- навигация ----------
function tabsFor() {
  const T = {
    guest: [["home", "◎", "Школа"], ["rent", "◷", "Аренда"]],
    student: [["sched", "♫", "Расписание"], ["shop", "✦", "Витрина"]],
    teacher: [["teacher", "♪", "Расписание"]],
    admin: [["admin", "⚙", "Панель"]],
    owner: [["admin", "⚙", "Панель"]],
  }[S.role] || [];
  return [...T, ["me", "◉", "Я"]];
}
function rolePicker() {
  $tabs.innerHTML = "";
  const bar = document.getElementById("rolebar"); bar.className = ""; bar.innerHTML = "";
  $app.innerHTML = `<div class="splash" style="min-height:60vh"><div class="logo">UNDER<span>FOUND</span></div><p class="muted">Зайти как</p></div>
    ${myRoles().map((r) => `<button class="btn ${r === myRoles()[0] ? "primary" : ""}" data-role="${r}" style="text-align:left;padding:14px 16px"><b>${roleLabel(r)}</b><br><span class="small" style="opacity:.7;font-weight:500">${roleHint(r)}</span></button>`).join("")}`;
  $app.querySelectorAll("[data-role]").forEach((b) => b.onclick = () => { haptic(); startRole(b.dataset.role); });
}
function startRole(role) {
  S.role = role; S.sub = {};
  S.tab = tabsFor()[0][0];
  render(); window.scrollTo(0, 0);
}
function drawTabs() {
  $tabs.innerHTML = tabsFor().map(([id, i, l]) => `<button data-tab="${id}" class="${S.tab === id ? "on" : ""}"><span class="i">${i}</span>${l}</button>`).join("");
  $tabs.querySelectorAll("button").forEach((b) => b.onclick = () => { S.tab = b.dataset.tab; haptic(); render(); window.scrollTo(0, 0); });
}
async function render() {
  drawTabs(); drawRoleBar();
  if (S.tab === "rent" && S.role === "student") $tabs.querySelector(`[data-tab="${S.sub.rentBack === "sched" ? "sched" : "shop"}"]`)?.classList.add("on");
  const fn = { home: renderHome, lessons: renderSchedule, sched: renderSchedule, shop: renderShop, rent: renderRent, teacher: renderTeacher, admin: renderAdmin, me: renderMe }[S.tab] || renderHome;
  try { await fn(); bindLinks($app); } catch (e) { $app.innerHTML = `<div class="card">Ошибка: ${esc(e.message)}</div>`; }
}
// Сохранение прокрутки горизонтальных строк кнопок при перерисовке
const saveSegs = () => [...document.querySelectorAll("#app .seg")].map((s) => s.scrollLeft);
function restoreSegs(prev) {
  document.querySelectorAll("#app .seg").forEach((s, i) => {
    if (prev[i] != null) s.scrollLeft = prev[i];
    const on = s.querySelector("button.on");
    if (on) {
      const l = on.offsetLeft - s.offsetLeft, r = l + on.offsetWidth;
      if (l < s.scrollLeft) s.scrollLeft = l - 8;
      else if (r > s.scrollLeft + s.clientWidth) s.scrollLeft = r - s.clientWidth + 8;
    }
  });
}
const loading = () => { $app.innerHTML = `<div class="splash"><div class="muted">Загрузка…</div></div>`; };

// ================= ШКОЛА (гость) =================
async function renderHome() {
  const s = S.settings, p = s.prices, info = S.info;
  const open = (await api("my_payments").catch(() => [])).filter((x) => ["awaiting_receipt", "rejected", "pending"].includes(x.status));
  const teachers = (info.teachers || []).map((t) => {
    const setup = (info.setups || []).find((x) => x.id === t.setup_id);
    const links = (t.mix_links || "").split(/\s+/).filter((x) => x.startsWith("http"));
    return `<div class="card"><h3>${esc(t.display_name)}</h3>${t.style ? `<div class="chip acc">${esc(t.style)}</div>` : ""}
      ${setup ? `<p class="small muted">Сетап: ${esc(setup.name)}</p>` : ""}${t.bio ? `<p>${esc(t.bio)}</p>` : ""}
      ${links.map((l, i) => `<a href="#" data-open="${esc(l)}" class="small">Микс ${i + 1}</a>`).join(" · ")}</div>`;
  }).join("");
  $app.innerHTML = `
    <div class="hero"><div class="logo">UNDER<span>FOUND</span></div><p class="muted">${esc(s.school.about)}</p></div>
    ${open.map((x) => `<div class="card" style="border-color:#3d4d10"><b>${PURPOSE[x.purpose]}</b>${payBlock(x)}</div>`).join("")}
    <button class="btn primary" id="trial">Записаться на пробный урок · ${money(p.lesson * p.trial_pct / 100)}</button>
    <div class="grid2"><button class="btn" id="wait">Лист ожидания</button><button class="btn" id="weekend">Урок в Пт–Вс</button></div>
    <h2>Цены</h2>
    <div class="card">
      <div class="row between list-item"><span>Пробный урок</span><b>${money(p.lesson * p.trial_pct / 100)}</b></div>
      <div class="row between list-item"><span>Абонемент: 8 уроков, 1 месяц</span><b>${money(p.subscription)}</b></div>
      <div class="row between list-item"><span>Урок в Пт–Вс</span><b>от ${money(p.weekend_lesson)}</b></div>
      <div class="row between list-item"><span>Аренда студии, час</span><b>${money(p.rental_hour)}</b></div>
      <p class="small muted">В абонементе 1 бесплатный перенос и 1 перенос с доплатой ${p.transfer_fee_pct}% от урока. Перенос — не позже чем за ${s.schedule.transfer_notice_hours} ч, иначе урок сгорает.</p>
    </div>
    ${teachers ? `<h2>Преподаватели</h2>${teachers}` : ""}
    <h2>Подарочный сертификат</h2>
    <div class="grid2"><button class="btn" id="certbuy">Купить</button><button class="btn" id="certuse">Активировать</button></div>
    <h2>Контакты</h2><div class="card"><p>${esc(s.school.address)}</p><p class="muted">${esc(s.school.contacts)}</p></div>`;
  bindPay($app);
  q($app, "#trial").onclick = () => leadForm("trial");
  q($app, "#wait").onclick = () => leadForm("waitlist");
  q($app, "#weekend").onclick = () => leadForm("weekend_lesson");
  q($app, "#certbuy").onclick = certBuy;
  q($app, "#certuse").onclick = certRedeem;
}
function leadForm(type) {
  const hint = { trial: "Удобные дни (Пн+Ср или Вт+Чт), время, музыкальный стиль, опыт", waitlist: "Когда вам удобно заниматься, какой стиль и преподаватель", weekend_lesson: "Какой день и время в Пт–Вс, что хотите разобрать" }[type];
  sheet(`<h2>${LEAD[type]}</h2>
    <label>Имя</label><input id="n" value="${esc(uname(S.me) === "Без имени" ? "" : uname(S.me))}">
    <label>Телефон</label><input id="ph" type="tel" placeholder="+7…" value="${esc(S.me.phone || "")}">
    <label>Пожелания</label><textarea id="pr" placeholder="${esc(hint)}"></textarea>
    <button class="btn primary" id="go">Отправить</button>
    <p class="small muted">Менеджер свяжется с вами в Telegram и подберёт время.</p>`, (el) => {
    q(el, "#go").onclick = async () => {
      if (!val(el, "#ph")) return toast("Укажите телефон", true);
      await run(() => api("lead_create", { type, name: val(el, "#n"), phone: val(el, "#ph"), preferences: val(el, "#pr") }), "Заявка отправлена");
      closeSheet();
    };
  });
}
function certBuy() {
  const p = S.settings.prices;
  sheet(`<h2>Подарочный сертификат</h2>
    <label>Что дарим</label><select id="k"><option value="trial">Пробный урок · ${money(p.lesson * p.trial_pct / 100)}</option><option value="subscription">Абонемент · ${money(p.subscription)}</option><option value="amount">Сумма</option></select>
    <div id="sum" style="display:none"><label>Сумма, ₸</label><input id="v" type="number" min="5000" step="1000" value="20000"></div>
    <label>Кому (имя)</label><input id="r">
    <button class="btn primary" id="go">Оформить</button><div id="pay"></div>`, (el) => {
    q(el, "#k").onchange = () => q(el, "#sum").style.display = val(el, "#k") === "amount" ? "" : "none";
    q(el, "#go").onclick = async () => {
      const r = await run(() => api("cert_buy", { kind: val(el, "#k"), value: val(el, "#v"), recipient_name: val(el, "#r") }));
      q(el, "#go").remove();
      q(el, "#pay").innerHTML = `<p>Оплатите и загрузите чек. Код сертификата придёт в бот после проверки.</p>${payBlock(r.payment)}`;
      bindPay(el);
    };
  });
}
const CERT_KIND = { trial: "Пробный урок", subscription: "Абонемент · 8 уроков", amount: "Сертификат на сумму" };
const certLink = (code) => S.settings.bot ? `https://t.me/${S.settings.bot}?start=cert_${code}` : "";
function qrImg(text, size = 5) {
  try { const qr = qrcode(0, "M"); qr.addData(text); qr.make(); return `<img src="${qr.createDataURL(size, 8)}" alt="QR" style="width:180px;height:180px;border-radius:12px;background:#fff">`; }
  catch (_) { return ""; }
}
function certCard(c, withQr = true) {
  const link = certLink(c.code);
  return `<div style="border-radius:20px;padding:20px;background:radial-gradient(120% 120% at 100% 0%,#2b3a00 0%,#151518 60%);border:1px solid #3d4d10;text-align:center">
    <div class="logo" style="font-size:22px">UNDER<span>FOUND</span></div>
    <p class="small muted" style="margin:2px 0 14px">Подарочный сертификат</p>
    <h2 style="margin:0">${CERT_KIND[c.kind]}</h2>
    <div style="font:700 30px 'Space Grotesk';color:var(--accent);margin:6px 0">${money(c.value)}</div>
    ${c.recipient_name ? `<p>Для: <b>${esc(c.recipient_name)}</b></p>` : ""}${c.recipient_username ? `<p class="muted">@${esc(c.recipient_username)}</p>` : ""}
    ${withQr && link ? `<div style="margin:14px 0">${qrImg(link)}</div>` : ""}
    <p><code style="font-size:16px;letter-spacing:.06em">${esc(c.code)}</code></p>
    ${c.expires_on ? `<p class="small muted">Действует до ${fdate(c.expires_on)}</p>` : ""}</div>`;
}
function certShareSheet(c) {
  const link = certLink(c.code);
  const text = `🎁 Подарочный сертификат UNDERFOUND${c.recipient_name ? ` для ${c.recipient_name}` : ""}: ${CERT_KIND[c.kind].toLowerCase()}. Открой и выбери время:`;
  sheet(`${certCard(c)}
    <p class="small muted center" style="margin-top:10px">По ссылке получатель попадёт в бот, откроет сертификат и выберет время.</p>
    <button class="btn primary" id="sh">Поделиться в Telegram</button><button class="btn" id="cp">Скопировать ссылку</button>`, (el) => {
    q(el, "#sh").onclick = () => { const u = `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(text)}`; if (tg) tg.openTelegramLink(u); else window.open(u); };
    q(el, "#cp").onclick = async () => { try { await navigator.clipboard.writeText(link); toast("Ссылка скопирована"); } catch (_) { sheet(`<p>Скопируйте ссылку:</p><input value="${esc(link)}" readonly onclick="this.select()">`); } };
  });
}
async function certViewSheet(code) {
  sheet(`<p class="muted">Открываем сертификат…</p>`);
  let c;
  try { c = await api("cert_view", { code }); } catch (e) { sheet(`<h2>Сертификат</h2><p>${esc(e.message)}</p>`); return; }
  let body = "";
  if (c.status === "redeemed" && c.mine) body = `<div class="card"><p>Вы выбрали время: <b>${c.preferred_at ? fdt(c.preferred_at) : "—"}</b></p><p class="small muted">Администратор подтвердит запись и напишет вам в Telegram.</p></div>`;
  else if (c.status === "redeemed") body = `<p class="muted">Этот сертификат уже использован.</p>`;
  else if (c.status === "expired") body = `<p class="muted">Срок действия сертификата истёк.</p>`;
  else if (c.status !== "active") body = `<p class="muted">Сертификат пока не активен.</p>`;
  else if (c.for_other) body = `<div class="card"><p>Сертификат выписан на <b>@${esc(c.recipient_username)}</b>.</p><p class="small muted">Откройте ссылку из Telegram-аккаунта получателя.</p></div>`;
  else body = `<button class="btn primary" id="pick">Выбрать время</button>`;
  sheet(certCard(c, false) + `<div style="margin-top:12px">${body}</div><div id="slots"></div>`, (el) => {
    const pk = q(el, "#pick"); if (!pk) return;
    pk.onclick = async () => {
      pk.remove(); q(el, "#slots").innerHTML = `<p class="muted">Ищем свободное время…</p>`;
      const r = await run(() => api("cert_slots", { code }));
      if (!r.slots.length) { q(el, "#slots").innerHTML = `<p>Свободного времени в ближайшие 3 недели нет — напишите администратору.</p>`; return; }
      const byDay = {}; for (const s of r.slots) (byDay[fday(s.starts_at)] ||= []).push(s);
      let chosen = null;
      q(el, "#slots").innerHTML = `<h3>Когда удобно?</h3>${Object.entries(byDay).map(([d, arr]) => `<div class="day-head">${d}</div><div class="slots">${arr.map((s) => `<button class="slot" data-st="${s.starts_at}">${ftime(s.starts_at)}</button>`).join("")}</div>`).join("")}
        <label>Телефон</label><input id="ph" type="tel" placeholder="+7…" value="${esc(S.me.phone || "")}">
        <label>Комментарий (опыт, стиль, пожелания)</label><textarea id="cm"></textarea>
        <button class="btn primary" id="ok" disabled>Подтвердить время</button>`;
      el.querySelectorAll("[data-st]").forEach((b) => b.onclick = () => { chosen = b.dataset.st; el.querySelectorAll(".slot").forEach((x) => x.classList.remove("on")); b.classList.add("on"); q(el, "#ok").disabled = false; haptic(); });
      q(el, "#ok").onclick = async () => {
        if (!val(el, "#ph")) return toast("Укажите телефон", true);
        await run(() => api("cert_claim_time", { code, starts_at: chosen, phone: val(el, "#ph"), comment: val(el, "#cm") }), "Время выбрано!");
        certViewSheet(code);
      };
    };
  });
}
function certRedeem() {
  sheet(`<h2>Активировать сертификат</h2><label>Код</label><input id="c" placeholder="UF-XXXX-XXXX" style="text-transform:uppercase">
    <button class="btn primary" id="go">Активировать</button>`, (el) => {
    q(el, "#go").onclick = () => { const c = val(el, "#c").trim(); if (c) certViewSheet(c); };
  });
}

// ================= ВИТРИНА (резидент) =================
async function renderShop() {
  const p = S.settings.prices, sc = S.settings.schedule;
  const products = await api("products_list").catch(() => []);
  const merch = products.filter((x) => x.category === "merch"), shop = products.filter((x) => x.category === "shop");
  $app.innerHTML = `<h1>Витрина</h1>
    <div class="card tap" id="extra"><h3>Дополнительный урок</h3><p class="muted small">Индивидуально с преподавателем в Пт–Вс, от ${money(p.weekend_lesson)}. Оставьте заявку — менеджер подберёт время.</p></div>
    <div class="card tap" id="rent"><h3>Аренда студии</h3><p class="muted small">Почасово в Пт–Вс, ${money(p.rental_hour)}/час, от ${sc.min_rental_hours} ч. Практика, запись миксов, подготовка к сетам.</p></div>
    <div class="card tap" id="cert"><h3>Подарочный сертификат</h3><p class="muted small">Пробный урок, абонемент или любая сумма.</p></div>
    ${merch.length ? `<div class="card tap" id="merch"><h3>Мерч</h3><p class="muted small">${merch.length} ${merch.length === 1 ? "товар" : "товара"} UNDERFOUND</p></div>` : ""}
    ${shop.length ? `<div class="card tap" id="store"><h3>Магазин</h3><p class="muted small">${shop.length} ${shop.length === 1 ? "товар" : "товара"}</p></div>` : ""}`;
  q($app, "#extra").onclick = () => leadForm("weekend_lesson");
  q($app, "#rent").onclick = () => { S.sub.rentBack = "shop"; S.tab = "rent"; render(); window.scrollTo(0, 0); };
  q($app, "#cert").onclick = certBuy;
  const m = q($app, "#merch"); if (m) m.onclick = () => productsSheet("Мерч", merch);
  const s = q($app, "#store"); if (s) s.onclick = () => productsSheet("Магазин", shop);
}
function productsSheet(title, items) {
  sheet(`<h2>${title}</h2>${items.map((x) => `<div class="card">
      ${x.image_url ? `<img src="${esc(x.image_url)}" alt="" style="width:100%;aspect-ratio:1;object-fit:cover;border-radius:12px;margin-bottom:10px">` : ""}
      <div class="row between"><h3 style="margin:0">${esc(x.title)}</h3><b>${money(x.price)}</b></div>
      ${x.description ? `<p class="small muted">${esc(x.description)}</p>` : ""}
      <button class="btn primary" data-buy="${x.id}">Купить</button></div>`).join("")}`, (el) => {
    el.querySelectorAll("[data-buy]").forEach((b) => b.onclick = async () => {
      if (!(await ensureOffer())) return;
      const x = items.find((i) => i.id === b.dataset.buy);
      const r = await run(() => api("product_buy", { id: x.id }));
      sheet(`<h2>${esc(x.title)}</h2><p>Оплатите и загрузите чек. После подтверждения заберите заказ в студии.</p>${payBlock(r.payment)}`, (e2) => bindPay(e2));
    });
  });
}

// ================= РЕЗИДЕНТ: КУРС / ИНДИВЫ =================
const hrsTxt = (h) => `${String(Math.round(h * 100) / 100).replace(".", ",")} ч`;
const lessonHours = (l) => (new Date(l.ends_at) - new Date(l.starts_at)) / 3600e3;
const bufMs = () => ((S.settings.schedule.rental_buffer_minutes ?? 10) * 60e3);
const rentalHours = (r) => Math.round((new Date(r.ends_at) - new Date(r.starts_at) + bufMs()) / 3600e3);
const kv = (rows) => `<div class="kv">${rows.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join("")}</div>`;
const lessonUpcoming = (l) => ["scheduled", "hold"].includes(l.status) && new Date(l.starts_at).getTime() > Date.now() - 2 * 3600e3;
const pastLessonsHtml = (past, title) => past.length ? `<details class="card"><summary>${title} (${past.length})</summary>${past.map((l) => `<div class="list-item"><div class="row between"><span>${fdt(l.starts_at)}</span>${chip(l.status)}</div>
  ${l.teacher_note ? `<p class="pre">${esc(l.teacher_note)}</p>` : ""}${l.homework ? `<p class="pre"><b>Домашка:</b> ${esc(l.homework)}</p>` : ""}</div>`).join("")}</details>` : "";

async function renderCourse(box) {
  box.innerHTML = `<p class="muted">Загрузка…</p>`;
  const d = await api("my_student");
  const subs = d.subscriptions || [];
  const lessons = (d.lessons || []).filter((l) => l.subscription_id);
  const openPays = d.open_payments || [];
  const courseRow = (l) => {
    const pay = openPays.find((p) => p.ref_id === l.id);
    return `<div class="card"><div class="row between"><b>${fdt(l.starts_at)}</b>${l.status === "hold" ? chip("hold") : ""}</div>
      ${l.status === "hold" && pay ? payBlock(pay) : ""}
      ${l.status === "scheduled" ? `<div class="row"><button class="btn sm ghost" data-move="${l.id}">Перенести</button><button class="btn sm danger" data-cancel="${l.id}">Отменить</button></div>` : ""}</div>`;
  };
  let html = "";
  if (!subs.length) html += `<div class="card"><p>Пока нет абонемента.</p><button class="btn primary" id="toTrial">Записаться на пробный</button></div>`;
  for (const s of subs) {
    const mine = lessons.filter((l) => l.subscription_id === s.id);
    const done = mine.filter((l) => l.status === "done").length;
    const freeUsed = Math.min(s.transfers_used || 0, 1), paidUsed = Math.max(0, (s.transfers_used || 0) - 1);
    const up = mine.filter(lessonUpcoming);
    html += `<div class="card"><div class="row between"><h3>${s.kind === "trial" ? "Пробный урок" : "Абонемент"}</h3>${chip(s.status)}</div>
      ${kv([["Дата начала", fdate(s.starts_on)], ["Действителен до", s.expires_on ? fdate(s.expires_on) : "после оплаты"], ["Преподаватель", esc(s.teacher && s.teacher.display_name)], ["Пройдено уроков", `${done}/${s.lessons_total}`], ["Бесплатных переносов", `${freeUsed}/1`], ["Платных переносов", `${paidUsed}/1`]])}
      <p class="small muted" style="margin:6px 0 0">Переносы: использовано / всего. Второй перенос платный.</p>
      ${s.status === "pending_payment" && s.payment ? payBlock(s.payment) : ""}</div>
      <h3>Предстоящие уроки</h3>${up.length ? up.map(courseRow).join("") : `<p class="muted small">Предстоящих уроков нет.</p>`}`;
  }
  html += pastLessonsHtml(lessons.filter((l) => !lessonUpcoming(l) && !["moved", "cancelled"].includes(l.status)).reverse(), "Прошедшие уроки");
  box.innerHTML = html;
  bindPay(box);
  const tt = q(box, "#toTrial"); if (tt) tt.onclick = () => leadForm("trial");
  box.querySelectorAll("[data-move]").forEach((b) => b.onclick = () => transferSheet(b.dataset.move));
  box.querySelectorAll("[data-cancel]").forEach((b) => b.onclick = () => {
    sheet(`<h2>Отменить урок?</h2><p>Отменённый урок <b>сгорает</b> и не возвращается. Если хотите сохранить урок — лучше перенесите его.</p>
      <button class="btn danger" id="y">Да, отменить</button><button class="btn ghost" id="n">Назад</button>`, (el) => {
      q(el, "#n").onclick = closeSheet;
      q(el, "#y").onclick = async () => { await run(() => api("lesson_cancel", { lesson_id: b.dataset.cancel }), "Урок отменён"); closeSheet(); render(); };
    });
  });
}

async function renderIndivs(box) {
  box.innerHTML = `<p class="muted">Загрузка…</p>`;
  const d = await api("my_student");
  const all = (d.lessons || []).filter((l) => !l.subscription_id);
  const openPays = d.open_payments || [];
  const up = all.filter(lessonUpcoming);
  const past = all.filter((l) => !lessonUpcoming(l) && !["moved", "cancelled"].includes(l.status)).reverse();
  const row = (l) => {
    const pay = openPays.find((p) => p.ref_id === l.id);
    return `<div class="card"><div class="row between"><b>${fdt(l.starts_at)}</b><span class="small muted">${hrsTxt(lessonHours(l))}</span></div>
      <p class="small muted">${esc(l.teacher && l.teacher.display_name)}${l.setup ? " · " + esc(l.setup.name) : ""}</p>
      ${pay ? payBlock(pay) : ""}
      <p class="small muted" style="margin:4px 0 8px">${l.xfer_max > 0 ? `Переносы: ${l.xfer_used}/${l.xfer_max} · штраф ${l.xfer_pct}% · новая дата не позже чем через ${l.xfer_days} дн.` : "Перенос не предусмотрен"}</p>
      ${l.status === "hold" ? chip("hold") : `<div class="row">${l.xfer_max > 0 ? `<button class="btn sm ghost" data-imove="${l.id}">Перенести</button>` : ""}<button class="btn sm danger" data-icancel="${l.id}">Отменить</button></div>`}</div>`;
  };
  box.innerHTML = (up.length ? up.map(row).join("") : `<div class="card"><p>Индивидуальных уроков пока нет.</p></div>`)
    + `<button class="btn" id="toExtra">Записаться на индив</button>` + pastLessonsHtml(past, "Прошедшие индивы");
  bindPay(box);
  q(box, "#toExtra").onclick = () => leadForm("weekend_lesson");
  box.querySelectorAll("[data-imove]").forEach((b) => b.onclick = () => indivMoveSheet(b.dataset.imove));
  box.querySelectorAll("[data-icancel]").forEach((b) => b.onclick = () => cancelQuoteSheet("lesson", up.find((x) => x.id === b.dataset.icancel), "Отменить индив?", renderSchedule));
}
async function indivMoveSheet(lessonId) {
  sheet(`<p class="muted">Ищем свободное время…</p>`);
  const o = await run(() => api("indiv_transfer_options", { lesson_id: lessonId }));
  if (!o.allowed) {
    sheet(`<h2>Перенос недоступен</h2><p>${o.late ? `До урока меньше ${o.notice_hours} ч — перенести уже нельзя.` : `Вы уже использовали переносы: ${o.used} из ${o.max}.`}</p>
      <p class="muted small">Урок можно отменить — штраф зависит от того, за сколько часов до начала.</p><button class="btn ghost" id="x">Понятно</button>`, (el) => q(el, "#x").onclick = closeSheet);
    return;
  }
  const byDay = {};
  for (const s of o.slots) (byDay[fday(s.starts_at)] ||= []).push(s);
  sheet(`<h2>Перенос индива</h2>
    <div class="card small">Перенос ${o.used + 1} из ${o.max}. ${o.fee > 0 ? `Штраф за перенос <b>${money(o.fee)}</b> (${o.pct}%): новое время держится ${S.settings.schedule.hold_minutes} мин, пока не загрузите чек.` : "Без штрафа."}<br>Новая дата — не позже <b>${fdate(o.until)}</b>.</div>
    ${o.slots.length ? Object.entries(byDay).map(([d, arr]) => `<div class="day-head">${d}</div><div class="slots">${arr.map((s) => `<button class="slot" data-st="${s.starts_at}">${ftime(s.starts_at)}</button>`).join("")}</div>`).join("") : `<p>Свободного времени до ${fdate(o.until)} нет. Напишите администратору.</p>`}
    <div id="res"></div>`, (el) => {
    el.querySelectorAll("[data-st]").forEach((b) => b.onclick = async () => {
      haptic();
      const r = await run(() => api("indiv_transfer_do", { lesson_id: lessonId, starts_at: b.dataset.st }), "Индив перенесён");
      if (r.payment) { q(el, "#res").innerHTML = `<h3>Штраф за перенос</h3>${payBlock(r.payment)}`; el.querySelectorAll(".slots,.day-head").forEach((x) => x.remove()); bindPay(el, renderSchedule); }
      else { closeSheet(); renderSchedule(); }
    });
  });
}
// Подтверждение отмены со шкалой штрафов (индивы и аренда)
async function cancelQuoteSheet(kind, row, title, after) {
  sheet(`<p class="muted">Считаем штраф…</p>`);
  const c = await run(() => api("cancel_quote", { kind, id: row.id }));
  if (c.started) { sheet(`<h2>Отменить нельзя</h2><p>Время уже началось.</p><button class="btn ghost" id="x">Понятно</button>`, (el) => q(el, "#x").onclick = closeSheet); return; }
  const sc = c.scale, hl = c.hours_left;
  const left = hl >= 48 ? `${Math.floor(hl / 24)} дн. ${Math.floor(hl % 24)} ч` : `${Math.floor(hl)} ч ${Math.round((hl % 1) * 60)} мин`;
  const idx = hl >= sc.h1 ? 0 : hl >= sc.h2 ? 1 : hl >= sc.h3 ? 2 : 3;
  const tiers = [[`Больше ${sc.h1} ч`, "без штрафа"], [`${sc.h2}–${sc.h1} ч`, `${sc.p2}%`], [`Меньше ${sc.h2} ч`, `${sc.p3}%`], [`Меньше ${sc.h3} ч`, `${sc.p4}%`]];
  sheet(`<h2>${title}</h2><p>${fdt(row.starts_at)} · осталось ${left}</p>
    <div class="kv" id="scale">${tiers.map(([k, v], i) => `<div class="${i === idx ? "on" : ""}"><span>${k}</span><b>${v}</b></div>`).join("")}</div>
    <p style="margin-top:10px">${c.paid > 0 ? `Оплачено ${money(c.paid)}. ${c.pct ? `Штраф ${c.pct}%: <b>${money(c.penalty)}</b>.` : "Штрафа нет."} ${c.refund > 0 ? `Вернём <b>${money(c.refund)}</b> — статус возврата во вкладке «Я».` : "Возврата не будет."}` : "Оплата не внесена — отменим без штрафа."}</p>
    <button class="btn danger" id="y">Да, отменить</button><button class="btn ghost" id="n">Назад</button>`, (el) => {
    q(el, "#n").onclick = closeSheet;
    q(el, "#y").onclick = async () => {
      await run(() => api(kind === "rental" ? "rental_cancel" : "lesson_cancel", kind === "rental" ? { id: row.id } : { lesson_id: row.id }), "Отменено");
      closeSheet(); after();
    };
  });
}
async function transferSheet(lessonId) {
  sheet(`<p class="muted">Ищем свободное время…</p>`);
  const o = await run(() => api("transfer_options", { lesson_id: lessonId }));
  const n = S.settings.schedule.transfer_notice_hours;
  if (!o.allowed) {
    sheet(`<h2>Перенос недоступен</h2><p>${o.no_windows ? "Преподаватель ещё не открыл окна для переносов. Напишите администратору — он поможет." : o.late ? `До урока меньше ${n} ч — перенести уже нельзя.` : "Вы уже использовали оба переноса в этом абонементе."}</p>
      ${o.no_windows ? "" : `<p class="muted small">Можно отменить урок, но он сгорит.</p>`}<button class="btn ghost" id="x">Понятно</button>`, (el) => q(el, "#x").onclick = closeSheet);
    return;
  }
  const byDay = {};
  for (const s of o.slots) (byDay[fday(s.starts_at)] ||= []).push(s);
  sheet(`<h2>Перенос урока</h2>
    <div class="card small">${o.used === 0 ? "Это ваш <b>бесплатный</b> перенос." : `Это второй перенос: доплата <b>${money(o.fee)}</b>. Время держится ${S.settings.schedule.hold_minutes} мин, пока не загрузите чек.`}</div>
    ${o.slots.length ? Object.entries(byDay).map(([d, arr]) => `<div class="day-head">${d}</div><div class="slots">${arr.map((s) => `<button class="slot" data-st="${s.starts_at}">${ftime(s.starts_at)}</button>`).join("")}</div>`).join("") : `<p>Свободного времени до конца абонемента нет. Напишите администратору.</p>`}
    <div id="res"></div>`, (el) => {
    el.querySelectorAll("[data-st]").forEach((b) => b.onclick = async () => {
      haptic();
      const r = await run(() => api("transfer_do", { lesson_id: lessonId, starts_at: b.dataset.st }), "Урок перенесён");
      if (r.payment) { q(el, "#res").innerHTML = `<h3>Доплата за перенос</h3>${payBlock(r.payment)}`; el.querySelectorAll(".slots,.day-head").forEach((x) => x.remove()); bindPay(el); }
      else { closeSheet(); render(); }
    });
  });
}

// ================= АРЕНДА =================
const reqIcon = (x) => (x.status === "yes" ? "✅" : x.status === "no" ? "❌" : "⏳");
function reqHtml(list) {
  if (!(list || []).length) return "";
  return `<div style="margin-top:6px"><p class="small muted" style="margin:0 0 2px">Дополнительно</p>${list.map((x) => `<p class="small" style="margin:2px 0">${reqIcon(x)} ${esc(x.text)}${x.status === "pending" ? ` <span class="muted">— ждёт ответа админа</span>` : x.answer ? ` <span class="muted">— ${esc(x.answer)}</span>` : x.status === "yes" ? ` <span class="muted">— есть</span>` : ` <span class="muted">— нет</span>`}</p>`).join("")}</div>`;
}
function rentalCardHtml(r) {
  const now = Date.now(), st = new Date(r.starts_at).getTime(), en = new Date(r.ends_at).getTime();
  const pol = S.settings.policy || {};
  const active = ["hold", "pending", "confirmed"].includes(r.status);
  const early = (pol.problem_minutes_before ?? 5) * 60e3;
  const live = r.status === "confirmed" && !r.finished_at && now >= st - early && now <= en + bufMs() + 30 * 60e3;
  const upcoming = active && now < st && !live;
  const canMove = upcoming && (st - now) >= S.settings.schedule.transfer_notice_hours * 3600e3 && (r.moves_used || 0) < (pol.rental_xfer_max ?? 1);
  const over = r.status === "confirmed" && (r.finished_at || now > en);
  return `<div class="card"><div class="row between"><b>${fdt(r.starts_at)}–${ftime(r.ends_at)}</b>${chip(r.status)}</div>
      <p class="small muted">${r.setup ? esc(r.setup.name) + " · " : ""}${hrsTxt(rentalHours(r))} · ${money(r.amount)}</p>
      ${(r.extras || []).length ? `<p class="small">+ ${r.extras.map((x) => esc(x.name)).join(", ")}</p>` : ""}${r.note ? `<p class="small muted pre">${esc(r.note)}</p>` : ""}${reqHtml(r.requests)}
      ${["hold", "pending"].includes(r.status) && r.payment ? payBlock({ ...r.payment }) : ""}
      ${upcoming ? `<div class="row wrap">${canMove ? `<button class="btn sm ghost" data-rmove="${r.id}">Перенести</button>` : ""}<button class="btn sm danger" data-rc="${r.id}">Отменить</button></div>` : ""}
      ${live ? `<div class="row wrap"><button class="btn sm" data-prob="${r.id}">Проблема с оборудованием</button><button class="btn sm primary" data-fin="${r.id}">Закончить аренду</button></div>` : ""}
      ${r.finished_at ? `<p class="small muted">🏁 Завершена в ${ftime(r.finished_at)}</p>` : ""}
      ${over ? (r.rating ? `<p class="small">Ваша оценка: <span style="color:var(--accent)">${starsTxt(r.rating)}</span></p>` : `<button class="btn sm primary" data-rate="${r.id}">Оценить аренду</button>`) : ""}</div>`;
}
function rentalsHtml(mine, head) {
  const list = (mine || []).filter((r) => !["cancelled", "expired"].includes(r.status));
  if (!list.length) return "";
  return head + list.map(rentalCardHtml).join("");
}
function bindRentals(root, mine, after) {
  bindPay(root, after);
  const find = (id) => mine.find((x) => x.id === id);
  root.querySelectorAll("[data-rate]").forEach((b) => b.onclick = () => rateSheet(find(b.dataset.rate), after));
  root.querySelectorAll("[data-rmove]").forEach((b) => b.onclick = () => rentalMoveSheet(find(b.dataset.rmove), after));
  root.querySelectorAll("[data-prob]").forEach((b) => b.onclick = () => problemSheet(find(b.dataset.prob)));
  root.querySelectorAll("[data-fin]").forEach((b) => b.onclick = () => finishSheet(find(b.dataset.fin), after));
  root.querySelectorAll("[data-rc]").forEach((b) => b.onclick = () => cancelQuoteSheet("rental", find(b.dataset.rc), "Отменить аренду?", after));
}
async function rentalMoveSheet(r, after) {
  const pol = S.settings.policy || {}, sc = S.settings.schedule, n = rentalHours(r), bufMin = sc.rental_buffer_minutes ?? 10;
  const until = addDays(localDate(new Date(r.orig_starts_at || r.starts_at)), pol.rental_xfer_days ?? 14);
  const days = []; for (let d = localDate(); d <= until && days.length < 14; d = addDays(d, 1)) if (sc.rental_days.includes(wd(d))) days.push(d);
  if (!days.length) { sheet(`<h2>Перенос недоступен</h2><p>Нет подходящих дней до ${fdate(until)}.</p><button class="btn ghost" id="x">Понятно</button>`, (el) => q(el, "#x").onclick = closeSheet); return; }
  let day = days[0], hour = null;
  const hm = (min) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
  sheet(`<h2>Перенос аренды</h2>
    <div class="card small">Сейчас: ${fdt(r.starts_at)}–${ftime(r.ends_at)} · ${hrsTxt(n)}${r.setup ? " · " + esc(r.setup.name) : ""}<br>Перенос ${(r.moves_used || 0) + 1} из ${pol.rental_xfer_max ?? 1}. Новая дата — не позже <b>${fdate(until)}</b>.</div>
    <div class="seg" id="dd"></div><div id="hh"></div><p class="small" id="sum" style="min-height:20px"></p>
    <button class="btn primary" id="go" disabled>Перенести</button>`, (el) => {
    const draw = async () => {
      q(el, "#dd").innerHTML = days.map((d) => `<button data-d="${d}" class="${d === day ? "on" : ""}">${WD[wd(d)]} ${fdate(d).slice(0, 5)}</button>`).join("");
      el.querySelectorAll("[data-d]").forEach((b) => b.onclick = () => { day = b.dataset.d; hour = null; q(el, "#go").disabled = true; q(el, "#sum").textContent = ""; draw(); });
      q(el, "#hh").innerHTML = `<p class="muted small">Загрузка…</p>`;
      const sl = await run(() => api("rental_slots", { date: day, setup_id: r.setup_id, exclude_id: r.id }));
      const free = new Map(sl.hours.map((h) => [h.hour, h.free]));
      const starts = sl.hours.map((h) => h.hour).filter((h) => Array.from({ length: n }, (_, i) => free.get(h + i)).every(Boolean));
      q(el, "#hh").innerHTML = starts.length ? `<div class="slots">${starts.map((h) => `<button class="slot ${h === hour ? "on" : ""}" data-h="${h}">${String(h).padStart(2, "0")}:00</button>`).join("")}</div>` : `<p class="muted">В этот день нет свободных ${n} ч подряд.</p>`;
      el.querySelectorAll("[data-h]").forEach((b) => b.onclick = () => {
        hour = Number(b.dataset.h); haptic();
        el.querySelectorAll("[data-h]").forEach((x) => x.classList.toggle("on", x === b));
        q(el, "#sum").innerHTML = `Новое время: <b>${WD[wd(day)]} ${fdate(day).slice(0, 5)}, ${hm(hour * 60)}–${hm((hour + n) * 60 - bufMin)}</b>`;
        q(el, "#go").disabled = false;
      });
    };
    draw();
    q(el, "#go").onclick = async () => {
      await run(() => api("rental_move", { id: r.id, date: day, start_hour: hour }), "Аренда перенесена");
      closeSheet(); after();
    };
  });
}
function problemSheet(r) {
  let photo = null;
  sheet(`<h2>Проблема с оборудованием</h2><p class="small muted">${fdt(r.starts_at)}–${ftime(r.ends_at)}${r.setup ? " · " + esc(r.setup.name) : ""}</p>
    <label>Что случилось</label><textarea id="x" placeholder="Что сломалось или что не так (можно только фото)"></textarea>
    <button class="btn" id="ph">Добавить фото</button><div class="photo-row" id="pv"></div>
    <button class="btn primary" id="go">Отправить</button>`, (el) => {
    q(el, "#ph").onclick = async () => { photo = await pickFile("image/*"); if (photo) q(el, "#pv").innerHTML = `<img src="${photo.preview || photo.data}">`; };
    q(el, "#go").onclick = async () => {
      if (!val(el, "#x").trim() && !photo) return toast("Опишите проблему или добавьте фото", true);
      await run(() => api("equipment_create", { rental_id: r.id, setup_id: r.setup_id, type: "broken", text: val(el, "#x"), photo: photo && photo.data, mime: photo && photo.mime }), "Отправили администратору");
      closeSheet();
    };
  });
}
function finishSheet(r, after) {
  let photos = [];
  sheet(`<h2>Закончить аренду</h2><p class="muted small">Можно просто закончить. Если что-то сломалось или хотите оставить заметку — добавьте фото и комментарий.</p>
    <label>Комментарий (необязательно)</label><textarea id="note" placeholder="Например: не работает кнопка на микшере"></textarea>
    <button class="btn" id="ph">Добавить фото</button><div class="photo-row" id="pv"></div>
    <button class="btn primary" id="go">Закончить аренду</button><button class="btn ghost" id="n">Назад</button>`, (el) => {
    q(el, "#n").onclick = closeSheet;
    q(el, "#ph").onclick = async () => {
      const fs = await pickFile("image/*", true); photos = photos.concat(fs || []).slice(0, 6);
      q(el, "#pv").innerHTML = photos.map((f) => `<img src="${f.preview || f.data}">`).join("");
    };
    q(el, "#go").onclick = async () => {
      await run(() => api("rental_finish", { id: r.id, note: val(el, "#note"), photos: photos.map((f) => ({ data: f.data, mime: f.mime })) }), "Аренда завершена, спасибо!");
      closeSheet(); after();
    };
  });
}

// ================= РАСПИСАНИЕ (резидент) =================
async function renderRentTab(box) {
  const mine = await api("my_rentals").catch(() => []);
  const now = Date.now();
  const list = mine.filter((r) => !["cancelled", "expired"].includes(r.status));
  const isPast = (r) => r.finished_at || new Date(r.ends_at).getTime() + bufMs() < now;
  const cur = list.filter((r) => !isPast(r) || (r.status === "confirmed" && !r.rating && now - new Date(r.ends_at).getTime() < 3 * 86400e3)).sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at));
  const past = list.filter((r) => !cur.includes(r));
  box.innerHTML = (cur.length ? cur.map(rentalCardHtml).join("") : `<div class="card"><p>Бронирований студии пока нет.</p></div>`)
    + `<button class="btn" id="toRent">Снять студию</button>`
    + (past.length ? `<details class="card"><summary>Прошедшие аренды (${past.length})</summary>${past.map(rentalCardHtml).join("")}</details>` : "");
  bindRentals(box, mine, renderSchedule);
  q(box, "#toRent").onclick = () => { S.sub.rentBack = "sched"; S.tab = "rent"; render(); window.scrollTo(0, 0); };
  // кнопки «Проблема» / «Закончить аренду» появляются за N минут до начала — обновим экран в этот момент
  clearTimeout(S.sub.rentTimer);
  const early = ((S.settings.policy || {}).problem_minutes_before ?? 5) * 60e3;
  const next = list.filter((r) => r.status === "confirmed" && new Date(r.starts_at).getTime() - early > now).map((r) => new Date(r.starts_at).getTime() - early - now).sort((a, b) => a - b)[0];
  if (next != null && next < 6 * 3600e3) S.sub.rentTimer = setTimeout(() => { if (S.tab === "sched" && S.sub.schedTab === "rent") renderSchedule(); }, next + 1500);
}
async function renderSchedule() {
  const TABS = [["course", "Курс"], ["indiv", "Индивы"], ["rent", "Аренда студии"]];
  if (!TABS.some(([k]) => k === S.sub.schedTab)) S.sub.schedTab = "course";
  const segPos = saveSegs();
  $app.innerHTML = `<h1>Расписание</h1><div class="seg">${TABS.map(([k, l]) => `<button data-sv="${k}" class="${S.sub.schedTab === k ? "on" : ""}">${l}</button>`).join("")}</div><div id="sc"></div>`;
  restoreSegs(segPos);
  $app.querySelectorAll("[data-sv]").forEach((b) => b.onclick = () => { S.sub.schedTab = b.dataset.sv; renderSchedule(); });
  const box = q($app, "#sc");
  if (S.sub.schedTab === "course") await renderCourse(box);
  else if (S.sub.schedTab === "indiv") await renderIndivs(box);
  else await renderRentTab(box);
}

async function renderRent() {
  const sc = S.settings.schedule;
  const days = []; for (let i = 0, d = localDate(); days.length < 9 && i < 40; i++, d = addDays(d, 1)) if (sc.rental_days.includes(wd(d))) days.push(d);
  if (!days.includes(S.sub.rentDay)) S.sub.rentDay = days[0];
  const setups = S.info.setups || [];
  if (!setups.some((x) => x.id === S.sub.rentSetup)) S.sub.rentSetup = setups[0] && setups[0].id;
  S.sub.rentExtras ||= [];
  const segPos = saveSegs();
  const [mine, extras] = await Promise.all([api("my_rentals").catch(() => []), api("rental_extras_list").catch(() => [])]);
  S.sub.rentExtras = S.sub.rentExtras.filter((id) => extras.some((x) => x.id === id));
  const cur = setups.find((x) => x.id === S.sub.rentSetup);
  $app.innerHTML = `${S.role === "student" ? `<button class="btn sm ghost" id="back" style="margin-bottom:10px">← ${S.sub.rentBack === "sched" ? "Расписание" : "Витрина"}</button>` : ""}<h1>Аренда студии</h1>
    <p class="muted small">Пт–Вс, почасово. От ${sc.min_rental_hours} ч · ${money(S.settings.prices.rental_hour)}/час. Первый час — ${60 - (sc.rental_buffer_minutes ?? 10)} мин, дальше по 60: последние ${sc.rental_buffer_minutes ?? 10} мин — запас на подготовку к следующей аренде. Бронь держится ${sc.hold_minutes} мин до загрузки чека.</p>
    <label>1. День</label>
    <div class="seg">${days.map((d) => `<button data-d="${d}" class="${d === S.sub.rentDay ? "on" : ""}">${WD[wd(d)]} ${fdate(d).slice(0, 5)}</button>`).join("")}</div>
    <label>2. Сетап</label>
    ${setups.length ? `<div class="seg">${setups.map((x) => `<button data-su="${x.id}" class="${x.id === S.sub.rentSetup ? "on" : ""}">${esc(x.name)}</button>`).join("")}</div>
      ${cur && cur.description ? `<p class="small muted">${esc(cur.description)}</p>` : ""}` : `<p class="muted">Сетапы ещё не добавлены.</p>`}
    ${extras.length ? `<label>3. Доп. оборудование</label><div class="card" style="padding:6px 14px">${extras.map((x) => `<label class="check"><input type="checkbox" data-ex="${x.id}" ${S.sub.rentExtras.includes(x.id) ? "checked" : ""}>
      <span style="flex:1">${esc(x.name)}${x.description ? `<br><span class="small muted">${esc(x.description)}</span>` : ""}</span><b class="small">+${money(x.price)}${x.price_type === "per_hour" ? "/ч" : ""}</b></label>`).join("")}</div>` : ""}
    <label>${extras.length ? 4 : 3}. Время</label>
    <div id="grid" class="muted">Загрузка…</div>
    <div id="form"></div>
    ${S.role === "student" ? "" : rentalsHtml(mine, "<h2>Мои брони</h2>")}`;
  $app.querySelectorAll("[data-d]").forEach((b) => b.onclick = () => { S.sub.rentDay = b.dataset.d; renderRent(); });
  $app.querySelectorAll("[data-su]").forEach((b) => b.onclick = () => { S.sub.rentSetup = b.dataset.su; renderRent(); });
  restoreSegs(segPos);
  const bk = q($app, "#back"); if (bk) bk.onclick = () => { S.tab = S.sub.rentBack === "sched" ? "sched" : "shop"; S.sub.rentBack = null; render(); };
  bindRentals($app, mine, renderRent);
  if (!S.sub.rentDay) { q($app, "#grid").textContent = "Нет дней аренды"; return; }
  if (!S.sub.rentSetup) { q($app, "#grid").textContent = ""; return; }
  const sl = await api("rental_slots", { date: S.sub.rentDay, setup_id: S.sub.rentSetup });
  S.sub.rentWish ||= [];
  let a = null, b = null; // выбранные часы: с a по b включительно
  const buf = sl.buffer_min ?? 10;
  const hm = (min) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
  const durTxt = (min) => (min < 60 ? `${min} мин` : `${Math.floor(min / 60)} ч${min % 60 ? ` ${min % 60} мин` : ""}`);
  const slotFree = (h) => { const x = sl.hours.find((s) => s.hour === h); return !!(x && x.free); };
  const allFree = (from, to) => { for (let h = from; h <= to; h++) if (!slotFree(h)) return false; return true; };
  const tapHour = (h) => {
    if (a == null) { a = b = h; return; }
    if (h >= a && h <= b) { // нажали на выбранный час: сокращаем
      if (a === b) a = b = null; else if (h === a) a = h + 1; else b = h === b ? h - 1 : h;
      return;
    }
    if (h > b) { if (allFree(b + 1, h)) b = h; else a = b = h; } // дальше выбранного: дотягиваем, если между свободно
    else { if (allFree(h, a - 1)) a = h; else a = b = h; }
  };
  const extrasSum = (hours) => extras.filter((x) => S.sub.rentExtras.includes(x.id)).reduce((s, x) => s + (x.price_type === "per_hour" ? x.price * hours : x.price), 0);
  $app.querySelectorAll("[data-ex]").forEach((c) => c.onchange = () => {
    S.sub.rentExtras = c.checked ? [...S.sub.rentExtras, c.dataset.ex] : S.sub.rentExtras.filter((id) => id !== c.dataset.ex);
    draw();
  });
  const draw = () => {
    if (q($app, "#wi")) S.sub.rentWishDraft = val($app, "#wi");
    q($app, "#grid").innerHTML = `<div class="slots">${sl.hours.map((h) => {
      const inSel = a != null && h.hour >= a && h.hour <= b;
      return `<button class="slot ${h.free ? "" : "off"} ${inSel ? "on" : ""}" data-h="${h.hour}" ${h.free ? "" : "disabled"}>${String(h.hour).padStart(2, "0")}:00</button>`;
    }).join("")}</div>`;
    q($app, "#grid").querySelectorAll("[data-h]").forEach((x) => x.onclick = () => { tapHour(Number(x.dataset.h)); haptic(); draw(); });
    const hours = a == null ? 0 : b - a + 1;
    const ex = extrasSum(hours);
    const enough = hours >= sl.min_hours;
    const wish = S.sub.rentWish;
    q($app, "#form").innerHTML = a == null ? `<p class="small muted">Нажмите на нужные часы: каждая кнопка — 1 час. Сумма посчитается сама.</p>` : `<div class="card">
      <div class="row between"><b>${String(a).padStart(2, "0")}:00 – ${hm((b + 1) * 60 - buf)}</b><span class="muted">${durTxt(hours * 60 - buf)}</span></div>
      <div class="row between small" style="margin-top:6px"><span class="muted">Студия, ${hours} ч × ${money(sl.rental_hour)}</span><span>${money(hours * sl.rental_hour)}</span></div>
      ${ex ? `<div class="row between small"><span class="muted">Доп. оборудование</span><span>${money(ex)}</span></div>` : ""}
      <div class="row between" style="margin-top:6px"><b>Итого</b><b>${money(hours * sl.rental_hour + ex)}</b></div>
      ${enough ? "" : `<p class="small" style="color:var(--danger)">Минимум ${sl.min_hours} ч — выберите ещё ${sl.min_hours - hours} ч</p>`}
      ${buf ? `<p class="small muted">Оплата за полные часы. Студия ваша до ${hm((b + 1) * 60 - buf)}: последние ${buf} мин нужны, чтобы подготовить её к следующей аренде.</p>` : ""}
      <label>Дополнительно</label>
      <p class="small muted">Нужно что-то ещё? Добавьте позиции — админ ответит, есть ли они.</p>
      ${wish.map((t, i) => `<div class="list-item row between"><span>${esc(t)}</span><button class="btn sm ghost" data-wd="${i}">✕</button></div>`).join("")}
      <div class="row" style="margin-top:8px"><input id="wi" style="flex:1" maxlength="200" placeholder="Например: микрофон, лампа" value="${esc(S.sub.rentWishDraft || "")}"><button class="btn sm" id="wa">Добавить</button></div>
      <button class="btn primary" id="book" ${enough ? "" : "disabled"} style="margin-top:12px">Забронировать</button></div>`;
    if (a == null) return;
    const addWish = () => {
      const t = (val($app, "#wi") || "").trim();
      if (!t) return false;
      if (S.sub.rentWish.length >= 10) { toast("Не больше 10 позиций"); return false; }
      S.sub.rentWish.push(t); S.sub.rentWishDraft = ""; return true;
    };
    q($app, "#wa").onclick = () => { if (addWish()) draw(); };
    q($app, "#wi").onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); if (addWish()) draw(); } };
    $app.querySelectorAll("[data-wd]").forEach((x) => x.onclick = () => { S.sub.rentWish.splice(Number(x.dataset.wd), 1); draw(); });
    q($app, "#book").onclick = async () => {
      if (!(await ensureOffer())) return;
      const typed = (val($app, "#wi") || "").trim(); // недобавленный текст в поле не теряем
      const wishes = typed && S.sub.rentWish.length < 10 ? [...S.sub.rentWish, typed] : [...S.sub.rentWish];
      const r = await run(() => api("rental_create", { date: S.sub.rentDay, setup_id: S.sub.rentSetup, start_hour: a, hours, extras: S.sub.rentExtras, wishes }));
      S.sub.rentExtras = []; S.sub.rentWish = []; S.sub.rentWishDraft = "";
      sheet(`<h2>Бронь создана</h2><p>${fdt(r.rental.starts_at)} – ${ftime(r.rental.ends_at)}</p>${wishes.length ? `<p class="small muted">Админ ответит по позициям из «Дополнительно» — ответ придёт в бот.</p>` : ""}<p class="small muted">Загрузите чек в течение ${sc.hold_minutes} мин, иначе бронь снимется.</p>${payBlock(r.payment)}`, (el) => bindPay(el, renderRent));
      renderRent();
    };
  };
  draw();
}

function rateSheet(r, after) {
  let rating = 0;
  sheet(`<h2>Как прошла аренда?</h2><p class="muted small">${fdt(r.starts_at)}–${ftime(r.ends_at)}${r.setup ? " · " + esc(r.setup.name) : ""}</p>
    <div class="row" style="justify-content:center;gap:6px;margin:14px 0" id="stars">${[1, 2, 3, 4, 5].map((n) => `<button data-st="${n}" style="background:none;border:0;font-size:36px;color:var(--line);cursor:pointer">★</button>`).join("")}</div>
    <label>Комментарий</label><textarea id="cm" placeholder="Что понравилось, что улучшить"></textarea>
    <button class="btn primary" id="go" disabled>Отправить оценку</button>`, (el) => {
    el.querySelectorAll("[data-st]").forEach((b) => b.onclick = () => {
      rating = Number(b.dataset.st); haptic();
      el.querySelectorAll("[data-st]").forEach((x) => x.style.color = Number(x.dataset.st) <= rating ? "var(--accent)" : "var(--line)");
      q(el, "#go").disabled = false;
    });
    q(el, "#go").onclick = async () => { await run(() => api("rental_rate", { id: r.id, rating, comment: val(el, "#cm") }), "Спасибо за оценку!"); closeSheet(); after(); };
  });
}
const starsTxt = (n) => "★".repeat(n) + "☆".repeat(5 - n);

// ================= ПРИЁМКА / ОБОРУДОВАНИЕ =================
function handoverSheet(kind, ref) {
  const items = ["Чисто, мусора нет", "Всё оборудование включается", "Всё на своих местах", "Кабели и наушники на месте"];
  let photos = [];
  sheet(`<h2>${kind === "checkin" ? "Приёмка" : "Сдача"} кабинета</h2>
    ${items.map((t, i) => `<label class="check"><input type="checkbox" data-i="${i}" checked> <span>${t}</span></label>`).join("")}
    <label>Комментарий</label><textarea id="note" placeholder="Если что-то не так — опишите"></textarea>
    <button class="btn" id="ph">Добавить фото (2–4)</button><div class="photo-row" id="pv"></div>
    <button class="btn primary" id="go">Отправить</button>`, (el) => {
    q(el, "#ph").onclick = async () => {
      const fs = await pickFile("image/*", true); photos = photos.concat(fs || []).slice(0, 6);
      q(el, "#pv").innerHTML = photos.map((f) => `<img src="${f.preview || f.data}">`).join("");
    };
    q(el, "#go").onclick = async () => {
      const checklist = {}; let issue = false;
      el.querySelectorAll("[data-i]").forEach((c) => { checklist[items[c.dataset.i]] = c.checked; if (!c.checked) issue = true; });
      if (!photos.length) return toast("Добавьте хотя бы одно фото", true);
      await run(() => api("handover_create", { kind, ...ref, checklist, has_issue: issue, note: val(el, "#note"), photos: photos.map((f) => ({ data: f.data, mime: f.mime })) }), "Отправлено");
      closeSheet();
    };
  });
}
function equipmentSheet() {
  const setups = S.info.setups || [];
  let photo = null;
  sheet(`<h2>Запрос по оборудованию</h2>
    <label>Сетап</label><select id="s"><option value="">Общее</option>${setups.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join("")}</select>
    <label>Тип</label><select id="t"><option value="broken">Сломалось</option><option value="repair">Нужен ремонт</option><option value="buy">Нужно купить</option><option value="other">Другое</option></select>
    <label>Описание</label><textarea id="x"></textarea>
    <button class="btn" id="ph">Фото</button><div class="photo-row" id="pv"></div>
    <button class="btn primary" id="go">Отправить</button>`, (el) => {
    q(el, "#ph").onclick = async () => { photo = await pickFile("image/*"); if (photo) q(el, "#pv").innerHTML = `<img src="${photo.preview}">`; };
    q(el, "#go").onclick = async () => {
      if (!val(el, "#x")) return toast("Опишите проблему", true);
      await run(() => api("equipment_create", { setup_id: val(el, "#s"), type: val(el, "#t"), text: val(el, "#x"), photo: photo && photo.data, mime: photo && photo.mime }), "Запрос отправлен");
      closeSheet();
    };
  });
}

// ================= ПРЕПОДАВАТЕЛЬ =================
async function renderTeacher() {
  loading();
  const d = await api("teacher_home");
  const now = Date.now();
  const ls = d.lessons || [];
  const toMark = ls.filter((l) => l.status === "scheduled" && new Date(l.starts_at).getTime() < now);
  const upcoming = ls.filter((l) => ["scheduled", "hold"].includes(l.status) && new Date(l.starts_at).getTime() >= now);
  const byDay = {}; for (const l of upcoming) (byDay[fday(l.starts_at)] ||= []).push(l);
  const lessonCard = (l) => `<div class="card tap" data-l="${l.id}"><div class="row between"><b>${ftime(l.starts_at)}</b>${chip(l.status)}</div>
    <p>${esc(uname(l.student))}${ulink(l.student)}</p><p class="small muted">${l.setup ? esc(l.setup.name) : ""}</p></div>`;
  const mySetup = (S.info.setups || []).find((x) => d.teacher && x.id === d.teacher.setup_id);
  $app.innerHTML = `<h1>Кабинет преподавателя</h1>
    <div class="card row between"><div><span class="small muted">Мой сетап</span><br><b>${mySetup ? esc(mySetup.name) : "не выбран"}</b></div><button class="btn sm ${mySetup ? "ghost" : "primary"}" id="setup">${mySetup ? "Изменить" : "Выбрать"}</button></div>
    <div class="grid2"><div class="stat"><span class="muted small">Уроков в этом месяце</span><b>${d.month_lessons}</b></div>
    <div class="stat"><span class="muted small">К выплате</span><b>${money(d.month_payout)}</b></div></div>
    ${toMark.length ? `<h2>Отметьте прошедшие</h2>${toMark.map((l) => `<div class="card"><div class="row between"><b>${fdt(l.starts_at)}</b></div><p>${esc(uname(l.student))}</p>
      <div class="row"><button class="btn sm primary" data-mark="${l.id}" data-s="done">Проведён</button><button class="btn sm danger" data-mark="${l.id}" data-s="no_show">Не пришёл</button><button class="btn sm ghost" data-l="${l.id}">Итоги</button></div></div>`).join("")}` : ""}
    <h2>Расписание</h2>
    ${Object.keys(byDay).length ? Object.entries(byDay).map(([day, arr]) => `<div class="day-head">${day}</div>${arr.map(lessonCard).join("")}`).join("") : `<p class="muted">Ближайших уроков нет.</p>`}
    <h2>Инструменты</h2>
    <div class="grid2"><button class="btn" id="hin">Приёмка кабинета</button><button class="btn" id="hout">Сдача кабинета</button></div>
    <button class="btn" id="eq">Запрос по оборудованию</button>
    <button class="btn ghost" id="av">Мои окна для переносов</button>`;
  $app.querySelectorAll("[data-mark]").forEach((b) => b.onclick = async () => { await run(() => api("lesson_mark", { lesson_id: b.dataset.mark, status: b.dataset.s }), "Отмечено"); renderTeacher(); });
  $app.querySelectorAll("[data-l]").forEach((b) => b.onclick = (e) => { e.stopPropagation(); lessonSheet(ls.find((x) => x.id === b.dataset.l)); });
  q($app, "#setup").onclick = () => {
    const list = S.info.setups || [];
    sheet(`<h2>Мой сетап</h2><p class="small muted">На нём будут проходить новые уроки. Уже назначенные уроки остаются на прежнем сетапе.</p>
      ${list.map((x) => `<button class="btn ${d.teacher && x.id === d.teacher.setup_id ? "primary" : ""}" data-ms="${x.id}" style="text-align:left"><b>${esc(x.name)}</b>${x.description ? `<br><span class="small" style="opacity:.7">${esc(x.description)}</span>` : ""}</button>`).join("") || `<p class="muted">Сетапы ещё не добавлены администратором.</p>`}`, (el) => {
      el.querySelectorAll("[data-ms]").forEach((b) => b.onclick = async () => { await run(() => api("teacher_set_setup", { setup_id: b.dataset.ms }), "Сетап выбран"); closeSheet(); renderTeacher(); });
    });
  };
  q($app, "#hin").onclick = () => handoverSheet("checkin", {});
  q($app, "#hout").onclick = () => handoverSheet("checkout", {});
  q($app, "#eq").onclick = equipmentSheet;
  q($app, "#av").onclick = () => availabilitySheet(d.availability || []);
}
function lessonSheet(l) {
  sheet(`<h2>${fdt(l.starts_at)}</h2><p>${esc(uname(l.student))}${ulink(l.student)}${l.student && l.student.phone ? ` · ${esc(l.student.phone)}` : ""}</p>${chip(l.status)}
    <label>Статус</label><select id="st"><option value="scheduled">Запланирован</option><option value="done">Проведён</option><option value="no_show">Не пришёл</option></select>
    <label>Что прошли (увидит резидент)</label><textarea id="note">${esc(l.teacher_note || "")}</textarea>
    <label>Домашнее задание</label><textarea id="hw">${esc(l.homework || "")}</textarea>
    <button class="btn primary" id="save">Сохранить и отправить резиденту</button>
    <div class="grid2"><button class="btn" id="hin">Приёмка</button><button class="btn" id="hout">Сдача</button></div>`, (el) => {
    q(el, "#st").value = ["done", "no_show"].includes(l.status) ? l.status : "scheduled";
    q(el, "#save").onclick = async () => { await run(() => api("lesson_mark", { lesson_id: l.id, status: val(el, "#st"), teacher_note: val(el, "#note"), homework: val(el, "#hw") }), "Сохранено"); closeSheet(); render(); };
    q(el, "#hin").onclick = () => handoverSheet("checkin", { lesson_id: l.id });
    q(el, "#hout").onclick = () => handoverSheet("checkout", { lesson_id: l.id });
  });
}
function availabilitySheet(av) {
  const sc = S.settings.schedule;
  const hours = []; for (let h = sc.open_hour; h <= sc.close_hour; h++) hours.push(h);
  const opt = (sel) => hours.map((h) => `<option value="${h}" ${h === sel ? "selected" : ""}>${h}:00</option>`).join("");
  sheet(`<h2>Окна для переносов</h2><p class="small muted">Это ваши окна. Резиденты смогут перенести урок только в них, и только если в это время свободны студия и ваш сетап. Пока окон нет, перенос к вам недоступен.</p>
    ${sc.school_days.map((d) => { const a = av.find((x) => x.weekday === d); return `<div class="card"><label class="check"><input type="checkbox" data-wd="${d}" ${a ? "checked" : ""}> <b>${WD[d]}</b></label>
      <div class="grid2"><select data-from="${d}">${opt(a ? a.start_hour : sc.open_hour)}</select><select data-to="${d}">${opt(a ? a.end_hour : sc.close_hour)}</select></div></div>`; }).join("")}
    <button class="btn primary" id="go">Сохранить</button>`, (el) => {
    q(el, "#go").onclick = async () => {
      const items = [...el.querySelectorAll("[data-wd]")].filter((c) => c.checked).map((c) => ({ weekday: c.dataset.wd, start_hour: q(el, `[data-from="${c.dataset.wd}"]`).value, end_hour: q(el, `[data-to="${c.dataset.wd}"]`).value }));
      await run(() => api("availability_set", { items }), "Сохранено"); closeSheet(); render();
    };
  });
}

// ================= АДМИН =================
const ADMIN_TABS = [["dash", "Сводка"], ["leads", "Заявки"], ["pays", "Чеки"], ["refunds", "Возвраты"], ["students", "Абонементы"], ["sched", "Расписание"], ["rentals", "Аренда"], ["prices", "Цены"], ["equip", "Оборудование"], ["hand", "Приёмка"], ["certs", "Сертификаты"], ["people", "Команда"], ["owner", "Фаундер"]];
async function renderAdmin() {
  const segPos = saveSegs();
  S.sub.admin ||= "dash";
  const tabs = ADMIN_TABS.filter(([id]) => (id !== "owner" || S.role === "owner") && (id !== "prices" || S.role === "admin"));
  $app.innerHTML = `<div class="seg">${tabs.map(([id, l]) => `<button data-a="${id}" class="${S.sub.admin === id ? "on" : ""}">${l}</button>`).join("")}</div><div id="adm"><p class="muted">Загрузка…</p></div>`;
  $app.querySelectorAll("[data-a]").forEach((b) => b.onclick = () => { S.sub.admin = b.dataset.a; renderAdmin(); });
  const box = q($app, "#adm");
  const fn = { dash: aDash, leads: aLeads, pays: aPays, students: aStudents, sched: aSched, rentals: aRentals, equip: aEquip, hand: aHand, certs: aCerts, people: aPeople, owner: aOwner, prices: aPrices, refunds: aRefunds }[S.sub.admin];
  restoreSegs(segPos);
  try { await fn(box); bindLinks(box); } catch (e) { box.innerHTML = `<div class="card">Ошибка: ${esc(e.message)}</div>`; }
  restoreSegs(segPos);
}
async function aDash(box) {
  const d = await api("admin_dashboard");
  box.innerHTML = `<div class="grid2">
    <div class="stat tap" data-go="leads"><span class="muted small">Новые заявки</span><b>${d.new_leads}</b></div>
    <div class="stat tap" data-go="pays"><span class="muted small">Чеки на проверке</span><b>${d.pending_payments}</b></div>
    <div class="stat tap" data-go="equip"><span class="muted small">Оборудование</span><b>${d.open_equipment}</b></div>
    <div class="stat tap" data-go="hand"><span class="muted small">Замечания за неделю</span><b>${d.issues}</b></div>
    <div class="stat tap" data-go="refunds"><span class="muted small">Возвраты в работе</span><b>${d.refunds}</b></div>
    <div class="stat tap" data-go="rentals"><span class="muted small">Запросы по аренде</span><b>${d.rental_requests || 0}</b></div></div>
    <button class="btn primary" id="new">+ Записать на урок</button>
    <h2>Сегодня</h2>
    ${(d.today_lessons || []).map((l) => `<div class="card"><div class="row between"><b>${ftime(l.starts_at)}</b>${chip(l.status)}</div><p>${esc(uname(l.student))} → ${esc(l.teacher && l.teacher.display_name)}</p><p class="small muted">${l.setup ? esc(l.setup.name) : ""}</p></div>`).join("")}
    ${(d.today_rentals || []).map((r) => `<div class="card"><div class="row between"><b>Аренда ${ftime(r.starts_at)}–${ftime(r.ends_at)}</b>${chip(r.status)}</div><p>${esc(uname(r.renter))}${r.setup ? ` <span class="small muted">· ${esc(r.setup.name)}</span>` : ""}</p></div>`).join("")}
    ${!(d.today_lessons || []).length && !(d.today_rentals || []).length ? `<p class="muted">Сегодня пусто.</p>` : ""}`;
  box.querySelectorAll("[data-go]").forEach((b) => b.onclick = () => { S.sub.admin = b.dataset.go; renderAdmin(); });
  q(box, "#new").onclick = () => enrollSheet({});
}
async function aLeads(box) {
  S.sub.leadSt ??= "new";
  const list = await api("leads_list", { status: S.sub.leadSt || undefined });
  const sts = [["new", "Новые"], ["contacted", "Связались"], ["scheduled", "Записаны"], ["converted", "Купили"], ["lost", "Отказ"], ["", "Все"]];
  box.innerHTML = `<div class="seg">${sts.map(([k, l]) => `<button data-ls="${k}" class="${S.sub.leadSt === k ? "on" : ""}">${l}</button>`).join("")}</div>
    ${list.map((x) => `<div class="card"><div class="row between"><b>${LEAD[x.type]}</b>${chip(x.status)}</div>
      <p>${esc(x.name)}${ulink(x.user)} · ${esc(x.phone || "")}</p>${x.preferences ? `<p class="small muted pre">${esc(x.preferences)}</p>` : ""}
      <p class="small muted">${fdt(x.created_at)}</p>
      <label>Заметка менеджера</label><textarea data-note="${x.id}">${esc(x.manager_note || "")}</textarea>
      <div class="row wrap" style="margin-top:8px"><select data-st="${x.id}" style="width:auto">${sts.slice(0, 5).map(([k, l]) => `<option value="${k}" ${x.status === k ? "selected" : ""}>${l}</option>`).join("")}</select>
      <button class="btn sm" data-save="${x.id}">Сохранить</button>${x.user ? `<button class="btn sm primary" data-enroll="${x.id}">Записать</button>` : ""}</div></div>`).join("") || `<p class="muted">Пусто</p>`}`;
  box.querySelectorAll("[data-ls]").forEach((b) => b.onclick = () => { S.sub.leadSt = b.dataset.ls; renderAdmin(); });
  box.querySelectorAll("[data-save]").forEach((b) => b.onclick = async () => { const id = b.dataset.save; await run(() => api("lead_update", { id, status: q(box, `[data-st="${id}"]`).value, manager_note: q(box, `[data-note="${id}"]`).value }), "Сохранено"); renderAdmin(); });
  box.querySelectorAll("[data-enroll]").forEach((b) => b.onclick = () => { const x = list.find((y) => y.id === b.dataset.enroll); enrollSheet({ student: x.user, lead_id: x.id, kind: x.type === "trial" ? "trial" : x.type === "weekend_lesson" ? "weekend" : "subscription" }); });
}
async function enrollSheet(pre) {
  const teachers = (await api("teachers_admin_list")).filter((t) => t.active);
  let student = pre.student || null, hour = null;
  sheet(`<h2>Запись на урок</h2>
    <label>Резидент</label><div id="stu"></div>
    <label>Что</label><select id="kind"><option value="subscription">Абонемент 8 уроков</option><option value="trial">Пробный урок</option><option value="weekend">Доп. урок (только Пт–Вс)</option></select>
    <label>Преподаватель</label><select id="t">${teachers.map((t) => `<option value="${t.user_id}">${esc(t.display_name)}${t.setup ? " · " + esc(t.setup.name) : ""}</option>`).join("")}</select>
    <div id="pairBox"><label>Дни</label><select id="pair"><option value="mon_wed">Пн + Ср</option><option value="tue_thu">Вт + Чт</option></select></div>
    <label id="dl">Начать с</label><input type="date" id="date" value="${localDate()}">
    <button class="btn" id="find">Найти свободное время</button><div id="slots"></div>
    <div id="wkBox" style="display:none"><h3 style="margin-top:14px">Индив: условия</h3>
      <label>Длительность</label><select id="hrs">${[1, 1.5, 2, 3].map((h) => `<option value="${h}" ${Math.abs(h - S.settings.schedule.lesson_minutes / 60) < 0.01 ? "selected" : ""}>${hrsTxt(h)}</option>`).join("")}</select>
      <label>Перенос: сколько раз можно (0 — нельзя)</label><input id="xm" type="number" min="0" max="10" value="${(S.settings.policy || {}).indiv_xfer_max ?? 1}">
      <label>Штраф за перенос, % от стоимости</label><input id="xp" type="number" min="0" max="100" value="${(S.settings.policy || {}).indiv_xfer_pct ?? 0}">
      <label>Макс. срок переноса: новая дата не позже чем через, дн.</label><input id="xd" type="number" min="0" max="90" value="${(S.settings.policy || {}).indiv_xfer_days ?? 14}"></div>
    <label>Сумма к оплате, ₸ (пусто — по прайсу, 0 — бесплатно)</label><input id="amt" type="number" placeholder="по прайсу">
    <button class="btn primary" id="go" disabled>Записать</button>`, (el) => {
    if (!teachers.length) q(el, "#slots").innerHTML = `<p style="color:var(--danger)">Сначала добавьте преподавателя во вкладке «Люди».</p>`;
    const drawStu = () => {
      q(el, "#stu").innerHTML = student ? `<div class="row between card" style="margin:0"><span>${esc(uname(student))}</span><button class="btn sm ghost" id="chg">Сменить</button></div>`
        : `<input id="sq" placeholder="Имя, @username или телефон"><div id="sr"></div>`;
      if (student) { q(el, "#chg").onclick = () => { student = null; drawStu(); }; return; }
      let tmo; q(el, "#sq").oninput = () => { clearTimeout(tmo); tmo = setTimeout(async () => {
        const r = await api("users_list", { q: val(el, "#sq") });
        q(el, "#sr").innerHTML = r.slice(0, 8).map((u) => `<div class="list-item tap" data-u="${u.id}">${esc(uname(u))} ${u.username ? "@" + esc(u.username) : ""}</div>`).join("") || `<p class="small muted">Не найдено. Человек должен хотя бы раз открыть бота.</p>`;
        q(el, "#sr").querySelectorAll("[data-u]").forEach((d) => d.onclick = () => { student = r.find((u) => u.id === d.dataset.u); drawStu(); });
      }, 300); };
    };
    drawStu();
    if (pre.kind) q(el, "#kind").value = pre.kind;
    if (pre.date) q(el, "#date").value = pre.date;
    if (pre.amount === 0) q(el, "#amt").value = "0";
    const syncKind = () => { const k = val(el, "#kind"); q(el, "#pairBox").style.display = k === "subscription" ? "" : "none"; q(el, "#wkBox").style.display = k === "weekend" ? "" : "none"; q(el, "#dl").textContent = k === "subscription" ? "Начать с" : "Дата"; hour = null; q(el, "#slots").innerHTML = ""; q(el, "#go").disabled = true; };
    q(el, "#kind").onchange = syncKind; syncKind();
    q(el, "#find").onclick = async () => {
      const k = val(el, "#kind");
      if (k === "weekend" && !S.settings.schedule.rental_days.includes(wd(val(el, "#date")))) return toast("Доп. урок можно поставить только в Пт–Вс", true);
      const r = await run(() => api("free_slots", { teacher_id: val(el, "#t"), kind: k, day_pair: val(el, "#pair"), start_date: val(el, "#date"), date: val(el, "#date"), hours: val(el, "#hrs") }));
      q(el, "#slots").innerHTML = (k === "subscription" ? `<p class="small muted">Даты: ${r.slots[0].dates.map((d) => fdate(d).slice(0, 5)).join(", ")}</p>` : "")
        + `<div class="slots">${r.slots.map((s) => `<button class="slot ${s.ok ? "" : "off"}" data-h="${s.hour}" ${s.ok ? "" : "disabled"} title="${(s.conflicts || []).join(", ")}">${s.hour}:00</button>`).join("")}</div>`;
      if (pre.hour != null) { const hb = q(el, `#slots [data-h="${pre.hour}"]:not([disabled])`); if (hb) { hour = pre.hour; hb.classList.add("on"); q(el, "#go").disabled = false; } }
      q(el, "#slots").querySelectorAll("[data-h]").forEach((b) => b.onclick = () => { hour = Number(b.dataset.h); q(el, "#slots").querySelectorAll(".slot").forEach((x) => x.classList.remove("on")); b.classList.add("on"); q(el, "#go").disabled = false; });
    };
    q(el, "#go").onclick = async () => {
      if (!student) return toast("Выберите резидента", true);
      const k = val(el, "#kind");
      const base = { student_id: student.id, teacher_id: val(el, "#t"), start_hour: hour, amount: val(el, "#amt"), lead_id: pre.lead_id };
      if (k === "weekend") await run(() => api("weekend_lesson_create", { ...base, date: val(el, "#date"), hours: val(el, "#hrs"), xfer_max: val(el, "#xm"), xfer_pct: val(el, "#xp"), xfer_days: val(el, "#xd") }), "Записано");
      else await run(() => api("subscription_create", { ...base, kind: k, day_pair: val(el, "#pair"), start_date: val(el, "#date"), date: val(el, "#date") }), "Записано, резиденту отправлено уведомление");
      closeSheet(); renderAdmin();
    };
  });
}
async function aPays(box) {
  S.sub.paySt ??= "pending";
  const list = await api("payments_list", { status: S.sub.paySt || undefined });
  const sts = [["pending", "На проверке"], ["awaiting_receipt", "Ждут чек"], ["approved", "Оплачено"], ["rejected", "Отклонено"], ["", "Все"]];
  box.innerHTML = `<div class="seg">${sts.map(([k, l]) => `<button data-ps="${k}" class="${S.sub.paySt === k ? "on" : ""}">${l}</button>`).join("")}</div>
    ${list.map((p) => `<div class="card"><div class="row between"><b>${PURPOSE[p.purpose]} · ${money(p.amount)}</b>${chip(p.status)}</div>
      <p>${esc(uname(p.user))}${ulink(p.user)}${p.user && p.user.phone ? " · " + esc(p.user.phone) : ""}</p><p class="small muted">${fdt(p.created_at)}</p>
      <div class="row wrap">${p.receipt_path ? `<button class="btn sm" data-rc="${p.id}">Открыть чек</button>` : ""}
      ${["pending", "awaiting_receipt", "rejected"].includes(p.status) ? `<button class="btn sm primary" data-ok="${p.id}">${p.receipt_path ? "Подтвердить" : "Оплачено (без чека)"}</button><button class="btn sm danger" data-no="${p.id}">Отклонить</button>` : ""}</div></div>`).join("") || `<p class="muted">Пусто</p>`}`;
  box.querySelectorAll("[data-ps]").forEach((b) => b.onclick = () => { S.sub.paySt = b.dataset.ps; renderAdmin(); });
  box.querySelectorAll("[data-rc]").forEach((b) => b.onclick = async () => { const r = await run(() => api("payment_receipt_url", { id: b.dataset.rc })); if (r.url) { if (tg) tg.openLink(r.url); else window.open(r.url); } });
  box.querySelectorAll("[data-ok]").forEach((b) => b.onclick = async () => { await run(() => api("payment_review", { id: b.dataset.ok, approve: true }), "Подтверждено"); renderAdmin(); });
  box.querySelectorAll("[data-no]").forEach((b) => b.onclick = () => sheet(`<h2>Отклонить чек</h2><label>Причина (увидит клиент)</label><input id="r" value="Сумма или получатель не совпадают"><button class="btn danger" id="go">Отклонить</button>`, (el) => {
    q(el, "#go").onclick = async () => { await run(() => api("payment_review", { id: b.dataset.no, approve: false, reason: val(el, "#r") }), "Отклонено"); closeSheet(); renderAdmin(); };
  }));
}
async function aStudents(box) {
  const list = await api("students_list");
  box.innerHTML = `<button class="btn primary" id="new">+ Записать на урок</button>
    ${list.map((s) => `<div class="card"><div class="row between"><b>${esc(uname(s.student))}</b>${chip(s.status)}</div>
      <p class="small">${s.kind === "trial" ? "Пробный" : `Абонемент · ${s.day_pair === "mon_wed" ? "Пн+Ср" : "Вт+Чт"} ${s.start_hour}:00`} · ${esc(s.teacher && s.teacher.display_name)}</p>
      <p class="small muted">Прошло: ${s.used} · осталось: ${s.left} · переносов: ${s.transfers_used}${s.expires_on ? ` · до ${fdate(s.expires_on)}` : ""}</p>
      ${ulink(s.student)} <button class="btn sm danger" data-cx="${s.id}" style="float:right">Отменить</button></div>`).join("") || `<p class="muted">Нет активных абонементов</p>`}`;
  q(box, "#new").onclick = () => enrollSheet({});
  box.querySelectorAll("[data-cx]").forEach((b) => {
    const s = list.find((x) => x.id === b.dataset.cx);
    b.onclick = () => cancelSheet({
      title: s.kind === "trial" ? "Отменить пробный урок" : "Отменить абонемент",
      text: "Будущие уроки будут отменены.", payment: s.payment,
      suggest: s.payment ? Math.round(s.payment.amount * s.left / Math.max(1, s.lessons_total)) : 0,
      hint: s.kind === "trial" ? "" : `Неиспользовано уроков: ${s.left} из ${s.lessons_total}.`,
      go: (reason, refund_amount) => api("subscription_cancel", { id: s.id, reason, refund_amount }),
    });
  });
}
async function aSched(box) {
  S.sub.week ||= (() => { const t = localDate(); const w = wd(t); return addDays(t, w === 0 ? -6 : 1 - w); })();
  const from = S.sub.week, to = addDays(from, 6);
  const d = await api("schedule_range", { from, to });
  let html = `<div class="row between"><button class="btn sm ghost" id="pw">←</button><b>${fdate(from).slice(0, 5)} – ${fdate(to).slice(0, 5)}</b><button class="btn sm ghost" id="nw">→</button></div>`;
  for (let i = 0; i < 7; i++) {
    const day = addDays(from, i);
    const ls = (d.lessons || []).filter((l) => localDate(new Date(l.starts_at)) === day);
    const rs = (d.rentals || []).filter((r) => localDate(new Date(r.starts_at)) === day);
    html += `<div class="day-head">${WD[wd(day)]} ${fdate(day).slice(0, 5)}</div>`;
    html += ls.map((l) => `<div class="list-item"><b>${ftime(l.starts_at)}</b> ${esc(uname(l.student))} · ${esc(l.teacher && l.teacher.display_name)} <span class="small muted">${l.setup ? esc(l.setup.name) : ""}</span> ${chip(l.status)}</div>`).join("");
    html += rs.map((r) => `<div class="list-item"><b>${ftime(r.starts_at)}–${ftime(r.ends_at)}</b> Аренда · ${esc(uname(r.renter))} <span class="small muted">${r.setup ? esc(r.setup.name) : ""}</span> ${chip(r.status)}</div>`).join("");
    if (!ls.length && !rs.length) html += `<p class="small muted">—</p>`;
  }
  box.innerHTML = html;
  q(box, "#pw").onclick = () => { S.sub.week = addDays(from, -7); renderAdmin(); };
  q(box, "#nw").onclick = () => { S.sub.week = addDays(from, 7); renderAdmin(); };
}
async function aRentals(box) {
  const [list, extras] = await Promise.all([api("rentals_list"), api("rental_extras_admin")]);
  const exHtml = `<div class="card"><div class="row between"><h3 style="margin:0">Доп. оборудование</h3><button class="btn sm" id="exAdd">+ Добавить</button></div>
    ${extras.map((x) => `<div class="list-item row between"><span>${esc(x.name)} · ${money(x.price)}${x.price_type === "per_hour" ? "/ч" : " за аренду"}${x.active ? "" : ' <span class="chip">скрыто</span>'}</span><button class="btn sm ghost" data-exe="${x.id}">Изменить</button></div>`).join("") || `<p class="small muted">Пока ничего — арендатор этот блок не видит.</p>`}</div>`;
  box.innerHTML = exHtml + `<h3>Брони</h3>` + list.map((r) => `<div class="card"><div class="row between"><b>${fdt(r.starts_at)}–${ftime(r.ends_at)}</b><span>${(r.requests || []).some((x) => x.status === "pending") ? '<span class="chip warn">нужен ответ</span> ' : ""}${chip(r.status)}</span></div>
    <p>${esc(uname(r.renter))}${ulink(r.renter)}${r.setup ? " · " + esc(r.setup.name) : ""} · ${money(r.amount)} · оплата: ${chip(r.payment ? r.payment.status : "—")}</p>
    ${(r.extras || []).length ? `<p class="small">+ ${r.extras.map((x) => esc(x.name)).join(", ")}</p>` : ""}${r.note ? `<p class="small muted pre">${esc(r.note)}</p>` : ""}
    ${(r.requests || []).length ? `<div style="margin-top:6px"><p class="small muted" style="margin:0 0 2px">Дополнительно</p>${r.requests.map((x) => `<div class="list-item"><div class="row between"><span>${reqIcon(x)} ${esc(x.text)}</span><button class="btn sm ${x.status === "pending" ? "primary" : "ghost"}" data-rq="${r.id}" data-ri="${x.id}">${x.status === "pending" ? "Ответить" : "Изменить"}</button></div>${x.answer ? `<p class="small muted" style="margin:2px 0 0">${esc(x.answer)}</p>` : ""}</div>`).join("")}</div>` : ""}
    ${r.finished_at ? `<p class="small muted">🏁 Арендатор завершил в ${ftime(r.finished_at)}${(r.moves_used || 0) ? ` · переносов: ${r.moves_used}` : ""}</p>` : ((r.moves_used || 0) ? `<p class="small muted">Переносов: ${r.moves_used}</p>` : "")}
    ${r.rating ? `<p class="small" style="color:${r.rating <= 3 ? "var(--danger)" : "var(--accent)"}">${starsTxt(r.rating)}${r.rating_comment ? ` <span style="color:var(--text)">«${esc(r.rating_comment)}»</span>` : ""}</p>` : ""}
    <button class="btn sm danger" data-x="${r.id}">Отменить</button></div>`).join("") || `<p class="muted">Броней нет</p>`;
  const exForm = (x) => sheet(`<h2>${x ? "Изменить" : "Новое"} доп. оборудование</h2>
    <label>Название</label><input id="n" value="${esc(x ? x.name : "")}" placeholder="Камера для записи">
    <label>Описание</label><input id="d" value="${esc(x ? x.description || "" : "")}" placeholder="2 камеры + свет">
    <label>Цена, ₸</label><input id="p" type="number" value="${x ? x.price : 5000}">
    <label>Как считать</label><select id="t"><option value="per_rental">За аренду</option><option value="per_hour">За час</option></select>
    <label class="check"><input type="checkbox" id="a" ${!x || x.active ? "checked" : ""}> Показывать арендаторам</label>
    <button class="btn primary" id="go">Сохранить</button>`, (el) => {
    if (x) q(el, "#t").value = x.price_type;
    q(el, "#go").onclick = async () => { await run(() => api("rental_extra_upsert", { id: x && x.id, name: val(el, "#n"), description: val(el, "#d"), price: val(el, "#p"), price_type: val(el, "#t"), active: q(el, "#a").checked }), "Сохранено"); closeSheet(); renderAdmin(); };
  });
  box.querySelectorAll("[data-rq]").forEach((b) => b.onclick = () => {
    const r = list.find((x) => x.id === b.dataset.rq), x = r.requests.find((y) => y.id === b.dataset.ri);
    sheet(`<h2>Запрос арендатора</h2><p>«${esc(x.text)}»</p><p class="small muted">${esc(uname(r.renter))} · ${fdt(r.starts_at)}–${ftime(r.ends_at)}</p>
      <label>Комментарий (необязательно)</label><input id="an" maxlength="300" value="${esc(x.answer || "")}" placeholder="Например: возьмём из кладовой / платно, 3 000 ₸">
      <div class="row" style="gap:8px;margin-top:12px"><button class="btn primary" id="yes" style="flex:1">✅ Есть</button><button class="btn danger" id="no" style="flex:1">❌ Нет</button></div>`, (el) => {
      const send = (status) => async () => { await run(() => api("rental_request_answer", { rental_id: r.id, request_id: x.id, status, answer: val(el, "#an") }), "Ответ отправлен"); closeSheet(); renderAdmin(); };
      q(el, "#yes").onclick = send("yes"); q(el, "#no").onclick = send("no");
    });
  });
  q(box, "#exAdd").onclick = () => exForm(null);
  box.querySelectorAll("[data-exe]").forEach((b) => b.onclick = () => exForm(extras.find((x) => x.id === b.dataset.exe)));
  box.querySelectorAll("[data-x]").forEach((b) => {
    const r = list.find((x) => x.id === b.dataset.x);
    b.onclick = () => cancelSheet({
      title: "Отменить бронь студии", text: `${fdt(r.starts_at)}–${ftime(r.ends_at)}, ${esc(uname(r.renter))}`,
      payment: r.payment ? { ...r.payment, amount: r.amount } : null, suggest: r.amount,
      go: (reason, refund_amount) => api("rental_cancel", { id: r.id, reason, refund_amount, staff: true }),
    });
  });
}
async function aEquip(box) {
  const list = await api("equipment_list");
  const T = { broken: "Сломалось", buy: "Купить", repair: "Ремонт", other: "Другое" };
  box.innerHTML = `<button class="btn" id="new">+ Новый запрос</button>` + list.map((r) => `<div class="card"><div class="row between"><b>${T[r.type]}${r.setup ? " · " + esc(r.setup.name) : ""}${r.rental_id ? " · во время аренды" : ""}</b>${chip(r.status)}</div>
    <p class="pre">${esc(r.text)}</p>${r.photo_url ? `<div class="photo-row"><img src="${r.photo_url}" data-open="${r.photo_url}"></div>` : ""}
    <p class="small muted">${esc(uname(r.author))} · ${fdt(r.created_at)}</p>
    <select data-es="${r.id}" style="width:auto"><option value="open">Открыт</option><option value="in_progress">В работе</option><option value="done">Готово</option></select></div>`).join("");
  q(box, "#new").onclick = equipmentSheet;
  box.querySelectorAll("[data-es]").forEach((s) => { s.value = list.find((r) => r.id === s.dataset.es).status; s.onchange = async () => { await run(() => api("equipment_update", { id: s.dataset.es, status: s.value }), "Обновлено"); }; });
}
async function aHand(box) {
  const list = await api("handovers_list");
  box.innerHTML = list.map((h) => `<div class="card"><div class="row between"><b>${h.kind === "checkin" ? "Приёмка" : "Сдача"} · ${esc(uname(h.user))}</b>${h.has_issue ? `<span class="chip bad">замечание</span>` : `<span class="chip ok">ок</span>`}</div>
    <p class="small muted">${fdt(h.created_at)}</p>${h.note ? `<p class="pre">${esc(h.note)}</p>` : ""}
    ${Object.entries(h.checklist || {}).filter(([, v]) => !v).map(([k]) => `<p class="small" style="color:var(--danger)">✗ ${esc(k)}</p>`).join("")}
    <div class="photo-row">${(h.photo_urls || []).filter(Boolean).map((u) => `<img src="${u}" data-open="${u}">`).join("")}</div></div>`).join("") || `<p class="muted">Пока нет</p>`;
}
async function aCerts(box) {
  const list = await api("certificates_list");
  const M = { cash: "нал", cashless: "безнал", online: "онлайн" };
  const K = { trial: "Пробный", subscription: "Абонемент", amount: "Сумма" };
  box.innerHTML = `<button class="btn" id="new">+ Выдать сертификат вручную</button>` + list.map((c) => `<div class="card"><div class="row between"><b>${K[c.kind]} · ${money(c.value)}</b>${chip(c.status)}</div>
    ${c.code ? `<p><code>${esc(c.code)}</code>${c.expires_on ? ` · до ${fdate(c.expires_on)}` : ""}</p>` : ""}
    <p class="small muted">${c.recipient_name ? "Кому: " + esc(c.recipient_name) + (c.recipient_username ? " @" + esc(c.recipient_username) : "") + " · " : ""}Оформил: ${esc(uname(c.buyer))}${c.payment_method ? " · " + M[c.payment_method] : ""}</p>
    ${c.redeemer ? `<p class="small">Получатель: ${esc(uname(c.redeemer))}${ulink(c.redeemer)}${c.redeemer.phone ? " · " + esc(c.redeemer.phone) : ""}</p>` : ""}
    ${c.preferred_at ? `<p>🕒 Выбрано время: <b>${fdt(c.preferred_at)}</b></p>${c.redeem_comment ? `<p class="small muted">${esc(c.redeem_comment)}</p>` : ""}` : ""}
    <div class="row wrap">${c.code ? `<button class="btn sm" data-qr="${c.id}">QR и ссылка</button>` : ""}${c.receipt_path ? `<button class="btn sm ghost" data-rcpt="${c.id}">Чек</button>` : ""}${c.preferred_at && c.redeemer ? `<button class="btn sm primary" data-enr="${c.id}">Записать</button>` : ""}</div></div>`).join("");
  box.querySelectorAll("[data-qr]").forEach((b) => b.onclick = () => certShareSheet(list.find((x) => x.id === b.dataset.qr)));
  box.querySelectorAll("[data-rcpt]").forEach((b) => b.onclick = async () => { const r = await run(() => api("certificate_receipt_url", { id: b.dataset.rcpt })); if (r.url) { if (tg) tg.openLink(r.url); else window.open(r.url); } });
  box.querySelectorAll("[data-enr]").forEach((b) => b.onclick = () => {
    const c = list.find((x) => x.id === b.dataset.enr);
    const d = new Date(c.preferred_at);
    enrollSheet({ student: c.redeemer, kind: c.kind === "subscription" ? "subscription" : "trial", date: localDate(d), hour: Number(d.toLocaleString("en-GB", { timeZone: TZ, hour: "2-digit", hour12: false })), amount: 0 });
  });
  q(box, "#new").onclick = () => {
    let receipt = null;
    const p = S.settings.prices;
    sheet(`<h2>Выдать сертификат</h2>
      <label>Тип</label><select id="k"><option value="trial">Пробный урок · ${money(p.lesson * p.trial_pct / 100)}</option><option value="subscription">Абонемент · ${money(p.subscription)}</option><option value="amount">На сумму</option></select>
      <div id="sum" style="display:none"><label>Сумма, ₸</label><input id="v" type="number" value="20000"></div>
      <label>Кому (имя)</label><input id="r">
      <label>Telegram получателя (необязательно)</label><input id="u" placeholder="@nickname">
      <p class="small muted">Если указать @nickname — открыть и использовать сертификат сможет только этот аккаунт.</p>
      <label>Оплата</label><div class="seg"><button data-m="cash">Наличные</button><button data-m="cashless">Безнал</button></div>
      <div id="rc" style="display:none"><button class="btn" id="att">Прикрепить чек (фото или PDF)</button><p class="small muted" id="rcn"></p></div>
      <button class="btn primary" id="go">Выдать</button>`, (el) => {
      let method = null;
      q(el, "#k").onchange = () => q(el, "#sum").style.display = val(el, "#k") === "amount" ? "" : "none";
      el.querySelectorAll("[data-m]").forEach((b) => b.onclick = () => { method = b.dataset.m; el.querySelectorAll("[data-m]").forEach((x) => x.classList.toggle("on", x === b)); q(el, "#rc").style.display = method === "cashless" ? "" : "none"; });
      q(el, "#att").onclick = async () => { receipt = await pickFile(); if (receipt) q(el, "#rcn").textContent = "Чек прикреплён ✓"; };
      q(el, "#go").onclick = async () => {
        if (!method) return toast("Отметьте: наличные или безнал", true);
        if (method === "cashless" && !receipt) return toast("Прикрепите чек", true);
        const c = await run(() => api("certificate_issue", { kind: val(el, "#k"), value: val(el, "#v"), recipient_name: val(el, "#r"), recipient_username: val(el, "#u"), method, receipt: receipt && receipt.data, mime: receipt && receipt.mime }), "Сертификат выдан");
        certShareSheet(c); renderAdmin();
      };
    });
  };
}
async function aPeople(box) {
  const isF = S.role === "owner";
  S.sub.peopleTab ||= isF ? "users" : "teachers";
  const seg = `<div class="seg">${[["users", "Доступы"], ["teachers", "Преподаватели"], ["setups", "Сетапы"]].filter(([k]) => k !== "users" || isF).map(([k, l]) => `<button data-pt="${k}" class="${S.sub.peopleTab === k ? "on" : ""}">${l}</button>`).join("")}</div>`;
  const bindSeg = () => box.querySelectorAll("[data-pt]").forEach((b) => b.onclick = () => { S.sub.peopleTab = b.dataset.pt; renderAdmin(); });
  if (S.sub.peopleTab === "users") {
    box.innerHTML = seg + `<input id="sq" placeholder="Поиск: имя, @username, телефон" value="${esc(S.sub.pq || "")}"><div id="ul"></div>`; bindSeg();
    const draw = async () => {
      const list = await api("users_list", { q: val(box, "#sq") });
      const R = [["owner", "фаундер"], ["admin", "администратор"], ["teacher", "преподаватель"], ["student", "резидент"]];
      q(box, "#ul").innerHTML = list.map((u) => `<div class="card"><b>${esc(uname(u))}</b>${ulink(u)}<p class="small muted">${esc(u.phone || "")}</p>
        <div class="row wrap">${R.map(([r, l]) => `<label class="check" style="margin:0"><input type="checkbox" data-u="${u.id}" data-r="${r}" ${u.roles.includes(r) ? "checked" : ""}> ${l}</label>`).join("")}</div>
        <button class="btn sm" data-sv="${u.id}">Сохранить роли</button></div>`).join("") || `<p class="muted">Никого</p>`;
      bindLinks(box);
      q(box, "#ul").querySelectorAll("[data-sv]").forEach((b) => b.onclick = async () => {
        const roles = [...box.querySelectorAll(`[data-u="${b.dataset.sv}"]`)].filter((c) => c.checked).map((c) => c.dataset.r);
        await run(() => api("user_roles_set", { user_id: b.dataset.sv, roles }), "Роли сохранены");
      });
    };
    let t; q(box, "#sq").oninput = () => { S.sub.pq = val(box, "#sq"); clearTimeout(t); t = setTimeout(draw, 300); };
    await draw();
  } else if (S.sub.peopleTab === "teachers") {
    const [list, setups, reqs] = await Promise.all([api("teachers_admin_list"), api("setups_list"), api("teacher_requests_list")]);
    const approval = S.settings.team && S.settings.team.teacher_approval;
    box.innerHTML = seg + `<button class="btn primary" id="addT">+ Добавить преподавателя</button>
      ${!isF && approval ? `<p class="small muted">Новых преподавателей согласует фаундер.</p>` : ""}
      ${reqs.length ? `<h3>На согласовании</h3>` + reqs.map((r) => `<div class="card"><b>${esc(uname(r.user))}</b>${ulink(r.user)}<p class="small muted">Предложил: ${esc(uname(r.by))}${r.note ? " · " + esc(r.note) : ""}</p>
        ${isF ? `<div class="row"><button class="btn sm primary" data-ap="${r.id}">Одобрить</button><button class="btn sm danger" data-rj="${r.id}">Отклонить</button></div>` : `<span class="chip warn">ждёт фаундера</span>`}</div>`).join("") : ""}` + list.map((t) => `<div class="card" data-t="${t.user_id}">
      <label>Имя на сайте</label><input data-f="display_name" value="${esc(t.display_name || "")}">
      <label>Стиль</label><input data-f="style" value="${esc(t.style || "")}" placeholder="House, Techno…">
      <label>О себе</label><textarea data-f="bio">${esc(t.bio || "")}</textarea>
      <label>Ссылки на миксы (через пробел)</label><input data-f="mix_links" value="${esc(t.mix_links || "")}">
      <p class="small muted" style="margin-top:10px">Сетап: <b>${esc((setups.find((s) => s.id === t.setup_id) || {}).name || "не выбран")}</b> — выбирает преподаватель в своём кабинете.</p>
      ${S.role === "owner" ? `<label>Ставка за урок, ₸</label><input data-f="rate_per_lesson" type="number" value="${t.rate_per_lesson}">` : ""}
      <label class="check"><input type="checkbox" data-f="active" ${t.active ? "checked" : ""}> Показывать и записывать</label>
      <button class="btn sm primary" data-save>Сохранить</button></div>`).join("");
    bindSeg();
    q(box, "#addT").onclick = addTeacherSheet;
    box.querySelectorAll("[data-ap]").forEach((b) => b.onclick = async () => { await run(() => api("teacher_request_decide", { id: b.dataset.ap, approve: true }), "Преподаватель добавлен"); renderAdmin(); });
    box.querySelectorAll("[data-rj]").forEach((b) => b.onclick = async () => { await run(() => api("teacher_request_decide", { id: b.dataset.rj, approve: false }), "Отклонено"); renderAdmin(); });
    box.querySelectorAll("[data-t]").forEach((c) => q(c, "[data-save]").onclick = async () => {
      const p = { user_id: c.dataset.t };
      c.querySelectorAll("[data-f]").forEach((i) => p[i.dataset.f] = i.type === "checkbox" ? i.checked : i.value);
      await run(() => api("teacher_upsert", p), "Сохранено");
    });
  } else {
    const setups = await api("setups_list");
    box.innerHTML = seg + setups.map((s) => `<div class="card" data-s="${s.id}"><label>Название</label><input data-f="name" value="${esc(s.name)}"><label>Описание</label><input data-f="description" value="${esc(s.description || "")}">
      <label class="check"><input type="checkbox" data-f="active" ${s.active ? "checked" : ""}> Активен</label><button class="btn sm" data-save>Сохранить</button></div>`).join("")
      + `<div class="card"><h3>Новый сетап</h3><label>Название</label><input id="nn" placeholder="Pioneer CDJ-3000 + DJM-900"><label>Описание</label><input id="nd"><button class="btn primary" id="add">Добавить</button></div>`;
    bindSeg();
    box.querySelectorAll("[data-s]").forEach((c) => q(c, "[data-save]").onclick = async () => {
      await run(() => api("setup_upsert", { id: c.dataset.s, name: q(c, '[data-f="name"]').value, description: q(c, '[data-f="description"]').value, active: q(c, '[data-f="active"]').checked }), "Сохранено");
    });
    q(box, "#add").onclick = async () => { if (!val(box, "#nn")) return; await run(() => api("setup_upsert", { name: val(box, "#nn"), description: val(box, "#nd") }), "Добавлено"); S.info = await api("info"); renderAdmin(); };
  }
}

// ================= ОТМЕНЫ И ВОЗВРАТЫ =================
function cancelSheet({ title, text, payment, suggest, hint, go }) {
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
      if (r && r.refund && r.refund.status === "pending") { toast("Возврат добавлен во вкладку «Возвраты»"); S.sub.admin = "refunds"; }
      renderAdmin();
    };
  });
}
const REFUND_ST = { pending: ["нужно вернуть", "warn"], sent: ["ждём подтверждения", "acc"], confirmed: ["получен клиентом", "ok"], not_needed: ["без возврата", ""] };
const rchip = (s) => { const [t, c] = REFUND_ST[s] || [s, ""]; return `<span class="chip ${c}">${t}</span>`; };
const KIND = { subscription: "Абонемент", trial: "Пробный урок", rental: "Аренда студии", weekend_lesson: "Урок Пт–Вс", certificate: "Сертификат", other: "Покупка" };
async function aRefunds(box) {
  const list = await api("refunds_list");
  box.innerHTML = `<p class="small muted">Здесь отмены, по которым нужно вернуть деньги. Запись исчезает, когда клиент подтвердит получение возврата. Все отмены остаются в отчёте фаундера.</p>`
    + list.map((r) => `<div class="card"><div class="row between"><b>${KIND[r.kind]} · ${money(r.amount)}</b>${rchip(r.status)}</div>
      <p>${esc(uname(r.user))}${ulink(r.user)}${r.user && r.user.phone ? " · " + esc(r.user.phone) : ""}</p>
      ${r.reason ? `<p class="small muted">Причина: ${esc(r.reason)}</p>` : ""}<p class="small muted">Отменено ${fdt(r.created_at)}${r.sent_at ? ` · отправлено ${fdt(r.sent_at)}` : ""}</p>
      ${r.status === "pending" ? `<div class="row wrap"><button class="btn sm primary" data-sent="${r.id}">Возврат сделан</button><button class="btn sm ghost" data-nn="${r.id}">Возврат не нужен</button></div>` : ""}
      ${r.status === "sent" ? `<p class="small">Клиент должен подтвердить получение в приложении.</p>` : ""}</div>`).join("") || `<p class="muted">Нет возвратов в работе</p>`;
  box.querySelectorAll("[data-sent]").forEach((b) => b.onclick = () => sheet(`<h2>Возврат сделан</h2><label>Комментарий для клиента (необязательно)</label><input id="n" placeholder="Например: Kaspi перевод на +7…"><button class="btn primary" id="go">Отметить и уведомить клиента</button>`, (el) => {
    q(el, "#go").onclick = async () => { await run(() => api("refund_mark_sent", { id: b.dataset.sent, note: val(el, "#n") }), "Клиент получил уведомление"); closeSheet(); renderAdmin(); };
  }));
  box.querySelectorAll("[data-nn]").forEach((b) => b.onclick = () => sheet(`<h2>Возврат не нужен?</h2><p class="muted">Например, деньги так и не поступили.</p><label>Комментарий</label><input id="n"><button class="btn danger" id="go">Закрыть без возврата</button>`, (el) => {
    q(el, "#go").onclick = async () => { await run(() => api("refund_not_needed", { id: b.dataset.nn, note: val(el, "#n") }), "Закрыто"); closeSheet(); renderAdmin(); };
  }));
}

// ================= ЦЕНЫ (администратор) =================
const PRICE_FIELDS = [["lesson", "Урок (база для пробного и доплат)"], ["subscription", "Абонемент 8 уроков"], ["trial_pct", "Пробный, % от урока"], ["transfer_fee_pct", "Доплата за 2-й перенос, %"], ["rental_hour", "Аренда, час"], ["weekend_lesson", "Урок в Пт–Вс"]];
async function aPrices(box) {
  const st = await api("settings_get");
  box.innerHTML = `<div class="card"><h3>Цены, ₸</h3>${PRICE_FIELDS.map(([k, l]) => `<label>${l}</label><input type="number" data-k="${k}" value="${st.prices[k]}">`).join("")}
    <button class="btn primary" id="sv">Сохранить цены</button></div>`;
  q(box, "#sv").onclick = async () => {
    const value = { ...st.prices }; box.querySelectorAll("[data-k]").forEach((i) => value[i.dataset.k] = Number(i.value));
    await run(() => api("settings_set", { key: "prices", value }), "Цены сохранены");
    const me = await api("me"); S.settings = me.settings;
  };
}

function addTeacherSheet() {
  let picked = null;
  sheet(`<h2>Добавить преподавателя</h2><p class="small muted">Человек должен хотя бы раз открыть бота @${esc(S.settings.bot || "")}.</p>
    <label>Поиск</label><input id="sq" placeholder="Имя, @username или телефон"><div id="sr"></div>
    <label>Комментарий для фаундера (необязательно)</label><input id="nt" placeholder="Стиль, опыт, на каком сетапе">
    <button class="btn primary" id="go" disabled>Добавить</button>`, (el) => {
    let t; q(el, "#sq").oninput = () => { clearTimeout(t); t = setTimeout(async () => {
      const r = await api("users_list", { q: val(el, "#sq") });
      q(el, "#sr").innerHTML = r.slice(0, 8).map((u) => `<div class="list-item tap" data-u="${u.id}">${esc(uname(u))} ${u.username ? "@" + esc(u.username) : ""}${u.roles.includes("teacher") ? ' <span class="chip">уже препод</span>' : ""}</div>`).join("") || `<p class="small muted">Не найдено</p>`;
      q(el, "#sr").querySelectorAll("[data-u]").forEach((d) => d.onclick = () => { picked = r.find((u) => u.id === d.dataset.u); q(el, "#sr").innerHTML = `<div class="card">${esc(uname(picked))}</div>`; q(el, "#go").disabled = false; });
    }, 300); };
    q(el, "#go").onclick = async () => {
      const r = await run(() => api("teacher_add", { user_id: picked.id, note: val(el, "#nt") }));
      toast(r.status === "added" ? "Преподаватель добавлен" : "Отправлено фаундеру на согласование");
      closeSheet(); renderAdmin();
    };
  });
}

// ================= ФАУНДЕР =================
async function aOwner(box) {
  S.sub.month ||= localDate().slice(0, 7);
  const d = await api("owner_dashboard", { month: S.sub.month });
  const st = await api("settings_get");
  const [y, m] = S.sub.month.split("-").map(Number);
  const shift = (n) => { const dt = new Date(Date.UTC(y, m - 1 + n, 1)); return dt.toISOString().slice(0, 7); };
  const monthName = new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString("ru-RU", { month: "long", year: "numeric" });
  box.innerHTML = `<div class="row between"><button class="btn sm ghost" id="pm">←</button><b>${monthName}</b><button class="btn sm ghost" id="nm">→</button></div>
    <div class="grid2" style="margin-top:10px"><div class="stat"><span class="small muted">Выручка всего</span><b>${money(d.total)}</b></div><div class="stat"><span class="small muted">Выплаты преподам</span><b>${money(d.payout_total)}</b></div>
    <div class="stat"><span class="small muted">Школа</span><b>${money(d.school_revenue)}</b></div><div class="stat"><span class="small muted">Аренда</span><b>${money(d.rental_revenue)}</b></div>
    <div class="stat"><span class="small muted">Возвраты</span><b>−${money(d.refunds_total)}</b></div><div class="stat"><span class="small muted">Итого чистыми</span><b>${money(d.net_total)}</b></div></div>
    <h2>Отмены и возвраты</h2><div class="card">${(d.cancellations || []).map((c) => `<div class="list-item"><div class="row between"><span>${KIND[c.kind] || c.kind} · ${esc(uname(c.who))}</span><span class="small muted">${fdt(c.at)}</span></div>${c.reason ? `<p class="small muted">${esc(c.reason)}</p>` : ""}</div>`).join("") || `<p class="muted">Отмен не было</p>`}
      ${(d.refunds || []).length ? `<h3 style="margin-top:12px">Возвраты</h3>` + d.refunds.map((r) => `<div class="list-item row between"><span>${KIND[r.kind]} · ${esc(uname(r.user))} · ${money(r.amount)}</span>${rchip(r.status)}</div>`).join("") : ""}</div>
    <h2>Выплаты</h2><div class="card">${d.payouts.map((p) => `<div class="row between list-item"><span>${esc(p.teacher)} · ${p.lessons} ур. × ${money(p.rate)}</span><b>${money(p.payout)}</b></div>`).join("") || `<p class="muted">Нет преподавателей</p>`}</div>
    <h2>Загрузка сетапов</h2><div class="card">${d.load.map((l) => `<div class="list-item"><div class="row between"><span>${esc(l.setup)}</span><span>${l.lessons}/${l.capacity} · ${l.pct}%</span></div><div class="bar"><i style="width:${Math.min(100, l.pct)}%"></i></div></div>`).join("") || `<p class="muted">Добавьте сетапы</p>`}</div>
    <h2>Настройки</h2>
    <div class="card" id="pr"><h3>Цены, ₸</h3>
      ${[["lesson", "Урок (база для пробного и доплат)"], ["subscription", "Абонемент 8 уроков"], ["trial_pct", "Пробный, % от урока"], ["transfer_fee_pct", "Доплата за 2-й перенос, %"], ["rental_hour", "Аренда, час"], ["weekend_lesson", "Урок в Пт–Вс"]].map(([k, l]) => `<label>${l}</label><input type="number" data-k="${k}" value="${st.prices[k]}">`).join("")}
      <button class="btn primary" data-save="prices">Сохранить цены</button></div>
    <div class="card" id="sc"><h3>Расписание</h3>
      ${[["open_hour", "Открытие, час"], ["close_hour", "Закрытие, час"], ["min_rental_hours", "Мин. аренда, ч"], ["rental_buffer_minutes", "Запас после аренды, мин"], ["hold_minutes", "Бронь до чека, мин"], ["transfer_notice_hours", "Перенос не позже чем за, ч"], ["subscription_days", "Срок абонемента, дней"]].map(([k, l]) => `<label>${l}</label><input type="number" data-k="${k}" value="${st.schedule[k]}">`).join("")}
      <button class="btn primary" data-save="schedule">Сохранить расписание</button></div>
    <div class="card" id="pol"><h3>Отмены и переносы</h3>
      <p class="small muted">Отмена индива и аренды: штраф зависит от того, за сколько часов до начала. Границы — по убыванию.</p>
      ${[["cancel_h1", "Бесплатно, если до начала не меньше, ч"], ["cancel_p2", "Штраф, если меньше первой границы, %"], ["cancel_h2", "Вторая граница, ч"], ["cancel_p3", "Штраф, если меньше второй границы, %"], ["cancel_h3", "Третья граница, ч"], ["cancel_p4", "Штраф, если меньше третьей границы, %"],
        ["indiv_xfer_max", "Индивы: переносов по умолчанию"], ["indiv_xfer_pct", "Индивы: штраф за перенос, %"], ["indiv_xfer_days", "Индивы: макс. срок переноса, дн."],
        ["rental_xfer_max", "Аренда: переносов (без штрафа)"], ["rental_xfer_days", "Аренда: макс. срок переноса, дн."], ["problem_minutes_before", "Кнопка «Проблема» за … мин до начала аренды"]].map(([k, l]) => `<label>${l}</label><input type="number" data-k="${k}" value="${(S.settings.policy || {})[k] ?? ""}">`).join("")}
      <button class="btn primary" data-save="policy">Сохранить правила</button></div>
    <div class="card" id="sch"><h3>О школе</h3>
      <label>Название</label><input data-k="name" value="${esc(st.school.name)}"><label>Описание</label><textarea data-k="about">${esc(st.school.about)}</textarea>
      <label>Адрес</label><input data-k="address" value="${esc(st.school.address)}"><label>Контакты</label><input data-k="contacts" value="${esc(st.school.contacts)}">
      <button class="btn primary" data-save="school">Сохранить</button></div>
    <div class="card" id="team"><h3>Команда</h3><label class="check"><input type="checkbox" id="appr" ${st.team && st.team.teacher_approval ? "checked" : ""}> Новых преподавателей от администратора согласует фаундер</label>
      <button class="btn primary" id="saveTeam">Сохранить</button></div>
    <div class="card" id="pay"><h3>Реквизиты для оплаты</h3><textarea data-k="details">${esc(st.payment.details)}</textarea><button class="btn primary" data-save="payment">Сохранить</button></div>
    <div class="card" id="of"><h3>Оферта (версия ${st.offer.version})</h3><textarea data-k="text" style="min-height:160px">${esc(st.offer.text)}</textarea>
      <label class="check"><input type="checkbox" id="bump"> Новая версия — попросить всех принять заново</label><button class="btn primary" data-save="offer">Сохранить оферту</button></div>`;
  q(box, "#pm").onclick = () => { S.sub.month = shift(-1); renderAdmin(); };
  q(box, "#nm").onclick = () => { S.sub.month = shift(1); renderAdmin(); };
  q(box, "#saveTeam").onclick = async () => {
    await run(() => api("settings_set", { key: "team", value: { ...(st.team || {}), teacher_approval: q(box, "#appr").checked } }), "Сохранено");
    const me = await api("me"); S.settings = me.settings;
  };
  const cardOf = { prices: "#pr", schedule: "#sc", policy: "#pol", school: "#sch", payment: "#pay", offer: "#of" };
  box.querySelectorAll("[data-save]").forEach((b) => b.onclick = async () => {
    const key = b.dataset.save; const c = q(box, cardOf[key]);
    const value = { ...(key === "policy" ? S.settings.policy : st[key]) };
    c.querySelectorAll("[data-k]").forEach((i) => value[i.dataset.k] = i.type === "number" ? Number(i.value) : i.value);
    if (key === "offer" && q(box, "#bump").checked) value.version = (st.offer.version || 1) + 1;
    await run(() => api("settings_set", { key, value }), "Сохранено");
    const me = await api("me"); S.settings = me.settings; renderAdmin();
  });
}

// ================= Я =================
async function renderMe() {
  const buyer = ["guest", "student"].includes(S.role);
  const [pays, certs, refunds] = buyer ? await Promise.all([api("my_payments"), api("my_certificates"), api("my_refunds")]) : [[], [], []];
  $app.innerHTML = `<h1>${esc(uname(S.me))}</h1>
    <div class="row wrap">${myRoles().map((r) => `<span class="chip ${r === S.role ? "acc" : ""}">${roleLabel(r)}</span>`).join("")}</div>
    ${refunds.map((r) => `<div class="card" style="border-color:#3d4d10"><div class="row between"><b>Возврат ${money(r.amount)}</b>${rchip(r.status)}</div>
      ${r.reason ? `<p class="small muted">${esc(r.reason)}</p>` : ""}${r.note ? `<p class="small">${esc(r.note)}</p>` : ""}
      ${r.status === "sent" ? `<p>Мы отправили деньги. Получили?</p><button class="btn primary" data-rc="${r.id}">Да, возврат получил</button>` : `<p class="small muted">Оформляем возврат — сообщим, когда отправим.</p>`}</div>`).join("")}
    ${myRoles().length > 1 ? `<button class="btn ghost" id="sw">Сменить роль · сейчас ${roleLabel(S.role)}</button>` : ""}
    <label>Телефон</label><div class="row"><input id="ph" type="tel" value="${esc(S.me.phone || "")}" placeholder="+7…"><button class="btn sm" id="sv">OK</button></div>
    ${buyer ? `<h2>История покупок</h2>` : ""}${pays.map((p) => `<div class="card"><div class="row between"><span>${p.title ? esc(p.title) : PURPOSE[p.purpose]}</span>${chip(p.status)}</div>
      ${["awaiting_receipt", "rejected"].includes(p.status) ? payBlock(p) : `<p class="small muted">${money(p.amount)} · ${fdt(p.created_at)}</p>`}</div>`).join("") || (buyer ? `<p class="muted">Покупок пока не было</p>` : "")}
    ${certs.length ? `<h2>Мои сертификаты</h2>` + certs.map((c) => `<div class="card"><div class="row between"><b>${money(c.value)}</b>${chip(c.status)}</div>${c.code ? `<p>Код: <code>${esc(c.code)}</code></p>` : ""}${c.recipient_name ? `<p class="small muted">Для: ${esc(c.recipient_name)}</p>` : ""}${c.code && c.status === "active" ? `<button class="btn sm" data-myqr="${c.id}">QR и ссылка для получателя</button>` : ""}</div>`).join("") : ""}
    ${buyer ? `<h2>Документы</h2><button class="btn ghost" id="offer">Публичная оферта</button>` : ""}`;
  bindPay($app);
  q($app, "#sv").onclick = async () => { await run(() => api("profile_update", { phone: val($app, "#ph") }), "Сохранено"); S.me.phone = val($app, "#ph"); };
  const sw = q($app, "#sw"); if (sw) sw.onclick = rolePicker;
  $app.querySelectorAll("[data-myqr]").forEach((b) => b.onclick = () => certShareSheet(certs.find((x) => x.id === b.dataset.myqr)));
  $app.querySelectorAll("[data-rc]").forEach((b) => b.onclick = async () => { await run(() => api("refund_confirm", { id: b.dataset.rc }), "Спасибо! Возврат закрыт"); renderMe(); });
  if (q($app, "#offer")) q($app, "#offer").onclick = () => sheet(`<h2>Оферта</h2><div class="pre small">${esc(S.settings.offer.text)}</div>`);
}

// ---------- старт ----------
(async function boot() {
  if (tg) { tg.ready(); tg.expand(); try { tg.setHeaderColor("#0b0b0d"); tg.setBackgroundColor("#0b0b0d"); } catch (_) {} }
  if (!tg || !tg.initData) {
    $app.innerHTML = `<div class="splash"><div class="logo">UNDER<span>FOUND</span></div><p class="muted">Откройте приложение через Telegram-бота школы.</p></div>`;
    return;
  }
  try {
    const [me, info] = await Promise.all([api("me"), api("info")]);
    S.me = me.user; S.teacher = me.teacher; S.settings = me.settings; S.info = info;
    const rs = myRoles();
    if (rs.length > 1) rolePicker(); else startRole(rs[0]);
    const sp = (tg.initDataUnsafe && tg.initDataUnsafe.start_param) || "";
    const certCode = new URLSearchParams(location.search).get("cert") || (sp.startsWith("cert_") ? sp.slice(5) : "");
    if (certCode) certViewSheet(certCode);
  } catch (e) {
    $app.innerHTML = `<div class="splash"><div class="logo">UNDER<span>FOUND</span></div><p class="muted">${esc(e.message)}</p></div>`;
  }
})();
