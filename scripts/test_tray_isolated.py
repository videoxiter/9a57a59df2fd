"""Безопасный запуск test_tray_click: отдельный профиль и локальный API.

OTP_TRAY_QA_EXE и OTP_TRAY_QA_PROFILE должны указывать на тестовую сборку
и отдельную папку на диске G:. Рабочие процессы OtpTray не завершаются.
"""
import json
import os
import subprocess
import threading
from datetime import datetime, timezone, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import test_tray_click as clicks


def main():
    exe = Path(os.environ["OTP_TRAY_QA_EXE"]).resolve(strict=True)
    profile = Path(os.environ["OTP_TRAY_QA_PROFILE"]).resolve()
    release = Path(os.environ.get("OTP_TRAY_QA_RELEASE", "G:/LMStudio/Codex/otp-release-2.7.0")).resolve()
    workspace_qa = Path(__file__).resolve().parents[1] / ".verify"
    if not (release.is_relative_to(Path("G:/LMStudio/Codex").resolve())
            or release.is_relative_to(workspace_qa)):
        raise ValueError("Папка выпуска должна находиться в G:/LMStudio/Codex или .verify рабочей копии")
    if not exe.is_relative_to(release) or not profile.is_relative_to(release):
        raise ValueError("Используйте только изолированную сборку и профиль выпуска")
    if exe.parent.name.lower() != "otptray-pilot":
        raise ValueError("Тестовая сборка должна быть в OtpTray-pilot: рабочий автозапуск изменять нельзя")
    today = datetime.now(timezone(timedelta(hours=3))).date().isoformat()
    payload = {"employee": {"fullName": "Тест графика", "id": "qa-local"},
               "schedule": {"months": {today[:7]: {"shifts": {"Тест графика": {
                   str(int(today[8:])): {"sym": "В", "kind": "off", "title": "Выходной (отгул)"}}}}}}}

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            self.rfile.read(int(self.headers.get("Content-Length", "0")))
            response = {"ok": True, "payload": payload} if self.path.endswith(("otp_profile_get", "otp_schedule_delta", "otp_schedule_view")) else []
            if self.path.endswith("otp_shift_requests_list") and os.environ.get("OTP_TRAY_QA_SHIFTS") == "1":
                response = {"ok": True, "actor": "qa-local", "admin": False, "list": [{
                    "id": "qa-native-incoming", "kind": "gift", "author_slug": "qa-other", "recipient_slug": "qa-local",
                    "author_name": "Первый Тест", "recipient_name": "Второй Тест", "own_date": "2098-12-05",
                    "target_date": None, "status": "recipient_pending", "updated_at": today + "T08:00:00+03:00",
                }]}
            data = json.dumps(response).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, *_):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    config_dir = profile / "OtpTray"
    config_dir.mkdir(parents=True, exist_ok=True)
    (config_dir / "config.json").write_text(json.dumps({
        "slug": "qa-local", "token": "qa-local", "device": "qa-local", "autostart": False,
        "lastVersion": "2.8.0", "hotkeysOff": True, "cloud": {"url": f"http://127.0.0.1:{server.server_port}", "key": "qa-local"},
    }), encoding="utf-8")
    os.environ["APPDATA"] = str(profile)
    clicks.EXE = str(exe)
    children = []
    original_run, original_popen = subprocess.run, subprocess.Popen

    def launch(*args, **kwargs):
        child = original_popen(*args, **kwargs)
        children.append(child)
        return child

    def safe_run(args, **kwargs):
        if args[0] == "taskkill":
            for child in children:
                if child.poll() is None:
                    child.terminate()
                    child.wait(timeout=10)
            return subprocess.CompletedProcess(args, 0)
        return original_run(args, **kwargs)

    subprocess.run, subprocess.Popen = safe_run, launch
    try:
        result = clicks.main()
        if os.environ.get("OTP_TRAY_QA_SHIFTS") == "1":
            saved = json.loads((config_dir / "config.json").read_text(encoding="utf-8"))
            assert saved["shift_request_inbox"]["qa-local"]["count"] == 1, "Входящая заявка не получена сборкой"
            assert not saved.get("shift_request_toasts"), "Уведомление не передано готовому значку"
            print("Входящая заявка получена EXE, счётчик равен 1, уведомление передано готовому значку.")
        return result
    finally:
        for child in children:
            if child.poll() is None:
                child.terminate()
                child.wait(timeout=10)
        subprocess.run, subprocess.Popen = original_run, original_popen
        server.shutdown()


if __name__ == "__main__":
    raise SystemExit(main())
