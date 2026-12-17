# -*- coding: utf-8 -*-
"""Выгрузка графика месяца в Confluence новой страницей (по образцу существующих).

Источник — опубликованный месяц из базы (RPC otp_schedule_for_agent).
Страница создаётся дочерней к «Графики рабочего времени» (57901080).
Если страница с таким названием уже есть — обновляется её содержимое.

Запуск:
  python scripts/publish_confluence_schedule.py --month 2026-12            # создать/обновить
  python scripts/publish_confluence_schedule.py --month 2026-12 --dry-run  # только собрать HTML
"""
import argparse
import html
import importlib.util
import json
import os
import re
import sys
import urllib.request
import urllib.parse

from schedule_lines import weekly_lines
from confluence_dates import load_occasions, update_dates_only
from confluence_summary import update_summary
from confluence_month import build_month, template_people, plain, MONTHS as MONTHS_UPPER
from task_progress import report, fail

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(os.environ.get("OTP_INPUT_ROOT", ROOT), "assets", "js", "data.js")
MARK = "window.OTP_DATA = "
MONTHS = ["", "Январь", "Февраль", "Март", "Апрель", "Май", "Июнь",
          "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"]

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

spec = importlib.util.spec_from_file_location("fc", os.path.join(ROOT, "scripts", "fetch_confluence.py"))
fc = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fc)


def cloud():
    return json.load(open(os.path.join(os.environ.get("OTP_INPUT_ROOT", ROOT), "scripts", "cloud.json"), encoding="utf-8"))


def rpc(name, body):
    c = cloud()
    req = urllib.request.Request(
        c["url"].rstrip("/") + "/rest/v1/rpc/" + name,
        data=json.dumps(body).encode(),
        headers={"apikey": c["key"], "Authorization": "Bearer " + c["key"],
                 "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read().decode() or "null")


def build_html(month, cell, employees, **options):
    return build_month(month, cell, employees, **options)


def summary_displays_month(body, month):
    heading = MONTHS_UPPER[int(month[5:])] + " " + month[:4]
    headings = re.findall(r"<h[1-6]\b[^>]*>.*?</h[1-6]>", body, re.S)
    return any(" ".join(plain(value).split()).upper() == heading for value in headings)


def resolve_mentions(client, employees, template, existing=""):
    """Дополняем образец только однозначными совпадениями полного имени."""
    _, known = template_people(template, employees, client.user)
    if existing:
        _, current = template_people(existing, employees, client.user)
        known.update(current)
    for employee in employees:
        name = employee.get("fullName", "").strip()
        if not name or name in known:
            continue
        surname = name.split()[0]
        if not re.fullmatch(r"[а-яА-ЯёЁ-]+", surname):
            continue
        try:
            query = urllib.parse.urlencode({"cql": f'user.fullname~"{surname}"', "limit": 100})
            result = client.get("/rest/api/search?" + query)
            if result.get("_links", {}).get("next"):
                continue
            users = [row.get("user") or {} for row in result["results"]]
            keys = {u["userKey"] for u in users if u.get("userKey") and u.get("type") == "known"
                    and u.get("displayName") == name}
            if len(keys) == 1:
                key = keys.pop()
                if client.user(key) == name:
                    known[name] = '<ac:link><ri:user ri:userkey="' + html.escape(key, quote=True) + '" /></ac:link>'
        except (OSError, ValueError, KeyError):
            print("Confluence: поиск упоминания недоступен, оставлено ФИО", file=sys.stderr)
    return known


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--month", required=True)
    mode = ap.add_mutually_exclusive_group()
    mode.add_argument("--dry-run", action="store_true")
    mode.add_argument("--dates-only", action="store_true", help="Обновить только важные даты существующей месячной страницы")
    ap.add_argument("--monthly-only", action="store_true", help="Обновить месячную страницу без изменения сводной")
    ap.add_argument("--summary-if-current", action="store_true", help="Обновить сводную, только если она показывает выбранный месяц")
    args = ap.parse_args()

    report("load", 10, "Чтение опубликованного графика из базы")
    res = rpc("otp_schedule_for_agent", {"p_month": args.month, "p_secret": cloud().get("agentSecret")})
    if not (res or {}).get("ok"):
        raise RuntimeError("Агенту не удалось прочитать опубликованный график")
    sch = (res or {}).get("schedule")
    if not sch:
        raise RuntimeError("Месяц не опубликован в базе. Сначала нажмите «Опубликовать».")

    raw = open(DATA, encoding="utf-8").read()
    payload = json.loads(raw[raw.index(MARK) + len(MARK):].strip().rstrip(";"))
    client = fc.Client() if not args.dry_run else None
    report("confluence_template", 20, "Чтение оформления месячного графика")
    template = client.body("452755676") if client else ""
    schedule = dict(payload.get("schedule") or {})
    schedule["vacations"] = dict(schedule.get("vacations") or {})
    years = {int(args.month[:4])}
    if args.month.endswith("-01"):
        years.add(int(args.month[:4]) - 1)
    if client:
        sources = {int(source["year"]): source for source in schedule.get("vacationYears", [])}
        sources.update(fc.vacation_pages(client))
        for year in years & sources.keys():
            schedule["vacations"][str(year)] = fc.parse_vacations(client, client.body(sources[year]["pageId"]), year)
    page = None
    existing = client.children(fc.SHIFTS_ROOT) if client else {}
    normalized = lambda value: "".join(value.casefold().split())
    expected_title = f"График на {MONTHS_UPPER[int(args.month[5:])]} {args.month[:4]}г."
    pid = next((value for name, value in existing.items() if normalized(name) == normalized(expected_title)), None)
    if pid and (args.dates_only or (sch.get("cell") or {}).get("__role_version") == 1):
        page = client.get(f"/rest/api/content/{pid}?expand=version,space,body.storage")
    employees = payload.get("employees") or []
    cell = sch.get("cell") or {}
    participants = [e for e in employees if any(str(e.get(k)) in cell for k in ("id", "slug"))]
    known_mentions = resolve_mentions(client, participants, template,
                                      page["body"]["storage"]["value"] if page else "") if client and not args.dates_only else {}
    title, body = build_html(args.month, sch.get("cell") or {}, payload.get("employees") or [],
                             template=template, user_name=client.user if client else None,
                             schedule=schedule, legend=fc.LEGEND,
                             occasions=load_occasions(os.environ.get("OTP_INPUT_ROOT", ROOT)),
                             known_mentions=known_mentions)

    if args.dry_run:
        out = os.path.join(ROOT, "downloads", f"confluence-{args.month}.html")
        os.makedirs(os.path.dirname(out), exist_ok=True)
        open(out, "w", encoding="utf-8").write(body)
        print("dry-run: HTML собран →", out)
        return 0

    report("confluence_monthly", 30, "Создание или обновление месячной страницы Confluence")
    headers = {"Authorization": "Basic " + client.auth, "Content-Type": "application/json",
               "Accept": "application/json"}

    def write_page(pid, title, body, page=None):
        if pid:
            page = page or client.get(f"/rest/api/content/{pid}?expand=version,space,body.storage")
            data = {"id": str(pid), "type": "page", "title": title,
                    "space": {"key": page["space"]["key"]},
                    "version": {"number": int(page["version"]["number"]) + 1}}
        else:
            data = {"type": "page", "title": title, "space": {"key": "RTFM"},
                    "ancestors": [{"id": str(fc.SHIFTS_ROOT)}]}
        data["body"] = {"storage": {"value": body, "representation": "storage"}}
        request = urllib.request.Request(f"{fc.BASE}/rest/api/content" + (f"/{pid}" if pid else ""),
                    data=json.dumps(data).encode(), headers=headers, method="PUT" if pid else "POST")
        with urllib.request.urlopen(request, timeout=90) as response:
            saved = json.loads(response.read().decode())
        # Повторное чтение подтверждает запись и даёт постоянную ссылку.
        verified = client.get(f"/rest/api/content/{saved['id']}?expand=version")
        if int(verified["version"]["number"]) < int(saved["version"]["number"]):
            raise RuntimeError("Confluence не подтвердил новую версию страницы")
        return f"{fc.BASE}/pages/viewpage.action?pageId={saved['id']}"

    if args.dates_only:
        if not page:
            raise RuntimeError("Для обновления важных дат нужна существующая месячная страница")
        body = update_dates_only(page["body"]["storage"]["value"], body)
    monthly_url = write_page(pid, page["title"] if page else title, body, page)
    if args.monthly_only or args.dates_only:
        report("done", 100, "Месячная страница Confluence обновлена", monthly=monthly_url)
        return 0
    report("confluence_summary", 65, "Обновление сводной страницы отдела", monthly=monthly_url)
    summary = client.get("/rest/api/content/10355157?expand=version,space,body.storage")
    if args.summary_if_current:
        if not summary_displays_month(summary["body"]["storage"]["value"], args.month):
            report("done", 100, "Месячная страница обновлена; сводная показывает другой месяц", monthly=monthly_url)
            return 0
    updated = update_summary(summary["body"]["storage"]["value"], args.month,
                             sch.get("cell") or {}, payload.get("employees") or [], known_mentions=known_mentions)
    summary_url = write_page("10355157", summary["title"], updated, summary)
    report("done", 100, "Месячная и сводная страницы Confluence обновлены", monthly=monthly_url, summary=summary_url)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as error:
        fail(error)
        sys.exit(2)
