"""Проверки защиты смены на синтетических данных и в настоящем окне Tk."""
import sys
import tkinter as tk
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "app/tray"))
import shift_guard as guard


class GuardTest(unittest.TestCase):
    def test_limit(self):
        now = datetime(2026, 12, 17, 17, 30, tzinfo=guard.MSK)
        self.assertEqual(guard.remaining("09:00–18:00", now), 1800)
        self.assertEqual(guard.remaining("09:00-18:00", now-timedelta(seconds=1)), 1801)
        self.assertIsNone(guard.remaining(None, now))
        self.assertEqual(guard.remaining("09:00–18:00", now+timedelta(minutes=30)), 0)
        row = dict(day="2026-12-17", at=now.isoformat(), id="qa", type="shift_stop")
        self.assertEqual(guard.undo_event([row], now+timedelta(seconds=179)), ("qa", 1))
        self.assertEqual(guard.undo_event([row], now+timedelta(seconds=180)), (None, 0))
        self.assertEqual(guard.undo_event([dict(row,id="auto-qa")], now), (None, 0))

    def test_window(self):
        for action in ("escape", "enter", "accept"):
            root = tk.Tk()
            checks = []

            def click():
                box = next(w for w in root.winfo_children() if isinstance(w, tk.Checkbutton))
                yes = root.winfo_children()[-1].winfo_children()[-1]
                checks.append(str(yes["state"]))
                if action == "accept":
                    box.invoke()
                    checks.append(str(yes["state"]))
                    yes.invoke()
                else:
                    root.event_generate("<Escape>" if action == "escape" else "<Return>")

            root.after(850, click)
            root.after(2200, root.destroy)
            with patch.object(tk, "Tk", return_value=root):
                result = guard.confirm("Проверка", lambda: ("18:00–01:00", "04:21:23"))
            self.assertEqual(result, action == "accept")
            self.assertEqual(checks, ["disabled", "normal"] if result else ["disabled"])


if __name__ == "__main__":
    unittest.main()
