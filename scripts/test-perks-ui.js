// Настоящие страницы, изолированная БД и вымышленные профили.
const {setup,tokens,awards} = require("./test-perks");
const { chromium } = require("playwright");
const fs=require("node:fs"),path=require("node:path"),assert=require("node:assert/strict");
async function run(){
 const {db,rpc}=await setup();
 const browser=await chromium.launch({executablePath:process.env.OTP_QA_BROWSER || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"});
 try{
 const errors=[];
 async function pageFor(slug,width,section="lvl"){
   const page=await browser.newPage({viewport:{width,height:900},timezoneId:"Europe/Moscow"});
   page.setDefaultTimeout(4500);
   page.on("pageerror",e=>errors.push(String(e.stack).slice(0,320)));
   await page.route("**/*",async route=>{
     const url=new URL(route.request().url());
     if(url.hostname!=="otp.test")return route.abort();
     if(url.pathname==="/rest/v1/rpc/otp_perks"){
       const {p_action,p_token,p_data}=route.request().postDataJSON();
       assert.equal(p_token,tokens[slug]);
       return route.fulfill({json:await rpc(slug,p_action,p_data)});
     }
     if(url.pathname==="/assets/js/auth.js")return route.fulfill({contentType:"text/javascript",body:
       "window.OTP_CLOUD_CFG={url:location.origin,key:'test'};window.OTP_AUTH={token:()=>"+JSON.stringify(tokens[slug])+",profileGet:async()=>({ok:true,payload:"+JSON.stringify({
         employee:{id:slug,fullName:"Тестовый Сотрудник",shortName:"Тест",status:"active",lvl:5,role:"Тест",stars:44,history:[],awards:awards.map(id=>({id,title:id,count:1,months:[]}))},
         rules:{levels:[{lvl:5,perks:["Линии L1 и L2"],title:"Офицер"}]},schedule:{months:{}},awardsCatalog:awards.map(id=>({id,title:id,icon:"ph-star",desc:id})),hrRules:{}
       })+"}),dataGet:async()=>({ok:true,payload:{}})};document.documentElement.classList.remove('auth-lock');"});
     if(url.pathname==="/admin")return route.fulfill({contentType:"text/html",body:'<section id="hr-sec"></section><script src="/assets/js/auth.js"></script><script src="/assets/js/perks.js"></script>'});
     if(url.pathname.includes("/assets/js/") && !/\/(auth|boot-profile|calendar|common|profile|perks|shift-details)\.js$/.test(url.pathname))
       return route.fulfill({contentType:"text/javascript",body:" "});
     const file=path.resolve("."+url.pathname);
     if(!file.startsWith(process.cwd()+path.sep)||!fs.existsSync(file))return route.abort();
     return route.fulfill({path:file});
   });
   const dir=fs.readdirSync("team").find(f=>fs.existsSync(path.join("team",f,section,"index.html")));
   await page.goto("https://otp.test"+(slug==="admin"?"/admin":"/team/"+dir+"/"+section+"/index.html"));
   try{await page.locator("#otp-perks h2").waitFor()}catch(e){throw Error(JSON.stringify(errors)+" "+(await page.locator("body").innerText()).slice(-400)+e.message)}
   return page;
 }
 const emp=await pageFor("qa",390),lead=await pageFor("frolov",1360);
 const admin=await pageFor("admin",1280);
 const colleague=await pageFor("other",390,"awards");
 assert.equal(await colleague.locator("[data-use]").count(),0);
 await colleague.getByText("Ежегодное «Признание»",{exact:true}).waitFor();
 for (const title of ["Думай иначе","Дедлайн-герой","ИИ-новатор"]) {
   await colleague.getByText(title,{exact:true}).first().waitFor();
 }
 await colleague.locator(".otp-perks summary").first().click();
 await colleague.locator("article[data-locked]").first().waitFor();
 assert.equal(await emp.locator(".pk-card").count(),9);
 assert.doesNotMatch(await emp.locator("#root").innerText(),/Линии L1/);
 const fit=async page=>assert.ok(await page.locator("#otp-perks").evaluate(el=>el.scrollWidth<=el.clientWidth+1));
 await fit(emp);await fit(lead);
 await emp.selectOption("#pk-favorite","pro");await emp.click("[data-favorite]");
 await emp.locator(".perk-badge").waitFor();
 for(const kind of ["early","late","free","expert","ideal","joker","gift"]){
   await emp.click('[data-use="'+kind+'"]');
   await fit(emp);
   await emp.click("[data-close]");
 }
 await emp.click('[data-use="quiet"]');
 await emp.fill('[name="date"]',"2027-01-05");
 await emp.fill('[name="time"]',"14:00");await emp.fill('[name="note"]',"Тест");
 await emp.click(".pk-fields button");
 await emp.getByText(/Январь 2027 исключён. Выберите/).waitFor();
 const d=new Date((await rpc("qa")).today+"T12:00Z");
 d.setUTCDate(d.getUTCDate()+60);
 await emp.fill('[name="date"]',d.toISOString().slice(0,10));await emp.click(".pk-fields button");
 await emp.locator("[data-decision=withdraw]").waitFor();
 await lead.click("[data-refresh]");await lead.click("[data-decision=approve]");
 await lead.locator("[data-decision=done]").waitFor();
 await admin.click("[data-refresh]");await admin.fill(".pk-row input","Возврат");await admin.click("[data-decision=cancel]");
 await admin.locator("[data-decision=cancel]").waitFor({state:"detached"});
 await emp.click("[data-refresh]");await emp.click('[data-use="gift"]');
 await emp.selectOption('[name="recipient"]',"other");await emp.selectOption('[name="kind"]',"early");
 await emp.fill('[name="date"]',d.toISOString().slice(0,10));await emp.click(".pk-fields button");
 await emp.locator("[data-decision=withdraw]").waitFor();
 await colleague.click("[data-refresh]");await colleague.click("[data-decision=accept]");
 await colleague.getByText("На согласовании",{exact:true}).waitFor();
 await lead.click("[data-refresh]");await lead.fill(".pk-row input","Нет замены");await lead.click("[data-decision=reject]");
 await lead.locator("[data-decision=reject]").waitFor({state:"detached"});
 await emp.click("[data-refresh]");await emp.click('[data-use="retry"]');
 await emp.locator("#poll-comment").waitFor();await fit(emp);
 await emp.fill("#poll-comment","Новое пожелание");await emp.click("#poll-save");
 await emp.locator("[data-decision=withdraw]").waitFor();
 await admin.click("[data-refresh]");await admin.click("[data-decision=approve]");
 await admin.locator("[data-decision=approve]").waitFor({state:"detached"});
 assert.equal((await rpc("qa")).polls.length,0);
 assert.equal((await db.query("select answers from otp_poll_answers where poll_id='next'")).rows[0].answers.comment,"Новое пожелание");
 assert.deepEqual(errors,[]);
 console.log("Профиль, 9 действий, любимая награда, две очереди и согласование правки опроса проверены");
 }finally{await browser.close();await db.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
