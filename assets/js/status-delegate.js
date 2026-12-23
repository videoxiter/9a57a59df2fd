(function () {
  "use strict";
  function confirmStop(name, read) {
    if (document.querySelector(".otp-stop[open]")) return Promise.resolve(false);
    return new Promise(resolve => {
      const dialog = document.createElement("dialog");
      dialog.className = "otp-stop";
    const shade = document.createElement("style");
    shade.textContent = ".otp-stop::backdrop{background:rgba(5,12,25,.70)}";
      dialog.setAttribute("aria-labelledby", "otp-stop-title");
      dialog.style.cssText = "margin:auto;width:min(490px,94vw);box-sizing:border-box;padding:24px;border:1px solid #6b8595;border-radius:20px;background:#102637;color:#fff;box-shadow:0 20px 70px #0007";
      dialog.innerHTML = '<button type="button" aria-label="Закрыть" data-close style="float:right;padding:0 6px;font-size:24px;background:transparent;color:inherit;border:none">×</button>' +
        '<small style="color:#91dcca">ОТП · УЧЁТ ВРЕМЕНИ</small>' +
        '<h2 style="margin:12px 0;color:inherit;font-size:22px" id="otp-stop-title">Точно завершить смену на сегодня?</h2>' +
        '<strong data-person></strong><p data-info style="white-space:pre-line;line-height:1.75"></p>' +
        '<strong data-warning></strong><p>После подтверждения учёт рабочего времени остановится.</p>' +
        '<label style="line-height:1.6"><input type="checkbox"> Подтверждаю досрочное завершение смены</label>' +
        '<div style="display:flex;flex-wrap:wrap;gap:10px;margin-top:18px">' +
        '<button type="button" autofocus data-no style="flex:1;background:#80e6bc;color:#052f22;border:0;border-radius:12px;padding:14px;font-weight:bold">Нет, продолжить работу</button>' +
        '<button type="button" data-yes style="flex:1;background:#ba3039;color:white;border:0;border-radius:12px;padding:14px;font-weight:bold">Да, завершить смену</button></div>';
      dialog.appendChild(shade);
      const node = selector => dialog.querySelector(selector);
      node("[data-person]").textContent = name;
      const check = node("input"), yes = node("[data-yes]"), warning = node("[data-warning]");
      const opened = performance.now();
      const msk = () => new Date(Date.now() + 10800000).toISOString();
      const date = msk().slice(0, 10);
      let previousPlan, timer;
      function finish(ok = false) {
        clearInterval(timer);
        dialog.close();
        dialog.remove();
        resolve(ok);
      }
      function update() {
        const stamp = msk(), data = read();
        if (!data || date !== stamp.slice(0, 10)) { finish(); return false; }
        const plan = data.plan || "";
        if (previousPlan !== plan) check.checked = false;
        previousPlan = plan;
        const times = Array.from(plan.matchAll(/\b([01]?\d|2[0-3]):([0-5]\d)\b/g), m => +m[1]*60 + +m[2]);
        const end = times.length === 2 ? times[1] + (times[0] >= times[1] ? 1440 : 0) : null;
        const left = end === null ? null : end*60 - (+stamp.slice(11,13)*3600 + +stamp.slice(14,16)*60 + +stamp.slice(17,19));
        const minutes = Math.ceil(left/60), early = left > 1800;
        const seconds = Math.max(0, Math.floor(data.seconds));
        const worked = data.seconds == null ? "нет данных" : [Math.floor(seconds/3600), Math.floor(seconds/60)%60, seconds%60]
          .map(n => String(n).padStart(2,"0")).join(":");
        node("[data-info]").textContent = date.split("-").reverse().join(".") + "  ·  " + stamp.slice(11,19) +
          " МСК\nПо графику: " + (plan || "нет данных") + "\nОтработано: " + worked;
        warning.textContent = left === null ? "Время окончания неизвестно" : left > 0 ?
          "До конца смены " + Math.floor(minutes/60) + " ч " + minutes%60 + " мин" : "Плановое время окончания наступило";
        warning.style.color = early ? "#ff9696" : left > 0 ? "#ffc770" : "#91dcca";
        node("label").hidden = !early;
        yes.disabled = (early && !check.checked) || performance.now()-opened < 650;
        yes.style.opacity = yes.disabled ? ".45" : "1";
        return !yes.disabled;
      }
      check.onchange = update;
      yes.onclick = () => { if (update()) finish(true); };
      node("[data-no]").onclick = node("[data-close]").onclick = () => finish();
      dialog.oncancel = e => { e.preventDefault(); finish(); };
      dialog.onkeydown = e => {
        if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); finish(); }
      };
      dialog.onclick = e => {
        const r = dialog.getBoundingClientRect();
        if (e.detail < 2 && e.target === dialog && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) finish();
      };
      document.body.appendChild(dialog);
      dialog.showModal();
      timer = setInterval(update, 500);
      update();
    });
  }
  const slots = { tech1: "техперерыв №1", lunch: "обед", tech2: "техперерыв №2" };
  const labels = {
    set_end: "Указать, до скольки работает", clear_end: "Снять ограничение по времени",
    shift_start: "Начать смену", shift_stop: "Завершить смену", shift_reopen: "Возобновить смену",
    "break_start:tech1": "Начать техперерыв №1", "break_start:lunch": "Начать обед",
    "break_start:tech2": "Начать техперерыв №2", absence_start: "Отметить временное отсутствие",
    absence_end: "Завершить временное отсутствие", leave_end: "Завершить увольнительную",
  };
  const reasonOptions = ["Без заявки", "По заявке", "Собрание/созвон", "Передохнуть на пару минут", "Зарядка для глаз",
    "Покурить", "Физ. потребность (туалет, попить, принять лекарство)", "Иное"];
  const esc = (value) => String(value).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const button = (target, name) => `<button class="op-status-btn" type="button" data-status-for="${esc(target)}"
    aria-label="Изменить статус — ${esc(name)}">Статус</button>`;
  const deliveryLabel = state => ({
    sent:"Телемост подтвердил отправку личного сообщения.",
    pending:"Личное сообщение в очереди. Повторять действие не нужно.",
    sending:"Ожидаем подтверждения Телемоста.",
    obsolete:"Изменение уже неактуально.",
    unknown:"Ответ Телемоста потерян. Повторная отправка остановлена во избежание дубля.",
    unchanged:"Это время уже установлено. Новое сообщение не отправлялось."
  })[state] || "Подтверждения отправки пока нет.";
  function notice(text) {
    document.getElementById("otp-end-toast")?.remove();
    const card = document.createElement("aside");
    card.id = "otp-end-toast";
    card.setAttribute("role","status");
    card.style.cssText = "position:fixed;bottom:18px;right:18px;max-width:min(360px,calc(100vw - 36px));padding:16px;box-sizing:border-box;border:1px solid #65dcca;border-radius:16px;background:#102637;color:#fff;z-index:9999;white-space:pre-line;line-height:1.55;box-shadow:0 6px 26px #0005";
    const close = document.createElement("button");
    close.type = "button";
    close.textContent = "×";
    close.setAttribute("aria-label","Закрыть уведомление");
    close.style.cssText="float:right;border:0;color:inherit;background:transparent;font-size:22px;cursor:pointer";
    close.onclick = () => card.remove();
    card.append(close,document.createTextNode(text));
    document.body.appendChild(card);
    setTimeout(() => card.remove(),18000);
  }
  const mounted = new WeakSet();
  function mount(box, request, refresh) {
    if (mounted.has(box)) return;
    mounted.add(box);
    box.addEventListener("click", async (event) => {
      const opener = event.target.closest("[data-status-for]");
      if (!opener || document.querySelector(".otp-status-dialog[open]")) return;
      const target = opener.dataset.statusFor;
      const dialog = document.createElement("dialog");
      dialog.className = "otp-status-dialog";
      dialog.setAttribute("aria-label", "Изменить статус сотрудника");
      dialog.innerHTML = `<form>
        <h3>Изменить статус</h3>
        <p data-employee></p>
        <p data-deadline hidden></p>
        <details data-history hidden><summary>История времени окончания</summary><div style="max-height:160px;overflow:auto"></div></details>
        <label data-time hidden>Работает до (МСК, сегодня) <input name="until" type="time" step="60"></label>
        <label data-action-wrap hidden>Действие <select name="action"></select></label>
        <div data-reason hidden>
          <label>Причина <select name="reason"><option value="" disabled selected>Выберите причину</option>${reasonOptions.map((item) => `<option>${esc(item)}</option>`).join("")}</select></label>
          <label><span data-note-label>Пояснение</span> <input name="note" maxlength="120"></label>
        </div>
        <p role="status" data-feedback>Загружаю текущий статус…</p>
        <div class="otp-status-actions">
          <button type="button" class="btn btn-ghost" data-close>Отмена</button>
          <button type="submit" class="btn btn-primary" disabled>Подтвердить</button>
        </div>
      </form>`;
      document.body.appendChild(dialog);
      const form = dialog.querySelector("form");
      const picker = form.elements.action;
      const send = form.querySelector('[type="submit"]');
      const close = form.querySelector("[data-close]");
      const feedback = form.querySelector("[data-feedback]");
      const reason = form.querySelector("[data-reason]");
      let revision = "", status, received;
      const syncReason = () => {
        form.querySelector("[data-time]").hidden = picker.value !== "set_end";
        form.elements.until.required = picker.value === "set_end";
        reason.hidden = picker.value !== "absence_start";
        form.elements.reason.required = !reason.hidden;
        const ticket = !reason.hidden && form.elements.reason.value === "По заявке";
        reason.querySelector("[data-note-label]").textContent = ticket ? "Номер заявки" : "Пояснение";
        const note = form.elements.note;
        note.required = ticket;
        note.pattern = ticket ? "(?:[A-Za-z][A-Za-z0-9_]*-)?[0-9]+" : ".*";
        note.placeholder = ticket ? "Например, HELP-123456" : "";
      };
      form.elements.reason.addEventListener("change", () => {
        form.elements.note.value = "";
        syncReason();
      });
      picker.addEventListener("change", syncReason);
      close.addEventListener("click", () => dialog.close());
      dialog.addEventListener("cancel", (e) => { if (close.disabled) e.preventDefault(); });
      dialog.addEventListener("close", () => {
        dialog.remove();
        if (opener.isConnected) opener.focus();
        else box.querySelector("[data-status-for]")?.focus();
      });
      dialog.showModal();
      close.focus();

      const load = async (changed = false) => {
        send.disabled = true;
        form.querySelector("[data-action-wrap]").hidden = true;
        feedback.textContent = "Загружаю текущий статус…";
        const data = await request({ target }).catch(() => null);
        if (!dialog.open) return;
        if (!data?.ok) {
          feedback.textContent = "Не удалось получить доступные действия. Проверьте вход и попробуйте ещё раз.";
          return;
        }
        form.querySelector("[data-employee]").textContent = data.name;
        revision = data.revision;
        status = data;
        const history = form.querySelector("[data-history]");
        history.hidden = !data.endHistory?.length;
        history.querySelector("div").replaceChildren(...(data.endHistory || []).map(row => {
          const entry = document.createElement("p");
          const when = new Date(row.at).toLocaleTimeString("ru-RU",{timeZone:"Europe/Moscow"});
          entry.textContent = when + " МСК · " + row.actor + " · " + (row.previous || "по графику") +
            " → " + (row.until || "ограничение снято") + ". " + deliveryLabel(row.state);
          return entry;
        }));
        form.elements.until.value = data.until || "";
        const deadline = form.querySelector("[data-deadline]");
        deadline.hidden = !data.until;
        deadline.textContent = data.until ? "Работает до " + data.until + " МСК" : "";
        received = Date.now();
        const options = data.actions.filter((action) => action === "break_end" || Object.hasOwn(labels, action));
        picker.replaceChildren(...options.map((action) => new Option(
          action === "break_end" ? "Завершить " + (slots[data.slot] || "перерыв") : labels[action], action)));
        form.querySelector("[data-action-wrap]").hidden = options.length === 0;
        syncReason();
        send.disabled = options.length === 0;
        feedback.textContent = options.length ? (changed ? "Статус уже изменился. Проверьте действие и подтвердите снова." : "")
          : "Для текущего статуса доступных действий нет.";
        if (options.length) picker.focus();
      };
      form.addEventListener("submit", async (submit) => {
        submit.preventDefault();
        if (send.disabled) return;
        const action = picker.value;
        const base = form.elements.reason.value, note = form.elements.note.value.trim();
        const text = base === "Иное" && note ? note : note ? base + " — " + note : base;
        send.disabled = picker.disabled = close.disabled = true;
        if (action === "shift_stop" || action === "shift_reopen") {
          const confirmed = action === "shift_stop"
            ? await confirmStop(status.name, () => ({plan: status.time, seconds: status.seconds == null ? null :
                status.seconds + (Date.now()-received)/1000}))
            : window.confirm("Возобновить смену сотрудника " + status.name + "?");
          if (!confirmed || !dialog.open) {
            send.disabled = picker.disabled = close.disabled = false;
            return;
          }
        }
        feedback.textContent = "Сохраняю статус…";
        const result = await request({ target, action, revision, id: "board-" + crypto.randomUUID(),
          reason: action === "set_end" ? form.elements.until.value : action === "absence_start" ? text : null }).catch(() => null);
        picker.disabled = close.disabled = false;
        if (result?.ok) {
          if (action === "set_end" || action === "clear_end") {
            notice(status.name + "\n" + (action === "set_end" ? "Работает до " + form.elements.until.value + " МСК." :
              "Ограничение снято.") + "\n" + deliveryLabel(result.delivery));
          }
          dialog.close();
          refresh();
        } else if (result?.error === "status_changed") {
          await load(true);
          refresh();
        } else {
          feedback.textContent = result?.error === "invalid_time" ? "Укажите время позже текущего, до конца сегодняшнего дня по Москве." : "Сохранение не подтверждено. Проверьте текущий статус перед повтором.";
          send.disabled = false;
        }
      });
      await load();
    });
  }
  window.OTP_STATUS_DELEGATE = { mount, button, confirmStop, notice };
})();
