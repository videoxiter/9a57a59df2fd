"""Изолированные проверки обязательных окон: без учётных записей и автозапуска."""
import queue
import sys
import threading
import unittest
from datetime import datetime
from pathlib import Path
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "app" / "tray"))
import otp_tray as tray


class RemindersTest(unittest.TestCase):
    def setUp(self):
        for name in ("save_config", "log"):
            active = patch.object(tray, name)
            active.start()
            self.addCleanup(active.stop)

    def app(self):
        app = object.__new__(tray.App)
        app.state = tray.compute_state([])
        app.events = []
        app.cfg = {}
        app.api = Mock(slug="test-person")
        app.api.slug = "test-person"
        app.api.events_today.return_value = []
        app.api.add_event.side_effect = lambda ev: [ev]
        app._events_day = datetime.now(tray.TZ).date().isoformat()
        app._state_online = True
        app._alive = True
        app.pending = None
        app.icon = None
        app.lock = threading.RLock()
        app._reminder_results = queue.Queue()
        app.refresh = Mock()
        app._notify = Mock()
        app.update_icon = Mock()
        return app

    def test_start_idle_and_no_restart_after_stop(self):
        app = self.app()
        self.assertEqual(app.required_reminder()["type"], "shift_start")
        for kind in ("done", "work", "off", "absence", "offline"):
            app.state["kind"] = kind
            self.assertIsNone(app.required_reminder())

    def test_exact_limits_numeric_timestamp(self):
        app = self.app()
        for slot, limit in (("tech1", 15), ("tech2", 15), ("lunch", 60)):
            app.state = {"kind": "pause", "label": slot, "active": {
                "type": "break_start", "slot": slot, "at": 1000}}
            with patch.object(tray.time, "time", return_value=1000 + limit * 60 - 0.01):
                self.assertIsNone(app.required_reminder())
            with patch.object(tray.time, "time", return_value=1000 + limit * 60):
                reminder = app.required_reminder()
                self.assertEqual((reminder["type"], reminder["slot"]), ("break_end", slot))

    def test_no_new_requirement_on_failed_sync_or_yesterday(self):
        app = self.app()
        app._state_online = False
        self.assertIsNone(app.required_reminder())
        app._state_online = True
        app._events_day = "2000-01-01"
        self.assertIsNone(app.required_reminder())
        app.events = [{"type": "shift_start", "at": "2000-01-01T10:00:00+03:00"}]
        app.tick_state()
        self.assertFalse(app._state_online)

    def test_return_after_timeout_keeps_timestamp(self):
        for saved in (True, False):
            app = self.app()
            app.api.add_event.side_effect = TimeoutError()
            with self.assertRaises(TimeoutError):
                app._post("break_end", "tech1")
            original = app.cfg["pending_event"].copy()
            app.api.api.return_value = [original] if saved else []
            app.api.add_event.side_effect = lambda row: [row]
            app._retry_event()
            app._retry_event()
            self.assertNotIn("pending_event", app.cfg)
            self.assertEqual(app.api.add_event.call_count, 1 if saved else 2)
            self.assertEqual(app.api.add_event.call_args.args[0], original)
            self.assertEqual(app._notify.call_count, 0 if saved else 1)

    def test_submit_changes_status_immediately_once(self):
        app = self.app()
        reminder = app.required_reminder()
        self.assertEqual(app.submit_reminder(reminder), "")
        self.assertEqual(app.state["kind"], "work")
        app.api.add_event.assert_called_once()
        self.assertIsNone(app.pending)
        self.assertEqual(app.submit_reminder(reminder), "")
        app.api.add_event.assert_called_once()

    def test_manager_start_before_send_and_during_insert(self):
        for before in (True, False):
            app = self.app()
            if before:
                app.api.events_today.return_value = [{"type": "shift_start", "at": "2026-12-22T09:03:58+03:00"}]
            app.api.add_event.side_effect = None
            app.api.add_event.return_value = []
            self.assertEqual(app.submit_reminder(app.required_reminder()), "")
            self.assertEqual(app.api.add_event.call_count, int(not before))
            app._notify.assert_not_called()
            self.assertEqual(app.events, [])

    def test_failure_leaves_requirement_for_retry(self):
        app = self.app()
        reminder = app.required_reminder()
        app.api.add_event.side_effect = RuntimeError("Проверка ошибки")
        with patch.object(tray, "log"):
            self.assertIn("Проверка ошибки", app.submit_reminder(reminder))
        self.assertEqual(app.required_reminder()["key"], reminder["key"])

    def test_not_confirmed_post_is_not_success(self):
        app = self.app()
        for response in (None, {"ok": False}, {"error": "denied"}):
            app.api.add_event.side_effect = None
            app.api.add_event.return_value = response
            with patch.object(tray, "log"):
                self.assertIn("не подтвердил", app.submit_reminder(app.required_reminder()))
            self.assertEqual(app.state["kind"], "offline")
            self.assertIn("pending_event", app.cfg)
            app = self.app()

    def test_action_from_other_device_prevents_duplicate_post(self):
        app = self.app()
        reminder = app.required_reminder()
        app.refresh.side_effect = lambda: app.state.update(kind="work")
        self.assertEqual(app.submit_reminder(reminder), "")
        app.api.add_event.assert_not_called()

    def test_exit_blocked_while_required_or_visible_offline(self):
        app = self.app()
        with patch.object(tray, "log"):
            app.quit_app()
            self.assertTrue(app._alive)
            app._state_online = False
            app._reminder_visible = True
            app.quit_app()
            self.assertTrue(app._alive)

    def test_old_get_cannot_overwrite_successful_post(self):
        app = self.app()
        app.refresh = tray.App.refresh.__get__(app)
        app.refresh_schedule = Mock()
        app.auto_close_stale = Mock()
        entered, release = threading.Event(), threading.Event()
        calls = []

        def events():
            calls.append(1)
            if len(calls) == 1:
                entered.set()
                if not release.wait(3):
                    raise TimeoutError("Тестовый опрос не освобождён")
            return []

        app.api.events_today.side_effect = events
        reminder = app.required_reminder()
        poll = threading.Thread(target=app.refresh)
        action = threading.Thread(target=lambda: app.submit_reminder(reminder))
        poll.start()
        self.assertTrue(entered.wait(2))
        action.start()
        self.assertFalse(app.api.add_event.called)
        release.set()
        poll.join(3); action.join(3)
        self.assertFalse(poll.is_alive() or action.is_alive())
        self.assertEqual(app.state["kind"], "work")
        self.assertIsNone(app.required_reminder())

    def test_countdown_cancelled_while_waiting_does_not_apply(self):
        app = self.app()
        app.pending = {"act": "return", "until": 0, "label": "Перерыв завершится"}
        app.apply = Mock()
        app.maybe_pause_warning = Mock()

        class CompletionLock:
            def __enter__(self):
                # Обязательное окно завершило действие, пока отсчёт ожидал lock.
                app.pending = None

            def __exit__(self, *_):
                return False

        app.lock = CompletionLock()
        with patch.object(tray.time, "sleep", side_effect=lambda _: setattr(app, "_alive", False)):
            app.countdown_loop()
        app.apply.assert_not_called()

    def test_get_errors_never_become_empty_day(self):
        api = tray.Api({})
        api.api = Mock(return_value={"ok": False, "error": "unauthorized"})
        with self.assertRaises(RuntimeError):
            api.events_today()

    def test_pause_balloon_with_computed_numeric_time(self):
        app = self.app()
        app.icon = Mock()
        app.state = {"active": {"slot": "tech1", "at": tray.time.time() - 901}}
        with patch.object(tray, "log"):
            app.maybe_pause_warning()
            app.maybe_pause_warning()
        app.icon.notify.assert_called_once()

    def test_autostart_mandatory_only_for_installed_windows_exe(self):
        with patch.object(tray.os, "name", "nt"), patch.object(tray.sys, "frozen", True, create=True), \
             patch.object(tray, "set_autostart", return_value=True) as enable:
            with patch.object(tray.sys, "executable", "G:/apps/OtpTray/OtpTray.exe"):
                self.assertTrue(tray.enforce_autostart())
                enable.assert_called_once_with(True)
            enable.reset_mock()
            with patch.object(tray.sys, "executable", "G:/qa/OtpTray-pilot/OtpTray.exe"):
                self.assertFalse(tray.enforce_autostart())
                enable.assert_not_called()
            with patch.object(tray.sys, "frozen", False):
                self.assertFalse(tray.enforce_autostart())

    def test_manager_has_no_required_status_or_pause_warning(self):
        app = self.app()
        app.api.slug = "admin"
        app.icon = Mock()
        self.assertIsNone(app.required_reminder())
        app.state = {"kind": "pause", "label": "Обед", "active": {
            "type": "break_start", "slot": "lunch", "at": tray.time.time() - 7200}}
        self.assertIsNone(app.required_reminder())
        app.maybe_pause_warning()
        app.icon.notify.assert_not_called()
        self.assertFalse(app.can_start() or app.can_finish() or app.can_return() or app.can_slot("lunch"))

    def test_manager_cannot_write_status_via_hotkey_or_countdown(self):
        app = self.app()
        app.api.slug = "admin"
        for action in ("start", "return", "stop", "slot-lunch", "absence"):
            app.act(action)
            app.apply(action)
        app.auto_close_stale()
        app.api.add_event.assert_not_called()
        app.api.events_since.assert_not_called()
        self.assertIsNone(app.pending)

    def test_manager_autostart_is_removed_employee_kept(self):
        with patch.object(tray.os, "name", "nt"), patch.object(tray.sys, "frozen", True, create=True), \
             patch.object(tray.sys, "executable", "G:/apps/OtpTray/OtpTray.exe"), \
             patch.object(tray, "set_autostart", return_value=True) as enable:
            self.assertTrue(tray.enforce_autostart({"slug": "admin", "autostart": True}))
            enable.assert_called_once_with(False)
            enable.reset_mock()
            self.assertTrue(tray.enforce_autostart({"slug": "employee", "autostart": False}))
            enable.assert_called_once_with(True)

    def test_manager_view_is_not_a_personal_shift(self):
        app = self.app()
        app.api.slug = "admin"
        view = app.planned_state({"kind": "work", "sec": 3600, "started": 1})
        self.assertIsNone(view["started"])
        self.assertEqual(view["sec"], 0)
        self.assertIn("Руководитель", view["label"])


if __name__ == "__main__":
    unittest.main()
