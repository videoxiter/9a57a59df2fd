"""Ежедневное точечное обновление наступивших дат Confluence через агент."""
import argparse
import json
import os
import tempfile
import urllib.error
import urllib.request
from pathlib import Path

from confluence_elapsed import highlight_elapsed_days, moscow_today
from confluence_month import MONTHS
from fetch_confluence import Client, BASE, SHIFTS_ROOT
from task_progress import safe_error

FORMAT = 1


def write_page(client, page, body):
    payload = {"id": str(page["id"]), "type": "page", "title": page["title"],
               "space": {"key": page["space"]["key"]},
               "version": {"number": page["version"]["number"] + 1},
               "body": {"storage": {"value": body, "representation": "storage"}}}
    request = urllib.request.Request(BASE + "/rest/api/content/" + str(page["id"]),
        data=json.dumps(payload).encode(), method="PUT",
        headers={"Authorization": "Basic " + client.auth, "Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=90) as response:
        json.load(response)


def refresh_page(client, page_id, month, today, writer=write_page, dry_run=False):
    """При конфликте повторяет преобразование на свежей версии страницы."""
    path = f"/rest/api/content/{page_id}?expand=version,space,body.storage"
    for attempt in range(2):
        page = client.get(path)
        original = page["body"]["storage"]["value"]
        updated = highlight_elapsed_days(original, month, today)
        result = {"page": str(page_id), "version": page["version"]["number"], "changed": updated != original}
        if updated == original or dry_run:
            return result
        try:
            writer(client, page, updated)
        except urllib.error.HTTPError as error:
            if error.code == 409 and attempt == 0:
                continue
            raise
        verified = client.get(path)
        saved = verified["body"]["storage"]["value"]
        if verified["version"]["number"] <= page["version"]["number"] or highlight_elapsed_days(saved, month, today) != saved:
            raise RuntimeError("Confluence не подтвердил новую заливку дат")
        return {**result, "version": verified["version"]["number"]}


def read_stamp(path):
    try:
        with path.open(encoding="utf-8") as source:
            value = json.load(source)
        return value if isinstance(value, dict) else {}
    except FileNotFoundError:
        return {}
    except (OSError, ValueError):
        print("Не удалось прочитать отметку даты; календарь будет проверен заново")
        return {}


def save_stamp(path, value):
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent,
                                         prefix=".elapsed-", suffix=".json", delete=False) as target:
            temporary = Path(target.name)
            json.dump(value, target, ensure_ascii=False)
        os.replace(temporary, path)
    finally:
        if temporary and temporary.exists():
            temporary.unlink()


def run_daily(root, client_factory=Client, today=None, force=False, dry_run=False):
    today = today or moscow_today()
    month = today.strftime("%Y-%m")
    path = Path(root) / "scripts" / "confluence_elapsed_state.json"
    stamp = read_stamp(path)
    if not force and not dry_run and stamp.get("date") == today.isoformat() and stamp.get("format") == FORMAT:
        return {**stamp, "cached": True, "changed": False}
    client = client_factory()
    normalize = lambda value: "".join(value.casefold().split())
    title = f"График на {MONTHS[today.month]} {today.year}г."
    page_id = next((pid for name, pid in client.children(SHIFTS_ROOT).items()
                    if normalize(name) == normalize(title)), None)
    if not page_id:
        print("Страница текущего месяца пока не найдена; проверка будет повторена")
        return {"missing": True, "month": month}
    result = refresh_page(client, page_id, month, today, dry_run=dry_run)
    if not dry_run:
        save_stamp(path, {"date": today.isoformat(), "month": month, "format": FORMAT, **result})
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--force", action="store_true", help="Проверить страницу даже при отметке за сегодня")
    parser.add_argument("--dry-run", action="store_true", help="Только проверить, без записи страницы и отметки")
    args = parser.parse_args()
    root = os.environ.get("OTP_INPUT_ROOT", str(Path(__file__).resolve().parents[1]))
    try:
        result = run_daily(root, force=args.force, dry_run=args.dry_run)
        print("Заливка дат Confluence:", json.dumps(result, ensure_ascii=False))
        return 0
    except Exception as error:
        print("Заливка дат Confluence: ошибка —", safe_error(error))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
