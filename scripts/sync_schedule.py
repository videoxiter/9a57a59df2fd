# -*- coding: utf-8 -*-
"""Синхронизация графика смен/отпусков из Confluence — по расписанию и по кнопке.

Режимы:
  python scripts/sync_schedule.py --auto            # плановая (раз в день)
  python scripts/sync_schedule.py --if-requested    # проверка кнопки с сайта
  python scripts/sync_schedule.py --no-push         # обновить файлы, не пушить

Полный цикл: Confluence → scripts/schedule.json → assets/js/data.js +
assets/data/schedule.json → страницы team/ и дашборд → git commit/push.

Кнопка на сайте пишет запрос в таблицу otp_sync_flags (Supabase). Режим
--if-requested читает этот флаг, при запросе запускает синхронизацию и
отмечает результат. Файл scripts/cloud.json (url + публичный ключ) должен быть
на месте — он в .gitignore.
"""
import argparse
import glob
from collections import deque
import threading
import urllib.parse
from task_progress import PREFIX, safe_error, publish_files
import datetime
import json
import os
import subprocess
import sys
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PY = sys.executable
FLAG_ID = "schedule"

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")


def log(*a):
    print(*a, flush=True)


_task = None
_task_state = {}


def update_task(stage=None, progress=None, message=None, result=None):
    if not _task:
        return
    if stage is not None:
        _task_state["stage"] = stage
    if progress is not None:
        _task_state["progress"] = max(0, min(100, int(progress)))
    if message is not None:
        _task_state["message"] = safe_error(message)
    if result:
        _task_state.setdefault("result", {}).update(result)
    body = dict(_task_state, updated_at=datetime.datetime.now(datetime.timezone.utc).isoformat())
    try:
        sb("PATCH", "otp_tasks?id=eq." + urllib.parse.quote(_task, safe=""), body)
    except Exception as error:
        log("не удалось обновить этап задачи:", safe_error(error))


def run(script, *args):
    cmd = [PY, os.path.join(ROOT, "scripts", script)] + list(args)
    log("→", os.path.basename(script), *args)
    env = dict(os.environ, PYTHONIOENCODING="utf-8", PYTHONUNBUFFERED="1")
    tail = deque(maxlen=6)
    with subprocess.Popen(cmd, cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                          text=True, encoding="utf-8", errors="replace", env=env) as proc:
        for line in proc.stdout:
            line = line.strip()
            if line.startswith(PREFIX):
                event = json.loads(line[len(PREFIX):])
                update_task(**event)
            elif line:
                tail.append(line)
        code = proc.wait()
    for line in tail:
        log("   " + line)
    if code != 0:
        reason = _task_state.get("message") if _task_state.get("stage", "").endswith("_error") else " | ".join(tail)
        raise RuntimeError(safe_error(reason or "Подпроцесс завершился с ошибкой"))


def cloud():
    path = os.path.join(os.environ.get("OTP_INPUT_ROOT", ROOT), "scripts", "cloud.json")
    if not os.path.exists(path):
        return None
    try:
        return json.load(open(path, encoding="utf-8"))
    except Exception:
        return None


def sb(method, path, body=None, cfg=None):
    cfg = cfg or cloud()
    if not cfg or not cfg.get("url"):
        raise RuntimeError("нет scripts/cloud.json")
    url = cfg["url"].rstrip("/") + "/rest/v1/" + path
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(url, data=data, method=method, headers={
        "apikey": cfg["key"], "Authorization": "Bearer " + cfg["key"],
        "Content-Type": "application/json", "Prefer": "return=representation",
    })
    with urllib.request.urlopen(req, timeout=30) as r:
        text = r.read().decode("utf-8")
        return json.loads(text) if text else None


def read_flag():
    try:
        rows = sb("GET", f"otp_sync_flags?id=eq.{FLAG_ID}&select=*")
        return (rows or [None])[0]
    except Exception as e:
        log("флаг недоступен:", e)
        return None


def write_flag(ok, message, requested_at=None):
    body = {
        "done_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "ok": bool(ok),
        "message": str(message)[:400],
    }
    if requested_at is not None:
        body["requested_at"] = requested_at
    try:
        sb("PATCH", f"otp_sync_flags?id=eq.{FLAG_ID}", body)
    except Exception as e:
        log("не удалось записать статус синхронизации:", e)


def git(*args):
    return subprocess.run(["git", "-C", ROOT, *args], check=False,
                          capture_output=True, text=True)


def pending_tasks(task_id=None):
    """Задачи из админки (otp_tasks), которые ещё не выполнены."""
    try:
        suffix = "&id=eq." + urllib.parse.quote(task_id, safe="") if task_id else ""
        return sb("GET", "otp_tasks?done_at=is.null&started_at=is.null&order=requested_at.asc&limit=5" + suffix) or []
    except Exception as e:
        log("очередь задач недоступна:", e)
        return []


def mark_task(task_id, ok, message):
    try:
        sb("PATCH", f"otp_tasks?id=eq.{task_id}", {
            "done_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
            "ok": bool(ok),
            "message": safe_error(message),
            "updated_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
            "progress": 100 if ok else _task_state.get("progress", 0),
            "stage": "done" if ok else _task_state.get("stage", "agent_error"),
        })
    except Exception as e:
        log("не удалось отметить задачу:", e)


def process_tasks(task_id=None):
    """Захватывает и выполняет задачи с контрольными точками и пульсом агента."""
    global _task, _task_state
    tasks = pending_tasks(task_id)
    if not tasks:
        return
    for t in tasks:
        kind = t.get("kind")
        payload = t.get("payload") or {}
        tid = t.get("id")
        now = datetime.datetime.now(datetime.timezone.utc).isoformat()
        claimed = sb("PATCH", "otp_tasks?id=eq." + urllib.parse.quote(tid, safe="")
                     + "&started_at=is.null&done_at=is.null", {"started_at": now, "updated_at": now,
                     "stage": "agent", "progress": 5, "message": "Агент принял задачу"})
        if not claimed:
            continue
        _task, _task_state = tid, {"stage": "agent", "progress": 5, "result": {}}
        stopped = threading.Event()

        def heartbeat(task_id=tid, stop=stopped):
            while not stop.wait(15):
                # Не перезаписываем этап: подпроцесс мог сообщить новую контрольную точку.
                try:
                    sb("PATCH", "otp_tasks?id=eq." + urllib.parse.quote(task_id, safe=""),
                       {"updated_at": datetime.datetime.now(datetime.timezone.utc).isoformat()})
                except Exception as error:
                    log("пульс агента:", safe_error(error))

        pulse = threading.Thread(target=heartbeat, daemon=True)
        pulse.start()
        log(f"=== задача {kind} {tid}")
        try:
            if kind == "add_employee":
                fio = str(payload.get("fio") or "").strip()
                slug = str(payload.get("slug") or "").strip()
                if not fio or not slug:
                    raise RuntimeError("нет ФИО или кода страницы")
                run("add_employee.py", "--fio", fio, "--slug", slug,
                    "--role", str(payload.get("role") or "Специалист ТП"))
                mark_task(tid, True, "страницы созданы и опубликованы")
            elif kind == "apply_kpi":
                run("apply_kpi.py")
                mark_task(tid, True, "KPI применены и опубликованы")
            elif kind == "publish_schedule":
                month = str((payload or {}).get("month") or "").strip()
                if not month:
                    raise RuntimeError("нет месяца в задаче публикации")
                run("publish_schedule.py", "--month", month)
                mark_task(tid, True, "график %s опубликован на сайте" % month)
            elif kind == "export_schedule_xlsx":
                month = str((payload or {}).get("month") or "").strip()
                if not month:
                    raise RuntimeError("нет месяца в задаче выгрузки xlsx")
                run("export_schedule_xlsx.py", "--month", month)
                mark_task(tid, True, "xlsx: downloads/grafik-%s.xlsx" % month)
            elif kind == "publish_confluence_schedule":
                month = str((payload or {}).get("month") or "").strip()
                if not month:
                    raise RuntimeError("нет месяца в задаче Confluence")
                extra = ["--monthly-only"] if payload.get("update_summary") is False else []
                if payload.get("update_summary") == "auto":
                    extra = ["--summary-if-current"]
                run("publish_confluence_schedule.py", "--month", month, *extra)
                mark_task(tid, True, "страница Confluence создана или обновлена")
            elif kind == "sync_vacations":
                month = str((payload or {}).get("month") or "").strip()
                if not month:
                    now = datetime.datetime.now()
                    month = (now.replace(day=1) + datetime.timedelta(days=32)).strftime("%Y-%m")
                run("sync_vacations.py", "--month", month)
                mark_task(tid, True, "отпуска на %s обновлены" % month)
            else:
                raise RuntimeError("неизвестный тип задачи: " + str(kind))
        except Exception as e:
            log("ошибка задачи:", e)
            update_task(stage=_task_state.get("stage", "agent") + ("" if _task_state.get("stage", "").endswith("_error") else "_error"),
                        message=safe_error(e))
            mark_task(tid, False, safe_error(e))
        finally:
            stopped.set()
            pulse.join(timeout=2)
            _task, _task_state = None, {}


def sync(tag):
    log(f"=== синхронизация графика ({tag}) {datetime.datetime.now():%d.%m.%Y %H:%M}")
    run("fetch_confluence.py")
    # только график: полная сборка требует scripts/extracted.json (его может не быть)
    run("generate_data.py", "--schedule-only")
    run("generate_pages.py")
    run("generate_dashboard.py")
    # данные страниц теперь в базе: заливаем свежие payload'ы
    try:
        run("publish_profiles.py")
    except Exception as e:
        log(f"publish_profiles: {e}")
    # ручные KPI/бонусы из админки применяем поверх — после пересборки
    try:
        run("apply_kpi.py", "--no-push")
    except Exception as e:
        log("KPI не применены:", e)
    # отпуска на текущий и следующий месяц — для редактора графика и автосборки
    try:
        now = datetime.datetime.now()
        this_m = now.strftime("%Y-%m")
        next_m = (now.replace(day=1) + datetime.timedelta(days=32)).strftime("%Y-%m")
        for m in (this_m, next_m):
            run("sync_vacations.py", "--month", m)
    except Exception as e:
        log("отпуска не обновлены:", e)
    if not args.no_push:
        paths = ["assets/data/schedule.json", "assets/js/cloud-config.js", "version.txt"]
        paths += [os.path.relpath(p, ROOT) for pattern in ("team/**/index.html", "1bceb335668c/**/index.html")
                  for p in glob.glob(os.path.join(ROOT, pattern), recursive=True)]
        if publish_files(ROOT, paths, f"Обновить график и страницы: {datetime.date.today().isoformat()}"):
            log("Сгенерированные файлы опубликованы")
        else:
            log("изменений нет — публиковать нечего")
    return "готово"


def sync_failure_code(error):
    detail = str(error).lower()
    if detail.startswith("fetch_confluence.py:") and any(
        marker in detail for marker in ("10060", "timed out", "timeouterror")
    ):
        return "confluence_timeout"
    return "sync_failed"


def update_elapsed_if_due(options):
    if options.task_id or options.no_push or not (options.auto or options.if_requested):
        return
    try:
        run("highlight_confluence_days.py")
    except Exception as error:
        log("Заливка дат Confluence: повтор при следующей проверке:", safe_error(error))


def main():
    global args
    ap = argparse.ArgumentParser()
    ap.add_argument("--task-id", help="выполнить только указанную задачу очереди")
    ap.add_argument("--auto", action="store_true", help="синхронизировать безусловно")
    ap.add_argument("--if-requested", action="store_true", help="синхронизировать только по запросу с сайта")
    ap.add_argument("--no-push", action="store_true", help="не пушить в git")
    args = ap.parse_args()

    update_elapsed_if_due(args)

    # очередь задач из админки (создание страниц сотруднику) — в любом режиме
    process_tasks(args.task_id)
    if args.task_id:
        return 0

    # Финансовая очередь закрыта от анонимного REST и не использует otp_tasks.
    try:
        run("publish_monthly_results.py")
    except Exception as error:
        log("Итоги месяца: публикация не выполнена:", safe_error(error))

    if args.if_requested:
        if not args.no_push:
            try:
                run("publish_jira_topics.py")
            except Exception:
                log("Jira → ДисКо: проверку повторит следующий запуск агента.")
        flag = read_flag()
        if not flag:
            return 0
        req = flag.get("requested_at")
        done = flag.get("done_at")
        if not req or (done and done >= req):
            return 0                       # запроса нет — тихо выходим
        log("получен запрос с сайта:", req)
        try:
            msg = sync("по кнопке")
            write_flag(True, msg, requested_at=req)
        except Exception as e:
            write_flag(False, sync_failure_code(e), requested_at=req)
            log("ошибка:", e)
            return 1
        return 0

    if not args.auto:
        ap.print_help()
        return 2
    try:
        msg = sync("по расписанию")
        write_flag(True, msg)
        return 0
    except Exception as e:
        write_flag(False, sync_failure_code(e))
        log("ошибка:", e)
        return 1


if __name__ == "__main__":
    sys.exit(main())
