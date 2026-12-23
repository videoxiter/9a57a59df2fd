// В сеть разрешены только статические GET GitHub Pages при OTP_START_LIVE=1.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require(process.env.OTP_PLAYWRIGHT || "playwright");
const base = "https://videoxiter.github.io/9a57a59df2fd/";
const live = process.env.OTP_START_LIVE === "1";
const slug = "9f4f056f3e64";
const payload = JSON.parse(fs.readFileSync(path.join(process.env.OTP_QA_DATA_ROOT || ".", "dist/profiles", slug + ".json")));
assert.equal(payload.employee.id,"pestovsky");

async function scenario(browser, mode, section="start/") {
  const ctx = await browser.newContext({serviceWorkers:"block", timezoneId:"Europe/Moscow"});
  try {
    const page = await ctx.newPage();
    page.setDefaultTimeout(20000);
    const errors = [], logins = [];
    let checks = 0, reads = 0;
    page.on("pageerror", e => errors.push(e.message));
    await page.addInitScript(({slug,mode}) => {
      if (["loaded","expired","offline","forbidden"].includes(mode)) localStorage.setItem("otp_sess_"+slug,"qa-session");
      if (mode === "admin") localStorage.setItem("otp_sess_"+slug,"qa-expired");
      window.WebSocket = class { close() {} };
      window.Notification = class { static permission = "denied"; };
    }, {slug,mode});
    await ctx.route("**/*", async route => {
      const req = route.request(), url = new URL(req.url());
      if (req.method() === "GET" && req.url().startsWith(base)) {
        if (live) return route.continue();
        const name = decodeURIComponent(url.pathname.slice(new URL(base).pathname.length));
        const file = path.resolve(name.endsWith("/") ? name + "index.html" : name);
        if (!file.startsWith(process.cwd()+path.sep) || !fs.existsSync(file)) return route.abort();
        return route.fulfill({path:file});
      }
      if (req.method() !== "POST") return route.fulfill({json:[]});
      const rpc = url.pathname.split("/").pop();
      if (rpc === "otp_check_session") { checks++; return route.abort(); }
      if (rpc === "otp_login") {
        logins.push(req.postDataJSON().p_slug);
        await new Promise(resolve => setTimeout(resolve,300));
        if (mode === "timeout") return;
        if (mode === "network") return route.abort();
        if (mode === "broken") return route.fulfill({contentType:"application/json",body:'{"ok":'});
        if (mode === "server") return route.fulfill({status:503,json:{}});
        if (mode === "bad") return route.fulfill({json:{ok:false,error:"bad_password"}});
        return route.fulfill({json:{ok:true,token:"qa-issued",admin:mode==="admin"}});
      }
      if (rpc === "otp_profile_get_start" || rpc === "otp_profile_get" || (section === "graph/" && rpc === "otp_schedule_view")) {
        reads++;
        if (mode==="admin" && req.postDataJSON().p_token==="qa-expired") {
          return route.fulfill({json:{ok:false,error:"auth"}});
        }
        if (mode === "offline") return route.abort();
        if (mode === "expired" || mode === "forbidden") return route.fulfill({json:{ok:false,error:mode==="expired"?"auth":"forbidden"}});
        return route.fulfill({json:{ok:true,payload}});
      }
      return route.fulfill({json:rpc==="api"?[]:{ok:true,messages:[],list:[],unchanged:true}});
    });
    await page.goto(base+"team/"+slug+"/"+section,{waitUntil:"domcontentloaded"});
    if (mode === "loaded") {
      await page.waitForFunction(() => window.OTP_EMP && document.querySelector("#root")?.children.length && !document.querySelector("#otp-start-info"));
      if (section==="start/") await page.locator("#st-actions").waitFor();
      await page.waitForTimeout(500);
      assert.equal(checks,0);
      assert.equal(reads,1);
      assert.equal(await page.locator(".auth-gate").count(),0);
    } else if (mode==="offline" || mode==="forbidden") {
      await page.locator("#root").filter({hasText:mode==="offline"?/Не удалось/:/Нет доступа/}).waitFor();
      assert.equal(await page.locator(".auth-gate").count(),0);
      assert.equal(await page.evaluate(slug=>localStorage.getItem("otp_sess_"+slug),slug),"qa-session");
    } else if (mode==="expired") {
      await page.locator("#bp-pass").waitFor();
      assert.equal(await page.evaluate(()=>!!window.OTP_EMP),false);
    } else {
      await page.locator("#bp-pass").fill("qa-fake-only");
      if (mode==="admin") await page.locator("#bp-admin").check();
      const busy = await page.evaluate(() => {
        const input = document.querySelector("#bp-pass"), button = document.querySelector("#bp-go");
        for (let n=0;n<3;n++) {
          button.click();
          input.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter"}));
        }
        return button.disabled && button.textContent==="Выполняется вход…";
      });
      assert.equal(busy,true);
      if (mode==="login" || mode==="admin") await page.locator("#st-actions").waitFor();
      else {
        const messages = {timeout:/вовремя/,network:/прервалась/,broken:/прочитать/,server:/Ошибка сервера/,bad:/Неверный пароль/};
        await page.locator("#bp-err").filter({hasText:messages[mode]}).waitFor();
        assert.equal(await page.locator("#bp-go").isEnabled(),true);
        const info = await page.evaluate(()=>localStorage.getItem("otp_auth_issue"));
        assert.ok(info && !info.includes("qa-"));
      }
    }
    assert.deepEqual(errors,[]);
    assert.deepEqual(logins,["loaded","expired","offline","forbidden"].includes(mode)?[]:[mode==="admin"?"admin":slug]);
    console.log(section || "bonus",mode,"запросов входа",logins.length);
  } finally { await ctx.close(); }
}

(async()=>{
  const browser=await chromium.launch({executablePath:process.env.OTP_QA_BROWSER || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"});
  try {
    const sections = live ? ["start/","settings/"] : ["",...fs.readdirSync("team/"+slug,{withFileTypes:true}).filter(x=>x.isDirectory()).map(x=>x.name+"/")];
    const jobs=[...sections.map(s=>["loaded",s]),...["expired","forbidden","network","offline","broken","bad","server","login","admin","timeout"].map(mode=>[mode])];
    while(jobs.length) await Promise.all(jobs.splice(0,3).map(args=>scenario(browser,...args)));
  } finally {await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
