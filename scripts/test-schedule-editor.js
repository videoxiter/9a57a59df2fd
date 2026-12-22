/* Запуск из корня проекта: node scripts/test-schedule-editor.js */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync("assets/js/main.js", "utf8");
const calendarContext = { window: {} };
vm.runInNewContext(fs.readFileSync("assets/js/calendar.js", "utf8"), calendarContext);
const calendar = calendarContext.window.OTP_CALENDAR;
const officeTeam = ["Пестовский", "Юрьев", "Агарков", "Вторыгин", "Другой"]
  .map((name, id) => ({ id, name }));
const officeDays = Array.from({ length: 6 }, (_, index) => ({ day: index + 11, office: index < 5, wd: index + 1 }));
const officePlan = calendar.planWorkplaces(officeTeam, officeDays,
  (id, day) => !(id === 2 && day === 15), () => [4],
  (id, day) => (day === 11 && [0, 3].includes(id)) || (day === 15 && id === 1), 3);
assert.equal(officePlan.places[11].north.length, 3);
assert.equal(calendar.workplaceOf(officePlan.places, 11, 3), "remote");
assert.equal(calendar.workplaceOf(officePlan.places, 11, 4), "arkhangelsk");
assert.equal(officePlan.places[15].north.includes(2), false);
assert.equal(officePlan.places[16], undefined);
for (const day of [11, 12, 13, 14]) assert.equal(officePlan.places[day].north.length, 3);
assert.equal(new Set([11, 12, 13, 14].flatMap((day) => officeTeam.slice(0, 4)
  .filter(({ id }) => calendar.workplaceOf(officePlan.places, day, id) === "remote").map(({ id }) => id))).size, 1);
const januaryDays = [11,18,25].flatMap(start => Array.from({length: 5}, (_, i) =>
  ({day: start + i, office: true, wd: i + 1})));
const wishes = (id, day) => id === 1 || (id === 2 && [12,14,15,19,21,22,26,28,29].includes(day));
const weeklyPlan = calendar.planWorkplaces(officeTeam, januaryDays, () => true, () => [], wishes);
for (const {day} of januaryDays) {
  const away = day >= 18 && day <= 22 ? 2 : 1;
  assert.deepEqual(Array.from(weeklyPlan.places[day].north), [0,1,2,3].filter(id => id !== away));
}
const tenPlan = calendar.planWorkplaces(officeTeam, januaryDays, () => true, () => [4],
  wishes, 2, null, (id, day) => id === 4 || (day >= 18 && id === (day < 25 ? 1 : 3)));
for (const {day} of januaryDays) {
  assert.deepEqual(Array.from(tenPlan.places[day].arkhangelsk), []);
  if (day >= 18) assert.deepEqual(Array.from(tenPlan.places[day].north), day < 25 ? [0,2,3] : [0,1,2]);
}
const shortOffice = calendar.planWorkplaces(officeTeam, officeDays, id => id !== 2,
  () => [], () => false, null, null, id => id === 1);
assert.deepEqual(Array.from(shortOffice.places[11].north), [0,3]);
assert.ok(shortOffice.issues.some(issue => issue.includes("2 из 3")));
const northOwners = [{slug:"pestovsky"}, {slug:"yuryev"}];
const northRole = (ids, shift) => Array.from(calendar.fixedRoleAssignments(northOwners, "2027-01", 11,
  e => e.slug === "yuryev" ? shift : "2", () => true, true, [], ids)["ЦО-С"]);
assert.deepEqual(northRole(["yuryev"], "2"), ["yuryev"]);
assert.deepEqual(northRole(["yuryev"], "3"), []);
assert.deepEqual(northRole([], "2"), []);
const transitionPlan = calendar.planWorkplaces(officeTeam,
  [{ day: 1, wd: 4, office: true }, { day: 2, wd: 5, office: true }, { day: 5, wd: 1, office: true }],
  () => true, () => [], id => id === 1, undefined, 0);
assert.deepEqual(Array.from(transitionPlan.places[1].north), [1,2,3]);
assert.deepEqual(Array.from(transitionPlan.places[2].north), [1,2,3]);
assert.deepEqual(Array.from(transitionPlan.places[5].north), [0,2,3]);
assert.ok(officePlan.issues.some((issue) => issue.includes("11-е: Пестовский")));
assert.ok(officePlan.issues.some((issue) => issue.includes("15-е: Юрьев")));
assert.equal(calendar.hasWorkplace("О"), false);
const rotation = { 11: {north: [3,0,2]}, 12: {north: [3,0,1]}, 13: {north: [3,0,2]}, 18: {north: [0,2,3]} };
const beforeRotation = JSON.stringify(rotation);
const weeklyOffice = calendar.northWeekTable(officeTeam.slice().reverse(), [7,11,12,13,16,18], rotation,
  (id,d) => !(id === 1 && d === 18), "2027-01");
assert.match(weeklyOffice, /Северодвинск.*11\.01–13\.01/);
assert.match(weeklyOffice, /ЦО.*Пестовский<br>Юрьев \(12\)<br>Агарков \(11, 13\)<br>Вторыгин/);
assert.match(weeklyOffice, /Дистант.*Юрьев \(11, 13\)<br>Агарков \(12\)<\/td><td>—/);
assert.doesNotMatch(weeklyOffice, /Другой|07\.01|16\.01/);
assert.equal(JSON.stringify(rotation), beforeRotation);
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
  calendar,
  SCHED: { months: { "2026-12": { lines: {
    "OLD": { title: "Ручное назначение", labels: ["05.12 - 05.12"], weeks: [["Тест"]] },
  } } } },
  isoOf: () => "2026-12",
  shiftOn: () => null,
  samePerson: (left, right) => left === right,
};
vm.runInNewContext(profileSource.slice(lineStart, lineEnd), lineContext);
assert.equal(lineContext.lineOn("Тест", new Date(2026, 11, 5)).id, "OLD");
lineContext.shiftOn = () => ({ approvedDayoff: true });
assert.equal(lineContext.lineOn("Тест", new Date(2026, 11, 5)), null);
lineContext.shiftOn = () => null;
lineContext.SCHED.months["2026-12"].lines.OLD.labels = ["01.12 - 06.12"];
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

async function setup({ answers = [], previous = null, currentCell = null, previousMonth = "2026-11", targetMonth = "", imported = {}, vacations = [], flags = [], occasions = {}, missing = [], displayNames = {}, confirm = () => true } = {}) {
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
      id: "profile-" + id, slug: id, fullName: displayNames[id] || "Сотрудник " + id,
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
    profileGet: async () => ({ ok: true, payload: { scheduleOccasions: occasions, autoRules: { month: targetMonth, fixed: [] } } }),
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
    + "\ninitSchedulePage().then(() => ({ schDayLines, schTotals, schWorkingWeeks, schMonthDays, schCanThird, schCanWeekend, schPlanThirdWeeks }));", context);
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
  assert.equal(plan.__role_version, 1);
  assert.equal(plan.__assignments["1"]["С10"][0], "profile-eliseev");
  assert.equal(plan.__assignments["28"]["С10"][0], "profile-vtorygin");
  assert.deepEqual(Array.from(plan.__assignments["1"].RUK), ["profile-yakovlev"]);
  assert.deepEqual(Array.from(plan.__assignments["2"]["ЦО-С"]), ["profile-yuryev"]);
  assert.deepEqual(Array.from(plan.__assignments["1"]["КС"]), ["profile-pospelova"]);
  assert.equal(plan.__assignments["1"].OLD.length, 1);
  assert.ok(!plan.__assignments["1"].OLD.includes("profile-eliseev"));
  assert.deepEqual(Array.from(plan.__assignments["31"]["С10"]), []);
  assert.ok(Object.entries(plan).filter(([id]) => !id.startsWith("__")).every(([, row]) => !Object.values(row).includes("Т")));
  assert.ok(Object.values(plan.__assignments["5"]).every((names) => names.length === 0));
  assert.match(select("#sch-line-summary").html, /Роли по рабочим неделям/);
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
    assert.ok(Object.values(plan["profile-" + slug]).every((v) => !["1", "3"].includes(v)));
  }
  assert.equal(plan.__assignments[1].TN.length, 1);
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
  assert.equal((questions.match(/<caption>/g) || []).length, 8);
  assert.match(questions, /Без разницы/);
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
  select("#sch-line-tools").listeners.click({ target: { closest: () => ({ dataset: { line: "OLD" } }) } });
  testLineCell.dataset.slug = "profile-frolov";
  testLineCell.listeners.click();
  assert.match(select("#sch-line-review-list").html, /Фролову/);
  await click("sch-undo");
  testLineCell.dataset.slug = "profile-agarov";
  const hadOld = [7,8,9,10,11].every((day) => plan.__assignments[day].OLD.includes("profile-agarov"));
  testLineCell.listeners.click();
  await click("sch-save");
  for (const day of [7,8,9,10,11]) assert.equal(saved().__assignments[day].OLD.includes("profile-agarov"), !hadOld);
  for (const day of [7,8,9,10,11]) {
    const others = ids => Array.from(ids).filter(id => id !== "profile-agarov");
    assert.deepEqual(others(saved().__assignments[day].OLD), others(plan.__assignments[day].OLD));
  }
  await click("sch-undo");
  await click("sch-save");
  assert.equal(JSON.stringify(saved()), JSON.stringify(plan));
  const roundTrip = await setup({ currentCell: JSON.parse(JSON.stringify(saved())) });
  await roundTrip.click("sch-load");
  await roundTrip.click("sch-save");
  assert.equal(JSON.stringify(roundTrip.saved()), JSON.stringify(saved()));
  const december = await setup({ currentCell: {
    "profile-agarov": { 8: "2" }, __exchange_revision: "keep-me",
    __assignments: { 8: { "L1.1": ["profile-agarov"] } },
  } });
  assert.equal(december.saved(), undefined);
  assert.doesNotMatch(december.select("#sch-line-summary").html, /L1\.1/);
  december.select("#sch-line-tools").listeners.click({ target: { closest: () => ({ dataset: { line: "OLD" } }) } });
  december.testLineCell.listeners.click();
  await december.click("sch-save");
  assert.equal(at(december.saved(), "agarov", 8), "2");
  assert.deepEqual(Array.from(december.saved().__assignments[8].OLD), ["profile-agarov"]);
  assert.equal(december.saved().__exchange_revision, "keep-me");
  december.chooseSymbol("3");
  december.testCell.listeners.click();
  await december.click("sch-save");
  assert.ok(december.saved().__assignments[8]["С10"].includes("profile-agarov"));
  assert.ok(december.saved().__assignments[8].OLD.includes("profile-agarov"));
  await december.click("sch-undo");
  await december.click("sch-save");
  assert.equal(at(december.saved(), "agarov", 8), "2");
  assert.ok(!december.saved().__assignments[8]["С10"].includes("profile-agarov"));
  const absences = await setup({ currentCell: {
    "profile-agarov": { 1: "О", 2: "Б", 3: "X", 4: "НВ", 5: "В", 7: "У", 8: "2", 9: "2" },
    __role_version: 1, __assignments: { 1: { SV: ["profile-agarov"] } },
  }, imported: { "2026-12": { shifts: { "Сотрудник agarov": { 9: { approvedDayoff: true } } } } },
  vacations: [{ emp_slug: "profile-agarov", from_day: 10, to_day: 10 }], });
  const cells = () => absences.select("#sch-line-calendar").html;
  for (const [day, label] of [[1, "Отпуск"], [2, "Больничный"], [3, "Отгул за свой счёт"],
    [4, "Отгул с отработкой"], [5, "Выходной"], [7, "Учебный отпуск"], [9, "Подтверждённый отгул"], [10, "Отпуск"]]) {
    assert.match(cells(), new RegExp(String.raw`data-slug="profile-agarov" data-day="${day}"\s+aria-label="[^"]*${label}`));
  }
  assert.match(cells(), /О · Отпуск<\/span><span>SV<\/span>/);
  assert.match(cells(), /data-slug="profile-agarov" data-day="8"\s+aria-label="[^"]*роли не назначены/);
  absences.chooseSymbol("В");
  absences.testCell.listeners.click();
  assert.match(cells(), /data-slug="profile-agarov" data-day="8"\s+aria-label="[^"]*Выходной/);
  await absences.click("sch-undo");
  assert.match(cells(), /data-slug="profile-agarov" data-day="8"\s+aria-label="[^"]*роли не назначены/);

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
  assert.ok("L1.1" in february.__assignments[2], "Исторический график сохраняет линии");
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
  assert.equal(rest.schCanWeekend({ slug: "d2b44b366961" }), false);
  assert.equal(rest.schCanWeekend({ slug: "pospelova" }), false);
  assert.equal(rest.schCanWeekend({ fio: "Поспелова Екатерина" }), false);
  assert.equal(rest.schCanWeekend({ slug: "melnikov" }), true);
  const custom = await setup({ targetMonth: "2027-01", previousMonth: "2026-12",
    answers: [answer("khasanov", { weekend_none: true }),
      answer("frolov", { weekend_dates: [30], weekend_time: "08:00" })] });
  const rules = { month: "2027-01", fixed: [
    { day: 17, time: "05:00", id: "profile-khasanov" },
    { day: 30, time: "05:00", id: "profile-frolov" },
    { day: 30, time: "08:00", id: "profile-vtorygin" },
  ], people: {
    "profile-vtorygin": { maximum: 1 }, "profile-khasanov": { maximum: 1, allowWeekend: true },
    "profile-melnikov": { leave: 20, makeup: 31 }, "profile-frolov": { extraTime: "05:00" },
  }};
  custom.auth.profileGet = async () => ({ ok: true, payload: { autoRules: rules } });
  const customPlan = await custom.auto();
  assert.equal(at(customPlan, "khasanov", 17), "I");
  assert.equal(at(customPlan, "vtorygin", 30), "II");
  assert.equal(at(customPlan, "frolov", 30), "I");
  assert.doesNotMatch(custom.select("#sch-report-list").html, /30-е: выходная смена 05:00/);
  assert.equal(schTotals(Object.values(customPlan["profile-vtorygin"])).weekend, 1);
  assert.equal(at(customPlan, "melnikov", 20), "НВ");
  assert.equal(at(customPlan, "melnikov", 31), "Я");
  assert.ok(!Object.values(customPlan.__assignments[20]).flat().includes("profile-melnikov"));
  // Сравниваем с расчётом без закреплений, включая отработку и обе смены 7-го.
  rules.thirdWeeks = { 11: "profile-khasanov", 18: "profile-yuryev", 25: "profile-vtorygin" };
  const pinnedPlan = await custom.auto();
  for (const [start, id] of Object.entries(rules.thirdWeeks)) {
    for (let d = +start; d < +start + 5; d++) {
      assert.equal(pinnedPlan[id][d], "3");
      assert.equal(shiftsOn(pinnedPlan, d, "3"), 1);
      assert.deepEqual(Array.from(pinnedPlan.__assignments[d]["С10"]), [id]);
    }
  }
  for (const start of [11,18,25]) {
    const week = Array.from({length: 5}, (_, i) => pinnedPlan.__assignments[start + i]);
    for (const code of ["SV", "UPR", "OLD", "ЦО-А", "TN"]) {
      assert.equal(week[0][code].length, 1, code);
      for (const row of week) assert.deepEqual(row[code], week[0][code], code + " с " + start);
    }
    for (const [i, row] of week.entries()) {
      assert.equal(at(pinnedPlan, row.TN[0].replace("profile-", ""), start+i), "2");
      assert.ok(!row.ALL.includes(row.OLD[0]));
      assert.deepEqual(row["ЦО-А"], pinnedPlan.__workplaces[start+i].arkhangelsk);
    }
  }
  assert.ok(!pinnedPlan.__assignments[18].TN.includes("profile-melnikov"));
  for (const id of Object.keys(customPlan).filter(k => k.startsWith("profile-"))) {
    for (const d of [1,2,3,4,5,6,7,8,9,10,16,17,23,24,30,31]) {
      assert.equal(pinnedPlan[id][d], customPlan[id][d]);
    }
  }
  assert.match(custom.select("#sch-third-report").html, /закреплено руководителем.*Другие кандидаты/);
  rules.thirdWeeks[11] = "profile-frolov";
  await custom.click("sch-auto"); await custom.click("sch-auto-run");
  assert.match(custom.select("#sch-msg").textContent, /Закрепление третьей смены/);
  delete rules.thirdWeeks;
  const member = (slug, days, params = {}) => ({ person: { slug }, work: new Set(days),
    none: false, wishes: new Set(), history: 0, ...params });
  const thirdPicks = (team, starts = [1], fixed = {}) => Array.from(custom.schPlanThirdWeeks({
    team, weeks: new Map(starts.map(d => [d, [d, d + 1]])), fixed,
  }).rows, row => row.choice?.member.person.slug);
  const allDays = [1, 2, 8, 9, 15, 16];
  const flexible = member("a", allDays);
  // Простой последовательный выбор отдал бы обе недели первому.
  assert.deepEqual(thirdPicks([flexible, member("b", [1, 2], { none: true })], [1, 8]), ["b", "a"]);
  assert.deepEqual(thirdPicks([member("b", [1, 2], { none: true }), flexible]), ["a"]);
  assert.deepEqual(thirdPicks([flexible, member("b", [1, 2, 30])]), ["b"]);
  assert.deepEqual(thirdPicks([member("b", allDays, { history: 5 }), flexible]), ["a"]);
  assert.deepEqual(thirdPicks([flexible, member("b", allDays, { wishes: new Set([1, 8]) })], [1, 8]), ["b", "b"]);
  assert.deepEqual(thirdPicks([flexible, member("b", allDays)], [1, 8], { 8: "a" }), ["b", "a"]);
  assert.deepEqual(thirdPicks([flexible], [1, 8, 15]), ["a", "a", "a"]);
  rules.fixed.push({ day: 31, time: "05:00", id: "profile-melnikov" });
  await custom.click("sch-auto"); await custom.click("sch-auto-run");
  assert.match(custom.select("#sch-msg").textContent, /График не изменён/);
  for (const [first, second, winner] of [["more", "neutral", "frolov"], ["less", "neutral", "bolgov"]]) {
    const pref = await setup({ targetMonth: "2027-02", previousMonth: "2027-01",
      answers: [answer("frolov", { weekend_dates: [6], weekend_preference: first, weekend_max: 1 }),
        answer("bolgov", { weekend_dates: [6], weekend_preference: second, weekend_max: 1 })] });
    assert.equal(at(await pref.auto(), winner, 6), "I");
  }
  const january = await setup({ targetMonth: "2027-01", previousMonth: "2026-12",
    answers: [answer("agarov", {weekend_dates: [7], weekend_times: {7: "10:00"}, remote_dates: [11]}),
      answer("pospelova", {weekend_dates: [7, 10], weekend_times: {7: "05:00", 10: "05:00"}}),
      answer("yakovlev", {weekend_none: true, off_dates: [1, 2]})],
    displayNames: { agarov: "Агарков", pestovsky: "Пестовский", yuryev: "Юрьев", vtorygin: "Вторыгин" },
    vacations: [{emp_slug: "profile-vtorygin", from_day: 12, to_day: 12},
      {emp_slug: "profile-pestovsky", from_day: 1, to_day: 2}],
  });
  await january.click("sch-load");
  january.select("#sch-wish-priority").listeners.change({ target: { value: "profile-agarov" } });
  const jan = await january.auto();
  assert.equal(january.select("#sch-north-summary").hidden, false);
  assert.match(january.select("#sch-north-summary").html, /sch-line-summary.*Северодвинск по рабочим неделям.*Дистант/);
  assert.doesNotMatch(january.select("#sch-workplace-table").html, /gs-north/);
  assert.match(january.select("#sch-weekend-report").html, /Что не учтено/);
  const northTest = await setup({ targetMonth: "2027-01", previousMonth: "2026-12",
    displayNames: { agarov: "Агарков", pestovsky: "Пестовский", yuryev: "Юрьев", vtorygin: "Вторыгин" },
    answers: [answer("pestovsky", {remote_dates:[11]})] });
  const staff = ["pestovsky","yuryev","agarov","vtorygin"];
  const northCell = Object.fromEntries(staff.map(id => ["profile-" + id, {11:"2",18:id === "yuryev" ? "3" : "2"}]));
  northCell.__assignments = {11: {"ЦО-С":["profile-pestovsky"]},18: {"ЦО-С":["profile-yuryev"]}};
  northTest.auth.scheduleGet = async () => ({ok:true, schedule:{cell:northCell}});
  await northTest.click("sch-load");
  await northTest.click("sch-save");
  const checkedNorth = northTest.saved();
  assert.deepEqual(Array.from(checkedNorth.__assignments[11]["ЦО-С"]), ["profile-yuryev","profile-agarov","profile-vtorygin"]);
  assert.deepEqual(Array.from(checkedNorth.__assignments[18]["ЦО-С"]), Array.from(checkedNorth.__workplaces[18].north));
  assert.ok(!checkedNorth.__workplaces[18].north.includes("profile-yuryev"));
  // Сохранённый состав офиса отличается от расчёта без пожеланий.
  const beforeWeekEdit = JSON.parse(JSON.stringify(checkedNorth.__workplaces));
  const pickWeek = (day, value) => northTest.select("#sch-north-summary").listeners.change({
    target: {value, matches: () => true, closest: () => ({dataset:{northDays:String(day)}})}
  });
  pickWeek(11, "profile-agarov");
  await northTest.click("sch-save");
  const placesAfter = northTest.saved().__workplaces;
  assert.ok(!placesAfter[11].north.includes("profile-agarov"));
  assert.deepEqual(JSON.parse(JSON.stringify(placesAfter[18])), beforeWeekEdit[18]);
  await northTest.click("sch-undo");
  await northTest.click("sch-save");
  assert.deepEqual(JSON.parse(JSON.stringify(northTest.saved().__workplaces)), beforeWeekEdit);
  await northTest.click("sch-redo");
  pickWeek(18, "profile-agarov");
  await northTest.click("sch-save");
  assert.ok(!northTest.saved().__workplaces[18].north.includes("profile-yuryev"));
  assert.equal(northTest.saved().__workplaces[18].north.length, 2);
  assert.doesNotMatch(weeklyOffice, /data-north-remote/);
  const manual = await setup({targetMonth: "2027-01", previousMonth: "2026-12",
    displayNames: {agarov: "Агарков", pestovsky: "Пестовский", yuryev: "Юрьев", vtorygin: "Вторыгин"}});
  const officeIds = staff.map(id => "profile-" + id);
  const five = [11,12,13,14,15];
  const manualCell = Object.fromEntries(officeIds.map(id => [id, Object.fromEntries(five.map(d => [d,"2"]))]));
  manualCell.__workplaces = Object.fromEntries(five.map(d => [d, {
    north: officeIds.filter(id => id !== (d === 15 ? "profile-pestovsky" : "profile-yuryev")), arkhangelsk: []
  }]));
  const originalPlaces = JSON.stringify(manualCell.__workplaces);
  let loaded = manualCell;
  manual.auth.scheduleGet = async () => ({ok:true, schedule:{cell:JSON.parse(JSON.stringify(loaded))}});
  await manual.click("sch-load");
  manual.select("#sch-line-tools").listeners.click({target:{closest:()=>({dataset:{line:"ЦО-С"}})}});
  const assignNorth = async (id, day) => {
    Object.assign(manual.testLineCell.dataset, {slug:"profile-" + id, day:String(day)});
    manual.testLineCell.listeners.click();
    await manual.click("sch-save");
    loaded = manual.saved();
    assert.equal(JSON.stringify(loaded.__workplaces), originalPlaces);
  };
  // Ручные назначения не ограничены нормами автоматического распределения.
  const codes = Array.from(calendar.roles, role => role.line);
  assert.equal(codes.length, 10);
  const owners = ["profile-pestovsky","profile-yuryev","profile-vtorygin"];
  const multi = await setup({targetMonth:"2026-12"});
  let multiDraft = {
    __role_version:1, __manual_roles:{28:codes},
    __assignments:{28:Object.fromEntries(codes.map(code => [code, owners.slice(0,2)]))},
  };
  multi.auth.scheduleGet = async () => ({ok:true,schedule:{cell:JSON.parse(JSON.stringify(multiDraft))}});
  await multi.click("sch-load");
  const togglePerson = (line, slug) => {
    multi.select("#sch-line-tools").listeners.click({target:{closest:()=>({dataset:{line}})}});
    Object.assign(multi.testLineCell.dataset,{slug,day:"28"});
    multi.testLineCell.listeners.click();
  };
  for (const code of codes) togglePerson(code,owners[2]);
  await multi.click("sch-save");
  multiDraft = multi.saved();
  for (const code of codes) assert.deepEqual(Array.from(multiDraft.__assignments[28][code]),owners,code);
  await multi.click("sch-load");
  togglePerson("SV",owners[1]);
  await multi.click("sch-save");
  for (const code of codes) assert.deepEqual(Array.from(multi.saved().__assignments[28][code]),
    code === "SV" ? [owners[0],owners[2]] : owners,code);
  togglePerson("",owners[2]);
  await multi.click("sch-save");
  for (const code of codes) assert.deepEqual(Array.from(multi.saved().__assignments[28][code]),
    code === "SV" ? [owners[0]] : owners.slice(0,2),code);
  const extraOwners = ["agarov","frolov","bolgov","zavyalov","yakovlev","melnikov","eliseev","khasanov","pospelova","another"];
  for (const id of extraOwners) togglePerson("ALL","profile-"+id);
  await multi.click("sch-save");
  assert.deepEqual(Array.from(multi.saved().__assignments[28].ALL),
    [...owners.slice(0,2), ...extraOwners.map(id=>"profile-"+id)]);
  const dec = await setup({targetMonth:"2026-12"});
  let draft = {__role_version:1, __assignments:{28:{"ЦО-С":["profile-pestovsky"],OLD:["profile-yuryev"]}}};
  dec.auth.scheduleGet = async () => ({ok:true,schedule:{cell:JSON.parse(JSON.stringify(draft))}});
  await dec.click("sch-load");
  dec.select("#sch-line-tools").listeners.click({target:{closest:()=>({dataset:{line:"ЦО-С"}})}});
  for (const id of ["yuryev","vtorygin","pestovsky"]) {
    Object.assign(dec.testLineCell.dataset,{slug:"profile-"+id,day:"28"});
    dec.testLineCell.listeners.click();
    await dec.click("sch-save");
    draft = dec.saved();
    const expected = id === "yuryev" ? ["pestovsky","yuryev"] :
      id === "vtorygin" ? ["pestovsky","yuryev","vtorygin"] : ["yuryev","vtorygin"];
    assert.deepEqual(Array.from(draft.__assignments[28]["ЦО-С"]),expected.map(x=>"profile-"+x));
    assert.deepEqual(Array.from(draft.__assignments[28].OLD),["profile-yuryev"]);
    await dec.click("sch-load");
  }
  await assignNorth("pestovsky", 11);
  assert.ok(!loaded.__assignments[11]["ЦО-С"].includes("profile-pestovsky"));
  await manual.click("sch-load");
  await assignNorth("yuryev", 11);
  assert.deepEqual(Array.from(loaded.__assignments[11]["ЦО-С"]).sort(),
    ["profile-agarov","profile-vtorygin","profile-yuryev"]);
  manual.select("#sch-fill-period").listeners.change({target:{value:"11"}});
  await assignNorth("agarov", 11);
  for (const day of five) {
    assert.ok(!loaded.__assignments[day]["ЦО-С"].includes("profile-agarov"));
    assert.ok(loaded.__manual_roles[day].includes("ЦО-С"));
  }
  await manual.click("sch-load");
  await manual.click("sch-save");
  assert.deepEqual(Array.from(manual.saved().__assignments[11]["ЦО-С"]).sort(),["profile-vtorygin","profile-yuryev"]);
  manual.select("#sch-lines-day").value = "11";
  manual.select("#sch-lines-day").listeners.change();
  await manual.click("sch-north-auto");
  await manual.click("sch-save");
  assert.deepEqual(Array.from(manual.saved().__assignments[11]["ЦО-С"]),Array.from(manualCell.__workplaces[11].north));
  assert.ok(manual.saved().__manual_roles[12].includes("ЦО-С"));
  assert.deepEqual(Array.from(northTest.saved().__assignments[18]["ЦО-С"]), Array.from(northTest.saved().__workplaces[18].north));
  assert.ok(calendar.roleConflict({slug:"khasanov"}, "ЦО-С"));
  const existing = await setup({ targetMonth: "2027-01" });
  existing.auth.scheduleGet = async () => ({ ok: true, schedule: { cell: {
    "profile-agarov": {11: "2", 12: "2"}, __workplaces: rotation
  } } });
  await existing.click("sch-load");
  for (let attempt = 0; attempt < 2; attempt++) {
    await existing.click("sch-save");
    assert.equal(JSON.stringify(existing.saved().__workplaces), beforeRotation);
  }
  const ark = await setup({ targetMonth: "2027-01", previousMonth: "2026-12",
    vacations: [{emp_slug: "profile-eliseev", from_day: 18, to_day: 22},
      {emp_slug: "profile-melnikov", from_day: 20, to_day: 20}],
    answers: [answer("bolgov", { weekend_none: true }), answer("melnikov", { weekend_none: true })] });
  await ark.click("sch-load");
  const arkPlan = await ark.auto();
  for (const d of [18,19,20,21,22]) {
    const expected = d === 20 ? [] : ["profile-melnikov"];
    assert.deepEqual(Array.from(arkPlan.__assignments[d]["ЦО-А"]), expected);
    assert.deepEqual(Array.from(arkPlan.__workplaces[d].arkhangelsk), expected);
  }
  assert.match(ark.select("#sch-report-list").html, /20-е: ЦО-А/);
  ark.select("#sch-line-tools").listeners.click({ target: { closest: () => ({ dataset: { line: "ЦО-А" } }) } });
  ark.testLineCell.dataset.day = "18";
  ark.testLineCell.listeners.click();
  assert.match(ark.select("#sch-line-review-list").html, /Елисеев или Мельников/);
  const wrongOffice = await setup({ currentCell: { __role_version: 1,
    "profile-khasanov": {8: "2"}, __assignments: {8: {"ЦО-А": ["profile-khasanov"]}} } });
  await wrongOffice.click("sch-load");
  await wrongOffice.click("sch-save");
  await wrongOffice.click("sch-publish");
  assert.deepEqual(Array.from(wrongOffice.saved().__assignments[8]["ЦО-А"]), ["profile-khasanov"]);
  assert.match(wrongOffice.select("#sch-line-review-list").html, /Елисеев или Мельников/);
  const limited = await setup({ targetMonth: "2027-01", previousMonth: "2026-12", answers: [
    answer("melnikov", { weekend_none: true }),
    answer("frolov", { weekend_dates: [3, 5, 7, 9], weekend_max: 0 }),
    answer("bolgov", { weekend_dates: [3, 5, 7, 9], weekend_max: 1 }),
    answer("eliseev", { weekend_dates: [3, 5, 7, 9], weekend_target: 2 }),
    answer("another", { weekend_dates: [3] }),
  ] });
  await limited.click("sch-load");
  const capPlan = await limited.auto();
  const total = id => Object.values(capPlan["profile-" + id]).filter(x => ["I","II","1!","2!"].includes(x)).length;
  assert.equal(total("melnikov"), 0);
  assert.equal(total("frolov"), 0);
  assert.equal(total("bolgov"), 1);
  assert.equal(total("eliseev"), 2);
  assert.equal(at(capPlan, "another", 3), "I");
  assert.match(limited.select("#sch-weekend-report").html, /личный максимум/);
  for (const day of [3, 4, 5, 6, 7, 8, 9, 10, 16, 17, 23, 24, 30, 31]) {
    assert.equal(at(jan, "pospelova", day), "В", "Поспелова, " + day + " января");
  }
  assert.equal(jan.__workplaces[7], undefined);
  assert.equal(jan.__workplaces[11].north.length, 3);
  assert.ok(!jan.__workplaces[11].north.includes("profile-agarov"));
  assert.deepEqual(Array.from(jan.__workplaces[11].arkhangelsk), Array.from(jan.__assignments[11]["ЦО-А"]));
  assert.equal(at(jan, "vtorygin", 12), "О");
  assert.ok(!jan.__workplaces[12].north.includes("profile-vtorygin"));
  for (const day of [1, 2]) {
    for (const [id, row] of Object.entries(jan).filter(([id]) => !id.startsWith("__"))) {
      assert.equal(row[day], "X", `${id}, ${day} января`);
    }
    assert.equal(jan.__workplaces[day], undefined);
  }
  for (const day of [3, 4, 5, 6, 8, 9, 10, 16, 17]) {
    assert.equal(shiftsOn(jan, day, "I"), 1);
    assert.equal(shiftsOn(jan, day, "II"), 1);
  }
  assert.equal(shiftsOn(jan, 7, "1!"), 1);
  assert.equal(shiftsOn(jan, 7, "2!"), 1);
  assert.equal(at(jan, "agarov", 7), "2!");
  assert.equal(shiftsOn(jan, 7, "II"), 0);
  assert.equal(schTotals(["1!", "2!"]).weekend, 2);
  assert.equal(jan.__assignments[11]["С10"].length, 1);
  assert.equal(jan.__assignments[11].TN.length, 1);
  assert.deepEqual(Array.from(jan.__assignments[7]["С10"]), []);
  for (const [day, lines] of Object.entries(jan.__assignments)) {
    if (+day <= 10 || [16,17,23,24,30,31].includes(+day)) assert.equal(lines["С10"].length, 0);
  }
  for (const shift of ["3", "3Р", "2!", "III"]) {
    const fixed = calendar.fixedRoleAssignments([{slug: "test"}], "2027-01", 7,
      () => shift, () => true, false);
    assert.equal(fixed["С10"].length, 0);
  }
  const replacements = await setup({ answers: [
    answer("yakovlev", { off_dates: [1] }), answer("pestovsky", { off_dates: [1] }),
    answer("pospelova", { off_dates: [1] }),
  ] });
  const withReplacements = await replacements.auto();
  assert.deepEqual(Array.from(withReplacements.__assignments[1].RUK), ["profile-frolov"]);
  assert.deepEqual(Array.from(withReplacements.__assignments[2].RUK), ["profile-yakovlev"]);
  const deputies = [{slug:"frolov"}, {slug:"yakovlev"}];
  assert.deepEqual(Array.from(calendar.fixedRoleOwner(deputies, "RUK")), ["yakovlev"]);
  assert.deepEqual(Array.from(calendar.fixedRoleOwner([], "RUK")), []);
  assert.deepEqual(Array.from(calendar.fixedRoleAssignments(deputies, "2027-01", 7,
    () => "2!", () => true, false).RUK), []);
  for (const sample of [plan, withReplacements, pinnedPlan, jan]) {
    for (const [day, row] of Object.entries(sample.__assignments)) {
      if (row.RUK.includes("profile-frolov")) {
        assert.ok(!calendar.hasWorkplace(sample["profile-yakovlev"][day]));
        assert.ok(calendar.hasWorkplace(sample["profile-frolov"][day]));
      }
      for (const [code, members] of Object.entries(row)) {
        if (!["SV", "UPR", "RUK"].includes(code)) assert.ok(!members.includes("profile-frolov"), code);
      }
      assert.ok(row["ЦО-А"].every(id => ["profile-melnikov", "profile-eliseev"].includes(id)));
      assert.ok(!row.SV.includes("profile-bolgov") || !row.TN.includes("profile-bolgov"));
    }
  }
  const invalid = await setup({ currentCell: { __role_version: 1,
    "profile-bolgov": {8: "2"}, __assignments: {8: {TN: ["profile-bolgov"], SV: ["profile-bolgov"]}} } });
  await invalid.click("sch-load");
  await invalid.click("sch-save");
  await invalid.click("sch-publish");
  assert.deepEqual(Array.from(invalid.saved().__assignments[8].TN), ["profile-bolgov"]);
  assert.match(invalid.select("#sch-line-review-list").html, /Болгов/);
  const bolgov = {slug:"profile-bolgov", alias:"bolgov"};
  for (const [code, other] of [["SV","TN"], ["TN","SV"]]) {
    assert.ok(calendar.roleConflict(bolgov, code, {[other]: [bolgov.slug]}));
  }
  assert.equal(calendar.roleConflict(bolgov, "UPR", {TN:[bolgov.slug]}), "");
  assert.ok(calendar.roleConflict({fio:"Фролов Павел"}, "ALL"));
  assert.deepEqual(Array.from(withReplacements.__assignments[1]["ЦО-С"]), ["profile-yuryev"]);
  assert.deepEqual(Array.from(withReplacements.__assignments[1]["КС"]), ["profile-melnikov"]);
  assert.ok(jan.__assignments[11].ALL.length >= 1);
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
  assert.ok(!("L2.1" in months.saved().__assignments[8]));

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
