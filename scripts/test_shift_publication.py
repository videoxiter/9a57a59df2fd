"""Выбор сводного месяца и передача режима в агент публикации."""
import unittest
from unittest.mock import patch

from publish_confluence_schedule import summary_displays_month
import sync_schedule as agent


class ShiftPublicationTest(unittest.TestCase):
    def test_summary_month_is_read_from_heading_including_future_month(self):
        body = '<h3><u><strong> ДЕКАБРЬ\n 2098 </strong></u></h3><p>НОЯБРЬ 2098</p>'
        self.assertTrue(summary_displays_month(body, "2098-12"))
        self.assertFalse(summary_displays_month(body, "2098-11"))
        self.assertFalse(summary_displays_month('<p>ДЕКАБРЬ 2098</p>', "2098-12"))

    def test_agent_keeps_summary_mode_per_task(self):
        for value, extra in [("auto", ("--summary-if-current",)), (False, ("--monthly-only",)), (True, ())]:
            with self.subTest(value=value):
                row = {"id": "qa-publish", "kind": "publish_confluence_schedule",
                       "payload": {"month": "2098-12", "update_summary": value}}
                def sb(method, _path, body=None):
                    return [row] if method == "GET" else [body]
                with patch.object(agent, "sb", sb), patch.object(agent, "run") as run:
                    agent.process_tasks()
                run.assert_called_once_with("publish_confluence_schedule.py", "--month", "2098-12", *extra)


if __name__ == "__main__":
    unittest.main()
