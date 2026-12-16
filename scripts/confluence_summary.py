"""Обновление двух таблиц сводной страницы с сохранением остальных разделов."""
import calendar
import html
import re
from datetime import date

from confluence_workplaces import is_north_table, north_table

MONTHS = ["", "ЯНВАРЬ", "ФЕВРАЛЬ", "МАРТ", "АПРЕЛЬ", "МАЙ", "ИЮНЬ",
          "ИЮЛЬ", "АВГУСТ", "СЕНТЯБРЬ", "ОКТЯБРЬ", "НОЯБРЬ", "ДЕКАБРЬ"]
WEEKEND = {"I", "II", "III", "1!", "2!", "2Р", "3Р"}
WORK = {"1", "2", "3", "Т", "Ср", "Д", "Я", "К", "С"}


def update_summary(body, month, cell, employees, known_mentions=None):
    year, number = map(int, month.split("-"))
    tables = list(re.finditer(r"<table\b[^>]*>.*?</table>", body, re.S))
    if len(tables) < 2 or "ночная смена" not in tables[0][0] or "1 смена" not in tables[1][0]:
        raise ValueError("Не найдены ожидаемые таблицы рабочих и выходных смен на сводной странице")
    people = {}
    for employee in employees:
        for key in (employee.get("id"), employee.get("slug")):
            if key:
                people[str(key)] = employee.get("fullName") or employee.get("fio") or str(key)
    rows = [(people[key], days) for key, days in cell.items() if key in people and isinstance(days, dict)]
    if not rows:
        raise ValueError("В опубликованном графике нет сотрудников для сводной страницы")
    # Сохраняем существующие упоминания пользователей там, где совпало полное имя.
    normalize = lambda text: re.sub(r"\s+", "", html.unescape(text)).casefold().replace("ё", "е")
    mentions = {}
    for link in re.findall(r"<ac:link\b[^>]*>.*?</ac:link>", tables[0][0] + tables[1][0], re.S):
        text = re.sub(r"<!\[CDATA\[(.*?)\]\]>", r"\1", link, flags=re.S)
        text = re.sub(r"<[^>]+>", "", text)
        if normalize(text):
            mentions[normalize(text)] = link

    mentions.update({normalize(name): value for name, value in (known_mentions or {}).items()})

    def names(day, symbols):
        return tuple(sorted({name for name, days in rows if days.get(str(day)) in symbols}))

    def content(values):
        return "<br/>".join(mentions.get(normalize(name), html.escape(name)) for name in values) or "—"

    def table(original, labels, values):
        opening = re.match(r"<table\b[^>]*>", original)[0]
        head = '<tr><th style="text-align: center;">Даты</th>' + "".join(
            '<th class="highlight-yellow" data-highlight-colour="yellow" style="text-align: center;">'
            + label + "</th>" for label in labels) + "</tr>"
        lines = ""
        for index, (label, cells) in enumerate(values):
            shade = "blue" if index == 0 else "green"
            color = "rgb(0,0,255)" if index == 0 else "rgb(51,153,102)"
            lines += '<tr><td style="text-align: center;"><span style="color: ' + color + ';"><strong>' + label + '</strong></span></td>'
            lines += ''.join('<td class="highlight-' + shade + '" data-highlight-colour="' + shade + '" style="text-align: center;">' + value + '</td>' for value in cells) + '</tr>'
        return opening + "<tbody>" + head + lines + "</tbody></table>"

    groups, weekends = [], []
    for day in range(1, calendar.monthrange(year, number)[1] + 1):
        symbols = {days.get(str(day)) for _, days in rows}
        if date(year, number, day).weekday() >= 5 or symbols & WEEKEND:
            weekends.append(day)
            continue
        if not symbols & WORK:
            continue
        pair = names(day, {"1"}), names(day, {"3"})
        monday = day - date(year, number, day).weekday()
        if groups and groups[-1][1] == day - 1 and groups[-1][2:] == (monday, pair):
            start, _, _, _ = groups[-1]
            groups[-1] = (start, day, monday, pair)
        else:
            groups.append((day, day, monday, pair))
    labels = [f"{start:02d}.{number:02d}" + (f"–{end:02d}.{number:02d}" if end != start else "")
              for start, end, _, _ in groups]
    weekday_table = table(tables[0][0], labels, [
        ("ночная смена", [content(pair[0]) for _, _, _, pair in groups]),
        ("вечерняя смена", [content(pair[1]) for _, _, _, pair in groups])])
    shifts = [("1 смена", {"I", "1!", "1"}), ("2 смена", {"II", "2!", "2Р", "2"})]
    if any(names(day, {"III", "3Р", "3"}) for day in weekends):
        shifts.append(("3 смена", {"III", "3Р", "3"}))
    values = []
    special_times = ["05:00–10:00", "08:00–13:00", "10:00–15:00"]
    for index, (label, symbols) in enumerate(shifts):
        cells = []
        for day in weekends:
            value = content(names(day, symbols))
            if number == 12 and day == 31 and value != "—":
                value += "<br/><strong>" + special_times[index] + "</strong>"
            cells.append(value)
        values.append((label, cells))
    weekend_table = table(tables[1][0], [f"{day:02d}.{number:02d}" for day in weekends], values)
    north = north_table(month, cell, employees, lambda name: content([name]), shade="yellow")
    if len(tables) > 2 and is_north_table(tables[2][0]):
        body = body[:tables[2].start()] + body[tables[2].end():]
    weekend_table += north
    for match, replacement in reversed(list(zip(tables[:2], [weekday_table, weekend_table]))):
        body = body[:match.start()] + replacement + body[match.end():]
    heading = re.compile(r"(<h3\b[^>]*>\s*<u>\s*<strong>)[А-ЯЁ]+\s+\d{4}(</strong>\s*</u>\s*</h3>)")
    body, count = heading.subn(lambda match: match[1] + f"{MONTHS[number]} {year}" + match[2], body, count=1)
    if not count:
        raise ValueError("Не найден заголовок месяца на сводной странице")
    return body
