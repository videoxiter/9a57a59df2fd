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
    cell["31"] = "Т"  # В феврале этого дня нет, он не должен попасть в итог.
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
              patch.object(export, "rpc", side_effect=[{"schedule": {"cell": {"qa": cell}}}, {"list": []}]),
              patch("sys.argv", ["export_schedule_xlsx.py", "--month", "2027-02", "--no-push"])):
            assert export.main() == 0
        workbook = load_workbook(Path(temp) / "grafik-2027-02.xlsx")
        try:
            sheet = workbook.worksheets[0]
            assert sheet.cell(1, 30).value == "смен"
            assert sheet.cell(2, 30).value == 8
            assert sheet.max_column == 30
        finally:
            workbook.close()
    print("XLSX: Тания и все рабочие обозначения учтены, исключения и длина месяца проверены.")


if __name__ == "__main__":
    main()
