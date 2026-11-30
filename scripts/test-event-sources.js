/* Локальная проверка записи и разграничения доступа к источникам событий. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { stripTypeScriptTypes } = require("node:module");
const code = stripTypeScriptTypes(fs.readFileSync("supabase/functions/api/index.ts", "utf8"));
const browserAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36 Edg/131.0";
let handler, admin = false, calls = [];
const event = { id: "example-event", empSlug: "example", type: "shift_start", at: "2026-11-30T06:00:00Z", day: "2026-11-30" };
const response = data => new Response(JSON.stringify(data), { status: 200 });
vm.runInNewContext(code, {
  Deno: {
    env: { get: key => ({ SUPABASE_URL: "https://example.invalid", SUPABASE_SERVICE_ROLE_KEY: "example-key" })[key] },
    serve: fn => { handler = fn; },
  },
  Response, Request, console,
  fetch: async (url, options = {}) => {
    const body = options.body ? JSON.parse(options.body) : null;
    calls.push({ url, body });
    if (url.includes("/otp_sessions?")) return response([{ slug: "example" }]);
    if (url.includes("/otp_staff?")) return response([{ is_admin: admin, active: true }]);
    if (url.endsWith("/rpc/otp_events_insert_with_sources")) return response(body.p_rows);
    if (url.endsWith("/rpc/otp_event_sources_get")) return response([{ event_id: event.id, source: { kind: "app", host: "TEST-PC" } }]);
    if (url.includes("/otp_time_events?")) return response([event]);
    throw Error("Неожиданный запрос " + url);
  },
});
async function api(payload) {
  calls = [];
  return handler(new Request("https://example.invalid/functions/v1/api", {
    method: "POST", headers: { "Content-Type": "application/json", "User-Agent": browserAgent },
    body: JSON.stringify({ token: "11111111-1111-1111-1111-111111111111", ...payload }),
  }));
}
(async () => {
  let result = await api({ path: "otp_time_events", method: "POST", body: [event],
    event_sources: { [event.id]: { kind: "web", userAgent: browserAgent } } });
  assert.equal(result.status, 200);
  let insert = calls.find(call => call.url.endsWith("/rpc/otp_events_insert_with_sources"));
  assert.equal(insert.body.p_sources[event.id].browser, "Edge");
  assert.equal(insert.body.p_sources[event.id].device, "ПК");
  result = await api({ path: "otp_time_events", method: "POST", body: [event], client: { kind: "app", host: "<TEST-PC>", os: "Windows" } });
  insert = calls.find(call => call.url.endsWith("/rpc/otp_events_insert_with_sources"));
  assert.equal(insert.body.p_sources[event.id].host, "<TEST-PC>");
  assert.equal(insert.body.p_sources[event.id].kind, "app");
  await api({ path: "otp_time_events", method: "POST", body: [event], device: "old-app-device" });
  insert = calls.find(call => call.url.endsWith("/rpc/otp_events_insert_with_sources"));
  assert.equal(insert.body.p_sources[event.id].kind, "app");
  result = await api({ path: "otp_time_events", method: "POST", body: [{ ...event, empSlug: "someone-else" }] });
  assert.equal(result.status, 403);
  assert.ok(!calls.some(call => call.url.endsWith("/rpc/otp_events_insert_with_sources")));
  result = await api({ path: "otp_time_events?select=*", method: "GET" });
  assert.equal((await result.json())[0].source, undefined);
  assert.ok(!calls.some(call => call.url.endsWith("/rpc/otp_event_sources_get")));
  result = await api({ path: "otp_event_sources", method: "GET" });
  assert.equal(result.status, 403);
  admin = true;
  result = await api({ path: "otp_time_events?select=*", method: "GET" });
  assert.equal((await result.json())[0].source.host, "TEST-PC");

  let packet;
  const browserContext = {
    window: { OTP_CLOUD_CFG: { url: "https://example.invalid", key: "public-test-key" } },
    localStorage: { getItem: () => "example-session" },
    fetch: async (_url, options) => { packet = JSON.parse(options.body); return response([]); },
  };
  vm.runInNewContext(fs.readFileSync("assets/js/auth.js", "utf8"), browserContext);
  const queued = { ...event, _source: { kind: "web", userAgent: browserAgent } };
  await browserContext.window.OTP_AUTH.api("example", "otp_time_events", "POST", [queued]);
  assert.equal(packet.body[0]._source, undefined);
  assert.equal(packet.event_sources[event.id].userAgent, browserAgent);
  assert.ok(queued._source, "Источник должен сохраниться в локальной очереди");
  console.log("Источники событий: запись, очередь, старое приложение и доступ руководителя проверены.");
})().catch(error => { console.error(error); process.exitCode = 1; });
