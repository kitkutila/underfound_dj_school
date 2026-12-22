/* UNDERFOUND — Telegram Mini App школы диджеинга */
// Функция запускается рядом с базой (Сингапур): по умолчанию её выбирают ближе к человеку (Франкфурт), и каждый запрос к базе идёт через полмира
const API = "https://tnqforeahuidxgbuexfs.supabase.co/functions/v1/school?forceFunctionRegion=ap-southeast-1";
const tg = window.Telegram && window.Telegram.WebApp;
const S = { me: null, teacher: null, settings: null, info: null, tab: "home", sub: {} };
const $app = document.getElementById("app");
const $tabs = document.getElementById("tabs");

// ---------- утилиты ----------
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (n) => (Number(n) || 0).toLocaleString("ru-RU") + "\u00a0₸";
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

// Вход: внутри Telegram — подпись мини-приложения, в обычном браузере — сессия после входа
const SESSION_KEY = "uf_session";
const inTg = () => !!(tg && tg.initData);
const getSession = () => { try { return localStorage.getItem(SESSION_KEY) || ""; } catch (_) { return ""; } };
const setSession = (t) => { try { if (t) localStorage.setItem(SESSION_KEY, t); else localStorage.removeItem(SESSION_KEY); } catch (_) {} };
// тонкая полоса вверху, пока ждём ответ сервера (появляется, если ответ дольше 0,2 с)
let inflight = 0;
function busy(d) { inflight = Math.max(0, inflight + d); document.documentElement.classList.toggle("busy", inflight > 0); }
// Аренда: n часов × цена часа, скидка за длительность (2–3 ч, 4–6 ч, 7–12 ч), как на сервере
const rentRate = (n) => { const p = S.settings.prices; return n >= 10 ? (p.rate_10_12 ?? 7500) : n >= 6 ? (p.rate_6_9 ?? 8000) : (p.rate_3_5 ?? 9000); };
const rentSum = (n) => { const p = S.settings.prices; return n <= 1 ? Math.round(n * (p.rental_hour ?? 15000)) : n === 2 ? (p.rental_2h ?? 20000) : Math.round(n * rentRate(n)); };
const rentTiersTxt = () => { const p = S.settings.prices; return `1 ч — ${money(p.rental_hour)}, 2 ч — ${money(p.rental_2h ?? 20000)}; от 3 ч час дешевле: 3–5 ч — ${money(p.rate_3_5 ?? 9000)}/час, 6–9 ч — ${money(p.rate_6_9 ?? 8000)}/час, 10–12 ч — ${money(p.rate_10_12 ?? 7500)}/час.`; };
async function api(action, params = {}) {
  const headers = { "content-type": "application/json" };
  if (inTg()) headers["x-init-data"] = tg.initData; else if (getSession()) headers["x-session"] = getSession();
  busy(1);
  let r;
  try { r = await fetch(API, { method: "POST", headers, body: JSON.stringify({ action, params }) }); } finally { busy(-1); }
  // сессия в браузере истекла — возвращаем на экран входа
  if (r.status === 401 && !inTg() && getSession() && !action.startsWith("auth_")) { setSession(""); location.reload(); }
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
  root.querySelectorAll("[data-open]").forEach((a) => a.onclick = (e) => { e.preventDefault(); const u = a.dataset.open; if (inTg() && u.startsWith("https://t.me/")) tg.openTelegramLink(u); else if (inTg()) tg.openLink(u); else window.open(u); });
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
  debt: ["в долг", "warn"], open: ["открыт", "warn"], in_progress: ["в работе", "acc"], redeemed: ["использован", ""],
  taken: ["принята", "ok"], to_admin: ["у менеджера", "acc"], draft: ["черновик", ""], sent: ["отправлено", "warn"], opened: ["открыто", "acc"], accepted: ["принято", "ok"],
};
const chip = (s) => { const [t, c] = STATUS[s] || [s, ""]; return `<span class="chip ${c}">${esc(t)}</span>`; };
const PURPOSE = { product: "Покупка", trial: "Пробный урок", subscription: "Абонемент", transfer_fee: "Доплата за перенос", rental: "Аренда студии", certificate: "Сертификат", weekend_lesson: "Урок Пт–Вс" };
const LEAD = { trial: "Пробный урок", waitlist: "Лист ожидания", weekend_lesson: "Индив через менеджера", course: "Запись на курс", rental: "Аренда студии" };

// ---------- оплата ----------
function payBlock(p) {
  if (!p) return "";
  const canUpload = ["awaiting_receipt", "rejected"].includes(p.status);
  return `<div class="card" style="background:var(--card2)">
    <div class="row between"><b>${money(p.amount)}</b>${chip(p.status)}</div>
    ${p.reject_reason && p.status === "rejected" ? `<p class="small" style="color:var(--danger)">Причина: ${esc(p.reject_reason)}</p>` : ""}
    ${canUpload ? `<p class="small muted pre">${esc(S.settings.payment.details)}</p><button class="btn primary" data-upload="${p.id}">${p.status === "rejected" ? "Заменить чек" : "Загрузить чек"}</button>` : ""}
    ${p.status === "rejected" ? `<button class="btn ghost" data-writeadmin="${p.id}" data-amt="${p.amount}">Написать администратору</button>` : ""}
    ${p.status === "pending" ? `<p class="small muted">Администратор проверит чек и пришлёт уведомление.</p>` : ""}
  </div>`;
}
function bindPay(root, after) {
  root.querySelectorAll("[data-upload]").forEach((b) => b.onclick = () => uploadReceipt(b.dataset.upload, after));
  root.querySelectorAll("[data-writeadmin]").forEach((b) => b.onclick = () => managerSheet(`Мой чек на ${money(b.dataset.amt)} отклонён, помогите, пожалуйста`, `Здравствуйте! Мой чек на ${money(b.dataset.amt)} отклонён. Помогите, пожалуйста.`));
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
    guest: [["home", "◎", "Главная"]],
    student: [["sched", "♫", "Расписание"], ["shop", "✦", "Витрина"]],
    teacher: [["teacher", "♪", "Расписание"]],
    admin: [["admin", "⚙", "Панель"]],
    owner: [["admin", "⚙", "Панель"]],
  }[S.role] || [];
  // вкладка профиля: «Гость» до первой покупки, потом «Резидент»; у сотрудников — «Я»
  return [...T, ["me", "◉", S.role === "guest" || S.role === "student" ? roleLabel(S.role) : "Я"]];
}
function rolePicker() {
  $tabs.innerHTML = "";
  const bar = document.getElementById("rolebar"); bar.className = ""; bar.innerHTML = "";
  $app.innerHTML = `<div class="splash" style="min-height:0;padding:18px 0 14px"><div class="logo">UNDER<span>FOUND</span></div><p class="muted" style="margin:0">Зайти как</p></div>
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
  if (S.tab === "rent" && S.role === "guest") $tabs.querySelector(`[data-tab="home"]`)?.classList.add("on");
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

// ================= ГЛАВНАЯ (гость) =================
const svg = (d, fill = "none") => `<svg viewBox="0 0 24 24" width="26" height="26" fill="${fill}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON = {
  trial: '<path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/>',
  sub: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 10h18M7 15h4"/>',
  weekend: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  rent: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13M5 12v8h14v-8M12 8C9 8 7 7 7 5.5S9.5 3 12 8zm0 0c3 0 5-1 5-2.5S14.5 3 12 8z"/>',
  tg: '<path d="M21 4 3 11l6 2.5L11 20l3-4 5 4z"/><path d="m9 13.5 12-9.5"/>',
  wa: '<path d="M3 21l1.6-4.6A9 9 0 1 1 8 19.6z"/><path d="M9 9.5c.2 2.6 2.9 5.3 5.5 5.5l1.5-1.5-2-1.2-.9.8c-.9-.4-1.9-1.3-2.3-2.3l.8-.9L10.4 8z"/>',
  ig: '<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.2" cy="6.8" r=".7" fill="currentColor"/>',
  tt: '<path d="M14 3v11.2a3.2 3.2 0 1 1-3.2-3.2"/><path d="M14 3c.4 2.6 2.1 4.2 5 4.5"/>',
  yt: '<rect x="2.5" y="5.5" width="19" height="13" rx="4"/><path d="m10 9.5 5 2.5-5 2.5z" fill="currentColor"/>',
  ch: '<path d="M4 8a8 8 0 0 1 16 0v4a8 8 0 0 1-16 0z"/><path d="M8 20l-2 2M16 20l2 2"/>',
  pen: '<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>',
};
// Ссылки из настроек школы: ник или полная ссылка. Показываем только заполненное; опасные схемы отбрасываем.
function contactLinks(sc) {
  const safe = (v) => String(v || "").trim().replace(/^@/, "").replace(/[^\w.\-]/g, "");
  const url = (v, mk) => {
    v = String(v || "").trim(); if (!v) return "";
    if (/^https?:\/\//i.test(v)) return v;
    if (/^[a-z0-9-]+(\.[a-z0-9-]+)+\/\S*$/i.test(v)) return "https://" + v; // «instagram.com/ник» без https
    if (/[:\/\s]/.test(v)) return ""; // чужие схемы (javascript: и т.п.) и мусор не показываем
    const x = safe(v); return x ? mk(x) : "";
  };
  const mgr = sc.manager_tg || (/^@\w{4,}$/.test(String(sc.contacts || "").trim()) ? sc.contacts : "");
  const waDigits = String(sc.manager_wa || "").replace(/\D/g, "");
  const wa = /^https?:\/\//i.test(String(sc.manager_wa || "").trim()) ? String(sc.manager_wa).trim() : (waDigits.length >= 7 ? `https://wa.me/${waDigits}` : "");
  return [
    ["tg", "Написать менеджеру в Telegram", url(mgr, (x) => `https://t.me/${x}`), true],
    ["wa", "Написать менеджеру в WhatsApp", wa, true],
    ["ig", "Instagram", url(sc.instagram, (x) => `https://instagram.com/${x}`), false],
    ["tt", "TikTok", url(sc.tiktok, (x) => `https://www.tiktok.com/@${x}`), false],
    ["yt", "YouTube", url(sc.youtube, (x) => `https://www.youtube.com/@${x}`), false],
    ["ch", "Канал в Telegram", url(sc.telegram_channel, (x) => `https://t.me/${x}`), false],
  ].filter((x) => x[2]);
}
async function renderHome() {
  const s = S.settings, p = s.prices;
  const open = (await api("my_payments").catch(() => [])).filter((x) => ["awaiting_receipt", "rejected", "pending"].includes(x.status));
  const props = await api("proposals_my").catch(() => []);
  const tile = (id, ico, title, sub, cls = "") => `<button class="tile ${cls}" id="${id}">${svg(ICON[ico])}<span class="tt"><b>${title}</b><span>${sub}</span></span></button>`;
  const links = contactLinks(s.school);
  $app.innerHTML = `
    <div class="hero solo"><div class="logo">UNDER<span>FOUND</span></div></div>
    ${bannerHtml(props)}${open.map((x) => `<div class="card" style="border-color:#3d4d10"><b>${PURPOSE[x.purpose]}</b>${payBlock(x)}</div>`).join("")}
    <div class="tiles">
      ${tile("trial", "trial", "Пробный урок", money(p.lesson * p.trial_pct / 100), "primary")}
      ${tile("sub", "sub", "Абонемент", `8 уроков · ${money(p.subscription)}`)}
      ${tile("weekend", "weekend", "Урок в выходной", `от ${money(p.weekend_lesson)}`)}
      ${tile("rent", "rent", "Аренда студии", `от ${money(p.rate_10_12 ?? 7500)} / час`)}
    </div>
    <div class="card row between" id="giftcard"><div class="row" style="gap:12px"><span class="gift">${svg(ICON.gift)}</span><div><b>Подарочный сертификат</b><div class="small muted">Подарите урок или любую сумму</div></div></div><button class="btn sm primary" id="certbuy">Купить</button></div>
    ${links.length || s.school.address ? `<h2>Контакты</h2>` : ""}
    ${links.length ? `<div class="icons">${links.map(([k, t, u, m]) => `<a href="#" class="ico ${m ? "mgr" : ""}" data-open="${esc(u)}" aria-label="${esc(t)}" title="${esc(t)}">${svg(ICON[k])}</a>`).join("")}</div>` : ""}
    ${s.school.address ? `<p class="small muted">${esc(s.school.address)}</p>` : ""}`;
  bindPay($app); bindBanner($app);
  q($app, "#trial").onclick = trialSheet;
  q($app, "#sub").onclick = subscriptionSheet;
  q($app, "#weekend").onclick = weekendSheet;
  q($app, "#rent").onclick = rentSheet;
  q($app, "#certbuy").onclick = certBuy;
}
function leadForm(type, title) {
  const hint = { trial: "Удобные дни (Пн+Ср или Вт+Чт), время, музыкальный стиль, опыт", waitlist: "Когда вам удобно заниматься, какой стиль и преподаватель", weekend_lesson: "Какой день и время в Пт–Вс, с кем и что хотите разобрать", course: "Удобные дни (Пн+Ср или Вт+Чт), время, преподаватель, опыт", rental: "Какой день и время, сколько часов, какой сетап, что нужно дополнительно" }[type];
  const un = S.me.username;
  sheet(`<h2>${title || LEAD[type]}</h2>
    <p class="small muted">Оставьте заявку — менеджер напишет вам в Telegram${un ? ` (@${esc(un)})` : ""}, согласует детали и пришлёт ссылку с готовой сметой и оплатой.</p>
    <label>Имя</label><input id="n" value="${esc(uname(S.me) === "Без имени" ? "" : uname(S.me))}">
    <label>Телефон${un ? " (необязательно)" : ""}</label><input id="ph" type="tel" placeholder="+7…" value="${esc(S.me.phone || "")}">
    <label>Пожелания</label><textarea id="pr" maxlength="600" placeholder="${esc(hint)}"></textarea>
    <button class="btn primary" id="go">Отправить менеджеру</button>`, (el) => {
    q(el, "#go").onclick = async () => {
      if (!val(el, "#ph") && !un) return toast("Укажите телефон — у вас не задан @ник в Telegram", true);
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
    q(el, "#sh").onclick = () => { const u = `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(text)}`; if (inTg()) tg.openTelegramLink(u); else window.open(u); };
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
    <div class="card tap" id="extra"><h3>Индив с преподавателем</h3><p class="muted small">Пт–Вс, ${money(p.weekend_lesson)}. Выберите преподавателя, тему и время — подтвердит первый свободный. Или запишитесь через менеджера.</p></div>
    <div class="card tap" id="rent"><h3>Аренда студии</h3><p class="muted small">Почасово в Пт–Вс: 1 ч — ${money(p.rental_hour)}, 2 ч — ${money(p.rental_2h ?? 20000)}, чем дольше — тем дешевле час. Практика, запись миксов, подготовка к сетам.</p></div>
    <div class="card tap" id="cert"><h3>Подарочный сертификат</h3><p class="muted small">Пробный урок, абонемент или любая сумма.</p></div>
    ${merch.length ? `<div class="card tap" id="merch"><h3>Мерч</h3><p class="muted small">${merch.length} ${merch.length === 1 ? "товар" : "товара"} UNDERFOUND</p></div>` : ""}
    ${shop.length ? `<div class="card tap" id="store"><h3>Магазин</h3><p class="muted small">${shop.length} ${shop.length === 1 ? "товар" : "товара"}</p></div>` : ""}`;
  q($app, "#extra").onclick = indivRequestSheet;
  q($app, "#rent").onclick = () => { S.sub.rentBack = "shop"; S.tab = "rent"; render(); window.scrollTo(0, 0); };
  q($app, "#cert").onclick = certBuy;
  const m = q($app, "#merch"); if (m) m.onclick = () => productsSheet("Мерч", merch);
  const s = q($app, "#store"); if (s) s.onclick = () => productsSheet("Магазин", shop);
}
function productsSheet(title, items) {
  const colors = (x) => [...new Set((x.variants || []).map((v) => v.color))];
  sheet(`<h2>${title}</h2>${items.map((x) => `<div class="card" data-pid="${x.id}">
      ${x.image_url || (x.photos && Object.values(x.photos)[0]) ? `<img data-img src="${esc(x.image_url || Object.values(x.photos)[0])}" alt="" style="width:100%;aspect-ratio:1;object-fit:cover;border-radius:12px;margin-bottom:10px">` : ""}
      <div class="row between"><h3 style="margin:0">${esc(x.title)}</h3><b>${money(x.price)}</b></div>
      ${x.description ? `<p class="small muted">${esc(x.description)}</p>` : ""}
      ${x.variants ? `<div class="grid2"><div><label>Цвет</label><select data-col><option value="">Выберите</option>${colors(x).map((c) => `<option>${esc(c)}</option>`).join("")}</select></div>
        <div><label>Размер</label><select data-siz disabled><option value="">Сначала цвет</option></select></div></div>` : ""}
      <button class="btn primary" data-buy="${x.id}" ${x.variants ? "disabled" : ""}>Купить</button></div>`).join("")}`, (el) => {
    el.querySelectorAll("[data-pid]").forEach((card) => {
      const x = items.find((i) => i.id === card.dataset.pid), col = q(card, "[data-col]"), siz = q(card, "[data-siz]"), buy = q(card, "[data-buy]");
      if (!x.variants) return;
      col.onchange = () => {
        const im = q(card, "[data-img]"), ph = x.photos && x.photos[col.value]; if (im && ph) im.src = ph;
        const vs = x.variants.filter((v) => v.color === col.value);
        siz.disabled = !vs.length; buy.disabled = true;
        siz.innerHTML = vs.length ? `<option value="">Выберите</option>` + vs.map((v) => `<option value="${v.id}">${esc(v.size)}</option>`).join("") : `<option value="">Сначала цвет</option>`;
      };
      siz.onchange = () => { buy.disabled = !siz.value; };
    });
    el.querySelectorAll("[data-buy]").forEach((b) => b.onclick = async () => {
      if (!(await ensureOffer())) return;
      const x = items.find((i) => i.id === b.dataset.buy), card = b.closest("[data-pid]");
      const vid = x.variants ? q(card, "[data-siz]").value : undefined;
      const v = x.variants ? x.variants.find((y) => y.id === vid) : null;
      const r = await run(() => api("product_buy", { id: x.id, variant_id: vid }));
      if (!r) return;
      sheet(`<h2>${esc(x.title)}</h2>${v ? `<p class="muted small">${esc(v.color)} · размер ${esc(v.size)}</p>` : ""}<p>Оплатите и загрузите чек. После подтверждения заберите заказ в студии.</p>${payBlock(r.payment)}`, (e2) => bindPay(e2));
    });
  });
}

// ================= РЕЗИДЕНТ: КУРС / ИНДИВЫ =================
const hrsTxt = (h) => { const m = Math.round(h * 60); return m % 60 === 0 ? `${m / 60} ч` : m === 90 ? "1,5 ч" : m < 60 ? `${m} мин` : `${Math.floor(m / 60)} ч ${m % 60} мин`; };
const lessonHours = (l) => (new Date(l.ends_at) - new Date(l.starts_at)) / 3600e3;
const bufMs = () => ((S.settings.schedule.rental_buffer_minutes ?? 10) * 60e3);
const rentalHours = (r) => Math.round((new Date(r.ends_at) - new Date(r.starts_at) + bufMs()) / 3600e3);
const kv = (rows) => `<div class="kv">${rows.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join("")}</div>`;
const lessonUpcoming = (l) => ["scheduled", "hold"].includes(l.status) && new Date(l.starts_at).getTime() > Date.now() - 2 * 3600e3;
const pastLessonsHtml = (past, title) => past.length ? `<details class="card"><summary>${title} (${past.length})</summary>${past.map((l) => `<div class="list-item"><div class="row between"><span>${fdt(l.starts_at)}</span>${chip(l.status)}</div>
  ${l.teacher_note ? `<p class="pre">${esc(l.teacher_note)}</p>` : ""}${l.homework ? `<p class="pre"><b>Домашка:</b> ${esc(l.homework)}</p>` : ""}</div>`).join("")}</details>` : "";

function bookingBlock(s) {
  if (s.status !== "pending_payment") return "";
  if (!s.booking) return s.payment ? payBlock(s.payment) : "";
  const pre = s.prepay_amount || 0, rest = Math.max(0, (s.total_amount || 0) - pre);
  const card = (inner) => `<div class="card" style="background:var(--card2)">${inner}</div>`;
  if (s.booking === "free" || s.booking === "prepay_wait") {
    const wait = s.booking === "prepay_wait";
    return card(`<b>${wait ? "На ваше время есть другой желающий" : "Бесплатная бронь"}</b>
      <p class="small muted">${wait ? `Закрепите время предоплатой или откажитесь до <b>${fdt(s.contest_deadline)}</b>, иначе бронь снимется.` : "Время держится за вами, пока на него не появится другой желающий. Закрепите его предоплатой, тогда оно точно ваше."} Предоплата ${money(pre)} (30%), остаток ${money(rest)} вносится не позже чем за сутки до первого урока.</p>
      ${s.payment ? payBlock(s.payment) : `<button class="btn primary" data-bkpay="${s.id}">Закрепить предоплатой ${money(pre)}</button>`}
      <button class="btn ghost" data-bkno="${s.id}" data-pre="0">Отказаться от брони</button>`);
  }
  return card(`<b>Время закреплено</b>
    <p class="small muted">Предоплата ${money(pre)} внесена. Остаток <b>${money(rest)}</b> нужно внести до <b>${fdt(s.rest_due_at)}</b>.</p>
    ${s.payment ? payBlock(s.payment) : ""}<button class="btn ghost" data-bkno="${s.id}" data-pre="1">Отменить запись</button>`);
}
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
  for (const w of d.queue || []) html += `<div class="card"><div class="row between"><h3>Очередь на время</h3><span class="chip warn">в очереди</span></div>
    <p>${esc(w.teacher)} · ${SUB_DAYS[w.day_pair]} · ${hhmm(w.start_hour)} · старт ${fdate(w.start_date)}</p>
    <p class="small muted">Это время сейчас забронировано другим учеником. Как только оно освободится, бронь достанется вам, и мы напишем.</p>
    <button class="btn sm ghost" data-qc="${w.id}">Выйти из очереди</button></div>`;
  if (!subs.length) html += `<div class="card"><p>Пока нет абонемента.</p><button class="btn primary" id="toTrial">Записаться на пробный</button><button class="btn ghost" id="toCourseMgr">Записаться на абонемент</button></div>`;
  for (const s of subs) {
    const mine = lessons.filter((l) => l.subscription_id === s.id);
    const done = mine.filter((l) => l.status === "done").length;
    const freeUsed = Math.min(s.transfers_used || 0, 1), paidUsed = Math.max(0, (s.transfers_used || 0) - 1);
    const up = mine.filter(lessonUpcoming);
    html += `<div class="card"><div class="row between"><h3>${s.kind === "trial" ? "Пробный урок" : "Абонемент"}</h3>${chip(s.status)}</div>
      ${kv([["Дата начала", fdate(s.starts_on)], ["Действителен до", s.expires_on ? fdate(s.expires_on) : "после оплаты"], ["Преподаватель", esc(s.teacher && s.teacher.display_name)], ["Пройдено уроков", `${done}/${s.lessons_total}`], ["Бесплатных переносов", `${freeUsed}/1`], ["Платных переносов", `${paidUsed}/1`]])}
      <p class="small muted" style="margin:6px 0 0">Переносы: использовано / всего. Второй перенос платный.</p>
      ${bookingBlock(s)}</div>
      <h3>Предстоящие уроки</h3>${up.length ? up.map(courseRow).join("") : `<p class="muted small">Предстоящих уроков нет.</p>`}`;
  }
  html += pastLessonsHtml(lessons.filter((l) => !lessonUpcoming(l) && !["moved", "cancelled"].includes(l.status)).reverse(), "Прошедшие уроки");
  box.innerHTML = html;
  bindPay(box);
  box.querySelectorAll("[data-qc]").forEach((b) => b.onclick = async () => { await run(() => api("queue_cancel", { id: b.dataset.qc }), "Вы вышли из очереди"); renderCourse(box); });
  box.querySelectorAll("[data-bkpay]").forEach((b) => b.onclick = async () => { const r = await run(() => api("booking_prepay_start", { id: b.dataset.bkpay })); if (r) renderCourse(box); });
  box.querySelectorAll("[data-bkno]").forEach((b) => b.onclick = () => {
    const prepaid = b.dataset.pre === "1";
    sheet(`<h2>${prepaid ? "Отменить запись?" : "Отказаться от брони?"}</h2>
      <p class="small muted">${prepaid ? "Предоплата возвращается, если до начала обучения осталось 14 дней и больше. Если меньше, предоплата не возвращается." : "Время освободится для других учеников."}</p>
      <button class="btn danger" id="go">${prepaid ? "Отменить запись" : "Отказаться"}</button><button class="btn ghost" id="no">Назад</button>`, (el) => {
      q(el, "#no").onclick = closeSheet;
      q(el, "#go").onclick = async () => { const r = await run(() => api("booking_decline", { id: b.dataset.bkno })); closeSheet(); if (r) { toast(prepaid ? (r.refund_amount ? "Запись отменена, оформляем возврат предоплаты" : "Запись отменена") : "Бронь снята"); renderCourse(box); } };
    });
  });
  const tt = q(box, "#toTrial"); if (tt) tt.onclick = trialSheet;
  const cm = q(box, "#toCourseMgr"); if (cm) cm.onclick = subscriptionSheet;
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
  const [d, reqs] = await Promise.all([api("my_student"), api("indiv_requests_my").catch(() => [])]);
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
  const rq = reqsToShow(reqs);
  box.innerHTML = (rq.length ? `<h3>Заявки на индив</h3>${rq.map(reqCardHtml).join("")}` : "")
    + (up.length ? up.map(row).join("") : rq.length ? "" : `<div class="card"><p>Индивидуальных уроков пока нет.</p></div>`)
    + `<button class="btn primary" id="toExtra">Записаться на индив</button><button class="btn ghost" id="toIMgr">Записаться через менеджера</button>` + pastLessonsHtml(past, "Прошедшие индивы");
  bindPay(box);
  q(box, "#toExtra").onclick = indivRequestSheet;
  q(box, "#toIMgr").onclick = () => managerSheet("урок в выходной");
  box.querySelectorAll("[data-rqx]").forEach((b) => b.onclick = () => sheet(`<h2>Отменить заявку?</h2><p>Преподаватели перестанут её видеть.</p><button class="btn danger" id="y">Отменить заявку</button><button class="btn ghost" id="n">Назад</button>`, (el) => {
    q(el, "#n").onclick = closeSheet;
    q(el, "#y").onclick = async () => { await run(() => api("indiv_request_cancel", { id: b.dataset.rqx }), "Заявка отменена"); closeSheet(); renderSchedule(); };
  }));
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
    + `<button class="btn" id="toRent">Снять студию</button><button class="btn ghost" id="rmgr">Записаться через менеджера</button>`
    + (past.length ? `<details class="card"><summary>Прошедшие аренды (${past.length})</summary>${past.map(rentalCardHtml).join("")}</details>` : "");
  bindRentals(box, mine, renderSchedule);
  q(box, "#toRent").onclick = () => { S.sub.rentBack = "sched"; S.tab = "rent"; render(); window.scrollTo(0, 0); };
  q(box, "#rmgr").onclick = () => managerSheet("аренда студии");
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
  const props = await api("proposals_my").catch(() => []);
  $app.innerHTML = `<h1>Расписание</h1>${bannerHtml(props)}<div class="seg">${TABS.map(([k, l]) => `<button data-sv="${k}" class="${S.sub.schedTab === k ? "on" : ""}">${l}</button>`).join("")}</div><div id="sc"></div>`;
  restoreSegs(segPos); bindBanner($app);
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
  const backTo = S.role === "guest" ? "Главная" : S.role === "student" ? (S.sub.rentBack === "sched" ? "Расписание" : "Витрина") : "";
  $app.innerHTML = `${backTo ? `<button class="btn sm ghost" id="back" style="margin-bottom:10px">← ${backTo}</button>` : ""}<h1>Аренда студии</h1>
    <p class="muted small">Пт–Вс, почасово. От ${sc.min_rental_hours} ч. ${rentTiersTxt()} В каждый час входят ${60 - (sc.rental_buffer_minutes ?? 10)} мин аренды и ${sc.rental_buffer_minutes ?? 10} мин на уборку (2 часа — это 1 ч 50 мин аренды и 10 мин на уборку). Бронь держится ${sc.hold_minutes} мин до загрузки чека.</p>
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
    <button class="btn ghost" id="rmgr" style="margin-top:10px">Записаться через менеджера</button>
    ${S.role === "student" ? "" : rentalsHtml(mine, "<h2>Мои брони</h2>")}`;
  $app.querySelectorAll("[data-d]").forEach((b) => b.onclick = () => { S.sub.rentDay = b.dataset.d; renderRent(); });
  $app.querySelectorAll("[data-su]").forEach((b) => b.onclick = () => { S.sub.rentSetup = b.dataset.su; renderRent(); });
  restoreSegs(segPos);
  const bk = q($app, "#back"); if (bk) bk.onclick = () => { S.tab = S.role === "guest" ? "home" : S.sub.rentBack === "sched" ? "sched" : "shop"; S.sub.rentBack = null; render(); window.scrollTo(0, 0); };
  bindRentals($app, mine, renderRent);
  q($app, "#rmgr").onclick = () => managerSheet("аренда студии");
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
      <div class="row between small" style="margin-top:6px"><span class="muted">Студия, ${hours} ч${hours >= 3 ? ` × ${money(rentRate(hours))}` : ""}</span><span>${money(rentSum(hours))}</span></div>
      ${ex ? `<div class="row between small"><span class="muted">Доп. оборудование</span><span>${money(ex)}</span></div>` : ""}
      <div class="row between" style="margin-top:6px"><b>Итого</b><b>${money(rentSum(hours) + ex)}</b></div>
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
      S.sub.rentWish.push(t); S.sub.rentWishDraft = ""; q($app, "#wi").value = ""; return true;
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
  const [d, offers, cat, pend, prefs] = await Promise.all([api("teacher_home"), api("indiv_offers_my").catch(() => []), api("indiv_catalog").catch(() => ({ topics: [] })), api("notif_pending").catch(() => []), api("notif_prefs_get").catch(() => ({}))]);
  const discs = await api("discount_pending").catch(() => []);
  const now = Date.now();
  const ls = d.lessons || [];
  const toMark = ls.filter((l) => l.status === "scheduled" && new Date(l.starts_at).getTime() < now);
  const upcoming = ls.filter((l) => ["scheduled", "hold"].includes(l.status) && new Date(l.starts_at).getTime() >= now);
  const byDay = {}; for (const l of upcoming) (byDay[fday(l.starts_at)] ||= []).push(l);
  const lessonCard = (l) => `<div class="card tap" data-l="${l.id}"><div class="row between"><b>${ftime(l.starts_at)}</b>${chip(l.status)}</div>
    <p>${esc(uname(l.student))}${ulink(l.student)}</p><p class="small muted">${l.setup ? esc(l.setup.name) : ""}</p></div>`;
  const pendHtml = pend.length ? `<h2>Нужно подтвердить</h2>${pend.map((n) => `<div class="card"><p class="pre">${n.text.replace(/<[^>]+>/g, "")}</p><p class="small muted">${fdt(n.created_at)}</p><button class="btn sm primary" data-nack="${n.id}">Подтверждаю</button></div>`).join("")}` : "";
  $app.innerHTML = `<h1>Кабинет преподавателя</h1>
    ${pendHtml}
    <div class="grid2"><div class="stat"><span class="muted small">Уроков в этом месяце</span><b>${d.month_lessons}</b></div>
    <div class="stat"><span class="muted small">К выплате${d.pay_pct != null ? ` · ${d.pay_pct}% абонемент, ${money(d.private_fee)} частный урок` : ""}</span><b>${money(d.month_payout)}</b></div></div>
    ${teacherOffersHtml(offers)}
    ${discs.length ? `<h2>Скидки за ваш счёт</h2>${discs.map((x) => `<div class="card"><b>${esc(x.student)}</b><p class="small">${esc(x.what)} · скидка ${money(x.discount)}</p>
      <p class="small">Ваша выплата: <b>${money(x.now)}</b> вместо ${money(x.was)}. Пока вы не ответили, скидку оплачивает школа.</p>
      <div class="row"><button class="btn sm primary" data-dsc="${x.id}" data-k="${x.kind}" data-a="1">Согласен</button><button class="btn sm danger" data-dsc="${x.id}" data-k="${x.kind}" data-a="0">Не согласен</button></div></div>`).join("")}` : ""}
    ${toMark.length ? `<h2>Отметьте прошедшие</h2>${toMark.map((l) => `<div class="card"><div class="row between"><b>${fdt(l.starts_at)}</b></div><p>${esc(uname(l.student))}</p>
      <div class="row"><button class="btn sm primary" data-mark="${l.id}" data-s="done">Проведён</button><button class="btn sm danger" data-mark="${l.id}" data-s="no_show">Не пришёл</button><button class="btn sm ghost" data-l="${l.id}">Итоги</button></div></div>`).join("")}` : ""}
    <h2>Расписание</h2>
    ${Object.keys(byDay).length ? Object.entries(byDay).map(([day, arr]) => `<div class="day-head">${day}</div>${arr.map(lessonCard).join("")}`).join("") : `<p class="muted">Ближайших уроков нет.</p>`}
    <h2>Инструменты</h2>
    <div class="grid2"><button class="btn" id="hin">Приёмка кабинета</button><button class="btn" id="hout">Сдача кабинета</button></div>
    <button class="btn" id="eq">Запрос по оборудованию</button>
    <button class="btn ghost" id="av">Мои окна (курс и индивы)</button>
    <h2>Уведомления</h2>
    <label class="check"><input type="checkbox" id="npEmail" ${prefs.email_dup ? "checked" : ""}> <span>Дублировать важное на почту${prefs.email ? " (" + esc(prefs.email) + ")" : " (почта не указана: добавьте в профиле)"}</span></label>
    <label class="check"><input type="checkbox" id="npNight" ${prefs.quiet_night ? "checked" : ""}> <span>Не беспокоить ночью (23:00–09:00): обычные ждут утра, важные приходят без звука</span></label>
    ${teacherTopicsHtml(cat.topics || [], d.topic_ids || (d.teacher && d.teacher.topic_ids) || [], S.settings.schedule.rental_days.some((w) => (d.availability || []).some((a) => a.weekday === w)))}`;
  bindTeacherOffers($app, offers, renderTeacher); bindTeacherTopics($app);
  $app.querySelectorAll("[data-mark]").forEach((b) => b.onclick = async () => { await run(() => api("lesson_mark", { lesson_id: b.dataset.mark, status: b.dataset.s }), "Отмечено"); renderTeacher(); });
  $app.querySelectorAll("[data-l]").forEach((b) => b.onclick = (e) => { e.stopPropagation(); lessonSheet(ls.find((x) => x.id === b.dataset.l)); });
  $app.querySelectorAll("[data-dsc]").forEach((b) => b.onclick = async () => { await run(() => api("discount_decide", { kind: b.dataset.k, id: b.dataset.dsc, agree: b.dataset.a === "1" }), b.dataset.a === "1" ? "Согласие записано" : "Отказ записан"); renderTeacher(); });
  $app.querySelectorAll("[data-nack]").forEach((b) => b.onclick = async () => { await run(() => api("notif_ack", { id: b.dataset.nack }), "Подтверждено"); renderTeacher(); });
  q($app, "#npEmail").onchange = (e) => run(() => api("notif_prefs_set", { email_dup: e.target.checked }), "Сохранено");
  q($app, "#npNight").onchange = (e) => run(() => api("notif_prefs_set", { quiet_night: e.target.checked }), "Сохранено");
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
// ================= ПРОФИЛЬ (Гость / Резидент / Я) =================
// Перечитать профиль с сервера (после привязки почты или Telegram, после первой покупки)
async function refreshMe() {
  const m = await api("me");
  S.me = m.user; S.teacher = m.teacher; S.settings = m.settings; S.contacts = m.contacts || {};
  return m;
}
function nameSheet() {
  sheet(`<h2>Как к вам обращаться</h2>
    <label>Имя</label><input id="fn" maxlength="80" value="${esc(S.me.first_name || "")}" placeholder="Имя">
    <label>Фамилия (необязательно)</label><input id="ln" maxlength="80" value="${esc(S.me.last_name || "")}" placeholder="Фамилия">
    <button class="btn primary" id="go">Сохранить</button>`, (el) => {
    q(el, "#go").onclick = async () => {
      const first_name = val(el, "#fn").trim(), last_name = val(el, "#ln").trim();
      if (!first_name) return toast("Укажите имя", true);
      await run(() => api("profile_update", { first_name, last_name }), "Сохранено");
      Object.assign(S.me, { first_name, last_name: last_name || null });
      closeSheet(); render();
    };
  });
}
// Почта: ввод → код из письма → подтверждение. Если почта уже есть у другой карточки без Telegram, карточки объединятся.
function emailSheet() {
  const cur = S.me.email || "";
  const askMail = () => sheet(`<h2>${cur ? "Почта" : "Добавить почту"}</h2>
    <p class="small muted">Пришлём код, чтобы убедиться, что почта ваша. По ней можно входить в школу из браузера.</p>
    <label>Почта</label><input id="em" type="email" inputmode="email" autocomplete="email" placeholder="you@example.com" value="${esc(cur)}">
    <button class="btn primary" id="go">Получить код</button>`, (el) => {
    q(el, "#go").onclick = async () => {
      const email = val(el, "#em").trim();
      if (!email) return toast("Введите почту", true);
      try { await api("profile_email_start", { email }); } catch (e) { return toast(e.message, true); }
      askCode(email);
    };
  });
  const askCode = (email) => {
    sheet(`<h2>Код из письма</h2>
      <p class="small muted">Код отправлен на ${esc(email)}. Если письма нет, проверьте папку «Спам».</p>
      <label>Код</label><input id="cd" inputmode="numeric" autocomplete="one-time-code" maxlength="8" placeholder="000000">
      <button class="btn primary" id="ok">Подтвердить</button>
      <button class="btn ghost" id="again" disabled>Отправить ещё раз</button>
      <button class="btn ghost" id="other">Другая почта</button>`, (el) => {
      const again = q(el, "#again"); let left = 60;
      const tick = () => {
        if (!document.body.contains(again)) return;
        again.textContent = left > 0 ? `Отправить ещё раз (${left} с)` : "Отправить ещё раз"; again.disabled = left > 0;
        if (left-- > 0) setTimeout(tick, 1000);
      };
      tick();
      again.onclick = async () => { try { await api("profile_email_start", { email }); toast("Код отправлен"); left = 60; again.disabled = true; tick(); } catch (e) { toast(e.message, true); } };
      q(el, "#other").onclick = askMail;
      q(el, "#ok").onclick = async () => {
        let r; try { r = await api("profile_email_verify", { email, code: val(el, "#cd") }); } catch (e) { return toast(e.message, true); }
        await refreshMe().catch(() => {});
        // после объединения карточек могли добавиться роли
        if (!myRoles().includes(S.role)) startRole(myRoles()[0]);
        toast(r.merged ? "Почта подтверждена, профили объединены" : "Почта подтверждена");
        closeSheet(); render();
      };
    });
  };
  askMail();
}
// Telegram: ссылка на бота, после /start профиль привяжется сам
async function tgSheet() {
  const change = !!S.me.tg_id, was = S.me.tg_id;
  let link;
  try { link = (await api("profile_tg_link")).link; } catch (e) { return toast(e.message, true); }
  sheet(`<h2>${change ? "Изменить Telegram" : "Привязать Telegram"}</h2>
    <p class="small muted">${change ? "Откройте бота из нужного Telegram-аккаунта и нажмите Start — профиль, расписание и напоминания перейдут на него. Прежний аккаунт отвяжется." : "Откройте бота и нажмите Start — Telegram привяжется к этому профилю, и расписание с напоминаниями придут туда."}</p>
    <button class="btn primary" id="open">Открыть бота в Telegram</button>
    <button class="btn ghost" id="chk">Я нажал Start — проверить</button>`, (el) => {
    q(el, "#open").onclick = () => { if (inTg() && link.startsWith("https://t.me/")) tg.openTelegramLink(link); else window.open(link); };
    q(el, "#chk").onclick = async () => {
      const before = S.me.id;
      await refreshMe().catch(() => {});
      if (S.me.id !== before) { toast("Telegram изменён — этот аккаунт больше не привязан к профилю", true); closeSheet(); return; }
      if (S.me.tg_id && S.me.tg_id !== was) { if (!myRoles().includes(S.role)) startRole(myRoles()[0]); toast(change ? "Telegram изменён" : "Telegram привязан"); closeSheet(); render(); }
      else toast("Пока не видим изменений — нажмите Start в боте и проверьте ещё раз", true);
    };
  });
}
// ---------- сертификаты резидента: активные / отменённые и отклонённые / прошлые ----------
const certGroup = (c) => {
  if (c.status === "cancelled") return "cancelled";
  const expired = c.expires_on && c.expires_on < localDate(new Date());
  return c.status === "redeemed" || (c.status === "active" && expired) ? "past" : "active";
};
function drawCerts(certs) {
  const box = q($app, "#certbox"); if (!box) return;
  const tab = S.sub.certTab || "active";
  const TABS = [["active", "Активные"], ["cancelled", "Отменённые и отклонённые"], ["past", "Прошлые"]];
  const rows = certs.filter((c) => certGroup(c) === tab);
  const status = (c) => c.status === "cancelled" ? (c.cancelled_by && c.cancelled_by === S.me.id ? `<span class="chip">отменён вами</span>` : `<span class="chip warn">отклонён администрацией</span>`)
    : c.status === "active" && certGroup(c) === "past" ? `<span class="chip">истёк</span>` : chip(c.status);
  box.innerHTML = `<div class="seg" id="ctabs">${TABS.map(([k, l]) => `<button data-ct="${k}" class="${tab === k ? "on" : ""}">${l} ${certs.filter((c) => certGroup(c) === k).length}</button>`).join("")}</div>`
    + (rows.map((c) => `<div class="card"><div class="row between"><b>${CERT_KIND[c.kind] || ""} · ${money(c.value)}</b>${status(c)}</div>
      ${c.recipient_name ? `<p class="small muted">Для: ${esc(c.recipient_name)}</p>` : ""}
      ${c.code ? `<p><code>${esc(c.code)}</code>${c.expires_on ? ` · до ${fdate(c.expires_on)}` : ""}</p>` : `<p class="small muted">Код появится после подтверждения оплаты.</p>`}
      ${c.code && tab === "active" && certLink(c.code) ? `<div style="text-align:center;margin:8px 0">${qrImg(certLink(c.code), 4)}</div><button class="btn sm" data-myqr="${c.id}">Поделиться сертификатом</button>` : ""}
      ${c.status === "pending" ? `<p class="small muted">Ждёт оплаты — чек загружается в блоке «Ждут оплаты» выше.</p><button class="btn sm danger" data-ccancel="${c.id}">Отменить сертификат</button>` : ""}</div>`).join("")
      || `<p class="muted">${tab === "active" ? "Активных сертификатов нет." : tab === "cancelled" ? "Отменённых и отклонённых нет." : "Прошлых сертификатов нет."}</p>`);
  box.querySelectorAll("[data-ct]").forEach((b) => b.onclick = () => { S.sub.certTab = b.dataset.ct; drawCerts(certs); });
  box.querySelectorAll("[data-myqr]").forEach((b) => b.onclick = () => certShareSheet(certs.find((x) => x.id === b.dataset.myqr)));
  box.querySelectorAll("[data-ccancel]").forEach((b) => b.onclick = () => sheet(`<h2>Отменить сертификат?</h2><p class="small muted">Заявка на оплату отменится. Если вы уже загрузили чек, мы оформим возврат.</p>
    <button class="btn danger" id="go">Отменить сертификат</button><button class="btn ghost" id="no">Не отменять</button>`, (el) => {
    q(el, "#no").onclick = closeSheet;
    q(el, "#go").onclick = async () => { await run(() => api("certificate_cancel", { id: b.dataset.ccancel }), "Сертификат отменён"); closeSheet(); renderMe(); };
  }));
}
// ---------- история покупок: список, фильтры, выгрузка ----------
const HIST_CATS = [["course", "Обучение"], ["rent", "Аренда зала"], ["indiv", "Индивы"], ["cert", "Сертификаты"]];
function historySheet() {
  const st = { custom: false, from: "", to: "", kinds: [] };
  let seq = 0, data = null;
  const params = () => ({ from: st.custom && st.from ? st.from : null, to: st.custom && st.to ? st.to : null, kinds: st.kinds });
  sheet(`<p class="muted">Загрузка…</p>`);
  async function load() {
    const my = ++seq;
    try { const r = await api("purchases_list", params()); if (my !== seq) return; data = r; draw(); }
    catch (e) { toast(e.message, true); }
  }
  function draw() {
    const body = document.querySelector("#sheet .sheet-body"), top = body.scrollTop;
    body.innerHTML = `<h2>История покупок</h2>
      <label>Период</label><div class="opts"><button data-p="all" class="${st.custom ? "" : "on"}">Всё время</button><button data-p="custom" class="${st.custom ? "on" : ""}">За период</button></div>
      ${st.custom ? `<div class="row"><div style="flex:1"><label>С</label><input type="date" id="hf" value="${esc(st.from)}"></div><div style="flex:1"><label>По</label><input type="date" id="ht" value="${esc(st.to)}"></div></div>` : ""}
      <label>Раздел</label><div class="opts"><button data-k="" class="${st.kinds.length ? "" : "on"}">Все</button>${HIST_CATS.map(([k, l]) => `<button data-k="${k}" class="${st.kinds.includes(k) ? "on" : ""}">${l}</button>`).join("")}</div>
      <p class="small muted">Покупок: ${data.rows.length} · оплачено на ${money(data.paid_total)}</p>
      ${data.rows.map((r) => `<div class="card"><div class="row between"><span>${esc(r.title)}</span>${chip(r.status)}</div><p class="small muted">${esc(r.category_ru)} · ${money(r.amount)} · ${esc(r.date)}</p></div>`).join("") || `<p class="muted">Ничего не найдено.</p>`}
      <button class="btn primary" id="exp" ${data.rows.length ? "" : "disabled"}>Выгрузить в файл (CSV)</button>
      <p class="small muted">${inTg() ? "Файл придёт вам в чат с ботом." : "Файл скачается на устройство."} Выгружается то, что выбрано выше.</p>`;
    body.scrollTop = top;
    body.querySelectorAll("[data-p]").forEach((b) => b.onclick = () => { st.custom = b.dataset.p === "custom"; load(); draw(); });
    body.querySelectorAll("[data-k]").forEach((b) => b.onclick = () => { const k = b.dataset.k; st.kinds = !k ? [] : st.kinds.includes(k) ? st.kinds.filter((x) => x !== k) : [...st.kinds, k]; load(); });
    const hf = q(body, "#hf"), ht = q(body, "#ht");
    if (hf) hf.onchange = () => { st.from = hf.value; load(); };
    if (ht) ht.onchange = () => { st.to = ht.value; load(); };
    q(body, "#exp").onclick = async () => {
      const r = await run(() => api("purchases_export", { ...params(), send: inTg() }));
      if (!r) return;
      if (r.sent) return toast("Файл отправлен в чат с ботом");
      const url = URL.createObjectURL(new Blob([r.csv], { type: "text/csv;charset=utf-8" }));
      const a = document.createElement("a"); a.href = url; a.download = r.filename; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000); toast("Файл сохранён");
    };
  }
  load();
}
async function renderMe() {
  const buyer = ["guest", "student"].includes(S.role);
  const [pays, certs, refunds] = buyer ? await Promise.all([api("my_payments"), api("my_certificates"), api("my_refunds")]) : [[], [], []];
  const unpaid = pays.filter((p) => ["awaiting_receipt", "rejected"].includes(p.status));
  const ct = S.contacts || {};
  // без имени сверху «Гость» (после первой покупки «Резидент»); @ник виден в строке Telegram
  const nm = [S.me.first_name, S.me.last_name].filter(Boolean).join(" ");
  const shown = nm || (S.role === "student" ? "Резидент" : S.role === "guest" ? "Гость" : uname(S.me));
  const emailRow = S.me.email
    ? `<div class="row between"><b class="mail">${esc(S.me.email)}</b>${ct.email_verified ? `<span class="chip ok">подтверждена</span>` : `<span class="chip warn">не подтверждена</span>`}</div>
       <button class="btn sm ghost" id="eml" style="margin-top:8px">${ct.email_verified ? "Изменить почту" : "Подтвердить почту"}</button>`
    : `<div class="row between"><span class="muted">Не указана</span><button class="btn sm" id="eml">Добавить</button></div>`;
  const tgRow = S.me.tg_id
    ? `<div class="row between"><b>${S.me.username ? "@" + esc(S.me.username) : "Привязан"}</b><span class="chip ok">подтверждён</span></div>
       <button class="btn sm ghost" id="tgl" style="margin-top:8px">Изменить Telegram</button>`
    : `<div class="row between"><span class="muted">Не привязан</span><button class="btn sm" id="tgl">Привязать</button></div>`;
  $app.innerHTML = `<h1 style="margin-bottom:2px">${esc(shown)}</h1>
    <button class="pen" id="nm" aria-label="Изменить имя" title="Изменить имя">${svg(ICON.pen).replace('width="26" height="26"', 'width="16" height="16"')}</button>
    ${myRoles().length > 1 ? `<div class="row wrap" style="margin-top:8px">${myRoles().map((r) => `<span class="chip ${r === S.role ? "acc" : ""}">${roleLabel(r)}</span>`).join("")}</div>` : ""}
    ${refunds.map((r) => `<div class="card" style="border-color:#3d4d10"><div class="row between"><b>Возврат ${money(r.amount)}</b>${rchip(r.status)}</div>
      ${r.reason ? `<p class="small muted">${esc(r.reason)}</p>` : ""}${r.note ? `<p class="small">${esc(r.note)}</p>` : ""}
      ${r.status === "sent" ? `<p>Мы отправили деньги. Получили?</p><button class="btn primary" data-rc="${r.id}">Да, возврат получил</button>` : `<p class="small muted">Оформляем возврат — сообщим, когда отправим.</p>`}</div>`).join("")}
    ${myRoles().length > 1 ? `<button class="btn ghost" id="sw">Сменить роль · сейчас ${roleLabel(S.role)}</button>` : ""}
    <div class="card contacts">
      <label>Телефон</label><div class="row"><input id="ph" type="tel" value="${esc(S.me.phone || "")}" placeholder="+7…"><button class="btn sm" id="sv">OK</button></div>
      <label>Telegram</label>${tgRow}
      <label>Почта</label>${emailRow}
    </div>
    ${inTg() ? "" : `<button class="btn ghost" id="lout">Выйти</button>`}
    ${buyer && unpaid.length ? `<h2>Ждут оплаты</h2>${unpaid.map((p) => `<div class="card"><div class="row between"><span>${p.title ? esc(p.title) : PURPOSE[p.purpose]}</span>${chip(p.status)}</div>${payBlock(p)}</div>`).join("")}` : ""}
    ${buyer ? `<button class="btn" id="hist">История покупок</button>` : ""}
    ${certs.length ? `<h2>Мои сертификаты</h2><div id="certbox"></div>` : ""}
    ${buyer ? `<h2>Документы</h2><button class="btn ghost" id="offer">Публичная оферта</button><button class="btn ghost" id="certuse">Активировать сертификат по коду</button>` : ""}`;
  bindPay($app);
  q($app, "#nm").onclick = nameSheet;
  q($app, "#sv").onclick = async () => {
    const p = { phone: val($app, "#ph").trim() };
    await run(() => api("profile_update", p), "Сохранено"); Object.assign(S.me, p);
  };
  const eb = q($app, "#eml"); if (eb) eb.onclick = emailSheet;
  const tb = q($app, "#tgl"); if (tb) tb.onclick = tgSheet;
  const hb = q($app, "#hist"); if (hb) hb.onclick = historySheet;
  if (q($app, "#certbox")) drawCerts(certs);
  const lo = q($app, "#lout"); if (lo) lo.onclick = async () => { try { await api("auth_logout"); } catch (_) {} setSession(""); location.reload(); };
  const sw = q($app, "#sw"); if (sw) sw.onclick = rolePicker;
  const cu = q($app, "#certuse"); if (cu) cu.onclick = certRedeem;
  $app.querySelectorAll("[data-rc]").forEach((b) => b.onclick = async () => { await run(() => api("refund_confirm", { id: b.dataset.rc }), "Спасибо! Возврат закрыт"); renderMe(); });
  if (q($app, "#offer")) q($app, "#offer").onclick = () => sheet(`<h2>Оферта</h2><div class="pre small">${esc(S.settings.offer.text)}</div>`);
}

// ---------- вход в обычном браузере ----------
async function loginScreen() {
  let cfg = { name: "UNDERFOUND", bot: null, email: false };
  try { cfg = await api("auth_config"); } catch (_) {}
  $app.innerHTML = `<div class="splash" style="justify-items:center">
    <div class="logo">UNDER<span>FOUND</span></div><p class="muted">Вход в личный кабинет школы</p>
    <div class="card" style="width:min(360px,92vw);text-align:left">
      ${cfg.bot ? `<div id="tgw" style="display:grid;place-content:center;min-height:48px"></div><p class="small muted" style="text-align:center">Через Telegram придут напоминания об уроках</p>` : ""}
      ${cfg.bot && cfg.email ? `<p class="small muted" style="text-align:center;margin:12px 0">или</p>` : ""}
      ${cfg.email ? `<div id="em"><label>Почта</label><input id="lem" type="email" inputmode="email" autocomplete="email" placeholder="you@example.com"><button class="btn primary" id="lgo">Получить код</button></div>`
        : `<p class="small muted" style="text-align:center">Вход по почте скоро появится.</p>`}
    </div>
    ${cfg.bot ? `<p class="small muted">Или откройте школу в Telegram: <a href="https://t.me/${esc(cfg.bot)}">@${esc(cfg.bot)}</a></p>` : ""}</div>`;
  const enter = (token) => { setSession(token); location.reload(); };
  if (cfg.bot) {
    // виджет «Войти через Telegram»: Telegram подписывает данные, сервер проверяет подпись
    window.ufTgAuth = async (u) => { try { enter((await api("auth_tg", u)).token); } catch (e) { toast(e.message, true); } };
    const sc = document.createElement("script");
    sc.async = true; sc.src = "https://telegram.org/js/telegram-widget.js?22";
    const at = { "data-telegram-login": cfg.bot, "data-size": "large", "data-radius": "10", "data-request-access": "write", "data-onauth": "ufTgAuth(user)" };
    Object.keys(at).forEach((k) => sc.setAttribute(k, at[k]));
    q($app, "#tgw").appendChild(sc);
  }
  if (cfg.email) q($app, "#lgo").onclick = async () => {
    const email = val($app, "#lem").trim();
    if (!email) return toast("Введите почту", true);
    try { await api("auth_email_start", { email }); } catch (e) { return toast(e.message, true); }
    q($app, "#em").innerHTML = `<p class="small muted">Код отправлен на ${esc(email)}. Если письма нет, проверьте папку «Спам».</p>
      <label>Код из письма</label><input id="lcd" inputmode="numeric" autocomplete="one-time-code" maxlength="8" placeholder="000000">
      <button class="btn primary" id="lok">Войти</button><button class="btn ghost" id="lagain" disabled>Отправить код ещё раз</button><button class="btn ghost" id="lbk">Другая почта</button>`;
    q($app, "#lbk").onclick = loginScreen;
    const again = q($app, "#lagain"); let left = 60;
    const tick = () => {
      if (!document.body.contains(again)) return;
      again.textContent = left > 0 ? `Отправить код ещё раз (${left} с)` : "Отправить код ещё раз"; again.disabled = left > 0;
      if (left-- > 0) setTimeout(tick, 1000);
    };
    tick();
    again.onclick = async () => { try { await api("auth_email_start", { email }); toast("Код отправлен"); left = 60; again.disabled = true; tick(); } catch (e) { toast(e.message, true); } };
    q($app, "#lok").onclick = async () => { try { enter((await api("auth_email_verify", { email, code: val($app, "#lcd") })).token); } catch (e) { toast(e.message, true); } };
  };
}

// Первая покупка подтверждена, пока приложение было свёрнуто: «Гость» сам становится «Резидентом»
let lastSync = 0;
document.addEventListener("visibilitychange", async () => {
  if (document.visibilityState !== "visible" || !S.me || S.role !== "guest" || Date.now() - lastSync < 30000) return;
  lastSync = Date.now();
  try {
    await refreshMe();
    if (myRoles().length === 1 && myRoles()[0] === "student") { startRole("student"); toast("Теперь вы резидент"); }
  } catch (_) {}
});

// Приглашение по ссылке: после входа выдаём роль и перезапускаем приложение с новой ролью
async function acceptInvite(code) {
  try {
    const r = await api("invite_accept", { code });
    try { history.replaceState(null, "", location.pathname); } catch (_) {}
    sheet(`<h2>${r.already ? "Приглашение уже принято" : "Добро пожаловать в команду"}</h2><p>Вам открыта роль: <b>${r.role === "teacher" ? "преподаватель" : "администратор"}</b>.</p><button class="btn primary" id="ok">Открыть</button>`, (el) => { q(el, "#ok").onclick = () => location.reload(); });
  } catch (e) { toast(e.message, true); }
}

// ---------- старт ----------
(async function boot() {
  if (tg) { tg.ready(); tg.expand(); try { tg.setHeaderColor("#0b0b0d"); tg.setBackgroundColor("#0b0b0d"); } catch (_) {} }
  if (!inTg() && !getSession()) return loginScreen();
  try {
    const [me, info] = await Promise.all([api("me"), api("info")]);
    S.me = me.user; S.teacher = me.teacher; S.settings = me.settings; S.contacts = me.contacts || {}; S.info = info;
    const rs = myRoles();
    const nid = new URLSearchParams(location.search).get("n"); // открыто из уведомления: засчитываем прочтение
    if (nid) api("notif_open", { id: nid }).catch(() => {});
    const go = new URLSearchParams(location.search).get("go");
    const staffRole = go ? rs.find((r) => ["owner", "admin"].includes(r)) : null; // ссылка из уведомления открывает панель сразу, без выбора роли
    if (staffRole) startRole(staffRole); else if (rs.length > 1) rolePicker(); else startRole(rs[0]);
    if (staffRole) openGo(go);
    const sp = (tg && tg.initDataUnsafe && tg.initDataUnsafe.start_param) || "";
    const certCode = new URLSearchParams(location.search).get("cert") || (sp.startsWith("cert_") ? sp.slice(5) : "");
    if (certCode) certViewSheet(certCode);
    const invCode = new URLSearchParams(location.search).get("inv") || (sp.startsWith("inv_") ? sp.slice(4) : "");
    if (invCode) acceptInvite(invCode);
    const propCode = new URLSearchParams(location.search).get("proposal") || (sp.startsWith("prop_") ? sp.slice(5) : "");
    if (propCode) proposalSheet(propCode);
  } catch (e) {
    $app.innerHTML = `<div class="splash"><div class="logo">UNDER<span>FOUND</span></div><p class="muted">${esc(e.message)}</p></div>`;
  }
})();
