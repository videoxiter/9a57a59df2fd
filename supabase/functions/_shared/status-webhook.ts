const endpoint = Deno.env.get("OTP_STATUS_WEBHOOK_URL") || "";
const token = Deno.env.get("OTP_STATUS_WEBHOOK_TOKEN") || "";
const from = Date.parse(Deno.env.get("OTP_STATUS_WEBHOOK_FROM") || "");

export const statusWebhookEnabled = endpoint.startsWith("https://") && !endpoint.includes("/webhook-test/") && !!token && Number.isFinite(from);

type StatusEvent = { obsolete?: boolean; created?: string; id?: string; day?: string; at?: string; type?: string; slot?: string; reason?: string };

// Одна хронология одного сотрудника за день. Исходные строки остаются для аудита.
// Время берём по первому действию, ключ доставки — по первой записи в базе.
export function statusTimeline(rows: any[]) {
  const groups = new Map<string, any[]>();
  let away = 0, absent = false, shift = 0, stopped = false;
  const ordered = rows.slice().sort((a,b) => Date.parse(a.at) - Date.parse(b.at)
    || String(a.id).localeCompare(String(b.id)));
  for (const e of ordered) {
    if (e.type === "shift_start" && stopped) { shift++; stopped = absent = false; }
    if (e.type === "shift_stop") stopped = true;
    if (e.type === "absence_start" && !absent) { away++; absent = true; }
    if (e.type === "absence_end") absent = false;
    const slot = e.type.startsWith("absence_") ? away :
      e.type.startsWith("break_") ? (e.slot || "break") : "";
    const key = [shift, e.type, slot].join("|");
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(e);
  }
  const events = Array.from(groups.values(), group => {
    const first = group.slice().sort((a,b) =>
      Date.parse(a.created || a.at) - Date.parse(b.created || b.at)
      || String(a.created || a.at).localeCompare(String(b.created || b.at))
      || String(a.id).localeCompare(String(b.id)))[0];
    return { ...group[0], id:first.id, aliases:group.map(e => e.id), sources:group.map(e => ({id:e.id, at:e.at})), obsolete:false };
  });
  events.forEach((event,i) => {
    if (event.type === "break_start" || event.type === "absence_start") {
      event.obsolete = events.slice(i+1).some(next => next.type === "shift_stop" ||
        (event.type === "absence_start" ? next.type === "absence_end" :
          next.type === "break_end" && event.slot === next.slot));
    }
  });
  return events;
}

export function statusText(event: StatusEvent, fio: string) {
  if (event.obsolete) return "";
  const time = Date.parse(event.at || "");
  if (Date.parse(event.created || "") - time > 300000 &&
      (event.type === "break_start" || event.type === "absence_start")) {
    const name = event.type === "absence_start" ? "отсутствие" : event.slot === "lunch" ? "обед" : "перерыв";
    return `🕘 ${fio} — ${name} с ${new Date(time + 10800000).toISOString().slice(11,19)} МСК. Отметка поступила с задержкой.`;
  }
  const slots: Record<string, string> = { tech1: "технологический перерыв №1", tech2: "технологический перерыв №2" };
  switch (event.type) {
    case "shift_start": return `🚀 ${fio} — начало смены`;
    case "shift_stop": return `🏁 ${fio} — смена завершена`;
    case "break_start": return event.slot === "lunch"
      ? `🍽️ Обеденный перерыв — ${fio}, приятного аппетита!`
      : `☕ ${fio} — ${slots[event.slot || ""] || "перерыв"}`;
    case "break_end": return `✅ ${fio} — снова в деле`;
    case "absence_start": return `🚶 ${fio} — временное отсутствие${event.reason?.trim() ? ": " + event.reason.trim() : ""}`;
    case "absence_end": return `✅ ${fio} — вернулся`;
    default: return "";
  }
}

type Database = (path: string, init?: RequestInit) => Promise<any>;

export async function claimDiscoEvent(sb: Database, day: string, eventId: string, type: string, fio: string) {
  const id = `${day}:disco-event:${eventId}:${type}`;
  const claimed = await sb("otp_time_notices?on_conflict=id", {
    method: "POST",
    headers: { Prefer: "resolution=ignore-duplicates,return=representation" },
    body: JSON.stringify([{ id, day, kind: "disco_claim", emp: fio }]),
  });
  return Array.isArray(claimed) && claimed.length === 1 ? id : null;
}

export async function releaseDiscoEvent(sb: Database, claim: string) {
  await sb(`otp_time_notices?id=eq.${encodeURIComponent(claim)}`, { method: "DELETE" });
}

export async function forwardStatus(sb: Database, event: StatusEvent, text: string, sent?: Set<string>) {
  const at = Date.parse(event.at || "");
  if (!statusWebhookEnabled || !text || !event.id || !event.day || !Number.isFinite(at) || at < from) return "skipped";
  const id = `${event.day}:n8n-status:${event.id}`;
  const claim = id + ":claim";
  let reserved = false, accepted = false;
  try {
    if (sent ? sent.has(id) : (await sb(`otp_time_notices?select=id&id=eq.${encodeURIComponent(id)}`))?.length) {
      return "skipped";
    }
    const rows = await sb("otp_time_notices?on_conflict=id", {
      method:"POST", headers:{Prefer:"resolution=ignore-duplicates,return=representation"},
      body:JSON.stringify([{id:claim, day:event.day, kind:"n8n_status_claim", emp:""}]),
    });
    if (!Array.isArray(rows) || !rows.length) return "skipped";
    reserved = true;
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Token": token, "Idempotency-Key": encodeURIComponent(id) },
      body: JSON.stringify({ text, timestamp: Math.floor(at / 1000) }),
      redirect: "error",
      signal: AbortSignal.timeout(2500),
    });
    accepted = response.ok;
    await response.body?.cancel();
    if (!response.ok) return "failed";
    await sb("otp_time_notices", {
      method: "POST",
      headers: { Prefer: "resolution=ignore-duplicates,return=minimal" },
      body: JSON.stringify([{ id, day: event.day, kind: "n8n_status", emp: "" }]),
    });
    sent?.add(id);
    return "sent";
  } catch {
    return "failed";
  } finally {
    if (reserved && !accepted) await releaseDiscoEvent(sb, claim).catch(() => {});
  }
}
