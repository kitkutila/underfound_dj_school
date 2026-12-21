// UNDERFOUND: долги по индивам и аренде. Только администратор лично записывает платёж в долг; в записи видно, кто добавил и кто должен.
// Если долг не вернули, фаундер удерживает сумму из зарплаты администратора, который его записал.
import { db, esc, fail, fmtDateTime, notifyUser } from "./core.ts";

type Ctx = { user: any; s: Record<string, any>; p: Record<string, any> };
const money = (n: number) => `${Math.round(n).toLocaleString("ru-RU")} ₸`;
const nameOf = (u: any) => [u?.first_name, u?.last_name].filter(Boolean).join(" ") || (u?.username ? "@" + u.username : "—");

export function makeDebts(H: any) {
  const isOwner = (u: any) => u.roles.includes("owner");
  return {
    /** Записать неоплаченный индив или аренду в долг: урок или бронь подтверждаются, платёж получает статус «долг» */
    async debt_add({ user, p }: Ctx) {
      H.need(user, "admin", "owner");
      const comment = String(p.comment ?? "").trim().slice(0, 300);
      if (!comment) fail("Укажите комментарий: почему в долг и когда обещали вернуть");
      const { data: pay } = await db.from("payments").select("*").eq("id", p.payment_id).maybeSingle();
      if (!pay) fail("Платёж не найден", 404);
      if (!["rental", "weekend_lesson"].includes(pay!.purpose)) fail("В долг можно записать только индив или аренду");
      if (!["awaiting_receipt", "pending", "rejected"].includes(pay!.status)) fail("Платёж уже обработан");
      if (pay!.status === "pending") fail("Чек уже загружен, подтвердите или отклоните его");
      await db.from("payments").update({ status: "debt", reviewed_by: user.id, reviewed_at: new Date().toISOString() }).eq("id", pay!.id);
      if (pay!.purpose === "rental") await db.from("rentals").update({ status: "confirmed", hold_expires_at: null }).eq("id", pay!.ref_id).in("status", ["hold", "pending"]);
      else await db.from("lessons").update({ status: "scheduled", hold_expires_at: null }).eq("id", pay!.ref_id).eq("status", "hold");
      const { data: debt } = await db.from("debts").insert({ payment_id: pay!.id, debtor_id: pay!.user_id, amount: pay!.amount, comment, added_by: user.id }).select("*").single();
      const { data: d } = await db.from("users").select("first_name,last_name,username").eq("id", pay!.user_id).maybeSingle();
      await notifyUser(pay!.user_id, `📌 Оплата ${money(pay!.amount)} записана в долг. Пожалуйста, оплатите при первой возможности. Комментарий: ${esc(comment)}`);
      if (!isOwner(user)) {
        const { data: owners } = await db.from("users").select("id").contains("roles", ["owner"]);
        for (const o of owners ?? []) await notifyUser(o.id, `📌 ${esc(nameOf(user))} записал(а) в долг ${money(pay!.amount)}: <b>${esc(nameOf(d))}</b>. ${esc(comment)}`, false);
      }
      return { ok: true, debt };
    },
    async debts_list({ user, p }: Ctx) {
      H.need(user, "admin", "owner");
      let q = db.from("debts").select("*").order("created_at", { ascending: false }).limit(200);
      if (p.status) q = q.eq("status", p.status);
      const { data } = await q;
      const rows = data ?? [];
      const uids = [...new Set(rows.flatMap((x: any) => [x.debtor_id, x.added_by, x.closed_by]).filter(Boolean))];
      const { data: us } = uids.length ? await db.from("users").select("id,first_name,last_name,username").in("id", uids) : { data: [] };
      const nm = (id: string) => nameOf((us ?? []).find((u: any) => u.id === id));
      const pids = rows.map((x: any) => x.payment_id);
      const { data: ps } = pids.length ? await db.from("payments").select("id,purpose,ref_id").in("id", pids) : { data: [] };
      const out = rows.map((x: any) => ({ ...x, debtor: nm(x.debtor_id), added_by_name: nm(x.added_by), closed_by_name: x.closed_by ? nm(x.closed_by) : null, purpose: (ps ?? []).find((y: any) => y.id === x.payment_id)?.purpose ?? null }));
      const by: Record<string, { id: string; name: string; open: number; charged: number; deducted: number }> = {};
      for (const x of rows) { const k = x.added_by ?? "—"; by[k] ??= { id: k, name: nm(x.added_by), open: 0, charged: 0, deducted: 0 }; if (x.status === "open") by[k].open += x.amount; if (x.status === "charged") by[k].charged += x.amount; if (x.status === "deducted") by[k].deducted += x.amount; }
      return { rows: out, by_admin: Object.values(by), open_total: rows.filter((x: any) => x.status === "open").reduce((a: number, x: any) => a + x.amount, 0) };
    },
    /** Долг погашен учеником */
    async debt_settle({ user, p }: Ctx) {
      H.need(user, "admin", "owner");
      const { data: d } = await db.from("debts").select("*").eq("id", p.id).maybeSingle();
      if (!d || d.status !== "open") fail("Долг не найден или уже закрыт");
      await db.from("payments").update({ status: "approved", reviewed_by: user.id, reviewed_at: new Date().toISOString() }).eq("id", d!.payment_id).eq("status", "debt");
      await db.from("debts").update({ status: "paid", closed_at: new Date().toISOString(), closed_by: user.id, note: String(p.note ?? "").slice(0, 300) || null }).eq("id", d!.id);
      await notifyUser(d!.debtor_id, `✅ Долг ${money(d!.amount)} закрыт, спасибо!`);
      return { ok: true };
    },
    /** Ученик не вернул долг: сумма удерживается из зарплаты администратора, который его записал (решает фаундер) */
    async debt_charge_admin({ user, p }: Ctx) {
      H.need(user, "owner");
      const { data: d } = await db.from("debts").select("*").eq("id", p.id).maybeSingle();
      if (!d || d.status !== "open") fail("Долг не найден или уже закрыт");
      await db.from("payments").update({ status: "approved", reviewed_by: user.id, reviewed_at: new Date().toISOString() }).eq("id", d!.payment_id).eq("status", "debt");
      await db.from("debts").update({ status: "charged", closed_at: new Date().toISOString(), closed_by: user.id, note: String(p.note ?? "").slice(0, 300) || null }).eq("id", d!.id);
      if (d!.added_by) await notifyUser(d!.added_by, `📉 Долг ${money(d!.amount)}, который вы записали, не возвращён. Сумма будет удержана при ближайшей выплате вашей зарплаты.`, false);
      return { ok: true };
    },
    /** Выплата зарплаты админу: все долги «к удержанию» списываются, админ получает сумму за вычетом */
    async debts_deduct({ user, p }: Ctx) {
      H.need(user, "owner");
      const { data: rows } = await db.from("debts").select("id,amount").eq("added_by", p.admin_id).eq("status", "charged");
      const total = (rows ?? []).reduce((a: number, x: any) => a + x.amount, 0);
      if (!total) fail("Нет долгов к удержанию");
      const gross = p.gross == null || p.gross === "" ? null : Math.round(Number(p.gross));
      if (gross != null && !(gross >= 0)) fail("Укажите сумму зарплаты");
      await db.from("debts").update({ status: "deducted", deducted_at: new Date().toISOString(), deducted_by: user.id }).in("id", (rows ?? []).map((x: any) => x.id)).eq("status", "charged");
      await notifyUser(p.admin_id, `💰 Зарплата выплачена${gross != null ? `: ${money(gross)} − долги ${money(total)} = <b>${money(Math.max(0, gross - total))}</b>` : `, из неё удержаны долги: ${money(total)}`}.`, false);
      return { ok: true, deducted: total, net: gross != null ? gross - total : null };
    },
  } as Record<string, (c: Ctx) => Promise<unknown>>;
}
