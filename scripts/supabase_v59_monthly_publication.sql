-- Дополняем только ответ get. Сохраняем проверку руководителя и права функции.
do $migration$
declare
  body text := pg_get_functiondef('public.otp_monthly_admin(uuid,text,text,integer,jsonb)'::regprocedure);
  needle text := $old$'job',j,'seenIssues',seen$old$;
begin
  if position('lastPublished' in body)>0 then return; end if;
  if position(needle in body)=0 then raise exception 'Не найден ответ otp_monthly_admin get'; end if;
  execute replace(body, needle, $new$'job',j,'seenIssues',seen,
      'lastPublished',(select jsonb_build_object('draft_version',pub.draft_version,'updated_at',pub.updated_at)
        from public.otp_monthly_revisions pub
        where pub.id=m.published_id and pub.month=p_month and pub.status='published')$new$);
end
$migration$;
