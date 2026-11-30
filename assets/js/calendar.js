/* Календарь событий для личных страниц. Даты сотрудников приходят после входа. */
(function () {
  "use strict";
  const holidays = {
    "01-01": "Новый год", "01-02": "Новогодние праздники",
    "01-07": "Рождество Христово", "02-23": "День защитника Отечества",
    "03-08": "Международный женский день", "05-01": "Праздник Весны и Труда",
    "05-09": "День Победы", "06-12": "День России",
    "11-04": "День народного единства", "12-31": "Канун Нового года",
  };
  function today() {
    return new Date(new Date().toLocaleString("en-US", { timeZone: "Europe/Moscow" }));
  }
  function events(date, occasions) {
    const day = String(date.getMonth() + 1).padStart(2, "0") + "-" + String(date.getDate()).padStart(2, "0");
    const result = holidays[day] ? [{ kind: "holiday", title: holidays[day] }] : [];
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
      `<li class="calendar-event-${event.kind}">${escape(event.title)}</li>`).join("") + "</ul>" : "";
  }
  window.OTP_CALENDAR = { today, events, html };
})();
