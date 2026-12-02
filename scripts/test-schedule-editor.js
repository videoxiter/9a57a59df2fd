/* Запуск из корня проекта: node scripts/test-schedule-editor.js */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync("assets/js/main.js", "utf8");
const calendarContext = { window: {} };
vm.runInNewContext(fs.readFileSync("assets/js/calendar.js", "utf8"), calendarContext);
const calendar = calendarContext.window.OTP_CALENDAR;
const occasions = [{ name: "Тест <script>", birthday: "12-02", started: "2025-12-02" }];
assert.equal(calendar.events(new Date(2026, 11, 2), occasions).length, 2);
assert.ok(calendar.html(new Date(2026, 11, 2), occasions).includes("&lt;script&gt;"));
assert.ok(calendar.html(new Date(2026, 11, 2), occasions).includes("1 год"));
assert.ok(calendar.html(new Date(2026, 0, 1), []).includes("Новый год"));
assert.equal(calendar.html(new Date(2026, 10, 30), []), "");
assert.match(calendar.html(new Date(2026, 11, 31), []), /🎄.*Канун Нового года/);
assert.doesNotMatch(calendar.html(new Date(2026, 11, 30), []), /🎄/);
const legend = calendar.scheduleLegend();
for (const code of ["1", "2", "3", "I", "II", "III", "Ср", "Т", "Д", "В", "О", "Б", "У", "Я", "НВ", "X", "К", "С", "2Р", "3Р"]) {
  assert.ok(legend.includes(`<b>${code}</b>`), `В памятке отсутствует код ${code}`);
}
for (const time of ["05:00–10:00", "08:00–13:00", "10:00–15:00"]) assert.ok(legend.includes(time));
const start = source.indexOf("  const escNow = (s)", source.indexOf("/* ---------------- v22:"));
const end = source.indexOf("  async function initStaffPage()", start);
const profileSource = fs.readFileSync("assets/js/profile.js", "utf8");
const lineStart = profileSource.indexOf("  function lineOn(");
const lineEnd = profileSource.indexOf("  const shiftBadge", lineStart);
const lineContext = {
  SCHED: { months: { "2026-12": { lines: {
    "L1.1": { title: "Ручное назначение", labels: ["05.12 - 05.12"], weeks: [["Тест"]] },
  } } } },
  isoOf: () => "2026-12",
  shiftOn: () => null,
  samePerson: (left, right) => left === right,
};
vm.runInNewContext(profileSource.slice(lineStart, lineEnd), lineContext);
assert.equal(lineContext.lineOn("Тест", new Date(2026, 11, 5)).id, "L1.1");
lineContext.shiftOn = () => ({ approvedDayoff: true });
assert.equal(lineContext.lineOn("Тест", new Date(2026, 11, 5)), null);
lineContext.shiftOn = () => null;
lineContext.SCHED.months["2026-12"].lines["L1.1"].labels = ["01.12 - 06.12"];
assert.equal(lineContext.lineOn("Тест", new Date(2026, 11, 5)), null);

function element() {
  return {
    dataset: {}, listeners: {}, html: "", value: "", hidden: false,
    set innerHTML(html) { this.html = html; },
    get innerHTML() { return this.html; },
    addEventListener(event, listener) { this.listeners[event] = listener; },
    setAttribute(name, value) { this[name] = value; },
    replaceChildren() { this.html = ""; },
    querySelectorAll() { return []; },
  };
}

async function setup({ answers = [], previous = null, currentCell = null, previousMonth = "2026-11", targetMonth = "", imported = {}, vacations = [], flags = [], occasions = {}, missing = [], confirm = () => true } = {}) {
  const ids = new Map();
  const testCell = Object.assign(element(), { dataset: { slug: "profile-agarov", day: "8" } });
  const testLineCell = Object.assign(element(), { dataset: { slug: "profile-agarov", day: "8" } });
  const symbolButtons = ["2", "3", "В", "Т", "I"].map((symbol) => Object.assign(element(), {
    getAttribute: () => symbol, hasAttribute: () => true, classList: { toggle() {} },
  }));
  const select = (id) => {
    if (!ids.has(id)) ids.set(id, Object.assign(element(), { querySelector: select }));
    return ids.get(id);
  };
  select("#sp-answers").hidden = true;
  select("#sch-wrap").querySelectorAll = (selector) => selector === ".sch-cell" ? [testCell] : [];
  select("#sch-line-calendar").querySelectorAll = (selector) => selector === ".sch-line-cell" ? [testLineCell] : [];
  const host = Object.assign(element(), { appendChild() {}, insertAdjacentHTML() {} });
  ids.set("#schedule-app", host);
  let saved, summary;
  const data = {
    employees: ["frolov", "bolgov", "zavyalov", "yakovlev", "melnikov", "pestovsky", "yuryev",
      "eliseev", "agarov", "vtorygin", "khasanov", "pospelova", "another"].map((id) => ({
      id: "profile-" + id, slug: id, fullName: "Сотрудник " + id,
    })),
    schedule: { months: imported },
  };
  const auth = {
    token: () => "test-admin",
    staffList: async () => [],
    scheduleGet: async (month) => ({ ok: true, schedule: month === previousMonth && previous ? { cell: previous }
      : month === "2026-12" && currentCell ? { cell: currentCell } : null }),
    scheduleSave: async (_month, cell) => { saved = cell; return { ok: true }; },
    schedulePublish: async (_month, cell) => { saved = cell; return { ok: true, version: 1 }; },
    pollSummary: async (id) => { summary = id; return { ok: true, list: answers, missing }; },
    vacationsGet: async () => ({ ok: true, list: vacations }),
    flagsGet: async () => ({ ok: true, list: flags }),
    acksList: async () => ({ ok: true }),
    tasksRecent: async () => ({ ok: true }),
    profileGet: async () => ({ ok: true, payload: { scheduleOccasions: occasions } }),
  };
  const doc = {
    getElementById: (id) => select("#" + id),
    createElement: () => Object.assign(element(), { querySelector: select,
      querySelectorAll: (selector) => selector.startsWith(".sch-sym") ? symbolButtons : [] }),
  };
  class TestDate extends Date {
    constructor(...args) { super(...(args.length ? args : [2026, 10, 30])); }
  }
  const isoOf = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
  const context = { document: doc, window: { OTP_DATA: data, OTP_AUTH: auth, OTP_CALENDAR: calendar, confirm }, $: select, Date: TestDate, isoOf,
    WD_SHORT: ["вс", "пн", "вт", "ср", "чт", "пт", "сб"],
    WD_FULL: ["воскресенье", "понедельник", "вторник", "среда", "четверг", "пятница", "суббота"] };
  const exposed = await vm.runInNewContext(source.slice(start, end)
    + "\ninitSchedulePage().then(() => ({ schDayLines, schTotals, schWorkingWeeks, schMonthDays, schCanThird, schCanWeekend }));", context);
  await new Promise(setImmediate); // автоматическая первоначальная загрузка редактора
  select("#sch-month").value = targetMonth;
  const click = async (id) => select("#" + id).listeners.click();
  const auto = async () => { await click("sch-auto"); await click("sch-auto-run"); await click("sch-save"); return saved; };
  return { auto, click, select, testCell, testLineCell, chooseSymbol: (value) =>
    symbolButtons.find((button) => button.getAttribute() === value).listeners.click(),
    saved: () => saved, summary: () => summary, auth, ...exposed };
}

const answer = (slug, answers) => ({ emp_slug: slug, fio: slug, answers });
const at = (plan, slug, day) => plan["profile-" + slug][day];
const shiftsOn = (plan, day, symbol) => Object.values(plan).filter((row) => row[day] === symbol).length;

(async () => {
  const dated = [5, 6, 12, 13, 19];
  const { auto, click, select, summary, schDayLines, schTotals, schWorkingWeeks, schCanThird, testCell, testLineCell, saved } = await setup({
    previous: { "profile-frolov": { 30: "3" }, pospelova: { 30: "3" }, yakovlev: { 30: "3" },
      eliseev: { 30: "3" }, zavyalov: { 30: "1" } },
    answers: [
      answer("pestovsky", { off_dates: [2], third_weeks: [7,14,21,28] }),
      answer("agarov", { weekend_dates: [5], weekend_times: { 5: "05:00" } }),
      ...["pospelova", "yakovlev", "frolov", "zavyalov"].map((slug) =>
        answer(slug, { third_weeks: [7,14,21,28] })),
      answer("bolgov", { third_weeks: [7,14,21,28], weekend_dates: dated, weekend_time: "05:00", weekend_times: { 5: "08:00" },
        comment: "<b>Смены</b>\n" + "длинный комментарий ".repeat(10) }),
      answer("profile-another", { third_weeks: [7, 14, 21, 28], weekend_dates: [31], weekend_times: { 31: "10:00" } }),
    ],
    vacations: [{ emp_slug: "pestovsky", from_day: 3, to_day: 3 }],
    flags: [{ day: 24, kind: "holiday" }],
    occasions: { frolov: { birthday: "12-01", started: "2024-12-01" } },
    missing: ["Не ответил"],
  });
  const plan = await auto();
  assert.match(select("#sch-wrap").html, /31<span class="schedule-eve"/);
  assert.equal(plan.__assignments["1"]["L1.2 (3-я смена)"][0], "profile-eliseev");
  assert.ok(Object.values(plan.__assignments).every((day) => day["L1.2"].length === 0), "Обычная L1.2 назначается вручную");
  assert.equal(plan.__assignments["28"]["L1.2 (3-я смена)"][0], "profile-vtorygin");
  assert.equal(plan.__assignments["1"]["L2.2"][0], "profile-pestovsky");
  assert.ok(plan.__assignments["1"]["L2.1"].includes("profile-pestovsky"));
  assert.ok(Object.values(plan.__assignments["5"]).every((names) => names.length === 0));
  assert.match(select("#sch-line-calendar").html, /Линии|L2.2/);
  assert.match(select("#sch-line-summary").html, /Линии по рабочим неделям/);
  assert.equal(at(plan, "frolov", 1), "2");
  assert.ok(!["1", "3"].includes(at(plan, "frolov", 4)));
  for (const day of [1,2,3,4]) assert.equal(at(plan, "eliseev", day), "3");
  assert.equal(at(plan, "pestovsky", 2), "X");
  assert.equal(at(plan, "pestovsky", 3), "О");
  assert.equal(at(plan, "yuryev", 2), "2");
  assert.equal(at(plan, "yuryev", 3), "2");
  assert.equal(at(plan, "pestovsky", 28), "2");
  assert.equal(at(plan, "zavyalov", 28), "1");
  for (const day of [28,29,30]) assert.equal(at(plan, "vtorygin", day), "3");
  for (const slug of ["pospelova", "yakovlev", "frolov", "bolgov", "pestovsky", "zavyalov"]) {
    assert.ok(Object.values(plan["profile-" + slug]).every((v) => v !== "3"), slug + " не допущен к L1.2");
  }
  assert.equal(schCanThird({ slug: "cb3d9562760a", alias: "cb3d9562760a", fio: "Яковлев Евгений Евгеньевич" }), false);
  assert.equal(schCanThird({ slug: "d2b44b366961", fio: "Поспелова Екатерина Васильевна" }), false);
  assert.equal(at(plan, "bolgov", 5), "II");
  assert.equal(at(plan, "another", 31), "III");
  assert.ok(!["I", "II"].includes(at(plan, "bolgov", 6)));
  assert.equal(dated.filter((d) => ["I", "II"].includes(at(plan, "bolgov", d))).length, 3);
  assert.ok(Object.values(plan["profile-zavyalov"]).every((v) => ["В", "1", "I"].includes(v)));
  for (const slug of ["frolov", "bolgov"]) {
    assert.ok(Object.values(plan["profile-" + slug]).every((v) => !["1", "3", "Т"].includes(v)));
  }
  assert.ok(Object.values(plan).every((row) => Object.values(row).every((v) => v !== "Т")));
  assert.match(select("#sch-wrap").html, /Всего<\/th><th scope="col">Будни<\/th>/);
  for (const d of [5, 6, 12, 13, 19, 20, 26, 27, 31]) {
    assert.equal(shiftsOn(plan, d, "I"), 1, `05:00, ${d}`);
    assert.equal(shiftsOn(plan, d, "II"), 1, `08:00, ${d}`);
  }
  for (const d of [1, 2, 3, 4, 7, 8, 9, 10, 11, 14, 15, 16, 17, 18, 21, 22, 23, 25, 28, 29, 30]) {
    assert.equal(shiftsOn(plan, d, "1"), 1, `смена 1, ${d}`);
    assert.ok(shiftsOn(plan, d, "3") >= 1, `смена 3, ${d}`);
  }
  for (const [slug, row] of Object.entries(plan)) {
    for (const day of [1,2,3,4,7,8,9,10,11,14,15,16,17,18,21,22,23,25,28,29,30]) {
      assert.ok(!["В", "I", "II", "III"].includes(row[day]), `${slug}: будний день ${day}`);
    }
    for (let day=2; day<=31; day++) {
      assert.ok(!(["I","II","III"].includes(row[day]) && ["I","II","III"].includes(row[day-1])),
        `${slug}: соседние выходные смены ${day-1} и ${day}`);
    }
  }
  for (const week of [[1,2,3,4],[7,8,9,10,11],[14,15,16,17,18],[21,22,23,25],[28,29,30]]) {
    const teams = week.map((day) => Object.keys(plan).filter((slug) => plan[slug][day] === "3").join(","));
    assert.ok(teams.every((team) => team === teams[0]), "3-я смена должна сохранять состав недели");
  }
  assert.equal(shiftsOn(plan, 24, "1"), 0);
  assert.match(select("#sch-wrap").html, /sch-weekday">вт/);
  assert.match(select("#sch-wrap").html, /is-holiday/);
  assert.match(select("#sch-wrap").html, /День рождения/);
  assert.match(select("#sch-wrap").html, /Годовщина работы — 2 года/);
  assert.equal(select("#sp-answers").hidden, true);
  await click("sp-view-answers");
  assert.equal(summary(), "p-2026-12");
  assert.equal(select("#sp-view-answers")["aria-expanded"], "true");
  const questions = select("#sp-answers").html;
  assert.equal((questions.match(/<caption>/g) || []).length, 5);
  assert.match(questions, /05\.12 в 08:00, 06\.12 в 05:00/);
  assert.match(questions, /&lt;b&gt;Смены&lt;\/b&gt;/);
  assert.ok(questions.includes("длинный комментарий ".repeat(10)));
  assert.match(questions, /Не ответил/);
  await click("sp-view-answers");
  assert.equal(select("#sp-answers").html, "");

  const roster = ["pestovsky", "yuryev", "eliseev", "agarov", "vtorygin", "khasanov"].map((slug) => ({ slug }));
  const resolveLines = (emps) => schDayLines(emps, () => "2", (line) => line.need, () => null);
  const lines = resolveLines(roster);
  assert.equal(lines.get("L2.2")[0].slug, "pestovsky");
  assert.ok(lines.get("L2.1").some((e) => e.slug === "pestovsky"));
  assert.ok(lines.get("L1.1").every((e) => !lines.get("L2.1").includes(e)));
  assert.equal(resolveLines(roster.slice(1)).get("L2.2")[0].slug, "yuryev");
  const counts = schTotals(["1", "2", "3", "I", "II", "III", "2Р", "3Р", "В", "Т"]);
  assert.equal(counts.total, 9);
  assert.equal(counts.weekday, 4);
  assert.equal(counts.weekend, 5);
  assert.equal(schTotals(["Т", "Ср", "Д", "К", "С", "Я", "У", "О", "В", "Б", "X", "Х", "НВ", ""]).total, 7);
  assert.equal(schWorkingWeeks("2026-12")[0].days.join(","), "1,2,3,4");
  assert.equal(schWorkingWeeks("2026-12").slice(-1)[0].days.join(","), "28,29,30,31");
  const oldWeekend = at(plan, "agarov", 12);
  select("#sch-fill-period").listeners.change({ target: { value: "7" } });
  testCell.listeners.click();
  await click("sch-save");
  for (const day of [7,8,9,10,11]) assert.equal(at(saved(), "agarov", day), "2");
  assert.equal(at(saved(), "agarov", 12), oldWeekend);
  await click("sch-undo");
  await click("sch-save");
  assert.equal(JSON.stringify(saved()), JSON.stringify(plan));
  select("#sch-line-tools").listeners.click({ target: { closest: () => ({ dataset: { line: "L1.1" } }) } });
  for (const day of [7,8,9,10,11]) assert.ok(plan.__assignments[day]["L1.1"].includes("profile-agarov"));
  testLineCell.listeners.click();
  await click("sch-save");
  for (const day of [7,8,9,10,11]) assert.ok(!saved().__assignments[day]["L1.1"].includes("profile-agarov"));
  assert.equal(saved().__assignments["7"]["L2.2"][0], "profile-pestovsky");
  await click("sch-undo");
  await click("sch-save");
  assert.equal(JSON.stringify(saved()), JSON.stringify(plan));
  await click("sch-redo");
  await click("sch-save");
  assert.ok(!saved().__assignments["8"]["L1.1"].includes("profile-agarov"));
  const roundTrip = await setup({ currentCell: JSON.parse(JSON.stringify(saved())) });
  await roundTrip.click("sch-load");
  await roundTrip.click("sch-save");
  assert.equal(JSON.stringify(roundTrip.saved()), JSON.stringify(saved()));
  roundTrip.testCell.listeners.click();
  await roundTrip.click("sch-save");
  assert.equal(JSON.stringify(roundTrip.saved()), JSON.stringify(saved()));
  const beforeShiftChange = JSON.stringify(roundTrip.saved().__assignments["8"]["L2.2"]);
  roundTrip.chooseSymbol("3");
  roundTrip.testCell.listeners.click();
  await roundTrip.click("sch-save");
  assert.ok(roundTrip.saved().__assignments["8"]["L1.2 (3-я смена)"].includes("profile-agarov"));
  assert.ok(!roundTrip.saved().__assignments["8"]["L1.1"].includes("profile-agarov"));
  assert.equal(JSON.stringify(roundTrip.saved().__assignments["8"]["L2.2"]), beforeShiftChange);

  const thirdEdit = await setup({ currentCell: {
    "profile-agarov": { 7: "2", 8: "2", 9: "2", 10: "2", 11: "2", 12: "II" },
    "profile-yuryev": { 8: "2" }, __exchange_revision: "keep-me",
    __assignments: Object.fromEntries([7,8,9,10,11].map(day => [day, { "L1.1": ["profile-agarov", "profile-yuryev"] }])),
  } });
  thirdEdit.select("#sch-fill-period").listeners.change({ target: { value: "7" } });
  thirdEdit.chooseSymbol("3");
  thirdEdit.testCell.listeners.click();
  await thirdEdit.click("sch-save");
  for (const day of [7,8,9,10,11]) {
    assert.equal(at(thirdEdit.saved(), "agarov", day), "3");
    assert.deepEqual(Array.from(thirdEdit.saved().__assignments[day]["L1.2 (3-я смена)"]), ["profile-agarov"]);
    assert.deepEqual(Array.from(thirdEdit.saved().__assignments[day]["L1.1"]), ["profile-yuryev"]);
  }
  assert.equal(at(thirdEdit.saved(), "agarov", 12), "II");
  assert.equal(thirdEdit.saved().__exchange_revision, "keep-me");
  const thirdSnapshot = JSON.stringify(thirdEdit.saved());
  await thirdEdit.click("sch-undo");
  await thirdEdit.click("sch-save");
  assert.equal(at(thirdEdit.saved(), "agarov", 8), "2");
  assert.ok(thirdEdit.saved().__assignments[8]["L1.1"].includes("profile-agarov"));
  await thirdEdit.click("sch-redo");
  await thirdEdit.click("sch-save");
  assert.equal(JSON.stringify(thirdEdit.saved()), thirdSnapshot);
  thirdEdit.chooseSymbol("2");
  thirdEdit.testCell.listeners.click();
  await thirdEdit.click("sch-save");
  assert.ok(!thirdEdit.saved().__assignments[8]["L1.2 (3-я смена)"].includes("profile-agarov"));
  assert.match(thirdEdit.select("#sch-line-review-list").html, /рабочая смена без назначенных линий/);
  const staleThird = await setup({ currentCell: {
    "profile-agarov": {8: "3"}, "profile-yuryev": {8: "2"},
    __assignments: {8: {"L1.1": ["profile-agarov"], "L1.2 (3-я смена)": ["profile-yuryev"]}},
  } });
  assert.equal(staleThird.select("#sch-line-review").hidden, false);
  assert.match(staleThird.select("#sch-line-review-list").html, /смена 3 без|без смены 3/);
  assert.match(staleThird.select("#sch-line-calendar").html, /sch-line-review/);
  staleThird.testCell.dataset.day = "8";
  staleThird.chooseSymbol("3");
  staleThird.testCell.listeners.click();
  await staleThird.click("sch-save");
  assert.ok(staleThird.saved().__assignments[8]["L1.2 (3-я смена)"].includes("profile-agarov"));
  assert.ok(!staleThird.saved().__assignments[8]["L1.1"].includes("profile-agarov"));
  const staleReload = await setup({currentCell: JSON.parse(JSON.stringify(thirdEdit.saved()))});
  assert.match(staleReload.select("#sch-line-review-list").html, /рабочая смена без назначенных линий/);

  const forced = await setup({
    imported: { "2026-11": { shifts: { "Сотрудник frolov": { 30: { sym: "3" } } } } },
    answers: [answer("zavyalov", { off_dates: [28] })],
  });
  const fallback = await forced.auto();
  assert.equal(at(fallback, "frolov", 1), "2");
  assert.equal(at(fallback, "zavyalov", 28), "X");
  assert.equal(shiftsOn(fallback, 28, "1"), 1);
  assert.equal(shiftsOn(fallback, 28, "3"), 1);
  assert.match(forced.select("#sch-report-list").html, /28-е: смена «1» — назначен на замену/);
  assert.match(forced.select("#sch-report-list").html, /28-е: 3-я смена — назначен без пожелания/);
  const boundary = await setup({
    targetMonth: "2026-02", previousMonth: "2026-01", previous: { bolgov: { 31: "I" } },
    answers: [answer("bolgov", { weekend_dates: [1], weekend_time: "05:00" })],
  });
  const february = await boundary.auto();
  assert.ok(!["I","II","III"].includes(at(february, "bolgov", 1)));
  assert.ok(boundary.schMonthDays("2026-01").find((d) => d.d === 9).holiday);
  assert.ok(boundary.schMonthDays("2026-03").find((d) => d.d === 9).holiday);
  assert.ok(boundary.schMonthDays("2026-05").find((d) => d.d === 11).holiday);
  assert.ok(boundary.schMonthDays("2027-02").find((d) => d.d === 22).holiday);
  const pinnedAbsent = await setup({
    vacations: [{ emp_slug: "vtorygin", from_day: 29, to_day: 29 }],
  });
  const replacement = await pinnedAbsent.auto();
  assert.equal(at(replacement, "vtorygin", 28), "3");
  assert.equal(at(replacement, "vtorygin", 29), "О");
  assert.equal(at(replacement, "vtorygin", 30), "3");
  assert.equal(shiftsOn(replacement, 29, "3"), 1);
  assert.match(pinnedAbsent.select("#sch-report-list").html, /29-е: 3-я смена — замена отсутствующего сотрудника недели/);
  const noAllowed = await setup({
    vacations: ["melnikov", "yuryev", "eliseev", "agarov", "vtorygin", "khasanov", "another"].map((slug) =>
      ({ emp_slug: slug, from_day: 1, to_day: 31 })),
  });
  const emptyThird = await noAllowed.auto();
  assert.ok(Object.values(emptyThird).every((row) => !Object.values(row).includes("3")));
  assert.match(noAllowed.select("#sch-report-list").html, /нет доступного сотрудника на 3-ю смену/);
  const conflict = await setup({ currentCell: {
    "profile-yuryev": {1: "2"}, __assignments: {1: {"L1.1": [], "L2.1": []}},
  } });
  await conflict.click("sch-load");
  conflict.testLineCell.dataset = { slug: "profile-yuryev", day: "1" };
  const pickLine = (name) => conflict.select("#sch-line-tools").listeners.click({
    target: { closest: () => ({ dataset: { line: name } }) },
  });
  pickLine("L2.1");
  conflict.testLineCell.listeners.click();
  pickLine("L1.1");
  conflict.testLineCell.listeners.click();
  await conflict.click("sch-save");
  assert.ok(conflict.saved().__assignments["1"]["L1.1"].includes("profile-yuryev"));
  assert.ok(conflict.saved().__assignments["1"]["L2.1"].includes("profile-yuryev"));
  pickLine("L2.1");
  conflict.testLineCell.listeners.click();
  await conflict.click("sch-save");
  assert.ok(!conflict.saved().__assignments["1"]["L2.1"].includes("profile-yuryev"));
  assert.ok(conflict.saved().__assignments["1"]["L1.1"].includes("profile-yuryev"));
  const rest = await setup({
    answers: [
      answer("yakovlev", { weekend_dates: [5,6,31], weekend_times: { 5: "05:00", 6: "08:00", 31: "10:00" } }),
      answer("agarov", { off_dates: [5,6,31], weekend_dates: [5,6,31] }),
    ],
  });
  const restPlan = await rest.auto();
  for (const day of [5,6,12,13,19,20,26,27,31]) assert.equal(at(restPlan, "yakovlev", day), "В");
  for (const day of [5,6,31]) assert.equal(at(restPlan, "agarov", day), "В");
  assert.equal(rest.schCanWeekend({ slug: "cb3d9562760a", fio: "Яковлев Евгений Евгеньевич" }), false);
  const oldRest = await setup({ currentCell: {
    "profile-yakovlev": { "1": "2", "5": "I", "6": "2", "31": "III" },
    "profile-agarov": { "1": "X", "5": "X", "6": "X", "31": "X" },
    "profile-pestovsky": { "5": "О", "6": "Б" },
  } });
  await oldRest.click("sch-load");
  await oldRest.click("sch-save");
  assert.equal(at(oldRest.saved(), "yakovlev", 5), "I");
  assert.equal(at(oldRest.saved(), "yakovlev", 6), "2");
  assert.equal(at(oldRest.saved(), "yakovlev", 31), "III");
  for (const day of [5,6,31]) assert.equal(at(oldRest.saved(), "agarov", day), "X");
  assert.equal(at(oldRest.saved(), "yakovlev", 1), "2");
  assert.equal(at(oldRest.saved(), "agarov", 1), "X");
  assert.equal(at(oldRest.saved(), "pestovsky", 5), "О");
  assert.equal(at(oldRest.saved(), "pestovsky", 6), "Б");
  const tania = await setup({ currentCell: {
    "profile-melnikov": { 1: "2", 2: "2", 3: "2", 4: "2" },
    "profile-frolov": { 1: "2" },
    "__assignments": Object.fromEntries([1,2,3,4].map(day => [day, {
      L0: day === 1 ? ["profile-frolov"] : [],
      "L2.1": ["profile-melnikov"], "L2.3": ["profile-melnikov"], "L2.4": ["profile-melnikov"],
    }])),
  } });
  await tania.click("sch-load");
  tania.select("#sch-fill-period").listeners.change({ target: { value: "0" } });
  tania.testCell.dataset = { slug: "profile-melnikov", day: "1" };
  tania.chooseSymbol("Т");
  tania.testCell.listeners.click();
  await tania.click("sch-save");
  for (const day of [1,2,3,4]) {
    assert.equal(at(tania.saved(), "melnikov", day), "Т");
    for (const line of ["L2.1", "L2.3", "L2.4"]) {
      assert.ok(tania.saved().__assignments[day][line].includes("profile-melnikov"));
    }
  }
  assert.deepEqual(Array.from(tania.saved().__assignments[1].L0), ["profile-frolov"]);
  tania.testCell.dataset = { slug: "profile-frolov", day: "1" };
  tania.testCell.listeners.click();
  await tania.click("sch-save");
  assert.equal(at(tania.saved(), "frolov", 1), "Т");
  assert.ok(tania.saved().__assignments[1].L0.includes("profile-frolov"));
  assert.match(tania.select("#sch-msg").textContent || "", /Сохранено/);
  tania.testCell.dataset = { slug: "profile-melnikov", day: "1" };
  tania.chooseSymbol("2");
  tania.testCell.listeners.click();
  await tania.click("sch-save");
  assert.equal(at(tania.saved(), "melnikov", 1), "2");
  assert.ok(tania.saved().__assignments[1]["L2.4"].includes("profile-melnikov"));
  await tania.click("sch-undo");
  await tania.click("sch-save");
  assert.equal(at(tania.saved(), "melnikov", 1), "Т");
  const taniaReload = await setup({ currentCell: tania.saved() });
  await taniaReload.click("sch-load");
  await taniaReload.click("sch-save");
  assert.ok(taniaReload.saved().__assignments[1]["L2.4"].includes("profile-melnikov"));
  const importedTania = await setup({ currentCell: { "profile-melnikov": { 1: "Т" } } });
  await importedTania.click("sch-load");
  await importedTania.click("sch-save");
  assert.ok(importedTania.saved().__assignments[1]["L2.3"].includes("profile-melnikov"));
  tania.testLineCell.dataset = { slug: "profile-melnikov", day: "1" };
  tania.select("#sch-line-tools").listeners.click({ target: { closest: () => ({ dataset: { line: "L2.3" } }) } });
  tania.testLineCell.listeners.click();
  await tania.click("sch-save");
  assert.ok(!tania.saved().__assignments[1]["L2.3"].includes("profile-melnikov"));
  tania.testLineCell.listeners.click();
  await tania.click("sch-save");
  assert.ok(tania.saved().__assignments[1]["L2.3"].includes("profile-melnikov"));
  const manual = await setup({ currentCell: {
    "profile-zavyalov": {1: "1"}, "profile-frolov": {1: "2"}, "profile-yakovlev": {5: "В"},
  } });
  await manual.click("sch-load");
  assert.match(manual.select("#sch-draft-status").textContent, /Черновик за 2026-12 загружен/);
  const manualLine = name => manual.select("#sch-line-tools").listeners.click({
    target: { closest: () => ({ dataset: { line: name } }) },
  });
  manual.testLineCell.dataset = {slug: "profile-zavyalov", day: "1"};
  manualLine("L1.1");
  manual.testLineCell.listeners.click();
  manualLine("L1.2");
  manual.testLineCell.listeners.click();
  await manual.click("sch-save");
  assert.equal(at(manual.saved(), "zavyalov", 1), "1");
  assert.ok(manual.saved().__assignments[1]["L1.1"].includes("profile-zavyalov"));
  assert.ok(manual.saved().__assignments[1]["L1.2"].includes("profile-zavyalov"));
  assert.ok(manual.saved().__assignments[1]["ночной"].includes("profile-zavyalov"));
  manual.testCell.dataset = {slug: "profile-frolov", day: "1"};
  manual.chooseSymbol("3");
  manual.testCell.listeners.click();
  manual.testLineCell.dataset = {slug: "profile-frolov", day: "1"};
  // Линия третьей смены уже перенесена выбором символа.
  manual.testCell.dataset = {slug: "profile-yakovlev", day: "5"};
  manual.chooseSymbol("I");
  manual.testCell.listeners.click();
  manual.testLineCell.dataset = {slug: "profile-yakovlev", day: "5"};
  manualLine("L1.1");
  manual.testLineCell.listeners.click();
  await manual.click("sch-check");
  assert.match(manual.select("#sch-report-list").html, /не допущен|ручное назначение/);
  await manual.click("sch-save");
  assert.equal(at(manual.saved(), "frolov", 1), "3");
  assert.equal(at(manual.saved(), "yakovlev", 5), "I");
  assert.ok(manual.saved().__assignments[1]["L1.2 (3-я смена)"].includes("profile-frolov"));
  assert.ok(manual.saved().__assignments[1]["L1.2"].includes("profile-zavyalov"));
  assert.ok(!manual.saved().__assignments[1]["L1.2"].includes("profile-frolov"));
  assert.ok(manual.saved().__assignments[5]["L1.1"].includes("profile-yakovlev"));
  assert.match(manual.select("#sch-draft-status").textContent, /выберите этот месяц — он загрузится автоматически/);
  await manual.click("sch-publish");
  assert.ok(manual.saved().__assignments[1]["L1.2 (3-я смена)"].includes("profile-frolov"));
  assert.match(manual.select("#sch-draft-status").textContent, /опубликован.*Загрузить черновик/);
  const restoredManual = await setup({ currentCell: JSON.parse(JSON.stringify(manual.saved())) });
  await restoredManual.click("sch-load");
  await restoredManual.click("sch-save");
  assert.equal(JSON.stringify(restoredManual.saved()), JSON.stringify(manual.saved()));
  const promptPriority = await setup({});
  await promptPriority.click("sch-save");
  const beforePrompt = JSON.stringify(promptPriority.saved());
  await promptPriority.click("sch-auto");
  assert.equal(promptPriority.select("#sch-auto-options").hidden, false);
  await promptPriority.click("sch-save");
  assert.equal(JSON.stringify(promptPriority.saved()), beforePrompt);
  await promptPriority.click("sch-auto-cancel");
  assert.equal(promptPriority.select("#sch-auto-options").hidden, true);
  await promptPriority.click("sch-save");
  assert.equal(JSON.stringify(promptPriority.saved()), beforePrompt);
  const prioritized = await setup({
    answers: [
      answer("agarov", { weekend_dates: [6], weekend_times: { 6: "05:00" }, third_weeks: [7] }),
      answer("another", { weekend_dates: [6], weekend_times: { 6: "05:00" }, third_weeks: [7] }),
    ],
  });
  const choosePriority = (app, value) => app.select("#sch-wish-priority").listeners.change({ target: { value } });
  choosePriority(prioritized, "profile-another");
  const priorityPlan = await prioritized.auto();
  assert.equal(prioritized.select("#sch-auto-options").hidden, true);
  assert.equal(priorityPlan.__wishPriority, "profile-another");
  assert.equal(at(priorityPlan, "another", 5), "В");
  assert.equal(at(priorityPlan, "another", 6), "I");
  for (const day of [7,8,9,10,11]) assert.equal(at(priorityPlan, "another", day), "3");
  assert.match(prioritized.select("#sch-report-list").html, /Приоритет пожеланий.*another/);
  const reloadPriority = await setup({ currentCell: priorityPlan });
  await reloadPriority.click("sch-load");
  assert.equal(reloadPriority.select("#sch-wish-priority").value, "profile-another");
  choosePriority(reloadPriority, "");
  assert.equal(reloadPriority.select("#sch-wish-priority").value, "");
  await reloadPriority.click("sch-undo");
  assert.equal(reloadPriority.select("#sch-wish-priority").value, "profile-another");
  const blockedPriority = await setup({
    answers: [answer("another", { weekend_dates: [6], third_weeks: [7] })],
    vacations: [{ emp_slug: "another", from_day: 6, to_day: 11 }],
  });
  choosePriority(blockedPriority, "profile-another");
  const blockedPriorityPlan = await blockedPriority.auto();
  for (const day of [6,7,8,9,10,11]) assert.equal(at(blockedPriorityPlan, "another", day), "О");
  assert.match(blockedPriority.select("#sch-report-list").html, /пожелание.*another.*не выполнено/);
  const withoutShifts = await setup({
    answers: [answer("another", { weekend_none: true, third_none: true })],
  });
  choosePriority(withoutShifts, "profile-another");
  const withoutPlan = await withoutShifts.auto();
  assert.ok(Object.values(withoutPlan["profile-another"]).every((shift) => !["I", "II", "III", "3"].includes(shift)));
  // Выбор месяца загружает его без отдельного нажатия кнопки.
  const months = await setup({ currentCell: { "profile-agarov": { 8: "Т" }, __exchange_revision: "keep-december" }, targetMonth: "2026-12" });
  assert.match(months.select("#sch-wrap").html, />Т</);
  const changeMonth = async (value) => {
    months.select("#sch-month").value = value;
    return months.select("#sch-month").listeners.change();
  };
  months.auth.scheduleGet = async (month) => ({ ok: true, schedule: month === "2027-01"
    ? { status: "published", version: 3, cell: { "profile-agarov": { 8: "3" }, __assignments: { 8: { "L2.1": ["profile-agarov"] } } } } : null });
  await changeMonth("2027-01");
  assert.match(months.select("#sch-draft-status").textContent, /Опубликованный график за 2027-01 загружен.*Версия 3/);
  await months.click("sch-save");
  assert.equal(at(months.saved(), "agarov", 8), "3");
  assert.ok(months.saved().__assignments[8]["L2.1"].includes("profile-agarov"));

  // Отмена переключения сохраняет правки и возвращает прежний месяц в поле.
  let confirmations = 0;
  const protectedDraft = await setup({ currentCell: { "profile-agarov": { 8: "2" } }, targetMonth: "2026-12", confirm: () => { confirmations++; return false; } });
  protectedDraft.chooseSymbol("Т");
  protectedDraft.testCell.listeners.click();
  protectedDraft.select("#sch-month").value = "2027-01";
  await protectedDraft.select("#sch-month").listeners.change();
  assert.equal(protectedDraft.select("#sch-month").value, "2026-12");
  await protectedDraft.click("sch-save");
  assert.equal(at(protectedDraft.saved(), "agarov", 8), "Т");
  assert.equal(confirmations, 1);
  protectedDraft.select("#sch-month").value = "2027-01";
  await protectedDraft.select("#sch-month").listeners.change();
  assert.equal(protectedDraft.select("#sch-month").value, "2027-01");
  assert.equal(confirmations, 1, "После сохранения подтверждение сброса не требуется");

  // Сбой не подменяет месяц или данные; новый пустой месяц очищает старый график.
  months.auth.scheduleGet = async () => { throw new Error("offline"); };
  await changeMonth("2027-02");
  assert.equal(months.select("#sch-month").value, "2027-01");
  assert.match(months.select("#sch-draft-status").textContent, /Не удалось загрузить график за 2027-02/);
  months.auth.scheduleGet = async () => ({ ok: true, schedule: null });
  await changeMonth("2027-02");
  await months.click("sch-save");
  assert.equal((months.saved()["profile-agarov"] || {})[8], undefined);

  // Быстрый A → B → A: старый ответ A не заменяет последний A.
  const pending = [];
  months.auth.scheduleGet = (month) => new Promise((resolve) => pending.push({ month, resolve }));
  const first = changeMonth("2026-12"), second = changeMonth("2027-01"), third = changeMonth("2026-12");
  pending[2].resolve({ ok: true, schedule: { cell: { "profile-agarov": { 8: "Т" }, __exchange_revision: "latest" } } });
  await third;
  pending[1].resolve({ ok: true, schedule: { cell: { "profile-agarov": { 8: "3" } } } });
  pending[0].resolve({ ok: true, schedule: { cell: { "profile-agarov": { 8: "1" } } } });
  await Promise.all([first, second]);
  await months.click("sch-save");
  assert.equal(at(months.saved(), "agarov", 8), "Т");
  assert.equal(months.saved().__exchange_revision, "latest");
  // Верхний месяц опроса связан с редактором; нативное input тоже загружает график.
  months.auth.scheduleGet = async () => ({ ok: true, schedule: { cell: { "profile-agarov": { 8: "3" } } } });
  months.select("#sp-month").value = "2027-01";
  await months.select("#sp-month").listeners.input();
  assert.equal(months.select("#sch-month").value, "2027-01");
  assert.match(months.select("#sch-draft-status").textContent, /2027-01 загружен/);
  await months.click("sch-save");
  assert.equal(at(months.saved(), "agarov", 8), "3");
  protectedDraft.testCell.listeners.click();
  protectedDraft.select("#sp-month").value = "2026-12";
  await protectedDraft.select("#sp-month").listeners.change();
  assert.equal(protectedDraft.select("#sp-month").value, "2027-01");
  assert.equal(protectedDraft.select("#sch-month").value, "2027-01");
  console.log("Автосборка и редактор: автоматическая загрузка месяца, правки, ошибка сети и быстрые переключения проверены.");
})().catch((error) => { console.error(error); process.exitCode = 1; });
