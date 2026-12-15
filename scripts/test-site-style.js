/* Проверка реальных страниц на локальных данных без обращений к рабочему API.
   OTP_QA_DATA_ROOT — основная рабочая копия с assets/js/data.js и dist/profiles.
   OTP_PLAYWRIGHT — путь к установленному пакету playwright.
   OTP_QA_SCREENSHOTS — необязательный каталог снимков. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium } = require(process.env.OTP_PLAYWRIGHT || "playwright");

const dataRoot = process.env.OTP_QA_DATA_ROOT || process.cwd();
const raw = fs.readFileSync(path.join(dataRoot, "assets/js/data.js"), "utf8");
const marker = "window.OTP_DATA = ";
const dashboard = JSON.parse(raw.slice(raw.indexOf(marker) + marker.length).trim().replace(/;$/, ""));
const profiles = new Map();
for (const name of fs.readdirSync(path.join(dataRoot, "dist/profiles"))) {
  if (name.endsWith(".json")) profiles.set(name.slice(0, -5),
    JSON.parse(fs.readFileSync(path.join(dataRoot, "dist/profiles", name), "utf8")));
}
const pages = execFileSync("git", ["ls-files", "-z", "team/**/index.html", "1bceb335668c/index.html", "1bceb335668c/**/index.html"],
  { encoding: "utf8" }).split("\0").filter(file => file && (!process.env.OTP_QA_FILTER || file.includes(process.env.OTP_QA_FILTER)));
if (process.env.OTP_QA_BONUS_PRESENTATION) {
  for (let i = pages.length - 1; i >= 0; i--) if (!["team/3def188ccc72/index.html", "team/3def188ccc72/stats/index.html"].includes(pages[i])) pages.splice(i, 1);
}
const auth = `
  const sourcesEnabled = ${process.env.OTP_QA_SOURCES === "1"};
  const publicationEnabled = ${process.env.OTP_QA_PUBLICATION === "1"};
  const taskKey = () => "qa-publication-" + innerWidth;
  const publicationTasks = () => JSON.parse(localStorage.getItem(taskKey()) || "[]");

  const payload = () => fetch("/__qa/payload").then(r => r.json());
  window.OTP_AUTH = new Proxy({
    token: () => "qa-local",
    session: async () => ({ role: "admin", admin: true, slug: "admin" }),
    api: async (_slug, path) => {
      if (!sourcesEnabled || !path.startsWith("otp_time_events")) return [];
      const data = await payload();
      return (data.employees || []).filter(employee => employee.status !== "left").slice(0, 3).flatMap((employee, index) => {
        const base = { empSlug: employee.slug, day: "2026-11-30" };
        const start = { ...base, id: "qa-start-" + index, type: "shift_start", at: "2026-11-30T05:00:00Z", source: { kind: "web", browser: "Edge", os: "Windows", device: "ПК" } };
        if (index === 0) return [start];
        return [start, { ...base, id: "qa-current-" + index, type: index === 1 ? "break_start" : "shift_stop",
          slot: "tech1", at: "2026-11-30T06:00:00Z", source: { kind: "app", host: "<TEST-PC>", os: "Windows" } }];
      });
    },
    isAdmin: async () => true,
    protect() {},
    dataGet: async () => ({ ok: true, payload: await payload() }),
    profileGet: async slug => ({ ok: true, payload: slug === "__schedule_occasions" ? {} : await payload() }),
    staffList: async () => [],
    scheduleGet: async () => ({ ok: true, schedule: publicationEnabled && publicationTasks().length ? { cell: {}, status: "published", version: 2 } : null }),
    scheduleTasks: async () => ({ ok: true, list: publicationEnabled ? publicationTasks() : [] }),
    schedulePublish: async month => {
      const now = new Date().toISOString();
      localStorage.setItem(taskKey(), JSON.stringify(["publish_schedule", "publish_confluence_schedule"].map((kind,index) => ({
        id: "qa-job-"+index, kind, month, version: 2, requested_at: now, updated_at: now, stage: "queued", progress: 0,
      }))));
      return { ok: true, version: 2 };
    },
    pollMy: async () => ({ ok: true, poll: { id: "qa", month: "2026-12", due_at: "2026-12-01" } }),
    ackMy: async () => ({ ok: true, month: "2026-12" }),
  }, { get: (target, key) => target[key] || (async () => ({ ok: true, list: [], missing: [] })) });
`;

function luminance(color) {
  const channels = color.match(/[\d.]+/g).slice(0, 3).map(Number).map(value => {
    const normalized = value / 255;
    return normalized <= .04045 ? normalized / 12.92 : ((normalized + .055) / 1.055) ** 2.4;
  });
  return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
}

async function run() {
  const browser = await chromium.launch({
    executablePath: process.env.OTP_QA_BROWSER || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  });
  const issues = [];
  const results = [];
  try {
    const context = await browser.newContext({ reducedMotion: "reduce", timezoneId: "Europe/Moscow" });
    await context.addInitScript(theme => localStorage.setItem("otp_theme_v1", JSON.stringify({ theme, animOn: false })),
      process.env.OTP_QA_THEME || "classic");
    await context.route("**/*", async route => {
      const url = new URL(route.request().url());
      const name = decodeURIComponent(url.pathname.slice(1));
      if (url.hostname !== "otp.test") {
        return route.fulfill({ contentType: "application/json", body: "[]" });
      }
      if (name === "__qa/payload") {
        const slug = new URL(route.request().frame().url()).pathname.split("/")[2];
        const fixture = structuredClone(profiles.get(slug) || dashboard);
        if (process.env.OTP_QA_BONUS_PRESENTATION && fixture.employee) {
          const current = fixture.employee.history.at(-1);
          current.bonus = process.env.OTP_QA_BONUS_PRESENTATION === "zero" ? 0 : 18250;
          current.money = process.env.OTP_QA_BONUS_PRESENTATION === "zero" ? [{ amount: 0, text: "Выполнение KPI месяца (154%)" }, { amount: "0", text: "Выполнение SLA командой (75.7%)" }] : [
            { amount: 12000, text: "Выходные смены (3)" }, { amount: 5000, text: "Выполнение KPI месяца (154%)" },
            { amount: 0, text: "Выполнение SLA командой (75.7%)" }, { amount: -250, text: "Корректировка КПИ: 95%" },
            { amount: 1500, text: "Выполнение SLA командой (95%)" },
          ];
        }
        return route.fulfill({ json: fixture });
      }
      if (name === "assets/js/auth.js") return route.fulfill({ contentType: "text/javascript", body: auth });
      const file = path.resolve(name);
      if (!file.startsWith(process.cwd() + path.sep) || !fs.existsSync(file)) {
        return route.fulfill({ status: 404, body: "" });
      }
      return route.fulfill({ path: file });
    });
    let cursor = 0;
    const jobs = pages.flatMap(file => [1440, 390].map(width => ({ file, width })));
    async function worker() {
      const page = await context.newPage();
      let current;
      page.on("pageerror", error => {
        issues.push({ ...current, error: error.message });
        console.log("Ошибка", current.file, error.message);
      });
      while (cursor < jobs.length) {
        current = jobs[cursor++];
        await page.setViewportSize({ width: current.width, height: 960 });
        await page.goto("http://otp.test/" + current.file, { waitUntil: "domcontentloaded" });
        await page.waitForFunction(() => {
          const root = document.querySelector("#root");
          return root ? root.children.length > 0 : !!window.otp && !!window.OTP_DATA;
        }, undefined, { timeout: 8000 }).catch(() => issues.push({ ...current, error: "Содержимое не загрузилось" }));
        await page.waitForTimeout(120);
        if (process.env.OTP_QA_BONUS_PRESENTATION) {
          const block = page.locator(current.file.endsWith("/stats/index.html") ? "#detail-money" : "#bonus-items");
          const text = await block.textContent();
          if (process.env.OTP_QA_BONUS_PRESENTATION === "zero") {
            assert.equal(await block.locator(".bonus-item").count(), 0);
            assert.match(text, /Начислений за месяц нет/);
          } else {
            assert.equal(await block.locator(".bonus-item").count(), 4);
            assert.ok(!text.includes("154%") && !text.includes("75.7%") && !text.includes("95%Корректировка"));
            assert.match(text, /Выполнение KPI месяца/);
            assert.match(text, /Выполнение SLA командой \(95%\)/);
            assert.ok(!(await block.locator(".bonus-item .d").allTextContents()).some(label => /(?:KPI|КПИ).*%/iu.test(label)));
            assert.match(text, /-250/);
          }
        }
        if (process.env.OTP_QA_MONTHLY_PROFILE === "1" && current.file === "team/3def188ccc72/index.html") {
          assert.match(await page.locator("#plan-grid").textContent(), /Проверить личный план/);
          assert.match(await page.locator("#growth-list").textContent(), /Проверить личную зону роста/);
          assert.ok(!(await page.locator("#bonus-items").textContent()).includes("+-"));
          assert.ok(!(await page.locator("#root").textContent()).includes("Закрытая заметка"));
        }
        if (process.env.OTP_QA_SOURCES === "1" && current.file === "1bceb335668c/index.html") {
          await page.locator(".op-source").first().waitFor();
          const labels = await page.locator(".op-source").allTextContents();
          assert.ok(labels.some(label => label.includes("Сайт · Edge · Windows · ПК")));
          assert.ok(labels.some(label => label.includes("Приложение · <TEST-PC> · Windows")));
          assert.equal(await page.locator(".op-source TEST-PC").count(), 0);
        }
        if (current.file.endsWith("/schedule/index.html") && await page.locator("#sch-auto").count()) {
          await page.locator("#sch-auto").click();
          await page.locator("#sch-wish-priority").waitFor();
        }
        if (process.env.OTP_QA_LIVE === "1" && /\/(graph|start)\/index.html$/.test(current.file)) {
          for (const off of [false, true, false]) {
            await page.evaluate(async off => {
              const payload = structuredClone(window.OTP_EMP);
              const date = window.OTP_CALENDAR.today();
              const month = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
              const fio = payload.schedule.fio || payload.employee.fullName;
              payload.schedule.vacations = {};
              const data = payload.schedule.months[month] ||= { shifts: {}, lines: {} };
              (data.shifts[fio] ||= {})[date.getDate()] = off
                ? { sym: "В", kind: "off", title: "Выходной (отгул за выходную смену)" }
                : { sym: "Т", kind: "duty", title: "Дежурство «Тания»", time: "09:00–18:00" };
              window.OTP_AUTH.scheduleDelta = async () => ({
                ok: true, revision: off ? "off" : "work", payload: { schedule: payload.schedule }
              });
              await window.OTP_LIVE_SCHEDULE.refresh(true);
            }, off);
            if (current.file.endsWith("/start/index.html")) {
              await page.waitForFunction(off => document.querySelector("#st-shift").textContent.includes(off ? "Выходной (отгул" : "Тания"), off);
              assert.equal(await page.locator('[data-act="start"]').isDisabled(), off);
            } else {
              await page.waitForFunction(off => [...document.querySelectorAll(".gd-shift-t")].some(el => el.textContent.includes(off ? "Выходной (отгул" : "Тания")), off);
            }
          }
          if (current.file.endsWith("/start/index.html")) {
            await page.evaluate(() => {
              const date = window.OTP_CALENDAR.today();
              const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
              const event = { id: "qa-live-start", empSlug: window.OTP_EMP.employee.slug || window.OTP_EMP.employee.id,
                type: "shift_start", day, at: new Date(Date.now() - 600000).toISOString() };
              window.OTP_AUTH.api = async (_slug, path) => path.startsWith("otp_time_events") ? [event] : [];
              window.dispatchEvent(new Event("focus"));
            });
            await page.waitForFunction(() => !document.querySelector('[data-act="stop"]').disabled);
            await page.evaluate(async () => {
              const payload = structuredClone(window.OTP_EMP);
              const date = window.OTP_CALENDAR.today();
              const month = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
              payload.schedule.months[month].shifts[payload.schedule.fio || payload.employee.fullName][date.getDate()] =
                { sym: "В", kind: "off", title: "Выходной (отгул за выходную смену)", approvedDayoff: true };
              window.OTP_AUTH.scheduleDelta = async () => ({
                ok: true, revision: "approved-off", payload: { schedule: payload.schedule }
              });
              await window.OTP_LIVE_SCHEDULE.refresh(true);
            });
            assert.equal(await page.locator('[data-act="start"]').isDisabled(), true);
            assert.equal(await page.locator('[data-act="stop"]').isDisabled(), false);
          }
        }
        if (process.env.OTP_QA_PUBLICATION === "1" && current.file.endsWith("/schedule/index.html")) {
          await page.locator("#sch-auto-cancel").click();
          await page.locator("#sch-publish").click();
          await page.waitForFunction(() => document.querySelectorAll(".sch-job-list article").length === 2);
          assert.match(await page.locator("#sch-publication").textContent(), /Ожидает агента/);
          await page.evaluate(() => {
            const key = "qa-publication-" + innerWidth;
            const tasks = JSON.parse(localStorage.getItem(key));
            tasks[1] = { ...tasks[1], started_at: new Date().toISOString(), stage: "confluence_summary", progress: 65,
              message: "Обновление сводной страницы", result: { monthly: "https://confluence.centrofinans.ru/pages/viewpage.action?pageId=1" } };
            localStorage.setItem(key, JSON.stringify(tasks));
            window.dispatchEvent(new Event("focus"));
          });
          await page.locator('.sch-job progress[value="65"]').waitFor();
          await page.evaluate(() => {
            const key = "qa-publication-" + innerWidth;
            const tasks = JSON.parse(localStorage.getItem(key));
            tasks[1] = { ...tasks[1], stage: "confluence_summary_error", done_at: new Date().toISOString(), ok: false, message: "HTTP 403: Нет прав на запись" };
            localStorage.setItem(key, JSON.stringify(tasks)); window.dispatchEvent(new Event("focus"));
          });
          await page.locator(".sch-job.is-error").waitFor();
          assert.match(await page.locator(".sch-job.is-error").textContent(), /сводной страницы Confluence/);
          assert.match(await page.locator(".sch-job.is-error").textContent(), /HTTP 403/);
          assert.equal(await page.locator('.sch-job.is-error a[href*="pageId=1"]').count(), 1);
          await page.evaluate(() => {
            const key = "qa-publication-" + innerWidth;
            const tasks = JSON.parse(localStorage.getItem(key)).map(task => ({ ...task, done_at: new Date().toISOString(), ok: true, stage: "done", progress: 100, message: "Готово" }));
            localStorage.setItem(key, JSON.stringify(tasks)); window.dispatchEvent(new Event("focus"));
          });
          await page.waitForFunction(() => document.querySelectorAll(".sch-job.is-complete").length === 2);
          await page.reload({ waitUntil: "domcontentloaded" });
          await page.waitForFunction(() => document.querySelectorAll(".sch-job.is-complete").length === 2);
          await page.evaluate(() => {
            window.OTP_AUTH.scheduleTasks = async () => { throw new Error("Нет связи с очередью"); };
            window.dispatchEvent(new Event("focus"));
          });
          await page.waitForFunction(() => document.querySelector("#sch-publication").textContent.includes("Нет связи с очередью"));
          assert.equal(await page.locator(".sch-job.is-complete").count(), 2);
          console.log("Публикация: очередь, этап, ошибка, частичный результат, готовность, перезагрузка и потеря связи", current.width);
        }
        const style = await page.evaluate(() => {
          const body = getComputedStyle(document.body);
          const selects = [...document.querySelectorAll("select")].map(select => {
            const option = select.querySelector("option");
            const css = option && getComputedStyle(option);
            return css ? { color: css.color, background: css.backgroundColor } : null;
          }).filter(Boolean);
          return {
            bg: body.backgroundColor, font: body.fontFamily, scheme: body.colorScheme,
            buttons: [...document.querySelectorAll(".btn")].slice(0, 3).map(button => getComputedStyle(button).borderRadius),
            sidebar: !!document.querySelector(".op-nav"), selects,
            nav: [...document.querySelectorAll(".op-nav-desktop .nav-chip")].map(link => ({
              color: getComputedStyle(link).color,
              background: getComputedStyle(document.querySelector(".op-nav")).backgroundColor,
            })),
            overflow: document.documentElement.scrollWidth > innerWidth + 1,
            overflowing: [...document.querySelectorAll("main *")].filter(el =>
              el.getBoundingClientRect().right > innerWidth + 1 && el.getBoundingClientRect().width > 0)
              .slice(0, 8).map(el => ({ tag: el.tagName, class: el.className, width: el.getBoundingClientRect().width })),
          };
        });
        results.push({ ...current, ...style });
        if (results.length % 20 === 0) console.log("Проверено экранов", results.length, "из", jobs.length);
        if (style.overflow) issues.push({ ...current, error: "Горизонтальное переполнение страницы", elements: style.overflowing });
        if (!style.sidebar) issues.push({ ...current, error: "Нет общей навигации" });
        for (const link of style.nav) {
          const foreground = luminance(link.color), background = luminance(link.background);
          if ((Math.max(foreground, background) + .05) / (Math.min(foreground, background) + .05) < 4.5) {
            issues.push({ ...current, error: "Недостаточный контраст навигации" });
            break;
          }
        }
        if (style.buttons.some(radius => radius !== "8px")) issues.push({ ...current, error: "Кнопки отличаются от общего стиля", buttons: style.buttons });
        for (const option of style.selects) {
          const foreground = luminance(option.color), background = luminance(option.background);
          const contrast = (Math.max(foreground, background) + .05) / (Math.min(foreground, background) + .05);
          if (option.background === "rgba(0, 0, 0, 0)" || contrast < 4.5) {
            issues.push({ ...current, error: "Нечитаемые пункты списка", option });
            break;
          }
        }
        const screenshots = process.env.OTP_QA_SCREENSHOTS;
        const slug = current.file.split("/")[1];
        if (screenshots && (slug === profiles.keys().next().value || current.file.startsWith("1bceb335668c/"))) {
          const label = current.file.replaceAll("/", "-").replace(".html", "");
          await page.screenshot({ path: path.join(screenshots, current.width + "-" + label + ".png") });
          if (current.file.endsWith("/schedule/index.html")) {
            await page.locator("#sch-wish-priority").press("Alt+ArrowDown");
            await page.waitForTimeout(150);
            await page.screenshot({ path: path.join(screenshots, current.width + "-priority-options.png") });
            await page.keyboard.press("Escape");
          }
        }
      }
      await page.close();
    }
    await Promise.all([worker(), worker(), worker()]);
    const palettes = [...new Set(results.map(row => row.bg))];
    if (palettes.length !== 1) issues.push({ error: "Разные базовые фоны", palettes });
    console.log(JSON.stringify({ pages: pages.length, renders: results.length, palettes, issues }, null, 2));
    assert.equal(issues.length, 0, "Найдены несоответствия оформления");
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error.message); process.exitCode = 1; });
