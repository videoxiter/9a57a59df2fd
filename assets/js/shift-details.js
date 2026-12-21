/* Сведения о смене. Для обмена используем снимок, для обычных заявок — график. */
(function () {
  "use strict";
  const hours = { "1": "05:00–13:00", "2": "09:00–18:00", "3": "10:00–19:00",
    I: "05:00–14:00", II: "08:00–17:00", "1!": "05:00–11:00", "2!": "10:00–16:00",
    "2Р": "09:00–18:00", "3Р": "10:00–19:00", Ср: "09:00–18:00", Т: "09:00–18:00" };
  const short = { I: "05:00–10:00", II: "08:00–13:00", III: "10:00–15:00" };
  function describe(iso, sym, roles, time) {
    const clock = (iso.endsWith("-12-31") && short[sym]) || time || hours[sym];
    const codes = Array.isArray(roles) ? roles.filter(v => typeof v === "string" && !v.startsWith("L")) : [];
    const day = iso.split("-").reverse().join(".");
    if (!clock) return day + " · " + (sym === "В" ? "выходной" : sym || "нет данных");
    return day + " · смена " + sym + " · " + clock + " · " +
      (codes.join(", ") || (Array.isArray(roles) ? "без ролей" : "роли не указаны"));
  }
  function movements(row) {
    const one = (key, side, from, to) => {
      const iso = row[key + "_date"];
      if (!iso) return "";
      const day = row.snapshot?.find(d => d.date === iso);
      return from + " → " + to + " · " + describe(iso, day?.[side + "_sym"] ||
        row[key + "_shift"], day?.[side + "_lines"]);
    };
    const lines = [one("own", "a", row.author_name, row.recipient_name)];
    if (row.kind === "swap") lines.push(one("target", "b", row.recipient_name, row.author_name));
    if (["rejected", "cancelled", "stale"].includes(row.status)) lines.push("Заявка не изменила график.");
    return lines;
  }
  function request(r, schedule, fio) {
    function lookup(iso) {
      const m = schedule?.months?.[iso.slice(0, 7)];
      const sh = m?.shifts?.[fio]?.[Number(iso.slice(8))];
      if (sh?.approvedDayoff) return iso.split("-").reverse().join(".") + " · отгул";
      const md = iso.slice(5).replace("-", "");
      const roles = Object.entries(m?.lines || {}).filter(([code, info]) => {
        if (window.OTP_CALENDAR?.showAssignment?.(iso.slice(0, 7), code) === false) return false;
        return info.labels?.some((label, i) => {
          const period = /^(\d\d)\.(\d\d)\s*[-–]\s*(\d\d)\.(\d\d)$/.exec(String(label).trim());
          if (!period || !fio || ![info.weeks?.[i]].flat().includes(fio)) return false;
          const from = period[2] + period[1], to = period[4] + period[3];
          return from <= to ? from <= md && md <= to : md >= from || md <= to;
        });
      }).map(([code]) => code);
      return describe(iso, sh?.sym, sh?.role_codes?.length ? sh.role_codes : roles, sh?.time);
    }
    const parts = [];
    if (r.date) parts.push("По графику: " + lookup(r.date));
    if (r.type === "dayoff" && r.date2) parts.push("За смену: " + lookup(r.date2));
    return parts.join(" / ");
  }
  window.OTP_SHIFT_DETAILS = { describe, movements, request };
})();
