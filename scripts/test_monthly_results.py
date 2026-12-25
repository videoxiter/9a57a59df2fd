"""Проверки денег, проекций и сохранения эталонных пакетов; без записи в базу."""
import copy
import io
import json
import unittest
import zipfile
from decimal import Decimal
from pathlib import Path

from monthly_results import KEYS, NS, calculate, export_docx, export_xlsx, item_text, xml, packed as xml_bytes
from publish_monthly_results import DEFAULT_TEMPLATES, project
from public_cloud_config import public_cloud, public_payload


def fixture():
    return {"month": "2026-11", "memoDate": "2026-11-30", "sla": 57, "shiftRate": 4000, "divisor": 0.87,
            "people": [{"id": "example", "name": "Тестов Тест Тестович", "mode": "auto", "night_count": 1,
                        "day_count": 0, **dict.fromkeys(KEYS, 10), "privateNote": "Закрытая заметка <script>",
                        "positives": "Проверяемый факт", "recommendations": "Обсудить план", "mentor": "<img src=x onerror=alert(1)>"}],
            "items": [{"id": "test", "employee": "example", "kind": "tania", "key": "HELP-1", "amount": 100,
                       "minutes": 5, "work": "Первичная диагностика", "office": "Тестовый офис"}]}


class CalculationTest(unittest.TestCase):
    def test_adaptation_only_suppresses_automatic_sla(self):
        draft = fixture()
        draft.update(sla=96, rulesVersion=2, items=[])
        person = draft["people"][0]
        person.update(mode="none", weekend_count=0, beforeAdaptation={"mode": "auto"})
        self.assertEqual(calculate(person, draft)["total"], 0)
        person["sla_override"] = 350
        self.assertEqual(calculate(person, draft)["total"], 350)
        person["sla_override"] = None
        del person["beforeAdaptation"]
        self.assertEqual(calculate(person, draft)["total"], 2000)

    def test_unified_weekends_ignore_legacy_day_rate(self):
        d = fixture(); d["rulesVersion"] = 2
        p = d["people"][0]; p.update(weekend_count=3, day_rate=3000, night_count=50, day_count=50)
        result = calculate(p, d)
        self.assertEqual(result["weekend"], 12000)
        self.assertEqual(result["total"], 17100)
        p["weekend_override"] = 0
        self.assertEqual(calculate(p, d)["weekend"], 0)
        p["weekend_override"] = Decimal("123.45")
        self.assertEqual(calculate(p, d)["weekend"], Decimal("123.45"))

    def test_unified_count_required_and_bounded(self):
        d = fixture(); d["rulesVersion"] = 2
        for invalid in (None, -1, Decimal("1.5"), 63):
            d["people"][0]["weekend_count"] = invalid
            with self.assertRaisesRegex(ValueError, "количество выходных"):
                calculate(d["people"][0], d)

    def test_projection_unifies_weekends_and_ignores_excluded_tasks(self):
        d = fixture(); d["rulesVersion"] = 2
        d["people"][0].update(weekend_count=2, weekend_reason="Выходы за ноябрь")
        d["items"][0]["included"] = False
        base = {"employees": [{"id": "example", "shortName": "Тест", "fullName": "Тестов Тест Тестович", "slug": "example", "history": [], "status": "active"}]}
        row = project(base, d)["employees"]["example"]["history"][0]
        self.assertEqual(row["bonus"], 13000)
        self.assertEqual(len(row["money"]), 2)
        self.assertEqual(row["money"][1]["text"], "Выполнение KPI месяца")
        self.assertTrue(all(item["amount"] != 0 for item in row["money"]))
        self.assertEqual(row["money"][0], {"amount": 8000, "text": "Выходы за ноябрь"})
        self.assertEqual(sum(x["amount"] for x in row["money"]), row["bonus"])

    def test_only_public_connection_fields_reach_profiles(self):
        config = {"provider": "supabase", "url": "https://example.test", "key": "public-test", "agentSecret": "private-test", "extraSecret": "private-test"}
        self.assertEqual(set(public_cloud(config)), {"provider", "url", "key"})
        payload = {"hrRules": {"cloud": config}, "employee": {"id": "one"}}
        self.assertNotIn("agentSecret", public_payload(payload)["hrRules"]["cloud"])
        self.assertIn("agentSecret", payload["hrRules"]["cloud"])

    def test_examples_and_sla_edges(self):
        d = fixture(); p = d["people"][0]
        for score, percent in ((9, 140), (8, 130)):
            p.update(dict.fromkeys(KEYS, score))
            self.assertEqual(calculate(p, d)["percent"], percent)
        p.update(dict(zip(KEYS, [7, 6, 6, 6, 6])))
        self.assertEqual(calculate(p, d)["percent"], 112)
        for sla, pay in ((79.99, 0), (80, 500), (84.99, 500), (85, 1000), (90, 1500), (95, 2000), (100, 2000)):
            d["sla"] = sla
            self.assertEqual(calculate(p, d)["sla"], pay)

    def test_memo_rounding_and_manual_zero(self):
        d = fixture(); p = d["people"][0]
        p.update(mode="manual", percent=152, night_override=0, day_override=0, kpi_override=7000, sla_override=0)
        d["items"] = []
        self.assertEqual(calculate(p, d)["gross"], 8046)
        p["kpi_override"] = 0
        self.assertEqual(calculate(p, d)["total"], 0)
        d["divisor"] = 1
        p["kpi_override"] = 100.01
        self.assertEqual(calculate(p, d)["gross"], 101)

    def test_confirmed_129_and_personal_day_rate(self):
        d = fixture(); p = d["people"][0]
        p.update(mode="manual", percent=129, day_count=1, day_rate=3000)
        r = calculate(p, d)
        self.assertEqual(r["kpi"], 2500)
        self.assertEqual(r["day"], 3000)

    def test_missing_is_not_zero(self):
        d = fixture(); d["items"][0]["amount"] = None
        with self.assertRaises(ValueError): calculate(d["people"][0], d)
        d["items"][0]["amount"] = 0
        self.assertEqual(calculate(d["people"][0], d)["extra"], 0)

    def test_manual_text_keeps_current_amount(self):
        d = fixture(); x = d["items"][0]
        x.update(textEdited=True, text="+100 - Исправленный текст", amount=200)
        self.assertEqual(item_text(x), "+200 - Исправленный текст")

    def test_projection_private_data_and_new_month(self):
        d = fixture()
        base = {"employees": [{"id": "example", "shortName": "Тест", "fullName": "Тестов Тест Тестович", "slug": "example",
                                "history": [], "status": "active"}]}
        result = project(base, d)
        row = result["employees"]["example"]["history"][0]
        self.assertEqual(row["bonus"], 9100)
        self.assertEqual(row["kpiPercent"], 150)
        self.assertNotIn("Закрытая заметка", json.dumps(result, ensure_ascii=False))
        self.assertNotIn("<img", row["mentor"][0])
        self.assertEqual(sum(x["amount"] for x in row["money"]), row["bonus"])
        self.assertEqual(base["employees"][0]["history"], [])

    def test_removed_employee_loses_previous_published_month(self):
        d = fixture()
        base = {"employees": [{"id": "example", "shortName": "Тест", "fullName": "Тестов Тест Тестович", "slug": "example", "history": [], "status": "active"}]}
        first = project(base, d)
        base["employees"][0].update(first["employees"]["example"])
        d["people"] = [dict(d["people"][0], id="admin", mode="manual", percent=150)]
        d["items"] = []
        updated = project(base, d)["employees"]["example"]
        row = next(h for h in updated["history"] if h["key"] == d["month"])
        self.assertIsNone(row["bonus"])
        self.assertTrue(all(row[key] is None for key in KEYS))
        self.assertIsNone(updated["current"])

    def test_annual_recognition_requires_manual_assignment(self):
        titles = ["Думай иначе", "Дедлайн-герой", "ИИ-новатор"]
        d = fixture()
        base = {"employees": [{"id": "example", "shortName": "Тест", "fullName": "Тестов Тест Тестович", "slug": "example", "history": [], "status": "active"}]}
        automatic = project(copy.deepcopy(base), d)["employees"]["example"]["awards"]
        self.assertFalse(any(a.get("annual") for a in automatic))
        d["people"][0]["awardsText"] = "\n".join(titles)
        awards = project(base, d)["employees"]["example"]["awards"]
        self.assertEqual([a["title"] for a in awards if a.get("annual") and a.get("byBoss")], titles)

    def test_manual_stars_and_awards_are_not_lost(self):
        d = fixture(); d["people"][0].update(stars_ot=2, stars_reason="Помощь <коллегам>", awardsText="Профи")
        base = {"employees": [{"id": "example", "shortName": "Тест", "fullName": "Тестов Тест Тестович", "slug": "example", "history": [], "status": "active"}]}
        result = project(base, d)["employees"]["example"]
        self.assertEqual(result["starLog"][-1]["boss"], 2)
        self.assertEqual(result["starLog"][-1]["boss_reason"], "Помощь &lt;коллегам&gt;")
        self.assertTrue(any(a["title"] == "Профи" and a.get("byBoss") for a in result["history"][0]["awards"]))

    def test_manual_kpi_can_receive_stars_without_metric_scores(self):
        d = fixture(); d["people"][0].update(mode="manual", percent=152, stars_ot=2, stars_reason="Помощь команде", awardsText="")
        base = {"employees": [{"id": "example", "shortName": "Тест", "fullName": "Тестов Тест Тестович", "slug": "example", "history": [], "status": "active"}]}
        result = project(base, d)["employees"]["example"]
        self.assertEqual(result["stars"], 2)
        self.assertEqual(result["starLog"][-1]["boss"], 2)

    def test_negative_stars_without_metrics(self):
        for mode in ("manual", "none"):
            d = fixture(); d["people"][0].update(mode=mode, percent=152, stars_ot=2, stars_reason="Помощь команде", awardsText="")
            base = {"employees": [{"id": "example", "shortName": "Тест", "fullName": "Тестов Тест Тестович", "slug": "example", "history": [], "status": "active"}]}
            first = project(base, d)["employees"]["example"]; base["employees"][0].update(first)
            d["month"] = "2026-12"; d["items"] = []; d["people"][0]["stars_ot"] = -1
            result = project(base, d)["employees"]["example"]
            self.assertEqual(result["stars"], 1)
            self.assertEqual(result["starLog"][-1]["boss"], -1)


class TemplateTest(unittest.TestCase):
    def test_unified_weekends_keep_october_columns_and_totals(self):
        d = fixture(); d["rulesVersion"] = 2
        p = d["people"][0]; p.update(weekend_count=3, weekend_night_count=1, weekend_reason="Выходные за ноябрь", day_rate=3000)
        for override in (None, Decimal("123.45"), Decimal("-10.01")):
            p["weekend_override"] = override
            content = export_xlsx(self.xlsx, d)
            with zipfile.ZipFile(self.xlsx) as original, zipfile.ZipFile(io.BytesIO(content)) as output:
                before = xml(original.read("xl/worksheets/sheet116.xml")); after = xml(output.read("xl/worksheets/sheet116.xml"))
                for index in (1, 2):
                    self.assertEqual(list(before.findall("s:sheetData/s:row", NS))[index-1].attrib, list(after.findall("s:sheetData/s:row", NS))[index-1].attrib)
                    self.assertEqual([xml_bytes(c) for c in before.findall(f"s:sheetData/s:row[@r='{index}']/s:c", NS)], [xml_bytes(c) for c in after.findall(f"s:sheetData/s:row[@r='{index}']/s:c", NS)])
                value = lambda col: Decimal(after.find(f"s:sheetData/s:row[@r='3']/s:c[@r='{col}3']/s:v", NS).text)
                self.assertEqual(value("C"), 1); self.assertEqual(value("E"), 2)
                result = calculate(p, d)
                self.assertEqual(value("D") + value("F"), result["weekend"])
                self.assertEqual(value("M"), result["total"])
                self.assertEqual(original.read("xl/styles.xml"), output.read("xl/styles.xml"))

    @classmethod
    def setUpClass(cls):
        cls.xlsx = next(DEFAULT_TEMPLATES.glob("Ежемесячные*.xlsx"), None)
        cls.docx = next(DEFAULT_TEMPLATES.glob("Служебная*.docx"), None)
        if not cls.xlsx or not cls.docx:
            raise unittest.SkipTest("Локальные эталоны не найдены")

    def test_xlsx_preserves_unrelated_parts_and_notes(self):
        d = fixture()
        for i in range(12):
            p = copy.deepcopy(d["people"][0]); p.update(id=f"employee{i}", name=f"Сотрудник{i} Тест Тестович")
            d["people"].append(p)
        generated = export_xlsx(self.xlsx, d)
        with zipfile.ZipFile(self.xlsx) as original, zipfile.ZipFile(io.BytesIO(generated)) as result:
            allowed = {"xl/workbook.xml", "xl/worksheets/sheet116.xml", "xl/comments111.xml", "xl/threadedComments/threadedComment118.xml", "xl/drawings/vmlDrawing111.vml", "xl/calcChain.xml"}
            self.assertEqual(original.namelist(), result.namelist())
            for name in original.namelist():
                if name not in allowed: self.assertEqual(original.read(name), result.read(name), name)
            sheet = xml(result.read("xl/worksheets/sheet116.xml"))
            self.assertEqual(sheet.find("s:sheetData/s:row[@r='16']/s:c[@r='M16']/s:v", NS).text, "117100")
            threads = xml(result.read("xl/threadedComments/threadedComment118.xml"))
            comments = xml(result.read("xl/comments111.xml"))
            self.assertEqual(len(threads), 1)
            self.assertIn("+100 -", "".join(threads[0].itertext()))
            self.assertEqual(comments.find("s:authors/s:author", NS).text, "tc=" + threads[0].get("id"))
            for name in result.namelist():
                if name.endswith(".xml"): xml(result.read(name))

    def test_docx_preserves_styles_and_updates_month(self):
        generated = export_docx(self.docx, fixture())
        with zipfile.ZipFile(self.docx) as original, zipfile.ZipFile(io.BytesIO(generated)) as result:
            for name in original.namelist():
                if name != "word/document.xml": self.assertEqual(original.read(name), result.read(name), name)
            root = xml(result.read("word/document.xml")); text = "".join(root.itertext())
            self.assertIn("ноябрь 2026", text)
            self.assertIn("«30» ноября 2026", text)
            self.assertEqual(len(root.findall(".//w:tbl/w:tr", NS)), 1)
            self.assertEqual(root.find(".//w:sectPr", NS).attrib, xml(original.read("word/document.xml")).find(".//w:sectPr", NS).attrib)

    def test_no_empty_premium_memo(self):
        d = fixture(); d["items"] = []
        d["people"][0].update(night_count=0, kpi_override=0)
        with self.assertRaisesRegex(ValueError, "нет ненулевых"):
            export_docx(self.docx, d)

    def test_existing_row_styles_unchanged(self):
        d = fixture(); d["items"] = []
        d["people"] = [dict(d["people"][0], id=f"person{i}") for i in range(11)]
        with zipfile.ZipFile(self.xlsx) as original, zipfile.ZipFile(io.BytesIO(export_xlsx(self.xlsx, d))) as output:
            before = xml(original.read("xl/worksheets/sheet116.xml"))
            after = xml(output.read("xl/worksheets/sheet116.xml"))
            for row in range(1, 15):
                old_styles = {c.get("r"): c.get("s") for c in before.findall(f"s:sheetData/s:row[@r='{row}']/s:c", NS)}
                new_styles = {c.get("r"): c.get("s") for c in after.findall(f"s:sheetData/s:row[@r='{row}']/s:c", NS)}
                self.assertEqual(old_styles, new_styles, row)


if __name__ == "__main__":
    unittest.main()
