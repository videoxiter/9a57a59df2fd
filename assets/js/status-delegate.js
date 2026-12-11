(function () {
  "use strict";
  const slots = { tech1: "техперерыв №1", lunch: "обед", tech2: "техперерыв №2" };
  const labels = {
    shift_start: "Начать смену", shift_stop: "Завершить смену",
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
        <label data-action-wrap hidden>Действие <select name="action"></select></label>
        <div data-reason hidden>
          <label>Причина <select name="reason">${reasonOptions.map((item) => `<option>${esc(item)}</option>`).join("")}</select></label>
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
      let revision = "";
      const syncReason = () => {
        reason.hidden = picker.value !== "absence_start";
        const ticket = !reason.hidden && form.elements.reason.value === "По заявке";
        reason.querySelector("[data-note-label]").textContent = ticket ? "Номер заявки" : "Пояснение";
        const note = form.elements.note;
        note.required = ticket;
        note.pattern = ticket ? "(?:[A-Za-z][A-Za-z0-9_]*-)?[0-9]+" : ".*";
        note.placeholder = ticket ? "Например, HELP-123456" : "";
      };
      form.elements.reason.addEventListener("change", syncReason);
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
        feedback.textContent = "Сохраняю статус…";
        const result = await request({ target, action, revision, id: "board-" + crypto.randomUUID(),
          reason: action === "absence_start" ? text : null }).catch(() => null);
        picker.disabled = close.disabled = false;
        if (result?.ok) {
          dialog.close();
          refresh();
        } else if (result?.error === "status_changed") {
          await load(true);
          refresh();
        } else {
          feedback.textContent = "Сохранение не подтверждено. Проверьте текущий статус перед повтором.";
          send.disabled = false;
        }
      });
      await load();
    });
  }
  window.OTP_STATUS_DELEGATE = { mount, button };
})();
