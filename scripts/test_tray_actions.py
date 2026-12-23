"""Настоящие обработчики приложения и их пакеты API, без рабочих сеансов.

--window проверяет кнопки настоящего окна Tk; --packets отдаёт пакеты для
проверки через обработчик Edge Function в test-event-sources.js.
"""
import json
import sys
import threading
import time
from pathlib import Path
from unittest.mock import Mock, patch
from contextlib import nullcontext

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "app" / "tray"))
import otp_tray as tray


ACTIONS = [
    ("start", "shift_start", None),
    ("slot-tech1", "break_start", "tech1"),
    ("slot-tech1", "break_end", "tech1"),
    ("slot-tech2", "break_start", "tech2"),
    ("return", "break_end", "tech2"),
    ("slot-lunch", "break_start", "lunch"),
    ("slot-lunch", "break_end", "lunch"),
    ("absence", "absence_start", "absence"),
    ("absence", "absence_end", "absence"),
    ("absence", "absence_start", "absence"),
    ("return", "absence_end", "absence"),
    ("stop", "shift_stop", None),
]


def exercise(window=False):
    packets, events = [], []
    app = object.__new__(tray.App)
    app.cfg = {"name": "Тест", "whatsnewSeen": True}
    app.api = tray.Api({"slug": "example", "token": "11111111-1111-1111-1111-111111111111",
                        "device": "test-device", "cloud": {"url": "https://example.invalid", "key": "qa"}})
    app.lock = threading.RLock()
    app.pending = None
    app.icon = None
    app.state = tray.compute_state([])
    app.refresh_schedule = Mock()
    app.update_icon = Mock()
    app._notify = Mock()
    app.absence_dialog = Mock(return_value="Тестовая причина")

    def refresh():
        app.state = tray.compute_state(events)

    app.refresh = refresh
    app.api.events_today = lambda: list(events)

    def transport(url, method, body, headers):
        assert url == "https://example.invalid/functions/v1/api"
        assert method == "POST" and body["method"] == "POST"
        assert body["path"] == "otp_time_events"
        assert body["device"] == "test-device"
        assert body["client"]["kind"] == "app" and body["client"]["os"] == "Windows"
        packets.append(body)
        events.extend(body["body"])
        return body["body"]

    def verify(index):
        _, typ, slot = ACTIONS[index]
        assert len(packets) == index + 1, (index, len(packets), app.state)
        row = packets[-1]["body"][0]
        assert (row["type"], row["slot"]) == (typ, slot), row
        if typ == "absence_start":
            assert row["reason"] == "Тестовая причина"

    def available(act):
        if act == "start":
            return app.can_start()
        if act == "stop":
            return app.can_finish()
        if act == "return":
            return app.can_return()
        return app.can_slot(act.removeprefix("slot-"))

    # Проверка пакетов в Linux CI работает без графической библиотеки.
    ui = nullcontext() if window else patch.dict(sys.modules, {"tkinter": Mock()})
    with ui, patch("shift_guard.confirm", return_value=True), patch.object(tray, "http_json", side_effect=transport), \
            patch.object(tray.socket, "gethostname", return_value="QA-PC"), \
            patch.object(tray.sys, "platform", "win32"), patch.object(tray, "log"):
        if not window:
            for index, (act, _, _) in enumerate(ACTIONS):
                assert available(act), (act, app.state)
                app.apply(act)
                if act == "stop":
                    for _ in range(100):
                        if not app._guard_busy:
                            break
                        time.sleep(0.01)
                verify(index)
        else:
            import tkinter as tk
            root = tk.Tk()
            errors = []
            names = {"start": "Начать смену", "stop": "Завершить смену",
                     "slot-tech1": "Техперерыв 1", "slot-tech2": "Техперерыв 2",
                     "slot-lunch": "Обед", "absence": "Временное отсутствие"}

            def widgets(parent):
                for child in parent.winfo_children():
                    yield child
                    yield from widgets(child)

            def step(index):
                try:
                    if index:
                        verify(index - 1)
                    if index == len(ACTIONS):
                        root.destroy()
                        return
                    act = ACTIONS[index][0]
                    assert available(act), (act, app.state)
                    button = next(w for w in widgets(root) if isinstance(w, tk.Button)
                                  and (str(w.cget("text")).startswith("↩") if act == "return"
                                       else names[act] in str(w.cget("text"))))
                    assert str(button["state"]) == "normal", act
                    button.invoke()
                    if app.pending:
                        assert app.pending["act"] == act
                        button.invoke()
                    root.after(850, lambda: step(index + 1))
                except Exception as error:
                    errors.append(error)
                    root.destroy()

            root.after(850, lambda: step(0))
            with patch.object(tk, "Tk", return_value=root):
                app.main_window()
            if errors:
                raise AssertionError("Кнопки окна не прошли проверку") from errors[0]
    assert app.state["kind"] == "done"
    assert not app.can_start() and not app.can_return()
    assert all(not app.can_slot(slot) for slot in ("tech1", "tech2", "lunch", "absence"))
    return packets


def check_duplicate_return():
    for begin, web, app in [("10:02:52.807", "11:01:09.533", "11:03:02"),
                            ("10:01:24.842", "10:59:38.846", "11:01:27")]:
        def mark(kind, at):
            return {"type": kind, "slot": "lunch" if kind.startswith("break") else None,
                    "at": "2026-12-23T" + at + "+00:00"}
        rows = [mark("shift_start", "06:00:00"), mark("break_start", begin),
                mark("break_end", web), mark("shift_stop", "11:10:00")]
        expected = tray.compute_state(rows)
        assert tray.compute_state(rows + [mark("break_end", app)]) == expected
        assert tray.compute_state(rows[:2] + [mark("break_end", app)] + rows[2:]) == expected


if __name__ == "__main__":
    check_duplicate_return()
    from unittest.mock import patch
    from types import SimpleNamespace
    end = "2026-12-23T15:54:00Z"
    state = tray.compute_state([{"type":"shift_start", "at":"2026-12-23T06:18:00Z", "work_until":end}])
    employee = SimpleNamespace(is_manager=lambda: False, state=state)
    assert "18:54" in state["label"]
    with patch.object(tray.time, "time", return_value=tray.parse_at(end)-1):
        assert not tray.App.can_finish(employee)
    with patch.object(tray.time, "time", return_value=tray.parse_at(end)):
        assert tray.App.can_finish(employee)
    seen, feed = [], []
    app = SimpleNamespace(cfg={}, api=SimpleNamespace(slug="eliseev"),
                          icon=SimpleNamespace(visible=True, notify=lambda msg, title: seen.append(msg)),
                          push_feed=feed.append)
    for key in ["change","change","clear","clear","due","due"]:
        row = dict(type="shift_start", at="2026-12-23T06:18:00Z", end_notice=dict(id=key,text=key))
        tray.App.notify_work_until(app, [row])
    assert seen == feed == ["change","clear","due"]
    result = exercise("--window" in sys.argv)
    print(json.dumps(result, ensure_ascii=False) if "--packets" in sys.argv else
          f"Проверены {len(result)} действий приложения: смена, три перерыва, отсутствие и возврат.")
