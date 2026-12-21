"""Смена с назначениями на дату предложения, без подстановки текущих ролей."""
from datetime import date

TIMES = {"1": "05:00–13:00", "2": "09:00–18:00", "3": "10:00–19:00",
         "I": "05:00–14:00", "II": "08:00–17:00", "1!": "05:00–11:00",
         "2!": "10:00–16:00", "2Р": "09:00–18:00", "3Р": "10:00–19:00",
         "Ср": "09:00–18:00", "Т": "09:00–18:00"}
SHORT = {"I": "05:00–10:00", "II": "08:00–13:00", "III": "10:00–15:00"}


def describe(iso, sym, roles, hours=None):
    special = SHORT.get(sym) if iso.endswith("-12-31") else None
    clock = special or hours or TIMES.get(sym)
    codes = [v for v in roles or [] if isinstance(v, str) and not v.startswith("L")]
    label = "смена " + str(sym) if clock else str(sym or "нет данных")
    if clock:
        label += " · " + clock + " · " + (", ".join(codes) or (
            "роли не указаны" if roles is None else "без ролей"))
    return date.fromisoformat(iso).strftime("%d.%m.%Y") + " · " + label


def movements(row, compact=False):
    a, b = [str(row.get(k + "_name") or "Сотрудник").strip() or "Сотрудник"
            for k in ("author", "recipient")]
    if compact:
        a, b = a.split()[0], b.split()[0]
    days = {d["date"]: d for d in row.get("snapshot") or []}
    transfers = [("own", "a", a, b)]
    if row.get("kind") != "gift":
        transfers.append(("target", "b", b, a))
    result = []
    for key, side, sender, receiver in transfers:
        iso = row.get(key + "_date")
        if not iso:
            continue
        day = days.get(iso, {})
        try:
            label = describe(iso, day.get(side + "_sym") or row.get(key + "_shift"),
                             day.get(side + "_lines"))
        except ValueError:
            label = "дата не указана"
        result.append(f"{sender} → {receiver} · {label}")
    return "\n".join(result)
