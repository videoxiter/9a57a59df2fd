// Supabase Edge Function `cron`: контроль опозданий и затянувшихся перерывов.
// Работает целиком в облаке — открытая вкладка сотрудника и чей-либо ПК не нужны.
//
// Деплой: Supabase → Edge Functions → New function → имя `cron` → вставить код.
// Расписание: Supabase → Edge Functions → выбрать `cron` → Schedules → добавить
//   `* * * * *` (каждую минуту). Либо pg_cron + pg_net с тем же URL.
// Секреты: YANDEX_BOT_TOKEN и DISCO_CHAT_ID (те же, что у notify).
//
// Что делает на каждом запуске:
//   1. берёт график с GitHub Pages (assets/data/schedule.json);
//   2. для сегодняшних смен, где человек не нажал «Начало» и прошло > 5 минут — «опоздание»;
//   3. для активного перерыва/обеда дольше 15/60 минут — «затянулся»;
//   4. пишет отправленные факты в otp_time_notices, чтобы не дублировать.

import { claimDiscoEvent, forwardStatus, releaseDiscoEvent, statusTimeline, statusText, statusWebhookEnabled } from "../_shared/status-webhook.ts";

const SB = Deno.env.get("SUPABASE_URL") || "";
const KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_ANON_KEY") || "";
const BOT = Deno.env.get("YANDEX_BOT_TOKEN") || "";
const CHAT = Deno.env.get("DISCO_CHAT_ID") || "";
const SCHEDULE_URL = Deno.env.get("SCHEDULE_URL") || "https://videoxiter.github.io/9a57a59df2fd/assets/data/schedule.json";
// С какой даты вообще сообщать об опозданиях (при запуске системы люди ещё не начали
// пользоваться кнопкой — иначе канал завалит сообщениями в первый же день).
const LATE_FROM = Deno.env.get("LATE_FROM") || "2026-11-13";
// Личные сообщения: {"Фамилия Имя Отчество": "login"} — логины в Яндекс Мессенджере.
// Без адреса личное сообщение не считается доставленным; канал независим.
const LOGINS: Record<string, string> = (() => {
  const read = (name: string) => {
    try {
      const value = JSON.parse(Deno.env.get(name) || "{}");
      return value && typeof value === "object" && !Array.isArray(value) ? value : {};
    } catch { return {}; }
  };
  return { ...read("TEAM_LOGINS"), ...read("TEAM_LOGINS_EXTRA") };
})();

const YANDEX = "https://botapi.messenger.yandex.net/bot/v1/messages/sendText/";
const TZ_OFFSET = 3 * 60 * 60 * 1000;              // Москва, UTC+3 (без перехода на летнее время)
const WORK_KINDS = new Set(["shift", "weekend", "duty", "extra"]);
const BREAK_GRACE_SEC = 40;
const BREAK_MIN = { tech1: 15, tech2: 15, lunch: 60 };

const headers = { apikey: KEY, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const T = (ms: number) => AbortSignal.timeout(ms);
const TIMEOUT = 8000;

async function sb(path: string, init?: RequestInit) {
  const r = await fetch(`${SB}/rest/v1/${path}`, { ...(init || {}), headers: { ...headers, ...init?.headers }, signal: T(TIMEOUT) });
  if (!r.ok) throw new Error(`supabase ${r.status}: ${await r.text()}`);
  const text = await r.text();
  return text ? JSON.parse(text) : null;
}

async function send(text: string, login?: string, userId?: string, threadId?: number) {
  if (!BOT) return { ok: false, rejected: true, error: "secrets not set" };
  const body: Record<string, unknown> = { text };
  if (threadId) body.thread_id = threadId;   // ответ внутри треда смены
  if (userId) body.user_id = userId;    // личное по UUID
  else if (login) body.login = login;   // личное по логину
  else {
    if (!CHAT) return { ok: false, rejected: true, error: "DISCO_CHAT_ID не задан" };
    body.chat_id = CHAT;               // в общий канал «ДисКо»
  }
  try {
    const r = await fetch(YANDEX, {
      method: "POST",
      headers: { Authorization: `OAuth ${BOT}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: T(TIMEOUT),
    });
    const result = await r.json().catch(() => null);
    if (r.ok && result?.ok === true) return result;
    return { ok: false, rejected: (r.status >= 400 && r.status < 500 && r.status !== 408)
      || (r.ok && result?.ok === false), status: r.status, error: result };
  } catch (error) { return { ok: false, error: String(error) }; }
}

// Резервируем одну фазу ревизии для обоих путей: немедленного и минутного.
async function deliverEnd(revision: string, phase: string) {
  const item = await sb("rpc/otp_end_claim", {
    method:"POST",body:JSON.stringify({p_revision:revision,p_phase:phase}),
  });
  const path = "otp_end_delivery?revision=eq." + encodeURIComponent(revision) + "&phase=eq." + phase;
  if (!item?.text) return (await sb(path + "&select=state"))?.[0]?.state || "pending";
  const raw = String(LOGINS[String(item.fio).trim()] || "").trim();
  const uid = raw.startsWith("id:") ? raw.slice(3).trim() : "";
  const login = raw.startsWith("id:") ? "" : raw;
  // Никогда не подставлять общий чат, даже при пустом личном адресе.
  const res = login || uid ? await send(item.text,login,uid) : {ok:false,rejected:true};
  // При потере ответа после отправки повтор может создать дубль.
  const beforeConnect = typeof res.error === "string" &&
    /dns error|failed to lookup address|connection refused|network is unreachable|connect error/i.test(res.error);
  const retry = res.rejected || res.error?.ok === false || beforeConnect;
  const state = res.ok ? "sent" : retry ? "pending" : "unknown";
  await sb(path + "&state=eq.sending", {
    method:"PATCH", headers:{Prefer:"return=minimal"},
    body:JSON.stringify({state, message_id:res.message_id == null ? null : String(res.message_id),
      sent_at:res.ok ? new Date().toISOString() : null}),
  });
  return state;
}

const hhmm = (ms: number) => {
  const d = new Date(ms);
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
};

Deno.serve(async (req?: Request) => {
  const revision = req?.headers?.get("x-otp-end-revision");
  if (revision) {
    if (req?.method !== "POST" || !KEY || KEY !== Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ||
        req.headers.get("apikey") !== KEY || !/^[0-9a-f-]{36}$/i.test(revision)) return json({ok:false},403);
    try { return json({delivery:await deliverEnd(revision,"change")}); }
    catch { return json({delivery:"pending"},503); }
  }
  // Проверка выпуска без отправки сообщений и без раскрытия адресов/секретов.
  if (req?.method === "GET") {
    const staff: any[] = await sb("otp_staff?select=slug,fio&active=eq.true");
    const missing = staff.filter(person => person.slug !== "admin" && person.fio !== "Яковлев Евгений Евгеньевич"
      && !String(LOGINS[String(person.fio).trim()] || "").trim()).map(person => person.fio);
    return json({ ok: true, handler: "otp-cron", release: "otp-break-confirmation-360",
      statusWebhookConfigured: statusWebhookEnabled,
      personalRecipients: Object.keys(LOGINS).length, missingPersonalRecipients: missing,
      extraLoginsConfigured: Boolean(Deno.env.get("TEAM_LOGINS_EXTRA")),
      botConfigured: Boolean(BOT), channelConfigured: Boolean(CHAT) });
  }
  try {
    const nowMsk = new Date(Date.now() + TZ_OFFSET);        // «московские» поля читаем через getUTC*
    const today = nowMsk.toISOString().slice(0, 10);
    const monthKey = today.slice(0, 7);
    const dayNum = String(+today.slice(8, 10));
    const nowMs = Date.now();
    try {
      const queued = await sb("otp_end_delivery?select=revision,phase&state=eq.pending&ready_at=lte." +
        encodeURIComponent(new Date(nowMs).toISOString()) + "&order=ready_at.asc&limit=40");
      if (Array.isArray(queued)) await Promise.allSettled(queued.map(q => deliverEnd(q.revision,q.phase)));
    } catch { console.warn("Не удалось прочитать очередь времени окончания"); }

    // v5 (P1.5): график — сначала из БД (дашборд копирует туда актуальный
    // график с действующей версии сайта): откат Pages не закрутит
    // уведомления по старому графику. Pages — фолбэк, пока таблица пуста.
    let schedDoc: any = null;
    try {
      const rows: any[] = (await sb("otp_schedule_cache?select=doc&order=fetched_at.desc&limit=1")) || [];
      if (rows.length && rows[0] && rows[0].doc) schedDoc = rows[0].doc;
    } catch { schedDoc = null; }
    if (!schedDoc) {
      const schedRes = await fetch(SCHEDULE_URL, { cache: "no-store", signal: T(TIMEOUT) });
      if (!schedRes.ok) return json({ ok: false, error: "schedule " + schedRes.status }, 502);
      schedDoc = await schedRes.json();
    }
    const sched = schedDoc.schedule || {};
    // только действующие сотрудники нашего сайта — посторонние из выгрузки Confluence
    // (уволенные, другие отделы) в уведомления не попадают
    const team = new Set((schedDoc.team || []).map((t: any) => String(t.fio || "").trim()));
    const onlyTeam = (fio: string) => (team.size ? team.has(String(fio).trim()) : true);
    // ВАЖНО: отсутствие графика за месяц не отключает уведомления о событиях —
    // «перерыв начался/закончился» и т.п. должны доходить в любой месяц.
    // Раньше здесь был return до скана событий: месяц без графика в docs
    // (например, декабрь, пока в Confluence нет новых смен) молчал полностью,
    // пока дашборд не зеркалил график в otp_schedule_cache.
    const month = (sched.months || {})[monthKey] || {};

    const rawEvents = await sb(`otp_events_with_end?select=*&day=eq.${today}&order=at.asc`) || [];
    const sent = new Set((await sb(`otp_time_notices?select=id&day=eq.${today}`) || []).map((n: any) => n.id));
    /* ключи без хвоста с ФИО: защита от дублей, если имя в ключе разошлось */
    const sentEventPrefix = new Set<string>(
      [...sent].filter((x) => String(x).includes(":ev:"))
        .map((x) => String(x).split(":").slice(0, 4).join(":")),
    );
    // кто вообще пользуется системой: если человек ещё ни разу ничего не нажимал,
    // «опоздание» по нему не шлём (иначе в первые дни канал получает шквал)
    const usedRows = await sb(
      `otp_time_events?select=empName&at=gte.${new Date(Date.now() - 14 * 86400000).toISOString()}&limit=2000`,
    ).catch(() => []) || [];
    const used = new Set((usedRows as any[]).map((e) => String(e.empName || "").trim()));

    const fioCache = new Map<string, string>();
    const resolveFio = async (slug: string, name: string): Promise<string> => {
      const clean = String(name || "").trim();
      if (clean && clean !== slug) return clean;
      if (!slug) return "Сотрудник";
      if (fioCache.has(slug)) return fioCache.get(slug)!;
      const enc = encodeURIComponent(slug);
      const rows: any[] = await sb(
        `otp_staff?select=fio&or=(slug.eq.${enc},page_hash.eq.${enc})`,
      ).catch(() => []) || [];
      const found = (rows && rows[0] && rows[0].fio) ? String(rows[0].fio) : slug;
      fioCache.set(slug, found);
      return found;
    };

    const byEmp = new Map<string, any[]>();
    for (const e of rawEvents) {
      const k = await resolveFio(String(e.empSlug || ""), String(e.empName || ""));
      if (!byEmp.has(k)) byEmp.set(k, []);
      byEmp.get(k)!.push(e);
    }


    for (const [fio, list] of byEmp) byEmp.set(fio, statusTimeline(list));
    const events = [...byEmp.values()].flat().sort((a,b) => Date.parse(a.at)-Date.parse(b.at));
    const out: string[] = [];
    const errors: string[] = [];
    const notifyOnce = async (kind: string, emp: string, text: string, personal = false, threadId?: number, occurrence?: string) => {
      const id = `${today}:${kind}:${emp}${occurrence ? ":" + occurrence : ""}`;
      if (sent.has(id)) return;
      const configured = personal ? LOGINS[String(emp).trim()] : undefined;
      const raw = typeof configured === "string" ? configured.trim() : undefined;
      if (personal && !raw) {
        errors.push(`${kind}: ${emp}: не настроен личный адрес в TEAM_LOGINS`);
        return;
      }
      // в TEAM_LOGINS можно писать логин ("a.melnikov") или UUID ("id:xxxxxxxx-...").
      const userId = raw && raw.startsWith("id:") ? raw.slice(3) : undefined;
      const login = raw && !raw.startsWith("id:") ? raw : undefined;
      // У двух одновременных запусков cron только один получает право на отправку.
      const claim = occurrence ? id + ":claim" : "";
      if (claim) {
        const saved = await sb("otp_time_notices?on_conflict=id", {
          method: "POST", headers: { Prefer: "resolution=ignore-duplicates,return=representation" },
          body: JSON.stringify([{id:claim, day:today, kind:"break_claim", emp}])
        });
        if (!saved?.length) return;
      }
      const res: any = await send(text, login, userId, threadId);
      if (res && res.ok !== false) {
        sent.add(id);
        const marks = [{ id, day: today, kind, emp }];
        if (occurrence && (kind === "break_over" || kind === "lunch_over") && res.message_id) {
          marks.push({id: `${today}:break-thread:${occurrence}:${res.message_id}`, day:today, kind:"break_thread", emp});
        }
        await sb("otp_time_notices", {
          method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify(marks),
        }).catch(() => errors.push("Не удалось сохранить подтверждение доставки"));
        out.push(`${kind}: ${emp}${personal ? " (личное)" : " (канал)"}`);
      } else {
        if (claim && (!kind.startsWith("break_correction") || res?.rejected)) await sb("otp_time_notices?id=eq." + encodeURIComponent(claim), {method:"DELETE"});
        // не молчим: видно, почему Яндекс отклонил (например, неверный логин)
        errors.push(`${kind}: ${emp}${personal ? " [личное]" : " [канал]"}: ${JSON.stringify(res).slice(0, 160)}`);
      }
    };

    /* Уведомления о действиях сотрудников — из облака, а не из браузера.
       Начало смены открывает сообщение в канале, всё остальное идёт в его тред. */
    /* Имя сотрудника: в событиях старого приложения бывает пусто или код страницы.
       Без этого cron подписывал сообщение кодом (e5d35a6fc921) и его ключ
       дедупликации не совпадал с ключом мгновенной отправки — выходил дубль. */
    // уже открытые треды смен на сегодня: сотрудник -> id сообщения
    const threadRows = await sb(`otp_shift_threads?select=*&day=eq.${today}`).catch(() => []) || [];
    const threads = new Map<string, number>();
    for (const r of threadRows as any[]) if (r && r.emp && r.message_id) threads.set(String(r.emp), Number(r.message_id));

    for (const e of events) {
      const fio = await resolveFio(String(e.empSlug || ""), String(e.empName || ""));
      const isStart = e.type === "shift_start";
      const text = statusText(e, fio);
      if (!text) continue;
      const at = new Date(e.at).getTime();
      if (!at || Date.now() - at > 12 * 3600 * 1000) continue;

      const prefix = `${today}:ev:${e.id}:${e.type}`;
      const id = `${prefix}:${fio}`;
      if (sent.has(id) || sentEventPrefix.has(prefix)) continue;
      // Начало мог зарезервировать notify, пока в снимке cron ещё нет его треда.
      const lastStart = (byEmp.get(fio) || []).filter(start =>
        start.type === "shift_start" && new Date(start.at).getTime() <= at).at(-1);
      if (!isStart && !threads.get(fio) && lastStart
          && !sentEventPrefix.has(`${today}:ev:${lastStart.id}:shift_start`)) {
        try {
          const current = await sb(`otp_shift_threads?select=message_id&day=eq.${today}&emp=eq.${encodeURIComponent(fio)}`);
          const thread = Number(current?.[0]?.message_id) || 0;
          if (!thread) continue; // Следующий проход подхватит событие после создания треда.
          threads.set(fio, thread);
        } catch {
          errors.push(`${e.type}: ${fio}: не удалось проверить тред смены`);
          continue;
        }
      }
      let claim: string | null;
      try {
        claim = await claimDiscoEvent(sb, today, e.id, e.type, fio);
      } catch {
        errors.push(`${e.type}: ${fio}: не удалось зарезервировать событие`);
        continue;
      }
      if (!claim) continue;

      const res: any = await send(text, undefined, undefined, isStart ? undefined : threads.get(fio));
      if (res?.ok !== true) {
        if (res?.rejected) await releaseDiscoEvent(sb, claim).catch(() => {});
        errors.push(`${e.type}: ${fio}: ${JSON.stringify(res).slice(0, 160)}`);
        continue;
      }
      if (isStart && res.message_id) {
        threads.set(fio, Number(res.message_id));
        await sb("otp_shift_threads", {
          method: "POST",
          headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
          body: JSON.stringify([{ emp: fio, day: today, message_id: Number(res.message_id) }]),
        }).catch(() => {});
      }
      sent.add(id);
      sentEventPrefix.add(prefix);
      await sb("otp_time_notices", {
        method: "POST", headers: { Prefer: "return=minimal" },
        body: JSON.stringify([{ id, day: today, kind: isStart ? "shift_start" : `ev:${e.id}:${e.type}`, emp: fio }]),
      }).catch(() => {});
      out.push(`${e.type}: ${fio} (канал)`);
    }

    // Ручное время действует и при недоступном месячном графике.
    const manual = new Map<string, number>();
    for (const [fio, list] of byEmp) {
      const current = list.filter(e => e.type === "shift_start" || e.type === "shift_stop").at(-1);
      const end = Date.parse(current?.work_until || "");
      if (current?.type !== "shift_start" || !Number.isFinite(end)) continue;
      manual.set(fio, end);
      const minutes = Math.floor((nowMs - end) / 60000);
      if (minutes >= 5) await notifyOnce("shift_late_end", fio,
        `⏰ Назначенное время окончания смены прошло ${minutes} мин назад — не забудь нажать «Завершить смену».`,
        true, undefined, current.id + ":" + end);
    }

    // 1. опоздание: смена по графику началась, а «Начало» не нажато
    for (const [fio, days] of Object.entries(month.shifts || {})) {
      if (!onlyTeam(fio)) continue;
      if (today < LATE_FROM) continue;
      if (!used.has(String(fio).trim())) continue;      // человек ещё не пользуется системой
      const sh: any = (days as any)[dayNum];
      if (!sh || !WORK_KINDS.has(String(sh.kind))) continue;
      const m = /^(\d{1,2}):(\d{2})/.exec(String(sh.time || ""));
      if (!m) continue;
      const startMs = new Date(`${today}T${String(m[1]).padStart(2, "0")}:${m[2]}:00+03:00`).getTime();
      const list = byEmp.get(fio) || [];
      const started = list.some((e) => e.type === "shift_start");
      if (!started && nowMs > startMs + 5 * 60000) {
        await notifyOnce("late", fio, `⚠️ Зафиксировано опоздание! — ${fio}`, false, threads.get(fio));
      }
      // 3. напоминание о конце смены — через 5 минут после её окончания
      const endM = /[–-]\s*(\d{1,2}):(\d{2})/.exec(String(sh.time || ""));
      if (endM && started && !manual.has(fio)) {
        const endMs = new Date(`${today}T${String(endM[1]).padStart(2, "0")}:${endM[2]}:00+03:00`).getTime();
        const passed = nowMs - endMs;
        const stopped = list.some((e) => e.type === "shift_stop");
        if (!stopped && passed >= 5 * 60000) {
          await notifyOnce("shift_late_end", fio,
            `⏰ Смена закончилась ${Math.max(1, Math.round(passed / 60000))} мин назад — не забудь нажать «Завершить смену».`, true);
        }
      }
    }

    // Сравниваем миллисекунды без округления. Проверяем журнал ещё раз перед отправкой.
    const duration = (ms: number, precise = false) => {
      const seconds = Math.floor(ms / 1000);
      const fraction = precise && ms % 1000 ? "," + String(ms % 1000).padStart(3, "0") : "";
      return `${Math.floor(seconds / 60)} мин ${seconds % 60}${fraction} сек`;
    };
    const clock = (ms: number) => new Date(ms + TZ_OFFSET).toISOString().slice(11, 19);
    for (const [emp, list] of byEmp.entries()) {
      if (emp === "Яковлев Евгений Евгеньевич") continue;
      for (const [i, start] of list.entries()) {
        if (start.type !== "break_start" || !start.id ||
            ["admin", "cb3d9562760a"].includes(String(start.empSlug))) continue;
        const limit = BREAK_MIN[start.slot as keyof typeof BREAK_MIN];
        const at = Date.parse(start.at);
        if (!limit || !Number.isFinite(at)) continue;
        const end = at + limit * 60000 + BREAK_GRACE_SEC * 1000;
        const rule = `${limit} мин + допуск ${BREAK_GRACE_SEC} сек`;
        const occurrence = String(start.id);
        const kind = start.slot === "lunch" ? "lunch_over" : "break_over";
        const name = start.slot === "lunch" ? "Обед" : "Технологический перерыв №" + (start.slot === "tech2" ? "2" : "1");
        const prefix = `${today}:break-thread:${occurrence}:`;
        const marker = [...sent].find(value => String(value).startsWith(prefix));
        const thread = marker ? Number(String(marker).slice(prefix.length)) : 0;
        const channelKey = `${today}:${kind}:${emp}:${occurrence}`;
        const personalKey = `${today}:back_${start.slot}:${emp}:${occurrence}`;
        const returned = list[i + 1];
        if (returned) {
          // Уточнять только предупреждения, для которых сохранён адрес обсуждения.
          const dm = sent.has(personalKey) && sent.has(personalKey + ":claim");
          if ((!thread && !dm) || returned.type !== "break_end" || returned.slot !== start.slot) continue;
          const back = Date.parse(returned.at);
          if (!(back >= at && back <= nowMs)) continue;
          const result = back <= end
            ? "✅ Возврат вовремя. Превышения нет. Предупреждение ошибочно."
            : `⚠️ Превышение подтверждено. Сверх допуска ${duration(back-end, true)}.`;
          const correction = `${result} ${emp}. ${name}. Возврат в ${clock(back)} МСК. Длительность ${duration(back-at, true)} при норме ${rule}.`;
          if (thread) await notifyOnce("break_correction", emp, correction, false, thread, occurrence);
          if (dm) await notifyOnce("break_correction_dm", emp, correction, true, undefined, occurrence);
          continue;
        }
        if (nowMs <= end || (sent.has(channelKey) && sent.has(personalKey))) continue;
        const stillOpen = async () => {
          const latest = await sb(`otp_time_events?select=id,at,type,slot&day=eq.${today}&empSlug=eq.${encodeURIComponent(start.empSlug)}&order=at.desc&limit=1`);
          const row = latest?.[0];
          return row?.type === start.type && row.slot === start.slot &&
            start.sources.some((e: any) => e.id === row.id && Date.parse(e.at) === Date.parse(row.at));
        };
        try {
          for (const personal of [false, true]) {
            if (sent.has(personal ? personalKey : channelKey)) continue;
            if (!await stillOpen()) break;
            const now = Date.now();
            const text = `${personal ? "⏳" : "⚠️"} ${name} — ${emp}\nНачало ${clock(at)} МСК · норматив ${rule}\nДлительность ${duration(now-at)} · сверх допуска ${now-end < 1000 ? "менее секунды" : duration(now-end)}\nОтметка о возвращении пока не получена.`;
            await notifyOnce(personal ? `back_${start.slot}` : kind, emp, text, personal, undefined, occurrence);
          }
        } catch { errors.push("Не удалось перепроверить перерыв перед отправкой"); }
      }
    }

    // 3.5 напоминание тем, кто не ответил на опрос по графику (раз в день)
    try {
      const polls: any[] = await sb(
        `otp_polls?select=id,month,due_at,status&status=eq.open&order=month.asc&limit=1`,
      ) || [];
      const poll = polls[0];
      if (poll && poll.id) {
        const dueMs = poll.due_at ? Date.parse(poll.due_at) : 0;
        const soon = dueMs && (dueMs - Date.now()) < 3 * 86400000;
        if (soon) {
          const staff: any[] = await sb(
            `otp_staff?select=slug,fio,active&active=eq.true&slug=neq.admin`,
          ) || [];
          const answers: any[] = await sb(
            `otp_poll_answers?select=emp_slug&poll_id=eq.${encodeURIComponent(poll.id)}`,
          ) || [];
          const answered = new Set((answers || []).map((a: any) => String(a.emp_slug)));
          const missing = (staff || []).filter((s: any) => !answered.has(String(s.slug)));
          if (missing.length) {
            const names = missing.map((s: any) => s.fio || s.slug).join(", ");
            const deadline = poll.due_at
              ? new Date(Date.parse(poll.due_at) + TZ_OFFSET).toISOString().slice(0, 16).replace("T", " ")
              : "скоро";
            await notifyOnce("poll_remind", missing[0].fio || "опрос",
              `📝 Напоминание: пожелания по графику на ${poll.month} ещё не сдали — ${names}. Срок: ${deadline}.`,
              false);
          }
        }
      }
    } catch (e) {
      errors.push("poll_remind: " + String(e));
    }

    // 3.6 все ознакомились с опубликованным графиком — сообщаем руководителю в канал
    try {
      const sch: any[] = await sb(
        `otp_schedule?select=month&status=eq.published&order=month.desc&limit=1`,
      ) || [];
      const pubMonth = sch[0] && sch[0].month;
      if (pubMonth) {
        const staff: any[] = await sb(
          `otp_staff?select=slug,fio,active&active=eq.true&slug=neq.admin`,
        ) || [];
        const acks: any[] = await sb(
          `otp_schedule_acks?select=emp_slug&month=eq.${encodeURIComponent(pubMonth)}`,
        ) || [];
        const acked = new Set((acks || []).map((a: any) => String(a.emp_slug)));
        const missing = (staff || []).filter((s: any) => !acked.has(String(s.slug)));
        if ((staff || []).length && !missing.length) {
          await notifyOnce("acks_all", pubMonth,
            `✅ Все ознакомились с графиком на ${pubMonth} (${staff.length} чел.).`);
        }
      }
    } catch (e) {
      errors.push("acks_all: " + String(e));
    }

    // 4. автозакрытие смены в конце дня (если сотрудник забыл нажать «Завершить»)
    const minsNow = nowMsk.getUTCHours() * 60 + nowMsk.getUTCMinutes();
    if (minsNow >= 23 * 60 + 50) {
      for (const [emp, list] of byEmp.entries()) {
        const started = list.some((e) => e.type === "shift_start");
        const stopped = list.some((e) => e.type === "shift_stop");
        if (!started || stopped || (manual.get(emp) || 0) + 5 * 60000 >= nowMs) continue;
        const id = `${today}:auto_stop:${emp}`;
        if (sent.has(id)) continue;
        const first = list.find((e) => e.type === "shift_start");
        const slug = first ? first.empSlug : "";
        await sb("otp_time_events", {
          method: "POST", headers: { Prefer: "return=minimal" },
          body: JSON.stringify([{
            id: "auto-" + today + "-" + String(slug || emp).slice(0, 12),
            empSlug: slug, empName: emp, day: today, type: "shift_stop", slot: null,
            at: new Date().toISOString(), reason: "автозакрытие",
          }]),
        }).catch(() => {});
        await notifyOnce("auto_stop", emp, `🏁 Смена закрыта автоматически (забыли нажать «Завершить») — ${emp}`, true);
      }
    }

    if (statusWebhookEnabled) {
      // Ограничиваем число сетевых вызовов за один проход планировщика.
      let attempts = 0;
      for (const event of events) {
        const fio = await resolveFio(String(event.empSlug || ""), String(event.empName || ""));
        const result = await forwardStatus(sb, event, statusText(event, fio), sent);
        if (result === "failed") errors.push("n8n: вебхук не подтвердил доставку статуса");
        if (result !== "skipped" && ++attempts >= 5) break;
      }
    }

    return json({ ok: true, today, sent: out, errors, checked: Object.keys(month.shifts || {}).length,
      personalRecipients: Object.keys(LOGINS).length });
  } catch (e) {
    return json({ ok: false, error: String(e) }, 500);
  }
});
