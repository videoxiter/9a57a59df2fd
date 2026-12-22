"""Проверка приватного окна с подменой сети. Сначала build_tray_portal.py --qa."""
import subprocess
import sys
import uuid
from pathlib import Path
from queue import Queue
from threading import Thread
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "app/tray"))
import otp_tray
from portal import Portal

qa = Path("G:/LMStudio/Codex/otp-release-3.7.0-2212/qa/OtpPortal.exe")
launch = subprocess.Popen


def pilot(args, **kwargs):
    assert args == [str(Path(sys.executable).parent / "Portal/OtpPortal.exe")]
    return launch([str(qa)], stdin=kwargs["stdin"], stdout=subprocess.PIPE,
                  creationflags=kwargs["creationflags"])


def check(slug, route):
    app = object.__new__(otp_tray.App)
    app.api = SimpleNamespace(slug=slug, token=str(uuid.uuid4()), url=otp_tray.DEFAULT_CLOUD["url"])
    errors = []
    app.portal = Portal(otp_tray.SITE_BASE, lambda: (slug, app.api.token), lambda: errors.append(True))
    assert not app.portal.open("https://example.org/")
    assert not app.portal.open(app.page_url() + "\n")
    assert app.graph_url("2026-12") == otp_tray.SITE_BASE + route
    with patch("portal.subprocess.Popen", side_effect=pilot) as spawn:
        app.open_section(app.graph_url("2026-12"))
        child = app.portal.process
        try:
            lines = Queue()
            def read():
                for line in child.stdout:
                    lines.put(line.strip())
            Thread(target=read, daemon=True).start()
            assert lines.get(timeout=20) == b"READY"
            app.open_section(app.page_url())
            assert lines.get(timeout=20) == b"READY"
            assert spawn.call_count == 1
            app.api.token = ""
            assert child.wait(timeout=10) == 0
            assert not app.portal.open(app.page_url())
            assert not errors
        finally:
            if child.poll() is None:
                child.kill()
                child.wait()
    print("Окно, вход, переход и закрытие проверены", slug)


if __name__ == "__main__":
    check("000000000001", "team/000000000001/graph/?month=2026-12")
    check("admin", "1bceb335668c/schedule/")
