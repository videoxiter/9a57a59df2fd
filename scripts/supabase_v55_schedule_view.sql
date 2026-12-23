-- Версия зависит от входных строк, включая подтверждённые отгулы.
-- Никаких записей, пересборки графика или изменений существующих RPC.
create or replace function public.otp_schedule_view(
 p_token uuid, p_slug text, p_view text, p_months text[] default '{}', p_revision text default null
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
 actor text; page text; manager boolean; rev text; res jsonb; data jsonb;
 sched jsonb; emp jsonb; fio text; months jsonb; latest text;
 today date := (now() at time zone 'Europe/Moscow')::date;
 current_key text := to_char(today,'YYYY-MM');
begin
 select s.slug,t.page_hash,coalesce(t.is_admin,false) into actor,page,manager
 from public.otp_sessions s join public.otp_staff t on t.slug=s.slug
 where s.token=p_token and s.expires>now() and coalesce(t.active,true);
 if actor is null then return jsonb_build_object('ok',false,'error','auth'); end if;
 if p_slug is null or left(p_slug,2)='__' or
    (not manager and p_slug is distinct from actor and p_slug is distinct from page) then
   return jsonb_build_object('ok',false,'error','forbidden');
 end if;
 if p_view is null or p_view not in ('start','day','me','team','content') or
   p_months is null or cardinality(p_months)>3 or
   exists(select 1 from unnest(p_months) m where m is null or m !~ '^[0-9]{4}-(0[1-9]|1[012])$') then
   return jsonb_build_object('ok',false,'error','bad_request');
 end if;
 -- Проверяем актуальность до дорогого формирования графика. Порядок строк фиксирован.
 select md5(jsonb_build_array(actor,page,p_slug,p_view,p_months,today,
    (select string_agg(xmin::text,',' order by slug) from public.otp_profiles),
    (select string_agg(xmin::text,',' order by slug) from public.otp_staff),
    (select string_agg(xmin::text,',' order by month) from public.otp_schedule_published),
    (select string_agg(xmin::text,',' order by id) from public.otp_requests
      where type='dayoff' and status='approved'),
    (select epoch from public.otp_monthly_projection where id))::text) into rev;
 if p_revision=rev then return jsonb_build_object('ok',true,'unchanged',true); end if;
 if p_view='start' then
   res:=public.otp_profile_get_start(p_token,p_slug);
   return res || jsonb_build_object('revision',rev);
 end if;
 res:=public.otp_profile_get(p_token,p_slug);
 if res->>'ok' is distinct from 'true' then return res; end if;
 data:=res->'payload'; sched:=data->'schedule'; emp:=data->'employee';
 fio:=coalesce(nullif(sched->>'fio',''),emp->>'fullName');
 if jsonb_typeof(sched->'months') is distinct from 'object' or fio is null then
   return jsonb_build_object('ok',false,'error','no_schedule');
 end if;
 if p_view='day' then
   months:=jsonb_build_object(current_key,jsonb_build_object('shifts',jsonb_build_object(fio,
     jsonb_build_object(to_char(today,'FMDD'),sched#>array['months',current_key,'shifts',fio,to_char(today,'FMDD')]))));
   data:=jsonb_build_object('employee',jsonb_build_object('fullName',emp->>'fullName','id',emp->>'id'),
     'schedule',jsonb_build_object('fio',fio,'months',months));
 elsif p_view='content' then
   select max(key) into latest from jsonb_object_keys(sched->'months') key;
   months:='{}'::jsonb;
   if latest is not null then
     months:=jsonb_build_object(latest,jsonb_build_object('shifts',jsonb_build_object(emp->>'fullName',
       sched#>array['months',latest,'shifts',emp->>'fullName'])));
   end if;
   data:=jsonb_build_object('employee',emp,'schedule',jsonb_build_object('months',months));
 else
   -- Личный режим сохраняет обозначения для сводной таблицы мест работы.
   select coalesce(jsonb_object_agg(m.key,
     case when p_view='team' then m.value else
       m.value || jsonb_build_object('shifts',coalesce((
         select jsonb_object_agg(person.key,case when person.key=fio then person.value else
           (select jsonb_object_agg(d.key,jsonb_build_object('sym',d.value->'sym'))
            from jsonb_each(person.value) d) end)
         from jsonb_each(m.value->'shifts') person
         where person.key=fio or m.value ? 'workplaces'
       ),'{}'::jsonb)) end),'{}'::jsonb) into months
   from jsonb_each(sched->'months') m where m.key=any(p_months);
   data:=jsonb_build_object('employee',emp-array['history','starLog','awards'],
     'schedule',jsonb_set(sched,'{months}',months),'hrRules',data->'hrRules',
     'rules',data->'rules','meta',data->'meta','months',data->'months',
     'calendarOccasions',data->'calendarOccasions','employeesList',data->'employeesList');
 end if;
 return jsonb_build_object('ok',true,'revision',rev,'payload',data);
end $$;
revoke all on function public.otp_schedule_view(uuid,text,text,text[],text) from public;
grant execute on function public.otp_schedule_view(uuid,text,text,text[],text) to anon,authenticated,service_role;
