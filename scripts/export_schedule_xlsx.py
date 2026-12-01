# -*- coding: utf-8 -*-
"""Выгрузка графика месяца в xlsx с окраской (те же символы, что в Confluence).

Источник — опубликованный месяц из базы (RPC otp_schedule_public).
Результат — downloads/grafik-YYYY-MM.xlsx + коммит и публикация на сайт,
чтобы файл можно было скачать по ссылке.

Запуск: python scripts/export_schedule_xlsx.py --month 2026-12 [--no-push]
"""
from task_progress import report, fail, wait_public_file, publish_files
import argparse
from calendar import monthrange
import json
import os
import sys
import urllib.request

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from schedule_lines import (LINE_NAMES, assignment_names, line_days, line_need,
                            line_coverage_issues, coverage_message)

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "assets", "js", "data.js")
MARK = "window.OTP_DATA = "
OUT_DIR = os.path.join(ROOT, "downloads")
PAGES = "https://videoxiter.github.io/9a57a59df2fd"

# цвет по типу символа (как в Confluence: смены — синие, выходные смены — жёлтые,
# отпуск — сиреневый, больничный — красный, выходной — серый, дежурства — зелёные)
COLORS = {
    "shift": "DCE9F7", "week": "FFF3D0", "duty": "DDF3E4", "extra": "FFE6CC",
    "off": "F2F4F7", "vacation": "E7DDF7", "sick": "FBDCDC", "study": "F6DDF7",
    "dayoff": "E9EDF2", "trip": "DCE7FB",
}
KIND_OF = {
    "1": "shift", "2": "shift", "3": "shift", "2Р": "shift", "3Р": "shift",
    "I": "week", "II": "week", "III": "week",
    "Ср": "duty", "Т": "duty", "Д": "extra",
    "В": "off", "О": "vacation", "Б": "sick", "У": "study",
    "X": "dayoff", "НВ": "dayoff", "Я": "extra", "К": "trip",
}

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")


def cloud():
    return json.load(open(os.path.join(ROOT, "scripts", "cloud.json"), encoding="utf-8"))


def rpc(name, body):
    c = cloud()
    req = urllib.request.Request(
        c["url"].rstrip("/") + "/rest/v1/rpc/" + name,
        data=json.dumps(body).encode(),
        headers={"apikey": c["key"], "Authorization": "Bearer " + c["key"],
                 "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read().decode() or "null")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--month", required=True)
    ap.add_argument("--no-push", action="store_true")
    args = ap.parse_args()

    report("load", 10, "Чтение графика для XLSX")
    res = rpc("otp_schedule_public", {"p_month": args.month})
    sch = (res or {}).get("schedule")
    if not sch:
        print("месяц", args.month, "не опубликован")
        return 1

    report("build", 35, "Создание XLSX со сменами и цветами")
    raw = open(DATA, encoding="utf-8").read()
    payload = json.loads(raw[raw.index(MARK) + len(MARK):].strip().rstrip(";"))
    by_slug = {}
    for e in payload.get("employees", []):
        by_slug[str(e.get("id"))] = e
        by_slug[str(e.get("slug"))] = e

    year, mon = args.month.split("-")
    days = list(range(1, monthrange(int(year), int(mon))[1] + 1))
    wb = Workbook()
    ws = wb.active
    ws.title = f"{mon}.{year}"
    thin = Side(style="thin", color="B9C2CE")
    border = Border(left=thin, right=thin, top=thin, bottom=thin)

    ws.cell(row=1, column=1, value="ФИО").font = Font(bold=True)
    for i, d in enumerate(days):
        c = ws.cell(row=1, column=2 + i, value=d)
        c.font = Font(bold=True)
        c.alignment = Alignment(horizontal="center")
        ws.column_dimensions[get_column_letter(2 + i)].width = 4
    ws.column_dimensions["A"].width = 30
    ws.cell(row=1, column=2 + len(days), value="смен").font = Font(bold=True)

    row = 2
    cell = sch.get("cell") or {}
    for slug, dmap in cell.items():
        if str(slug).startswith("__"):
            continue
        emp = by_slug.get(str(slug))
        fio = (emp or {}).get("fullName") or (emp or {}).get("fio") or str(slug)
        ws.cell(row=row, column=1, value=fio).border = border
        shifts = 0
        for i, d in enumerate(days):
            sym = str((dmap or {}).get(str(d)) or "")
            c = ws.cell(row=row, column=2 + i, value=sym or None)
            c.alignment = Alignment(horizontal="center")
            c.border = border
            kind = KIND_OF.get(sym)
            if kind:
                c.fill = PatternFill("solid", fgColor=COLORS.get(kind, "FFFFFF"))
            if sym and sym not in ("О", "В", "Б", "X", "Х", "НВ"):
                shifts += 1
        t = ws.cell(row=row, column=2 + len(days), value=shifts)
        t.alignment = Alignment(horizontal="center")
        t.border = border
        row += 1

    ws.freeze_panes = "B2"

    # отпуска месяца отдельным блоком под таблицей
    try:
        vres = rpc("otp_vacations_get", {"p_month": args.month}) or {}
        vac = vres.get("list") or []
    except Exception:
        vac = []
    if vac:
        row += 1
        ws.cell(row=row, column=1, value="Отпуска на месяц").font = Font(bold=True)
        row += 1
        for v in vac:
            emp = by_slug.get(str(v.get("emp_slug")))
            fio = (emp or {}).get("fullName") or str(v.get("emp_slug"))
            c1 = ws.cell(row=row, column=1, value=fio)
            c1.border = border
            c2 = ws.cell(row=row, column=2, value=f"{v.get('from_day')}–{v.get('to_day')}")
            c2.border = border
            c2.alignment = Alignment(horizontal="center")
            c3 = ws.cell(row=row, column=3, value=v.get("raw") or "")
            c3.border = border
            row += 1

    # лист с легендой символов
    ws2 = wb.create_sheet("Легенда")
    ws2.column_dimensions["A"].width = 8
    ws2.column_dimensions["B"].width = 42
    ws2.cell(row=1, column=1, value="Символ").font = Font(bold=True)
    ws2.cell(row=1, column=2, value="Значение").font = Font(bold=True)
    legend_rows = [
        ("1", "Смена 1 (05:00–13:00)"), ("2", "Смена 2 (09:00–18:00)"),
        ("3", "Смена 3 (10:00–19:00)"), ("I", "Выходная смена 1 (05:00–14:00)"),
        ("II", "Выходная смена 2 (08:00–17:00)"), ("2Р", "Рабочий выходной (смена 2)"),
        ("3Р", "Рабочий выходной (смена 3)"), ("Ср", "Дежурный по срочке"),
        ("Т", "Дежурство «Тания»"), ("Д", "Дополнительная смена"),
        ("В", "Выходной"), ("О", "Отпуск"), ("Б", "Больничный"),
        ("У", "Учебный отпуск"), ("X", "Отгул за свой счёт"), ("НВ", "Отгул с отработкой"),
        ("К", "Командировка"), ("С", "Семинар"),
    ]
    r2 = 2
    for sym, meaning in legend_rows:
        ws2.cell(row=r2, column=1, value=sym).alignment = Alignment(horizontal="center")
        ws2.cell(row=r2, column=2, value=meaning)
        kind = KIND_OF.get(sym)
        if kind:
            ws2.cell(row=r2, column=1).fill = PatternFill("solid", fgColor=COLORS.get(kind, "FFFFFF"))
        r2 += 1

    if "__assignments" in cell:
        ws3 = wb.create_sheet("Линии")
        ws3.append(["Дата", "Линия", "Сотрудники", "Норма", "Проверка"])
        names = assignment_names(cell, payload.get("employees", []))
        issues = {(issue["day"], issue["line"]): issue
                  for issue in line_coverage_issues(args.month, cell, payload.get("employees", []))}
        checked_days = set(line_days(args.month, cell))
        display_days = checked_days | {day for day in days if any(names.get(str(day), {}).values())}
        for day in sorted(display_days):
            for line in LINE_NAMES:
                if day not in checked_days and not names.get(str(day), {}).get(line):
                    continue
                issue = issues.get((day, line))
                ws3.append([f"{day:02d}.{mon}.{year}", line,
                            ", ".join(names.get(str(day), {}).get(line, [])) or "—",
                            line_need(args.month, cell, day, line) if day in checked_days else None,
                            coverage_message(args.month, issue) if issue else
                            ("Норма выполнена" if day in checked_days else "Ручное назначение")])
                if issue:
                    for item in ws3[ws3.max_row]:
                        item.fill = PatternFill("solid", fgColor="FBDCDC")
        for letter, width in (("A", 14), ("B", 24), ("C", 80), ("D", 10), ("E", 80)):
            ws3.column_dimensions[letter].width = width
        for item in ws3[1]:
            item.font = Font(bold=True)
        ws3.freeze_panes = "C2"
        ws3.auto_filter.ref = ws3.dimensions

    os.makedirs(OUT_DIR, exist_ok=True)
    out = os.path.join(OUT_DIR, f"grafik-{args.month}.xlsx")
    wb.save(out)
    print(f"готово: {out} · строк {row - 2}")

    if not args.no_push:
        report("git", 80, "Публикация XLSX на сайте")
        publish_files(ROOT, [f"downloads/grafik-{args.month}.xlsx"], f"schedule xlsx {args.month}")
    if not args.no_push:
        report("deploy", 90, "Проверка готовности XLSX на сайте")
        wait_public_file(f"downloads/grafik-{args.month}.xlsx", open(out, "rb").read())
        report("done", 100, "Файл XLSX готов", xlsx=f"{PAGES}/downloads/grafik-{args.month}.xlsx")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as error:
        fail(error)
        sys.exit(2)
