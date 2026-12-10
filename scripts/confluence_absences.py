"""Блок отсутствий из отметок месяца и подтверждённых сведений об отпусках."""
import calendar
import html
from datetime import date

MONTHS = ("", "января", "февраля", "марта", "апреля", "мая", "июня",
          "июля", "августа", "сентября", "октября", "ноября", "декабря")
KINDS = {"О": "отпуск", "Б": "больничный", "X": "отгул за свой счёт",
         "НВ": "отгул с отработкой", "У": "учебный отпуск"}


def build_absences(month, cell, employees, schedule, person):
    """Не дополняет фактические отметки неподтверждёнными причинами и заменами."""
    year, number = map(int, month.split("-"))
    last_day = calendar.monthrange(year, number)[1]
    first, last = date(year, number, 1), date(year, number, last_day)
    notes = []
    vacations = (schedule or {}).get("vacations", {})
    for employee in employees:
        name = employee.get("fullName") or employee.get("fio") or str(employee.get("id"))
        days = cell.get(str(employee.get("id"))) or cell.get(str(employee.get("slug"))) or {}
        period_name = next((p["fio"] for p in (schedule or {}).get("people", [])
                            if p.get("slug") in (employee.get("id"), employee.get("slug"))
                            and p.get("slug")), name)
        periods = [(date.fromisoformat(p["from"]), date.fromisoformat(p["to"]), p)
                   for entries in vacations.values() for p in entries.get(period_name, [])]
        groups = []
        for day in range(1, last_day + 1):
            symbol = days.get(str(day), "")
            symbol = "X" if symbol == "Х" else symbol
            if symbol == "X" and number == 1 and day <= 2:
                continue
            if symbol not in KINDS:
                continue
            matches = [i for i, (a, b, _) in enumerate(periods)
                       if symbol == "О" and a <= date(year, number, day) <= b]
            period_index = matches[0] if len(matches) == 1 else None
            if (groups and groups[-1][0] == symbol and groups[-1][2] == day - 1
                    and groups[-1][3] == period_index):
                groups[-1] = (symbol, groups[-1][1], day, period_index)
            else:
                groups.append((symbol, day, day, period_index))
        for symbol, start_day, end_day, period_index in groups:
            start, end = date(year, number, start_day), date(year, number, end_day)
            count, replacement = (end - start).days + 1, None
            if period_index is not None:
                a, b, period = periods[period_index]
                if max(a, first) == start and min(b, last) == end:
                    start, end = a, b
                    count = period.get("days") or (end - start).days + 1
                    replacement = period.get("replacement")
            with_year = start.year != end.year

            def formatted(value):
                text = f"{value.day:02d} {MONTHS[value.month]}"
                return text + (f" {value.year} года" if with_year else "")

            dates = formatted(start) if start == end else f"с {formatted(start)} по {formatted(end)}"
            unit = "дней" if 11 <= count % 100 <= 14 else {1: "день", 2: "дня", 3: "дня", 4: "дня"}.get(count % 10, "дней")
            text = person(name) + " — " + html.escape(f"{KINDS[symbol]} {dates} ({count} {unit})")
            if replacement:
                text += ", замещает " + person(replacement)
            notes.append((list(KINDS).index(symbol), "<p><strong>" + text + ".</strong></p>"))
    content = "".join(text for _, text in sorted(notes, key=lambda item: item[0]))
    return ('<p><strong>Отпуска и другие отсутствия:</strong></p>' + content) if notes else ""
