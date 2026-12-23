-- История и две независимые отправки на ревизию. Исходные отметки только читаются.
create table public.otp_end_history(
 revision uuid primary key, start_id text not null, employee text not null, fio text not null,
 actor text not null, actor_name text not null, changed_at timestamptz not null default clock_timestamp(),
 previous_at timestamptz, until_at timestamptz, body text not null, due_body text
);
create index otp_end_history_start on public.otp_end_history(start_id,changed_at desc);
create table public.otp_end_delivery(
 revision uuid references public.otp_end_history, phase text check(phase in ('change','due')),
 primary key(revision,phase), ready_at timestamptz not null,
 state text not null default 'pending' check(state in ('pending','sending','sent','unknown','obsolete')),
 attempts integer not null default 0, message_id text, sent_at timestamptz
);
create index otp_end_pending on public.otp_end_delivery(ready_at) where state='pending';
alter table public.otp_end_history enable row level security;
alter table public.otp_end_delivery enable row level security;
revoke all on public.otp_end_history,public.otp_end_delivery from public,anon,authenticated;
grant select on public.otp_end_history,public.otp_end_delivery to service_role;
grant update(state,message_id,sent_at) on public.otp_end_delivery to service_role;

alter function public.otp_status_delegate(text,text,text,text,text,text) rename to otp_status_delegate_v56;
revoke execute on function public.otp_status_delegate_v56(text,text,text,text,text,text) from service_role;
create function public.otp_status_delegate(p_actor text,p_target text,p_action text,p_reason text,p_revision text,p_id text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare info jsonb; result jsonb; sid text; k text; d text; person text; who text; prev timestamptz;
 w public.otp_work_until%rowtype; sch jsonb; sh jsonb; line text; msg text; due text; hm text; hist jsonb;
begin
 if p_actor is null or p_actor not in ('admin','frolov') or (p_action is not null and p_action not in ('set_end','clear_end')) then
  return public.otp_status_delegate_v56(p_actor,p_target,p_action,p_reason,p_revision,p_id);
 end if;
 if p_action is not null then perform pg_advisory_xact_lock(hashtextextended('otp-status:'||p_target,0)); end if;
 info:=public.otp_status_delegate_v56(p_actor,p_target,null,null,null,null);
 if info->>'ok' is distinct from 'true' then return info; end if;
 d:=split_part(info->>'revision','|',1);
 select coalesce(nullif(page_hash,''),slug),fio into k,person from public.otp_staff where slug=p_target;
 select id into sid from public.otp_time_events where day=d and "empSlug" in (k,p_target)
 and type='shift_start' order by at desc,id desc limit 1;
 if p_action is null then
  select jsonb_agg(x order by x.at desc) into hist from (
    select h.changed_at as at,h.actor_name as actor,
      to_char(h.previous_at at time zone 'Europe/Moscow','HH24:MI') as previous,
      to_char(h.until_at at time zone 'Europe/Moscow','HH24:MI') as until,q.state
    from public.otp_end_history h join public.otp_end_delivery q using(revision)
    where h.start_id=sid and q.phase='change' order by h.changed_at desc limit 20
  ) x;
  return info||jsonb_build_object('endHistory',coalesce(hist,'[]'::jsonb));
 end if;
 if sid is null or p_revision is distinct from info->>'revision' or not (info->'actions' ? p_action) then
  return jsonb_build_object('ok',false,'error','status_changed');
 end if;
 select * into w from public.otp_work_until where start_id=sid;
 prev:=w.until_at;
 if p_action='set_end' and prev is not null and p_reason=info->>'until' then
  return jsonb_build_object('ok',true,'delivery','unchanged');
 end if;
 result:=public.otp_status_delegate_v56(p_actor,p_target,p_action,p_reason,p_revision,p_id);
 if result->>'ok' is distinct from 'true' then return result; end if;
 select * into strict w from public.otp_work_until where start_id=sid;
 select fio into who from public.otp_staff where slug=p_actor;
 select payload->'schedule' into sch from public.otp_profiles where slug=k;
 if sch is not null then
   sh:=public.otp_schedule_effective(sch)#>array['months',left(d,7),'shifts',coalesce(nullif(sch->>'fio',''),person),right(d,2)::int::text];
 end if;
 line:=concat_ws(' · ',to_char(d::date,'DD.MM.YYYY'),case when sh->>'sym' is not null then 'Смена №'||(sh->>'sym') end,sh->>'time');
 hm:=to_char(w.until_at at time zone 'Europe/Moscow','HH24:MI');
 msg:=case when w.until_at is null then 'Ограничение на завершение смены снято.'
      when prev is null then 'Назначено время окончания смены.' else 'Изменено время окончания смены.' end
      ||chr(10)||line||chr(10)||coalesce('Было до '||to_char(prev at time zone 'Europe/Moscow','HH24:MI')||' МСК. ','')
      ||case when hm is null then 'Завершение смены доступно в обычном режиме.'
        else 'Сегодня работайте до '||hm||' МСК. Затем завершите смену вручную.' end
      ||chr(10)||'Руководитель — '||coalesce(who,p_actor);
 due:='Наступило время окончания смены ('||hm||' МСК). Нажмите «Завершить смену» на сайте или в ОТП.';
 insert into public.otp_end_history(revision,start_id,employee,fio,actor,actor_name,previous_at,until_at,body,due_body)
 values(w.revision,sid,p_target,person,p_actor,coalesce(who,p_actor),prev,w.until_at,msg,due);
 update public.otp_end_delivery q set state='obsolete' from public.otp_end_history h
 where h.start_id=sid and h.revision=q.revision and q.state='pending';
 insert into public.otp_end_delivery(revision,phase,ready_at) values(w.revision,'change',clock_timestamp());
 if w.until_at is not null then
   insert into public.otp_end_delivery(revision,phase,ready_at) values(w.revision,'due',w.until_at);
 end if;
 return result||jsonb_build_object('endRevision',w.revision,'delivery','pending');
end $$;
revoke all on function public.otp_status_delegate(text,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.otp_status_delegate(text,text,text,text,text,text) to service_role;

create or replace view public.otp_events_with_end with (security_invoker=true) as
 select e.*, w.until_at as work_until, case when h.revision is not null then
 jsonb_build_object('id',h.revision::text||case when h.until_at<=now() then ':due' else ':change' end,
 'text',case when h.until_at<=now() then h.due_body else h.body end) end as end_notice
 from public.otp_time_events e left join public.otp_work_until w on w.start_id=e.id
 left join public.otp_end_history h on h.revision=w.revision;

create function public.otp_end_claim(p_revision uuid,p_phase text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare h public.otp_end_history%rowtype; q public.otp_end_delivery%rowtype; t timestamptz; k text;
begin
 select * into h from public.otp_end_history where revision=p_revision;
 if not found then return null; end if;
 perform pg_advisory_xact_lock(hashtextextended('otp-status:'||h.employee,0));
 select * into q from public.otp_end_delivery where revision=p_revision and phase=p_phase for update;
 t:=clock_timestamp();
 if not found or q.state<>'pending' or q.ready_at>t then return null; end if;
 select page_hash into k from public.otp_staff where slug=h.employee and active and fio=h.fio;
 if not found or not exists(select from public.otp_work_until where revision=p_revision)
   or (p_phase='change' and t>=h.until_at) or (p_phase='due' and t>=h.until_at+interval '5 minutes')
   or h.start_id is distinct from (select id from public.otp_time_events
     where "empSlug" in (k,h.employee) and day=to_char(t at time zone 'Europe/Moscow','YYYY-MM-DD')
     and type in ('shift_start','shift_stop') order by at desc,id desc limit 1) then
    update public.otp_end_delivery set state='obsolete' where revision=p_revision and phase=p_phase;
    return null;
 end if;
 update public.otp_end_delivery set state='sending',attempts=attempts+1 where revision=p_revision and phase=p_phase;
 return jsonb_build_object('fio',h.fio,'text',case when p_phase='due' then h.due_body else h.body end);
end $$;
revoke all on function public.otp_end_claim(uuid,text) from public,anon,authenticated;
grant execute on function public.otp_end_claim(uuid,text) to service_role;
