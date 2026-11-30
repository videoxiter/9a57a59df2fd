-- Все изменения теста откатываются, реальные опросы/графики не меняются.
begin;
create function public.__qa_publication_failure() returns trigger language plpgsql as $$
begin
  if new.payload->>'month'='2098-11' and new.kind='publish_confluence_schedule' then
    raise exception 'Тестовый отказ очереди';
  end if;
  return new;
end $$;
create trigger __qa_publication_failure before insert on public.otp_tasks
for each row execute function public.__qa_publication_failure();
do $$
declare
  token uuid:=gen_random_uuid(); denied uuid:=gen_random_uuid(); result jsonb; again jsonb;
begin
  insert into public.otp_staff(slug,fio,is_admin) values ('__qa_publish','Тест публикации',true);
  insert into public.otp_sessions(token,slug,expires) values(token,'__qa_publish',now()+interval '5 minutes');
  insert into public.otp_polls(id,month,status) values('__qa_poll','2098-12','open');
  result:=public.otp_schedule_publish(token,'2098-12','{"qa":{"1":"Т"}}'::jsonb);
  assert result->>'ok'='true','publish failed';
  assert jsonb_array_length(result->'tasks')=2,'two jobs missing';
  again:=public.otp_schedule_publish(token,'2098-12','{"qa":{"1":"Т"}}'::jsonb);
  assert again->>'version'=result->>'version','duplicate click changed version';
  assert (select status='approved' from public.otp_polls where id='__qa_poll'),'poll not closed';
  assert (select status='published' from public.otp_schedule where month='2098-12'),'schedule not saved';
  again:=public.otp_schedule_enqueue(token,'2098-12','publish_confluence_schedule');
  assert again->>'existing'='true','duplicate queued';
  assert (select count(*)=2 from public.otp_tasks where payload->>'month'='2098-12'),'wrong job count';
  result:=public.otp_schedule_tasks(token,'2098-12');
  assert jsonb_array_length(result->'list')=2,'status jobs missing';
  update public.otp_schedule set status='draft' where month='2098-12';
  assert public.otp_schedule_public('2098-12')#>>'{schedule,cell,qa,1}'='Т','new draft removed published input';
  assert public.otp_schedule_publish(denied,'2098-11','{}'::jsonb)->>'error'='forbidden','unauthorized publish';
  assert not exists(select 1 from public.otp_schedule where month='2098-11'),'unauthorized write';
  assert public.otp_schedule_tasks(denied,'2098-12')->>'error'='forbidden','unauthorized status';
  assert public.otp_schedule_notices(denied)->>'error'='auth','unauthorized notices';
  begin
    perform public.otp_schedule_publish(token,'2098-11','{}'::jsonb);
  exception when others then null;
  end;
  assert not exists(select 1 from public.otp_schedule where month='2098-11'),'failed queue left schedule saved';
  assert not exists(select 1 from public.otp_tasks where payload->>'month'='2098-11'),'failed queue left partial task';

end $$;
rollback;
select 'ok: база, две задачи, закрытый опрос, повторная отправка и права доступа' as result;
