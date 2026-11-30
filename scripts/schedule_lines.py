"""Представления сохранённых назначений линий для сайта и Confluence."""
import calendar
from collections import OrderedDict
from datetime import date

LINE_NAMES = ("L0", "L1.1", "L2.2", "L2.1", "L2.3", "L2.4", "L3", "ночной", "L1.2 (3-я смена)")


def assignment_names(cell, employees):
    names = {}
    for employee in employees:
        for key in (employee.get("id"), employee.get("slug")):
            if key:
                names[str(key)] = employee.get("fullName") or employee.get("fio") or str(key)
    result = {}
    for day, lines in (cell.get("__assignments") or {}).items():
        if not isinstance(lines, dict):
            continue
        result[str(day)] = {
            line: sorted({names[slug] for slug in lines.get(line, []) if slug in names})
            for line in LINE_NAMES
        }
    return result


def published_lines(month, cell, employees):
    result = {}
    for day, lines in assignment_names(cell, employees).items():
        for line, names in lines.items():
            if not names:
                continue
            key = "L1.2" if line == "L1.2 (3-я смена)" else line
            entry = result.setdefault(key, {"title": line, "labels": [], "weeks": []})
            label = f"{int(day):02d}.{month[5:]} - {int(day):02d}.{month[5:]}"
            entry["labels"].append(label)
            entry["weeks"].append(names)
    return result


def weekly_lines(month, cell, employees):
    year, number = map(int, month.split("-"))
    weeks = OrderedDict()
    for day in range(1, calendar.monthrange(year, number)[1] + 1):
        weekday = date(year, number, day).weekday()
        if weekday < 5:
            weeks.setdefault(day - weekday, []).append(day)
    assignments = assignment_names(cell, employees)
    active_days = {
        day for day in range(1, calendar.monthrange(year, number)[1] + 1)
        if any((row or {}).get(str(day)) in ("1", "2", "3", "Т")
               for slug, row in cell.items() if not slug.startswith("__"))
        or any(assignments.get(str(day), {}).values())
    }
    rows = []
    for line in LINE_NAMES:
        columns = []
        for days in weeks.values():
            groups = OrderedDict()
            for day in days:
                if day in active_days:
                    names = tuple(assignments.get(str(day), {}).get(line, []))
                    groups.setdefault(names, []).append(day)
            values = []
            for names, dates in groups.items():
                value = ", ".join(names) or "—"
                if len(groups) > 1:
                    value += " (" + ", ".join(map(str, dates)) + ")"
                values.append(value)
            columns.append(values or ["—"])
        rows.append((line, columns))
    headers = [f"{days[0]:02d}.{number:02d}–{days[-1]:02d}.{number:02d}" for days in weeks.values()]
    return headers, rows
