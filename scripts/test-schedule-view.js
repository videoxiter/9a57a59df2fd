// Локальная база и браузер без доступа к рабочему API.
"use strict";
const { PGlite } = require("@electric-sql/pglite");
const { chromium } = require("playwright");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const origin = "https://videoxiter.github.io/9a57a59df2fd/";
const token = "00000000-0000-0000-0000-000000000001";
const db = new PGlite();
const sql = file => fs.readFileSync("scripts/supabase_"+file+".sql","utf8");
async function setup() {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table otp_staff(slug text,page_hash text, is_admin bool,active bool);
    create table otp_sessions(slug text,token uuid,expires timestamptz);
    create table otp_profiles(slug text,payload jsonb);
    create table otp_schedule_published(month text);
    create table otp_requests(id int,type text,status text);
    create table otp_monthly_projection(id bool,epoch int);
    create function otp_profile_get(uuid,text) returns jsonb language sql as $$
      select jsonb_build_object('ok',true,'payload',payload) from public.otp_profiles limit 1
    $$;
  `);
  await db.exec(sql("v52_start_compact"));
  const v55 = sql("v55_schedule_view").replace("(now() at time zone 'Europe/Moscow')::date","date '2026-12-23'");
  await db.exec(v55);
  await db.exec(v55);
}
async function view(slug,mode,months=[],rev=null) {
  const r = await db.query("select otp_schedule_view($1,$2,$3,$4,$5) as r",[token,slug,mode,months,rev]);
  return r.rows[0].r;
}
async function run(browser, slug) {
  const data = JSON.parse(fs.readFileSync(path.join(process.env.OTP_QA_DATA_ROOT,"dist/profiles",slug+".json")));
  const who = data.employee.id;
  assert.ok(["eliseev","agarov","melnikov"].includes(who));
  await db.exec("truncate otp_staff,otp_sessions,otp_profiles,otp_requests");
  await db.query("insert into otp_staff values ($1,$2,false,true)",[who,slug]);
  await db.query("insert into otp_sessions values ($1,$2,now()+interval '1 hour')",[who,token]);
  await db.query("insert into otp_profiles values ($1,$2)",[slug,JSON.stringify(data)]);
  const key = "2026-12", fio = data.schedule.fio || data.employee.fullName;
  const month = data.schedule.months[key];
  const personal = await view(slug,"me",[key]);
  assert.deepEqual(Object.keys(personal.payload.schedule.months),[key]);
  assert.deepEqual(personal.payload.schedule.months[key].shifts[fio],month.shifts[fio]);
  assert.deepEqual(personal.payload.schedule.months[key].workplaces,month.workplaces);
  assert.deepEqual((await view(slug,"team",[key])).payload.schedule.months[key],month);
  const day = await view(who,"day");
  assert.deepEqual(day.payload.schedule.months[key].shifts[fio][23],month.shifts[fio][23]);
  assert.ok((await view(slug,"start")).payload.schedule.months[key]);
  assert.ok((await view(who,"content")).payload.employee);
  assert.equal((await view(slug,"me",[key],personal.revision)).unchanged,true);
  assert.equal((await view("other","me",[key],personal.revision)).error,"forbidden");
  assert.equal((await view(slug,"team",["wrong"])).error,"bad_request");
  await db.exec("insert into otp_requests values (1,'dayoff','approved')");
  assert.notEqual((await view(slug,"me",[key])).revision,personal.revision);
  await db.exec("update otp_staff set active=false");
  assert.equal((await view(slug,"me",[key],personal.revision)).error,"auth");
  await db.exec("update otp_staff set active=true");
  const ctx=await browser.newContext({serviceWorkers:"block",timezoneId:"Europe/Moscow"});
  try {
    let offline=false;
    const errors=[],calls=[];
    const page=await ctx.newPage();
    page.setDefaultTimeout(10000);
    page.on("pageerror", e=>errors.push(e.message));
    await page.clock.install({time:new Date("2026-12-29T11:00:00+03:00")});
    await page.addInitScript(id=>{localStorage.setItem("otp_sess_"+id,"qa");window.WebSocket=class{close(){}};},slug);
    await ctx.route("**/*",async route=>{
      const req=route.request(),url=req.url();
      if(req.method()==="GET" && url.startsWith(origin)){
        const name=url.slice(origin.length).split("?")[0];
        const file=path.resolve(name.endsWith("/")?name+"index.html":name);
        if (!file.startsWith(process.cwd()+path.sep)||!fs.existsSync(file)) return route.abort();
        return route.fulfill({path:file});
      }
      if(url.endsWith("/otp_schedule_view")){
        if(offline) return route.abort();
        const p=req.postDataJSON();
        calls.push([p.p_view,p.p_months]);
        return route.fulfill({json:await view(p.p_slug,p.p_view,p.p_months,p.p_revision)});
      }
      if(url.endsWith("/otp_profile_get")) errors.push("полный профиль");
      return route.fulfill({json:{ok:true,list:[],messages:[]}});
    });
    await page.goto(origin+"team/"+slug+"/graph/");
    await page.locator("#gs-panel .gs-day-head").waitFor();
    await page.click('[data-period="week"]');
    await page.locator("#gs-panel .gs-week").waitFor();
    assert.deepEqual(calls.at(-1),["me",[key,"2027-01"]]);
    await page.click('[data-scope="team"]');
    await page.locator("#gs-panel table").waitFor();
    assert.equal(calls.at(-1)[0],"team");
    await page.click('[data-period="next"]');
    await page.waitForFunction(()=>document.querySelector("#gs-panel").textContent.includes("2027"));
    await page.click('[data-scope="me"]');
    await page.locator('#gs-panel .gs-cell[data-day="31"]').waitFor();
    assert.deepEqual(calls.at(-1),["me",["2027-01"]]);
    offline=true;
    await page.reload();
    await page.getByText(/Только просмотр/).waitFor();
    assert.equal(await page.locator("#gs-form").count(),0);
    assert.deepEqual(errors,[]);
    console.log(who, "профиль, месяц, отдел, неделя, копия", ...[data,personal,day].map(x=>Buffer.byteLength(JSON.stringify(x))));
  } finally {await ctx.close();}
}
(async()=>{
  await setup();
  const browser=await chromium.launch({executablePath:process.env.OTP_QA_BROWSER || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"});
  try {
    const dir=path.join(process.env.OTP_QA_DATA_ROOT,"dist/profiles");
    const keys=fs.readdirSync(dir).filter(n=>/^[a-f0-9]{12}\.json$/.test(n)&&["agarov","eliseev","melnikov"].includes(JSON.parse(fs.readFileSync(path.join(dir,n))).employee?.id));
    assert.equal(keys.length,3);
    for(const n of keys) await run(browser,n.slice(0,12));
  } finally {await browser.close();await db.close();}
})().catch(err=>{console.error(err.message,err.stack?.slice(0,480));process.exitCode=1;});
