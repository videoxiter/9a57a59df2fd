// NODE_PATH должен указывать на node_modules с @electric-sql/pglite.
const { PGlite } = require("@electric-sql/pglite");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

async function database() {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create table fixture(data jsonb);
      create function public.otp_profile_get(uuid,text) returns jsonb language sql security definer as $$
        select case when $1 is null then '{"ok":false,"error":"forbidden"}'::jsonb
          else jsonb_build_object('ok',true,'payload',data) end from public.fixture
      $$;
    `);
    const sql = fs.readFileSync("scripts/supabase_v46_schedule_delta.sql", "utf8");
    await db.exec(sql);
    await db.exec(sql);
    const payload = {employee:{fullName:"Тест"}, privateField:123, schedule:{months:{}, padding:"x".repeat(420000)}};
    await db.query("insert into fixture values ($1)", [JSON.stringify(payload)]);
    const token = "00000000-0000-0000-0000-000000000001";
    async function read(rev=null, key=token, slug="test") {
      return (await db.query("select public.otp_schedule_delta($1,$2,$3) as r", [key,slug,rev])).rows[0].r;
    }
    await db.exec("set role anon");
    const first = await read();
    assert.equal(first.payload.employee.fullName,"Тест");
    assert.equal(first.payload.privateField,undefined);
    const same = await read(first.revision);
    assert.deepEqual(same,{ok:true,unchanged:true});
    assert.deepEqual(await read(first.revision,null),{ok:false,error:"forbidden"});
    await db.exec("reset role; update fixture set data = jsonb_set(data,'{schedule,months}', '{\"new\":true}')");
    const changed = await read(first.revision);
    assert.notEqual(changed.revision, first.revision);
    assert.equal(changed.payload.schedule.months.new,true);
    await db.exec(`update fixture set data = '{"employees":[{"slug":"admin","fullName":"Руководитель"}],"schedule":{}}'`);
    assert.equal((await read(null,token,"__data")).payload.employee.fullName,"Руководитель");
    console.log("Размеры тестовых ответов в байтах", ...[first,same].map(v=>Buffer.byteLength(JSON.stringify(v))));
  } finally { await db.close(); }
}

async function browser() {
  let now=100000, tick, status=200;
  const requests=[];
  const data={schedule:{v:1}};
  const window={OTP_EMP:data, OTP_BOOT:{slug:"test"}, OTP_CLOUD_CFG:{url:"https://example.invalid",key:"test"},
    dispatchEvent(){},addEventListener(){}};
  const context=vm.createContext({window,document:{visibilityState:"visible",addEventListener(){}},
    Date:{now:()=>now},localStorage:{getItem:()=>"test"},Event:class {},
    setInterval(fn,ms){assert.equal(ms,30000);tick=fn;},
    fetch:async(url,params)=>{
      const body=JSON.parse(params.body);
      requests.push([url.split("/").pop(),body.p_revision]);
      return {ok:status===200,status,json:()=>body.p_revision ? {ok:true,unchanged:true} :
        {ok:true,revision:"abc",payload:{schedule:{v:2}}}};
    }});
  for(const name of ["auth","live-schedule"]) vm.runInContext(fs.readFileSync("assets/js/"+name+".js","utf8"),context);
  await tick(); now+=30000; await tick();
  assert.equal(data.schedule.v,2);
  assert.deepEqual(requests[1],["otp_schedule_delta","abc"]);
  await window.OTP_LIVE_SCHEDULE.refresh(true);
  assert.equal(requests[2][1],null);
  status=403; now+=30000; await tick(); assert.equal(requests.length,4);
  status=404; now+=30000; await tick(); assert.equal(requests.at(-1)[0],"otp_profile_get");
}

function sockets() {
  const source=fs.readFileSync("assets/js/common.js","utf8");
  const sockets=[], timers=[], listeners={};
  const target={addEventListener(name,fn){listeners[name]=fn;}};
  const ctx=vm.createContext({window:target,document:target,WebSocket:class {constructor(){sockets.push(this);}},
    clearInterval(){},clearTimeout(){},setTimeout(fn,delay){timers.push({fn,delay});return timers.length;}});
  vm.runInContext(source.slice(source.indexOf("function realtime("),source.indexOf("otp.realtime ="))+
    'realtime("test",()=>{},{url:"https://example.invalid",key:"test"})',ctx);
  for(const delay of [3000,6000,12000,24000,48000,96000,192000,300000,300000]) {
    const count=sockets.length;
    sockets.at(-1).onclose(); listeners.visibilitychange();
    assert.equal(sockets.length,count);
    assert.equal(timers.length,1);
    const timer=timers.shift(); assert.equal(timer.delay,delay); timer.fn();
  }
  sockets.at(-1).onmessage({data:'{"event":"phx_reply","payload":{"status":"ok"}}'});
  sockets.at(-1).onclose();assert.equal(timers[0].delay,3000);
}

(async()=>{await database(); await browser(); sockets();console.log("SQL, браузер и Realtime проверены");})()
  .catch(error=>{console.error(error);process.exitCode=1;});
