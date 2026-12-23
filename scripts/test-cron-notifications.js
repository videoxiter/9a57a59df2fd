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
  webhook = "", webhookFrom = "2026-12-02T00:00:00Z", webhookReply, functionName = "cron", start = false, delivered = true, state = {},
  noticeReadFail = false, claimFail = false, deliveryMarkFail = false, initialThreads,
  threadWriteFail = false, beforeThreadWrite, beforeNoticeRead } = {}) {
  let handler;
  const name = owner ? "Яковлев Евгений Евгеньевич" : fio;
  const events = [{ id: "break-a", empSlug: "page-test", empName: blankName ? "" : name, day: "2026-12-02",
    type: start ? "shift_start" : "break_start", slot: start ? null : slot, at: new Date(now - minutes * 60000).toISOString() }];
  if (finished) events.push({ ...events[0], id: "end", type: "break_end", at: new Date(now - 1000).toISOString() });
  const notices = state.notices ??= new Map(delivered ? events.map(e => [`2026-12-02:ev:${e.id}:${e.type}:${name}`, { id: `2026-12-02:ev:${e.id}:${e.type}:${name}` }]) : []);
  const messages = state.messages ??= [];
  const threads = state.threads ??= new Map((initialThreads ?? [{ emp: name, message_id: 999 }]).map(row => [row.emp, row]));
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
      if (table === "otp_time_events" || table === "otp_events_with_end") {
        const query = new URL(url).searchParams;
        value = events.filter(event => (!query.get("id") || query.get("id") === "eq." + event.id)
          && (!query.get("type") || query.get("type") === "eq." + event.type)
          && (!query.get("at")?.startsWith("lte.") || Date.parse(event.at) <= Date.parse(query.get("at").slice(4))));
        if (query.get("order") === "at.desc") value = value.slice().sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
        if (query.get("limit")) value = value.slice(0, Number(query.get("limit")));
      }
      if (table === "otp_staff") value = [{ slug: "test", fio: name }];
      if (table === "otp_time_notices") {
        if (init.method === "POST") {
          const claim = init.headers.Prefer?.includes("return=representation");
          if ((claim && claimFail) || (!claim && deliveryMarkFail)) throw new Error("test notice write failure");
          for (const row of JSON.parse(init.body)) {
            if (init.headers.Prefer?.includes("ignore-duplicates") && notices.has(row.id)) continue;
            notices.set(row.id, row);
            if (init.headers.Prefer?.includes("return=representation")) value.push(row);
          }
        } else if (init.method === "DELETE") {
          notices.delete(new URL(url).searchParams.get("id").slice(3));
        } else {
          if (noticeReadFail) throw new Error("test notice read failure");
          await beforeNoticeRead?.(url);
          const filter = new URL(url).searchParams.get("id");
          value = [...notices.values()].filter(row => !filter || filter === "eq." + row.id
            || (filter.startsWith("like.") && row.id.startsWith(filter.slice(5, -1))));
        }
      }
      if (table === "otp_shift_threads") {
        if (init.method === "POST") {
          if (threadWriteFail) throw new Error("test thread write failure");
          await beforeThreadWrite?.();
          for (const row of JSON.parse(init.body)) threads.set(row.emp, row);
        }
        else value = [...threads.values()].filter(row => !new URL(url).searchParams.get("emp")
          || new URL(url).searchParams.get("emp") === "eq." + row.emp);
      }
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
  for (const seconds of [-3600,0,299,300]) {
    const f = fixture({start:true});
    f.events[0].work_until = new Date(now - seconds*1000).toISOString();
    await f.run(); await f.run();
    assert.equal(f.messages.length, seconds === 300 ? 1 : 0);
    if (seconds === 300) assert.match(f.messages[0].text,/5 мин/);
  }
  for (const [begin, early, late] of [
    ["10:02:52.807", "11:01:09.533", "11:03:02"],
    ["10:01:24.842", "10:59:38.846", "11:01:27"],
  ]) {
    const opts = {slot:"lunch", delivered:false, state:{}, webhook:"https://hook.invalid"};
    const cron = fixture(opts), live = fixture({...opts, functionName:"notify"});
    const stamp = time => "2026-12-02T" + time + "Z";
    const start = {...live.events[0], at:stamp(begin), created:stamp("11:00:10")};
    const app = {...start, type:"break_end", id:"tray", at:stamp(late), created:stamp(late)};
    const web = {...app, id:"web", at:stamp(early), created:stamp("11:06:05")};
    live.events.splice(0,1,start,app);
    await live.notify(app);
    live.events.push(web);
    cron.events.splice(0,1,web,app,start);
    await Promise.all([live.notify(web), live.notify(start), cron.run()]);
    assert.equal(live.messages.length, 1, "Один возврат без запоздалого приветствия");
    assert.equal(live.posts.length + cron.posts.length, 1);
    assert.match(live.messages[0].text, /снова в деле/);
  }
  {
    const opts = {delivered:false, state:{}, webhook:"https://hook.invalid"};
    const cron = fixture(opts), live = fixture({...opts,functionName:"notify"});
    const rows = ["absence_start","absence_end","absence_end","absence_start","absence_end"].map((type,i) =>
      ({...live.events[0], type, slot:"absence", id:"a"+i, at:new Date(now-60000+i*5000).toISOString()}));
    for (const f of [cron,live]) f.events.splice(0,1,...rows);
    await Promise.all([live.notify(rows[1]),live.notify(rows[2]),cron.run()]);
    assert.equal(live.messages.length,2,"Два отдельных возврата, один дубль");
    assert.equal(cron.posts.length+live.posts.length,2);
    const late = fixture({slot:"lunch",minutes:55,delivered:false,functionName:"notify"});
    late.events[0].created = new Date(now).toISOString();
    await late.notify(late.events[0]);
    assert.match(late.messages[0].text,/МСК.*задержкой/);
  }
  const state = {};
  const cron = fixture({ start: true, delivered: false, state });
  const notify = fixture({ start: true, delivered: false, state, functionName: "notify" });
  await Promise.all([cron.run(), notify.notify(notify.events[0]), notify.notify(notify.events[0])]);
  assert.equal(state.messages.length, 1, "Один старт одновременно через cron и notify");
  assert.equal(state.messages[0].thread_id, undefined);
  assert.match(state.messages[0].text, /начало смены/);

  const delayedState = {};
  let releaseStart, signalStart;
  const sending = new Promise(resolve => { signalStart = resolve; });
  const heldResponse = new Promise(resolve => { releaseStart = resolve; });
  const delayedNotify = fixture({ start: true, minutes: 2, delivered: false, state: delayedState,
    initialThreads: [], functionName: "notify", reply: body => {
      if (body.text.includes("начало смены")) { signalStart(); return heldResponse; }
      return new Response('{"ok":true,"message_id":322}');
    } });
  const delayedCron = fixture({ start: true, minutes: 2, delivered: false, state: delayedState });
  for (const f of [delayedNotify, delayedCron]) f.events.push({ ...f.events[0], id: "following-break",
    type: "break_start", slot: "tech1", at: new Date(now - 60000).toISOString() });
  const sendingStart = delayedNotify.notify(delayedNotify.events[0]);
  await sending;
  await delayedCron.run();
  assert.equal((await delayedNotify.notify(delayedNotify.events[1])).status, 202);
  assert.equal(delayedState.messages.length, 1, "Перерыв ожидает тред незавершённого начала смены");
  releaseStart(new Response('{"ok":true,"message_id":321}'));
  await sendingStart;
  await delayedCron.run();
  await delayedCron.run();
  assert.equal(delayedState.messages.length, 2);
  assert.equal(delayedState.messages[1].thread_id, 321, "Перерыв отправлен в появившийся тред ровно один раз");

  const noStart = fixture({ minutes: 1, delivered: false, functionName: "notify", initialThreads: [] });
  await noStart.notify(noStart.events[0]);
  assert.equal(noStart.messages.length, 1, "Без сохранённого начала смены сохраняем отправку в канал");
  assert.equal(noStart.messages[0].thread_id, undefined);

  const completedState = {};
  const completedCron = fixture({ start: true, minutes: 2, delivered: true, state: completedState, initialThreads: [] });
  const completedNotify = fixture({ start: true, minutes: 2, delivered: true, state: completedState, functionName: "notify" });
  for (const f of [completedCron, completedNotify]) f.events.push({ ...f.events[0], id: "after-completed-start",
    type: "break_start", slot: "tech1", at: new Date(now - 60000).toISOString() });
  await Promise.all([completedCron.run(), completedNotify.notify(completedNotify.events[1])]);
  assert.equal(completedState.messages.length, 1, "Подтверждённое начало без треда не блокирует статусы");

  const racedState = {};
  const racedNotify = fixture({ start: true, minutes: 2, delivered: false, state: racedState, initialThreads: [],
    functionName: "notify", beforeNoticeRead: url => {
      if (new URL(url).searchParams.get("id") === "like.2026-12-02:ev:break-a:shift_start:*") {
        racedState.threads.set(fio, { emp: fio, message_id: 321 });
        const id = `2026-12-02:ev:break-a:shift_start:${fio}`;
        racedState.notices.set(id, { id });
      }
    } });
  racedNotify.events.push({ ...racedNotify.events[0], id: "after-concurrent-start", type: "break_start", slot: "tech1",
    at: new Date(now - 60000).toISOString() });
  await racedNotify.notify(racedNotify.events[1]);
  assert.equal(racedState.messages.length, 1);
  assert.equal(racedState.messages[0].thread_id, 321, "notify перечитывает тред после подтверждения начала");

  const failedThread = fixture({ start: true, minutes: 2, delivered: false, initialThreads: [],
    functionName: "notify", threadWriteFail: true });
  await failedThread.notify(failedThread.events[0]);
  failedThread.events.push({ ...failedThread.events[0], id: "after-thread-failure", type: "break_start", slot: "tech1",
    at: new Date(now - 60000).toISOString() });
  await failedThread.notify(failedThread.events[1]);
  assert.equal(failedThread.messages.length, 2, "Отказ записи треда сохраняет прежнюю доставку в канал");

  const writingState = {};
  let releaseWrite, signalWrite;
  const writeStarted = new Promise(resolve => { signalWrite = resolve; });
  const heldWrite = new Promise(resolve => { releaseWrite = resolve; });
  const writingNotify = fixture({ start: true, minutes: 2, delivered: false, state: writingState, initialThreads: [],
    functionName: "notify", beforeThreadWrite: () => { signalWrite(); return heldWrite; } });
  const writingCron = fixture({ start: true, minutes: 2, delivered: false, state: writingState });
  for (const f of [writingNotify, writingCron]) f.events.push({ ...f.events[0], id: "while-thread-writing", type: "break_start",
    slot: "tech1", at: new Date(now - 60000).toISOString() });
  const startWriting = writingNotify.notify(writingNotify.events[0]);
  await writeStarted;
  await writingCron.run();
  assert.equal(writingState.messages.length, 1, "До окончания записи треда старта ещё нет отметки доставки");
  releaseWrite(); await startWriting;
  await writingCron.run();
  assert.equal(writingState.messages.length, 2);
  assert.equal(writingState.messages[1].thread_id, 1);

  for (const type of ["break_start", "break_end", "shift_stop", "absence_start", "absence_end"]) {
    const shared = {};
    const cron = fixture({ minutes: 1, delivered: false, state: shared });
    const notify = fixture({ minutes: 1, delivered: false, state: shared, functionName: "notify" });
    cron.events[0].type = notify.events[0].type = type;
    if (type === "absence_start") cron.events[0].reason = notify.events[0].reason = "По заявке — HELP-123456";
    await Promise.all([cron.run(), notify.notify(notify.events[0]), notify.notify(notify.events[0])]);
    assert.equal(shared.messages.length, 1, "Параллельная отправка " + type);
    if (type === "absence_start") assert.match(shared.messages[0].text, /временное отсутствие: По заявке — HELP-123456/);
    assert.equal(shared.messages[0].thread_id, 999, "Сохраняем тред для " + type);
  }

  for (const options of [{ noticeReadFail: true }, { claimFail: true }]) {
    const blocked = fixture({ start: true, delivered: false, functionName: "notify", ...options });
    assert.equal((await blocked.notify(blocked.events[0])).status, 503);
    assert.equal(blocked.messages.length, 0, "Без проверки/резерва сообщения не отправляются");
  }
  const noMark = fixture({ start: true, delivered: false, functionName: "notify", deliveryMarkFail: true });
  await noMark.notify(noMark.events[0]);
  await noMark.notify({ ...noMark.events[0], empName: "Другое написание ФИО" });
  assert.equal(noMark.messages.length, 1, "Резерв предотвращает дубль даже при сбое отметки доставки");

  for (const response of [() => new Response('{"ok":false}', { status: 408 }),
    () => new Response('{"ok":false}', { status: 503 }), () => new Response('invalid JSON')]) {
    const unknown = fixture({ start: true, delivered: false, functionName: "notify", reply: response });
    assert.equal((await unknown.notify(unknown.events[0])).status, 502);
    await unknown.notify(unknown.events[0]);
    assert.equal(unknown.messages.length, 1, "Не повторяем отправку с неопределённым исходом");
  }

  const oldDelivery = fixture({ delivered: true, functionName: "notify" });
  await oldDelivery.notify({ ...oldDelivery.events[0], empName: "Другое написание ФИО" });
  assert.equal(oldDelivery.messages.length, 0, "Учитываем отметку старой версии");

  let reject = true;
  const retry = fixture({ start: true, delivered: false, functionName: "notify",
    reply: () => reject ? new Response('{"ok":false}', { status: 429 }) : new Response('{"ok":true,"message_id":7}') });
  assert.equal((await retry.notify(retry.events[0])).status, 502);
  reject = false;
  assert.equal((await retry.notify(retry.events[0])).status, 200);
  assert.equal(retry.messages.length, 2, "После явного отказа повтор разрешён");

  const uncertain = fixture({ start: true, delivered: false, functionName: "notify", fail: () => true });
  assert.equal((await uncertain.notify(uncertain.events[0])).status, 502);
  assert.equal((await uncertain.notify(uncertain.events[0])).status, 200);
  assert.equal(uncertain.messages.length, 1, "После неопределённого результата повтор заблокирован");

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
    assert.equal([...f.notices.values()].filter(n => ["break_over","back_tech1"].includes(n.kind)).length, 2);
  }
  for (const slot of ["tech1","tech2","lunch"]) {
    const limit = slot === "lunch" ? 60 : 15;
    const exact = fixture({slot,minutes:limit});
    await exact.run();
    assert.equal(exact.messages.length,0);
    for (const delta of [11630,39999,40000,40001]) {
      const boundary = fixture({slot});
      boundary.events[0].at = new Date(now - limit*60000 - delta).toISOString();
      await boundary.run();
      assert.equal(boundary.messages.length, delta > 40000 ? 2 : 0, slot + " " + delta);
    }
    const late = fixture({slot,minutes:limit + 52/60});
    await late.run();
    assert.match(late.messages[0].text,/сверх допуска 0 мин 12 сек/);
    const end = {...late.events[0],id:"back",type:"break_end",at:new Date(now-12000).toISOString()};
    late.events.push(end);
    late.notices.set(`2026-12-02:ev:back:break_end:${fio}`,{id:`2026-12-02:ev:back:break_end:${fio}`});
    await late.run(); await late.run();
    const corrections = late.messages.filter(row => row.text.includes("Превышения нет"));
    assert.equal(corrections.length,2);
    assert.equal(corrections[0].thread_id,1);
    assert.equal(corrections[1].login,"test-login");
    const real = fixture({slot,minutes:limit+1});
    await real.run();
    real.events.push({...end,at:new Date(now-1000).toISOString()});
    await real.run();
    await real.run();
    assert.equal(real.messages.some(row => row.text.includes("Превышения нет")),false);
    const finals = real.messages.filter(row => row.text.includes("Превышение подтверждено"));
    assert.equal(finals.length,2);
    assert.equal(finals[0].thread_id,1);
    assert.equal(finals[1].login,"test-login");
    assert.match(finals[0].text,/0 мин 19 сек/);
  }
  // 22.12.2026. Сохраняем реальные интервалы относительно тестовых часов.
  const alertAt = Date.parse("2026-12-22T11:01:02.694+03:00");
  const relative = time => now + Date.parse("2026-12-22T" + time + "+03:00") - alertAt;
  const delayed = fixture();
  delayed.events[0].at = new Date(relative("10:45:10.378")).toISOString();
  await delayed.run();
  assert.equal(delayed.messages.length, 2);
  delayed.events.push({...delayed.events[0],id:"late-receipt",type:"break_end",
    at:new Date(relative("10:59:24.587")).toISOString(),created:new Date(relative("11:06:04.375")).toISOString()});
  delayed.notices.set(`2026-12-02:ev:late-receipt:break_end:${fio}`,{id:`2026-12-02:ev:late-receipt:break_end:${fio}`});
  await delayed.run(); await delayed.run();
  assert.equal(delayed.messages.length, 4);
  assert.match(delayed.messages[2].text,/14 мин 14,209 сек/);
  assert.equal(delayed.messages[2].thread_id,1);
  assert.equal(delayed.messages[3].login,"test-login");

  const actual = fixture();
  actual.events[0].at = new Date(now - 960291).toISOString();
  await actual.run();
  actual.events.push({...actual.events[0],id:"later",type:"break_end",at:new Date(now-48661).toISOString(),
    created:new Date(now+627405).toISOString()});
  actual.notices.set(`2026-12-02:ev:later:break_end:${fio}`,{id:`2026-12-02:ev:later:break_end:${fio}`});
  await Promise.all([actual.run(),actual.run()]);
  await actual.run();
  assert.equal(actual.messages.length,4);
  assert.match(actual.messages[2].text,/15 мин 11,630 сек/);
  assert.match(actual.messages[3].text,/Превышения нет/);
  const lostFinal = fixture({minutes:16,fail: body => body.text.includes("Превышения нет")});
  await lostFinal.run();
  lostFinal.events.push({...lostFinal.events[0],id:"back",type:"break_end",at:new Date(now-60000).toISOString()});
  lostFinal.notices.set(`2026-12-02:ev:back:break_end:${fio}`,{id:`2026-12-02:ev:back:break_end:${fio}`});
  await lostFinal.run();
  await lostFinal.run();
  assert.equal(lostFinal.messages.filter(m => m.text.includes("Превышения нет")).length,2,
    "Ровно 15 минут, потеря ответа после приёма обоих итогов не вызывает повтор");
  const simultaneous = fixture();
  await Promise.all([simultaneous.run(),simultaneous.run()]);
  assert.equal(simultaneous.messages.length,2);
  const during = fixture({beforeNoticeRead: () => {
    if (during.events.length === 1) during.events.push({...during.events[0],type:"break_end",id:"on-time",at:new Date(now-61000).toISOString()});
  }});
  await during.run();
  assert.equal(during.messages.length,0);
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
