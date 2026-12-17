-- Очередь сообщений не изменяет опубликованные графики и ответы.
create table public.otp_schedule_messages (
 id uuid primary key default gen_random_uuid(), month text not null,
 kind text not null check (kind in ('published','changed')),
 created_at timestamptz not null default now()
);
create table public.otp_message_receipts (
 emp text not null, message text not null, channel text not null check(channel in ('browser','app')),
 at timestamptz not null default now(), primary key(emp,message,channel)
);
alter table public.otp_schedule_messages enable row level security;
alter table public.otp_message_receipts enable row level security;
revoke all on public.otp_schedule_messages,public.otp_message_receipts from public,anon,authenticated;

create function public.otp_queue_publication() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 insert into public.otp_schedule_messages(month,kind)
 values(new.month,case when tg_op='INSERT' then 'published' else 'changed' end);
 return new;
end $$;
revoke all on function public.otp_queue_publication() from public,anon,authenticated;
create trigger otp_publication_message after insert or update of cell,updated_at
on public.otp_schedule_published for each row execute function public.otp_queue_publication();

create or replace function public.otp_schedule_notices(p_token uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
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
   select m.id::text as id,m.month,m.kind,m.created_at from public.otp_schedule_messages m
   join public.otp_schedule_published p using(month) where m.month>=current_month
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
 into msgs from pending x where cardinality(acked)<2;
 return jsonb_build_object('ok',true,'list',v_list,'messages',msgs);
end $$;

create function public.otp_message_ack(p_token uuid,p_message text,p_channel text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare employee text;
begin
 select s.slug into employee from public.otp_sessions s join public.otp_staff st on st.slug=s.slug
 where s.token=p_token and s.expires>now() and coalesce(st.active,true);
 if employee is null or p_channel is null or p_channel not in ('app','browser') then
   return jsonb_build_object('ok',false); end if;
 if exists(select 1 from jsonb_array_elements(public.otp_schedule_notices(p_token)->'messages') m
           where m->>'id'=p_message) then
   insert into public.otp_message_receipts(emp,message,channel) values(employee,p_message,p_channel)
   on conflict do nothing;
 end if;
 return jsonb_build_object('ok',exists(select 1 from public.otp_message_receipts
   where emp=employee and message=p_message and channel=p_channel));
end $$;
revoke all on function public.otp_message_ack(uuid,text,text) from public,authenticated;
grant execute on function public.otp_message_ack(uuid,text,text) to anon;
