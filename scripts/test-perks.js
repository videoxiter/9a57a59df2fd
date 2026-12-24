const { PGlite } = require("@electric-sql/pglite");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const uid = () => crypto.randomUUID();
const tokens = Object.fromEntries(["admin","frolov","qa","other"].map(x=>[x,uid()]));
const awards = ["legend","hero","stability","discipline","pro","learning","breakthrough","engagement"];
async function setup() {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated;
    create table otp_staff(slug text primary key,page_hash text,active boolean,fio text);
    create table otp_sessions(slug text,token uuid,expires timestamptz);
    create table otp_profiles(slug text,payload jsonb);
    create function otp_monthly_overlay(jsonb) returns jsonb language sql as $$select $1$$;
    create table otp_polls(id text,month text,approved_at timestamptz,status text);
    create table otp_poll_answers(emp_slug text,poll_id text,answers jsonb,updated_at timestamptz);
    create table otp_schedule_published(month text);
    insert into otp_polls values ('next','2099-12',null,'closed'),('jan','2027-01',null,'closed');
    insert into otp_poll_answers select 'qa',id,'{"comment":"Тест","dec31":true}',now() from otp_polls;
  `);
  for (const [slug,token] of Object.entries(tokens)) {
    await db.query("insert into otp_staff values($1,$1,true,$1)",[slug]);
    await db.query("insert into otp_sessions values($1,$2,now()+interval '1 day')",[slug,token]);
    if(slug!=="admin") await db.query("insert into otp_profiles values($1,$2)",[slug,JSON.stringify({employee:{
      id:slug,lvl:slug==="other"?1:5,awards:slug==="other"?[]:awards.map(id=>({id}))}})]);
  }
  await db.exec(fs.readFileSync("scripts/supabase_v58_perks.sql","utf8"));
  const rpc = async (slug,action="list",data={})=>(await db.query("select otp_perks($1,$2,$3) result",[tokens[slug]||slug,action,JSON.stringify(data)])).rows[0].result;
  return { db,rpc };
}
async function run(){
 const {db,rpc}=await setup();
 try{
 const {period,today,polls}=await rpc("qa");
 const date=new Date(today+"T12:00Z");
 date.setUTCDate(date.getUTCDate()+6-date.getUTCDay()+7);
 if(date.toISOString().startsWith("2027-01")) date.setUTCDate(date.getUTCDate()+35);
 const make=(benefit,source=benefit)=>({id:uid(),period,benefit,source,details:{date:date.toISOString().slice(0,10),time:"12:00",shift:"2",role:"ALL",note:"Тема"}});
 const ok=async(...args)=>{const a=await rpc(...args);assert.ok(a.ok,JSON.stringify([args,a]));return a};
 const fail=async(code,...args)=>assert.equal((await rpc(...args)).error,code);
 await fail("auth",uid());
 await fail("locked","other","favorite",{award:"pro"});
 await fail("locked","other","create",make("ideal"));
 await fail("locked","other","create",make("quiet","joker"));
 for(const benefit of ["ideal","free","early","late","quiet","expert"]){
   const req=make(benefit);
   await ok("qa","create",req);
   await ok("qa","create",req);
   await fail("used","qa","create",make("expert","joker"));
   await ok("qa","favorite",{award:"hero"});
   await ok("qa","favorite",{award:""});
   await fail("forbidden","qa","approve",req);
   await fail("forbidden","other","approve",req);
   assert.equal((await ok("other")).requests.length,0);
   await ok("qa","withdraw",req);
 }
 const jan=make("free");jan.details.date="2027-01-03";
 await fail("invalid","qa","create",jan);
 const gift={...make("expert","gift"),recipient:"other"};
 await ok("qa","create",gift);
 await fail("forbidden","admin","approve",gift);
 await ok("other","accept",gift);
 await ok("frolov","approve",gift);
 await fail("forbidden","admin","approve",gift);
 await ok("admin","cancel",{...gift,reason:"Отмена"});
 const joker=make("free","joker");
 await ok("qa","create",joker);
 await fail("reason","admin","reject",joker);
 await ok("admin","reject",{...joker,reason:"Отказ"});
 const own=make("early");await ok("frolov","create",own);
 await fail("forbidden","frolov","approve",own);
 await ok("admin","approve",own);await ok("admin","done",own);
 await fail("used","frolov","create",make("quiet"));
 assert.equal(polls.length,1);
 const retry=make("retry");
 retry.details={poll:"jan",before:polls[0].answers,answers:{off_dates:[4],third_weeks:[],weekend_dates:[],weekend_times:{},comment:"Правка"}};
 await fail("closed","qa","create",retry);
 retry.details.poll="next";await ok("qa","create",retry);
 await db.exec("insert into otp_schedule_published values('2099-12')");
 await fail("closed","admin","approve",retry);
 await db.exec("delete from otp_schedule_published");
 await ok("admin","approve",retry);
 const rows=(await db.query("select answers from otp_poll_answers order by poll_id")).rows;
 assert.equal(rows[0].answers.comment,"Тест");
 assert.equal(rows[1].answers.comment,"Правка");
 assert.equal(rows[1].answers.dec31,true);
 await db.exec("update otp_perk_requests set period=period-interval '1 month' where employee='qa'");
 await ok("qa","create",make("expert"));
 await fail("used","qa","create",make("early"));
 await db.exec("set role anon");
 await assert.rejects(db.query("select * from otp_perk_requests"));
 await ok("qa");
 console.log("Привилегии: права, квота, подарки, отказ, согласование, защита января и опрос проверены");
 }finally{await db.close()}
}
module.exports={setup,tokens,awards};
if(require.main===module)run().catch(e=>{console.error(e.message,e.where);process.exitCode=1});
