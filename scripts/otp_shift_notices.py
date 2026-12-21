"""Доставка стадий обмена сменами из минутного задания Hermes."""
import json
import re
import sqlite3
import time
import urllib.error
import urllib.request
from contextlib import closing
from datetime import datetime, timedelta
from shift_details import describe, movements
from pathlib import Path

CLOUD = Path(r"G:\LMStudio\VSCode\Projects\Сайт ОТП\scripts\cloud.json")
STATE = Path(__file__).resolve().parents[1] / "state" / "otp_shift_notices.sqlite3"
URL = "https://qfhjkynkvltquzyskfgi.supabase.co"


def rpc(name, params):
    cfg = json.loads(CLOUD.read_text(encoding="utf-8-sig"))
    if cfg["url"].rstrip("/") != URL or not cfg["agentSecret"]:
        raise ValueError("Неверная конфигурация агента")
    req = urllib.request.Request(
        URL + "/rest/v1/rpc/" + name,
        json.dumps({"p_secret": cfg["agentSecret"], **params}).encode(),
        {"Content-Type": "application/json", "apikey": cfg["key"],
         "Authorization": "Bearer " + cfg["key"]})
    with urllib.request.urlopen(req, timeout=12) as res:
        data = json.load(res)
    if data.get("ok") is not True or not isinstance(data.get("items"), list):
        raise ValueError("Нет доступа к уведомлениям")
    return data


def initialize():
    if STATE.exists():
        raise FileExistsError(STATE)
    clock = fetch()["clock"]
    datetime.fromisoformat(clock)
    with closing(sqlite3.connect(STATE)) as db, db:
        db.execute("create table polling(started text, cursor text, checked integer default 0)")
        db.execute("insert into polling(started,cursor) values (?,?)", (clock, clock))
        db.execute("""create table delivery (
            request_id text, stage text, target text, status text,
            retry_at integer default 0, message_id text,
            primary key(request_id,stage,target))""")
    return clock


def fetch(since=None):
    return rpc("otp_shift_notices_for_agent", {"p_since": since})


def request_details(row):
    if row.get("type") not in ("dayoff", "leave", "overtime"):
        return ""
    data = rpc("otp_request_days_for_agent", {"p_id": row["id"]})
    days = {d["date"]: d for d in data["items"]}
    result = []
    archive = None
    for key, label in (("date", "По графику"), ("date2", "За смену")):
        iso = row.get(key)
        if not iso or (key == "date2" and row["type"] != "dayoff"):
            continue
        d = days.get(iso, {})
        if not d.get("sym") and row.get("empName"):
            # Для старых месяцев до перехода на динамический график.
            if archive is None:
                source = CLOUD.parents[1] / "assets/data/schedule.json"
                try:
                    archive = json.loads(source.read_text(encoding="utf-8-sig"))["schedule"]["months"]
                except (OSError, KeyError, ValueError):
                    archive = {}
            cell = archive.get(iso[:7], {}).get("shifts", {}).get(row["empName"], {}).get(str(int(iso[8:]))) or {}
            d = {"sym": cell.get("sym"), "roles": cell.get("role_codes"), "time": cell.get("time")}
        result.append(label + ": " + describe(iso, d.get("sym"), d.get("roles"), d.get("time")))
    return "\n".join(result)


def details(r):
    title = "Передача смены" if r["kind"] == "gift" else "Обмен сменами"
    return title + "\n" + movements(r)


def events(r, start):
    def recent(field):
        return r.get(field) and datetime.fromisoformat(r[field]) >= start

    status = r["status"]
    body = details(r)
    if status == "recipient_pending":
        if recent("created_at"):
            yield "offer", "recipient", "📩 Предложение: " + body + "\nОтветьте в личном графике ОТП."
        return
    reason = " ".join((r.get("reason") or "").split())
    suffix = "\nПричина: " + reason if reason else ""
    if r["declined_by_recipient"]:
        if status == "rejected" and recent("recipient_answered_at"):
            yield "decline", "author", "❌ Сотрудник отказался: " + body + "\nСмены не изменены." + suffix
        return
    if recent("recipient_answered_at"):
        pending = status == "manager_pending"
        yield "review", "channel", "📝 Новая заявка: " + body + (
            "\nОжидает решения руководителя." if pending else "\nПередана на согласование.")
        if pending:
            yield "review", "author", "🤝 Сотрудник согласился: " + body + "\nЗаявка у руководителя."
    if not recent("decided_at"):
        return
    if status in ("approved", "rejected"):
        mark = "✅ Подтверждено" if status == "approved" else "❌ Отказано"
        text = f"{mark}: {body}\nРешение: {r.get('decider') or 'Руководитель'}"
        if status == "rejected":
            text += "\nСмены не изменены." + suffix
        yield status, "channel", text
    elif status in ("stale", "cancelled"):
        text = ("⚠️ Заявка устарела: " if status == "stale" else "🚫 Заявка отменена: ") + body
    else:
        return
    for target in ("author", "recipient"):
        yield status, target, text


def send(yam, address, text):
    token = yam.read_token()
    if not token:
        return "retry", None
    req = urllib.request.Request(yam.API, json.dumps({**address, "text": text}).encode(),
                                 {"Content-Type": "application/json",
                                  "Authorization": "OAuth " + token})
    try:
        with urllib.request.urlopen(req, timeout=8) as res:
            data = json.load(res)
        if data.get("ok") is True:
            return "sent", data.get("message_id")
        return ("retry" if data.get("ok") is False else "unknown"), None
    except urllib.error.HTTPError as exc:
        return ("retry" if 400 <= exc.code < 500 and exc.code != 408 else "unknown"), None
    except (OSError, ValueError):
        return "unknown", None


def deliver(db, r, stage, target, text, yam, log):
    key = (r["id"], stage, target)
    if target == "channel":
        chat = yam.read_chat()
        address = {"chat_id": chat} if chat else None
    else:
        login = (r.get(target + "_login") or "").strip().lower()
        address = {"login": login} if re.fullmatch(r"[a-z0-9._+-]+@ftech\.io", login) else None
        if login == (r.get("recipient_login" if target == "author" else "author_login") or "").strip().lower():
            address = None
    # Резерв фиксируется до сети, в том числе при параллельных запусках.
    with db:
        claim = db.execute("""insert into delivery(request_id,stage,target,status)
            values(?,?,?,'reserved') on conflict(request_id,stage,target)
            do update set status='reserved' where status='retry' and retry_at<=?""",
                           (*key, int(time.time())))
    if not claim.rowcount:
        return
    result, mid = send(yam, address, text) if address else ("retry", None)
    with db:
        db.execute("""update delivery set status=?,retry_at=?,message_id=?
            where request_id=? and stage=? and target=?""",
                   (result, int(time.time()) + 300, mid, *key))
    log("смены %s %s %s: %s" % (*key, result if address else "нет адреса"))


def run(yam, log):
    with closing(sqlite3.connect(STATE.as_uri() + "?mode=rw", uri=True)) as db:
        started, cursor = db.execute("select started,cursor from polling").fetchone()
        start = datetime.fromisoformat(started)
        data = fetch(cursor)
        for row in data["items"]:
            current = list(events(row, start))
            with db:
                # После ответа не повторять уже неактуальное приглашение.
                for stage, target in db.execute(
                        "select stage,target from delivery where request_id=? and status='retry'",
                        (row["id"],)).fetchall():
                    if not any(e[:2] == (stage, target) for e in current):
                        db.execute("""update delivery set status='obsolete'
                            where request_id=? and stage=? and target=? and status='retry'""",
                                   (row["id"], stage, target))
            for event in current:
                deliver(db, row, *event, yam, log)
        # Перекрытие для запоздалого коммита. При отказе читаем окно повторно.
        clock = datetime.fromisoformat(data["clock"])
        next_cursor = max(start, clock - timedelta(minutes=10)).isoformat()
        with db:
            db.execute("""update polling set cursor=? where cursor=? and not exists
                (select 1 from delivery where status='retry')""", (next_cursor, cursor))
        if cursor == started and not db.execute("select 1 from polling where checked=1").fetchone():
            with db:
                db.execute("update polling set checked=1")
            log("смены: первый опрос выполнен, записей %d" % len(data["items"]))
        return len(data["items"])
