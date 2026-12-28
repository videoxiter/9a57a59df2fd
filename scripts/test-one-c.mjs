/* Изолированная проверка состава строк и XLSX для 1С. */
import assert from "node:assert/strict";
import core from "../assets/js/monthly-results.js";
import { rowsFor1C, workbook } from "../assets/js/one-c.mjs";

const person = { id:"qa", name:"Тест Т.Т.", scheduleName:"Тест Тест Тестович",
  mode:"manual", percent:130, weekend_count:1 };
const draft = { month:"2099-01", rulesVersion:2, shiftRate:4000, sla:80,
  people:[person], items:[
    {employee:"qa", kind:"extra", text:"+150 - экономия 600 рублей", amount:150},
    {employee:"qa", kind:"extra", text:"смена тарифа", amount:200},
    {employee:"qa", kind:"sale", amount:50}, {employee:"qa", kind:"sale", amount:25},
    {employee:"qa", kind:"tania", amount:100},
    {employee:"qa", kind:"extra", text:"исключено", amount:200, included:false}
  ] };
const build = () => rowsFor1C(draft, core.calculation);
const rows = build();
assert.equal(rows.length, 3);
assert.equal(rows[0].length, 9);
assert.deepEqual(rows[1], [person.scheduleName,"KPI (тех.поддержка)",100,130,1.3,1,null,3000,""]);
assert.equal(rows[2][1], "Доп.выплаты тех.поддержка (выходные/ночные/доп.)");
assert.equal(rows[2][7], 5025);
assert.equal(rows[2][8], '+4000 - смены в вых. дни ; 500 - SLA команды (80%) ; 150 - экономия 600 рублей ; 200 - смена тарифа ; 75 - продажа оборудования ; 100 - ООО МКК "Тания"');
person.mode = "none"; person.beforeAdaptation = true;
assert.equal(build().length, 2);
assert.equal(build()[1][7], 4525);
person.sla_override = 0.14;
assert.equal(build()[1][7], 4525.14);
person.weekend_override = 0;
person.sla_override = 0;
draft.items = [];
assert.throws(build, /нет ненулевых/);
person.kpi_override = 12.35;
person.kpi_reason = "=1+2 & <текст>";
assert.deepEqual(build()[1].slice(2,8), [null,null,null,null,null,12.35]);
const file = workbook(build(), draft.month);
const xml = await file.text();
assert.ok(xml.includes('t="inlineStr"><is><t xml:space="preserve">=1+2 &amp; &lt;текст&gt;'));
assert.ok(!xml.includes("<f>"));
draft.items.push({employee:"missing", amount:45});
assert.throws(build,/получателя/);
console.log("Данные для 1С: KPI, доплаты, SLA, исключения и текст проверены");
