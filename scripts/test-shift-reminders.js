/* Сценарии времени напоминаний без сети, реальных разрешений и личных данных. */
"use strict";
const assert = require("node:assert/strict");
const { candidates, moscowDay, isSmartphone, windowsDesktop } = require("../assets/js/shift-reminders.js");
for (const userAgent of ["Windows NT 10.0", "Macintosh; Intel Mac OS X 14_7", "Linux x86_64", "iPad Mobile Safari", "Macintosh Mobile Safari", "Android 15; Tablet"]) {
  assert.equal(isSmartphone({ userAgent }), false, userAgent);
  assert.equal(windowsDesktop({ userAgent }), true, "Совместимость старого загрузчика: " + userAgent);
}
for (const userAgent of ["Android Mobile", "iPhone", "iPod", "Windows Phone", "Windows NT 10.0 Mobile"]) {
  assert.equal(isSmartphone({ userAgent }), true, userAgent);
}
assert.equal(isSmartphone({ userAgent: "Windows NT 10.0", userAgentData: { mobile: true } }), true);
const now = Date.parse("2026-12-03T10:45:00+03:00");
const base = () => ({ day: "2026-12-03", ready: true, work: true,
  state: { started: now - 3600000, stopped: null, active: null, used: new Set() },
  shift: { breaks: ["10:45–11:00", "15:45–16:00"], lunch: "13:00–14:00" } });
assert.equal(moscowDay(Date.parse("2026-12-03T22:00:00Z")), "2026-12-04");
let data = base();
assert.equal(candidates(data, now - 1).length, 0);
assert.equal(candidates(data, now)[0].title, "Время перерыва — напоминание");
assert.equal(candidates(data, now + 15 * 60000).length, 0);
data.state.used.add("tech1");
assert.equal(candidates(data, now).length, 0);
data = base(); data.state.started = null;
assert.equal(candidates(data, now)[0].title, "Начать смену");
for (const field of ["work", "ready"]) {
  const off = { ...data, [field]: false };
  assert.equal(candidates(off, now).length, 0);
}
data.day = "2026-12-02";
assert.equal(candidates(data, now).length, 0);
for (const [slot, minutes] of [["tech1", 15], ["tech2", 15], ["lunch", 60]]) {
  data = base();
  data.state.active = { type: "break_start", slot, at: now - minutes * 60000 };
  assert.equal(candidates(data, now - 1).length, 0);
  assert.equal(candidates(data, now)[0].repeat, 0);
  assert.equal(candidates(data, now + 60000)[0].repeat, 1);
  data.state.stopped = now;
  assert.equal(candidates(data, now).length, 0);
}
data = base(); data.onLeave = true;
assert.equal(candidates(data, now).length, 0);
data.onLeave = false; data.state.active = { type: "absence_start", at: now };
assert.equal(candidates(data, now).length, 0);
data = base();
assert.equal(candidates(data, Date.parse("2026-12-03T13:00:00+03:00"))[0].body, "Обед по графику: 13:00–14:00 (МСК).");
console.log("Проверены МСК, границы 15/60 минут, повтор, график, выходной, увольнительная, отсутствие и завершённая смена.");
