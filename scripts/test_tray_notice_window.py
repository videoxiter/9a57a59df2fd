"""Настоящее окно графика без рабочих подключений или сохранения в профиле."""
import queue
import threading
import tkinter as tk
from unittest.mock import patch, Mock
from test_tray_reminders import RemindersTest, tray


def check(slug):
    app = RemindersTest().app()
    app.state["kind"] = "work"
    app.api.slug = slug
    app.api.token = "local-test"
    app._confirmed_messages = set()
    app._publication_lock = threading.Lock()
    app._receipt_lock = threading.Lock()
    app._receipt_wake = threading.Event()
    app._reminder_results = queue.Queue()
    app.push_feed = Mock()
    root = tk.Tk()
    errors = []

    def step(n):
        try:
            if n == 0:
                assert not root.attributes("-topmost")
                assert not root.overrideredirect()
                assert not app._reminder_visible
                root.tk.call(root.protocol("WM_DELETE_WINDOW"))
            if n == 1:
                assert root.state() == "withdrawn"
                assert not app.next_message()
                app.cfg["notice_later"].clear()
            if n == 2:
                assert root.state() == "iconic"
                root.deiconify()
                panel = root.winfo_children()[0]
                next(b for b in panel.winfo_children() if isinstance(b, tk.Button)
                     and b["text"] == "Ознакомлен(а)").invoke()
            if n == 3:
                assert root.state() == "withdrawn"
                assert app._receipt_wake.is_set()
                assert app.cfg["notice_pending"] == {slug+"|qa":"qa"}
                app.api.add_event.assert_not_called()
                app._alive = False
                return
            root.after(850, lambda: step(n+1))
        except Exception as exc:
            errors.append(exc)
            app._alive = False

    root.after(850, lambda: step(0))
    with patch.object(tk, "Tk", return_value=root), patch.object(tray, "save_config"):
        app.receive_messages(slug, [dict(month="2099-12", kind="changed", id="qa", acked=[])])
        app.reminder_loop()
    if errors:
        raise errors[0]
    print(slug, "— окно не перекрывает программы, отложено, повторно показано, подтверждение в очереди")


if __name__ == "__main__":
    for profile in ("9f4f056f3e64", "f20f3afe5d45"):
        check(profile)
