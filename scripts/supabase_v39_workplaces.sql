-- Места работы в закрытых личных и общих графиках.
begin;
CREATE OR REPLACE FUNCTION public.otp_schedule_effective(p_schedule jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  result jsonb := p_schedule;
  employees jsonb; people jsonb; person_shifts jsonb;
  line_names_cache jsonb := '{}'::jsonb;
  pub record; person record; day record; assignment record; line record; req record;
  fio text; month_key text; day_key text; symbol text; label text;
  info jsonb; names jsonb; lines jsonb; places jsonb;
begin
  if result is null or jsonb_typeof(result) <> 'object' then return result; end if;
  select payload->'employees' into employees from public.otp_profiles where slug = '__data';
  -- Сопоставление людей выполняется один раз, а не для каждой смены и линии.
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',e->>'id','slug',e->>'slug','staff',st.slug,'page',st.page_hash,
    'fio',coalesce(pp.payload#>>'{schedule,fio}',e->>'fullName'))),'[]'::jsonb)
    into people
    from jsonb_array_elements(coalesce(employees,'[]'::jsonb)) e
    left join public.otp_staff st on st.slug=e->>'id' or st.slug=e->>'slug'
    left join public.otp_profiles pp on pp.slug=coalesce(st.page_hash,e->>'slug',e->>'id');
  result := jsonb_set(result, '{months}', coalesce(result->'months', '{}'::jsonb));
  for pub in select * from public.otp_schedule_published loop
    month_key := pub.month;
    result := jsonb_set(result, array['months',month_key],
      coalesce(result#>array['months',month_key], '{"shifts":{},"lines":{}}'::jsonb));
    result := jsonb_set(result, array['months',month_key,'shifts'],
      coalesce(result#>array['months',month_key,'shifts'], '{}'::jsonb));
    for person in select key, value from jsonb_each(pub.cell) where left(key,2) <> '__' loop
      select e->>'fio' into fio from jsonb_array_elements(people) e
      where person.key in (e->>'id',e->>'slug',e->>'staff',e->>'page') limit 1;
      if fio is null then continue; end if;
      -- Пустая ячейка опубликованного графика очищает старое значение.
      person_shifts := '{}'::jsonb;
      for day in select key,value from jsonb_each_text(person.value) where key ~ '^\d{1,2}$' loop
        symbol := day.value;
        if coalesce(symbol,'') = '' then continue; end if;
        info := coalesce(result#>array['legend',symbol], jsonb_build_object('kind','workoff','title',symbol));
        if month_key = '2027-01' and day.key = '7' and symbol in ('1!','2!') then
          info := case symbol
            when '1!' then '{"kind":"weekend","title":"1 выходная смена","time":"05:00–11:00","breaks":["07:30–07:45","09:30–09:45"],"lunch":null}'::jsonb
            else '{"kind":"weekend","title":"2 выходная смена","time":"10:00–16:00","breaks":["11:30–11:45","13:30–13:45"],"lunch":null}'::jsonb
          end;
        end if;
        if right(month_key,3) = '-12' and day.key = '31' and symbol in ('I','II','III') then
          info := info || case symbol
            when 'I' then '{"time":"05:00–10:00","breaks":["07:00–07:15","08:30–08:45"],"lunch":null}'::jsonb
            when 'II' then '{"time":"08:00–13:00","breaks":["09:30–09:45","10:45–11:00"],"lunch":null}'::jsonb
            else '{"time":"10:00–15:00","breaks":["11:30–11:45","12:30–12:45"],"lunch":null}'::jsonb end;
        end if;
        person_shifts := jsonb_set(person_shifts,array[day.key],info || jsonb_build_object('sym',symbol));
      end loop;
      -- Большой график обновляется один раз на сотрудника, а не на каждый день.
      result := jsonb_set(result,array['months',month_key,'shifts',fio],person_shifts);
    end loop;
    if pub.cell ? '__assignments' then
      lines := '{}'::jsonb;
      for assignment in select key,value from jsonb_each(pub.cell->'__assignments') where key ~ '^\d{1,2}$' loop
        label := lpad(assignment.key,2,'0') || '.' || right(month_key,2);
        for line in select key,value from jsonb_each(assignment.value) loop
          if month_key >= '2026-12' and line.key not in ('SV','OLD','ALL','ЦО-С','ЦО-А','С10','КС','UPR','RUK','TN') then continue; end if;
          -- Одинаковый состав линии не перечитывается для каждого дня.
          names := line_names_cache->(line.value::text);
          if names is null then
            select coalesce(jsonb_agg(coalesce(pp.payload#>>'{schedule,fio}',e->>'fullName')),'[]'::jsonb) into names
            from jsonb_array_elements(coalesce(employees,'[]'::jsonb)) e
            left join public.otp_staff st on st.slug=e->>'id' or st.slug=e->>'slug'
            left join public.otp_profiles pp on pp.slug=coalesce(st.page_hash,e->>'slug',e->>'id')
            where line.value ? (e->>'id') or line.value ? (e->>'slug');
            line_names_cache := jsonb_set(line_names_cache,array[line.value::text],names);
          end if;
          if line.key = 'SV' and line.value ? '__role_ai' then names := names || '["AI"]'::jsonb; end if;
          info := coalesce(lines->line.key, jsonb_build_object('title',
            coalesce(result#>>array['months',month_key,'lines',line.key,'title'],line.key),'labels','[]'::jsonb,'weeks','[]'::jsonb));
          info := info || jsonb_build_object('labels',(info->'labels') || jsonb_build_array(label || '-' || label),
            'weeks',(info->'weeks') || jsonb_build_array(names));
          lines := jsonb_set(lines,array[line.key],info);
        end loop;
      end loop;
      result := jsonb_set(result,array['months',month_key,'lines'],lines);
    end if;
    if jsonb_typeof(pub.cell->'__workplaces') = 'object' then
      select coalesce(jsonb_object_agg(d.key, (
        select jsonb_object_agg(site.code, coalesce((
          select jsonb_agg(p->>'fio' order by selection.ord)
          from jsonb_array_elements_text(case
            when jsonb_typeof(site.members) = 'array' then site.members
            else '[]'::jsonb end) with ordinality selection(id, ord)
          join jsonb_array_elements(people) p on selection.id in (p->>'id',p->>'slug',p->>'staff',p->>'page')
          where p->>'fio' is not null
        ), '[]'::jsonb))
        from (values
          ('north', d.value->'north'),
          ('arkhangelsk', pub.cell#>array['__assignments',d.key,'ЦО-А'])
        ) site(code,members)
      )), '{}'::jsonb) into places
      from jsonb_each(pub.cell->'__workplaces') d where d.key ~ '^[0-9]{1,2}$';
      result := jsonb_set(result, array['months',month_key,'workplaces'], places);
    else
      result := result #- array['months',month_key,'workplaces'];
    end if;
  end loop;
  -- Сначала рабочие даты компенсации; затем выходные. Выходной имеет приоритет.
  for req in
    select r.*, e->>'fio' as fio from public.otp_requests r
    cross join jsonb_array_elements(people) e
    where r.type='dayoff' and r.status='approved'
      and r."empSlug" in (e->>'id',e->>'slug',e->>'staff',e->>'page')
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
    select r.*, e->>'fio' as fio from public.otp_requests r
    cross join jsonb_array_elements(people) e
    where r.type='dayoff' and r.status='approved'
      and r."empSlug" in (e->>'id',e->>'slug',e->>'staff',e->>'page')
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
end $function$;
commit;
