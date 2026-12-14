-- Проверка контракта без изменения графика или отправки заявок.
do $$
declare
  staff jsonb := public.assign_staff_today();
begin
  if exists (
    select from jsonb_array_elements(staff) as r
    where not (r ?& array['employee_id','can_assign','on_shift_today','role_codes','short_name'])
       or jsonb_typeof(r->'role_codes') is distinct from 'array'
       or r->>'short_name' is distinct from
          nullif(array_to_string(array(select jsonb_array_elements_text(r->'role_codes')), ', '), '')
       or (r->>'on_shift_today' = 'false' and r->'role_codes' <> '[]'::jsonb)
  ) then raise exception 'Нарушен формат ролей assign_staff_today'; end if;
  if has_function_privilege('anon','public.assign_staff_today()','EXECUTE')
    or has_function_privilege('authenticated','public.assign_staff_today()','EXECUTE')
    or not has_function_privilege('service_role','public.assign_staff_today()','EXECUTE')
    then raise exception 'Изменились права assign_staff_today'; end if;
end;
$$;
