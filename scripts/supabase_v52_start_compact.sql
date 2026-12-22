-- v52. Компактный ответ только для стартовой. Исходный профиль не меняется.
create or replace function public.otp_profile_get_start(p_token uuid,p_slug text)
returns jsonb language plpgsql security invoker set search_path = ''
as $$
declare
  res jsonb;
  data jsonb;
  sched jsonb;
  months jsonb;
  fio text;
  today date := (now() at time zone 'Europe/Moscow')::date;
begin
  if p_slug is null or p_slug like '\_\_%' then
    return jsonb_build_object('ok',false,'error','forbidden');
  end if;
  res := public.otp_profile_get(p_token,p_slug);
  if res->>'ok' is distinct from 'true' then return res; end if;
  data := res->'payload';
  sched := data->'schedule';
  if jsonb_typeof(sched->'months') is distinct from 'object' then
    return jsonb_build_object('ok',false,'error','no_schedule');
  end if;
  fio := coalesce(nullif(sched->>'fio',''),data#>>'{employee,fullName}');
  if fio is null then return jsonb_build_object('ok',false,'error','empty'); end if;
  -- Оставляем весь личный месяц, включая перерывы, и все недели назначенных ролей.
  select coalesce(jsonb_object_agg(m.key,jsonb_build_object(
    'shifts',case when (m.value->'shifts') ? fio
        then jsonb_build_object(fio,m.value->'shifts'->fio) else '{}'::jsonb end,
    'lines',(select coalesce(jsonb_object_agg(l.key,l.value),'{}'::jsonb)
      from jsonb_each(m.value->'lines') l
      where strpos(l.value::text,split_part(fio,' ',1))>0)
  )),'{}'::jsonb) into months
  from jsonb_each(sched->'months') m
  where m.key in (to_char(today,'YYYY-MM'),to_char(today-7,'YYYY-MM'));
  -- Отпуска нужны и для доски «Сейчас на смене».
  sched := jsonb_build_object('months',months,'fio',fio,'generated',sched->'generated',
    'people',sched->'people','vacations',jsonb_build_object(to_char(today,'YYYY'),
        sched->'vacations'->to_char(today,'YYYY')));
  data := jsonb_build_object('schedule',sched,
    'employee',(data->'employee') - array['history','starLog','awards'],
    'calendarOccasions',data->'calendarOccasions','employeesList',data->'employeesList',
    'hrRules',data->'hrRules','months',data->'months','meta',data->'meta');
  return jsonb_build_object('ok',true,'payload',data);
end $$;
revoke all on function public.otp_profile_get_start(uuid,text) from public;
grant execute on function public.otp_profile_get_start(uuid,text) to anon,authenticated,service_role;
