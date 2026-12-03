-- Выполнять целиком. Все тестовые изменения откатываются.
begin;
do $$
declare
  base jsonb := '{"legend":{"Т":{"kind":"duty","title":"Тания","time":"09:00–18:00"},"I":{"kind":"weekend","title":"1 выходная смена","time":"05:00–14:00"}},"months":{"2098-12":{"shifts":{"Тест Графика":{"1":{"sym":"Т","kind":"duty"},"2":{"sym":"2","kind":"shift"},"5":{"sym":"В","kind":"off"},"6":{"sym":"II","kind":"weekend","time":"08:00–17:00"}},"Другой Тест":{"1":{"sym":"2","kind":"shift"}}},"lines":{}}}}'::jsonb;
  result jsonb; token uuid := gen_random_uuid();
begin
  insert into public.otp_staff(slug,fio,page_hash) values ('__qa_live','Тест Графика','__qa_live_hash');
  insert into public.otp_profiles(slug,payload) values ('__qa_live_hash','{"schedule":{"fio":"Тест Графика"}}'::jsonb);
  update public.otp_profiles set payload=jsonb_set(payload,'{employees}',
    '[{"id":"__qa_live","slug":"__qa_live_hash","fullName":"Тест (другое написание)"},{"id":"__qa_other","slug":"__qa_other_hash","fullName":"Другой Тест"}]'::jsonb) where slug='__data';
  insert into public.otp_requests(id,"empSlug",type,date,date2,status)
  values ('__qa_live_request','__qa_live_hash','dayoff','2098-12-01','2098-12-06','pending');
  result := public.otp_schedule_effective(base);
  assert result#>>'{months,2098-12,shifts,Тест Графика,1,sym}'='Т', 'pending changed day';
  update public.otp_requests set status='approved' where id='__qa_live_request';
  result := public.otp_schedule_effective(base);
  assert result#>>'{months,2098-12,shifts,Тест Графика,1,sym}'='В', 'approved dayoff missing';
  assert result#>>'{months,2098-12,shifts,Тест Графика,6,time}'='08:00–17:00', 'weekend time lost';
  assert result#>>'{months,2098-12,shifts,Другой Тест,1,sym}'='2', 'other employee changed';
  update public.otp_requests set "empSlug"='__qa_live', date2='2098-12-05' where id='__qa_live_request';
  result := public.otp_schedule_effective(base);
  assert result#>>'{months,2098-12,shifts,Тест Графика,1,sym}'='В', 'internal id not resolved';
  assert result#>>'{months,2098-12,shifts,Тест Графика,5,kind}'='workoff', 'compensation is not work';
  update public.otp_requests set status='cancelled' where id='__qa_live_request';
  result := public.otp_schedule_effective(base);
  assert result#>>'{months,2098-12,shifts,Тест Графика,1,sym}'='Т', 'cancellation not restored';
  assert result#>>'{months,2098-12,shifts,Тест Графика,5,sym}'='В', 'cancellation work date not restored';
  insert into public.otp_schedule(month,cell,status) values ('2098-12',
    '{"__qa_live":{"1":"Т","31":"I"},"__assignments":{"1":{"L1.1":["__qa_live_hash"]}}}'::jsonb,'published');
  update public.otp_schedule set status='draft',cell='{"__qa_live":{"1":"3"}}'::jsonb where month='2098-12';
  result := public.otp_schedule_effective(base);
  -- Тестовые идентификаторы начинаются с __, поэтому технические строки пропускаются.
  -- Для публикации используем обычный идентификатор.
  update public.otp_profiles set payload=jsonb_set(payload,'{employees,0,id}','"qa-live"') where slug='__data';
  update public.otp_schedule set status='published',cell='{"qa-live":{"1":"Т","31":"I"},"__assignments":{"1":{"L1.1":["__qa_live_hash"]}}}'::jsonb where month='2098-12';
  update public.otp_schedule set status='draft',cell='{"qa-live":{"1":"3"}}'::jsonb where month='2098-12';
  result := public.otp_schedule_effective(base);
  assert result#>>'{months,2098-12,shifts,Тест Графика,1,sym}'='Т', 'draft leaked';
  assert result#>>'{months,2098-12,shifts,Тест Графика,31,time}'='05:00–10:00', 'Dec31 hours';
  assert result#>>'{months,2098-12,lines,L1.1,weeks,0,0}'='Тест Графика', 'line assignment lost';
  update public.otp_schedule_published set cell=jsonb_set(cell,'{__assignments,2}',
    '{"L1.1":["__qa_live_hash"],"L1.2":["__qa_live_hash"],"L2.4":[]}'::jsonb) where month='2098-12';
  result := public.otp_schedule_effective(base);
  assert result#>>'{months,2098-12,lines,L1.1,weeks,1,0}'='Тест Графика', 'repeated line roster lost';
  assert result#>>'{months,2098-12,lines,L1.2,weeks,0,0}'='Тест Графика', 'roster cache mixed lines';
  assert result#>'{months,2098-12,lines,L2.4,weeks,0}'='[]'::jsonb, 'empty roster changed';
  assert not has_function_privilege('anon','public.otp_schedule_effective(jsonb)','EXECUTE'), 'private helper exposed';
  assert public.otp_profile_get(token,'__data')->>'error'='auth', 'anonymous profile exposed';
end $$;
rollback;
select 'ok: публикация, черновик, отгул, отмена, идентификаторы, линии, 31 декабря, доступ' as result;
