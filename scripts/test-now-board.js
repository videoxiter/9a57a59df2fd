/* Проверка оперативной доски: контракт stApi (чью сессию берём) + наличие
 * таблицы команды в main.js. Скрипт локальный, без браузера и без сети.
 *
 * Запуск: node scripts/test-now-board.js
 * Код выхода 1 — есть проблема.
 *
 * Раньше файл извлекал из profile.js функцию initNowBoard(), которой там уже нет,
 * и падал с «A.api(...).then is not a function»: доска давно живёт в main.js.
 * Здесь проверяется то, что реально есть в коде.
 */
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const profileSource = fs.readFileSync("assets/js/profile.js", "utf8");
const mainSource = fs.readFileSync("assets/js/main.js", "utf8");
const extract = (start, end) => profileSource.slice(
  profileSource.indexOf(start),
  profileSource.indexOf(end, profileSource.indexOf(start)),
);

/* 1. stApi выбирает сессию: админ — для админских запросов, иначе своя.
   Заглушка api обязана возвращать Promise — иначе stApi().then падает
   (именно это и было причиной «A.api(...).then is not a function»). */
const apiContext = {
  window: { OTP_AUTH: { token: (slug) => (slug === "admin" ? "session" : null), api: (slug) => Promise.resolve(slug) } },
  ST_CLOUD: () => ({ url: "https://example.invalid" }),
  emp: { id: "bolgov" },
  String, Promise, Array, JSON, AbortSignal,
  // зависимости stApi, которых нет в изоляции (очередь отправки, localStorage)
  renderStOutbox: () => {},
  localStorage: { setItem: () => {} },
};
vm.createContext(apiContext);
vm.runInContext(extract("  const stSessionSlug =", "  const renderStOutbox =")
  + extract("  function stApi(", "  function stLocal("), apiContext);

(async () => {
  assert.equal(await apiContext.stApi("otp_time_events"), "admin", "без своей сессии сотрудник идёт как admin");
  for (const employee of ["bolgov", "frolov"]) {
    apiContext.emp.id = employee;
    apiContext.window.OTP_AUTH.token = (slug) => (slug === employee ? "session" : null);
    assert.equal(await apiContext.stApi("otp_time_events"), employee, "своя сессия важнее");
  }

  /* 2. stIsoDate считает день по Москве (UTC+3). */
  const isoContext = vm.runInNewContext(
    extract("  const stIsoDate =", "  const ST_MISS_KEY") + '\nstIsoDate(new Date("2026-11-19T22:00:00Z"))',
    { Date, Intl, String },
  );
  assert.equal(isoContext, "2026-11-20", "22:00 UTC — уже следующий день в Москве");

  /* Один статус графика для обоих экранов и старых записей агента. */
  const shared = fs.readFileSync("assets/js/common.js", "utf8");
  const syncContext = { otp: {} };
  vm.runInNewContext(shared.slice(shared.indexOf("  otp.scheduleSyncText ="), shared.indexOf("  otp.awardArt =")), syncContext);
  const showSync = syncContext.otp.scheduleSyncText;
  const done_at = "2026-11-29T07:53:00Z";
  const generated = "2026-11-27T10:07";
  const result = showSync(generated, { done_at, ok: false, message: "fetch_confluence.py: Traceback | WinError 10060 | ����" });
  assert.match(result, /27\.11\.2026, 10:07 МСК.*Confluence не ответил вовремя.*29\.11\.2026, 10:53 МСК/);
  assert.doesNotMatch(result, /Traceback|WinError|�|Обновлён/);
  assert.match(showSync(generated, { done_at, ok: false, message: "confluence_timeout" }), /Confluence не ответил вовремя/);
  assert.match(showSync(generated, { done_at, ok: false, message: "unknown traceback" }), /Обновить график не удалось/);
  assert.match(showSync(generated, { done_at, ok: true }), /Обновлён/);
  assert.match(showSync(generated, { done_at, requested_at: "2026-11-29T08:00:00Z", ok: false }), /ожидает агента/);
  assert.equal(showSync("2026-11-27", null), "График от 27.11.2026");

  /* 3. Оперативная доска в main.js: таблица, фильтр, поиск, правая колонка. */
  const must = [
    ["таблица команды", /class="op-table"/],
    ["строки со ссылкой в профиль", /class="op-name"/],
    ["переход в «Стартовую»", /opLink\(x, "start\/"\)/],
    ["фильтр по статусу", /\.op-filters \.op-chip/],
    ["поиск сотрудника", /id="op-search"/],
    ["правая колонка", /async function renderHomeSide/],
    ["заявки к решению", /status=eq\.pending/],
    ["блок «В этом месяце»", /В этом месяце/],
  ];
  for (const [name, re] of must) {
    assert.ok(re.test(mainSource), "в main.js нет: " + name);
  }

  /* Руководитель исключён из списка, счётчиков и всех предупреждений,
     включая отсутствие, которое раньше строилось напрямую из событий. */
  const boss = { id: "cb3d9562760a", slug: "cb3d9562760a", fullName: "Яковлев Евгений Евгеньевич", status: "active", canManage: true };
  const chief = { id: "frolov", slug: "chief-page", fullName: "Фролов Павел Александрович", status: "active", canManage: true };
  const worker = { id: "worker", slug: "worker-page", fullName: "Сотрудник Тестовый", status: "active" };
  const now = Date.parse("2026-12-01T10:00:00Z");
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  const element = () => ({ dataset: {}, innerHTML: "", querySelector: () => null, querySelectorAll: () => [] });
  const chiefEvent = { empSlug: chief.slug, empName: chief.fullName, type: "shift_start", at: "2026-12-01T05:58:00Z",
    source: { kind: "app", host: "QA-PC" } };
  const chiefBreak = { ...chiefEvent, type: "break_start", slot: "tech1", at: "2026-12-01T07:05:00Z" };
  const chiefReturn = { ...chiefEvent, type: "break_end", at: "2026-12-01T07:20:00Z", source: { kind: "web", browser: "Safari" } };
  const bossEvent = (type) => ({ empSlug: boss.slug, empName: boss.fullName, type, at: "2026-12-01T07:00:00Z", slot: "absence" });
  const scenarios = [
    ...[[], ["shift_start"], ["shift_start", "break_start"], ["shift_start", "absence_start"], ["shift_start", "shift_stop"]]
      .map((types) => ({ types })),
    { absence: "active" },
    { absence: "returned" },
    { slot: "lunch", duration: 16 * 60 },
    { slot: "lunch", duration: 60 * 60 },
    { slot: "lunch", duration: 60 * 60 + 1, warning: "Обед дольше 60 минут" },
    { slot: "tech1", duration: 15 * 60 },
    { slot: "tech1", duration: 15 * 60 + 1, warning: "Пауза больше 15 минут" },
    { slot: "tech2", duration: 15 * 60 + 1, warning: "Пауза больше 15 минут" },
  ];
  for (const { types = [], slot, duration, warning, absence } of scenarios) {
    const workerEvents = slot ? [
      { ...chiefEvent, empSlug: worker.slug, empName: worker.fullName },
      { empSlug: worker.slug, empName: worker.fullName, type: "break_start", slot,
        at: new Date(now - duration * 1000).toISOString() },
    ] : absence ? [
      { empSlug: worker.slug, type: "absence_start", slot: "absence", at: "2026-12-01T08:00:00Z" },
      ...(absence === "returned" ? [{ empSlug: worker.id, type: "absence_end", slot: "absence", at: "2026-12-01T09:00:00Z" }] : []),
    ] : [];
    const box = element(), side = element(), status = element();
    const context = {
      D: { employees: [boss, chief, worker], hrRules: { cloud: { url: "https://example.invalid" } },
        schedule: { months: { "2026-12": { shifts: Object.fromEntries([boss, chief, worker].map((e) => [e.fullName,
          { "1": { kind: "shift", time: "09:00–18:00" } }])) } } } },
      window: { OTP_AUTH: { token: () => "test", staffList: async () => [],
        api: async (_role, path) => path.startsWith("otp_time_events") ? [chiefEvent, chiefBreak, chiefReturn, ...types.map(bossEvent), ...workerEvents] : [] } },
      $: (selector) => ({ "#now-board": box, "#home-side": side, "#op-board-status": status }[selector]),
      document: { hidden: false, querySelectorAll: () => [] },
      mskClock: () => new Clock(now + 3 * 3600000), nowSync: () => "", nowSyncSet: () => {},
      nowFilter: null, nowSearch: "", SITE_ROOT: "/", DASH_BASE: "/", linesOf: () => [],
      setInterval: () => {}, Date: Clock,
    };
    vm.createContext(context);
    vm.runInContext(mainSource.slice(mainSource.indexOf("  async function renderNowBoard()"),
      mainSource.indexOf("  /* Шапка оперативной главной")), context);
    await context.renderNowBoard();
    await new Promise(setImmediate);
    assert.equal(context.window.__nowList.length, 2);
    assert.equal(context.window.__nowList.find((row) => row.emp.id === chief.id).st.kind, "work");
    assert.doesNotMatch(box.innerHTML, /Яковлев/);
    assert.doesNotMatch(side.innerHTML, /Яковлев/);
    assert.match(box.innerHTML, /Все <b>2<\/b>/);
    assert.match(box.innerHTML, /Начало смены/);
    assert.match(box.innerHTML, /op-shift-start[^>]*>08:58\s+<small>План 09:00<\/small>/);
    assert.match(box.innerHTML, /op-since">10:20<\/span>/);
    assert.match(box.innerHTML, /ПК приложения сегодня: QA-PC/);
    if (absence === "active") {
      assert.match(side.innerHTML, /Отсутствуют: Сотрудник Т\./);
      assert.doesNotMatch(side.innerHTML, /Отсутствуют: worker-page/);
    } else if (absence === "returned") {
      assert.doesNotMatch(side.innerHTML, /Отсутствуют:/);
    } else if (slot) {
      assert.equal(context.window.__nowList.find((row) => row.emp.id === worker.id).st.kind, "pause");
      const alerts = Array.from(side.innerHTML.matchAll(/(?:Пауза больше 15 минут|Обед дольше 60 минут): Сотрудник Т\./g),
        ([text]) => text);
      assert.deepEqual(alerts, warning ? [warning + ": Сотрудник Т."] : [], `${slot}, ${duration} с`);
    } else {
      assert.match(box.innerHTML, /Не начали <b>1<\/b>/);
      assert.match(side.innerHTML, /Не вышли к смене: Сотрудник Т\./);
    }
  }

  /* Личная доска: проверяем все три источника списка сотрудников. */
  for (const source of ["api", "staff", "schedule", "employees"]) {
    const box = element(), host = { closest: () => ({ appendChild: () => {} }) };
    const people = [boss, chief, worker];
    const context = {
      D: { employees: people, schedule: source === "schedule" ? { people: people.map((e) => ({ slug: e.id, fio: e.fullName })) } : {} },
      emp: chief,
      window: { OTP_AUTH: { staffList: async () => source === "staff"
        ? people.map((e) => ({ slug: e === boss ? "admin" : e.id, fio: e.fullName })) : [] } },
      document: { getElementById: (id) => id === "st-actions" ? host : null, createElement: () => box },
      stIsoDate: () => "2026-12-01", stHm: () => "13:00", stHms: () => "00:00:00",
      stApi: async (path) => {
        if (path === "now_board_staff") {
          if (source !== "api") throw Error("Старая версия API");
          return people.map((e) => ({ slug: e.id, page_hash: e.id + "-page", fio: e.fullName }));
        }
        if (source === "api" && path.startsWith("otp_time_events")) return [
          { empSlug: chief.id, type: "shift_start" },
          { empSlug: chief.id + "-page", type: "break_end" },
        ];
        return [];
      },
      stCalc: (events) => ({ sec: 0, running: events.length > 0, started: events.length === 2 ? Date.now() : null }),
      stLeaveWins: () => new Map(), setInterval: () => {}, Date: Clock,
    };
    vm.createContext(context);
    vm.runInContext(extract("  function initNowBoard()", "  function initStartReport()"), context);
    context.initNowBoard();
    await new Promise(setImmediate);
    assert.doesNotMatch(box.innerHTML, /Яковлев/);
    assert.match(box.innerHTML, /Фролов Павел Александрович/);
    if (source === "api") {
      assert.match(box.innerHTML, /<b>1<\/b> работают/);
      assert.match(box.innerHTML, /<b>1<\/b> не начинали/);
    } else assert.match(box.innerHTML, /<b>2<\/b> не начинали/);
  }

  console.log("Проверки доски пройдены: таблица, сессии, Москва, исключение руководителя в 5 состояниях и 4 источниках.");
})().catch((e) => { console.error(e); process.exit(1); });
