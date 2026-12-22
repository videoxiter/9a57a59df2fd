"""Представления сохранённых назначений линий для сайта и Confluence."""
import calendar
from collections import OrderedDict
from datetime import date

LINE_NAMES = ("L0", "L1.1", "L1.2", "L2.2", "L2.1", "L2.3", "L2.4", "L3", "ночной", "L1.2 (3-я смена)")
DEFAULT_NEEDS = dict(zip(LINE_NAMES, (1, 3, 0, 1, 2, 1, 1, 0, 1, 1)))
ROLE_NEEDS = dict(zip(("SV", "OLD", "ALL", "ЦО-С", "ЦО-А", "С10", "КС", "UPR", "RUK", "TN"), (1,) * 10))
ROLE_LIMITS = {line: need for line, need in ROLE_NEEDS.items() if line != "С10"}
ROLE_LIMITS.update(ALL=9, UPR=3)


def schedule_holidays(month):
    year = int(month[:4])
    fixed = {"01-01", "01-02", "01-03", "01-04", "01-05", "01-06", "01-07", "01-08", "02-23", "03-08", "05-01", "05-09", "06-12", "11-04"}
    transfers = {2026: {"01-09", "03-09", "05-11", "12-31"}, 2027: {"02-22", "05-03", "05-10", "06-14", "11-05", "12-31"}}
    holidays = fixed | transfers.get(year, set())
    if month == "2027-01":
        holidays.update({"01-09", "01-10"})
    return holidays


def assignment_codes(cell):
    return ROLE_NEEDS if cell.get("__role_version") == 1 else DEFAULT_NEEDS


WORKING = {"1", "2", "3", "Т", "Ср", "Д", "Я"}


def line_days(month, cell):
    """Будничные линии; выходные смены I/II/III сюда не входят."""
    year, number = map(int, month.split("-"))
    assignments = cell.get("__assignments") or {}
    return [day for day in range(1, calendar.monthrange(year, number)[1] + 1)
            if date(year, number, day).weekday() < 5
            and (any(isinstance(row, dict) and row.get(str(day)) in WORKING
                     for key, row in cell.items() if not key.startswith("__"))
                 or any((assignments.get(str(day)) or {}).values()))]


def line_need(month, cell, day, line):
    year, number = map(int, month.split("-"))
    week = (day - 1 + date(year, number, 1).weekday()) // 7 + 1
    rules = cell.get("__lines") or {}
    for scope in (f"date:{month}-{day:02d}", f"week:{week}", str(week), "all"):
        value = (rules.get(scope) or {}).get(line)
        if value is None:
            continue
        if isinstance(value, dict):
            value = value.get("need")
        if isinstance(value, (int, float)) and not isinstance(value, bool):
            return max(0, int(value))
        return assignment_codes(cell)[line]
    return assignment_codes(cell)[line]


def line_coverage_issues(month, cell, employees):
    """Замечания к сохранённым назначениям, без исправления ручных исключений."""
    if "__assignments" not in cell:
        return []
    by_key = {str(e[key]): e for e in employees for key in ("id", "slug") if e.get(key)}
    issues = []
    holidays = schedule_holidays(month)
    for day in line_days(month, cell):
        lines = (cell.get("__assignments") or {}).get(str(day)) or {}
        roles = cell.get("__role_version") == 1
        holiday = f"{month[5:]}-{day:02d}" in holidays
        for line in assignment_codes(cell):
            people, unknown, unavailable, mismatch = {}, set(), set(), set()
            for key in lines.get(line, []):
                if roles and line == "SV" and key == "__role_ai":
                    people[key] = "AI"
                    continue
                employee = by_key.get(str(key))
                if employee is None:
                    unknown.add(str(key))
                    continue
                name = employee.get("fullName") or employee.get("fio") or str(key)
                row = cell.get(str(employee.get("id"))) or cell.get(str(employee.get("slug"))) or {}
                shift = row.get(str(day))
                ten = roles and line == "С10" and not holiday and shift == "3"
                wrong_shift = (line == "С10" and shift in WORKING and not ten) if roles else (
                    (line == "L1.2 (3-я смена)" and shift in WORKING and shift != "3")
                    or (line != "L1.2 (3-я смена)" and shift == "3"))
                if wrong_shift:
                    mismatch.add(name)
                elif shift in WORKING or ten:
                    people[str(employee.get("id") or employee["slug"])] = name
                else:
                    unavailable.add(name)
            special = (month.endswith("-12") and day == 31) or (month == "2027-01" and day == 7)
            skip_need = roles and (special or (line == "С10" and holiday))
            need = 0 if skip_need else line_need(month, cell, day, line)
            missing = set()
            if line == "L1.2 (3-я смена)":
                for employee in employees:
                    row = cell.get(str(employee.get("id"))) or cell.get(str(employee.get("slug"))) or {}
                    key = str(employee.get("id") or employee.get("slug"))
                    if row.get(str(day)) == "3" and key not in people:
                        missing.add(employee.get("fullName") or employee.get("fio") or key)
            limit = ROLE_LIMITS.get(line) if roles else None
            if roles and line == "ЦО-С":
                limit = 3
                if month >= "2027-01":
                    need = 0 if skip_need else 2
            maximum = limit if limit is not None and len(people) > limit else None
            if len(people) < need or unknown or unavailable or mismatch or missing or maximum:
                issues.append(dict(day=day, line=line, have=len(people), need=need,
                                   names=sorted(people.values()), unknown=sorted(unknown), unavailable=sorted(unavailable),
                                   mismatch=sorted(mismatch), missing=sorted(missing), maximum=maximum))
    return issues


def coverage_message(month, issue):
    value = f"{issue['day']:02d}.{month[5:]}: {issue['line']} — {issue['have']} из {issue['need']}"
    if issue.get("maximum"):
        value += f"; максимум {issue['maximum']}"
    if issue["unknown"]:
        value += "; неизвестные сотрудники: " + ", ".join(issue["unknown"])
    if issue["unavailable"]:
        value += "; без рабочей смены: " + ", ".join(issue["unavailable"])
    if issue.get("mismatch"):
        value += "; требуется пересмотр линий, не соответствует смене: " + ", ".join(issue["mismatch"])
    if issue.get("missing"):
        value += "; смена 3 без линии третьей смены: " + ", ".join(issue["missing"])
    return value


def assignment_names(cell, employees):
    names = {"__role_ai": "AI"} if cell.get("__role_version") == 1 else {}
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
            for line in assignment_codes(cell)
        }
    return result


def add_role_names(schedule):
    """Дополняет смены публичного снимка по точным датам опубликованных ролей."""
    for month in schedule["months"].values():
        lines = month.get("lines") or {}
        if not ROLE_NEEDS.keys() & lines.keys():
            continue
        shifts = month["shifts"]
        for days in shifts.values():
            for shift in days.values():
                shift["role_codes"] = []
        for code in ROLE_NEEDS:
            if code not in lines:
                continue
            line = lines[code]
            line["short_name"] = code
            for label, names in zip(line["labels"], line["weeks"], strict=True):
                first, last = label.replace("–", "-").split("-")
                start, end = (int(part.split(".")[0]) for part in (first, last))
                for day in range(start, end + 1):
                    for name in names:
                        shift = shifts.get(name, {}).get(str(day))
                        if shift and code not in shift["role_codes"]:
                            shift["role_codes"].append(code)
        for days in shifts.values():
            for shift in days.values():
                shift["short_name"] = ", ".join(shift["role_codes"]) or None


def published_lines(month, cell, employees):
    result = {}
    for day, lines in assignment_names(cell, employees).items():
        for line, names in lines.items():
            if not names:
                continue
            entry = result.setdefault(line, {"title": line, "labels": [], "weeks": []})
            label = f"{int(day):02d}.{month[5:]} - {int(day):02d}.{month[5:]}"
            entry["labels"].append(label)
            entry["weeks"].append(names)
    return result


def _weekly_role(days, assignments, role):
    """Сначала постоянный состав, затем участники с датами и дни без назначений."""
    by_name = {}
    for day in days:
        names = assignments.get(str(day), {}).get(role) or ["—"]
        for name in names:
            by_name.setdefault(name, []).append(day)
    values = []
    for name, dates in sorted(by_name.items(), key=lambda item: item[1] != days):
        if dates != days:
            name += " (" + ", ".join(map(str, dates)) + ")"
        values.append(name)
    return values or ["—"]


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
    for line in assignment_codes(cell):
        columns = []
        for days in weeks.values():
            if cell.get("__role_version") == 1:
                columns.append(_weekly_role([d for d in days if d in active_days], assignments, line))
                continue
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
