-- Рабочие места доступны из закрытого профиля и агенту Confluence.
begin;
CREATE OR REPLACE FUNCTION public.otp_schedule_public(p_month text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_row record;
begin
  select p.month,p.cell,p.updated_at,coalesce((select (l.payload->>'version')::integer
      from public.otp_schedule_log l where l.month=p.month and l.action='published'
        and l.at<=p.updated_at order by l.at desc,l.id desc limit 1),1) as version
    into v_row from public.otp_schedule_published p where p.month=p_month;
  if v_row.month is null then return jsonb_build_object('ok',true,'schedule',null); end if;
  return jsonb_build_object('ok',true,'schedule',jsonb_set(to_jsonb(v_row),'{cell}',v_row.cell - '__workplaces'));
end $function$;

CREATE OR REPLACE FUNCTION public.otp_schedule_for_agent(p_month text, p_secret text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_row record;
begin
  if p_secret is null or not exists (
    select 1 from public.otp_settings where key = 'agent_secret' and value = p_secret
  ) then return jsonb_build_object('ok',false,'error','forbidden'); end if;
  select p.month,p.cell,p.updated_at,coalesce((select (l.payload->>'version')::integer
      from public.otp_schedule_log l where l.month=p.month and l.action='published'
        and l.at<=p.updated_at order by l.at desc,l.id desc limit 1),1) as version
    into v_row from public.otp_schedule_published p where p.month=p_month;
  if v_row.month is null then return jsonb_build_object('ok',true,'schedule',null); end if;
  return jsonb_build_object('ok',true,'schedule',to_jsonb(v_row));
end $function$;
revoke all on function public.otp_schedule_for_agent(text,text) from public;
grant execute on function public.otp_schedule_for_agent(text,text) to anon;
commit;
