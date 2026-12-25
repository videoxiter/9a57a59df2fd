/* Детерминированные проверки импорта и расчётов без доступа к рабочему API. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const C = require("../assets/js/monthly-results.js");
const [sale] = C.parseJira("Ключ проблемы,Тип задачи,Статус,Продавший сотрудник\nHELP-2,Продажа,Продано,seller", "sale");
assert.equal(sale.seller, "seller");
assert.ok(!("assignee" in sale));
const sellers = [{ id: "one", login: "Seller@example.test", name: "Тест Первый" }];
assert.equal(C.sellerId(sale.seller, sellers), "one");
assert.equal(C.sellerId("Тест  Первый", sellers), "one");
assert.equal(C.sellerId("", sellers), "");
assert.equal(C.sellerId("seller", [...sellers, { id: "two", login: "seller@test" }]), "");
assert.equal(C.saleBonus(123.45, 10), 12.35);
assert.equal(C.saleBonus(null, 10), null);
assert.deepEqual(C.csv('Тема,Комментарий,Комментарий\r\n"текст, запятая","первая\nстрока","кавычки ""текст"""')[0],
  { Тема: ["текст, запятая"], Комментарий: ["первая\nстрока", 'кавычки "текст"'] });
assert.throws(() => C.csv('a,b\n"не закрыто,b'));
assert.throws(() => C.csv('a,b\nx,y,z'));
assert.equal(C.minutes("1 час 30 минут"), 90);
assert.equal(C.minutes("5 минут"), 5);
assert.equal(C.minutes(""), null);
assert.equal(C.minutes("0,5 минуты"), null);
assert.throws(() => C.parseJira('Ключ проблемы,Исполнитель,Тип задачи,Статус\nHELP-1,one,Тания,Не решено', "tania"));
for (const [sla, expected] of [[79.99, 0], [80, 500], [85, 1000], [90, 1500], [95, 2000], [100, 2000]]) assert.equal(C.slaPay(sla), expected);
assert.equal(C.kpiPay(112), 1000); assert.equal(C.kpiPay(130), 3000);
assert.equal(C.kpiPay(129), 2500);
const scheduleData = { employees: [{ id: "one", slug: "one-page", fullName: "Исходное ФИО" }], schedule: { people: [{ slug: "one", fio: "ФИО графика" }], months: {
  "2026-11": { shifts: { "ФИО графика": { 1: { sym: "I" }, 2: { sym: "II" }, 3: { sym: "III" }, 4: { sym: "2Р" }, 5: { sym: "3Р" }, 6: { sym: "В" }, 7: { sym: "2" }, 31: { sym: "I" } } } },
  "2026-12": { shifts: { "ФИО графика": { 31: { sym: "III" } } } }
} } };
assert.deepEqual(C.weekendInfo({ id: "one", name: "Изменённое ФИО таблицы" }, "2026-11", scheduleData), { count: 5, days: [1, 2, 3, 4, 5], nightCount: 1 });
assert.equal(C.weekendInfo({ id: "one" }, "2026-12", scheduleData).count, 1);
assert.equal(C.weekendInfo({ id: "missing" }, "2026-11", scheduleData).count, null);
assert.equal(C.weekendInfo({ id: "one", name: "ФИО графика" }, "2026-11", { employees: scheduleData.employees, schedule: { months: scheduleData.schedule.months } }).count, null, "Редактируемое ФИО не должно заимствовать чужой график");
const oldDraft = { month: "2026-11", rulesVersion: 1, items: [], sla: 0, shiftRate: 4000, divisor: 0.87, people: [{ id: "one", mode: "none", night_count: 0, day_count: 0, day_rate: 3000 }] };
const unified = C.unifyDraft(oldDraft, scheduleData);
assert.equal(oldDraft.rulesVersion, 1, "Преобразование не должно менять исходный снимок");
assert.equal(unified.rulesVersion, 2);
assert.equal(unified.people[0].weekend_count, 5);
assert.equal(C.calculation(unified.people[0], unified).weekend, 20000, "Прежняя личная ставка не действует в редакции 2");
unified.people[0].weekend_count = 0; unified.people[0].weekend_count_manual = true;
C.syncWeekendCounts(unified, scheduleData);
assert.equal(unified.people[0].weekend_count, 0, "Ручной ноль сохраняется");
C.syncWeekendCounts(unified, scheduleData, "one");
assert.equal(unified.people[0].weekend_count, 5);
unified.people[0].weekend_override = 1234.56;
assert.equal(C.calculation(unified.people[0], unified).total, 1234.56);
oldDraft.people[0].day_count = 2;
assert.equal(C.unifyDraft(oldDraft, scheduleData).people[0].weekend_count, 2, "Введённые прежние количества сохраняются");
assert.equal(C.calculation(oldDraft.people[0], oldDraft).total, 6000, "Старая опубликованная редакция не меняется");
oldDraft.people[0].day_override = 7000;
assert.equal(C.unifyDraft(oldDraft, scheduleData).people[0].weekend_override, 7000);
const legacyHead = { ...oldDraft, people: [{ id: "admin", name: "Изменённое ФИО", night_count: 0, day_count: 0 }] };
const headData = { schedule: { months: { "2026-11": { shifts: { "ФИО руководителя": { 1: { sym: "II" } } } } } } };
assert.equal(C.unifyDraft(legacyHead, headData, [{ id: "head-page", staffSlug: "admin", scheduleName: "ФИО руководителя" }]).people[0].weekend_count, 1, "Старая строка admin получает стабильное ФИО из roster");
const split = C.calculation({ id: "one", mode: "none", weekend_count: 2, weekend_night_count: 1, weekend_override: -0.03, kpi_override: 1 }, { ...unified, items: [] });
assert.equal(split.night, -0.02); assert.equal(split.day, -0.01); assert.equal(split.weekend, -0.03); assert.equal(split.total, 0.97);
const roster = C.makeRoster([{ id: "head-page", slug: "head-page", fullName: "Тестов Тест Тестович", role: "Руководитель отдела", status: "active" }], [{ slug: "admin", fio: "Руководитель", login: "head@example.test", active: true }]);
assert.equal(roster.length, 1); assert.equal(roster[0].id, "head-page"); assert.equal(roster[0].mode, "manual"); assert.equal(roster[0].login, "head@example.test");
assert.equal(C.itemText({ amount: 200, textEdited: true, text: "+100 - Исправлено" }), "+200 - Исправлено");
assert.equal(C.calculation({ id: "one", mode: "none", night_count: 0, day_count: 0, kpi_override: 6.09, sla_override: 0 }, { items: [], shiftRate: 0, sla: 0, divisor: 0.87 }).gross, 7);
{
  const metrics = n => ({quality:n, learnability:n, initiative:n, engagement:n, discipline:n});
  const data = {awardsCatalog:[{id:"pro",title:"Профи"},{id:"manual",title:"Ручная"}],
    employees:[{id:"qa", history:[{key:"2026-10", ...metrics(7)}, {key:"2026-11", ...metrics(7)},
      {key:"2026-12", ...metrics(8), awards:[{id:"pro"}]}],
      starLog:[{key:"2026-11", total:9}, {key:"2026-12", total:90}]}]};
  const p = {id:"qa", mode:"auto", ...metrics(8), awardsText:"Профи", stars_ot:2};
  const preview = () => C.awardPreview({month:"2026-12",people:[p]}, data).rows[0];
  const r = preview();
  assert.deepEqual(r.auto, ["pro","top","breakthrough","stability"]);
  assert.deepEqual(r.duplicates, ["pro"]);
  assert.deepEqual([r.automatic,r.before,r.after,r.from,r.to], [5,9,16,1,2]);
  p.mode = "none"; p.stars_ot = -12; p.awardsText = "Ручная";
  assert.equal(preview().after, 0);
  p.mode = "manual"; p.stars_ot = 0;
  data.employees[0].history[0].awards = Array.from({length:9}, () => ({id:"manual"}));
  assert.equal(preview().automatic, 1);
}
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
