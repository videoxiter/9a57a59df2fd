"""Проверки блока отсутствий: даты, замещение и фактические отметки месяца."""
import unittest

from confluence_month import build_month
from fetch_confluence import parse_vacations


class AbsencesTest(unittest.TestCase):
    employees = [{"id": "one", "fullName": "Первый Тест"},
                 {"id": "two", "fullName": "Второй Тест"}]

    def build(self, cell, vacations=None, month="2026-12"):
        return build_month(month, cell, self.employees,
                           schedule={"vacations": vacations or {}})[1]

    def test_calendar_absences_are_grey_even_with_red_template(self):
        symbols = ["Б", "О", "У", "X", "Х", "НВ"]
        cell = {"one": {str(i): symbol for i, symbol in enumerate(symbols, 1)}}
        old = ('<table></table><table><tr><th>ФИО</th><th>1</th></tr>'
               '<tr><td>Первый Тест</td><td class="highlight-red">Б</td></tr></table>')
        for template in ("", old):
            _, body = build_month("2026-12", cell, self.employees, template=template)
            grid = body.split("<table")[2].split("</table>")[0]
            for symbol in symbols:
                self.assertRegex(grid, rf'<td class="highlight-grey" data-highlight-colour="grey"[^>]*><strong>{symbol}</strong></td>')

    def test_cross_month_vacation_has_full_dates_duration_and_replacement(self):
        vacations = {"2026": {"Первый Тест": [{"from": "2026-11-30", "to": "2026-12-06",
                                                "days": 7, "replacement": "Второй Тест"}]}}
        body = self.build({"one": {str(d): "О" for d in range(1, 7)}}, vacations)
        self.assertIn("отпуск с 30 ноября по 06 декабря (7 дней), замещает Второй Тест", body)
        self.assertNotIn("2026-11-30", body)

    def test_manual_dayoffs_are_grouped_without_invented_replacement(self):
        body = self.build({"one": {"28": "X", "29": "Х", "30": "X", "31": "В"}})
        self.assertIn("отгул за свой счёт с 28 декабря по 30 декабря (3 дня)", body)
        self.assertNotIn("замещает", body)
        self.assertNotIn("31 декабря (", body)

    def test_january_closure_is_not_reported_as_personal_leave(self):
        body = self.build({"one": {"1": "X", "2": "Х", "11": "X"}}, month="2027-01")
        self.assertIn("отгул за свой счёт 11 января (1 день)", body)
        self.assertNotIn("отгул за свой счёт с 01 января по 02 января", body)

    def test_stale_vacation_does_not_override_actual_cells(self):
        vacations = {"2026": {"Первый Тест": [{"from": "2026-12-01", "to": "2026-12-06",
                                                "days": 6, "replacement": "Второй Тест"}]}}
        body = self.build({"one": {"1": "2", "2": "В"}}, vacations)
        self.assertNotIn("— отпуск", body)

    def test_separate_types_and_gaps_are_not_merged(self):
        body = self.build({"one": {"1": "Б", "2": "Б", "3": "В", "4": "Б", "7": "НВ"}})
        self.assertIn("больничный с 01 декабря по 02 декабря (2 дня)", body)
        self.assertIn("больничный 04 декабря (1 день)", body)
        self.assertIn("отгул с отработкой 07 декабря (1 день)", body)

    def test_vacation_from_previous_year_is_found(self):
        vacations = {"2026": {"Первый Тест": [{"from": "2026-12-28", "to": "2027-01-03", "days": 7}]}}
        body = self.build({"one": {"1": "О", "2": "О", "3": "О"}}, vacations, "2027-01")
        self.assertIn("28 декабря 2026 года по 03 января 2027 года (7 дней)", body)

    def test_vacation_parser_keeps_confirmed_replacement(self):
        client = type("Client", (), {"user": lambda self, key: {"one": "Первый Тест", "two": "Второй Тест"}[key]})()
        body = ('<table><tr><th>ФИО</th><th>Период</th><th>Дней</th><th>ВрИО</th></tr>'
                '<tr><td><ri:user ri:userkey="one" /></td><td>30 ноября — 06 декабря</td>'
                '<td>7</td><td><ri:user ri:userkey="two" /></td></tr></table>')
        period = parse_vacations(client, body, 2026)["Первый Тест"][0]
        self.assertEqual(period["replacement"], "Второй Тест")

    def test_workplace_table_uses_the_archangelsk_role_and_skips_vacations(self):
        body = self.build({
            "one": {"1": "О", "2": "2", "3": "2"}, "two": {"1": "2", "2": "2", "3": "В"},
            "__workplaces": {"1": {"north": ["one"]}, "2": {"north": ["one", "two"]}},
            "__assignments": {"2": {"ЦО-А": ["two"]}},
        }, month="2027-01")
        places = body.split("<h3>Место работы</h3>", 1)[1]
        self.assertIn("<th>Первый Тест</th><td>—</td><td>ЦО-С</td><td>Дист.</td>", places)
        self.assertIn("<th>Второй Тест</th><td>Дист.</td><td>ЦО-А</td><td>—</td>", places)

    def test_adjacent_official_periods_keep_their_own_replacements(self):
        vacations = {"2026": {"Первый Тест": [
            {"from": "2026-12-01", "to": "2026-12-07", "days": 7, "replacement": "Первый заместитель"},
            {"from": "2026-12-08", "to": "2026-12-14", "days": 7, "replacement": "Второй заместитель"}]}}
        body = self.build({"one": {str(d): "О" for d in range(1, 15)}}, vacations)
        self.assertIn("по 07 декабря (7 дней), замещает Первый заместитель", body)
        self.assertIn("с 08 декабря по 14 декабря (7 дней), замещает Второй заместитель", body)

    def test_person_id_links_different_name_spellings(self):
        schedule = {"people": [{"slug": "one", "fio": "Первый ДругоеИмя"}], "vacations": {
            "2026": {"Первый ДругоеИмя": [{"from": "2026-11-30", "to": "2026-12-06", "days": 7,
                                         "replacement": "Второй Тест"}]}}}
        _, body = build_month("2026-12", {"one": {str(d): "О" for d in range(1, 7)}},
                              self.employees, schedule=schedule)
        self.assertIn("с 30 ноября по 06 декабря (7 дней), замещает Второй Тест", body)


if __name__ == "__main__":
    unittest.main()
