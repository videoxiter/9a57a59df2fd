"""Настоящее окно Tk: сворачивание без отметки, ошибка и немедленный возврат.

Без входа, сети, изменения автозапуска и завершения рабочих процессов.
"""
import sys
import tkinter as tk
from datetime import datetime
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_tray_reminders import RemindersTest, tray


def main():
    app = RemindersTest().app()
    def accept(event):
        if app.api.add_event.call_count == 1:
            raise RuntimeError("Тест: нет связи")
        return [event]
    app.api.add_event.side_effect = accept
    root = tk.Tk()
    errors = []

    def widgets(parent):
        for child in parent.winfo_children():
            yield child
            yield from widgets(child)

    def button():
        return next(w for w in widgets(root) if isinstance(w, tk.Button))

    def stage(number):
        try:
            if number == 0:
                assert root.state() == "iconic"
                assert not root.attributes("-topmost")
                assert not root.overrideredirect()
                if sys.platform == "win32":
                    import ctypes
                    user32 = ctypes.windll.user32
                    hwnd = user32.GetAncestor(root.winfo_id(), 2)
                    assert user32.IsWindowVisible(hwnd) and user32.IsIconic(hwnd)
                    assert not user32.GetWindowLongW(hwnd, -20) & 0x8  # WS_EX_TOPMOST
                    assert user32.GetForegroundWindow() != hwnd
                root.deiconify()
                assert button()["text"] == "Начать смену"
                root.tk.call(root.protocol("WM_DELETE_WINDOW"))
                assert root.state() == "iconic"
                app.api.add_event.assert_not_called()
            elif number == 1:
                assert root.state() == "iconic"
                root.deiconify()
                button().invoke()
            elif number == 2:
                assert root.state() == "normal"
                assert app.state["kind"] == "idle"
                assert any("Тест: нет связи" in str(w.cget("text")) for w in widgets(root) if isinstance(w, tk.Label))
                button().invoke()
            elif number == 3:
                assert app.state["kind"] == "work"
                assert root.state() == "withdrawn"
                app.events[0]["at"] = datetime.fromtimestamp(tray.time.time() - 3600, tray.TZ).isoformat()
                app.events.append({"type": "break_start", "slot": "tech1",
                                   "at": datetime.fromtimestamp(tray.time.time() - 901, tray.TZ).isoformat()})
                app.state = tray.compute_state(app.events)
            elif number == 4:
                assert root.state() == "iconic"
                root.deiconify()
                assert button()["text"] == "Вернуться к работе"
                button().invoke()
            elif number == 5:
                assert app.state["kind"] == "work"
                assert root.state() == "withdrawn"
                assert app.api.add_event.call_count == 3
                print("Окно: панель задач, сворачивание, ошибка связи, начало смены и возврат проверены.")
                app._alive = False
                return
            root.after(1200, lambda: stage(number + 1))
        except Exception as error:
            errors.append(error)
            app._alive = False

    root.after(1000, lambda: stage(0))
    with patch.object(tk, "Tk", return_value=root), patch.object(tray, "log"):
        app.reminder_loop()
    if errors:
        raise AssertionError("Проверка окна не пройдена") from errors[0]
    return 0


if __name__ == "__main__":
    sys.exit(main())
