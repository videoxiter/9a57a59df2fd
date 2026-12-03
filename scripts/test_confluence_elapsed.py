"""Заливка дат, границы Москвы и ежедневное обновление без настоящей сети."""
import calendar
import copy
import tempfile
import unittest
import urllib.error
from datetime import date, datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from confluence_elapsed import highlight_elapsed_days, moscow_today
from highlight_confluence_days import refresh_page, run_daily
import highlight_confluence_days as job
import sync_schedule as agent


def calendar_body(month="2098-12"):
    year, number = map(int, month.split("-"))
    days = calendar.monthrange(year, number)[1]
    headers = ''.join(f'<td class="keep confluenceThhighlight-red highlight-red" data-highlight-colour="red" '
                      f'style="text-align: center; color: blue;"><strong>{day}</strong></td>' for day in range(1, days + 1))
    return ('<p>Ручная заметка</p><table><tr><th>Итоги</th></tr></table>'
            '<table><tbody><tr><th>ФИО</th>' + headers + '</tr>'
            '<tr><td>Тест</td><td class="highlight-red">Б</td></tr></tbody></table>'
            '<table><tr><th class="highlight-red">Линии</th></tr></table>')


class ElapsedDatesTest(unittest.TestCase):
    def test_only_elapsed_headers_are_painted_and_other_content_is_preserved(self):
        source = calendar_body()
        result = highlight_elapsed_days(source, "2098-12", date(2098, 12, 3))
        self.assertEqual(result.count('data-highlight-colour="red"'), 3)
        self.assertIn('<td class="highlight-red">Б</td>', result)
        self.assertIn('<th class="highlight-red">Линии</th>', result)
        self.assertIn('class="keep" style="text-align: center; color: blue;"', result)
        self.assertEqual(highlight_elapsed_days(result, "2098-12", date(2098, 12, 3)), result)
        self.assertEqual(highlight_elapsed_days(result, "2098-12", date(2098, 12, 4)).count('data-highlight-colour="red"'), 4)

    def test_past_future_and_leap_months(self):
        self.assertEqual(highlight_elapsed_days(calendar_body(), "2098-12", date(2099, 1, 1)).count('data-highlight-colour="red"'), 31)
        self.assertEqual(highlight_elapsed_days(calendar_body(), "2098-12", date(2098, 11, 30)).count('data-highlight-colour="red"'), 0)
        self.assertEqual(highlight_elapsed_days(calendar_body("2104-02"), "2104-02", date(2104, 2, 29)).count('data-highlight-colour="red"'), 29)

    def test_moscow_midnight_uses_next_date(self):
        self.assertEqual(moscow_today(datetime(2098, 12, 31, 20, 59, tzinfo=timezone.utc)), date(2098, 12, 31))
        self.assertEqual(moscow_today(datetime(2098, 12, 31, 21, 0, tzinfo=timezone.utc)), date(2099, 1, 1))

    def test_ambiguous_or_missing_calendar_is_rejected(self):
        with self.assertRaises(ValueError):
            highlight_elapsed_days("<p>Нет календаря</p>", "2098-12", date(2098, 12, 3))
        with self.assertRaises(ValueError):
            highlight_elapsed_days(calendar_body() * 2, "2098-12", date(2098, 12, 3))

    def test_inline_background_is_removed_but_text_styles_stay(self):
        source = calendar_body().replace('text-align: center; color: blue;', 'background-color: pink; text-align: center; color: blue;')
        result = highlight_elapsed_days(source, "2098-12", date(2098, 11, 30))
        self.assertNotIn("background-color", result)
        self.assertIn("color: blue", result)


class DailyJobTest(unittest.TestCase):
    def client(self):
        page = {"id": "1", "title": "График на ДЕКАБРЬ 2098г.", "space": {"key": "QA"},
                "version": {"number": 1}, "body": {"storage": {"value": calendar_body()}}}
        client = SimpleNamespace(page=page, children=Mock(return_value={page["title"]: "1"}))
        client.get = Mock(side_effect=lambda _: copy.deepcopy(client.page))
        return client

    def writer(self, client, page, body):
        client.page = {**page, "version": {"number": page["version"]["number"] + 1},
                       "body": {"storage": {"value": body}}}

    def test_daily_cache_and_next_day(self):
        client = self.client()
        with tempfile.TemporaryDirectory(prefix="qa-elapsed-", dir=Path(__file__).resolve().parents[1]) as root:
            (Path(root) / "scripts").mkdir()
            factory = Mock(return_value=client)
            with patch.object(job, "refresh_page", side_effect=lambda c, p, m, d, **kw: refresh_page(c, p, m, d, writer=self.writer, **kw)):
                first = run_daily(root, factory, date(2098, 12, 3))
                cached = run_daily(root, factory, date(2098, 12, 3))
                self.assertTrue(first["changed"])
                self.assertTrue(cached["cached"])
                self.assertEqual(factory.call_count, 1)
                self.assertEqual(run_daily(root, factory, date(2098, 12, 4))["version"], 3)

    def test_conflict_reloads_page_and_preserves_a_new_manual_note(self):
        client = self.client()
        def writer(c, p, body):
            if p["version"]["number"] == 1:
                c.page["version"]["number"] = 2
                c.page["body"]["storage"]["value"] += "<p>Свежая заметка</p>"
                raise urllib.error.HTTPError("https://example.invalid", 409, "conflict", None, None)
            self.writer(c, p, body)
        self.assertEqual(refresh_page(client, "1", "2098-12", date(2098, 12, 3), writer=writer)["version"], 3)
        self.assertIn("Свежая заметка", client.page["body"]["storage"]["value"])

    def test_dry_run_and_failure_do_not_mark_success(self):
        client = self.client()
        with tempfile.TemporaryDirectory(prefix="qa-elapsed-", dir=Path(__file__).resolve().parents[1]) as root:
            (Path(root) / "scripts").mkdir()
            self.assertTrue(run_daily(root, lambda: client, date(2098, 12, 3), dry_run=True)["changed"])
            self.assertFalse((Path(root) / "scripts/confluence_elapsed_state.json").exists())
            with patch.object(job, "refresh_page", side_effect=RuntimeError("сеть недоступна")):
                with self.assertRaises(RuntimeError):
                    run_daily(root, lambda: client, date(2098, 12, 3))
            self.assertFalse((Path(root) / "scripts/confluence_elapsed_state.json").exists())

    def test_missing_month_is_retried_and_specific_queue_tasks_are_not_touched(self):
        client = self.client()
        client.children.return_value = {}
        with tempfile.TemporaryDirectory(prefix="qa-elapsed-", dir=Path(__file__).resolve().parents[1]) as root:
            (Path(root) / "scripts").mkdir()
            self.assertTrue(run_daily(root, lambda: client, date(2098, 12, 3))["missing"])
            self.assertFalse((Path(root) / "scripts/confluence_elapsed_state.json").exists())
        with patch.object(agent, "run") as execute:
            agent.update_elapsed_if_due(SimpleNamespace(task_id="one-task", no_push=False, auto=True, if_requested=False))
            execute.assert_not_called()
            agent.update_elapsed_if_due(SimpleNamespace(task_id=None, no_push=False, auto=False, if_requested=True))
            execute.assert_called_once_with("highlight_confluence_days.py")


if __name__ == "__main__":
    unittest.main()
