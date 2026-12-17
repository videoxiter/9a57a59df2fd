"""Подтверждение завершения и исправление статуса смены."""
import re
import time
import uuid
from datetime import datetime, timezone, timedelta

MSK = timezone(timedelta(hours=3))


def remaining(plan, now):
    matches = re.findall(r"(?<!\d)([01]?\d|2[0-3]):([0-5]\d)", plan or "")
    if len(matches) != 2:
        return None
    start, end = [int(h)*60+int(m) for h, m in matches]
    if end <= start:
        end += 1440
    return (end-now.hour*60-now.minute)*60-now.second


def undo_event(events, now):
    if not events:
        return None, 0
    event = max(events, key=lambda row: datetime.fromisoformat(row["at"].replace("Z", "+00:00")).timestamp())
    if (event["type"] != "shift_stop" or event["day"] != now.date().isoformat()
            or event["id"].startswith(("auto-", "board-"))):
        return None, 0
    stamp = min(datetime.fromisoformat(event[k].replace("Z", "+00:00")).timestamp() for k in ("at", "created") if event.get(k))
    left = 180-int(now.timestamp()-stamp)
    return (event["id"], left) if 0 < left <= 180 else (None, 0)


def confirm(name, details):
    import tkinter as tk
    root = tk.Tk()
    root.withdraw()
    root.title("ОТП · Завершение смены")
    root.attributes("-topmost", True)
    root.resizable(False, False)
    root.configure(bg="white", padx=24, pady=20)
    opened = time.monotonic()
    day = datetime.now(MSK).date()
    result = False
    checked = tk.BooleanVar(root, False)

    def label(text, size=11, bold=False):
        w = tk.Label(root, text=text, bg="white", fg="#173247", justify="left",
                     wraplength=440, font=("Segoe UI", size, "bold" if bold else "normal"))
        w.pack(anchor="w", pady=5)
        return w

    label("Точно завершить смену на сегодня?", 15, True)
    label(name, 12, True)
    summary = label("")
    warning = label("", 11, True)
    label("После подтверждения учёт рабочего времени остановится.")
    box = tk.Checkbutton(root, variable=checked, bg="white", activebackground="white",
                         text="Подтверждаю досрочное завершение смены", font=("Segoe UI", 11))
    bar = tk.Frame(root, bg="white")
    bar.pack(fill="x", pady=(16, 0))

    def cancel(event=None):
        for callback in root.tk.splitlist(root.tk.call("after", "info")):
            root.after_cancel(callback)
        root.destroy()
        return "break"

    def update():
        now = datetime.now(MSK)
        plan, worked = details()
        left = remaining(plan, now)
        early = left is not None and left > 1800
        summary.configure(text=f"{now:%d.%m.%Y}   ·   {now:%H:%M:%S} МСК\n"
                          f"По графику: {plan or 'нет данных'}\nОтработано: {worked}")
        if left is not None and left > 0:
            minutes = (left+59)//60
            warning.configure(text=f"До конца смены {minutes//60} ч {minutes%60} мин",
                              fg="#ae2026" if early else "#995000")
        else:
            warning.configure(text="Время окончания неизвестно" if left is None else "Плановое время окончания наступило")
        if early and not box.winfo_manager():
            checked.set(False)
            box.pack(before=bar, anchor="w", pady=6)
        elif not early:
            box.pack_forget()
        allowed = (not early or checked.get()) and time.monotonic()-opened >= 0.65
        yes.configure(state="normal" if allowed else "disabled")
        return allowed and now.date() == day

    def accept():
        nonlocal result
        if update():
            result = True
            cancel()

    def tick():
        if datetime.now(MSK).date() != day:
            cancel()
            return
        update()
        root.after(250, tick)

    no = tk.Button(bar, text="Нет, продолжить работу", command=cancel, bg="#07694f", fg="white",
                   font=("Segoe UI", 11, "bold"), padx=10, pady=9)
    no.pack(side="left")
    yes = tk.Button(bar, text="Да, завершить смену", command=accept, bg="#ae2026", fg="white",
                    disabledforeground="#efbfc1", font=("Segoe UI", 11), padx=10, pady=9)
    yes.pack(side="right", padx=(12, 0))
    box.configure(command=update)
    root.protocol("WM_DELETE_WINDOW", cancel)
    for key in ("<Return>", "<KP_Enter>", "<Escape>"):
        root.bind(key, cancel)
    tick()
    root.update_idletasks()
    root.geometry(f"+{max(0,(root.winfo_screenwidth()-root.winfo_reqwidth())//2)}"
                  f"+{max(0,(root.winfo_screenheight()-root.winfo_reqheight())//2)}")
    root.deiconify()
    no.focus_force()
    root.bind("<FocusOut>", lambda _: root.after_idle(lambda: cancel() if not root.focus_displayof() else None))
    root.mainloop()
    return result


def manage(api, clock):
    from tkinter import Tk, Button, Label, StringVar, ttk, messagebox
    staff = api.api("now_board_staff")
    people = {s["fio"]: s["slug"] for s in staff if s.get("fio") and s["slug"] != "admin"}
    root = Tk()
    root.title("ОТП · Смена сотрудника")
    root.attributes("-topmost", True)
    selected = StringVar(root)
    Label(root, text="Выберите сотрудника").pack(pady=10)
    picker = ttk.Combobox(root, textvariable=selected, values=sorted(people), state="readonly", width=44)
    picker.pack(padx=18)
    choice = []

    def choose():
        if selected.get():
            choice.append(selected.get())
            root.destroy()

    Button(root, text="Проверить статус", command=choose).pack(pady=14)
    root.mainloop()
    if not choice:
        return
    target = people[choice[0]]

    def request(**fields):
        return api.api("now_board_action", "POST", {"target": target, **fields})

    data = request()
    actions = data.get("actions", [])
    name = data.get("name", choice[0])
    if "shift_stop" in actions:
        action = "shift_stop"
        start = time.monotonic()
        if not confirm(name, lambda: (data.get("time"), clock(int(data["seconds"]+time.monotonic()-start))
                                       if data.get("seconds") is not None else "нет данных")):
            return
    elif "shift_reopen" in actions:
        action = "shift_reopen"
        if not messagebox.askyesno("ОТП", "Возобновить смену?\n"+name, default="no"):
            return
    else:
        messagebox.showinfo("ОТП", "Нет доступных действий для сотрудника.\n"+name)
        return
    if not request(action=action, revision=data["revision"], id="board-"+str(uuid.uuid4())).get("ok"):
        raise RuntimeError("Статус изменился")
    messagebox.showinfo("ОТП", name+"\n"+("Смена завершена" if action=="shift_stop" else "Смена возобновлена"))
