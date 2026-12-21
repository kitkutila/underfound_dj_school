// ================= СКЛАД · КОМАНДА · СЕРТИФИКАТЫ =================
const isOpen = (k, def = false) => ((S.sub.open ||= {})[k] ?? def);
function bindOpen(box) {
  box.querySelectorAll("details[data-k]").forEach((d) => d.addEventListener("toggle", () => { (S.sub.open ||= {})[d.dataset.k] = d.open; }));
}

// ---------- СКЛАД ----------
async function aStock(box, sid) {
  if (sid === "gear") return stockGear(box);
  return stockProducts(box, sid === "sale" ? "shop" : "merch");
}
const SETUP_KIND_LBL = { controller: "Контроллер", cdj: "Сидюки", turntable: "Вертаки" };
const LEVEL_LBL = { zero: "С нуля", continue: "Продолжающий", scratch: "Освоить скрэтчинг", turntables: "Освоить вертаки", cdj: "Освоить сидюки" };
function setupForm(x) {
  sheet(`<h2>${x ? "Сетап" : "Новый сетап"}</h2>
    <label>Название</label><input id="n" value="${esc(x ? x.name : "")}" placeholder="Pioneer CDJ-3000 + DJM-900">
    <label>Описание</label><input id="d" value="${esc(x ? x.description || "" : "")}">
    <label>Тип сетапа (для самостоятельной записи)</label><select id="k"><option value="">Не указан</option>${Object.entries(SETUP_KIND_LBL).map(([k, l]) => `<option value="${k}" ${x && x.kind === k ? "selected" : ""}>${l}</option>`).join("")}</select>
    <label class="check"><input type="checkbox" id="a" ${!x || x.active ? "checked" : ""}> Активен</label>
    <button class="btn primary" id="go">Сохранить</button>`, (el) => {
    q(el, "#go").onclick = async () => {
      if (!val(el, "#n")) return toast("Укажите название", true);
      await run(() => api("setup_upsert", { id: x && x.id, name: val(el, "#n"), description: val(el, "#d"), kind: val(el, "#k"), active: q(el, "#a").checked }), "Сохранено");
      S.info = await api("info"); closeSheet(); renderAdmin();
    };
  });
}
function extraForm(x) {
  sheet(`<h2>${x ? "Изменить" : "Новое"} доп. оборудование</h2>
    <label>Название</label><input id="n" value="${esc(x ? x.name : "")}" placeholder="Камера для записи">
    <label>Описание</label><input id="d" value="${esc(x ? x.description || "" : "")}" placeholder="2 камеры + свет">
    <label>Цена, ₸</label><input id="p" type="number" value="${x ? x.price : 5000}">
    <label>Как считать</label><select id="t"><option value="per_rental">За аренду</option><option value="per_hour">За час</option></select>
    <label class="check"><input type="checkbox" id="a" ${!x || x.active ? "checked" : ""}> Показывать арендаторам</label>
    <button class="btn primary" id="go">Сохранить</button>`, (el) => {
    if (x) q(el, "#t").value = x.price_type;
    q(el, "#go").onclick = async () => { await run(() => api("rental_extra_upsert", { id: x && x.id, name: val(el, "#n"), description: val(el, "#d"), price: val(el, "#p"), price_type: val(el, "#t"), active: q(el, "#a").checked }), "Сохранено"); closeSheet(); renderAdmin(); };
  });
}
async function stockGear(box) {
  const [setups, extras, reqs, hands] = await Promise.all([api("setups_list"), api("rental_extras_admin"), api("equipment_list"), api("handovers_list")]);
  const T = { broken: "Сломалось", buy: "Купить", repair: "Ремонт", other: "Другое" };
  const openReq = reqs.filter((r) => r.status !== "done").length, issues = hands.filter((h) => h.has_issue).length;
  box.innerHTML = `<p class="small muted">Всё, что нужно для уроков и аренды: сетапы, допы для арендаторов, поломки и сдача кабинета.</p>
    <details class="card" data-k="g-setups" ${isOpen("g-setups", true) ? "open" : ""}><summary>Сетапы (${setups.length})</summary>
      ${setups.map((s) => `<div class="list-item row between"><span>${esc(s.name)}${s.kind ? ` <span class="chip">${SETUP_KIND_LBL[s.kind] || ""}</span>` : ""}${s.description ? `<br><span class="small muted">${esc(s.description)}</span>` : ""}${s.active ? "" : ' <span class="chip">скрыт</span>'}</span><button class="btn sm ghost" data-se="${s.id}">Изменить</button></div>`).join("") || `<p class="small muted">Сетапов пока нет.</p>`}
      <button class="btn sm" id="seAdd" style="margin-top:8px">+ Добавить сетап</button></details>
    <details class="card" data-k="g-extras" ${isOpen("g-extras") ? "open" : ""}><summary>Доп. оборудование для аренды (${extras.length})</summary>
      ${extras.map((x) => `<div class="list-item row between"><span>${esc(x.name)} · ${money(x.price)}${x.price_type === "per_hour" ? "/ч" : " за аренду"}${x.active ? "" : ' <span class="chip">скрыто</span>'}</span><button class="btn sm ghost" data-exe="${x.id}">Изменить</button></div>`).join("") || `<p class="small muted">Пока ничего — арендатор этот блок не видит.</p>`}
      <button class="btn sm" id="exAdd" style="margin-top:8px">+ Добавить</button></details>
    <details class="card" data-k="g-reqs" ${isOpen("g-reqs", openReq > 0) ? "open" : ""}><summary>Заявки по оборудованию ${bd(openReq, "warn")}</summary>
      ${reqs.map((r) => `<div class="list-item"><div class="row between"><b>${T[r.type]}${r.setup ? " · " + esc(r.setup.name) : ""}${r.rental_id ? " · во время аренды" : ""}</b>${chip(r.status)}</div>
        <p class="pre">${esc(r.text)}</p>${r.photo_url ? `<div class="photo-row"><img src="${r.photo_url}" data-open="${r.photo_url}"></div>` : ""}
        <p class="small muted">${esc(uname(r.author))} · ${fdt(r.created_at)}</p>
        <select data-es="${r.id}" style="width:auto"><option value="open">Открыт</option><option value="in_progress">В работе</option><option value="done">Готово</option></select></div>`).join("") || `<p class="small muted">Заявок нет.</p>`}
      <button class="btn sm" id="eqNew" style="margin-top:8px">+ Новая заявка</button></details>
    <details class="card" data-k="g-hand" ${isOpen("g-hand", issues > 0) ? "open" : ""}><summary>Приёмка и сдача кабинета ${bd(issues, "warn")}</summary>
      ${hands.slice(0, 40).map((h) => `<div class="list-item"><div class="row between"><b>${h.kind === "checkin" ? "Приёмка" : "Сдача"} · ${esc(uname(h.user))}</b>${h.has_issue ? `<span class="chip bad">замечание</span>` : `<span class="chip ok">ок</span>`}</div>
        <p class="small muted">${fdt(h.created_at)}</p>${h.note ? `<p class="pre">${esc(h.note)}</p>` : ""}
        ${Object.entries(h.checklist || {}).filter(([, v]) => !v).map(([k]) => `<p class="small" style="color:var(--danger)">✗ ${esc(k)}</p>`).join("")}
        <div class="photo-row">${(h.photo_urls || []).filter(Boolean).map((u) => `<img src="${u}" data-open="${u}">`).join("")}</div></div>`).join("") || `<p class="small muted">Пока нет.</p>`}</details>`;
  bindOpen(box);
  box.querySelectorAll("[data-se]").forEach((b) => b.onclick = () => setupForm(setups.find((s) => s.id === b.dataset.se)));
  q(box, "#seAdd").onclick = () => setupForm(null);
  q(box, "#exAdd").onclick = () => extraForm(null);
  box.querySelectorAll("[data-exe]").forEach((b) => b.onclick = () => extraForm(extras.find((x) => x.id === b.dataset.exe)));
  q(box, "#eqNew").onclick = equipmentSheet;
  box.querySelectorAll("[data-es]").forEach((s) => { s.value = reqs.find((r) => r.id === s.dataset.es).status; s.onchange = async () => { await run(() => api("equipment_update", { id: s.dataset.es, status: s.value }), "Обновлено"); api("admin_counts").then((c) => { S.counts = c; drawAdminSegs(); }); }; });
}
function productForm(x, category) {
  sheet(`<h2>${x ? "Изменить товар" : category === "merch" ? "Новый мерч" : "Новый товар"}</h2>
    <label>Название</label><input id="n" value="${esc(x ? x.title : "")}">
    <label>Описание</label><textarea id="d">${esc(x ? x.description || "" : "")}</textarea>
    <label>Цена, ₸</label><input id="p" type="number" value="${x ? x.price : ""}">
    <label>Ссылка на фото (необязательно)</label><input id="i" value="${esc(x ? x.image_url || "" : "")}" placeholder="https://…">
    ${x && x.has_variants ? `<p class="small muted">Остаток считается по цветам и размерам — он меняется приходами и продажами. Цена одна на всю модель.</p>` : `<label>Остаток, шт. (пусто — не учитывать)</label><input id="s" type="number" min="0" value="${x && x.stock != null ? x.stock : ""}">
    <p class="small muted">Остаток уменьшается сам, когда вы подтверждаете оплату. При нуле товар скрывается из витрины.</p>`}
    <label class="check"><input type="checkbox" id="a" ${!x || x.active ? "checked" : ""}> Показывать на витрине</label>
    <button class="btn primary" id="go">Сохранить</button>`, (el) => {
    q(el, "#go").onclick = async () => {
      await run(() => api("product_upsert", { id: x && x.id, category, title: val(el, "#n"), description: val(el, "#d"), price: val(el, "#p"), image_url: val(el, "#i"), stock: q(el, "#s") ? val(el, "#s") : undefined, active: q(el, "#a").checked }), "Сохранено");
      closeSheet(); renderAdmin();
    };
  });
}
async function stockProducts(box, category) {
  const [all, pays] = await Promise.all([api("products_admin", { category }), api("payments_list", { purpose: "product", statuses: ["pending", "awaiting_receipt", "rejected"] })]);
  const items = all.filter((x) => !x.has_variants);
  const orders = pays.filter((p) => p.product && p.product.category === category);
  const merchHtml = category === "merch" ? await merchBlock() : "";
  box.innerHTML = `${merchHtml}<button class="btn ${category === "merch" ? "" : "primary"}" id="add">+ ${category === "merch" ? "Добавить товар без размеров" : "Добавить товар"}</button>
    ${section("Заказы: проверить оплату", orders.map((p) => `<div class="card"><div class="row between"><b>${esc(p.product.title)}</b><span>${money(p.amount)}</span></div>
      <p>${esc(uname(p.user))}${ulink(p.user)}${p.user && p.user.phone ? " · " + esc(p.user.phone) : ""}</p>${p.variant ? `<p class="small">Цвет: <b>${esc(p.variant.color)}</b> · размер: <b>${esc(p.variant.size)}</b></p>` : ""}<p class="small muted">${fdt(p.created_at)}</p>${payActions(p)}</div>`).join(""), orders.length)}
    <h3 style="margin-top:16px">${category === "merch" ? "Товары без размеров" : "Оборудование на продажу"} <span class="muted">${items.length}</span></h3>
    ${items.map((x) => `<div class="card"><div class="row between"><b>${esc(x.title)}</b><span>${money(x.price)}</span></div>
      ${x.description ? `<p class="small muted">${esc(x.description)}</p>` : ""}
      <p class="small">${x.stock == null ? "Остаток не учитывается" : x.stock > 0 ? `В наличии: <b>${x.stock}</b> шт.` : `<span style="color:var(--danger)">Закончился — скрыт с витрины</span>`}${x.active ? "" : ' · <span class="chip">скрыт</span>'}</p>
      <button class="btn sm ghost" data-pe="${x.id}">Изменить</button></div>`).join("") || empty("Пока ничего нет. Добавьте первую позицию — она появится у резидентов на витрине.")}`;
  q(box, "#add").onclick = () => productForm(null, category);
  box.querySelectorAll("[data-pe]").forEach((b) => b.onclick = () => productForm(all.find((x) => x.id === b.dataset.pe), category));
  bindPayActions(box);
  if (category === "merch") bindMerch(box);
}

// ---------- МЕРЧ: приходы, остатки по размерам, себестоимость ----------
let MERCH = null;
async function merchBlock() {
  const F = isOwner();
  const [stock, batches, wos, invs] = await Promise.all([api("merch_stock"), api("merch_batches_list", {}), F ? api("merch_writeoffs_list") : [], api("merch_inventory_list")]);
  MERCH = { stock, batches };
  const WR = { gift: "Подарок", self: "Себе", other: "Другое" };
  const byColor = (x) => { const m = new Map(); x.variants.forEach((v) => { if (!m.has(v.color)) m.set(v.color, []); m.get(v.color).push(v); }); return [...m.entries()]; };
  const items = (b) => b.items.map((i) => `${esc(i.size)}×${i.qty}`).join(" · ");
  return `<div class="row wrap"><button class="btn primary" id="mrAdd">+ Приход</button><button class="btn" id="mrInv">📋 Инвентаризация</button></div>
    <h3 style="margin-top:14px">Склад мерча <span class="muted">${stock.length}</span></h3>
    ${stock.map((x) => `<details class="card" data-k="mr-${x.id}" ${isOpen("mr-" + x.id) ? "open" : ""}><summary>${esc(x.title)} · ${money(x.price)} · <b>${x.stock} шт.</b>${x.active ? "" : ' <span class="chip warn">скрыт</span>'}</summary>
      ${byColor(x).map(([c, vs]) => `<div class="list-item"><div class="row between"><b>${esc(c)}</b><span class="row" style="gap:8px">${x.photos && x.photos[c] ? `<img src="${esc(x.photos[c])}" alt="" style="width:44px;height:44px;object-fit:cover;border-radius:8px">` : `<span class="chip warn">нет фото</span>`}<button class="btn sm ghost" data-ph="${x.id}|${esc(c)}">${x.photos && x.photos[c] ? "Заменить фото" : "Добавить фото"}</button></span></div><div class="row wrap" style="margin-top:6px">${vs.map((v) => `<button class="btn sm ${v.qty ? "" : "ghost"}" data-va="${v.id}">${esc(v.size)}: <b>${v.qty}</b></button>`).join("")}</div></div>`).join("")}
      ${F ? `<button class="btn sm ghost" data-pe="${x.id}" data-var="1">Цена и показ на витрине</button>` : ""}
      ${!x.active && !F ? `<p class="small muted">Цену продажи назначает фаундер.</p>` : ""}</details>`).join("") || empty("Приходов пока не было. Нажмите «+ Приход».")}
    ${F && wos.length ? `<details class="card" data-k="mr-wo" ${isOpen("mr-wo") ? "open" : ""}><summary>Списания (${wos.length})</summary>${wos.map((w) => `<div class="list-item"><div class="row between"><span>${esc(w.title)} · ${esc(w.color)} · ${esc(w.size)} × ${w.qty}</span><span class="chip">${WR[w.reason]}</span></div><p class="small muted">${fdt(w.created_at)}${w.comment ? " · " + esc(w.comment) : ""}${w.cost != null ? ` · себестоимость ${money(w.cost)}` : ""}</p></div>`).join("")}</details>` : ""}
    ${invs.length ? `<details class="card" data-k="mr-inv" ${isOpen("mr-inv") ? "open" : ""}><summary>Инвентаризации (${invs.length})</summary>${invs.map((i) => `<div class="list-item"><div class="row between"><b>${fdt(i.at)}</b><span class="small muted">${esc(i.author)} · считали позиций: ${i.counted}</span></div>
      <p class="small">${i.shortage_units || i.surplus_units ? [i.shortage_units ? `<span class="chip warn">недостача ${i.shortage_units} шт.${i.shortage_cost ? " · " + money(i.shortage_cost) : ""}</span>` : "", i.surplus_units ? `<span class="chip">излишек ${i.surplus_units} шт.</span>` : ""].join(" ") : `<span class="chip ok">всё сошлось</span>`}${i.note ? " · " + esc(i.note) : ""}</p>
      ${i.diffs.map((d) => `<p class="small muted" style="margin:1px 0">${esc(d.title)} · ${esc(d.color)} · ${esc(d.size)}: было ${d.expected}, посчитали ${d.counted}</p>`).join("")}</div>`).join("")}</details>` : ""}
    <h3 style="margin-top:14px">Приходы <span class="muted">${batches.length}</span></h3>
    ${batches.slice(0, 30).map((b) => `<div class="card"><div class="row between"><b>${esc(b.title)} · ${esc(b.color)}</b><span>${b.qty} шт.</span></div>
      <p class="small muted">${fdt(b.created_at)} · внёс: ${esc(b.author)}${b.note ? " · " + esc(b.note) : ""}</p><p class="small">${items(b)}</p>
      ${F ? (b.has_cost ? `<p class="small"><span class="chip ok">Себестоимость ${money(b.unit)} / шт.</span> <span class="muted">партия ${money(b.cost_total)}</span></p><button class="btn sm ghost" data-bc="${b.id}">Изменить себестоимость</button>` : `<button class="btn sm primary" data-bc="${b.id}">Ввести себестоимость</button>`)
        : `<p class="small">${b.has_cost ? `<span class="chip ok">себестоимость внесена</span>` : `<span class="chip warn">ждёт себестоимости от фаундера</span>`}</p>`}</div>`).join("") || ""}`;
}

async function inventorySheet() {
  const list = await run(() => api("merch_inventory_start")); if (!list) return;
  if (!list.length) return toast("На складе пока нет позиций");
  let last = "";
  const rows = list.map((v) => { const h = v.title + " · " + v.color; const head = h !== last ? `<h3 style="margin:12px 0 4px">${esc(h)}</h3>` : ""; last = h; return `${head}<div class="row between" style="align-items:center"><span>${esc(v.size)}</span><input data-iv="${v.id}" type="number" min="0" inputmode="numeric" placeholder="—" style="width:90px"></div>`; }).join("");
  sheet(`<h2>Инвентаризация мерча</h2><p class="small muted">Пересчитайте то, что реально лежит, и впишите по каждому размеру. Пустое поле значит «не считали», такая позиция не меняется. Ожидаемые остатки не показываем, чтобы счёт был честным. После сохранения фактические остатки становятся актуальным складом, а расхождения записываются в историю.</p>
    ${rows}<label>Комментарий (необязательно)</label><input id="nt" placeholder="Например: после выступления">
    <button class="btn primary" id="go">Сохранить инвентаризацию</button>`, (el) => {
    q(el, "#go").onclick = async () => {
      const items = [...el.querySelectorAll("[data-iv]")].map((i) => ({ variant_id: i.dataset.iv, counted: i.value })).filter((x) => x.counted !== "");
      if (!items.length) return toast("Впишите остатки хотя бы по одной позиции");
      const r = await run(() => api("merch_inventory_save", { items, note: val(el, "#nt") })); if (!r) return;
      closeSheet(); renderAdmin();
      sheet(`<h2>Инвентаризация сохранена</h2>${r.diffs.length ? `<p>${r.shortage_units ? `Недостача: <b>${r.shortage_units} шт.</b>${r.shortage_cost && isOwner() ? " на " + money(r.shortage_cost) : ""}. ` : ""}${r.surplus_units ? `Излишек: <b>${r.surplus_units} шт.</b>` : ""}</p>${r.diffs.map((d) => `<p class="small">${esc(d.title)} · ${esc(d.color)} · ${esc(d.size)}: было ${d.expected}, посчитали ${d.counted}</p>`).join("")}<p class="small muted">Склад обновлён по факту. Что делать с недостачей, решаете вы.</p>` : `<p>Всё сошлось.</p>`}<button class="btn" id="ok">Закрыть</button>`, (e2) => { q(e2, "#ok").onclick = closeSheet; });
    };
  });
}
function bindMerch(box) {
  q(box, "#mrAdd").onclick = () => receiveSheet();
  q(box, "#mrInv").onclick = () => inventorySheet();
  box.querySelectorAll("[data-ph]").forEach((b) => b.onclick = async () => {
    const [pid, color] = b.dataset.ph.split("|"), f = await pickFile("image/*"); if (!f) return;
    toast("Загружаем фото…");
    await run(() => api("merch_photo_set", { product_id: pid, color, file: f.data, mime: f.mime }), "Фото сохранено"); renderAdmin();
  });
  box.querySelectorAll("[data-va]").forEach((b) => b.onclick = () => {
    const v = MERCH.stock.flatMap((x) => x.variants.map((y) => ({ ...y, title: MERCH.stock.find((s) => s.id === x.id).title }))).find((y) => y.id === b.dataset.va);
    sheet(`<h2>Остаток</h2><p>${esc(v.title)} · ${esc(v.color)} · ${esc(v.size)}</p>${v.cost != null ? `<p class="small muted">Себестоимость штуки: ${money(v.cost)}</p>` : ""}
      <label>Сколько сейчас на складе</label><input id="qq" type="number" min="0" value="${v.qty}">
      <p class="small muted">Используйте, если пересчитали склад и цифры разошлись. Новые поступления вносите через «+ Приход».</p>
      <button class="btn primary" id="go">Сохранить остаток</button>
      ${isOwner() ? `<h3 style="margin-top:16px">Списать</h3><p class="small muted">Подарок, себе или другое — штуки уйдут со склада и не пойдут в продажу.</p>
      <label>Причина</label><select id="wr"><option value="gift">Подарок</option><option value="self">Себе</option><option value="other">Другое</option></select>
      <label>Сколько штук</label><input id="wq" type="number" min="1" max="${v.qty}" value="1">
      <label id="wcl">Кому дарим</label><input id="wc" placeholder="Имя, повод">
      <button class="btn danger" id="wo">Списать</button>` : ""}`, (el) => {
      q(el, "#go").onclick = async () => { await run(() => api("merch_variant_adjust", { id: v.id, qty: val(el, "#qq") }), "Сохранено"); closeSheet(); renderAdmin(); };
      const wr = q(el, "#wr");
      if (wr) {
        wr.onchange = () => { q(el, "#wcl").textContent = wr.value === "gift" ? "Кому дарим" : wr.value === "self" ? "Комментарий (необязательно)" : "Причина"; };
        q(el, "#wo").onclick = async () => { await run(() => api("merch_writeoff", { variant_id: v.id, qty: val(el, "#wq"), reason: wr.value, comment: val(el, "#wc") }), "Списано"); closeSheet(); renderAdmin(); };
      }
    });
  });
  box.querySelectorAll("[data-bc]").forEach((b) => b.onclick = () => costSheet(MERCH.batches.find((x) => x.id === b.dataset.bc)));
}
/** Приход: тип, цвет и модель выбираются из имеющихся или вводятся новыми; размеры — количество на каждый */
async function receiveSheet(preset) {
  const o = await api("merch_options");
  const pr = preset || {}, F = isOwner();
  const dl = (id, xs) => `<datalist id="${id}">${xs.map((x) => `<option value="${esc(x)}">`).join("")}</datalist>`;
  sheet(`<h2>Приход мерча</h2>
    <label>Тип</label><input id="mk" list="dlk" value="${esc(pr.kind || "")}" placeholder="Футболка, Худи…" autocomplete="off">${dl("dlk", o.kinds)}
    <label>Модель / принт</label><input id="mm" list="dlm" value="${esc(pr.model || "")}" placeholder="Большой лого, литка…" autocomplete="off"><span id="dlmw"></span>
    <label>Цвет</label><input id="mc" list="dlc" value="" placeholder="Чёрный, белый…" autocomplete="off">${dl("dlc", o.colors)}
    <label>Фото этого цвета</label><div class="row wrap"><button class="btn sm" id="phb">Прикрепить фото</button><span class="small muted" id="phn">Без фото на витрине будет пустая карточка</span></div>
    <label>Сколько штук каждого размера</label>
    <div class="grid2">${o.sizes.map((s) => `<div class="row between" style="gap:8px"><b style="min-width:44px">${esc(s)}</b><input type="number" min="0" inputmode="numeric" data-sz="${esc(s)}" placeholder="0"></div>`).join("")}</div>
    <p class="small muted">Пустые размеры пропускаются. Нужен другой размер — впишите его: <input id="nsz" placeholder="например, 3XL" style="width:120px"> <button class="btn sm ghost" id="nszb">Добавить</button></p>
    ${F ? `<label>Цена продажи модели, ₸ (для новой модели)</label><input id="mp" type="number" min="0" placeholder="Оставьте пустым, если модель уже есть">` : `<p class="small muted">Цену продажи для новой модели назначает фаундер.</p>`}
    <label>Заметка (необязательно)</label><input id="mn" placeholder="Поставщик, комментарий">
    <button class="btn primary" id="go">Записать приход</button><button class="btn ghost" id="go2">Записать и добавить ещё цвет</button>`, (el) => {
    const upd = () => { const k = val(el, "#mk").toLowerCase(); q(el, "#dlmw").innerHTML = dl("dlm", o.models.filter((m) => !k || (m.kind || "").toLowerCase() === k).map((m) => m.model)); };
    q(el, "#mk").oninput = upd; upd();
    let photo = null;
    q(el, "#phb").onclick = async () => { const f = await pickFile("image/*"); if (f) { photo = f; q(el, "#phn").textContent = "Фото выбрано"; } };
    q(el, "#nszb").onclick = () => {
      const s = val(el, "#nsz").trim().toUpperCase(); if (!s || el.querySelector(`[data-sz="${CSS.escape(s)}"]`)) return;
      const d = document.createElement("div"); d.className = "row between"; d.style.gap = "8px"; d.innerHTML = `<b style="min-width:44px">${esc(s)}</b><input type="number" min="0" inputmode="numeric" data-sz="${esc(s)}" placeholder="0">`;
      el.querySelector(".grid2").appendChild(d); q(el, "#nsz").value = "";
    };
    const save = async (again) => {
      const items = [...el.querySelectorAll("[data-sz]")].map((i) => ({ size: i.dataset.sz, qty: Number(i.value) })).filter((x) => x.qty > 0);
      const p = { kind: val(el, "#mk"), model: val(el, "#mm"), color: val(el, "#mc"), items, note: val(el, "#mn") };
      const pe = q(el, "#mp"); if (pe && pe.value !== "") p.price = pe.value;
      const r = await run(() => api("merch_receive", p), "Приход записан");
      if (!r) return;
      if (photo) await run(() => api("merch_photo_set", { product_id: r.product_id, color: p.color, file: photo.data, mime: photo.mime }));
      closeSheet(); renderAdmin();
      if (again) setTimeout(() => receiveSheet({ kind: p.kind, model: p.model }), 150);
    };
    q(el, "#go").onclick = () => save(false); q(el, "#go2").onclick = () => save(true);
  });
}
/** Калькулятор себестоимости партии: одна цена, общая сумма или по размерам */
function costSheet(b) {
  const n = b.qty, per = (s, k) => (b.items.find((i) => i.size === s) || {})[k];
  const mode0 = b.cost_mode || "same";
  const num = (el, sel) => Math.max(0, Number(val(el, sel)) || 0);
  sheet(`<div id="cw"><h2>Себестоимость партии</h2><p class="muted small">${esc(b.title)} · ${esc(b.color)} · ${n} шт.</p>
    <div class="seg" id="cm">${[["same", "Одна цена"], ["lump", "Общая сумма"], ["sizes", "По размерам"]].map(([k, l]) => `<button data-m="${k}" class="${mode0 === k ? "on" : ""}">${l}</button>`).join("")}</div>
    <div id="m-same"><p class="small muted">Цена одна на все размеры.</p>
      <label>Изделие, ₸ за штуку</label><input id="sb" type="number" min="0" value="${per(b.items[0].size, "blank") ?? ""}">
      <label>Печать, ₸ за штуку</label><input id="sp" type="number" min="0" value="${per(b.items[0].size, "print") ?? ""}"></div>
    <div id="m-lump"><p class="small muted">Сколько заплатили за всю партию целиком — разделим на ${n} шт.</p>
      <label>За все изделия, ₸</label><input id="lb" type="number" min="0">
      <label>За всю печать, ₸</label><input id="lp" type="number" min="0"></div>
    <div id="m-sizes"><p class="small muted">У каждого размера своя цена изделия и печати.</p>
      ${b.items.map((i) => `<div class="list-item"><b>${esc(i.size)}</b> <span class="muted small">× ${i.qty}</span><div class="grid2"><div><label>Изделие</label><input type="number" min="0" data-zb="${esc(i.size)}" value="${i.blank ?? ""}"></div><div><label>Печать</label><input type="number" min="0" data-zp="${esc(i.size)}" value="${i.print ?? ""}"></div></div></div>`).join("")}</div>
    <label>Доставка и прочее на всю партию, ₸ (необязательно)</label><input id="ex" type="number" min="0" value="${(b.items[0].extra || 0) * n || ""}">
    <div class="stat" style="margin-top:10px"><span class="muted small">Итого за партию · себестоимость штуки</span><b id="sum">—</b></div>
    <p class="small muted">Сумма сама попадёт в расходы «Изготовление мерча» на дату прихода.</p>
    <button class="btn primary" id="go">Сохранить</button></div>`, (el) => {
    let mode = mode0;
    const calc = () => {
      const ex = num(el, "#ex"); let tot = ex;
      if (mode === "same") tot += n * (num(el, "#sb") + num(el, "#sp"));
      else if (mode === "lump") tot += num(el, "#lb") + num(el, "#lp");
      else tot += b.items.reduce((s, i) => s + i.qty * ((Number(q(el, `[data-zb="${CSS.escape(i.size)}"]`).value) || 0) + (Number(q(el, `[data-zp="${CSS.escape(i.size)}"]`).value) || 0)), 0);
      q(el, "#sum").textContent = `${money(tot)} · ${n ? money(Math.round(tot / n)) : "—"} / шт.`; return tot;
    };
    const show = () => { ["same", "lump", "sizes"].forEach((k) => q(el, "#m-" + k).style.display = k === mode ? "" : "none"); el.querySelectorAll("#cm [data-m]").forEach((x) => x.classList.toggle("on", x.dataset.m === mode)); calc(); };
    el.querySelectorAll("#cm [data-m]").forEach((x) => x.onclick = () => { mode = x.dataset.m; show(); });
    q(el, "#cw").addEventListener("input", calc); show();
    q(el, "#go").onclick = async () => {
      const p = { batch_id: b.id, mode, extra_total: num(el, "#ex") };
      if (mode === "same") { p.blank = num(el, "#sb"); p.print = num(el, "#sp"); }
      else if (mode === "lump") { p.blank_total = num(el, "#lb"); p.print_total = num(el, "#lp"); }
      else p.items = b.items.map((i) => ({ size: i.size, blank: Number(q(el, `[data-zb="${CSS.escape(i.size)}"]`).value) || 0, print: Number(q(el, `[data-zp="${CSS.escape(i.size)}"]`).value) || 0 }));
      if (!calc()) return toast("Укажите стоимость", true);
      await run(() => api("merch_cost_set", p), "Себестоимость сохранена"); closeSheet(); renderAdmin();
    };
  });
}

// ---------- КОМАНДА ----------
async function aTeam(box, sid) {
  if (sid === "teachers") return teamTeachers(box);
  if (sid === "admins") return teamAdmins(box);
  if (sid === "log") return teamLog(box);
  if (sid === "deliv") return teamDelivery(box);
  if (sid === "residents") return teamResidents(box);
  return teamAccess(box);
}
const rolesChips = (u) => (u.roles || []).map((r) => `<span class="chip ${r === "owner" ? "acc" : ""}">${ROLE_NAME[r] || r}</span>`).join(" ");
// Базовые условия преподавателей (из Настроек) — подставляются, пока у преподавателя не задано своё
const baseTerms = (cfg) => ({ sub: cfg.prices.subscription, studio: cfg.prices.rental_2h ?? 20000, pct: (cfg.payroll || {}).teacher_pct ?? 50, fee: (cfg.payroll || {}).private_fee ?? 20000 });
const termsLine = (x, base) => [x.display_name && "имя: " + esc(x.display_name), x.phone && esc(x.phone), x.instagram && esc(x.instagram), `абонемент ${money(x.sub_price ?? base.sub)}`, ...(isOwner() ? [`${x.pay_pct ?? base.pct}%`, `частный: гонорар ${money(x.private_fee ?? base.fee)}`] : [])].filter(Boolean).join(" · ");
async function teamTeachers(box) {
  const [list, setups, reqs, cat, cfg] = await Promise.all([api("teachers_admin_list"), api("setups_list"), api("teacher_requests_list"), api("indiv_catalog", { all: true }).catch(() => ({ topics: [] })), api("settings_get")]);
  const base = baseTerms(cfg);
  const isF = isOwner(), approval = S.settings.team && S.settings.team.teacher_approval;
  box.innerHTML = `<div class="row"><button class="btn primary" id="addT">+ Добавить преподавателя</button><button class="btn" id="invT">Пригласить по ссылке</button></div>
    ${!isF && approval ? `<p class="small muted">Новых преподавателей согласует фаундер.</p>` : ""}
    ${reqs.length ? `<h3>На согласовании</h3>` + reqs.map((r) => `<div class="card"><b>${esc(uname(r.user))}</b>${ulink(r.user)}<p class="small muted">Предложил: ${esc(uname(r.by))}${r.note ? " · " + esc(r.note) : ""}</p>${r.terms ? `<p class="small muted">${termsLine(r.terms, base)}</p>` : ""}
      ${isF ? `<div class="row"><button class="btn sm primary" data-ap="${r.id}">Одобрить</button><button class="btn sm danger" data-rj="${r.id}">Отклонить</button></div>` : `<span class="chip warn">ждёт фаундера</span>`}</div>`).join("") : ""}
    <h3 style="margin-top:16px">Анкеты преподавателей <span class="muted">${list.length}</span></h3>
    ${list.map((t) => `<details class="card" data-k="t-${t.user_id}" ${isOpen("t-" + t.user_id) ? "open" : ""}><summary>${esc(t.display_name || uname(t.user))}<span class="chip ok">${isOwner() ? `${t.pay_pct ?? base.pct}% · ` : ""}частный ${money(isOwner() ? (t.private_fee ?? base.fee) + base.studio : t.private_price)}</span>${t.active ? "" : ' <span class="chip">скрыт</span>'} <span class="chip" title="индивов за 30 дней">индивов: ${t.indiv_30d ?? 0}</span></summary>
      <div data-t="${t.user_id}">
      <label>Имя на сайте</label><input data-f="display_name" value="${esc(t.display_name || "")}">
      <label>Стиль</label><input data-f="style" value="${esc(t.style || "")}" placeholder="House, Techno…">
      <label>О себе</label><textarea data-f="bio">${esc(t.bio || "")}</textarea>
      <label>Ссылки на миксы (через пробел)</label><input data-f="mix_links" value="${esc(t.mix_links || "")}">
      <label>Телефон</label><input data-f="phone" value="${esc(t.phone || "")}" placeholder="+7 …">
      <label>Instagram</label><input data-f="instagram" value="${esc(t.instagram || "")}" placeholder="@ник">
      <h3 style="margin:14px 0 4px">Условия</h3>
      <p class="small muted">Пустое поле — базовое условие из Настроек (оно подставлено серым).</p>
      <label>Цена абонемента (8 уроков), ₸</label><input data-f="sub_price" type="number" min="0" value="${t.sub_price ?? ""}" placeholder="${base.sub}">
      ${isOwner() ? `<label>Процент преподавателя от абонемента, %</label><input data-f="pay_pct" type="number" min="0" max="100" value="${t.pay_pct ?? ""}" placeholder="${base.pct}">` : ""}
      ${isOwner() ? `<label>Гонорар за 1 частный урок, ₸</label><input data-f="private_fee" type="number" min="0" value="${t.private_fee ?? ""}" placeholder="${base.fee}">` : ""}
      ${isOwner() ? `<p class="small muted">Частный урок для ученика = гонорар преподавателя + студия (${money(base.studio)}): сейчас ${money((t.private_fee ?? base.fee) + base.studio)}. За пробный урок вся оплата ученика уходит преподавателю, доплата за перенос остаётся школе.</p>` : `<p class="small muted">Частный урок для ученика: ${money(t.private_price)}. Условия оплаты преподавателя назначает фаундер.</p>`}
      ${isOwner() ? `<label>Выплата зарплаты</label><select data-f="pay_freq"><option value="monthly" ${t.pay_freq !== "twice" ? "selected" : ""}>Раз в месяц (за весь месяц)</option><option value="twice" ${t.pay_freq === "twice" ? "selected" : ""}>Два раза в месяц (1–15 и 16–конец)</option></select>` : ""}
      ${isOwner() ? `<p class="small muted">Курсы и частные уроки копятся и выплачиваются вместе. Разовая просьба выплатить раньше — это аванс («Затраты → Авансы»), он вычтется из ближайшей выплаты.</p>` : ""}
      <label>Темы индивов</label>${(cat.topics || []).map((tp) => `<label class="check"><input type="checkbox" data-tp="${tp.id}" ${(t.topic_ids || []).includes(tp.id) ? "checked" : ""}> <span>${esc(tp.name)}</span></label>`).join("") || `<p class="small muted">Темы добавляются в Настройках.</p>`}
      <p class="small muted">Заявки на индивы приходят только по отмеченным темам и только в окна преподавателя в Пт–Вс (их он задаёт в своём кабинете). «Индивов» — сколько он провёл или получил за 30 дней: по нему распределяем новые заявки поровну.</p>
      <label>Уровни, которые ведёт (для самостоятельной записи на абонемент)</label>${Object.entries(LEVEL_LBL).map(([k, l]) => `<label class="check"><input type="checkbox" data-lv="${k}" ${(t.levels || []).includes(k) ? "checked" : ""}> <span>${l}</span></label>`).join("")}
      <p class="small muted">Окна Пн–Чт задаёт преподаватель в своём кабинете. Без окон и уровней он в самозаписи не появится (уровни пустые — только при выборе «Любой»).</p>
      <label class="check"><input type="checkbox" data-f="active" ${t.active ? "checked" : ""}> Показывать и записывать</label>
      <button class="btn sm primary" data-save>Сохранить</button></div></details>`).join("") || empty("Преподавателей пока нет.")}`;
  bindOpen(box);
  q(box, "#invT").onclick = () => inviteSheet(box, "teacher");
  q(box, "#addT").onclick = addTeacherSheet;
  box.querySelectorAll("[data-ap]").forEach((b) => b.onclick = async () => { await run(() => api("teacher_request_decide", { id: b.dataset.ap, approve: true }), "Преподаватель добавлен"); renderAdmin(); });
  box.querySelectorAll("[data-rj]").forEach((b) => b.onclick = async () => { await run(() => api("teacher_request_decide", { id: b.dataset.rj, approve: false }), "Отклонено"); renderAdmin(); });
  box.querySelectorAll("[data-t]").forEach((c) => q(c, "[data-save]").onclick = async () => {
    const p = { user_id: c.dataset.t };
    c.querySelectorAll("[data-f]").forEach((i) => p[i.dataset.f] = i.type === "checkbox" ? i.checked : i.value);
    p.levels = [...c.querySelectorAll("[data-lv]")].filter((x) => x.checked).map((x) => x.dataset.lv);
    await run(() => api("teacher_upsert", p), "Сохранено");
    if ((cat.topics || []).length) await run(() => api("teacher_topics_set", { teacher_id: c.dataset.t, topic_ids: [...c.querySelectorAll("[data-tp]")].filter((x) => x.checked).map((x) => x.dataset.tp) }));
    renderAdmin();
  });
}
async function addTeacherSheet() {
  const base = baseTerms(await api("settings_get"));
  let picked = null;
  sheet(`<h2>Добавить преподавателя</h2><p class="small muted">Человек должен хотя бы раз открыть бота @${esc(S.settings.bot || "")}.</p>
    <label>Поиск</label><input id="sq" placeholder="Имя, @username или телефон"><div id="sr"></div>
    <label>Имя диджея</label><input id="dn" placeholder="Как показывать на сайте">
    <label>Номер телефона</label><input id="ph" placeholder="+7 …">
    <label>Instagram</label><input id="ig" placeholder="@ник">
    <h3 style="margin:14px 0 4px">Условия</h3><p class="small muted">Пустое поле — базовое условие (подставлено серым). Потом их можно изменить в анкете.</p>
    <label>Цена абонемента (8 уроков), ₸</label><input id="sp" type="number" min="0" placeholder="${base.sub}">
    ${isOwner() ? `<label>Процент преподавателя от абонемента, %</label><input id="pp" type="number" min="0" max="100" placeholder="${base.pct}">
    <label>Гонорар за 1 частный урок, ₸</label><input id="pf" type="number" min="0" placeholder="${base.fee}">` : ""}
      ${isOwner() ? `<p class="small muted">Частный урок для ученика = гонорар + студия (${money(base.studio)}), по умолчанию ${money(base.fee + base.studio)}.</p>` : `<p class="small muted">Частный урок для ученика: ${money(t.private_price)}. Условия оплаты преподавателя назначает фаундер.</p>`}
    <label>Комментарий для фаундера (необязательно)</label><input id="nt" placeholder="Стиль, опыт, на каком сетапе">
    <button class="btn primary" id="go" disabled>Добавить</button>`, (el) => {
    let t; q(el, "#sq").oninput = () => { clearTimeout(t); t = setTimeout(async () => {
      const r = await api("users_list", { q: val(el, "#sq") });
      q(el, "#sr").innerHTML = r.slice(0, 8).map((u) => `<div class="list-item tap" data-u="${u.id}">${esc(uname(u))} ${u.username ? "@" + esc(u.username) : ""}${u.roles.includes("teacher") ? ' <span class="chip">уже препод</span>' : ""}</div>`).join("") || `<p class="small muted">Не найдено.</p>`;
      q(el, "#sr").querySelectorAll("[data-u]").forEach((d) => d.onclick = () => {
        picked = r.find((u) => u.id === d.dataset.u); q(el, "#sr").innerHTML = `<div class="card">${esc(uname(picked))}</div>`; q(el, "#go").disabled = false;
        if (!val(el, "#dn")) q(el, "#dn").value = uname(picked);
        if (!val(el, "#ph") && picked.phone) q(el, "#ph").value = picked.phone;
      });
    }, 300); };
    q(el, "#go").onclick = async () => {
      const r = await run(() => api("teacher_add", { user_id: picked.id, note: val(el, "#nt"), display_name: val(el, "#dn"), phone: val(el, "#ph"), instagram: val(el, "#ig"), sub_price: val(el, "#sp"), pay_pct: val(el, "#pp"), private_fee: val(el, "#pf") }));
      toast(r.status === "added" ? "Преподаватель добавлен" : "Отправлено фаундеру на согласование");
      closeSheet(); renderAdmin();
    };
  });
}
async function teamAdmins(box) {
  const list = await api("users_list", { role: "admin" });
  box.innerHTML = `${isOwner() ? `<div class="row"><button class="btn primary" id="addA">+ Добавить администратора</button><button class="btn" id="invA">Пригласить по ссылке</button></div><div id="invl"></div>` : `<p class="small muted">Назначает и снимает администраторов только фаундер. Пригласить по ссылке может и администратор — фаундер получит уведомление.</p><button class="btn" id="invA">Пригласить по ссылке</button><div id="invl"></div>`}
    ${list.map((u) => `<div class="card"><div class="row between"><b>${esc(uname(u))}</b>${isOwner() && !u.roles.includes("owner") ? `<button class="btn sm danger" data-rm="${u.id}">Снять роль</button>` : ""}</div>
      <p class="small muted">${ulink(u)}${u.phone ? " · " + esc(u.phone) : ""}</p><p>${rolesChips(u)}</p></div>`).join("") || empty("Администраторов нет.")}`;
  q(box, "#invA").onclick = () => inviteSheet(box, "admin");
  drawInvites(box);
  if (isOwner()) {
    q(box, "#addA").onclick = () => {
      let picked = null;
      sheet(`<h2>Добавить администратора</h2><p class="small muted">Человек должен хотя бы раз открыть бота @${esc(S.settings.bot || "")}. Он получит уведомление.</p>
        <label>Поиск</label><input id="sq" placeholder="Имя, @username или телефон"><div id="sr"></div><button class="btn primary" id="go" disabled>Сделать администратором</button>`, (el) => {
        let t; q(el, "#sq").oninput = () => { clearTimeout(t); t = setTimeout(async () => {
          const r = await api("users_list", { q: val(el, "#sq") });
          q(el, "#sr").innerHTML = r.slice(0, 8).map((u) => `<div class="list-item tap" data-u="${u.id}">${esc(uname(u))} ${u.username ? "@" + esc(u.username) : ""}${u.roles.includes("admin") ? ' <span class="chip">уже админ</span>' : ""}</div>`).join("") || `<p class="small muted">Не найдено</p>`;
          q(el, "#sr").querySelectorAll("[data-u]").forEach((d) => d.onclick = () => { picked = r.find((u) => u.id === d.dataset.u); q(el, "#sr").innerHTML = `<div class="card">${esc(uname(picked))}</div>`; q(el, "#go").disabled = false; });
        }, 300); };
        q(el, "#go").onclick = async () => { await run(() => api("user_roles_set", { user_id: picked.id, roles: [...new Set([...(picked.roles || []), "admin"])] }), "Администратор добавлен"); closeSheet(); renderAdmin(); };
      });
    };
    box.querySelectorAll("[data-rm]").forEach((b) => b.onclick = async () => {
      const u = list.find((x) => x.id === b.dataset.rm);
      await run(() => api("user_roles_set", { user_id: u.id, roles: u.roles.filter((r) => r !== "admin") }), "Роль снята"); renderAdmin();
    });
  }
}
async function teamResidents(box) {
  box.innerHTML = `<input id="sq" placeholder="Поиск: имя, @username, телефон" value="${esc(S.sub.rq || "")}"><p class="small muted" id="cnt"></p><div id="ul"></div>`;
  const draw = async () => {
    const list = await api("users_list", { role: "student", q: val(box, "#sq") });
    q(box, "#cnt").textContent = list.length >= 100 ? "Показаны последние 100 — уточните поиск." : `Резидентов: ${list.length}`;
    q(box, "#ul").innerHTML = list.map((u) => `<div class="card"><b>${esc(uname(u))}</b>${noTgChip(u)}<p class="small muted">${ulink(u)}${u.phone ? " · " + esc(u.phone) : ""}</p>${(u.roles || []).length > 1 ? `<p>${rolesChips(u)}</p>` : ""}</div>`).join("") || empty("Пока никого. Резидентом человек становится после первой подтверждённой покупки.");
    bindLinks(box);
  };
  let t; q(box, "#sq").oninput = () => { S.sub.rq = val(box, "#sq"); clearTimeout(t); t = setTimeout(draw, 300); };
  await draw();
}
// ---------- Люди без Telegram: карточки, ссылка привязки, объединение дублей ----------
const noTgChip = (u) => u && !u.tg_id ? ' <span class="chip">без Telegram</span>' : "";
function linkSheet(u, link) {
  if (!link) return toast("Ссылка появится, когда бот будет подключён", true);
  sheet(`<h2>Ссылка для привязки Telegram</h2>
    <p class="small muted">Отправьте её человеку любым способом. Когда ${esc(uname(u))} откроет ссылку и нажмёт «Запустить» в боте, Telegram привяжется к этой карточке — записи и оплаты сохранятся. Ссылка одноразовая.</p>
    <input id="lk" value="${esc(link)}" readonly onclick="this.select()"><button class="btn primary" id="cp">Скопировать</button>`, (el) => {
    q(el, "#cp").onclick = async () => { try { await navigator.clipboard.writeText(link); toast("Ссылка скопирована"); } catch (_) { q(el, "#lk").select(); toast("Выделите и скопируйте ссылку"); } };
  });
}
function personSheet(u, done) {
  sheet(`<h2>${u ? "Изменить данные" : "Человек без Telegram"}</h2>
    ${u ? "" : `<p class="small muted">Карточка для того, кто не пользуется ботом: его можно записывать на уроки и принимать оплату. Telegram можно привязать позже по личной ссылке. Напоминания без Telegram не приходят — предупреждайте человека сами.</p>`}
    <label>Имя</label><input id="fn" value="${esc((u && u.first_name) || "")}">
    <label>Фамилия</label><input id="ln" value="${esc((u && u.last_name) || "")}">
    <label>Телефон</label><input id="ph" inputmode="tel" placeholder="+7 ..." value="${esc((u && u.phone) || "")}">
    <label>Почта для входа на сайт (необязательно)</label><input id="em" type="email" inputmode="email" placeholder="name@example.com" value="${esc((u && u.email) || "")}">
    <p class="small muted">По этой почте человек сможет сам войти на сайт без Telegram: ему придёт код.</p>
    <button class="btn primary" id="go">${u ? "Сохранить" : "Создать карточку"}</button>`, (el) => {
    q(el, "#go").onclick = async () => {
      const p = { first_name: val(el, "#fn"), last_name: val(el, "#ln"), phone: val(el, "#ph"), email: val(el, "#em") };
      if (!p.first_name.trim()) return toast("Укажите имя", true);
      if (u) { await run(() => api("user_update", { user_id: u.id, ...p }), "Сохранено"); closeSheet(); if (done) done(); return; }
      const r = await run(() => api("user_card_create", p), "Карточка создана");
      closeSheet(); if (done) done(r.user);
      linkSheet(r.user, r.link);
    };
  });
}
function mergeConfirm(keep, drop, done) {
  sheet(`<h2>Объединить профили</h2>
    <p>Основной: <b>${esc(uname(keep))}</b>${noTgChip(keep)}</p><p>Дубль: <b>${esc(uname(drop))}</b>${noTgChip(drop)}</p>
    <p class="small muted">Все уроки, абонементы, аренды, оплаты и роли дубля перейдут к основному профилю, Telegram тоже. Дубль будет удалён. Отменить нельзя.</p>
    <button class="btn danger" id="go">Объединить</button>`, (el) => {
    q(el, "#go").onclick = async () => { await run(() => api("users_merge", { keep_id: keep.id, drop_id: drop.id }), "Профили объединены"); closeSheet(); if (done) done(); };
  });
}
function mergeSheet(keep, done) {
  sheet(`<h2>Объединить дубль</h2><p class="small muted">Найдите второй профиль этого же человека. Основным останется <b>${esc(uname(keep))}</b>.</p>
    <label>Поиск дубля</label><input id="sq" placeholder="Имя, @username или телефон"><div id="sr"></div>`, (el) => {
    let t; q(el, "#sq").oninput = () => { clearTimeout(t); t = setTimeout(async () => {
      const r = (await api("users_list", { q: val(el, "#sq") })).filter((u) => u.id !== keep.id);
      q(el, "#sr").innerHTML = r.slice(0, 8).map((u) => `<div class="list-item tap" data-u="${u.id}">${esc(uname(u))} ${u.username ? "@" + esc(u.username) : ""}${noTgChip(u)}${u.phone ? " · " + esc(u.phone) : ""}</div>`).join("") || `<p class="small muted">Не найдено</p>`;
      q(el, "#sr").querySelectorAll("[data-u]").forEach((d) => d.onclick = () => mergeConfirm(keep, r.find((u) => u.id === d.dataset.u), done));
    }, 300); };
  });
}
async function drawDupes(box) {
  let groups = [];
  try { groups = await api("users_dupes"); } catch (_) { return; }
  if (!Array.isArray(groups)) return;
  const two = groups.filter((g) => g.users.length === 2);
  box.innerHTML = two.map((g, i) => {
    const [a, b] = g.users, both = a.tg_id && b.tg_id;
    return `<div class="card"><b>Возможный дубль</b><p class="small muted">Один телефон: ${esc(uname(a))}${noTgChip(a)} и ${esc(uname(b))}${noTgChip(b)}</p>
      ${both ? `<p class="small muted">У обоих привязан Telegram — объединить нельзя.</p>` : `<button class="btn sm" data-dg="${i}">Объединить</button>`}</div>`;
  }).join("");
  box.querySelectorAll("[data-dg]").forEach((b) => b.onclick = () => {
    const [a, b2] = two[Number(b.dataset.dg)].users;
    // основным оставляем карточку, заведённую администратором: у неё имя и история записей
    const keep = !a.tg_id ? a : b2, drop = keep === a ? b2 : a;
    mergeConfirm(keep, drop, () => renderAdmin());
  });
}
async function teamAccess(box) {
  box.innerHTML = `<p class="small muted">Все, кто открывал бота, и карточки людей без Telegram. Роли «Резидент» и «Гость» выдаются сами, здесь — ручное управление доступами.</p>
    <button class="btn primary" id="addP">+ Человек без Telegram</button><div id="dup"></div>
    <input id="sq" placeholder="Поиск: имя, @username, телефон" value="${esc(S.sub.pq || "")}"><div id="ul"></div>`;
  q(box, "#addP").onclick = () => personSheet(null, () => renderAdmin());
  drawDupes(q(box, "#dup"));
  const draw = async () => {
    const list = await api("users_list", { q: val(box, "#sq") });
    const R = [["owner", "фаундер"], ["admin", "администратор"], ["teacher", "преподаватель"], ["student", "резидент"]];
    q(box, "#ul").innerHTML = list.map((u) => `<div class="card"><b>${esc(uname(u))}</b>${ulink(u)}${noTgChip(u)}<p class="small muted">${esc([u.phone, u.email].filter(Boolean).join(" · "))}</p>
      <div class="row wrap" style="margin-bottom:8px">${u.tg_id ? "" : `<button class="btn sm" data-lk="${u.id}">Ссылка для привязки</button>`}<button class="btn sm ghost" data-ed="${u.id}">Изменить</button><button class="btn sm ghost" data-mg="${u.id}">Объединить дубль</button></div>
      <div class="row wrap">${R.map(([r, l]) => `<label class="check" style="margin:0"><input type="checkbox" data-u="${u.id}" data-r="${r}" ${u.roles.includes(r) ? "checked" : ""}> ${l}</label>`).join("")}</div>
      <button class="btn sm" data-sv="${u.id}">Сохранить роли</button></div>`).join("") || empty("Никого");
    bindLinks(box);
    const byId = (id) => list.find((x) => x.id === id);
    box.querySelectorAll("[data-lk]").forEach((b) => b.onclick = async () => { const r = await run(() => api("user_link", { user_id: b.dataset.lk })); linkSheet(byId(b.dataset.lk), r.link); });
    box.querySelectorAll("[data-ed]").forEach((b) => b.onclick = () => personSheet(byId(b.dataset.ed), draw));
    box.querySelectorAll("[data-mg]").forEach((b) => b.onclick = () => mergeSheet(byId(b.dataset.mg), () => renderAdmin()));
    q(box, "#ul").querySelectorAll("[data-sv]").forEach((b) => b.onclick = async () => {
      const roles = [...box.querySelectorAll(`[data-u="${b.dataset.sv}"]`)].filter((c) => c.checked).map((c) => c.dataset.r);
      await run(() => api("user_roles_set", { user_id: b.dataset.sv, roles }), "Роли сохранены");
    });
  };
  let t; q(box, "#sq").oninput = () => { S.sub.pq = val(box, "#sq"); clearTimeout(t); t = setTimeout(draw, 300); };
  await draw();
}

// ---------- СЕРТИФИКАТЫ ----------
const CERT_MP = { cash: "нал", cashless: "безнал", online: "онлайн" };
const CERT_K = { trial: "Пробный", subscription: "Абонемент", amount: "Сумма" };
function certAdminCard(c) {
  return `<div class="card"><div class="row between"><b>${CERT_K[c.kind]} · ${money(c.value)}</b>${chip(c.status)}</div>
    ${c.code ? `<p><code>${esc(c.code)}</code>${c.expires_on ? ` · до ${fdate(c.expires_on)}` : ""}</p>` : ""}
    <p class="small muted">${c.recipient_name ? "Кому: " + esc(c.recipient_name) + (c.recipient_username ? " @" + esc(c.recipient_username) : "") + " · " : ""}Оформил: ${esc(uname(c.buyer))}${c.payment_method ? " · " + CERT_MP[c.payment_method] : ""}</p>
    ${c.redeemer ? `<p class="small">Получатель: ${esc(uname(c.redeemer))}${ulink(c.redeemer)}${c.redeemer.phone ? " · " + esc(c.redeemer.phone) : ""}</p>` : ""}
    ${c.preferred_at ? `<p>🕒 Выбрано время: <b>${fdt(c.preferred_at)}</b></p>${c.redeem_comment ? `<p class="small muted">${esc(c.redeem_comment)}</p>` : ""}` : ""}
    ${c.status === "pending" ? payActions(c.payment) : ""}
    <div class="row wrap">${c.code ? `<button class="btn sm" data-qr="${c.id}">QR и ссылка</button>` : ""}${c.receipt_path && c.status !== "pending" ? `<button class="btn sm ghost" data-rcpt="${c.id}">Чек</button>` : ""}${c.status === "active" && c.preferred_at && c.redeemer ? `<button class="btn sm primary" data-enr="${c.id}">Записать</button>` : ""}</div></div>`;
}
function certIssueUI(el, onDone) {
  let receipt = null, method = null;
  const p = S.settings.prices;
  el.innerHTML = `<label>Тип</label><select id="k"><option value="trial">Пробный урок · ${money(p.lesson * p.trial_pct / 100)}</option><option value="subscription">Абонемент · ${money(p.subscription)}</option><option value="amount">На сумму</option></select>
    <div id="sum" style="display:none"><label>Сумма, ₸</label><input id="v" type="number" value="20000"></div>
    <label>Кому (имя)</label><input id="r">
    <label>Telegram получателя (необязательно)</label><input id="u" placeholder="@nickname">
    <p class="small muted">Если указать @nickname — открыть и использовать сертификат сможет только этот аккаунт.</p>
    <label>Оплата</label><div class="seg"><button data-m="cash">Наличные</button><button data-m="cashless">Безнал</button></div>
    <div id="rc" style="display:none"><button class="btn" id="att">Прикрепить чек (фото или PDF)</button><p class="small muted" id="rcn"></p></div>
    <button class="btn primary" id="go">Выдать</button>`;
  q(el, "#k").onchange = () => q(el, "#sum").style.display = val(el, "#k") === "amount" ? "" : "none";
  el.querySelectorAll("[data-m]").forEach((b) => b.onclick = () => { method = b.dataset.m; el.querySelectorAll("[data-m]").forEach((x) => x.classList.toggle("on", x === b)); q(el, "#rc").style.display = method === "cashless" ? "" : "none"; });
  q(el, "#att").onclick = async () => { receipt = await pickFile(); if (receipt) q(el, "#rcn").textContent = "Чек прикреплён ✓"; };
  q(el, "#go").onclick = async () => {
    if (!method) return toast("Отметьте: наличные или безнал", true);
    if (method === "cashless" && !receipt) return toast("Прикрепите чек", true);
    const c = await run(() => api("certificate_issue", { kind: val(el, "#k"), value: val(el, "#v"), recipient_name: val(el, "#r"), recipient_username: val(el, "#u"), method, receipt: receipt && receipt.data, mime: receipt && receipt.mime }), "Сертификат выдан");
    onDone(c);
  };
}
async function aCerts(box, sid) {
  if (sid === "add") {
    box.innerHTML = `<h3>Выдать сертификат вручную</h3><div id="frm"></div>`;
    return certIssueUI(q(box, "#frm"), (c) => { certShareSheet(c); S.sub.gs.certs = "active"; renderAdmin(); });
  }
  const [list0, refunds, pays] = await Promise.all([api("certificates_list"), sid === "used" ? api("refunds_list", { all: true }) : [], sid === "active" ? api("payments_list", { purpose: "certificate", statuses: ["pending", "awaiting_receipt", "rejected"] }) : []]);
  const list = list0.map((c) => c.status === "pending" ? { ...c, payment: pays.find((p) => p.ref_id === c.id) || null } : c);
  const rows = list.filter((c) => (sid === "active" ? ["pending", "active"] : ["redeemed", "cancelled"]).includes(c.status));
  box.innerHTML = (sid === "active" ? `<button class="btn" id="goAdd">+ Добавить сертификат</button>` : "")
    + (rows.map(certAdminCard).join("") || empty(sid === "active" ? "Активных сертификатов нет." : "Использованных пока нет."))
    + (sid === "used" ? refundsBlock(refunds, REFUND_KINDS.certs) : "");
  const ga = q(box, "#goAdd"); if (ga) ga.onclick = () => adminGo("certs", "add");
  bindPayActions(box); bindRefunds(box);
  box.querySelectorAll("[data-qr]").forEach((b) => b.onclick = () => certShareSheet(list.find((x) => x.id === b.dataset.qr)));
  box.querySelectorAll("[data-rcpt]").forEach((b) => b.onclick = async () => { const r = await run(() => api("certificate_receipt_url", { id: b.dataset.rcpt })); if (r) openUrl(r.url); });
  box.querySelectorAll("[data-enr]").forEach((b) => b.onclick = () => {
    const c = list.find((x) => x.id === b.dataset.enr);
    const d = new Date(c.preferred_at);
    enrollSheet({ student: c.redeemer, kind: c.kind === "subscription" ? "subscription" : "trial", date: localDate(d), hour: Number(d.toLocaleString("en-GB", { timeZone: TZ, hour: "2-digit", hour12: false })), amount: 0 });
  });
}

// ---------- Приглашения по ссылке ----------
const INV_ST = { active: ["ждёт", "warn"], used: ["принято", "ok"], revoked: ["отозвано", ""], expired: ["истекло", ""] };
async function drawInvites(box) {
  const el = q(box, "#invl"); if (!el) return;
  let list = []; try { list = await api("invite_list"); } catch (_) { return; }
  if (!list.length) { el.innerHTML = ""; return; }
  el.innerHTML = `<h3 style="margin-top:14px">Приглашения по ссылке</h3>` + list.map((i) => `<div class="card"><div class="row between"><b>${i.role === "teacher" ? "Преподаватель" : "Администратор"}${i.note ? " · " + esc(i.note) : ""}</b><span class="chip ${INV_ST[i.status][1]}">${INV_ST[i.status][0]}</span></div>
    <p class="small muted">${i.used_by ? "Принял(а): " + esc(i.used_by) + " · " : ""}${i.status === "active" ? "до " + fdt(i.expires_at) : fdt(i.created_at)}</p>
    ${i.status === "active" ? `<button class="btn sm danger" data-ir="${i.id}">Отозвать</button>` : ""}</div>`).join("");
  el.querySelectorAll("[data-ir]").forEach((b) => b.onclick = async () => { await run(() => api("invite_revoke", { id: b.dataset.ir }), "Приглашение отозвано"); drawInvites(box); });
}
function inviteSheet(box, role) {
  sheet(`<h2>Пригласить по ссылке</h2><p class="small muted">Человеку не нужно заходить заранее: он откроет ссылку, войдёт (Telegram или почта) и получит доступ. Ссылка одноразовая, действует 7 дней.</p>
    <label>Роль</label><select id="rl"><option value="admin" ${role === "admin" ? "selected" : ""}>Администратор</option><option value="teacher" ${role === "teacher" ? "selected" : ""}>Преподаватель</option></select>
    <label>Кого приглашаете (для вас, необязательно)</label><input id="nt" placeholder="Например: Аки">
    <button class="btn primary" id="go">Создать ссылку</button><div id="res"></div>`, (el) => {
    q(el, "#go").onclick = async () => {
      const r = await run(() => api("invite_create", { role: val(el, "#rl"), note: val(el, "#nt") }));
      if (!r) return;
      q(el, "#go").style.display = "none";
      q(el, "#res").innerHTML = `<div class="card"><p class="small"><b>Ссылка видна только сейчас</b> — скопируйте и отправьте человеку. Потеряете — создайте новую, а эту отзовите.</p>
        ${r.tg_link ? `<label>Через Telegram (откроет бота)</label><input id="l1" readonly value="${esc(r.tg_link)}"><button class="btn sm" data-c="l1">Скопировать</button>` : ""}
        ${r.web_link ? `<label>В браузере (вход через Telegram или почту)</label><input id="l2" readonly value="${esc(r.web_link)}"><button class="btn sm" data-c="l2">Скопировать</button>` : ""}</div>`;
      q(el, "#res").querySelectorAll("[data-c]").forEach((b) => b.onclick = async () => { const inp = q(el, "#" + b.dataset.c); try { await navigator.clipboard.writeText(inp.value); toast("Ссылка скопирована"); } catch (_) { inp.select(); toast("Скопируйте вручную"); } });
      drawInvites(box);
    };
  });
}

// ---------- Журнал действий ----------
const LOG_KEYS = { method: "способ", status: "статус", date: "дата", start_hour: "час", hours: "ч", qty: "шт", reason: "причина", note: "заметка", kind: "тип", day_pair: "дни", key: "раздел", amount: "сумма" };
const logDetails = (d) => d ? Object.entries(d).filter(([k, v]) => LOG_KEYS[k] && v !== "" && v != null).map(([k, v]) => `${LOG_KEYS[k]}: ${esc(String(v))}`).join(" · ") : "";
async function teamLog(box) {
  const st = S.sub.log ||= { cat: "", q: "", from: "", to: "", rows: [], more: false, cats: [] };
  const today = localDate(), ago = (n) => localDate(new Date(Date.now() - n * 864e5));
  box.innerHTML = `<input id="lq" placeholder="Поиск по человеку: имя, @username, телефон" value="${esc(st.q)}">
    <div class="row wrap" style="gap:6px;margin:6px 0"><button class="btn sm ghost" data-r="t">Сегодня</button><button class="btn sm ghost" data-r="7">7 дней</button><button class="btn sm ghost" data-r="30">30 дней</button><button class="btn sm ghost" data-r="">Всё время</button></div>
    <div class="row" style="gap:8px"><div style="flex:1"><label class="small muted">С</label><input id="lf" type="date" value="${esc(st.from)}"></div><div style="flex:1"><label class="small muted">По</label><input id="lt" type="date" value="${esc(st.to)}"></div></div>
    <div class="seg sub" id="lc"></div><div id="ll"><p class="muted">Загрузка…</p></div><button class="btn" id="lx">⬇ Выгрузить в Excel (с этими фильтрами)</button>`;
  const params = () => ({ category: st.cat, q: st.q, from: st.from || undefined, to: st.to || undefined });
  const load = async (more) => {
    const r = await api("audit_list", { ...params(), before: more && st.rows.length ? st.rows[st.rows.length - 1].id : undefined, limit: 50 });
    st.rows = more ? st.rows.concat(r.rows) : r.rows; st.more = r.more; st.cats = r.cats; draw();
  };
  const draw = () => {
    q(box, "#lc").innerHTML = [["", "Все"], ...st.cats].map(([k, n]) => `<button data-c="${k}" class="${k === st.cat ? "on" : ""}">${esc(n)}</button>`).join("");
    q(box, "#lc").querySelectorAll("[data-c]").forEach((b) => b.onclick = () => { st.cat = b.dataset.c; load(false); });
    const nm = (u) => u ? esc(u.name) + (u.username ? ` <span class="muted">@${esc(u.username)}</span>` : "") : "";
    q(box, "#ll").innerHTML = (st.rows.map((x) => {
      const who = [x.actor && "кто: " + nm(x.actor), x.subject && (!x.actor || x.subject.id !== x.actor.id) && "кому: " + nm(x.subject)].filter(Boolean).join(" · ");
      const det = logDetails(x.details);
      return `<div class="card"><div class="row between"><b>${esc(x.label)}</b><span class="small muted">${fdt(x.at)}</span></div>
        <p class="small muted" style="margin:2px 0">${esc((st.cats.find((c) => c[0] === x.category) || [0, ""])[1])}${x.amount ? " · <b>" + money(x.amount) + "</b>" : ""}</p>
        ${who ? `<p class="small" style="margin:2px 0">${who}</p>` : ""}${det ? `<p class="small muted" style="margin:2px 0">${det}</p>` : ""}</div>`;
    }).join("") || empty("Записей нет.")) + (st.more ? `<button class="btn" id="lm">Показать ещё</button>` : "");
    const lm = q(box, "#lm"); if (lm) lm.onclick = () => load(true);
  };
  const setRange = (f, t) => { st.from = f; st.to = t; q(box, "#lf").value = f; q(box, "#lt").value = t; load(false); };
  box.querySelectorAll("[data-r]").forEach((b) => b.onclick = () => { const k = b.dataset.r; if (k === "") setRange("", ""); else if (k === "t") setRange(today, today); else setRange(ago(Number(k)), today); });
  q(box, "#lf").onchange = (e) => { st.from = e.target.value; load(false); };
  q(box, "#lt").onchange = (e) => { st.to = e.target.value; load(false); };
  q(box, "#lx").onclick = async () => {
    const r = await run(() => api("audit_export", { ...params(), send: inTg() })); if (!r) return;
    if (r.sent) return toast("Файл отправлен в чат с ботом");
    const url = URL.createObjectURL(new Blob([r.csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a"); a.href = url; a.download = r.filename; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000); toast(`Файл сохранён: ${r.count} записей`);
  };
  let tm; q(box, "#lq").oninput = (e) => { clearTimeout(tm); tm = setTimeout(() => { st.q = e.target.value; load(false); }, 350); };
  await load(false);
}

// Доставка уведомлений преподавателям: что дошло, что нет, кто не подтвердил важное
async function teamDelivery(box) {
  box.innerHTML = `<p class="muted">Загрузка…</p>`;
  const d = await api("notif_overview");
  const ST = { pending: ["отправляется", "warn"], sent: ["доставлено", ""], opened: ["открыто", "ok"], confirmed: ["подтверждено", "ok"], failed: ["не доставлено", "bad"] };
  box.innerHTML = `<div class="card"><p>Не подтверждено важных: <b>${d.unconfirmed}</b> · не доставлено: <b>${d.failed}</b></p>
    <p class="small muted">Важные (новый урок, перенос, отмена, предложение) преподаватель подтверждает кнопкой. Не доставлено в Telegram: три повтора (через 1, 5 и 30 минут), затем письмо на почту и сообщение владельцам. Неподтверждённое напоминаем через 3 часа, через 12 часов сообщаем владельцам. Информационные считаются прочитанными, когда человек открыл приложение.</p></div>
    ${d.rows.length ? d.rows.map((x) => `<div class="card"><div class="row between"><b>${esc(x.who)}</b><span><span class="chip">${x.kind === "important" ? "важное" : "инфо"}</span> <span class="chip ${ST[x.status][1]}">${ST[x.status][0]}</span></span></div>
      <p class="small">${esc(x.text)}</p><p class="small muted">${fdt(x.created_at)}${x.attempts > 1 ? ` · попыток: ${x.attempts}` : ""}${x.email_sent_at ? " · продублировано на почту" : ""}${x.last_error ? " · " + esc(x.last_error) : ""}</p></div>`).join("") : `<p class="muted">Пока нет уведомлений.</p>`}`;
}
