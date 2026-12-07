/* Реальный обработчик cron, изолированные база/Яндекс; Node 22+, без секретов и сети. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { stripTypeScriptTypes } = require("node:module");
const shared = fs.readFileSync("supabase/functions/_shared/status-webhook.ts", "utf8").replace(/^export /gm, "");
const source = name => stripTypeScriptTypes(shared + "\n" + fs.readFileSync(`supabase/functions/${name}/index.ts`, "utf8")
  .replace(/^import .*status-webhook\.ts";\r?\n/m, ""));
const now = Date.parse("2026-12-02T12:00:00Z"), fio = "Тестовый Сотрудник";
class Clock extends Date {
  constructor(...args) { super(...(args.length ? args : [now])); }
  static now() { return now; }
}
function fixture({ slot = "tech1", minutes = 16, login = "test-login", extraLogin = null, reply, fail, blankName = false, finished = false, owner = false,
  webhook = "", webhookFrom = "2026-12-02T00:00:00Z", webhookReply, functionName = "cron" } = {}) {
  let handler;
  const name = owner ? "Яковлев Евгений Евгеньевич" : fio;
  const events = [{ id: "break-a", empSlug: "page-test", empName: blankName ? "" : name, day: "2026-12-02",
    type: "break_start", slot, at: new Date(now - minutes * 60000).toISOString() }];
  if (finished) events.push({ ...events[0], id: "end", type: "break_end", at: new Date(now - 1000).toISOString() });
  const notices = new Map(events.map(e => [`2026-12-02:ev:${e.id}:${e.type}:${name}`, { id: `2026-12-02:ev:${e.id}:${e.type}:${name}` }]));
  const messages = [];
  const posts = [];
  vm.runInNewContext(source(functionName), {
    Deno: { env: { get: key => ({ SUPABASE_URL: "https://db.invalid", SUPABASE_SERVICE_ROLE_KEY: "test",
      YANDEX_BOT_TOKEN: "test", DISCO_CHAT_ID: "channel", TEAM_LOGINS: JSON.stringify(login ? { [name]: login } : {}),
      TEAM_LOGINS_EXTRA: extraLogin ? JSON.stringify({ [name]: extraLogin }) : undefined,
      OTP_STATUS_WEBHOOK_URL: webhook, OTP_STATUS_WEBHOOK_TOKEN: "test-secret", OTP_STATUS_WEBHOOK_FROM: webhookFrom })[key] },
    serve: fn => { handler = fn; } },
    Date: Clock, Response, AbortSignal, console,
    fetch: async (url, init = {}) => {
      if (url === webhook) {
        posts.push({ ...init, body: JSON.parse(init.body) });
        return webhookReply?.() || new Response(null, { status: 204 });
      }
      if (url.includes("messenger.yandex")) {
        const body = JSON.parse(init.body); messages.push(body);
        if (fail && fail(body)) throw new Error("network timeout");
        if (reply) return reply(body);
        return new Response(JSON.stringify({ ok: true, message_id: messages.length }));
      }
      const table = new URL(url).pathname.split("/").at(-1);
      let value = [];
      if (table === "otp_schedule_cache") value = [{ doc: { team: [{ fio: name }], schedule: { months: {} } } }];
      if (table === "otp_time_events") value = url.includes("day=eq.") ? events :
        events.filter(event => new URL(url).searchParams.get("id") === "eq." + event.id);
      if (table === "otp_staff") value = [{ slug: "test", fio: name }];
      if (table === "otp_time_notices") {
        if (init.method === "POST") for (const row of JSON.parse(init.body)) notices.set(row.id, row);
        else {
          const filter = new URL(url).searchParams.get("id");
          value = [...notices.values()].filter(row => !filter || filter === "eq." + row.id
            || (filter.startsWith("like.") && row.id.startsWith(filter.slice(5, -1))));
        }
      }
      if (table === "otp_shift_threads") value = [{ emp: name, message_id: 999 }];
      return new Response(JSON.stringify(value));
    },
  });
  return { events, messages, posts, notices, notify: event => handler(new Request("https://db.invalid/notify", {
    method: "POST", body: JSON.stringify({ event }),
  })), health: async () => (await handler({ method: "GET" })).json(), run: async () => {
    const response = await handler(); const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body)); return body;
  } };
}
(async () => {
  for (const slot of ["tech1", "tech2", "lunch"]) {
    const f = fixture({ slot, minutes: slot === "lunch" ? 61 : 16 });
    await f.run();
    assert.equal(f.messages.length, 2);
    assert.equal(f.messages[0].chat_id, "channel");
    assert.equal(f.messages[0].thread_id, undefined);
    assert.equal(f.messages[1].login, "test-login");
    assert.equal(f.messages[1].chat_id, undefined);
    assert.equal(f.messages[1].thread_id, undefined);
    await f.run();
    assert.equal(f.messages.length, 2, "повторный запуск не дублирует превышение");
    f.events[0].id = "break-b";
    f.notices.set(`2026-12-02:ev:break-b:break_start:${fio}`, { id: `2026-12-02:ev:break-b:break_start:${fio}` });
    await f.run(); assert.equal(f.messages.length, 4, "новый перерыв получает свои уведомления");
  }
  for (const options of [{ minutes: 14.99 }, { slot: "lunch", minutes: 59.99 }, { finished: true }, { owner: true }]) {
    const f = fixture(options); await f.run(); assert.equal(f.messages.length, 0);
  }
  const noLogin = fixture({ login: null });
  const missing = await noLogin.run();
  assert.equal(noLogin.messages.length, 1);
  assert.ok(missing.errors.some(error => error.includes("TEAM_LOGINS")));
  assert.equal([...noLogin.notices.values()].filter(n => n.kind === "back_tech1").length, 0);
  const extra = fixture({ login: null, extraLogin: "test-extra" });
  const health = await extra.health();
  assert.equal(health.personalRecipients, 1);
  assert.equal(health.missingPersonalRecipients.length, 0);
  assert.equal(extra.messages.length, 0, "Диагностика не отправляет сообщения");
  assert.ok(!JSON.stringify(health).includes("test-extra"));
  await extra.run(); assert.equal(extra.messages[1].login, "test-extra");
  const uuid = fixture({ login: "id:qa-user" }); await uuid.run();
  assert.equal(uuid.messages[1].user_id, "qa-user");
  const blank = fixture({ blankName: true }); await blank.run();
  assert.match(blank.messages[0].text, /Тестовый Сотрудник/);
  assert.equal(blank.messages[1].login, "test-login");
  for (const route of ["login", "chat_id"]) {
    let failing = true;
    const f = fixture({ fail: body => failing && body[route] });
    assert.equal((await f.run()).errors.length, 1);
    failing = false; await f.run();
    assert.equal(f.messages.length, 3, "повторяется только неудавшийся адрес доставки");
    assert.equal(f.messages.filter(body => body[route]).length, 2);
  }
  for (const bad of [() => new Response("{}"), () => new Response('{"ok":true}', { status: 503 })]) {
    let failing = true;
    const f = fixture({ reply: () => failing ? bad() : new Response('{"ok":true,"message_id":1}') });
    assert.equal((await f.run()).errors.length, 2);
    assert.equal([...f.notices.values()].filter(n => n.kind).length, 0);
    failing = false; await f.run();
    assert.equal([...f.notices.values()].filter(n => n.kind).length, 2);
  }
  console.log("cron: канал без треда + личное, лимиты 15/60, отдельные перерывы, повторы/ошибки и идентификация проверены.");
  const webhook = "https://n8n.invalid/webhook/otp-status";
  let unavailable = true;
  const fallback = fixture({ webhook, webhookReply: () => unavailable ? new Response(null, { status: 503 }) : null });
  assert.equal((await fallback.health()).statusWebhookConfigured, true);
  await fallback.run();
  assert.equal(fallback.messages.length, 2, "Сбой n8n не блокирует ДисКо");
  unavailable = false;
  await fallback.run();
  await fallback.run();
  assert.equal(fallback.posts.length, 2, "После 503 повтор, после 204 отметка доставки");
  const post = fallback.posts[1];
  assert.equal(post.headers["X-Token"], "test-secret");
  assert.equal(post.redirect, "error");
  assert.equal(post.headers["Idempotency-Key"], fallback.posts[0].headers["Idempotency-Key"]);
  assert.deepEqual(post.body, { text: `☕ ${fio} — технологический перерыв №1`, timestamp: (now - 16 * 60000) / 1000 });
  const instant = fixture({ webhook, functionName: "notify" });
  await instant.notify({ ...instant.events[0], empName: "Подставное имя", at: new Date(now).toISOString() });
  await instant.notify(instant.events[0]);
  assert.deepEqual(instant.posts.map(call => call.body), [post.body], "Мгновенный путь читает базу и работает независимо от отметки ДисКо");
  assert.equal(instant.messages.length, 0);
  for (const options of [{ webhook: webhook.replace("/webhook/", "/webhook-test/") }, { webhook, webhookFrom: "2026-12-02T12:00:00Z" }]) {
    const disabled = fixture(options);
    await disabled.run();
    assert.equal(disabled.posts.length, 0, "Тестовый адрес и события до подключения не используются");
  }
  console.log("n8n: сохранённое событие, время, заголовок, повтор и независимость доставки проверены.");
})().catch(error => { console.error(error); process.exitCode = 1; });
