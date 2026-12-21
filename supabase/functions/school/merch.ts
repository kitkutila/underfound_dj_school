// UNDERFOUND: мерч с цветами и размерами — приходы партиями, остатки, себестоимость (калькулятор) и расход.
import { db, esc, fail, local, notifyUser } from "./core.ts";

type U = { id: string; roles: string[] } & Record<string, any>;
type Ctx = { user: U; s: Record<string, any>; p: Record<string, any> };
const has = (u: U, ...r: string[]) => r.some((x) => u.roles.includes(x));
const need = (u: U, ...r: string[]) => { if (!has(u, ...r)) fail("Нет доступа", 403); };
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const uname = (u: any) => [u?.first_name, u?.last_name].filter(Boolean).join(" ") || (u?.username ? "@" + u.username : "—");
const money = (n: number) => `${Math.round(n).toLocaleString("ru-RU")} ₸`;
const clean = (v: unknown, n = 40) => String(v ?? "").trim().replace(/\s+/g, " ").slice(0, n);
const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const nonNeg = (v: unknown, what: string) => { const x = Math.round(Number(v ?? 0)); if (isNaN(x) || x < 0 || x > 100_000_000) fail(`Проверьте число: ${what}`); return x; };
export const SIZES = ["XS", "S", "M", "L", "XL", "XXL"];
const sizeKey = (s: string) => { const i = SIZES.indexOf(s.toUpperCase()); return i < 0 ? 100 : i; };
export const prodTitle = (kind: string, model: string) => model ? `${kind} «${model}»` : kind;

/** Остаток товара на витрине = сумма остатков по размерам (ноль — товар скрыт) */
export async function recomputeStock(productId: string) {
  const { data } = await db.from("merch_variants").select("qty").eq("product_id", productId);
  await db.from("products").update({ stock: sum((data ?? []).map((x: any) => x.qty)) }).eq("id", productId);
}
/** Фото по цветам: { товар: { цвет: временная ссылка } } */
export async function merchPhotos(productIds: string[]): Promise<Record<string, Record<string, string>>> {
  const out: Record<string, Record<string, string>> = {};
  if (!productIds.length) return out;
  const { data } = await db.from("merch_photos").select("product_id,color,path").in("product_id", productIds);
  for (const x of data ?? []) {
    const { data: s } = await db.storage.from("school-files").createSignedUrl(x.path, 3600);
    if (s?.signedUrl) (out[x.product_id] ||= {})[x.color] = s.signedUrl;
  }
  return out;
}
/** Сохраняет путь к загруженному фото цвета (файл кладёт index.ts) */
export async function merchPhotoSave(productId: string, color: string, path: string, by: string) {
  const { data: pr } = await db.from("products").select("id").eq("id", productId).eq("has_variants", true).maybeSingle();
  if (!pr) fail("Товар не найден", 404);
  const { data: vs } = await db.from("merch_variants").select("color").eq("product_id", productId);
  const col = (vs ?? []).find((v: any) => eq(v.color, color))?.color ?? clean(color);
  await db.from("merch_photos").upsert({ product_id: productId, color: col, path, created_by: by }, { onConflict: "product_id,color" });
  return col;
}
async function owners(): Promise<string[]> {
  const { data } = await db.from("users").select("id").contains("roles", ["owner"]);
  return (data ?? []).map((x: any) => x.id);
}

export const merchActions: Record<string, (c: Ctx) => Promise<unknown>> = {
  /** Что уже есть: из этих значений выбирают при приходе, новое можно ввести руками */
  async merch_options({ user }) {
    need(user, "admin", "owner");
    const { data: prods } = await db.from("products").select("id,kind,model,price,active").eq("has_variants", true);
    const { data: vs } = await db.from("merch_variants").select("color,size");
    const uniq = (xs: string[]) => [...new Map(xs.filter(Boolean).map((x) => [x.toLowerCase(), x])).values()].sort((a, b) => a.localeCompare(b));
    const sizes = [...new Set([...SIZES, ...(vs ?? []).map((x: any) => x.size)])].sort((a, b) => sizeKey(a) - sizeKey(b) || a.localeCompare(b));
    return {
      kinds: uniq((prods ?? []).map((x: any) => x.kind)),
      models: (prods ?? []).map((x: any) => ({ id: x.id, kind: x.kind, model: x.model, price: has(user, "owner") ? x.price : undefined })),
      colors: uniq((vs ?? []).map((x: any) => x.color)),
      sizes,
    };
  },

  /** Приход: админ записывает, что поступило (тип, модель, цвет, размеры и количество) */
  async merch_receive({ user, p }) {
    need(user, "admin", "owner");
    const kind = clean(p.kind), model = clean(p.model), color = clean(p.color);
    if (!kind) fail("Укажите тип: футболка, худи…");
    if (!model) fail("Укажите модель или принт");
    if (!color) fail("Укажите цвет");
    const items = (Array.isArray(p.items) ? p.items : []).map((x: any) => ({ size: clean(x.size, 12).toUpperCase(), qty: Math.round(Number(x.qty)) })).filter((x: any) => x.size && x.qty > 0);
    if (!items.length) fail("Укажите количество хотя бы для одного размера");
    if (items.some((x: any) => x.qty > 10000)) fail("Слишком большое количество");
    if (new Set(items.map((x: any) => x.size)).size !== items.length) fail("Размер указан дважды");
    // товар (тип + модель) — находим или создаём; цена продажи одна на модель, назначает фаундер
    const { data: prods } = await db.from("products").select("*").eq("has_variants", true);
    let pr = (prods ?? []).find((x: any) => eq(x.kind ?? "", kind) && eq(x.model ?? "", model));
    let created = false;
    if (!pr) {
      const price = has(user, "owner") && p.price !== undefined && p.price !== "" ? nonNeg(p.price, "цена продажи") : 0;
      const { data: ins, error } = await db.from("products").insert({ category: "merch", title: prodTitle(kind, model), kind, model, has_variants: true, price, active: price > 0, stock: 0 }).select("*").single();
      if (error) throw error; pr = ins; created = true;
    }
    const { data: batch, error: be } = await db.from("merch_batches").insert({ product_id: pr.id, color, note: p.note ? clean(p.note, 300) : null, created_by: user.id }).select("id").single();
    if (be) throw be;
    await db.from("merch_batch_items").insert(items.map((x: any) => ({ batch_id: batch!.id, size: x.size, qty: x.qty })));
    const { data: vs } = await db.from("merch_variants").select("id,color,size,qty").eq("product_id", pr.id);
    for (const it of items) {
      const v = (vs ?? []).find((x: any) => eq(x.color, color) && x.size === it.size);
      if (v) await db.from("merch_variants").update({ qty: v.qty + it.qty }).eq("id", v.id);
      else await db.from("merch_variants").insert({ product_id: pr.id, color: (vs ?? []).find((x: any) => eq(x.color, color))?.color ?? color, size: it.size, qty: it.qty });
    }
    await recomputeStock(pr.id);
    {
      const line = items.map((x: any) => `${x.size}×${x.qty}`).join(", ");
      for (const o of await owners()) if (o !== user.id) await notifyUser(o, `📦 Приход мерча: <b>${esc(pr.title)}</b>, ${esc(color)}: ${line}.\nВнёс(ла): ${esc(uname(user))}. Нужна себестоимость — «Склад → Мерч → Приходы».${created && !(pr.price > 0) ? "\nНовая модель: назначьте цену продажи, пока она скрыта с витрины." : ""}`);
    }
    return { ok: true, batch_id: batch!.id, product_id: pr.id, new_model: created };
  },

  /** Склад мерча: остатки по цветам и размерам; себестоимость штуки видна только фаундеру */
  async merch_stock({ user }) {
    need(user, "admin", "owner");
    const owner = has(user, "owner");
    const { data: prods } = await db.from("products").select("*").eq("has_variants", true).order("created_at", { ascending: false });
    const { data: vs } = await db.from("merch_variants").select("*");
    const photos = await merchPhotos((prods ?? []).map((x: any) => x.id));
    return (prods ?? []).map((x: any) => ({
      photos: photos[x.id] ?? {}, id: x.id, title: x.title, kind: x.kind, model: x.model, price: x.price, active: x.active, description: x.description, image_url: x.image_url,
      stock: sum((vs ?? []).filter((v: any) => v.product_id === x.id).map((v: any) => v.qty)),
      variants: (vs ?? []).filter((v: any) => v.product_id === x.id).sort((a: any, b: any) => a.color.localeCompare(b.color) || sizeKey(a.size) - sizeKey(b.size))
        .map((v: any) => ({ id: v.id, color: v.color, size: v.size, qty: v.qty, cost: owner ? v.cost : undefined })),
    }));
  },

  /** Ручная правка остатка (пересчёт на складе) */
  async merch_variant_adjust({ user, p }) {
    need(user, "admin", "owner");
    const qty = Math.round(Number(p.qty));
    if (!(qty >= 0) || qty > 100000) fail("Укажите количество");
    const { data: v } = await db.from("merch_variants").select("id,product_id").eq("id", p.id).maybeSingle();
    if (!v) fail("Позиция не найдена", 404);
    await db.from("merch_variants").update({ qty }).eq("id", v!.id);
    await recomputeStock(v!.product_id);
    return { ok: true };
  },


  /** Инвентаризация: список позиций для пересчёта (ожидаемые остатки не показываем, чтобы считали честно) */
  async merch_inventory_start({ user }: Ctx) {
    need(user, "admin", "owner");
    const { data: vs } = await db.from("merch_variants").select("id,product_id,color,size,qty").order("color").order("size");
    const pids = [...new Set((vs ?? []).map((v: any) => v.product_id))];
    const { data: ps } = pids.length ? await db.from("products").select("id,title").in("id", pids) : { data: [] };
    const title = new Map((ps ?? []).map((x: any) => [x.id, x.title]));
    const rank = (z: string) => { const i = SIZES.indexOf(z); return i < 0 ? 99 : i; };
    return (vs ?? []).map((v: any) => ({ id: v.id, title: title.get(v.product_id) ?? "—", color: v.color, size: v.size }))
      .sort((a: any, b: any) => a.title.localeCompare(b.title) || a.color.localeCompare(b.color) || rank(a.size) - rank(b.size));
  },
  /** Сохранить инвентаризацию: фактические остатки становятся актуальным складом, расхождения записываются */
  async merch_inventory_save({ user, p }: Ctx) {
    need(user, "admin", "owner");
    const items: any[] = Array.isArray(p.items) ? p.items.slice(0, 500) : [];
    if (!items.length) fail("Внесите остатки");
    const ids = items.map((x) => String(x.variant_id ?? ""));
    const { data: vs } = await db.from("merch_variants").select("*").in("id", ids);
    const byId = new Map((vs ?? []).map((v: any) => [v.id, v]));
    const pids = [...new Set((vs ?? []).map((v: any) => v.product_id))];
    const { data: ps } = pids.length ? await db.from("products").select("id,title").in("id", pids) : { data: [] };
    const title = new Map((ps ?? []).map((x: any) => [x.id, x.title]));
    const rows: any[] = [];
    for (const it of items) {
      const v: any = byId.get(String(it.variant_id)); if (!v) continue;
      if (it.counted === "" || it.counted == null) continue; // позицию не считали
      const counted = Math.round(Number(it.counted));
      if (!(counted >= 0) || counted > 100000) fail("Остаток указан неверно");
      rows.push({ v, counted, expected: v.qty });
    }
    if (!rows.length) fail("Внесите остатки хотя бы по одной позиции");
    const shortage = sum(rows.map((r) => Math.max(0, r.expected - r.counted)));
    const surplus = sum(rows.map((r) => Math.max(0, r.counted - r.expected)));
    const shortCost = sum(rows.map((r) => Math.max(0, r.expected - r.counted) * (r.v.cost ?? 0)));
    const { data: inv, error } = await db.from("merch_inventories").insert({ created_by: user.id, note: clean(p.note, 300) || null, shortage_units: shortage, surplus_units: surplus, shortage_cost: shortCost }).select("*").single();
    if (error || !inv) fail("Не удалось сохранить инвентаризацию");
    await db.from("merch_inventory_items").insert(rows.map((r) => ({ inventory_id: inv!.id, variant_id: r.v.id, product_id: r.v.product_id, title: title.get(r.v.product_id) ?? "—", color: r.v.color, size: r.v.size, expected: r.expected, counted: r.counted, unit_cost: r.v.cost ?? null })));
    for (const r of rows) if (r.counted !== r.expected) await db.from("merch_variants").update({ qty: r.counted }).eq("id", r.v.id);
    for (const pid of new Set(rows.map((r) => r.v.product_id))) await recomputeStock(pid as string);
    if (shortage || surplus) {
      const { data: owners } = await db.from("users").select("id").contains("roles", ["owner"]);
      for (const o of owners ?? []) if (o.id !== user.id) await notifyUser(o.id, `📋 Инвентаризация мерча (${esc(uname(user))}): ${shortage ? `недостача ${shortage} шт.` : ""}${shortage && surplus ? ", " : ""}${surplus ? `излишек ${surplus} шт.` : ""}`);
    }
    return { ok: true, id: inv!.id, shortage_units: shortage, surplus_units: surplus, shortage_cost: shortCost, diffs: rows.filter((r) => r.counted !== r.expected).map((r) => ({ title: title.get(r.v.product_id), color: r.v.color, size: r.v.size, expected: r.expected, counted: r.counted })) };
  },
  async merch_inventory_list({ user }: Ctx) {
    need(user, "admin", "owner");
    const { data: invs } = await db.from("merch_inventories").select("*").order("created_at", { ascending: false }).limit(20);
    const ids = (invs ?? []).map((x: any) => x.id);
    const { data: items } = ids.length ? await db.from("merch_inventory_items").select("*").in("inventory_id", ids) : { data: [] };
    const uids = [...new Set((invs ?? []).map((x: any) => x.created_by).filter(Boolean))];
    const { data: us } = uids.length ? await db.from("users").select("id,first_name,last_name,username").in("id", uids) : { data: [] };
    const nm = new Map((us ?? []).map((u: any) => [u.id, uname(u)]));
    const F = has(user, "owner");
    return (invs ?? []).map((x: any) => ({
      id: x.id, at: x.created_at, author: nm.get(x.created_by) ?? "—", note: x.note, shortage_units: x.shortage_units, surplus_units: x.surplus_units, shortage_cost: F ? x.shortage_cost : null,
      counted: (items ?? []).filter((i: any) => i.inventory_id === x.id).length,
      diffs: (items ?? []).filter((i: any) => i.inventory_id === x.id && i.counted !== i.expected).map((i: any) => ({ title: i.title, color: i.color, size: i.size, expected: i.expected, counted: i.counted })),
    }));
  },

  /** Списание (фаундер): подарок, себе или другое; для подарка обязательно «кому» в комментарии */
  async merch_writeoff({ user, p }) {
    need(user, "owner");
    const qty = Math.round(Number(p.qty));
    if (!(qty > 0) || qty > 10000) fail("Укажите количество");
    const reason = ["gift", "self", "other"].includes(p.reason) ? p.reason : fail("Выберите причину");
    const comment = clean(p.comment, 300);
    if (reason === "gift" && !comment) fail("Укажите, кому дарим");
    if (reason === "other" && !comment) fail("Укажите причину в комментарии");
    const { data: v } = await db.from("merch_variants").select("*").eq("id", p.variant_id ?? "").maybeSingle();
    if (!v) fail("Позиция не найдена", 404);
    if (v!.qty < qty) fail(`На складе только ${v!.qty} шт.`);
    await db.from("merch_variants").update({ qty: v!.qty - qty }).eq("id", v!.id);
    await db.from("merch_writeoffs").insert({ variant_id: v!.id, product_id: v!.product_id, color: v!.color, size: v!.size, qty, reason, comment: comment || null, unit_cost: v!.cost ?? null, created_by: user.id });
    await recomputeStock(v!.product_id);
    return { ok: true, left: v!.qty - qty };
  },
  async merch_writeoffs_list({ user }) {
    need(user, "owner");
    const { data } = await db.from("merch_writeoffs").select("*").order("created_at", { ascending: false }).limit(100);
    const pids = [...new Set((data ?? []).map((x: any) => x.product_id))];
    const { data: prods } = pids.length ? await db.from("products").select("id,title").in("id", pids) : { data: [] };
    return (data ?? []).map((x: any) => ({ id: x.id, title: (prods ?? []).find((y: any) => y.id === x.product_id)?.title ?? "—", color: x.color, size: x.size, qty: x.qty, reason: x.reason, comment: x.comment, cost: x.unit_cost != null ? x.unit_cost * x.qty : null, created_at: x.created_at }));
  },

  /** История приходов */
  async merch_batches_list({ user, p }) {
    need(user, "admin", "owner");
    const owner = has(user, "owner");
    const { data: bs } = await db.from("merch_batches").select("*").order("created_at", { ascending: false }).limit(Math.min(100, Number(p.limit) || 60));
    const ids = (bs ?? []).map((b: any) => b.id);
    const { data: its } = ids.length ? await db.from("merch_batch_items").select("*").in("batch_id", ids) : { data: [] };
    const pids = [...new Set((bs ?? []).map((b: any) => b.product_id))];
    const { data: prods } = pids.length ? await db.from("products").select("id,title").in("id", pids) : { data: [] };
    const uids = [...new Set((bs ?? []).map((b: any) => b.created_by).filter(Boolean))] as string[];
    const { data: us } = uids.length ? await db.from("users").select("id,first_name,last_name,username").in("id", uids) : { data: [] };
    return (bs ?? []).map((b: any) => {
      const items = (its ?? []).filter((i: any) => i.batch_id === b.id).sort((x: any, y: any) => sizeKey(x.size) - sizeKey(y.size));
      const qty = sum(items.map((i: any) => i.qty));
      return {
        id: b.id, product_id: b.product_id, title: (prods ?? []).find((x: any) => x.id === b.product_id)?.title ?? "—", color: b.color, note: b.note, created_at: b.created_at,
        author: uname((us ?? []).find((u: any) => u.id === b.created_by)), qty, has_cost: b.cost_total != null,
        items: items.map((i: any) => ({ size: i.size, qty: i.qty, blank: owner ? i.blank_cost : undefined, print: owner ? i.print_cost : undefined, extra: owner ? i.extra_cost : undefined })),
        cost_total: owner ? b.cost_total : undefined, cost_mode: owner ? b.cost_mode : undefined, unit: owner && b.cost_total != null && qty ? Math.round(b.cost_total / qty) : undefined,
      };
    });
  },

  /** Себестоимость партии (фаундер): общая сумма на всех, одна цена на размер или по каждому размеру. Сумма сама попадает в расходы «Изготовление мерча». */
  async merch_cost_set({ user, p }) {
    need(user, "owner");
    const { data: b } = await db.from("merch_batches").select("*").eq("id", p.batch_id).maybeSingle();
    if (!b) fail("Партия не найдена", 404);
    const { data: its } = await db.from("merch_batch_items").select("*").eq("batch_id", b!.id);
    const n = sum((its ?? []).map((i: any) => i.qty));
    const mode = ["same", "lump", "sizes"].includes(p.mode) ? p.mode : "sizes";
    const extra = nonNeg(p.extra_total, "доставка и прочее");
    const per = new Map<string, { blank: number; print: number }>();
    let total = extra;
    if (mode === "lump") {
      const bt = nonNeg(p.blank_total, "сумма за изделия"), pt = nonNeg(p.print_total, "сумма за печать");
      for (const i of its ?? []) per.set(i.size, { blank: Math.round(bt / n), print: Math.round(pt / n) });
      total += bt + pt;
    } else if (mode === "same") {
      const bc = nonNeg(p.blank, "изделие за штуку"), pc = nonNeg(p.print, "печать за штуку");
      for (const i of its ?? []) per.set(i.size, { blank: bc, print: pc });
      total += n * (bc + pc);
    } else {
      const rows = Array.isArray(p.items) ? p.items : [];
      for (const i of its ?? []) {
        const r = rows.find((x: any) => String(x.size).toUpperCase() === i.size) ?? {};
        const bc = nonNeg(r.blank, `изделие ${i.size}`), pc = nonNeg(r.print, `печать ${i.size}`);
        per.set(i.size, { blank: bc, print: pc });
        total += i.qty * (bc + pc);
      }
    }
    if (!(total > 0)) fail("Укажите стоимость");
    const extraPer = n ? Math.round(extra / n) : 0;
    for (const i of its ?? []) {
      const c = per.get(i.size)!;
      await db.from("merch_batch_items").update({ blank_cost: c.blank, print_cost: c.print, extra_cost: extraPer }).eq("id", i.id);
    }
    await db.from("merch_batches").update({ cost_total: total, cost_mode: mode, cost_set_by: user.id, cost_set_at: new Date().toISOString() }).eq("id", b!.id);
    // себестоимость штуки в остатках (по последней партии этого цвета и размера)
    const { data: vs } = await db.from("merch_variants").select("id,color,size").eq("product_id", b!.product_id);
    for (const i of its ?? []) {
      const v = (vs ?? []).find((x: any) => eq(x.color, b!.color) && x.size === i.size);
      const c = per.get(i.size)!;
      if (v) await db.from("merch_variants").update({ cost: c.blank + c.print + extraPer }).eq("id", v.id);
    }
    // расход «Изготовление мерча» на дату прихода
    const { data: pr } = await db.from("products").select("title").eq("id", b!.product_id).maybeSingle();
    const row = { category: "merch", amount: total, spent_on: local(new Date(b!.created_at)).date, title: `Партия: ${pr?.title ?? "мерч"}, ${b!.color} (${n} шт)`, note: "Из себестоимости партии" };
    const { data: ex } = await db.from("expenses").select("id").eq("batch_id", b!.id).maybeSingle();
    if (ex) await db.from("expenses").update(row).eq("id", ex.id);
    else await db.from("expenses").insert({ ...row, created_by: user.id, batch_id: b!.id });
    return { ok: true, total, unit: n ? Math.round(total / n) : 0, amount: total };
  },
};
