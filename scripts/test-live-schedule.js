const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

(async () => {
  const listeners = {};
  let tick, resolve, reads = 0, changes = 0;
  let value = { months: { "2098-12": { shifts: { Тест: { 1: { sym: "Т" } } } } } };
  const schedule = structuredClone(value);
  const context = {
    Event: class { constructor(type) { this.type = type; } },
    document: { visibilityState: "visible", addEventListener() {} },
    setInterval: fn => { tick = fn; },
    window: {
      OTP_BOOT: { slug: "test" }, OTP_EMP: { schedule },
      OTP_AUTH: { profileGet: () => { reads++; return new Promise(r => { resolve = r; }); } },
      dispatchEvent: e => { if (e.type === "otp:schedule") changes++; },
      addEventListener: (name, fn) => { listeners[name] = fn; },
    },
  };
  vm.runInNewContext(fs.readFileSync("assets/js/live-schedule.js", "utf8"), context);
  const refresh = context.window.OTP_LIVE_SCHEDULE.refresh;
  const first = refresh(true);
  const duplicate = refresh(true);
  assert.equal(reads, 1, "parallel requests duplicated");
  value.months["2098-12"].shifts.Тест[1].sym = "В";
  resolve({ ok: true, payload: { schedule: value } });
  await Promise.all([first, duplicate]);
  assert.equal(schedule.months["2098-12"].shifts.Тест[1].sym, "В");
  assert.equal(context.window.OTP_EMP.schedule, schedule, "schedule reference changed");
  assert.equal(changes, 1);
  const failure = refresh(true);
  resolve({ ok: false });
  await failure;
  assert.equal(schedule.months["2098-12"].shifts.Тест[1].sym, "В", "network failure erased schedule");
  const cancellation = refresh(true);
  value = structuredClone(value);
  value.months["2098-12"].shifts.Тест[1].sym = "Т";
  resolve({ ok: true, payload: { schedule: value } });
  await cancellation;
  assert.equal(schedule.months["2098-12"].shifts.Тест[1].sym, "Т");
  assert.equal(changes, 2);
  context.document.visibilityState = "hidden";
  await refresh(true);
  assert.equal(reads, 3, "hidden page polled");
  assert.equal(typeof tick, "function");
  assert.equal(typeof listeners.focus, "function");
  console.log("Проверены обновление графика на месте, отмена отгула, потеря сети и параллельные запросы.");
})().catch(error => { console.error(error); process.exitCode = 1; });
