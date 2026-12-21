begin;
-- v49. Только чтение для локального агента. Секрет передаётся в теле POST.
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
        r.own_shift,r.target_shift,r.status,r.reason,r.created_at,r.updated_at,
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
notify pgrst, 'reload schema';
commit;
