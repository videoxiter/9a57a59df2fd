/* Системные напоминания открытой стартовой страницы. Все даты — МСК. */
(function (root) {
  "use strict";
  const slots = { tech1: [15, "Техперерыв 1"], tech2: [15, "Техперерыв 2"], lunch: [60, "Обед"] };
  function isSmartphone(nav) {
    const ua = String(nav.userAgent || "");
    if (/iPhone|iPod|Windows Phone|BlackBerry|BB10|webOS/i.test(ua)) return true;
    if (/iPad|Tablet|Macintosh/i.test(ua)) return false;
    return nav.userAgentData?.mobile === true || /\bMobi(?:le)?\b/i.test(ua);
  }
  const moscowDay = (now) => new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Moscow", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date(now));

  function candidates(data, now = Date.now()) {
    const list = [];
    if (data.pollNotice) list.push(data.pollNotice);
    if (!data.ready || data.day !== moscowDay(now)) return list;
    const state = data.state;
    if (state.stopped) return list;
    if (data.work && !state.started) list.push({ key: `${data.day}:start`,
      title: "Начать смену", body: "Отметьте начало смены в приложении или на стартовой странице." });
    const active = state.active;
    if (active && active.type === "break_start" && slots[active.slot]) {
      const [limit, label] = slots[active.slot];
      const elapsed = now - active.at;
      if (elapsed >= limit * 60000) list.push({
        key: `${data.day}:end:${active.slot}:${active.at}`,
        repeat: Math.floor((elapsed - limit * 60000) / 60000),
        title: "Время перерыва закончилось",
        body: `${label}: лимит ${limit} мин достигнут. Завершите перерыв — вернитесь к работе.`,
      });
    }
    if (!data.work || !state.started || active || data.onLeave) return list;
    const shift = data.shift || {};
    const planned = [["tech1", (shift.breaks || [])[0]], ["tech2", (shift.breaks || [])[1]], ["lunch", shift.lunch]];
    for (const [slot, interval] of planned) {
      const match = /^(\d{2}:\d{2})\s*[–—-]\s*(\d{2}:\d{2})$/.exec(String(interval || ""));
      if (!match || state.used.has(slot)) continue;
      const from = Date.parse(`${data.day}T${match[1]}:00+03:00`);
      const to = Date.parse(`${data.day}T${match[2]}:00+03:00`);
      if (now >= from && now < to) list.push({ key: `${data.day}:planned:${slot}:${interval}`,
        title: "Время перерыва — напоминание", body: `${slots[slot][1]} по графику: ${interval} (МСК).` });
    }
    return list;
  }

  function mount({ host, slug, read, getPoll, pollUrl }) {
    if (!host) return;
    const supported = "Notification" in root && root.isSecureContext;
    const nav = root.navigator;
    const ua = String(nav.userAgent || "");
    const mac = /Macintosh|Mac OS X/i.test(ua) && !/iPhone|iPad|iPod|Android/i.test(ua)
      && !(nav.platform === "MacIntel" && nav.maxTouchPoints > 1);
    const windows = /Windows NT/i.test(ua) && !isSmartphone(nav);
    const system = mac ? "macOS" : windows ? "Windows" : "настройках системы";
    const browserSettings = mac
      ? 'В Safari: «Safari» → «Настройки» → «Веб-сайты» → «Уведомления» → сайт ОТП → «Разрешить». В Chrome и Edge: значок настроек слева от адреса → разрешения сайта → уведомления → «Разрешить».'
      : 'Если уже запрещены: значок настроек слева от адреса → «Разрешения для сайта» → «Уведомления» → «Разрешить».';
    const systemSettings = mac
      ? 'macOS: меню Apple → «Системные настройки» → «Уведомления». Выберите браузер или сайт ОТП и включите допуск уведомлений и баннеры. В Пункте управления проверьте, что «Фокусирование» / «Не беспокоить» выключено.'
      : windows
        ? 'Windows: «Пуск» → «Параметры» → «Система» → «Уведомления» (в Windows 10 — «Уведомления и действия»). Включите уведомления и баннеры для своего браузера. Выключите «Не беспокоить» / «Фокусировка внимания».'
        : 'Откройте настройки уведомлений устройства и разрешите показ для браузера. Выключите режим «Не беспокоить».';
    host.innerHTML = `<strong>ОБЯЗАТЕЛЬНО: включите уведомления ОТП в браузере и ${system}</strong>
      <p data-notice-status role="status" aria-live="polite"></p>
      <div class="st-notice-buttons"><button type="button" class="btn btn-primary" data-notice-enable>Разрешить уведомления</button>
      <button type="button" class="btn btn-ghost" data-notice-test>Проверить уведомление</button></div>
      <p><b>1.</b> Нажмите «Разрешить уведомления» и выберите «Разрешить» в запросе браузера.
      ${browserSettings}</p>
      <p><b>2.</b> ${systemSettings}</p>
      <p><b>3.</b> Нажмите «Проверить уведомление» и убедитесь, что появился баннер уведомления.</p>
      <p>Уведомления: открытие опроса по графику, начало смены и напоминания о перерывах.
      <b>Оставляйте стартовую страницу открытой.</b> Сон ПК и приостановка вкладки могут задержать уведомление.
      При закрытом браузере используйте запущенное приложение ОТП.</p>`;
    const status = host.querySelector("[data-notice-status]");
    const enable = host.querySelector("[data-notice-enable]");
    const test = host.querySelector("[data-notice-test]");
    let lastPermission;
    const memory = new Map();
    const activeNotes = new Map();
    let running = false;
    let pollNotice = null;
    let checkingPoll = false;
    const readState = () => ({ ...read(), pollNotice });
    const checkPoll = async () => {
      if (!getPoll || checkingPoll) return;
      checkingPoll = true;
      try {
        const res = await getPoll();
        if (!res?.ok) return;
        const poll = res.poll;
        const answered = Object.keys(res.answers || {}).length > 0;
        const [year, month] = (poll?.month || "").split("-").map(Number);
        if (!poll || answered || !year || !month || (poll.due_at && Date.parse(poll.due_at) <= Date.now())) {
          pollNotice = null;
          return;
        }
        const label = new Intl.DateTimeFormat("ru-RU", { month: "long", year: "numeric" }).format(new Date(year, month - 1));
        pollNotice = { key: `poll:${poll.id}:${poll.params?.notice_revision || "open"}`,
          title: "ОТП: открыт опрос по графику", body: `Заполните пожелания на ${label}.`, url: pollUrl };
      } finally { checkingPoll = false; }
    };
    const permission = () => supported ? root.Notification.permission : "unsupported";
    const renderPermission = () => {
      const value = permission();
      if (lastPermission === value) return;
      lastPermission = value;
      host.classList.toggle("is-allowed", value === "granted");
      enable.hidden = value === "granted" || value === "unsupported";
      test.disabled = value !== "granted";
      status.textContent = {
        granted: "Браузер разрешает уведомления. Проверьте показ баннера кнопкой ниже.",
        denied: "Уведомления ЗАБЛОКИРОВАНЫ. Разрешите их в настройках сайта — шаг 1 ниже.",
        default: "Уведомления НЕ РАЗРЕШЕНЫ. Нажмите кнопку ниже и разрешите показ.",
        unsupported: "Этот браузер не поддерживает уведомления здесь. Откройте сайт по HTTPS в Edge или Chrome либо используйте приложение ОТП.",
      }[value];
    };
    const show = (item) => {
      if (item.key) activeNotes.get(item.key)?.close();
      const note = new root.Notification(item.title, { body: item.body, tag: "otp-" + (item.key || "test"),
        requireInteraction: true, renotify: item.repeat !== undefined });
      if (item.key) {
        activeNotes.set(item.key, note);
      }
      note.onclick = () => {
        root.focus();
        if (item.url) root.location.assign(item.url);
        else host.scrollIntoView({ block: "center" });
        note.close();
      };
      note.onerror = () => { status.textContent = "Браузер не смог показать уведомление. Проверьте настройки системы по шагу 2."; };
      return note;
    };
    const tick = async () => {
      renderPermission();
      const current = readState();
      if (current.ready || pollNotice) {
        const valid = new Set(candidates(current).map((item) => item.key));
        for (const [key, note] of activeNotes) {
          if (!valid.has(key)) { note.close(); activeNotes.delete(key); }
        }
      }
      if (permission() !== "granted" || running) return;
      running = true;
      try {
        for (const item of candidates(readState())) {
          const key = "otp-notice:" + slug + ":" + item.key;
          const stamp = String(item.repeat ?? "once");
          const deliver = () => {
            // Перечитать состояние после ожидания блокировки другой вкладки.
            if (!candidates(readState()).some((current) => current.key === item.key && current.repeat === item.repeat)) return;
            let saved = memory.get(key);
            try { saved = root.localStorage.getItem(key) ?? saved; } catch (_) { /* закрыто политикой браузера */ }
            if (saved === stamp) return;
            show(item);
            memory.set(key, stamp);
            try { root.localStorage.setItem(key, stamp); } catch (_) { /* дедупликация в памяти */ }
          };
          if (root.navigator.locks) await root.navigator.locks.request(key, deliver);
          else deliver();
        }
      } catch (_) {
        status.textContent = "Не удалось показать уведомление. Проверьте разрешения браузера и системы.";
      } finally { running = false; }
    };
    enable.addEventListener("click", async () => {
      if (!supported) return;
      try {
        await root.Notification.requestPermission();
        lastPermission = null;
        renderPermission();
        await tick();
      } catch (_) { status.textContent = "Запрос не выполнен. Разрешите уведомления в настройках сайта."; }
    });
    test.addEventListener("click", () => {
      try { show({ title: "ОТП: проверка уведомлений", body: "Если видно это уведомление — уведомления работают." }); }
      catch (_) { status.textContent = "Пробное уведомление не отправлено. Проверьте настройки браузера и системы."; }
    });
    const timer = root.setInterval(tick, 1000);
    root.addEventListener("focus", tick);
    root.document.addEventListener("visibilitychange", tick);
    const pollTimer = getPoll ? root.setInterval(() => { checkPoll().catch(() => {}); }, 60000) : null;
    root.addEventListener("beforeunload", () => {
      root.clearInterval(timer);
      if (pollTimer !== null) root.clearInterval(pollTimer);
    }, { once: true });
    checkPoll().catch(() => {});
    tick();
  }
  // Старый загрузчик использует прежнее имя проверки доступности действий.
  const api = { candidates, moscowDay, mount, isSmartphone, windowsDesktop: (nav) => !isSmartphone(nav) };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.OTP_SHIFT_REMINDERS = api;
})(typeof window !== "undefined" ? window : globalThis);
