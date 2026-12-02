-- Разовая правка линий третьей смены по опубликованным сменам декабря.
-- Перед применением проверить эту транзакцию с ROLLBACK вместо COMMIT.
BEGIN;
DO $repair$
DECLARE
  original jsonb;
  fixed jsonb;
  draft public.otp_schedule%rowtype;
  day integer;
  kind text;
  path text[];
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('otp_schedule_publish:2026-12'));
  SELECT * INTO STRICT draft FROM public.otp_schedule WHERE month='2026-12' FOR UPDATE;
  SELECT cell INTO STRICT original FROM public.otp_schedule_published WHERE month='2026-12' FOR UPDATE;
  IF draft.version<>14 OR draft.status<>'published' OR draft.cell<>original
     OR md5(original::text)<>'3dab536a029fa0374040814a5459a7ee' THEN
    RAISE EXCEPTION 'График изменён после сверки; требуется повторная проверка';
  END IF;
  fixed:=original;
  FOR day IN 21..25 LOOP
    IF original#>>ARRAY['khasanov',day::text]<>'3'
       OR original#>>ARRAY['b778327bcb2f',day::text]<>'2'
       OR original#>ARRAY['__assignments',day::text,'L1.2 (3-я смена)']<>'["b778327bcb2f"]'::jsonb
       OR NOT (original#>ARRAY['__assignments',day::text,'L1.1']) ? 'khasanov'
       OR (original#>ARRAY['__assignments',day::text,'L1.1']) ? 'b778327bcb2f' THEN
      RAISE EXCEPTION 'Неожиданная смена или линия за % декабря',day;
    END IF;
    path:=ARRAY['__assignments',day::text,'L1.2 (3-я смена)'];
    fixed:=jsonb_set(fixed,path,'["khasanov"]'::jsonb);
    path:=ARRAY['__assignments',day::text,'L1.1'];
    fixed:=jsonb_set(fixed,path,((original#>path) - 'khasanov')||'["b778327bcb2f"]'::jsonb);
  END LOOP;
  fixed:=jsonb_set(fixed,'{__exchange_revision}','"third-line-repair-20261202"'::jsonb);
  IF fixed-ARRAY['__assignments','__exchange_revision'] IS DISTINCT FROM
     original-ARRAY['__assignments','__exchange_revision'] THEN
    RAISE EXCEPTION 'Смены или настройки не должны изменяться';
  END IF;
  UPDATE public.otp_schedule SET cell=fixed,version=15,updated_at=now(),updated_by='admin' WHERE month='2026-12';
  UPDATE public.otp_schedule_published SET cell=fixed,updated_at=now() WHERE month='2026-12';
  INSERT INTO public.otp_schedule_log(month,by_who,action,payload)
    VALUES('2026-12','admin','published',jsonb_build_object('version',15,
      'note','21–25 декабря: Хасанов на линии третьей смены, Вторыгин возвращён на L1.1. Смены сохранены.',
      'repair','third-line-repair-20261202'));
  FOREACH kind IN ARRAY ARRAY['publish_schedule','publish_confluence_schedule','export_schedule_xlsx'] LOOP
    INSERT INTO public.otp_tasks(id,kind,payload,requested_by)
      VALUES('task-third-line-20261202-'||kind,kind,
        jsonb_build_object('month','2026-12','version',15,'update_summary','auto',
                          'repair','third-line-repair-20261202'),'Руководитель');
  END LOOP;
  IF (public.otp_schedule_public('2026-12')#>>'{schedule,version}')::integer<>15 THEN
    RAISE EXCEPTION 'Новая версия не подтверждена';
  END IF;
END $repair$;
SELECT version,status,cell#>'{__assignments,21,L1.1}' AS l11,cell#>'{__assignments,21,L1.2 (3-я смена)}' AS third
FROM public.otp_schedule WHERE month='2026-12';
COMMIT;
