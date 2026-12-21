begin;
-- v50. Только чтение для локального агента. Секрет передаётся в теле POST.
create or replace function public.otp_shift_notices_for_agent(
  p_secret text, p_since timestamptz default null
) returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  if nullif(p_secret,'') is null or not exists (
    select 1 from public.otp_settings where key='agent_secret' and value=p_secret
  ) then
    return jsonb_build_object('ok',false,'error','forbidden');
  end if;
  return jsonb_build_object('ok',true,'clock',statement_timestamp(),'items',coalesce((
    select jsonb_agg(to_jsonb(item) order by item.updated_at,item.id)
    from (
      select r.id,r.kind,r.author_name,r.recipient_name,r.own_date,r.target_date,
        r.own_shift,r.target_shift,r.snapshot,r.status,r.reason,r.created_at,r.updated_at,
        r.recipient_answered_at,r.decided_at,
        coalesce(r.decided_by=r.recipient_slug,false) as declined_by_recipient,
        d.fio as decider,a.login as author_login,b.login as recipient_login
      from public.otp_shift_requests r
      left join public.otp_staff a on a.slug=r.author_slug and a.active
      left join public.otp_staff b on b.slug=r.recipient_slug and b.active
      left join public.otp_staff d on d.slug=r.decided_by
      where r.updated_at >= p_since
    ) item
  ),'[]'::jsonb));
end $$;
revoke all on function public.otp_shift_notices_for_agent(text,timestamptz) from public,authenticated;
grant execute on function public.otp_shift_notices_for_agent(text,timestamptz) to anon;

-- График до наложения отгула. Даты и сотрудник берутся из самой заявки.
create or replace function public.otp_request_days_for_agent(p_secret text, p_id text)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  if nullif(p_secret,'') is null or not exists (
    select 1 from public.otp_settings where key='agent_secret' and value=p_secret
  ) then
    return jsonb_build_object('ok',false,'error','forbidden');
  end if;
  return jsonb_build_object('ok',true,'items',coalesce((
    select jsonb_agg(jsonb_build_object('date',d.iso,
      'sym',p.cell#>>array[public.otp_shift_key(p.cell,s.slug),d.day],
      'roles',(select coalesce(jsonb_agg(k order by k),'[]'::jsonb)
        from jsonb_each(p.cell#>array['__assignments',d.day]) as a(k,v)
        where v ?| public.otp_shift_aliases(s.slug))))
    from public.otp_requests r
    join public.otp_staff s on r."empSlug" in (s.slug,s.page_hash)
    cross join lateral (select dt as iso,ltrim(right(dt,2),'0') as day
      from unnest(array[r.date,case when r.type='dayoff' then r.date2 end]) dt
      where dt ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') d
    join public.otp_schedule_published p on p.month=left(d.iso,7)
    where r.id=p_id and r.type in ('leave','dayoff','overtime')
  ),'[]'::jsonb));
end $$;
revoke all on function public.otp_request_days_for_agent(text,text) from public,authenticated;
grant execute on function public.otp_request_days_for_agent(text,text) to anon;
notify pgrst, 'reload schema';
commit;
