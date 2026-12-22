// Проверка без сетевых подключений. NODE_PATH указывает на каталог с @electric-sql/pglite.
const {PGlite} = require("@electric-sql/pglite");
const assert = require("node:assert/strict");
const fs = require("node:fs");

async function test() {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create table otp_staff(slug text primary key,page_hash text);
      insert into otp_staff values ('melnikov','test-page'),('other','other-page');
      create table otp_time_events(id text primary key, day text, "empSlug" text, type text, at timestamptz);
      create table otp_time_notices(id text primary key, day text,kind text);
      insert into otp_time_events values ('legacy','2026-12-22','melnikov','shift_start','2026-12-22 09:03:13+03'),
        ('board','2026-12-22','test-page','shift_start','2026-12-22 09:03:58+03');
    `);
    await db.exec(fs.readFileSync("scripts/supabase_v53_shift_start.sql","utf8"));
    const day = "2026-12-22";
    const event = async (id,time,type="shift_start",slug="test-page",date=day) =>
      (await db.query("insert into otp_time_events values ($1,$2,$3,$4,$5) returning id",
        [id,date,slug,type,date+" "+time+"+03"])).rows.length;
    const claim = async id => (await db.query(
      "insert into otp_time_notices values ($1,$2,'disco_claim') on conflict do nothing returning id",
      [day+":disco-event:"+id+":shift_start",day])).rows.length;
    assert.equal(await claim("board"),1);
    assert.equal(await claim("legacy"),0);
    assert.equal(await claim("board"),0);
    assert.equal((await db.query("select * from otp_time_events")).rows.length,2);
    await db.exec("truncate otp_time_events, otp_time_notices");
    assert.equal(await event("board","09:03:58"),1);
    assert.equal(await claim("board"),1);
    assert.equal(await event("offline","09:03:13","shift_start","melnikov"),0);
    assert.equal(await claim("offline"),0);
    assert.equal(await event("other","09:04:00","shift_start","other"),1);
    assert.equal(await claim("other"),1);
    assert.equal(await event("app","09:50:04"),0);
    assert.equal(await event("pause","10:00:00","break_start"),1);
    assert.equal(await event("back","10:12:00","break_end"),1);
    assert.equal(await event("stop","12:00:00","shift_stop"),1);
    assert.equal(await event("late","11:59:00"),0);
    assert.equal(await event("next","13:00:00"),1);
    assert.equal(await claim("next"),1);
    assert.equal(await event("tomorrow","09:00:00","shift_start","melnikov","2026-12-23"),1);
    const batch = await db.query(`insert into otp_time_events values
      ('first','2026-12-24','test-page','shift_start','2026-12-24 09:00+03'),
      ('second','2026-12-24','melnikov','shift_start','2026-12-24 09:01+03'),
      ('away','2026-12-24','melnikov','absence_start','2026-12-24 09:40+03') returning id`);
    assert.deepEqual(batch.rows.map(row => row.id),["first","away"]);
    console.log("Проверены старые дубли, очередь, пакет, новая смена, два сотрудника и резервирование уведомлений.");
  } finally { await db.close(); }
}
test().catch(error => { console.error(error); process.exitCode = 1; });
