/* Проверка стартовой. В сеть допускаются только общедоступные статические файлы
   при OTP_START_LIVE=1. Вход, статусы, уведомления и диагностика изолированы. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require(process.env.OTP_PLAYWRIGHT || "playwright");
const root = process.env.OTP_QA_DATA_ROOT || process.cwd();
const live = process.env.OTP_START_LIVE === "1";
const base = "https://videoxiter.github.io/9a57a59df2fd/";
const day = "2026-12-22";
const employees = ["agarov", "eliseev", "pospelova", "pestovsky", "melnikov"];
const profiles = fs.readdirSync(path.join(root, "dist/profiles"))
  .filter(name => /^[a-f0-9]{12}\.json$/.test(name))
  .map(name => JSON.parse(fs.readFileSync(path.join(root, "dist/profiles", name))))
  .filter(row => employees.includes(row.employee?.id));
assert.equal(profiles.length, employees.length);

async function scenario(browser, data, mode) {
  const slug = data.employee.slug;
  const context = await browser.newContext({ timezoneId: "Europe/Moscow", serviceWorkers: "block" });
  try {
    const page = await context.newPage();
    if (mode === "connection") await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", {value:{writeText: async text => { window.qaCopy = text; }}});
      if (!sessionStorage.getItem("testedQueue")) {
        localStorage.setItem("otp_time_events_v1","{}");
        sessionStorage.setItem("testedQueue","1");
      }
    });
    const returning = mode === "delayed" || mode === "lostReply";
    const replay = mode === "queue" || mode === "mixed";
    await page.clock.install({time:new Date(day + (returning ? "T10:59:35+03:00" : replay ? "T09:50:04+03:00" : "T08:55:00+03:00"))});
    if (replay) {
      const queued = [{id:"early",type:"shift_start",day,empSlug:slug,at:day+"T06:03:13.205Z"}];
      if (mode === "mixed") queued.push({id:"pause",type:"break_start",slot:"tech1",day,empSlug:slug,at:day+"T06:35:00Z"});
      await page.addInitScript(rows => localStorage.setItem("otp_time_events_v1",JSON.stringify(rows)),queued);
    }
    // Отсчёт должен идти, даже когда дата испытания отличается от системной.
    await page.addInitScript(slug => {
      localStorage.setItem("otp_sess_" + slug, "qa-local");
      window.WebSocket = class { close() {} };
      window.Notification = class { static permission = "denied"; };
    }, slug);
    const errors = [], writes = [], issues = [];
    let reads = 0, events = [], scripts = 0, notices = 0;
    let markReads = 0;
    let releaseMarks;
    const marks = new Promise(resolve => { releaseMarks = resolve; });
    if (mode === "deadline") events.push({id:"start",type:"shift_start",day,empSlug:slug,
      at:day+"T05:30:00Z",work_until:day+"T15:54:00Z",end_notice:{id:"qa:change",text:"Работайте до 18:54 МСК"}});
    if (returning) events.push(
      {id:"board",type:"shift_start",day,empSlug:slug,at:day+"T06:03:58.367Z"},
      {id:"break",type:"break_start",slot:"tech1",day,empSlug:slug,at:day+"T07:45:10.378Z"});
    if (replay) events.push({id:"manager",type:"shift_start",day,empSlug:slug,at:day+"T06:03:58.367Z"});
    page.on("pageerror", e => errors.push(e.message));
    const { history, starLog, awards, ...employee } = data.employee;
    const { people, generated, vacations } = data.schedule;
    const fio = data.schedule.fio || employee.fullName;
    const month = data.schedule.months["2026-12"];
    const shifts = { [fio]: month.shifts[fio] };
    const lines = Object.fromEntries(Object.entries(month.lines).filter(([,v]) =>
      JSON.stringify(v).includes(fio.split(" ")[0])));
    const payload = { employee, calendarOccasions:data.calendarOccasions, employeesList:data.employeesList,
      hrRules:data.hrRules, months:data.months, meta:data.meta, schedule:{ fio, generated, people,
        vacations:{"2026":vacations?.["2026"]}, months:{"2026-12":{shifts,lines}} } };
    await context.route("**/*", async route => {
      const req = route.request(), url = new URL(req.url());
      if (req.method() === "GET" && req.url().startsWith(base)) {
        const name = decodeURIComponent(url.pathname.slice(new URL(base).pathname.length));
        if (name.endsWith("/profile.js")) {
          scripts++;
          if (mode === "broken" || (mode === "retry" && scripts === 1)) return route.abort();
        }
        if (mode === "retry" && /shift-(details|requests)\.js$/.test(name)) return route.abort();
        if (live) return route.continue();
        const file = path.resolve(name.endsWith("/") ? name + "index.html" : name);
        if (!file.startsWith(process.cwd() + path.sep) || !fs.existsSync(file)) return route.abort();
        return route.fulfill({ path: file });
      }
      if (req.method() !== "POST") return route.fulfill({ json: [] });
      const body = req.postDataJSON() || {};
      const rpc = url.pathname.split("/").pop();
      let json = { ok: true, messages: [], list: [], unchanged: true };
      if (rpc === "notify" && body.event?.type === "shift_start") notices++;
      if (rpc === "otp_profile_get_start") {
        reads++;
        if (mode === "deny") json = {ok:false, error:"auth"};
        else if (mode === "retry" && reads === 2) return route.fulfill({status:200,contentType:"application/json",body:'{"ok":true,"payload":'});
        else if (mode === "timeout" || mode === "retry" && reads === 1 || mode === "slow" && reads > 1) return;
        else json = {ok:true, payload};
      } else if (rpc === "otp_start_issue") {
        issues.push(body.p_stage);
        if (mode === "connection" && body.p_stage === "events" && issues.filter(s=>s==="events").length === 1) return route.abort();
        json = true;
      } else if (rpc === "otp_check_session") json = {ok:true,slug,admin:false};
      else if (rpc === "api") {
        json = [];
        if (body.path.startsWith("otp_time_events")) {
          if (mode === "connection" && body.path.includes("select=*&day=eq.")) {
            const read = ++markReads;
            if (read === 1) await new Promise(resolve => setTimeout(resolve,6800));
            if (read === 2) return route.fulfill({status:200,body:"[{"});
            events = [{id:"qa",empSlug:slug,type:"shift_start",day,at:day+"T05:30:00Z"}];
          }
          if (mode === "marks" && body.path.includes("select=*&day=eq.")) {
            await marks;
            events = [{id:"started",empSlug:slug,type:"shift_start",day,at:day+"T05:30:00Z"}];
          }
          if (mode === "events" && reads > 1) return;
          if (mode === "duplicate" && reads > 1) events = [{ id:"existing", empSlug:slug,
            day, type:"shift_start", at:day + "T05:54:00Z" }];
          if (body.method === "POST") {
            writes.push(...body.body);
            if (returning && writes.length === 1) {
              if (mode === "lostReply") events.push(...body.body);
              return; // запрос завис до записи либо ответ потерялся после записи
            }
            if (mode === "race") {
              events = [{id:"manager",day,empSlug:slug,type:"shift_start",at:day+"T05:55:01Z"}];
              return route.fulfill({json:[]});
            }
            events.push(...body.body);
          }
          json = body.path.includes("select=id,created&id=in.") && !returning ? [] : events;
        }
      }
      return route.fulfill({json});
    });
    await page.goto(base + "team/" + slug + "/start/", { waitUntil:"domcontentloaded" });
    if (mode === "deadline") {
      const stop = page.locator("[data-act=stop]");
      await page.locator("#st-status").filter({hasText:"до 18:54 МСК"}).waitFor({timeout:10000});
      assert.ok(await stop.isDisabled());
      await page.locator("#otp-end-toast").filter({hasText:"Работайте до 18:54"}).waitFor({timeout:5000});
      await page.locator("#otp-end-toast button").click();
      await page.evaluate(()=>window.dispatchEvent(new Event("focus")));
      await page.waitForTimeout(500);
      assert.equal(await page.locator("#otp-end-toast").count(),0);
      await page.clock.fastForward(9*3600000+59*60000+1000);
      await page.waitForFunction(()=>document.querySelector("[data-act=stop]")?.disabled===false,null,{timeout:5000});
      assert.equal(writes.length,0);
      assert.deepEqual(errors,[]);
      console.log("До 18:54 завершение недоступно, затем открыто без автоматической записи");
      return;
    }
    if (mode === "connection") {
      const current = page.locator("#st-status");
      const button = page.locator("[data-act=start]");
      await current.filter({hasText:"Проверяем отметки"}).waitFor();
      await page.evaluate(() => {
        window.dispatchEvent(new Event("focus"));
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await current.filter({hasText:"Работа"}).waitFor({timeout:12500});
      assert.equal(markReads, 1);
      assert.ok(await page.evaluate(() => Object.keys(localStorage).some(k => k.startsWith("otp_time_events_v1_recovery_") && localStorage[k] === "{}")));
      await page.reload({waitUntil:"domcontentloaded"});
      await page.getByText(/расчёт по данным на/).first().waitFor();
      assert.ok(await button.isDisabled());
      assert.equal(await current.textContent(),"Работа");
      await page.locator("summary").filter({hasText:"Диагностика связи"}).click();
      const report = page.locator("details").filter({hasText:"Диагностика связи"}).locator("pre");
      await page.waitForFunction(() => document.querySelector("#st-status")?.parentElement.textContent.includes("Повторяем"));
      assert.match(await report.textContent(), /ошибка|повреждённый/);
      await page.getByRole("button",{name:"Скопировать отчёт"}).click();
      const copied = await page.evaluate(() => window.qaCopy);
      assert.match(copied, /HTTP 200/);
      assert.doesNotMatch(copied, /qa-local|empSlug|token|Bearer/);
      await page.waitForFunction(() => document.querySelector("#st-status")?.parentElement.textContent.indexOf("расчёт по данным") === -1);
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
      await page.waitForFunction(() => Object.keys(localStorage).some(k => k.startsWith("otp_issue_pending_v4_") && localStorage[k] === "[]"));
      assert.equal(issues.filter(s=>s==="events").length,2);
      assert.equal(writes.length,0);
      assert.deepEqual(errors,[]);
      console.log("Проверены задержка 6,8 с, фокус, кеш, ошибка ответа и повтор диагностики", data.employee.id);
      return;
    }
    if (mode === "marks") {
      const start = page.locator("[data-act=start]");
      await page.getByText("Проверяем отметки…",{exact:true}).waitFor({timeout:8000});
      assert.ok(await start.isDisabled());
      assert.equal(await page.locator("#st-timer").textContent(),"—:—:—");
      releaseMarks();
      await page.locator("#st-status").filter({hasText:"Работа"}).waitFor({timeout:8000});
      assert.ok(await start.isDisabled());
      assert.match(await page.locator("#st-timer").textContent(),/00:25/);
      assert.equal(writes.length,0);
      assert.deepEqual(errors,[]);
      console.log(data.employee.id,"отложенные отметки без повторного старта");
      return;
    }
    if (returning) {
      const button = page.locator("[data-act=slot-tech1].is-run");
      await button.click({timeout:18000});
      if (await page.locator(".st-pend-cancel").count()) await page.locator("[data-act=slot-tech1]").click();
      await page.locator("#st-status").filter({hasText:/сохраняем отметку/i}).waitFor();
      await page.locator("#st-outbox").filter({hasText:/Возврат с перерыва.*МСК.*ожидание/}).waitFor({timeout:5000});
      await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
      await page.waitForFunction(() => localStorage.getItem("otp_time_events_v1") === "[]",null,{timeout:22000});
      await page.locator("#st-status").filter({hasText:"Работа"}).waitFor();
      assert.equal(writes.length,mode === "delayed" ? 2 : 1);
      assert.equal(new Set(writes.map(e => e.id)).size,1);
      assert.equal(new Set(writes.map(e => e.at)).size,1);
      assert.equal(events.filter(e => e.type === "break_end").length,1);
      assert.ok(Date.parse(writes[0].at) <= Date.parse(day+"T08:00:10.378Z"));
      assert.deepEqual(errors,[]);
      console.log(data.employee.id,mode,"один возврат с исходным временем");
      return;
    }
    if (replay) {
      await page.waitForFunction(() => localStorage.getItem("otp_time_events_v1") === "[]",null,{timeout:10000});
      await page.waitForFunction(() => document.querySelector("#st-actions [data-act=start]")?.disabled);
      await page.waitForTimeout(500);
      assert.deepEqual(errors,[]);
      assert.deepEqual(writes.map(e => e.id),mode === "mixed" ? ["pause"] : []);
      assert.equal(notices,0);
      assert.equal(events.filter(e => e.type === "shift_start").length,1);
      console.log(data.employee.id,mode,"повторных стартов и уведомлений нет");
      return;
    }
    if (mode === "deny") await page.locator(".auth-gate").waitFor();
    else if (mode === "broken" || mode === "timeout") {
      await page.getByRole("button",{name:"Повторить",exact:true}).waitFor({timeout:52000});
      assert.equal(mode === "broken" ? scripts : reads, 3);
      await page.getByText("Диагностика связи",{exact:true}).waitFor();
    } else {
      const button = page.locator("#st-actions [data-act=start]");
      await button.click({timeout:26000});
      await page.locator(".st-pend-cancel").waitFor({timeout:3000});
      if (mode !== "normal") await button.click();
      if (mode === "slow" || mode === "events") {
        await page.locator("#st-start-check").filter({hasText:/Не удалось/}).waitFor({timeout:20000});
        assert.equal(await button.isEnabled(),true);
      } else {
        if (mode === "race") await page.getByText("Начало смены уже отмечено.", {exact:true}).waitFor();
        await page.locator("#st-status").filter({hasText:"Работа"}).waitFor({timeout:20000});
        assert.equal(await button.isDisabled(),true);
      }
    }
    await page.waitForTimeout(300);
    assert.deepEqual(errors,[]);
    if (mode === "race") {
      assert.equal(notices,0);
      assert.equal(events[0].id,"manager");
      assert.equal(await page.evaluate(() => localStorage.getItem("otp_time_events_v1")), "[]");
    }
    const count = ["normal","retry","race"].includes(mode) ? 1 : 0;
    assert.equal(writes.length,count);
    if (count) assert.ok(writes[0].type === "shift_start" && writes[0].empSlug === slug && writes[0].day === day);
    const expected = {timeout:"profile",broken:"script",slow:"schedule",events:"events",retry:"profile"}[mode];
    if (expected) assert.ok(issues.includes(expected), mode);
    console.log(data.employee.id, mode, "отметок", writes.length, "диагностика", issues.join(","));
  } finally { await context.close(); }
}

(async () => {
  const browser = await chromium.launch({executablePath: process.env.OTP_QA_BROWSER || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"});
  try {
    if (!live) await scenario(browser, profiles.find(p=>p.employee.id==="eliseev"), "deadline");
    if (process.env.OTP_ONLY_DEADLINE) return;
    if (!live) await scenario(browser, profiles.find(p=>p.employee.id==="agarov"), "connection");
    if (process.env.OTP_ONLY_CONNECTION) return;
    await Promise.all(["melnikov","agarov","eliseev"].flatMap(id =>
      ["delayed","lostReply"].map(mode => scenario(browser,profiles.find(p => p.employee.id === id),mode))));
    if (process.env.OTP_ONLY_BREAK) return;
    for (const mode of ["queue","mixed","race"]) await scenario(browser,profiles.find(p => p.employee.id === "melnikov"),mode);
    for (const mode of (live ? ["normal"] : ["marks","normal","retry","slow","duplicate"])) {
      await Promise.all(profiles.map(data => scenario(browser,data,mode)));
    }
    if (!live) await Promise.all(["timeout","broken","events","deny"].map(mode => scenario(browser,profiles.find(p => p.employee.id === 'eliseev'),mode)));
  } finally { await browser.close(); }
})().catch(err => {console.error(err); process.exitCode = 1;});
