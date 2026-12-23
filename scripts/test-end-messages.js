// Локальная БД и настоящая функция доставки. Внешние вызовы заменены заглушками.
const fs=require("node:fs"), vm=require("node:vm"), assert=require("node:assert/strict");
const {stripTypeScriptTypes}=require("node:module");
const {PGlite}=require("@electric-sql/pglite");
(async()=>{
 const db=new PGlite();
 await db.exec(`
 create role anon; create role authenticated; create role service_role;
 create table otp_staff(slug text,page_hash text,fio text,active boolean default true);
 insert into otp_staff values ('eliseev','page','Елисеев'),('admin','admin','Евгений'),('frolov','lead','Павел');
 create table otp_time_events(id text primary key,"empSlug" text,day text,type text,at timestamptz);
 insert into otp_time_events values ('start','page','2099-12-23','shift_start','2099-12-23 09:18+03');
 create table otp_profiles(slug text,payload jsonb);
 insert into otp_profiles values('page','{"schedule":{"months":{"2099-12":{"shifts":{"Елисеев":{"23":{"sym":"2","time":"09:00–18:00"}}}}}}}');
 create function otp_schedule_effective(jsonb) returns jsonb language sql as $$select $1$$;
 create function otp_status_delegate(text,text,text,text,text,text) returns jsonb language sql as $$
 select '{"ok":true,"revision":"2099-12-23|start","actions":["shift_stop"]}'::jsonb $$;
 create table qa_clock(t timestamptz); insert into qa_clock values('2099-12-23 16:00+03');
 create function qa_now() returns timestamptz language sql as $$select t from public.qa_clock$$;
 `);
 for (const file of ["v56_work_until","v57_end_messages"]) await db.exec(
   fs.readFileSync("scripts/supabase_"+file+".sql","utf8").replaceAll("clock_timestamp()","public.qa_now()").replace("h.until_at<=now()","h.until_at<=public.qa_now()").replace("h.until_at<=now()","h.until_at<=public.qa_now()"));
 const query=async (sql,args=[])=> (await db.query(sql,args)).rows;
 const call=async(actor,action,reason,rev)=>(await query("select otp_status_delegate($1,'eliseev',$2,$3,$4,'qa') as r",[actor,action,reason,rev]))[0].r;
 const read=()=>call("admin",null,null,null);
 const set=async(time,who="admin")=>call(who,time?"set_end":"clear_end",time,(await read()).revision);
 const sent=[];let failure="";
 const env={SUPABASE_URL:"https://qa.invalid",SUPABASE_SERVICE_ROLE_KEY:"test",YANDEX_BOT_TOKEN:"test",DISCO_CHAT_ID:"forbidden",TEAM_LOGINS:JSON.stringify({"Елисеев":"eliseev-test"})};
 let handler;
 const mock=async(url,init)=>{
   if(url.includes("messenger.yandex")){
     const body=JSON.parse(init.body);
     assert.equal(body.login,"eliseev-test"); assert.ok(!body.chat_id && !body.thread_id);
     if(failure==="offline") throw Error("dns error");
     if(failure==="reject") return Response.json({ok:false},{status:429});
     sent.push(body.text);
     if(failure==="lost") throw Error("timeout");
     return Response.json({ok:true,message_id:sent.length});
   }
   const u=new URL(url), p=u.searchParams, body=JSON.parse(init.body||"{}");
   if(u.pathname.endsWith("/otp_end_claim"))return Response.json((await query("select otp_end_claim($1,$2) as r",[body.p_revision,body.p_phase]))[0].r);
   assert.ok(u.pathname.endsWith("/otp_end_delivery"));
   const args=[p.get("revision").slice(3),p.get("phase").slice(3)];
   if(init.method==="PATCH"){
     await query("update otp_end_delivery set state=$3,message_id=$4 where revision=$1 and phase=$2 and state='sending'",[...args,body.state,body.message_id]);
     return new Response(null,{status:204});
   }
   return Response.json(await query("select state from otp_end_delivery where revision=$1 and phase=$2",args));
 };
 const deliver=vm.runInNewContext(stripTypeScriptTypes(fs.readFileSync("supabase/functions/cron/index.ts","utf8").replace(/^import .*$/gm,""))+"\ndeliverEnd",{Deno:{env:{get:k=>env[k]},serve:fn=>handler=fn},fetch:mock,Response,AbortSignal,console});
 const immediate=async rev=>(await handler(new Request("https://qa.invalid",{method:"POST",headers:{apikey:"test","x-otp-end-revision":rev}}))).json();
 const rev=(await read()).revision;
 assert.equal((await call("bolgov","set_end","18:54",rev)).error,"forbidden");
 const one=(await set("18:54")).endRevision;
 assert.equal((await call("admin","set_end","18:54",rev)).ok,false);
 assert.equal((await set("18:54")).delivery,"unchanged");
 await Promise.all([immediate(one),deliver(one,"change"),immediate(one)]);
 assert.equal(sent.length,1); assert.match(sent[0],/Смена №2 · 09:00–18:00.*18:54.*Евгений/s);
 const old=(await set("19:05")).endRevision;
 const next=(await set("19:10","frolov")).endRevision;
 assert.equal(await deliver(old,"change"),"obsolete");
 assert.equal(await deliver(old,"due"),"obsolete");
 failure="offline";assert.equal(await deliver(next,"change"),"pending");
 failure="reject";assert.equal(await deliver(next,"change"),"pending"); failure="";
 assert.equal(await deliver(next,"change"),"sent");assert.match(sent[1],/19:05.*19:10.*Павел/s);
 const clear=(await set(null)).endRevision;
 failure="lost";assert.equal(await deliver(clear,"change"),"unknown");failure="";
 await deliver(clear,"change");assert.equal(sent.length,3); assert.match(sent[2],/снято/);
 const due=(await set("18:54")).endRevision;
 await deliver(due,"change"); await deliver(due,"due");assert.equal(sent.length,4);
 await db.exec("update qa_clock set t='2099-12-23 18:54+03'");
 await Promise.all([deliver(due,"due"),deliver(due,"due")]);
 assert.equal(sent.length,5);assert.match(sent[4],/Наступило.*18:54/);
 const history=(await read()).endHistory;
 assert.equal(history.length,5); assert.equal(history.filter(x=>x.state==="sent").length,3);
 console.log("Елисеев — 5 сообщений в тестовой личке, 0 в канале. Гонка, повторы, замена, снятие, потеря ответа, срок и история проверены.");
 await db.close();
})().catch(err=>{console.error(err.message,err.where,err.stack?.slice(0,320));process.exitCode=1;});
