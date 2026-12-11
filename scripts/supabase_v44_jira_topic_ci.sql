-- Тема Jira отправляется серверным заданием после подтверждения основной отметки.
create or replace function public.otp_jira_topic_for_agent(
  p_secret text, p_action text default 'list', p_event text default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  item record;
  marker text;
  affected integer;
begin
  if p_secret is null or not exists (
    select 1 from public.otp_settings where key='agent_secret' and value=p_secret
    union all
    select 1 from public.otp_settings where key='jira_topic_ci_key_sha256'
      and value=encode(extensions.digest(p_secret,'sha256'),'hex')
  ) then
    return jsonb_build_object('ok',false,'error','forbidden');
  end if;
  if p_action = 'list' then
    return jsonb_build_object('ok',true,'items',coalesce((
      select jsonb_agg(to_jsonb(row_data)) from (
        select distinct e.id, e.reason, t.message_id as thread_id
        from public.otp_time_events e
        join public.otp_time_notices n on n.day=e.day and n.kind='absence_start'
          and n.id=e.day||':ev:'||e.id||':absence_start:'||n.emp
        join public.otp_shift_threads t on t.day::text=e.day and t.emp=n.emp
        where e.type='absence_start'
          and e.at >= now()-interval '12 hours'
          and e.reason ~* '^По заявке — ([A-Z][A-Z0-9_]*-)?[0-9]+$'
          and not exists(select 1 from public.otp_time_notices done where done.id='jira-topic:'||e.id)
        order by e.id limit 10
      ) row_data
    ),'[]'::jsonb));
  end if;
  marker := 'jira-topic:'||p_event;
  if p_action = 'claim' then
    select e.day,n.emp into item
    from public.otp_time_events e
    join public.otp_time_notices n on n.day=e.day and n.kind='absence_start'
      and n.id=e.day||':ev:'||e.id||':absence_start:'||n.emp
    join public.otp_shift_threads t on t.day::text=e.day and t.emp=n.emp
    where e.id=p_event and e.type='absence_start' and e.at >= now()-interval '12 hours'
      and e.reason ~* '^По заявке — ([A-Z][A-Z0-9_]*-)?[0-9]+$'
    limit 1;
    if not found then return jsonb_build_object('ok',false); end if;
    insert into public.otp_time_notices(id,day,kind,emp)
    values (marker,item.day,'jira_topic_claim',item.emp) on conflict(id) do nothing;
  elsif p_action = 'release' then
    delete from public.otp_time_notices where id=marker and kind='jira_topic_claim';
  elsif p_action in ('sent','skip') then
    update public.otp_time_notices set kind=case when p_action='sent' then 'jira_topic' else 'jira_topic_skipped' end,
      at=now() where id=marker and kind='jira_topic_claim';
  else
    return jsonb_build_object('ok',false,'error','bad_action');
  end if;
  get diagnostics affected = row_count;
  return jsonb_build_object('ok',affected=1);
end $$;
revoke all on function public.otp_jira_topic_for_agent(text,text,text) from public, authenticated;
grant execute on function public.otp_jira_topic_for_agent(text,text,text) to anon;
