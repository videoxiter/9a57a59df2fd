"""Публикация: формат Confluence, безопасные ошибки, агент и уведомление приложения."""
import copy
import io
import sys
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

from confluence_month import build_month
from schedule_lines import line_coverage_issues
from confluence_summary import update_summary
from task_progress import safe_error
import sync_schedule as agent

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "app" / "tray"))
import otp_tray


class PublicationTest(unittest.TestCase):
    def test_ten_only_on_regular_days(self):
        for month, day in [("2027-01", "7"), ("2026-12", "31"), ("2027-02", "22")]:
            cell = {"__role_version": 1, "__assignments": {}, "one": {day: "2", "11": "3"}}
            issues = line_coverage_issues(month, cell, self.employees)
            self.assertEqual([x["day"] for x in issues if x["line"] == "С10"], [11])

    def setUp(self):
        self.employees = [{"id": "one", "fullName": "Первый Тест"}, {"id": "two", "fullName": "Второй Тест"}]
        self.cell = {"one": {"1": "Т", "5": "I", "31": "III"}, "two": {"1": "3", "5": "II", "31": "I"},
                     "__assignments": {"1": {"L1.2": ["one"], "L1.2 (3-я смена)": ["two"]}}}

    def test_month_uses_template_order_mentions_colors_and_new_values(self):
        template = ('<table class="wrapped"><tbody><tr><th>ФИО</th></tr>'
                    '<tr><td><ac:link><ri:user ri:userkey="user-two" /></ac:link></td></tr>'
                    '<tr><td>Первый Тест</td></tr></tbody></table>'
                    '<table class="wrapped"><tr><td>ФИО</td><td class="highlight-red">2</td><td class="highlight-red">3</td></tr>'
                    '<tr><th>Первый Тест</th><td style="color: olive;">Т</td><td style="color: black;">2</td><td style="color: orange;">3</td><th class="highlight-blue">I</th></tr></table>')
        title, body = build_month("2026-12", self.cell, self.employees, template=template,
                                 user_name=lambda key: "Второй Тест")
        self.assertEqual(title, "График на ДЕКАБРЬ 2026г.")
        self.assertIn('ri:userkey="user-two"', body)
        self.assertIn('<td style="color: olive;">Т</td>', body)
        self.assertIn('<td style="color: orange;">3</td>', body)
        self.assertIn('<th class="highlight-blue">I</th>', body)
        self.assertLess(body.index('ri:userkey="user-two"'), body.index('Первый Тест'))
        self.assertIn('Раб.дней', body)
        self.assertIn('Всего смен', body)
        self.assertIn('РАСПРЕДЕЛЕНИЕ ПО ЛИНИЯМ', body)
        self.assertIn('31 декабря', body)
        self.assertIn('L1.2 (3-я смена)', body)
        self.assertIn('22 рабочих дней и 9 выходных', body)

    def test_roles_keep_current_mentions_and_omit_tania_from_shift_legend(self):
        template = '<table><tr><th>ФИО</th></tr><tr><td>Первый Тест</td></tr></table>'
        current = ('<table><tr><th>ФИО</th></tr>'
                   '<tr><td><ac:link><ri:user ri:userkey="employee-one" /></ac:link></td></tr></table>')
        cell = {
            "__role_version": 1, "one": {"1": "2", "2": "О"},
            "two": {"1": "3"}, "__assignments": {"1": {"TN": ["one"], "С10": ["two"]}},
        }
        _, body = build_month("2026-12", cell, self.employees, template=template,
                              mentions_template=current, user_name=lambda _: "Первый Тест",
                              legend={"Т": {"title": "Дежурство «Тания»"}, "О": {"title": "Отпуск"}})
        self.assertIn("РАСПРЕДЕЛЕНИЕ ПО РОЛЯМ", body)
        self.assertNotIn("Замечания по линиям", body)
        self.assertNotIn("Дежурство «Тания»", body)
        self.assertIn("Обозначения ролей", body)
        self.assertIn("Обработка тикетов ООО МКК «Тания»", body)
        self.assertGreaterEqual(body.count('ri:userkey="employee-one"'), 3)

    def test_summary_preserves_contacts_and_replaces_month_and_both_tables(self):
        body = ('<h3><u><strong>НОЯБРЬ 2026</strong></u></h3><p>Справочная информация</p>'
                '<table class="wrapped"><tr><th>Даты</th></tr><tr><td>ночная смена</td></tr></table>'
                '<table class="wrapped"><tr><th>Дата</th></tr><tr><td>1 смена</td></tr></table>'
                '<h3>Контакты</h3><table><tr><td>Сохранить без изменения</td></tr></table>')
        updated = update_summary(body, "2026-12", self.cell, self.employees)
        self.assertIn('ДЕКАБРЬ 2026', updated)
        self.assertNotIn('НОЯБРЬ 2026', updated)
        self.assertIn('<h3>Контакты</h3><table><tr><td>Сохранить без изменения</td></tr></table>', updated)
        self.assertIn('3 смена', updated)
        self.assertIn('class="highlight-blue"', updated)
        self.assertIn('class="highlight-green"', updated)
        self.assertIn('10:00–15:00', updated)
        self.assertEqual(updated, update_summary(updated, "2026-12", self.cell, self.employees))

    def test_north_weekly_table_uses_saved_roster_and_preserves_summary(self):
        employees = [{"id": name, "fullName": name + " Тест"} for name in
                     ["Агарков", "Другой", "Вторыгин", "Юрьев", "Пестовский"]]
        cell = {e["id"]: {"11": "2", "12": "2", "13": "2", "18": "2"} for e in employees}
        cell["Юрьев"]["18"] = "О"
        cell["__workplaces"] = {
            str(d): {"north": ["Вторыгин", "Пестовский", "Юрьев" if d == 12 else "Агарков"]}
            for d in (11, 12, 13, 18)
        }
        original = copy.deepcopy(cell)
        _, monthly = build_month("2027-01", cell, employees)
        self.assertIn("11.01–13.01", monthly)
        self.assertIn("Юрьев Тест (11, 13)<br/>Агарков Тест (12)", monthly)
        self.assertIn("Пестовский Тест<br/>Юрьев Тест (12)<br/>Агарков Тест (11, 13)<br/>Вторыгин Тест", monthly)
        self.assertNotIn("Место работы", monthly)
        self.assertNotIn("Дист. — дистанционно", monthly)
        page = ('<h3><u><strong>ДЕКАБРЬ 2026</strong></u></h3>'
                '<table><tr><td>ночная смена</td></tr></table><table><tr><td>1 смена</td></tr></table>'
                '<h3>Контакты</h3><table><tr><td>Сохранить</td></tr></table>')
        summary = update_summary(page, "2027-01", cell, employees)
        self.assertEqual(summary, update_summary(summary, "2027-01", cell, employees))
        self.assertEqual(summary.count(">Дистант<"), 1)
        self.assertIn("Юрьев Тест (11, 13)<br/>Агарков Тест (12)", summary)
        self.assertIn("<h3>Контакты</h3><table><tr><td>Сохранить</td></tr></table>", summary)
        self.assertEqual(cell, original)
        cell.pop("__workplaces")
        self.assertNotIn(">Дистант<", update_summary(summary, "2027-01", cell, employees))

    def test_unexpected_summary_layout_is_rejected(self):
        with self.assertRaisesRegex(ValueError, 'таблицы'):
            update_summary('<p>Иная страница</p>', '2026-12', self.cell, self.employees)

    def test_agent_claims_once_and_keeps_partial_result_on_failure(self):
        updates, claimed = [], False
        def sb(method, path, body=None):
            nonlocal claimed
            if method == 'GET':
                return [{"id": "qa-task", "kind": "publish_confluence_schedule", "payload": {"month": "2026-12"}}]
            if 'started_at=is.null' in path:
                if claimed:
                    return []
                claimed = True
            updates.append(copy.deepcopy(body))
            return [body]
        def run(*_):
            agent.update_task('confluence_summary', 65, result={'monthly': 'https://confluence.centrofinans.ru/pages/viewpage.action?pageId=1'})
            raise RuntimeError('HTTP 403: Нет прав на запись')
        with patch.object(agent, 'sb', sb), patch.object(agent, 'run', side_effect=run) as execute:
            agent.process_tasks()
            agent.process_tasks()
        self.assertEqual(execute.call_count, 1)
        self.assertTrue(any(update.get('result', {}).get('monthly') for update in updates))
        self.assertEqual(updates[-1]['ok'], False)
        self.assertEqual(updates[-1]['stage'], 'confluence_summary_error')
        self.assertEqual(updates[-1]['progress'], 65)

    def test_secrets_are_removed_from_public_errors(self):
        result = safe_error('password=private Authorization: Bearer abc.def.ghi token=private')
        self.assertNotIn('private', result)
        self.assertNotIn('abc.def.ghi', result)
        self.assertNotIn('private words', safe_error('password="two private words"'))

    def test_app_notifies_once_across_restart_and_clears_matching_poll(self):
        messages = []
        def app(config):
            instance = object.__new__(otp_tray.App)
            instance.cfg, instance.lock, instance.icon = config, threading.Lock(), None
            instance._publication_lock = threading.Lock()
            instance.api = type('Api', (), {'slug': 'qa'})()
            instance.push_feed = messages.append
            instance.update_icon = lambda: None
            return instance
        config = {'pollOpen': {'month': '2026-12'}}
        with patch.object(otp_tray, 'save_config'):
            current = app(config)
            current.accept_schedule_notices([{'month': '2026-12'}])
            current.accept_schedule_notices([{'month': '2026-12'}])
            restarted = app(copy.deepcopy(config))
            restarted.accept_schedule_notices([{'month': '2026-12'}])
            self.assertEqual(len(messages), 1)
            self.assertIsNone(config['pollOpen'])
            self.assertIn('12.2026', messages[0])
            toasts = []
            current.icon = type('Icon', (), {'visible': True, 'notify': lambda self, text, title: toasts.append(text)})()
            current.flush_publication_toasts()
            current.flush_publication_toasts()
            self.assertEqual(len(toasts), 1)
            self.assertEqual(config['publication_toasts'], {})

            restarted.cfg['pollOpen'] = {'month': '2027-01'}
            restarted.accept_schedule_notices([{'month': '2026-12'}])
            self.assertEqual(restarted.cfg['pollOpen']['month'], '2027-01')
            restarted.accept_schedule_notices([{'month': '2027-01'}])
            self.assertEqual(len(messages), 2)


if __name__ == '__main__':
    unittest.main()
