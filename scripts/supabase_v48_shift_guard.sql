-- Исправление последнего завершения без нового начала смены.
create table public.otp_shift_reopens (
 event_id text primary key, actor text not null, employee text not null,
 restored_at timestamptz not null default clock_timestamp(), original jsonb not null, source jsonb
);
alter table public.otp_shift_reopens enable row level security;
revoke all on public.otp_shift_reopens from public,anon,authenticated;
grant select on public.otp_shift_reopens to service_role;

create function public.otp_reopen_last(actor text, employee text, stop_id text, delegated boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare e public.otp_time_events%rowtype; k text; d text; t timestamptz; src jsonb;
begin
 perform pg_advisory_xact_lock(hashtextextended('otp-status:'||employee,0));
 t:=clock_timestamp();
 d:=to_char(t at time zone 'Europe/Moscow','YYYY-MM-DD');
 select page_hash into k from public.otp_staff where slug=employee and active;
 if not found then return jsonb_build_object('ok',false,'error','auth'); end if;
 select * into e from public.otp_time_events where day=d and "empSlug" in (employee,k)
 order by at desc,created desc,id desc limit 1 for update;
 if e.type is distinct from 'shift_stop' or e.id is distinct from stop_id or e.id like 'auto-%'
    or coalesce(e.reason,'') like 'автозакрытие%'
    or not exists(select from public.otp_time_events where day=d and "empSlug"=e."empSlug"
       and type='shift_start' and at<=e.at)
    or exists(select from public.otp_time_events where day=d and "empSlug"=e."empSlug"
       and type='shift_stop' and id<>e.id) then
    return jsonb_build_object('ok',false,'error','status_changed');
 end if;
 select source into src from public.otp_event_sources where event_id=e.id;
 if not delegated and (actor<>employee or e.id like 'board-%' or coalesce(src->>'kind','')='manager'
    or t>=least(e.at,e.created)+interval '180 seconds' or e.at>t+interval '30 seconds') then
    return jsonb_build_object('ok',false,'error','expired');
 end if;
 insert into public.otp_shift_reopens(event_id,actor,employee,original,source)
 values(e.id,actor,employee,to_jsonb(e),src);
 delete from public.otp_time_events where id=e.id;
 return jsonb_build_object('ok',true);
end $$;
revoke all on function public.otp_reopen_last(text,text,text,boolean) from public,anon,authenticated;

create function public.otp_shift_reopen(p_token uuid,p_id text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare who text;
begin
 select s.slug into who from public.otp_sessions s where s.token=p_token and s.expires>now();
 if who is null then return jsonb_build_object('ok',false,'error','auth'); end if;
 return public.otp_reopen_last(who,who,p_id,false);
end $$;
revoke all on function public.otp_shift_reopen(uuid,text) from public,authenticated;
grant execute on function public.otp_shift_reopen(uuid,text) to anon;

-- Защита от повторной доставки уже отменённого события из очереди.
create function public.otp_ignore_reopened() returns trigger language plpgsql
security definer set search_path='' as $$
begin
 if exists(select from public.otp_shift_reopens where event_id=new.id) then
   raise exception 'shift_stop_reopened' using errcode='23505';
 end if;
 if new.day=to_char(clock_timestamp() at time zone 'Europe/Moscow','YYYY-MM-DD')
    and exists(select from public.otp_time_events e where e.day=new.day and e."empSlug"=new."empSlug"
       and e.type='shift_stop' and e.id<>new.id) then
   raise exception 'shift_already_closed' using errcode='23505';
 end if;
 return new;
end $$;
revoke all on function public.otp_ignore_reopened() from public,anon,authenticated;
create trigger otp_status_replay before insert on public.otp_time_events
 for each row when (new.type='shift_stop') execute function public.otp_ignore_reopened();

-- Исходная проверка прав и версии статуса остаётся у серверной функции v41.
alter function public.otp_status_delegate(text,text,text,text,text,text) rename to otp_status_delegate_v41;
revoke all on function public.otp_status_delegate_v41(text,text,text,text,text,text) from service_role;
create function public.otp_status_delegate(p_actor text,p_target text,p_action text,p_reason text,p_revision text,p_id text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare info jsonb; last_id text; k text; d text; sch jsonb; nm text; planned text; worked int;
begin
 if p_action is not null and p_action<>'shift_reopen' then
   return public.otp_status_delegate_v41(p_actor,p_target,p_action,p_reason,p_revision,p_id);
 end if;
 if p_action='shift_reopen' then
   perform pg_advisory_xact_lock(hashtextextended('otp-status:'||p_target,0));
 end if;
 info:=public.otp_status_delegate_v41(p_actor,p_target,null,null,null,null);
 if info->>'ok' is distinct from 'true' then return info; end if;
 d:=split_part(info->>'revision','|',1);
 last_id:=split_part(info->>'revision','|',2);
 if p_action='shift_reopen' then
   if p_revision is distinct from info->>'revision' then
     return jsonb_build_object('ok',false,'error','status_changed');
   end if;
   return public.otp_reopen_last(p_actor,p_target,last_id,true);
 end if;
 select coalesce(nullif(page_hash,''),slug) into k from public.otp_staff where slug=p_target;
 if exists(select from public.otp_time_events where id=last_id and type='shift_stop'
     and id not like 'auto-%' and coalesce(reason,'') not like 'автозакрытие%') then
   info:=jsonb_set(info,'{actions}',(info->'actions')||'["shift_reopen"]'::jsonb);
 elsif (info->'actions') ? 'shift_stop' then
   select payload->'schedule' into sch from public.otp_profiles where slug=k;
   nm:=coalesce(nullif(sch->>'fio',''),info->>'name');
   if sch is not null then
     planned:=public.otp_schedule_effective(sch)#>>array['months',left(d,7),'shifts',nm,right(d,2)::int::text,'time'];
   end if;
   select worked_sec into worked from public.otp_time_days where day=d and "empSlug" in (k,p_target) limit 1;
   info:=info||jsonb_build_object('time',planned,'seconds',worked);
 end if;
 return info;
end $$;
revoke all on function public.otp_status_delegate(text,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.otp_status_delegate(text,text,text,text,text,text) to service_role;
