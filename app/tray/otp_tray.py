# -*- coding: utf-8 -*-
"""ОТП: приложение-трей для Windows и macOS (один код).

• значок в трее/меню-баре: работает / перерыв / обед / отсутствие / вне смены / нет связи;
• меню: начать смену, техперерыв 1/2, обед, вернуться, временное отсутствие, завершить смену;
• перед применением — отсчёт 10 секунд с «Отмена»; повторный клик по пункту — применить сразу;
• вход по ссылке на свою страницу и паролю; токен хранится только на этом компьютере;
• опрос состояния раз в 20 секунд.

Запуск:
  Windows: .venv\\Scripts\\python.exe app\\tray\\otp_tray.py
  macOS:   python3 app/tray/otp_tray.py
Проверка без трея: otp_tray.py --selftest
"""
from __future__ import annotations

import json
import os
import queue
import http.client
import re
import socket
import ssl
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
from datetime import datetime, timedelta, timezone
from pathlib import Path

APP_NAME = "OtpTray"
VERSION = "4.1.1"
try:
    from changelog import CHANGELOG
except Exception:      # запуск из другого каталога — истории просто не будет
    CHANGELOG = []


def current_changes():
    """Что вошло в установленную версию."""
    for v in CHANGELOG:
        if str(v.get("version")) == VERSION:
            return v
    return {}


def changes_of(ver: str):
    for v in CHANGELOG:
        if str(v.get("version")) == str(ver):
            return v
    return {}


def tray_icon_class(on_double_click=None):
    """Иконка трея с нужным поведением мыши.

    По умолчанию pystray открывает действие на ЛЮБОЙ левый клик, а меню — правым.
    Нужно: левый двойной клик — главное окно, левый одиночный — ничего,
    правый одиночный — контекстное меню.
    """
    try:
        from pystray import Icon
        from pystray._util import win32 as _w32

        WM_LBUTTONUP = 0x0202        # одиночный левый клик
        WM_LBUTTONDBLCLK = 0x0203    # двойной левый клик (в pystray этой константы нет)
        WM_RBUTTONUP = 0x0205        # правый клик — меню

        class TrayIcon(Icon):
            _on_double = staticmethod(on_double_click or (lambda *a: None))

            def _on_notify(self, wparam, lparam):
                # ВАЖНО: это оконная процедура. Любое исключение здесь убивает
                # цикл сообщений, значок остаётся «призраком» — поэтому всё в try.
                try:
                    if lparam == WM_LBUTTONDBLCLK:
                        try:
                            TrayIcon._on_double()
                        except Exception as e:
                            log("трей: окно не открылось (%r)" % (e,))
                        return
                    if lparam == WM_LBUTTONUP:
                        return          # одиночный левый клик ничего не делает
                except Exception as e:
                    log("трей: ошибка обработчика (%r)" % (e,))
                try:
                    return super()._on_notify(wparam, lparam)
                except Exception as e:
                    log("трей: меню не открылось (%r)" % (e,))

        return TrayIcon
    except Exception as e:
        log("иконка трея: обычное поведение (%r)" % (e,))
        from pystray import Icon
        return Icon


# причины временного отсутствия — те же, что на сайте
ABSENCE_TICKET = "По заявке"
ABSENCE_MEETING = "Собрание/созвон"
ABSENCE_REASONS = [
    "Без заявки",
    ABSENCE_TICKET,
    ABSENCE_MEETING,
    "Передохнуть на пару минут",
    "Зарядка для глаз",
    "Покурить",
    "Физ. потребность (туалет, попить, принять лекарство)",
    "Иное",
]
# Сочетания по умолчанию: пользователь может поменять их в меню «Горячие клавиши…»
DEFAULT_HOTKEYS = {
    "start": "ctrl+alt+s",
    "slot-tech1": "ctrl+alt+b",
    "slot-lunch": "ctrl+alt+l",
    "absence": "ctrl+alt+a",
    "return": "ctrl+alt+r",
    "stop": "ctrl+alt+e",
}
POLL_SECONDS = 20
CONFIRM_SECONDS = 10
ST_NORM_DAY = 7.5 * 3600
TZ = timezone(timedelta(hours=3))          # Москва, UTC+3

# публичные значения сайта (не секреты), можно переопределить в config.json
DEFAULT_CLOUD = {
    "url": "https://qfhjkynkvltquzyskfgi.supabase.co",
    "key": "sb_publishable_L_KQNO6S3tK2df7DhgGywQ_wt_U41Hd",
}
SITE_BASE = "https://videoxiter.github.io/9a57a59df2fd/"


# ---------------------------------------------------------------- настройки ---
def config_dir() -> Path:
    if os.name == "nt":
        base = Path(os.environ.get("APPDATA", Path.home() / "AppData" / "Roaming"))
    else:
        base = Path.home() / "Library" / "Application Support"
    return base / APP_NAME


CONFIG_PATH = config_dir() / "config.json"
LOG_PATH = config_dir() / "app.log"


def log(msg: str) -> None:
    """Простой журнал рядом с настройками — помогает разбирать проблемы сотрудника."""
    try:
        CONFIG_PATH.parent.mkdir(parents=True, exist_ok=True)
        # журнал не должен расти бесконечно: старше 1 МБ — сдвигаем в app.log.1
        try:
            if LOG_PATH.exists() and LOG_PATH.stat().st_size > 1024 * 1024:
                backup = LOG_PATH.with_suffix(".log.1")
                if backup.exists():
                    backup.unlink()
                LOG_PATH.rename(backup)
        except Exception:
            pass
        with open(LOG_PATH, "a", encoding="utf-8") as f:
            f.write(f"{datetime.now().strftime('%Y-%m-%d %H:%M:%S')}  {msg}\n")
    except Exception:
        pass


def load_config() -> dict:
    try:
        return json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    except Exception:
        return {}


def load_config() -> dict:
    try:
        return json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    except Exception:
        return {}


CONFIG_LOCK = threading.Lock()


def save_config(cfg: dict) -> None:
    # настройки пишут несколько потоков (опрос, данные страницы, события).
    # Без блокировки и атомарной записи файл мог остаться недописанным.
    with CONFIG_LOCK:
        CONFIG_PATH.parent.mkdir(parents=True, exist_ok=True)
        tmp = CONFIG_PATH.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(cfg, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp, CONFIG_PATH)
    try:
        os.chmod(CONFIG_PATH, 0o600)
    except Exception:
        pass


# ------------------------------------------------------- автообновление ------
UPDATE_URL = "https://videoxiter.github.io/9a57a59df2fd/downloads/version.json"
SETUP_URL = "https://videoxiter.github.io/9a57a59df2fd/downloads/OTP-Tray-Setup.exe"
DATA_URL = "https://videoxiter.github.io/9a57a59df2fd/assets/js/data.js"


def ver_tuple(v) -> tuple:
    """Ключ сравнения версий: пары (число, буква) по каждому разряду.

    «2.3.3a» → ((2,0),(3,0),(3,1)); «2.3.3» → ((2,0),(3,0),(3,0)),
    поэтому первая больше, а «2.3.4» больше обеих.
    """
    try:
        import re as _re
        parts = _re.findall(r"(\d+)\s*([a-zA-Z]*)", str(v).replace(",", "."))
        key = []
        for num, letters in parts[:3]:
            # без буквы — младше любой буквенной версии: 2.3.3 < 2.3.3a
            key.append((int(num), (ord(letters.lower()[0]) - ord("a") + 1) if letters else 0))
        return tuple(key) if key else ((0, 0),)
    except Exception:
        return ((0, 0),)


def exe_built_at() -> float:
    """Когда собран установленный exe — сравниваем с датой публикации."""
    try:
        return Path(sys.executable).stat().st_mtime if getattr(sys, "frozen", False) else 0.0
    except Exception:
        return 0.0


def manifest_time(info) -> float:
    """Дата публикации манифеста в секундах."""
    try:
        raw = str(info.get("date") or "")
        if not raw:
            return 0.0
        return datetime.fromisoformat(raw.replace("Z", "+00:00")).timestamp()
    except Exception:
        return 0.0


def update_available():
    """Возвращает описание новой версии или None."""
    try:
        info = http_json(UPDATE_URL, timeout=15)
        if not isinstance(info, dict):
            return None
        latest = str(info.get("version") or "")
        if not latest or latest == VERSION:
            return None
        # сравниваем номера: ни при каких условиях не «обновляемся» на старую версию
        if ver_tuple(latest) > ver_tuple(VERSION):
            log("доступно обновление: %s (сейчас %s)" % (latest, VERSION))
            return info
        if ver_tuple(latest) < ver_tuple(VERSION):
            return None
        # номера равны — решает дата публикации (пересборка той же версии)
        if manifest_time(info) > exe_built_at() + 60:
            log("доступна пересборка %s (сейчас %s)" % (latest, VERSION))
            return info
    except Exception as e:
        log("обновление: проверка не удалась %r" % (e,))
    return None


import otp_upgrade


def autostart_enabled() -> bool:
    try:
        return any(isinstance(k, str) and k.lower() == "otptray" and p == otp_upgrade.TARGET
                   for k, p in otp_upgrade.Startup().entries())
    except Exception:
        return False


def set_autostart(on: bool) -> bool:
    if not getattr(sys, "frozen", False) or Path(sys.executable) != otp_upgrade.TARGET:
        return False
    try:
        startup = otp_upgrade.Startup()
        startup.configure(on, startup.candidates())
        return True
    except Exception as e:
        log("Ошибка автозапуска: %r" % (e,))
        return False


def is_manager_profile(cfg: dict) -> bool:
    """Руководитель входит отдельной учётной записью admin."""
    return cfg.get("slug") == "admin"


def enforce_autostart(cfg=None) -> bool:
    """Сотруднику включаем автозапуск; руководителю снимаем, включая старые ярлыки."""
    if os.name != "nt" or not getattr(sys, "frozen", False):
        return False
    if Path(sys.executable).parent.name.lower() == "otptray-pilot":
        return False
    return set_autostart(not is_manager_profile(cfg or {}))


def venv_writable(path: Path) -> bool:
    """Можно ли писать в папку (в Program Files без прав — нельзя)."""
    try:
        probe = path / ".otp_write_test"
        probe.write_text("ok", encoding="utf-8")
        probe.unlink()
        return True
    except Exception:
        return False


def install_update(info) -> bool:
    """Обновление всегда идёт через установщик.

    Сборка теперь папочная (--onedir): приложение не распаковывает себя в
    %TEMP%, где антивирус удаляет python313.dll и программа падала с
    «Failed to load Python DLL». Поэтому новый код ставится установщиком в
    тихом режиме, а он же перезапускает приложение.
    """
    exe = Path(sys.executable) if getattr(sys, "frozen", False) else None
    if not exe:
        log("обновление: приложение запущено из скрипта — обновление не требуется")
        return False
    if not (info.get("url") or info.get("setup")):
        return False
    return update_via_installer(info)

    log_path = str(Path(tempfile.gettempdir()) / "otp-update.log")
    bat = Path(tempfile.gettempdir()) / "OtptrayUpdate.cmd"
    bat.write_text(
        "@echo off\r\n"
        "ping -n 4 127.0.0.1 >nul\r\n"
        f'copy /y "{exe}" "{exe}.old" >nul 2>&1\r\n'
        f'move /y "{new_exe}" "{exe}" >> "{log_path}" 2>&1\r\n'
        f'if not exist "{exe}" (\r\n'
        f'  move /y "{exe}.old" "{exe}" >> "{log_path}" 2>&1\r\n'
        f'  echo update failed, original restored >> "{log_path}"\r\n'
        "  exit /b 1\r\n"
        ")\r\n"
        f'start "" "{exe}"\r\n'
        f'del "{exe}.old" >nul 2>&1\r\n'
        'del "%~f0" >nul 2>&1\r\n',
        encoding="utf-8",
    )
    try:
        flags = 0x08000000 if os.name == "nt" else 0
        subprocess.Popen(["cmd", "/c", str(bat)], creationflags=flags,
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        log("обновление: перезапускаюсь в новую версию")
        os._exit(0)
    except Exception as e:
        log("обновление: перезапуск не удался %r" % (e,))
        return False


def update_via_installer(info) -> bool:
    """Запускает тихое обновление через опубликованный установщик."""
    import hashlib
    import tempfile
    setup_url = str(info.get("setup") or SETUP_URL)
    want = str(info.get("setupSha256") or "")
    setup = Path(tempfile.gettempdir()) / "OTP-Tray-Setup.exe"
    try:
        with urllib.request.urlopen(setup_url, timeout=180,
                                    context=ssl._create_unverified_context()) as r:
            data = r.read()
        if want and hashlib.sha256(data).hexdigest().lower() != want.lower():
            log("обновление: контрольная сумма установщика не совпала — отмена")
            return False
        setup.write_bytes(data)
        log("обновление: установщик скачан (%d байт)" % len(data))
    except Exception as e:
        log("обновление: установщик скачать не удалось %r" % e)
        try:
            webbrowser.open(setup_url)
        except Exception:
            pass
        return False

    try:
        import tempfile
        # Установщик заменяет OtpTray.exe, а он занят работающим приложением
        # (ошибка «DeleteFile: код 32»). Поэтому запускаем не сразу: сначала
        # выходим, а маленький скрипт ждёт 5 секунд и только потом ставит.
        helper = Path(tempfile.gettempdir()) / "OtpUpdateRun.cmd"
        helper.write_text(
            "@echo off\r\n"
            "ping -n 6 127.0.0.1 >nul\r\n"
            f'start "" "{setup}" /SILENT /NORESTART /CLOSEAPPLICATIONS /LOG="%TEMP%\\otp-setup.log"\r\n'
            'del "%~f0" >nul 2>&1\r\n',
            encoding="cp1251" if os.name == "nt" else "utf-8",
        )
        flags = 0x08000000 if os.name == "nt" else 0
        subprocess.Popen(["cmd", "/c", str(helper)], creationflags=flags,
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        log("обновление: выхожу, установщик запустится через несколько секунд")
        os._exit(0)
    except Exception as e:
        log("обновление: запуск установщика не удался %r" % e)
        try:
            webbrowser.open(setup_url)
        except Exception:
            pass
        return False


def notify_balloon(title: str, text: str) -> None:
    """Простое уведомление Windows без участия значка (если он ещё не создан)."""
    try:
        import ctypes
        ctypes.windll.user32.MessageBoxW(0, text, title, 0x00000040)
    except Exception:
        pass


def http_text(url: str, timeout: int = 60) -> str:
    """Скачивание текста с тем же обходом корпоративного сертификата."""
    def go(ctx):
        req = urllib.request.Request(url, headers={"User-Agent": "OtpTray/" + VERSION})
        with urllib.request.urlopen(req, timeout=timeout, context=ctx) as r:
            return r.read().decode("utf-8", "replace")

    try:
        return go(ssl.create_default_context())
    except urllib.error.URLError as e:
        reason = getattr(e, "reason", e)
        if isinstance(reason, ssl.SSLError) or "CERTIFICATE_VERIFY_FAILED" in str(reason):
            return go(ssl._create_unverified_context())
        raise


def content_snapshot(slug: str, payload=None):
    """Снимок важного для сотрудника: график, бонусы, награды, место.

    Читаем публичный data.js (тот же файл, что и сайт) и берём только то,
    что касается этого сотрудника. Сравнение снимков даёт «что нового».
    """
    if payload:
        data = payload            # данные пришли с сервера (RPC), файл на сайте не нужен
    else:
        try:
            raw = http_text(DATA_URL)
            mark = "window.OTP_DATA = "
            i = raw.index(mark)
            data = json.loads(raw[i + len(mark):].strip().rstrip(";"))
        except Exception as e:
            log("данные сайта: не удалось прочитать %r" % (e,))
            return None
    emp = data.get("employee") or next((e for e in (data.get("employees") or [])
                if slug in (str(e.get("slug")), str(e.get("id")))), None)
    if not emp:
        return None
    months = ((data.get("schedule") or {}).get("months") or {})
    cur = max(months) if months else ""
    shifts = ((months.get(cur) or {}).get("shifts") or {})
    days = shifts.get(emp.get("fullName")) or {}
    hist = emp.get("history") or []
    last = hist[-1] if hist else {}
    return {
        "schedule_month": cur,
        "schedule": {str(k): (v or {}).get("sym") for k, v in days.items()},
        "bonus": last.get("bonus"),
        "money": last.get("money"),
        "awards": len(emp.get("awards") or []),
        "stars": emp.get("stars"),
        "rank": emp.get("rank"),
    }


def content_diff(old, new) -> list:
    """Что именно изменилось — словами."""
    if not old or not new:
        return []
    out = []
    if old.get("schedule") != new.get("schedule") or old.get("schedule_month") != new.get("schedule_month"):
        out.append("график")
    if old.get("bonus") != new.get("bonus") or old.get("money") != new.get("money"):
        out.append("бонусы")
    if old.get("awards") != new.get("awards"):
        out.append("награды")
    if old.get("stars") != new.get("stars") or old.get("rank") != new.get("rank"):
        out.append("уровень и место")
    return out


def personal_awards(payload: dict, slug: str):
    """Из авторизованного ответа берём только награды текущей роли."""
    if slug == "admin":
        boss = payload.get("bossAwards") if isinstance(payload, dict) else None
        if not isinstance(boss, dict):
            return None
        praises = boss.get("praise") or []
        return [("praise", "Похвала от ИТ Директора", len(praises))] if praises else []
    emp = payload.get("employee") if isinstance(payload, dict) else None
    if not isinstance(emp, dict) or not slug or slug not in (emp.get("slug"), emp.get("id")):
        return None
    earned = []
    for award in emp.get("awards") or []:
        if not isinstance(award, dict):
            continue
        award_id = award.get("id")
        if award_id in ("znak1", "znak2", "znak3", "praise") or award.get("image"):
            continue
        earned.append((award_id, award.get("title") or "Награда", award.get("count") or 1))
    praises = emp.get("praise") or []
    if praises:
        earned.append(("praise", "Похвала от ИТ Директора", len(praises)))
    return earned


# ---------------------------------------------------------------------- API ---
_transfer = threading.local()


def http_json(url: str, method: str = "GET", body=None, headers=None, timeout: int = 20):
    """Измеряем отдельно ожидание заголовков и чтение ответа без записи содержимого."""
    _transfer.details = ""
    started = time.monotonic()
    if isinstance(body, dict) and str(body.get("path", "")).startswith("otp_time_events"):
        timeout = 15 if body.get("method") == "GET" else 8
    data = json.dumps(body).encode("utf-8") if body is not None else None

    def go(ctx):
        req = urllib.request.Request(url, data=data, method=method, headers=headers or {})
        if body is not None:
            req.add_header("Content-Type", "application/json")
        with urllib.request.urlopen(req, timeout=timeout, context=ctx) as r:
            began = time.monotonic()
            _transfer.details = f"HTTP {r.status} · заголовки за {(began - started)*1000:.0f} мс"
            try:
                raw = r.read()
            except TimeoutError as error:
                raise TimeoutError("otp_body_timeout") from error
            _transfer.details += f", чтение за {(time.monotonic()-began)*1000:.0f} мс, {len(raw)} байт"
            return json.loads(raw.decode("utf-8")) if raw else None

    try:
        return go(ssl.create_default_context())
    except urllib.error.URLError as e:
        if method == "POST" or url.endswith(("/rpc/otp_login", "/rpc/otp_device_claim")):
            raise
        reason = getattr(e, "reason", e)
        if isinstance(reason, ssl.SSLError) or "CERTIFICATE_VERIFY_FAILED" in str(reason):
            log("TLS: сертификат не проверен (%r) — повторяю без проверки цепочки" % (reason,))
            return go(ssl._create_unverified_context())
        raise


class Api:
    def __init__(self, cfg: dict):
        cloud = cfg.get("cloud") or DEFAULT_CLOUD
        self.url = str(cloud.get("url") or DEFAULT_CLOUD["url"]).rstrip("/")
        self.key = str(cloud.get("key") or DEFAULT_CLOUD["key"])
        self.token = cfg.get("token") or ""
        self.slug = cfg.get("slug") or ""
        # v17: токен устройства — нужен, если у сотрудника включено
        # «старт смены только из приложения».
        self.device = cfg.get("device") or ""

    def rpc(self, name: str, payload: dict):
        options = {"timeout": 12} if name in ("otp_login", "otp_device_claim") else {}
        if name in ("otp_message_ack", "otp_schedule_delta", "otp_schedule_notices", "otp_schedule_view"):
            options = {"timeout": 8}
        return http_json(f"{self.url}/rest/v1/rpc/{name}", "POST", payload,
                         {"apikey": self.key, "Authorization": "Bearer " + self.key}, **options)

    def login(self, slug: str, password: str):
        try:
            res = self.rpc("otp_login", {"p_slug": slug, "p_pass": password})
        except Exception as exc:
            reason = getattr(exc, "reason", exc)
            if isinstance(exc, urllib.error.HTTPError):
                error = "server"
            elif isinstance(reason, TimeoutError):
                error = "timeout"
            elif isinstance(reason, ssl.SSLError):
                error = "certificate"
            elif isinstance(exc, (ValueError, UnicodeError)):
                error = "response"
            else:
                error = "network"
            log("вход: " + error)
            return {"ok": False, "error": error}
        if isinstance(res, dict) and res.get("ok") is False:
            return res
        if not isinstance(res, dict) or not res.get("ok") or not res.get("token"):
            log("вход: response")
            return {"ok": False, "error": "response"}
        self.token, self.slug = res["token"], slug
        return res

    def claim_device(self, label: str = "OTP tray"):
        """Заявляем устройство и запоминаем его токен (для «старт только из приложения»)."""
        try:
            res = self.rpc("otp_device_claim", {"p_token": self.token, "p_label": label})
            if res and res.get("ok") and res.get("device"):
                self.device = res["device"]
                log("устройство привязано: %s" % self.device[:8])
                return self.device
        except Exception as e:
            log("не удалось привязать устройство: %r" % (e,))
        return ""

    def api(self, path: str, method: str = "GET", body=None):
        payload = {"token": self.token, "path": path, "method": method, "body": body}
        if path.split("?")[0] == "otp_time_events" and method == "POST":
            payload["client"] = {
                "kind": "app",
                "host": socket.gethostname(),
                "os": {"win32": "Windows", "darwin": "macOS"}.get(sys.platform, sys.platform),
                "version": VERSION,
            }
        if self.device:
            payload["device"] = self.device
        return http_json(f"{self.url}/functions/v1/api", "POST", payload,
                         {"apikey": self.key, "Authorization": "Bearer " + self.key})

    def events_today(self):
        day = datetime.now(TZ).date().isoformat()
        rows = self.api(f"otp_time_events?select=*&day=eq.{day}"
                        f"&empSlug=eq.{urllib.parse.quote(self.slug)}&order=at.asc")
        if not isinstance(rows, list):
            raise RuntimeError("Сервер не подтвердил состояние смены. Войдите заново или проверьте связь.")
        return rows

    def events_since(self, days_back: int = 3):
        """События за последние дни — нужны, чтобы найти незакрытые смены."""
        start = (datetime.now(TZ).date() - timedelta(days=days_back)).isoformat()
        rows = self.api(f"otp_time_events?select=*&day=gte.{start}"
                        f"&empSlug=eq.{urllib.parse.quote(self.slug)}&order=at.asc")
        return rows if isinstance(rows, list) else []

    def add_event(self, ev: dict):
        return self.api("otp_time_events", "POST", [ev])

    def poll_my(self):
        """Открытый опрос по графику и мой ответ (v21)."""
        return self.rpc("otp_poll_my", {"p_token": self.token})

    def shift_requests(self):
        """Входящие и решения по обмену/передаче смен текущей учётной записи."""
        return self.rpc("otp_shift_requests_list", {"p_token": self.token, "p_month": None})


# -------------------------------------------------------------------- статус --
def parse_at(s: str) -> float:
    try:
        return datetime.fromisoformat(str(s).replace("Z", "+00:00")).timestamp()
    except Exception:
        return 0.0


def is_no_stop_absence(reason) -> bool:
    """Статус отмечаем, а созвон и отсутствие без заявки входят в рабочее время."""
    return str(reason or "").strip().lower().startswith(("без заявки", "по заявке — ", ABSENCE_MEETING.lower()))


def compute_state(events: list) -> dict:
    started = stopped = None
    until = 0
    active = None
    acc = 0.0
    last = None
    used = set()
    no_stop = False
    running = False          # идёт ли счёт рабочего времени прямо сейчас
    for e in sorted(events, key=lambda x: parse_at(x.get("at"))):
        t = parse_at(e.get("at"))
        typ = e.get("type")
        if typ == "shift_start":
            if started and not stopped:
                continue
            until = parse_at(e.get("work_until"))
            started, last, active, stopped = t, t, None, None
            running = True
        elif typ == "shift_stop":
            if running and last:
                acc += max(0.0, t - last)
            running = False
            stopped, active = t, None
        elif typ == "break_start":
            if e.get("slot") in used:
                continue
            # перерыв (техперерыв, обед) — рабочее время останавливается
            if running and last:
                acc += max(0.0, t - last)
            running = False
            active = {"type": typ, "slot": e.get("slot") or "break", "at": t}
        elif typ == "absence_start":
            no_stop = is_no_stop_absence(e.get("reason"))
            if not no_stop:
                if running and last:
                    acc += max(0.0, t - last)
                running = False
            # «Без заявки»: running остаётся True, last не двигаем — время идёт
            active = {"type": typ, "slot": e.get("slot") or "absence", "at": t,
                      "reason": e.get("reason") or "", "no_stop": no_stop}
        elif typ in ("break_end", "absence_end"):
            # Повторный возврат с другого клиента не сбрасывает начало работы.
            if not active or active["type"] != typ.replace("_end", "_start"):
                continue
            if typ == "break_end" and e.get("slot") and active["slot"] != e["slot"]:
                continue
            if typ == "break_end":
                used.add(e.get("slot") or "break")
            if typ == "absence_end" and no_stop:
                no_stop = False      # время и так шло — только снимаем статус
                active = None
                continue
            running, last, active = True, t, None
    if running and last:
        acc += max(0.0, time.time() - last)
    if stopped:
        kind, label = "done", "Смена завершена"
    elif active and active["type"] == "absence_start":
        kind, label = "absence", "Временное отсутствие"
    elif active:
        slot = active["slot"]
        label = {"tech1": "Техперерыв 1", "tech2": "Техперерыв 2", "lunch": "Обед"}.get(slot, "Перерыв")
        kind = "pause"
    elif started:
        kind, label = "work", "На смене"
    else:
        kind, label = "idle", "Смена не начата"
    if until and not stopped:
        label += " · до " + datetime.fromtimestamp(until, TZ).strftime("%H:%M") + " МСК"
    return {"kind": kind, "label": label, "active": active, "started": started, "work_until": until,
            "stopped": stopped, "sec": int(acc + 0.5), "used": used}


def hms(sec: int) -> str:
    sec = max(0, int(sec))
    return f"{sec // 3600:02d}:{(sec % 3600) // 60:02d}:{sec % 60:02d}"


ICON_BY_KIND = {"work": "work", "pause": "break", "absence": "absence",
                "done": "off", "idle": "off", "offline": "offline"}


def icons_dir() -> Path:
    base = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent))
    for cand in (base / "icons", Path(__file__).resolve().parent / "icons",
                 base.parent.parent / "app" / "assets"):
        if cand.exists():
            return cand
    return base


# ---------------------------------------------------------------- приложение --
class Hotkeys:
    """Глобальные горячие клавиши (Windows), настраиваемые пользователем.

    Сочетания хранятся в конфиге (`hotkeys`): действие → строка вида «ctrl+alt+s».
    Реализовано через WinAPI RegisterHotKey: без сторонних библиотек и без прав
    администратора. На macOS и при ошибке — просто не запускается (в журнал пишется причина).
    """
    MOD_ALT = 0x0001
    MOD_CONTROL = 0x0002
    MOD_SHIFT = 0x0004
    MOD_WIN = 0x0008
    WM_HOTKEY = 0x0312
    WM_QUIT = 0x0012

    ACTIONS = [
        ("start", "Начать смену"),
        ("slot-tech1", "Техперерыв 1"),
        ("slot-lunch", "Обед"),
        ("absence", "Временное отсутствие"),
        ("return", "Вернуться с перерыва"),
        ("stop", "Завершить смену"),
    ]

    def __init__(self, app, combos):
        self.app = app
        self.combos = combos or {}
        self.alive = True
        self.tid = 0

    @staticmethod
    def parse(text):
        """«ctrl+alt+s» → (модификаторы, виртуальный код клавиши) или None."""
        s = (text or "").strip().lower().replace("+", " ")
        parts = [p for p in s.split() if p]
        if not parts:
            return None
        mods, vk = 0, None
        for p in parts:
            if p in ("ctrl", "control"):
                mods |= Hotkeys.MOD_CONTROL
            elif p == "alt":
                mods |= Hotkeys.MOD_ALT
            elif p == "shift":
                mods |= Hotkeys.MOD_SHIFT
            elif p in ("win", "windows"):
                mods |= Hotkeys.MOD_WIN
            elif p == "space":
                vk = 0x20
            elif len(p) == 1 and (p.isalnum() or p in "`-=[];',./\\"):
                vk = ord(p.upper())
            elif p.startswith("f") and p[1:].isdigit() and 1 <= int(p[1:]) <= 12:
                vk = 0x70 + int(p[1:]) - 1
            else:
                return None
        return (mods, vk) if (vk and mods) else None

    def stop(self):
        self.alive = False
        try:
            import ctypes
            if self.tid:
                ctypes.windll.user32.PostThreadMessageW(self.tid, self.WM_QUIT, 0, 0)
        except Exception:
            pass

    def run(self):
        if os.name != "nt":
            log("горячие клавиши: только Windows — пропускаю")
            return
        try:
            import ctypes
            import ctypes.wintypes as wt
            kernel32 = ctypes.windll.kernel32
            user32 = ctypes.windll.user32
            self.tid = kernel32.GetCurrentThreadId()
            ids = {}
            for i, (act, _label) in enumerate(self.ACTIONS, start=1):
                combo = self.parse(self.combos.get(act, ""))
                if not combo:
                    continue
                mods, vk = combo
                if user32.RegisterHotKey(None, i, mods, vk):
                    ids[i] = act
                else:
                    log("горячая клавиша для %s (%s) занята другой программой" % (act, self.combos.get(act)))
            if not ids:
                log("горячие клавиши: ни одно сочетание не зарегистрировано")
                return
            log("горячие клавиши включены: " + ", ".join(
                "%s=%s" % (a, self.combos.get(a, "")) for a in ids.values()))
            msg = wt.MSG()
            while self.alive:
                if user32.GetMessageW(ctypes.byref(msg), None, 0, 0) == 0:
                    break
                if msg.message == self.WM_HOTKEY:
                    act = ids.get(int(msg.wParam))
                    if act:
                        try:
                            self.app.act(act)
                        except Exception as e:
                            log("горячая клавиша %s: ошибка %r" % (act, e))
            try:
                for i in list(ids):
                    user32.UnregisterHotKey(None, i)
            except Exception:
                pass
        except Exception as e:
            log("горячие клавиши не запустились: %r" % (e,))


def schedule_day(payload, slug, day):
    """Рабочий день по актуальному графику; неизвестный день не выдумываем."""
    if not isinstance(payload, dict):
        return None
    emp = payload.get("employee")
    if not emp:
        emp = next((e for e in payload.get("employees", [])
                    if slug in (str(e.get("slug")), str(e.get("id")))), None)
    if not emp:
        return None
    schedule = payload.get("schedule") or {}
    month = (schedule.get("months") or {}).get(day[:7]) or {}
    shift = ((month.get("shifts") or {}).get(schedule.get("fio") or emp.get("fullName")) or {}).get(str(int(day[8:10])))
    if not shift:
        return None
    return {"date": day, "work": shift.get("kind") in
            ("shift", "weekend", "duty", "extra", "workoff", "trip", "seminar", "study"),
            "title": shift.get("title") or "Выходной", "shift": shift}


def failure_text(exc):
    if isinstance(exc, urllib.error.HTTPError):
        return f"HTTP {exc.code}"
    cause = getattr(exc, "reason", exc)
    if isinstance(cause, (json.JSONDecodeError, UnicodeDecodeError)):
        return "не удалось разобрать ответ"
    if isinstance(cause, socket.gaierror):
        return "ошибка DNS"
    if isinstance(cause, ssl.SSLError):
        return "ошибка TLS"
    if isinstance(cause, TimeoutError):
        return ("тайм-аут при чтении тела ответа" if str(cause) == "otp_body_timeout"
                else "истекло время ожидания ответа")
    return "нет связи или неверный ответ"


def connection_report(app):
    """Только чтение. В отчёт попадают фиксированные статусы и время."""
    api = app.api
    slug, token = api.slug, api.token
    lines = [f"ОТП {VERSION} · {datetime.now(TZ):%d.%m.%Y %H:%M:%S} МСК"]
    lines.append(f"Путь запуска — {sys.executable}")
    if os.name == "nt":
        try:
            entries = [(item, dest) for item, dest in otp_upgrade.Startup().entries()
                       if dest == otp_upgrade.TARGET or otp_upgrade.genuine(dest)]
            lines.append(f"Записей запуска ОТП — {len(entries)}, лишних — {max(0, len(entries) - int(slug != 'admin'))}")
            lines.extend(f"  {item} → {dest}" for item, dest in entries)
        except Exception:
            lines.append("Не удалось проверить автозапуск")
    host = urllib.parse.urlsplit(api.url).hostname

    def probe(name, read):
        start = time.monotonic()
        _transfer.details = ""
        try:
            result = read()
        except Exception as exc:
            result = failure_text(exc)
        details = " · " + _transfer.details if _transfer.details else ""
        lines.append(f"{name} — {result} ({(time.monotonic()-start)*1000:.0f} мс){details}")

    def https(url, method):
        with urllib.request.urlopen(urllib.request.Request(url, method=method), timeout=6,
                                    context=ssl.create_default_context()) as reply:
            return f"HTTP {reply.status}"

    probe("DNS сервера", lambda: "доступен" if socket.getaddrinfo(host, 443) else "нет адреса")
    probe("Сайт", lambda: https(SITE_BASE + "version.txt", "GET"))
    probe("Сервер ОТП", lambda: https(api.url + "/rest/v1/rpc/otp_message_ack", "OPTIONS"))

    def check(name, params):
        if not slug or not token or (slug, token) != (api.slug, api.token):
            return "нет действующего входа"
        res = api.rpc(name, {"p_token": token, **params})
        if not res or not res.get("ok"):
            return "вход отклонён" if res and res.get("error") == "auth" else "ошибка ответа"
        if name == "otp_schedule_delta" and not (res.get("unchanged") or
                                                 (res.get("payload") or {}).get("schedule")):
            return "нет графика"
        if name == "otp_profile_get" and not res.get("payload"):
            return "пустой профиль"
        return "успешно"

    profile = {"p_slug": "__data" if slug == "admin" else slug}
    probe("Вход и профиль", lambda: check("otp_profile_get", profile))
    probe("График", lambda: check("otp_schedule_delta", {**profile, "p_revision": None}))
    if slug != "admin":
        probe("Смена сегодня", lambda: check("otp_schedule_view", {**profile, "p_view": "day"}))
    if slug and token and slug != "admin" and (slug, token) == (api.slug, api.token):
        def read_marks():
            api.events_today()
            return "успешно"
        probe("Чтение отметок за сегодня", read_marks)
        lines.append("Последняя успешная синхронизация отметок — " +
                     getattr(app, "_last_marks_sync", "ещё не было за этот запуск"))
    probe("Уведомления", lambda: check("otp_schedule_notices", {}))
    pending = app.cfg.get("pending_event") or {}
    count = sum(k.startswith(str(slug) + "|") for k in list(app.cfg.get("notice_pending", {})))
    lines.extend([f"Отметки к отправке — {int(bool(slug) and pending.get('empSlug') == slug)}",
                  f"Подтверждения к отправке — {count}",
                  "Последняя ошибка синхронизации за этот запуск",
                  getattr(app, "_last_sync_error", "не зарегистрирована")])
    return "\n".join(lines)


def diagnostics_window(app):
    import tkinter as tk
    root = tk.Tk()
    root.title("ОТП · Диагностика подключения")
    root.configure(bg="#102637")
    report = tk.StringVar(value="")
    tk.Label(root, textvariable=report, justify="left", anchor="nw", width=63, height=15,
             wraplength=500, bg="#102637", fg="white", padx=20, pady=16,
             font=("Segoe UI", 11)).pack(fill="both", expand=True)
    results = queue.Queue()

    def copy():
        root.clipboard_clear()
        root.clipboard_append(report.get())
        copy_button.configure(text="Скопировано")

    def run():
        try:
            results.put(connection_report(app))
        except Exception:
            results.put("Не удалось завершить диагностику. Повторите проверку.")

    def update():
        try:
            report.set(results.get_nowait())
        except queue.Empty:
            root.after(100, update)
            return
        again.configure(state="normal")
        copy_button.configure(state="normal")

    def start():
        report.set("Проверяем сайт, вход, график и уведомления…")
        again.configure(state="disabled")
        copy_button.configure(state="disabled", text="Скопировать отчёт")
        threading.Thread(target=run, daemon=True).start()
        update()

    again = tk.Button(root, text="Повторить проверку", command=start)
    again.pack(side="left", padx=18, pady=16)
    copy_button = tk.Button(root, command=copy, bg="#7de3bd")
    copy_button.pack(side="right", padx=18, pady=16)
    start()
    root.mainloop()


class App:
    def __init__(self):
        self.cfg = load_config()
        self.api = Api(self.cfg)
        from portal import Portal
        self.portal = Portal(SITE_BASE, lambda: (self.api.slug, self.api.token), self.portal_error)
        # v17: если вход уже был, а устройство ещё не привязано — привязываем сейчас
        if self.api.token and not self.api.device:
            dev = self.api.claim_device("Приложение OTP")
            if dev:
                self.cfg["device"] = dev
                save_config(self.cfg)
        self.state = {"kind": "idle", "label": "Смена не начата", "sec": 0,
                      "active": None, "used": set(), "started": None, "stopped": None}
        self.pending = None            # {"act": str, "until": float, "label": str}
        self.icon = None
        self.lock = threading.RLock()
        self._schedule_worker = threading.Lock()
        self._guard_busy = False
        self._publication_lock = threading.Lock()
        self._messages = None
        self._confirmed_messages = set()
        self._receipt_lock = threading.Lock()
        self._receipt_wake = threading.Event()
        self._shift_requests_lock = threading.Lock()
        self._alive = True
        self.events = []
        self.norm_sec = ST_NORM_DAY
        self.schedule_today = None
        self._schedule_checked = 0
        self._events_day = None
        self._state_online = False
        self._reminder_results = queue.Queue()

    # --- значок
    def is_manager(self):
        return is_manager_profile({"slug": getattr(getattr(self, "api", None), "slug", "")})

    def make_icon(self, kind: str):
        """Значок состояния; при открытом опросе — с красной точкой."""
        img = self._make_icon_base(kind)
        try:
            if (self.cfg.get("pollOpen") or self.shift_request_count()) and img is not None:
                from PIL import ImageDraw
                img = img.copy()
                d = ImageDraw.Draw(img)
                w, h = img.size
                r = max(4, int(w * 0.22))
                d.ellipse((w - r * 2, 0, w, r * 2), fill="#ef4444", outline="#0b1119")
        except Exception:
            pass
        return img

    def _make_icon_base(self, kind: str):
        from PIL import Image
        name = "tray-%s-32.png" % ICON_BY_KIND.get(kind, "off")
        path = icons_dir() / name
        if path.exists():
            return Image.open(path).convert("RGBA")
        return Image.new("RGBA", (32, 32), (0, 0, 0, 0))

    def return_text(self, item=None):
        """Подпись действия «вернуться»: перерыв, обед или отсутствие."""
        st = self.state or {}
        slot = (st.get("active") or {}).get("slot")
        if st.get("kind") == "absence" or slot == "absence":
            return "Вернуться после отсутствия"
        if slot == "lunch":
            return "Вернуться с обеда"
        return "Вернуться с перерыва"

    def status_line(self, item=None):
        if self.is_manager():
            return "Руководитель · учёт смены не требуется"
        st = self.state
        extra = f" · {hms(st['sec'])}" if st["kind"] in ("work", "pause", "absence") else ""
        title = f"{st['label']}{extra}"
        if self.pending:
            title = f"{self.pending['label']} · {max(0, int(self.pending['until'] - time.time()))} с"
        return title

    def graph_url(self, month=""):
        if self.is_manager():
            return SITE_BASE + "1bceb335668c/schedule/"
        url = self.page_url().removesuffix("start/") + "graph/"
        if re.fullmatch(r"[0-9]{4}-(0[1-9]|1[0-2])", month):
            url += "?month=" + month
        return url

    def portal_error(self):
        notify_balloon("ОТП", "Не удалось открыть встроенное окно. Проверьте WebView2 или откройте сайт через меню трея.")

    def open_section(self, url):
        if os.name != "nt":
            return webbrowser.open(url)
        if self.api.url != DEFAULT_CLOUD["url"] or not self.portal.open(url):
            self.portal_error()

    def poll_url(self):
        """Ссылка на раздел «Опрос» личной страницы."""
        base = self.page_url().rstrip("/") if self.api.slug else SITE_BASE
        if base.endswith("/start"):
            base = base[:-6]
        return base.rstrip("/") + "/poll/"

    def page_url(self):
        if self.is_manager():
            return SITE_BASE + "1bceb335668c/"
        return f"{SITE_BASE}team/{self.api.slug}/start/" if self.api.slug else SITE_BASE

    def shift_request_count(self):
        inbox = (self.cfg.get("shift_request_inbox") or {}).get(str(self.api.slug), {})
        return int(inbox.get("count") or 0)

    def shift_requests_url(self):
        inbox = (self.cfg.get("shift_request_inbox") or {}).get(str(self.api.slug), {})
        if self.api.slug == "admin" or inbox.get("admin"):
            return SITE_BASE + "1bceb335668c/#shift-requests"
        return self.page_url().removesuffix("start/") + "graph/#shift-requests"

    # --- доступность пунктов
    def can_start(self, item=None):
        return not self.is_manager() and self.state["kind"] == "idle"

    def can_slot(self, slot):
        if self.is_manager():
            return False
        st = self.state
        if st["kind"] in ("idle", "done", "offline", "off"):
            return False
        act = st.get("active") or {}
        if act:
            return act.get("slot") == slot
        return slot not in st.get("used", set())

    def can_finish(self, item=None):
        return (not self.is_manager() and self.state["kind"] in ("work", "pause", "absence")
                and self.state.get("work_until", 0) <= time.time())

    def can_return(self, item=None):
        return not self.is_manager() and bool(self.state.get("active"))

    # --- меню
    def menu_dot(self, colour):
        """Маленькая цветная точка для пункта меню (по статусу действия)."""
        cache = getattr(self, "_dots", None)
        if cache is None:
            cache = self._dots = {}
        if colour in cache:
            return cache[colour]
        from PIL import Image, ImageDraw
        img = Image.new("RGBA", (16, 16), (0, 0, 0, 0))
        ImageDraw.Draw(img).ellipse((3, 3, 12, 12), fill=colour)
        cache[colour] = img
        return img

    def menu(self):
        from pystray import Menu, MenuItem
        return Menu(
            MenuItem("Открыть окно ОТП", self._on_tray_activate, default=True),
            MenuItem("Редактор графика" if self.is_manager() else "Мой график",
                     lambda: self.open_section(self.graph_url())),
            MenuItem("Последняя загруженная смена", lambda: threading.Thread(
                target=self.show_saved_day, daemon=True).start(), visible=not self.is_manager()),
            MenuItem("Диагностика подключения", lambda: threading.Thread(
                target=diagnostics_window, args=(self,), daemon=True).start()),
            MenuItem("Все разделы ОТП", lambda: self.open_section(self.page_url())),
            Menu.SEPARATOR,
            MenuItem(lambda _: "🔴  ОПРОС ПО ГРАФИКУ — заполнить пожелания",
                     lambda: self.open_section(self.poll_url()),
                     visible=lambda _: bool(self.cfg.get("pollOpen"))),
            MenuItem(lambda _: "Заявки по сменам · ждут ответа: " + str(self.shift_request_count()),
                     lambda: self.open_section(self.shift_requests_url()),
                     visible=lambda _: bool(self.shift_request_count())),
            MenuItem(self.status_line, None, enabled=False),
            MenuItem("Горячие: Ctrl+Alt+S/B/L/A/R/E", None, enabled=False),
            MenuItem(lambda _: ("ОТМЕНА · " + self.pending["label"]) if self.pending else "Отмена",
                     lambda: self.cancel_pending(), enabled=lambda _: bool(self.pending)),
            Menu.SEPARATOR,
            MenuItem("▶  Начать смену", lambda: self.act("start"), enabled=self.can_start),
            MenuItem("☕  Техперерыв 1", lambda: self.act("slot-tech1"), enabled=lambda _: self.can_slot("tech1")),
            MenuItem("☕  Техперерыв 2", lambda: self.act("slot-tech2"), enabled=lambda _: self.can_slot("tech2")),
            MenuItem("🍽  Обед", lambda: self.act("slot-lunch"), enabled=lambda _: self.can_slot("lunch")),
            MenuItem(lambda _: "↩  " + self.return_text(),
                     lambda: self.act("return"), enabled=self.can_return),
            MenuItem("🚶  Временное отсутствие", lambda: self.act("absence"), enabled=lambda _: self.can_slot("absence")),
            MenuItem("■  Завершить смену", lambda: self.act("stop"), enabled=self.can_finish),
            MenuItem("↩  Возобновить смену", lambda: self.guard_action("undo"),
                     visible=lambda _: bool(self.undo_info()[0])),
            MenuItem("Смена сотрудника…", lambda: self.guard_action("manage"),
                     visible=lambda _: self.is_manager() or getattr(self, "_operator", False)),
            Menu.SEPARATOR,
            MenuItem("Моя страница на сайте", lambda: webbrowser.open(self.page_url())),
            MenuItem("Обмен и передача смен", lambda: self.open_section(self.shift_requests_url())),
            MenuItem("Проверить обновление", lambda: threading.Thread(target=self.check_updates_manual, daemon=True).start()),
            MenuItem("Проверить новые данные", lambda: threading.Thread(target=self.check_content_manual, daemon=True).start()),
            Menu.SEPARATOR,
            MenuItem("Справка", lambda: threading.Thread(target=self.help_window, daemon=True).start()),
            MenuItem("Горячие клавиши…", lambda: threading.Thread(target=self.hotkeys_dialog, daemon=True).start()),
            MenuItem("Автозапуск отключён" if self.is_manager() else "Автозапуск в Windows обязателен", None, enabled=False,
                     visible=lambda _: os.name == "nt"),
            MenuItem("О программе", lambda: threading.Thread(target=self.about_window, daemon=True).start()),
            MenuItem("Журнал приложения", lambda: webbrowser.open(LOG_PATH.as_uri())),
            MenuItem("Перезапустить", self.restart_app),
            MenuItem("Выход", lambda: self.quit_app(), enabled=lambda _: not self.reminder_active()),
        )

    def push_feed(self, text):
        """Добавляет событие в ленту главного окна (максимум 8 записей)."""
        try:
            items = list(self.cfg.get("feed") or [])
            items.insert(0, {"t": datetime.now(TZ).strftime("%H:%M"), "text": str(text)[:220]})
            self.cfg["feed"] = items[:8]
            save_config(self.cfg)
        except Exception:
            pass

    def feed_items(self):
        try:
            return list(self.cfg.get("feed") or [])
        except Exception:
            return []

    def _on_tray_activate(self, *_):
        """Библиотека зовёт это на каждый левый клик: окно — только на двойной."""
        now = time.monotonic()
        prev = getattr(self, "_last_tray_click", 0.0)
        self._last_tray_click = now
        if now - prev <= 0.45:
            self._last_tray_click = 0.0
            self.show_main_window()

    def show_main_window(self, *_):
        """Просит окно показаться: Tk из этого потока трогать нельзя,
        поэтому выставляем флаг, а окно поднимает себя само."""
        self._win_show = True
        lock = getattr(self, "_win_lock", None)
        if lock is None:
            lock = self._win_lock = threading.Lock()
        with lock:
            if not getattr(self, "_win_alive", False) and not getattr(self, "_win_starting", False):
                self._win_starting = True
                threading.Thread(target=self.main_window, daemon=True).start()

    def main_window(self):
        """Главное окно: статус смены, действия, лента событий с сайта."""
        import tkinter as tk

        BG, CARD, CARD2 = "#f4f6ef", "#ffffff", "#e7eee7"
        TEXT, MUTED, ACCENT, LINE = "#142920", "#4d5c53", "#155d48", "#d8e2d9"
        DIM, RED = "#e1eee5", "#8e392b"
        ACCENT_ACTIVE, DISABLED = "#104a39", "#5f655f"

        root = tk.Tk()
        root.title("ОТП — учёт рабочего времени")
        root.geometry("560x690")
        root.minsize(530, 650)
        root.configure(bg=BG)
        try:
            root.iconphoto(True, tk.PhotoImage(file=str(icons_dir() / "tray-work-32.png")))
        except Exception:
            pass

        head = tk.Frame(root, bg=BG)
        head.pack(fill="x", padx=26, pady=(20, 2))
        tk.Label(head, text="ОТП", bg=BG, fg=ACCENT,
                 font=("Segoe UI", 20, "bold")).pack(side="left")
        tk.Label(head, text="учёт рабочего времени", bg=BG, fg=MUTED,
                 font=("Segoe UI", 10)).pack(side="left", padx=(10, 0), pady=(8, 0))
        tk.Label(head, text="версия " + VERSION, bg=BG, fg=MUTED,
                 font=("Segoe UI", 9)).pack(side="right", pady=(8, 0))
        if not self.cfg.get("whatsnewSeen"):
            tk.Button(head, text="Что нового", command=self._open_whatsnew,
                      relief="flat", bd=0, bg=DIM, fg=ACCENT, cursor="hand2",
                      font=("Segoe UI", 9, "bold"), padx=10, pady=3).pack(side="right", padx=(0, 10))

        poll_bg, poll_text = "#fff1d9", "#774211"
        poll_card = tk.Frame(root, bg=poll_bg, highlightbackground="#dab17c", highlightthickness=1)
        poll_var = tk.StringVar(master=root, value="")
        poll_row = tk.Frame(poll_card, bg=poll_bg)
        poll_row.pack(fill="x", padx=16, pady=10)
        tk.Label(poll_row, text="📝", bg=poll_bg, fg=poll_text,
                 font=("Segoe UI", 14)).pack(side="left", padx=(0, 8))
        tk.Label(poll_row, textvariable=poll_var, bg=poll_bg, fg=poll_text,
                 font=("Segoe UI", 10, "bold"), justify="left", wraplength=370).pack(side="left", anchor="w")
        tk.Button(poll_row, text="Заполнить", command=lambda: self.open_section(self.poll_url()),
                  relief="flat", bd=0, bg=ACCENT, fg=CARD, cursor="hand2",
                  font=("Segoe UI", 9, "bold"), padx=12, pady=5).pack(side="right")

        def refresh_poll_banner():
            info = self.cfg.get("pollOpen") or None
            if not info:
                poll_card.pack_forget()
                return
            month = str(info.get("month") or "")
            try:
                name = datetime.strptime(month + "-01", "%Y-%m-%d").strftime("%m.%Y")
            except Exception:
                name = month
            due = ""
            raw_due = str(info.get("due") or "")
            if raw_due:
                try:
                    due = " · сдать до " + datetime.fromisoformat(raw_due.replace("Z", "+00:00")).astimezone(TZ).strftime("%d.%m %H:%M")
                except Exception:
                    due = ""
            poll_var.set("ОПРОС ПО ГРАФИКУ на " + name + due + " — пожелания ещё не отправлены")
            if not poll_card.winfo_ismapped():
                poll_card.pack(fill="x", padx=24, pady=(12, 0), before=card)

        card = tk.Frame(root, bg=CARD, highlightbackground=LINE, highlightthickness=1)
        card.pack(fill="x", padx=24, pady=(14, 10))
        top = tk.Frame(card, bg=CARD)
        top.pack(fill="x", padx=20, pady=(16, 0))
        dot = tk.Canvas(top, width=10, height=10, bg=CARD, highlightthickness=0)
        dot_id = dot.create_oval(1, 1, 9, 9, fill=ACCENT, outline="")
        dot.pack(side="left", pady=(4, 0))
        state_var = tk.StringVar(master=root, value="Загрузка…")
        tk.Label(top, textvariable=state_var, bg=CARD, fg=TEXT,
                 font=("Segoe UI", 12, "bold")).pack(side="left", padx=(8, 0))
        hint_var = tk.StringVar(master=root, value="")
        tk.Label(top, textvariable=hint_var, bg=CARD, fg=MUTED,
                 font=("Segoe UI", 9)).pack(side="right")

        timer_var = tk.StringVar(master=root, value="00:00:00")
        timer_row = tk.Frame(card, bg=CARD)
        timer_row.pack(fill="x")
        tk.Button(timer_row, text="Редактор графика" if self.is_manager() else "Мой график",
                  command=lambda: self.open_section(self.graph_url()), bg=ACCENT, fg=CARD,
                  activebackground=ACCENT_ACTIVE, activeforeground=CARD, cursor="hand2",
                  font=("Segoe UI", 10, "bold"), padx=12, pady=8, relief="flat").pack(side="right", padx=18)
        tk.Label(timer_row, textvariable=timer_var, bg=CARD, fg=TEXT,
                 font=("Consolas", 42, "bold")).pack(anchor="w", padx=18, pady=(4, 0))
        meta_var = tk.StringVar(master=root, value="")
        tk.Label(card, textvariable=meta_var, bg=CARD, fg=MUTED,
                 font=("Segoe UI", 9)).pack(anchor="w", padx=20, pady=(0, 10))
        bar = tk.Canvas(card, height=6, bg=CARD2, highlightthickness=0, bd=0)
        bar.pack(fill="x", padx=20, pady=(0, 18))
        bar_id = bar.create_rectangle(0, 0, 0, 6, fill=ACCENT, outline="")

        grid = tk.Frame(root, bg=BG)
        grid.pack(fill="x", padx=24)
        grid.columnconfigure(0, weight=1)
        grid.columnconfigure(1, weight=1)

        buttons = {}

        def chip(parent, glyph, label, key, cmd):
            b = tk.Button(parent, text=glyph + "  " + label, command=cmd, relief="flat", bd=0,
                          anchor="w", justify="left", padx=14, pady=11, cursor="hand2",
                          bg=CARD, fg=TEXT, activebackground=DIM, activeforeground=TEXT,
                          disabledforeground=DISABLED, font=("Segoe UI", 10))
            buttons[key] = b
            return b

        chip(grid, "▶", "Начать смену", "start", lambda: self.act("start")).grid(
            row=0, column=0, sticky="ew", padx=(0, 6), pady=(0, 8))
        chip(grid, "■", "Завершить смену", "stop", self.stop_button).grid(
            row=0, column=1, sticky="ew", padx=(6, 0), pady=(0, 8))
        chip(grid, "☕", "Техперерыв 1", "tech1", lambda: self.act("slot-tech1")).grid(
            row=1, column=0, sticky="ew", padx=(0, 6), pady=(0, 8))
        chip(grid, "☕", "Техперерыв 2", "tech2", lambda: self.act("slot-tech2")).grid(
            row=1, column=1, sticky="ew", padx=(6, 0), pady=(0, 8))
        chip(grid, "🍽", "Обед", "lunch", lambda: self.act("slot-lunch")).grid(
            row=2, column=0, sticky="ew", padx=(0, 6), pady=(0, 8))
        chip(grid, "🚶", "Временное отсутствие", "absence", lambda: self.act("absence")).grid(
            row=2, column=1, sticky="ew", padx=(6, 0), pady=(0, 8))
        chip(grid, "↩", "Вернуться с перерыва", "return", lambda: self.act("return")).grid(
            row=3, column=0, columnspan=2, sticky="ew", pady=(0, 10))

        news = tk.Frame(root, bg=CARD, highlightbackground=LINE, highlightthickness=1)
        news.pack(fill="both", expand=True, padx=24, pady=(4, 10))
        tk.Label(news, text="Последние события", bg=CARD, fg=MUTED,
                 font=("Segoe UI", 9, "bold")).pack(anchor="w", padx=18, pady=(12, 6))
        feed_box = tk.Frame(news, bg=CARD)
        feed_box.pack(fill="both", expand=True, padx=18, pady=(0, 12))
        feed_state = {"sig": None}

        def render_feed():
            items = self.feed_items()[:5]
            sig = "|".join(str(x.get("t")) + str(x.get("text")) for x in items)
            if sig == feed_state["sig"]:
                return
            feed_state["sig"] = sig
            for w in feed_box.winfo_children():
                w.destroy()
            if not items:
                tk.Label(feed_box, text="Пока нет новостей: опросы, бонусы и изменения графика появятся здесь.",
                         bg=CARD, fg=MUTED, font=("Segoe UI", 9), wraplength=430,
                         justify="left").pack(anchor="w")
                return
            for it in items:
                row = tk.Frame(feed_box, bg=CARD)
                row.pack(fill="x", pady=2)
                tk.Label(row, text=str(it.get("t", ""))[:5], bg=CARD, fg=MUTED,
                         font=("Segoe UI", 9)).pack(side="left", padx=(0, 10))
                tk.Label(row, text=str(it.get("text", "")), bg=CARD, fg=TEXT,
                         font=("Segoe UI", 9), wraplength=390, justify="left").pack(side="left", anchor="w")

        foot = tk.Frame(root, bg=BG)
        foot.pack(fill="x", padx=24, pady=(0, 18))

        def link(text, cmd, danger=False):
            b = tk.Button(foot, text=text, command=cmd, relief="flat", bd=0,
                          bg=BG, fg=RED if danger else MUTED, activebackground=BG,
                          activeforeground=RED if danger else ACCENT, cursor="hand2",
                          font=("Segoe UI", 9), padx=8, pady=4)
            return b

        link("Все разделы", lambda: self.open_section(self.page_url())).pack(side="left")
        link("Награды", lambda: self.awards_window(root)).pack(side="left")
        link("Справка", self.help_window).pack(side="left")
        link("Обновления", lambda: threading.Thread(target=self.check_updates_manual, daemon=True).start()).pack(side="left")
        link("История версий", self.changelog_window).pack(side="left")
        link("Выход", self.quit_app, True).pack(side="right")

        def tick():
            try:
                st = self.display_state()
                kind = st.get("kind") or "off"
                state_var.set(st.get("label") or "—")
                timer_var.set(hms(st.get("sec") or 0))
                hint_var.set(("подтвердите: " + self.pending["label"]) if self.pending else "МСК")
                colour = {"work": ACCENT, "pause": poll_text, "absence": "#295477",
                          "off": "#94a3b8", "offline": RED}.get(kind, ACCENT)
                dot.itemconfig(dot_id, fill=colour)
                bar.itemconfig(bar_id, fill=colour)
                sec = st.get("sec") or 0
                norm = getattr(self, "norm_sec", ST_NORM_DAY) or ST_NORM_DAY
                pct = min(1.0, sec / norm) if norm else 0
                w = max(1, bar.winfo_width())
                bar.coords(bar_id, 0, 0, int(w * pct), 6)
                norm_s = getattr(self, "norm_sec", ST_NORM_DAY) or ST_NORM_DAY
                meta_var.set("норма %d:%02d · отработано %s" % (norm_s // 3600, (norm_s % 3600) // 60, hms(sec)))
                if "return" in buttons:
                    try:
                        buttons["return"].configure(text="↩  " + self.return_text())
                    except Exception:
                        pass
                availability = {"start": self.can_start(), "stop": self.can_finish(), "return": self.can_return()}
                undo_id, left = self.undo_info()
                availability["stop"] = availability["stop"] or bool(undo_id)
                buttons["stop"].configure(text=(f"↩ Возобновить смену · {left//60}:{left%60:02}"
                                                if undo_id else "■  Завершить смену"))
                availability.update({key: self.can_slot(key) for key in ("tech1", "tech2", "lunch", "absence")})
                primary_order = ("return", "start", "tech1", "tech2", "lunch") if kind == "work" else ("return", "start")
                primary_key = next((key for key in primary_order if availability[key]), None)
                for key, btn in buttons.items():
                    # ВАЖНО: вызываем методы — ссылка на метод всегда истинна,
                    # из-за этого кнопки «горели» в неподходящий момент
                    ok = bool(availability[key])
                    primary = ok and key == primary_key
                    btn.configure(state="normal" if ok else "disabled",
                                  bg=ACCENT if primary else CARD if ok else CARD2,
                                  fg=CARD if primary else RED if key == "stop" else TEXT,
                                  activebackground=ACCENT_ACTIVE if primary else DIM,
                                  activeforeground=CARD if primary else TEXT)
                render_feed()
                refresh_poll_banner()
            except Exception:
                pass
            root.after(700, tick)

        self._win_root = root
        self._win_alive = True
        root.protocol("WM_DELETE_WINDOW", root.withdraw)

        def watch_flag():
            try:
                if getattr(self, "_win_show", False):
                    self._win_show = False
                    root.deiconify()
                    root.lift()
                    try:
                        root.focus_force()
                    except Exception:
                        pass
            except Exception:
                pass
            try:
                root.after(400, watch_flag)
            except Exception:
                pass

        watch_flag()
        tick()
        try:
            root.mainloop()
        finally:
            self._win_alive = False
            self._win_root = None

    def awards_window(self, parent):
        """Личная галерея с сетевой загрузкой вне потока Tk."""
        import tkinter as tk
        from tkinter import ttk

        previous = getattr(self, "_awards_root", None)
        if previous is not None and previous.winfo_exists():
            previous.lift()
            return
        slug, token = self.api.slug, self.api.token
        session = (slug, token)
        cached = getattr(self, "_awards_cache", None)
        if cached is not None and cached[0] != session:
            self._awards_cache = cached = None
        bg, text, muted = "#f4f6ef", "#142920", "#4d5c53"
        win = self._awards_root = tk.Toplevel(parent)
        win.title("ОТП — мои награды")
        win.geometry("480x420")
        win.minsize(430, 320)
        win.configure(bg=bg)
        win.transient(parent)
        win.bind("<Escape>", lambda event: win.destroy())

        tk.Label(win, text="Мои награды", bg=bg, fg=text,
                 font=("Segoe UI", 20, "bold")).pack(anchor="w", padx=20, pady=(16, 2))
        status = tk.StringVar(master=win, value="Загружаем из личного профиля…")
        tk.Label(win, textvariable=status, bg=bg, fg=muted, wraplength=380,
                 justify="left", font=("Segoe UI", 10)).pack(anchor="w", padx=20, pady=(0, 10))
        if not slug or not token:
            status.set("Войдите в приложение, чтобы открыть личные награды.")
            return

        url = (SITE_BASE + "1bceb335668c/dynamics/#my-awards" if slug == "admin"
               else self.page_url().removesuffix("start/") + "awards/")
        tk.Button(win, text="Подробности", command=lambda: self.open_section(url),
                  bg="#e1eee5", fg="#155d48", relief="flat", padx=10,
                  pady=6).pack(side="bottom", anchor="w", padx=20, pady=(8, 16))

        result = queue.SimpleQueue()

        def fetch():
            try:
                profile_key = "__data" if slug == "admin" else slug
                res = self.api.rpc("otp_profile_get", {"p_token": token, "p_slug": profile_key})
                awards = personal_awards(res.get("payload"), slug) if res and res.get("ok") else None
                result.put((awards, False))
            except urllib.error.HTTPError:
                result.put((None, False))
            except OSError:
                result.put((cached[1] if cached is not None else None, True))
            except Exception:
                result.put((None, False))

        def show(awards, offline):
            if awards is None:
                status.set("Не удалось загрузить награды. Проверьте вход и подключение, затем откройте окно снова.")
                return
            stamp = "Нет связи. Последний загруженный список. " if offline else ""
            if not awards:
                status.set(stamp + "Полученные цифровые награды появятся здесь.")
                return
            status.set(stamp + "Полученные цифровые награды")
            panel = tk.Frame(win, bg=bg)
            panel.pack(fill="both", expand=True, padx=20)
            ttk.Style(win).configure("Awards.Treeview", rowheight=46)
            table = ttk.Treeview(panel, columns=("count",), show="tree headings", style="Awards.Treeview")
            table.heading("#0", text="Награда", anchor="w")
            table.heading("count", text="Кол-во")
            table.column("#0", width=280, minwidth=240, anchor="w")
            table.column("count", width=70, minwidth=66, stretch=False, anchor="center")
            scroll = ttk.Scrollbar(panel, orient="vertical", command=table.yview)
            table.configure(yscrollcommand=scroll.set)
            scroll.pack(side="right", fill="y")
            table.pack(side="left", fill="both", expand=True)
            table.award_images = []
            art_dir = icons_dir() / "awards"
            for award_id, title, count in awards:
                image = None
                if isinstance(award_id, str) and award_id.isascii() and award_id.replace("_", "").isalpha():
                    filename = art_dir / (award_id + ".png")
                    try:
                        image = tk.PhotoImage(master=win, data=filename.read_bytes(), format="png").subsample(2)
                        table.award_images.append(image)
                    except (OSError, tk.TclError):
                        pass
                item = {"image": image} if image is not None else {}
                table.insert("", "end", text=title, values=(count,), **item)

        pending = True
        callback = None

        def tick():
            nonlocal pending, callback
            callback = None
            if (self.api.slug, self.api.token) != session:
                self._awards_cache = None
                win.destroy()
                return
            if pending:
                try:
                    awards, offline = result.get_nowait()
                except queue.Empty:
                    pass
                else:
                    pending = False
                    if not offline:
                        self._awards_cache = (session, awards) if awards is not None else None
                    show(awards, offline)
            callback = win.after(100 if pending else 500, tick)

        def cancel_tick(event):
            if event.widget is win and callback is not None:
                win.after_cancel(callback)

        win.bind("<Destroy>", cancel_tick, add="+")
        threading.Thread(target=fetch, daemon=True).start()
        tick()

    def update_icon(self):
        if not self.icon:
            return
        self.flush_publication_toasts()
        self.flush_shift_request_toasts()
        try:
            self.icon.icon = self.make_icon(self.state["kind"])
            self.icon.title = self.status_line()
            self.icon.update_menu()
        except Exception:
            pass

    # --- действия
    def undo_info(self):
        if self.is_manager() or self.state.get("kind") != "done":
            return None, 0
        from shift_guard import undo_event
        return undo_event(getattr(self, "events", []), datetime.now(TZ))

    def stop_button(self):
        if self.undo_info()[0]:
            self.guard_action("undo")
        else:
            self.act("stop")

    def guard_action(self, action):
        with self.lock:
            if self.pending or getattr(self, "_guard_busy", False):
                return
            self._guard_busy = True
            session = (self.api.slug, self.api.token)
            event_id = self.undo_info()[0] if action == "undo" else None

        def run():
            from tkinter import messagebox
            try:
                import shift_guard
                if action == "manage":
                    shift_guard.manage(self.api, hms)
                elif action == "undo":
                    if not event_id or session != (self.api.slug, self.api.token):
                        return
                    res = self.api.rpc("otp_shift_reopen", {"p_token": session[1], "p_id": event_id})
                    self.refresh()
                    if not res or not res.get("ok"):
                        messagebox.showwarning("ОТП", "Отмена недоступна. Проверьте статус или обратитесь к руководителю.")
                    else:
                        self.push_feed("Смена возобновлена. Исходное время начала сохранено.")
                else:
                    self.confirm_stop(session)
            except Exception as exc:
                log("Защита смены: %r" % (exc,))
                self.refresh()
                messagebox.showwarning("ОТП", "Действие не подтверждено. Проверьте связь и текущий статус.")
            finally:
                self._guard_busy = False
        threading.Thread(target=run, daemon=True).start()

    def confirm_stop(self, session):
        import shift_guard
        day = datetime.now(TZ).date().isoformat()
        started = self.state.get("started")

        def details():
            schedule = getattr(self, "schedule_today", None) or {}
            plan = (schedule.get("shift") or {}).get("time") if schedule.get("date") == day else None
            if self.state.get("work_until") and started:
                plan = "–".join(datetime.fromtimestamp(t, TZ).strftime("%H:%M")
                                for t in (started, self.state["work_until"]))
            return plan, hms(self.state.get("sec", 0))

        if not self.can_finish() or not shift_guard.confirm(self.cfg.get("name") or "Моя смена", details):
            return
        with self.lock:
            if session != (self.api.slug, self.api.token) or day != datetime.now(TZ).date().isoformat():
                return
            rows = self.api.events_today()
            fresh = compute_state(rows)
            if (self.pending or not started or fresh["started"] != started or fresh["stopped"]
                    or fresh.get("work_until", 0) > time.time()
                    or fresh["kind"] != self.state["kind"] or not self.can_finish()):
                self.refresh()
                raise RuntimeError("Статус изменился")
            self._post("shift_stop", None)
            self.refresh()

    def act(self, name):
        if self.is_manager():
            return
        if name == "stop":
            if self.can_finish():
                self.guard_action("stop")
            return
        if getattr(self, "_guard_busy", False):
            return
        # «Временное отсутствие» спрашивает причину сразу, без 10-секундного отсчёта:
        # ждать подтверждения, чтобы потом ответить на вопрос — слишком долго
        if name == "absence" and (self.state.get("active") or {}).get("slot") != "absence":
            if self.pending or getattr(self, "_absence_open", False):
                return
            self._absence_open = True

            def ask_absence():
                try:
                    self.apply("absence")
                finally:
                    self._absence_open = False

            threading.Thread(target=ask_absence, daemon=True).start()
            return
        with self.lock:
            if self.pending and self.pending["act"] == name:
                p = self.pending
                self.pending = None
                self.apply(p["act"])
                return
            if self.pending:
                return
            labels = {"start": "Смена начнётся", "stop": "Смена завершится",
                      "return": "Перерыв завершится", "absence": "Отсутствие начнётся"}
            if name.startswith("slot-"):
                slot = name[5:]
                act = self.state.get("active") or {}
                if slot == "absence":
                    labels[name] = "Отсутствие начнётся"
                else:
                    base = "Обед" if slot == "lunch" else "Перерыв"
                    labels[name] = base + (" завершится" if act.get("slot") == slot else " начнётся")
            self.pending = {"act": name, "until": time.time() + CONFIRM_SECONDS,
                            "label": labels.get(name, "Действие")}
        self.update_icon()

    def cancel_pending(self):
        with self.lock:
            self.pending = None
        self.update_icon()

    def absence_dialog(self):
        """Спрашивает причину временного отсутствия (как на сайте)."""
        import tkinter as tk
        from tkinter import messagebox
        res = {"value": None}
        root = tk.Tk()
        root.title("ОТП — временное отсутствие")
        root.geometry("580x460")
        tk.Label(root, text="Укажите причину отсутствия",
                 font=("Segoe UI", 12, "bold")).pack(pady=(14, 8))
        tk.Label(root, text="Причина попадёт в журнал и в сообщение руководителю.",
                 fg="#6b7280").pack(pady=(0, 10))
        # Другие окна приложения могут иметь собственный интерпретатор Tcl.
        var = tk.StringVar(master=root, value="")
        for r in ABSENCE_REASONS[:-1]:
            tk.Radiobutton(root, text=r, value=r, variable=var, anchor="w").pack(fill="x", padx=18)
        row = tk.Frame(root)
        row.pack(fill="x", padx=18, pady=(8, 0))
        tk.Radiobutton(row, text="Иное:", value="__other__", variable=var).pack(side="left")
        other = tk.Entry(row)
        other.pack(side="left", fill="x", expand=True, padx=(8, 0))

        meeting_label = tk.Label(root, text="Название собрания или с кем", anchor="w")
        meeting_label.pack(fill="x", padx=18, pady=(8, 0))
        meeting_details = tk.Entry(root)
        meeting_details.pack(fill="x", padx=18)

        def update_fields(*_):
            value = var.get()
            ticket = value == ABSENCE_TICKET
            meeting_label.configure(text="Номер заявки" if ticket else
                                    "Название собрания или с кем" if value == ABSENCE_MEETING else "")
            meeting_details.configure(state="normal")
            meeting_details.delete(0, "end")
            other.configure(state="normal" if value == "__other__" else "disabled")
            if ticket or value == ABSENCE_MEETING:
                meeting_details.focus_set()
            else:
                meeting_details.configure(state="disabled")
            if value == "__other__":
                other.focus_set()
            submit.configure(state="normal" if value else "disabled")

        def ok():
            value = var.get()
            if value == "__other__":
                value = other.get().strip()[:120] or "Иное"
                note = ""
            elif value in ABSENCE_REASONS[:-1]:
                note = meeting_details.get().strip() if value in (ABSENCE_MEETING, ABSENCE_TICKET) else ""
                if value == ABSENCE_TICKET and (len(note) > 120 or not re.fullmatch(r"(?:[A-Za-z][A-Za-z0-9_]*-)?[0-9]+", note)):
                    messagebox.showwarning("ОТП", "Введите номер заявки, например HELP-123456.", parent=root)
                    meeting_details.focus_set()
                    return
            else:
                return
            res["value"] = f"{value} — {note[:120]}" if note else value
            root.destroy()

        def cancel():
            res["value"] = None
            root.destroy()

        btns = tk.Frame(root)
        btns.pack(pady=16)
        submit = tk.Button(btns, text="Начать отсутствие", command=ok, width=20)
        submit.pack(side="left", padx=6)
        var.trace_add("write", update_fields)
        update_fields()
        tk.Button(btns, text="Отмена", command=cancel, width=12).pack(side="left", padx=6)
        root.protocol("WM_DELETE_WINDOW", cancel)
        root.mainloop()
        return res["value"]

    def apply(self, name):
        with self.lock:
            self._apply_locked(name)

    def _apply_locked(self, name):
        if self.is_manager():
            return
        try:
            if name == "start":
                if not self.can_start():
                    return
                if self.refresh_schedule(force=True) is False:
                    self.pending = None
                    if self.icon:
                        self.icon.notify("Не удалось проверить график. Смена не начата. Повторите при восстановлении связи.", "ОТП")
                    return
                day = getattr(self, "schedule_today", None)
                if day and day["date"] == datetime.now(TZ).date().isoformat() and not day["work"]:
                    self.pending = None
                    self.refresh()
                    return
                self._post("shift_start", None)
            elif name == "stop":
                self.act("stop")
                return
            elif name == "return":
                act = self.state.get("active") or {}
                if not act:
                    return
                if act.get("type") == "absence_start":
                    self._post("absence_end", "absence")
                else:
                    self._post("break_end", act.get("slot") or "break")
            elif name == "absence":
                if (self.state.get("active") or {}).get("slot") == "absence":
                    self._post("absence_end", "absence")
                else:
                    reason = self.absence_dialog()
                    if not reason:
                        self.refresh()
                        return
                    self._post("absence_start", "absence", reason=reason)
            elif name.startswith("slot-"):
                slot = name[5:]
                act = self.state.get("active") or {}
                self._post("break_end" if act.get("slot") == slot else "break_start", slot)
        except Exception as e:
            log("ошибка действия %s: %r" % (name, e))
            label = "Отметка ожидает подтверждения" if self.cfg.get("pending_event") else "Нет связи"
            if getattr(self, "_last_marks_sync", None) and getattr(self, "_events_day", None) == datetime.now(TZ).date().isoformat():
                label += " · расчёт по данным на " + self._last_marks_sync
            self.state = dict(self.state, kind="offline", label=label)
        self.refresh()
        self.update_icon()

    def _post(self, typ, slot, reason=None):
        with self.lock:
            return self._post_locked(typ, slot, reason)

    def _post_locked(self, typ, slot, reason=None):
        if typ == "shift_start":
            day = datetime.now(TZ).date()
            rows = self.api.events_today()
            if day != datetime.now(TZ).date() or any(
                    row.get("type") in ("shift_start", "shift_stop") for row in rows):
                return None
        now = datetime.now(TZ)
        ev = {
            "id": "app-" + str(int(time.time())) + "-" + os.urandom(2).hex(),
            "empSlug": self.api.slug, "empName": self.cfg.get("name") or "",
            "day": now.date().isoformat(), "type": typ, "slot": slot,
            "at": now.isoformat(timespec="seconds"),
        }
        if reason:
            ev["reason"] = reason
        if (self.cfg.get("pending_event") or {}).get("empSlug") == self.api.slug:
            self._retry_event()
            return None
        previous = self.state
        self.state = dict(self.state, label="Сохраняем отметку…")
        self.update_icon()
        try:
            return self._send_event(ev)
        except urllib.error.HTTPError as error:
            if error.code not in (408, 409, 429) and error.code < 500:
                raise
            self._queue_event(ev)
            raise
        except (OSError, ValueError, http.client.HTTPException):
            self._queue_event(ev)
            raise

        finally:
            if self.state.get("label") == "Сохраняем отметку…":
                self.state = previous

    def _queue_event(self, ev):
        self.cfg["pending_event"] = ev
        save_config(self.cfg)
        self._state_online = False
        self.state = dict(self.state, kind="offline", label="Отметка ожидает подтверждения")
        self.update_icon()

    def _send_event(self, ev):
        log("отправка %s | действие %s" % (ev["type"], ev["at"]))
        result = self.api.add_event(ev)
        if not isinstance(result, list):
            raise ValueError("Сервер не подтвердил сохранение статуса. Повторите попытку.")
        row = next((r for r in result if r.get("id") == ev["id"]), None)
        if row is None:
            if ev["type"] == "shift_start" and not result:
                return None
            raise ValueError("Сервер не подтвердил сохранение статуса.")
        log("подтверждено %s | запись %s" % (ev["type"], row.get("created") or ev["at"]))
        self._notify(ev)
        return ev

    def _retry_event(self):
        ev = getattr(self, "cfg", {}).get("pending_event")
        if not ev or ev.get("empSlug") != self.api.slug:
            return
        path = ("otp_time_events?select=*&day=eq." + ev["day"]
                + "&empSlug=eq." + urllib.parse.quote(self.api.slug))
        rows = self.api.api(path)
        if not isinstance(rows, list):
            raise RuntimeError("Не удалось проверить сохранение отметки")
        saved = next((r for r in rows if r.get("id") == ev["id"]), None)
        if saved:
            log("подтверждено при сверке %s | запись %s" % (ev["type"], saved.get("created")))
        else:
            # Если руководитель уже закончил тот же перерыв, не закрывать следующий.
            pair = {"break_end": "break_start", "absence_end": "absence_start",
                    "shift_stop": "shift_start"}.get(ev["type"])
            boundaries = [r for r in rows if r.get("type") in (pair, ev["type"])
                          and (ev["type"] != "break_end" or r.get("slot") == ev.get("slot"))]
            latest = max(boundaries, key=lambda r: parse_at(r["at"]), default=None)
            earlier_return = (ev["type"] in ("break_end", "absence_end") and latest
                              and latest["type"] == ev["type"]
                              and parse_at(ev["at"]) < parse_at(latest["at"])
                              and any(r["type"] == pair and parse_at(r["at"]) <= parse_at(ev["at"])
                                      for r in boundaries))
            blocked = (ev["type"] == "shift_stop" and latest and latest["type"] == "shift_start"
                       and parse_at(latest.get("work_until")) > parse_at(ev["at"]))
            if blocked:
                log("Досрочное завершение отменено: руководитель назначил время окончания")
            elif earlier_return or not (pair and latest and (latest["type"] == ev["type"]
                                                          or parse_at(latest["at"]) > parse_at(ev["at"]))):
                self._send_event(ev)
        self.cfg.pop("pending_event", None)
        save_config(self.cfg)

    def _notify(self, ev):
        """Мгновенное сообщение в «ДисКо» (как это делает сайт).

        Отправляем сразу после записи события, чтобы перерывы/смена были видны
        в канале за секунды, а не через cron (до минуты). Ошибку не показываем:
        если не вышло — событие всё равно в базе, и cron дошлёт.
        """
        try:
            key = (self.cfg.get("cloud") or DEFAULT_CLOUD).get("key") or DEFAULT_CLOUD["key"]
            http_json(f"{self.api.url}/functions/v1/notify", "POST", {"event": ev},
                      {"apikey": key, "Authorization": "Bearer " + key, "x-otp-key": key})
        except Exception as e:
            log("notify не отправлен: %r" % (e,))

    # --- опрос и отсчёт
    def auto_close_stale(self):
        """Закрывает забытые смены: 23:59:59 того дня, когда смена началась."""
        if self.is_manager():
            return
        try:
            rows = self.api.events_since(3)
        except Exception as e:
            log("автозакрытие: не удалось прочитать события %r" % (e,))
            return
        if not rows:
            return
        by_day = {}
        for e in rows:
            by_day.setdefault(str(e.get("day") or ""), []).append(e)
        today = datetime.now(TZ).date().isoformat()
        for day, evs in by_day.items():
            if not day or day >= today:
                continue
            st = compute_state(evs)
            if not st.get("started") or st.get("stopped"):
                continue
            try:
                close_at = datetime.fromisoformat(day).replace(
                    hour=23, minute=59, second=59, tzinfo=TZ)
            except Exception:
                continue
            ev = {"type": "shift_stop", "at": close_at.isoformat(),
                  "day": day, "empSlug": self.slug, "auto": True}
            try:
                self.api.add_event(ev)
                log("автозакрытие: смена за %s закрыта 23:59:59" % day)
                self.push_feed("Смена за %s закрыта автоматически (23:59)" % day)
            except Exception as e:
                log("автозакрытие: не удалось закрыть %s: %r" % (day, e))

    def refresh_schedule(self, force=False):
        now = time.monotonic()
        if not force and now - getattr(self, "_schedule_checked", 0) < 30:
            return
        self._schedule_checked = now
        slug = self.api.slug
        if not slug or not self.api.token:
            return False
        if not force:
            self._background_notices(slug)
            if slug != self.api.slug or now < getattr(self, "_schedule_after", 0):
                return
        token = self.api.token
        self._day_run = getattr(self, "_day_run", 0) + 1
        run = self._day_run
        try:
            day = datetime.now(TZ).date().isoformat()
            params = {"p_token": self.api.token, "p_slug": "__data" if slug == "admin" else slug}
            # В полночь нужна новая смена даже при прежней версии графика.
            identity = (slug, day)
            revision = None if force or getattr(self, "_schedule_identity", None) != identity else self._schedule_revision
            try:
                if slug == "admin":
                    res = self.api.rpc("otp_schedule_delta", {**params, "p_revision": revision})
                else:
                    res = self.api.rpc("otp_schedule_view", {**params, "p_view": "day", "p_revision": revision})
            except urllib.error.HTTPError as error:
                if error.code != 404:
                    raise
                res = self.api.rpc("otp_profile_get", params)
            if (run != self._day_run or (slug, token) != (self.api.slug, self.api.token)
                    or day != datetime.now(TZ).date().isoformat()):
                return False
            if not isinstance(res, dict) or not res.get("ok"):
                raise ValueError("Сервер отклонил запрос графика")
            if res.get("unchanged") and revision:
                self._schedule_failures = self._schedule_after = 0
                return True
            if not isinstance((res.get("payload") or {}).get("schedule"), dict):
                raise ValueError("Неполный ответ графика")
            if res.get("payload"):
                self.schedule_today = schedule_day(res["payload"], slug, day)
                if force and not self.schedule_today:
                    raise ValueError("Нет подтверждённой смены")
                employee = res["payload"].get("employee") or {}
                self._operator = employee.get("id") in ("frolov", "bolgov")
                self._schedule_revision = res.get("revision")
                self._schedule_identity = identity
                self._schedule_failures = self._schedule_after = 0
                self._saved_day = (slug, token, datetime.now(TZ), self.schedule_today)
                return True
        except Exception as error:
            if run == self._day_run and (slug, token) == (self.api.slug, self.api.token):
                self._schedule_failures = min(5, getattr(self, "_schedule_failures", 0) + 1)
                self._schedule_after = time.monotonic() + min(300, 30 * 2 ** (self._schedule_failures - 1))
                self.sync_error("График", failure_text(error))
                log("график: не удалось обновить %r" % (error,))
            return False

    def saved_day_text(self):
        cached = getattr(self, "_saved_day", None)
        if not cached or cached[:2] != (self.api.slug, self.api.token) or not cached[3]:
            return "Для этого входа пока нет сохранённой смены."
        _, _, stamp, data = cached
        shift = data["shift"]
        return (f"Только просмотр. Сохранено {stamp:%d.%m.%Y %H:%M} МСК. Возможны изменения.\n"
                + " · ".join(filter(None, [data["title"], shift.get("time"), " + ".join(shift.get("role_codes") or [])]))
                + "\nПерерывы — " + ", ".join(shift.get("breaks") or []) + "\nОбед — " + (shift.get("lunch") or "—"))

    def show_saved_day(self):
        from tkinter import messagebox
        messagebox.showinfo("ОТП · Последняя загруженная смена", self.saved_day_text())

    def _background_notices(self, slug):
        try:
            self.accept_shift_requests(self.api.shift_requests())
        except Exception as error:
            log("заявки по сменам: проверить не удалось %r" % (error,))
        try:
            notices = self.api.rpc("otp_schedule_notices", {"p_token": self.api.token})
            if not notices or not notices.get("ok"):
                self.sync_error("Уведомления", "Сервер отклонил запрос")
            if notices and notices.get("ok"):
                if "messages" in notices and slug == self.api.slug:
                    self.receive_messages(slug, notices["messages"])
                elif slug == self.api.slug:
                    self.accept_schedule_notices(notices.get("list") or [])
        except Exception as error:
            self.sync_error("Уведомления", failure_text(error))
            log("публикации графика: %r" % (error,))

    def receive_messages(self, account, messages):
        alerts = []
        fresh = []
        with self._publication_lock:
            seen = list(self.cfg.get("message_alerts") or [])
            latest = {m["month"]: m["id"] for m in messages if m["kind"] != "poll"}
            active = {account + "|" + mid for mid in latest.values()}
            dirty = False
            for field in ("notice_pending", "notice_later"):
                for key in list(self.cfg.get(field, {})):
                    if key.startswith(account + "|") and key not in active:
                        self.cfg[field].pop(key, None)
                        dirty = True
            for item in messages:
                month = item["month"]
                if item["kind"] != "poll" and (item["acked"] or latest.get(month) != item["id"]):
                    continue
                if "app" in item["acked"] or not re.fullmatch(r"\d{4}-\d{2}", month):
                    continue
                key = account + "|" + item["id"]
                if key in self._confirmed_messages:
                    continue
                label = month[5:] + "." + month[:4]
                title, body = {
                    "poll": ("Открыт опрос по графику", f"Заполните пожелания на {label} в разделе «Опрос»."),
                    "published": ("График опубликован", f"График на {label} опубликован. Проверьте свои смены."),
                    "changed": ("График изменён", f"График на {label} изменён. Проверьте свои смены и линии."),
                }[item["kind"]]
                alerts.append(dict(type="notice", key=key, account=account, message=item["id"],
                                   month=month, kind=item["kind"], title=title, body=body, button="Ознакомлен(а)"))
                if key not in seen:
                    seen.append(key)
                    self.cfg.setdefault("publication_toasts", {})[key] = body
                    fresh.append(body)
            visible = {m["key"] for m in alerts}
            for key in list(self.cfg.get("publication_toasts", {})):
                if key.startswith(account + "|") and key in seen and key not in visible:
                    self.cfg["publication_toasts"].pop(key, None)
                    dirty = True
            self._messages = alerts
            if fresh or dirty:
                self.cfg["message_alerts"] = seen[-256:]
                save_config(self.cfg)
        for text in fresh:
            self.push_feed(text)
        if fresh:
            self.update_icon()

    def next_message(self):
        later = self.cfg.get("notice_later", {})
        pending = self.cfg.get("notice_pending", {})
        return next((m for m in getattr(self, "_messages", None) or []
                     if m["account"] == self.api.slug and m["key"] not in pending
                     and later.get(m["key"], 0) <= time.time()), None)

    def store_notice(self, message, later=False):
        key = message["key"]
        with self._publication_lock:
            if message["account"] != self.api.slug or not self.api.token:
                return "Вход изменился. Откройте ОТП заново."
            field = "notice_later" if later else "notice_pending"
            old = self.cfg.get(field, {})
            value = time.time() + 1800 if later else message["message"]
            self.cfg[field] = {**old, key: value}
            try:
                save_config(self.cfg)
            except Exception:
                self.cfg[field] = old
                return "Не удалось сохранить на устройстве. Повторите попытку."
        return ""

    def retry_receipts(self):
        if not self._receipt_lock.acquire(blocking=False):
            return
        try:
            slug, token = self.api.slug, self.api.token
            if not slug or not token:
                return
            for key, mid in list(self.cfg.get("notice_pending", {}).items()):
                if key != slug + "|" + mid or (slug, token) != (self.api.slug, self.api.token):
                    continue
                try:
                    res = self.api.rpc("otp_message_ack", {"p_token": token,
                                       "p_message": mid, "p_channel": "app"})
                    if not res or not res.get("ok"):
                        self.sync_error("Подтверждение", "Сервер не подтвердил получение")
                        continue
                    with self._publication_lock:
                        if self.api.slug != slug:
                            return
                        self._confirmed_messages.add(key)
                        if self._messages is not None:
                            self._messages = [m for m in self._messages if m["key"] != key]
                        self.cfg.get("notice_pending", {}).pop(key, None)
                        save_config(self.cfg)
                except Exception as exc:
                    self.sync_error("Подтверждение", failure_text(exc))
        finally:
            self._receipt_lock.release()

    def receipt_loop(self):
        if self.cfg.get("notice_pending"):
            self._receipt_wake.set()
        while self._alive:
            self._receipt_wake.wait(30)
            self._receipt_wake.clear()
            if self._alive:
                self.retry_receipts()

    def sync_error(self, stage, reason):
        self._last_sync_error = f"{datetime.now(TZ):%d.%m %H:%M:%S} МСК · {stage} — {reason}"

    def confirm_message(self, message):
        if message["kind"] != "poll":
            error = self.store_notice(message)
            if not error:
                self._receipt_wake.set()
                if self.icon:
                    try:
                        self.icon.notify("Сохранено на устройстве. При задержке связи отправим автоматически.",
                                         "ОТП · Ознакомление с графиком")
                    except Exception:
                        pass
            return error
        try:
            token = self.api.token
            if message["account"] != self.api.slug:
                return "Учётная запись изменилась."
            res = self.api.rpc("otp_message_ack", {"p_token": token,
                               "p_message": message["message"], "p_channel": "app"})
            if res and res.get("ok"):
                with self._publication_lock:
                    self._confirmed_messages.add(message["key"])
                    self._messages = [m for m in self._messages if m["key"] != message["key"]]
                return ""
        except Exception as exc:
            log("Подтверждение сообщения: %r" % (exc,))
        return "Не удалось подтвердить. Проверьте связь и повторите."

    def accept_schedule_notices(self, notices):
        """Одно уведомление за месяц на учётную запись, включая перезапуски."""
        for notice in notices:
            month = str(notice.get("month") or "")
            if not re.fullmatch(r"\d{4}-\d{2}", month):
                continue
            key = str(self.api.slug) + "|" + month
            label = month[5:7] + "." + month[:4]
            text = "График на " + label + " опубликован"
            with self._publication_lock:
                seen = list(self.cfg.get("published_notified") or [])
                poll = self.cfg.get("pollOpen") or {}
                cleared = isinstance(poll, dict) and poll.get("month") == month
                if cleared:
                    self.cfg["pollOpen"] = None
                fresh = key not in seen
                if fresh:
                    seen.append(key)
                    self.cfg["published_notified"] = seen[-48:]
                    self.cfg.setdefault("publication_toasts", {})[key] = text
                if fresh or cleared:
                    save_config(self.cfg)
            if fresh:
                self.push_feed(text)
            if fresh or cleared:
                self.update_icon()

    def accept_shift_requests(self, response):
        """Показывает новые входящие сразу, а старые решения при первом входе пропускает."""
        if not (isinstance(response, dict) and response.get("ok")
                and isinstance(response.get("list"), list)):
            return
        account = str(self.api.slug)
        actor = str(response.get("actor") or "")
        if not account or not actor:
            return
        admin = bool(response.get("admin"))
        messages, inbox_count = [], 0
        with self._shift_requests_lock:
            initialized = list(self.cfg.get("shift_requests_initialized") or [])
            first = account not in initialized
            seen = list(self.cfg.get("shift_requests_seen") or [])
            known = set(seen)
            for row in response["list"]:
                if not isinstance(row, dict) or not row.get("id"):
                    continue
                status = row.get("status")
                involved = actor in (row.get("author_slug"), row.get("recipient_slug"))
                incoming = ((status == "recipient_pending" and actor == row.get("recipient_slug"))
                            or (status == "manager_pending" and admin))
                result = (status in ("approved", "rejected", "stale", "cancelled") and involved) or (status == "manager_pending" and actor == row.get("author_slug"))
                if not incoming and not result:
                    continue
                if incoming:
                    inbox_count += 1
                key = "|".join((account, str(row["id"]), str(status), str(row.get("updated_at") or "")))
                if key in known:
                    continue
                seen.append(key)
                known.add(key)
                if first and result:
                    continue
                action = "передачу выходной смены" if row.get("kind") == "gift" else "обмен сменами"
                author = " ".join(str(row.get("author_name") or "Сотрудник").split())[:100]
                try:
                    day = datetime.fromisoformat(str(row.get("own_date"))).strftime("%d.%m.%Y")
                except ValueError:
                    day = "дату из заявки"
                if status == "recipient_pending":
                    text = f"{author} предлагает {action} на {day}. Откройте личный график для ответа."
                elif status == "manager_pending" and not admin:
                    text = "Сотрудник согласился. Заявка у руководителя."
                elif status == "cancelled":
                    text = "Заявка отменена. Смены не изменены."
                elif status == "manager_pending":
                    text = f"Заявка на {action} ({day}) ждёт вашего согласования. Откройте график отдела."
                elif status == "approved":
                    text = f"Заявка на {action} ({day}) согласована руководителем. Откройте график."
                elif status == "stale":
                    text = f"График изменился: заявка на {action} ({day}) требует нового оформления."
                else:
                    text = f"Отказ по заявке на {action}. Смены не изменены."
                    reason = row.get("decision_reason") or row.get("manager_note") or row.get("recipient_note")
                    if reason:
                        text += " " + " ".join(str(reason).split())[:160]
                from shift_details import movements
                text += "\n" + movements(row, compact=True)
                self.cfg.setdefault("shift_request_toasts", {})[key] = text
                messages.append(text)
            if first:
                initialized.append(account)
            self.cfg["shift_requests_initialized"] = initialized
            self.cfg["shift_requests_seen"] = seen[-1000:]
            self.cfg.setdefault("shift_request_inbox", {})[account] = {"count": inbox_count, "admin": admin}
            save_config(self.cfg)
        for text in messages:
            self.push_feed(text)
        self.update_icon()

    def flush_shift_request_toasts(self):
        """Не теряет уведомления до появления значка и при отказе системной службы."""
        if not self.icon or not getattr(self.icon, "visible", False):
            return
        with self._shift_requests_lock:
            pending = self.cfg.get("shift_request_toasts") or {}
            own = [key for key in pending if key.startswith(str(self.api.slug) + "|")]
            delivered = False
            for key in own:
                try:
                    self.icon.notify(pending[key], "ОТП: заявки по сменам")
                except Exception as error:
                    log("заявки по сменам: уведомление отложено %r" % (error,))
                    continue
                del pending[key]
                delivered = True
            if delivered:
                self.cfg["shift_request_toasts"] = pending
                save_config(self.cfg)

    def notify_work_until(self, rows):
        """Показываем только актуальное уведомление с последней сверки."""
        starts = [row for row in rows if row.get("type") in ("shift_start", "shift_stop")]
        row = max(starts, key=lambda e: parse_at(e.get("at")), default={})
        notice = row.get("end_notice") or {}
        if row.get("type") != "shift_start" or not notice.get("id") or not notice.get("text"):
            return
        key = str(self.api.slug) + "|" + str(notice["id"])
        if self.cfg.get("work_until_seen") == key:
            return
        icon = getattr(self, "icon", None)
        if not icon or not getattr(icon, "visible", False):
            return
        try:
            icon.notify(notice["text"], "ОТП · Окончание смены")
        except Exception as error:
            log("Окончание смены: показ отложен %r" % (error,))
            return
        self.cfg["work_until_seen"] = key
        self.push_feed(notice["text"])

    def flush_publication_toasts(self):
        if not self.icon or not getattr(self.icon, "visible", False):
            return
        with self._publication_lock:
            pending = self.cfg.get("publication_toasts") or {}
            own = {key: text for key, text in pending.items() if key.startswith(str(self.api.slug) + "|")}
            if not own:
                return
            delivered = False
            for key, text in own.items():
                try:
                    self.icon.notify(text, "ОТП: график работы")
                except Exception as error:
                    log("публикация графика: уведомление отложено %r" % (error,))
                    continue
                del pending[key]
                delivered = True
            if delivered:
                self.cfg["publication_toasts"] = pending
                save_config(self.cfg)

    def planned_state(self, state):
        if self.is_manager():
            return dict(state, kind="idle", label="Руководитель · учёт смены не требуется",
                        sec=0, active=None, started=None, stopped=None)
        day = getattr(self, "schedule_today", None)
        if (state.get("kind") == "idle" and day and not day["work"]
                and day["date"] == datetime.now(TZ).date().isoformat()):
            return dict(state, kind="off", label=day["title"])
        return state

    def refresh(self):
        with self.lock:
            return self._refresh_locked()

    def _run_schedule(self):
        try:
            self.refresh_schedule()
        finally:
            self._schedule_worker.release()

    def _refresh_locked(self):
        worker = getattr(self, "_schedule_worker", None)
        if (worker and time.monotonic() - getattr(self, "_schedule_checked", 0) >= 30
                and worker.acquire(blocking=False)):
            threading.Thread(target=self._run_schedule, daemon=True).start()
        try:
            self.auto_close_stale()
        except Exception:
            pass
        try:
            day = datetime.now(TZ).date().isoformat()
            self._retry_event()
            self.events = self.api.events_today()
            try:
                self.notify_work_until(self.events)
            except Exception as error:
                log("Окончание смены: уведомление недоступно %r" % (error,))
            self._events_day = day
            self._last_marks_sync = datetime.now(TZ).strftime("%d.%m %H:%M:%S МСК")
            self._state_online = day == datetime.now(TZ).date().isoformat()
            self.state = self.planned_state(compute_state(self.events or []))
        except Exception as e:
            self._state_online = False
            self.sync_error("Отметки", failure_text(e))
            log("нет связи при обновлении: %r" % (e,))
            label = "Отметка ожидает подтверждения" if self.cfg.get("pending_event") else "Нет связи"
            if getattr(self, "_last_marks_sync", None) and getattr(self, "_events_day", None) == datetime.now(TZ).date().isoformat():
                label += " · расчёт по данным на " + self._last_marks_sync
            self.state = dict(self.state, kind="offline", label=label)
        self.update_icon()
        return self.state

    def display_state(self):
        """Пересчёт для окна без ожидания сетевого потока и без изменения отметок."""
        state, rows = self.state, self.events
        if (rows and state.get("kind") in ("work", "pause", "absence", "offline")
                and getattr(self, "_events_day", None) == datetime.now(TZ).date().isoformat()):
            return dict(state, sec=compute_state(list(rows))["sec"])
        return state

    def tick_state(self):
        """Пересчёт времени по локальным часам — раз в секунду, без сети."""
        with self.lock:
            self._tick_state_locked()

    def _tick_state_locked(self):
        try:
            if getattr(self, "_events_day", None) not in (None, datetime.now(TZ).date().isoformat()):
                self._state_online = False
                return
            if getattr(self, "_state_online", True) is False:
                return
            if self.events:
                fresh = self.planned_state(compute_state(self.events))
                # смена могла завершиться по локальным часам — значок тоже обновляем
                if fresh.get("kind") != self.state.get("kind"):
                    self.state = fresh
                    self.update_icon()
                else:
                    self.state = fresh
        except Exception as e:
            log("пересчёт состояния: %r" % (e,))

    def state_loop(self):
        """Держит время в окне живым: пересчёт каждую секунду."""
        ticks = 0
        while self._alive:
            time.sleep(1)
            self.tick_state()
            ticks += 1
            if ticks % 60 == 0:          # раз в минуту проверяем забытые смены
                try:
                    self.auto_close_stale()
                except Exception:
                    pass

    def countdown_loop(self):
        while self._alive:
            time.sleep(1)
            try:
                self.maybe_pause_warning()
            except Exception:
                pass
            p = self.pending
            if not p:
                continue
            left = int(round(p["until"] - time.time()))
            if left <= 0:
                with self.lock:
                    if self.pending is p:
                        self.pending = None
                        self.apply(p["act"])
            else:
                try:
                    if self.icon:
                        self.icon.title = f"{p['label']} · {left} с"
                except Exception:
                    pass

    # --- напоминание о затянувшемся перерыве
    PAUSE_LIMIT = {"tech1": 15, "tech2": 15, "lunch": 60, "absence": 30}

    def reminder_active(self):
        return bool(getattr(self, "_reminder_visible", False) or self.required_reminder())

    def required_reminder(self):
        """Требование только по подтверждённым сегодняшним событиям."""
        if self.is_manager():
            return None
        day = datetime.now(TZ).date().isoformat()
        if not self._state_online or self._events_day != day:
            return None
        state = self.state
        active = state.get("active") or {}
        if active.get("type") == "break_start":
            slot = active.get("slot")
            limit = self.PAUSE_LIMIT.get(slot)
            if limit and time.time() - float(active.get("at") or 0) >= limit * 60:
                return {"key": (day, slot, active["at"]), "type": "break_end", "slot": slot,
                        "title": "Время перерыва закончилось", "button": "Вернуться к работе",
                        "body": f'{state["label"]}: лимит {limit} мин достигнут. Завершите перерыв.'}
        if state.get("kind") == "idle":
            return {"key": (day, "start"), "type": "shift_start", "slot": None,
                    "title": "Начните рабочую смену", "button": "Начать смену",
                    "body": "Нажмите кнопку, чтобы отметить начало смены."}
        return None

    def submit_reminder(self, reminder):
        """Повторное чтение защищает от устаревшего окна и чужого нажатия."""
        try:
            with self.lock:
                self.refresh()
                if not self._state_online:
                    raise RuntimeError("Нет связи с сервером. Проверьте подключение и повторите попытку.")
                current = self.required_reminder()
                if not current or current["key"] != reminder["key"]:
                    return ""
                self.pending = None
                ev = self._post(reminder["type"], reminder["slot"])
                if ev is None:
                    self.refresh()
                    self.update_icon()
                    return ""
                # POST уже подтверждён; последующий сбой GET не отменяет запись.
                self.events = self.events + [ev]
                self.state = self.planned_state(compute_state(self.events))
                self.update_icon()
            return ""
        except Exception as error:
            log("обязательное напоминание: %r" % (error,))
            return str(error)

    def reminder_loop(self):
        """Один поток Tk владеет окном; сеть выполняется отдельно от интерфейса."""
        import tkinter as tk
        root = tk.Tk()
        root.withdraw()
        root.title("ОТП — обязательный статус")
        root.overrideredirect(True)
        root.attributes("-topmost", True)
        root.configure(bg="#193449")
        panel = tk.Frame(root, bg="#ffffff", padx=28, pady=24)
        panel.pack(fill="both", expand=True, padx=3, pady=3)
        tk.Label(panel, text="ОТП · УВЕДОМЛЕНИЕ", bg="white", fg="#32617a",
                 font=("Segoe UI", 10, "bold")).pack(anchor="w")
        title = tk.Label(panel, bg="white", fg="#152b3c", font=("Segoe UI", 18, "bold"),
                         wraplength=440, justify="left")
        title.pack(anchor="w", pady=(16, 10))
        body = tk.Label(panel, bg="white", fg="#334155", font=("Segoe UI", 12),
                        wraplength=440, justify="left")
        body.pack(anchor="w")
        error = tk.Label(panel, bg="white", fg="#b42318", wraplength=440, justify="left")
        error.pack(anchor="w", pady=12)
        current = None
        busy = False

        def send():
            nonlocal busy
            if busy or not current:
                return
            busy = True
            button.configure(state="disabled", text="Сохраняем…")
            error.configure(text="")
            captured = dict(current)
            def work():
                result = (self.confirm_message(captured) if captured["type"] == "notice"
                          else self.submit_reminder(captured))
                self._reminder_results.put(result)
            threading.Thread(target=work, daemon=True).start()

        button = tk.Button(panel, command=send, bg="#086b50", fg="white", activebackground="#07553f",
                           activeforeground="white", font=("Segoe UI", 13, "bold"), pady=12)
        jump = tk.Button(panel, bg="#e1eee5", fg="#155d48", relief="flat", pady=7,
                         font=("Segoe UI", 11, "bold"))
        button.pack(fill="x")
        def postpone():
            if current and current["type"] == "notice" and current["kind"] != "poll" and not busy:
                problem = self.store_notice(current, later=True)
                if problem:
                    error.configure(text=problem)
                else:
                    root.withdraw()
            return "break"

        later = tk.Button(panel, text="Напомнить через 30 минут", command=postpone,
                          font=("Segoe UI", 11), relief="flat", pady=8)
        hint = tk.Label(panel, text="Окно закроется после подтверждения.", bg="white", fg="#526173",
                        font=("Segoe UI", 10))
        hint.pack(pady=(12, 0))
        root.protocol("WM_DELETE_WINDOW", postpone)
        root.bind("<Escape>", lambda _: postpone())

        def tick():
            nonlocal current, busy
            if not self._alive:
                root.destroy()
                return
            try:
                message = self._reminder_results.get_nowait()
                busy = False
                error.configure(text=message)
            except queue.Empty:
                pass
            previous = current
            wanted = self.required_reminder() or self.next_message()
            # При потере связи открытое требование остаётся видимым.
            if not busy and (self._state_online or current is None or current["type"] == "notice"):
                if wanted != current:
                    current = wanted
                    error.configure(text="")
            if current:
                soft = current["type"] == "notice" and current["kind"] != "poll"
                if current != previous:
                    root.withdraw()
                    root.overrideredirect(not soft)
                    root.attributes("-topmost", not soft)
                    root.title("ОТП — график" if soft else "ОТП — обязательный статус")
                    if soft:
                        later.pack(before=hint, fill="x", pady=(8, 0))
                    else:
                        later.pack_forget()
                    hint.configure(text="Можно отложить и продолжить работу." if soft
                                   else "Окно закроется после подтверждения.")
                self._reminder_visible = not soft
                if current["type"] == "notice":
                    poll = current.get("kind") == "poll"
                    url = self.poll_url() if poll else self.graph_url(current.get("month", ""))
                    jump.configure(text="Открыть опрос" if poll else "Открыть график",
                                   command=lambda target=url: self.open_section(target))
                    if not jump.winfo_manager():
                        jump.pack(before=button, fill="x", pady=(0, 8))
                else:
                    jump.pack_forget()
                title.configure(text=current["title"])
                body.configure(text=current["body"])
                if not busy:
                    button.configure(text=current["button"], state="normal")
                if (not soft or current != previous) and (root.state() != "normal" or root.winfo_reqheight() != root.winfo_height()):
                    root.update_idletasks()
                    width = min(510, root.winfo_screenwidth())
                    height = root.winfo_reqheight()
                    root.geometry(f"{width}x{height}+{max(0, (root.winfo_screenwidth()-width)//2)}"
                                  f"+{max(0, (root.winfo_screenheight()-height)//2)}")
                    root.deiconify()
                    button.focus_set()
                if not soft or current != previous:
                    root.lift()
            else:
                self._reminder_visible = False
                root.withdraw()
            root.after(500, tick)
        tick()
        root.mainloop()

    def maybe_pause_warning(self):
        """Если перерыв идёт дольше нормы — показываем уведомление в трее.

        Своё напоминание, не зависящее от «ДисКо»: сотрудник видит его даже
        при свёрнутом приложении. Одно уведомление на один перерыв.
        """
        if self.is_manager():
            return
        active = (self.state.get("active") or {}) if isinstance(self.state, dict) else {}
        if not active:
            self._pause_warn_key = ""
            return
        slot = str(active.get("slot") or "")
        key = "%s|%s" % (slot, active.get("at") or "")
        if getattr(self, "_pause_warn_key", "") == key:
            return
        try:
            raw = active.get("at")
            at = float(raw) if isinstance(raw, (int, float)) else parse_at(raw)
            mins = (time.time() - at) / 60.0
        except Exception:
            return
        limit = self.PAUSE_LIMIT.get(slot, 15)
        if mins < limit:
            return
        self._pause_warn_key = key
        title = "ОТП: перерыв затянулся"
        label = {"tech1": "Техперерыв 1", "tech2": "Техперерыв 2", "lunch": "Обед",
                 "absence": "Временное отсутствие"}.get(slot, "Перерыв")
        body = f"{label} идёт уже {int(mins)} мин (норма {limit} мин) — пора возвращаться к работе."
        log("напоминание: " + body)
        try:
            if self.icon:
                self.icon.notify(body, title)
        except Exception:
            # на части систем всплывающие уведомления недоступны — хотя бы заголовок значка
            try:
                if self.icon:
                    self.icon.title = body
            except Exception:
                pass

    def state_poll_loop(self):
        while self._alive:
            # Разносим фоновый опрос и пропускаем его во время активной синхронизации.
            time.sleep(POLL_SECONDS + (time.monotonic_ns() % 3000) / 1000)
            if not self.lock.acquire(blocking=False):
                continue
            try:
                self.refresh()
            except Exception as error:
                self.sync_error("Обновление", failure_text(error))
            finally:
                self.lock.release()

    def _tray_ready(self, icon):
        """pystray вызывает setup после создания системного окна значка."""
        icon.visible = True
        self.update_icon()

    # --- запуск
    def run(self):
        if not self.api.token:
            if not self.login_dialog():
                return
        # Установка и обновление включают автозапуск без запроса сотруднику.
        try:
            enforce_autostart(self.cfg)
        except Exception as error:
            log("обязательный автозапуск: %r" % (error,))
        threading.Thread(target=self.receipt_loop, daemon=True).start()
        self.refresh()
        threading.Thread(target=self.reminder_loop, daemon=True).start()
        # после обновления один раз показываем, что изменилось
        threading.Thread(target=self.maybe_show_whatsnew, daemon=True).start()
        # глобальные горячие клавиши (Windows) из настроек
        self.start_hotkeys()
        # ежедневная проверка обновлений (и сразу при запуске)
        threading.Thread(target=self.update_loop, daemon=True).start()
        # проверка новых данных на странице (график, бонусы, награды)
        threading.Thread(target=self.content_loop, daemon=True).start()
        threading.Thread(target=self.state_poll_loop, daemon=True).start()
        threading.Thread(target=self.state_loop, daemon=True).start()

        from pystray import Icon
        IconClass = Icon  # обычная иконка: пystray сам зовёт пункт по умолчанию
        self.icon = IconClass(APP_NAME, self.make_icon(self.state["kind"]),
                         self.status_line(), menu=self.menu())
        threading.Thread(target=self.poll_loop, daemon=True).start()
        threading.Thread(target=self.countdown_loop, daemon=True).start()
        # сторож: если цикл сообщений завершится сам (ошибка внутри библиотеки),
        # поднимаем значок заново, а не оставляем «призрачную» иконку
        for attempt in range(1, 4):
            try:
                self.icon.run(setup=self._tray_ready)
                if not self._alive or getattr(self, "_quitting", False):
                    break
                log("трей: цикл завершился неожиданно (попытка %d) — перезапускаю" % attempt)
            except Exception as e:
                log("трей: сбой цикла (%r)" % (e,))
            if not self._alive or getattr(self, "_quitting", False):
                break
            time.sleep(2)
            try:
                from pystray import Icon as _I
                self.icon = Icon(APP_NAME, self.make_icon(self.state["kind"]),
                                 self.status_line(), menu=self.menu())
            except Exception as e:
                log("трей: не удалось поднять заново (%r)" % (e,))
                break

    def toggle_autostart(self):
        """Включает/выключает запуск при входе в Windows."""
        on = not autostart_enabled()
        ok = set_autostart(on)
        try:
            self.cfg["autostart"] = bool(on)
            save_config(self.cfg)
        except Exception:
            pass
        try:
            self.icon.update_menu()
        except Exception:
            pass
        if not ok:
            notify_balloon("Автозапуск", "Не удалось изменить автозапуск. Проверьте журнал приложения.")
        else:
            notify_balloon("Автозапуск", "Автозапуск включён." if on else "Автозапуск выключен.")

    def restart_app(self, item=None):
        """Перезапуск: старый процесс выходит, новый стартует через паузу.

        Пауза обязательна: иначе новый экземпляр видит занятый мьютекс
        и завершается, а старый уже закрылся — приложение пропадает.
        """
        try:
            exe = sys.executable
            args = [exe] if getattr(sys, "frozen", False) else [exe, os.path.abspath(__file__)]
            # прямой запуск: cmd/start в отсоединённом процессе не работал,
            # а гонку за единственный экземпляр закрывает ожидание мьютекса
            flags = 0x00000008 | 0x00000200          # DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP
            subprocess.Popen(args, creationflags=flags, close_fds=True,
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            log("перезапуск: новый экземпляр запущен, ждёт освобождения защиты")
        except Exception as e:
            log("перезапуск: %r" % (e,))
        self._alive = False
        self._quitting = True
        threading.Timer(0.3, lambda: os._exit(0)).start()

    def quit_app(self):
        if self.reminder_active():
            log("выход недоступен: сначала измените обязательный статус")
            return
        self._alive = False
        self._quitting = True
        try:
            if getattr(self, "hotkeys", None):
                self.hotkeys.stop()
        except Exception:
            pass
        try:
            if self.icon:
                self.icon.stop()
        except Exception:
            pass
        # окна работают в своих потоках — завершаем процесс явно
        threading.Timer(0.4, lambda: os._exit(0)).start()

    # --- справка и «О программе»
    def _open_whatsnew(self):
        """Открывает историю версий и помечает «что нового» просмотренным."""
        self.cfg["whatsnewSeen"] = True
        try:
            save_config(self.cfg)
        except Exception:
            pass
        self.changelog_window(only_current=True)

    def changelog_window(self, only_current=False):
        """История версий: что менялось и что исправлялось."""
        import tkinter as tk
        from tkinter import ttk
        root = tk.Tk()
        root.title("ОТП — что нового" if only_current else "ОТП — история обновлений")
        root.geometry("640x580")
        cur = current_changes()
        head = f"Версия {VERSION}" + (f" · {cur.get('date', '')}" if cur else "")
        tk.Label(root, text=head, font=("Segoe UI", 14, "bold")).pack(pady=(14, 2))
        if cur and cur.get("title"):
            tk.Label(root, text=cur["title"], font=("Segoe UI", 10), fg="#0e7490").pack()

        frame = tk.Frame(root)
        frame.pack(fill="both", expand=True, padx=14, pady=10)
        scroll = ttk.Scrollbar(frame, orient="vertical")
        text = tk.Text(frame, wrap="word", yscrollcommand=scroll.set, borderwidth=0,
                       font=("Segoe UI", 10), padx=10, pady=8)
        scroll.config(command=text.yview)
        scroll.pack(side="right", fill="y")
        text.pack(side="left", fill="both", expand=True)

        text.tag_configure("ver", font=("Segoe UI", 12, "bold"), spacing1=10, spacing3=2)
        text.tag_configure("date", foreground="#6b7280")
        text.tag_configure("item", lmargin1=18, lmargin2=18, spacing3=2)

        items = CHANGELOG if not only_current else ([cur] if cur else [])
        for v in items:
            marker = "   ← эта версия" if v.get("version") == VERSION else ""
            text.insert("end", f"{v.get('version')} · {v.get('title', '')}", "ver")
            text.insert("end", f"   {v.get('date', '')}{marker}\n", "date")
            for it in v.get("items") or []:
                text.insert("end", f"• {it}\n", "item")
        text.configure(state="disabled")

        tk.Button(root, text="Понятно", command=root.destroy, width=16).pack(pady=(0, 14))
        root.mainloop()

    def maybe_show_whatsnew(self):
        """После обновления сообщаем о новой версии БЕЗ открытия окон.

        Раньше окно создавалось из фонового потока — это подвешивало трей
        (иконка переставала отвечать). Окно истории человек открывает сам.
        """
        if self.cfg.get("lastVersion") == VERSION:
            return
        first_run = not self.cfg.get("lastVersion")
        self.cfg["lastVersion"] = VERSION
        self.cfg["whatsnewSeen"] = bool(first_run)
        try:
            save_config(self.cfg)
        except Exception:
            pass
        if first_run:
            return
        text = "Обновлено до версии %s — что изменилось, смотрите в «О программе → История версий»." % VERSION
        self.push_feed(text)
        try:
            if self.icon:
                self.icon.notify(text, "ОТП обновилось")
        except Exception:
            pass

    def about_window(self):
        import tkinter as tk
        root = tk.Tk()
        root.title("О программе «ОТП»")
        root.geometry("560x430")
        tk.Label(root, text="ОТП — учёт рабочего времени", font=("Segoe UI", 14, "bold")).pack(pady=(16, 4))
        tk.Label(root, text=f"Версия {VERSION}", font=("Segoe UI", 11)).pack()
        text = ("Приложение отдела технической поддержки: смена, перерывы, обед,\n"
                "временное отсутствие — без браузера, прямо из трея.\n\n"
                "Напоминает о затянувшемся перерыве и открытом опросе, сообщает о новых\n"
                "данных на вашей странице (график, бонусы, награды) и обновляется само.\n\n"
                "Автор: Евгений Евгеньевич Яковлев\n"
                "Разработчики: Евгений Яковлев, Андрей Болгов")
        tk.Label(root, text=text, justify="left", wraplength=500).pack(padx=16, pady=10)

        btns = tk.Frame(root)
        btns.pack(pady=6)
        tk.Button(btns, text="История обновлений", width=20,
                  command=lambda: threading.Thread(target=self.changelog_window, daemon=True).start()).pack(side="left", padx=6)
        tk.Button(btns, text="Закрыть", command=root.destroy, width=12).pack(side="left", padx=6)
        root.mainloop()

    def help_window(self):
        """Справка сотруднику: по-человечески, с картинкой значков."""
        import tkinter as tk
        from tkinter import ttk
        root = tk.Tk()
        root.title("ОТП — справка")
        root.geometry("640x560")
        wrap = tk.Frame(root)
        wrap.pack(fill="both", expand=True)
        txt = tk.Text(wrap, wrap="word", padx=14, pady=12, font=("Segoe UI", 10))
        bar = ttk.Scrollbar(wrap, command=txt.yview)
        txt.configure(yscrollcommand=bar.set)
        bar.pack(side="right", fill="y")
        txt.pack(side="left", fill="both", expand=True)

        def head(s):
            txt.insert("end", "\n" + s + "\n", ("h",))

        txt.tag_configure("h", font=("Segoe UI", 11, "bold"), spacing1=8, spacing3=4)
        txt.insert("end",
            "ОТП — приложение учёта рабочего времени.\n"
            "Живёт значком в трее и позволяет без браузера начинать смену,\n"
            "делать перерывы, обед, отмечать отсутствие и завершать смену.\n")
        head("Значок и его цвета")
        # картинка со состояниями значка (реальный файл из комплекта)
        try:
            from PIL import Image, ImageTk
            p = icons_dir() / "tray-states.png"
            if p.exists():
                img = Image.open(p)
                w = min(560, img.width)
                img = img.resize((w, int(img.height * w / img.width)))
                photo = ImageTk.PhotoImage(img)
                txt.image_create("end", image=photo)
                txt.image = photo          # удерживаем ссылку
                txt.insert("end", "\n")
        except Exception as e:
            log("справка: картинку не показать (%r)" % (e,))
        txt.insert("end",
            "зелёный — работаете · жёлтый — перерыв · сиреневый — обед\n"
            "голубой — отсутствие · серый — смена не начата · красный — нет связи\n")
        head("Первый запуск")
        txt.insert("end",
            "1. Вставьте ссылку на свою страницу (её присылает руководитель)\n"
            "   или только код из ссылки. Если ссылка в буфере обмена — подставится сама.\n"
            "2. Введите пароль (галочка «показать пароль» поможет проверить ввод).\n"
            "3. «Войти». Значок появится в трее только после успешного входа.\n"
            "Больше пароль спрашивать не будет — он хранится на этом компьютере.\n")
        head("Как пользоваться")
        txt.insert("end",
            "Нажмите на значок — откроется меню. Перед действием идёт отсчёт\n"
            "10 секунд с кнопкой «Отмена»; повторное нажатие применяет сразу.\n"
            "Windows: значок справа внизу (может быть в «^»).\n"
            "macOS: значок в меню-баре сверху справа.\n")
        head("Горячие клавиши (Windows)")
        txt.insert("end",
            "Ctrl+Alt+S — начать смену        Ctrl+Alt+A — временное отсутствие\n"
            "Ctrl+Alt+B — техперерыв 1         Ctrl+Alt+R — вернуться с перерыва\n"
            "Ctrl+Alt+L — обед                 Ctrl+Alt+E — завершить смену\n"
            "Свои сочетания: меню → «Горячие клавиши…». Если сочетание занято\n"
            "другой программой, в журнале будет строка об этом.\n")
        head("Напоминания")
        txt.insert("end",
            "• Перерыв идёт дольше нормы (техперерыв 15 мин, обед 60 мин,\n"
            "  отсутствие 30 мин) — появится уведомление в трее.\n"
            "• Изменились данные на странице (график, бонусы, награды) —\n"
            "  придёт сообщение «Новое на странице: …».\n"
            "• Вышла новая версия программы — приложение обновится само\n"
            "  (настройки и данные при этом сохраняются).\n")
        head("Если что-то не так")
        txt.insert("end",
            "• «Неверный пароль или ссылка» — в окне видно ответ сервера\n"
            "  и код страницы; проверьте ссылку и пароль у руководителя.\n"
            "• «Нет связи» — проверьте интернет/VPN; приложение переподключится.\n"
            "• Подробности всегда в «Журнал приложения».\n"
            "• Проверить обновление вручную: меню → «Проверить обновление».\n")
        txt.configure(state="disabled")

        btns = tk.Frame(root)
        btns.pack(fill="x")
        tk.Button(btns, text="Открыть мою страницу", command=lambda: webbrowser.open(self.page_url()),
                  width=20).pack(side="left", padx=10, pady=8)
        tk.Button(btns, text="Закрыть", command=root.destroy, width=12).pack(side="right", padx=10, pady=8)
        root.mainloop()

    # --- горячие клавиши
    def hotkey_combos(self) -> dict:
        combos = dict(DEFAULT_HOTKEYS)
        saved = self.cfg.get("hotkeys") or {}
        for k, v in saved.items():
            if k in combos and isinstance(v, str):
                combos[k] = v
        return combos

    def start_hotkeys(self):
        try:
            if getattr(self, "hotkeys", None):
                self.hotkeys.stop()
        except Exception:
            pass
        if self.cfg.get("hotkeysOff"):
            log("горячие клавиши отключены в настройках")
            return
        try:
            self.hotkeys = Hotkeys(self, self.hotkey_combos())
            threading.Thread(target=self.hotkeys.run, daemon=True).start()
        except Exception as e:
            log("горячие клавиши: %r" % (e,))

    def hotkeys_dialog(self):
        """Окно настройки сочетаний.

        На время работы окна глобальные клавиши приостанавливаются — иначе
        Ctrl+Alt+S перехватывался приложением и в поле нельзя было напечатать
        сочетание. Сочетание можно набрать текстом или просто нажать нужные клавиши.
        """
        import tkinter as tk
        from tkinter import messagebox
        combos = self.hotkey_combos()
        # пауза глобальных клавиш, пока окно открыто
        try:
            if getattr(self, "hotkeys", None):
                self.hotkeys.stop()
        except Exception:
            pass
        root = tk.Tk()
        root.title("ОТП — горячие клавиши")
        root.geometry("560x430")
        tk.Label(root, anchor="w", justify="left",
                 text="Нажмите нужные клавиши в поле (например Ctrl+Alt+S) — сочетание подставится.\n"
                      "Или впишите вручную: ctrl+alt+s, shift+f5, ctrl+alt+1.\n"
                      "Пустое поле — действие без горячей клавиши.").pack(fill="x", padx=12, pady=(10, 6))

        off_var = tk.BooleanVar(master=root, value=bool(self.cfg.get("hotkeysOff")))
        entries = {}

        def key_name(sym: str):
            s = sym.lower()
            if len(s) == 1 and (s.isalnum() or s in "`-=[];',./\\"):
                return s
            if s.startswith("f") and s[1:].isdigit() and 1 <= int(s[1:]) <= 12:
                return s
            if s == "space":
                return "space"
            return None

        def make_handler(entry):
            def on_key(ev):
                if ev.keysym in ("Shift_L", "Shift_R", "Control_L", "Control_R", "Alt_L", "Alt_R"):
                    return "break"
                if ev.keysym in ("BackSpace", "Delete"):
                    entry.delete(0, "end")
                    return "break"
                if ev.keysym == "Escape":
                    entry.delete(0, "end")
                    return "break"
                mods = []
                if ev.state & 0x4:
                    mods.append("ctrl")
                if ev.state & 0x8:
                    mods.append("alt")
                if ev.state & 0x1:
                    mods.append("shift")
                key = key_name(ev.keysym)
                if not key or not mods:
                    return "break"
                entry.delete(0, "end")
                entry.insert(0, "+".join(mods + [key]))
                return "break"
            return on_key

        for act, label in Hotkeys.ACTIONS:
            rowf = tk.Frame(root)
            rowf.pack(fill="x", padx=12, pady=2)
            tk.Label(rowf, text=label, width=24, anchor="w").pack(side="left")
            e = tk.Entry(rowf, width=20, state="normal")
            e.insert(0, combos.get(act, ""))
            e.pack(side="left")
            e.bind("<KeyPress>", make_handler(e))
            entries[act] = e

        chk = tk.Checkbutton(root, text="Отключить горячие клавиши (действия только через меню значка)",
                             variable=off_var)
        chk.pack(anchor="w", padx=12, pady=(8, 0))

        def save():
            new = {}
            for act, e in entries.items():
                txt = e.get().strip().lower()
                if not txt:
                    new[act] = ""
                    continue
                if Hotkeys.parse(txt) is None:
                    messagebox.showerror("ОТП", f"Не понял сочетание «{txt}».\n"
                                                "Нужны модификатор и клавиша, например ctrl+alt+s.")
                    return
                new[act] = txt
            self.cfg["hotkeys"] = new
            self.cfg["hotkeysOff"] = bool(off_var.get())
            save_config(self.cfg)
            self.start_hotkeys()
            log("горячие клавиши сохранены: %r, отключены: %s" % (new, self.cfg["hotkeysOff"]))
            # сообщение показываем ДО закрытия окна: после destroy() у messagebox
            # нет живого окна-родителя, и кнопка «ОК» перестаёт нажиматься
            was_off = self.cfg["hotkeysOff"]
            messagebox.showinfo(
                "ОТП",
                "Сохранено. Горячие клавиши " + ("отключены" if was_off else "включены") + ".\n"
                "Настройки лежат отдельно от программы, обновление их не затирает.",
                parent=root)
            root.destroy()

        def reset():
            off_var.set(False)
            for act, e in entries.items():
                e.delete(0, "end")
                e.insert(0, DEFAULT_HOTKEYS.get(act, ""))

        def cancel():
            root.destroy()
            self.start_hotkeys()

        btns = tk.Frame(root)
        btns.pack(pady=14)
        tk.Button(btns, text="Сохранить", command=save, width=14).pack(side="left", padx=6)
        tk.Button(btns, text="По умолчанию", command=reset, width=14).pack(side="left", padx=6)
        tk.Button(btns, text="Отмена", command=cancel, width=10).pack(side="left", padx=6)
        root.protocol("WM_DELETE_WINDOW", cancel)
        root.mainloop()

    # --- обновление
    def update_loop(self):
        """Проверяет обновление при запуске и далее раз в сутки."""
        while self._alive:
            try:
                info = update_available()
                if info and getattr(self, "_win_alive", False):
                    log("обновление: отложено, пока открыто окно")
                    info = None
                if info:
                    log("обновление: ставлю версию %s" % info.get("version"))
                    install_update(info)   # перезапуск; настройки и статусы сохраняются
            except Exception as e:
                log("обновление: %r" % (e,))
            for _ in range(24 * 60):      # спим сутки, просыпаясь каждую минуту
                if not self._alive:
                    return
                time.sleep(60)

    def check_updates_manual(self):
        from tkinter import messagebox
        info = update_available()
        if not info:
            messagebox.showinfo("ОТП", f"Обновлений нет. Версия {VERSION}.")
            return
        ver = str(info.get("version") or "")
        ch = changes_of(ver)
        lines = []
        if ch and ch.get("title"):
            lines.append(ch["title"])
        for it in (ch.get("items") or [])[:7]:
            lines.append("• " + it)
        notes = "\n".join(lines) if lines else "\n".join(info.get("notes") or [])
        text = f"Доступна версия {ver}.\n\n" + (notes + "\n\n" if notes else "")
        text += "Установить сейчас? Настройки и статусы сохранятся."
        if messagebox.askokcancel("ОТП — обновление", text):
            install_update(info)

    # --- новые данные на странице (график, бонусы, награды)
    def content_loop(self):
        """Раз в несколько часов сверяет страницу и сообщает об изменениях."""
        first = True
        while self._alive:
            try:
                self.check_content(silent=first)
                first = False
            except Exception as e:
                log("новые данные: ошибка %r" % (e,))
            for _ in range(6 * 60):          # проверяем примерно каждые 6 часов
                if not self._alive:
                    return
                time.sleep(60)

    def poll_loop(self):
        """Опрос по графику проверяем часто: он мог открыться только что."""
        while self._alive:
            try:
                self.check_poll()
            except Exception as e:
                log("опрос: ошибка %r" % (e,))
            for _ in range(60):
                if not self._alive:
                    return
                time.sleep(1)

    def check_content(self, silent=False):
        slug = self.api.slug or self.cfg.get("slug") or ""
        if not slug or not self.api.token:
            # без входа данных нет: не пытаемся читать старый публичный файл (404 в журнале)
            return []
        payload = None
        try:
            params = {"p_token": self.api.token, "p_slug": slug}
            if slug in ("admin", "__data"):
                res = self.api.rpc("otp_profile_get", params)
            else:
                res = self.api.rpc("otp_schedule_view", {**params, "p_view": "content"})
            if res and res.get("ok") and res.get("payload"):
                try:
                    pl = res.get("payload") or {}
                    emp = pl.get("employee") if isinstance(pl, dict) else None
                    nm = (emp or pl).get("norm_min") if isinstance((emp or pl), dict) else None
                    if nm:
                        self.norm_sec = int(float(nm) * 60)
                        log("норма дня: %s мин" % int(float(nm)))
                except Exception:
                    pass
                payload = res["payload"]
        except Exception as e:
            log("данные сайта: RPC недоступен %r" % (e,))
        if not payload:
            return []          # публичного файла больше нет — тихо выходим
        new = content_snapshot(slug, payload)
        if not new:
            return []
        old = self.cfg.get("content") or None
        changed = content_diff(old, new)
        if str(self.api.slug) + "|" + str(new.get("schedule_month")) in (self.cfg.get("published_notified") or []):
            changed = [item for item in changed if item != "график"]
        self.cfg["content"] = new
        try:
            save_config(self.cfg)      # снимок лежит в конфиге, обновление его не стирает
        except Exception:
            pass
        if not changed:
            if not silent:
                log("новые данные: изменений нет")
            return []
        text = "Новое на странице: " + ", ".join(changed)
        log("новые данные: " + text)
        self.push_feed(text)
        try:
            if self.icon:
                self.icon.notify(text, "ОТП: обновились данные")
        except Exception:
            try:
                if self.icon:
                    self.icon.title = text
            except Exception:
                pass
        return changed

    def check_poll(self):
        """Объявляем каждое открытие опроса и повторяем показ при сбое трея."""
        if self.is_manager() or not self.api.token:
            return None
        try:
            res = self.api.poll_my()
        except Exception as error:
            log("опрос: проверить не удалось %r" % (error,))
            return None
        if not (res and res.get("ok")):
            return None
        poll = res.get("poll")
        due = (poll or {}).get("due_at")
        expired = due and datetime.fromisoformat(due) <= datetime.now(TZ)
        if not poll or res.get("answers") or expired:
            if self.cfg.get("pollOpen"):
                self.cfg["pollOpen"] = None
                save_config(self.cfg)
            return None

        month = str(poll.get("month") or "")
        revision = (poll.get("params") or {}).get("notice_revision") or "open"
        key = f"{self.api.slug}|{poll['id']}|{revision}|{datetime.now(TZ).date().isoformat()}"
        self.cfg["pollOpen"] = {"month": month, "due": due or ""}
        text = f"Открыт опрос по графику на {month}. Заполните пожелания в разделе «Опрос»."
        if getattr(self, "_messages", None) is not None:
            return poll
        if self.cfg.get("poll_feed_key") != key:
            self.cfg["poll_feed_key"] = key
            self.push_feed(text)
        if self.cfg.get("poll_notified") == key or not self.icon or not self.icon.visible:
            return None
        try:
            self.icon.notify(text, "ОТП: пожелания по графику")
        except Exception as error:
            log("опрос: уведомление отложено %r" % (error,))
            return None
        self.cfg["poll_notified"] = key
        save_config(self.cfg)
        return poll

    def check_content_manual(self):
        from tkinter import messagebox
        changed = self.check_content()
        if changed:
            messagebox.showinfo("ОТП", "Новое: " + ", ".join(changed))
        else:
            messagebox.showinfo("ОТП", "Изменений на странице нет.")

    # --- вход
    def login_dialog(self):
        import tkinter as tk
        root = tk.Tk()
        root.title("ОТП — вход")
        root.geometry("500x310")
        tk.Label(root, text="Ссылка на свою страницу (или её код):",
                 anchor="w").pack(fill="x", padx=12, pady=(12, 2))
        link = tk.Entry(root)
        link.pack(fill="x", padx=12)
        tk.Label(root, text="Пустое поле — вход руководителя (пароль администратора)",
                 anchor="w", fg="#6b7280").pack(fill="x", padx=12, pady=(2, 0))
        # вставка из буфера: пункт меню + кнопка, чтобы работало и без Ctrl+V
        def paste_into(entry):
            try:
                txt = root.clipboard_get()
            except Exception:
                return
            try:
                entry.insert("end", str(txt).strip())
            except Exception:
                pass

        menu = tk.Menu(root, tearoff=0)
        menu.add_command(label="Вставить", command=lambda: paste_into(link))
        menu.add_command(label="Очистить", command=lambda: link.delete(0, "end"))

        def popup(ev):
            try:
                menu.tk_popup(ev.x_root, ev.y_root)
            finally:
                menu.grab_release()

        link.bind("<Button-3>", popup)
        link.bind("<Control-v>", lambda e: (paste_into(link), "break")[1])
        link.bind("<Shift-Insert>", lambda e: (paste_into(link), "break")[1])
        tk.Label(root, text="Пароль:", anchor="w").pack(fill="x", padx=12, pady=(10, 2))
        pwd = tk.Entry(root, show="*")
        pwd.pack(fill="x", padx=12)
        # «показать пароль» — чтобы видеть опечатки при вводе
        show_var = tk.BooleanVar(master=root, value=False)

        def toggle_pwd():
            pwd.config(show="" if show_var.get() else "*")

        tk.Checkbutton(root, text="показать пароль", variable=show_var,
                       command=toggle_pwd, anchor="w").pack(fill="x", padx=10, pady=(2, 0))
        hint = tk.Label(root, text="", anchor="w", fg="#b45309")
        hint.pack(fill="x", padx=12, pady=(6, 0))
        # если в буфере обмена лежит ссылка на сайт — подставляем сразу
        try:
            clip = str(root.clipboard_get() or "")
            if "videoxiter.github.io" in clip or "/team/" in clip:
                link.insert(0, clip.strip())
        except Exception:
            pass
        result = {"ok": False}

        SECTIONS = {"development", "duties", "dynamics", "hours", "people",
                    "schedule", "settings", "1bceb335668c"}

        def parse_code(raw):
            """Ссылка → код страницы. Пусто или ссылка на дашборд → вход руководителя."""
            raw = (raw or "").strip()
            if not raw:
                return "admin"
            if "/team/" in raw:
                return raw.split("/team/", 1)[1].split("/", 1)[0].strip("/")
            if raw.startswith("http"):
                parts = [p for p in raw.split("?")[0].split("#")[0].split("/") if p]
                for seg in reversed(parts):
                    if seg not in SECTIONS and "." not in seg:
                        return seg
                return "admin"
            return raw.strip("/")

        replies = queue.Queue()

        def request(code, password):
            try:
                res = self.api.login(code, password)
                dev = self.api.claim_device("Приложение OTP") if res.get("ok") else ""
            except Exception:
                log("вход: unexpected")
                res, dev = {"ok": False, "error": "response"}, ""
            replies.put((res, dev))

        def poll():
            try:
                res, dev = replies.get_nowait()
            except queue.Empty:
                root.after(100, poll)
                return
            if not res.get("ok"):
                messages = {
                    "network": "Нет связи с сервером входа. Проверьте подключение.",
                    "timeout": "Сервер не ответил вовремя. Повторите вход позже.",
                    "certificate": "Не удалось проверить сертификат сервера входа.",
                    "response": "Ответ сервера получен не полностью. Повторите вход.",
                    "server": "Ошибка сервера входа. Повторите попытку позже.",
                    "bad_password": "Проверьте ссылку и пароль.",
                    "too_many_attempts": "Слишком много попыток. Попробуйте позже.",
                }
                hint.config(text=messages.get(res.get("error"), "Сервер отклонил вход. Проверьте данные."))
                for widget in (link, pwd, submit):
                    widget.config(state="normal")
                submit.config(text="Войти")
                return
            self.cfg.update({"token": self.api.token, "slug": self.api.slug,
                             "device": dev or self.cfg.get("device") or "",
                             "name": res.get("fio") or "",
                             "cloud": self.cfg.get("cloud") or DEFAULT_CLOUD})
            save_config(self.cfg)
            result["ok"] = True
            root.destroy()

        def go(_=None):
            if submit["state"] == "disabled":
                return
            code, password = parse_code(link.get()), pwd.get()
            if not password:
                hint.config(text="Введите пароль.")
                return
            for widget in (link, pwd, submit):
                widget.config(state="disabled")
            hint.config(text="Проверяем данные входа…")
            submit.config(text="Выполняется вход…")
            threading.Thread(target=request, args=(code, password), daemon=True).start()
            root.after(100, poll)

        submit = tk.Button(root, text="Войти", command=go, width=22)
        submit.pack(pady=10)
        pwd.bind("<Return>", go)
        link.focus_set()
        root.mainloop()
        return result["ok"]


def selftest() -> int:
    cfg = load_config()
    api = Api(cfg)
    print("конфиг:", CONFIG_PATH, "| токен:", "есть" if api.token else "нет", "| slug:", api.slug or "-")
    print("иконки:", icons_dir(), "| есть tray-work-32:", (icons_dir() / "tray-work-32.png").exists())
    now = datetime.now(TZ)
    ev = [{"type": "shift_start", "at": (now - timedelta(hours=1)).isoformat()},
          {"type": "break_start", "slot": "tech1", "at": (now - timedelta(minutes=10)).isoformat()}]
    st = compute_state(ev)
    print("тест состояния:", st["kind"], st["label"], hms(st["sec"]))
    assert st["kind"] == "pause" and st["active"]["slot"] == "tech1", st
    ev2 = ev + [{"type": "break_end", "slot": "tech1", "at": (now - timedelta(minutes=5)).isoformat()}]
    st2 = compute_state(ev2)
    assert st2["kind"] == "work" and "tech1" in st2["used"], st2
    print("selftest: OK")
    return 0


_MUTEX_HANDLE = None
MUTEX_NAME = "OTP_Tray_SingleInstance"


def already_running(wait_seconds: float = 6.0) -> bool:
    """Не даём открыть второй экземпляр (после обновления бывало два значка)."""
    global _MUTEX_HANDLE
    if os.name != "nt":
        return False
    try:
        import ctypes
        k32 = ctypes.windll.kernel32
        global _MUTEX_HANDLE
        deadline = time.time() + wait_seconds
        attempt = 0
        while True:
            attempt += 1
            handle = k32.CreateMutexW(None, False, MUTEX_NAME)
            err = k32.GetLastError()
            if err != 183:                      # ERROR_ALREADY_EXISTS
                _MUTEX_HANDLE = handle
                if attempt > 1:
                    log("мьютекс: защита освободилась (попыток %d)" % attempt)
                return False
            # ВАЖНО: закрываем свой хэндл, иначе он сам держит объект живым
            # и ожидание никогда не увидит, что старый процесс вышел
            try:
                k32.CloseHandle(handle)
            except Exception:
                pass
            if time.time() >= deadline:
                log("мьютекс: защита занята дольше %d с" % int(wait_seconds))
                return True
            time.sleep(0.4)
        return k32.GetLastError() == 183      # ERROR_ALREADY_EXISTS
    except Exception:
        return False


def install_crash_logging():
    """Пишет необработанные ошибки в журнал: без этого «зависло» не разобрать."""
    import traceback

    def write(exc_type, exc, tb):
        try:
            log("СБОЙ: " + "".join(traceback.format_exception(exc_type, exc, tb))[:4000])
        except Exception:
            pass

    sys.excepthook = write
    try:
        threading.excepthook = lambda a: write(a.exc_type, a.exc_value, a.exc_traceback)
    except Exception:
        pass
    try:
        import tkinter
        tkinter.Tk.report_callback_exception = lambda self, et, ev, tb: write(et, ev, tb)
    except Exception:
        pass


def main():
    if len(sys.argv) == 3 and sys.argv[1] in ("--upgrade", "--upgrade-qa"):
        try:
            otp_upgrade.install(sys.argv[2], sys.argv[1] == "--upgrade-qa")
            return 0
        except Exception as exc:
            (Path(sys.executable).parent.parent / "otp-upgrade-error.txt").write_text(
                str(exc), encoding="utf-8-sig")
            return 1
    install_crash_logging()
    if "--selftest" in sys.argv:
        return selftest()
    if already_running():
        log("приложение уже запущено — второй экземпляр не нужен")
        return 0
    App().run()
    return 0


if __name__ == "__main__":
    sys.exit(main())
