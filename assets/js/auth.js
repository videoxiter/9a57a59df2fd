/* Учётные записи: вход по slug + пароль, сессия в браузере (60 дней).
   Пароли проверяет Supabase (RPC otp_login), в браузере хранится только токен. */
(function () {
  "use strict";
  var CLOUD = function () {
    var d = window.OTP_DATA || window.OTP_EMP;
    if (d && d.hrRules && d.hrRules.cloud && d.hrRules.cloud.url) return d.hrRules.cloud;
    // данные страниц приходят после входа, поэтому адрес облака лежит отдельно
    return window.OTP_CLOUD_CFG || null;
  };
  var KEY = function (slug) { return "otp_sess_" + slug; };
  // Отказ сервера действует только в этой вкладке для конкретного значения.
  // Сохранённые сессии и свежий вход в соседней вкладке не меняем.
  const rejected = new Map();
  function tok(slug) {
    try {
      const t = localStorage.getItem(KEY(slug));
      return t && t !== rejected.get(slug) ? t : null;
    } catch (_) { return null; }
  }
  /* Любой сохранённый токен: страница могла быть открыта после входа под другим кодом
     (внутренний slug вместо кода страницы) — тогда ключ не совпадает. */
  function anyTok() {
    try {
      var keys = Object.keys(localStorage);
      for (var i = 0; i < keys.length; i++) {
        if (keys[i].indexOf("otp_sess_") === 0) {
          var v = localStorage.getItem(keys[i]);
          if (v) return v;
        }
      }
    } catch (e) {}
    return null;
  }
  function setTok(slug, t) { try { localStorage.setItem(KEY(slug), t); } catch (e) {} }
  function clearTok(slug) { try { localStorage.removeItem(KEY(slug)); } catch (e) {} }

  function rpc(name, body, signal) {
    var c = CLOUD();
    if (!c) return Promise.reject(new Error("offline"));
    return fetch(c.url.replace(/\/$/, "") + "/rest/v1/rpc/" + name, {
      method: "POST",
      headers: { apikey: c.key, Authorization: "Bearer " + c.key, "Content-Type": "application/json" },
      body: JSON.stringify(body || {}), signal: signal,
    }).then(function (r) { return r.ok ? r.json() : Promise.reject(new Error("HTTP " + r.status)); });
  }

  async function readProfile(name, slug, timeout, extra = {}) {
    const own = tok(slug);
    const read = token => rpc(name, {p_token: token, p_slug: slug, ...extra}, AbortSignal.timeout(timeout));
    const result = await read(own || tok("admin"));
    if (result?.error === "auth" && own && tok("admin") && own === tok(slug)) {
      rejected.set(slug, own);
      return read(tok("admin"));
    }
    return result;
  }

  var API = {
    token: tok,
    logout: clearTok,
    has: function (slug) { return !!tok(slug); },
    /* Администратор (руководитель) видит страницы сотрудников без повторного пароля. */
    isAdmin: function () {
      var t = tok("admin");
      if (!t) return Promise.resolve(false);
      return rpc("otp_check_session", { p_token: t }, window.OTP_SECTION === "start" ? AbortSignal.timeout(6000) : undefined).then(function (res) {
        return !!(res && res.ok && res.admin);
      }).catch(function () { return false; });
    },
    login: function (slug, pass) {
      return rpc("otp_login", { p_slug: slug, p_pass: pass }, AbortSignal.timeout(12000)).then(function (res) {
        if (res && res.ok && res.token) { setTok(slug, res.token); return res; }
        return res || { ok: false, error: "unknown" };
      });
    },
    session: function (slug) {
      var t = tok(slug);
      if (!t) return Promise.resolve(null);
      return rpc("otp_check_session", { p_token: t }, window.OTP_SECTION === "start" ? AbortSignal.timeout(6000) : undefined).then(function (res) {
        if (!res || !res.ok) { clearTok(slug); return null; }
        return res;
      }).catch(function () { return null; });
    },
    /* Список сотрудников — только с админ-токеном (otp_staff закрыт от anon,
       v4). Для обычного посетителя возвращает [] — аватары/пароли не светим. */
    staffList: function () {
      var t = tok("admin");
      if (!t) return Promise.resolve([]);
      return rpc("otp_staff_admin_list", { p_token: t }).then(function (res) {
        return (res && res.ok && Array.isArray(res.list)) ? res.list : [];
      }).catch(function () { return []; });
    },
    /* Свой slug + аватар по своему токену (v4: таблица otp_staff закрыта). */
    selfInfo: function (slug) {
      var t = tok(slug);
      if (!t) return Promise.resolve(null);
      return rpc("otp_self_info", { p_token: t }).then(function (res) {
        return (res && res.ok) ? res : null;
      }).catch(function () { return null; });
    },
    /* запрос через прокси (Edge Function api) с токеном сессии */
    api: function (slug, path, method, body, signal) {
      var c = CLOUD();
      if (!c) return Promise.reject(new Error("offline"));
      var eventSources = {};
      if (String(path).split("?")[0] === "otp_time_events" && String(method).toUpperCase() === "POST" && Array.isArray(body)) {
        body = body.map(function (event) {
          var row = Object.assign({}, event);
          if (row._source) eventSources[row.id] = row._source;
          delete row._source;
          return row;
        });
      }
      const trace = method === "GET" && String(path).startsWith("otp_time_events?select=*&day=eq.") && window.otpConnection;
      const began = performance.now();
      return fetch(c.url.replace(/\/$/, "") + "/functions/v1/api", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: c.key,
          Authorization: "Bearer " + c.key,
        },
        signal: signal, body: JSON.stringify({ token: tok(slug), path: path, method: method || "GET", body: body, event_sources: eventSources }),
      }).then(async function (r) {
        const headers = performance.now();
        if (trace) trace.note("Отметки · HTTP " + r.status + " · до заголовков " + Math.round(headers - began) + " мс");
        if (r.ok) {
          const data = await r.json();
          if (trace) trace.note("Чтение ответа · " + Math.round(performance.now() - headers) + " мс");
          return data;
        }
        var error = new Error("HTTP " + r.status);
        if (r.status === 403) error.code = (await r.json().catch(function () { return null; }))?.error;
        throw error;
      });
    },
    selfUpdate: function (slug, pass, avatar) {
      return rpc("otp_self_update", { p_token: tok(slug), p_pass: pass || null, p_avatar: avatar || null });
    },
    /* P1.5: копия текущего графика в БД (таблица otp_schedule_cache) — cron
       читает график сначала оттуда. Нужен админ-токен; идемпотентно. */
    scheduleSet: function (doc) {
      return rpc("otp_schedule_set", { p_token: tok("admin"), p_doc: doc }).catch(function () { return { ok: false, error: "offline" }; });
    },
    /* P1.2: страховочная правка события из отчёта (только админ-сессия):
       at — новое время (ISO) или null; del — удалить событие. */
    eventFix: function (slug, id, at, del) {
      return rpc("otp_event_fix", {
        p_token: tok("admin") || tok(slug),
        p_id: id, p_at: at || null, p_del: !!del,
      });
    },
    /* P3: метрики — неудачные попытки входа (таблицу otp_login_fails пишет
       otp_login). Нужна админ-сессия; без неё — пустой список. */
    loginFails: function () {
      var t = tok("admin");
      if (!t) return Promise.resolve([]);
      return rpc("otp_login_fails_list", { p_token: t }).then(function (res) {
        return (res && res.ok && Array.isArray(res.list)) ? res.list : [];
      }).catch(function () { return []; });
    },
    contentList: function (emp) {
      return rpc("otp_content_list", { p_emp: emp }).catch(function () { return []; });
    },
    saveContent: function (row) {
      return rpc("otp_content_save", {
        p_token: tok("admin"), p_id: row.id || "", p_emp: row.emp, p_section: row.section,
        p_title: row.title || null, p_body: row.body || null,
        p_value: row.value || null, p_on_date: row.onDate || null,
      });
    },
    delContent: function (id) {
      return rpc("otp_content_del", { p_token: tok("admin"), p_id: id });
    },
    /* защита страницы: пока не вошёл — контент скрыт, показывается форма */
    protect: function (slug, adminOnly) {
      var html = document.documentElement;
      html.classList.add("auth-lock");
      var done = function () { html.classList.remove("auth-lock"); document.dispatchEvent(new Event("otp-auth")); };
      return API.session(slug).then(function (s) {
        if (s && (!adminOnly || s.admin)) { done(); return; }
        var ov = document.createElement("div");
        ov.className = "auth-gate";
        ov.innerHTML = `<div class="auth-box"><h3><i class="ph-bold ph-lock-key"></i> Вход</h3>`
          + `<p>Страница руководителя — нужен пароль администратора.</p>`
          + `<input id="pg-pass" type="password" placeholder="пароль" autocomplete="current-password">`
          + `<button class="btn btn-primary" id="pg-go" type="button">Войти</button>`
          + `<span class="auth-err" id="pg-err"></span></div>`;
        document.body.appendChild(ov);
        var go = function () {
          var pass = (document.getElementById("pg-pass") || {}).value || "";
          API.login(slug, pass).then(function (res) {
            if (res && res.ok && (!adminOnly || res.admin)) { ov.remove(); done(); location.reload(); }
            else { var e = document.getElementById("pg-err"); if (e) e.textContent = "Неверный пароль"; }
          });
        };
        ov.querySelector("#pg-go").addEventListener("click", go);
        ov.querySelector("#pg-pass").addEventListener("keydown", function (ev) { if (ev.key === "Enter") go(); });
      }).catch(function () { done(); });
    },
    saveStaff: function (row) {
      return rpc("otp_staff_save", {
        p_token: tok("admin"), p_slug: row.slug, p_fio: row.fio, p_login: row.login || null,
        p_pass: row.pass || null, p_avatar: row.avatar || null,
        p_active: row.active !== false,
      });
    },
    /* v14: проверка, что пароль реально записался в базу (только админ-сессия). */
    verifyPass: function (slug, pass) {
      return rpc("otp_staff_verify_pass", { p_token: tok("admin"), p_slug: slug, p_pass: pass })
        .catch(function () { return null; });
    },
    /* v17/v19: «старт только из приложения» и список привязанных устройств. */
    setOnlyApp: function (slug, on) {
      return rpc("otp_staff_set_only_app", { p_token: tok("admin"), p_slug: slug, p_only_app: !!on })
        .catch(function () { return null; });
    },
    devicesList: function () {
      var t = tok("admin");
      if (!t) return Promise.resolve([]);
      return rpc("otp_devices_list", { p_token: t }).then(function (res) {
        return (res && res.ok && Array.isArray(res.list)) ? res.list : [];
      }).catch(function () { return []; });
    },
    /* v20: отвязать устройство и включить правило сразу для всех */
    revokeDevice: function (slug, device) {
      return rpc("otp_device_revoke", { p_token: tok("admin"), p_slug: slug, p_device: device })
        .catch(function () { return null; });
    },
    setOnlyAppAll: function (on) {
      return rpc("otp_staff_set_only_app_all", { p_token: tok("admin"), p_on: !!on })
        .catch(function () { return null; });
    },
    /* v21: опрос по графику */
    pollMy: function (slug) {
      // токен страницы → админский → любой сохранённый (вход мог быть под другим кодом)
      var t = tok(slug) || tok("admin") || anyTok();
      if (!t) return Promise.resolve(null);
      return rpc("otp_poll_my", { p_token: t }).catch(function () { return null; });
    },
    pollSave: function (slug, pollId, answers) {
      var t = tok(slug) || anyTok();
      if (!t) return Promise.resolve(null);
      return rpc("otp_poll_save", { p_token: t, p_poll_id: pollId, p_answers: answers })
        .catch(function () { return null; });
    },
    pollCreate: function (month, due, params) {
      return rpc("otp_poll_create", {
        p_token: tok("admin"), p_month: month, p_due: due || null, p_params: params || {},
      }).catch(function () { return null; });
    },
    pollSummary: function (pollId) {
      return rpc("otp_poll_summary", { p_token: tok("admin"), p_poll_id: pollId })
        .catch(function () { return null; });
    },
    pollSetStatus: function (pollId, status) {
      return rpc("otp_poll_set_status", { p_token: tok("admin"), p_poll_id: pollId, p_status: status })
        .catch(function () { return null; });
    },
    /* v22: график месяца */
    scheduleGet: function (month, slug) {
      var t = tok(slug || "admin");
      if (!t) return Promise.resolve(null);
      return rpc("otp_schedule_get", { p_token: t, p_month: month }).catch(function () { return null; });
    },
    scheduleSave: function (month, cell, status, note) {
      return rpc("otp_schedule_save", {
        p_token: tok("admin"), p_month: month, p_cell: cell,
        p_status: status || "draft", p_note: note || null,
      }).catch(function () { return null; });
    },
    /* v24: отпуска и отметки дней */
    vacationsGet: function (month) {
      return rpc("otp_vacations_get", { p_month: month }).catch(function () { return null; });
    },
    flagsGet: function (month) {
      return rpc("otp_month_flags_get", { p_month: month }).catch(function () { return null; });
    },
    flagSet: function (month, day, kind) {
      return rpc("otp_month_flags_set", {
        p_token: tok("admin"), p_month: month, p_day: day, p_kind: kind || "",
      }).catch(function () { return null; });
    },
    /* v25: подтверждение графика «ознакомлен» */
    reopenShift: function (slug, id) {
      return rpc("otp_shift_reopen", { p_token: tok(slug), p_id: id });
    },
    scheduleMessages: function (slug, signal) {
      return rpc("otp_schedule_notices", { p_token: tok(slug) }, signal);
    },
    confirmMessage: function (slug, id, signal) {
      return rpc("otp_message_ack", { p_token: tok(slug), p_message: id, p_channel: "browser" }, signal);
    },
    ackMy: function (slug) {
      var t = tok(slug);
      if (!t) return Promise.resolve(null);
      return rpc("otp_schedule_my_state", { p_token: t }).catch(function () { return null; });
    },
    ackDo: function (slug, month) {
      var t = tok(slug);
      if (!t) return Promise.resolve(null);
      return rpc("otp_schedule_ack", { p_token: t, p_month: month || null }).catch(function () { return null; });
    },
    acksList: function (month) {
      return rpc("otp_schedule_acks_get", { p_token: tok("admin"), p_month: month })
        .catch(function () { return null; });
    },
    /* v26: KPI сохраняются только через админ-сессию */
    monthly: function (action, month, version, data) {
      return rpc("otp_monthly_admin", { p_token: tok("admin"), p_action: action,
        p_month: month, p_version: version == null ? null : version, p_data: data || {} }).then(function (res) {
        if (res && res.ok) return res;
        var messages = { forbidden: "Нужен вход руководителя", conflict: "Черновик изменён в другой вкладке. Сохраните введённое отдельно и обновите страницу.",
          unpublished: "Сначала опубликуйте текущую редакцию результатов", busy: "Публикация ещё выполняется", invalid: "Не все данные расчёта заполнены" };
        throw new Error(messages[res && res.error] || (res && res.message) || "Не удалось выполнить действие");
      });
    },
    kpiSet: function (row) {
      return rpc("otp_kpi_set", {
        p_token: tok("admin"), p_slug: row.emp_slug, p_month: row.month,
        p_quality: row.quality, p_learnability: row.learnability,
        p_initiative: row.initiative, p_engagement: row.engagement,
        p_discipline: row.discipline, p_bonus: row.bonus, p_note: row.note || "",
      }).catch(function () { return null; });
    },
    /* v27: последние задачи агента (очередь публикации/выгрузок) */
    tasksRecent: function () {
      return rpc("otp_tasks_recent", { p_token: tok("admin"), p_limit: 8 })
        .catch(function () { return null; });
    },
    schedulePublish: function (month, cell) {
      return rpc("otp_schedule_publish", { p_token: tok("admin"), p_month: month, p_cell: cell });
    },
    scheduleEnqueue: function (month, kind) {
      return rpc("otp_schedule_enqueue", { p_token: tok("admin"), p_month: month, p_kind: kind });
    },
    scheduleTasks: function (month) {
      return rpc("otp_schedule_tasks", { p_token: tok("admin"), p_month: month });
    },
    /* v28: данные страниц отдаются сервером только после входа.
       Руководителю разрешена любая страница — берём админский токен. */
    scheduleDelta: function (slug, revision, signal) {
      var t = slug === "__data" ? tok("admin") : tok(slug) || tok("admin");
      return rpc("otp_schedule_delta", { p_token: t, p_slug: slug, p_revision: revision }, signal)
        .catch(function (error) {
          if (error.message !== "HTTP 404") throw error;
          return rpc("otp_profile_get", { p_token: t, p_slug: slug }, signal);
        });
    },
    scheduleView: function (slug, view, months, revision, timeout = 8000) {
      return readProfile("otp_schedule_view", slug, timeout, {
        p_view: view, p_months: months, p_revision: revision || null
      });
    },
    startProfile: function (slug) {
      return readProfile("otp_profile_get_start", slug, 15000);
    },
    startIssue: function (slug, stage) {
      return rpc("otp_start_issue", { p_token: tok(slug) || tok("admin"), p_stage: stage },
        AbortSignal.timeout(3000));
    },
    profileGet: function (slug, timeout = 15000) {
      return readProfile("otp_profile_get", slug, timeout)
        .catch(function () { return { ok: false, error: "net" }; });
    },
    dataGet: function () {
      return rpc("otp_profile_get", { p_token: tok("admin"), p_slug: "__data" })
        .catch(function () { return { ok: false, error: "net" }; });
    },
    shiftOptions: function (month, slug) {
      return rpc("otp_shift_options", { p_token: tok(slug) || tok("admin"), p_month: month });
    },
    shiftList: function (slug, month) {
      return rpc("otp_shift_requests_list", { p_token: tok(slug) || tok("admin"), p_month: month || null });
    },
    shiftCreate: function (slug, data) {
      return rpc("otp_shift_request_create", { p_token: tok(slug) || tok("admin"), p_kind: data.kind,
        p_date: data.date, p_recipient: data.recipient, p_target_date: data.targetDate || null, p_note: data.note || null,
        p_expected: data.expected || null });
    },
    shiftRespond: function (slug, id, accept, reason) {
      return rpc("otp_shift_request_respond", { p_token: tok(slug) || tok("admin"), p_id: id,
        p_accept: !!accept, p_reason: reason || null });
    },
    shiftDecide: function (id, approve, reason) {
      return rpc("otp_shift_request_decide", { p_token: tok("admin"), p_id: id,
        p_approve: !!approve, p_reason: reason || null });
    },
  };
  window.OTP_AUTH = API;
})();
