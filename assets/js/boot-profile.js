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
      delegate.src = PREFIX + "assets/js/status-delegate.js?v=20261221-absence";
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
    s.onload = function () {
      var profile = document.createElement("script");
      profile.src = PREFIX + "assets/js/profile.js?v=20261222-delivery";
      profile.onload = function () {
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

  async function graphProfile(slug) {
    for (const [i, timeout] of [6000, 10000, 15000].entries()) {
      root.innerHTML = '<p class="muted" role="status" style="padding:60px 0">Загружаем график. Попытка ' + (i + 1) + ' из 3.</p>';
      const res = await A.profileGet(slug, timeout);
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
        script("live-schedule", "20261222-start"),
        script("shift-reminders", "20261221-absence"),
        script("shift-details", "20261221-roles")
      ]);
      await script("profile", "20261222-delivery");
      if (!document.querySelector("#gs-panel > *")) throw new Error("graph");
      script("shift-requests", "20261221-roles").catch(() => diagnostic("graph", "requests"));
    } catch (error) {
      diagnostic("graph", "script");
      fail("Не удалось открыть календарь. Повторите загрузку.", true);
    }
  }

  // Стартовая не зависит от обменов, их оформления или ответов на опросы.
  async function startPage(slug) {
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
      A.startIssue(slug, stage).catch(() => {});
    }
    window.OTP_START_ISSUE = issue;
    let data;
    for (let attempt = 1; attempt <= 3; attempt++) {
      tell("Загружаем стартовую страницу. Попытка " + attempt + " из 3.");
      try {
        data = await A.startProfile(slug);
        if (!data?.ok) {
          if (data?.error === "auth") { root.replaceChildren(); showGate("Срок входа истёк. Войдите снова."); return; }
          if (data?.error === "forbidden") { fail("Нет доступа к этой странице.", false); return; }
          throw new Error("profile");
        }
        if (!data.payload?.employee || !data.payload.schedule?.months) throw new Error("profile");
        break;
      } catch (error) {
        diagnostic("profile", error.name === "TimeoutError" ? "timeout" : error.name === "SyntaxError" ? "response" : "network");
        issue("profile");
        if (attempt === 3) { fail("Не удалось получить профиль. Проверьте соединение и повторите загрузку.", true); return; }
        await new Promise(resolve => setTimeout(resolve, 400 * attempt));
      }
    }
    window.OTP_EMP = data.payload;
    tell("Загружаем график и кнопки смены…");
    const optional = (file, version) => script(file, version).catch(() => issue("script", file));
    if (A.token(slug)) optional("schedule-messages", "20261217-1");
    try {
      await Promise.all([
        script("calendar", "20261216-north-visible"),
        script("live-schedule", "20261222-start"),
        script("shift-reminders", "20261221-absence"),
        script("status-delegate", "20261221-absence")
      ]);
      if (!window.OTP_CALENDAR || !window.OTP_LIVE_SCHEDULE || !window.OTP_SHIFT_REMINDERS ||
          !window.OTP_STATUS_DELEGATE || !window.otp?.MKEYS) throw new Error("init");
      await script("profile", "20261222-delivery");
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
          messages.src = PREFIX + "assets/js/schedule-messages.js?v=20261217-1";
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
      diagnostic("profile", res?.error === "net" ? "network" : "response");
      fail("Не удалось получить профиль. Проверьте соединение и повторите загрузку.", true);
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
