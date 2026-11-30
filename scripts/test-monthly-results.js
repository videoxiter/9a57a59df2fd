/* Детерминированные проверки импорта и расчётов без доступа к рабочему API. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const C = require("../assets/js/monthly-results.js");
assert.deepEqual(C.csv('Тема,Комментарий,Комментарий\r\n"текст, запятая","первая\nстрока","кавычки ""текст"""')[0],
  { Тема: ["текст, запятая"], Комментарий: ["первая\nстрока", 'кавычки "текст"'] });
assert.throws(() => C.csv('a,b\n"не закрыто,b'));
assert.throws(() => C.csv('a,b\nx,y,z'));
assert.equal(C.minutes("1 час 30 минут"), 90);
assert.equal(C.minutes("5 минут"), 5);
assert.equal(C.minutes(""), null);
for (const [sla, expected] of [[79.99, 0], [80, 500], [85, 1000], [90, 1500], [95, 2000], [100, 2000]]) assert.equal(C.slaPay(sla), expected);
assert.equal(C.kpiPay(112), 1000); assert.equal(C.kpiPay(130), 3000);
assert.equal(C.kpiPay(129), 2500);
assert.equal(C.itemText({ amount: 200, textEdited: true, text: "+100 - Исправлено" }), "+200 - Исправлено");
assert.equal(C.calculation({ id: "one", mode: "none", night_count: 0, day_count: 0, kpi_override: 6.09, sla_override: 0 }, { items: [], shiftRate: 0, sla: 0, divisor: 0.87 }).gross, 7);
const source = process.env.OTP_MONTHLY_SOURCE;
if (source) {
  for (const [kind, prefix] of [["sale", "Продажи"], ["tania", "Тания -"]]) {
    const file = fs.readdirSync(source).find((name) => name.startsWith(prefix) && name.endsWith(".csv"));
    const rows = C.parseJira(fs.readFileSync(path.join(source, file), "utf8"), kind);
    assert.equal(rows.length, 1);
    if (kind === "sale") { assert.equal(rows[0].price, 32000); assert.equal(rows[0].inventory, "047235"); }
    else { assert.equal(rows[0].minutes, 5); assert.match(rows[0].work, /первичная диагностика/); }
  }
}
console.log("Импорт CSV, трудозатраты, шкалы и редактирование сумм: проверки пройдены");
