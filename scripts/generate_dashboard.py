# -*- coding: utf-8 -*-
"""Собирает дашборд руководителя из разделов.

  /                 — Моя команда · Кто лучше · Заявки · Рейтинг по KPI
  /dynamics/        — Динамика команды (графики)
  /people/          — Специалисты (карточки)
  /duties/          — График отдела (смены и отпуска)
  /development/     — Развитие отдела

Секции берутся из уже свёрстанного index.html (маркеры по id), поэтому внешний вид
не дублируется. Запуск: python generate_dashboard.py
"""
import os
import re
import subprocess
import sys

from workspace_nav import workspace_nav

# вывод в консоли (Windows cp1251 не знает →)
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DASH = os.path.join(ROOT, "1bceb335668c")
SRC = os.path.join(DASH, "index.html")
SOURCE = os.path.join(ROOT, "scripts", "dashboard_source.html")   # неизменный исходник секций


def _version():
    """Версия для ?v=: короткий git-хеш, иначе время сборки (ручной инкремент не нужен)."""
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
# метка сборки для страниц: по ней они сами понимают, что пора перезагрузиться
try:
    with open(os.path.join(ROOT, "version.txt"), "w", encoding="utf-8", newline="") as _vf:
        _vf.write(V)
except Exception:
    pass

PAGES = [
    # Оперативная главная (план 24.11.2026): команда + уведомления + форма занесения.
    # Полный журнал часов — отдельной страницей «Журнал» (ссылка с главной).
    ("", "Моя команда", "users-three", ["home", "hr-sec", "hours-form"]),
    ("hours", "Журнал", "clock-counter-clockwise", ["hours"]),
    ("dynamics", "Динамика", "chart-line", ["top", "best", "rating", "dynamics"]),
    ("people", "Специалисты", "users-three", ["team"]),
    ("duties", "График отдела", "calendar-check", ["duties"]),
    ("development", "Развитие отдела", "rocket-launch", ["grow"]),
    ("settings", "Настройки", "sliders", ["settings"]),
    ("staff", "Админка", "identification-card", ["staff"]),
    ("results", "Итоги месяца", "receipt", ["monthly-results-sec"]),
    ("schedule", "График на месяц", "calendar-plus", ["schedule-sec"]),
]
NAV_LABEL = {"": "Моя команда", "hours": "Журнал", "dynamics": "Динамика", "people": "Специалисты", "duties": "График отдела", "development": "Развитие", "settings": "Настройки", "staff": "Админка", "schedule": "График на месяц", "results": "Итоги месяца"}

BEST_SECTION = '''  <!-- ===== КТО ЛУЧШЕ ===== -->
  <section class="section" id="best" style="padding-top:8px">
    <div class="wrap">
      <div class="section-head" data-reveal>
        <span class="kicker">Лучший результат</span>
        <h2>Кто лучше всех в этом месяце</h2>
        <p>Высший средний KPI по пяти метрикам. Нажми на имя — откроется персональная страница.</p>
      </div>
      <div class="best-card" id="best-card" data-reveal></div>
    </div>
  </section>
'''

DUTIES_SECTION = '''  <!-- ===== ГРАФИК ОТДЕЛА ===== -->
  <section class="section" id="duties">
    <div class="wrap">
      <div class="section-head" data-reveal>
        <span class="kicker">Смены</span>
        <h2>График отдела</h2>
        <p>Состав на сегодня и завтра с временем, перерывами и ролями — плюс отпуска по периодам.</p>
      </div>
      <div class="now-board" id="now-board" data-reveal></div>
      <div class="duty-board" id="duty-board" data-reveal></div>
    </div>
  </section>
'''


SCHEDULE_SECTION = '''  <!-- ===== ГРАФИК НА МЕСЯЦ ===== -->
  <section class="section" id="schedule-sec">
    <div class="wrap">
      <div class="section-head" data-reveal>
        <span class="kicker">Планирование</span>
        <h2>График на месяц</h2>
        <p>Пожелания сотрудников, сборка графика, ручные правки, публикация на сайт, выгрузка в Confluence и XLSX.</p>
      </div>
      <div id="schedule-app" data-reveal></div>
    </div>
  </section>
'''


def read_source():
    """Источник секций: первый прогон запоминает свёрстанный index.html, дальше читаем его."""
    if not os.path.exists(SOURCE):
        html = open(SRC, encoding="utf-8").read()
        open(SOURCE, "w", encoding="utf-8").write(html)
        print("источник секций сохранён:", SOURCE)
    return open(SOURCE, encoding="utf-8").read()


def split_sections(html):
    """Нарезает <section id="..."> … </section> с учётом вложенности."""
    out = {}
    for m in re.finditer(r'<section\b[^>]*\bid="([^"]+)"', html):
        sid, start = m.group(1), m.start()
        depth, i = 0, start
        while i < len(html):
            nxt_open = html.find("<section", i)
            nxt_close = html.find("</section>", i)
            if nxt_close < 0:
                break
            if 0 <= nxt_open < nxt_close:
                depth += 1
                i = nxt_open + 8
            else:
                depth -= 1
                i = nxt_close + 10
                if depth == 0:
                    out[sid] = html[start:i]
                    break
    return out


def build_pages():
    src = read_source()
    sections = split_sections(src)
    head_end = src.index("<body")
    head = src[:head_end]
    footer = src[src.index('<footer class="footer"'):src.index("</footer>") + len("</footer>")]

    sections["best"] = BEST_SECTION.strip()
    sections["duties"] = DUTIES_SECTION.strip()
    sections["schedule-sec"] = SCHEDULE_SECTION.strip()
    sections["monthly-results-sec"] = '<section class="section"><div class="wrap" id="monthly-results">Загружаем итоги месяца…</div></section>'

    for path, title, icon, ids in PAGES:
        depth = 0 if path == "" else 1
        # дашборд живёт в своём каталоге: до /assets — один уровень вверх, из подстраниц — два
        prefix = "../" if depth == 0 else "../../"
        page_head = head
        if not path:
            page_head = re.sub(r'main\.css\?v=[^&"]+', "main.css?v=delegate-20261211-center", page_head)
        if path == "schedule":
            page_head = re.sub(r'main\.css\?v=[^&"]+', "main.css?v=20261210-role-absence", page_head)
        if path == "results":
            page_head = head.replace('</head>', f'<link rel="stylesheet" href="{prefix}assets/css/monthly-results.css?v={V}&monthly=2"></head>')
        body = [page_head, '<body class="otp-shell" data-page="%s">' % (path or "home"), '<div class="bg-stage"></div>', '<div class="bg-grid"></div>']
        # шапка с разделами
        nav = []
        for p, label, ic, _ in PAGES:
            if p == path:
                href = "./"                        # текущий раздел
            elif p == "":
                href = "../index.html" if depth else "index.html"
            elif depth:
                href = "../" + p + "/"
            else:
                href = p + "/"
            nav.append((NAV_LABEL[p], "ph-" + ic, href, p == path))
        home = "../index.html" if depth else "index.html"
        body.append(workspace_nav(home, "ОТП", "Разделы руководителя", NAV_LABEL[path], nav))
        layout = "op-content" if depth else ""
        body.append(f'  <main id="workspace-content" class="{layout}" tabindex="-1">')
        if depth:
            body.append(f'    <div class="wrap op-page-head"><h1>{NAV_LABEL[path]}</h1></div>')
        for sid in ids:
            if sid in sections:
                body.append(sections[sid])
        body.append("  </main>")
        body.append("  " + footer)
        # скрипты: сначала библиотеки (без них графики и анимации не работают),
        # затем собственные модули
        for lib in ("gsap.min.js",
                    "ScrollTrigger.min.js",
                    "lenis.min.js",
                    "chart.umd.min.js"):
            body.append(f'  <script src="{prefix}assets/vendor/{lib}?v={V}"></script>')
        # данные (data.js) больше не публикуются: boot-dashboard загружает их
        # с сервера после входа администратора, затем подключает модули дашборда
        for js in ("themes.js", "cloud-config.js", "auth.js"):
            suffix = "&events=20261130&publication=1&monthly=1&shifts=20261201" if js == "auth.js" else ""
            body.append(f'  <script src="{prefix}assets/js/{js}?v={V}{suffix}"></script>')
        if path == "schedule":
            body.append(f'  <script src="{prefix}assets/js/calendar.js?v=20261222-north"></script>')
        body.append(f'  <script>window.OTP_BOOT = {{"prefix": "{prefix}", "v": "{V}"}};</script>')
        boot_version = "20261225-annual" if path == "development" else "20261222-all-roles" if path == "schedule" else "20261221-absence" if path else "20261224-perks"
        if path == "results":
            boot_version = "20261225-adaptation-sla"
        body.append(f'  <script src="{prefix}assets/js/boot-dashboard.js?v={boot_version}&live=20261130&l12=1&publication=1&monthly=2&shifts=20261201&exchange=20261221-roles"></script>')
        body.append("</body>\n</html>\n")

        out_dir = os.path.join(DASH, path) if path else DASH
        os.makedirs(out_dir, exist_ok=True)
        out_html = "\n".join(body)
        out_html = re.sub(r'(assets/css/[a-z]+\.css\?v=)\d+', r'\g<1>' + V, out_html)
        out_html = re.sub(r'(assets/css/main\.css\?[^"]*)', r'\1&shell=20261130-forms', out_html)
        out_html = out_html.replace("<title>Моя команда ОТП · Аналитика эффективности</title>",
                                    f"<title>Моя команда ОТП · {title}</title>") if depth else out_html
        # пути ассетов в подстраницах: уходим на уровень выше
        if depth:
            out_html = out_html.replace('"../assets/', '"../../assets/')
        open(os.path.join(out_dir, "index.html"), "w", encoding="utf-8").write(out_html)
        print(f"OK {path or '/'} → {os.path.join(out_dir, 'index.html')}")

    # заголовки у подстраниц
    for path, title, icon, ids in PAGES:
        if not path:
            continue
        f = os.path.join(DASH, path, "index.html")
        html = open(f, encoding="utf-8").read()
        html = re.sub(r"<title>.*?</title>", f"<title>Моя команда ОТП · {title}</title>", html, count=1)
        html = html.replace('name="description" content="Интерактивный дашборд эффективности отдела технической поддержки: KPI, динамика по месяцам, рейтинг и персональные страницы роста.">',
                            f'name="description" content="Моя команда ОТП · {title}">')
        open(f, "w", encoding="utf-8").write(html)


if __name__ == "__main__":
    build_pages()
