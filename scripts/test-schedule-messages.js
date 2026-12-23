const assert = require("node:assert/strict");
const { chromium } = require("playwright");

(async () => {
  const browser = await chromium.launch({channel: "msedge"});
  try {
    for (const [slug, name] of [["9f4f056f3e64","Пестовский"],["f20f3afe5d45","Елисеев"]]) {
      const page = await browser.newPage();
      await page.route("**/*", route => route.fulfill({ contentType:"text/html",
        body:'<body><button id="work" onclick="this.textContent=1">Начало смены</button></body>' }));
      await page.goto("https://otp.test/team/" + slug + "/start/");
      page.setDefaultTimeout(4500);
      await page.evaluate(slug => {
        window.OTP_BOOT = { slug };
        window.banners = [];
        window.Notification = class {
          static permission = "granted";
          constructor(title) { banners.push(title); }
        };
        window.messages = ["published","changed"].map(kind => ({kind,id:kind,month:"2099-12",acked:[]}));
        window.calls = [];
        window.offline = true;
        window.OTP_AUTH = {
          token: () => "fake",
          scheduleMessages: async () => ({ok:true,messages}),
          confirmMessage: async (account,id,signal) => {
            if (account !== slug || !signal) throw Error();
            calls.push(id);
            if (offline) throw Error("timeout");
            return {ok:true};
          }
        };
      },slug);
      const load = () => page.addScriptTag({path:"assets/js/schedule-messages.js"});
      await load();
      const ok = page.getByRole("button",{name:"Ознакомлен(а)"});
      await ok.waitFor();
      await page.getByRole("heading",{name:"График изменён"}).waitFor();
      assert.equal(await page.locator("dialog").evaluate(n=>n.matches(":modal")),false);
      await page.locator("#work").click();
      assert.equal(await page.locator("#work").textContent(),"1");
      assert.match(await page.getByText("Открыть график").getAttribute("href"),/graph\/\?month=2099-12/);
      await page.getByText("Напомнить через 30 минут").click();
      await ok.waitFor({state:"hidden"});
      await page.evaluate(() => {
        const key = "otp-receipt:" + OTP_BOOT.slug + ":changed";
        if (Math.abs(+localStorage[key]-Date.now()-1800000)>5000) throw Error("30 минут");
        localStorage[key] = Date.now()-1;
        dispatchEvent(new Event("focus"));
      });
      await ok.click();
      await ok.waitFor({state:"hidden"});
      await page.waitForFunction(()=>calls.length>0);
      assert.equal(await page.evaluate(()=>localStorage["otp-receipt:"+OTP_BOOT.slug+":changed"]),"pending");
      await page.evaluate(()=>{offline=false;dispatchEvent(new Event("online"));});
      await page.waitForFunction(()=>!localStorage["otp-receipt:"+OTP_BOOT.slug+":changed"]);
      assert.deepEqual(await page.evaluate(()=>calls),["changed","changed"]);
      await page.evaluate(()=> {
        messages.push({kind:"changed",month:"2099-12",id:"next",acked:["app"]});
        dispatchEvent(new Event("focus"));
      });
      await page.waitForTimeout(120);
      assert.equal(await ok.isVisible(),false);
      await page.evaluate(()=> {
        messages.push({kind:"poll",month:"2099-12",id:"poll",acked:["app"]});
        dispatchEvent(new Event("focus"));
      });
      await ok.waitFor();
      await page.keyboard.press("Escape");
      assert(await ok.isVisible());
      await ok.click();
      await ok.waitFor({state:"hidden"});
      await page.close();
      console.log(name, "— сайт, доступ к смене, повтор, очередь, канал приложения и опрос проверены");
    }
  } finally { await browser.close(); }
})().catch(err => {console.error(err); process.exitCode = 1;});
