"""Отправляет короткую тему Jira в тред уже доставленной отметки."""
import argparse
import base64
import json
import os
from pathlib import Path
import re
import urllib.error
import urllib.parse
import urllib.request

from sync_schedule import cloud, sb

JIRA = "https://jira.centrofinans.ru"
DISCO = "https://botapi.messenger.yandex.net/bot/v1/messages/sendText/"
ENV_NAMES = {"JIRA_LOGIN", "JIRA_PASSWORD", "OTP_JIRA_BASIC", "YANDEX_BOT_TOKEN_DISCO", "DISCO_CHAT_ID"}
TICKET = re.compile(r"(?:[A-Z][A-Z0-9_]*-)?[0-9]+", re.IGNORECASE | re.ASCII)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


OPENER = urllib.request.build_opener(NoRedirect)


def local_settings():
    if os.environ.get("OTP_JIRA_AGENT_KEY"):
        return {key: os.environ.get(key) for key in ENV_NAMES}
    home = os.environ.get("HERMES_HOME")
    path = Path(home) / ".env" if home else Path(__file__).resolve().parents[4] / "Hermes" / "data" / ".env"
    settings = {}
    if path.is_file():
        for line in path.read_text(encoding="utf-8-sig").splitlines():
            match = re.match(r"^\s*(?:export\s+)?([A-Z_0-9]+)\s*=\s*(.*?)\s*$", line)
            if not match or match[1] not in ENV_NAMES:
                continue
            key, value = match.groups()
            if len(value) >= 2 and value[0] == value[-1] and value[0] in ('"', "'"):
                value = value[1:-1]
            settings[key] = value
    return {key: os.environ.get(key) or settings.get(key) for key in ENV_NAMES}


def request_json(url, authorization, body=None):
    data = json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else None
    headers = {"Accept": "application/json", "Authorization": authorization}
    if data is not None:
        headers["Content-Type"] = "application/json; charset=utf-8"
    request = urllib.request.Request(url, data=data, headers=headers)
    with OPENER.open(request, timeout=10) as response:
        return json.load(response)


def ticket_key(reason):
    raw = reason.removeprefix("По заявке — ").strip().upper()
    if not TICKET.fullmatch(raw):
        raise ValueError("Недействительный номер заявки")
    return "HELP-" + raw if raw.isdecimal() else raw


def jira_summary(key, settings):
    basic = settings.get("OTP_JIRA_BASIC")
    if not basic:
        basic = base64.b64encode(f"{settings['JIRA_LOGIN']}:{settings['JIRA_PASSWORD']}".encode()).decode("ascii")
    url = f"{JIRA}/rest/api/2/issue/{urllib.parse.quote(key, safe='')}?fields=summary,security"
    issue = request_json(url, "Basic " + basic)
    fields = issue.get("fields") or {}
    if issue.get("key") != key or fields.get("security") is not None or not isinstance(fields.get("summary"), str):
        return None
    summary = " ".join(fields["summary"].split())
    return summary[:139] + "…" if len(summary) > 140 else summary or None


def disco_send(text, settings, thread_id=None):
    body = {"chat_id": settings["DISCO_CHAT_ID"], "text": text}
    if thread_id:
        body["thread_id"] = thread_id
    return request_json(DISCO, "OAuth " + settings["YANDEX_BOT_TOKEN_DISCO"], body)


def send_topic(key, summary, settings, thread_id):
    return disco_send(f"Jira {key} · {summary}", settings, thread_id)


def rpc(action, event=None):
    agent_key = os.environ.get("OTP_JIRA_AGENT_KEY")
    if agent_key:
        path = Path(__file__).resolve().parents[1] / "assets" / "js" / "cloud-config.js"
        cfg = json.loads(path.read_text(encoding="utf-8").split("window.OTP_CLOUD_CFG = ", 1)[1].strip().rstrip(";"))
        cfg["agentSecret"] = agent_key
    else:
        cfg = cloud()
    if not cfg or not cfg.get("agentSecret"):
        raise RuntimeError("У локального агента нет доступа к очереди")
    return sb("POST", "rpc/otp_jira_topic_for_agent",
              {"p_secret": cfg["agentSecret"], "p_action": action, "p_event": event}, cfg=cfg)


def deliver(settings):
    pending = rpc("list")
    if not pending or not pending.get("ok"):
        raise RuntimeError("Очередь тем Jira недоступна")
    sent = 0
    for item in pending["items"]:
        event, thread_id = item["id"], item["thread_id"]
        key = ticket_key(item["reason"])
        try:
            summary = jira_summary(key, settings)
        except urllib.error.HTTPError as error:
            if error.code not in (403, 404):
                print("Jira: HTTP", error.code)
                continue
            summary = None
        except (OSError, ValueError):
            print("Jira: тема временно недоступна")
            continue
        if not rpc("claim", event).get("ok"):
            continue
        if not summary:
            rpc("skip", event)
            continue
        try:
            result = send_topic(key, summary, settings, thread_id)
        except urllib.error.HTTPError as error:
            if 400 <= error.code < 500 and error.code != 408:
                rpc("release", event)
            print("ДисКо: HTTP", error.code)
            continue
        except (OSError, ValueError):
            print("ДисКо: результат отправки не подтверждён")
            continue
        if result.get("ok") is False:
            rpc("release", event)
            continue
        if result.get("ok") is True and result.get("message_id"):
            if not rpc("sent", event).get("ok"):
                raise RuntimeError("ДисКо принял сообщение, запись подтверждения не обновилась")
            sent += 1
    print(f"Jira → ДисКо: обработано {len(pending['items'])}, доставлено {sent}")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--diagnostic-thread", metavar="HELP-123", help="отправить один явно подписанный диагностический тред")
    parser.add_argument("--check-connections", metavar="HELP-123", help="проверить Jira и Supabase без сообщения")
    args = parser.parse_args()
    settings = local_settings()
    jira_access = settings["OTP_JIRA_BASIC"] or (settings["JIRA_LOGIN"] and settings["JIRA_PASSWORD"])
    if not (jira_access and settings["YANDEX_BOT_TOKEN_DISCO"] and settings["DISCO_CHAT_ID"]):
        print("Jira → ДисКо: настройки локального агента отсутствуют")
        return 2
    try:
        if args.check_connections:
            queue = rpc("list")
            if not (queue and queue.get("ok")):
                print("Supabase: очередь недоступна")
                return 8
            if not jira_summary(ticket_key(args.check_connections), settings):
                print("Jira: тема контрольной заявки недоступна")
                return 9
            request_json("https://botapi.messenger.yandex.net/bot/v1/self/get/",
                         "OAuth " + settings["YANDEX_BOT_TOKEN_DISCO"])
            print("GitLab: Jira ответила, очередь Supabase доступна, бот ДисКо ответил")
            return 0
        if not args.diagnostic_thread:
            deliver(settings)
            return 0
        key = ticket_key(args.diagnostic_thread)
        summary = jira_summary(key, settings)
        if not summary:
            print("Jira: тема диагностической заявки недоступна")
            return 3
        parent = disco_send("Проверка интеграции ОТП → Jira. Диагностический тред, без учёта времени.", settings)
        if parent.get("ok") is not True or not parent.get("message_id"):
            print("ДисКо: создание треда не подтверждено")
            return 4
        reply = send_topic(key, summary, settings, parent["message_id"])
        if reply.get("ok") is not True or not reply.get("message_id"):
            print("ДисКо: отправка ответа в тред не подтверждена")
            return 5
        print(json.dumps({"jira": key, "thread_id": parent["message_id"],
                          "reply_id": reply["message_id"], "summary_read": True}))
        return 0
    except urllib.error.HTTPError as error:
        print("Jira → ДисКо: HTTP", error.code)
        return 6
    except (OSError, ValueError, RuntimeError) as error:
        print("Jira → ДисКо: ошибка", type(error).__name__)
        return 7


if __name__ == "__main__":
    raise SystemExit(main())
