-- Только чтение опубликованной редакции. Проверка сессии выполняется до этой ветки.
do $migration$
declare
  body text := pg_get_functiondef('public.otp_monthly_admin(uuid,text,text,integer,jsonb)'::regprocedure);
  needle text := $old$if p_action='get' then$old$;
begin
  if position('p_action=''one_c''' in body)>0 then return; end if;
  if position('lastPublished' in body)=0 or position('st.is_admin' in body)=0
     or position(needle in body)<=position('st.is_admin' in body) then
    raise exception 'Ожидается otp_monthly_admin v59';
  end if;
  execute replace(body, needle, $new$if p_action='one_c' then
    select * into r from public.otp_monthly_revisions
      where id=m.published_id and month=p_month and status='published';
    if not found then return jsonb_build_object('ok',false,'error','unpublished'); end if;
    return jsonb_build_object('ok',true,'version',r.draft_version,'month',p_month,
      'rulesVersion',r.snapshot->'rulesVersion','shiftRate',r.snapshot->'shiftRate','sla',r.snapshot->'sla',
      'people',(select jsonb_agg((
          select jsonb_object_agg(k,v) from jsonb_each(person) pair(k,v)
          where k in ('id','name','scheduleName','mode','percent','quality','learnability','initiative',
            'engagement','discipline','weekend_count','weekend_night_count','night_count','day_count',
            'day_rate','weekend_override','night_override','day_override','kpi_override','sla_override',
            'kpi_reason','weekend_reason','night_reason','day_reason','sla_reason'))
          || jsonb_build_object('beforeAdaptation',jsonb_typeof(person->'beforeAdaptation')='object')
          order by n) from jsonb_array_elements(r.snapshot->'people') with ordinality t(person,n)),
      'items',coalesce((select jsonb_agg(jsonb_build_object('kind',item->'kind','amount',item->'amount',
        'employee',item->'employee','text',item->'text','textEdited',item->'textEdited') order by n)
        from jsonb_array_elements(r.snapshot->'items') with ordinality t(item,n)
        where item->>'included' is distinct from 'false'),'[]'::jsonb));
  end if;
  if p_action='get' then$new$);
end
$migration$;
