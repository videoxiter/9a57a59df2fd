CREATE OR REPLACE FUNCTION public.otp_schedule_notices(p_token uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_list jsonb; msgs jsonb; employee text;
 current_month text := to_char(now() at time zone 'Europe/Moscow','YYYY-MM');
begin
 select s.slug into employee from public.otp_sessions s join public.otp_staff st on st.slug=s.slug
 where s.token=p_token and s.expires>now() and coalesce(st.active,true);
 if employee is null then return jsonb_build_object('ok',false,'error','auth'); end if;
 select coalesce(jsonb_agg(jsonb_build_object('month',month,'published_at',updated_at) order by month),'[]'::jsonb)
 into v_list from public.otp_schedule_published where month>=current_month
 and month<=to_char((now() at time zone 'Europe/Moscow')+interval '1 month','YYYY-MM');
 with events as (
   (select distinct on (m.month) m.id::text as id,m.month,m.kind,m.created_at from public.otp_schedule_messages m
   join public.otp_schedule_published p using(month) where m.month>=current_month
   order by m.month,m.created_at desc,m.id desc)
   union all
   select 'poll:'||p.id::text||':'||coalesce(p.params->>'notice_revision','open'),p.month,'poll',p.created
   from public.otp_polls p where p.status='open' and p.month>=current_month
   and (p.due_at is null or p.due_at>now())
   and not exists(select 1 from public.otp_poll_answers a where a.poll_id=p.id and a.emp_slug=employee)
 ), pending as (
   select e.*,array(select r.channel from public.otp_message_receipts r
    where r.emp=employee and r.message=e.id) as acked from events e
 )
 select coalesce(jsonb_agg(to_jsonb(x) order by created_at,id),'[]'::jsonb)
 into msgs from pending x where cardinality(acked)=0 or (kind='poll' and cardinality(acked)<2);
 return jsonb_build_object('ok',true,'list',v_list,'messages',msgs);
end $function$;

CREATE OR REPLACE FUNCTION public.otp_message_ack(p_token uuid, p_message text, p_channel text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare employee text;
begin
 select s.slug into employee from public.otp_sessions s join public.otp_staff st on st.slug=s.slug
 where s.token=p_token and s.expires>now() and coalesce(st.active,true);
 if employee is null or p_channel is null or p_channel not in ('app','browser') then
   return jsonb_build_object('ok',false); end if;
 -- Сериализуем параллельные клики по одной редакции.
 if p_message not like 'poll:%' then
   perform pg_advisory_xact_lock(hashtext(employee),hashtext(p_message));
 end if;
 if exists(select 1 from jsonb_array_elements(public.otp_schedule_notices(p_token)->'messages') m
           where m->>'id'=p_message) then
   insert into public.otp_message_receipts(emp,message,channel) values(employee,p_message,p_channel)
   on conflict do nothing;
 end if;
 return jsonb_build_object('ok',exists(select 1 from public.otp_message_receipts
   where emp=employee and message=p_message and (channel=p_channel or p_message not like 'poll:%')));
end $function$;
