/* События и обозначения графика. Даты сотрудников приходят после входа. */
(function () {
  "use strict";
  const holidays = {
    "01-01": "Новый год", "01-02": "Новогодние праздники",
    "01-07": "Рождество Христово", "01-14": "Старый Новый год",
    "02-23": "День защитника Отечества",
    "03-08": "Международный женский день", "05-01": "Праздник Весны и Труда",
    "05-09": "День Победы", "06-12": "День России",
    "11-04": "День народного единства", "12-31": "Канун Нового года",
  };
  const newYearEve = '<span class="schedule-eve" role="img" aria-label="31 декабря, особый график смен" title="31 декабря, особый график смен">🎄</span>';
  const eveShifts = [
    ["I", "05:00–10:00", "07:00–07:15 и 08:30–08:45"],
    ["II", "08:00–13:00", "09:30–09:45 и 10:45–11:00"],
    ["III", "10:00–15:00", "11:30–11:45 и 12:30–12:45"],
  ];
  const januaryShifts = [
    ["1!", "05:00–11:00", "07:30–07:45 и 09:30–09:45"],
    ["2!", "10:00–16:00", "11:30–11:45 и 13:30–13:45"],
  ];
  const ordinaryWeekend = [["05:00", "I"], ["08:00", "II"]];
  function weekendSlots(month, day) {
    if ((month.endsWith("-01") && day <= 2) || (month.endsWith("-03") && day === 8)) return [];
    if (month === "2027-01" && day === 7) return januaryShifts.map(([code, time]) => [time.slice(0, 5), code]);
    if (month.endsWith("-12") && day === 31) return eveShifts.map(([code, time]) => [time.slice(0, 5), code]);
    return ordinaryWeekend;
  }
  const roles = [
    { line: "SV", need: 1, max: 1, title: "Супервайзинг. Ведущий или главный специалист либо AI" },
    { line: "OLD", need: 1, max: 1, title: "Небольшие тикеты пользователей, начиная с самых старых. При отсутствии задач — ALL" },
    { line: "ALL", need: 1, max: 9, title: "Все задачи, начиная с наивысшего приоритета" },
    { line: "ЦО-С", need: 3, min: 2, max: 3, title: "Весь состав ЦО Северодвинска по графику офиса. Норма 3, минимум 2. При отсутствии задач — ALL" },
    { line: "ЦО-А", need: 1, max: 1, title: "ЦО Архангельска — Елисеев или Мельников. При отсутствии задач — ALL" },
    { line: "С10", need: 1, title: "Рабочие будни с 10:00. Сервисные задачи. При отсутствии задач — ALL" },
    { line: "КС", need: 1, max: 1, title: "Корпоративная связь, делопроизводство и взаимодействие с контрагентами" },
    { line: "UPR", need: 1, max: 3, title: "Оперативное управление ОТП и развитие. Главный и ведущие специалисты" },
    { line: "RUK", need: 1, max: 1, title: "Стратегическое управление, развитие и персонал. Руководитель ОТП" },
    { line: "TN", need: 1, max: 1, title: "Тикеты ООО МКК «Тания»" },
  ];
  const fixedRoleRosters = {
    RUK: [["yakovlev", "яковлев", "cb3d9562760a"], ["frolov", "фролов"]],
    "ЦО-С": [["pestovsky", "пестовский"], ["yuryev", "юрьев"]],
    "КС": [["pospelova", "поспелова"], ["melnikov", "мельников"]],
  };
  function roleConflict(person, code, lines = {}) {
    if (!person) return "";
    const keys = [person.slug, person.alias, person.surname, (person.fio || person.fullName || "").trim().split(/\s+/)[0]]
      .map(key => String(key || "").toLowerCase());
    if (code === "ЦО-С" && !keys.some(key => northRoster.includes(key)
        || ["pestovsky", "yuryev", "vtorygin", "b778327bcb2f", "agarov"].includes(key)))
      return "ЦО-С могут выполнять только Пестовский, Юрьев, Вторыгин или Агарков.";
    if (code === "ЦО-А" && !keys.some(key => ["eliseev", "елисеев", "melnikov", "мельников"].includes(key)))
      return "ЦО-А могут выполнять только Елисеев или Мельников.";
    if (keys.some(key => key === "frolov" || key === "фролов") && !["SV", "UPR", "RUK"].includes(code))
      return "Фролову доступны SV и UPR, а RUK — только в отсутствие Яковлева.";
    const other = code === "TN" ? "SV" : code === "SV" ? "TN" : null;
    if (other && keys.some(key => key === "bolgov" || key === "болгов")
        && lines[other]?.includes(person.slug)) return "Болгов не может совмещать SV и TN в один день.";
    return "";
  }
  function fixedRoleRank(person, code) {
    const keys = [person.slug, person.alias, (person.fio || person.fullName || "").split(" ")[0]]
      .map((key) => String(key || "").toLowerCase());
    return (fixedRoleRosters[code] || []).findIndex((group) => group.some((key) => keys.includes(key)));
  }
  function fixedRoleOwner(onDuty, code) {
    for (const rank of fixedRoleRosters[code].keys()) {
      const owner = onDuty.find(person => fixedRoleRank(person, code) === rank);
      if (owner) return [owner.slug];
    }
    return [];
  }
  function startsAtTen(month, day, shift) {
    return shift === "3";
  }
  const remoteOnly = shift => ["3", "3Р", "III", "2!"].includes(shift);
  function northOwners(ids, people, shiftOf) {
    const eligible = new Set(people.filter(e => hasWorkplace(shiftOf(e)) && !remoteOnly(shiftOf(e))
      && !roleConflict(e, "ЦО-С")).map(e => e.slug));
    return [...new Set(ids || [])].filter(id => eligible.has(id));
  }
  function fixedRoleAssignments(people, month, day, shiftOf, available, regularDay, tania = [], north) {
    const onDuty = people.filter((person) => available(person));
    const result = {
      "С10": regularDay ? onDuty.filter((person) => !roleConflict(person, "С10") && startsAtTen(month, day, shiftOf(person))).map(({ slug }) => slug) : [],
      TN: onDuty.filter(person => !roleConflict(person, "TN") && tania.includes(person.slug)).map(({ slug }) => slug),
    };
    for (const code of Object.keys(fixedRoleRosters)) {
      const pool = code === "ЦО-С" ? onDuty.filter(e =>
        !remoteOnly(shiftOf(e)) && (!north || north.includes(e.slug))) : onDuty;
      if (code === "ЦО-С" && month >= "2027-01") {
        result[code] = regularDay ? northOwners(north, pool, shiftOf) : [];
      } else result[code] = regularDay ? fixedRoleOwner(pool, code) : [];
    }
    return result;
  }
  const roleCodes = new Set(roles.map((role) => role.line));
  const northRoster = ["пестовский", "юрьев", "агарков", "вторыгин"];
  const workplaceTitles = { north: "ЦО Северодвинск", arkhangelsk: "ЦО Архангельск", remote: "Дистанционно" };
  const workplaceShifts = new Set(["1", "2", "3", "I", "II", "III", "1!", "2!", "2Р", "3Р", "Д", "Ср", "Т", "Я"]);
  const hasWorkplace = (shift) => workplaceShifts.has(shift);
  const northRank = (name) => northRoster.indexOf(String(name || "").trim().split(/\s+/)[0].toLowerCase());
  function planWorkplaces(people, days, isWorking, arkhangelskOn, wantsRemote, priority, carry, mustRemote = () => false) {
    const roster = people.filter(({ name }) => northRank(name) >= 0)
      .sort((a, b) => northRank(a.name) - northRank(b.name));
    const remoteCount = new Map(), weeks = new Map();
    const places = {}, issues = [];
    for (const { day, office, wd } of days) {
      if (!office) continue;
      const start = day - (wd + 6) % 7;
      if (!weeks.has(start)) weeks.set(start, []);
      const arkhangelsk = arkhangelskOn(day).filter((id) => isWorking(id, day) && !mustRemote(id, day)).slice(0, 1);
      const available = roster.filter(({ id }) => isWorking(id, day) && !arkhangelsk.includes(id));
      weeks.get(start).push({ day, arkhangelsk, available });
    }
    for (const [start, week] of weeks) {
      const full = week.filter(row => row.available.length === 4);
      const wants = new Set(roster.filter(({ id }) => full.some(({ day }) => wantsRemote(id, day)))
        .map(({ id }) => id));
      const candidates = roster.filter(({ id }) => !wants.size || wants.has(id));
      const continued = start <= 0 && roster.find(({ id }) => id === carry);
      const forced = full.flatMap(({ day, available }) => available.filter(e => mustRemote(e.id, day)));
      const chosen = forced[0] || continued || candidates.find(({ id }) => wants.has(id) && id === priority)
        || candidates.sort((a, b) => (remoteCount.get(a.id) || 0) - (remoteCount.get(b.id) || 0))[0];
      if (full.length) remoteCount.set(chosen.id, (remoteCount.get(chosen.id) || 0) + full.length);
      for (const { day, arkhangelsk, available } of week) {
        const eligible = available.filter(person => !mustRemote(person.id, day));
        const north = eligible.filter(person => eligible.length <= 3 || person !== chosen)
          .slice(0, 3).map(({ id }) => id);
        if (north.length < 3) issues.push(`${day}-е: ЦО Северодвинск — ${north.length} из 3, остальные сотрудники состава недоступны.`);
        else if (available.length === 3) issues.push(`${day}-е: в Северодвинске доступны только трое, все работают в ЦО.`);
        for (const { id, name } of roster) {
          if (wantsRemote(id, day) && (north.includes(id) || arkhangelsk.includes(id))) {
            issues.push(`${day}-е: ${name} — пожелание работать дистанционно не выполнено, требуется выход в ЦО.`);
          }
        }
        places[day] = { north, arkhangelsk };
      }
    }
    return { places, issues };
  }
  function workplaceOf(places, day, id) {
    const row = places[day];
    if (row?.arkhangelsk?.includes(id)) return "arkhangelsk";
    if (row?.north?.includes(id)) return "north";
    return "remote";
  }
  function northWeekTable(people, days, places, isWorking, month, editor = false) {
    if (!month) return "";
    const roster = people.filter(p => northRank(p.name) >= 0)
      .sort((a, b) => northRank(a.name) - northRank(b.name));
    const [year, number] = month.split("-").map(Number);
    const weeks = new Map();
    for (const day of days) {
      const weekday = (new Date(year, number - 1, day).getDay() + 6) % 7;
      if (!places[day] || weekday >= 5) continue;
      const start = day - weekday;
      if (!weeks.has(start)) weeks.set(start, []);
      weeks.get(start).push(day);
    }
    if (!roster.length || !weeks.size) return "";
    const columns = [...weeks.values()];
    const date = d => String(d).padStart(2, "0") + "." + month.slice(5);
    const cell = (week, code) => {
      const missing = new Set(week), values = [];
      for (const { id, name } of roster) {
        const dates = week.filter(d => isWorking(id, d) && workplaceOf(places, d, id) === code);
        if (!dates.length) continue;
        dates.forEach(d => missing.delete(d));
        values.push(escape(name) + (dates.length === week.length ? "" : " (" + dates.join(", ") + ")"));
      }
      if (missing.size && values.length) values.push("— (" + [...missing].join(", ") + ")");
      return "<td>" + (values.join("<br>") || "—") + "</td>";
    };
    const row = (label, code) => '<tr><th scope="row">' + label + "</th>"
      + columns.map(week => cell(week, code)).join("") + "</tr>";
    const controls = week => {
      const period = date(week[0]) + "–" + date(week.at(-1));
      const office = roster.filter(p => week.some(d => places[d].north?.includes(p.id)));
      const remote = roster.filter(p => !office.includes(p) && week.some(d =>
        isWorking(p.id, d) && workplaceOf(places, d, p.id) === "remote"));
      const options = roster.map(p => '<option value="' + escape(p.id) + '"'
        + (remote.length === 1 && remote[0] === p ? " selected" : "") + ">" + escape(p.name.split(" ")[0]) + "</option>");
      const checks = roster.map(p => '<label style="display:block;margin:6px 0"><input type="checkbox" value="'
        + escape(p.id) + '"' + (office.includes(p) ? " checked" : "") + "> " + escape(p.name.split(" ")[0]) + "</label>");
      return '<td data-north-days="' + week.join(",") + '">'
        + '<select aria-label="Дистант на неделю ' + period + '" style="width:100%;padding:6px" data-north-remote>'
        + '<option value="">Выбрать сотрудника</option>' + options.join("") + '</select>'
        + '<details style="margin-top:8px"><summary style="cursor:pointer">Состав ЦО</summary>'
        + checks.join("") + '<button type="button" class="btn btn-ghost" data-north-apply>Применить</button></details></td>';
    };
    const tools = editor ? '<tr><th scope="row">Изменить дистант</th>' + columns.map(controls).join("") + '</tr>' : "";
    const classes = editor ? "sch-table sch-line-summary" : "gs-table";
    return '<table class="' + classes + ' gs-north">'
      + '<caption>Северодвинск по рабочим неделям</caption><thead><tr><th scope="col">Место работы</th>'
      + columns.map(week => '<th scope="col">' + date(week[0]) + "–" + date(week.at(-1)) + "</th>").join("")
      + '</tr></thead><tbody>' + row("ЦО", "north") + row("Дистант", "remote") + tools + '</tbody></table>';
  }
  function workplaceTable(people, days, places, isWorking) {
    const marks = { north: "ЦО-С", arkhangelsk: "ЦО-А", remote: "Дист." };
    return `<div class="gs-scroll"><table class="gs-table gs-month">
      <thead><tr><th scope="col">Сотрудник</th>${days.map((day) => `<th scope="col">${day}</th>`).join("")}</tr></thead>
      <tbody>${people.map(({ id, name }) => `<tr><th scope="row">${escape(name)}</th>${days.map((day) => {
        if (!isWorking(id, day)) return "<td>—</td>";
        const code = workplaceOf(places, day, id);
        return `<td><abbr title="${workplaceTitles[code]}">${marks[code]}</abbr></td>`;
      }).join("")}</tr>`).join("")}</tbody></table></div>
      <p class="muted">ЦО-С — ЦО Северодвинск · ЦО-А — ЦО Архангельск · Дист. — дистанционно · — нет смены</p>`;
  }
  const showAssignment = (month, code) => month < "2026-12" || roleCodes.has(code);
  const legendGroups = [
    ["Будничные смены и дежурства", [
      ["1", "первая смена, 05:00–13:00"], ["2", "вторая смена, 09:00–18:00"],
      ["3", "третья смена, 10:00–19:00"], ["Ср", "дежурный по срочке, 09:00–18:00"],
      ["Т", "дежурство «Тания», 09:00–18:00"], ["Д", "дополнительная смена"],
    ]],
    ["Выходные смены", [
      ["I", "первая, 05:00–14:00"], ["II", "вторая, 08:00–17:00"],
      ["III", "дополнительная дневная"], ["2Р", "рабочий выходной, смена 2"],
      ["3Р", "рабочий выходной, смена 3"],
    ]],
    ["Отдых и другие отметки", [
      ["В", "выходной"], ["О", "отпуск"], ["Б", "больничный"], ["У", "учебный отпуск"],
      ["X", "отгул за свой счёт"], ["НВ", "отгул с отработкой"], ["Я", "отработка за отгул"],
      ["К", "командировка"], ["С", "семинар"], ["Пустая ячейка", "нет данных о смене"],
    ]],
  ];
  function scheduleLegend() {
    return `<section class="schedule-legend" aria-label="Обозначения в графике">
      <h4>Обозначения в графике</h4>
      <div class="schedule-legend-grid">
        ${legendGroups.map(([heading, marks]) => `<div><h5>${heading}</h5><ul>
          ${marks.map(([code, meaning]) => `<li><b>${code}</b> — ${meaning}</li>`).join("")}
        </ul></div>`).join("")}
        <div><h5>Календарные отметки</h5><ul>
          <li><b>*</b> — укороченный день</li>
          <li><b>•</b> — у сотрудника есть событие в этот день</li>
          <li><b class="sch-event-birthday">●</b> — день рождения</li>
          <li><b class="sch-event-anniversary">◆</b> — годовщина работы</li>
          <li>Выделенная дата в таблице руководителя — выходной, праздник или день без смен</li>
        </ul></div>
      </div>
      <h5>Роли</h5>
      <ul>${roles.map(({ line, title }) => `<li><b>${line}</b> — ${title}</li>`).join("")}</ul>
      <h5>${newYearEve} 31 декабря</h5>
      <p>Три укороченные смены без обеда.</p>
      <ul>${eveShifts.map(([code, time, breaks]) =>
        `<li><b>${code}</b> — ${time}, перерывы ${breaks}</li>`).join("")}</ul>
      <h5>7 января 2027</h5>
      <p>Две укороченные выходные смены без обеда.</p>
      <ul>${januaryShifts.map(([code, time, breaks]) =>
        `<li><b>${code}</b> — ${time}, перерывы ${breaks}</li>`).join("")}</ul>
      <p>1 и 2 января — общие выходные, у всех стоит X. 8 марта смен нет. Другие дни без смен и укороченные дни отмечаются в графике.</p>
    </section>`;
  }
  function today() {
    return new Date(new Date().toLocaleString("en-US", { timeZone: "Europe/Moscow" }));
  }
  function events(date, occasions) {
    const day = String(date.getMonth() + 1).padStart(2, "0") + "-" + String(date.getDate()).padStart(2, "0");
    const result = holidays[day] ? [{ kind: day === "12-31" ? "eve" : "holiday", title: holidays[day] }] : [];
    for (const person of occasions || []) {
      if (person.birthday === day) result.push({ kind: "birthday", title: "День рождения — " + person.name });
      const years = date.getFullYear() - Number(person.started?.slice(0, 4));
      if (years > 0 && person.started?.slice(5) === day) {
        const unit = { one: "год", few: "года", many: "лет" }[new Intl.PluralRules("ru-RU").select(years)] || "лет";
        result.push({ kind: "anniversary", title: `Годовщина работы — ${person.name}, ${years} ${unit}` });
      }
    }
    return result;
  }
  const escape = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  function html(date, occasions) {
    const list = events(date, occasions);
    return list.length ? '<ul class="calendar-events">' + list.map((event) =>
      `<li class="calendar-event-${event.kind}">${event.kind === "eve" ? newYearEve + " " : ""}${escape(event.title)}</li>`).join("") + "</ul>" : "";
  }
  window.OTP_CALENDAR = { today, events, html, newYearEve, scheduleLegend, weekendSlots, januaryShifts, eveShifts, roles, showAssignment, roleConflict, fixedRoleRosters, fixedRoleRank, fixedRoleOwner, northOwners, remoteOnly, startsAtTen, fixedRoleAssignments,
    northRank, planWorkplaces, workplaceOf, northWeekTable, workplaceTable, workplaceTitles, hasWorkplace };
})();
