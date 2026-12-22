begin;
-- v51. Права и наложенные отгулы проверяются тем же RPC, что и на личной странице.
create or replace function public.otp_profile_get_start(p_token uuid,p_slug text)
returns jsonb language plpgsql security invoker set search_path = ''
as $$
declare
  res jsonb;
  data jsonb;
  sched jsonb;
  months jsonb;
  today date := (now() at time zone 'Europe/Moscow')::date;
begin
  if p_slug is null or p_slug like '\_\_%' then
    return jsonb_build_object('ok',false,'error','forbidden');
  end if;
  res := public.otp_profile_get(p_token,p_slug);
  if res->>'ok' is distinct from 'true' then return res; end if;
  data := res->'payload';
  sched := data->'schedule';
  if jsonb_typeof(sched->'months') is distinct from 'object' then
    return jsonb_build_object('ok',false,'error','no_schedule');
  end if;
  select coalesce(jsonb_object_agg(key,value),'{}'::jsonb) into months
    from jsonb_each(sched->'months')
    where key in (to_char(today,'YYYY-MM'),to_char(today-7,'YYYY-MM'));
  data := jsonb_set(data,'{schedule,months}',months);
  return jsonb_build_object('ok',true,'payload',data);
end $$;
revoke all on function public.otp_profile_get_start(uuid,text) from public;
grant execute on function public.otp_profile_get_start(uuid,text) to anon,authenticated,service_role;

-- Только фиксированные коды. Не принимать текст ошибки, URL и данные страницы.
create or replace function public.otp_start_issue(p_token uuid,p_stage text)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare actor text;
begin
  if p_stage is null or p_stage not in ('profile','script','init','schedule','events','send') then return false; end if;
  select s.slug into actor from public.otp_sessions s join public.otp_staff t on t.slug=s.slug
    where s.token=p_token and s.expires>now() and t.active;
  if actor is null then return false; end if;
  raise log 'otp_start_issue actor=% stage=%',actor,p_stage;
  return true;
end $$;
revoke all on function public.otp_start_issue(uuid,text) from public;
grant execute on function public.otp_start_issue(uuid,text) to anon,authenticated;
notify pgrst,'reload schema';
commit;
