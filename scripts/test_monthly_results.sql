-- Проверки закрытого цикла. Все тестовые данные и изменения откатываются.
begin;
do $$
declare
  admin_token uuid:=gen_random_uuid(); employee_token uuid:=gen_random_uuid(); denied uuid:=gen_random_uuid();
  response jsonb; again jsonb; job jsonb; draft jsonb; cross_draft jsonb; current_job uuid; secret_value text;
begin
  assert not has_table_privilege('anon','public.otp_monthly_months','SELECT'),'open drafts';
  assert not has_table_privilege('anon','public.otp_monthly_revisions','SELECT'),'open files';
  assert not has_table_privilege('anon','public.otp_monthly_projection','UPDATE'),'open projection';
  assert not exists(select 1 from pg_catalog.pg_policies where schemaname='public' and tablename='otp_kpi' and cmd='SELECT' and qual='true'),'open legacy KPI';
  assert public.otp_kpi_agent_list('invalid')->>'error'='forbidden','open legacy KPI RPC';
  insert into public.otp_staff(slug,fio,is_admin,page_hash) values
    ('__qa_month_admin','Тест руководителя',true,null),('__qa_month_employee','Тест сотрудника',false,'__qa_month_page');
  insert into public.otp_sessions(token,slug,expires) values
    (admin_token,'__qa_month_admin',now()+interval '5 minutes'),
    (employee_token,'__qa_month_employee',now()+interval '5 minutes');
  insert into public.otp_profiles(slug,payload) values('__qa_month_page',
    '{"employee":{"id":"__qa_month_employee","history":[]},"months":[],"schedule":{"keep":true},"hrRules":{"cloud":{"key":"public-test","agentSecret":"private-test"}}}');
  insert into public.otp_profiles(slug,payload) values('__qa_head_page',
    '{"employee":{"id":"__qa_head","history":[]},"months":[]}');
  draft:='{"month":"2098-11","memoDate":"2098-11-30","sla":57,"shiftRate":4000,"divisor":0.87,"items":[],"people":[{"id":"__qa_month_employee","name":"Тест сотрудника","mode":"auto","quality":10,"learnability":10,"initiative":10,"engagement":10,"discipline":10,"night_count":0,"day_count":0}]}';
  draft:=jsonb_set(draft,'{people}',(draft->'people')||'[{"id":"__qa_head","name":"Тест руководителя","mode":"manual","percent":152,"night_count":0,"day_count":0}]');
  draft:=jsonb_set(draft,'{items}','[{"key":"HELP-990001","kind":"tania","employee":"__qa_month_employee","amount":0,"minutes":5,"work":"Тестовая работа"}]');
  assert public.otp_monthly_admin(denied,'save','2098-11',0,draft)->>'error'='forbidden','anonymous save';
  assert public.otp_monthly_admin(employee_token,'get','2098-11')->>'error'='forbidden','employee reads drafts';
  response:=public.otp_monthly_admin(admin_token,'save','2098-11',0,draft);
  assert response->>'version'='1','first save';
  assert public.otp_monthly_admin(admin_token,'save','2098-11',0,draft)->>'error'='conflict','stale save';
  assert public.otp_monthly_admin(admin_token,'file','2098-11',1,'{"type":"xlsx"}')->>'error'='unpublished','early download';
  response:=public.otp_monthly_admin(admin_token,'publish','2098-11',1);
  again:=public.otp_monthly_admin(admin_token,'publish','2098-11',1);
  assert response#>>'{job,id}'=again#>>'{job,id}','duplicate publication';
  current_job:=(response#>>'{job,id}')::uuid;
  select value into secret_value from public.otp_settings where key='agent_secret';
  job:=public.otp_monthly_agent(secret_value,'claim')->'job';
  assert job->>'id'=current_job::text,'claim wrong job';
  assert public.otp_monthly_agent(secret_value,'claim')->'job'='null'::jsonb,'parallel claim';
  assert public.otp_monthly_agent('invalid','claim')->>'error'='forbidden','wrong agent secret';
  update public.otp_monthly_revisions set updated_at=now()-interval '11 minutes' where id=current_job;
  response:=public.otp_monthly_admin(admin_token,'get','2098-11');
  assert response#>>'{job,status}'='error','stale worker invisible';
  response:=public.otp_monthly_admin(admin_token,'retry','2098-11',1);
  assert response#>>'{job,status}'='queued','stale worker retry';
  assert public.otp_monthly_agent(secret_value,'progress',current_job,(job->>'lease')::uuid,'{"message":"old"}')->>'error'='lease','expired worker can write';
  job:=public.otp_monthly_agent(secret_value,'claim')->'job';
  response:=public.otp_monthly_agent(secret_value,'finish',current_job,(job->>'lease')::uuid,
    jsonb_build_object('expectedEpoch',job->'epoch','projection',
      '{"employees":{"__qa_month_employee":{"history":[{"key":"2098-11","bonus":5000}]},"__qa_head":{"history":[{"key":"2098-11","bonus":5000}]}},"months":["Ноя 2098"],"team":{},"leaderboard":[]}'::jsonb,
      'files','{"xlsx":{"data":"UEs=","name":"test.xlsx"},"docx":{"data":"UEs=","name":"test.docx"}}'::jsonb));
  assert response->>'ok'='true','finish failed';
  response:=public.otp_profile_get(employee_token,'__qa_month_page');
  assert response#>>'{payload,employee,history,0,bonus}'='5000','new profile not readable';
  assert response#>>'{payload,schedule,keep}'='true','projection erased schedule';
  assert public.otp_profile_get(admin_token,'__qa_head_page')#>>'{payload,employee,history,0,bonus}'='5000','head profile without staff slug missing';
  assert response#>'{payload,hrRules,cloud,agentSecret}' is null,'service field leaked';
  assert response#>>'{payload,hrRules,cloud,key}'='public-test','public configuration missing';
  assert public.otp_profile_get(employee_token,'__data')->>'error'='forbidden','employee reads dashboard';
  assert public.otp_monthly_admin(employee_token,'file','2098-11',1,'{"type":"xlsx"}')->>'error'='forbidden','employee downloads table';
  assert public.otp_monthly_admin(admin_token,'file','2098-11',1,'{"type":"xlsx"}')->>'ok'='true','published file blocked';
  draft:=jsonb_set(draft,'{sla}','90');
  draft:=jsonb_set(draft,'{items}','[]');
  response:=public.otp_monthly_admin(admin_token,'save','2098-11',1,draft);
  assert response->>'version'='2','new draft missing';
  assert public.otp_monthly_admin(admin_token,'file','2098-11',2,'{"type":"xlsx"}')->>'error'='unpublished','stale export allowed';
  assert public.otp_profile_get(employee_token,'__qa_month_page')#>>'{payload,employee,history,0,bonus}'='5000','draft replaced published data';
  response:=public.otp_monthly_admin(admin_token,'get','2098-12');
  assert response#>>'{seenIssues,HELP-990001,0}'='2098-11','published issue vanished behind new draft';
  cross_draft:=jsonb_set(draft,'{month}','"2098-12"');
  cross_draft:=jsonb_set(cross_draft,'{items}',(select snapshot->'items' from public.otp_monthly_revisions where id=current_job));
  assert not public.otp_monthly_validate(cross_draft),'unapproved duplicate of published issue';
  assert public.otp_monthly_validate(jsonb_set(cross_draft,'{items,0,allowRepeat}','true')),'approved repeat rejected';
  insert into public.otp_monthly_months(month,version,draft) values('2098-10',2,jsonb_set(draft,'{month}','"2098-10"'));
  insert into public.otp_monthly_revisions(month,draft_version,snapshot,status) values('2098-10',1,
    jsonb_set(jsonb_set(cross_draft,'{month}','"2098-10"'),'{items,0,key}','"HELP-990002"'),'queued');
  assert public.otp_monthly_seen('2098-12') ? 'HELP-990002','queued snapshot not counted';
  update public.otp_profiles set payload=jsonb_set(payload,'{employee,id}','"__qa_month_admin"') where slug='__qa_month_page';
  assert public.otp_profile_get(employee_token,'__qa_month_page')->>'error'='forbidden','profile identity rebound';
end $$;
rollback;
