// Изолированная БД. Заглушка v48 проверяет передачу исходной ревизии.
const {PGlite} = require("@electric-sql/pglite");
const fs = require("node:fs");
(async () => {
 const db = new PGlite();
 await db.exec(`
 create role anon; create role authenticated; create role service_role;
 create table otp_staff(slug text, page_hash text);
 create table otp_time_events(id text primary key, "empSlug" text, day text, type text, at timestamptz);
 insert into otp_staff values ('worker','page');
 insert into otp_time_events values ('start','page','2099-12-23','shift_start',now()-interval '2 hours');
 create function otp_status_delegate(text,text,text,text,text,text) returns jsonb language sql as $$
 select case when $3 is null then '{"ok":true,"revision":"2099-12-23|start","actions":["shift_stop"]}'::jsonb
 else jsonb_build_object('ok',$4 is null and $5='2099-12-23|start') end $$;
 `);
 await db.exec(fs.readFileSync("scripts/supabase_v56_work_until.sql","utf8"));
 await db.exec(`
 do $$
 declare info jsonb; rev text:='2099-12-23|start'; stamp timestamptz;
 begin
  assert (otp_status_delegate('bolgov','worker','set_end','18:54',rev,'1')->>'ok')='false';
  assert (otp_status_delegate('admin','worker','set_end','24:54',rev,'1')->>'ok')='false';
  assert (otp_status_delegate('admin','worker','set_end','18:54',rev,'1')->>'ok')='true';
  info:=otp_status_delegate('frolov','worker',null,null,null,null);
  assert info->>'until'='18:54' and not (info->'actions' ? 'shift_stop');
  assert (otp_status_delegate('frolov','worker','clear_end',null,rev,'2')->>'ok')='false';
  assert (otp_status_delegate('frolov','worker','set_end','19:00',info->>'revision','3')->>'ok')='true';
  select work_until into stamp from otp_events_with_end where id='start';
  assert stamp='2099-12-23 16:00:00+00'::timestamptz;
  begin
   insert into otp_time_events values('bad','worker','2099-12-23','shift_stop',stamp);
   raise exception 'early close';
  exception when sqlstate 'PT403' then null; end;
  update otp_work_until set until_at=now()-interval '1 minute';
  begin
   insert into otp_time_events values('late','worker','2099-12-23','shift_stop',now()-interval '5 minutes');
   raise exception 'queued close';
  exception when sqlstate 'PT403' then null; end;
  info:=otp_status_delegate('admin','worker',null,null,null,null);
  assert (info->'actions' ? 'shift_stop');
  assert (otp_status_delegate('frolov','worker','clear_end',null,info->>'revision','4')->>'ok')='true';
  assert not exists(select from otp_events_with_end where work_until is not null);
  update otp_work_until set until_at=now();
  insert into otp_time_events values('valid','page','2099-12-23','shift_stop',now());
 end $$;`);
 await db.close();
 console.log("Проверены права, время по Москве, конфликт изменений, снятие, раннее и отложенное закрытие, точная граница.");
})().catch(err=>{console.error(err.message,err.where);process.exitCode=1;});
