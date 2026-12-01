-- v35: единая выплата за выходные смены; прежние снимки редакции 1 сохраняются.
begin;
create or replace function public.otp_monthly_validate(p_data jsonb) returns boolean
language plpgsql set search_path = public, pg_temp as $$
declare p jsonb; x jsonb; k text; v numeric; ids text[]:='{}'; seen jsonb;
begin
  if p_data->>'rulesVersion' is not null and p_data->>'rulesVersion' not in ('1','2') then return false; end if;
  if jsonb_typeof(p_data->'people') is distinct from 'array'
     or jsonb_array_length(p_data->'people') not between 1 and 100
     or jsonb_typeof(p_data->'items') is distinct from 'array'
     or jsonb_array_length(p_data->'items') > 5000 then return false; end if;
  if (p_data->>'sla') is null or (p_data->>'sla')::numeric not between 0 and 100
     or (p_data->>'shiftRate') is null or (p_data->>'shiftRate')::numeric not between 0 and 1000000
     or (p_data->>'divisor') is null or (p_data->>'divisor')::numeric <= 0
     or (p_data->>'divisor')::numeric > 1 then return false; end if;
  if (p_data->>'divisor')::numeric<>round((p_data->>'divisor')::numeric,4)
     or (p_data->>'shiftRate')::numeric<>round((p_data->>'shiftRate')::numeric,2) then return false; end if;
  if p_data->>'memoDate' is null or (p_data->>'memoDate') !~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}$' then return false; end if;
  perform (p_data->>'memoDate')::date;
  for p in select value from jsonb_array_elements(p_data->'people') loop
    if coalesce(p->>'id','') !~ '^[a-zA-Z0-9_-]{1,80}$' or p->>'id'=any(ids)
       or length(coalesce(p->>'name','')) not between 2 and 200
       or coalesce(p->>'mode','') not in ('auto','manual','none') then return false; end if;
    ids:=array_append(ids,p->>'id');
    if p->>'stars_ot' is not null then
      v:=(p->>'stars_ot')::numeric;
      if v<>trunc(v) or abs(v)>1000000000 or (v<>0 and length(trim(coalesce(p->>'stars_reason','')))=0) then return false; end if;
    end if;
    if p->>'mode'='auto' then
      foreach k in array array['quality','learnability','initiative','engagement','discipline'] loop
        if (p->>k) is null then return false; end if;
        v:=(p->>k)::numeric;
        if v<0 or v>10 or v<>trunc(v) then return false; end if;
      end loop;
    elsif p->>'mode'='manual' then
      if (p->>'percent') is null or (p->>'percent')::numeric not between 0 and 1000
         or (p->>'percent')::numeric<>trunc((p->>'percent')::numeric) then return false; end if;
    end if;
    if p_data->>'rulesVersion'='2' and p->>'weekend_count' is null then return false; end if;
    foreach k in array (case when p_data->>'rulesVersion'='2' then array['weekend_count'] else array['night_count','day_count'] end) loop
      v:=coalesce((p->>k)::numeric,0);
      if v<0 or v>62 or v<>trunc(v) then return false; end if;
    end loop;
    if p_data->>'rulesVersion'='2' then
      v:=coalesce((p->>'weekend_night_count')::numeric,0);
      if v<0 or v>(p->>'weekend_count')::numeric or v<>trunc(v) then return false; end if;
    end if;
    foreach k in array array['night_override','day_override','weekend_override','kpi_override','sla_override','day_rate'] loop
      if p->>k is not null then
        v:=(p->>k)::numeric;
        if abs(v)>1000000 or v<>round(v,2) or (k='day_rate' and v<0) then return false; end if;
      end if;
    end loop;
  end loop;
  seen:=public.otp_monthly_seen(p_data->>'month');
  for x in select value from jsonb_array_elements(p_data->'items') loop
    if x->>'included'='false' then continue; end if;
    if not coalesce(x->>'employee','')=any(ids) or (x->>'amount') is null
       or coalesce(x->>'kind','') not in ('sale','tania','extra') then return false; end if;
    v:=(x->>'amount')::numeric;
    if abs(v)>1000000 or v<>round(v,2) then return false; end if;
    if x->>'kind' in ('sale','tania') and coalesce(x->>'key','') !~ '^[A-Z][A-Z0-9_]*-[0-9]+$' then return false; end if;
    if x->>'kind'='tania' and ((x->>'minutes') is null or (x->>'minutes')::numeric not between 0 and 1000000
       or (x->>'minutes')::numeric<>trunc((x->>'minutes')::numeric)) then return false; end if;
    if x->>'key' is not null and coalesce(x->>'allowRepeat','false')<>'true' and seen ? (x->>'key') then return false; end if;
  end loop;
  if exists(select 1 from jsonb_array_elements(p_data->'items') item where item->>'included' is distinct from 'false'
    and item->>'key' is not null group by item->>'key',item->>'kind' having count(*)>1) then return false; end if;
  return true;
exception when invalid_text_representation or numeric_value_out_of_range or datetime_field_overflow then return false;
end $$;
revoke all on function public.otp_monthly_validate(jsonb) from public;

notify pgrst, 'reload schema';
commit;
