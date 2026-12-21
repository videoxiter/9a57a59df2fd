"""Настоящие формы Tk при уже работающем окне. Сеть и профиль не используются."""
import sys
import tkinter as tk
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "app/tray"))
import otp_tray as tray


class AbsenceDialogTest(unittest.TestCase):
    def setUp(self):
        main = tk.Tk()
        main.withdraw()
        self.addCleanup(main.destroy)
        self.app = tray.App.__new__(tray.App)
        self.app.cfg = {"absenceReason": "Без заявки", "name": "Тест"}
        self.app.api = Mock(slug="qa")
        self.app.api.add_event.return_value = []
        self.app._notify = Mock()
        self.app.refresh = self.app.update_icon = Mock()
        self.app.state = {"kind": "work", "active": None}
        self.app.lock = tray.threading.RLock()

    def choose(self, reason, text, cancel=False):
        root = tk.Tk()
        root.withdraw()
        root.mainloop = lambda: root.wait_window(root)
        errors = []

        def run():
            try:
                items = root.winfo_children()
                buttons = items[-1].winfo_children()
                submit = buttons[0]
                self.assertEqual(str(submit["state"]), "disabled")
                radios = {w["text"]: w for w in items if isinstance(w, tk.Radiobutton)}
                details = next(w for w in items if isinstance(w, tk.Entry))
                radios["Собрание/созвон"].invoke()
                details.insert(0, "Предыдущая встреча")
                radios["По заявке"].invoke()
                self.assertEqual(details.get(), "")
                self.assertEqual(str(details["state"]), "normal")
                self.assertIn("Номер заявки", [w["text"] for w in items if isinstance(w, tk.Label)])
                for bad in ("", "HELP-", "123 текст"):
                    details.delete(0, "end")
                    details.insert(0, bad)
                    submit.invoke()
                    self.assertTrue(root.winfo_exists())
                details.delete(0, "end")
                if reason == "Иное":
                    row = next(w for w in items if isinstance(w, tk.Frame))
                    radio, field = row.winfo_children()
                    radio.invoke()
                    field.insert(0, text)
                else:
                    radios[reason].invoke()
                    if text:
                        details.insert(0, text)
                buttons[int(cancel)].invoke()
            except Exception as exc:
                errors.append(exc)
                root.destroy()

        root.after(10, run)
        with patch.object(tk, "Tk", return_value=root), patch("tkinter.messagebox.showwarning") as warn:
            self.app.apply("absence")
        if errors:
            raise errors[0]
        self.assertEqual(warn.call_count, 3)

    def test_all_reasons(self):
        for reason in tray.ABSENCE_REASONS:
            with self.subTest(reason=reason):
                text = {"По заявке": "HELP-123456", "Собрание/созвон": "Общий созвон", "Иное": "Доставка"}.get(reason, "")
                self.choose(reason, text)
                expected = text if reason == "Иное" else reason + (" — " + text if text else "")
                event = self.app.api.add_event.call_args.args[0]
                self.assertEqual(event["reason"], expected)
                self.assertEqual(event["type"], "absence_start")
                self.app._notify.assert_called_with(event)
        self.assertEqual(self.app.api.add_event.call_count, len(tray.ABSENCE_REASONS))

    def test_cancel_and_numeric(self):
        self.choose("По заявке", "123456", True)
        self.app.api.add_event.assert_not_called()
        self.choose("По заявке", "123456")
        self.assertEqual(self.app.api.add_event.call_args.args[0]["reason"], "По заявке — 123456")


if __name__ == "__main__":
    unittest.main()
