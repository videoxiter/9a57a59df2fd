"""Изолированная проверка уведомлений, получения и подтверждения."""
import threading
import unittest
from unittest.mock import Mock, patch
import test_tray_reminders as fixtures
from publish_confluence_schedule import resolve_mentions


class Messages(unittest.TestCase):
    def test_channels_and_retry(self):
        app = fixtures.RemindersTest().app()
        app._publication_lock = threading.Lock()
        app._confirmed_messages = set()
        app.push_feed = Mock()
        items = [dict(id=k, kind=k, month="2027-01", acked=["browser"])
                 for k in ("published", "changed", "poll")]
        with patch.object(fixtures.tray, "save_config"):
            app.receive_messages(app.api.slug, items)
            app.receive_messages(app.api.slug, items)
            self.assertEqual(app.push_feed.call_count, 3)
            app.api.rpc.return_value = {"ok": False}
            self.assertTrue(app.confirm_message(app.next_message()))
            app.api.rpc.return_value = {"ok": True}
            for item in items:
                m = app.next_message()
                self.assertEqual(m["message"], item["id"])
                self.assertEqual(m["button"], "Ознакомлен(а)")
                self.assertEqual(app.confirm_message(m), "")
                self.assertEqual(app.api.rpc.call_args.args[1]["p_channel"], "app")
            app.receive_messages(app.api.slug, items)
            self.assertIsNone(app.next_message())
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
