-- v53. Не изменять историю. Сериализация по тому же ключу, что у панели руководителя.
create or replace function public.otp_guard_shift_start()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  target public.otp_time_events%rowtype;
  who text;
  page text;
  notice boolean := tg_table_name = 'otp_time_notices';
begin
  if notice then
    select * into target from public.otp_time_events
    where day = new.day and type = 'shift_start'
      and new.id = new.day || ':disco-event:' || id || ':shift_start';
    -- Старый клиент мог вызвать notify даже после пропущенной вставки.
    if not found then return null; end if;
  else
    target := new;
  end if;
  select s.slug, s.page_hash into who, page from public.otp_staff s
    where target."empSlug" in (s.slug,s.page_hash)
    order by (s.slug=target."empSlug") desc limit 1;
  who := coalesce(who,target."empSlug");
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('otp-status:' || who,0));
  if target.type = 'shift_stop' then return new; end if;

  -- Сопоставляем обе формы идентификатора. Для запоздалой отправки
  -- уже записанное начало может быть позже входящего по времени нажатия.
  if exists (
    select 1 from public.otp_time_events e
    where e.day=target.day and e."empSlug" in (who,page) and e.type='shift_start'
      and (not notice or exists (
        select 1 from public.otp_time_notices n where n.day=e.day and (
          n.id=e.day || ':disco-event:' || e.id || ':shift_start'
          or starts_with(n.id,e.day || ':ev:' || e.id || ':shift_start:')
        )
      ))
      and not exists (
        select 1 from public.otp_time_events stop
        where stop.day=target.day and stop."empSlug" in (who,page) and stop.type='shift_stop'
          and stop.at >= least(e.at,target.at) and stop.at < greatest(e.at,target.at)
      )
  ) then return null; end if;
  return new;
end $$;
revoke all on function public.otp_guard_shift_start() from public, anon, authenticated;
drop trigger if exists otp_status_unique_start on public.otp_time_events;
create trigger otp_status_unique_start before insert on public.otp_time_events
for each row when (new.type in ('shift_start','shift_stop'))
execute function public.otp_guard_shift_start();
drop trigger if exists otp_notice_unique_start on public.otp_time_notices;
create trigger otp_notice_unique_start before insert on public.otp_time_notices
for each row when (new.kind='disco_claim' and right(new.id,12)=':shift_start')
execute function public.otp_guard_shift_start();
