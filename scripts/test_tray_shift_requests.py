"""Изолированные проверки уведомлений об обмене сменами и циклов опроса."""
import ast
import copy
import sys
import threading
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "app" / "tray"))
import otp_tray


class ShiftRequestNoticesTest(unittest.TestCase):
    def setUp(self):
        self.saved = patch.object(otp_tray, "save_config").start()
        self.addCleanup(patch.stopall)

    def app(self, config=None, account="page-recipient"):
        app = object.__new__(otp_tray.App)
        app.cfg = config if config is not None else {}
        app.api = type("Api", (), {"slug": account, "token": "test"})()
        app._shift_requests_lock = threading.Lock()
        app._publication_lock = threading.Lock()
        app.icon = None
        app.push_feed = Mock()
        app.update_icon = Mock()
        return app

    def row(self, status="recipient_pending", updated="2026-12-01T10:00:00Z", **extra):
        return dict(id="request-1", kind="swap", author_slug="author", recipient_slug="recipient",
                    author_name="Первый Тест", recipient_name="Второй Тест", own_date="2026-12-05",
                    target_date="2026-12-06", status=status, updated_at=updated, **extra)

    def response(self, rows, actor="recipient", admin=False):
        return {"ok": True, "actor": actor, "admin": admin, "list": rows}

    def test_notice_uses_roles_from_offer(self):
        app = self.app()
        row = self.row(own_shift="I", target_shift="II", snapshot=[
            {"date": "2026-12-05", "a_lines": ["OLD", "SV"]},
            {"date": "2026-12-06", "b_lines": ["КС"]}])
        app.accept_shift_requests(self.response([row]))
        message = app.push_feed.call_args.args[0]
        self.assertIn("05:00–14:00 · OLD, SV", message)
        self.assertIn("08:00–17:00 · КС", message)

    def test_incoming_notifies_once_and_survives_restart_before_icon(self):
        app = self.app()
        response = self.response([self.row()])
        app.accept_shift_requests(response)
        app.accept_shift_requests(response)
        self.assertEqual(app.push_feed.call_count, 1)
        self.assertEqual(app.shift_request_count(), 1)
        self.assertIn("график", app.push_feed.call_args.args[0])
        restarted = self.app(copy.deepcopy(app.cfg))
        restarted.accept_shift_requests(response)
        restarted.push_feed.assert_not_called()
        restarted.icon = Mock()
        restarted.icon.visible = True
        restarted.flush_shift_request_toasts()
        restarted.flush_shift_request_toasts()
        self.assertEqual(restarted.icon.notify.call_count, 1)
        self.assertFalse(restarted.cfg["shift_request_toasts"])

    def test_first_sync_skips_old_results_but_next_result_notifies_both_roles(self):
        for actor, account in [("author", "page-author"), ("recipient", "page-recipient")]:
            with self.subTest(actor=actor):
                app = self.app(account=account)
                app.accept_shift_requests(self.response([self.row("approved")], actor))
                app.push_feed.assert_not_called()
                app.accept_shift_requests(self.response([self.row("rejected", "2026-12-01T11:00:00Z", decision_reason="Нет замены")], actor))
                self.assertEqual(app.push_feed.call_count, 1)
                self.assertIn("отказ", app.push_feed.call_args.args[0].lower())
                self.assertIn("Нет замены", app.push_feed.call_args.args[0])

    def test_recipient_acceptance_clears_inbox_and_notifies_manager(self):
        app = self.app()
        app.accept_shift_requests(self.response([self.row()]))
        app.accept_shift_requests(self.response([self.row("manager_pending")]))
        self.assertEqual(app.shift_request_count(), 0)
        self.assertEqual(app.push_feed.call_count, 1)
        manager = self.app(account="admin")
        manager.accept_shift_requests(self.response([self.row("manager_pending")], "admin", True))
        self.assertEqual(manager.shift_request_count(), 1)
        self.assertIn("согласован", manager.push_feed.call_args.args[0])
        self.assertIn("1bceb335668c", manager.shift_requests_url())

    def test_accounts_do_not_share_deduplication_or_pending_toasts(self):
        shared = {}
        first = self.app(shared, "account-one")
        first.accept_shift_requests(self.response([self.row()]))
        second = self.app(shared, "account-two")
        second.accept_shift_requests(self.response([self.row()]))
        self.assertEqual(second.push_feed.call_count, 1)
        second.icon = Mock()
        second.icon.visible = True
        second.flush_shift_request_toasts()
        self.assertEqual(second.icon.notify.call_count, 1)
        self.assertEqual(len(shared["shift_request_toasts"]), 1)
        self.assertTrue(next(iter(shared["shift_request_toasts"])).startswith("account-one|"))

    def test_unrelated_rows_and_failed_sync_do_not_leak_or_initialize(self):
        app = self.app()
        app.accept_shift_requests({"ok": False, "error": "offline"})
        self.assertFalse(app.cfg.get("shift_requests_initialized"))
        app.accept_shift_requests(self.response([self.row()], "unrelated"))
        self.assertEqual(app.shift_request_count(), 0)
        app.push_feed.assert_not_called()

    def test_failed_toast_stays_queued_for_retry(self):
        app = self.app()
        app.accept_shift_requests(self.response([self.row()]))
        app.icon = Mock()
        app.icon.visible = True
        app.icon.notify.side_effect = RuntimeError("notification unavailable")
        with patch.object(otp_tray, "log"):
            app.flush_shift_request_toasts()
        self.assertEqual(len(app.cfg["shift_request_toasts"]), 1)
        app.icon.notify.side_effect = None
        app.flush_shift_request_toasts()
        self.assertFalse(app.cfg["shift_request_toasts"])
        self.assertEqual(app.push_feed.call_count, 1)

    def test_invisible_native_icon_keeps_both_notification_queues(self):
        app = self.app()
        app.accept_shift_requests(self.response([self.row()]))
        app.cfg["publication_toasts"] = {"page-recipient|2026-12": "График опубликован"}
        app.icon = Mock()
        app.icon.visible = False
        app.flush_shift_request_toasts()
        app.flush_publication_toasts()
        app.icon.notify.assert_not_called()
        self.assertEqual(len(app.cfg["shift_request_toasts"]), 1)
        self.assertEqual(len(app.cfg["publication_toasts"]), 1)

    def test_publication_delivery_failure_stays_queued(self):
        app = self.app()
        app.cfg["publication_toasts"] = {"page-recipient|2026-12": "График опубликован"}
        app.icon = Mock()
        app.icon.visible = True
        app.icon.notify.side_effect = RuntimeError("notification unavailable")
        with patch.object(otp_tray, "log"):
            app.flush_publication_toasts()
        self.assertEqual(len(app.cfg["publication_toasts"]), 1)
        app.icon.notify.side_effect = None
        app.flush_publication_toasts()
        self.assertFalse(app.cfg["publication_toasts"])

    def test_run_delivers_only_after_native_setup_makes_icon_visible(self):
        app = self.app()
        app.accept_shift_requests(self.response([self.row()]))
        app.cfg["publication_toasts"] = {"page-recipient|2026-12": "График опубликован"}
        app._alive, app._quitting = True, False
        app.state = {"kind": "idle"}
        app.refresh = Mock()
        app.make_icon = Mock(return_value=None)
        app.status_line = Mock(return_value="Смена не начата")
        app.menu = Mock(return_value=None)
        app.update_icon = lambda: otp_tray.App.update_icon(app)
        app.start_hotkeys = Mock()
        delivered = []

        class Icon:
            def __init__(self, *_args, **_kwargs):
                self.visible, self.native_ready = False, False

            def notify(self, text, title):
                self_test.assertTrue(self.native_ready and self.visible)
                delivered.append(text)

            def update_menu(self):
                pass

            def run(self, setup=None):
                self_test.assertFalse(delivered)
                self_test.assertEqual(len(app.cfg["shift_request_toasts"]), 1)
                self.native_ready = True
                setup(self)
                app._alive = False

        self_test = self
        with patch.dict(sys.modules, {"pystray": type("Pystray", (), {"Icon": Icon})}), \
                patch.object(otp_tray.threading, "Thread"):
            app.run()
        self.assertEqual(len(delivered), 2)
        self.assertFalse(app.cfg["shift_request_toasts"])
        self.assertFalse(app.cfg["publication_toasts"])

    def test_stale_result_notifies_without_success_claim(self):
        app = self.app()
        app.accept_shift_requests(self.response([self.row()]))
        app.accept_shift_requests(self.response([self.row("stale", "2026-12-01T12:00:00Z")]))
        self.assertIn("изменился", app.push_feed.call_args.args[0])
        self.assertIn("/graph/#shift-requests", app.shift_requests_url())

    def test_pollers_have_distinct_names_and_single_starts(self):
        source = Path(otp_tray.__file__).read_text(encoding="utf-8")
        tree = ast.parse(source)
        app_class = next(node for node in tree.body if isinstance(node, ast.ClassDef) and node.name == "App")
        methods = [node.name for node in app_class.body if isinstance(node, ast.FunctionDef)]
        self.assertEqual(methods.count("poll_loop"), 1)
        self.assertEqual(methods.count("state_poll_loop"), 1)
        run = next(node for node in app_class.body if isinstance(node, ast.FunctionDef) and node.name == "run")
        targets = [kw.value.attr for node in ast.walk(run) if isinstance(node, ast.Call)
                   for kw in node.keywords if kw.arg == "target" and isinstance(kw.value, ast.Attribute)]
        self.assertEqual(targets.count("poll_loop"), 1)
        self.assertEqual(targets.count("state_poll_loop"), 1)

    def test_state_refreshes_with_jitter_independently_of_poll(self):
        app = self.app()
        app.lock = threading.RLock()
        app._alive = True
        app.refresh = Mock(side_effect=lambda: setattr(app, "_alive", False))
        with patch.object(otp_tray.time, "sleep") as sleep:
            app.state_poll_loop()
        self.assertEqual(otp_tray.POLL_SECONDS, 20)
        sleep.assert_called_once()
        self.assertTrue(20 <= sleep.call_args.args[0] < 23)
        app.refresh.assert_called_once()

    def test_busy_refresh_skips_background_read(self):
        app = self.app()
        app.lock = threading.Lock()
        app.lock.acquire()
        app.refresh = Mock()
        app._alive = True
        with patch.object(otp_tray.time, "sleep", side_effect=lambda _: setattr(app, "_alive", False)):
            app.state_poll_loop()
        app.refresh.assert_not_called()
        self.assertTrue(app.lock.locked())

    def test_schedule_poll_waits_one_minute_between_checks(self):
        app = self.app()
        app._alive = True
        app.check_poll = Mock()
        sleeps = []

        def wait(seconds):
            sleeps.append(seconds)
            if len(sleeps) == 60:
                app._alive = False

        with patch.object(otp_tray.time, "sleep", side_effect=wait):
            app.poll_loop()
        app.check_poll.assert_called_once()
        self.assertEqual(sleeps, [1] * 60)


if __name__ == "__main__":
    unittest.main()
