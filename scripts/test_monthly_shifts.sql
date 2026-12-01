-- Применять после v35; все проверки откатываются.
begin;
do $$
declare d jsonb; invalid jsonb;
begin
  d:='{"rulesVersion":2,"month":"2098-11","memoDate":"2098-11-30","sla":90,"shiftRate":4000,"divisor":0.87,"items":[],"people":[{"id":"qa","name":"Тест сотрудника","mode":"none","weekend_count":3}]}';
  assert public.otp_monthly_validate(d),'unified weekend count rejected';
  invalid:=jsonb_set(d,'{people,0,weekend_count}','null');
  assert not public.otp_monthly_validate(invalid),'missing count allowed';
  invalid:=jsonb_set(d,'{people,0,weekend_count}','1.5');
  assert not public.otp_monthly_validate(invalid),'fractional count allowed';
  invalid:=jsonb_set(d,'{people,0,weekend_count}','-1');
  assert not public.otp_monthly_validate(invalid),'negative count allowed';
  invalid:=jsonb_set(d,'{people,0,weekend_count}','63');
  assert not public.otp_monthly_validate(invalid),'excessive count allowed';
  invalid:=jsonb_set(d,'{people,0,weekend_override}','0');
  assert public.otp_monthly_validate(invalid),'zero override rejected';
  invalid:=jsonb_set(d,'{people,0,weekend_night_count}','4');
  assert not public.otp_monthly_validate(invalid),'split count exceeds total';
  invalid:=jsonb_set(d,'{people,0,weekend_night_count}','1.5');
  assert not public.otp_monthly_validate(invalid),'fractional split allowed';
  invalid:=jsonb_set(d,'{people,0,weekend_override}','12.345');
  assert not public.otp_monthly_validate(invalid),'fractional kopecks allowed';
  invalid:=jsonb_set(d,'{rulesVersion}','3');
  assert not public.otp_monthly_validate(invalid),'unknown rules allowed';
  d:=jsonb_set(d,'{rulesVersion}','1');
  assert public.otp_monthly_validate(d),'legacy snapshot rejected';
end $$;
rollback;
