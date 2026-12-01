-- Запускать целиком после v34. Тестовые сотрудники/заявки/графики откатываются.
begin;
do $$
declare
  a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); admin_token uuid:=gen_random_uuid();
  r jsonb; result jsonb; rid uuid; tasks_before integer; fresh jsonb; old_cell jsonb;
  expected jsonb; old_pending uuid:=gen_random_uuid();
  base jsonb:='{
    "qa-shift-a":{"1":"I","2":"В","3":"I","4":"I","5":"1","7":"I","9":"I","11":"I","12":"I","14":"I"},
    "qa-shift-b-page":{"1":"В","2":"II","3":"В","4":"В","5":"3","7":"В","9":"В","11":"В","12":"В","14":"В"},
    "qa-shift-c":{"1":"2","5":"2"},
    "__assignments":{"1":{"L1.1":["qa-shift-a-page","qa-shift-c"]},"2":{"L2.1":["qa-shift-b","qa-shift-c"]},
      "3":{"L1.2":["qa-shift-a"]},"4":{"L0":["qa-shift-a"]},"5":{"L1.1":["qa-shift-a"],"L2.2":["qa-shift-b"]},
      "7":{"L0":["qa-shift-a"]},"9":{"L0":["qa-shift-a"]},"11":{"L0":["qa-shift-a"]}}}'::jsonb;
begin
  insert into public.otp_staff(slug,fio,page_hash,is_admin) values
    ('qa-shift-a','Тест Обмена Первый','qa-shift-a-page',false),
    ('qa-shift-b','Тест Обмена Второй','qa-shift-b-page',false),
    ('qa-shift-c','Тест Обмена Посторонний','qa-shift-c-page',false),
    ('qa-shift-manager','Тест Обмена Руководитель','qa-shift-manager-page',true);
  insert into public.otp_sessions(token,slug) values
    (a,'qa-shift-a'),(b,'qa-shift-b'),(c,'qa-shift-c'),(admin_token,'qa-shift-manager');
  insert into public.otp_schedule(month,cell,status,version) values ('2098-12',base,'published',1);
  insert into public.otp_schedule_log(month,action,payload) values ('2098-12','published','{"version":1}');

  assert public.otp_shift_request_create(gen_random_uuid(),'gift','2098-12-01','qa-shift-b')->>'error'='auth','anonymous create';
  assert public.otp_shift_request_create(a,'gift','2098-12-01','qa-shift-a')->>'error'='same_employee','self gift';
  assert public.otp_shift_request_create(a,'gift','2098-12-05','qa-shift-b')->>'error'='gift_weekend_only','weekday gift';
  assert public.otp_shift_request_create(a,'swap','2098-12-01','qa-shift-b','2098-12-05')->>'error'='recipient_unavailable','overwrite occupied day';
  assert public.otp_shift_request_create(a,'gift','1999-01-01','qa-shift-b')->>'error'='past_date','past date';
  result:=public.otp_shift_options(a,'2098-12');
  assert result->>'actor'='qa-shift-a' and jsonb_array_length(result->'employees')=3,'minimal options';
  assert (select e#>>'{days,2}' from jsonb_array_elements(result->'employees') e where e->>'slug'='qa-shift-b')='II','hashed row option';

  -- Предпросмотр передаёт восемь проверяемых полей; устаревшие данные не создают заявку.
  expected:='{"own_shift":"II","other_at_own":"В","target_shift":null,"self_at_target":null,
    "own_lines":["L1.1"],"other_own_lines":[],"target_lines":[],"self_target_lines":[]}'::jsonb;
  select count(*) into tasks_before from public.otp_shift_requests;
  assert public.otp_shift_request_create(a,'gift','2098-12-01','qa-shift-b',null,null,expected)->>'error'='stale_schedule','changed preview shift accepted';
  expected:=jsonb_set(expected,'{own_shift}','"I"');
  expected:=jsonb_set(expected,'{own_lines}','["L0"]');
  assert public.otp_shift_request_create(a,'gift','2098-12-01','qa-shift-b',null,null,expected)->>'error'='stale_schedule','changed preview lines accepted';
  assert (select count(*)=tasks_before from public.otp_shift_requests),'stale preview inserted request';
  expected:=jsonb_set(expected,'{own_lines}','["L1.1"]');
  r:=public.otp_shift_request_create(a,'gift','2098-12-01','qa-shift-b',null,'Подарю выходную смену',expected);
  assert r->>'status'='recipient_pending','matching preview rejected';

  -- Передача: второй участник принимает, только затем решает руководитель.
  r:=public.otp_shift_request_create(a,'gift','2098-12-01','qa-shift-b',null,'Подарю выходную смену'); rid:=(r->>'id')::uuid;
  assert r->>'status'='recipient_pending' and r#>>'{request,own_shift}'='I','create state';
  assert public.otp_shift_request_create(a,'gift','2098-12-01','qa-shift-b')->>'id'=rid::text,'double click duplicate';
  assert jsonb_array_length(public.otp_shift_requests_list(c)->'list')=0,'other employee sees request';
  assert public.otp_shift_request_respond(c,rid,true)->>'error'='forbidden','third party acceptance';
  assert public.otp_shift_request_decide(admin_token,rid,true)->>'error'='not_ready','manager skips recipient';
  assert public.otp_shift_request_decide(a,rid,true)->>'error'='forbidden','self approval';
  assert public.otp_shift_request_respond(b,rid,true)->>'status'='manager_pending','recipient accepted';
  assert public.otp_shift_request_respond(b,rid,true)->>'existing'='true','repeat recipient answer';
  -- Независимая правка черновика сохраняется при переносе затронутых ячеек.
  update public.otp_schedule set status='draft',cell=jsonb_set(cell,'{qa-shift-c,1}','"3"') where month='2098-12';
  r:=public.otp_shift_request_decide(admin_token,rid,true);
  assert r->>'status'='approved' and jsonb_array_length(r->'tasks')=2,'approval tasks';
  select cell into fresh from public.otp_schedule_published where month='2098-12';
  assert fresh#>>'{qa-shift-a,1}'='В' and fresh#>>'{qa-shift-b-page,1}'='I','gift shift';
  assert fresh#>'{__assignments,1,L1.1}' @> '["qa-shift-b-page","qa-shift-c"]'::jsonb,'gift lines or third party lost';
  assert not (fresh#>'{__assignments,1,L1.1}' ? 'qa-shift-a-page'),'old alias still assigned';
  assert (select cell#>>'{qa-shift-c,1}'='3' and status='draft' from public.otp_schedule where month='2098-12'),'unrelated draft overwritten';
  assert (select cell#>>'{qa-shift-b-page,1}'='I' from public.otp_schedule where month='2098-12'),'draft not rebased';
  assert public.otp_schedule_save(admin_token,'2098-12',base,'published')->>'error'='stale_schedule','old browser reverts transfer';
  select count(*) into tasks_before from public.otp_tasks where payload->>'shift_request_id'=rid::text;
  assert public.otp_shift_request_decide(admin_token,rid,true)->>'existing'='true','repeat approval';
  assert (select count(*)=tasks_before from public.otp_tasks where payload->>'shift_request_id'=rid::text),'duplicate publication tasks';
  result:=public.otp_shift_requests_list(b);
  assert (select jsonb_array_length(v->'publication_tasks')=2 and v->>'note'='Подарю выходную смену'
    from jsonb_array_elements(result->'list') v where v->>'id'=rid::text),'publication status unavailable to recipient';

  -- В один день меняются обе смены и принадлежность линий.
  expected:='{"own_shift":"1","other_at_own":"3","target_shift":"3","self_at_target":"1",
    "own_lines":["L1.1"],"other_own_lines":["L2.2"],"target_lines":["L2.2"],"self_target_lines":["L1.1"]}'::jsonb;
  r:=public.otp_shift_request_create(a,'swap','2098-12-05','qa-shift-b','2098-12-05',null,expected); rid:=(r->>'id')::uuid;
  perform public.otp_shift_request_respond(b,rid,true); r:=public.otp_shift_request_decide(admin_token,rid,true);
  assert r->>'status'='approved','same day swap approval';
  select cell into fresh from public.otp_schedule_published where month='2098-12';
  assert fresh#>>'{qa-shift-a,5}'='3' and fresh#>>'{qa-shift-b-page,5}'='1','same day shifts';
  assert fresh#>'{__assignments,5,L1.1}'='["qa-shift-b-page"]'::jsonb and fresh#>'{__assignments,5,L2.2}'='["qa-shift-a"]'::jsonb,'same day lines';

  -- Отказ участника и отказ руководителя различаются, оба видны участникам.
  r:=public.otp_shift_request_create(a,'gift','2098-12-03','qa-shift-b',null,'Исходный комментарий'); rid:=(r->>'id')::uuid;
  assert public.otp_shift_request_respond(b,rid,false,'Не могу')->>'status'='rejected','recipient rejection';
  result:=public.otp_shift_requests_list(a);
  assert (select v->>'decision_reason'='Не могу' and v->>'note'='Исходный комментарий'
    from jsonb_array_elements(result->'list') v where v->>'id'=rid::text),'rejection reason confused with note';
  assert public.otp_shift_request_decide(admin_token,rid,true)->>'error'='not_ready','rejected request approved';
  r:=public.otp_shift_request_create(a,'gift','2098-12-04','qa-shift-b'); rid:=(r->>'id')::uuid;
  perform public.otp_shift_request_respond(b,rid,true);
  assert public.otp_shift_request_decide(admin_token,rid,false,'Не согласовано')->>'status'='rejected','manager rejection';

  -- Изменение назначения линии делает прежнее предложение устаревшим.
  r:=public.otp_shift_request_create(a,'gift','2098-12-07','qa-shift-b'); rid:=(r->>'id')::uuid;
  perform public.otp_shift_request_respond(b,rid,true);
  update public.otp_schedule_published set cell=jsonb_set(cell,'{__assignments,7,L1.2}','["qa-shift-a"]') where month='2098-12';
  r:=public.otp_shift_request_decide(admin_token,rid,true);
  assert r->>'error'='stale_schedule' and r#>>'{request,status}'='stale','stale line snapshot';
  assert not exists(select 1 from public.otp_tasks where payload->>'shift_request_id'=rid::text),'stale request published';

  -- Конфликт затронутой ячейки черновика не меняет опубликованную версию.
  r:=public.otp_shift_request_create(a,'gift','2098-12-09','qa-shift-b'); rid:=(r->>'id')::uuid;
  perform public.otp_shift_request_respond(b,rid,true);
  select cell into old_cell from public.otp_schedule_published where month='2098-12';
  update public.otp_schedule set cell=jsonb_set(cell,'{qa-shift-a,9}','"III"') where month='2098-12';
  assert public.otp_shift_request_decide(admin_token,rid,true)->>'error'='draft_conflict','draft conflict ignored';
  assert (select cell=old_cell from public.otp_schedule_published where month='2098-12'),'partial draft conflict write';

  -- Два месяца: четыре ячейки, линии обеих дат, по две задачи на месяц.
  insert into public.otp_schedule(month,cell,status,version) values('2099-01',
    '{"qa-shift-a":{"2":"В"},"qa-shift-b-page":{"2":"II"},"__assignments":{"2":{"L2.1":["qa-shift-b"]}}}', 'published',1);
  insert into public.otp_schedule_log(month,action,payload) values ('2099-01','published','{"version":1}');
  expected:='{"own_shift":"I","other_at_own":"В","target_shift":"II","self_at_target":"В",
    "own_lines":["L0"],"other_own_lines":[],"target_lines":["L2.1"],"self_target_lines":[]}'::jsonb;
  r:=public.otp_shift_request_create(a,'swap','2098-12-11','qa-shift-b','2099-01-02',null,expected); rid:=(r->>'id')::uuid;
  perform public.otp_shift_request_respond(b,rid,true); r:=public.otp_shift_request_decide(admin_token,rid,true);
  assert r->>'status'='approved' and jsonb_array_length(r->'tasks')=4,'cross month approval';
  assert (select cell#>>'{qa-shift-a,11}'='В' and cell#>>'{qa-shift-b-page,11}'='I' from public.otp_schedule_published where month='2098-12'),'first date exchange';
  assert (select cell#>>'{qa-shift-a,2}'='II' and cell#>>'{qa-shift-b-page,2}'='В' from public.otp_schedule_published where month='2099-01'),'second date exchange';
  assert not exists(select 1 from public.otp_tasks where payload->>'shift_request_id'=rid::text
    and payload->>'update_summary' is distinct from 'auto'),'summary must follow displayed month';

  -- Вся незавершённая очередь видна, даже если позже накопилось больше 100 решений.
  insert into public.otp_shift_requests(id,kind,author_slug,recipient_slug,author_name,recipient_name,
    own_date,own_shift,status,snapshot,updated_at)
    values(old_pending,'gift','qa-shift-a','qa-shift-b','Тест Обмена Первый','Тест Обмена Второй',
      '2098-12-14','I','recipient_pending','[]',now()-interval '1 year');
  insert into public.otp_shift_requests(kind,author_slug,recipient_slug,author_name,recipient_name,
    own_date,own_shift,status,snapshot,note,updated_at)
    select 'gift','qa-shift-a','qa-shift-b','Тест Обмена Первый','Тест Обмена Второй',
      '2098-12-14'::date,'I','rejected','[]'::jsonb,'qa-history',now()+n*interval '1 second'
    from generate_series(1,101) n;
  result:=public.otp_shift_requests_list(b);
  assert exists(select 1 from jsonb_array_elements(result->'list') v where v->>'id'=old_pending::text),'pending hidden by history limit';
  assert (select count(*)<=100 from jsonb_array_elements(result->'list') v
    where v->>'status' not in ('recipient_pending','manager_pending')),'history unbounded';

  -- Подтверждённый отгул и уже начатая смена не подменяются новым обменом.
  insert into public.otp_requests(id,"empSlug",type,date,date2,status)
    values ('qa-shift-dayoff','qa-shift-a-page','dayoff','2098-12-12','2098-12-13','approved');
  assert public.otp_shift_request_create(a,'gift','2098-12-12','qa-shift-b')->>'error'='approved_dayoff','approved dayoff overwritten';
  insert into public.otp_time_events(id,"empSlug",day,type,at)
    values('qa-shift-start','qa-shift-a','2098-12-14','shift_start','2098-12-14T05:00:00+03:00');
  assert public.otp_shift_request_create(a,'gift','2098-12-14','qa-shift-b')->>'error'='shift_started','started shift transferred';
  update public.otp_staff set active=false where slug='qa-shift-b';
  assert public.otp_shift_request_create(a,'gift','2098-12-03','qa-shift-b')->>'error'='inactive_employee','inactive recipient';
  assert not has_table_privilege('anon','public.otp_shift_requests','SELECT'),'anonymous direct table access';
  assert not has_function_privilege('anon','public.otp_shift_move(jsonb,text,text,date)','EXECUTE'),'private helper exposed';
  assert not has_function_privilege('anon','public.otp_schedule_save_unlocked(uuid,text,jsonb,text,text)','EXECUTE'),'revision guard bypass exposed';
end $$;
rollback;
select 'ok: обмен, передача, роли, отказы, линии, черновик, устаревание, два месяца, публикация, доступ' as result;
