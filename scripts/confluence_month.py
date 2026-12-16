"""Месячный график: оформление ноябрьского образца, данные выбранного месяца."""
import calendar
import html
import re
from datetime import date

from schedule_lines import weekly_lines, line_coverage_issues, coverage_message
from confluence_absences import KINDS as ABSENCE_KINDS, build_absences
from confluence_dates import build_dates
from confluence_workplaces import north_table
from confluence_elapsed import highlight_elapsed_days

MONTHS = ["", "ЯНВАРЬ", "ФЕВРАЛЬ", "МАРТ", "АПРЕЛЬ", "МАЙ", "ИЮНЬ", "ИЮЛЬ", "АВГУСТ", "СЕНТЯБРЬ", "ОКТЯБРЬ", "НОЯБРЬ", "ДЕКАБРЬ"]
OFF = {"О", "В", "Б", "X", "Х", "НВ", ""}
WEEKEND = {"I", "II", "III", "1!", "2!", "2Р", "3Р"}
WORKPLACE_SHIFTS = WEEKEND | {"1", "2", "3", "Д", "Ср", "Т", "Я"}
COLORS = {"1": "#0000ff", "3": "#ff6600", "Т": "#808000", "Ср": "#333333"}

ROLE_DESCRIPTIONS = {
    "SV": "Супервайзинг. Дежурит главный или ведущий специалист, либо AI.",
    "OLD": "Обработка небольших тикетов пользователей от самых старых к новым. При отсутствии задач — ALL.",
    "ALL": "Обработка всех задач от наивысшего приоритета к низшему.",
    "ЦО-С": "Обработка задач ЦО Северодвинска. При отсутствии задач — ALL.",
    "ЦО-А": "Обработка задач ЦО Архангельска. При отсутствии задач — ALL.",
    "С10": "Обработка сервисных задач. Назначается сотруднику со сменой с 10:00. При отсутствии задач — ALL.",
    "КС": "Корпоративная связь, делопроизводство и взаимодействие с контрагентами.",
    "UPR": "Оперативное управление ОТП и развитие. Роль главного и ведущих специалистов.",
    "RUK": "Стратегическое управление ОТП, развитие и управление персоналом.",
    "TN": "Обработка тикетов ООО МКК «Тания».",
}



def plain(value):
    return html.unescape(re.sub(r"<[^>]+>", "", value)).strip()


def norm(value):
    return re.sub(r"\s+", "", value).casefold().replace("ё", "е")


def template_people(template, employees, user_name=None):
    tables = re.findall(r"<table\b[^>]*>.*?</table>", template, re.S)
    mentions, ordered = {}, []
    for row in re.findall(r"<tr\b[^>]*>(.*?)</tr>", tables[0] if tables else "", re.S)[1:]:
        first = re.search(r"<(?:td|th)\b[^>]*>(.*?)</(?:td|th)>", row, re.S)
        if not first:
            continue
        keys = re.findall(r'ri:userkey="([^"]+)"', first[1])
        name = user_name(keys[0]) if keys and user_name else plain(first[1])
        matches = [e for e in employees if norm(e.get("fullName", "")) == norm(name)]
        if not matches and name:
            matches = [e for e in employees if e.get("fullName", "").split()[0].casefold() == name.split()[0].casefold()]
        if len(matches) != 1:
            continue
        employee = matches[0]
        if employee not in ordered:
            ordered.append(employee)
        if keys:
            mentions[employee["fullName"]] = '<ac:link><ri:user ri:userkey="' + html.escape(keys[0], quote=True) + '" /></ac:link>'
    ordered.extend(e for e in employees if e not in ordered)
    return ordered, mentions


def build_month(month, cell, employees, template="", user_name=None, schedule=None, flags=None, legend=None, occasions=None, mentions_template=""):
    year, number = map(int, month.split("-"))
    total_days = calendar.monthrange(year, number)[1]
    title = f"График на {MONTHS[number]} {year}г."
    tables = re.findall(r"<table\b[^>]*>.*?</table>", template, re.S)
    employees = [e for e in employees if any(str(e.get(k)) in cell for k in ("id", "slug"))]
    if not employees:
        raise ValueError("В графике нет известных сотрудников")
    ordered, mentions = template_people(template, employees, user_name)
    roles_mode = cell.get("__role_version") == 1
    if roles_mode and mentions_template:
        _, current_mentions = template_people(mentions_template, employees, user_name)
        mentions.update(current_mentions)
    person = lambda name: mentions.get(name, html.escape(name))
    # Точные стили известных обозначений берём из календарной таблицы образца.
    symbol_cells = {}
    date_cells = []
    if len(tables) > 1:
        calendar_rows = re.findall(r"<tr\b[^>]*>.*?</tr>", tables[1], re.S)
        if calendar_rows:
            date_cells = re.findall(r"<(?:td|th)\b[^>]*>.*?</(?:td|th)>", calendar_rows[0], re.S)[1:]
        # Номера в первой строке — даты, а не обозначения смен.
        for row in calendar_rows[1:]:
            for fragment in re.findall(r"<(?:td|th)\b[^>]*>.*?</(?:td|th)>", row, re.S)[1:]:
                symbol = plain(fragment)
                if symbol in OFF | WEEKEND | {"1", "2", "3", "Т", "Ср", "Д", "У", "К", "Я", "С"}:
                    symbol_cells.setdefault(symbol, fragment)

    def symbol_cell(symbol):
        absence = symbol in ABSENCE_KINDS or symbol == "Х"
        if absence:
            highlight = "grey"
        elif symbol in symbol_cells:
            return symbol_cells[symbol]
        else:
            highlight = {"I": "blue", "II": "yellow", "III": "green", "В": "grey"}.get(symbol)
        attrs = f' class="highlight-{highlight}" data-highlight-colour="{highlight}"' if highlight else ''
        style = 'text-align: center;'
        value = html.escape(symbol)
        if absence:
            value = f'<strong>{value}</strong>'
        elif symbol in COLORS:
            value = f'<span style="color: {COLORS[symbol]};">{value}</span>'
        return '<td' + attrs + ' style="' + style + '">' + value + '</td>'

    def row_for(employee):
        return cell.get(str(employee.get("id"))) or cell.get(str(employee.get("slug"))) or {}

    def table_open(index, width):
        opening = re.match(r"<table\b[^>]*>", tables[index])[0] if len(tables) > index else None
        return opening or f'<table class="wrapped relative-table" style="width: {width}%;">'

    summary_rows, calendar_rows = [], []
    weekend_total = 0
    for employee in ordered:
        name = employee.get("fullName") or employee.get("fio") or str(employee.get("id"))
        days = row_for(employee)
        symbols = [str(days.get(str(day)) or "") for day in range(1, total_days + 1)]
        night = sum(symbol in ("I", "1!") for symbol in symbols)
        day = sum(symbol in WEEKEND and symbol not in ("I", "1!") for symbol in symbols)
        weekend = night + day
        total = sum(symbol not in OFF for symbol in symbols)
        weekday = total - weekend
        weekend_total += weekend
        td = lambda value, color: f'<td style="text-align: center;"><span style="color: {color};">{value or "-"}</span></td>'
        summary_rows.append('<tr><td style="text-align: center;">' + person(name) + '</td>'
                            + td(weekday, "#003366") + td(night, "#0000ff") + td(day, "#008000")
                            + '<td style="text-align: center;"><u>' + str(weekend or "-") + '</u></td>'
                            + '<td style="text-align: center;"><strong>' + str(total) + '</strong></td></tr>')
        calendar_rows.append('<tr><th style="text-align: center;"><strong>' + person(name) + '</strong></th>'
                             + ''.join(symbol_cell(symbol) for symbol in symbols) + '</tr>')
    fixed = {"01-01", "01-02", "01-03", "01-04", "01-05", "01-06", "01-07", "01-08", "02-23", "03-08", "05-01", "05-09", "06-12", "11-04"}
    transfers = {2026: {"01-09", "03-09", "05-11", "12-31"}, 2027: {"02-22", "05-03", "05-10", "06-14", "11-05", "12-31"}}
    holidays = fixed | transfers.get(year, set())
    if month == "2027-01":
        holidays = holidays | {"01-09", "01-10"}
    rest = {day for day in range(1, total_days + 1) if date(year, number, day).weekday() >= 5 or f"{number:02d}-{day:02d}" in holidays}
    intro = f'<p><strong>Всего в этом месяце {total_days-len(rest)} рабочих дней и {len(rest)} выходных/праздничных дней.</strong></p>'
    special = [f"{day:02d}.{number:02d}" for day in range(1, total_days+1) if f"{number:02d}-{day:02d}" in holidays]
    intro += '<p><strong>Праздничные и перенесённые выходные: ' + (', '.join(special) or 'нет') + '.</strong></p>'
    short = [str(f['day']) for f in flags or [] if f.get('kind') == 'short']
    if short:
        intro += '<p><strong>Сокращённые дни: ' + ', '.join(short) + '.</strong></p>'
    intro += f'<p><strong>Выходных смен — {weekend_total}.</strong></p>'
    header = '<tr><th>ФИО</th>' + ''.join('<th style="text-align: center;">' + h + '</th>' for h in ['Раб.дней','Ночные вых.','Дневные вых.','Всего вых.см.','Всего смен']) + '</tr>'
    body = intro + table_open(0,57.3454) + '<tbody>' + header + ''.join(summary_rows) + '</tbody></table><p><br /></p>'
    body += build_dates(month, ordered, occasions, person, holidays)
    body += build_absences(month, cell, ordered, schedule, person)
    def date_header(day):
        # Используем оформление заголовка образца, сохраняя отдельный стиль выходных.
        sample = next((item for item in date_cells if item.startswith('<th') == (day in rest)), None)
        if sample:
            opening = re.match(r'<(?:td|th)\b[^>]*>',sample)[0]
            closing = '</th>' if sample.startswith('<th') else '</td>'
            value = f'<strong>{day}</strong>' if '<strong>' in sample else str(day)
            return opening + value + closing
        return f'<th class="highlight-red" data-highlight-colour="red" style="text-align: center;">{day}</th>'
    header = '<tr><th style="text-align: center;">ФИО</th>' + ''.join(date_header(day) for day in range(1,total_days+1)) + '</tr>'
    body += table_open(1,85.2632) + '<tbody>' + header + ''.join(calendar_rows) + '</tbody></table>'
    if '__assignments' in cell:
        issues = [] if roles_mode else line_coverage_issues(month, cell, employees)
        if issues:
            body += '<h3>Замечания по линиям</h3><ul>' + ''.join(
                '<li>' + html.escape(coverage_message(month, issue)) + '</li>' for issue in issues) + '</ul>'
        labels, lines = weekly_lines(month,cell,employees)
        line_header = '<tr><th></th>' + ''.join('<th class="highlight-red" data-highlight-colour="red" style="text-align: center;">' + html.escape(label) + '</th>' for label in labels) + '</tr>'
        line_rows = []
        line_labels = {}
        if len(tables) > 2:
            for row in re.findall(r"<tr\b[^>]*>.*?</tr>", tables[2], re.S)[1:]:
                first = re.search(r"<(?:td|th)\b[^>]*>.*?</(?:td|th)>", row, re.S)
                if first:
                    code = re.search(r"L\d(?:\.\d+)?", plain(first[0]))
                    if code and code[0] != "L1.2":
                        line_labels[code[0]] = first[0]
        for line, columns in lines:
            rendered = []
            for column in columns:
                values = []
                for value in column:
                    text = html.escape(value)
                    for name in sorted(mentions,key=len,reverse=True):
                        text = text.replace(html.escape(name),mentions[name])
                    values.append(text)
                rendered.append('<td style="text-align: center;">' + '<br/>'.join(values) + '</td>')
            label = line_labels.get(line, '<td style="text-align: center;"><strong><u>' + html.escape(line) + '</u></strong></td>')
            line_rows.append('<tr>' + label + ''.join(rendered) + '</tr>')
        heading = "РАСПРЕДЕЛЕНИЕ ПО РОЛЯМ" if roles_mode else "РАСПРЕДЕЛЕНИЕ ПО ЛИНИЯМ"
        body += f'<p><br /></p><h2>{heading}</h2>' + table_open(2,61.8576) + '<tbody>' + line_header + ''.join(line_rows) + '</tbody></table>'
    if "__workplaces" in cell:
        body += north_table(month, cell, ordered, person)
        places = cell["__workplaces"]
        shifts = cell.get("__assignments") or {}
        work_rows = []
        for employee in ordered:
            ids = {str(employee.get("id")), str(employee.get("slug"))}
            values = []
            for day in range(1, total_days + 1):
                key = str(day)
                site = places.get(key, {})
                if row_for(employee).get(key) not in WORKPLACE_SHIFTS:
                    value = "—"
                elif key in places and ids.intersection(shifts.get(key, {}).get("ЦО-А", ())):
                    value = "ЦО-А"
                elif ids.intersection(site.get("north", ())):
                    value = "ЦО-С"
                else:
                    value = "Дист."
                values.append("<td>" + value + "</td>")
            name = employee.get("fullName") or employee.get("fio") or str(employee.get("id"))
            work_rows.append("<tr><th>" + person(name) + "</th>" + "".join(values) + "</tr>")
        work_header = "<tr><th>Сотрудник</th>" + "".join(f"<th>{day}</th>" for day in range(1, total_days + 1)) + "</tr>"
        body += "<h3>Место работы</h3>" + table_open(1, 85.2632) + "<tbody>" + work_header + "".join(work_rows) + "</tbody></table>"
        body += "<p>ЦО-С — ЦО Северодвинск · ЦО-А — ЦО Архангельск · Дист. — дистанционно · — нет смены</p>"
    body += '<h3>Условные обозначения</h3>'
    if number == 1:
        body += "<p>1 и 2 января: X — общий выходной.</p>"
    for symbol, info in (legend or {}).items():
        if roles_mode and symbol == "Т":
            continue
        example = symbol_cell(symbol)
        if symbol in WEEKEND:
            body += '<table class="wrapped"><tbody><tr>' + example + '</tr></tbody></table>'
        else:
            example = re.sub(r'^<(?:td|th)\b[^>]*>|</(?:td|th)>$', '', example)
        body += '<p>' + (html.escape(symbol) if symbol in WEEKEND else example) + ' — ' + html.escape(info.get('title') or symbol)
        if info.get('time'):
            body += ', ' + html.escape(info['time'])
        if info.get('breaks'):
            body += '; технологические перерывы: ' + html.escape(', '.join(info['breaks']))
        if info.get('lunch'):
            body += '; обед: ' + html.escape(info['lunch'])
        elif info.get('time'):
            body += '; без обеда'
        body += '.</p>'
    if number == 12:
        body += '<p><strong>31 декабря:</strong> I — 05:00–10:00; II — 08:00–13:00; III — 10:00–15:00. Все три смены без обеда.</p>'
    if roles_mode:
        body += '<h4>Обозначения ролей</h4><ul>' + ''.join(
            f'<li><strong>{html.escape(code)}</strong> — {html.escape(info)}</li>'
            for code, info in ROLE_DESCRIPTIONS.items()) + '</ul>'
    return title, highlight_elapsed_days(body, month)
