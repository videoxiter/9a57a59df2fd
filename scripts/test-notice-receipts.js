// Только локальная база в памяти. Два независимых тестовых сотрудника.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { PGlite } = require("@electric-sql/pglite");

(async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create table otp_staff(slug text, active boolean);
      create table otp_sessions(slug text, token uuid, expires timestamptz);
      create table otp_schedule_messages(id uuid, month text, kind text, created_at timestamptz);
      create table otp_schedule_published(month text, updated_at timestamptz);
      create table otp_message_receipts(emp text,message text,channel text, primary key(emp,message,channel));
      create table otp_polls(id uuid,params jsonb,month text,created timestamptz,status text,due_at timestamptz);
      create table otp_poll_answers(poll_id uuid,emp_slug text);
      insert into otp_staff values ('pestovskiy',true),('eliseev',true);
      insert into otp_sessions select slug,gen_random_uuid(),now()+interval '1 hour' from otp_staff;
      insert into otp_schedule_published values ('2099-12',now());
      insert into otp_schedule_messages values (gen_random_uuid(),'2099-12','published',now()-interval '1 day'),
        (gen_random_uuid(),'2099-12','changed',now());
    `);
    await db.exec(fs.readFileSync("scripts/supabase_v54_notice_receipts.sql","utf8"));
    const employees = (await db.query("select * from otp_sessions order by slug")).rows;
    const feed = async t => (await db.query("select otp_schedule_notices($1) as n",[t])).rows[0].n.messages;
    const ack = async (t,id,ch) => (await db.query("select otp_message_ack($1,$2,$3) as a",[t,id,ch])).rows[0].a.ok;
    for (const {token,slug} of employees) {
      const messages = await feed(token);
      assert.equal(messages.length,1);
      const {id,kind} = messages[0];
      assert.equal(kind,"changed");
      const channel = slug === "eliseev" ? "app" : "browser";
      assert(await ack(token,id,channel));
      assert(await ack(token,id,channel === "app" ? "browser" : "app"));
      assert.deepEqual(await feed(token),[]);
      assert.deepEqual((await db.query("select channel from otp_message_receipts where emp=$1",[slug])).rows,[{channel}]);
    }
    await db.exec("insert into otp_schedule_messages values(gen_random_uuid(),'2099-12','changed',now()+interval '1 minute'); insert into otp_polls values(gen_random_uuid(),'{}','2099-12',now(),'open',null)");
    const t = employees[0].token;
    const list = await feed(t);
    assert.equal(list.length,2);
    const poll = list.find(m=>m.kind==="poll");
    assert(await ack(t,poll.id,"browser"));
    assert.deepEqual((await feed(t)).find(m=>m.kind==="poll").acked,["browser"]);
    assert(await ack(t,poll.id,"app"));
    assert.equal((await feed(t)).length,1);
    console.log("SQL — актуальная редакция, независимые сотрудники, первый канал, повтор, новый выпуск и опрос проверены");
  } finally { await db.close(); }
})().catch(err=>{console.error(err.message); process.exitCode=1;});
