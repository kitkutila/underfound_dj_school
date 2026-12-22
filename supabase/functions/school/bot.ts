// Telegram-бот UNDERFOUND: /start, кнопка приложения, первичная настройка вебхука
import { BOT_TOKEN, cors, db, dropSettingsCache, esc, fmtDateTime, getSettings, json, notifyStaff, sha256Hex, tgApi, upsertTgUser } from "./core.ts";
import { ackNotif } from "./notif.ts";
import { auditAfter } from "./audit.ts";

async function webhookSecret() {
  return (await sha256Hex(new TextEncoder().encode("uf-webhook:" + BOT_TOKEN))).slice(0, 48);
}

export async function handleBot(req: Request, actions: Record<string, any> = {}): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (!BOT_TOKEN) return json({ ok: false, error: "TELEGRAM_BOT_TOKEN не задан в секретах Supabase" }, 503);
  const url = new URL(req.url);
  const s = await getSettings();
  const appUrl: string | undefined = s.internal?.app_url;

  // Один раз открыть в браузере: .../functions/v1/school/bot?setup=1
  if (req.method === "GET" && url.searchParams.get("setup")) {
    const hookUrl = `${Deno.env.get("SUPABASE_URL")}/functions/v1/school/bot`;
    const r1 = await tgApi("setWebhook", { url: hookUrl, secret_token: await webhookSecret(), allowed_updates: ["message", "callback_query"] });
    const r2 = appUrl ? await tgApi("setChatMenuButton", { menu_button: { type: "web_app", text: "UNDERFOUND", web_app: { url: appUrl } } }) : null;
    const r3 = await tgApi("setMyCommands", { commands: [{ command: "start", description: "Открыть школу UNDERFOUND" }, { command: "menu", description: "Меню: мои дела" }] });
    const me = await tgApi("getMe", {});
    if (me?.result?.username) await db.from("settings").update({ value: { ...(s.internal ?? {}), bot_username: me.result.username } }).eq("key", "internal"); dropSettingsCache();
    return json({ webhook: r1, menu: r2, commands: r3, bot: me?.result?.username });
  }

  if (req.headers.get("x-telegram-bot-api-secret-token") !== await webhookSecret()) return new Response("forbidden", { status: 403 });
  const update = await req.json().catch(() => ({}));
  if (update.callback_query) { try { await handleCallback(update.callback_query, actions, appUrl); } catch (e) { console.error("callback", e); } return json({ ok: true }); }
  const msg = update.message;
  if (!msg?.from) return json({ ok: true });
  const name = s.school?.name ?? "UNDERFOUND";
  // Личная ссылка привязки: t.me/<bot>?start=link_CODE. Проверяем до создания пользователя, чтобы не появился дубль.
  const lm = /^\/start\s+link_([A-Za-z0-9]+)/.exec(msg.text ?? "");
  if (lm) {
    const { data: r } = await db.rpc("relink_telegram", {
      p_code: lm[1], p_tg: msg.from.id, p_username: msg.from.username ?? null,
      p_first: msg.from.first_name ?? null, p_last: msg.from.last_name ?? null,
    });
    const st = r?.status;
    if (st !== "linked" && st !== "changed" && st !== "already") await upsertTgUser(msg.from);
    const lt = st === "changed"
      ? `✅ Готово! Профиль в <b>${name}</b> теперь привязан к этому Telegram. Прежний аккаунт отвязан.`
      : st === "linked"
      ? `✅ Готово${r.first_name ? ", " + esc(r.first_name) : ""}! Telegram привязан к вашему профилю в <b>${name}</b>. Расписание, оплаты и напоминания теперь здесь 👇`
      : st === "already" ? "Этот Telegram уже привязан к вашему профилю 👇"
      : "Ссылка недействительна или уже использована, либо профили нельзя объединить автоматически. Напишите менеджеру — поможем.";
    await tgApi("sendMessage", {
      chat_id: msg.chat.id, text: lt, parse_mode: "HTML",
      reply_markup: appUrl ? { inline_keyboard: [[{ text: `Открыть ${name}`, web_app: { url: appUrl } }]] } : undefined,
    });
    if (st === "linked" || st === "changed") await notifyStaff(`🔗 ${esc(r.first_name ?? "Человек")} ${st === "changed" ? "сменил Telegram" : "привязал Telegram"} у своей карточки${r.merged ? " (профили объединены)" : ""}.`, "system");
    return json({ ok: true });
  }
  const me = await upsertTgUser(msg.from);
  // Ссылка на сертификат: t.me/<bot>?start=cert_CODE
  const m = /^\/start\s+cert_([A-Za-z0-9-]+)/.exec(msg.text ?? "");
  if (m && appUrl) {
    const code = m[1].toUpperCase();
    const { data: c } = await db.from("certificates").select("kind,value,recipient_name,recipient_username,status").eq("code", code).maybeSingle();
    if (c) {
      const what = c.kind === "trial" ? "пробный урок" : c.kind === "subscription" ? "абонемент на 8 уроков" : `${c.value.toLocaleString("ru-RU")} ₸`;
      const forName = c.recipient_name ? `, ${c.recipient_name}` : "";
      await tgApi("sendMessage", {
        chat_id: msg.chat.id, parse_mode: "HTML",
        text: `🎁 Привет${forName}! Вам подарочный сертификат <b>${name}</b>: ${what}.\n\nОткройте его и выберите удобное время 👇`,
        reply_markup: { inline_keyboard: [[{ text: "Открыть сертификат", web_app: { url: `${appUrl}?cert=${encodeURIComponent(code)}` } }]] },
      });
      return json({ ok: true });
    }
  }
  // Приглашение сотрудника: t.me/<bot>?start=inv_CODE
  const im = /^\/start\s+inv_([A-Za-z0-9]+)/.exec(msg.text ?? "");
  if (im && appUrl) {
    await tgApi("sendMessage", {
      chat_id: msg.chat.id, parse_mode: "HTML",
      text: `👋 Вас приглашают в команду <b>${name}</b>. Откройте приложение — доступ откроется сразу.`,
      reply_markup: { inline_keyboard: [[{ text: "Принять приглашение", web_app: { url: `${appUrl}${appUrl.includes("?") ? "&" : "?"}inv=${encodeURIComponent(im[1])}` } }]] },
    });
    return json({ ok: true });
  }
  // Предложение от менеджера: t.me/<bot>?start=prop_CODE
  const pm = /^\/start\s+prop_([A-Za-z0-9-]+)/.exec(msg.text ?? "");
  if (pm && appUrl) {
    const code = pm[1].toUpperCase();
    const { data: pr } = await db.from("proposals").select("id,status").eq("code", code).maybeSingle();
    if (pr) {
      await tgApi("sendMessage", {
        chat_id: msg.chat.id, parse_mode: "HTML",
        text: `🎧 Привет! Для вас подготовили предложение <b>${name}</b>: время, цена и оплата.\n\nОткройте его 👇`,
        reply_markup: { inline_keyboard: [[{ text: "Открыть предложение", web_app: { url: `${appUrl}${appUrl.includes("?") ? "&" : "?"}proposal=${encodeURIComponent(code)}` } }]] },
      });
      return json({ ok: true });
    }
  }
  if ((msg.text ?? "").startsWith("/menu")) { await sendMenu(msg.chat.id, me, appUrl); return json({ ok: true }); }
  const kb = appUrl ? { inline_keyboard: [[{ text: `Открыть ${name}`, web_app: { url: appUrl } }]] } : undefined;
  const text = (msg.text ?? "").startsWith("/start")
    ? `Привет! Это <b>${name}</b> — школа диджеинга.\n\nЗдесь можно записаться на пробный урок, посмотреть расписание, арендовать студию и оплатить занятия.`
    : "Всё управление — в приложении 👇";
  await tgApi("sendMessage", { chat_id: msg.chat.id, text, parse_mode: "HTML", reply_markup: kb });
  return json({ ok: true });
}

// ---------- Меню бота по ролям ----------
const goUrl = (appUrl: string, go: string) => appUrl + (appUrl.includes("?") ? "&" : "?") + "go=" + encodeURIComponent(go);
const roleOf = (u: any) => (u?.roles ?? []) as string[];
const isStaffU = (u: any) => roleOf(u).some((r) => r === "admin" || r === "owner");

async function sendMenu(chatId: number, u: any, appUrl?: string) {
  const rows: any[] = [];
  const open = appUrl ? [{ text: "Открыть приложение", web_app: { url: appUrl } }] : [];
  if (isStaffU(u)) {
    const { count } = await db.from("payments").select("id", { count: "exact", head: true }).eq("status", "pending");
    rows.push([{ text: `🧾 Чеки на проверку${count ? ` (${count})` : ""}`, callback_data: "m:pay" }, { text: "📋 Сегодня", callback_data: "m:today" }]);
  }
  if (roleOf(u).includes("teacher")) rows.push([{ text: "🎧 Мои уроки", callback_data: "m:les" }, { text: "✅ Нужно подтвердить", callback_data: "m:ack" }]);
  else rows.push([{ text: "📅 Мои ближайшие уроки", callback_data: "m:les" }]);
  if (open.length) rows.push(open);
  await tgApi("sendMessage", { chat_id: chatId, text: "Что нужно?", reply_markup: { inline_keyboard: rows } });
}

const uname = (u: any) => [u?.first_name, u?.last_name].filter(Boolean).join(" ") || (u?.username ? "@" + u.username : "—");
const money = (n: number) => `${Math.round(n).toLocaleString("ru-RU")} ₸`;

async function handleCallback(cb: any, actions: Record<string, any>, appUrl?: string) {
  const chatId = cb.message?.chat?.id ?? cb.from.id;
  const { data: u } = await db.from("users").select("*").eq("tg_id", cb.from.id).maybeSingle();
  const answer = (text?: string) => tgApi("answerCallbackQuery", { callback_query_id: cb.id, text, show_alert: false });
  if (!u) return void await answer("Откройте приложение, чтобы мы вас узнали");
  const [kind, arg] = String(cb.data ?? "").split(":");
  const send = (text: string, kb?: any) => tgApi("sendMessage", { chat_id: chatId, text, parse_mode: "HTML", disable_web_page_preview: true, reply_markup: kb });

  if (kind === "ack") {
    const ok = await ackNotif(arg, u.id);
    return void await answer(ok ? "Подтверждено ✅" : "Не нашли это уведомление");
  }
  if (kind === "m") {
    await answer();
    if (arg === "ack") {
      const { data } = await db.from("notif_log").select("id,text").eq("user_id", u.id).eq("kind", "important").neq("status", "confirmed").gte("created_at", new Date(Date.now() - 14 * 86400_000).toISOString()).order("created_at", { ascending: false }).limit(5);
      if (!data?.length) return void await send("Всё подтверждено 👌");
      for (const n of data) await send(n.text, { inline_keyboard: [[{ text: "✅ Подтверждаю", callback_data: "ack:" + n.id }]] });
      return;
    }
    if (arg === "les") {
      const col = roleOf(u).includes("teacher") ? "teacher_id" : "student_id";
      const { data } = await db.from("lessons").select("starts_at,status,student:users!lessons_student_id_fkey(first_name,last_name,username),teacher:teachers(display_name)").eq(col, u.id).in("status", ["scheduled", "hold"]).gte("starts_at", new Date().toISOString()).order("starts_at").limit(8);
      if (!data?.length) return void await send("Ближайших уроков нет.");
      return void await send("<b>Ближайшие уроки</b>\n" + data.map((l: any) => `${fmtDateTime(l.starts_at)} · ${esc(col === "teacher_id" ? uname(l.student) : l.teacher?.display_name ?? "")}${l.status === "hold" ? " (бронь)" : ""}`).join("\n"));
    }
    if (!isStaffU(u)) return;
    if (arg === "pay") {
      const { data } = await db.from("payments").select("id,amount,purpose,user_id,created_at").eq("status", "pending").order("created_at").limit(5);
      if (!data?.length) return void await send("Чеков на проверку нет 👌");
      for (const p of data) {
        const { data: pu } = await db.from("users").select("first_name,last_name,username").eq("id", p.user_id).maybeSingle();
        await send(`🧾 <b>${esc(uname(pu))}</b>: ${money(p.amount)}`, { inline_keyboard: [[{ text: "✅ Подтвердить", callback_data: "pok:" + p.id }], appUrl ? [{ text: "Открыть чек / отклонить", web_app: { url: goUrl(appUrl, "pay:" + p.id) } }] : []].filter((r) => r.length) });
      }
      return;
    }
    if (arg === "today") {
      const to = new Date(Date.now() + 36 * 3600_000);
      const { data: ls } = await db.from("lessons").select("starts_at,student:users!lessons_student_id_fkey(first_name,last_name,username),teacher:teachers(display_name)").eq("status", "scheduled").gte("starts_at", new Date().toISOString()).lte("starts_at", to.toISOString()).order("starts_at").limit(15);
      const { data: rs } = await db.from("rentals").select("starts_at,ends_at,renter:users!rentals_renter_id_fkey(first_name,last_name,username)").eq("status", "confirmed").gte("starts_at", new Date().toISOString()).lte("starts_at", to.toISOString()).order("starts_at").limit(10);
      const lines = [...(ls ?? []).map((l: any) => `${fmtDateTime(l.starts_at)} · урок: ${esc(uname(l.student))} → ${esc(l.teacher?.display_name ?? "")}`), ...(rs ?? []).map((r: any) => `${fmtDateTime(r.starts_at)} · аренда: ${esc(uname(r.renter))}`)];
      return void await send(lines.length ? "<b>Ближайшее</b>\n" + lines.join("\n") : "Ближайших уроков и аренд нет.");
    }
    return;
  }
  if (kind === "dsc") {
    // согласие преподавателя на скидку за его счёт: dsc:<y|n>.<s|l>.<id>
    const [yn, k, id] = String(arg ?? "").split(".");
    try {
      const s = await getSettings();
      const params = { kind: k === "l" ? "lesson" : "sub", id, agree: yn === "y" };
      const res = await actions.discount_decide({ user: u, s, p: params });
      await auditAfter("discount_decide", u, params, res);
      await answer(yn === "y" ? "Согласие записано ✅" : "Отказ записан");
      await tgApi("editMessageText", { chat_id: chatId, message_id: cb.message?.message_id, text: yn === "y" ? "✅ Вы согласились на скидку за свой счёт" : "❌ Вы не согласились на скидку. Её оплачивает школа" });
    } catch (e) { await answer(String((e as Error)?.message ?? "Не получилось").slice(0, 150)); }
    return;
  }
  if ((kind === "pok" || kind === "pok2") && isStaffU(u)) {
    if (kind === "pok") {
      await answer();
      return void await send("Точно подтвердить оплату?", { inline_keyboard: [[{ text: "Да, подтвердить", callback_data: "pok2:" + arg }, { text: "Нет", callback_data: "m:pay" }]] });
    }
    try {
      const s = await getSettings();
      const params = { id: arg, approve: true };
      const res = await actions.payment_review({ user: u, s, p: params });
      await auditAfter("payment_review", u, params, res);
      await answer("Подтверждено ✅");
      await tgApi("editMessageText", { chat_id: chatId, message_id: cb.message?.message_id, text: "✅ Оплата подтверждена" });
    } catch (e) { await answer(String((e as Error)?.message ?? "Не получилось").slice(0, 150)); }
    return;
  }
  await answer();
}
