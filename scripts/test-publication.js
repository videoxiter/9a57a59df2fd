const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

(async () => {
  const context = { URL, Date, location: { href: "https://videoxiter.github.io/9a57a59df2fd/1bceb335668c/schedule/" },
    window: { addEventListener() {} }, document: { hidden: false, addEventListener() {} },
    setInterval() { return 1; }, clearInterval() {} };
  vm.runInNewContext(fs.readFileSync("assets/js/publication.js", "utf8"), context);
  const { taskHtml, safeLink, mount } = context.window.OTP_PUBLICATION;
  const task = { id: "qa", kind: "publish_confluence_schedule", month: "2026-12", version: 3,
    requested_at: new Date().toISOString(), stage: "queued", progress: 0 };
  assert.match(taskHtml(task), /Ожидает агента/);
  const error = taskHtml({ ...task, done_at: task.requested_at, ok: false, stage: "confluence_summary_error",
    progress: 65, message: "HTTP 403 <script>", result: { monthly: "https://confluence.centrofinans.ru/pages/viewpage.action?pageId=1" } });
  assert.match(error, /Запись сводной страницы Confluence/);
  assert.match(error, /HTTP 403 &lt;script&gt;/);
  assert.match(error, /Открыть месячный график/);
  assert.match(error, /value="65"/);
  assert.doesNotMatch(error, /value="100"/);
  assert.match(taskHtml({ ...task, done_at: task.requested_at, ok: true }), /value="100"/);
  assert.equal(safeLink("javascript:alert(1)"), "");
  assert.equal(safeLink("https://unknown.invalid/a"), "");
  const host = { innerHTML: "" };
  let online = true;
  const api = { scheduleTasks: async () => { if (!online) throw new Error("Нет соединения"); return { ok: true, list: [task] }; },
    scheduleGet: async () => ({ ok: true, schedule: { status: "published", version: 3 } }) };
  const component = mount(host, api, () => "2026-12");
  await component.refresh();
  assert.match(host.innerHTML, /График опубликован в базе/);
  assert.match(host.innerHTML, /Ожидает агента/);
  online = false;
  await component.refresh();
  assert.match(host.innerHTML, /Нет соединения/);
  assert.match(host.innerHTML, /Ожидает агента/);
  console.log("Проверены ожидание, прогресс, ошибка этапа, частичный результат, восстановление и потеря сети.");
})().catch(error => { console.error(error); process.exitCode = 1; });
