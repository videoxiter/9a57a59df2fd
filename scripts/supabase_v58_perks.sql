-- Привилегии. Участник определяется только по действующей сессии ОТП.
create table public.otp_perk_favorites (
  employee text primary key, award text not null
);
create table public.otp_perk_requests (
  id uuid primary key, employee text not null, recipient text not null,
  period date not null, source text not null, benefit text not null,
  details jsonb not null, poll_id text, original jsonb,
  state text not null check (state in ('gift','pending','approved','done','rejected','withdrawn','cancelled')),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  decided_by text, reason text, history jsonb not null default '[]'
);
create unique index otp_perk_month on public.otp_perk_requests(employee, period)
  where state in ('gift','pending','approved','done');
create unique index otp_perk_retry on public.otp_perk_requests(recipient,poll_id)
  where poll_id is not null and state in ('pending','done');
alter table public.otp_perk_requests enable row level security;
alter table public.otp_perk_favorites enable row level security;
revoke all on public.otp_perk_requests, public.otp_perk_favorites from public, anon, authenticated;

create function public.otp_perks(p_token uuid, p_action text default 'list', p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor text; manager boolean; profile jsonb; badges jsonb; favorite text;
  today date := (now() at time zone 'Europe/Moscow')::date;
  cycle date := date_trunc('month',today)::date;
  rid uuid; r public.otp_perk_requests%rowtype;
  src text:=p_data->>'source'; kind text:=p_data->>'benefit';
  who text; needed text; d jsonb:=p_data->'details'; dt date;
  poll public.otp_polls%rowtype; ans jsonb; patch jsonb;
  next_state text; why text:=nullif(btrim(p_data->>'reason'),'');
  choices jsonb; roster jsonb; requests jsonb;
begin
  select s.slug into actor from public.otp_sessions s join public.otp_staff st on st.slug=s.slug
    where s.token=p_token and s.expires>now() and st.active;
  if actor is null then return '{"ok":false,"error":"auth"}'; end if;
  manager:=actor in ('admin','frolov');
  select public.otp_monthly_overlay(p.payload)->'employee' into profile from public.otp_staff s
    join public.otp_profiles p on p.slug=coalesce(nullif(s.page_hash,''),s.slug) where s.slug=actor and p.payload#>>'{employee,id}'=actor;
  select coalesce(jsonb_agg(a->>'id'),'[]') into badges
    from jsonb_array_elements(profile->'awards') a where a->>'id' is not null;
  if p_action='badge' then
    select award into favorite from public.otp_perk_favorites where employee=actor and badges ? award;
    return jsonb_build_object('ok',true,'actor',actor,'favorite',favorite);
  end if;
  if p_action in ('favorite','create') and (profile is null or profile->>'status'='left') then
    return '{"ok":false,"error":"profile"}';
  end if;
  if p_action='favorite' then
    favorite:=p_data->>'award';
    if favorite='' then delete from public.otp_perk_favorites where employee=actor;
    elsif coalesce(badges ? favorite,false) then
      insert into public.otp_perk_favorites values(actor,favorite)
        on conflict(employee) do update set award=excluded.award;
    else return '{"ok":false,"error":"locked"}'; end if;
  elsif p_action='create' then
    rid:=(p_data->>'id')::uuid;
    if rid is null or jsonb_typeof(d) is distinct from 'object' or length(d::text)>9000
       or p_data->>'period' is distinct from to_char(cycle,'YYYY-MM') then
      return '{"ok":false,"error":"invalid"}';
    end if;
    perform pg_advisory_xact_lock(hashtext('otp-perk:'||actor));
    if exists(select 1 from public.otp_perk_requests where id=rid and employee=actor) then
      return jsonb_build_object('ok',true,'id',rid);
    end if;
    needed:='{"ideal":"lvl","free":"hero","early":"stability","late":"discipline","quiet":"pro","expert":"learning","retry":"breakthrough"}'::jsonb->>kind;
    if needed is null or src is null or not (
      (src=kind and ((kind='ideal' and coalesce((profile->>'lvl')::int,0)>=5) or (kind<>'ideal' and badges ? needed)))
      or (src='joker' and badges ? 'legend')
      or (src='gift' and badges ? 'engagement' and kind in ('free','early','late','quiet','expert'))
    ) then return '{"ok":false,"error":"locked"}'; end if;
    who:=actor;
    if src='gift' then
      who:=p_data->>'recipient';
      if who=actor or not exists(select 1 from public.otp_staff st join public.otp_profiles p on p.slug=coalesce(nullif(st.page_hash,''),st.slug)
        where st.slug=who and st.active and st.slug<>'admin' and p.payload#>>'{employee,id}'=st.slug and p.payload#>>'{employee,status}' is distinct from 'left')
      then return '{"ok":false,"error":"recipient"}'; end if;
    end if;
    if exists(select 1 from public.otp_perk_requests q where q.employee=actor and q.period=cycle
      and q.state in ('gift','pending','approved','done')) then return '{"ok":false,"error":"used"}'; end if;
    if kind='retry' then
      select * into poll from public.otp_polls where id=d->>'poll' for update;
      if poll.status is distinct from 'closed' or poll.month='2027-01' or poll.month<to_char(today,'YYYY-MM')
        or poll.approved_at is not null or exists(select 1 from public.otp_schedule_published where month=poll.month)
      then return '{"ok":false,"error":"closed"}'; end if;
      select answers into ans from public.otp_poll_answers where poll_id=poll.id and emp_slug=actor for update;
      patch:=d->'answers';
      if ans is null or ans is distinct from d->'before' then return '{"ok":false,"error":"stale"}'; end if;
      if jsonb_typeof(patch) is distinct from 'object' or
        (patch-array['weekend_dates','weekend_time','weekend_times','weekend_none','weekend_target','weekend_max',
        'weekend_preference','off_dates','remote_dates','third_weeks','third_none','tania','comment']) <> '{}'::jsonb
        or jsonb_typeof(patch->'comment') is distinct from 'string' or length(patch->>'comment')>1500
        or jsonb_typeof(patch->'weekend_times') is distinct from 'object'
        or exists(select 1 from jsonb_each(patch->'weekend_times') e where jsonb_typeof(value)<>'string')
        or exists(select 1 from jsonb_each_text(patch->'weekend_times') e where key !~ '^([1-9]|[12][0-9]|3[01])$' or value not in ('05:00','08:00','10:00'))
        or not (patch ?& array['weekend_dates','off_dates','third_weeks'])
        or exists(select 1 from jsonb_each(patch) e where key in ('weekend_dates','off_dates','remote_dates','third_weeks')
           and (jsonb_typeof(value)<>'array' or exists(select 1 from jsonb_array_elements_text(value) x where x !~ '^([1-9]|[12][0-9]|3[01])$' or x is null)))
        or exists(select 1 from jsonb_each(patch) e cross join lateral jsonb_array_elements(
          case when key in ('weekend_dates','off_dates','remote_dates','third_weeks') then value else '[]' end) n
          where jsonb_typeof(n)<>'number' or (n::text)::int>extract(day from (to_date(poll.month||'-01','YYYY-MM-DD')+interval '1 month - 1 day')))
        or exists(select 1 from jsonb_each(patch) e where key in ('weekend_target','weekend_max') and value<>'null' and value::text !~ '^([0-9]|[12][0-9]|3[01])$')
        or (patch->>'weekend_target')::int > (patch->>'weekend_max')::int
        or patch->>'weekend_time' not in ('05:00','08:00','10:00')
        or patch->>'weekend_preference' not in ('neutral','more','less')
        or exists(select 1 from jsonb_each(patch) e where key in ('weekend_none','third_none','tania') and jsonb_typeof(value) not in ('boolean','null'))
        or ((patch->>'weekend_none'='true' or patch->>'weekend_max'='0') and
           (patch->>'weekend_preference'='more' or jsonb_array_length(patch->'weekend_dates')>0))
        or ans=(ans||patch) then return '{"ok":false,"error":"invalid"}'; end if;
      d:=jsonb_build_object('month',poll.month,'answers',patch);
    else
      dt:=(d->>'date')::date;
      if dt is null or dt<today or dt>today+180 or to_char(dt,'YYYY-MM')='2027-01'
        or (kind='free' and extract(isodow from dt)<6 and to_char(dt,'MM-DD') not in ('01-01','01-02','01-07','02-23','03-08','05-01','05-09','06-12','11-04','12-31'))
        or length(coalesce(d->>'note',''))>500
        or (kind in ('quiet','expert') and (nullif(btrim(d->>'note'),'') is null or coalesce(d->>'time','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'))
        or (kind='ideal' and (coalesce(d->>'shift','') not in ('1','2','3','I','II')
          or coalesce(d->>'role','') not in ('ALL','OLD','С10')
          or (d->>'role'='С10' and d->>'shift'<>'3')))
      then return '{"ok":false,"error":"invalid"}'; end if;
      d:=jsonb_build_object('date',dt,'note',left(d->>'note',500),
        'time',case when kind in ('quiet','expert') then d->>'time' end,
        'role',case when kind='ideal' then d->>'role' end,'shift',case when kind='ideal' then d->>'shift' end);
    end if;
    next_state:=case when src='gift' then 'gift' else 'pending' end;
    insert into public.otp_perk_requests(id,employee,recipient,period,source,benefit,details,poll_id,original,state,history)
      values(rid,actor,who,cycle,src,kind,d,poll.id,ans,next_state,
        jsonb_build_array(jsonb_build_object('actor',actor,'at',now(),'state',next_state)));
    return jsonb_build_object('ok',true,'id',rid);
  elsif p_action in ('accept','decline','withdraw','approve','reject','cancel','done') then
    select * into r from public.otp_perk_requests where id=(p_data->>'id')::uuid for update;
    if not found or length(why)>500 then return '{"ok":false,"error":"invalid"}'; end if;
    if actor=r.employee and p_action='withdraw' and r.state in ('gift','pending') then next_state:='withdrawn';
    elsif actor=r.recipient and r.state='gift' and p_action in ('accept','decline') then
      next_state:=case when p_action='accept' then 'pending' else 'rejected' end;
    elsif manager and actor not in (r.employee,r.recipient) then
      next_state:=case when r.state='pending' and p_action='approve' then 'approved'
        when r.state='pending' and p_action='reject' then 'rejected'
        when r.state='approved' and p_action='cancel' then 'cancelled'
        when r.state='approved' and p_action='done' then 'done' end;
      if p_action in ('reject','cancel') and why is null then return '{"ok":false,"error":"reason"}'; end if;
    end if;
    if next_state is null then return '{"ok":false,"error":"forbidden"}'; end if;
    if next_state in ('pending','approved') and (r.details->>'date')::date<today then return '{"ok":false,"error":"expired"}'; end if;
    if next_state='approved' and r.benefit='retry' then
      select * into poll from public.otp_polls where id=r.poll_id for update;
      if poll.status is distinct from 'closed' or poll.approved_at is not null or poll.month='2027-01'
        or poll.month is distinct from r.details->>'month' or poll.month<to_char(today,'YYYY-MM')
        or exists(select 1 from public.otp_schedule_published where month=poll.month)
      then return '{"ok":false,"error":"closed"}'; end if;
      update public.otp_poll_answers set answers=answers||(r.details->'answers'),updated_at=now()
        where emp_slug=r.employee and poll_id=r.poll_id and answers=r.original;
      if not found then return '{"ok":false,"error":"stale"}'; end if;
      next_state:='done';
    end if;
    update public.otp_perk_requests set state=next_state,updated_at=now(),
      decided_by=case when p_action in ('approve','reject','cancel','done') then actor else decided_by end,
      reason=coalesce(why,reason),history=history||jsonb_build_array(jsonb_build_object('actor',actor,'at',now(),'state',next_state,'reason',why))
      where id=r.id;
  elsif p_action is distinct from 'list' then return '{"ok":false,"error":"invalid"}'; end if;

  select award into favorite from public.otp_perk_favorites where employee=actor and badges ? award;
  select coalesce(jsonb_agg(jsonb_build_object('slug',s.slug,'name',s.fio) order by s.fio),'[]')
    into roster from public.otp_staff s join public.otp_profiles p on p.slug=coalesce(nullif(s.page_hash,''),s.slug)
    where s.active and s.slug not in ('admin',actor) and p.payload#>>'{employee,id}'=s.slug
      and p.payload#>>'{employee,status}' is distinct from 'left' and badges ? 'engagement';
  select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'month',p.month,'answers',a.answers) order by p.month),'[]')
    into choices from public.otp_polls p join public.otp_poll_answers a on a.poll_id=p.id and a.emp_slug=actor
    where not exists(select 1 from public.otp_perk_requests q where q.poll_id=p.id and q.recipient=actor and q.state='done')
      and p.status='closed' and p.approved_at is null and p.month<>'2027-01' and p.month>=to_char(today,'YYYY-MM')
      and not exists(select 1 from public.otp_schedule_published where month=p.month);
  select coalesce(jsonb_agg(to_jsonb(x) order by x.updated_at desc),'[]') into requests from (
    select q.*,s.fio sender,t.fio beneficiary from public.otp_perk_requests q
    left join public.otp_staff s on s.slug=q.employee left join public.otp_staff t on t.slug=q.recipient
    where (manager and q.state<>'gift') or actor in (q.employee,q.recipient)
  ) x;
  return jsonb_build_object('ok',true,'actor',actor,'manager',manager,'personal',profile is not null,
    'period',to_char(cycle,'YYYY-MM'),'today',today,'level',profile->'lvl','awards',badges,'favorite',favorite,
    'roster',roster,'polls',choices,'requests',requests);
exception when unique_violation then return '{"ok":false,"error":"used"}';
  when data_exception then return '{"ok":false,"error":"invalid"}';
end $$;
revoke all on function public.otp_perks(uuid,text,jsonb) from public, anon, authenticated;
grant execute on function public.otp_perks(uuid,text,jsonb) to anon, authenticated;
