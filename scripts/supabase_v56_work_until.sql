-- Назначение относится к конкретному началу смены. Исходный график не меняется.
create table public.otp_work_until (
 start_id text primary key references public.otp_time_events(id) on delete cascade,
 until_at timestamptz, actor text not null, revision uuid not null default gen_random_uuid()
);
alter table public.otp_work_until enable row level security;
revoke all on public.otp_work_until from public,anon,authenticated;
grant select on public.otp_work_until to service_role;
create view public.otp_events_with_end with (security_invoker=true) as
 select e.*, w.until_at as work_until from public.otp_time_events e
 left join public.otp_work_until w on w.start_id=e.id;
revoke all on public.otp_events_with_end from public,anon,authenticated;
grant select on public.otp_events_with_end to service_role;

alter function public.otp_status_delegate(text,text,text,text,text,text) rename to otp_status_delegate_v48;
revoke execute on function public.otp_status_delegate_v48(text,text,text,text,text,text) from service_role;
create function public.otp_status_delegate(p_actor text,p_target text,p_action text,p_reason text,p_revision text,p_id text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare info jsonb; k text; d text; sid text; rev text; deadline timestamptz; ver uuid;
 manager boolean:=coalesce(p_actor in ('admin','frolov'),false);
begin
 if p_action in ('set_end','clear_end') and not manager then
   return jsonb_build_object('ok',false,'error','forbidden');
 end if;
 if p_action is not null then
   perform pg_advisory_xact_lock(hashtextextended('otp-status:'||p_target,0));
 end if;
 info:=public.otp_status_delegate_v48(p_actor,p_target,null,null,null,null);
 if info->>'ok' is distinct from 'true' then return info; end if;
 d:=split_part(info->>'revision','|',1);
 select page_hash into k from public.otp_staff where slug=p_target;
 select case when type='shift_start' then id end into sid from public.otp_time_events
 where day=d and "empSlug" in (k,p_target) and type in ('shift_start','shift_stop')
 order by at desc,id desc limit 1;
 select until_at,revision into deadline,ver from public.otp_work_until where start_id=sid;
 rev:=(info->>'revision')||coalesce('|'||ver::text,'');
 if p_action is null then
   if sid is not null and manager then
     info:=jsonb_set(info,'{actions}',(info->'actions')||'["set_end"]'::jsonb);
     if deadline is not null then
       info:=jsonb_set(info,'{actions}',(info->'actions')||'["clear_end"]'::jsonb);
     end if;
   end if;
   if deadline>clock_timestamp() then
     info:=jsonb_set(info,'{actions}',(info->'actions')-'shift_stop');
   end if;
   return info||jsonb_build_object('revision',rev,'until',to_char(deadline at time zone 'Europe/Moscow','HH24:MI'));
 end if;
 if p_action not in ('set_end','clear_end') and ver is null then
   return public.otp_status_delegate_v48(p_actor,p_target,p_action,p_reason,p_revision,p_id);
 end if;
 if p_revision is distinct from rev then return jsonb_build_object('ok',false,'error','status_changed'); end if;
 if p_action in ('set_end','clear_end') then
   if sid is null then return jsonb_build_object('ok',false,'error','status_changed'); end if;
   deadline:=null;
   if p_action='set_end' then
     if p_reason is null or p_reason !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
       return jsonb_build_object('ok',false,'error','invalid_time');
     end if;
     deadline:=(d||' '||p_reason)::timestamp at time zone 'Europe/Moscow';
     if deadline<=clock_timestamp() then return jsonb_build_object('ok',false,'error','invalid_time'); end if;
   end if;
   insert into public.otp_work_until(start_id,until_at,actor) values(sid,deadline,p_actor)
   on conflict(start_id) do update set until_at=excluded.until_at,actor=excluded.actor,revision=gen_random_uuid();
   return jsonb_build_object('ok',true);
 end if;
 if p_action='shift_stop' and deadline>clock_timestamp() then
   return jsonb_build_object('ok',false,'error','status_changed');
 end if;
 return public.otp_status_delegate_v48(p_actor,p_target,p_action,p_reason,info->>'revision',p_id);
end $$;
revoke all on function public.otp_status_delegate(text,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.otp_status_delegate(text,text,text,text,text,text) to service_role;

-- После блокировки v53 проверяем и серверное время, и время отложенного нажатия.
create function public.otp_verify_work_until() returns trigger language plpgsql security definer set search_path='' as $$
declare deadline timestamptz; who text; page text;
begin
 select slug,page_hash into who,page from public.otp_staff where new."empSlug" in (slug,page_hash)
 order by (slug=new."empSlug") desc limit 1;
 select work_until into deadline from public.otp_events_with_end
 where day=new.day and "empSlug" in (who,page,new."empSlug") and type in ('shift_start','shift_stop')
 order by at desc,id desc limit 1;
 if deadline>clock_timestamp() or deadline>new.at then
   raise sqlstate 'PT403' using message='work_until';
 end if;
 return new;
end $$;
revoke all on function public.otp_verify_work_until() from public,anon,authenticated;
create trigger otp_status_work_until before insert on public.otp_time_events
 for each row when (new.type='shift_stop') execute function public.otp_verify_work_until();
