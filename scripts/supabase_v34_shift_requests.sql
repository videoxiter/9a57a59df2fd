-- v34: обмен/передача смен — сотрудник, адресат, руководитель, публикация.
begin;

create table if not exists public.otp_shift_requests (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('swap','gift')),
  author_slug text not null, recipient_slug text not null,
  author_name text not null, recipient_name text not null,
  own_date date not null, target_date date,
  own_shift text not null, target_shift text,
  status text not null default 'recipient_pending'
    check (status in ('recipient_pending','manager_pending','approved','rejected','cancelled','stale')),
  note text, reason text, snapshot jsonb not null,
  task_ids jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  recipient_answered_at timestamptz, decided_at timestamptz, decided_by text,
  check (author_slug <> recipient_slug),
  check ((kind='gift' and target_date is null) or (kind='swap' and target_date is not null)),
  check (length(note) <= 2000), check (length(reason) <= 1000)
);
alter table public.otp_shift_requests enable row level security;
revoke all on public.otp_shift_requests from public, anon, authenticated;
create index if not exists otp_shift_author_idx on public.otp_shift_requests(author_slug,updated_at desc);
create index if not exists otp_shift_recipient_idx on public.otp_shift_requests(recipient_slug,status,updated_at desc);

create or replace function public.otp_shift_actor(p_token uuid)
returns jsonb language sql stable security definer set search_path=public as $$
  select jsonb_build_object('slug',st.slug,'name',st.fio,'admin',coalesce(st.is_admin,false))
  from public.otp_sessions s join public.otp_staff st on st.slug=s.slug
  where s.token=p_token and s.expires>now() and coalesce(st.active,true)
$$;

create or replace function public.otp_shift_aliases(p_slug text)
returns text[] language sql stable security definer set search_path=public as $$
  select array_remove(array[st.slug,st.page_hash],null) from public.otp_staff st where st.slug=p_slug
$$;

create or replace function public.otp_shift_key(p_cell jsonb,p_slug text)
returns text language plpgsql stable security definer set search_path=public as $$
declare k text;
begin
  foreach k in array coalesce(public.otp_shift_aliases(p_slug),'{}'::text[]) loop
    if jsonb_typeof(p_cell->k)='object' then return k; end if;
  end loop;
  return null;
end $$;

create or replace function public.otp_shift_day(p_cell jsonb,p_author text,p_recipient text,p_date date)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare a text:=public.otp_shift_key(p_cell,p_author); b text:=public.otp_shift_key(p_cell,p_recipient);
  d text:=extract(day from p_date)::integer::text; al jsonb; bl jsonb;
begin
  select coalesce(jsonb_agg(key order by key),'[]'::jsonb) into al
    from jsonb_each(coalesce(p_cell#>array['__assignments',d],'{}'::jsonb))
    where value ?| public.otp_shift_aliases(p_author);
  select coalesce(jsonb_agg(key order by key),'[]'::jsonb) into bl
    from jsonb_each(coalesce(p_cell#>array['__assignments',d],'{}'::jsonb))
    where value ?| public.otp_shift_aliases(p_recipient);
  return jsonb_build_object('date',p_date,'month',to_char(p_date,'YYYY-MM'),'day',d,
    'a_key',a,'b_key',b,'a_sym',p_cell#>>array[a,d],'b_sym',p_cell#>>array[b,d],
    'a_lines',al,'b_lines',bl);
end $$;

create or replace function public.otp_shift_snapshot(p_author text,p_recipient text,p_dates date[])
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare d date; c jsonb; result jsonb:='[]'::jsonb;
begin
  for d in select distinct dt from unnest(p_dates) dt where dt is not null order by dt loop
    select p.cell into c from public.otp_schedule_published p where p.month=to_char(d,'YYYY-MM');
    result:=result||jsonb_build_array(public.otp_shift_day(c,p_author,p_recipient,d));
  end loop;
  return result;
end $$;

create or replace function public.otp_shift_validate(p_kind text,p_author text,p_recipient text,
  p_date date,p_target date,p_snapshot jsonb)
returns text language plpgsql stable security definer set search_path=public as $$
declare d date; own jsonb; target jsonb;
  work text[]:=array['1','2','3','Т','Ср','Д','I','II','III','2Р','3Р'];
begin
  if p_kind is null or p_kind not in ('swap','gift') or p_date is null
    or (p_kind='gift' and p_target is not null) or (p_kind='swap' and p_target is null) then return 'bad_request'; end if;
  if p_author=p_recipient then return 'same_employee'; end if;
  if not exists(select 1 from public.otp_staff where slug=p_author and coalesce(active,true))
    or not exists(select 1 from public.otp_staff where slug=p_recipient and coalesce(active,true)) then return 'inactive_employee'; end if;
  for d in select distinct dt from unnest(array[p_date,p_target]) dt where dt is not null loop
    if d<(now() at time zone 'Europe/Moscow')::date then return 'past_date'; end if;
    if exists(select 1 from public.otp_time_events e where e.day=d::text and e.type='shift_start'
      and (e."empSlug"=any(public.otp_shift_aliases(p_author)) or e."empSlug"=any(public.otp_shift_aliases(p_recipient)))) then return 'shift_started'; end if;
    if exists(select 1 from public.otp_requests r where r.type='dayoff' and r.status='approved'
      and (r.date=d::text or r.date2=d::text)
      and (r."empSlug"=any(public.otp_shift_aliases(p_author)) or r."empSlug"=any(public.otp_shift_aliases(p_recipient)))) then return 'approved_dayoff'; end if;
  end loop;
  if exists(select 1 from jsonb_array_elements(p_snapshot) s where s->>'a_key' is null or s->>'b_key' is null) then return 'not_published'; end if;
  select s into own from jsonb_array_elements(p_snapshot) s where s->>'date'=p_date::text;
  if not coalesce(own->>'a_sym','')=any(work) then return 'not_work_shift'; end if;
  if p_kind='gift' then
    if not (own->>'a_sym')=any(array['I','II','III','2Р','3Р']) then return 'gift_weekend_only'; end if;
    if coalesce(own->>'b_sym','') not in ('','В') then return 'recipient_unavailable'; end if;
  else
    select s into target from jsonb_array_elements(p_snapshot) s where s->>'date'=p_target::text;
    if not coalesce(target->>'b_sym','')=any(work) then return 'target_not_work_shift'; end if;
    if p_date<>p_target and (coalesce(own->>'b_sym','') not in ('','В')
      or coalesce(target->>'a_sym','') not in ('','В')) then return 'recipient_unavailable'; end if;
  end if;
  return null;
end $$;

create or replace function public.otp_shift_move(p_cell jsonb,p_author text,p_recipient text,p_date date)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare result jsonb:=p_cell; s jsonb:=public.otp_shift_day(p_cell,p_author,p_recipient,p_date);
  d text:=s->>'day'; a text:=s->>'a_key'; b text:=s->>'b_key'; line record; members jsonb;
begin
  result:=jsonb_set(result,array[a,d],to_jsonb(coalesce(s->>'b_sym','В')),true);
  result:=jsonb_set(result,array[b,d],to_jsonb(coalesce(s->>'a_sym','В')),true);
  for line in select key,value from jsonb_each(coalesce(p_cell#>array['__assignments',d],'{}'::jsonb)) loop
    if not (line.value ?| public.otp_shift_aliases(p_author) or line.value ?| public.otp_shift_aliases(p_recipient)) then continue; end if;
    select coalesce(jsonb_agg(v order by v),'[]'::jsonb) into members from (
      select distinct v from (
        select value as v from jsonb_array_elements_text(line.value)
          where not (value=any(public.otp_shift_aliases(p_author)) or value=any(public.otp_shift_aliases(p_recipient)))
        union all select a where line.value ?| public.otp_shift_aliases(p_recipient)
        union all select b where line.value ?| public.otp_shift_aliases(p_author)
      ) swapped
    ) unique_members;
    result:=jsonb_set(result,array['__assignments',d,line.key],members,true);
  end loop;
  return result;
end $$;

drop function if exists public.otp_shift_request_create(uuid,text,date,text,date,text);
create or replace function public.otp_shift_request_create(p_token uuid,p_kind text,p_date date,
  p_recipient text,p_target_date date default null,p_note text default null,p_expected jsonb default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare actor jsonb:=public.otp_shift_actor(p_token); recipient public.otp_staff%rowtype;
  snap jsonb; err text; m text; request public.otp_shift_requests%rowtype;
  own_symbol text; target_symbol text; own_day jsonb; target_day jsonb; expected jsonb;
begin
  if actor is null then return jsonb_build_object('ok',false,'error','auth'); end if;
  if length(p_note)>2000 then return jsonb_build_object('ok',false,'error','bad_note'); end if;
  select * into recipient from public.otp_staff where slug=p_recipient or page_hash=p_recipient;
  if recipient.slug is null then return jsonb_build_object('ok',false,'error','inactive_employee'); end if;
  for m in select distinct to_char(d,'YYYY-MM') from unnest(array[p_date,p_target_date]) d where d is not null order by 1 loop
    perform pg_advisory_xact_lock(hashtext('otp_schedule_publish:'||m));
  end loop;
  snap:=public.otp_shift_snapshot(actor->>'slug',recipient.slug,array[p_date,p_target_date]);
  if p_expected is not null then
    if jsonb_typeof(p_expected) is distinct from 'object' then return jsonb_build_object('ok',false,'error','bad_request'); end if;
    select value into own_day from jsonb_array_elements(snap) where value->>'date'=p_date::text;
    if p_kind='swap' then
      select value into target_day from jsonb_array_elements(snap) where value->>'date'=p_target_date::text;
    end if;
    expected:=jsonb_build_object('own_shift',own_day->'a_sym','other_at_own',own_day->'b_sym',
      'target_shift',target_day->'b_sym','self_at_target',target_day->'a_sym',
      'own_lines',coalesce(own_day->'a_lines','[]'::jsonb),
      'other_own_lines',coalesce(own_day->'b_lines','[]'::jsonb),
      'target_lines',coalesce(target_day->'b_lines','[]'::jsonb),
      'self_target_lines',coalesce(target_day->'a_lines','[]'::jsonb));
    if expected is distinct from p_expected then return jsonb_build_object('ok',false,'error','stale_schedule'); end if;
  end if;
  err:=public.otp_shift_validate(p_kind,actor->>'slug',recipient.slug,p_date,p_target_date,snap);
  if err is not null then return jsonb_build_object('ok',false,'error',err); end if;
  select * into request from public.otp_shift_requests r where r.author_slug=actor->>'slug'
    and r.recipient_slug=recipient.slug and r.kind=p_kind and r.own_date=p_date
    and r.target_date is not distinct from p_target_date and r.status in ('recipient_pending','manager_pending')
    order by r.created_at desc limit 1;
  if request.id is not null then return jsonb_build_object('ok',true,'existing',true,'id',request.id,'status',request.status,'request',to_jsonb(request)); end if;
  select value->>'a_sym' into own_symbol from jsonb_array_elements(snap) where value->>'date'=p_date::text;
  select value->>'b_sym' into target_symbol from jsonb_array_elements(snap) where value->>'date'=p_target_date::text;
  insert into public.otp_shift_requests(kind,author_slug,recipient_slug,author_name,recipient_name,own_date,target_date,own_shift,target_shift,note,snapshot)
    values(p_kind,actor->>'slug',recipient.slug,actor->>'name',recipient.fio,p_date,p_target_date,own_symbol,target_symbol,nullif(trim(p_note),''),snap)
    returning * into request;
  return jsonb_build_object('ok',true,'id',request.id,'status',request.status,'request',to_jsonb(request));
end $$;

create or replace function public.otp_shift_requests_list(p_token uuid,p_month text default null)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare actor jsonb:=public.otp_shift_actor(p_token); result jsonb;
begin
  if actor is null then return jsonb_build_object('ok',false,'error','auth'); end if;
  with visible as (
    select * from public.otp_shift_requests s
    where ((actor->>'admin')::boolean or s.author_slug=actor->>'slug' or s.recipient_slug=actor->>'slug')
      and (p_month is null or to_char(s.own_date,'YYYY-MM')=p_month or to_char(s.target_date,'YYYY-MM')=p_month)
  ), selected as (
    select * from visible where status in ('recipient_pending','manager_pending')
    union all
    (select * from visible where status not in ('recipient_pending','manager_pending')
      order by updated_at desc,id limit 100)
  )
  select coalesce(jsonb_agg(to_jsonb(r)||jsonb_build_object('decision_reason',r.reason,'publication_tasks',
    (select coalesce(jsonb_agg(jsonb_build_object('id',t.id,'kind',t.kind,'stage',t.stage,'ok',t.ok,
      'done_at',t.done_at,'message',t.message,'result',t.result) order by t.requested_at),'[]'::jsonb)
      from public.otp_tasks t where r.task_ids ? t.id))
      order by case when r.status in ('recipient_pending','manager_pending') then 0 else 1 end,r.updated_at desc,r.id),'[]'::jsonb)
    into result from selected r;
  return jsonb_build_object('ok',true,'actor',actor->>'slug','admin',(actor->>'admin')::boolean,'list',result);
end $$;

create or replace function public.otp_shift_request_respond(p_token uuid,p_id uuid,p_accept boolean,p_reason text default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare actor jsonb:=public.otp_shift_actor(p_token); request public.otp_shift_requests%rowtype;
begin
  if actor is null then return jsonb_build_object('ok',false,'error','auth'); end if;
  select * into request from public.otp_shift_requests where id=p_id for update;
  if request.id is null or request.recipient_slug<>actor->>'slug' then return jsonb_build_object('ok',false,'error','forbidden'); end if;
  if p_accept is null or length(p_reason)>1000 then return jsonb_build_object('ok',false,'error','bad_request'); end if;
  if request.status<>'recipient_pending' then
    if (p_accept and request.status='manager_pending') or (not p_accept and request.status='rejected' and request.decided_by=actor->>'slug') then
      return jsonb_build_object('ok',true,'existing',true,'id',request.id,'status',request.status,'request',to_jsonb(request));
    end if;
    return jsonb_build_object('ok',false,'error','already_decided');
  end if;
  update public.otp_shift_requests set status=case when p_accept then 'manager_pending' else 'rejected' end,
    reason=case when p_accept then null else coalesce(nullif(trim(p_reason),''),'Сотрудник отказал') end,
    recipient_answered_at=now(),updated_at=now(),
    decided_at=case when not p_accept then now() end,decided_by=case when not p_accept then actor->>'slug' end
    where id=p_id returning * into request;
  return jsonb_build_object('ok',true,'id',request.id,'status',request.status,'request',to_jsonb(request));
end $$;

create or replace function public.otp_shift_request_decide(p_token uuid,p_id uuid,p_approve boolean,p_reason text default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare actor jsonb:=public.otp_shift_actor(p_token); request public.otp_shift_requests%rowtype;
  snap jsonb; err text; m text; d date; pub jsonb; edited jsonb; draft public.otp_schedule%rowtype;
  versions jsonb:='{}'::jsonb; changes jsonb:='{}'::jsonb; drafts jsonb:='{}'::jsonb;
  ver integer; ids jsonb:='[]'::jsonb; task_id text; kind text;
begin
  if actor is null or not (actor->>'admin')::boolean then return jsonb_build_object('ok',false,'error','forbidden'); end if;
  if p_approve is null or length(p_reason)>1000 then return jsonb_build_object('ok',false,'error','bad_request'); end if;
  select * into request from public.otp_shift_requests where id=p_id for update;
  if request.id is null then return jsonb_build_object('ok',false,'error','not_found'); end if;
  if request.status<>'manager_pending' then
    if (p_approve and request.status='approved') or (not p_approve and request.status='rejected' and request.decided_by=actor->>'slug') then
      return jsonb_build_object('ok',true,'existing',true,'id',request.id,'status',request.status,'request',to_jsonb(request));
    end if;
    return jsonb_build_object('ok',false,'error','not_ready');
  end if;
  if not p_approve then
    update public.otp_shift_requests set status='rejected',reason=coalesce(nullif(trim(p_reason),''),'Руководитель отказал'),
      updated_at=now(),decided_at=now(),decided_by=actor->>'slug' where id=p_id returning * into request;
    return jsonb_build_object('ok',true,'id',request.id,'status',request.status,'request',to_jsonb(request));
  end if;
  for m in select distinct to_char(dt,'YYYY-MM') from unnest(array[request.own_date,request.target_date]) dt where dt is not null order by 1 loop
    perform pg_advisory_xact_lock(hashtext('otp_schedule_publish:'||m));
    perform 1 from public.otp_schedule_published where month=m for update;
    perform 1 from public.otp_schedule where month=m for update;
  end loop;
  snap:=public.otp_shift_snapshot(request.author_slug,request.recipient_slug,array[request.own_date,request.target_date]);
  err:=public.otp_shift_validate(request.kind,request.author_slug,request.recipient_slug,request.own_date,request.target_date,snap);
  if snap is distinct from request.snapshot then err:='stale_schedule'; end if;
  if err is not null then
    update public.otp_shift_requests set status='stale',reason=err,updated_at=now(),decided_at=now(),decided_by=actor->>'slug'
      where id=p_id returning * into request;
    return jsonb_build_object('ok',false,'error',err,'request',to_jsonb(request));
  end if;
  -- Сначала проверяются все месяцы; до этого места график не изменяется.
  for m in select distinct to_char(dt,'YYYY-MM') from unnest(array[request.own_date,request.target_date]) dt where dt is not null order by 1 loop
    select cell into pub from public.otp_schedule_published where month=m;
    select * into draft from public.otp_schedule where month=m;
    edited:=case when draft.status='draft' then draft.cell else pub end;
    for d in select distinct dt from unnest(array[request.own_date,request.target_date]) dt where to_char(dt,'YYYY-MM')=m order by dt loop
      if public.otp_shift_day(edited,request.author_slug,request.recipient_slug,d)
        is distinct from public.otp_shift_day(pub,request.author_slug,request.recipient_slug,d) then
        return jsonb_build_object('ok',false,'error','draft_conflict');
      end if;
    end loop;
    for d in select distinct dt from unnest(array[request.own_date,request.target_date]) dt where to_char(dt,'YYYY-MM')=m order by dt loop
      pub:=public.otp_shift_move(pub,request.author_slug,request.recipient_slug,d);
      edited:=public.otp_shift_move(edited,request.author_slug,request.recipient_slug,d);
    end loop;
    pub:=jsonb_set(pub,'{__exchange_revision}',to_jsonb(request.id::text),true);
    edited:=jsonb_set(edited,'{__exchange_revision}',to_jsonb(request.id::text),true);
    ver:=greatest(coalesce(draft.version,0),coalesce((public.otp_schedule_public(m)#>>'{schedule,version}')::integer,0))+1;
    changes:=jsonb_set(changes,array[m],pub,true); drafts:=jsonb_set(drafts,array[m],edited,true);
    versions:=jsonb_set(versions,array[m],to_jsonb(ver),true);
  end loop;
  for m in select key from jsonb_each(changes) order by key loop
    pub:=changes->m; edited:=drafts->m; ver:=(versions->>m)::integer;
    insert into public.otp_schedule(month,cell,status,updated_at,updated_by,version)
      values(m,edited,'published',now(),actor->>'slug',ver)
      on conflict(month) do update set cell=excluded.cell,updated_at=now(),updated_by=excluded.updated_by,version=excluded.version;
    update public.otp_schedule_published set cell=pub,updated_at=now() where month=m;
    insert into public.otp_schedule_log(month,by_who,action,payload)
      values(m,actor->>'slug','published',jsonb_build_object('version',ver,'shift_request_id',p_id,'note','Согласованный обмен/передача смен'));
    foreach kind in array array['publish_schedule','publish_confluence_schedule'] loop
      task_id:='task-'||gen_random_uuid()::text;
      insert into public.otp_tasks(id,kind,payload,requested_by)
        values(task_id,kind,jsonb_build_object('month',m,'version',ver,'shift_request_id',p_id,
          'update_summary','auto'),'Обмен сменами');
      ids:=ids||jsonb_build_array(task_id);
    end loop;
  end loop;
  update public.otp_shift_requests set status='approved',reason=null,task_ids=ids,
    updated_at=now(),decided_at=now(),decided_by=actor->>'slug' where id=p_id returning * into request;
  return jsonb_build_object('ok',true,'id',request.id,'status',request.status,'request',to_jsonb(request),'tasks',ids);
end $$;

create or replace function public.otp_shift_options(p_token uuid,p_month text)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare actor jsonb:=public.otp_shift_actor(p_token); c jsonb; employees jsonb:='[]'::jsonb;
  person record; k text; days jsonb; lines jsonb; entry record; d text; legend jsonb;
begin
  if actor is null then return jsonb_build_object('ok',false,'error','auth'); end if;
  if p_month is null or p_month !~ '^\d{4}-(0[1-9]|1[0-2])$' then return jsonb_build_object('ok',false,'error','bad_month'); end if;
  select cell into c from public.otp_schedule_published where month=p_month;
  if c is null then return jsonb_build_object('ok',true,'actor',actor->>'slug','admin',(actor->>'admin')::boolean,'employees','[]'::jsonb,'legend','{}'::jsonb); end if;
  for person in select slug,fio from public.otp_staff where coalesce(active,true) order by fio loop
    k:=public.otp_shift_key(c,person.slug); if k is null then continue; end if;
    days:=c->k; lines:='{}'::jsonb;
    for entry in select key,value from jsonb_each(coalesce(c->'__assignments','{}'::jsonb)) loop
      d:=entry.key;
      lines:=jsonb_set(lines,array[d],coalesce((select jsonb_agg(key order by key) from jsonb_each(entry.value)
        where value ?| public.otp_shift_aliases(person.slug)),'[]'::jsonb),true);
    end loop;
    employees:=employees||jsonb_build_array(jsonb_build_object('slug',person.slug,'name',person.fio,'days',days,'lines',lines));
  end loop;
  select payload#>'{schedule,legend}' into legend from public.otp_profiles where slug='__data';
  return jsonb_build_object('ok',true,'actor',actor->>'slug','admin',(actor->>'admin')::boolean,'employees',employees,'legend',coalesce(legend,'{}'::jsonb));
end $$;

-- Совместимый guard уже открытого редактора: он обязан сохранить marker,
-- полученный при загрузке, иначе полное сохранение могло бы отменить обмен.
do $$ begin
  if to_regprocedure('public.otp_schedule_save_unlocked(uuid,text,jsonb,text,text)') is null then
    alter function public.otp_schedule_save(uuid,text,jsonb,text,text) rename to otp_schedule_save_unlocked;
  end if;
end $$;
revoke all on function public.otp_schedule_save_unlocked(uuid,text,jsonb,text,text) from public,anon,authenticated;
create or replace function public.otp_schedule_save(p_token uuid,p_month text,p_cell jsonb,p_status text default 'draft',p_note text default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare actor jsonb:=public.otp_shift_actor(p_token); revision jsonb;
begin
  if actor is null or not (actor->>'admin')::boolean then return jsonb_build_object('ok',false,'error','forbidden'); end if;
  if p_month is null or p_month !~ '^\d{4}-(0[1-9]|1[0-2])$' or jsonb_typeof(p_cell) is distinct from 'object'
    or coalesce(p_status,'draft') not in ('draft','published') then return jsonb_build_object('ok',false,'error','bad_schedule'); end if;
  perform pg_advisory_xact_lock(hashtext('otp_schedule_publish:'||p_month));
  select cell->'__exchange_revision' into revision from public.otp_schedule_published where month=p_month;
  if revision is distinct from p_cell->'__exchange_revision' then return jsonb_build_object('ok',false,'error','stale_schedule'); end if;
  return public.otp_schedule_save_unlocked(p_token,p_month,p_cell,p_status,p_note);
end $$;
revoke all on function public.otp_schedule_save(uuid,text,jsonb,text,text) from public;
grant execute on function public.otp_schedule_save(uuid,text,jsonb,text,text) to anon;

-- Повторная публикация артефактов работает и при новом серверном черновике.
create or replace function public.otp_schedule_enqueue(p_token uuid,p_month text,p_kind text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare actor jsonb:=public.otp_shift_actor(p_token); ver integer; task_id text;
begin
  if actor is null or not (actor->>'admin')::boolean then return jsonb_build_object('ok',false,'error','forbidden'); end if;
  if p_kind is null or p_kind not in ('publish_schedule','publish_confluence_schedule','export_schedule_xlsx') then return jsonb_build_object('ok',false,'error','bad_kind'); end if;
  perform pg_advisory_xact_lock(hashtext('otp_schedule_publish:'||p_month));
  ver:=(public.otp_schedule_public(p_month)#>>'{schedule,version}')::integer;
  if ver is null then return jsonb_build_object('ok',false,'error','not_published'); end if;
  select id into task_id from public.otp_tasks where kind=p_kind and payload->>'month'=p_month
    and payload->>'version'=ver::text and done_at is null order by requested_at limit 1;
  if task_id is not null then return jsonb_build_object('ok',true,'id',task_id,'existing',true); end if;
  task_id:='task-'||gen_random_uuid()::text;
  insert into public.otp_tasks(id,kind,payload,requested_by) values(task_id,p_kind,
    jsonb_build_object('month',p_month,'version',ver),'Руководитель');
  return jsonb_build_object('ok',true,'id',task_id);
end $$;

revoke all on function public.otp_shift_actor(uuid),public.otp_shift_aliases(text),public.otp_shift_key(jsonb,text),
  public.otp_shift_day(jsonb,text,text,date),public.otp_shift_snapshot(text,text,date[]),
  public.otp_shift_validate(text,text,text,date,date,jsonb),public.otp_shift_move(jsonb,text,text,date)
  from public,anon,authenticated;
revoke all on function public.otp_shift_request_create(uuid,text,date,text,date,text,jsonb),
  public.otp_shift_requests_list(uuid,text),public.otp_shift_request_respond(uuid,uuid,boolean,text),
  public.otp_shift_request_decide(uuid,uuid,boolean,text),public.otp_shift_options(uuid,text) from public;
grant execute on function public.otp_shift_request_create(uuid,text,date,text,date,text,jsonb),
  public.otp_shift_requests_list(uuid,text),public.otp_shift_request_respond(uuid,uuid,boolean,text),
  public.otp_shift_request_decide(uuid,uuid,boolean,text),public.otp_shift_options(uuid,text) to anon;
commit;
