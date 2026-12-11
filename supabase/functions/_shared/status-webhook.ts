const endpoint = Deno.env.get("OTP_STATUS_WEBHOOK_URL") || "";
const token = Deno.env.get("OTP_STATUS_WEBHOOK_TOKEN") || "";
const from = Date.parse(Deno.env.get("OTP_STATUS_WEBHOOK_FROM") || "");

export const statusWebhookEnabled = endpoint.startsWith("https://") && !endpoint.includes("/webhook-test/") && !!token && Number.isFinite(from);

type StatusEvent = { id?: string; day?: string; at?: string; type?: string; slot?: string; reason?: string };

export function statusText(event: StatusEvent, fio: string) {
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
  try {
    if (sent ? sent.has(id) : (await sb(`otp_time_notices?select=id&id=eq.${encodeURIComponent(id)}`))?.length) {
      return "skipped";
    }
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Token": token, "Idempotency-Key": encodeURIComponent(id) },
      body: JSON.stringify({ text, timestamp: Math.floor(at / 1000) }),
      redirect: "error",
      signal: AbortSignal.timeout(2500),
    });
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
  }
}
