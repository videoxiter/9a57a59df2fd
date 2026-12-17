begin;
do $$
declare token uuid:=gen_random_uuid(); d text:=to_char(now() at time zone 'Europe/Moscow','YYYY-MM-DD');
 who text:='qa-'||token; key text:='qa-stop-'||token; info jsonb;
begin
 insert into public.otp_staff(slug,fio,active) values(who,'Тест отмены',true);
 insert into public.otp_sessions(slug,token,expires) values(who,token,now()+interval '10 minutes');
 insert into public.otp_time_events(id,"empSlug","empName",day,type,at) values
 (who,who,'Тест',d,'shift_start',now()-interval '2 hours'),
 (key,who,'Тест',d,'shift_stop',now()-interval '181 seconds');
 begin
   insert into public.otp_time_events(id,"empSlug","empName",day,type,at)
   values(key||'duplicate',who,'Тест',d,'shift_stop',now());
   raise exception 'duplicate allowed';
 exception when unique_violation then null; end;
 assert public.otp_shift_reopen(token,key)->>'error'='expired';
 assert public.otp_shift_reopen(gen_random_uuid(),key)->>'error'='auth';
 assert public.otp_shift_reopen(token,'wrong')->>'error'='status_changed';
 info:=public.otp_status_delegate('admin',who,null,null,null,null);
 assert info->'actions' ? 'shift_reopen';
 assert public.otp_status_delegate(who,who,'shift_reopen',null,info->>'revision',null)->>'ok'='false';
 assert public.otp_status_delegate('admin',who,'shift_reopen',null,'stale',null)->>'ok'='false';
 assert public.otp_status_delegate('admin',who,'shift_reopen',null,info->>'revision',null)->>'ok'='true';
 assert exists(select from public.otp_shift_reopens where event_id=key and actor='admin');
 insert into public.otp_time_events(id,"empSlug","empName",day,type,at) values
 (key||'2',who,'Тест',d,'shift_stop',now()-interval '30 seconds');
 assert public.otp_shift_reopen(token,key||'2')->>'ok'='true';
 assert public.otp_shift_reopen(token,key||'2')->>'ok'='false';
 assert exists(select from public.otp_time_events where id=who);
 assert exists(select from public.otp_shift_reopens where event_id=key||'2' and actor=who);
 begin
   insert into public.otp_time_events(id,"empSlug","empName",day,type,at)
   values(key,who,'Тест',d,'shift_stop',now());
   raise exception 'replay allowed';
 exception when unique_violation then null; end;
end $$;
rollback;
