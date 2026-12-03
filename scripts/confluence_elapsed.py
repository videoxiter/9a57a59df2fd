"""Заливка наступивших дней только в заголовке календаря смен."""
import calendar
import html
import re
from datetime import date, datetime, timedelta, timezone


def moscow_today(now=None):
    now = now or datetime.now(timezone.utc)
    return now.astimezone(timezone(timedelta(hours=3))).date()


def _attribute(opening, name):
    match = re.search(r'\s' + name + r'''\s*=\s*(["'])(.*?)\1''', opening, re.I | re.S)
    return html.unescape(match[2]) if match else ""


def _header_color(cell, elapsed):
    match = re.match(r'<(?:td|th)\b[^>]*>', cell, re.I)
    opening = match[0]
    classes = _attribute(opening, "class").split()
    highlights = [value for value in classes if "highlight-" in value.lower()]
    color = _attribute(opening, "data-highlight-colour") or _attribute(opening, "data-highlight-color")
    declarations = [value.strip() for value in _attribute(opening, "style").split(";") if value.strip()]
    backgrounds = [value for value in declarations if value.split(":", 1)[0].strip().lower() in ("background", "background-color")]
    if elapsed and color == "red" and highlights and all(value.endswith("highlight-red") for value in highlights) and not backgrounds:
        return cell
    if not elapsed and not highlights and not color and not backgrounds:
        return cell
    classes = [value for value in classes if value not in highlights]
    declarations = [value for value in declarations if value not in backgrounds]
    opening = re.sub(r'''\s+(?:class|style|data-highlight-colou?r)\s*=\s*(["']).*?\1''', "", opening, flags=re.I | re.S)
    if elapsed:
        classes.append("highlight-red")
    attrs = ""
    if classes:
        attrs += ' class="' + html.escape(" ".join(classes), quote=True) + '"'
    if elapsed:
        attrs += ' data-highlight-colour="red"'
    if declarations:
        attrs += ' style="' + html.escape("; ".join(declarations) + ";", quote=True) + '"'
    return opening[:-1] + attrs + ">" + cell[match.end():]


def highlight_elapsed_days(body, month, today=None):
    """Требует одну полную сетку месяца; прочее содержимое сохраняет побайтово."""
    today = today or moscow_today()
    year, number = map(int, month.split("-"))
    total = calendar.monthrange(year, number)[1]
    candidates = []
    for table in re.finditer(r'<table\b[^>]*>.*?</table>', body, re.S | re.I):
        row = re.search(r'<tr\b[^>]*>.*?</tr>', table[0], re.S | re.I)
        if not row:
            continue
        cells = list(re.finditer(r'<(?:td|th)\b[^>]*>.*?</(?:td|th)>', row[0], re.S | re.I))
        text = [html.unescape(re.sub(r'<[^>]+>', "", cell[0])).strip() for cell in cells]
        if len(text) == total + 1 and "".join(text[0].split()).upper() == "ФИО" and text[1:] == list(map(str, range(1, total + 1))):
            candidates.append((table.start() + row.start(), row[0], cells))
    if len(candidates) != 1:
        raise ValueError("Не найдена единственная полная календарная сетка месяца")
    start, header, cells = candidates[0]
    for day in range(total, 0, -1):
        cell = cells[day]
        value = _header_color(cell[0], date(year, number, day) <= today)
        header = header[:cell.start()] + value + header[cell.end():]
    return body[:start] + header + body[start + len(candidates[0][1]):]
