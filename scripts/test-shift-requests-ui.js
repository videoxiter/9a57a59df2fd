/* Реальные страницы Edge, изолированные RPC: предложение → сотрудник → руководитель. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require(process.env.OTP_PLAYWRIGHT || "playwright");
const root = process.cwd();
const dataRoot = process.env.OTP_QA_DATA_ROOT || root;
const raw = fs.readFileSync(path.join(dataRoot, "assets/js/data.js"), "utf8");
const data = JSON.parse(raw.split("window.OTP_DATA = ")[1].trim().replace(/;$/, ""));
const people = data.employees.filter((e) => e.status !== "left" && fs.existsSync(path.join(dataRoot, "dist/profiles", e.slug + ".json"))).sort((l, r) => Number(r.id === "agarov") - Number(l.id === "agarov")).slice(0, 2);
assert.equal(people.length, 2);
const [a, b] = people;
data.schedule.months["2098-12"] = { shifts: { [a.fullName]: { 1: { sym: "2", kind: "shift" }, 2: { sym: "2", kind: "shift" } } },
  lines: { OLD: { title: "Проверка точного дня", labels: ["02.12 - 02.12"], weeks: [[a.fullName]] } } };
const operators = Object.fromEntries(data.employees.filter((e) => ["frolov", "bolgov"].includes(e.id)).map((e) => [e.id, e]));
const profiles = Object.fromEntries([...people, ...Object.values(operators)].map((e) =>
  [e.slug, JSON.parse(fs.readFileSync(path.join(dataRoot, "dist/profiles", e.slug + ".json"), "utf8"))]));
profiles[a.slug].schedule.months["2027-01"] = {
  shifts: { [a.fullName]: { 11: { sym: "2", kind: "shift" } }, [b.fullName]: { 11: { sym: "О", kind: "vac" } } },
  workplaces: { 11: { north: [a.fullName], arkhangelsk: [] } },
};
let rows = [];
let createBody = null;
let decision = null;
let failDecision = false;
let browser;
let januaryPollAnswer;
let delegated;
async function pageFor(role, url, width, fixedTime) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, timezoneId: "Europe/Moscow", reducedMotion: "reduce" });
  const account = operators[role] || (role === "author" ? a : b);
  const tokenSlug = role === "admin" ? "admin" : account.slug;
  await context.addInitScript((slug) => localStorage.setItem("otp_sess_" + slug, "qa-local"), tokenSlug);
  await context.addInitScript(() => {
    window.qaNotifications = [];
    window.Notification = class {
      static permission = "granted";
      constructor(title, options) { window.qaNotifications.push({ title, body: options.body }); }
      close() {}
    };
  });
  const errors = [];
  await context.route("**/*", async (route) => {
    const request = route.request();
    const parsed = new URL(request.url());
    const name = decodeURIComponent(parsed.pathname.slice(1));
    if (parsed.pathname.endsWith("/functions/v1/api")) {
      const { path, body } = request.postDataJSON() || {};
      if (path === "now_board_staff") {
        return route.fulfill({ json: [a, ...Object.values(operators)].map((e) =>
          ({ slug: e.id, page_hash: e.slug, fio: e.fullName })) });
      }
      if (path === "now_board_action") {
        if (body.action) delegated = { role, ...body };
        return route.fulfill({ json: body.action ? { ok: true, delivery:"sent" }
          : { ok: true, name: a.fullName, revision: "qa-rev", endHistory:role==="bolgov"?[]:[{at:"2026-12-23T12:15:00Z",actor:"Павел",previous:"18:00",until:"18:54",state:"sent"}], actions: ["shift_start", "absence_start", ...(["admin","frolov"].includes(role) ? ["set_end","clear_end"] : [])] } });
      }
      return route.fulfill({ json: [] });
    }
    if (parsed.pathname.includes("/rest/v1/rpc/")) {
      const rpc = parsed.pathname.split("/").at(-1);
      const body = request.postDataJSON() || {};
      let response = { ok: true, list: [] };
      if (rpc === "otp_schedule_view" || rpc === "otp_profile_get" || rpc === "otp_profile_get_start") response = { ok: true, payload: body.p_slug === "__data" ? data : profiles[body.p_slug] };
      if (rpc === "otp_schedule_get") response = { ok: true, schedule: { status: "draft", version: 18, cell: {
        [a.id]: { 1: "О", 2: "Б", 3: "В", 4: "2" }, __assignments: { 1: { SV: [a.id] } },
      } } };
      if (rpc === "otp_schedule_notices") response = {ok:true, messages: role === "author" && fixedTime === "2026-12-11T12:00:00+03:00"
        ? [{id:"poll:qa", kind:"poll", month:"2027-01", acked:[]}] : []};
      if (rpc === "otp_message_ack") response = {ok:true};
      if (rpc === "otp_poll_my") response = { ok: true, answers: {}, poll: { id: "p-2027-01", month: "2027-01", status: "open", params: { notice_revision: "qa-open" } } };
      if (rpc === "otp_poll_save") { januaryPollAnswer = body.p_answers; response = { ok: true }; }
      if (rpc === "otp_check_session") response = { ok: true, slug: tokenSlug, admin: role === "admin" };
      if (rpc === "otp_shift_options") response = { ok: true, actor: account.id, admin: false, employees: [
        { slug: a.id, name: a.fullName, days: { 6: "I", 12: "В" }, lines: {6: ["OLD","SV"]} },
        { slug: b.id, name: b.fullName, days: { 6: "В", 12: "II" } },
      ], legend: { I: { time: "05:00–14:00" }, II: { time: "08:00–17:00" }, В: { title: "Выходной" } } };
      if (rpc === "otp_shift_requests_list") response = { ok: true, actor: role === "admin" ? "admin" : account.id, admin: role === "admin", list: rows };
      if (rpc === "otp_shift_request_create") {
        createBody = body;
        rows = [{ id: "qa-request", kind: body.p_kind, author_slug: a.id, recipient_slug: b.id, author_name: a.fullName,
          recipient_name: b.fullName, own_date: body.p_date, target_date: body.p_target_date, own_shift: "I", target_shift: "II",
          snapshot: [{date: body.p_date, a_lines: ["OLD","SV"]}, {date: body.p_target_date, b_lines: ["TN"]}], status: "recipient_pending", note: "<тест>" }];
        response = { ok: true, id: "qa-request", status: "recipient_pending" };
      }
      if (rpc === "otp_shift_request_respond") {
        rows[0].status = body.p_accept ? "manager_pending" : "rejected";
        rows[0].recipient_answered_at = "2098-12-03T08:53:00Z";
        rows[0].decided_by = body.p_accept ? null : b.id;
        rows[0].decision_reason = body.p_reason;
        response = { ok: true, status: rows[0].status };
      }
      if (rpc === "otp_shift_request_decide") {
        decision = body;
        if (failDecision) response = { ok: false, error: "stale_schedule" };
        else {
          rows[0].status = body.p_approve ? "approved" : "rejected";
          rows[0].decided_by = "admin";
          rows[0].decision_reason = body.p_reason;
          rows[0].publication_tasks = [{ id: "job", kind: "publish_confluence_schedule", stage: "queued" }];
          response = { ok: true, status: rows[0].status };
        }
      }
      return route.fulfill({ json: response });
    }
    if (name === "version.txt") {
      const pagePath = new URL(request.frame().url()).pathname.slice(1);
      const html = fs.readFileSync(path.join(root, pagePath), "utf8");
      const version = JSON.parse(html.match(/window.OTP_BOOT = (\{[^;]+\})/)[1]).v;
      return route.fulfill({ body: version });
    }
    if (parsed.hostname !== "otp.test") return route.fulfill({ json: [] });
    const target = path.resolve(root, name || "1bceb335668c/index.html");
    if (!target.startsWith(root + path.sep) || !fs.existsSync(target)) return route.fulfill({ status: 404, body: "" });
    const type = target.endsWith(".js") ? "text/javascript" : target.endsWith(".css") ? "text/css" : target.endsWith(".html") ? "text/html" : "application/octet-stream";
    return route.fulfill({ contentType: type, body: fs.readFileSync(target) });
  });
  const page = await context.newPage();
  if (fixedTime) await page.clock.setFixedTime(new Date(fixedTime));
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("https://otp.test/" + url);
  return { page, context, errors };
}
async function runDelegation() {
  const cases = [["admin", 1440], ["frolov", 1440], ["bolgov", 3440], ["bolgov", 390], ["author", 1440]];
  for (const [role, width] of cases) {
    const url = role === "admin" ? "1bceb335668c/index.html" : `team/${(operators[role] || a).slug}/start/index.html`;
    const { page, context, errors } = await pageFor(role, url, width, "2026-12-11T12:00:00+03:00");
    try {
      if (role === "author") {
        await page.locator("#st-actions [data-act=start]").waitFor();
        await page.waitForFunction(() => window.qaNotifications.some((n) => n.title === "Открыт опрос по графику"));
        assert.equal(await page.locator("[data-status-for]").count(), 0);
        continue;
      }
      const button = page.locator(`[data-status-for="${a.id}"]`).first();
      await button.waitFor();
      if (operators[role]) assert.equal(await page.locator(`[data-status-for="${role}"]`).count(), 0);
      const side = page.locator("#home-side");
      const before = role === "admin" ? await side.boundingBox() : null;
      await button.click();
      const dialog = page.getByRole("dialog", { name: "Изменить статус сотрудника" });
      await dialog.getByText(a.fullName, { exact: true }).waitFor();
      if (role === "admin" || role === "frolov") {
        await dialog.getByLabel("Действие").selectOption("set_end");
        await dialog.locator("input[name=until]").fill("18:54");
        await dialog.getByRole("button", {name:"Подтвердить"}).click();
        await dialog.waitFor({state:"hidden"});
        await page.locator("#otp-end-toast").filter({hasText:"Телемост подтвердил отправку"}).waitFor();
        assert.equal(delegated.action,"set_end");
        assert.equal(delegated.reason,"18:54");
        await button.click();
        await dialog.locator("[data-history] summary").click();
        await dialog.getByText(/Павел · 18:00 → 18:54/).waitFor();
        await dialog.getByLabel("Действие").selectOption("clear_end");
        await dialog.getByRole("button",{name:"Подтвердить"}).click();
        await dialog.waitFor({state:"hidden"});
        assert.equal(delegated.action,"clear_end");
        await button.click();
        await dialog.getByText(a.fullName,{exact:true}).waitFor();
      } else assert.equal(await dialog.locator("option[value=set_end]").count(),0);
      if (before) {
        const after = await side.boundingBox();
        assert.equal(after.x, before.x);
        assert.equal(after.width, before.width);
      }
      if (role === "bolgov") {
        await dialog.getByLabel("Действие").selectOption("absence_start");
        assert.equal(await dialog.getByLabel("Причина").inputValue(), "");
        await dialog.getByLabel("Причина").selectOption("По заявке");
        const ticket = dialog.getByLabel("Номер заявки");
        assert.equal(await ticket.evaluate((field) => field.checkValidity()), false);
        await ticket.fill("HELP-123456");
        assert.equal(await ticket.evaluate((field) => field.checkValidity()), true);
      }
      const bounds = await dialog.boundingBox();
      const viewport = page.viewportSize();
      assert.ok(Math.abs(bounds.x + bounds.width / 2 - viewport.width / 2) <= 1,
        `Окно статуса смещено по горизонтали: ${role}, ${width}px`);
      assert.ok(Math.abs(bounds.y + bounds.height / 2 - viewport.height / 2) <= 1,
        `Окно статуса смещено по вертикали: ${role}, ${width}px`);
      await dialog.getByRole("button", { name: "Подтвердить" }).click();
      await dialog.waitFor({ state: "hidden" });
      assert.equal(delegated.role, role);
      assert.equal(delegated.target, a.id);
      assert.equal(delegated.revision, "qa-rev");
      assert.equal(delegated.action, role === "bolgov" ? "absence_start" : "shift_start");
      if (role === "bolgov") assert.equal(delegated.reason, "По заявке — HELP-123456");
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  }
}
async function run(width) {
  rows = [];
  const author = await pageFor("author", `team/${a.slug}/graph/index.html`, width, "2026-12-10T12:00:00+03:00");
  await author.page.locator('.sr-entry a[href="#shift-requests"]').waitFor();
  assert.equal(await author.page.locator('.sr-entry a').textContent(), "Обменять смену");
  await author.page.locator('#gs-period [data-period="next"]').click();
  await author.page.locator("#gs-workplaces summary").click();
  assert.equal(await author.page.locator('#gs-workplaces-table abbr[title="ЦО Северодвинск"]').count(), 1);
  assert.match(await author.page.locator("#gs-workplaces-table").textContent(), /Дистанционно/i);
  const form = author.page.locator(".sr-form");
  await form.waitFor();
  await form.locator('[name="date"]').fill("2098-12-06");
  await form.locator('[name="targetDate"]').fill("2098-12-12");
  await form.locator('[name="recipient"]').selectOption(b.id);
  await author.page.waitForFunction(() => document.querySelector(".sr-preview")?.textContent.includes("08:00–17:00"));
  await form.locator('[name="kind"]').selectOption("gift");
  await author.page.waitForFunction(() => document.querySelector(".sr-target-label").hidden);
  assert.equal(await form.locator('[name="targetDate"]').evaluate((e) => e.required), false);
  await author.page.waitForFunction(() => !document.querySelector('.sr-form [type="submit"]').disabled);
  await form.locator('[type="submit"]').click();
  await author.page.waitForFunction(() => document.querySelector(".sr-list")?.textContent.includes("Ожидает ответа сотрудника"));
  assert.match(await author.page.locator('.sr-recipient-answer').textContent(), /ещё не ответил/);
  assert.equal(await author.page.locator('[data-action="approve"]').count(), 0);
  assert.equal(createBody.p_kind, "gift");
  assert.equal(createBody.p_target_date, null);
  assert.equal(createBody.p_expected.own_shift, "I");
  rows = [];
  await author.page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await form.locator('[name="kind"]').selectOption("swap");
  await author.page.waitForFunction(() => !document.querySelector('.sr-form [type="submit"]').disabled);
  await form.locator('[type="submit"]').click();
  await author.page.waitForFunction(() => document.querySelector(".sr-list")?.textContent.includes("Ожидает ответа сотрудника"));
  assert.equal(createBody.p_target_date, "2098-12-12");
  assert.equal(createBody.p_kind, "swap");
  assert.equal(await author.page.locator(".sr-card script").count(), 0);
  assert.match(await author.page.locator(".sr-card").first().innerText(), /05:00–14:00 · OLD, SV/);
  assert.match(await author.page.locator(".sr-card").first().innerText(), /08:00–17:00 · TN/);
  const recipient = await pageFor("recipient", `team/${b.slug}/graph/index.html`, width);
  assert.equal(await recipient.page.locator('[data-action="accept"]').textContent(), "Согласен");
  assert.equal(await recipient.page.locator('[data-action="decline"]').textContent(), "Отказ");
  await recipient.page.locator('[data-action="accept"]').click();
  await recipient.page.waitForFunction(() => document.querySelector(".sr-list")?.textContent.includes("Ожидает решения руководителя"));
  const manager = await pageFor("admin", "1bceb335668c/index.html", width);
  await manager.page.locator('.sr-recipient-answer').waitFor();
  const confirmation = await manager.page.locator('.sr-recipient-answer').textContent();
  assert.ok(confirmation.includes(b.fullName + " — согласен"));
  assert.match(confirmation, /11:53 МСК/);
  await manager.page.locator('[data-action="approve"]').click();
  await manager.page.waitForFunction(() => document.querySelector(".sr-list")?.textContent.includes("Confluence: в очереди"));
  assert.equal(decision.p_approve, true);
  rows[0].status = "manager_pending";
  failDecision = true;
  await manager.page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await manager.page.locator('[data-action="approve"]').click();
  await manager.page.waitForFunction(() => document.querySelector(".sr-message")?.textContent.includes("График изменился"));
  assert.equal(rows[0].status, "manager_pending");
  failDecision = false;
  await manager.page.locator(".sr-card textarea").fill("Не хватает покрытия");
  await manager.page.locator('[data-action="reject"]').click();
  await manager.page.waitForFunction(() => document.querySelector(".sr-list")?.textContent.includes("Отказано"));
  await author.page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await author.page.waitForFunction(() => document.querySelector(".sr-list")?.textContent.includes("Не хватает покрытия"));
  assert.match(await manager.page.locator('.sr-recipient-answer').textContent(), /согласен/);
  rows[0].decided_by = b.id;
  rows[0].decided_at = "2098-12-03T09:00:00Z";
  await manager.page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await manager.page.waitForFunction(() => document.querySelector('.sr-recipient-answer').textContent.includes('согласен'));
  rows[0].decided_at = rows[0].recipient_answered_at;
  await manager.page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await manager.page.waitForFunction(() => document.querySelector('.sr-recipient-answer').textContent.includes('отказался'));
  assert.equal(await manager.page.locator('[data-action="approve"]').count(), 0);
  const managerView = await pageFor("admin", `team/${a.slug}/graph/index.html`, width);
  await managerView.page.locator('.sr-entry a').click();
  const viewedForm = managerView.page.locator('.sr-form');
  await viewedForm.waitFor();
  assert.match(await managerView.page.locator('#shift-requests').textContent(), /Просмотр руководителя/);
  await viewedForm.locator('[name="date"]').fill("2098-12-06");
  await viewedForm.locator('[name="targetDate"]').fill("2098-12-12");
  await viewedForm.locator('[name="recipient"]').selectOption(b.id);
  await managerView.page.waitForFunction(() => document.querySelector('.sr-preview').textContent.includes('05:00–14:00'));
  assert.equal(await viewedForm.locator('[name="recipient"] option[value="'+a.id+'"]').count(), 0);
  assert.equal(await viewedForm.locator('[type="submit"]').isDisabled(), true);
  const lastCreate = createBody;
  await viewedForm.evaluate(form => form.dispatchEvent(new Event('submit', {bubbles:true,cancelable:true})));
  assert.equal(createBody, lastCreate);
  const duties = await pageFor("admin", "1bceb335668c/duties/index.html", width);
  await duties.page.locator(".dt-calendar").waitFor();
  assert.equal(await duties.page.locator('[data-duty-mode="month"]').getAttribute("aria-pressed"), "true");
  assert.ok(await duties.page.locator(".dt-calendar thead th").count() >= 29);
  await duties.page.locator("#duty-date").fill("2098-12-01");
  await duties.page.locator("#duty-date").press("Tab");
  assert.equal(await duties.page.locator("#duty-date").inputValue(), "2098-12-01");
  const personRow = duties.page.locator(".dt-calendar tbody tr").filter({ hasText: a.fullName });
  assert.doesNotMatch(await personRow.locator("td").nth(0).textContent(), /OLD/);
  assert.match(await personRow.locator("td").nth(1).textContent(), /OLD/);
  await duties.page.locator('[data-duty-mode="week"]').click();
  assert.equal(await duties.page.locator(".dt-calendar thead th").count(), 8);
  await duties.page.locator('[data-duty-mode="day"]').click();
  assert.equal(await duties.page.locator("#duty-board .dt-day").count(), 1);
  const january = await pageFor("author", `team/${a.slug}/poll/index.html`, width);
  const poll = january.page.locator(".poll-ui");
  await poll.waitFor();
  const dayButtons = (day) => poll.locator(`[data-cal="weekend"][data-day="${day}"]`);
  for (const day of [1, 2, 11]) assert.equal(await dayButtons(day).count(), 0);
  for (const day of [3, 4, 5, 6, 8, 9, 10, 16, 17]) {
    assert.deepEqual(await dayButtons(day).allTextContents(), ["05:00", "08:00"]);
  }
  assert.deepEqual(await dayButtons(7).allTextContents(), ["05:00", "10:00"]);
  assert.match(await poll.textContent(), /07:30–07:45 и 09:30–09:45/);
  assert.match(await poll.textContent(), /11:30–11:45 и 13:30–13:45/);
  await dayButtons(7).last().click();
  assert.equal(await dayButtons(7).last().evaluate((el) => el.classList.contains("is-sel")), true);
  assert.equal(await poll.locator('input[data-pd="remote"][value="7"]').count(), 0);
  await poll.getByText("11.01", { exact: true }).click();
  await poll.locator("#poll-save").click();
  await poll.getByText("Сохранено. Можно поправить до срока.").waitFor();
  assert.deepEqual(januaryPollAnswer.weekend_dates, [7]);
  assert.deepEqual(januaryPollAnswer.weekend_times, {7: "10:00"});
  assert.deepEqual(januaryPollAnswer.remote_dates, [11]);
  const schedule = await pageFor("admin", "1bceb335668c/schedule/index.html", width);
  const grid = schedule.page.locator("#sch-line-calendar");
  const roleCell = (day) => grid.locator(`[data-slug="${a.id}"][data-day="${day}"]`);
  await roleCell(1).waitFor();
  assert.equal(await roleCell(1).locator(".sch-role-absence-mark").textContent(), "О · Отпуск");
  assert.match(await roleCell(1).textContent(), /SV/);
  assert.equal(await roleCell(2).locator(".sch-role-absence-mark").textContent(), "Б · Больничный");
  assert.equal(await roleCell(3).locator(".sch-role-absence-mark").textContent(), "В · Выходной");
  assert.equal(await roleCell(4).locator(".sch-role-absence-mark").count(), 0);
  const target = roleCell(1);
  await target.hover();
  const cross = await target.evaluate((button) => {
    const table = button.closest("table");
    const col = button.parentElement.cellIndex;
    return {
      row: button.closest("tr").classList.contains("sch-hover-row"),
      heading: table.rows[0].cells[col].classList.contains("sch-hover-column"),
      column: table.querySelectorAll(".sch-hover-column").length === table.rows.length,
      styled: getComputedStyle(table.rows[0].cells[col]).backgroundImage.includes("gradient"),
    };
  });
  assert.deepEqual(cross, { row: true, heading: true, column: true, styled: true });
  await schedule.page.locator("#sch-line-tools").scrollIntoViewIfNeeded();
  await schedule.page.locator("#sch-line-tools button").first().hover();
  assert.equal(await grid.locator(".sch-hover-column, .sch-hover-row").count(), 0);
  assert.deepEqual(schedule.errors, []);
  await schedule.context.close();
  for (const result of [author, recipient, manager, managerView, duties, january]) {
    assert.deepEqual(result.errors, []);
    assert.ok(await result.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2), `Переполнение: ${width}`);
    await result.context.close();
  }
}
(async () => {
  browser = await chromium.launch({ executablePath: process.env.OTP_QA_BROWSER || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" });
  try {
    await runDelegation();
    for (const width of [1440, 390]) await run(width);
    console.log("Статусы трёх руководителей, правая панель, обмен и январский опрос проверены.");
  }
  finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exitCode = 1; });
