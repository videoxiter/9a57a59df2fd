-- Отдельный RPC для фоновой проверки. Права и наложение отгулов остаются в otp_profile_get.
begin;
create or replace function public.otp_schedule_delta(p_token uuid, p_slug text, p_revision text)
returns jsonb language plpgsql security invoker set search_path = ''
as $$
declare
  result jsonb;
  payload jsonb;
  employee jsonb;
  snapshot jsonb;
  revision text;
begin
  result := public.otp_profile_get(p_token, p_slug);
  if result->>'ok' is distinct from 'true' then
    return jsonb_build_object('ok', false, 'error', coalesce(result->>'error', 'forbidden'));
  end if;
  payload := result->'payload';
  if jsonb_typeof(payload->'schedule') is distinct from 'object' then
    return jsonb_build_object('ok', false, 'error', 'no_schedule');
  end if;
  employee := payload->'employee';
  if p_slug = '__data' and jsonb_typeof(payload->'employees') = 'array' then
    select e into employee from jsonb_array_elements(payload->'employees') e
      where e->>'slug' = 'admin' or e->>'id' = 'admin' limit 1;
  end if;
  snapshot := jsonb_build_object('schedule', payload->'schedule', 'employee',
    case when employee is not null then jsonb_build_object('fullName', employee->>'fullName') end);
  revision := md5(snapshot::text);
  if revision = p_revision then
    return jsonb_build_object('ok', true, 'unchanged', true);
  end if;
  return jsonb_build_object('ok', true, 'revision', revision, 'payload', snapshot);
end;
$$;
revoke all on function public.otp_schedule_delta(uuid,text,text) from public;
grant execute on function public.otp_schedule_delta(uuid,text,text) to anon, authenticated, service_role;
commit;
