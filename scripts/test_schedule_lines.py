"""Проверки сохранения назначений при публикации сайта и Confluence."""
import copy
import io
import json
import tempfile
from pathlib import Path
import unittest
from unittest.mock import patch

import publish_confluence_schedule
import publish_schedule
import fetch_confluence
from schedule_lines import add_role_names, published_lines, weekly_lines, line_coverage_issues, coverage_message


class ScheduleLinesTest(unittest.TestCase):
    def test_north_office_minimum_and_combined_roles(self):
        people = [{"id":str(i),"fullName":f"Сотрудник {i}"} for i in range(4)]
        ids = [e["id"] for e in people]
        for count in range(5):
            cell = {key:{"11":"2"} for key in ids}
            cell.update(__role_version=1, __assignments={"11":{"ЦО-С":ids[:count],"SV":["0"]}})
            december = line_coverage_issues("2026-12",cell,people)
            self.assertEqual(any(i["line"]=="ЦО-С" for i in december), count not in (1,2,3))
            issues = line_coverage_issues("2027-01",cell,people)
            self.assertEqual(any(i["line"]=="ЦО-С" for i in issues),count not in (2,3))
            if count:
                lines = published_lines("2027-01",cell,people)
                self.assertEqual(len(lines["ЦО-С"]["weeks"][0]),count)
                self.assertEqual(lines["SV"]["weeks"][0],["Сотрудник 0"])

    def setUp(self):
        self.employees = [
            {"id": "one", "slug": "one-page", "fullName": "Первый <тест>"},
            {"id": "two", "slug": "two-page", "fullName": "Второй"},
        ]
        self.cell = {
            "one": {"1": "2", "2": "2", "3": "2", "4": "2"},
            "two": {"1": "2", "2": "2", "3": "2", "4": "2"},
            "__lines": {"all": {"L2.2": 1}},
            "__assignments": {
                "1": {"L2.2": ["one"], "L2.1": ["one", "two"]},
                "2": {"L2.2": ["two"]},
                "3": {"L2.2": ["two"]},
                "4": {"L2.2": ["two"]},
            },
        }

    def test_personal_schedule_preserves_exact_days_and_overlapping_lines(self):
        lines = published_lines("2026-12", self.cell, self.employees)
        self.assertEqual(lines["L2.2"]["labels"][0], "01.12 - 01.12")
        self.assertEqual(lines["L2.2"]["weeks"][0], ["Первый <тест>"])
        self.assertEqual(lines["L2.1"]["weeks"][0], ["Второй", "Первый <тест>"])

    def test_role_import_keeps_dates_and_multiple_short_names(self):
        client = unittest.mock.Mock()
        client.user.return_value = "Первый Тест"
        body = ('<table><tr><th></th><th>14.12–18.12</th></tr>'
                '<tr><td>ALL</td><td><ri:user ri:userkey="first"/><br/>Второй (15, 17)</td></tr>'
                '<tr><td>TN</td><td>Первый Тест (14)</td></tr></table>'
                '<table><tr><th>ФИО</th>' + ''.join(f'<th>{d}</th>' for d in range(1, 19))
                + '</tr><tr><td>Первый Тест</td>' + '<td>2</td>' * 18 + '</tr></table>')
        parsed = fetch_confluence.parse_month(client, body, "2026-12")
        days = {name: {str(d): {"sym": "2"} for d in range(14, 19)}
                for name in ("Первый Тест", "Второй")}
        month = {"shifts": days, "lines": parsed["lines"]}
        add_role_names({"months": {"2026-12": month}})
        self.assertEqual(month["lines"]["ALL"]["short_name"], "ALL")
        self.assertEqual(days["Первый Тест"]["14"]["short_name"], "ALL, TN")
        self.assertEqual(days["Первый Тест"]["15"]["role_codes"], ["ALL"])
        self.assertEqual([x["short_name"] for x in days["Второй"].values()],
                         [None, "ALL", None, "ALL", None])

    def test_regular_l12_and_third_shift_stay_separate(self):
        self.cell["one"]["1"] = "1"
        self.cell["two"]["1"] = "3"
        self.cell["__assignments"]["1"].update({"L1.2": ["one"], "L1.2 (3-я смена)": ["two"]})
        lines = published_lines("2026-12", self.cell, self.employees)
        self.assertEqual(lines["L1.2"]["weeks"][0], ["Первый <тест>"])
        self.assertEqual(lines["L1.2 (3-я смена)"]["weeks"][0], ["Второй"])
        self.assertEqual(lines["L1.2"]["title"], "L1.2")
        self.assertEqual(lines["L1.2 (3-я смена)"]["title"], "L1.2 (3-я смена)")
        _, rows = weekly_lines("2026-12", self.cell, self.employees)
        self.assertIn("Первый <тест> (1)", dict(rows)["L1.2"][0])
        self.assertIn("Второй (1)", dict(rows)["L1.2 (3-я смена)"][0])
        _, body = publish_confluence_schedule.build_html("2026-12", self.cell, self.employees)
        self.assertIn("<strong><u>L1.2</u></strong>", body)
        self.assertIn("<strong><u>L1.2 (3-я смена)</u></strong>", body)

    def test_stale_third_line_is_reported_in_export_and_confluence(self):
        self.cell["one"]["1"] = "3"
        self.cell["__assignments"]["1"] = {"L1.1": ["one"], "L1.2 (3-я смена)": ["two"]}
        issues = line_coverage_issues("2026-12", self.cell, self.employees)
        third = next(i for i in issues if i["day"] == 1 and i["line"] == "L1.2 (3-я смена)")
        self.assertEqual(third["have"], 0)
        self.assertEqual(third["mismatch"], ["Второй"])
        self.assertEqual(third["missing"], ["Первый <тест>"])
        self.assertIn("требуется пересмотр линий", coverage_message("2026-12", third))
        _, body = publish_confluence_schedule.build_html("2026-12", self.cell, self.employees)
        self.assertIn("смена 3 без линии третьей смены", body)
        self.assertIn("Первый &lt;тест&gt;", body)
        self.cell["__assignments"]["1"] = {"L1.2 (3-я смена)": ["one"], "L1.1": ["two"]}
        self.assertFalse(any(i["day"] == 1 and i["line"] == "L1.2 (3-я смена)"
                             for i in line_coverage_issues("2026-12", self.cell, self.employees)))

    def test_role_week_lists_each_person_once_and_keeps_dates(self):
        days = {str(d): {"ALL": ["one"], "TN": ["one"]} for d in range(14, 19)}
        for day in ("15", "16", "17", "18"):
            days[day]["ALL"].append("two")
        cell = {"__role_version": 1, "__assignments": days}
        _, rows = weekly_lines("2026-12", cell, self.employees)
        self.assertEqual(dict(rows)["ALL"][2], ["Первый <тест>", "Второй (15, 16, 17, 18)"])
        self.assertEqual(dict(rows)["TN"][2], ["Первый <тест>"])
        days["16"]["ALL"] = []
        _, rows = weekly_lines("2026-12", cell, self.employees)
        self.assertEqual(dict(rows)["ALL"][2], [
            "Первый <тест> (14, 15, 17, 18)", "Второй (15, 17, 18)", "— (16)"])

    def test_week_summary_explains_changes_inside_week(self):
        labels, rows = weekly_lines("2026-12", self.cell, self.employees)
        self.assertEqual(labels[0], "01.12–04.12")
        self.assertEqual(dict(rows)["L2.2"][0], ["Первый <тест> (1)", "Второй (2, 3, 4)"])

    def test_confluence_import_keeps_regular_l12_third_shift_and_night(self):
        self.cell["__assignments"]["1"].update({"L1.2": ["one"], "L1.2 (3-я смена)": ["two"], "ночной": ["one"]})
        _, body = publish_confluence_schedule.build_html("2026-12", self.cell, self.employees)
        client = unittest.mock.Mock()
        parsed = fetch_confluence.parse_month(client, body, "2026-12")
        self.assertIn("Первый <тест>", parsed["lines"]["L1.2"]["weeks"][0][0])
        self.assertIn("Второй", parsed["lines"]["L1.2 (3-я смена)"]["weeks"][0][0])
        self.assertIn("Первый <тест>", parsed["lines"]["ночной"]["weeks"][0][0])
        self.assertEqual(len(parsed["lines"]), 10)

    def test_tania_is_included_in_published_week_summary(self):
        self.cell["one"] = {str(day): "Т" for day in range(1, 5)}
        self.cell["two"] = {str(day): "В" for day in range(1, 5)}
        _, rows = weekly_lines("2026-12", self.cell, self.employees)
        self.assertIn("Первый <тест> (1)", dict(rows)["L2.2"][0])
        lines = published_lines("2026-12", self.cell, self.employees)
        self.assertIn("Первый <тест>", lines["L2.1"]["weeks"][0])

    def test_manual_lines_on_nonworking_days_are_preserved(self):
        self.cell["one"] = {"1": "В", "5": "В"}
        self.cell["two"] = {}
        self.cell["__assignments"] = {"1": {"L1.1": ["one"]}, "5": {"L1.1": ["one"]}}
        lines = published_lines("2026-12", self.cell, self.employees)
        self.assertEqual(lines["L1.1"]["labels"], ["01.12 - 01.12", "05.12 - 05.12"])
        _, rows = weekly_lines("2026-12", self.cell, self.employees)
        self.assertEqual(dict(rows)["L1.1"][0], ["Первый <тест>"])

    def test_confluence_skips_metadata_and_escapes_names(self):
        _, body = publish_confluence_schedule.build_html("2026-12", self.cell, self.employees)
        self.assertNotIn("__assignments", body)
        self.assertNotIn("__lines", body)
        self.assertIn("РАСПРЕДЕЛЕНИЕ ПО ЛИНИЯМ", body)
        self.assertIn("Первый &lt;тест&gt; (1)", body)

    def test_publish_entry_point_updates_lines_without_external_writes(self):
        payload = {"employees": copy.deepcopy(self.employees)}
        schedule = {"schedule": {"cell": self.cell, "version": 1}}
        with (
            patch.object(publish_schedule, "rpc", return_value=schedule),
            patch.object(publish_schedule, "load_data", return_value=("", payload)),
            patch.object(publish_schedule, "save_data") as save,
            patch.object(publish_schedule, "write_public_schedule") as snapshot,
            patch.object(publish_schedule.subprocess, "run"),
            patch("builtins.open", side_effect=AssertionError("Публикация не читает промежуточный schedule.json")),
            patch("sys.argv", ["publish_schedule.py", "--month", "2026-12", "--no-push"]),
        ):
            self.assertEqual(publish_schedule.main(), 0)
        shift = save.call_args.args[1]["schedule"]["months"]["2026-12"]["shifts"]["Первый <тест>"]["1"]
        self.assertEqual(shift["time"], "09:00–18:00")
        self.assertEqual(shift["kind"], "shift")
        lines = save.call_args.args[1]["schedule"]["months"]["2026-12"]["lines"]
        self.assertEqual(lines["L2.2"]["weeks"][0], ["Первый <тест>"])
        self.assertEqual(snapshot.call_args.args[0], save.call_args.args[1])
        self.assertEqual(snapshot.call_args.args[1], "2026-12")

    def test_public_snapshot_preserves_history_and_has_no_profile_fields(self):
        data = {"schedule": {"generated": "2026-12-01", "months": {
            "2026-11": {"shifts": {}}, "2026-12": {"shifts": {"Первый <тест>": {}},
                "lines": published_lines("2026-12", self.cell, self.employees)}}},
                "employees": self.employees, "income": {"private": True}, "meta": {"cloud": {"agentSecret": "test"}}}
        with tempfile.TemporaryDirectory(prefix=".qa-public-lines-", dir=publish_schedule.ROOT) as temp:
            with patch.object(publish_schedule, "ROOT", temp):
                publish_schedule.write_public_schedule(data, "2026-12")
            snapshot = json.loads((Path(temp)/"assets/data/schedule.json").read_text(encoding="utf-8"))
            self.assertEqual(snapshot["schedule"], data["schedule"])
            self.assertEqual(snapshot["team"], [{"fio": "Первый <тест>", "id": "one"}])
            self.assertEqual(set(snapshot), {"generated", "team", "schedule"})
            self.assertNotIn("agentSecret", json.dumps(snapshot))


if __name__ == "__main__":
    unittest.main()
