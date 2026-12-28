/* Реальная форма в Edge, изолированный API и фиктивные сотрудники. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require(process.env.OTP_PLAYWRIGHT || "playwright");
const base = process.cwd();
const source = process.env.OTP_MONTHLY_SOURCE;
const output = path.join(base, ".verify", "monthly");
fs.mkdirSync(output, { recursive: true });
const fake = () => {
  const staff = [{ slug: "admin", fio: "Руководитель Тест Тестович", login: "e.yakovlev@example.test", active: true },
    { slug: "melnikov", fio: "Специалист Тест Тестович", login: "a.melnikov@example.test", active: true }];
  const now = new Date(), month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
  const data = { employees: [{ id: "melnikov", status: "active", fullName: staff[1].fio }],
    awardsCatalog: [{ id: "pro", title: "Профи", desc: "Средний KPI 8.0–8.9" }],
    schedule: { people: [{ slug: "melnikov", fio: staff[1].fio }], months: { [month]: { shifts: { [staff[0].fio]: {}, [staff[1].fio]: { 1: { sym: "I" }, 7: { sym: "II" } } } } } } };
  window.OTP_DATA = data;
  let state = JSON.parse(localStorage.getItem("monthly-qa") || "null") || { draft: null, version: 0, job: null };
  const persist = () => localStorage.setItem("monthly-qa", JSON.stringify(state));
  window.OTP_AUTH = {
    protect() {}, token: () => "qa", dataGet: async () => ({ ok: true, payload: data }),
    staffList: async () => staff,
    monthly: async (action, month, version, input) => {
      if (action === "get") {
        if (state.job?.status === "queued") {
          state.job.status = "working"; state.job.message = "Проверяем расчёты"; persist();
        } else if (state.job?.status === "working") {
          state.job.status = "published"; state.job.updated_at = "2026-12-25T19:57:08Z";
          state.lastPublished = structuredClone(state.job); persist();
        }
        return { ok: true, draft: state.draft, version: state.version, job: state.job, lastPublished: state.lastPublished, seenIssues: {} };
      }
      if (action === "save") {
        await new Promise((resolve) => setTimeout(resolve, 80));
        state.draft = structuredClone(input); state.version++; persist();
        return { ok: true, version: state.version };
      }
      if (action === "publish") {
        state.published = structuredClone(state.draft);
        state.job = { id: "qa", status: "queued", message: "В очереди", draft_version: state.version }; persist();
        return { ok: true, job: state.job };
      }
      if (action === "one_c") return { ...state.published, version: state.lastPublished.draft_version };
      if (action === "file") return { ok: true, name: "qa." + input.type, data: btoa("QA"), mime: "application/octet-stream" };
      throw new Error("Неожиданное действие теста: " + action);
    },
  };
  Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text) => { window.__copiedMonthly = text; } }, configurable: true });
};

async function run() {
  const browser = await chromium.launch({ executablePath: process.env.OTP_QA_BROWSER || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" });
  try {
    for (const width of [1440, 390]) {
      const context = await browser.newContext({ viewport: { width, height: 960 }, timezoneId: "Europe/Moscow", reducedMotion: "reduce", acceptDownloads: true });
      await context.addInitScript(fake);
      await context.route("**/*", async (route) => {
        const url = new URL(route.request().url());
        if (url.hostname !== "otp.test") return route.fulfill({ contentType: "application/json", body: "[]" });
        if (url.pathname === "/assets/js/auth.js") return route.fulfill({ contentType: "text/javascript", body: "/* закрытый тестовый API */" });
        if (url.pathname.startsWith("/assets/js/") && !["/assets/js/boot-dashboard.js","/assets/js/monthly-results.js","/assets/js/one-c.mjs"].includes(url.pathname))
          return route.fulfill({ contentType: "text/javascript", body: " " });
        const file = path.resolve(base, decodeURIComponent(url.pathname.slice(1)));
        if (!file.startsWith(base + path.sep) || !fs.existsSync(file)) return route.fulfill({ status: 404 });
        return route.fulfill({ path: file });
      });
      const page = await context.newPage(); const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.goto("https://otp.test/1bceb335668c/results/index.html");
      await page.locator("#mr-person").waitFor();
      const preview = page.locator("#mr-import-preview");
      const uploadSale = async (seller) => {
        const csv = "Ключ проблемы,Тип задачи,Статус,Исполнитель,Пользовательское поле (Продавший сотрудник),Пользовательское поле (Цена)\n" +
          "HELP-42,Продажа,Продано,e.yakovlev," + seller + ",12000";
        await page.locator("#mr-sale").setInputFiles({ name: "sale.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
        await preview.getByText("HELP-42", { exact: true }).waitFor({ timeout: 5000 });
      };
      await uploadSale("");
      assert.equal(await preview.locator("select").inputValue(), "");
      await page.locator("#mr-accept").click();
      assert.match(await page.locator("#mr-message").innerText(), /Выберите сотрудников/);
      await uploadSale("a.melnikov");
      await preview.getByText(/a\.melnikov/).waitFor({ timeout: 5000 });
      assert.equal(await preview.locator("select").inputValue(), "melnikov");
      const details = (await preview.innerText()).replace(/\s/g, "");
      assert.doesNotMatch(details, /исполнитель|e\.yakovlev/i);
      assert.match(details, /Стоимостьоборудования—12000₽/);
      assert.match(details, /Премия\(10%\)—1200₽/);
      await page.locator("#mr-accept").click();
      await page.locator("#mr-accept").waitFor({ state: "detached" });
      await page.locator("#mr-person").selectOption("melnikov");
      const bonus = page.locator('[data-kind="sale"] [data-item-field="amount"]');
      await bonus.waitFor();
      assert.equal(await bonus.inputValue(), "1200");
      await uploadSale("e.yakovlev");
      assert.equal(await preview.locator("select").inputValue(), "");
      assert.match(await preview.innerText(), /Текущий получатель — Специалист/);
      await preview.locator("select").selectOption("melnikov");
      await page.locator("#mr-accept").click();
      await page.locator("#mr-accept").waitFor({ state: "detached" });
      assert.equal(await bonus.count(), 1);
      await page.locator("#mr-save").click();
      await page.waitForFunction(() => document.getElementById("mr-save-state").textContent === "Черновик сохранён");
      const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("monthly-qa")).draft);
      assert.deepEqual(saved.aliases, {});
      assert.equal(saved.items[0].employee, "melnikov");
      assert.equal(saved.items[0].amount, 1200);
      assert.ok(!("assignee" in saved.items[0]));
      await page.evaluate(() => localStorage.removeItem("monthly-qa"));
      await page.reload();
      await page.locator("#mr-person").waitFor();
      const field = async (name, value) => {
        const selector = `[data-field="${name}"]`; await page.locator(selector).fill(String(value));
        await page.locator(selector).dispatchEvent("change");
      };
      await page.locator(".mr-settings summary").click();
      await field("sla", 96); await field("percent", 152);
      await page.locator("#mr-person").selectOption("melnikov");
      assert.equal(await page.locator('[data-field="weekend_count"]').inputValue(), "2");
      assert.equal(await page.locator('[data-field="night_count"]').count(), 0);
      await field("weekend_count", 0);
      const adaptation = page.getByRole("checkbox", { name: "Специалист проходит обучение и адаптацию" });
      const publish = page.locator("#mr-publish");
      const sla = page.locator('[data-field="sla_override"]');
      const autoSla = async () => (await sla.getAttribute("placeholder")).replace(/\s/g, "");
      assert.equal(await autoSla(), "2000₽");
      assert.ok(await publish.isDisabled());
      await adaptation.check();
      await page.locator('[data-field="quality"]').waitFor({ state: "detached" });
      assert.match(await page.locator(".mr-calculation").innerText(), /без оценки.*0 ₽/);
      assert.equal(await autoSla(), "0₽");
      assert.equal(await sla.inputValue(), "");
      assert.ok(await publish.isEnabled());
      await page.locator("#mr-save").click();
      await page.waitForFunction(() => document.getElementById("mr-save-state").textContent === "Черновик сохранён");
      const trainee = await page.evaluate(() => JSON.parse(localStorage.getItem("monthly-qa")).draft.people.find((p) => p.id === "melnikov"));
      assert.equal(trainee.mode, "none");
      assert.equal(trainee.noKpiReason, "Обучение и адаптация");
      assert.equal(trainee.quality, undefined);
      assert.equal(trainee.percent, undefined);
      await page.reload();
      await page.locator("#mr-person").selectOption("admin");
      assert.ok(!await adaptation.isChecked());
      await page.locator("#mr-person").selectOption("melnikov");
      assert.ok(await adaptation.isChecked());
      assert.equal(await autoSla(), "0₽");
      const status = page.locator("#mr-publication");
      assert.ok(await page.locator("#mr-one-c").isDisabled());
      await publish.click();
      await status.locator('progress[value="1"]').waitFor({timeout:3000});
      await status.locator('progress[value="2"]').waitFor({timeout:6000});
      await page.waitForFunction(() => !document.getElementById("mr-xlsx").disabled, undefined, { timeout: 10000 });
      assert.match(await status.innerText(), /Результаты опубликованы/);
      assert.match(await status.innerText(), /25.12.2026.*22:57 МСК/);
      await adaptation.uncheck();
      await page.locator('[data-field="quality"]').waitFor();
      assert.match(await status.innerText(), /Изменения не опубликованы/);
      assert.match(await status.innerText(), /22:57 МСК/);
      assert.equal(await autoSla(), "2000₽");
      assert.ok(await publish.isDisabled());
      assert.ok(await page.locator("#mr-xlsx").isDisabled());
      await page.evaluate(() => { const m = Object.values(OTP_DATA.schedule.months)[0]; m.shifts[OTP_DATA.employees[0].fullName][8] = { sym: "I" }; dispatchEvent(new Event("otp:schedule")); });
      assert.equal(await page.locator('[data-field="weekend_count"]').inputValue(), "0", "Обновление графика стёрло ручной ноль");
      await page.locator("#mr-weekend-reset").click();
      await page.waitForFunction(() => document.querySelector('[data-field="weekend_count"]').value === "3");
      assert.equal(await page.locator('[data-field="weekend_count"]').inputValue(), "3");
      await page.locator("#mr-preview > summary").click();
      assert.equal(await page.locator("#mr-preview .mr-reward").count(), 2);
      await page.locator('[data-reward-id="melnikov"]').click();
      assert.match(await page.locator("#mr-person-preview").innerText(), /Нужны пять оценок/);
      await page.getByText("Звёзды и дополнительные награды руководителя", { exact: true }).click();
      await page.getByText("Что означает каждая награда", { exact: true }).click();
      assert.equal(await page.locator("#mr-award optgroup").last().getAttribute("label"), "Ежегодное «Признание»");
      for (const title of ["Думай иначе","Дедлайн-герой","ИИ-новатор"]) {
        await page.locator("#mr-award").selectOption({label:title});
        assert.match(await page.locator("#mr-award-description").innerText(), /^За /);
      }
      await page.locator("#mr-award").selectOption("0");
      assert.match(await page.locator("#mr-award-description").textContent(), /8.0–8.9/);
      await page.locator("#mr-award-add").click();
      await page.waitForFunction(() => document.querySelector('[data-field="awardsText"]').value === "Профи");
      assert.equal(await page.locator('[data-field="awardsText"]').inputValue(), "Профи");
      assert.equal(await page.locator('.mr-award-help').evaluate((el) => el.open), true, "Справочник закрылся после изменения");
      for (const name of ["quality", "learnability", "initiative", "engagement", "discipline"]) await field(name, 10);
      for (const name of ["quality", "learnability", "initiative", "engagement", "discipline"]) await field(name, 8);
      await page.locator("#mr-person-preview .mr-overlap").waitFor({timeout:4000});
      assert.match(await page.locator("#mr-preview").innerText(), /Уже начисляется автоматически/);
      await page.locator("#mr-award").selectOption("0");
      assert.ok(await page.locator("#mr-award-add").isDisabled());
      assert.equal(await page.locator('[data-field="awardsText"]').inputValue(), "Профи");
      for (const name of ["quality", "learnability", "initiative", "engagement", "discipline"]) await field(name, 10);
      await page.locator('[data-field="quality"]').fill("9");
      await page.locator('[data-field="quality"]').press("Tab");
      await page.waitForTimeout(100);
      assert.equal(await page.evaluate(() => document.activeElement.dataset.field), "learnability", "Tab теряет фокус при пересчёте");
      await field("quality", 10);
      await adaptation.check();
      await page.locator('[data-field="quality"]').waitFor({ state: "detached" });
      assert.match(await page.locator(".mr-calculation").innerText(), /Среднее: —/);
      await adaptation.uncheck();
      assert.equal(await page.locator('[data-field="quality"]').inputValue(), "10");
      if (source) {
        for (const [kind, prefix] of [["sale", "Продажи"], ["tania", "Тания -"]]) {
          const file = fs.readdirSync(source).find((name) => name.startsWith(prefix) && name.endsWith(".csv"));
          await page.locator("#mr-" + kind).setInputFiles(path.join(source, file));
          await page.locator("#mr-accept").waitFor({ timeout: 5000 }).catch(async () => { throw new Error(await page.locator("#mr-message").textContent()); });
          await page.locator("#mr-accept").click();
        }
        await page.locator('.mr-item-group[data-kind="tania"] [data-item]').waitFor();
        assert.equal(await page.locator('.mr-item-group[data-kind="sale"]').count(), 1);
        assert.equal(await page.locator('.mr-item-group[data-kind="tania"] [data-item]').count(), 1);
        await page.locator("#mr-person").selectOption("admin");
        const sale = page.locator('.mr-item-group[data-kind="sale"] [data-item]');
        await sale.locator('[data-item-field="amount"]').fill("1234");
        await sale.locator('[data-item-field="amount"]').dispatchEvent("change");
        await sale.locator('[data-item-field="included"]').uncheck();
        assert.equal(await sale.locator('[data-item-field="amount"]').inputValue(), "1234");
        await sale.locator('[data-item-field="included"]').check();
        const original = fs.readdirSync(source).find((name) => name.startsWith("Продажи") && name.endsWith(".csv"));
        await page.locator("#mr-sale").setInputFiles(path.join(source, original));
        await page.locator("#mr-accept").waitFor();
        assert.match((await preview.innerText()).replace(/\s/g, ""), /сохранённая\)—1234₽/);
        assert.equal(await preview.locator("select").inputValue(), "admin");
        await page.locator("#mr-accept").click();
        assert.equal(await sale.count(), 1);
        await page.locator("#mr-person").selectOption("melnikov");
        let amount = page.locator('[data-item-field="amount"]');
        await amount.fill("100"); await amount.dispatchEvent("change");
        const text = page.locator('[data-item-field="text"]');
        await text.fill("+100 - Проверенный текст по Тании"); await text.dispatchEvent("change");
        amount = page.locator('[data-item-field="amount"]');
        await amount.fill("200"); await amount.dispatchEvent("change");
        assert.match(await page.locator('[data-item-field="text"]').inputValue(), /^\+200 - Проверенный/);
        const time = page.locator('[data-item-field="minutes"]'); await time.fill("7"); await time.dispatchEvent("change");
        const file = fs.readdirSync(source).find((name) => name.startsWith("Тания -") && name.endsWith(".csv"));
        await page.locator("#mr-tania").setInputFiles(path.join(source, file)); await page.locator("#mr-accept").click();
        assert.equal(await page.locator('[data-item-field="amount"]').inputValue(), "200");
        assert.equal(await page.locator('[data-item-field="minutes"]').inputValue(), "7");
      }
      await page.locator("#mr-copy").click();
      assert.match(await page.evaluate(() => window.__copiedMonthly), /ВСЕГО:/);
      assert.equal(await page.locator("#mr-xlsx").isDisabled(), true);
      await page.locator("#mr-save").click();
      await page.waitForFunction(() => document.getElementById("mr-save-state").textContent === "Черновик сохранён");
      await page.locator('[data-field="mentor"]').fill("Проверка сохранения без предварительного снятия фокуса");
      await page.locator("#mr-save").click();
      await page.waitForFunction(() => document.getElementById("mr-save-state").textContent === "Черновик сохранён");
      assert.match(await page.evaluate(() => JSON.parse(localStorage.getItem("monthly-qa")).draft.people.find((p) => p.id === "melnikov").mentor), /без предварительного/);
      await page.screenshot({ path: path.join(output, `ui-${width}.png`), fullPage: true });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, "Горизонтальный выход за экран");
      await page.locator("#mr-publish").click();
      await page.waitForFunction(() => !document.getElementById("mr-xlsx").disabled, undefined, { timeout: 10000 });
      const download = page.waitForEvent("download"); await page.locator("#mr-xlsx").click();
      assert.equal((await download).suggestedFilename(), "qa.xlsx");
      const oneC = page.waitForEvent("download", {timeout: 6000});
      await page.getByRole("button", {name: "Данные для 1С"}).click();
      assert.match((await oneC).suggestedFilename(), /^Данные для 1С .*ред.*xlsx$/);
      await field("weekend_override", 123);
      await field("weekend_count", 0);
      assert.equal(await page.locator("#mr-xlsx").isDisabled(), true, "Скачивание изменённого черновика не заблокировано");
      await page.locator("#mr-save").click();
      await page.waitForFunction(() => document.getElementById("mr-save-state").textContent === "Черновик сохранён");
      await page.reload(); await page.locator("#mr-person").waitFor();
      await page.locator("#mr-person").selectOption("melnikov");
      assert.equal(await page.locator('[data-field="weekend_override"]').inputValue(), "123");
      assert.equal(await page.locator('[data-field="weekend_count"]').inputValue(), "0");
      assert.equal(await page.locator("#mr-xlsx").isDisabled(), true);
      await page.evaluate(() => {
        const state = JSON.parse(localStorage.getItem("monthly-qa"));
        state.draft.rulesVersion = 1;
        for (const person of state.draft.people) {
          for (const key of Object.keys(person)) if (key.startsWith("weekend_")) delete person[key];
          person.night_count = 1; person.day_count = 1; person.day_rate = 3000;
        }
        state.version = 100; state.job = { id: "legacy", status: "published", draft_version: 100 };
        localStorage.setItem("monthly-qa", JSON.stringify(state));
      });
      await page.reload(); await page.locator("#mr-upgrade").waitFor();
      assert.equal(await page.locator("#mr-xlsx").isDisabled(), false, "Прежняя публикация потеряла экспорт");
      assert.equal(await page.locator('[data-field="weekend_count"]').isDisabled(), true);
      assert.ok(await adaptation.isDisabled());
      await page.locator("#mr-upgrade").click();
      await page.waitForFunction(() => !document.getElementById("mr-upgrade"));
      assert.equal(await page.locator('[data-field="weekend_count"]').inputValue(), "2");
      assert.equal(await page.locator("#mr-xlsx").isDisabled(), true, "Переход на новые правила не закрыл экспорт");
      assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("monthly-qa")).draft.rulesVersion), 1, "Переход не должен сохраняться автоматически");
      assert.deepEqual(errors, []);
      console.log(`Форма ${width}px: импорт, правки, повтор, сохранение, публикация, экспорт, перезагрузка — пройдены`);
      await context.close();
    }
  } finally { await browser.close(); }
}
run().catch((e) => { console.error(e); process.exitCode = 1; });
