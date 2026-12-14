create or replace function public.assign_staff_today()
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  current_time_msk timestamp := now() at time zone 'Europe/Moscow';
  day_msk date := current_time_msk::date;
  month_key text := to_char(day_msk, 'YYYY-MM');
  day_key text := extract(day from day_msk)::integer::text;
  midnight timestamptz := day_msk::timestamp at time zone 'Europe/Moscow';
  data_payload jsonb;
  profile_updated timestamptz;
  publication_updated timestamptz;
  assignments jsonb;
  effective jsonb;
  result jsonb;
begin
  if not exists (select from public.otp_staff) then
    return '[]'::jsonb;
  end if;

  select p.payload, p.updated_at into data_payload, profile_updated
    from public.otp_profiles p where p.slug = '__data';
  select p.updated_at, p.cell #> array['__assignments', day_key]
    into publication_updated, assignments
    from public.otp_schedule_published p where p.month = month_key;
  if not found or jsonb_typeof(data_payload->'schedule') is distinct from 'object' then
    raise exception 'current schedule unavailable';
  end if;
  effective := public.otp_schedule_effective(data_payload->'schedule');

  with directory as (
    select st.slug, st.page_hash, st.fio, nullif(btrim(st.login), '') as login,
           coalesce(st.active, true) as active, st.created,
           effective #> array['months', month_key, 'shifts',
             coalesce(pp.payload#>>'{schedule,fio}', person.full_name, st.fio), day_key] as shift
    from public.otp_staff st
    left join public.otp_profiles pp on pp.slug = coalesce(st.page_hash, st.slug)
    left join lateral (
      select e->>'fullName' as full_name
      from jsonb_array_elements(coalesce(data_payload->'employees', '[]'::jsonb)) e
      where st.slug in (e->>'id', e->>'slug') or st.page_hash = e->>'slug'
      limit 1
    ) person on true
  ), daily as (
    select d.*, marks.started, marks.stopped, marks.event_type, marks.event_slot,
           marks.event_at, marks.event_updated, dayoff.updated_at as dayoff_updated,
           coalesce(d.shift->>'sym' <> '' and d.shift->>'sym' not in ('В','О','Б','X','Х','НВ')
             and coalesce(d.shift->>'kind', '') not in ('off','vacation','sick','dayoff'), false) as on_shift,
           case when d.login ~ '^[^@\s]+@[^@\s]+$' then split_part(d.login, '@', 1) end as jira_login,
           regexp_match(d.shift->>'time', '^\s*((?:[01][0-9]|2[0-3]):[0-5][0-9])\s*[-–—]\s*((?:[01][0-9]|2[0-3]):[0-5][0-9])\s*$') as hours
    from directory d
    left join lateral (
      select min(e.at) filter (where e.type = 'shift_start') as started,
             max(e.at) filter (where e.type = 'shift_stop') as stopped,
             (array_agg(e.type order by e.at desc,e.id desc))[1] as event_type,
             (array_agg(e.slot order by e.at desc,e.id desc))[1] as event_slot,
             max(e.at) as event_at, max(e.created) as event_updated
      from public.otp_time_events e
      where e.day = day_msk::text and e."empSlug" in (d.slug, d.page_hash)
        and e.at <= now()
    ) marks on true
    left join lateral (
      select max(greatest(r.created, r.decided)) as updated_at
      from public.otp_requests r where r.type = 'dayoff' and r.status = 'approved'
        and day_msk::text in (r.date, r.date2) and r."empSlug" in (d.slug, d.page_hash)
    ) dayoff on true
  ), snapshot as (
    select daily.*,
           case when on_shift then (day_msk + hours[1]::time) at time zone 'Europe/Moscow' end as planned_start,
           case when on_shift then
             (day_msk + case when hours[2]::time < hours[1]::time then 1 else 0 end + hours[2]::time)
               at time zone 'Europe/Moscow' end as planned_end,
           case
             when not on_shift then 'off'
             when started is null or stopped is not null then 'done'
             when event_type in ('shift_start', 'break_end', 'absence_end') then 'work'
             when event_type = 'break_start' and event_slot in ('lunch','tech1','tech2') then event_slot
             when event_type = 'absence_start' then 'absence'
             else 'done'
           end as current_status
    from daily
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'role_codes', roles.codes, 'short_name', nullif(array_to_string(roles.codes, ', '), ''),
    'employee_id', slug, 'fio', fio, 'messenger_login', login, 'jira_login', jira_login,
    'active', active, 'is_senior', null::boolean, 'on_shift_today', on_shift,
    'shift_planned_start', planned_start, 'shift_planned_end', planned_end,
    'shift_started_at', started, 'shift_ended_at', stopped, 'status', current_status,
    'status_since', case when not on_shift or started is null then midnight
      when stopped is not null then stopped else coalesce(event_at, midnight) end,
    'status_until', case current_status when 'lunch' then event_at + interval '60 minutes'
      when 'tech1' then event_at + interval '15 minutes' when 'tech2' then event_at + interval '15 minutes' end,
    'can_assign', active and current_status = 'work' and jira_login is not null
      and (planned_end is null or now() < planned_end),
    'updated_at', coalesce(greatest(created, profile_updated, publication_updated,
      dayoff_updated, event_at, event_updated), midnight)
  ) order by fio, slug), '[]'::jsonb) into result
  from snapshot
  cross join lateral (
    select array(
      select code
      from unnest(array['SV','OLD','ALL','ЦО-С','ЦО-А','С10','КС','UPR','RUK','TN'])
        with ordinality as catalog(code, position_no)
      where snapshot.on_shift
        and ((assignments -> code) ? snapshot.slug or (assignments -> code) ? snapshot.page_hash)
      order by position_no
    ) as codes
  ) roles;

  return result;
end;
$$;

revoke all on function public.assign_staff_today() from public, anon, authenticated;
grant execute on function public.assign_staff_today() to service_role;
