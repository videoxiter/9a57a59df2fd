-- Оперативное действие за сотрудника из доски. Доступ через API.
begin;

create table if not exists public.otp_status_leave_actions (
  id text primary key,
  request_id text not null,
  actor_slug text not null,
  employee_slug text not null,
  at timestamptz not null,
  previous_end text not null,
  new_end text not null
);
alter table public.otp_status_leave_actions enable row level security;
revoke all on public.otp_status_leave_actions from public, anon, authenticated;
grant select on public.otp_status_leave_actions to service_role;

create or replace function public.otp_status_lock_event_employee() returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare employee_slug text;
begin
  if new.day is distinct from to_char(clock_timestamp() at time zone 'Europe/Moscow','YYYY-MM-DD') then
    return new;
  end if;
  select slug into employee_slug from public.otp_staff
    where new."empSlug" in (slug,page_hash) order by (slug=new."empSlug") desc limit 1;
  if employee_slug is not null then
    perform pg_advisory_xact_lock(hashtextextended('otp-status:' || employee_slug,0));
  end if;
  return new;
end $$;
revoke all on function public.otp_status_lock_event_employee() from public, anon, authenticated;
drop trigger if exists otp_status_lock_event_employee on public.otp_time_events;
create trigger otp_status_lock_event_employee before insert on public.otp_time_events
for each row execute function public.otp_status_lock_event_employee();

create or replace function public.otp_status_delegate(
  p_actor text, p_target text, p_action text, p_reason text, p_revision text, p_id text
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  employee public.otp_staff%rowtype;
  actor_name text;
  current_event public.otp_time_events%rowtype;
  leave_request public.otp_requests%rowtype;
  event_key text;
  today text;
  now_at timestamptz;
  hours_minutes text;
  revision text;
  actions text[] := '{}';
  used_slots text[];
  has_start boolean;
  schedule jsonb;
  schedule_name text;
  shift_kind text;
  slot_name text;
  event_type text;
  event_slot text;
  reason_text text;
begin
  if p_actor is null or p_actor not in ('admin','frolov','bolgov') then
    return jsonb_build_object('ok',false,'error','forbidden');
  end if;
  select coalesce(nullif(fio,''), 'Руководитель ОТП') into actor_name
    from public.otp_staff where slug=p_actor and active and (p_actor <> 'admin' or is_admin);
  if not found then return jsonb_build_object('ok',false,'error','forbidden'); end if;
  select * into employee from public.otp_staff
    where slug=p_target and slug <> p_actor and active and not coalesce(is_admin,false) and slug <> 'cb3d9562760a';
  if not found then return jsonb_build_object('ok',false,'error','employee_unavailable'); end if;

  if p_action is not null then
    if p_id is null or p_id !~ '^board-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
      return jsonb_build_object('ok',false,'error','invalid_action');
    end if;
    perform pg_advisory_xact_lock(hashtextextended('otp-status:' || employee.slug,0));
    if exists (select 1 from public.otp_event_sources
      where event_id=p_id and source->>'kind'='manager' and source->>'actor_slug'=p_actor
        and source->>'employee_slug'=employee.slug)
      or exists (select 1 from public.otp_status_leave_actions
      where id=p_id and actor_slug=p_actor and employee_slug=employee.slug) then
      return jsonb_build_object('ok',true);
    end if;
  end if;

  now_at := clock_timestamp();
  today := to_char(now_at at time zone 'Europe/Moscow','YYYY-MM-DD');
  hours_minutes := to_char(now_at at time zone 'Europe/Moscow','HH24:MI');
  event_key := coalesce(nullif(employee.page_hash,''),employee.slug);
  select * into current_event from public.otp_time_events
    where day=today and "empSlug" in (employee.slug,event_key)
      and type in ('shift_start','shift_stop','break_start','break_end','absence_start','absence_end')
    order by at desc, created desc, id desc limit 1;
  select coalesce(bool_or(type='shift_start'),false),
    coalesce(array_agg(slot) filter(where type='break_start' and slot is not null),'{}')
    into has_start, used_slots from public.otp_time_events
    where day=today and "empSlug" in (employee.slug,event_key);
  select * into leave_request from public.otp_requests
    where date=today and "empSlug" in (employee.slug,event_key) and type='leave' and status='approved'
      and "from" <= hours_minutes and "to" > hours_minutes
    order by "to", id limit 1;

  if current_event.type not in ('shift_stop','break_start','absence_start') or current_event.type is null then
    if not has_start then
      select payload->'schedule' into schedule from public.otp_profiles where slug=event_key;
      schedule_name := coalesce(nullif(schedule->>'fio',''),employee.fio);
      shift_kind := public.otp_schedule_effective(schedule)#>>
        array['months',left(today,7),'shifts',schedule_name,right(today,2)::int::text,'kind'];
      if shift_kind in ('shift','weekend','duty','extra','workoff','trip','seminar','study')
        and not exists (select 1 from public.otp_requests where date=today and type='dayoff'
          and status='approved' and "empSlug" in (employee.slug,event_key))
        and not exists (select 1 from public.otp_vacations where month=left(today,7)
          and emp_slug in (employee.slug,event_key) and right(today,2)::int between from_day and to_day) then
        actions := actions || array['shift_start'];
      end if;
    elsif leave_request.id is null then
      actions := actions || array['shift_stop','absence_start'];
      foreach slot_name in array array['tech1','lunch','tech2'] loop
        if not (slot_name = any(used_slots)) then
          actions := actions || array['break_start:' || slot_name];
        end if;
      end loop;
    end if;
  elsif current_event.type='break_start' then
    actions := actions || array['break_end'];
  elsif current_event.type='absence_start' then
    actions := actions || array['absence_end'];
  end if;
  if leave_request.id is not null and current_event.type is distinct from 'shift_stop' then
    actions := actions || array['leave_end'];
  end if;

  revision := concat_ws('|',today,coalesce(current_event.id,''),coalesce(leave_request.id,''),
    coalesce(leave_request."to",''));
  if p_action is null then
    return jsonb_build_object('ok',true,'name',employee.fio,'revision',revision,
      'actions',to_jsonb(actions),'slot',current_event.slot);
  end if;
  if p_revision is distinct from revision or not p_action=any(actions) then
    return jsonb_build_object('ok',false,'error','status_changed');
  end if;

  if p_action='leave_end' then
    update public.otp_requests set "to"=hours_minutes where id=leave_request.id
      and "to"=leave_request."to" and status='approved';
    if not found then return jsonb_build_object('ok',false,'error','status_changed'); end if;
    insert into public.otp_status_leave_actions values
      (p_id,leave_request.id,p_actor,employee.slug,now_at,leave_request."to",hours_minutes);
  else
    event_type := split_part(p_action,':',1);
    event_slot := case event_type when 'break_start' then split_part(p_action,':',2)
      when 'break_end' then current_event.slot
      when 'absence_start' then 'absence' when 'absence_end' then 'absence' end;
    reason_text := case event_type when 'absence_end' then current_event.reason
      when 'absence_start' then nullif(left(btrim(p_reason),160),'') end;
    if event_type='absence_start' and reason_text is null then
      return jsonb_build_object('ok',false,'error','reason_required');
    end if;
    perform public.otp_events_insert_with_sources(jsonb_build_array(jsonb_build_object(
      'id',p_id,'empSlug',event_key,'empName',employee.fio,'day',today,
      'type',event_type,'slot',event_slot,'at',now_at,'reason',reason_text
    )),jsonb_build_object(p_id,jsonb_build_object('kind','manager','actor_slug',p_actor,
      'actor_name',actor_name,'employee_slug',employee.slug)));
  end if;
  return jsonb_build_object('ok',true);
end $$;
revoke all on function public.otp_status_delegate(text,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.otp_status_delegate(text,text,text,text,text,text) to service_role;
commit;
