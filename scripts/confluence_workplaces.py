"""Недельная таблица Северодвинска по сохранённым местам работы."""
import calendar
import re
from datetime import date

from schedule_lines import WORKING

NORTH = ("пестовский", "юрьев", "агарков", "вторыгин")


def north_table(month, cell, employees, person, shade="red"):
    places = cell.get("__workplaces") or {}
    if not places:
        return ""
    roster = {}
    for employee in employees:
        name = employee.get("fullName") or employee.get("fio") or ""
        surname = name.strip().partition(" ")[0].casefold()
        if surname not in NORTH:
            continue
        ids = [str(employee[k]) for k in ("id", "slug") if employee.get(k)]
        row = next((cell[key] for key in ids if key in cell), None)
        if row is not None:
            roster[surname] = (name, set(ids), row)
    if not roster:
        return ""

    year, number = map(int, month.split("-"))
    weeks = {}
    for day in range(1, calendar.monthrange(year, number)[1] + 1):
        weekday = date(year, number, day).weekday()
        if str(day) in places and weekday < 5:
            weeks.setdefault(day - weekday, []).append(day)
    if not weeks:
        return ""

    labels = ["Северодвинск"]
    rows = {"ЦО": [], "Дистант": []}
    for days in weeks.values():
        labels.append(f"{days[0]:02d}.{number:02d}–{days[-1]:02d}.{number:02d}")
        groups = {label: {} for label in rows}
        for surname in NORTH:
            if surname not in roster:
                continue
            name, ids, shifts = roster[surname]
            for day in days:
                key = str(day)
                site = places[key]
                roles = (cell.get("__assignments") or {}).get(key, {})
                if shifts.get(key) not in WORKING or ids.intersection(roles.get("ЦО-А", site.get("arkhangelsk", []))):
                    continue
                label = "ЦО" if ids.intersection(site.get("north", [])) else "Дистант"
                groups[label].setdefault(name, []).append(day)
        for label, group in groups.items():
            lines = []
            for name, assigned in group.items():
                suffix = "" if assigned == days else " (" + ", ".join(map(str, assigned)) + ")"
                lines.append(person(name) + suffix)
            empty = [day for day in days if not any(day in dates for dates in group.values())]
            if empty and lines:
                lines.append("— (" + ", ".join(map(str, empty)) + ")")
            rows[label].append("<br/>".join(lines) or "—")

    head = "".join(f'<th class="highlight-{shade}" data-highlight-colour="{shade}" '
                   f'style="text-align: center;">{label}</th>' for label in labels)
    body = ""
    for label, columns in rows.items():
        values = "".join(f'<td style="text-align: center;">{value}</td>' for value in columns)
        body += f"<tr><th><strong>{label}</strong></th>{values}</tr>"
    return f'<table class="wrapped"><tbody><tr>{head}</tr>{body}</tbody></table>'


def is_north_table(table):
    """Confluence может менять атрибуты разметки при сохранении."""
    labels = []
    for row in re.findall(r"<tr\b[^>]*>(.*?)</tr>", table, re.S):
        first = re.search(r"<t[dh]\b[^>]*>(.*?)</t[dh]>", row, re.S)
        if first:
            labels.append(re.sub(r"<[^>]+>", "", first[1]).strip())
    return labels == ["Северодвинск", "ЦО", "Дистант"]
