"""Безопасные контрольные точки подпроцессов публикации."""
import json
import re
import urllib.error
import urllib.request
import time
import subprocess

PREFIX = "OTP_PROGRESS "
last_stage = "load"
last_progress = 0


def report(stage, percent, message="", **links):
    global last_stage, last_progress
    last_stage, last_progress = stage, percent
    print(PREFIX + json.dumps({"stage": stage, "progress": percent, "message": message,
                              "result": links}, ensure_ascii=False), flush=True)


def safe_error(error):
    if isinstance(error, urllib.error.HTTPError):
        reasons = {401: "Не выполнен вход в сервис", 403: "Нет прав на чтение или запись",
                   404: "Страница или ресурс не найдены", 409: "Конфликт версий: страницу изменили одновременно"}
        return f"HTTP {error.code}: {reasons.get(error.code, 'Сервис отклонил запрос')}"
    if isinstance(error, (TimeoutError, urllib.error.URLError)):
        return "Нет соединения с сервисом или превышено время ожидания"
    value = str(error)
    if "FileNotFoundError" in value or isinstance(error, FileNotFoundError):
        return "Не найден необходимый файл данных или настроек агента"
    value = re.sub(r"(?i)(Basic|Bearer)\s+[a-z0-9+/=._-]+", "[авторизация скрыта]", value)
    value = re.sub(r'''(?i)((?:authorization|password|token|apikey|secret|api_key)["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)''', r"\1[скрыто]", value)
    value = re.sub(r"(https?://)[^\s/:]+:[^\s/@]+@", r"\1[скрыто]@", value)
    value = re.sub(r"eyJ[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+", "[ключ скрыт]", value)
    return value[:600] or "Ошибка без описания"


def fail(error):
    report(last_stage + "_error", last_progress, safe_error(error))


def wait_public_file(relative_path, expected, normalize_text=False):
    deadline = time.monotonic() + 180
    normalize = (lambda value: value.replace(b"\r\n", b"\n")) if normalize_text else (lambda value: value)
    while time.monotonic() < deadline:
        try:
            req = urllib.request.Request("https://videoxiter.github.io/9a57a59df2fd/" + relative_path
                    + "?publication=" + str(time.time_ns()), headers={"Cache-Control": "no-cache"})
            with urllib.request.urlopen(req, timeout=10) as response:
                if normalize(response.read()) == normalize(expected):
                    return
        except (OSError, urllib.error.URLError):
            pass
        time.sleep(min(5, max(0, deadline-time.monotonic())))
    raise RuntimeError("Файлы отправлены в GitHub, но сайт пока не подтвердил обновление. Проверьте развёртывание GitHub Pages.")


def publish_files(root, paths, message):
    """Включает в коммит только результат задания, сохраняя посторонний индекс."""
    command = ["git", "-C", root]
    subprocess.run(command + ["add", "--", *paths], check=True)
    changes = subprocess.run(command + ["diff", "--cached", "--name-only", "--", *paths],
                             check=True, capture_output=True, text=True)
    if not changes.stdout.strip():
        return False
    subprocess.run(command + ["commit", "--only", "-m", message, "--", *paths], check=True)
    subprocess.run(command + ["push", "origin", "main"], check=True)
    return True
