/* Локальная проверка записи и разграничения доступа к источникам событий. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { execFileSync } = require("node:child_process");
const { stripTypeScriptTypes } = require("node:module");
const code = stripTypeScriptTypes(fs.readFileSync("supabase/functions/api/index.ts", "utf8"));
const browserAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36 Edg/131.0";
let handler, admin = false, canSync = false, sessionSlug = "example", calls = [];
const event = { id: "example-event", empSlug: "example", type: "shift_start", at: "2026-11-30T06:00:00Z", day: "2026-11-30" };
const response = data => new Response(JSON.stringify(data), { status: 200 });
vm.runInNewContext(code, {
  Deno: {
    env: { get: key => ({ SUPABASE_URL: "https://example.invalid", SUPABASE_SERVICE_ROLE_KEY: "example-key" })[key] },
    serve: fn => { handler = fn; },
  },
  Response, Request, AbortSignal, console,
  fetch: async (url, options = {}) => {
    const body = options.body ? JSON.parse(options.body) : null;
    calls.push({ url, body });
    if (url.includes("/otp_sessions?")) return response([{ slug: sessionSlug }]);
    if (url.includes("select=slug,page_hash,fio")) return response([{ slug: "example", page_hash: "example-page", fio: "Тест" }]);
    if (url.includes("/otp_staff?")) return response([{ is_admin: admin, active: true, can_sync: canSync }]);
    if (url.includes("/otp_devices?")) return response(url.includes("device=eq.test-device") ? [{ device: "test-device" }] : []);
    if (url.includes("/otp_requests?")) return response([]);
    if (url.endsWith("/rpc/otp_events_insert_with_sources")) return response(body.p_rows);
    if (url.endsWith("/functions/v1/cron")) return response({delivery:"sent"});
    if (url.endsWith("/rpc/otp_status_delegate") && body.p_action==="set_end") return response({ok:true,endRevision:"abc",delivery:"pending"});
    if (url.endsWith("/rpc/otp_status_delegate")) return response({ ok: true, actions: ["shift_start", "break_end", "absence_end"] });
    if (url.endsWith("/rpc/otp_event_sources_get")) return response([{ event_id: event.id, source: { kind: "app", host: "TEST-PC" } }]);
    if (url.includes("/otp_events_with_end?")) return response([{...event,work_until:"2026-12-23T15:54:00Z"}]);
    if (url.includes("/otp_time_events?")) return response([event]);
    throw Error("Неожиданный запрос " + url);
  },
});
async function api(payload, agent = browserAgent, headers = {}) {
  calls = [];
  return handler(new Request("https://example.invalid/functions/v1/api", {
    method: "POST", headers: { "Content-Type": "application/json", "User-Agent": agent, ...headers },
    body: JSON.stringify({ token: "11111111-1111-1111-1111-111111111111", ...payload }),
  }));
}
(async () => {
  const roster = { path: "now_board_staff", method: "GET" };
  assert.equal((await api(roster)).status, 403);
  sessionSlug = "bolgov";
  assert.deepEqual(await (await api(roster)).json(), [{ slug: "example", page_hash: "example-page", fio: "Тест" }]);
  assert.equal((await api({ path: "now_board_staff?select=*", method: "GET" })).status, 400);
  assert.equal((await api({ path: "now_board_staff", method: "POST" })).status, 400);
  sessionSlug = "frolov";
  canSync = true;
  assert.equal((await api(roster)).status, 200);
  canSync = false;
  sessionSlug = "example";

  const delegated = { path: "now_board_action", method: "POST", body: { target: "example", actor: "admin" } };
  assert.equal((await api(delegated)).status, 403);
  assert.ok(!calls.some(call => call.url.endsWith("/rpc/otp_status_delegate")));
  for (const actor of ["frolov", "bolgov", "admin"]) {
    sessionSlug = actor;
    admin = actor === "admin";
    assert.equal((await api(delegated)).status, 200);
    assert.equal(calls.find(call => call.url.endsWith("/rpc/otp_status_delegate")).body.p_actor, actor);
  }
  sessionSlug = "frolov";
  admin = false;
  const receipt = await api({...delegated, body:{target:"eliseev",action:"set_end",reason:"18:54"}});
  assert.equal((await receipt.json()).delivery,"sent");
  const delegatedLinux = "Mozilla/5.0 (X11; Linux x86_64) Firefox/140";
  assert.deepEqual((await (await api(delegated, delegatedLinux)).json()).actions, ["absence_end"]);
  assert.equal((await api({ ...delegated, body: { target: "example", action: "shift_start" } }, delegatedLinux)).status, 403);
  assert.ok(!calls.some(call => call.url.endsWith("/rpc/otp_status_delegate")));
  sessionSlug = "example";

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
  result = await api({ path: "otp_time_events?select=*&day=eq.2026-12-23", method: "GET" });
  assert.equal((await result.json())[0].work_until, "2026-12-23T15:54:00Z");
  result = await api({ path: "otp_event_sources", method: "GET" });
  assert.equal(result.status, 403);
  admin = true;
  result = await api({ path: "otp_time_events?select=*", method: "GET" });
  assert.equal((await result.json())[0].source.host, "TEST-PC");

  let packet;
  const browserContext = {
    performance,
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
  admin = false;
  const phone = "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36";
  for (const agent of [phone, "Mozilla/5.0 (iPhone) Safari/605.1"] ) {
    for (const type of ["shift_start", "shift_stop", "break_start", "break_end", "absence_end", "unknown_event"]) {
      result = await api({ path: "otp_time_events", method: "POST", body: [{ ...event, type }] }, agent);
      assert.equal(result.status, 403, agent + ": " + type);
      assert.ok(!calls.some(call => call.url.endsWith("/rpc/otp_events_insert_with_sources")));
    }
  }
  const computers = [browserAgent, "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) Version/18.0 Safari/605.1.15",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) Chrome/131.0 Safari/537.36",
    "Mozilla/5.0 (iPad) Mobile Safari/605.1",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X) Mobile/15E148 Safari/604.1", "Mozilla/5.0 (Linux; Android 15; Tablet) Safari/537.36"];
  for (const agent of computers) {
    for (const type of ["shift_start", "shift_stop", "break_start", "break_end", "absence_start", "absence_end"]) {
      result = await api({ path: "otp_time_events", method: "POST", body: [{ ...event, type }] }, agent);
      assert.equal(result.status, 200, "Браузер компьютера/планшета: " + agent + ": " + type);
    }
    result = await api({ path: "otp_requests?empSlug=eq.example&id=eq.test", method: "PATCH", body: { to: "12:00" } }, agent);
    assert.equal(result.status, 200, "Возврат из увольнительной: " + agent);
  }
  const linux = "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0";
  for (const type of ["shift_start", "break_end", "break_start", "shift_stop", "absence_end"]) {
    result = await api({ path: "otp_time_events", method: "POST", body: [{ ...event, type }] }, linux);
    const blocked = type === "shift_start" || type === "break_end";
    assert.equal(result.status, blocked ? 403 : 200, "Linux: " + type);
    if (blocked) {
      assert.equal((await result.json()).error, "linux_action_unavailable");
      assert.ok(!calls.some(call => call.url.endsWith("/rpc/otp_events_insert_with_sources")));
    }
  }
  result = await api({ path: "otp_time_events", method: "POST", body: [
    { ...event, type: "absence_start" }, { ...event, id: "linux-queued", type: "break_end", slot: "lunch" },
  ], device: "test-device", client: { kind: "app", os: "Windows" },
  event_sources: { "linux-queued": { userAgent: browserAgent } } }, linux);
  assert.equal((await result.json()).error, "linux_action_unavailable");
  assert.ok(!calls.some(call => call.url.endsWith("/rpc/otp_events_insert_with_sources")));
  result = await api({ path: "otp_time_events", method: "POST", body: [event] },
    "Mozilla/5.0 Chrome/131.0", { "sec-ch-ua-platform": '"Linux"' });
  assert.equal((await result.json()).error, "linux_action_unavailable");
  for (const type of ["absence_start"]) {
    result = await api({ path: "otp_time_events", method: "POST", body: [{ ...event, type }] }, phone);
    assert.equal(result.status, 200, "Начало паузы доступно: " + type);
  }
  result = await api({ path: "otp_time_events", method: "POST", body: [
    { ...event, type: "absence_start" }, { ...event, id: "queued-stop", type: "break_start", slot: "lunch" },
  ], event_sources: { "queued-stop": { userAgent: browserAgent } } }, phone);
  assert.equal(result.status, 403, "Смешанная старая очередь отклоняется целиком");
  assert.ok(!calls.some(call => call.url.endsWith("/rpc/otp_events_insert_with_sources")));
  for (const type of ["shift_start", "shift_stop", "break_start", "break_end", "absence_end"]) {
    result = await api({ path: "otp_time_events", method: "POST", body: [{ ...event, type }] });
    assert.equal(result.status, 200, "Windows продолжает работать: " + type);
    result = await api({ path: "otp_time_events", method: "POST", body: [{ ...event, type }],
      device: "test-device", client: { kind: "app", os: "Windows" } }, phone);
    assert.equal(result.status, 403, "Подмена client не разрешает: " + type);
  }
  result = await api({ path: "otp_time_events", method: "POST", body: [event], client: { kind: "app", os: "Windows" }, device: "test-device" }, phone);
  assert.equal(result.status, 403, "Телефон не может обойти ограничение через client.kind или device");
  result = await api({ path: "otp_time_events", method: "POST", body: [event], event_sources: { [event.id]: { userAgent: browserAgent } } }, phone);
  assert.equal(result.status, 403, "Источник старого события не определяет текущую платформу");
  result = await api({ path: "otp_time_events", method: "POST", body: [event] }, browserAgent, { "sec-ch-ua-mobile": "?1" });
  assert.equal(result.status, 403);
  result = await api({ path: "otp_time_events", method: "POST", body: [event], device: "test-device" }, "Python-urllib/3.13");
  assert.equal(result.status, 200, "Старое приложение с подтверждённым устройством продолжает работать");
  assert.ok(calls.some(call => call.url.includes("/otp_devices?")));
  result = await api({ path: "otp_time_events", method: "POST", body: [event], client: { kind: "app", os: "Windows" } }, "Python-urllib/3.13");
  assert.equal(result.status, 403, "Заявление app без устройства не даёт разрешения");
  result = await api({ path: "otp_requests?empSlug=eq.example&id=eq.test", method: "PATCH", body: { to: "12:00" } }, phone);
  assert.equal(result.status, 403);
  result = await api({ path: "otp_requests?empSlug=eq.example&id=eq.test", method: "PATCH", body: { to: "12:00" } });
  assert.equal(result.status, 200);
  const packets = JSON.parse(execFileSync(process.env.OTP_TEST_PYTHON || (process.platform === "win32" ? "python" : "python3"),
    ["-B", "scripts/test_tray_actions.py", "--packets"], { encoding: "utf8", env: { ...process.env, PYTHONIOENCODING: "utf-8" } }));
  for (const packet of packets) {
    const type = packet.body[0].type;
    result = await api(packet, "Python-urllib/3.13");
    assert.equal(result.status, 200, "Пакет настоящего приложения: " + type);
    assert.ok(calls.some(call => call.url.includes("/rpc/otp_events_insert_with_sources")));
    if (type !== "absence_start") assert.ok(calls.some(call => call.url.includes("/otp_devices?")));
    result = await api({ ...packet, client: undefined }, "Python-urllib/3.13");
    assert.equal(result.status, 200, "Совместимость старого приложения: " + type);
    result = await api({ ...packet, device: "unknown-device" }, "Python-urllib/3.13");
    assert.equal(result.status, type === "absence_start" ? 200 : 403, "Незарегистрированное устройство: " + type);
    for (const ua of [phone, "Mozilla/5.0 (iPhone) Safari/605.1"]) {
      result = await api(packet, ua);
      assert.equal(result.status, type === "absence_start" ? 200 : 403, "Тот же пакет со смартфона: " + type);
      if (type !== "absence_start") assert.ok(!calls.some(call => call.url.includes("/rpc/otp_events_insert_with_sources")));
    }
  }
  console.log("12 настоящих пакетов приложения: зарегистрированное/чужое устройство, старый клиент, Android и iPhone проверены.");
  console.log("Источники событий: запись, очередь, старое приложение и доступ руководителя проверены.");
  console.log("Ограничение платформы: Windows, смартфоны, планшеты, Mac/Linux, Client Hints, пакеты и приложение проверены.");
})().catch(error => { console.error(error); process.exitCode = 1; });
