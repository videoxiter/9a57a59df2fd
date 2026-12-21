"""Проверка уведомлений без доступа к рабочему боту, файлам состояния и базе."""
import io
import json
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import sys
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "app/tray"))
import otp_shift_notices as agent

NOW = "2026-12-21T14:00:00+00:00"
BEFORE = "2026-12-21T12:00:00+00:00"


class Notices(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(dir=Path(__file__).parent)
        self.addCleanup(tmp.cleanup)
        self.yam = Mock(API="https://example.invalid/send")
        self.yam.read_chat.return_value = "test"
        self.yam.read_token.return_value = "test"
        self.row = dict(id="1", kind="swap", status="recipient_pending",
                        own_date="2026-12-30", target_date="2026-12-30",
                        own_shift="3", target_shift="2", author_name="А", recipient_name="Б",
                        author_login="a@ftech.io", recipient_login="b@ftech.io",
                        created_at=NOW, declined_by_recipient=False)
        self.calls = []
        self.responses = []
        for mock in (patch.object(agent, "STATE", Path(tmp.name) / "test.db"),
                     patch.object(agent, "fetch", return_value={"clock": NOW, "items": [self.row]}),
                     patch("urllib.request.urlopen", side_effect=self.api)):
            mock.start()
            self.addCleanup(mock.stop)
        agent.initialize()

    def api(self, request, **kwargs):
        self.calls.append(json.loads(request.data))
        result = self.responses.pop(0) if self.responses else True
        if result is None:
            raise TimeoutError()
        return io.BytesIO(json.dumps({"ok": result, "message_id": 1}).encode())

    def poll(self, **changes):
        self.row.update(changes)
        self.calls.clear()
        agent.run(self.yam, lambda msg: None)
        for body in self.calls:
            self.assertNotEqual("login" in body, "chat_id" in body)
        return [c.get("login", c.get("chat_id")) for c in self.calls]

    def test_swap(self):
        self.assertEqual(self.poll(), ["b@ftech.io"])
        self.assertEqual(self.poll(status="manager_pending", recipient_answered_at=NOW),
                         ["test", "a@ftech.io"])
        self.assertEqual(self.poll(status="approved", decided_at=NOW),
                         ["test", "a@ftech.io", "b@ftech.io"])
        self.assertIn("А → Б · 30.12.2026 · смена 3 · 10:00–19:00", self.calls[0]["text"])
        self.assertEqual(self.poll(), [])

    def test_recipient_decline(self):
        self.assertEqual(self.poll(status="rejected", declined_by_recipient=True,
                                   recipient_answered_at=NOW, decided_at=NOW), ["a@ftech.io"])

    def test_fast_gift_rejection(self):
        self.assertEqual(self.poll(kind="gift", target_date=None, own_shift="II",
                                   status="rejected", recipient_answered_at=NOW,
                                   decided_at=NOW, reason="нет замены"),
                         ["test", "test", "a@ftech.io", "b@ftech.io"])
        self.assertIn("Передача смены", self.calls[0]["text"])
        self.assertNotIn("нет замены", self.calls[0]["text"])
        self.assertIn("нет замены", self.calls[-1]["text"])

    def test_roles_and_dayoff(self):
        self.poll(snapshot=[dict(date="2026-12-30", a_lines=["С10","OLD","L1.2"], b_lines=["TN"])])
        text = self.calls[0]["text"]
        self.assertIn("С10, OLD", text)
        self.assertIn("TN", text)
        self.assertNotIn("L1", text)
        with patch.object(agent, "rpc", return_value={"items": [
            dict(date="2026-12-30", sym="3", roles=["С10"]),
            dict(date="2026-12-31", sym="II", roles=["SV"])]}):
            row = dict(id="t", date="2026-12-30", date2="2026-12-31", type="dayoff")
            self.assertIn("08:00–13:00 · SV", agent.request_details(row))
            for kind in ("leave", "overtime"):
                message = agent.request_details(dict(row, type=kind))
                self.assertIn("10:00–19:00 · С10", message)
                self.assertNotIn("31.12", message)

    def test_history(self):
        self.assertEqual(self.poll(created_at=BEFORE, status="approved",
                                   recipient_answered_at=BEFORE, decided_at=BEFORE), [])
        self.assertEqual(self.poll(decided_at=NOW), ["test", "a@ftech.io", "b@ftech.io"])

    def test_independent_retry(self):
        self.responses = [True, False, None]
        self.poll(status="approved", decided_at=NOW, recipient_answered_at=BEFORE)
        self.assertEqual(self.poll(), [])
        with patch("time.time", return_value=9999999999):
            self.assertEqual(self.poll(), ["a@ftech.io"])
            self.assertEqual(self.poll(), [])

    def test_missing_login(self):
        self.assertEqual(self.poll(recipient_login=None), [])
        self.assertEqual(self.poll(status="manager_pending", recipient_answered_at=NOW),
                         ["test", "a@ftech.io"])
        with sqlite3.connect(agent.STATE) as db:
            self.assertEqual(db.execute("select status from delivery where stage='offer'").fetchone(),
                             ("obsolete",))
        db.close()

    def test_different_days(self):
        self.poll(target_date="2026-12-31")
        self.assertIn("31.12.2026 · смена 2", self.calls[0]["text"])


if __name__ == "__main__":
    unittest.main()
