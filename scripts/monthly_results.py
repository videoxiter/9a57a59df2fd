# -*- coding: utf-8 -*-
"""Расчёт и адресное изменение эталонных XLSX/DOCX без пересборки оформления."""
from __future__ import annotations

import copy
import io
import re
import uuid
import zipfile
from datetime import datetime, timezone
from decimal import Decimal, ROUND_CEILING, ROUND_HALF_UP
from pathlib import Path

try:
    from lxml import etree as ET
except ImportError:
    ET = None

KEYS = ("quality", "learnability", "initiative", "engagement", "discipline")
S = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
TC = "http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments"
NS = {"s": S, "w": W, "tc": TC}
MONTHS = ("январь", "февраль", "март", "апрель", "май", "июнь", "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь")
GENITIVE = ("января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря")
ACCUSATIVE = ("январь", "февраль", "март", "апрель", "май", "июнь", "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь")
# Не менять шкалу редакции 1 задним числом: новые правила требуют новой rulesVersion.
SCALE = ((150, 5000), (145, 4500), (140, 4000), (135, 3500), (130, 3000), (125, 2500), (120, 2000), (115, 1500), (110, 1000), (105, 500), (98, 0), (95, -250), (90, -500), (87, -1000), (80, -2500), (0, -5000))


def xml(data: bytes):
    if ET is None:
        raise RuntimeError("Для сохранения оформления файлов модулю агента нужен lxml")
    return ET.fromstring(data, ET.XMLParser(resolve_entities=False, no_network=True))


def packed(root) -> bytes:
    return ET.tostring(root, encoding="UTF-8", xml_declaration=True, standalone=True)


def numeric(value, default=None) -> Decimal | None:
    if value is None or value == "":
        return default
    result = Decimal(str(value))
    if not result.is_finite() or abs(result) > 100000000:
        raise ValueError("Недопустимое число")
    return result


def plain(value: Decimal) -> str:
    return format(value, "f").rstrip("0").rstrip(".") if "." in format(value, "f") else str(value)


def calculate(person: dict, draft: dict) -> dict:
    """Независимая от браузера проверка выплат и округления СЗ."""
    if draft.get("rulesVersion", 1) not in (1, 2):
        raise ValueError("Не поддерживается редакция правил расчёта")
    scores = [numeric(person.get(key)) for key in KEYS]
    mode = person.get("mode")
    avg = sum(scores) / 5 if all(v is not None for v in scores) else None
    if mode == "auto":
        if any(v is None or v < 0 or v > 10 or v != int(v) for v in scores):
            raise ValueError(person["name"] + ": нужны пять оценок от 0 до 10")
        percent = Decimal(50) + avg * 10
    elif mode == "manual":
        percent = numeric(person.get("percent"))
        if percent is None or percent < 0 or percent > 1000 or percent != int(percent):
            raise ValueError(person["name"] + ": укажите целый процент KPI")
    elif mode == "none":
        percent = None
    else:
        raise ValueError("Не выбран способ оценки KPI")
    kpi = Decimal(0) if percent is None else Decimal(next(pay for start, pay in SCALE if percent >= start))
    sla = numeric(draft.get("sla"))
    if sla is None or not 0 <= sla <= 100:
        raise ValueError("Укажите SLA от 0 до 100")
    sla_pay = Decimal(0 if person.get("beforeAdaptation") or sla < 80 else 500 if sla < 85 else 1000 if sla < 90 else 1500 if sla < 95 else 2000)
    rate = numeric(draft.get("shiftRate"))
    if rate is None or rate < 0:
        raise ValueError("Не указана ставка смены")
    def override(key: str, fallback: Decimal) -> Decimal:
        return numeric(person.get(key), fallback)
    unified = draft.get("rulesVersion", 1) == 2
    count = numeric(person.get("weekend_count")) if unified else None
    if unified and (count is None or count < 0 or count > 62 or count != int(count)):
        raise ValueError(person["name"] + ": укажите количество выходных смен от 0 до 62")
    night_count = numeric(person.get("weekend_night_count"), Decimal(0)) if unified else None
    if unified and (night_count < 0 or night_count > count or night_count != int(night_count)):
        raise ValueError("Некорректное распределение смен для Excel")
    weekend = override("weekend_override", count * rate) if unified else None
    night = night_count * rate if unified else None
    if unified and numeric(person.get("weekend_override")) is not None:
        night = (weekend * night_count / count).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP) if count else Decimal(0)
    result = {
        "avg": avg, "percent": percent,
        "night": night if unified else override("night_override", numeric(person.get("night_count"), Decimal(0)) * rate),
        "day": weekend - night if unified else override("day_override", numeric(person.get("day_count"), Decimal(0)) * numeric(person.get("day_rate"), rate)),
        "kpi": override("kpi_override", kpi), "sla": override("sla_override", sla_pay),
        "sale": Decimal(0), "extra": Decimal(0),
    }
    result["weekend"] = result["night"] + result["day"]
    for item in draft["items"]:
        if item.get("employee") != person["id"] or item.get("included") is False:
            continue
        amount = numeric(item.get("amount"))
        if amount is None:
            raise ValueError((item.get("key") or "Доплата") + ": сумма не назначена")
        if item.get("kind") == "tania" and item.get("minutes") is None:
            raise ValueError(item["key"] + ": не указаны трудозатраты")
        result["sale" if item["kind"] == "sale" else "extra"] += amount
    result["total"] = sum(result[k] for k in ("night", "day", "kpi", "sla", "sale", "extra"))
    if result["total"] < 0:
        raise ValueError(person["name"] + ": итог меньше нуля")
    divisor = numeric(draft.get("divisor"))
    if divisor is None or not 0 < divisor <= 1:
        raise ValueError("Недопустимый коэффициент СЗ")
    result["gross"] = (result["total"] / divisor).to_integral_value(rounding=ROUND_CEILING)
    return result


def duration(minutes: int) -> str:
    hours, mins = divmod(minutes, 60)
    def word(value: int, forms: tuple[str, str, str]) -> str:
        return forms[2 if 11 <= value % 100 <= 14 else 0 if value % 10 == 1 else 1 if 2 <= value % 10 <= 4 else 2]
    return " ".join(([f"{hours} {word(hours, ('час', 'часа', 'часов'))}"] if hours else []) +
                    ([f"{mins} {word(mins, ('минута', 'минуты', 'минут'))}"] if mins or not hours else []))


def shift_counts(person: dict, draft: dict) -> tuple[int, int]:
    if draft.get("rulesVersion", 1) == 2:
        night = person.get("weekend_night_count", 0) or 0
        return night, person["weekend_count"] - night
    return person.get("night_count", 0) or 0, person.get("day_count", 0) or 0


def item_text(item: dict) -> str:
    amount = numeric(item.get("amount"))
    if amount is None:
        raise ValueError("Не назначена сумма начисления")
    prefix = ("+" if amount >= 0 else "") + plain(amount) + " - "
    if item.get("textEdited"):
        text = re.sub(r"^\s*(?:[+-]?\d[\d\s]*(?:[.,]\d+)?|\[сумма не назначена\])\s*[-–—]\s*", "", item.get("text", ""))
        if not text.strip():
            raise ValueError("Не указано основание начисления")
        return prefix + text.strip()
    if item["kind"] == "sale":
        if not item.get("model") or numeric(item.get("price")) is None:
            raise ValueError("Для продажи нужны модель и цена сделки")
        inventory = f" ({item['inventory']})" if item.get("inventory") else ""
        return prefix + f"Продажа оборудования \"{item['model']}{inventory}\" за {plain(numeric(item['price']))} руб. - {item['key']}"
    if item["kind"] == "tania":
        mins = numeric(item.get("minutes"))
        if not item.get("work") or mins is None or mins < 0 or mins != int(mins):
            raise ValueError("Для «Тании» нужны выполненная работа и трудозатраты")
        office = f" на оф. \"{item['office']}\"" if item.get("office") else ""
        return prefix + f"ООО МКК \"Тания\" ({duration(int(item['minutes']))}) - {item['work']}{office} ({item['key']})"
    if not item.get("text", "").strip():
        raise ValueError("Не указано основание доплаты")
    return prefix + item["text"].strip()


def short_name(name: str) -> str:
    parts = name.split()
    if len(parts) < 2 or any("." in p for p in parts[1:]):
        return name
    return parts[0] + " " + "".join(p[0] + "." for p in parts[1:])


def patch_package(source: Path, changes: dict[str, bytes]) -> bytes:
    """Сохраняет содержимое каждой неизменяемой части ZIP побайтно."""
    output = io.BytesIO()
    with zipfile.ZipFile(source) as original, zipfile.ZipFile(output, "w") as target:
        for info in original.infolist():
            target.writestr(info, changes.get(info.filename, original.read(info.filename)))
    return output.getvalue()


def set_cell(row, column: str, value, formula: str | None = None):
    address = column + row.get("r")
    cell = row.find(f"s:c[@r='{address}']", NS)
    if cell is None:
        cell = ET.SubElement(row, f"{{{S}}}c", r=address)
    for child in list(cell):
        cell.remove(child)
    cell.attrib.pop("t", None)
    if formula:
        ET.SubElement(cell, f"{{{S}}}f").text = formula
    if isinstance(value, str):
        cell.set("t", "inlineStr")
        ET.SubElement(ET.SubElement(cell, f"{{{S}}}is"), f"{{{S}}}t").text = value
    elif value is not None:
        ET.SubElement(cell, f"{{{S}}}v").text = str(value)
    return cell


def export_xlsx(template: Path, draft: dict) -> bytes:
    with zipfile.ZipFile(template) as z:
        root = xml(z.read("xl/worksheets/sheet116.xml"))
        workbook = xml(z.read("xl/workbook.xml"))
        old = workbook.find("s:sheets/s:sheet[@name='10.2026 TP']", NS)
        if old is None:
            raise ValueError("Не найден рабочий лист октябрьского эталона")
        old.set("name", draft["month"][5:] + "." + draft["month"][:4] + " TP")
        calc = workbook.find("s:calcPr", NS)
        if calc is not None:
            calc.set("fullCalcOnLoad", "1")
        sheet_data = root.find("s:sheetData", NS)
        original_rows = {int(r.get("r")): copy.deepcopy(r) for r in sheet_data}
        for row in list(sheet_data):
            if int(row.get("r")) >= 3:
                sheet_data.remove(row)
        totals = {k: Decimal(0) for k in ("night", "day", "kpi", "sla", "sale", "extra", "total")}
        notes = []
        for i, person in enumerate(draft["people"], 3):
            last = i == len(draft["people"]) + 2
            sample = 3 if i == 3 else 13 if last else i if i < 13 else 4
            row = copy.deepcopy(original_rows[sample]); row.set("r", str(i))
            for cell in row:
                if cell.tag == f"{{{S}}}c":
                    cell.set("r", re.sub(r"\d+$", str(i), cell.get("r")))
            values = calculate(person, draft)
            set_cell(row, "A", short_name(person["name"]))
            unified = draft.get("rulesVersion", 1) == 2
            night_count, day_count = shift_counts(person, draft)
            set_cell(row, "C", night_count); set_cell(row, "E", day_count)
            for col, key in (("D", "night"), ("F", "day"), ("H", "kpi"), ("J", "sla"), ("K", "sale"), ("L", "extra")):
                cell_rate = numeric(person.get("day_rate"), numeric(draft["shiftRate"])) if key == "day" and not unified else numeric(draft["shiftRate"])
                manual = person.get("weekend_override") is not None if unified else person.get(key + "_override") is not None
                formula = f"{'C' if key == 'night' else 'E'}{i}*{cell_rate}" if key in ("night", "day") and not manual else None
                set_cell(row, col, values[key], formula); totals[key] += values[key]
            set_cell(row, "G", values["percent"] if values["percent"] is not None else "-")
            set_cell(row, "I", draft["sla"])
            set_cell(row, "M", values["total"], f"SUM(D{i},F{i},H{i},J{i},L{i},K{i})"); totals["total"] += values["total"]
            sheet_data.append(row)
            for col, sale in (("K", True), ("L", False)):
                items = [x for x in draft["items"] if x.get("employee") == person["id"] and x.get("included") is not False and (x["kind"] == "sale") == sale]
                if items:
                    notes.append((f"{col}{i}", ";\n\n".join(item_text(x).rstrip(";\n") for x in items)))
            if person["mode"] == "none":
                notes.append((f"G{i}", person.get("noKpiReason") or "На испытательном сроке"))
            for col, key in (("D", "night"), ("F", "day"), ("H", "kpi"), ("J", "sla")):
                reason = person.get("weekend_reason") if unified and key in ("night", "day") else person.get(key + "_reason")
                if reason:
                    amount = values[key]
                    notes.append((f"{col}{i}", ("+" if amount >= 0 else "") + plain(amount) + " - " + reason))
        end = len(draft["people"]) + 3
        row = copy.deepcopy(original_rows[14]); row.set("r", str(end))
        for cell in row:
            if cell.tag == f"{{{S}}}c": cell.set("r", re.sub(r"\d+$", str(end), cell.get("r")))
        set_cell(row, "A", "ИТОГО:")
        for col, key in (("D", "night"), ("F", "day"), ("H", "kpi"), ("J", "sla"), ("K", "sale"), ("L", "extra"), ("M", "total")):
            set_cell(row, col, totals[key], f"SUM({col}3:{col}{end - 1})")
        for col, key in (("C", "night_count"), ("E", "day_count")):
            counts = (shift_counts(p, draft)[0 if col == "C" else 1] for p in draft["people"])
            set_cell(row, col, sum(counts), f"SUM({col}3:{col}{end - 1})")
        percents = [calculate(p, draft)["percent"] for p in draft["people"] if p["mode"] != "none"]
        set_cell(row, "G", sum(percents) / len(percents) if percents else None, f"AVERAGE(G3:G{end - 1})" if percents else None)
        set_cell(row, "I", draft["sla"]); sheet_data.append(row)
        for old_index in sorted(k for k in original_rows if k > 14):
            row = copy.deepcopy(original_rows[old_index]); new_index = old_index + end - 14; row.set("r", str(new_index))
            for cell in row:
                if cell.tag == f"{{{S}}}c": cell.set("r", re.sub(r"\d+$", str(new_index), cell.get("r")))
            sheet_data.append(row)
        merges = root.find("s:mergeCells", NS)
        for merge in list(merges):
            if re.fullmatch(r"A\d+:B\d+", merge.get("ref")) and int(re.search(r"\d+", merge.get("ref"))[0]) >= 3:
                merges.remove(merge)
        for i in range(3, end + 1): ET.SubElement(merges, f"{{{S}}}mergeCell", ref=f"A{i}:B{i}")
        merges.set("count", str(len(merges)))
        root.find("s:dimension", NS).set("ref", f"A1:R{22 + end - 14}")
        changes = {"xl/worksheets/sheet116.xml": packed(root), "xl/workbook.xml": packed(workbook)}
        # Авторы tc={UUID} связывают обычный комментарий с современным обсуждением.
        legacy = xml(z.read("xl/comments111.xml")); threads = xml(z.read("xl/threadedComments/threadedComment118.xml"))
        authors = legacy.find("s:authors", NS); comments = legacy.find("s:commentList", NS)
        sample_comment = copy.deepcopy(comments[0]); sample_thread = copy.deepcopy(threads[0])
        for container in (authors, comments, threads):
            for child in list(container): container.remove(child)
        vml = xml(z.read("xl/drawings/vmlDrawing111.vml"))
        shapes = vml.findall("{urn:schemas-microsoft-com:vml}shape")
        sample_shape = copy.deepcopy(shapes[0])
        for shape in shapes: vml.remove(shape)
        for i, (address, text) in enumerate(notes):
            if len(text) > 32767:
                raise ValueError(f"Комментарий {address} превышает предел Excel; сократите расшифровку")
            uid = "{" + str(uuid.uuid4()).upper() + "}"
            ET.SubElement(authors, f"{{{S}}}author").text = "tc=" + uid
            comment = copy.deepcopy(sample_comment); comment.set("ref", address); comment.set("authorId", str(i))
            runs = comment.findall("s:text/s:r", NS)
            runs[0].find("s:t", NS).text = "Евгений Яковлев:"
            runs[1].find("s:t", NS).text = "\n" + text + "\n"
            comments.append(comment)
            thread = copy.deepcopy(sample_thread); thread.set("ref", address); thread.set("id", uid)
            thread.set("dT", datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"))
            thread.find("tc:text", NS).text = text + "\n"; threads.append(thread)
            shape = copy.deepcopy(sample_shape); shape.set("id", f"_x0000_s{1025+i}")
            data = shape.find("{urn:schemas-microsoft-com:office:excel}ClientData")
            col = ord(address[0]) - ord("A"); index = int(address[1:]) - 1
            for tag, value in (("Row", index), ("Column", col), ("Anchor", f"{col + 1}, 15, {index}, 2, {col + 4}, 15, {index + 5}, 4")):
                node = data.find("{urn:schemas-microsoft-com:office:excel}" + tag)
                if node is not None: node.text = str(value)
            vml.append(shape)
        changes.update({"xl/comments111.xml": packed(legacy), "xl/threadedComments/threadedComment118.xml": packed(threads), "xl/drawings/vmlDrawing111.vml": packed(vml)})
        if "xl/calcChain.xml" in z.namelist():
            chain = xml(z.read("xl/calcChain.xml")); active_sheet = None
            for cell in list(chain):
                active_sheet = cell.get("i", active_sheet)
                if active_sheet == "123": chain.remove(cell)
                elif cell.get("i") is None and active_sheet is not None: cell.set("i", active_sheet)
            changes["xl/calcChain.xml"] = packed(chain)
        return patch_package(template, changes)


def replace_paragraph(paragraph, text: str):
    nodes = paragraph.findall(".//w:t", NS)
    if not nodes:
        raise ValueError("В эталоне DOCX не найден текст")
    nodes[0].text = text
    for node in nodes[1:]: node.text = ""


def export_docx(template: Path, draft: dict) -> bytes:
    if not any(calculate(person, draft)["gross"] > 0 for person in draft["people"]):
        raise ValueError("В месяце нет ненулевых премий: служебная записка не требуется")
    with zipfile.ZipFile(template) as z:
        root = xml(z.read("word/document.xml"))
        table = root.find(".//w:tbl", NS)
        sample = copy.deepcopy(table.find("w:tr", NS))
        for row in list(table.findall("w:tr", NS)): table.remove(row)
        for person in draft["people"]:
            value = calculate(person, draft)["gross"]
            if value == 0: continue
            row = copy.deepcopy(sample); cells = row.findall("w:tc", NS)
            replace_paragraph(cells[0].find("w:p", NS), short_name(person["name"]))
            replace_paragraph(cells[1].find("w:p", NS), str(value)); table.append(row)
        date = datetime.strptime(draft["memoDate"], "%Y-%m-%d")
        for paragraph in root.findall(".//w:p", NS):
            text = "".join(paragraph.itertext())
            if "«30» октября 2026 г." in text:
                replace_paragraph(paragraph, f"«{date.day:02}» {GENITIVE[date.month-1]} {date.year} г.")
            elif "1. Премировать за октябрь 2026 г." in text:
                replace_paragraph(paragraph, f"1. Премировать за {ACCUSATIVE[int(draft['month'][5:])-1]} {draft['month'][:4]} г. следующих сотрудников отдела технической поддержки в размере:")
        return patch_package(template, {"word/document.xml": packed(root)})
