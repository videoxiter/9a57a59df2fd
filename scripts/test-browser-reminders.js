/* Реальные страницы Edge с синтетическим API: без личных входов и облачных записей.
 * OTP_PLAYWRIGHT_MODULE — путь к уже установленному модулю playwright.
 */
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const { chromium, devices } = require(process.env.OTP_PLAYWRIGHT_MODULE || "playwright");
const { moscowDay } = require("../assets/js/shift-reminders.js");
const root = path.resolve(__dirname, "..");
const day = moscowDay(Date.now());
const slug = fs.readdirSync(path.join(root, "team")).find(name => fs.existsSync(path.join(root, "team", name, "start/index.html")));
const payload = { employee: { id: slug, fullName: "Тестовый Сотрудник", shortName: "Тестовый С.", history: [], lvl: 1 },
  schedule: { fio: "Тестовый Сотрудник", months: { [day.slice(0, 7)]: { shifts: { "Тестовый Сотрудник": {
    [String(Number(day.slice(8)))]: { kind: "shift", title: "Тестовая смена", time: "18:00–01:00", breaks: ["10:45–11:00", "15:45–16:00"], lunch: "13:00–14:00" },
  } } } } }, hrRules: { cloud: { url: "https://qa.invalid", key: "public-test" } }, rules: {} };

async function main() {
  const server = http.createServer((req, res) => {
    const file = path.resolve(root, "." + decodeURIComponent(new URL(req.url, "http://localhost").pathname));
    if (!file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
    try {
      const target = fs.statSync(file).isDirectory() ? path.join(file, "index.html") : file;
      res.setHeader("Content-Type", ({ ".js": "application/javascript", ".css": "text/css", ".html": "text/html", ".svg": "image/svg+xml" })[path.extname(target)] || "application/octet-stream");
      res.end(fs.readFileSync(target));
    } catch (_) { res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ executablePath: process.env.OTP_BROWSER_EXE || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", headless: true });
  try {
    const computer = { viewport: { width: 1440, height: 1100 } };
    const cases = [
      ["windows", false, computer],
      ["mac-safari", false, { ...computer, userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15" }],
      ["mac-chrome", false, { ...computer, userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) AppleWebKit/537.36 Chrome/131.0 Safari/537.36" }],
      ["linux", false, { ...computer, userAgent: "Mozilla/5.0 (X11; Linux x86_64) Chrome/131.0 Safari/537.36" }],
      ["ipad", false, { viewport: { width: 834, height: 1194 }, isMobile: true, hasTouch: true, userAgent: "Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1" }],
      ["iphone", true, devices["iPhone 13"]],
      ["android", true, devices["Pixel 5"]],
    ];
    for (const [scenario, phone, options] of cases) {
      const context = await browser.newContext(options);
      let events = [];
      let queueFailure = "";
      const written = [];
      await context.addInitScript(({ slug }) => {
        localStorage.setItem("otp_sess_" + slug, "synthetic-test-session");
        window.__notices = [];
        class FakeNotification {
          static permission = "default";
          static async requestPermission() { this.permission = "granted"; return "granted"; }
          constructor(title, options) { this.title = title; this.options = options; this.closed = false; window.__notices.push(this); }
          close() { this.closed = true; }
        }
        Object.defineProperty(window, "Notification", { value: FakeNotification, configurable: true });
      }, { slug });
      await context.route("**/*", async route => {
        const req = route.request();
        if (req.url().startsWith("http://127.0.0.1:")) return route.continue();
        let body = {}; try { body = req.postDataJSON() || {}; } catch (_) { /* ресурс */ }
        let response = [];
        if (req.url().includes("otp_profile_get")) response = { ok: true, payload };
        else if (req.url().includes("otp_shift_reopen")) {
          assert.equal(body.p_id, events.at(-1).id);
          assert.equal(events.at(-1).type, "shift_stop");
          events.pop();
          response = {ok:true};
        }
        else if (req.url().includes("otp_check_session")) response = { ok: true, admin: false };
        else if (req.url().includes("/functions/v1/api")) {
          if (String(body.path).startsWith("otp_time_events")) {
            if (String(body.path).includes("select=id,created&id=in.")) {
              if (queueFailure === "network") return route.abort("failed");
              if (queueFailure === "auth") return route.fulfill({ status: 401, json: { error: "unauthorized" } });
            }
            if (body.method === "POST") {
              response = Array.isArray(body.body) ? body.body : [body.body];
              events.push(...response);
              written.push(...response);
            } else response = events;
          }
        }
        return route.fulfill({ json: response });
      });
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.goto(`http://127.0.0.1:${server.address().port}/team/${slug}/start/`);
      await page.locator("#st-actions [data-act=start]").waitFor();
      assert.equal(await page.locator("[data-act=start]").isDisabled(), phone || scenario === "linux");
      assert.equal(await page.locator("#st-notifications strong").isVisible(), true);
      const above = await page.locator("#st-actions").boundingBox();
      const below = await page.locator("#st-notifications").boundingBox();
      assert.ok(below.y >= above.y + above.height - 1);
      assert.equal(await page.evaluate(() => window.__notices.length), 0);
      await page.evaluate(() => { Notification.permission = "denied"; window.dispatchEvent(new Event("focus")); });
      await page.waitForFunction(() => document.querySelector("[data-notice-status]").textContent.includes("ЗАБЛОКИРОВАНЫ"));
      assert.equal(await page.locator("[data-notice-test]").isDisabled(), true);
      await page.locator("[data-notice-enable]").click();
      await page.waitForFunction(() => Notification.permission === "granted");
      assert.equal(await page.locator("[data-notice-enable]").isVisible(), false);
      await page.locator("[data-notice-test]").click();
      await page.waitForFunction(() => window.__notices.some(note => note.title === "ОТП: проверка уведомлений"));
      const secondPage = await context.newPage();
      await secondPage.goto(page.url());
      await secondPage.locator("[data-notice-enable]").click();
      await secondPage.waitForFunction(() => Notification.permission === "granted");
      await page.waitForFunction(() => window.__notices.some(note => note.title === "Начать смену"));
      assert.equal(await page.evaluate(() => window.__notices.filter(note => note.title === "Начать смену").length)
        + await secondPage.evaluate(() => window.__notices.filter(note => note.title === "Начать смену").length), 1);
      await secondPage.close();
      events = [
        { id: "qa-start", empSlug: slug, day, type: "shift_start", at: new Date(Date.now() - 7200000).toISOString() },
        { id: "qa-break", empSlug: slug, day, type: "break_start", slot: "tech1", at: new Date(Date.now() - 901000).toISOString() },
      ];
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await page.waitForFunction(() => document.querySelector("[data-act=slot-tech1]")?.classList.contains("is-run"));
      assert.equal(await page.locator("[data-act=slot-tech1]").isDisabled(), phone || scenario === "linux");
      await page.waitForFunction(() => window.__notices.some(note => note.title === "Время перерыва закончилось"));
      events.push({ id: "qa-return", empSlug: slug, day, type: "break_end", slot: "tech1", at: new Date().toISOString() });
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await page.waitForFunction(() => window.__notices.filter(note => note.title === "Время перерыва закончилось").every(note => note.closed));
      await page.waitForFunction(() => !document.querySelector("[data-act=slot-tech1]")?.classList.contains("is-run"));
      assert.equal(await page.locator("[data-act=stop]").isDisabled(), phone);
      if (scenario === "windows") {
        page.setDefaultTimeout(5000);
        const stop = page.locator("[data-act=stop]");
        const modal = page.locator(".otp-stop[open]");
        await stop.dblclick();
        await modal.waitFor();
        await page.keyboard.press("Enter");
        await modal.waitFor({state:"detached"});
        await stop.click();
        await page.keyboard.press("Escape");
        await modal.waitFor({state:"detached"});
        await stop.click();
        await page.mouse.click(5,5);
        await modal.waitFor({state:"detached"});
        await stop.click();
        await page.waitForTimeout(10500);
        assert.equal(written.filter(e=>e.type === "shift_stop").length, 0);
        const yes = modal.locator("[data-yes]");
        assert.equal(await yes.isDisabled(), true);
        await modal.locator("input").check();
        await yes.click();
        const undo = page.locator("[data-act=undo-stop]");
        await undo.waitFor();
        assert.equal(written.filter(e=>e.type === "shift_stop").length, 1);
        await undo.click();
        await page.waitForFunction(()=>!document.querySelector("[data-act=stop]").disabled);
        assert.equal(events.at(-1).type, "break_end");
        const action = await page.evaluate(async () => {
          const btn = document.createElement("div");
          const api = window.OTP_STATUS_DELEGATE;
          btn.innerHTML = api.button("qa","Тест Сотрудник");
          document.body.appendChild(btn);
          window.qaSent = [];
          api.mount(btn, async data => {
            if (data.action) window.qaSent.push(data.action);
            return {ok:true,actions:["shift_stop"],revision:"qa",name:"Тест Сотрудник",time:null};
          },()=>{});
          btn.firstChild.click();
          return true;
        });
        assert.ok(action);
        await page.locator(".otp-status-dialog [type=submit]").click();
        await modal.getByText("Тест Сотрудник").waitFor();
        await modal.getByText("Время окончания неизвестно").waitFor();
        await modal.locator("[data-no]").click();
        assert.deepEqual(await page.evaluate(()=>window.qaSent), []);
        await page.locator(".otp-status-dialog [type=submit]").click();
        await modal.locator("[data-yes]").click();
        await page.waitForFunction(()=>window.qaSent.length === 1);
        assert.deepEqual(await page.evaluate(()=>window.qaSent), ["shift_stop"]);
        page.setDefaultTimeout(30000);
      }
      assert.equal(await page.locator("[data-act=slot-tech2]").isDisabled(), phone);
      assert.equal(await page.locator("[data-act=slot-lunch]").isDisabled(), phone);
      assert.equal(await page.locator("[data-act=absence]").isDisabled(), false);
      await page.locator("[data-act=absence]").click();
      await page.locator("#st-reason").waitFor();
      if (scenario === "windows") {
        const reason = page.locator("#st-reason"), field = page.locator("#st-custom");
        const confirm = page.locator("[data-act=absence-ok]");
        await confirm.click();
        await reason.selectOption("Собрание/созвон");
        await field.fill("Тестовая встреча");
        await reason.selectOption("По заявке");
        assert.equal(await field.inputValue(), "");
        await confirm.click();
        await field.fill("HELP-");
        await confirm.click();
        assert.equal(written.some(row => row.type === "absence_start"), false);
        await field.fill("HELP-123456");
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await page.waitForTimeout(300);
        assert.equal(await reason.inputValue(), "По заявке");
        await confirm.click();
        await page.locator("[data-act=cancel-pending]").waitFor();
        await page.waitForFunction(() => document.querySelector("[data-act=absence]")?.classList.contains("is-run"));
        assert.deepEqual(written.filter(row => row.type === "absence_start").map(row => row.reason), ["По заявке — HELP-123456"]);
        events.pop();
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await page.waitForFunction(() => !document.querySelector("[data-act=absence]")?.classList.contains("is-run"));
        await page.locator("[data-act=absence]").click();
      }
      await page.locator("[data-act=absence-cancel]").click();
      assert.equal(await page.locator("#st-reason").count(), 0);
      events.push({ id: "qa-absence", empSlug: slug, day, type: "absence_start", slot: "absence", at: new Date().toISOString(), reason: "Тест" });
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await page.waitForFunction(() => document.querySelector("[data-act=absence]")?.classList.contains("is-run"));
      assert.equal(await page.locator("[data-act=absence]").isDisabled(), phone);
      if (scenario.startsWith("mac-")) {
        async function expectSent(matches, message) {
          const until = Date.now() + 5000;
          while (!written.some(matches) && Date.now() < until) await page.waitForTimeout(25);
          assert.ok(written.some(matches), message);
        }
        events = [];
        await page.reload();
        await page.locator("[data-act=start]:not(:disabled)").waitFor();
        await page.locator("[data-act=start]").click();
        await page.locator("[data-act=start]").click();
        await page.waitForFunction(() => document.querySelector("[data-act=start]")?.classList.contains("is-used"));
        await expectSent(row => row.type === "shift_start", "macOS: начало смены отправлено");
        await page.locator("[data-act=slot-lunch]").click();
        await page.locator("[data-act=slot-lunch]").click();
        await page.waitForFunction(() => document.querySelector("[data-act=slot-lunch]")?.classList.contains("is-run"));
        await expectSent(row => row.type === "break_start" && row.slot === "lunch", "macOS: обед отправлен");
        await page.waitForFunction(() => Date.now() - window.__stLastAct?.at >= 3000);
        await page.locator("[data-act=slot-lunch]").click();
        await page.locator("[data-act=slot-lunch]").click();
        await page.waitForFunction(() => !document.querySelector("[data-act=slot-lunch]")?.classList.contains("is-run"));
        await expectSent(row => row.type === "break_end" && row.slot === "lunch", "macOS: возврат отправлен");
      }
      if (scenario === "windows") {
        const queued = { id: "qa-outbox", empSlug: slug, day, type: "absence_end",
          slot: "absence", at: new Date().toISOString() };
        queueFailure = "network";
        await page.evaluate((event) => {
          localStorage.setItem("otp_time_events_v1", JSON.stringify([event]));
          window.dispatchEvent(new Event("focus"));
        }, queued);
        const outbox = page.locator("#st-outbox");
        await outbox.getByText(/Не удалось связаться с сервером учёта/).waitFor();
        assert.match(await outbox.textContent(), /с исходным временем[\s\S]*Проверьте интернет/);
        assert.doesNotMatch(await outbox.textContent(), /Failed to fetch/);
        queueFailure = "auth";
        await outbox.getByRole("button", { name: "Повторить" }).click();
        await outbox.getByRole("button", { name: "Войти заново" }).waitFor();
        assert.match(await outbox.textContent(), /Нужно подтвердить вход/);
        queueFailure = "";
        await outbox.getByRole("button", { name: "Повторить" }).click();
        await outbox.waitFor({ state: "hidden" });
        const saved = written.filter((row) => row.id === queued.id);
        assert.equal(saved.length, 1);
        assert.equal(saved[0].at, queued.at);
      }
      await page.evaluate(() => document.documentElement.dataset.theme = "light");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      assert.deepEqual(errors, []);
      if (process.env.OTP_QA_SCREENSHOTS) {
        fs.mkdirSync(path.join(root, ".verify"), { recursive: true });
        await page.screenshot({ path: path.join(root, ".verify", "reminders-" + scenario + ".png"), fullPage: true });
      }
      await context.close();
      console.log(scenario + ": проверены кнопки статусов и уведомления.");
    }
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
