"""Праздники и памятные даты выбранного месячного графика."""
import calendar
import html
import json
import re
from datetime import date
from pathlib import Path


# Названия согласованы с assets/js/calendar.js; соответствие проверяет тест.
HOLIDAYS = {
    "01-01": "Новый год", "01-02": "Новогодние праздники",
    "01-07": "Рождество Христово", "01-14": "Старый Новый год",
    "02-23": "День защитника Отечества",
    "03-08": "Международный женский день", "05-01": "Праздник Весны и Труда",
    "05-09": "День Победы", "06-12": "День России",
    "11-04": "День народного единства", "12-31": "Канун Нового года",
}


def load_occasions(root):
    """Использует тот же непубликуемый источник, что генератор личных страниц."""
    path = Path(root) / "scripts" / "employee_occasions.json"
    with path.open(encoding="utf-8") as source:
        rows = json.load(source)
    if not isinstance(rows, list) or any(not isinstance(row, dict) for row in rows):
        raise ValueError("Календарь событий сотрудников должен содержать список записей")
    return rows


def normalize(name):
    return " ".join(str(name).split()).casefold().replace("ё", "е")


def year_unit(years):
    if 11 <= years % 100 <= 14:
        return "лет"
    return {1: "год", 2: "года", 3: "года", 4: "года"}.get(years % 10, "лет")


def build_dates(month, employees, occasions, person, nonworking=()):
    """Упоминания строит вызывающий форматировщик; входные имена не становятся HTML."""
    year, number = map(int, month.split("-"))
    names = {normalize(e.get("fullName") or e.get("fio")): e.get("fullName") or e.get("fio")
             for e in employees if e.get("fullName") or e.get("fio")}
    events, seen = [], set()

    def add(day, kind, key, text):
        identity = (day, kind, key)
        if identity not in seen:
            seen.add(identity)
            events.append((day, kind, key, text))

    for day in range(1, calendar.monthrange(year, number)[1] + 1):
        key = f"{number:02d}-{day:02d}"
        title = HOLIDAYS.get(key)
        if title or key in nonworking:
            title = title or ("Новогодние праздники" if number == 1 and day <= 8 else "Перенесённый выходной")
            if key == "12-31":
                title += " — особый график смен"
            add(day, 0, key, ("🎄" if key == "12-31" else "🎉") + " " + html.escape(title))

    for row in occasions or []:
        name = names.get(normalize(row.get("name", "")))
        if not name:
            continue
        birthday = row.get("birthday")
        if birthday:
            has_birth_year = len(birthday) == 10
            birth = date.fromisoformat(birthday if has_birth_year else "2000-" + birthday)
            if birth.month == number and (not has_birth_year or birth.year <= year):
                try:
                    date(year, number, birth.day)
                except ValueError:  # 29 февраля не переносится на другую дату.
                    pass
                else:
                    text = "🎂 День рождения — " + person(name)
                    if has_birth_year:
                        age = year - birth.year
                        text += f" (исполняется {age} {year_unit(age)})"
                    add(birth.day, 1, name, text)
        if row.get("started"):
            started = date.fromisoformat(row["started"])
            years = year - started.year
            if started.month == number and years > 0:
                try:
                    date(year, number, started.day)
                except ValueError:
                    continue
                add(started.day, 2, name, f"🏅 {years} {year_unit(years)} работы в Ц. ОТП у " + person(name))

    content = "<ul>" + "".join(
        f"<li><strong>{day:02d}.{number:02d}.{year}</strong> — {text}</li>"
        for day, _, _, text in sorted(events)) + "</ul>" if events else "<p>Праздничных и памятных дат в этом месяце нет.</p>"
    return ('<h3>📌 Важные даты</h3><ac:structured-macro ac:name="info" ac:schema-version="1">'
            '<ac:rich-text-body>' + content + '</ac:rich-text-body></ac:structured-macro>')


def update_dates_only(existing, generated):
    """Меняет только управляемый блок, сохраняя актуальные таблицы страницы."""
    pattern = re.compile(
        r'<h3\b[^>]*>\s*📌\s*Важные даты\s*</h3>\s*'
        r'<ac:structured-macro\b(?=[^>]*ac:name="info")[^>]*>.*?</ac:structured-macro>', re.S)
    blocks = list(pattern.finditer(generated))
    if len(blocks) != 1:
        raise ValueError("В сгенерированном графике должен быть один блок важных дат")
    current = list(pattern.finditer(existing))
    if len(current) > 1:
        raise ValueError("На странице несколько блоков важных дат; требуется проверка")
    block = blocks[0][0]
    if current:
        existing = existing[:current[0].start()] + existing[current[0].end():]
    # Старое имя блока отсутствий сохраняется на уже опубликованных страницах.
    absence = re.search(r'<p\b[^>]*>\s*(?:<strong>)?\s*(?:Важные даты|Отпуска и другие отсутствия)\s*:?\s*(?:</strong>)?\s*</p>', existing)
    tables = list(re.finditer(r'<table\b[^>]*>.*?</table>', existing, re.S))
    legend = re.search(r'<h3\b[^>]*>\s*Условные обозначения\s*</h3>', existing)
    at = absence.start() if absence else tables[1].start() if len(tables) > 1 else legend.start() if legend else len(existing)
    return existing[:at] + block + existing[at:]
