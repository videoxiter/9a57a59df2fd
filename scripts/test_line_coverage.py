"""Полнота назначений линий проверяется отдельно от совпадения выгрузок."""
import copy
import unittest

from schedule_lines import line_coverage_issues, line_need, line_days
from confluence_month import build_month


class LineCoverageTest(unittest.TestCase):
    employees = [{"id": "one", "slug": "page-one", "fullName": "Первый Тест"},
                 {"id": "two", "slug": "page-two", "fullName": "Второй Тест"}]

    def cell(self):
        return {"one": {"7": "2"}, "two": {"7": "2"},
                "__assignments": {"7": {"L2.1": ["one"]}}}

    def test_one_person_on_l21_is_reported_without_mutation(self):
        cell = self.cell()
        before = copy.deepcopy(cell)
        issue = next(x for x in line_coverage_issues("2026-12", cell, self.employees) if x["line"] == "L2.1")
        self.assertEqual((issue["day"], issue["have"], issue["need"]), (7, 1, 2))
        self.assertEqual(cell, before)
        _, body = build_month("2026-12", cell, self.employees)
        self.assertIn("Замечания по линиям", body)
        self.assertIn("07.12: L2.1 — 1 из 2", body)

    def test_aliases_are_deduplicated_and_nonworking_people_do_not_cover_line(self):
        cell = self.cell()
        cell["__assignments"]["7"]["L2.1"] = ["one", "page-one", "page-two"]
        issues = line_coverage_issues("2026-12", cell, self.employees)
        self.assertFalse(any(x["line"] == "L2.1" for x in issues))
        cell["two"]["7"] = "О"
        issue = next(x for x in line_coverage_issues("2026-12", cell, self.employees) if x["line"] == "L2.1")
        self.assertEqual(issue["have"], 1)

    def test_unknown_id_is_not_silently_counted(self):
        cell = self.cell()
        cell["__assignments"]["7"]["L2.1"].append("unknown")
        issue = next(x for x in line_coverage_issues("2026-12", cell, self.employees) if x["line"] == "L2.1")
        self.assertEqual(issue["unknown"], ["unknown"])

    def test_distinct_people_with_same_name_and_study_leave(self):
        employees = copy.deepcopy(self.employees)
        employees[1]["fullName"] = employees[0]["fullName"]
        cell = self.cell()
        cell["__assignments"]["7"]["L2.1"] = ["one", "two"]
        self.assertFalse(any(i["line"] == "L2.1" for i in line_coverage_issues("2026-12", cell, employees)))
        cell["two"]["7"] = "У"
        issue = next(i for i in line_coverage_issues("2026-12", cell, employees) if i["line"] == "L2.1")
        self.assertEqual(issue["have"], 1)

    def test_rule_precedence_and_legacy_week_key(self):
        cell = {"__lines": {"all": {"L2.1": 3}, "2": {"L2.1": 4}, "date:2026-12-07": {"L2.1": {"need": 1}}}}
        self.assertEqual(line_need("2026-12", cell, 7, "L2.1"), 1)
        self.assertEqual(line_need("2026-12", cell, 8, "L2.1"), 4)
        self.assertEqual(line_need("2026-12", cell, 14, "L2.1"), 3)
        cell["__lines"]["date:2026-12-07"]["L2.1"] = {"who": ["one"]}
        self.assertEqual(line_need("2026-12", cell, 7, "L2.1"), 2)

    def test_exact_eight_missing_assignments_and_repair(self):
        from schedule_lines import DEFAULT_NEEDS
        days = [7, 8, 9, 10, 11, 28, 29, 30]
        employees = [{"id": f"p{i}", "fullName": f"Сотрудник {i}"} for i in range(4)]
        cell = {e["id"]: {str(day): "2" for day in days} for e in employees}
        cell["__assignments"] = {str(day): {line: [e["id"] for e in employees[:need]]
                                         for line, need in DEFAULT_NEEDS.items()} for day in days}
        # Дневные сотрудники закрывают дневные линии, отдельный четвёртый — третью смену.
        cell["p3"] = {str(day): "3" for day in days}
        for day in days:
            cell["__assignments"][str(day)]["L1.2 (3-я смена)"] = ["p3"]
        good = copy.deepcopy(cell)
        for day in days:
            line = "L2.1" if day < 12 else "L2.3"
            cell["__assignments"][str(day)][line].pop()
        issues = line_coverage_issues("2026-12", cell, employees)
        self.assertEqual([(i["day"], i["line"]) for i in issues],
                         [(d, "L2.1" if d < 12 else "L2.3") for d in days])
        self.assertEqual(line_coverage_issues("2026-12", good, employees), [])

    def test_weekends_and_december_31_do_not_require_weekday_lines(self):
        cell = {"one": {"5": "I", "31": "III"}, "__assignments": {}}
        self.assertEqual(line_days("2026-12", cell), [])
        self.assertEqual(line_coverage_issues("2026-12", cell, self.employees), [])


if __name__ == "__main__":
    unittest.main()
