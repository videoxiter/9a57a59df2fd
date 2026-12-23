// Supabase Edge Function `notify` — мгновенная отправка события в канал «ДисКо».
// Клиент вызывает её сразу после записи события в базу, поэтому сообщение уходит
// в моменте. Функция `cron` остаётся страховкой (если вкладка была свёрнута),
// и обе резервируют ID события в otp_time_notices перед отправкой.
//
// Вызов: POST /functions/v1/notify  {"event": {"id","type","slot","reason","empName","empSlug","day","at"}}
// Совместимость: {"kind":"shift_start","fio":"Иванов Иван"} — тоже работает.

import { claimDiscoEvent, forwardStatus, releaseDiscoEvent, statusTimeline, statusText, statusWebhookEnabled } from "../_shared/status-webhook.ts";

const SB = (Deno.env.get("SUPABASE_URL") || "").replace(/\/$/, "");
const KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_ANON_KEY") || "";
const BOT = Deno.env.get("YANDEX_BOT_TOKEN") || "";
const CHAT = Deno.env.get("DISCO_CHAT_ID") || "";
// v4: секрет доступа. Сайт шлёт его в заголовке x-otp-key (берётся из hrRules.cloud.key).
// Пока секрет не задан в Secrets — проверка выключена (для плавного деплоя).
const SECRET = Deno.env.get("NOTIFY_KEY") || "";
const API = "https://botapi.messenger.yandex.net/bot/v1/messages/sendText/";
const TZ = 3 * 60 * 60 * 1000;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  // x-otp-key обязателен: без него браузер режет preflight, и мгновенное
  // уведомление молча не уходит — сообщение доходило только через cron
  // каждую минуту (те самые 30-50 секунд задержки).
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-otp-key",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });

const headers = { apikey: KEY, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" };
const T = (ms: number) => AbortSignal.timeout(ms);

async function sb(path: string, init?: RequestInit) {
  const r = await fetch(`${SB}/rest/v1/${path}`, { ...(init || {}), headers: { ...headers, ...init?.headers }, signal: T(8000) });
  if (!r.ok) throw new Error(`supabase ${r.status}`);
  const text = await r.text();
  return text ? JSON.parse(text) : null;
}

async function send(text: string, threadId?: number) {
  if (!BOT || !CHAT) return { ok: false, rejected: true, error: "secrets not set" };
  const body: Record<string, unknown> = { chat_id: CHAT, text };
  if (threadId) body.thread_id = threadId;
  const r = await fetch(API, {
    method: "POST",
    headers: { Authorization: `OAuth ${BOT}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: T(8000),
  });
  const result = await r.json().catch(() => null);
  if (r.ok && result?.ok === true) return result;
  return { ok: false, rejected: (r.status >= 400 && r.status < 500 && r.status !== 408)
    || (r.ok && result?.ok === false), status: r.status };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ ok: false, error: "method not allowed" }, 405);
  // v4: без секрета не принимаем (кроме периода, пока NOTIFY_KEY не задан в Secrets).
  if (SECRET && req.headers.get("x-otp-key") !== SECRET) {
    return json({ ok: false, error: "bad key" }, 401);
  }

  let payload: any = {};
  try { payload = await req.json(); } catch { /* пусто */ }

  let ev = payload.event || null;
  if (ev?.id) {
    try {
      const [saved] = await sb(`otp_time_events?select=*&id=eq.${encodeURIComponent(ev.id)}&limit=1`);
      if (!saved) return json({ok:true, skipped:"waiting for stored event"}, 202);
      const field = saved.empSlug ? "empSlug" : "empName";
      if (!saved[field]) return json({ok:false, error:"missing employee"}, 503);
      const list = await sb(`otp_time_events?select=*&day=eq.${saved.day}&${field}=eq.${encodeURIComponent(saved[field])}&order=at.asc`);
      ev = statusTimeline(list).find(e => e.aliases.includes(saved.id));
      if (!ev || ev.obsolete) return json({ok:true, skipped:"inactive event"}, 202);
    } catch {
      return json({ok:false, error:"cannot verify event"}, 503);
    }
  }
  // день по Москве
  const day = String((ev && ev.day) || payload.day || new Date(Date.now() + TZ).toISOString().slice(0, 10));
  const type = String((ev && ev.type) || payload.kind || "");
  const empSlug = String((ev && ev.empSlug) || payload.empSlug || "").trim();
  let fio = String((ev && (ev.empName || ev.fio)) || payload.fio || "").trim();
  const slot = String((ev && ev.slot) || "");
  const reason = String((ev && ev.reason) || "").trim();

  /* Имя могло не прийти (приложение) или прийти в виде кода страницы.
     Тогда берём ФИО из otp_staff: без имени сообщение уходило в канал
     с пустотой вместо подписи и не находило личный тред сотрудника. */
  if ((!fio || fio === empSlug) && empSlug) {
    const enc = encodeURIComponent(empSlug);
    const st: any[] = await sb(
      `otp_staff?select=fio&or=(slug.eq.${enc},page_hash.eq.${enc})`,
    ).catch(() => []);
    if (Array.isArray(st) && st[0] && st[0].fio) fio = String(st[0].fio);
  }
  if (!fio) fio = "Сотрудник";

  const text = statusText(ev || { type, slot, reason }, fio) || String(payload.text || "");
  if (!text) return json({ ok: true, skipped: "unknown event" });

  // Старые отметки учитываются для событий, отправленных до выпуска.
  const evId = ev && ev.id ? String(ev.id) : "";
  if (statusWebhookEnabled && evId && await forwardStatus(sb, ev, text) === "failed") {
    console.warn("n8n: отправку статуса повторит cron");
  }
  const key = evId ? `${day}:ev:${evId}:${type}:${fio}` : `${day}:${type}:${fio}:${Date.now()}`;
  try {
    const sentRows = await sb(`otp_time_notices?select=id&id=eq.${encodeURIComponent(key)}`) || [];
    if (Array.isArray(sentRows) && sentRows.length) return json({ ok: true, skipped: "already sent" });
    /* Старые отметки проверяем без имени. Сбой чтения не означает отсутствие доставки. */
    if (evId) {
      const prefix = `${day}:ev:${evId}:${type}:`;
      const near: any[] = await sb(`otp_time_notices?select=id&id=like.${encodeURIComponent(prefix)}*`) || [];
      if (Array.isArray(near) && near.length) return json({ ok: true, skipped: "already sent (prefix)" });
    }
  } catch {
    return json({ ok: false, error: "could not check delivery" }, 503);
  }

  // тред смены этого сотрудника
  let threadId = 0;
  try {
    const th = await sb(`otp_shift_threads?select=*&day=eq.${day}&emp=eq.${encodeURIComponent(fio)}`).catch(() => []);
    if (Array.isArray(th) && th.length) threadId = Number(th[0].message_id) || 0;
  } catch { /* нет треда — отправим в канал */ }

  if (evId && type !== "shift_start" && !threadId && empSlug) {
    try {
      const starts = await sb(`otp_time_events?select=id&day=eq.${day}&type=eq.shift_start`
        + `&or=(empSlug.eq.${encodeURIComponent(empSlug)},empName.eq.${encodeURIComponent(fio)})`
        + `&at=lte.${encodeURIComponent(ev.at || new Date().toISOString())}&order=at.desc&limit=1`);
      if (Array.isArray(starts) && starts.length) {
        const startPrefix = `${day}:ev:${starts[0].id}:shift_start:`;
        const delivered = await sb(`otp_time_notices?select=id&id=like.${encodeURIComponent(startPrefix)}*`);
        if (!Array.isArray(delivered) || !delivered.length) {
          return json({ ok: true, skipped: "waiting for shift thread" }, 202);
        }
        // Тред мог появиться между первым чтением и подтверждением начала.
        const current = await sb(`otp_shift_threads?select=message_id&day=eq.${day}&emp=eq.${encodeURIComponent(fio)}`);
        threadId = Number(current?.[0]?.message_id) || 0;
      }
    } catch {
      return json({ ok: false, error: "could not check shift thread" }, 503);
    }
  }

  let claim: string | null = null;
  try {
    if (evId) {
      claim = await claimDiscoEvent(sb, day, evId, type, fio);
      if (!claim) return json({ ok: true, skipped: "already claimed" });
    }
  } catch {
    return json({ ok: false, error: "could not claim event" }, 503);
  }

  let res: any;
  try {
    res = await send(text, type === "shift_start" ? undefined : threadId || undefined);
  } catch {
    return json({ ok: false, error: "delivery uncertain" }, 502);
  }
  if (res?.ok !== true) {
    if (claim && res?.rejected) await releaseDiscoEvent(sb, claim).catch(() => {});
    return json({ ok: false, error: "delivery failed" }, 502);
  }

  // начало смены открывает тред: запоминаем его message_id
  if (type === "shift_start" && res.message_id) {
    await sb("otp_shift_threads", {
      method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify([{ emp: fio, day, message_id: Number(res.message_id) }]),
    }).catch(() => {});
  }

  // Отметка подтверждает окончание обработки, включая попытку сохранить тред.
  await sb("otp_time_notices", {
    method: "POST", headers: { Prefer: "return=minimal" },
    body: JSON.stringify([{ id: key, day, kind: type, emp: fio }]),
  }).catch(() => {});

  return json({ ok: true, sent: text, message_id: res.message_id || null, thread_id: threadId || null });
});
