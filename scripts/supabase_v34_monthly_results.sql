-- Итоги месяца: закрытые черновики, неизменяемые редакции и выдача файлов.
-- Не помещать начисления или задания в открытую otp_tasks.
begin;
create table if not exists public.otp_monthly_months (
  month text primary key check (month ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'),
  version integer not null default 0,
  draft jsonb not null,
  published_id uuid,
  updated_at timestamptz not null default now()
);
create table if not exists public.otp_monthly_revisions (
  id uuid primary key default gen_random_uuid(),
  month text not null references public.otp_monthly_months(month),
  draft_version integer not null,
  snapshot jsonb not null,
  status text not null default 'queued' check(status in ('queued','working','error','published')),
  message text not null default 'В очереди на публикацию',
  lease uuid,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  files jsonb,
  unique(month,draft_version)
);
create table if not exists public.otp_monthly_projection (
  id boolean primary key default true check(id),
  epoch integer not null default 0,
  payload jsonb not null default '{}'
);
insert into public.otp_monthly_projection(id) values(true) on conflict do nothing;
alter table public.otp_monthly_months enable row level security;
alter table public.otp_monthly_revisions enable row level security;
alter table public.otp_monthly_projection enable row level security;
revoke all on public.otp_monthly_months, public.otp_monthly_revisions, public.otp_monthly_projection from anon, authenticated;

-- Повтор учитывает действующее начисление и уже принятый снимок, даже если
-- руководитель успел изменить черновик до следующей публикации.
create or replace function public.otp_monthly_seen(p_month text) returns jsonb
language sql stable security definer set search_path=public,pg_temp as $$
  select coalesce(jsonb_object_agg(issue_key,months),'{}'::jsonb) from (
    select item->>'key' as issue_key,jsonb_agg(distinct month) as months from (
      select m.month,i.value as item from public.otp_monthly_months m
        cross join lateral jsonb_array_elements(m.draft->'items') i where m.month<>p_month
      union all
      select r.month,i.value as item from public.otp_monthly_revisions r
        join public.otp_monthly_months m on m.month=r.month
        cross join lateral jsonb_array_elements(r.snapshot->'items') i
        where r.month<>p_month and (r.id=m.published_id or r.status in ('queued','working'))
    ) sources where item->>'key' is not null and item->>'included' is distinct from 'false'
    group by item->>'key'
  ) issues;
$$;
revoke all on function public.otp_monthly_seen(text) from public;

create or replace function public.otp_monthly_validate(p_data jsonb) returns boolean
language plpgsql set search_path = public, pg_temp as $$
declare p jsonb; x jsonb; k text; v numeric; ids text[]:='{}'; seen jsonb;
begin
  if p_data->>'rulesVersion' is not null and p_data->>'rulesVersion'<>'1' then return false; end if;
  if jsonb_typeof(p_data->'people') is distinct from 'array'
     or jsonb_array_length(p_data->'people') not between 1 and 100
     or jsonb_typeof(p_data->'items') is distinct from 'array'
     or jsonb_array_length(p_data->'items') > 5000 then return false; end if;
  if (p_data->>'sla') is null or (p_data->>'sla')::numeric not between 0 and 100
     or (p_data->>'shiftRate') is null or (p_data->>'shiftRate')::numeric not between 0 and 1000000
     or (p_data->>'divisor') is null or (p_data->>'divisor')::numeric <= 0
     or (p_data->>'divisor')::numeric > 1 then return false; end if;
  if (p_data->>'divisor')::numeric<>round((p_data->>'divisor')::numeric,4)
     or (p_data->>'shiftRate')::numeric<>round((p_data->>'shiftRate')::numeric,2) then return false; end if;
  if p_data->>'memoDate' is null or (p_data->>'memoDate') !~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}$' then return false; end if;
  perform (p_data->>'memoDate')::date;
  for p in select value from jsonb_array_elements(p_data->'people') loop
    if coalesce(p->>'id','') !~ '^[a-zA-Z0-9_-]{1,80}$' or p->>'id'=any(ids)
       or length(coalesce(p->>'name','')) not between 2 and 200
       or coalesce(p->>'mode','') not in ('auto','manual','none') then return false; end if;
    ids:=array_append(ids,p->>'id');
    if p->>'stars_ot' is not null then
      v:=(p->>'stars_ot')::numeric;
      if v<>trunc(v) or abs(v)>1000000000 or (v<>0 and length(trim(coalesce(p->>'stars_reason','')))=0) then return false; end if;
    end if;
    if p->>'mode'='auto' then
      foreach k in array array['quality','learnability','initiative','engagement','discipline'] loop
        if (p->>k) is null then return false; end if;
        v:=(p->>k)::numeric;
        if v<0 or v>10 or v<>trunc(v) then return false; end if;
      end loop;
    elsif p->>'mode'='manual' then
      if (p->>'percent') is null or (p->>'percent')::numeric not between 0 and 1000
         or (p->>'percent')::numeric<>trunc((p->>'percent')::numeric) then return false; end if;
    end if;
    foreach k in array array['night_count','day_count'] loop
      v:=coalesce((p->>k)::numeric,0);
      if v<0 or v>62 or v<>trunc(v) then return false; end if;
    end loop;
    foreach k in array array['night_override','day_override','kpi_override','sla_override','day_rate'] loop
      if p->>k is not null then
        v:=(p->>k)::numeric;
        if abs(v)>1000000 or v<>round(v,2) or (k='day_rate' and v<0) then return false; end if;
      end if;
    end loop;
  end loop;
  seen:=public.otp_monthly_seen(p_data->>'month');
  for x in select value from jsonb_array_elements(p_data->'items') loop
    if x->>'included'='false' then continue; end if;
    if not coalesce(x->>'employee','')=any(ids) or (x->>'amount') is null
       or coalesce(x->>'kind','') not in ('sale','tania','extra') then return false; end if;
    v:=(x->>'amount')::numeric;
    if abs(v)>1000000 or v<>round(v,2) then return false; end if;
    if x->>'kind' in ('sale','tania') and coalesce(x->>'key','') !~ '^[A-Z][A-Z0-9_]*-[0-9]+$' then return false; end if;
    if x->>'kind'='tania' and ((x->>'minutes') is null or (x->>'minutes')::numeric not between 0 and 1000000
       or (x->>'minutes')::numeric<>trunc((x->>'minutes')::numeric)) then return false; end if;
    if x->>'key' is not null and coalesce(x->>'allowRepeat','false')<>'true' and seen ? (x->>'key') then return false; end if;
  end loop;
  if exists(select 1 from jsonb_array_elements(p_data->'items') item where item->>'included' is distinct from 'false'
    and item->>'key' is not null group by item->>'key',item->>'kind' having count(*)>1) then return false; end if;
  return true;
exception when invalid_text_representation or numeric_value_out_of_range or datetime_field_overflow then return false;
end $$;
revoke all on function public.otp_monthly_validate(jsonb) from public;

create or replace function public.otp_monthly_admin(
  p_token uuid, p_action text, p_month text, p_version integer default null, p_data jsonb default '{}'
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare m public.otp_monthly_months; r public.otp_monthly_revisions; j jsonb; f jsonb; seen jsonb;
begin
  if not exists(select 1 from public.otp_sessions s join public.otp_staff st on st.slug=s.slug
     where s.token=p_token and s.expires>now() and st.is_admin) then
    return jsonb_build_object('ok',false,'error','forbidden');
  end if;
  if p_month is null or p_month !~ '^20[0-9]{2}-(0[1-9]|1[0-2])$' then return jsonb_build_object('ok',false,'error','invalid'); end if;
  select * into m from public.otp_monthly_months where month=p_month for update;
  select * into r from public.otp_monthly_revisions where month=p_month order by draft_version desc limit 1;
  j:=case when r.id is null then null else jsonb_build_object('id',r.id,'draft_version',r.draft_version,
    'status',r.status,'message',r.message,'updated_at',r.updated_at,'memo_available',r.files#>>'{docx,data}' is not null) end;
  if r.status='working' and r.updated_at<now()-interval '10 minutes' then
    j:=j||jsonb_build_object('status','error','message','Агент не отвечает. Можно повторить публикацию');
  end if;
  if p_action='get' then
    seen:=public.otp_monthly_seen(p_month);
    return jsonb_build_object('ok',true,'draft',m.draft,'version',coalesce(m.version,0),'job',j,'seenIssues',seen);
  end if;
  if p_action='save' then
    if octet_length(p_data::text)>4000000 or p_data->>'month' is distinct from p_month
       or jsonb_typeof(p_data->'people') is distinct from 'array' or jsonb_typeof(p_data->'items') is distinct from 'array'
       then return jsonb_build_object('ok',false,'error','invalid'); end if;
    if m.month is null then
      if p_version is distinct from 0 then return jsonb_build_object('ok',false,'error','conflict'); end if;
      insert into public.otp_monthly_months(month,version,draft) values(p_month,1,p_data)
        on conflict do nothing returning * into m;
      if m.month is null then return jsonb_build_object('ok',false,'error','conflict'); end if;
    else
      if p_version is distinct from m.version then return jsonb_build_object('ok',false,'error','conflict'); end if;
      if p_data is distinct from m.draft then
        update public.otp_monthly_months set version=version+1,draft=p_data,updated_at=now() where month=p_month returning * into m;
      end if;
    end if;
    return jsonb_build_object('ok',true,'version',m.version);
  end if;
  if m.month is null or p_version is distinct from m.version then return jsonb_build_object('ok',false,'error','conflict'); end if;
  if p_action='publish' then
    if not public.otp_monthly_validate(m.draft) then return jsonb_build_object('ok',false,'error','invalid'); end if;
    insert into public.otp_monthly_revisions(month,draft_version,snapshot) values(p_month,m.version,m.draft)
      on conflict(month,draft_version) do nothing;
    select * into r from public.otp_monthly_revisions where month=p_month and draft_version=m.version;
  elsif p_action='retry' then
    if r.draft_version is distinct from m.version then return jsonb_build_object('ok',false,'error','conflict'); end if;
    if not public.otp_monthly_validate(r.snapshot) then return jsonb_build_object('ok',false,'error','invalid'); end if;
    if r.status='working' and r.updated_at>now()-interval '10 minutes' then return jsonb_build_object('ok',false,'error','busy'); end if;
    update public.otp_monthly_revisions set status='queued',lease=null,message='Повторная публикация в очереди',updated_at=now()
      where id=r.id and (status='error' or (status='working' and updated_at<now()-interval '10 minutes')) returning * into r;
  elsif p_action='file' then
    if r.status is distinct from 'published' or r.draft_version is distinct from m.version or r.id is distinct from m.published_id
       then return jsonb_build_object('ok',false,'error','unpublished'); end if;
    if p_data->>'type' not in ('xlsx','docx') then return jsonb_build_object('ok',false,'error','invalid'); end if;
    f:=r.files->(p_data->>'type');
    if f is null then return jsonb_build_object('ok',false,'error','unpublished'); end if;
    if f->>'unavailable' is not null then return jsonb_build_object('ok',false,'error','unavailable','message',f->>'unavailable'); end if;
    return f || jsonb_build_object('ok',true);
  else return jsonb_build_object('ok',false,'error','invalid'); end if;
  return jsonb_build_object('ok',true,'job',jsonb_build_object('id',r.id,'draft_version',r.draft_version,
    'status',r.status,'message',r.message,'updated_at',r.updated_at));
end $$;
revoke all on function public.otp_monthly_admin(uuid,text,text,integer,jsonb) from public;
grant execute on function public.otp_monthly_admin(uuid,text,text,integer,jsonb) to anon;

-- Проекция хранит только поля результатов; график и настройки остаются актуальными.
create or replace function public.otp_monthly_overlay(p_base jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v jsonb; e jsonb; items jsonb:='[]'; emp jsonb;
begin
  select payload into v from public.otp_monthly_projection where id;
  if v is null or v='{}' then return p_base; end if;
  if jsonb_typeof(p_base->'employees')='array' then
    for e in select value from jsonb_array_elements(p_base->'employees') loop
      items:=items||jsonb_build_array(e||coalesce(v#>array['employees',e->>'id'],'{}'::jsonb));
    end loop;
    return p_base||jsonb_build_object('employees',items,'months',v->'months','team',v->'team','leaderboard',v->'leaderboard','monthlyEpoch',v->'epoch');
  end if;
  emp:=p_base->'employee';
  if emp is not null then
    return p_base||jsonb_build_object('employee',emp||coalesce(v#>array['employees',emp->>'id'],'{}'::jsonb),
       'months',v->'months','monthlyEpoch',v->'epoch','leaderboard','[]'::jsonb);
  end if;
  return p_base;
end $$;
revoke all on function public.otp_monthly_overlay(jsonb) from public;

do $$ begin
  if to_regprocedure('public.otp_profile_get_base_monthly(uuid,text)') is null then
    alter function public.otp_profile_get(uuid,text) rename to otp_profile_get_base_monthly;
  end if;
end $$;
revoke all on function public.otp_profile_get_base_monthly(uuid,text) from public, anon, authenticated;
create or replace function public.otp_profile_get(p_token uuid,p_slug text) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare r jsonb; payload jsonb; cloud jsonb; actor text; is_admin boolean;
begin
  r:=public.otp_profile_get_base_monthly(p_token,p_slug);
  if r->>'ok'='true' then
    select s.slug,st.is_admin into actor,is_admin from public.otp_sessions s join public.otp_staff st on st.slug=s.slug
      where s.token=p_token and s.expires>now();
    payload:=r->'payload';
    if not coalesce(is_admin,false) and (payload#>>'{employee,id}' is distinct from actor
       or jsonb_typeof(payload->'employees')='array') then return jsonb_build_object('ok',false,'error','forbidden'); end if;
    payload:=public.otp_monthly_overlay(payload);
    if jsonb_typeof(payload#>'{hrRules,cloud}')='object' then
      select coalesce(jsonb_object_agg(key,value),'{}'::jsonb) into cloud from jsonb_each(payload#>'{hrRules,cloud}')
        where key in ('provider','url','key','table');
      payload:=jsonb_set(payload,'{hrRules,cloud}',cloud);
    end if;
    r:=jsonb_set(r,'{payload}',payload);
  end if;
  return r;
end $$;
revoke all on function public.otp_profile_get(uuid,text) from public;
grant execute on function public.otp_profile_get(uuid,text) to anon;

create or replace function public.otp_monthly_agent(
 p_secret text, p_action text, p_id uuid default null, p_lease uuid default null, p_data jsonb default '{}'
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare r public.otp_monthly_revisions; v_secret text; epoch_now integer; base jsonb; recipient jsonb; personal jsonb;
begin
  select value into v_secret from public.otp_settings where key='agent_secret';
  if v_secret is null or p_secret is null or v_secret<>p_secret then return jsonb_build_object('ok',false,'error','forbidden'); end if;
  if p_action='claim' then
    -- Сериализация публикаций разных месяцев: все они пересчитывают общую историю.
    perform pg_advisory_xact_lock(73411034);
    update public.otp_monthly_revisions set status='error',lease=null,message='Агент не отвечает. Повторите публикацию',updated_at=now()
      where status='working' and updated_at<now()-interval '10 minutes';
    if exists(select 1 from public.otp_monthly_revisions where status='working' and updated_at>now()-interval '10 minutes') then
      return jsonb_build_object('ok',true,'job',null);
    end if;
    select * into r from public.otp_monthly_revisions where status='queued' order by created_at for update skip locked limit 1;
    if r.id is null then return jsonb_build_object('ok',true,'job',null); end if;
    update public.otp_monthly_revisions set status='working',lease=gen_random_uuid(),updated_at=now(),message='Проверяем расчёты и эталоны'
      where id=r.id returning * into r;
    select epoch into epoch_now from public.otp_monthly_projection where id;
    select payload into base from public.otp_profiles where slug='__data';
    return jsonb_build_object('ok',true,'job',jsonb_build_object('id',r.id,'lease',r.lease,'snapshot',r.snapshot,
      'base',public.otp_monthly_overlay(base),'epoch',epoch_now));
  end if;
  select * into r from public.otp_monthly_revisions where id=p_id for update;
  if r.id is null or r.status<>'working' or r.lease is distinct from p_lease then return jsonb_build_object('ok',false,'error','lease'); end if;
  if p_action='progress' then
    update public.otp_monthly_revisions set message=left(p_data->>'message',300),updated_at=now() where id=r.id;
  elsif p_action='error' then
    update public.otp_monthly_revisions set status='error',message=left(p_data->>'message',300),updated_at=now() where id=r.id;
  elsif p_action='finish' then
    select epoch into epoch_now from public.otp_monthly_projection where id for update;
    if (p_data->>'expectedEpoch')::integer is distinct from epoch_now then raise exception 'Изменилась редакция результатов; повторите публикацию'; end if;
    if jsonb_typeof(p_data#>'{projection,employees}') is distinct from 'object'
       or p_data#>>'{files,xlsx,data}' is null or (p_data#>>'{files,docx,data}' is null and p_data#>>'{files,docx,unavailable}' is null) then raise exception 'Не готовы кабинеты или файлы'; end if;
    update public.otp_monthly_projection set epoch=epoch+1,payload=(p_data->'projection')||jsonb_build_object('epoch',epoch+1) where id;
    -- Проверяем фактическое чтение новой проекции каждого получателя в той же транзакции.
    for recipient in select value from jsonb_array_elements(r.snapshot->'people') loop
      if recipient->>'id'='admin' then continue; end if;
      select pr.payload into personal from public.otp_profiles pr
        where pr.slug<>'__data' and pr.payload#>>'{employee,id}'=recipient->>'id'
        order by (pr.slug=recipient->>'id') desc limit 1;
      if personal is null or personal#>>'{employee,id}' is distinct from recipient->>'id'
         or p_data#>array['projection','employees',recipient->>'id'] is null then
        raise exception 'Не готов личный профиль получателя';
      end if;
      personal:=public.otp_monthly_overlay(personal);
      if not exists(select 1 from jsonb_array_elements(personal#>'{employee,history}') h where h->>'key'=r.month and h->>'bonus' is not null) then
        raise exception 'Новая редакция не читается в кабинете';
      end if;
    end loop;
    update public.otp_monthly_revisions set status='published',message='Результаты опубликованы, кабинеты обновлены',files=p_data->'files',updated_at=now() where id=r.id;
    update public.otp_monthly_months set published_id=r.id where month=r.month;
  else return jsonb_build_object('ok',false,'error','invalid'); end if;
  return jsonb_build_object('ok',true);
end $$;
revoke all on function public.otp_monthly_agent(text,text,uuid,uuid,jsonb) from public;
grant execute on function public.otp_monthly_agent(text,text,uuid,uuid,jsonb) to anon;
-- Старые ручные KPI также не должны читаться напрямую анонимным клиентом.
drop policy if exists "kpi read" on public.otp_kpi;
alter table public.otp_kpi enable row level security;
create or replace function public.otp_kpi_agent_list(p_secret text) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare secret_value text; rows jsonb;
begin
  select value into secret_value from public.otp_settings where key='agent_secret';
  if secret_value is null or p_secret is null or p_secret<>secret_value then return jsonb_build_object('ok',false,'error','forbidden'); end if;
  select coalesce(jsonb_agg(to_jsonb(k) order by k.month),'[]'::jsonb) into rows from public.otp_kpi k;
  return jsonb_build_object('ok',true,'rows',rows);
end $$;
revoke all on function public.otp_kpi_agent_list(text) from public;
grant execute on function public.otp_kpi_agent_list(text) to anon;
notify pgrst, 'reload schema';
commit;
