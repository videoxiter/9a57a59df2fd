# -*- coding: utf-8 -*-
"""Обработка закрытой очереди итогов; никаких финансовых файлов в публичном Git."""
from __future__ import annotations

import argparse
import base64
import copy
import hashlib
import html
import json
import os
import re
import threading
import urllib.request
import zipfile
from pathlib import Path

import generate_data as legacy
from monthly_results import KEYS, MONTHS, calculate, export_docx, export_xlsx, item_text, numeric, xml
from task_progress import safe_error

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_TEMPLATES = Path(r"G:\LMStudio\VSCode\Projects\Сайт ОТП\Итоги за месяц\Октябрь 2026")
RESULT_FIELDS = ("history", "current", "avg", "rank", "growth_delta", "stars", "stars_delta", "starLog", "lvl", "stars_in_level", "bonuses", "strengths", "growth", "recommendations", "awards")


def lines(value: str) -> list[str]:
    return [html.escape(line.strip()) for line in (value or "").splitlines() if line.strip()]


def project(base: dict, draft: dict) -> dict:
    """Переиспользует правила наград; не переносит служебные заметки в кабинеты."""
    if not base or not base.get("employees"):
        raise ValueError("Не загружены исходные закрытые профили сайта")
    data = copy.deepcopy(base)
    by_id = {e["id"]: e for e in data["employees"]}
    month = draft["month"]
    included = {person["id"] for person in draft["people"]}
    for employee in data["employees"]:
        if employee["id"] not in included:
            employee["history"] = [row for row in employee["history"] if row["key"] != month]
    for person in draft["people"]:
        result = calculate(person, draft)
        if person["id"] == "admin" and person["id"] not in by_id:
            continue  # собственная строка руководителя входит в файлы, не в чужой кабинет
        if person["id"] not in by_id:
            raise ValueError(person["name"] + ": сначала создайте личные страницы сотрудника в админке")
        employee = by_id[person["id"]]
        existing = next((h for h in employee["history"] if h["key"] == month), {})
        row = dict(existing, key=month, month=legacy.month_label(month), bonus=float(result["total"]),
                   kpiPercent=float(result["percent"]) if result["percent"] is not None else None)
        row.update({key: int(person[key]) if person["mode"] == "auto" else None for key in KEYS})
        row["kpi"] = {key: row[key] for key in KEYS}
        row["avg"] = float(result["avg"]) if person["mode"] == "auto" else None
        row["money"] = []
        shift_rows = (("weekend", "Выходные смены (" + str(person.get("weekend_count", 0)) + ")"),) if draft.get("rulesVersion", 1) == 2 else (("night", "Выходные ночные смены"), ("day", "Выходные дневные смены"))
        for key, title in (*shift_rows, ("kpi", "Выполнение KPI месяца"), ("sla", "Выполнение SLA командой")):
            if key == "kpi" and result["percent"] is not None:
                title += f" ({result['percent']}%)"
            if key == "sla":
                title += f" ({draft['sla']}%)"
            row["money"].append({"amount": float(result[key]), "text": html.escape(person.get(key + "_reason") or title)})
        for item in draft["items"]:
            if item.get("employee") == person["id"] and item.get("included") is not False:
                reason = re.sub(r"^[+-]?[\d.]+\s*-\s*", "", item_text(item))
                row["money"].append({"amount": float(numeric(item["amount"])), "text": html.escape(reason)})
        row["positives"] = [{"text": text} for text in lines(person.get("positives"))]
        row["negatives"] = [{"text": text, "value": 0} for text in lines(person.get("negatives"))]
        row["strengths"] = [[text, "Отмечено руководителем за месяц"] for text in lines(person.get("positives"))]
        row["growth"] = legacy.growth_from_negatives(row["negatives"])
        row["mentor"] = lines(person.get("mentor"))
        row["planTxt"] = {"title": "План по итогам " + legacy.month_label(month),
                          "steps": [{"title": text, "text": "", "result": ""} for text in lines(person.get("recommendations"))]}
        row["recommendations"] = []
        if "stars_ot" in person:
            value = person["stars_ot"]
            if value is not None and (not isinstance(value, int) or abs(value) > 1000000000):
                raise ValueError("Решение по звёздам должно быть целым числом")
            if value and not person.get("stars_reason", "").strip():
                raise ValueError("Укажите основание решения по звёздам")
            row["stars_ot"] = value
            row["stars_reason"] = html.escape(person.get("stars_reason") or "")
        if "awardsText" in person:
            titles = [text.strip() for text in person["awardsText"].splitlines() if text.strip()]
            if any(title.lower() not in legacy.AWARD_BY_TITLE for title in titles):
                raise ValueError("Неизвестное название награды руководителя")
            row["awards_ot"] = titles
            row["awards"] = [a for a in row.get("awards", []) if not a.get("byBoss")]
        employee["history"] = sorted([h for h in employee["history"] if h["key"] != month] + [row], key=lambda h: h["key"])
    periods = sorted({h["key"] for e in data["employees"] for h in e["history"]} | {month})
    for employee in data["employees"]:
        history = {h["key"]: h for h in employee["history"]}
        employee["history"] = [history.get(m, {"key": m, "month": legacy.month_label(m), **{key: None for key in KEYS}, "bonus": None, "awards": []}) for m in periods]
    for i, _month in enumerate(periods):
        rated = [e for e in data["employees"] if e.get("status") != "left" and all(e["history"][i].get(k) is not None for k in KEYS)]
        rated.sort(key=lambda e: (-sum(e["history"][i][k] for k in KEYS), e["id"]))
        ranks = {e["id"]: rank for rank, e in enumerate(rated, 1)}
        for e in data["employees"]:
            row = e["history"][i]; row["rank"] = ranks.get(e["id"])
            # Сохраняем отдельно отмеченные руководителем награды при пересчёте.
            manual = set(legacy.MANUAL_AWARDS.get(e["id"], {}).get(row["key"], []))
            manual.update(a["id"] for a in row.get("awards", []) if a.get("byBoss"))
            row["awards"] = legacy.awards_for_row(e["history"], i, row["rank"], sorted(manual))
    for e in data["employees"]:
        history = e["history"]
        filled = [h for h in history if all(h.get(k) is not None for k in KEYS)]
        current = filled[-1] if filled else None
        e["current"] = {k: current[k] for k in KEYS} if current else None
        e["avg"] = sum(e["current"].values()) / 5 if current else None
        e["rank"] = current.get("rank") if current else None
        e["growth_delta"] = round(sum(filled[-1][k] - filled[-2][k] for k in KEYS) / 5, 2) if len(filled) >= 2 else 0
        total, delta, log = legacy.compute_stars(history, e["id"])
        e.update(stars=total, stars_delta=delta, starLog=log, lvl=max(1, min(legacy.MAX_LVL, 1 + total // 10)), stars_in_level=total % 10)
        latest = history[-1]
        e.update(bonuses=latest.get("money", []), strengths=latest.get("strengths", []), growth=latest.get("growth", []), recommendations=latest.get("recommendations", []), awards=legacy.accumulate_awards(history))
    profile, average = {}, {}
    members = [e for e in data["employees"] if e.get("status") != "left"]
    for i, m in enumerate(periods):
        values = [[e["history"][i].get(k) for k in KEYS] for e in members if all(e["history"][i].get(k) is not None for k in KEYS)]
        if values:
            profile[m] = [round(sum(v[j] for v in values) / len(values), 2) for j in range(5)]
            average[m] = round(sum(profile[m]) / 5, 2)
    return {"employees": {e["id"]: {k: e[k] for k in RESULT_FIELDS} for e in data["employees"]},
            "months": [legacy.month_label(m) for m in periods],
            "team": {"profileByMonth": profile, "avgByMonth": average, "memberCount": len(members), "updated": legacy.month_label(periods[-1])},
            "leaderboard": legacy.build_leaderboard(members)}


def rpc(config: dict, action: str, job: dict | None = None, data: dict | None = None):
    payload = {"p_secret": config["agentSecret"], "p_action": action,
               "p_id": job.get("id") if job else None, "p_lease": job.get("lease") if job else None, "p_data": data or {}}
    request = urllib.request.Request(config["url"].rstrip("/") + "/rest/v1/rpc/otp_monthly_agent",
                                     data=json.dumps(payload, ensure_ascii=False).encode(), method="POST",
                                     headers={"apikey": config["key"], "Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=120) as response:
        result = json.load(response)
    if not result.get("ok"):
        raise RuntimeError("Операция итогов отклонена: " + str(result.get("error")))
    return result


def file_payload(data: bytes, name: str, kind: str) -> dict:
    suffix = "spreadsheetml.sheet" if kind == "xlsx" else "wordprocessingml.document"
    return {"data": base64.b64encode(data).decode("ascii"), "name": name,
            "sha256": hashlib.sha256(data).hexdigest(), "mime": "application/vnd.openxmlformats-officedocument." + suffix}


def process(config: dict, templates: Path = DEFAULT_TEMPLATES) -> bool:
    job = rpc(config, "claim").get("job")
    if not job:
        return False
    stop = threading.Event()
    def heartbeat():
        while not stop.wait(30):
            try: rpc(config, "progress", job, {"message": "Проверяем файлы и кабинеты сотрудников"})
            except Exception: return  # основная операция всё равно проверяет владение заданием
    pulse = threading.Thread(target=heartbeat, daemon=True); pulse.start()
    try:
        snapshot = job["snapshot"]
        xlsx = next(templates.glob("Ежемесячные*.xlsx"), None)
        docx = next(templates.glob("Служебная*.docx"), None)
        if not xlsx or not docx:
            raise ValueError("Не найдены октябрьские эталоны XLSX и СЗ в папке итогов")
        projection = project(job["base"], snapshot)
        rpc(config, "progress", job, {"message": "Формируем таблицу и СЗ по октябрьским эталонам"})
        excel = export_xlsx(xlsx, snapshot)
        memo = export_docx(docx, snapshot) if any(calculate(p, snapshot)["gross"] > 0 for p in snapshot["people"]) else None
        for content in (excel, memo):
            if content is None:
                continue
            with zipfile.ZipFile(io_bytes(content)) as archive:
                if archive.testzip(): raise ValueError("Нарушена целостность выходного файла")
                for name in archive.namelist():
                    if name.endswith(".xml"): xml(archive.read(name))
        # Статический маршрут каждого получателя должен существовать до активации.
        lookup = {e["id"]: e for e in job["base"]["employees"]}
        for person in snapshot["people"]:
            if person["id"] == "admin": continue
            slug = lookup[person["id"]]["slug"]
            if not re.fullmatch(r"[a-zA-Z0-9_-]+", slug): raise ValueError("Некорректный адрес кабинета")
            url = "https://videoxiter.github.io/9a57a59df2fd/team/" + slug + "/"
            with urllib.request.urlopen(url, timeout=30) as response:
                page = response.read().decode("utf-8")
                if response.status != 200 or "OTP_BOOT" not in page: raise ValueError("Не готов маршрут личного кабинета")
        label = MONTHS[int(snapshot["month"][5:])-1].capitalize() + " " + snapshot["month"][:4]
        rpc(config, "finish", job, {"expectedEpoch": job["epoch"], "projection": projection, "files": {
            "xlsx": file_payload(excel, "Ежемесячные бонусы ИТ ОТП - " + label + ".xlsx", "xlsx"),
            "docx": file_payload(memo, "Служебная записка о начислении премии ФР - ОТП - " + label + ".docx", "docx") if memo else {"unavailable": "В месяце нет ненулевых премий: служебная записка не требуется"}}})
        print("Итоги месяца опубликованы, файлы доступны руководителю", flush=True)
        return True
    except Exception as error:
        rpc(config, "error", job, {"message": safe_error(str(error))})
        raise
    finally:
        stop.set(); pulse.join(timeout=2)


def io_bytes(data: bytes):
    import io
    return io.BytesIO(data)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--templates", type=Path, default=DEFAULT_TEMPLATES)
    args = parser.parse_args()
    config_path = Path(os.environ.get("OTP_INPUT_ROOT", ROOT)) / "scripts" / "cloud.json"
    with config_path.open(encoding="utf-8") as source:
        config = json.load(source)
    process(config, args.templates)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
