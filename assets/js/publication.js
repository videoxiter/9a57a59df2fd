/* Статус публикации читается из базы, включая этапы локального агента. */
(function () {
  "use strict";
  const escape = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const names = { publish_schedule: "Сайт и личные графики", publish_confluence_schedule: "Confluence: месяц и сводная", export_schedule_xlsx: "Файл XLSX" };
  const stages = { queued: "Ожидает агента", agent: "Агент принял задачу", load: "Чтение графика из базы", build: "Подготовка графика",
    pages: "Создание страниц", profiles: "Обновление данных сотрудников", git: "Отправка файлов сайта", deploy: "Проверка опубликованного сайта",
    confluence_template: "Чтение образца оформления", confluence_monthly: "Запись месячной страницы Confluence",
    confluence_summary: "Запись сводной страницы Confluence", done: "Готово" };
  function errorMessage(error) {
    const message = String(error?.message || "");
    if (/Failed to fetch|NetworkError|Load failed|fetch failed/i.test(message)) return "Нет связи с сервером. Проверьте соединение.";
    if (error instanceof SyntaxError) return "Сервер вернул неожиданный ответ. Проверьте доступность сервиса.";
    return message || "Ошибка без описания";
  }
  function safeLink(value) {
    try {
      const url = new URL(value, location.href);
      return url.protocol === "https:" && ["videoxiter.github.io", "confluence.centrofinans.ru"].includes(url.hostname) ? url.href : "";
    } catch (_) { return ""; }
  }
  function taskHtml(task, now = Date.now()) {
    const failed = !!task.done_at && task.ok !== true;
    const complete = !!task.done_at && task.ok === true;
    const stage = String(task.stage || (task.started_at ? "agent" : "queued"));
    const stageName = stages[stage.replace(/_error$/, "")] || stage.replace(/_error$/, "");
    const state = failed ? "Ошибка" : complete ? "Готово" : task.started_at ? "Выполняется" : "Ожидает агента";
    const percent = complete ? 100 : Math.max(0, Math.min(99, Number(task.progress) || 0));
    const stale = !task.done_at && (now - Date.parse(task.updated_at || task.started_at || task.requested_at)) > (task.started_at ? 120000 : 360000);
    const links = Object.entries(task.result || {}).map(([kind, value]) => {
      const url = safeLink(value);
      const label = { monthly: "Открыть месячный график", summary: "Открыть сводную страницу", site: "Открыть график на сайте", xlsx: "Скачать XLSX" }[kind] || "Открыть результат";
      return url ? `<a href="${escape(url)}" target="_blank" rel="noopener noreferrer">${label}</a>` : "";
    }).join("");
    return `<article class="sch-job${failed ? " is-error" : complete ? " is-complete" : ""}">
      <div class="sch-job-head"><b>${escape(names[task.kind] || task.kind)}</b><span>${state}${!failed && !complete ? ` · ${percent}%` : ""}</span></div>
      <progress max="100" value="${percent}" aria-label="${escape(names[task.kind] || task.kind)}: ${state}"></progress>
      <p>${failed ? "Проблема на этапе «" + escape(stageName) + "». " : complete ? "" : escape(stageName) + ". "}${escape(task.message || "")}</p>
      ${stale ? `<p class="sch-job-warning">${task.started_at ? "Давно нет обновлений от агента. Проверьте его соединение; результат ещё не подтверждён." : "Агент пока не принял задачу. Проверьте, что компьютер с агентом включён и задание синхронизации запускается."}</p>` : ""}
      <small>${escape(task.month || "")}${task.version ? ` · версия ${escape(task.version)}` : ""} · ${escape(new Date(task.requested_at).toLocaleString("ru-RU", { timeZone: "Europe/Moscow" }))}</small>
      ${links ? `<div class="sch-job-links">${links}</div>` : ""}</article>`;
  }
  function mount(host, api, getMonth) {
    if (!host) return null;
    let tasks = [], database = null, issue = "", network = "", active = "", pending = null;
    let lastHtml = "";
    const render = () => {
      const html = `<h4>Ход публикации · ${escape(getMonth())}</h4>
        <div class="sch-job sch-job-database"><b>База данных</b><p>${escape(database || "Для публикации нажмите «Опубликовать». Последние запуски показаны ниже.")}</p></div>
        ${issue ? `<p class="sch-job-warning" role="alert">${escape(issue)}</p>` : ""}
        ${network ? `<p class="sch-job-warning">${escape(network)}</p>` : ""}
        <div class="sch-job-list">${tasks.slice(0, 6).map(task => taskHtml(task)).join("")}</div>`;
      if (html !== lastHtml) { host.innerHTML = html; lastHtml = html; }
    };
    const refresh = async () => {
      if (document.hidden) return;
      const month = getMonth();
      if (active !== month) { tasks = []; database = null; issue = ""; active = month; render(); }
      if (pending) return pending;
      pending = (async () => {
        try {
          const [res, saved] = await Promise.all([api.scheduleTasks(month), api.scheduleGet(month)]);
          if (getMonth() !== month) return;
          if (!res?.ok) throw new Error(res?.error === "forbidden" ? "Нужен вход руководителя для чтения статусов." : "Не удалось прочитать очередь публикации.");
          tasks = res.list || [];
          if (saved?.ok && saved.schedule) {
            const row = saved.schedule;
            database = `${row.status === "published" ? "График опубликован в базе" : "Сохранён черновик"}${row.version ? ` · версия ${row.version}` : ""}.`;
          }
          network = "";
        } catch (error) { network = `${errorMessage(error)} Последний полученный статус сохранён; проверка повторится автоматически.`; }
        render();
      })().finally(() => { pending = null; });
      return pending;
    };
    const timer = setInterval(refresh, 5000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("beforeunload", () => clearInterval(timer), { once: true });
    render(); refresh();
    return { refresh, database: message => { database = message; issue = ""; render(); }, problem: message => { issue = message; render(); } };
  }
  window.OTP_PUBLICATION = { mount, taskHtml, safeLink, errorMessage };
})();
