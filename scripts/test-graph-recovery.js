// Все обращения к серверу данных перехвачены. Используем локальный профиль.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { chromium } = require(process.env.OTP_PLAYWRIGHT || "playwright");
const base = "https://videoxiter.github.io/9a57a59df2fd/";
const slug = "114778baa83f";
const payload = JSON.parse(fs.readFileSync(path.join(process.env.OTP_QA_DATA_ROOT || ".", "dist/profiles", slug + ".json")));
assert.equal(payload.employee.id, "khasanov");
async function run(browser, mode) {
  const ctx = await browser.newContext({serviceWorkers:"block", timezoneId:"Europe/Moscow"});
  try {
    let reads = 0, calendars = 0;
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.clock.install({time:new Date("2026-12-22T17:20:00+03:00")});
    await page.addInitScript(id => {
      localStorage.setItem("otp_sess_" + id, "qa-local");
      window.WebSocket = class { close() {} };
    },slug);
    await ctx.route("**/*", async route => {
      const req = route.request(), url = req.url();
      if (req.method() === "GET" && url.startsWith(base)) {
        const name = url.slice(base.length).split("?")[0];
        if (mode === "broken" && name.endsWith("/profile.js")) return route.abort();
        if (name.endsWith("/calendar.js") && ++calendars === 1 && mode === "retry") return route.abort();
        if (process.env.OTP_START_LIVE) return route.continue();
        const file = path.resolve(name.endsWith("/") ? name + "index.html" : name);
        if (!file.startsWith(process.cwd()+path.sep) || !fs.existsSync(file)) return route.abort();
        return route.fulfill({path:file});
      }
      if (url.endsWith("/otp_schedule_view")) {
        reads++;
        if (mode === "deny") return route.fulfill({json:{ok:false,error:"forbidden"}});
        if (mode === "timeout" && reads === 1) return;
        if (mode === "offline" || (mode === "retry" && reads===1)) return route.abort();
        if (mode === "retry" && reads===2) return route.fulfill({body:'{"ok":',contentType:"application/json"});
        return route.fulfill({json:{ok:true,payload}});
      }
      return route.fulfill({json:{ok:true,unchanged:true,list:[],messages:[]}});
    });
    const direct = mode === "today";
    await page.goto(base+"team/"+slug+"/graph/"+(direct ? "" : "?month=2027-01"));
    if (mode === "deny") await page.getByText("Нет доступа к этой странице.").waitFor();
    else if (mode === "offline" || mode === "broken") await page.getByRole("button",{name:"Повторить"}).waitFor();
    else if (direct) await page.locator("#gs-panel .gs-day-head").waitFor();
    else {
      await page.locator('#gs-panel .gs-cell[data-day="31"]').waitFor();
      assert.equal(await page.locator("#gs-panel .gs-cell[data-day]").count(),31);
      assert.match(await page.locator("#gs-panel").innerText(),/2027/);
    }
    assert.equal(reads,["retry","offline"].includes(mode) ? 3 : mode === "timeout" ? 2 : 1);
    assert.deepEqual(errors,[]);
    console.log(mode,reads);
  } finally { await ctx.close(); }
}
(async () => {
  const browser = await chromium.launch({executablePath:process.env.OTP_QA_BROWSER || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"});
  try { await Promise.all(["today","retry","deny","offline","timeout","broken"].map(m=>run(browser,m))); }
  finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
