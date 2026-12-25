/* Личная страница сотрудника: данные не лежат в HTML.
   Сначала вход, затем загрузка payload из базы (RPC otp_profile_get) и только
   потом запуск profile.js. Так curl по адресу страницы видит лишь форму входа. */
(function () {
  "use strict";
  var B = window.OTP_BOOT || {};
  var A = window.OTP_AUTH;
  var root = document.getElementById("root");
  var PREFIX = B.prefix || "";
  var V = B.v || "";

  // Записываем только этап и причину. Не сохраняем введённые данные или ответы RPC.
  function diagnostic(stage, reason) {
    try {
      localStorage.setItem("otp_auth_issue", JSON.stringify({stage, reason, at: Date.now()}));
    } catch (_) {}
  }

  function showGate(message) {
    if (document.querySelector(".auth-gate")) return;
    const ov = document.createElement("div");
    ov.className = "auth-gate";
    ov.innerHTML = '<div class="auth-box"><h3>Вход</h3>'
      + '<p id="bp-info"></p>'
      + '<div class="auth-pass"><input id="bp-pass" type="password" placeholder="Пароль" aria-label="Пароль" autocomplete="current-password">'
      + '<button class="auth-eye" id="bp-eye" type="button" aria-label="Показать пароль"><i class="ph-bold ph-eye"></i></button></div>'
      + '<label style="display:flex;align-items:center;gap:8px;margin:12px 0"><input type="checkbox" style="width:auto;margin:0" id="bp-admin">Войти как руководитель</label>'
      + '<button class="btn btn-primary" id="bp-go" type="button">Войти</button>'
      + '<span role="alert" class="auth-err" id="bp-err"></span></div>';
    document.body.appendChild(ov);
    ov.querySelector("#bp-info").textContent = message || "Введите пароль для доступа к личной странице.";
    const err = ov.querySelector("#bp-err");
    const submit = ov.querySelector("#bp-go");
    const inp = ov.querySelector("#bp-pass");
    const admin = ov.querySelector("#bp-admin");
    const eye = ov.querySelector("#bp-eye");
    eye.addEventListener("click", () => {
      const show = inp.type === "password";
      inp.type = show ? "text" : "password";
      eye.setAttribute("aria-label", show ? "Скрыть пароль" : "Показать пароль");
      eye.firstElementChild.className = show ? "ph-bold ph-eye-slash" : "ph-bold ph-eye";
    });
    const go = async () => {
      if (submit.disabled) return;
      if (!inp.value) { err.textContent = "Введите пароль."; return; }
      const account = admin.checked ? "admin" : B.slug;
      submit.disabled = inp.disabled = admin.disabled = true;
      submit.textContent = "Выполняется вход…";
      err.textContent = "";
      try {
        const res = await A.login(account, inp.value);
        if (res?.ok && res.token && A.token(account) === res.token) {
          location.reload();
          return;
        }
        if (res?.error === "bad_password") err.textContent = "Неверный пароль. Проверьте раскладку и режим входа.";
        else if (res?.error === "too_many_attempts") err.textContent = "Слишком много попыток. Попробуйте позже.";
        else if (res?.ok && res.token) err.textContent = "Браузер не сохранил вход. Разрешите хранение данных сайта.";
        else err.textContent = "Вход не подтверждён сервером. Повторите попытку позже.";
        diagnostic("login", res?.ok ? "storage" : "denied");
      } catch (error) {
        const reason = error.name === "TimeoutError" ? "timeout" : error.name === "SyntaxError" ? "response"
          : /^HTTP /.test(error.message) ? "server" : "network";
        diagnostic("login", reason);
        err.textContent = {
          timeout: "Сервер не ответил вовремя. Повторите вход позже.",
          response: "Не удалось прочитать ответ сервера. Обновите страницу.",
          server: "Ошибка сервера входа. Повторите попытку позже.",
          network: "Связь прервалась. Проверьте подключение и обновите страницу."
        }[reason];
      }
      submit.disabled = inp.disabled = admin.disabled = false;
      submit.textContent = "Войти";
      inp.focus();
    };
    submit.addEventListener("click", go);
    inp.addEventListener("keydown", ev => { if (ev.key === "Enter" && !ev.repeat) go(); });
    inp.focus();
  }

  function fail(text, allowRetry) {
    if (!root) return;
    root.innerHTML = '<p class="muted" style="padding:60px 0">' + text + '</p>';
    if (!allowRetry) return;
    var b = document.createElement("button");
    b.className = "btn btn-primary";
    b.textContent = "Повторить";
    b.addEventListener("click", function () { location.reload(); });
    root.appendChild(b);
  }

  function loadProfileJs() {
    if (document.body.dataset.section === "start") {
      var delegate = document.createElement("script");
      delegate.src = PREFIX + "assets/js/status-delegate.js?v=20261223-411";
      delegate.onload = delegate.onerror = loadShiftReminders;
      document.body.appendChild(delegate);
    } else loadShiftReminders();
  }
  function loadShiftReminders() {
    var reminders = document.createElement("script");
    reminders.src = PREFIX + "assets/js/shift-reminders.js?v=20261221-absence";
    reminders.onload = function () {
      var details = document.createElement("script");
      details.src = PREFIX + "assets/js/shift-details.js?v=20261221-roles";
      details.onload = loadProfileWithReminders;
      details.onerror = function () { fail("Не удалось загрузить сведения о сменах.", true); };
      document.body.appendChild(details);
    };
    reminders.onerror = function () { fail("Не удалось загрузить напоминания.", true); };
    document.body.appendChild(reminders);
  }

  function loadProfileWithReminders() {
    var s = document.createElement("script");
    s.src = PREFIX + "assets/js/calendar.js?v=20261216-north-visible";
    s.onload = async function () {
      if (["awards","lvl","bonus","rules"].includes(window.OTP_SECTION)) {
        try {
          const response = await fetch(PREFIX + "assets/data/annual-awards.json?v=20261225", { signal: AbortSignal.timeout(5000) });
          if (!response.ok) throw new Error("HTTP " + response.status);
          const annual = await response.json();
          window.OTP_EMP.awardsCatalog = [...(window.OTP_EMP.awardsCatalog || []).filter(a => !annual.some(b => b.id === a.id)), ...annual];
        } catch (error) {
          console.warn("Ежегодное Признание не загрузилось", error);
          window.OTP_EMP.annualUnavailable = true;
        }
      }
      var profile = document.createElement("script");
      profile.src = PREFIX + "assets/js/profile.js?v=20261225-annual";
      profile.onload = function () {
        if (["lvl","awards","bonus"].includes(window.OTP_SECTION) || (window.OTP_SECTION==="hours" && window.OTP_EMP.employee.id==="frolov")) {
          script("perks", "20261224-1").catch(() => {
            var tip = document.createElement("p");
            tip.textContent = "Привилегии не загрузились. Обновите страницу.";
            root.before(tip);
          });
        }
        var shifts = document.createElement("script");
        shifts.src = PREFIX + "assets/js/shift-requests.js?v=20261221-roles";
        document.body.appendChild(shifts);
      };
      document.body.appendChild(profile);
    };
    s.onerror = function () { fail("Не удалось загрузить календарь.", true); };
    document.body.appendChild(s);
  }

  function script(file, version, attempt = 1) {
    return new Promise((resolve, reject) => {
      const el = document.createElement("script");
      const timer = setTimeout(() => {
        // Удаление тега не гарантирует отмену исполнения. Не запускать вторую копию.
        el.onload = el.onerror = null;
        reject(new Error(file));
      }, 9000);
      el.onload = () => { clearTimeout(timer); resolve(); };
      el.onerror = () => {
        clearTimeout(timer);
        el.remove();
        if (attempt < 3) setTimeout(() => resolve(script(file, version, attempt + 1)), 350 * attempt);
        else reject(new Error(file));
      };
      el.src = PREFIX + "assets/js/" + file + ".js?v=" + version + (attempt > 1 ? "&retry=" + Date.now() : "");
      document.body.appendChild(el);
    });
  }

  // Храним только текст собственных смен. Ключ доступен при том же входе.
  async function localShifts(slug, month, schedule) {
    try {
      const token = A.token(slug);
      if (!token || !window.crypto?.subtle) return;
      const name = "otp_shifts_55_" + slug + "_" + month;
      const encode = s => new TextEncoder().encode(s);
      const key = await crypto.subtle.importKey("raw", await crypto.subtle.digest("SHA-256",
        encode(name + "|" + token)), "AES-GCM", false, ["encrypt","decrypt"]);
      if (A.token(slug) !== token) return;
      if (!schedule) {
        const saved = localStorage.getItem(name);
        if (!saved) return;
        const bytes = Uint8Array.from(atob(saved), c => c.charCodeAt(0));
        const plain = await crypto.subtle.decrypt({name:"AES-GCM",iv:bytes.slice(0,12)}, key, bytes.slice(12));
        const item = JSON.parse(new TextDecoder().decode(plain));
        if (Date.now() - item.at > 7 * 86400000) localStorage.removeItem(name);
        else if (A.token(slug) === token) return item;
        return;
      }
      const days = schedule.months[month]?.shifts?.[schedule.fio];
      if (!days) { localStorage.removeItem(name); return; }
      const lines = Object.entries(days).map(([num, sh]) =>
        [num.padStart(2,"0") + "." + month.slice(5), sh?.title || sh?.sym, sh?.time,
          sh?.role_codes?.join?.(" + ")].filter(Boolean).join(" · "));
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const body = await crypto.subtle.encrypt({name:"AES-GCM",iv}, key,
        encode(JSON.stringify({at:Date.now(),lines})));
      if (A.token(slug) === token) localStorage.setItem(name, btoa(String.fromCharCode(...iv, ...new Uint8Array(body))));
    } catch (_) { /* Запрет хранилища не мешает загрузке календаря. */ }
  }

  function graphMonth() {
    const current = new Intl.DateTimeFormat("sv-SE", { timeZone:"Europe/Moscow" }).format(new Date()).slice(0,7);
    const requested = new URLSearchParams(location.search).get("month");
    const date = new Date(current + "-01T00:00:00Z");
    return [-1,0,1].map(offset => new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+offset,1))
      .toISOString().slice(0,7)).includes(requested) ? requested : current;
  }

  async function showSaved(slug, month, node) {
    const saved = await localShifts(slug, month);
    if (!saved || !node?.isConnected) return;
    const div = document.createElement("div");
    div.style.cssText = "white-space:pre-line;padding:16px;line-height:1.75";
    div.textContent = "Только просмотр · " + month + " · сохранено " +
      new Date(saved.at).toLocaleString("ru-RU") + ". Возможны изменения.\n" + saved.lines.join("\n");
    node.append(div);
  }

  function graphController(slug, first, month) {
    let scope = "me", keys = [month], rev = first.revision, request = 0;
    let checked = Date.now(), after = 0, failures = 0, loading = false;
    const session = () => A.token(slug) || A.token("admin");
    const initialSession = session();
    const schedule = first.payload.schedule;
    localShifts(slug, month, schedule);
    function status(text, retry) {
      let el = document.getElementById("gs-connection");
      if (!el) {
        el = document.createElement("div");
        el.id = "gs-connection";
        el.setAttribute("role","status");
        document.getElementById("gs-panel")?.before(el);
      }
      el.textContent = text;
      if (retry) {
        const button = document.createElement("button");
        button.className = "gs-btn";
        button.textContent = "Повторить";
        button.onclick = () => refresh(true);
        el.append(" ",button);
      }
    }
    async function refresh(force = false, next = scope, months = keys) {
      const change = next !== scope || months.join() !== keys.join();
      if (!force && (loading || document.hidden || Date.now() < after)) return false;
      const id = ++request;
      if (change) {
        after = failures = 0;
        scope = next; keys = months; rev = null; checked = 0;
        document.getElementById("gs-panel").textContent = "";
        document.getElementById("gs-north-summary").hidden = true;
        document.getElementById("gs-workplaces").hidden = true;
      }
      if (!checked) status("Загружаем график…");
      loading = true;
      try {
        const response = await A.scheduleView(slug,scope,keys,rev);
        if (id !== request) return false;
        if (session() !== initialSession) { root.replaceChildren(); location.reload(); return false; }
        if (!response?.ok && ["auth","forbidden"].includes(response?.error)) {
          root.replaceChildren();
          location.reload();
          return false;
        }
        if (!response?.ok || !(response.unchanged && rev || response.payload?.schedule?.months)) throw Error("response");
        failures = after = 0;
        checked = Date.now();
        status("");
        if (!response.unchanged) {
          rev = response.revision;
          for (const k of Object.keys(schedule)) delete schedule[k];
          Object.assign(schedule,response.payload.schedule);
          for (const m of keys) localShifts(slug,m,schedule);
          window.dispatchEvent(new Event("otp:schedule"));
        }
        return true;
      } catch (e) {
        if (id !== request) return false;
        after = Date.now() + Math.min(300000,30000 * 2 ** failures++);
        diagnostic("graph",e.name === "TimeoutError" ? "timeout" : e.name === "SyntaxError" ? "response" : "network");
        status("График не обновлён. " + (checked ? "Последняя проверка " + new Date(checked).toLocaleString("ru-RU") : ""),true);
        if (!checked && scope === "me") {
          const box = document.getElementById("gs-panel");
          if (!box) return false;
          box.replaceChildren();
          const holder = document.createElement("div");
          box.append(holder);
          showSaved(slug,keys[0],holder);
        }
        return false;
      } finally { if (id === request) loading = false; }
    }
    window.addEventListener("online",() => refresh(true));
    return { refresh, slug, ready: () => !!checked,
      covers: (view, months) => checked && view === scope && months.every(m => keys.includes(m)) };
  }

  async function graphProfile(slug) {
    const month = graphMonth();
    for (const [i, timeout] of [6000, 10000, 15000].entries()) {
      root.innerHTML = '<p class="muted" role="status" style="padding:60px 0">Загружаем график. Попытка ' + (i + 1) + ' из 3.</p>';
      let res;
      try {
        res = A.scheduleView ? await A.scheduleView(slug,"me",[month],null,timeout) : await A.profileGet(slug,timeout);
        if (res?.ok && res.payload?.employee && res.payload.schedule?.months && res.revision) {
          window.OTP_GRAPH = graphController(slug,res,month);
        }
      } catch (e) {
        if (e.message === "HTTP 404") return A.profileGet(slug,timeout);
        diagnostic("graph", e.name === "TimeoutError" ? "timeout" : e.name === "SyntaxError" ? "response" : "network");
      }
      if (res?.ok && res.payload?.employee && res.payload.schedule?.months) return res;
      if (["auth", "forbidden", "empty"].includes(res?.error)) return res;
      if (i < 2) await new Promise(resolve => setTimeout(resolve, 500 * (i + 1)));
    }
    return {ok:false, error:"net"};
  }

  async function renderGraph() {
    root.textContent = "Открываем календарь…";
    try {
      await Promise.all([
        script("calendar", "20261222-north"),
        script("live-schedule", "20261223-55"),
        script("shift-reminders", "20261221-absence"),
        script("shift-details", "20261221-roles")
      ]);
      await script("profile", "20261223-55");
      if (!document.querySelector("#gs-panel > *")) throw new Error("graph");
      script("shift-requests", "20261221-roles").catch(() => diagnostic("graph", "requests"));
    } catch (error) {
      diagnostic("graph", "script");
      fail("Не удалось открыть календарь. Повторите загрузку.", true);
    }
  }

  // Стартовая не зависит от обменов, их оформления или ответов на опросы.
  function startDiagnostics(slug) {
    const history = [];
    const key = "otp_issue_pending_v4_" + slug;
    const valid = ["profile", "script", "init", "schedule", "events", "send"];
    const readQueue = () => {
      try {
        const list = JSON.parse(localStorage.getItem(key) || "[]");
        return Array.isArray(list) ? list.filter(s => valid.includes(s)) : [];
      } catch { return []; }
    };
    const saveQueue = list => { try { localStorage.setItem(key, JSON.stringify(list)); } catch {} };
    let sending = false;
    async function flush() {
      if (sending || !navigator.onLine || !A.startIssue) return;
      sending = true;
      try {
        for (const stage of readQueue()) {
          if (await A.startIssue(slug, stage) !== true) break;
          saveQueue(readQueue().filter(s => s !== stage));
        }
      } catch { /* Оставляем до следующей попытки. */ }
      finally { sending = false; }
    }
    function retry() {
      if (navigator.locks?.request) {
        navigator.locks.request(key, flush).catch(() => {});
      } else flush();
    }
    window.addEventListener("online", retry);
    setInterval(() => { if (readQueue().length) retry(); }, 30000);
    retry();

    const details = document.createElement("details"); details.id = "otp-connection";
    details.style.cssText = "margin:12px auto;max-width:100%;padding:12px;border:1px solid currentColor;border-radius:12px";
    details.innerHTML = '<summary style="cursor:pointer;font-weight:600">Диагностика связи</summary>' +
      '<pre style="white-space:pre-wrap;overflow-wrap:anywhere;font-size:13px"></pre>' +
      '<button type="button" class="btn btn-primary">Скопировать отчёт</button> <span role="status"></span>';
    const output = details.querySelector("pre");
    function report() {
      output.textContent = ["ОТП 4.1.1 · стартовая · " + new Date().toLocaleString("ru-RU", {timeZone:"Europe/Moscow"}) + " МСК",
        navigator.onLine ? "Браузер в сети" : "Браузер вне сети", ...history,
        "Ожидают отправки сообщения диагностики — " + readQueue().length].join("\n");
    }
    report();
    details.ontoggle = report;
    details.querySelector("button").onclick = async () => {
      report();
      const label = details.querySelector("span");
      try { await navigator.clipboard.writeText(output.textContent); label.textContent = "Отчёт скопирован"; }
      catch {
        const range = document.createRange();
        range.selectNodeContents(output);
        getSelection().removeAllRanges();
        getSelection().addRange(range);
        label.textContent = "Нажмите Ctrl+C";
      }
    };
    window.otpConnection = {
      mount() { (document.getElementById("st-notifications") || root).insertAdjacentElement("afterend", details); },
      note(message) {
        history.push(new Date().toLocaleTimeString("ru-RU", {timeZone:"Europe/Moscow"}) + " · " + message);
        if (history.length > 18) history.shift();
        report();
      },
      issue(stage) {
        if (!valid.includes(stage)) return;
        const list = readQueue();
        if (!list.includes(stage)) saveQueue([...list, stage]);
        if (readQueue().includes(stage)) retry();
        else A.startIssue(slug, stage).catch(() => {});
      }
    };
    window.otpConnection.mount();
  }

  async function startPage(slug) {
    startDiagnostics(slug);
    window.OTP_START_BOOT = true;
    const status = document.getElementById("otp-start-info");
    const tell = text => { if (status) status.textContent = text; };
    const reported = new Set();
    function issue(stage, file = "") {
      if (reported.has(stage + file)) return;
      reported.add(stage + file);
      try {
        const key = "otp_start_issues";
        const recent = JSON.parse(localStorage.getItem(key) || "[]");
        localStorage.setItem(key, JSON.stringify([...recent.slice(-9), { stage, file, at: Date.now() }]));
      } catch (_) {}
      window.otpConnection.issue(stage);
    }
    window.OTP_START_ISSUE = issue;
    let data;
    for (let attempt = 1; attempt <= 3; attempt++) {
      window.otpConnection.note("Профиль · попытка " + attempt);
      tell("Загружаем стартовую страницу. Попытка " + attempt + " из 3.");
      try {
        data = await A.startProfile(slug);
        window.otpConnection.note(data?.ok ? "Профиль получен" : "Профиль отклонён");
        if (!data?.ok) {
          if (data?.error === "auth") { root.replaceChildren(); showGate("Срок входа истёк. Войдите снова."); return; }
          if (data?.error === "forbidden") { fail("Нет доступа к этой странице.", false); return; }
          throw new Error("profile");
        }
        if (!data.payload?.employee || !data.payload.schedule?.months) throw new Error("profile");
        break;
      } catch (error) {
        diagnostic("profile", error.name === "TimeoutError" ? "timeout" : error.name === "SyntaxError" ? "response" : "network");
        window.otpConnection.note("Профиль · " + (error.name === "TimeoutError" ? "истекло время" : error.name === "SyntaxError" ? "ошибка данных" : "ошибка загрузки"));
        issue("profile");
        if (attempt === 3) { fail("Не удалось получить профиль. Проверьте соединение и повторите загрузку.", true); return; }
        await new Promise(resolve => setTimeout(resolve, 400 * attempt));
      }
    }
    window.OTP_EMP = data.payload;
    tell("Загружаем график и кнопки смены…");
    const optional = (file, version) => script(file, version).catch(() => issue("script", file));
    if (A.token(slug)) optional("schedule-messages", "20261223-1");
    try {
      await Promise.all([
        script("calendar", "20261216-north-visible"),
        script("live-schedule", "20261223-55"),
        script("shift-reminders", "20261221-absence"),
        script("status-delegate", "20261223-411")
      ]);
      if (!window.OTP_CALENDAR || !window.OTP_LIVE_SCHEDULE || !window.OTP_SHIFT_REMINDERS ||
          !window.OTP_STATUS_DELEGATE || !window.otp?.MKEYS) throw new Error("init");
      await script("profile", "20261223-411");
      window.otpConnection.mount();
      if (!document.getElementById("st-actions")) throw new Error("init");
      setTimeout(() => {
        if (window.OTP_START_READY || document.querySelector(".auth-gate")) return;
        issue("init");
        const actions = document.getElementById("st-actions");
        if (actions && !actions.children.length) fail("Не удалось запустить управление сменой. Обновите страницу.", true);
      }, 12000);
      optional("shift-requests", "20261221-roles");
    } catch (error) {
      const file = error.message;
      issue(file === "init" ? "init" : "script", file);
      fail("Не удалось открыть стартовую страницу. Повторите загрузку.", true);
    }
  }

  function boot() {
    if (!A || !A.token || !window.OTP_CLOUD_CFG) { fail("Не удалось загрузить модуль входа.", true); return; }
    if (A.token(B.slug) || A.token("admin")) loadFor(B.slug);
    else showGate();
  }

  function loadFor(slug) {
    if (document.body.dataset.section === "start") return startPage(slug).catch(() => fail("Не удалось загрузить стартовую страницу.", true));
    const graph = document.body.dataset.section === "graph";
    (graph ? graphProfile(slug) : A.profileGet(slug)).then(function (res) {
      if (res && res.ok && res.payload?.employee) {
        window.OTP_EMP = res.payload;
        if (A.token(B.slug) && !document.getElementById("otp-message-script")) {
          var messages = document.createElement("script");
          messages.id = "otp-message-script";
          messages.src = PREFIX + "assets/js/schedule-messages.js?v=20261223-1";
          document.body.appendChild(messages);
        }
        if (graph) return renderGraph();
        var live = document.createElement("script");
        live.src = PREFIX + "assets/js/live-schedule.js?v=20261130-live";
        live.onload = loadProfileJs;
        live.onerror = function () { fail("Не удалось загрузить актуальный график.", true); };
        document.body.appendChild(live);
        return;
      }
      if (res && res.error === "auth") { showGate("Срок входа истёк. Войдите снова."); return; }
      if (res && res.error === "forbidden") { fail("Нет доступа к этой странице.", false); return; }
      if (res && res.error === "empty") { fail("Данные страницы ещё не загружены. Обратитесь к руководителю.", true); return; }
      if (!graph) diagnostic("profile", res?.error === "net" ? "network" : "response");
      fail("Не удалось получить профиль. Проверьте соединение и повторите загрузку.", true);
      if (graph && res?.error === "net") showSaved(slug,graphMonth(),root);
    }).catch(function () {
      fail("Нет связи с сервером. Проверьте интернет и повторите.", true);
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
