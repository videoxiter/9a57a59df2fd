"""График приложения: отгул, рабочая выходная смена и актуальное состояние."""
import sys
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "app" / "tray"))
import otp_tray


def main():
    today = datetime.now(otp_tray.TZ).date().isoformat()
    day = str(int(today[8:]))
    shifts = {day: {"sym": "В", "kind": "off", "title": "Выходной (отгул)"}}
    payload = {"employee": {"fullName": "Другое написание"}, "schedule": {"fio": "Тест",
        "months": {today[:7]: {"shifts": {"Тест": shifts}}}}}
    app = object.__new__(otp_tray.App)
    app.schedule_today = otp_tray.schedule_day(payload, "test", today)
    app.state = app.planned_state(otp_tray.compute_state([]))
    assert app.state["kind"] == "off"
    assert not app.can_start()
    for kind in ("weekend", "duty", "workoff", "study"):
        shifts[day]["kind"] = kind
        app.schedule_today = otp_tray.schedule_day(payload, "test", today)
        assert app.schedule_today["work"]
        app.state = app.planned_state(otp_tray.compute_state([]))
        assert app.can_start()
    app.schedule_today = {"work": False, "title": "Выходной", "date": today}
    # Фактически начатая смена и её события сохраняются, даже если план изменили.
    assert app.planned_state({"kind": "work"})["kind"] == "work"
    assert otp_tray.schedule_day({}, "test", today) is None
    print("Проверены выходной, Тания, выходная смена, отработка и сохранение событий.")


if __name__ == "__main__":
    main()
