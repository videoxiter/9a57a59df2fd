-- v32: актуальный график без ожидания агента и подтверждённые отгулы.
-- Базовый payload не изменяется: отмена заявки восстанавливает исходный день.
begin;
create table if not exists public.otp_schedule_published (
  month text primary key, cell jsonb not null, updated_at timestamptz not null
);
alter table public.otp_schedule_published enable row level security;
revoke all on public.otp_schedule_published from anon, authenticated;
insert into public.otp_schedule_published
select month, cell, coalesce(updated_at, now()) from public.otp_schedule where status = 'published'
on conflict (month) do nothing;

create or replace function public.otp_schedule_keep_published()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'published' then
    insert into public.otp_schedule_published values (new.month, new.cell, coalesce(new.updated_at, now()))
    on conflict (month) do update set cell = excluded.cell, updated_at = excluded.updated_at;
  end if;
  return new;
end $$;
revoke all on function public.otp_schedule_keep_published() from public, anon, authenticated;
drop trigger if exists otp_schedule_keep_published on public.otp_schedule;
create trigger otp_schedule_keep_published after insert or update on public.otp_schedule
for each row execute function public.otp_schedule_keep_published();

create or replace function public.otp_schedule_effective(p_schedule jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  result jsonb := p_schedule;
  employees jsonb;
  pub record; person record; day record; assignment record; line record; req record;
  fio text; month_key text; day_key text; symbol text; label text;
  info jsonb; names jsonb; lines jsonb;
begin
  if result is null or jsonb_typeof(result) <> 'object' then return result; end if;
  select payload->'employees' into employees from public.otp_profiles where slug = '__data';
  result := jsonb_set(result, '{months}', coalesce(result->'months', '{}'::jsonb));
  for pub in select * from public.otp_schedule_published loop
    month_key := pub.month;
    result := jsonb_set(result, array['months',month_key],
      coalesce(result#>array['months',month_key], '{"shifts":{},"lines":{}}'::jsonb));
    result := jsonb_set(result, array['months',month_key,'shifts'],
      coalesce(result#>array['months',month_key,'shifts'], '{}'::jsonb));
    for person in select key, value from jsonb_each(pub.cell) where left(key,2) <> '__' loop
      select coalesce(pp.payload#>>'{schedule,fio}',e->>'fullName') into fio from jsonb_array_elements(coalesce(employees,'[]'::jsonb)) e
      left join public.otp_staff st on st.slug = e->>'id' or st.slug = e->>'slug'
      left join public.otp_profiles pp on pp.slug=coalesce(st.page_hash,e->>'slug',e->>'id')
      where person.key in (e->>'id',e->>'slug',st.slug,st.page_hash) limit 1;
      if fio is null then continue; end if;
      -- Пустая ячейка опубликованного графика очищает старое значение.
      result := jsonb_set(result, array['months',month_key,'shifts',fio], '{}'::jsonb);
      for day in select key,value from jsonb_each_text(person.value) where key ~ '^\d{1,2}$' loop
        symbol := day.value;
        if coalesce(symbol,'') = '' then continue; end if;
        info := coalesce(result#>array['legend',symbol], jsonb_build_object('kind','workoff','title',symbol));
        if right(month_key,3) = '-12' and day.key = '31' and symbol in ('I','II','III') then
          info := info || case symbol
            when 'I' then '{"time":"05:00–10:00","breaks":["07:00–07:15","08:30–08:45"],"lunch":null}'::jsonb
            when 'II' then '{"time":"08:00–13:00","breaks":["09:30–09:45","10:45–11:00"],"lunch":null}'::jsonb
            else '{"time":"10:00–15:00","breaks":["11:30–11:45","12:30–12:45"],"lunch":null}'::jsonb end;
        end if;
        result := jsonb_set(result,array['months',month_key,'shifts',fio,day.key],info || jsonb_build_object('sym',symbol));
      end loop;
    end loop;
    if pub.cell ? '__assignments' then
      lines := '{}'::jsonb;
      for assignment in select key,value from jsonb_each(pub.cell->'__assignments') where key ~ '^\d{1,2}$' loop
        label := lpad(assignment.key,2,'0') || '.' || right(month_key,2);
        for line in select key,value from jsonb_each(assignment.value) loop
          select coalesce(jsonb_agg(coalesce(pp.payload#>>'{schedule,fio}',e->>'fullName')),'[]'::jsonb) into names
          from jsonb_array_elements(coalesce(employees,'[]'::jsonb)) e
          left join public.otp_staff st on st.slug=e->>'id' or st.slug=e->>'slug'
          left join public.otp_profiles pp on pp.slug=coalesce(st.page_hash,e->>'slug',e->>'id')
          where line.value ? (e->>'id') or line.value ? (e->>'slug');
          info := coalesce(lines->line.key, jsonb_build_object('title',
            coalesce(result#>>array['months',month_key,'lines',line.key,'title'],line.key),'labels','[]'::jsonb,'weeks','[]'::jsonb));
          info := info || jsonb_build_object('labels',(info->'labels') || jsonb_build_array(label || '-' || label),
            'weeks',(info->'weeks') || jsonb_build_array(names));
          lines := jsonb_set(lines,array[line.key],info);
        end loop;
      end loop;
      result := jsonb_set(result,array['months',month_key,'lines'],lines);
    end if;
  end loop;
  -- Сначала рабочие даты компенсации; затем выходные. Выходной имеет приоритет.
  for req in
    select r.*, coalesce(pp.payload#>>'{schedule,fio}',e->>'fullName') as fio from public.otp_requests r
    cross join jsonb_array_elements(coalesce(employees,'[]'::jsonb)) e
    left join public.otp_staff st on st.slug=e->>'id' or st.slug=e->>'slug'
    left join public.otp_profiles pp on pp.slug=coalesce(st.page_hash,e->>'slug',e->>'id')
    where r.type='dayoff' and r.status='approved'
      and r."empSlug" in (e->>'id',e->>'slug',st.slug,st.page_hash)
  loop
    if coalesce(req.date2,'') !~ '^\d{4}-\d{2}-\d{2}$' then continue; end if;
    month_key := left(req.date2,7); day_key := (right(req.date2,2)::int)::text;
    if not (result->'months' ? month_key) then
      result := jsonb_set(result,array['months',month_key],'{"shifts":{},"lines":{}}'::jsonb);
    end if;
    info := result#>array['months',month_key,'shifts',req.fio,day_key];
    if info is null or info->>'kind' in ('off','dayoff') then
      if result#>array['months',month_key,'shifts',req.fio] is null then
        result := jsonb_set(result,array['months',month_key,'shifts',req.fio],'{}'::jsonb);
      end if;
      result := jsonb_set(result,array['months',month_key,'shifts',req.fio,day_key],
        '{"sym":"Я","kind":"workoff","title":"Рабочий день за отгул","time":null,"breaks":[],"lunch":null}'::jsonb);
    end if;
  end loop;
  for req in
    select r.*, coalesce(pp.payload#>>'{schedule,fio}',e->>'fullName') as fio from public.otp_requests r
    cross join jsonb_array_elements(coalesce(employees,'[]'::jsonb)) e
    left join public.otp_staff st on st.slug=e->>'id' or st.slug=e->>'slug'
    left join public.otp_profiles pp on pp.slug=coalesce(st.page_hash,e->>'slug',e->>'id')
    where r.type='dayoff' and r.status='approved'
      and r."empSlug" in (e->>'id',e->>'slug',st.slug,st.page_hash)
  loop
    if coalesce(req.date,'') !~ '^\d{4}-\d{2}-\d{2}$' then continue; end if;
    month_key := left(req.date,7); day_key := (right(req.date,2)::int)::text;
    if not (result->'months' ? month_key) then
      result := jsonb_set(result,array['months',month_key],'{"shifts":{},"lines":{}}'::jsonb);
    end if;
    if result#>array['months',month_key,'shifts',req.fio] is null then
      result := jsonb_set(result,array['months',month_key,'shifts',req.fio],'{}'::jsonb);
    end if;
    result := jsonb_set(result,array['months',month_key,'shifts',req.fio,day_key],
      '{"sym":"В","kind":"off","title":"Выходной (отгул за выходную смену)","approvedDayoff":true,"time":null,"breaks":[],"lunch":null}'::jsonb);
  end loop;
  return result;
end $$;
revoke all on function public.otp_schedule_effective(jsonb) from public, anon, authenticated;
create or replace function public.otp_profile_get(p_token uuid, p_slug text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_slug  text;
  v_hash  text;
  v_admin boolean;
  v_payload jsonb;
begin
  select s.slug, st.page_hash, coalesce(st.is_admin, false)
    into v_slug, v_hash, v_admin
    from public.otp_sessions s
    left join public.otp_staff st on st.slug = s.slug
   where s.token = p_token and s.expires > now();

  if v_slug is null then
    return jsonb_build_object('ok', false, 'error', 'auth');
  end if;

  if p_slug = '__data' then
    if not v_admin then
      return jsonb_build_object('ok', false, 'error', 'forbidden');
    end if;
  elsif not v_admin
        and p_slug is distinct from v_slug
        and p_slug is distinct from v_hash then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;

  -- данные лежат под кодом страницы; на случай старой загрузки — ещё и под slug
  select payload into v_payload from public.otp_profiles where slug = p_slug;
  if v_payload is null then
    select payload into v_payload from public.otp_profiles where slug = coalesce(v_hash, v_slug);
  end if;

  if v_payload is null then
    return jsonb_build_object('ok', false, 'error', 'empty');
  end if;
  if v_payload ? 'schedule' then
    v_payload := jsonb_set(v_payload, '{schedule}', public.otp_schedule_effective(v_payload->'schedule'));
  end if;
  return jsonb_build_object('ok', true, 'payload', v_payload);
end $$;
grant execute on function public.otp_profile_get(uuid, text) to anon;


commit;
