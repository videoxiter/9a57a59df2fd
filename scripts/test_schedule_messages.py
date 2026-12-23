"""Изолированная проверка уведомлений, получения и подтверждения."""
import threading
import unittest
from unittest.mock import Mock, patch
import test_tray_reminders as fixtures
from publish_confluence_schedule import resolve_mentions


class Messages(unittest.TestCase):
    def test_channels_and_retry(self):
        for slug in ("9f4f056f3e64", "f20f3afe5d45"):
            app = fixtures.RemindersTest().app()
            app.api.slug = slug
            app.api.token = "secret-test-token"
            app._publication_lock = threading.Lock()
            app._receipt_lock = threading.Lock()
            app._receipt_wake = threading.Event()
            app._confirmed_messages = set()
            app.push_feed = Mock()
            items = [dict(id=k, kind=k, month="2099-12", acked=[])
                     for k in ("published", "changed")]
            with patch.object(fixtures.tray, "save_config"):
                app.receive_messages(slug, items)
                app.receive_messages(slug, items)
                self.assertEqual(app.push_feed.call_count, 1)
                m = app.next_message()
                self.assertEqual(m["message"], "changed")
                self.assertEqual(app.store_notice(m, later=True), "")
                self.assertIsNone(app.next_message())
                with patch.object(fixtures.tray.time, "time", return_value=app.cfg["notice_later"][m["key"]]):
                    self.assertEqual(app.next_message(), m)
                self.assertEqual(app.confirm_message(m), "")
                self.assertTrue(app._receipt_wake.is_set())
                app.api.rpc.side_effect = [TimeoutError(), {"ok": True}]
                app.retry_receipts()
                self.assertTrue(app.cfg["notice_pending"])
                app.api.slug = "other"
                app.retry_receipts()
                self.assertEqual(app.api.rpc.call_count, 1)
                app.api.slug = slug
                app._messages = None  # Перезапуск до выдачи первой ленты
                app.retry_receipts()
                app.retry_receipts()
                self.assertEqual(app.api.rpc.call_count, 2)
                self.assertEqual(app.api.rpc.call_args.args[1]["p_channel"], "app")
                self.assertFalse(app.cfg["notice_pending"])
                app.receive_messages(slug, items)
                self.assertIsNone(app.next_message())
                app.receive_messages(slug, [dict(items[1],id="new",acked=["browser"])])
                self.assertIsNone(app.next_message())
                app.receive_messages(slug, [dict(items[1],id="new")])
                self.assertEqual(app.next_message()["message"], "new")
                app.api.add_event.assert_not_called()

    def test_report(self):
        app = fixtures.RemindersTest().app()
        app.api.url = "https://otp.test"
        app.api.token = "secret-test-token"
        app.api.rpc.side_effect = [{"ok":True,"payload":{"name":"private"}}, TimeoutError(), {"ok":True,"payload":{"schedule":{}}}, {"ok":True}]
        with patch.object(fixtures.tray.socket, "getaddrinfo", return_value=[1]), \
                patch.object(fixtures.tray.urllib.request, "urlopen"):
            text = fixtures.tray.connection_report(app)
        self.assertIn("График — истекло", text)
        self.assertIn("Смена сегодня — успешно", text)
        self.assertIn("Уведомления — успешно", text)
        app.api.events_today.assert_called_once_with()
        self.assertIn("Чтение отметок за сегодня — успешно", text)
        self.assertNotIn(app.api.token, text)
        self.assertNotIn("private", text)
        app.api.add_event.assert_not_called()

    def test_unique_full_name(self):
        c = Mock()
        name = "Тестов Иван Иванович"
        c.user.return_value = name
        users = [{"user": {"userKey": key, "displayName": name, "type": "known"}} for key in ("one", "two")]
        c.get.return_value = {"results": users}
        self.assertFalse(resolve_mentions(c, [{"fullName": name}], ""))
        users.pop()
        self.assertIn('ri:userkey="one"', resolve_mentions(c, [{"fullName": name}], "")[name])


if __name__ == "__main__":
    unittest.main()
