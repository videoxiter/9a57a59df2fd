/* Итоги месяца: черновик, проверяемый импорт Jira и публикация редакции. */
(function (scope) {
  "use strict";
  const keys = ["quality", "learnability", "initiative", "engagement", "discipline"];
  const labels = ["Качество", "Обучаемость", "Инициатива", "Вовлечённость", "Требования к работе"];
  const months = ["Январь", "Февраль", "Март", "Апрель", "Май", "Июнь", "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"];
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const number = (v) => v === "" || v == null ? null : Number(String(v).replace(/\s/g, "").replace(",", "."));
  const rub = (v) => v == null ? "не назначено" : new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(v) + " ₽";
  const period = (m) => months[Number(m.slice(5)) - 1] + " " + m.slice(0, 4);
  function csv(text) {
    text = text.replace(/^\uFEFF/, "");
    const header = text.split(/\r?\n/, 1)[0];
    const sep = (header.match(/;/g) || []).length > (header.match(/,/g) || []).length ? ";" : ",";
    const rows = []; let row = [], cell = "", quoted = false, closed = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
        else if (c === '"') { quoted = false; closed = true; }
        else cell += c;
      } else if (c === '"' && !cell && !closed) quoted = true;
      else if (c === sep) { row.push(cell); cell = ""; closed = false; }
      else if (c === "\r" || c === "\n") {
        if (c === "\r" && text[i + 1] === "\n") i++;
        row.push(cell); if (row.some(Boolean)) rows.push(row);
        row = []; cell = ""; closed = false;
      } else {
        if (closed && !/\s/.test(c)) throw new Error("Некорректные кавычки CSV");
        if (!closed) cell += c;
      }
    }
    if (quoted) throw new Error("В CSV не закрыты кавычки");
    row.push(cell); if (row.some(Boolean)) rows.push(row);
    if (rows.length < 2) throw new Error("В файле нет задач");
    const names = rows.shift();
    rows.forEach((r, i) => { if (r.length !== names.length) throw new Error(`Запись ${i + 2}: число полей отличается от заголовка`); });
    return rows.map((r) => {
      const fields = {};
      names.forEach((k, i) => { (fields[k] ||= []).push(r[i]); });
      return fields;
    });
  }
  function minutes(value) {
    if (!value) return null;
    const text = value.toLowerCase().replace(/,/g, "."); let total = 0, found = false;
    for (const match of text.matchAll(/(\d+(?:\.\d+)?)\s*(час\w*|ч\b|мин\w*|м\b)/gu)) {
      total += Number(match[1]) * (match[2].startsWith("ч") ? 60 : 1); found = true;
    }
    return found && Number.isInteger(total) ? total : null;
  }
  function duration(n) {
    if (n == null) return "время не указано";
    const word = (v, forms) => forms[v % 100 >= 11 && v % 100 <= 14 ? 2 : v % 10 === 1 ? 0 : v % 10 >= 2 && v % 10 <= 4 ? 1 : 2];
    const hours = Math.floor(n / 60), mins = n % 60;
    return [hours ? hours + " " + word(hours, ["час", "часа", "часов"]) : "", mins || !hours ? mins + " " + word(mins, ["минута", "минуты", "минут"]) : ""].filter(Boolean).join(" ");
  }
  function parseJira(text, kind) {
    return csv(text).map((f) => {
      const get = (name) => (f[name] || []).find((v) => v.trim())?.trim() || "";
      const custom = (name) => get("Пользовательское поле (" + name + ")");
      const key = get("Ключ проблемы");
      if (!/^[A-Z][A-Z0-9_]*-\d+$/.test(key)) throw new Error("Не найден ключ задачи Jira");
      if (kind === "tania" && !get("Исполнитель")) throw new Error(key + ": не указан исполнитель");
      const type = get("Тип задачи"), status = get("Статус");
      if (kind === "sale" && !/продаж/i.test(type)) throw new Error(key + ": это не продажа оборудования");
      if (kind === "tania" && !/тания/i.test(type + " " + (f.Метки || []).join(" "))) throw new Error(key + ": отсутствует признак «Тании»");
      if (kind === "sale" && !/^(?:завершени[ея] продажи|продан[ао]?|закрыт[ао]?)$/iu.test(status)) throw new Error(key + ": продажа ещё не завершена");
      if (kind === "tania" && !/^(?:закрыт[ао]?|выполнен[ао]?|реш[её]н[ао]?|заверш[её]н[ао]?|готово)$/iu.test(status)) throw new Error(key + ": задача «Тании» ещё не выполнена");
      const owner = kind === "sale"
        ? { seller: custom("Продавший сотрудник") || get("Продавший сотрудник") }
        : { assignee: get("Исполнитель") };
      return { key, kind, ...owner, title: get("Тема"), status,
        resolved: get("Дата решения"), created: get("Cоздано") || get("Создано"),
        model: custom("Фактическая модель"), inventory: custom("Инвентарный номер"),
        price: Number.isFinite(number(custom("Цена"))) ? number(custom("Цена")) : null, minutes: minutes(custom("Затраченное время ОТП")),
        work: custom("Результат работы/как решено"), office: custom("Отдел/офис"),
        sourceComments: f.Комментарий || [] };
    });
  }
  function kpiPay(pct) {
    if (pct == null) return null;
    const scale = [[150, 5000], [145, 4500], [140, 4000], [135, 3500], [130, 3000], [125, 2500], [120, 2000], [115, 1500], [110, 1000], [105, 500], [98, 0], [95, -250], [90, -500], [87, -1000], [80, -2500], [0, -5000]];
    return scale.find(([from]) => pct >= from)?.[1] ?? null;
  }
  const slaPay = (sla) => sla == null ? null : sla < 80 ? 0 : sla < 85 ? 500 : sla < 90 ? 1000 : sla < 95 ? 1500 : 2000;
  function weekendInfo(person, month, data) {
    const shifts = data.schedule?.months?.[month]?.shifts;
    const employee = (data.employees || []).find((p) => p.id === person.id);
    const ids = [person.id, person.staffSlug, employee?.slug].filter(Boolean);
    const mapped = (data.schedule?.people || []).filter((p) => p.slug && ids.includes(p.slug)).map((p) => p.fio);
    const name = [...mapped, employee?.fullName, person.scheduleName].find((fio) => fio && shifts && Object.hasOwn(shifts, fio));
    if (!name) return { count: null, days: [], nightCount: null };
    const maxDay = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
    const days = Object.entries(shifts[name]).filter(([day, info]) => {
      const sym = String(typeof info === "string" ? info : info?.sym || "").trim().toUpperCase().replace(/P/g, "Р");
      return /^\d{1,2}$/.test(day) && Number(day) >= 1 && Number(day) <= maxDay && ["I", "II", "III", "1!", "2!", "2Р", "3Р"].includes(sym);
    }).map(([day]) => Number(day)).sort((a, b) => a - b);
    const nightCount = days.filter((day) => { const info = shifts[name][String(day)]; return String(typeof info === "string" ? info : info?.sym || "").trim().toUpperCase() === "I"; }).length;
    return { count: days.length, days, nightCount };
  }
  function syncWeekendCounts(draft, data, resetId) {
    let changed = false;
    for (const person of draft.people) {
      const before = JSON.stringify(person), info = weekendInfo(person, draft.month, data);
      person.weekend_auto_count = info.count; person.weekend_days = info.days;
      if (person.id === resetId) person.weekend_count_manual = false;
      if (!person.weekend_count_manual) person.weekend_count = info.count;
      person.weekend_night_count = Math.min(number(person.weekend_count) || 0, info.nightCount ?? person.weekend_night_count ?? 0);
      changed ||= before !== JSON.stringify(person);
    }
    return changed;
  }
  function unifyDraft(input, data, roster = []) {
    const draft = structuredClone(input);
    for (const person of draft.people) {
      const original = roster.find((p) => p.id === person.id || p.staffSlug === person.id);
      if (!person.scheduleName && original?.scheduleName) person.scheduleName = original.scheduleName;
    }
    if (Number(draft.rulesVersion || 1) === 1) {
      for (const person of draft.people) {
        const oldCount = (number(person.night_count) || 0) + (number(person.day_count) || 0);
        person.weekend_count_manual = oldCount !== 0;
        person.weekend_count = oldCount;
        person.weekend_night_count = number(person.night_count) || 0;
        if (number(person.night_override) != null || number(person.day_override) != null) {
          person.weekend_override = (number(person.night_override) ?? (number(person.night_count) || 0) * Number(draft.shiftRate))
            + (number(person.day_override) ?? (number(person.day_count) || 0) * (number(person.day_rate) ?? Number(draft.shiftRate)));
        }
        person.weekend_reason = [person.night_reason, person.day_reason].filter(Boolean).join("; ");
      }
    }
    draft.rulesVersion = 2;
    syncWeekendCounts(draft, data);
    return draft;
  }
  function setAdaptation(person, enabled) {
    if (enabled && !person.beforeAdaptation) {
      person.beforeAdaptation = { mode: person.mode, reason: person.noKpiReason };
      person.mode = "none";
      person.noKpiReason = "Обучение и адаптация";
    } else if (!enabled && person.beforeAdaptation) {
      person.mode = person.beforeAdaptation.mode;
      person.noKpiReason = person.beforeAdaptation.reason;
      delete person.beforeAdaptation;
    }
  }
  function calculation(person, draft) {
    const scores = keys.map((k) => number(person[k]));
    const avg = person.mode === "auto" && scores.every((v) => v != null) ? scores.reduce((s, v) => s + v, 0) / 5 : null;
    const pct = person.mode === "none" ? null : person.mode === "manual" ? number(person.percent) : avg == null ? null : 50 + avg * 10;
    const override = (key, value) => person[key] == null || person[key] === "" ? value : number(person[key]);
    const unified = Number(draft.rulesVersion || 1) === 2;
    const weekendTotal = override("weekend_override", number(person.weekend_count) == null ? null : Number(person.weekend_count) * Number(draft.shiftRate));
    const nightCount = number(person.weekend_night_count) || 0;
    const weekendCents = Math.round(weekendTotal * 100), count = Number(person.weekend_count);
    const night = unified ? weekendTotal == null ? null : number(person.weekend_override) == null ? nightCount * Number(draft.shiftRate)
      : count > 0 ? Math.sign(weekendCents) * Math.floor((Math.abs(weekendCents) * nightCount + count / 2) / count) / 100 : 0
      : override("night_override", Number(person.night_count || 0) * Number(draft.shiftRate));
    const day = unified ? weekendTotal == null ? null : (Math.round(weekendTotal * 100) - Math.round(night * 100)) / 100 : override("day_override", Number(person.day_count || 0) * Number(person.day_rate ?? draft.shiftRate));
    const weekend = night == null || day == null ? null : (Math.round(night * 100) + Math.round(day * 100)) / 100;
    const kpi = override("kpi_override", person.mode === "none" ? 0 : kpiPay(pct));
    const sla = override("sla_override", person.beforeAdaptation ? 0 : slaPay(number(draft.sla)));
    const items = draft.items.filter((x) => x.employee === person.id && x.included !== false);
    const sale = items.filter((x) => x.kind === "sale").reduce((s, x) => s + (number(x.amount) || 0), 0);
    const extra = items.filter((x) => x.kind !== "sale").reduce((s, x) => s + (number(x.amount) || 0), 0);
    const complete = [night, day, kpi, sla].every((v) => v != null) && items.every((x) => number(x.amount) != null);
    const total = complete ? [night, day, kpi, sla, ...items.map((x) => number(x.amount))].reduce((s, value) => s + Math.round(value * 100), 0) / 100 : null;
    const divisor = Number(draft.divisor);
    const denominator = Math.round(divisor * 10000);
    const gross = total != null && denominator > 0 && divisor <= 1 ? Math.floor((Math.round(total * 100) * 100 + denominator - 1) / denominator) : null;
    return { avg, pct, night, day, weekend, kpi, sla, sale, extra, total, gross, complete };
  }
  function itemText(item) {
    const amount = number(item.amount);
    const prefix = amount == null ? "[сумма не назначена]" : (amount >= 0 ? "+" : "") + amount;
    if (item.textEdited) return prefix + " - " + (item.text || "").replace(/^\s*(?:[+-]?\d[\d\s]*(?:[.,]\d+)?|\[сумма не назначена\])\s*[-–—]\s*/u, "");
    if (item.kind === "sale") return `${prefix} - Продажа оборудования "${item.model || "[указать модель]"}${item.inventory ? " (" + item.inventory + ")" : ""}" за ${item.price ?? "[указать цену]"} руб. - ${item.key}`;
    if (item.kind === "tania") return `${prefix} - ООО МКК "Тания" (${duration(item.minutes)}) - ${item.work || "[указать выполненную работу]"}${item.office ? ' на оф. "' + item.office + '"' : ""} (${item.key})`;
    return `${prefix} - ${item.text || "[указать основание]"}`;
  }
  function taniaText(draft) {
    const parts = [period(draft.month).toUpperCase()]; let allMinutes = 0, allAmount = 0, incomplete = false;
    const people = [...draft.people, { id: "", name: "Не назначен сотрудник" }];
    const cash = (v, decimals = 0) => new Intl.NumberFormat("ru-RU", { minimumFractionDigits: decimals, maximumFractionDigits: 2 }).format(v) + " руб.";
    for (const person of people) {
      const items = draft.items.filter((x) => x.employee === person.id && x.kind === "tania" && x.included !== false);
      if (!items.length) continue;
      let sum = 0, mins = 0, missing = false;
      const names = person.name.split(/\s+/);
      const name = names.length >= 3 && !names[1].includes(".") ? names[0] + " " + names.slice(1).map((s) => s[0] + ".").join("") : person.name;
      parts.push("", name + ":");
      for (const item of items) {
        parts.push(itemText(item) + ";");
        sum += number(item.amount) || 0; mins += item.minutes || 0;
        missing ||= number(item.amount) == null || item.minutes == null;
      }
      missing ||= !person.id;
      parts.push(`ВСЕГО – ${duration(mins)} = ${cash(sum)}${missing ? " (расчёт не завершён)" : ""}`);
      allMinutes += mins; allAmount += sum; incomplete ||= missing;
    }
    parts.push("", `ВСЕГО: ${duration(allMinutes)} = ${cash(allAmount, 2)}${incomplete ? " (расчёт не завершён)" : ""}`);
    return parts.join("\n");
  }
  function sellerId(value, people) {
    const normalize = (s) => String(s || "").trim().replace(/\s+/g, " ").toLowerCase();
    const seller = normalize(value);
    if (!seller) return "";
    const matches = people.filter((p) => [p.login, p.login?.split("@")[0], p.id, p.staffSlug, p.name]
      .some((field) => normalize(field) === seller));
    return matches.length === 1 ? matches[0].id : "";
  }
  function saleBonus(price, percent) {
    return price != null && Number.isFinite(percent) ? Math.round(price * percent) / 100 : null;
  }
  function makeRoster(employees, staff) {
    const active = employees.filter((person) => person.status !== "left");
    const boss = active.find((person) => /^руководитель(?:\s|$)/iu.test(person.role || ""));
    const admin = staff.find((person) => person.slug === "admin");
    const used = new Set();
    const rows = active.map((person) => {
      const account = staff.find((s) => s.slug === person.id || s.page_hash && s.page_hash === person.slug) || (person === boss ? admin : null);
      if (account) used.add(account.slug);
      const row = { id: person.id, name: person.fullName, scheduleName: person.fullName, login: account?.login || "", staffSlug: account?.slug || person.id,
        mode: person === boss || person.id === "frolov" ? "manual" : "auto",
        weekend_count: null, weekend_count_manual: false };
      if (row.mode === "auto" && person.status === "adaptation") setAdaptation(row, true);
      return row;
    });
    for (const account of staff.filter((s) => s.active !== false && !used.has(s.slug))) {
      rows.push({ id: account.slug, name: account.fio || account.slug, scheduleName: account.fio || "", login: account.login || "", staffSlug: account.slug,
        mode: ["admin", "frolov"].includes(account.slug) ? "manual" : "auto", weekend_count: null, weekend_count_manual: false });
    }
    return rows;
  }
  // Правила awards_for_row и compute_stars из scripts/generate_data.py.
  function awardPreview(draft, data) {
    const catalog = data.awardsCatalog || [];
    const byTitle = new Map(catalog.map(a => [a.title.toLowerCase(), a.id]));
    const title = id => catalog.find(a => a.id === id)?.title || id;
    const employees = new Map(data.employees.map(e => [e.id, e]));
    const level = stars => Math.min(10, 1 + Math.floor(stars / 10));
    const tier = id => ["starter", "growing", "pro", "legend"].indexOf(id) + 1;
    const mean = p => p && keys.every(k => Number.isInteger(p[k]) && p[k] >= 0 && p[k] <= 10)
      ? keys.reduce((s, k) => s + p[k], 0) / 5 : null;
    const rated = draft.people.filter(p => p.mode === "auto" && mean(p) != null && employees.get(p.id)?.status !== "left");
    rated.sort((a,b) => mean(b) - mean(a) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const provisional = draft.people.some(p => p.mode === "auto" && mean(p) == null);
    const periods = [...new Set(data.employees.flatMap(e => (e.history || []).map(h => h.key)))]
      .filter(m => m < draft.month).sort();
    const rows = draft.people.map(p => {
      const employee = employees.get(p.id);
      if (!employee) return { p, error: "Нет профиля для расчёта" };
      const history = (employee.history || []).filter(h => h.key < draft.month).sort((a,b) => a.key.localeCompare(b.key));
      const avg = p.mode === "auto" ? mean(p) : null;
      if (p.mode === "auto" && avg == null) return { p, error: "Нужны пять оценок KPI" };
      const auto = [];
      if (avg != null) {
        auto.push(avg >= 9 ? "legend" : avg >= 8 ? "pro" : avg >= 7 ? "growing" : "starter");
        if (rated[0] === p) auto.push("top");
        keys.forEach(k => { if (p[k] === 10) auto.push(k === "learnability" ? "learning" : k); });
        if (avg === 10) auto.push("perfect");
        const previous = n => mean(history.find(h => h.key === periods.at(-n)));
        const prev = previous(1), earlier = previous(2);
        if (prev != null && avg - prev >= 1) auto.push("breakthrough");
        if (earlier != null && prev != null && earlier <= prev && prev <= avg) auto.push("stability");
      }
      const manual = new Set((p.awardsText || "").split("\n").map(t => t.trim().toLowerCase()).filter(Boolean).map(t => byTitle.get(t)));
      const duplicates = auto.filter(id => manual.has(id));
      const row = { p, auto, duplicates, manual: [...manual].filter(id => id && !auto.includes(id)) };
      if (manual.has(undefined)) return { ...row, error: "Проверьте название ручной награды" };
      if (!Number.isInteger(p.stars_ot ?? 0)) return { ...row, error: "Укажите целое число звёзд" };
      const log = (employee.starLog || []).filter(x => x.key < draft.month).sort((a,b) => a.key.localeCompare(b.key));
      const before = log.at(-1)?.total ?? 0;
      if (!log.length && history.some(h => mean(h) != null || h.awards?.length || h.stars_ot != null))
        return { ...row, error: "Нет истории звёзд" };
      const reasons = [];
      const last = history.map(mean).filter(v => v != null).at(-1);
      if (avg != null && last != null) {
        const change = Math.round((avg - last) * 100) / 100;
        if (change > 0) reasons.push([1, "Рост KPI"]);
        if (change <= -1) reasons.push([-1, "Снижение KPI на 1 и более"]);
        if (avg >= 9) reasons.push([1, "Средний KPI от 9"]);
        if (avg < 5) reasons.push([-1, "Средний KPI ниже 5"]);
      }
      const counts = new Map();
      let best = 0;
      for (const h of history) for (const a of h.awards || []) {
        counts.set(a.id, (counts.get(a.id) || 0) + 1);
        best = Math.max(best, tier(a.id));
      }
      for (const id of new Set([...auto, ...manual])) {
        const count = counts.get(id) || 0;
        if (id !== "starter") {
          if (!count && (!tier(id) || tier(id) > best)) reasons.push([1, "Впервые · " + title(id)]);
          if ((count + 1) % 10 === 0) reasons.push([1, (count + 1) + " раз · " + title(id)]);
        }
        best = Math.max(best, tier(id));
      }
      const automatic = reasons.reduce((sum,[n]) => sum + n, 0);
      if (p.stars_ot) reasons.push([p.stars_ot, "Решение руководителя"]);
      const after = Math.max(0, before + automatic + (p.stars_ot || 0));
      return { ...row, reasons, before, after, automatic, from: level(before), to: level(after) };
    });
    return { rows, provisional, title };
  }

  const signed = n => n > 0 ? "+" + n : String(n);
  function rewardLine(row, preview, personal = false) {
    const labels = ids => ids.map(id => `<span class="mr-medal">${esc(preview.title(id))}</span>`).join(" ");
    const { p, auto, duplicates, manual, reasons, before, after, from, to } = row;
    const stars = row.error ? "" : `<div class="mr-star-result"><strong>★ ${before} → ${after} (${signed(after - before)})</strong>
      <span class="${from !== to ? "mr-pub-ok" : ""}">LVL ${from} → ${to}</span></div>`;
    return `<div class="mr-reward">
      <div>${personal ? "<b>Прогноз за месяц</b>" : `<button type="button" class="mr-jump" data-reward-id="${esc(p.id)}">${esc(p.name)}</button>`}
      ${row.error ? `<div class="staff-hint">${esc(row.error)}</div>` : stars}</div>
      <div>${auto ? `<div>Автоматически · ${auto.length ? labels(auto) : "нет наград"}</div>
      ${manual.length ? `<div>Вручную · ${labels(manual)}</div>` : ""}
      ${duplicates.length ? `<div class="mr-overlap">Уже начисляется автоматически · ${esc(duplicates.map(preview.title).join(", "))}. Учтём один раз.</div>` : ""}` : ""}
      ${reasons ? `<div class="staff-hint">Звёзды автоматически ${signed(row.automatic)} · вручную ${signed(p.stars_ot || 0)}</div>
      ${reasons.length ? `<details><summary>За что начислены звёзды · ${esc(p.name)}</summary>
      ${reasons.map(([n,why]) => `<div>${signed(n)} · ${esc(why)}</div>`).join("")}</details>` : ""}` : ""}</div></div>`;
  }
  async function download1C(month, button, notify) {
    if (!month) return notify("Выберите месяц", true);
    if (button.disabled) return;
    button.disabled = true;
    notify("Готовим данные для 1С за " + period(month));
    try {
      const { workbook, rowsFor1C } = await import("./one-c.mjs?v=20261228-brief");
      const snapshot = await scope.OTP_AUTH.monthly("one_c", month);
      if (snapshot.month !== month || !Number.isInteger(snapshot.version)) throw new Error("Не удалось подтвердить редакцию итогов");
      const rows = rowsFor1C(snapshot, calculation);
      const url = URL.createObjectURL(workbook(rows, month));
      const link = document.createElement("a");
      link.href = url;
      link.download = "Данные для 1С — " + month + " — ред. " + snapshot.version + ".xlsx";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      notify("Данные для 1С · " + period(month) + " · опубликованная редакция №" + snapshot.version + " · строк " + (rows.length - 1));
    } catch (error) {
      notify(error.message || "Не удалось выгрузить данные для 1С", true);
    } finally {
      button.disabled = false;
    }
  }

  const core = { download1C, awardPreview, sellerId, saleBonus, csv, parseJira, minutes, duration, kpiPay, slaPay, calculation, itemText, taniaText, makeRoster, weekendInfo, syncWeekendCounts, unifyDraft };
  if (typeof module !== "undefined") module.exports = core;
  scope.OTP_MONTHLY = core;
  if (typeof document === "undefined") return;
  async function start() {
    const host = document.getElementById("monthly-results"); if (!host) return;
    const A = scope.OTP_AUTH, D = scope.OTP_DATA;
    let draft, version = 0, dirty = false, pending = [], job = null, timer = null, busy = false;
    let pointerDown = false, redrawPending = false, renderTimer = null, lastMessage = "", lastMessageBad = false;
    let selected = "", loadSequence = 0, seenIssues = {};
    const currentMonth = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Moscow", year: "numeric", month: "2-digit" }).format(new Date());
    const [currentYear, currentNumber] = currentMonth.split("-").map(Number);
    let activeMonth = new Date(Date.UTC(currentYear, currentNumber - 2, 1)).toISOString().slice(0, 7);
    const staff = await A.staffList();
    const known = (D.employees || []).filter((p) => p.status !== "left");
    const roster = makeRoster(known, staff);
    if (!roster.length) { host.textContent = "Не удалось прочитать сотрудников. Обновите страницу после входа руководителя."; return; }
    const head = known.find((person) => /^руководитель(?:\s|$)/iu.test(person.role || ""));
    const templateOrder = [head?.id || "admin", "frolov", "bolgov", "melnikov", "khasanov", "pestovsky", "eliseev", "zavyalov", "yuryev", "agarov", "pospelova"];
    roster.sort((a, b) => (templateOrder.indexOf(a.id) < 0 ? 100 : templateOrder.indexOf(a.id)) - (templateOrder.indexOf(b.id) < 0 ? 100 : templateOrder.indexOf(b.id)));
    function fresh(month) { return { month, sla: null, shiftRate: 4000, salePercent: 10, divisor: 0.87,
      rulesVersion: 2, memoDate: new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Moscow" }).format(new Date()),
      people: structuredClone(roster).map((person) => {
        const old = known.find((e) => e.id === person.id)?.history?.find((h) => h.key === month);
        return { ...person, stars_ot: old?.stars_ot ?? null, stars_reason: old?.stars_reason || "", awardsText: (old?.awards_ot || []).join("\n") };
      }), items: [], imports: [], aliases: {} }; }
    function message(text, bad) { lastMessage = text; lastMessageBad = !!bad; const el = host.querySelector("#mr-message"); if (el) { el.textContent = text; el.classList.toggle("mr-error", !!bad); } }
    const input = (label, field, value, options = "", attrs = "") => `<label>${label}<input data-field="${field}" value="${esc(value)}" ${options} ${attrs}></label>`;
    function checks() {
      const errors = [];
      if (number(draft.sla) == null || number(draft.sla) < 0 || number(draft.sla) > 100) errors.push("Укажите SLA от 0 до 100%");
      if (!(number(draft.divisor) > 0 && number(draft.divisor) <= 1)) errors.push("Коэффициент СЗ должен быть больше 0 и не больше 1");
      if (Math.abs(number(draft.divisor) * 10000 - Math.round(number(draft.divisor) * 10000)) > 1e-6) errors.push("Коэффициент СЗ: не больше четырёх знаков после запятой");
      if (!Number.isFinite(number(draft.shiftRate)) || number(draft.shiftRate) < 0 || number(draft.shiftRate) > 1000000) errors.push("Укажите ставку смены от 0 до 1 000 000 ₽");
      if (Math.abs(number(draft.shiftRate) * 100 - Math.round(number(draft.shiftRate) * 100)) > 1e-6) errors.push("Ставка смены задаётся в рублях и копейках");
      if (!/^20\d{2}-\d{2}-\d{2}$/.test(draft.memoDate || "")) errors.push("Укажите дату служебной записки");
      for (const p of draft.people) {
        const c = calculation(p, draft);
        if (!c.complete) errors.push(p.name + ": расчёт не завершён");
        if (p.mode === "auto" && keys.some((k) => number(p[k]) == null || !Number.isInteger(number(p[k])) || number(p[k]) < 0 || number(p[k]) > 10)) errors.push(p.name + ": нужны пять целых оценок от 0 до 10");
        if (c.total != null && c.total < 0) errors.push(p.name + ": отрицательный итог требует корректировки начислений");
        if (p.mode === "manual" && (!Number.isInteger(number(p.percent)) || number(p.percent) < 0 || number(p.percent) > 1000)) errors.push(p.name + ": укажите целый процент KPI от 0 до 1000");
        if (p.stars_ot != null && (!Number.isInteger(p.stars_ot) || Math.abs(p.stars_ot) > 1000000000)) errors.push(p.name + ": решение по звёздам должно быть целым числом");
        if (p.stars_ot && !(p.stars_reason || "").trim()) errors.push(p.name + ": укажите основание решения по звёздам");
        const awards = (p.awardsText || "").split("\n").map((value) => value.trim()).filter(Boolean);
        if (awards.some((title) => !(D.awardsCatalog || []).some((a) => a.title.toLowerCase() === title.toLowerCase()))) errors.push(p.name + ": название награды должно совпадать со справочником");
        for (const key of Number(draft.rulesVersion || 1) === 2 ? ["weekend_count"] : ["night_count", "day_count"]) if (!Number.isInteger(number(p[key])) || number(p[key]) < 0 || number(p[key]) > 62) errors.push(p.name + ": укажите количество выходных смен от 0 до 62");
        for (const key of Number(draft.rulesVersion || 1) === 2 ? ["weekend_override", "kpi_override", "sla_override"] : ["night_override", "day_override", "kpi_override", "sla_override", "day_rate"]) {
          const value = number(p[key]);
          if (value != null && (!Number.isFinite(value) || Math.abs(value) > 1000000 || Math.abs(value * 100 - Math.round(value * 100)) > 1e-6)) errors.push(p.name + ": выплаты задаются в рублях и копейках, не больше 1 000 000 ₽");
          if (key === "day_rate" && value != null && value < 0) errors.push(p.name + ": ставка смены не может быть отрицательной");
        }
      }
      for (const x of draft.items.filter((i) => i.included !== false)) {
        if (!draft.people.some((p) => p.id === x.employee)) errors.push((x.key || "Доплата") + ": выберите сотрудника");
        if (!itemText(x).trim() || /\[указать|\[сумма/.test(itemText(x))) errors.push((x.key || "Доплата") + ": дополните основание и сумму");
        if (x.kind === "tania" && (!Number.isInteger(x.minutes) || x.minutes < 0 || x.minutes > 1000000)) errors.push(x.key + ": укажите целое число минут работы");
        if (number(x.amount) != null && (!Number.isFinite(number(x.amount)) || Math.abs(number(x.amount)) > 1000000 || Math.abs(number(x.amount) * 100 - Math.round(number(x.amount) * 100)) > 1e-6)) errors.push((x.key || "Доплата") + ": укажите сумму в рублях и копейках");
        if (x.key && seenIssues[x.key]?.length && !x.allowRepeat) errors.push(x.key + ": задача уже учтена в другом месяце; проверьте повторное начисление при импорте");
      }
      return [...new Set(errors)];
    }
    let lastPublished = null, disconnected = false, submitting = false;
    function receiveStatus(response) {
      disconnected = false;
      job = response.job || null;
      lastPublished = response.lastPublished || (job?.status === "published" ? job : null);
    }
    function publicationInfo() {
      const queued = job?.status === "queued", working = job?.status === "working";
      const pendingJob = queued || working;
      const failed = job?.status === "error";
      const current = job?.status === "published" && job.draft_version === version && !dirty;
      const date = lastPublished?.updated_at && new Date(lastPublished.updated_at);
      const time = date && Number.isFinite(date.getTime()) ? date.toLocaleString("ru-RU", {
        timeZone: "Europe/Moscow", dateStyle: "short", timeStyle: "short"
      }) + " МСК" : "";
      const stamp = lastPublished ? "Последняя публикация · " + (time || "время неизвестно") + " · редакция №" + lastPublished.draft_version
        : "Успешных публикаций за этот месяц пока нет";
      const state = submitting ? "Отправляем на публикацию" : disconnected ? "Проверяем связь с сервером"
        : queued ? "В очереди на публикацию" : working ? "Идёт публикация"
        : failed ? "Ошибка публикации" : current ? "Результаты опубликованы"
        : lastPublished ? "Изменения не опубликованы" : "Черновик не опубликован";
      const detail = disconnected ? "Статус временно недоступен. Повторяем проверку."
        : submitting ? "" : failed || working ? job.message : "";
      const newer = (pendingJob || failed) && (dirty || job.draft_version !== version);
      const step = current ? 3 : submitting ? 0 : working ? 2 : queued ? 1 : 0;
      return `<div class="mr-pub-row"><strong class="${current && !submitting ? "mr-pub-ok" : failed ? "mr-error" : ""}">${state}</strong>
        <span>${esc(stamp)}</span></div>
        ${pendingJob || submitting || current ? `<progress max="3" value="${step}" aria-label="Этап публикации" aria-valuetext="${state}"></progress>` : ""}
        ${detail ? `<div>${esc(detail)}</div>` : ""}
        ${newer ? "<div>В эту попытку не входят последние изменения черновика.</div>" : ""}`;
    }
    function updatePublication() {
      host.querySelector("#mr-publication").innerHTML = publicationInfo();
    }
    async function submitPublication(action) {
      if (busy || submitting) return;
      submitting = true;
      try {
        if (action === "publish") await save();
        busy = true;
        render();
        const response = await A.monthly(action, activeMonth, version);
        job = response.job;
        if (job?.status === "published") lastPublished = job;
        lastMessage = "";
        poll();
      } catch (error) {
        message(error.message, true);
        poll();
      } finally {
        submitting = busy = false;
        render();
      }
    }
    function render() {
      redrawPending = false; clearTimeout(renderTimer);
      const openDetails = new Set([...host.querySelectorAll("details[open]")].map((el) => el.querySelector("summary")?.textContent));
      const active = document.activeElement;
      const focus = active && host.contains(active) ? active.dataset.field ? `[data-field="${active.dataset.field}"]`
        : active.dataset.itemField ? `[data-item="${active.closest("[data-item]").dataset.item}"] [data-item-field="${active.dataset.itemField}"]`
        : active.id ? "#" + active.id : null : null;
      const selection = active && (active.tagName === "TEXTAREA" || ["text", "search"].includes(active.type)) ? [active.selectionStart, active.selectionEnd] : null;
      const p = draft.people.find((x) => x.id === selected) || draft.people[0]; selected = p.id;
      const c = calculation(p, draft), errors = checks();
      const preview = awardPreview(draft, D);
      const personal = preview.rows.find(row => row.p === p);
      const overlaps = preview.rows.reduce((sum,row) => sum + (row.duplicates?.length || 0), 0);
      const provisional = preview.provisional ? '<p class="staff-hint">Пока заполнены не все оценки, «Топ месяца», звёзды и LVL могут измениться.</p>' : "";
      const published = job?.status === "published" && job.draft_version === version && !dirty;
      const legacyPublished = Number(draft.rulesVersion || 1) === 1 && job?.status === "published" && job.draft_version === version;
      host.innerHTML = `<div class="mr-toolbar card"><label>Месяц<input type="month" id="mr-month" value="${esc(activeMonth)}"></label>
        <span id="mr-save-state">${dirty ? "Есть несохранённые изменения" : version ? "Черновик сохранён" : "Новый черновик"}</span>
        <button class="btn btn-ghost" id="mr-save" ${busy ? "disabled" : ""}>Сохранить черновик</button>
        <button class="btn btn-primary" id="mr-publish" ${busy || errors.length || job?.status === "working" || job?.status === "queued" ? "disabled" : ""}>Опубликовать результаты</button>
        <div id="mr-publication" role="status" aria-live="polite" aria-atomic="true">${publicationInfo()}</div></div>
        <p id="mr-message" class="${lastMessageBad ? "mr-error" : ""}" role="status" aria-live="polite">${esc(lastMessage)}</p>
        ${legacyPublished ? '<div class="card"><p>Этот месяц опубликован по прежним правилам смен. Файлы сохранены. Для изменения расчёта перейдите на единые выходные смены; после правок потребуется новая публикация.</p><button class="btn btn-ghost" id="mr-upgrade">Перейти на единый расчёт смен</button></div>' : ""}
        <section class="card mr-preview">
          <details id="mr-preview"><summary>Предпросмотр наград, звёзд и LVL</summary>
          <p class="staff-hint">До и после выбранного месяца. Нажмите на имя, чтобы открыть карточку сотрудника.</p>
          ${provisional}${preview.rows.map(row => rewardLine(row, preview)).join("")}</details>
          ${overlaps ? `<div class="mr-overlap">Совпадений с ручными наградами · ${overlaps}. Каждую награду учтём один раз.</div>` : ""}
        </section>
        <details class="card mr-settings"><summary>Правила расчёта и служебная записка</summary><div class="mr-grid" data-scope="draft">
        ${input("SLA команды, %", "sla", draft.sla, 'type="number" min="0" max="100" step="0.01"')}
        ${input("Ставка выходной смены, ₽", "shiftRate", draft.shiftRate, 'type="number" min="0" step="0.01"')}
        ${input("Продажа, % (для новых задач)", "salePercent", draft.salePercent, 'type="number" min="0" max="100" step="0.01"')}
        ${input("Коэффициент СЗ", "divisor", draft.divisor, 'type="number" min="0.0001" max="1" step="0.0001"')}
        ${input("Дата СЗ", "memoDate", draft.memoDate, 'type="date"')}</div><p><a href="https://jira.centrofinans.ru/projects/HELP/reports/custom/338/timescale/2" target="_blank" rel="noopener">Открыть отчёт SLA в Jira</a></p><p class="staff-hint">В Jira выберите ${esc(period(activeMonth))} и перенесите процент в поле SLA. Автосинхронизация недоступна: отчёт требует корпоративного входа. SLA: ниже 80% — 0 ₽; от 80% — 500 ₽; от 85% — 1000 ₽; от 90% — 1500 ₽; от 95% — 2000 ₽. Любую выплату можно изменить в рублях.</p></details>
        <section class="card mr-import"><h3>Выгрузки Jira</h3><div class="mr-actions"><label class="btn btn-ghost">Загрузить продажи<input type="file" id="mr-sale" accept=".csv" hidden></label><label class="btn btn-ghost">Загрузить «Танию»<input type="file" id="mr-tania" accept=".csv" hidden></label></div>
        <p class="staff-hint">Задачи относятся к выбранному месяцу после проверки. Повторный импорт не удваивает начисления.</p><div id="mr-import-preview"></div>
        <p>${draft.imports.length ? draft.imports.map((i) => `${esc(i.name)}: ${i.count} задач`).join("<br>") : "Выгрузки пока не добавлены"}</p></section>
        <div class="mr-editor"><section class="card"><label>Сотрудник<select id="mr-person">${draft.people.map((x) => `<option value="${esc(x.id)}" ${x.id === selected ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select></label>
        <div class="mr-actions"><button class="btn btn-ghost" id="mr-up">Выше в таблице</button><button class="btn btn-ghost" id="mr-down">Ниже в таблице</button><button class="btn btn-ghost" id="mr-remove">Убрать из месяца</button></div>
        ${roster.some((person) => !draft.people.some((x) => x.id === person.id)) ? `<label>Добавить в месяц<select id="mr-roster"><option value="">Выберите сотрудника</option>${roster.filter((person) => !draft.people.some((x) => x.id === person.id)).map((person) => `<option value="${esc(person.id)}">${esc(person.name)}</option>`).join("")}</select></label>` : ""}
        <div data-scope="person">${input("ФИО для таблицы и СЗ", "name", p.name, 'type="text" maxlength="200"')}
        <div class="mr-grid"><label><input id="mr-adaptation" type="checkbox" ${p.beforeAdaptation ? "checked" : ""}> Специалист проходит обучение и адаптацию</label></div>
        ${p.beforeAdaptation ? `<p class="staff-hint">В этом месяце оценки и процент KPI не требуются. SLA автоматически не начисляется. Смены и ручные выплаты сохраняются.</p>` : `
        <div class="mr-grid"><label>Оценка KPI<select data-field="mode"><option value="auto" ${p.mode === "auto" ? "selected" : ""}>Пять оценок</option><option value="manual" ${p.mode === "manual" ? "selected" : ""}>Процент вручную</option><option value="none" ${p.mode === "none" ? "selected" : ""}>Без оценки / испытательный срок</option></select></label>
        ${p.mode === "auto" ? keys.map((k, i) => input(labels[i], k, p[k], 'type="number" min="0" max="10" step="1"')).join("") : p.mode === "manual" ? input("KPI, %", "percent", p.percent, 'type="number" min="0" max="1000" step="1"') : input("Причина отсутствия оценки", "noKpiReason", p.noKpiReason || "На испытательном сроке")}
        </div>`}
        <p class="mr-calculation">Среднее: ${c.avg ?? "—"}. KPI: ${c.pct == null ? "без оценки" : c.pct + "%"}. Начисление: ${rub(c.kpi)}.</p>
        <div class="mr-grid">${input("Количество выходных смен", "weekend_count", legacyPublished ? (number(p.night_count) || 0) + (number(p.day_count) || 0) : p.weekend_count, 'type="number" min="0" max="62" step="1"')}
        ${[["Выходные смены, ₽", "weekend_override", c.weekend], ["KPI, ₽", "kpi_override", c.kpi], ["SLA, ₽", "sla_override", c.sla]].map(([l, k, v]) => input(l + " (вручную)", k, p[k], 'type="number" step="0.01"', `placeholder="${esc(rub(v))}"`)).join("")}</div>
        <p id="mr-weekend-source" class="staff-hint">${p.weekend_auto_count == null ? "Нет строки графика за этот месяц — укажите количество вручную." : `По графику: ${esc(p.weekend_auto_count)} смен. ${p.weekend_days?.length ? "Даты: " + p.weekend_days.map((day) => String(day).padStart(2, "0") + "." + activeMonth.slice(5)).join(", ") + "." : ""}`} ${p.weekend_count_manual ? "Количество исправлено вручную." : "Количество взято из графика."}</p><button class="btn btn-ghost" type="button" id="mr-weekend-reset">Взять количество из графика</button>
        <p class="staff-hint">Пустое ручное поле — расчёт по правилу. Ноль — назначенная нулевая выплата.</p>
        <details><summary>Изменить основания основных выплат</summary><div class="mr-grid">${[["Выходные смены", "weekend_reason"], ["Выплата KPI", "kpi_reason"], ["Выплата SLA", "sla_reason"]].map(([label, key]) => input(label, key, p[key], 'type="text" maxlength="2000"')).join("")}</div><p class="staff-hint">Пустое поле оставляет стандартное основание. Изменённый текст попадёт на сайт и в комментарий таблицы.</p></details>
        ${[["Достижения (по одному на строку)", "positives"], ["Зоны роста (по одной на строку)", "negatives"], ["Рекомендации и план на следующий месяц", "recommendations"], ["Напутствие", "mentor"], ["Служебная заметка (только руководителю)", "privateNote"]].map(([l, k]) => `<label class="mr-text">${l}<textarea data-field="${k}" rows="3">${esc(p[k])}</textarea></label>`).join("")}
        <div id="mr-person-preview">${rewardLine(personal, preview, true)}${provisional}</div>
        ${p.id !== "admin" ? `<details class="mr-text"><summary>Звёзды и дополнительные награды руководителя</summary><div class="mr-grid">${input("Звёзды (+ или −)", "stars_ot", p.stars_ot, 'type="number" step="1"')}${input("За что", "stars_reason", p.stars_reason, 'type="text" maxlength="2000"')}</div><label>Названия наград, по одному на строку<textarea data-field="awardsText" rows="3">${esc(p.awardsText)}</textarea></label><details class="mr-award-help"><summary>Что означает каждая награда</summary><label>Награда<select id="mr-award"><option value="">Выберите награду</option>${[false,true].map(annual => {
          const options = (D.awardsCatalog || []).map((a,i) => !!a.annual === annual ? `<option value="${i}">${esc(a.title)}</option>` : "").join("");
          return options ? `<optgroup label="${annual ? "Ежегодное «Признание»" : "Награды"}">${options}</optgroup>` : "";
        }).join("")}</select></label><p id="mr-award-description" class="staff-hint" aria-live="polite">${D.annualUnavailable ? "Ежегодные награды не загрузились. Обновите страницу." : "Выберите название, чтобы увидеть условие получения."}</p><button class="btn btn-ghost" type="button" id="mr-award-add" disabled>Добавить награду в список</button></details></details>` : ""}
        </div></section><section class="card mr-accruals"><h3>Начисления и основания</h3><p class="staff-hint">Продажи, «Тания» и доплаты выбранного сотрудника: ${esc(p.name)}. Каждую строку можно включить или исключить, изменить сумму и текст.</p><div class="mr-actions"><button class="btn btn-ghost" id="mr-add">Добавить доплату</button></div>
        ${[["sale", "Продажи"], ["tania", "Тания"], ["extra", "Другие доплаты"]].map(([kind, title]) => `<section class="mr-item-group" data-kind="${kind}"><h4>${title}</h4>${draft.items.map((x, i) => ({ x, i })).filter(({ x }) => x.kind === kind && (x.employee === p.id || !x.employee)).map(({ x, i }) => `<div class="mr-item" data-item="${i}"><p><b>${esc(x.key || "Доплата")}</b>${x.title ? " · " + esc(x.title) : ""}</p><div class="mr-grid"><label>Сотрудник<select data-item-field="employee">${draft.people.map((e) => `<option value="${esc(e.id)}" ${x.employee === e.id ? "selected" : ""}>${esc(e.name)}</option>`).join("")}<option value="" ${!x.employee ? "selected" : ""}>Выберите сотрудника</option></select></label><label>Сумма, ₽<input type="number" step="0.01" data-item-field="amount" value="${esc(x.amount)}"></label>${x.kind === "tania" ? `<label>Минуты работы<input type="number" min="0" step="1" data-item-field="minutes" value="${esc(x.minutes)}"></label>` : ""}</div>
        <label class="mr-text">Текст для сайта и комментария Excel<textarea data-item-field="text" rows="4">${esc(itemText(x))}</textarea></label>
        <label><input type="checkbox" data-item-field="included" ${x.included !== false ? "checked" : ""}> Учесть в расчёте</label>
        ${x.key ? `<a href="https://jira.centrofinans.ru/browse/${encodeURIComponent(x.key)}" target="_blank" rel="noopener">Открыть задачу ${esc(x.key)}</a>` : ""}</div>`).join("") || '<p class="staff-hint">Нет начислений в этой группе.</p>'}</section>`).join("")}
        <p><b>Всего: ${rub(c.total)}. В СЗ: ${rub(c.gross)}.</b></p></section></div>
        <section class="card"><h3>Проверка итоговой таблицы</h3><div class="mr-table-wrap"><table class="mr-table"><thead><tr>${["Сотрудник", "Вых. смен", "Смены, ₽", "KPI, %", "KPI, ₽", "SLA, ₽", "Продажи, ₽", "Допы, ₽", "Итого, ₽", "СЗ, ₽"].map((s) => `<th>${s}</th>`).join("")}</tr></thead><tbody>${draft.people.map((x) => { const r = calculation(x, draft); return `<tr><th>${esc(x.name)}</th>${[legacyPublished ? (number(x.night_count) || 0) + (number(x.day_count) || 0) : x.weekend_count, r.weekend, r.pct, r.kpi, r.sla, r.sale, r.extra, r.total, r.gross].map((v) => `<td>${v == null ? "—" : esc(new Intl.NumberFormat("ru-RU").format(v))}</td>`).join("")}</tr>`; }).join("")}</tbody></table></div>
        ${errors.length ? `<ul class="mr-error">${errors.map((e) => `<li>${esc(e)}</li>`).join("")}</ul>` : "<p>Расчёты заполнены. Можно публиковать.</p>"}</section>
        <section class="card"><h3>Общий текст по «Тании»</h3><textarea id="mr-tania-text" rows="12" readonly>${esc(taniaText(draft))}</textarea><button class="btn btn-ghost" id="mr-copy">Копировать текст</button></section>
        <section class="card"><h3>Публикация и файлы</h3><p id="mr-job">${esc(job ? (job.status === "published" ? published ? "Результаты опубликованы" : "Изменения не опубликованы" : job.message || "В очереди") : "Результаты этого месяца ещё не публиковались")}</p>
        <div class="mr-actions"><button class="btn btn-primary" id="mr-xlsx" ${published ? "" : "disabled"}>Скачать итоговую таблицу</button><button class="btn btn-ghost" id="mr-docx" ${published && job.memo_available !== false ? "" : "disabled"}>Скачать СЗ</button><button type="button" class="btn btn-ghost" id="mr-one-c" ${lastPublished ? "" : "disabled"}>Данные для 1С</button>${job?.status === "error" ? '<button class="btn btn-ghost" id="mr-retry">Повторить публикацию</button>' : ""}</div><p id="mr-one-c-state" role="status" class="staff-hint">${lastPublished ? "Для 1С используется опубликованная редакция №" + esc(lastPublished.draft_version) + ". Правки черновика не включаются." : ""}</p><p class="staff-hint">${published && job.memo_available === false ? "В месяце нет ненулевых премий: служебная записка не требуется." : "Файлы доступны после публикации текущего расчёта и обновления кабинетов сотрудников."}</p></section>`;
      wire(personal); renderPending();
      host.querySelectorAll("details").forEach((el) => { if (openDetails.has(el.querySelector("summary")?.textContent)) el.open = true; });
      if (legacyPublished) host.querySelectorAll('[data-field], [data-item-field], #mr-adaptation, #mr-sale, #mr-tania, #mr-add, #mr-up, #mr-down, #mr-remove, #mr-roster, #mr-save, #mr-publish, #mr-weekend-reset, #mr-award, #mr-award-add').forEach((el) => { el.disabled = true; });
      if (busy || submitting) host.querySelectorAll("input,select,textarea,button").forEach((el) => { el.disabled = true; });
      const target = focus && host.querySelector(focus);
      if (target && !target.disabled) { target.focus({ preventScroll: true }); if (selection) target.setSelectionRange(...selection); }
    }
    function requestRender() {
      redrawPending = true; clearTimeout(renderTimer);
      renderTimer = setTimeout(() => { if (!pointerDown && redrawPending) render(); }, 0);
    }
    function markDirty() {
      dirty = true;
      updatePublication();
      const el = host.querySelector("#mr-save-state"); if (el) el.textContent = "Есть несохранённые изменения";
      for (const id of ["mr-xlsx", "mr-docx"]) { const button = host.querySelector("#" + id); if (button) button.disabled = true; }
    }
    function changed() { markDirty(); lastMessage = ""; requestRender(); }
    host.addEventListener("pointerdown", () => { pointerDown = true; });
    document.addEventListener("pointerup", () => { pointerDown = false; if (redrawPending) requestRender(); });
    document.addEventListener("pointercancel", () => { pointerDown = false; if (redrawPending) requestRender(); });
    function wire(personal) {
      host.querySelectorAll("[data-reward-id]").forEach(button => button.addEventListener("click", () => {
        selected = button.dataset.rewardId;
        render();
        host.querySelector("#mr-person").focus({preventScroll:true});
        host.querySelector("#mr-person").scrollIntoView({block:"center"});
      }));
      host.querySelector("#mr-adaptation").addEventListener("change", (event) => {
        setAdaptation(draft.people.find((p) => p.id === selected), event.target.checked);
        changed();
      });
      host.querySelectorAll("[data-field]").forEach((el) => {
        const update = () => {
        const obj = el.closest("[data-scope]").dataset.scope === "draft" ? draft : draft.people.find((p) => p.id === selected);
          obj[el.dataset.field] = el.type === "number" ? number(el.value) : el.value;
          if (el.dataset.field === "weekend_count") obj.weekend_count_manual = true;
          if (el.dataset.field === "weekend_count") syncWeekendCounts(draft, D);
        };
        el.addEventListener("input", () => { update(); markDirty(); });
        el.addEventListener("change", () => { update(); changed(); });
      });
      host.querySelectorAll("[data-item-field]").forEach((el) => {
        const update = () => {
        const x = draft.items[Number(el.closest("[data-item]").dataset.item)], field = el.dataset.itemField;
        x[field] = el.type === "checkbox" ? el.checked : el.type === "number" ? number(el.value) : el.value;
          if (field === "text") x.textEdited = true;
          if (field === "minutes") x.minutesEdited = true;
        };
        el.addEventListener("input", () => { update(); markDirty(); });
        el.addEventListener("change", () => { update(); changed(); });
      });
      host.querySelector("#mr-month").addEventListener("change", async (ev) => {
        if (dirty) { ev.target.value = activeMonth; message("Сначала сохраните черновик текущего месяца.", true); return; }
        if (ev.target.value) await load(ev.target.value);
      });
      host.querySelector("#mr-person").addEventListener("change", (e) => { selected = e.target.value; render(); });
      host.querySelector("#mr-upgrade")?.addEventListener("click", () => { draft = unifyDraft(draft, D, roster); changed(); message("Черновик переведён на единые выходные смены. Проверьте количества и сохраните изменения."); });
      host.querySelector("#mr-weekend-reset").addEventListener("click", () => { syncWeekendCounts(draft, D, selected); changed(); });
      host.querySelector("#mr-award")?.addEventListener("change", (e) => {
        const award = e.target.value === "" ? null : D.awardsCatalog?.[Number(e.target.value)];
        host.querySelector("#mr-award-description").textContent = award ? [award.desc, award.motiv].filter(Boolean).join(" ") || "Описание награды пока не заполнено." : "Выберите название, чтобы увидеть условие получения.";
        const automatic = personal.auto?.includes(award?.id);
        if (automatic) host.querySelector("#mr-award-description").textContent += " Уже начисляется автоматически. Добавлять вручную не нужно.";
        host.querySelector("#mr-award-add").disabled = !award || automatic;
      });
      host.querySelector("#mr-award-add")?.addEventListener("click", () => {
        const value = host.querySelector("#mr-award").value;
        const award = value === "" ? null : D.awardsCatalog?.[Number(value)];
        if (!award || personal.auto?.includes(award.id)) return;
        const person = draft.people.find((x) => x.id === selected), titles = (person.awardsText || "").split("\n").map((s) => s.trim()).filter(Boolean);
        if (!titles.some((title) => title.toLowerCase() === award.title.toLowerCase())) titles.push(award.title);
        person.awardsText = titles.join("\n"); changed();
      });
      for (const [id, delta] of [["mr-up", -1], ["mr-down", 1]]) host.querySelector("#" + id).addEventListener("click", () => {
        const index = draft.people.findIndex((person) => person.id === selected), target = index + delta;
        if (target >= 0 && target < draft.people.length) { [draft.people[index], draft.people[target]] = [draft.people[target], draft.people[index]]; changed(); }
      });
      host.querySelector("#mr-remove").addEventListener("click", () => {
        if (draft.people.length === 1) { message("В месяце должен остаться хотя бы один сотрудник", true); return; }
        if (draft.items.some((x) => x.employee === selected && x.included !== false)) { message("Сначала исключите начисления этого сотрудника из расчёта", true); return; }
        draft.people = draft.people.filter((person) => person.id !== selected); selected = draft.people[0].id; changed();
      });
      host.querySelector("#mr-roster")?.addEventListener("change", (e) => {
        const person = roster.find((x) => x.id === e.target.value); if (person) { draft.people.push(structuredClone(person)); syncWeekendCounts(draft, D); selected = person.id; changed(); }
      });
      host.querySelector("#mr-add").addEventListener("click", () => { draft.items.push({ id: crypto.randomUUID(), kind: "extra", employee: selected, amount: null, text: "", included: true }); changed(); });
      host.querySelector("#mr-save").addEventListener("click", () => save().catch((e) => message(e.message, true)));
      host.querySelector("#mr-publish").addEventListener("click", () => {
        if (!checks().length) submitPublication("publish");
      });
      host.querySelector("#mr-retry")?.addEventListener("click", () => submitPublication("retry"));
      for (const kind of ["sale", "tania"]) host.querySelector("#mr-" + kind).addEventListener("change", (e) => importFile(e.target.files[0], kind).catch((err) => message(err.message, true)));
      host.querySelector("#mr-copy").addEventListener("click", async () => {
        try { await navigator.clipboard.writeText(taniaText(draft)); message("Текст по «Тании» скопирован"); }
        catch (_) { const el = host.querySelector("#mr-tania-text"); el.focus(); el.select(); message("Текст выделен. Нажмите Ctrl+C."); }
      });
      host.querySelector("#mr-one-c").addEventListener("click", event => {
        const status = host.querySelector("#mr-one-c-state");
        download1C(activeMonth, event.currentTarget, (text, bad) => {
          status.textContent = text;
          status.classList.toggle("mr-error", !!bad);
        });
      });
      for (const type of ["xlsx", "docx"]) host.querySelector("#mr-" + type).addEventListener("click", async () => {
        try {
          const r = await A.monthly("file", activeMonth, version, { type });
          const bytes = Uint8Array.from(atob(r.data), (c) => c.charCodeAt(0));
          const url = URL.createObjectURL(new Blob([bytes], { type: r.mime })); const a = document.createElement("a");
          a.href = url; a.download = r.name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
        } catch (e) { message(e.message, true); }
      });
    }
    async function importFile(file, kind) {
      if (!file) return;
      if (file.size > 15 * 1024 * 1024) throw new Error("Выгрузка больше 15 МБ. Разделите её на несколько файлов.");
      const bytes = await file.arrayBuffer(); let text;
      try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch (_) { text = new TextDecoder("windows-1251").decode(bytes); }
      const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((v) => v.toString(16).padStart(2, "0")).join("");
      pending = parseJira(text, kind).map((x) => {
        let employee;
        if (kind === "sale") {
          employee = sellerId(x.seller, draft.people);
          const previous = draft.items.find((item) => item.key === x.key && item.kind === kind);
          if (previous && previous.employee !== employee) employee = "";
        } else {
          employee = draft.aliases[x.assignee] || roster.find((p) => p.login.split("@")[0] === x.assignee || p.id === x.assignee)?.id || "";
        }
        return { ...x, employee, otherMonths: seenIssues[x.key] || [] };
      });
      pending.file = { name: file.name, kind, hash, count: pending.length }; renderPending();
    }
    function renderPending() {
      if (!pending.length) return;
      const el = host.querySelector("#mr-import-preview");
      const rows = pending.map((x, i) => {
        const previous = draft.items.find((item) => item.key === x.key && item.kind === x.kind);
        const sale = x.kind === "sale";
        const amount = previous ? previous.amount : saleBonus(x.price, draft.salePercent);
        const details = sale ? `<span>Продавший сотрудник в Jira — ${esc(x.seller || "не указан")}</span>
          <span>Стоимость оборудования — <b>${x.price == null ? "не указана" : rub(x.price)}</b></span>
          <span>Премия${previous ? " (сохранённая)" : ` (${esc(draft.salePercent)}%)`} — <b>${amount == null ? "укажите вручную после добавления" : rub(amount)}</b></span>
          ${previous?.included === false ? '<strong class="mr-error">Продажа исключена из итогов. Премия не начислится.</strong>' : ""}` : "";
        const current = draft.people.find((p) => p.id === previous?.employee)?.name || "не назначен";
        const repeat = sale
          ? `Задача уже добавлена. Текущий получатель — ${esc(current)}. Сумма и текст сохранятся. Проверьте выбор получателя.`
          : "Задача уже добавлена. Обновятся сведения Jira; ручная сумма, исполнитель и текст сохранятся.";
        return `<div class="mr-import-row"><b>${esc(x.key)}</b><span>${esc(x.title)} (${esc(x.status)})</span>
          ${details}${previous ? `<p>${repeat}</p>` : ""}
          <label>${sale ? "Кому начислить премию" : "Исполнитель: " + esc(x.assignee)}
            <select data-mapping="${i}"><option value="">Выберите сотрудника</option>${draft.people.map((p) => `<option value="${esc(p.id)}" ${p.id === x.employee ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select>
          </label>
          ${x.otherMonths.length ? `<label class="mr-error"><input type="checkbox" data-repeat="${i}"> Проверено повторное начисление: задача есть в ${esc(x.otherMonths.join(", "))}</label>` : ""}</div>`;
      });
      el.innerHTML = `<p>Проверьте задачи за ${esc(period(activeMonth))} перед добавлением (${pending.length}).</p>${rows.join("")}<button class="btn btn-primary" id="mr-accept">Добавить проверенные задачи</button>`;
      el.querySelectorAll("[data-mapping]").forEach((s) => s.addEventListener("change", () => { pending[Number(s.dataset.mapping)].employee = s.value; }));
      el.querySelectorAll("[data-repeat]").forEach((s) => s.addEventListener("change", () => { pending[Number(s.dataset.repeat)].allowRepeat = s.checked; }));
      el.querySelectorAll(".mr-import-row").forEach((row, i) => {
        const previous = draft.items.find((item) => item.key === pending[i].key && item.kind === pending[i].kind);
        if (!previous || pending[i].kind === "sale") return;
        const label = document.createElement("label"), box = document.createElement("input"); box.type = "checkbox";
        box.addEventListener("change", () => { pending[i].reassign = box.checked; });
        label.append(box, document.createTextNode("Применить выбранного исполнителя к существующему начислению (сейчас: " + (draft.people.find((person) => person.id === previous.employee)?.name || "не назначен") + ")"));
        row.appendChild(label);
      });
      el.querySelector("#mr-accept").addEventListener("click", () => {
        if (pending.some((x) => !x.employee)) { message("Выберите сотрудников для всех импортируемых задач", true); return; }
        if (pending.some((x) => x.otherMonths.length && !x.allowRepeat)) { message("Проверьте повторное начисление задач из других месяцев", true); return; }
        let added = 0, updated = 0;
        for (const x of pending) {
          if (x.kind === "tania") draft.aliases[x.assignee] = x.employee;
          const existing = draft.items.find((i) => i.key === x.key && i.kind === x.kind);
          if (existing) {
            const manual = { id: existing.id, employee: x.kind === "sale" || x.reassign ? x.employee : existing.employee, amount: existing.amount, text: existing.text, textEdited: existing.textEdited, included: existing.included, minutesEdited: existing.minutesEdited,
              ...(existing.minutesEdited ? { minutes: existing.minutes } : {}) };
            if (x.kind === "sale") delete existing.assignee;
            Object.assign(existing, x, manual); updated++; continue;
          }
          draft.items.push({ ...x, id: crypto.randomUUID(), amount: x.kind === "sale" ? saleBonus(x.price, draft.salePercent) : null, text: "", included: true }); added++;
        }
        if (!draft.imports.some((i) => i.hash === pending.file.hash)) draft.imports.push(pending.file);
        pending = []; changed(); message(`Добавлено задач: ${added}. Обновлено: ${updated}. Ручные суммы и тексты сохранены.`);
      });
    }
    async function save() {
      if (busy) throw new Error("Сохранение уже выполняется");
      busy = true; render();
      const saved = JSON.stringify(draft);
      try { const r = await A.monthly("save", activeMonth, version, JSON.parse(saved)); version = r.version; dirty = JSON.stringify(draft) !== saved; }
      finally { busy = false; render(); }
      message("Черновик сохранён");
    }
    async function load(month) {
      clearTimeout(timer); pending = []; const sequence = ++loadSequence;
      const r = await A.monthly("get", month); if (sequence !== loadSequence) return;
      activeMonth = month; seenIssues = r.seenIssues || {}; draft = r.draft || fresh(month); version = r.version || 0; receiveStatus(r); dirty = false; lastMessage = "";
      if (!(job?.status === "published" && job.draft_version === version)) {
        const before = JSON.stringify(draft); draft = unifyDraft(draft, D, roster); dirty = before !== JSON.stringify(draft);
        if (dirty && r.draft) lastMessage = "Количество выходных смен обновлено в черновике. Проверьте значения и сохраните изменения.";
      }
      render(); if (job?.status === "working" || job?.status === "queued") poll();
    }
    function poll() {
      clearTimeout(timer);
      const sequence = loadSequence, month = activeMonth;
      timer = setTimeout(async () => {
        try {
          const response = await A.monthly("get", month);
          if (sequence !== loadSequence || month !== activeMonth || submitting) return;
          receiveStatus(response);
          if (["queued", "working"].includes(job?.status)) {
            updatePublication();
            poll();
          } else {
            render();
          }
        } catch (_) {
          if (sequence !== loadSequence || month !== activeMonth || submitting) return;
          disconnected = true;
          updatePublication();
          poll();
        }
      }, 3000);
    }
    scope.addEventListener("beforeunload", (e) => { if (dirty) { e.preventDefault(); e.returnValue = ""; } });
    scope.addEventListener("otp:schedule", () => {
      if (draft && Number(draft.rulesVersion) === 2 && !(job?.status === "published" && job.draft_version === version) && syncWeekendCounts(draft, D)) changed();
    });
    try { await load(activeMonth); } catch (e) { host.textContent = "Не удалось загрузить итоги: " + e.message; }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})(typeof window !== "undefined" ? window : globalThis);
