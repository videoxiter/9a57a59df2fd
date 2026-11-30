/* Запуск из корня проекта: node scripts/test-schedule-editor.js */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync("assets/js/main.js", "utf8");
const start = source.indexOf("  const escNow = (s)", source.indexOf("/* ---------------- v22:"));
const end = source.indexOf("  async function initStaffPage()", start);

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

async function setup({ answers = [], previous = null, imported = {}, vacations = [], flags = [], occasions = {}, missing = [] } = {}) {
  const ids = new Map();
  const select = (id) => {
    if (!ids.has(id)) ids.set(id, Object.assign(element(), { querySelector: select }));
    return ids.get(id);
  };
  select("#sp-answers").hidden = true;
  const host = Object.assign(element(), { appendChild() {}, insertAdjacentHTML() {} });
  ids.set("#schedule-app", host);
  let saved, summary;
  const data = {
    employees: ["frolov", "bolgov", "zavyalov", "melnikov", "pestovsky", "yuryev",
      "eliseev", "agarov", "vtorygin", "khasanov", "pospelova", "another"].map((id) => ({
      id: "profile-" + id, slug: id, fullName: "Сотрудник " + id,
    })),
    schedule: { months: imported },
  };
  const auth = {
    token: () => "test-admin",
    staffList: async () => [],
    scheduleGet: async (month) => ({ ok: true, schedule: month === "2026-11" && previous ? { cell: previous } : null }),
    scheduleSave: async (_month, cell) => { saved = cell; return { ok: true }; },
    pollSummary: async (id) => { summary = id; return { ok: true, list: answers, missing }; },
    vacationsGet: async () => ({ ok: true, list: vacations }),
    flagsGet: async () => ({ ok: true, list: flags }),
    acksList: async () => ({ ok: true }),
    tasksRecent: async () => ({ ok: true }),
    profileGet: async () => ({ ok: true, payload: { scheduleOccasions: occasions } }),
  };
  const doc = {
    getElementById: (id) => select("#" + id),
    createElement: () => Object.assign(element(), { querySelector: select }),
  };
  class TestDate extends Date {
    constructor(...args) { super(...(args.length ? args : [2026, 10, 30])); }
  }
  const isoOf = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
  const context = { document: doc, window: { OTP_DATA: data, OTP_AUTH: auth }, $: select, Date: TestDate, isoOf,
    WD_SHORT: ["вс", "пн", "вт", "ср", "чт", "пт", "сб"],
    WD_FULL: ["воскресенье", "понедельник", "вторник", "среда", "четверг", "пятница", "суббота"] };
  const exposed = await vm.runInNewContext(source.slice(start, end)
    + "\ninitSchedulePage().then(() => ({ schDayLines }));", context);
  const click = async (id) => select("#" + id).listeners.click();
  const auto = async () => { await click("sch-auto"); await click("sch-save"); return saved; };
  return { auto, click, select, summary: () => summary, ...exposed };
}

const answer = (slug, answers) => ({ emp_slug: slug, fio: slug, answers });
const at = (plan, slug, day) => plan["profile-" + slug][day];
const shiftsOn = (plan, day, symbol) => Object.values(plan).filter((row) => row[day] === symbol).length;

(async () => {
  const dated = [5, 6, 12, 13, 19];
  const { auto, click, select, summary, schDayLines } = await setup({
    previous: { "profile-frolov": { 30: "3" }, zavyalov: { 30: "1" } },
    answers: [
      answer("pestovsky", { off_dates: [2] }),
      answer("agarov", { weekend_dates: [5], weekend_times: { 5: "05:00" } }),
      answer("bolgov", { weekend_dates: dated, weekend_time: "05:00", weekend_times: { 5: "08:00" },
        comment: "<b>Смены</b>\n" + "длинный комментарий ".repeat(10) }),
      answer("profile-another", { third_weeks: [7, 14, 21, 28], weekend_dates: [31], weekend_times: { 31: "10:00" } }),
    ],
    vacations: [{ emp_slug: "pestovsky", from_day: 3, to_day: 3 }],
    flags: [{ day: 24, kind: "holiday" }],
    occasions: { frolov: { birthday: "12-01", started: "2024-12-01" } },
    missing: ["Не ответил"],
  });
  const plan = await auto();
  assert.equal(at(plan, "frolov", 1), "3");
  assert.equal(at(plan, "frolov", 4), "3");
  assert.equal(at(plan, "pestovsky", 2), "X");
  assert.equal(at(plan, "pestovsky", 3), "О");
  assert.equal(at(plan, "yuryev", 2), "2");
  assert.equal(at(plan, "yuryev", 3), "2");
  assert.equal(at(plan, "pestovsky", 28), "2");
  assert.equal(at(plan, "zavyalov", 28), "1");
  assert.equal(at(plan, "another", 28), "3");
  assert.equal(at(plan, "bolgov", 5), "II");
  assert.equal(at(plan, "another", 31), "III");
  assert.equal(dated.filter((d) => ["I", "II"].includes(at(plan, "bolgov", d))).length, 5);
  assert.ok(Object.values(plan["profile-zavyalov"]).every((v) => ["В", "1", "I"].includes(v)));
  for (const d of [5, 6, 12, 13, 19, 20, 26, 27, 31]) {
    assert.equal(shiftsOn(plan, d, "I"), 1, `05:00, ${d}`);
    assert.equal(shiftsOn(plan, d, "II"), 1, `08:00, ${d}`);
  }
  for (const d of [1, 2, 3, 4, 7, 8, 9, 10, 11, 14, 15, 16, 17, 18, 21, 22, 23, 25, 28, 29, 30]) {
    assert.equal(shiftsOn(plan, d, "1"), 1, `смена 1, ${d}`);
    assert.ok(shiftsOn(plan, d, "3") >= 1, `смена 3, ${d}`);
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

  const forced = await setup({
    imported: { "2026-11": { shifts: { "Сотрудник frolov": { 30: { sym: "3" } } } } },
    answers: [answer("zavyalov", { off_dates: [28] })],
  });
  const fallback = await forced.auto();
  assert.equal(at(fallback, "frolov", 1), "3");
  assert.equal(at(fallback, "zavyalov", 28), "X");
  assert.equal(shiftsOn(fallback, 28, "1"), 1);
  assert.equal(shiftsOn(fallback, 28, "3"), 1);
  assert.match(forced.select("#sch-report").html, /28-е: смена «1» — назначен на замену/);
  assert.match(forced.select("#sch-report").html, /28-е: 3-я смена — назначен без пожелания/);
  console.log("Автосборка, декабрьские смены, замены, пожелания и отметки календаря проверены.");
})().catch((error) => { console.error(error); process.exitCode = 1; });
