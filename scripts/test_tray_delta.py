"""Проверка фонового графика без подключения к сети."""
import sys
import urllib.error
from pathlib import Path
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "app" / "tray"))
import otp_tray as tray


def main():
    app = tray.App.__new__(tray.App)
    app.api = Mock(slug="test", token="test")
    app.accept_shift_requests = Mock()
    app.accept_schedule_notices = Mock()
    requests = []
    status = 200

    def rpc(name, params):
        if name == "otp_schedule_notices":
            return {"ok": True, "list": []}
        requests.append((name, params.get("p_revision")))
        if name == "otp_schedule_delta" and status != 200:
            raise urllib.error.HTTPError("", status, "", {}, None)
        if params.get("p_revision"):
            return {"ok": True, "unchanged": True}
        return {"ok": True, "revision": "abc", "payload": {"schedule": {}}}

    app.api.rpc.side_effect = rpc
    with patch.object(tray.time, "monotonic", return_value=1000) as clock, \
            patch.object(tray, "schedule_day", return_value={"work": True}) as day, \
            patch.object(tray, "log"):
        app.refresh_schedule()
        clock.return_value += 30
        app.refresh_schedule()
        assert requests[-1] == ("otp_schedule_delta", "abc")
        assert day.call_count == 1 and app.schedule_today["work"]
        assert app.accept_schedule_notices.call_count == app.accept_shift_requests.call_count == 2
        app._schedule_identity = ("test", "2000-01-01")
        clock.return_value += 30
        app.refresh_schedule()
        assert requests[-1][1] is None
        app.refresh_schedule(force=True)
        assert requests[-1][1] is None
        status = 403
        app.refresh_schedule(force=True)
        assert requests[-1][0] == "otp_schedule_delta" and app.schedule_today["work"]
        status = 404
        app.refresh_schedule(force=True)
        assert requests[-1][0] == "otp_profile_get"
    print("График, смена дня, уведомления, 403 и 404 проверены")


if __name__ == "__main__":
    main()
