"""Проверка итогов в настоящем XLSX без облака и публикации."""
import builtins
import io
import json
import tempfile
from pathlib import Path
from unittest.mock import patch

from openpyxl import load_workbook
import export_schedule_xlsx as export


def main():
    symbols = ["Т", "Ср", "Д", "К", "С", "Я", "У", "I", "О", "Б", "X", "В", "НВ", "Х", ""]
    cell = {str(day): symbol for day, symbol in enumerate(symbols, 1)}
    cell["3"] = "3"  # Рабочий день сохраняет итог, но требует линии третьей смены.
    cell["31"] = "Т"  # В феврале этого дня нет, он не должен попасть в итог.
    schedule_cell = {"qa": cell, "__assignments": {"1": {"L2.1": ["qa"]}, "3": {"L1.1": ["qa"]}, "7": {"L1.2": ["qa"]}}}
    payload = {"employees": [{"id": "qa", "fullName": "Тест"}]}
    original_open = builtins.open

    def opened(file, *args, **kwargs):
        if str(file) == export.DATA:
            return io.StringIO(export.MARK + json.dumps(payload) + ";")
        return original_open(file, *args, **kwargs)

    root = Path(export.ROOT).resolve()
    with tempfile.TemporaryDirectory(prefix=".qa-xlsx-", dir=root) as temp:
        assert Path(temp).resolve().is_relative_to(root)
        with (patch.object(export, "OUT_DIR", temp), patch.object(export, "open", opened, create=True),
              patch.object(export, "rpc", side_effect=[{"schedule": {"cell": schedule_cell}}, {"list": []}]),
              patch("sys.argv", ["export_schedule_xlsx.py", "--month", "2027-02", "--no-push"])):
            assert export.main() == 0
        workbook = load_workbook(Path(temp) / "grafik-2027-02.xlsx")
        try:
            sheet = workbook.worksheets[0]
            assert sheet.cell(1, 30).value == "смен"
            assert sheet.cell(2, 30).value == 8
            assert sheet.max_column == 30
            lines = workbook["Линии"]
            row = next(row for row in lines.iter_rows(min_row=2) if row[0].value == "01.02.2027" and row[1].value == "L2.1")
            assert row[2].value == "Тест"
            assert row[3].value == 2
            assert row[4].value == "01.02: L2.1 — 1 из 2"
            assert row[4].fill.fgColor.rgb.endswith("FBDCDC")
            third = next(row for row in lines.iter_rows(min_row=2)
                         if row[0].value == "03.02.2027" and row[1].value == "L1.2 (3-я смена)")
            assert "смена 3 без линии третьей смены: Тест" in third[4].value
            assert third[4].fill.fgColor.rgb.endswith("FBDCDC")
            stale = next(row for row in lines.iter_rows(min_row=2)
                         if row[0].value == "03.02.2027" and row[1].value == "L1.1")
            assert "требуется пересмотр линий" in stale[4].value
            manual = next(row for row in lines.iter_rows(min_row=2) if row[0].value == "07.02.2027")
            assert manual[1].value == "L1.2"
            assert manual[2].value == "Тест"
            assert manual[3].value is None
            assert manual[4].value == "Ручное назначение"
        finally:
            workbook.close()
    print("XLSX: Тания и все рабочие обозначения учтены, исключения и длина месяца проверены.")


if __name__ == "__main__":
    main()
