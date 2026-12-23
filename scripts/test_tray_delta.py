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
        if name == "otp_schedule_view" and status != 200:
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
        assert requests[-1] == ("otp_schedule_view", "abc")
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
        assert requests[-1][0] == "otp_schedule_view" and app.schedule_today["work"]
        status = 404
        app.refresh_schedule(force=True)
        assert requests[-1][0] == "otp_profile_get"
    for slug in ("eliseev", "agarov", "melnikov"):
        app.api = Mock(slug=slug, token="fixture")
        day_key = tray.datetime.now(tray.TZ).date().isoformat()
        shift = {"kind": "shift", "time": "09:00–18:00", "title": "Смена 2", "role_codes": ["ЦО-С"]}
        schedule = {"fio": slug, "months": {day_key[:7]: {"shifts": {
            slug: {str(int(day_key[-2:])): shift}}}}}
        app.api.rpc.return_value = {"ok": True, "revision": "new", "payload": {
            "employee": {"id": slug, "fullName": slug}, "schedule": schedule}}
        with patch.object(tray, "log"):
            assert app.refresh_schedule(force=True)
            assert app.api.rpc.call_args.args[1]["p_view"] == "day"
            assert "09:00" in app.saved_day_text()
            app.api.rpc.side_effect = TimeoutError()
            app.icon, app._post = Mock(), Mock()
            app.is_manager, app.can_start = Mock(return_value=False), Mock(return_value=True)
            app._apply_locked("start")
            app._post.assert_not_called()
            assert "ЦО-С" in app.saved_day_text()
            app.api.token = "next"
            assert "ЦО-С" not in app.saved_day_text()
    with patch.object(tray.urllib.request, "urlopen") as send:
        send.return_value.__enter__.return_value.read.side_effect = TimeoutError()
        try:
            tray.http_json("https://example.invalid", "POST")
            raise AssertionError("Ожидался тайм-аут")
        except TimeoutError as error:
            assert "чтении тела" in tray.failure_text(error)
    print("График, сохранённая смена, задержки, смена дня, уведомления, 403 и 404 проверены")


if __name__ == "__main__":
    main()
