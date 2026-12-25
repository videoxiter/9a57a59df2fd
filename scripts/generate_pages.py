# -*- coding: utf-8 -*-
"""Генерирует персональные страницы сотрудника: набор разделов.

team/<slug>/           — Бонусы (KPI + денежная часть)
team/<slug>/lvl/       — Мой LVL
team/<slug>/awards/    — Награды
team/<slug>/growth/    — Мой рост («В разработке»)
team/<slug>/stats/     — Статистика
team/<slug>/rules/     — Правила (книга)

Каждая страница САМОДОСТАТОЧНА: содержит только данные своего сотрудника
(window.OTP_EMP), без ссылок на общий дашборд и без общего data.js.
Ссылки между разделами — только внутри своего набора (относительные).
"""
import copy
import json
import os
import subprocess
import sys

from workspace_nav import workspace_nav
from public_cloud_config import public_payload

# вывод в консоли (Windows cp1251 не знает → и ×)
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TEAM_DIR = os.path.join(ROOT, "team")
# payload страниц: вне публикуемых каталогов, загружается в базу скриптом publish_profiles.py
PROFILES_DIR = os.path.join(ROOT, "dist", "profiles")

SECTIONS = [
    ("start", "Стартовая", "ph-play-circle", "смена, перерывы, время"),
   ("poll", "Опрос", "ph-clipboard-text", "пожелания по графику"),
    ("bonus", "Бонусы", "ph-wallet", "KPI и денежная часть"),
    ("lvl", "Мой LVL", "ph-medal", "уровень и звёзды"),
    ("awards", "Награды", "ph-trophy", "полученные и справочник"),
    ("growth", "Мой рост", "ph-rocket-launch", "план развития"),
    ("graph", "Мой график", "ph-calendar-check", "смены, отпуска, часы"),
    ("stats", "Статистика", "ph-chart-line", "динамика и детализация"),
    ("income", "Карта доходов", "ph-coins", "из чего складывается доход"),
    ("rules", "Правила", "ph-book-open", "как всё устроено"),
    ("hours", "Журнал часов", "ph-clock-counter-clockwise", "начисления и списания"),
    ("links", "Ссылки", "ph-link", "сервисы и инструменты"),
    ("settings", "Настройки", "ph-sliders", "тема, фон и анимация"),
]


def _schedule_for(emp, sched):
    """Срез графика для страницы сотрудника: смены, линии, отпуска, легенда."""
    if not sched:
        return None
    # В schedule.people поле slug — это внутренний id сотрудника (khasanov), а не
    # хеш-слаг страницы (114778baa83f). Ищем по id, иначе ФИО не находится и смены
    # теряются (у Хасанова в графике «Радион», в профиле «Родион»).
    eid = emp.get("id") or emp.get("slug")
    fio = None
    for p in sched.get("people", []):
        if p.get("slug") == eid or p.get("fio") == emp.get("fullName"):
            fio = p["fio"]
            break
    if not fio:
        fio = emp.get("fullName")
    return {
        "generated": sched.get("generated"),
        "legend": sched.get("legend", {}),
        "fio": fio,
        "slug": eid,
        "people": [{"fio": p["fio"], "slug": p.get("slug"), "surname": p.get("surname")}
                   for p in sched.get("people", [])],
        "months": sched.get("months", {}),
        "vacations": sched.get("vacations", {}),
        "vacationYears": sched.get("vacationYears", []),
    }


def load_data():
    raw = open(os.path.join(ROOT, "assets", "js", "data.js"), encoding="utf-8").read()
    start = raw.index("window.OTP_DATA = ") + len("window.OTP_DATA = ")
    payload = raw[start:].strip().rstrip(";")
    return public_payload(json.loads(payload))


TEMPLATE = """<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>__TITLE__</title>
  <meta name="robots" content="noindex">
  <link rel="icon" type="image/svg+xml" href="__PREFIX__assets/img/favicon.svg">
  <link href="__PREFIX__assets/css/fonts.css?v=__V__" rel="stylesheet">
  <link rel="stylesheet" href="__PREFIX__assets/vendor/phosphor/regular/style.css">
  <link rel="stylesheet" href="__PREFIX__assets/vendor/phosphor/fill/style.css">
  <link rel="stylesheet" href="__PREFIX__assets/vendor/phosphor/bold/style.css">
  <link rel="stylesheet" href="__PREFIX__assets/css/main.css?v=__V__&calendar=__CALENDAR_V__&shell=20261130-forms&reminders=20261203__DELEGATE_QUERY__">
  <link id="otp-shift-css" rel="stylesheet" href="__PREFIX__assets/css/shift-requests.css?v=20261203-visible">
</head>
<body class="otp-shell" data-profile="__ID__" data-section="__SECTION__">
  <div class="bg-stage"></div>
  <div class="bg-grid"></div>
__SECNAV__
  <main class="wrap op-profile-content" id="workspace-content" tabindex="-1">
    <div id="root"></div>
  </main>
  <footer class="footer">
    <div class="wrap footer-inner">
      <div>
        <div style="font-weight:600;color:var(--text)">Мои результаты</div>
        <div style="margin-top:4px">__FULLNAME__</div>
      </div>
      <div class="footer-nav">
        <a class="btn btn-ghost" href="__HOME__"><i class="ph ph-house"></i> На главную</a>
        <a class="btn btn-ghost" href="javascript:history.length>1?history.back():location.href='__HOME__'"><i class="ph ph-arrow-left"></i> Назад</a>
      </div>
    </div>
  </footer>
  <script>
    window.OTP_EMP = null;                /* данные придут с сервера после входа */
    window.OTP_SECTION = "__SECTION__";
    window.OTP_NAV = __OTP_NAV__;
    window.OTP_BOOT = {"slug": "__SLUG__", "prefix": "__PREFIX__", "v": "__V__"};
  </script>
  <script src="__PREFIX__assets/vendor/gsap.min.js?v=__V__"></script>
  <script src="__PREFIX__assets/vendor/ScrollTrigger.min.js?v=__V__"></script>
  <script src="__PREFIX__assets/vendor/lenis.min.js?v=__V__"></script>
  <script src="__PREFIX__assets/vendor/chart.umd.min.js?v=__V__"></script>
  <script src="__PREFIX__assets/js/cloud-config.js?v=__V__"></script>
  <script src="__PREFIX__assets/js/common.js?v=__V__"></script>
  <script src="__PREFIX__assets/js/auth.js?v=__V__&login=20261222&events=20261130&shifts=20261201&messages=20261217-guard__STATUS_QUERY__"></script>
  <script src="__PREFIX__assets/js/cloud.js?v=__V__"></script>
  <script src="__PREFIX__assets/js/themes.js?v=__V__"></script>
  <script src="__PREFIX__assets/js/boot-profile.js?v=20261222-delivery&calendar=__CALENDAR_V__&events=20261130&live=20261130&monthly=1&shifts=20261201&bonus=20261201&reminders=20261203&exchange=20261221-roles&actions=20261207b&notices=20261221-absence__STATUS_QUERY____DELEGATE_QUERY____OUTBOX_QUERY__"></script>
</body>
</html>
"""

START_PLACEHOLDER = """<div id="root">
      <div role="status" style="padding:48px 0">
        <p id="otp-start-info">Загружаем стартовую страницу…</p>
        <button type="button" class="btn btn-primary" onclick="location.reload()">Повторить сейчас</button>
      </div>
    </div>
    <script>
      setTimeout(function () {
        var info = document.getElementById("otp-start-info");
        if (info && !window.OTP_START_BOOT && !document.querySelector(".auth-gate")) {
          info.textContent = "Не удалось запустить страницу. Проверьте соединение и повторите загрузку.";
          try { localStorage.setItem("otp_start_boot_error", String(Date.now())); } catch (_) {}
        }
      }, 10000);
    </script>"""


def start_markup(html):
    """Только стартовая. Не ждать библиотеки диаграмм и анимации до входа."""
    html = html.replace('<div id="root"></div>', START_PLACEHOLDER)
    html = html.replace('&messages=20261217-guard', '&messages=20261217-guard&start=20261223-400')
    html = html.replace('boot-profile.js?v=20261222-delivery', 'boot-profile.js?v=20261223-411')
    return ''.join(line for line in html.splitlines(keepends=True)
                   if not ('<script src=' in line and 'assets/vendor/' in line))


def _version():
    """Версия для ?v= в ссылках на ассеты: короткий git-хеш (кэш сбрасывается сам).
    Если git недоступен — время сборки. Ручной инкремент больше не нужен."""
    try:
        h = subprocess.check_output(["git", "rev-parse", "--short", "HEAD"],
                                    cwd=ROOT, text=True, stderr=subprocess.DEVNULL).strip()
        if h:
            return h
    except Exception:
        pass
    import datetime
    return datetime.datetime.now().strftime("%Y%m%d%H%M")


V = _version()
# метка сборки: страницы сверяют её с version.txt и сами обновляются
try:
    with open(os.path.join(ROOT, "version.txt"), "w", encoding="utf-8", newline="") as _vf:
        _vf.write(V)
except Exception:
    pass

# Турнирная таблица команды (данные коллег) отдаётся только этим сотрудникам.
# У остальных в payload её нет вовсе — ни в разметке, ни в исходнике страницы.
# Руководитель (Яковленков) уволен и своих страниц не имеет; доска остаётся у Фролова.
BOARD_IDS = {"frolov"}


def secnav_html(rel, active, secs=None):
    links = []
    for key, label, icon, _ in (secs or SECTIONS):
        href = (rel or "./") if key == "bonus" else rel + key + "/"
        links.append((label, icon, href, key == active))
    current = next(label for label, _, _, is_current in links if is_current)
    return workspace_nav(rel or "./", "Мои результаты", "Личные разделы", current, links)


def main():
    # публичные параметры облака нужны странице ещё до входа (RPC входа)
    try:
        subprocess.run([sys.executable, os.path.join(ROOT, "scripts", "make_cloud_config.py")],
                       cwd=ROOT, check=False)
    except Exception:
        pass
    data = load_data()
    calendar_path = os.path.join(ROOT, "scripts", "employee_occasions.json")
    calendar = []
    if os.path.exists(calendar_path):
        with open(calendar_path, encoding="utf-8") as source:
            calendar = json.load(source)
        for occasion in calendar:
            birthday = occasion.get("birthday")
            if birthday and len(birthday) == 10:
                occasion["birthday"] = birthday[5:]
    os.makedirs(TEAM_DIR, exist_ok=True)
    n = 0
    made = 0
    for e in data["employees"]:
        if e.get("status") == "left":
            print(f"  - {e['fullName']}: уволен, страницы не генерируются")
            continue
        made += 1
        emp = copy.deepcopy(e)
        # «Учебные материалы» убраны со страниц — не тащим их в payload
        emp.pop("literature", None)
        emp.pop("resources", None)
        emp_data = {
            "calendarOccasions": calendar,
            "meta": data["meta"],
            "metrics": data["metrics"],
            "awardsCatalog": data["awardsCatalog"],
            "rules": data.get("rules", {}),
            "bonusRules": data.get("bonusRules", []),
            "links": data.get("links", []),
            "months": data["months"],
            "totalEmployees": len(data["employees"]),
            "team": data.get("team", {}),
            # турнирная таблица — только тем, кто есть в BOARD_IDS (см. выше)
            "leaderboard": data.get("leaderboard", []) if e["id"] in BOARD_IDS else [],
            "employee": emp,
            "hrRules": data.get("hrRules", {}),
            "incomeRules": data.get("incomeRules", {}),
            # база часов и флаг «показатели не позволяют списание» — только тем, кто и так
            # видит журнал всего отдела (canManage), иначе колонка «Остаток» смешала бы людей
            "hoursBaseInfo": {e2.get("slug", e2["id"]): {"base": e2.get("hours_base", 0)}
                              for e2 in data["employees"]} if e.get("canManage") else {},
            # кому доступен отчёт по рабочему времени (руководитель и главный специалист)
            "employeesList": [{"slug": e2.get("slug", e2["id"]), "name": e2["fullName"]}
                              for e2 in data["employees"] if e2.get("status") != "left"] if e.get("canManage") else [],
            "schedule": _schedule_for(emp, data.get("schedule")),
            # дорожная карта развития — только своя (соседние на страницу не попадают)
            "roadmap": (data.get("roadmaps") or {}).get(e.get("slug", e["id"])),
        }
        payload = json.dumps(emp_data, ensure_ascii=False)
        slug = e.get("slug", e["id"])
        # payload не попадает в HTML: кладём в dist/profiles и потом загружаем в базу
        # (scripts/publish_profiles.py), страница отдаёт данные только после входа
        os.makedirs(PROFILES_DIR, exist_ok=True)
        with open(os.path.join(PROFILES_DIR, slug + ".json"), "w", encoding="utf-8", newline="") as f:
            f.write(payload)
        base = os.path.join(TEAM_DIR, slug)
        # «Журнал часов» — у всех, но сотрудник видит только свои записи
        secs = list(SECTIONS)
        for key, label, icon, _ in secs:
            depth = 1 if key == "bonus" else 2
            prefix = "../../" if depth == 1 else "../../../"
            rel = "" if depth == 1 else "../"
            home = "./" if depth == 1 else "../"
            nav = {k: ((rel or "./") if k == "bonus" else rel + k + "/") for k, _, _, _ in secs}
            html = (TEMPLATE
                    .replace("__PREFIX__", prefix)
                    .replace("__V__", V)
                    .replace("__CALENDAR_V__", "20261216-north-visible" if key in ("start", "graph") else "20261130")
                    .replace("__STATUS_QUERY__", "&status=20261211" if key == "start" else "")
                    .replace("__DELEGATE_QUERY__", "&delegate=20261211-center" if key == "start" else "")
                    .replace("__OUTBOX_QUERY__", "&outbox=20261211&poll=20261216-load" if key == "start" else "")
                    .replace("__ID__", e["id"])
                    .replace("__SECTION__", key)
                    .replace("__SECNAV__", secnav_html(rel, key, secs))
                    .replace("__HOME__", home)
                    .replace("__SLUG__", slug)
                    .replace("__OTP_NAV__", json.dumps(nav, ensure_ascii=False))
                    .replace("__TITLE__", f'Мои результаты · {label} · {e["shortName"]}')
                    .replace("__FULLNAME__", e["fullName"]))
            if key == "start":
                html = start_markup(html)
            elif key in ("lvl", "awards", "bonus", "rules"):
                html = html.replace("boot-profile.js?v=20261222-delivery", "boot-profile.js?v=20261225-annual")
            elif key == "hours":
                html = html.replace("boot-profile.js?v=20261222-delivery", "boot-profile.js?v=20261224-perks")
            elif key == "graph":
                html = html.replace('<div id="root"></div>', '<div id="root"><p class="muted" role="status" style="padding:60px 0">Загружаем график…</p></div>')
                html = html.replace("boot-profile.js?v=20261222-delivery", "boot-profile.js?v=20261222-graph")
                html = html.replace("auth.js?v=" + V + "&login", "auth.js?v=" + V + "&graph=20261222&login")
            out_dir = base if key == "bonus" else os.path.join(base, key)
            os.makedirs(out_dir, exist_ok=True)
            with open(os.path.join(out_dir, "index.html"), "w", encoding="utf-8") as f:
                f.write(html)
            n += 1
        print(f"  OK team/{slug}/ + {len(secs) - 1} разделов")
    print(f"\nГотово: {n} страниц ({made} сотрудников × {len(SECTIONS)} разделов, изолированы, без ссылок на дашборд)")


if __name__ == "__main__":
    main()
