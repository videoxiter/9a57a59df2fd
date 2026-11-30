-- v33: атомарная публикация и наблюдаемые этапы задач агента.
alter table public.otp_tasks
  add column if not exists started_at timestamptz,
  add column if not exists updated_at timestamptz default now(),
  add column if not exists stage text default 'queued',
  add column if not exists progress integer not null default 0,
  add column if not exists result jsonb not null default '{}'::jsonb;

create or replace function public.otp_schedule_tasks(p_token uuid,p_month text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_list jsonb;
begin
  if not exists(select 1 from public.otp_sessions s join public.otp_staff st on st.slug=s.slug
    where s.token=p_token and s.expires>now() and st.is_admin) then
    return jsonb_build_object('ok',false,'error','forbidden');
  end if;
  select coalesce(jsonb_agg(to_jsonb(t) order by t.requested_at desc),'[]'::jsonb) into v_list
    from (select id,kind,payload->>'month' as month,payload->>'version' as version,
      requested_at,started_at,updated_at,done_at,ok,stage,progress,message,result
      from public.otp_tasks where payload->>'month'=p_month
        and kind in ('publish_schedule','publish_confluence_schedule','export_schedule_xlsx')
      order by requested_at desc limit 20) t;
  return jsonb_build_object('ok',true,'list',v_list);
end $$;
revoke all on function public.otp_schedule_tasks(uuid,text) from public;
grant execute on function public.otp_schedule_tasks(uuid,text) to anon;

create or replace function public.otp_schedule_enqueue(p_token uuid,p_month text,p_kind text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_version integer; v_id text; v_existing text;
begin
  if not exists(select 1 from public.otp_sessions s join public.otp_staff st on st.slug=s.slug
    where s.token=p_token and s.expires>now() and st.is_admin) then
    return jsonb_build_object('ok',false,'error','forbidden');
  end if;
  if p_kind not in ('publish_schedule','publish_confluence_schedule','export_schedule_xlsx') then
    return jsonb_build_object('ok',false,'error','bad_kind');
  end if;
  perform pg_advisory_xact_lock(hashtext('otp_schedule_publish:'||p_month));
  select version into v_version from public.otp_schedule where month=p_month and status='published';
  if v_version is null then return jsonb_build_object('ok',false,'error','not_published'); end if;
  select id into v_existing from public.otp_tasks where kind=p_kind and payload->>'month'=p_month
    and payload->>'version'=v_version::text and done_at is null order by requested_at limit 1;
  if v_existing is not null then return jsonb_build_object('ok',true,'id',v_existing,'existing',true); end if;
  v_id:='task-'||gen_random_uuid()::text;
  insert into public.otp_tasks(id,kind,payload,requested_by)
    values(v_id,p_kind,jsonb_build_object('month',p_month,'version',v_version),'Руководитель');
  return jsonb_build_object('ok',true,'id',v_id);
end $$;
revoke all on function public.otp_schedule_enqueue(uuid,text,text) from public;
grant execute on function public.otp_schedule_enqueue(uuid,text,text) to anon;

create or replace function public.otp_schedule_publish(p_token uuid,p_month text,p_cell jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_save jsonb; v_site jsonb; v_confluence jsonb; v_version integer;
begin
  if not exists(select 1 from public.otp_sessions s join public.otp_staff st on st.slug=s.slug
    where s.token=p_token and s.expires>now() and st.is_admin) then
    return jsonb_build_object('ok',false,'error','forbidden');
  end if;
  perform pg_advisory_xact_lock(hashtext('otp_schedule_publish:'||p_month));
  select version into v_version from public.otp_schedule where month=p_month and status='published' and cell=p_cell;
  if v_version is not null then
    v_save:=jsonb_build_object('ok',true,'version',v_version,'existing',true);
  else
    v_save:=public.otp_schedule_save(p_token,p_month,p_cell,'published','публикация графика');
  end if;
  if not coalesce((v_save->>'ok')::boolean,false) then return v_save; end if;
  update public.otp_polls set status='approved', approved_at=now() where month=p_month and status<>'approved';
  v_site:=public.otp_schedule_enqueue(p_token,p_month,'publish_schedule');
  v_confluence:=public.otp_schedule_enqueue(p_token,p_month,'publish_confluence_schedule');
  if not coalesce((v_site->>'ok')::boolean,false) or not coalesce((v_confluence->>'ok')::boolean,false) then
    raise exception 'Не удалось поставить задачи публикации';
  end if;
  return v_save||jsonb_build_object('tasks',jsonb_build_array(v_site->>'id',v_confluence->>'id'));
end $$;
revoke all on function public.otp_schedule_publish(uuid,text,jsonb) from public;
grant execute on function public.otp_schedule_publish(uuid,text,jsonb) to anon;

-- Уже опубликованные месяцы также закрывают соответствующий опрос, ответы сохраняются.
update public.otp_polls p set status='approved',approved_at=coalesce(approved_at,now())
where p.status<>'approved' and exists(select 1 from public.otp_schedule_published s where s.month=p.month);

create or replace function public.otp_schedule_notices(p_token uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_list jsonb;
begin
  if not exists(select 1 from public.otp_sessions s join public.otp_staff st on st.slug=s.slug
    where s.token=p_token and s.expires>now() and coalesce(st.active,true)) then
    return jsonb_build_object('ok',false,'error','auth');
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('month',month,'published_at',updated_at) order by month),'[]'::jsonb)
    into v_list from public.otp_schedule_published
    where month>=to_char(now() at time zone 'Europe/Moscow','YYYY-MM')
      and month<=to_char((now() at time zone 'Europe/Moscow')+interval '1 month','YYYY-MM');
  return jsonb_build_object('ok',true,'list',v_list);
end $$;
revoke all on function public.otp_schedule_notices(uuid) from public;
grant execute on function public.otp_schedule_notices(uuid) to anon;

-- Новый черновик не отменяет уже поставленную задачу публикации предыдущей версии.
-- Архив содержит исходные ячейки без наложения отгулов.
create or replace function public.otp_schedule_public(p_month text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_row record;
begin
  select p.month,p.cell,p.updated_at,coalesce((select (l.payload->>'version')::integer
      from public.otp_schedule_log l where l.month=p.month and l.action='published'
        and l.at<=p.updated_at order by l.at desc,l.id desc limit 1),1) as version
    into v_row from public.otp_schedule_published p where p.month=p_month;
  if v_row.month is null then return jsonb_build_object('ok',true,'schedule',null); end if;
  return jsonb_build_object('ok',true,'schedule',to_jsonb(v_row));
end $$;
grant execute on function public.otp_schedule_public(text) to anon;
