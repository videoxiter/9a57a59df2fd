"""Важные даты из календаря сайта в месячном Confluence, без внешних записей."""
import html
import json
import re
import tempfile
import unittest
from pathlib import Path

from confluence_dates import HOLIDAYS, build_dates, load_occasions, year_unit, update_dates_only
from confluence_month import build_month


class ImportantDatesTest(unittest.TestCase):
    employees = [{"id": "one", "fullName": "Первый Тест"}, {"id": "two", "fullName": "Второй Тест"}]

    def test_dates_are_sorted_and_birth_year_is_not_published(self):
        rows = [{"name": "Первый Тест", "birthday": "1980-12-20", "started": "2097-12-02"},
                {"name": "Второй Тест", "birthday": "11-17", "started": "2098-12-03"}]
        body = build_dates("2098-12", self.employees, rows, html.escape)
        self.assertIn("1 год работы", body)
        self.assertIn("🎂 День рождения — Первый Тест (исполняется 118 лет)", body)
        self.assertNotIn("1980", body)
        self.assertNotIn("0 лет", body)
        self.assertNotIn("Второй Тест", body)
        self.assertLess(body.index("02.12.2098"), body.index("20.12.2098"))
        self.assertLess(body.index("20.12.2098"), body.index("31.12.2098"))
        self.assertIn("🎄 Канун Нового года — особый график смен", body)

    def test_january_birthday_age_uses_schedule_year(self):
        body = build_dates("2027-01", self.employees,
                           [{"name": "Первый Тест", "birthday": "2000-01-27"},
                            {"name": "Второй Тест", "birthday": "01-24"}], html.escape)
        self.assertIn("01.01.2027</strong> — 🎉 Новый год", body)
        self.assertIn("07.01.2027</strong> — 🎉 Рождество Христово", body)
        self.assertIn("14.01.2027</strong> — 🎉 Старый Новый год", body)
        self.assertIn("27.01.2027</strong> — 🎂 День рождения — Первый Тест (исполняется 27 лет)", body)
        self.assertIn("🎂 День рождения — Второй Тест</li>", body)
        self.assertNotIn("2000", body)

    def test_same_day_events_and_duplicate_records(self):
        row = {"name": "  Первый  Тест ", "birthday": "12-02", "started": "2096-12-02"}
        rows = [row, row, {"name": "Не в графике", "birthday": "12-05"}]
        body = build_dates("2098-12", self.employees, rows, html.escape)
        self.assertEqual(body.count("День рождения"), 1)
        self.assertEqual(body.count("2 года работы"), 1)
        self.assertNotIn("Не в графике", body)

    def test_year_units_and_future_employment(self):
        self.assertEqual([year_unit(n) for n in [1, 2, 5, 11, 14, 21, 22]],
                         ["год", "года", "лет", "лет", "лет", "год", "года"])
        body = build_dates("2098-12", self.employees,
                           [{"name": "Первый Тест", "started": "2099-12-02"}], html.escape)
        self.assertNotIn("работы", body)

    def test_leap_day_is_not_moved(self):
        rows = [{"name": "Первый Тест", "birthday": "02-29", "started": "2096-02-29"}]
        self.assertNotIn("День рождения", build_dates("2099-02", self.employees, rows, html.escape))
        self.assertIn("29.02.2104", build_dates("2104-02", self.employees, rows, html.escape))

    def test_new_year_holidays_and_transferred_rest_are_named(self):
        nonworking = {f"01-{day:02d}" for day in range(1, 10)}
        body = build_dates("2026-01", [], [], html.escape, nonworking)
        self.assertEqual(body.count("<li>"), 10)
        self.assertIn("Рождество Христово", body)
        self.assertIn("Перенесённый выходной", body)

    def test_month_uses_mentions_and_escapes_plain_names(self):
        employees = [{"id": "one", "fullName": "Первый Тест"}, {"id": "two", "fullName": "Имя <script> & Тест"}]
        template = '<table><tr><th>ФИО</th></tr><tr><td><ac:link><ri:user ri:userkey="first" /></ac:link></td></tr></table>'
        rows = [{"name": e["fullName"], "birthday": "12-02"} for e in employees]
        _, body = build_month("2098-12", {"one": {"1": "2"}, "two": {"1": "2"}}, employees,
                              template=template, user_name=lambda _: "Первый Тест", occasions=rows)
        dates = body.split("📌 Важные даты", 1)[1].split("<h3>Условные обозначения", 1)[0]
        self.assertIn('ri:userkey="first"', dates)
        self.assertIn("Имя &lt;script&gt; &amp; Тест", dates)
        self.assertNotIn("<script>", dates)
        self.assertIn('ac:name="info"', dates)

    def test_holiday_names_match_the_website(self):
        source = (Path(__file__).resolve().parents[1] / "assets/js/calendar.js").read_text(encoding="utf-8")
        value = re.search(r"const holidays = (\{.*?\});", source, re.S)[1]
        self.assertEqual(HOLIDAYS, json.loads(re.sub(r",\s*}", "}", value)))

    def test_missing_or_invalid_local_calendar_is_not_silently_ignored(self):
        with tempfile.TemporaryDirectory(prefix="qa-dates-", dir=Path(__file__).resolve().parents[1]) as root:
            path = Path(root) / "scripts/employee_occasions.json"
            with self.assertRaises(FileNotFoundError):
                load_occasions(root)
            path.parent.mkdir()
            path.write_text("{}", encoding="utf-8")
            with self.assertRaises(ValueError):
                load_occasions(root)
            path.write_text("[]", encoding="utf-8")
            self.assertEqual(load_occasions(root), [])

    def test_dates_only_preserves_manual_content_and_is_idempotent(self):
        existing = '<p>Ручная заметка</p><table><tr><td>Сохранённая смена</td></tr></table><h3>Условные обозначения</h3>'
        old_block = build_dates("2098-12", [], [], html.escape)
        first = update_dates_only(existing, old_block)
        self.assertIn(existing.split("<h3>")[0], first)
        self.assertEqual(update_dates_only(first, old_block), first)
        new_block = build_dates("2098-12", self.employees,
                                [{"name": "Первый Тест", "birthday": "12-20"}], html.escape)
        second = update_dates_only(first, new_block)
        self.assertEqual(second.count("📌 Важные даты"), 1)
        self.assertIn("20.12.2098", second)
        self.assertEqual(second.replace(new_block, ""), existing)

    def test_existing_panel_moves_above_absences_without_changing_tables(self):
        block = build_dates("2098-12", [], [], html.escape)
        for heading in ["Важные даты:", "Отпуска и другие отсутствия:"]:
            with self.subTest(heading=heading):
                original = ('<table><tr><td>Итоги</td></tr></table><p><strong>' + heading
                            + '</strong></p><p>Отпуск</p><table><tr><td>Смены</td></tr></table>')
                result = update_dates_only(original + block, block)
                self.assertLess(result.index(block), result.index(heading))
                self.assertEqual(result.replace(block, ""), original)
                self.assertEqual(update_dates_only(result, block), result)

    def test_full_month_places_dates_before_absences_and_calendar(self):
        _, body = build_month("2098-12", {"one": {"1": "О"}}, self.employees)
        self.assertLess(body.index("📌 Важные даты"), body.index("Отпуска и другие отсутствия"))

    def test_dates_only_rejects_ambiguous_sections(self):
        block = build_dates("2098-12", [], [], html.escape)
        with self.assertRaises(ValueError):
            update_dates_only(block + block, block)
        with self.assertRaises(ValueError):
            update_dates_only("<p>Страница</p>", "<p>Нет блока</p>")


if __name__ == "__main__":
    unittest.main()
