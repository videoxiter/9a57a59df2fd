-- Служебные сведения об источнике события. Доступ только через api руководителя.
begin;
create table if not exists public.otp_event_sources (
  event_id text primary key references public.otp_time_events(id) on delete cascade,
  source jsonb not null
);
alter table public.otp_event_sources enable row level security;
revoke all on public.otp_event_sources from public, anon, authenticated;
grant all on public.otp_event_sources to service_role;

create or replace function public.otp_events_insert_with_sources(p_rows jsonb, p_sources jsonb)
returns setof public.otp_time_events
language sql
set search_path = public
as $$
  with inserted as (
    insert into public.otp_time_events (id, "empSlug", "empName", day, type, slot, at, reason, created)
    select e.id, e."empSlug", e."empName", e.day, e.type, e.slot, e.at, e.reason, coalesce(e.created, now())
    from jsonb_populate_recordset(null::public.otp_time_events, p_rows) e
    returning *
  ), saved_sources as (
    insert into public.otp_event_sources (event_id, source)
    select id, p_sources -> id from inserted where p_sources ? id
    returning event_id
  )
  select * from inserted;
$$;
revoke all on function public.otp_events_insert_with_sources(jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.otp_events_insert_with_sources(jsonb, jsonb) to service_role;

create or replace function public.otp_event_sources_get(p_ids text[])
returns setof public.otp_event_sources
language sql
set search_path = public
as $$
  select * from public.otp_event_sources where event_id = any(p_ids);
$$;
revoke all on function public.otp_event_sources_get(text[]) from public, anon, authenticated;
grant execute on function public.otp_event_sources_get(text[]) to service_role;
commit;
