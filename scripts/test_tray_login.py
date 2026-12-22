"""Вход в изолированном окне. Транспорт, журнал и запись настроек заменены."""
import ssl
import sys
import tkinter as tk
import unittest
import urllib.error
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "app" / "tray"))
import otp_tray as tray


class LoginTest(unittest.TestCase):
    def setUp(self):
        self.api = tray.Api({"slug": "qa", "token": "qa-old",
                             "cloud": {"url": "https://example.invalid", "key": "qa"}})

    def test_transport(self):
        with patch.object(tray, "log") as log:
            for exc, code in [(TimeoutError(), "timeout"), (ValueError(), "response"),
                              (urllib.error.URLError(ssl.SSLError()), "certificate"),
                              (OSError(), "network")]:
                with patch.object(tray.urllib.request, "urlopen", side_effect=exc) as send:
                    self.assertEqual(self.api.login("qa", "qa-placeholder")["error"], code)
                    send.assert_called_once()
                    self.assertEqual(send.call_args.kwargs["timeout"], 12)
                    self.assertEqual(self.api.token, "qa-old")
            self.assertNotIn("qa-placeholder", str(log.call_args_list))

    def test_repeated_click_and_return(self):
        app = object.__new__(tray.App)
        app.api = self.api
        app.cfg = {}
        root = tk.Tk()
        root.withdraw()
        states = []

        bindings = {}
        bind = tk.Entry.bind

        def track(widget, sequence, func, *args):
            bindings[sequence] = func
            return bind(widget, sequence, func, *args)

        def start():
            link, password = [w for w in root.winfo_children() if isinstance(w, tk.Entry)]
            button = next(w for w in root.winfo_children() if isinstance(w, tk.Button))
            link.insert(0, "https://example.invalid/team/9f4f056f3e64/start/")
            password.insert(0, "qa-placeholder")
            button.invoke()
            states.append(str(button["state"]))
            button.invoke()
            bindings["<Return>"](None)
            root.after(350, lambda: states.append(str(button["state"])))

        with patch.object(tk.Entry, "bind", track), patch.object(tk, "Tk", return_value=root), patch.object(root, "clipboard_get", return_value=""), \
             patch.object(tray, "log"), patch.object(tray, "save_config") as save, \
             patch.object(tray, "http_json", side_effect=TimeoutError()) as send:
            root.after(20, start)
            root.after(700, root.destroy)
            self.assertFalse(app.login_dialog())
            self.assertEqual(states, ["disabled", "normal"])
            send.assert_called_once()
            self.assertEqual(send.call_args.args[2]["p_slug"], "9f4f056f3e64")
            self.assertEqual(self.api.token, "qa-old")
            save.assert_not_called()


if __name__ == "__main__":
    unittest.main()
