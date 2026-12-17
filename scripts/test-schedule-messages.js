const assert = require("node:assert/strict");
const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch({channel: "msedge"});
  try {
    const page = await browser.newPage();
    await page.route("https://otp.test/**", route => route.fulfill({ contentType:"text/html", body:"<body></body>" }));
    await page.goto("https://otp.test/");
    page.setDefaultTimeout(4000);
    await page.evaluate(() => {
      window.OTP_BOOT = { slug:"qa" };
      window.banners = [];
      window.Notification = class {
        static permission = "granted";
        constructor(title) { banners.push(title); }
      };
      const messages = ["published","changed","poll"].map(kind => ({kind,id:kind,month:"2027-01",acked:["app"]}));
      let fail = true;
      window.OTP_AUTH = {
        token: () => "qa",
        scheduleMessages: async () => ({ok:true,messages}),
        confirmMessage: async (_, id) => {
          if (fail) { fail=false; return {ok:false}; }
          messages.find(m => m.id === id).acked.push("browser");
          return {ok:true};
        }
      };
    });
    await page.addScriptTag({path:"assets/js/schedule-messages.js"});
    const button = page.getByRole("button",{name:"Ознакомлен(а)"});
    await button.waitFor();
    await page.keyboard.press("Escape");
    await button.click();
    await page.getByText("Не удалось подтвердить", {exact:false}).waitFor();
    for (const title of ["График опубликован","График изменён","Открыт опрос по графику"]) {
      await page.getByRole("heading",{name:title}).waitFor();
      await page.waitForFunction(t => window.banners.includes(t),title);
      await button.click();
    }
    await button.waitFor({state:"hidden"});
    assert.equal(await page.evaluate(() => banners.length),3);
    console.log("Edge: три сообщения, повтор после ошибки, Escape и подтверждения проверены");
  } finally { await browser.close(); }
})().catch(err => {console.error(err); process.exitCode = 1;});
