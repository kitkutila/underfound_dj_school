// Журнал действий и приглашения по ссылке.
// Журнал пишется централизованно из serve.ts после каждого успешного действия из карты AUDIT (ничего не ломает при ошибке записи).
import { auditWrite, db, fail, notifyUser, sha256Hex } from "./core.ts";

type C = { user: any; s: Record<string, any>; p: Record<string, any> };

/** Разделы журнала. owner: true — видит только фаундер */
export const AUDIT_CATS: Record<string, { name: string; owner?: boolean }> = {
  subs: { name: "Абонементы" },
  indiv: { name: "Частные уроки" },
  rent: { name: "Аренда школы" },
  reg: { name: "Регистрация резидентов" },
  shop: { name: "Мерч и товары" },
  staff: { name: "Сотрудники", owner: true },
  money: { name: "Оплаты и возвраты" },
  certs: { name: "Сертификаты" },
  cfg: { name: "Настройки и цены", owner: true },
};

type Ctx = { p: Record<string, any>; r: any; user: any };
type Rule = { cat: string | ((c: Ctx) => Promise<string> | string); label: string | ((c: Ctx) => string); only?: (c: Ctx) => boolean };

const kindCat = (k: string) => (k === "indiv" ? "indiv" : k === "rental" ? "rent" : "subs");
/** Раздел предложения менеджера определяется его типом */
async function proposalCat({ p, r }: Ctx): Promise<string> {
  const k = p.kind ?? r?.kind;
  if (k) return kindCat(k);
  const id = p.id ?? p.code;
  if (!id) return "subs";
  const f = /^[0-9a-f-]{36}$/i.test(String(id)) ? "id" : "code";
  const { data } = await db.from("proposals").select("kind").eq(f, f === "code" ? String(id).toUpperCase() : id).maybeSingle();
  return kindCat(data?.kind ?? "");
}

const AUDIT: Record<string, Rule> = {
  // Абонементы
  subscription_create: { cat: "subs", label: ({ p }) => (p.kind === "trial" ? "Записан на пробный урок" : "Создан абонемент") },
  sub_self_create: { cat: "subs", label: ({ p, r }) => (r?.subscription?.kind === "trial" || p.kind === "trial" ? "Самозапись: пробный урок" : "Самозапись: абонемент") },
  subscription_waitlist: { cat: "subs", label: "Лист ожидания на абонемент" },
  subscription_cancel: { cat: "subs", label: "Абонемент отменён" },
  transfer_do: { cat: "subs", label: "Урок перенесён" },
  lesson_cancel: { cat: "subs", label: "Урок отменён" },
  // Частные уроки
  weekend_lesson_create: { cat: "indiv", label: "Записан частный урок" },
  indiv_request: { cat: "indiv", label: "Заявка на частный урок" },
  indiv_request_cancel: { cat: "indiv", label: "Заявка на частный урок отменена" },
  indiv_offer_take: { cat: "indiv", label: "Преподаватель взял заявку на частный урок" },
  indiv_transfer_do: { cat: "indiv", label: "Частный урок перенесён" },
  // Аренда
  rental_create: { cat: "rent", label: "Забронирована аренда" },
  rental_cancel: { cat: "rent", label: "Аренда отменена" },
  rental_move: { cat: "rent", label: "Аренда перенесена" },
  rental_finish: { cat: "rent", label: "Аренда завершена" },
  rental_request_answer: { cat: "rent", label: "Ответ на запрос по аренде" },
  // Предложения менеджера
  proposal_create: { cat: proposalCat, label: "Создано предложение" },
  proposal_send: { cat: proposalCat, label: "Предложение отправлено" },
  proposal_cancel: { cat: proposalCat, label: "Предложение отменено" },
  proposal_accept: { cat: proposalCat, label: "Предложение принято, запись создана" },
  // Регистрация
  accept_offer: { cat: "reg", label: "Принята оферта" },
  lead_create: { cat: "reg", label: "Заявка с сайта" },
  user_card_create: { cat: "reg", label: "Заведена карточка человека без Telegram" },
  users_merge: { cat: "reg", label: "Объединены дубли" },
  user_link: { cat: "reg", label: "Привязан Telegram к карточке" },
  profile_tg_link: { cat: "reg", label: "Привязан Telegram в профиле" },
  profile_email_verify: { cat: "reg", label: "Подтверждена почта в профиле" },
  // Товары
  product_buy: { cat: "shop", label: ({ p }) => `Покупка товара${p.qty > 1 ? ` ×${p.qty}` : ""}` },
  merch_receive: { cat: "shop", label: ({ p }) => `Приход мерча: ${p.kind ?? ""} ${p.color ?? ""}`.trim() },
  merch_cost_set: { cat: "shop", label: "Введена себестоимость партии мерча" },
  merch_writeoff: { cat: "shop", label: ({ p }) => `Списан мерч: ${p.reason === "gift" ? "подарок" : p.reason === "self" ? "себе" : "другое"}` },
  merch_photo_set: { cat: "shop", label: "Загружено фото мерча" },
  merch_variant_adjust: { cat: "shop", label: "Поправлен остаток мерча" },
  product_upsert: { cat: "shop", label: ({ p }) => (p.id ? "Изменён товар" : "Добавлен товар") },
  // Сертификаты
  cert_buy: { cat: "certs", label: "Куплен сертификат" },
  certificate_issue: { cat: "certs", label: "Выдан сертификат" },
  certificate_cancel: { cat: "certs", label: "Сертификат отменён" },
  cert_redeem: { cat: "certs", label: "Сертификат использован" },
  // Сотрудники
  teacher_add: { cat: "staff", label: ({ r }) => (r?.status === "pending" ? "Преподаватель предложен на согласование" : "Добавлен преподаватель") },
  teacher_request_decide: { cat: "staff", label: ({ p }) => (p.approve ? "Преподаватель одобрен" : "Заявка на преподавателя отклонена") },
  teacher_upsert: { cat: "staff", label: "Изменены анкета или условия преподавателя" },
  // Оплаты и возвраты
  payment_upload: { cat: "money", label: "Загружен чек" },
  payment_review: { cat: "money", label: ({ p }) => (p.approve ? "Оплата подтверждена" : "Оплата отклонена") },
  payment_admin_replace: { cat: "money", label: "Чек заменён администратором" },
  payment_delete: { cat: "money", label: "Оплата удалена" },
  refund_mark_sent: { cat: "money", label: "Возврат отправлен" },
  refund_not_needed: { cat: "money", label: "Возврат не требуется" },
  refund_confirm: { cat: "money", label: "Возврат подтверждён" },
  expense_upsert: { cat: "money", label: ({ p }) => (p.id ? "Изменён расход" : "Добавлен расход") },
  expense_delete: { cat: "money", label: "Расход удалён" },
  expense_reimburse: { cat: "money", label: "Возвращены деньги за трату из личных" },
  advance_add: { cat: "money", label: "Аванс преподавателю" },
  advance_delete: { cat: "money", label: "Аванс удалён" },
  payout_do: { cat: "money", label: "Выплата преподавателю" },
  // Настройки
  settings_set: { cat: "cfg", label: ({ p }) => `Изменены настройки: ${p.key}` },
  setup_upsert: { cat: "cfg", label: "Изменён сетап" },
  rental_extra_upsert: { cat: "cfg", label: "Изменена доп. услуга аренды" },
  // Приглашения
  invite_create: { cat: "staff", label: ({ p }) => `Создано приглашение: ${p.role === "teacher" ? "преподаватель" : "администратор"}` },
  invite_revoke: { cat: "staff", label: "Приглашение отозвано" },
  invite_accept: { cat: "staff", label: ({ r }) => `Приглашение принято: ${r?.role === "teacher" ? "преподаватель" : "администратор"}` },
};

const SKIP_KEYS = /token|code|hash|pass|init|receipt|file|image|photo|data|^value$/i;
/** Из параметров в журнал попадают только короткие значения; секреты, файлы и содержимое настроек — нет */
function cleanParams(p: Record<string, any>) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(p ?? {})) {
    if (SKIP_KEYS.test(k)) continue;
    if (v == null || v === "") continue;
    if (typeof v === "number" || typeof v === "boolean") out[k] = v;
    else if (typeof v === "string" && v.length <= 120) out[k] = v;
    else if (Array.isArray(v) && v.length <= 8 && v.every((x) => typeof x === "string" || typeof x === "number")) out[k] = v;
  }
  return out;
}

const pick = (r: any, ...keys: string[]) => { for (const k of keys) { const x = r?.[k]; if (x && (x.id || typeof x === "string")) return x.id ?? x; } return null; };

/** Вызывается из serve.ts после успешного действия */
export async function auditAfter(action: string, user: any, p: Record<string, any>, r: any) {
  const rule = AUDIT[action];
  if (!rule) return;
  try {
    const c: Ctx = { p: p ?? {}, r, user };
    if (rule.only && !rule.only(c)) return;
    const cat = typeof rule.cat === "function" ? await rule.cat(c) : rule.cat;
    const label = typeof rule.label === "function" ? rule.label(c) : rule.label;
    const subject = action === "invite_accept" ? user?.id : p?.student_id ?? p?.user_id ?? p?.teacher_id ?? r?.subscription?.student_id ?? r?.lesson?.student_id ?? r?.rental?.renter_id ?? r?.payment?.user_id ?? null;
    const amount = r?.payment?.amount ?? r?.subscription?.amount ?? p?.amount ?? null;
    await auditWrite({
      category: cat, action, label, actor_id: user?.id ?? null, subject_id: subject ?? (cat === "staff" || cat === "cfg" ? null : user?.id ?? null),
      ref_id: pick(r, "subscription", "lesson", "rental", "payment", "order", "certificate", "proposal") ?? p?.id ?? null,
      amount: typeof amount === "number" ? amount : amount != null && amount !== "" && !isNaN(Number(amount)) ? Number(amount) : null,
      details: cleanParams(p),
    });
  } catch (e) { console.error("audit", (e as Error)?.message); }
}

// ===== Приглашения по ссылке =====
const b32 = "abcdefghijklmnopqrstuvwxyz234567";
const newCode = () => { const a = crypto.getRandomValues(new Uint8Array(24)); return [...a].map((x) => b32[x % 32]).join(""); };
const hashCode = async (c: string) => await sha256Hex(new TextEncoder().encode(c.trim().toLowerCase()));
const INVITE_DAYS = 7;
const isOwner = (u: any) => u.roles.includes("owner");
const isStaff = (u: any) => isOwner(u) || u.roles.includes("admin");
const uname = (u: any) => [u?.first_name, u?.last_name].filter(Boolean).join(" ") || (u?.username ? "@" + u.username : "Без имени");

export function makeAudit(H: { makeTeacher: (id: string, terms?: any) => Promise<unknown> }) {
  return {
    /** Журнал: фильтр по разделу и имени/нику человека, листание по id */
    async audit_list({ user, p }: C) {
      if (!isStaff(user)) fail("Нет доступа", 403);
      const allowed = Object.entries(AUDIT_CATS).filter(([, c]) => !c.owner || isOwner(user)).map(([k]) => k);
      const cat = p.category && allowed.includes(p.category) ? [p.category] : allowed;
      const limit = Math.max(1, Math.min(100, Number(p.limit) || 50));
      let q = db.from("audit_log").select("*").in("category", cat).order("id", { ascending: false }).limit(limit + 1);
      if (p.before) q = q.lt("id", Number(p.before));
      if (p.q) {
        const t = String(p.q).trim().replace(/^@/, "").slice(0, 60).replace(/[%,()]/g, "");
        if (t) {
          const { data: us } = await db.from("users").select("id").or(`first_name.ilike.%${t}%,last_name.ilike.%${t}%,username.ilike.%${t}%,phone.ilike.%${t}%`).limit(40);
          const ids = (us ?? []).map((x: any) => x.id);
          if (!ids.length) return { rows: [], more: false, cats: allowed.map((k) => [k, AUDIT_CATS[k].name]) };
          q = q.or(`actor_id.in.(${ids.join(",")}),subject_id.in.(${ids.join(",")})`);
        }
      }
      const { data } = await q;
      const rows = (data ?? []).slice(0, limit);
      const ids = [...new Set(rows.flatMap((x: any) => [x.actor_id, x.subject_id]).filter(Boolean))];
      const { data: us } = ids.length ? await db.from("users").select("id,first_name,last_name,username").in("id", ids) : { data: [] };
      const nm = new Map((us ?? []).map((u: any) => [u.id, { name: uname(u), username: u.username }]));
      return {
        rows: rows.map((x: any) => ({ id: x.id, at: x.at, category: x.category, label: x.label, action: x.action, amount: x.amount, ref_id: x.ref_id, details: x.details, actor: x.actor_id ? { id: x.actor_id, ...(nm.get(x.actor_id) ?? { name: "—" }) } : null, subject: x.subject_id ? { id: x.subject_id, ...(nm.get(x.subject_id) ?? { name: "—" }) } : null })),
        more: (data ?? []).length > limit,
        cats: allowed.map((k) => [k, AUDIT_CATS[k].name]),
      };
    },

    /** Создать приглашение: ссылку увидит только создатель, в базе лежит хеш */
    async invite_create({ user, s, p }: C) {
      if (!isStaff(user)) fail("Нет доступа", 403);
      const role = p.role === "teacher" ? "teacher" : "admin";
      const note = String(p.note ?? "").trim().slice(0, 80) || null;
      const code = newCode();
      const { error } = await db.from("invites").insert({ token_hash: await hashCode(code), role, note, created_by: user.id, expires_at: new Date(Date.now() + INVITE_DAYS * 86400_000).toISOString() });
      if (error) fail("Не удалось создать приглашение");
      // приглашение администратора видит фаундер: ему приходит уведомление
      if (!isOwner(user)) {
        const { data: owners } = await db.from("users").select("id").contains("roles", ["owner"]);
        for (const o of owners ?? []) await notifyUser(o.id, `🔗 ${uname(user)} создал(а) приглашение: <b>${role === "teacher" ? "преподаватель" : "администратор"}</b>${note ? " (" + note.replace(/[<>&]/g, "") + ")" : ""}. Отозвать можно в «Команда → Администраторы».`, false);
      }
      const app: string | undefined = s.internal?.app_url, bot: string | undefined = s.internal?.bot_username;
      return {
        code, role, days: INVITE_DAYS,
        tg_link: bot ? `https://t.me/${bot}?start=inv_${code}` : null,
        web_link: app ? `${app}${app.includes("?") ? "&" : "?"}inv=${code}` : null,
      };
    },
    async invite_list({ user }: C) {
      if (!isStaff(user)) fail("Нет доступа", 403);
      // фаундер видит все приглашения, администратор — только свои
      let q = db.from("invites").select("id,role,note,created_at,expires_at,used_at,revoked_at,used_by,created_by").order("created_at", { ascending: false }).limit(30);
      if (!isOwner(user)) q = q.eq("created_by", user.id);
      const { data } = await q;
      const ids = (data ?? []).map((x: any) => x.used_by).filter(Boolean);
      const { data: us } = ids.length ? await db.from("users").select("id,first_name,last_name,username").in("id", ids) : { data: [] };
      const nm = new Map((us ?? []).map((u: any) => [u.id, uname(u)]));
      const now = Date.now();
      return (data ?? []).map((x: any) => ({
        id: x.id, role: x.role, note: x.note, created_at: x.created_at, expires_at: x.expires_at, used_at: x.used_at, used_by: x.used_by ? nm.get(x.used_by) ?? "—" : null,
        status: x.used_at ? "used" : x.revoked_at ? "revoked" : new Date(x.expires_at).getTime() < now ? "expired" : "active",
      }));
    },
    async invite_revoke({ user, p }: C) {
      if (!isStaff(user)) fail("Нет доступа", 403);
      let q = db.from("invites").update({ revoked_at: new Date().toISOString() }).eq("id", p.id).is("used_at", null);
      if (!isOwner(user)) q = q.eq("created_by", user.id);
      await q;
      return { ok: true };
    },
    /** Принять приглашение: открыть ссылку может любой вошедший человек, право действует один раз */
    async invite_accept({ user, p }: C) {
      const code = String(p.code ?? "").trim().toLowerCase();
      if (!/^[a-z2-7]{24}$/.test(code)) fail("Ссылка-приглашение недействительна");
      const { data: inv } = await db.from("invites").select("*").eq("token_hash", await hashCode(code)).maybeSingle();
      if (!inv || inv.revoked_at) fail("Приглашение недействительно или отозвано");
      if (inv.used_at) { if (inv.used_by === user.id) return { role: inv.role, already: true }; fail("Приглашение уже использовано"); }
      if (new Date(inv.expires_at).getTime() < Date.now()) fail("Срок приглашения истёк — попросите новую ссылку");
      // одноразовость: помечаем использованным условием «ещё не использовано»
      const { data: claimed } = await db.from("invites").update({ used_by: user.id, used_at: new Date().toISOString() }).eq("id", inv.id).is("used_at", null).select("id").maybeSingle();
      if (!claimed) fail("Приглашение уже использовано");
      const roles: string[] = [...new Set([...(user.roles ?? []), inv.role])];
      await db.from("users").update({ roles }).eq("id", user.id);
      if (inv.role === "teacher") await H.makeTeacher(user.id);
      const who = `${uname(user)}${user.username ? " @" + user.username : ""}`, rn = inv.role === "teacher" ? "преподаватель" : "администратор";
      if (inv.created_by) await notifyUser(inv.created_by, `✅ ${who} принял(а) приглашение: ${rn}`, false);
      // фаундер узнаёт о каждом новом сотруднике, даже если приглашал администратор
      const { data: owners } = await db.from("users").select("id").contains("roles", ["owner"]);
      for (const o of owners ?? []) if (o.id !== inv.created_by) await notifyUser(o.id, `✅ ${who} получил(а) роль «${rn}» по приглашению`, false);
      return { role: inv.role };
    },
  };
}
