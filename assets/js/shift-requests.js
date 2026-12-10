/* Предложения смен: второй сотрудник → руководитель → публикация. */
(function () {
  "use strict";
  if (window.OTP_SHIFT_REQUESTS) return;
  const A = window.OTP_AUTH;
  const B = window.OTP_BOOT || {};
  const personal = !!window.OTP_EMP;
  const section = window.OTP_SECTION;
  const prefix = B.prefix || "";
  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = prefix + "assets/css/shift-requests.css?v=20261203-visible";
  if (!document.getElementById("otp-shift-css")) document.head.appendChild(css);
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Moscow" }).format(new Date());
  const dateText = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || "") ? v.slice(8) + "." + v.slice(5, 7) + "." + v.slice(0, 4) : "—";
  const errors = {
    unauthorized: "Войдите в свою учётную запись заново.", forbidden: "Нет доступа к этому действию.",
    bad_kind: "Выберите обмен или передачу смены.", same_person: "Выберите другого сотрудника.",
    not_published: "Для выбранного месяца ещё нет опубликованного графика.",
    past_date: "Прошедшую смену изменить нельзя.", shift_started: "Смена уже начата; обмен недоступен.",
    not_working: "На выбранной дате нет смены для передачи.", not_weekend: "Без обмена можно отдать только выходную смену.",
    recipient_busy: "На этой дате сотрудник уже работает или отсутствует. Выберите другую дату.",
    unavailable: "Одна из дат недоступна: проверьте смены, отпуск и отгулы.", bad_date: "Проверьте выбранные даты.",
    stale_schedule: "График изменился. Загрузите его заново и создайте новое предложение.",
    draft_conflict: "В черновике уже изменены эти смены. Сначала согласуйте черновик с опубликованным графиком.",
    bad_status: "По этой заявке уже принято решение. Список обновлён.", stale: "Смены или роли изменились. Нужно новое предложение.",
  };
  const errText = (e) => errors[e] || "Не удалось выполнить действие. Проверьте соединение и актуальность графика.";
  Object.assign(errors, {
    auth: errors.unauthorized, same_employee: errors.same_person, not_work_shift: errors.not_working,
    gift_weekend_only: errors.not_weekend, recipient_unavailable: errors.recipient_busy,
    approved_dayoff: "На одной из дат уже согласован отгул. Выберите другую дату.",
    target_not_work_shift: "На выбранной дате у второго сотрудника нет рабочей смены.",
    inactive_employee: "Сотрудник недоступен для обмена.", already_decided: errors.bad_status,
    not_ready: "Заявка ещё не принята вторым сотрудником.", bad_request: "Проверьте участников, вид заявки и даты.",
    bad_month: "Выберите месяц с опубликованным графиком.", bad_note: "Сократите комментарий.",
    not_found: "Заявка не найдена или недоступна.", bad_schedule: "Не удалось применить изменение графика.",
  });
  window.OTP_SHIFT_REQUESTS = { dateText, errText };
  const host = personal ? document.getElementById("root") : document.getElementById("hr-sec");
  if (!host || (personal && !["graph", "start"].includes(section))) return;
  const box = document.createElement("section");
  box.className = personal ? "shift-requests" : "shift-requests wrap";
  box.id = "shift-requests";
  box.innerHTML = '<h2>Обмен и передача смен</h2><p class="sr-muted">Сначала отвечает второй сотрудник, затем решение принимает руководитель.</p>'
    + '<p class="sr-message" role="status" aria-live="polite"></p><div class="sr-form-host"></div><div class="sr-list"></div>';
  if (personal) {
    host.appendChild(box);
    if (section === "graph") {
      const entry = document.createElement("p");
      entry.className = "sr-entry";
      entry.innerHTML = '<a class="btn btn-primary" href="#shift-requests">Обменять смену</a>';
      host.insertBefore(entry, host.firstChild);
    }
  }
  else host.insertAdjacentElement("afterend", box);
  const message = (text, error = false) => {
    const node = box.querySelector(".sr-message");
    node.textContent = text;
    node.dataset.error = String(error);
  };
  if (!A?.shiftList) { message("Обновите страницу для загрузки заявок по сменам.", true); return; }
  let actor = null;
  let admin = false;
  let busy = false;
  let formReady = false;
  let loaded = false;
  let refreshPreview = null;
  let listSignature = "";
  let refreshGeneration = 0;
  const decisionDrafts = new Map();
  const cache = new Map();
  async function options(month) {
    if (!/^\d{4}-\d{2}$/.test(month)) return null;
    if (cache.has(month)) return cache.get(month);
    const response = await A.shiftOptions(month, B.slug);
    if (!response?.ok) throw new Error(response?.error || "offline");
    cache.set(month, response);
    return response;
  }
  function publication(row) {
    if (row.status !== "approved") return "";
    const tasks = row.publication_tasks || [];
    if (!tasks.length) return "График изменён; публикация ожидает выполнения.";
    return tasks.map((task) => {
      const name = task.kind === "publish_confluence_schedule" ? "Confluence" : "Сайт";
      const state = task.done_at ? (task.ok ? "готово" : "ошибка: " + (task.message || "нужна повторная публикация")) : "в очереди или выполняется";
      return name + ": " + state;
    }).join(" · ");
  }
  function status(row) {
    if (row.status === "recipient_pending") return row.recipient_slug === actor ? "Ожидает вашего ответа" : "Ожидает ответа сотрудника";
    if (row.status === "manager_pending") return admin ? "Ожидает вашего решения" : "Ожидает решения руководителя";
    return ({ approved: "Согласовано", rejected: "Отказано", cancelled: "Отменено", stale: "График изменился — нужно новое предложение" })[row.status] || row.status;
  }
  function recipientAnswer(row) {
    const laterDecision = row.recipient_answered_at && row.decided_at && row.recipient_answered_at !== row.decided_at;
    const declined = row.status === "rejected" && row.decided_by === row.recipient_slug && !laterDecision;
    const accepted = ["manager_pending", "approved", "stale"].includes(row.status)
      || (row.status === "rejected" && row.recipient_answered_at && ((row.decided_by && row.decided_by !== row.recipient_slug) || laterDecision));
    const answer = declined ? "отказался" : accepted ? "согласен" : row.recipient_answered_at ? "ответ получен" : "ещё не ответил";
    const at = row.recipient_answered_at && new Date(row.recipient_answered_at);
    const time = at && !Number.isNaN(at.getTime()) ? new Intl.DateTimeFormat("ru-RU", {
      timeZone: "Europe/Moscow", dateStyle: "short", timeStyle: "short",
    }).format(at) + " МСК" : "";
    return `<p class="sr-recipient-answer"><b>Ответ второго сотрудника:</b> ${esc(row.recipient_name || "Сотрудник")} — <strong>${answer}</strong>${time ? " · " + esc(time) : ""}</p>`;
  }
  function render(rows) {
    if (admin) rows = rows.filter((row) => row.status !== "recipient_pending" || row.recipient_slug === actor || row.author_slug === actor);
    const signature = JSON.stringify([actor, admin, rows]);
    if (signature === listSignature) return;
    listSignature = signature;
    const list = box.querySelector(".sr-list");
    const focusedCard = document.activeElement?.closest(".sr-card");
    const focusedId = focusedCard?.dataset.id;
    if (personal && section === "start") {
      const incoming = rows.filter((r) => r.recipient_slug === actor && r.status === "recipient_pending");
      list.innerHTML = '<p>' + (incoming.length ? "У вас входящих предложений: " + incoming.length + ". " : "Обменять или передать смену можно в личном графике. ")
        + '<a href="../graph/#shift-requests">Открыть заявки по сменам</a></p>';
      return;
    }
    list.innerHTML = rows.length ? rows.map((row) => {
      const recipientAction = row.status === "recipient_pending" && row.recipient_slug === actor;
      const managerAction = row.status === "manager_pending" && admin;
      const canAct = recipientAction || managerAction;
      return `<article class="sr-card" data-id="${esc(row.id)}">
        <h3>${row.kind === "gift" ? "Передача выходной смены" : "Обмен сменами"}</h3>
        <p>${esc(row.author_name)} → ${esc(row.recipient_name)}</p>
        <p>${dateText(row.own_date)}${row.own_shift ? " · " + esc(row.own_shift) : ""}${row.kind === "swap" ? " ↔ " + dateText(row.target_date) + (row.target_shift ? " · " + esc(row.target_shift) : "") : ""}</p>
        ${recipientAnswer(row)}
        <p class="sr-status" data-state="${esc(row.status)}">${esc(status(row))}</p>
        ${row.note ? `<p>Комментарий: ${esc(row.note)}</p>` : ""}
        ${row.decision_reason || row.reason ? `<p>Причина решения: ${esc(row.decision_reason || row.reason)}</p>` : ""}
        ${row.status === "approved" ? `<p class="sr-muted">${esc(publication(row))}</p>` : ""}
        ${canAct ? `<label>Комментарий к решению<textarea maxlength="1000" rows="2" aria-label="Комментарий к решению по заявке"></textarea></label>
          <div class="sr-actions"><button class="btn btn-primary" type="button" data-action="${managerAction ? "approve" : "accept"}">${managerAction ? "Согласовать" : "Согласен"}</button>
          <button class="btn btn-ghost" type="button" data-action="${managerAction ? "reject" : "decline"}">${managerAction ? "Отказать" : "Отказ"}</button></div>` : ""}
      </article>`;
    }).join("") : '<p class="sr-muted">Заявок пока нет.</p>';
    list.querySelectorAll(".sr-card textarea").forEach((input) => {
      const id = input.closest(".sr-card").dataset.id;
      input.value = decisionDrafts.get(id) || "";
      if (id === focusedId) input.focus({ preventScroll: true });
    });
  }
  box.addEventListener("input", (event) => {
    const card = event.target.closest(".sr-card");
    if (card && event.target.tagName === "TEXTAREA") decisionDrafts.set(card.dataset.id, event.target.value);
  });
  async function refresh() {
    if (busy || document.visibilityState === "hidden") return;
    const generation = ++refreshGeneration;
    try {
      const response = await A.shiftList(B.slug);
      if (generation !== refreshGeneration) return;
      if (!response?.ok) throw new Error(response?.error || "offline");
      actor = response.actor;
      admin = !!response.admin;
      render(response.list || []);
      if (!formReady && personal && section === "graph") mountForm();
      if (!loaded) message("");
      loaded = true;
    } catch (error) { message("Не удалось обновить заявки. Последний загруженный список сохранён.", true); }
  }
  function mountForm() {
    formReady = true;
    const target = box.querySelector(".sr-form-host");
    target.innerHTML = `${admin ? '<p class="sr-muted">Просмотр руководителя: видны форма и заявки. Предложение отправляет сам сотрудник из своего аккаунта.</p>' : ''}<form class="sr-form">
      <label>Действие<select name="kind"><option value="swap">Поменяться сменами</option><option value="gift">Отдать выходную смену</option></select></label>
      <label>${admin ? "Дата смены сотрудника" : "Дата вашей смены"}<input name="date" type="date" min="${today}" value="${today}" required></label>
      <label>Другой сотрудник<select name="recipient" required><option value="">Загрузка сотрудников…</option></select></label>
      <label class="sr-target-label">Дата смены другого сотрудника<input name="targetDate" type="date" min="${today}" value="${today}" required></label>
      <div class="sr-preview sr-wide" role="status" aria-live="polite">Выберите даты.</div>
      <label class="sr-wide">Комментарий<textarea name="note" rows="2" maxlength="1000"></textarea></label>
      <div class="sr-actions sr-wide"><button class="btn btn-primary" type="submit" disabled>Предложить сотруднику</button></div>
    </form>`;
    const form = target.querySelector("form");
    const field = (name) => form.elements.namedItem(name);
    const previewBox = form.querySelector(".sr-preview");
    const submit = form.querySelector('[type="submit"]');
    let revision = 0;
    let previewSnapshot = null;
    async function preview() {
      const current = ++revision;
      const owner = admin ? window.OTP_EMP.employee.id : actor;
      previewSnapshot = null;
      const gift = field("kind").value === "gift";
      form.querySelector(".sr-target-label").hidden = gift;
      field("targetDate").required = !gift;
      submit.disabled = true;
      try {
        const date = field("date").value;
        const targetDate = gift ? date : field("targetDate").value;
        const [own, other] = await Promise.all([options(date.slice(0, 7)), options(targetDate.slice(0, 7))]);
        if (current !== revision) return;
        if (!own || !other) { previewBox.textContent = "Выберите обе даты."; return; }
        const selected = field("recipient").value;
        const people = (own.employees || []).filter((p) => p.slug !== owner);
        field("recipient").innerHTML = people.map((p) => `<option value="${esc(p.slug)}">${esc(p.name)}</option>`).join("");
        if (people.some((p) => p.slug === selected)) field("recipient").value = selected;
        const me = own.employees?.find((p) => p.slug === owner);
        const person = other.employees?.find((p) => p.slug === field("recipient").value);
        const shift = me?.days?.[String(Number(date.slice(8)))];
        const otherShift = person?.days?.[String(Number(targetDate.slice(8)))];
        const recipientOnOwn = own.employees?.find((p) => p.slug === field("recipient").value);
        const selfOnTarget = other.employees?.find((p) => p.slug === owner);
        const ownDay = String(Number(date.slice(8)));
        const targetDay = String(Number(targetDate.slice(8)));
        const lines = (person, day) => [...(person?.lines?.[day] || [])];
        previewSnapshot = { own_shift: shift || null, other_at_own: recipientOnOwn?.days?.[ownDay] ?? null,
          target_shift: gift ? null : otherShift || null, self_at_target: gift ? null : selfOnTarget?.days?.[targetDay] ?? null,
          own_lines: lines(me, ownDay), other_own_lines: lines(recipientOnOwn, ownDay),
          target_lines: gift ? [] : lines(person, targetDay), self_target_lines: gift ? [] : lines(selfOnTarget, targetDay) };
        const label = (sym, data, iso) => {
          const special = iso === "2027-01-07" ? { "1!": "05:00–11:00", "2!": "10:00–16:00" }[sym]
            : iso.endsWith("-12-31") ? { I: "05:00–10:00", II: "08:00–13:00", III: "10:00–15:00" }[sym] : null;
          return sym ? sym + " · " + (special || data.legend?.[sym]?.time || data.legend?.[sym]?.title || "по графику") : "нет смены";
        };
        previewBox.textContent = (admin ? "Смена сотрудника " : "Ваша смена ") + dateText(date) + ": " + label(shift, own, date) + ". "
          + (person?.name || "Другой сотрудник") + " " + dateText(targetDate) + ": " + label(otherShift, other, targetDate) + ". "
          + (previewSnapshot.own_lines.length ? "Ваши роли: " + previewSnapshot.own_lines.join(", ") + ". " : "")
          + (!gift && previewSnapshot.target_lines.length ? "Роли второй смены: " + previewSnapshot.target_lines.join(", ") + ". " : "")
          + (gift ? "Вы отдаёте смену без встречного обмена." : "Смены и назначенные на них роли будут переданы друг другу после согласования.");
        submit.disabled = admin || !shift || !person || (!gift && !otherShift);
      } catch (error) { if (current === revision) previewBox.textContent = errText(error.message); }
    }
    form.addEventListener("change", preview);
    refreshPreview = preview;
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (admin || busy || submit.disabled) return;
      const displayed = JSON.stringify(previewSnapshot);
      busy = true;
      refreshGeneration++;
      submit.disabled = true;
      form.querySelectorAll("input,select,textarea").forEach((input) => { input.disabled = true; });
      try {
        cache.clear();
        await preview();
        if (!previewSnapshot || JSON.stringify(previewSnapshot) !== displayed) {
          message("Смены или роли обновились. Проверьте предложение и нажмите отправку ещё раз.", true);
          return;
        }
        const response = await A.shiftCreate(B.slug, { kind: field("kind").value, date: field("date").value,
          recipient: field("recipient").value, targetDate: field("kind").value === "swap" ? field("targetDate").value : null,
          note: field("note").value, expected: previewSnapshot });
        if (!response?.ok) throw new Error(response?.error || "offline");
        message("Предложение отправлено сотруднику. После его согласия заявка поступит руководителю.");
        cache.clear();
      } catch (error) { message(errText(error.message), true); }
      finally { busy = false; form.querySelectorAll("input,select,textarea").forEach((input) => { input.disabled = false; }); await refresh(); await preview(); }
    });
    preview();
  }
  box.addEventListener("click", async (event) => {
    const button = event.target.closest("button[data-action]");
    if (!button || busy) return;
    const card = button.closest(".sr-card");
    const action = button.dataset.action;
    const reason = card.querySelector("textarea").value;
    busy = true;
    refreshGeneration++;
    card.querySelectorAll("button").forEach((b) => { b.disabled = true; });
    try {
      const response = ["approve", "reject"].includes(action)
        ? await A.shiftDecide(card.dataset.id, action === "approve", reason)
        : await A.shiftRespond(B.slug, card.dataset.id, action === "accept", reason);
      if (!response?.ok) throw new Error(response?.error || "offline");
      message(action === "approve" ? "Согласовано. График обновлён, публикация сайта и Confluence поставлена в очередь." : "Решение сохранено.");
      cache.clear();
      await window.OTP_LIVE_SCHEDULE?.refresh(true);
    } catch (error) { message(errText(error.message), true); }
    finally { busy = false; card.querySelectorAll("button").forEach((b) => { b.disabled = false; }); await refresh(); }
  });
  refresh();
  setInterval(refresh, 20000);
  window.addEventListener("focus", refresh);
  window.addEventListener("otp:schedule", () => { cache.clear(); if (!busy) refreshPreview?.(); });
  document.addEventListener("visibilitychange", refresh);
})();
