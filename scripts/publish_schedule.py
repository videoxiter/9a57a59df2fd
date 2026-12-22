# -*- coding: utf-8 -*-
"""Публикует опубликованный график из базы в data.js и страницы сайта.

Агент вызывает скрипт по задаче `publish_schedule` из админки:
  1. читает опубликованный месяц через RPC otp_schedule_public (без админ-токена);
  2. переносит ячейки в data.js → schedule.months[month].shifts (с легендой символов);
  3. пересобирает страницы и дашборд, коммитит и публикует.

Запуск: python scripts/publish_schedule.py --month 2026-12 [--no-push]
"""
import argparse
import json
import os
import subprocess
import sys
import urllib.request

from schedule_lines import add_role_names, published_lines
from fetch_confluence import LEGEND
from task_progress import report, fail, wait_public_file, publish_files

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "assets", "js", "data.js")
MARK = "window.OTP_DATA = "

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")


def cloud():
    return json.load(open(os.path.join(ROOT, "scripts", "cloud.json"), encoding="utf-8"))


def rpc(name, body):
    c = cloud()
    url = c["url"].rstrip("/") + "/rest/v1/rpc/" + name
    req = urllib.request.Request(url, data=json.dumps(body).encode(),
                                headers={"apikey": c["key"], "Authorization": "Bearer " + c["key"],
                                         "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read().decode() or "null")


def load_data():
    raw = open(DATA, encoding="utf-8").read()
    head = raw[:raw.index(MARK)]
    payload = json.loads(raw[raw.index(MARK) + len(MARK):].strip().rstrip(";"))
    return head, payload


def save_data(head, payload):
    with open(DATA, "w", encoding="utf-8") as f:
        f.write(head + MARK + json.dumps(payload, ensure_ascii=False, indent=2) + ";\n")


def write_public_schedule(payload, month):
    """Обновляет тот же снимок графика, который читают интеграции с Pages."""
    schedule = payload["schedule"]
    add_role_names(schedule)
    shifts = schedule["months"][month]["shifts"]
    team = [{"fio": e["fullName"], "id": e["id"]} for e in payload.get("employees", [])
            if e.get("status") != "left" and e.get("fullName") in shifts]
    out = os.path.join(ROOT, "assets", "data", "schedule.json")
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, "w", encoding="utf-8") as file:
        json.dump({"generated": schedule.get("generated"), "team": team, "schedule": schedule},
                  file, ensure_ascii=False)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--month", required=True)
    ap.add_argument("--no-push", action="store_true")
    args = ap.parse_args()

    report("load", 10, "Чтение графика из базы")
    res = rpc("otp_schedule_public", {"p_month": args.month})
    sch = (res or {}).get("schedule")
    if not sch:
        raise RuntimeError("Месяц не опубликован в базе")

    report("build", 25, "Подготовка смен и назначений линий")
    # Справочник хранится в коде; промежуточный импорт может быть пустым/недоступным.
    legend = LEGEND
    head, payload = load_data()
    by_slug = {}
    for e in payload.get("employees", []):
        by_slug[str(e.get("id"))] = e
        by_slug[str(e.get("slug"))] = e

    months = payload.setdefault("schedule", {}).setdefault("months", {})
    month = months.setdefault(args.month, {})
    shifts = month.setdefault("shifts", {})
    month.setdefault("lines", {})
    month.setdefault("facts", [])

    special_shifts = {
        "I": ("05:00–10:00", ["07:00–07:15", "08:30–08:45"]),
        "II": ("08:00–13:00", ["09:30–09:45", "10:45–11:00"]),
        "III": ("10:00–15:00", ["11:30–11:45", "12:30–12:45"]),
    }
    changed = 0
    for slug, days in (sch.get("cell") or {}).items():
        if str(slug).startswith("__"):
            continue
        emp = by_slug.get(str(slug))
        if not emp:
            print("  пропуск: нет сотрудника", slug)
            continue
        fio = emp.get("fullName") or emp.get("fio") or slug
        row = {}
        for day, sym in (days or {}).items():
            if not sym:
                continue
            info = legend.get(str(sym)) or {"kind": "off", "title": str(sym), "time": None, "breaks": [], "lunch": None}
            if args.month.endswith("-12") and str(day) == "31" and str(sym) in special_shifts:
                time, breaks = special_shifts[str(sym)]
                info = {"kind": "weekend", "title": f"Выходная смена {sym}", "time": time,
                        "breaks": breaks, "lunch": None}
            row[str(day)] = {
                "sym": str(sym),
                "kind": info.get("kind") or "off",
                "title": info.get("title") or str(sym),
                "time": info.get("time"),
                "breaks": info.get("breaks") or [],
                "lunch": info.get("lunch"),
            }
        shifts[fio] = row
        changed += 1
    print(f"перенесено сотрудников: {changed} · месяц {args.month} · версия {sch.get('version')}")
    if not changed:
        raise RuntimeError("Нет известных сотрудников в опубликованном графике")

    if "__assignments" in (sch.get("cell") or {}):
        month["lines"] = published_lines(args.month, sch["cell"], payload.get("employees") or [])
    if sch.get("updated_at"):
        payload["schedule"]["generated"] = sch["updated_at"]
    save_data(head, payload)
    write_public_schedule(payload, args.month)
    report("pages", 40, "Создание страниц сайта")
    for script in ("generate_pages.py", "generate_dashboard.py"):
        print("→", script)
        subprocess.run([sys.executable, os.path.join(ROOT, "scripts", script)], cwd=ROOT, check=True)
    # данные страниц живут в базе: после генерации заливаем payload'ы
    report("profiles", 60, "Обновление закрытых данных сотрудников в базе")
    print("→ publish_profiles.py")
    subprocess.run([sys.executable, os.path.join(ROOT, "scripts", "publish_profiles.py")],
                   cwd=ROOT, check=True)

    if not args.no_push:
        report("git", 80, "Отправка файлов сайта в GitHub")
        publish_files(ROOT, ["team", "1bceb335668c", "assets/data/schedule.json", "version.txt"],
                      f"schedule published: {args.month} (v{sch.get('version')})")
    if not args.no_push:
        report("deploy", 90, "Проверка готовности опубликованного сайта")
        name = "1bceb335668c/schedule/index.html"
        expected = open(os.path.join(ROOT, name), "rb").read().replace(b"\r\n", b"\n")
        wait_public_file(name, expected, normalize_text=True)
        report("done", 100, "График и личные страницы обновлены", site="https://videoxiter.github.io/9a57a59df2fd/1bceb335668c/schedule/")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as error:
        fail(error)
        sys.exit(2)
