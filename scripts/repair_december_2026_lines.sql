-- Разовая правка опубликованного декабря: только восемь назначений линий.
-- Сначала выполнить с ROLLBACK вместо COMMIT. При несовпадении снимка не применять.
BEGIN;
DO $repair$
DECLARE
  old_cell jsonb;
  fixed jsonb;
  draft public.otp_schedule%rowtype;
  day integer;
  line text;
  path text[];
  kind text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('otp_schedule_publish:2026-12'));
  SELECT * INTO STRICT draft FROM public.otp_schedule WHERE month='2026-12' FOR UPDATE;
  SELECT cell INTO STRICT old_cell FROM public.otp_schedule_published WHERE month='2026-12' FOR UPDATE;
  IF draft.version<>11 OR draft.status<>'published' OR draft.cell<>old_cell
     OR md5(old_cell::text)<>'53e9615116c81e387db9e7f57e0a1d7f' THEN
    RAISE EXCEPTION 'График изменён после сверки; требуется повторная проверка';
  END IF;
  fixed:=old_cell;
  FOREACH day IN ARRAY ARRAY[7,8,9,10,11,28,29,30] LOOP
    line:=CASE WHEN day<12 THEN 'L2.1' ELSE 'L2.3' END;
    path:=ARRAY['__assignments',day::text,line];
    IF old_cell#>>ARRAY['eliseev',day::text]<>'2'
       OR (old_cell#>ARRAY['__assignments',day::text,'L1.1']) ? 'eliseev'
       OR (old_cell#>path) IS DISTINCT FROM
          (CASE WHEN day<12 THEN '["pestovsky"]'::jsonb ELSE '[]'::jsonb END) THEN
      RAISE EXCEPTION 'Неожиданная смена или состав линии за % декабря',day;
    END IF;
    fixed:=jsonb_set(fixed,path,(old_cell#>path)||'["eliseev"]'::jsonb);
  END LOOP;
  -- Защита от перезаписи исправлений старой открытой вкладкой редактора.
  fixed:=jsonb_set(fixed,'{__exchange_revision}','"line-repair-20261201"'::jsonb);
  IF (fixed-ARRAY['__assignments','__exchange_revision'])
      IS DISTINCT FROM (old_cell-ARRAY['__assignments','__exchange_revision']) THEN
    RAISE EXCEPTION 'Попытка изменить смены или другие настройки';
  END IF;
  UPDATE public.otp_schedule SET cell=fixed,version=12,updated_at=now(),
    updated_by='admin' WHERE month='2026-12';
  UPDATE public.otp_schedule_published SET cell=fixed,updated_at=now() WHERE month='2026-12';
  INSERT INTO public.otp_schedule_log(month,by_who,action,payload)
    VALUES('2026-12','admin','published',jsonb_build_object('version',12,
      'note','Исправление полноты линий: Елисеев L2.1 07–11.12, L2.3 28–30.12; смены сохранены',
      'repair','line-repair-20261201'));
  FOREACH kind IN ARRAY ARRAY['publish_schedule','publish_confluence_schedule','export_schedule_xlsx'] LOOP
    INSERT INTO public.otp_tasks(id,kind,payload,requested_by)
      VALUES('task-line-repair-20261201-'||kind,kind,
        jsonb_build_object('month','2026-12','version',12,'update_summary','auto',
                          'repair','line-repair-20261201'),'Руководитель');
  END LOOP;
  IF (public.otp_schedule_public('2026-12')#>>'{schedule,version}')::integer<>12 THEN
    RAISE EXCEPTION 'Новая версия не подтверждена';
  END IF;
END $repair$;
SELECT version,status,cell#>'{__assignments,7,L2.1}' AS l21_dec7,
 cell#>'{__assignments,28,L2.3}' AS l23_dec28 FROM public.otp_schedule WHERE month='2026-12';
COMMIT;
