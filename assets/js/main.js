/* Логика дашборда «Моя команда ОТП».
   Один файл на все страницы: каждый блок срабатывает только если на странице есть его контейнер.

   index.html        — Моя команда · Кто лучше · Заявки · Рейтинг по KPI
   dynamics/         — Динамика команды (графики)
   people/           — Специалисты (карточки)
   duties/           — График отдела (смены и отпуска)
   development/      — Развитие отдела
*/
(function () {
  "use strict";
  const D = window.OTP_DATA;
  if (!D) return console.error("OTP_DATA не загружен");
  const bySlug = (s) => (D.employees || []).find((e) => e.slug === s) || null;
  /* Корень сайта (там лежит assets/): путь до /team/ либо первый сегмент адреса.
     Страницы дашборда лежат на уровень глубже корня — нельзя резать по последнему слэшу. */
  const SITE_ROOT = (() => {
    const parts = location.pathname.split("/").filter(Boolean);
    const t = parts.indexOf("team");
    if (t > 0) return "/" + parts.slice(0, t).join("/") + "/";
    return parts.length > 1 ? "/" + parts[0] + "/" : "/";
  })();
  /* Корень дашборда (страницы «Моя команда», «Журнал», …) — для ссылок из JS. */
  const DASH_BASE = location.pathname.replace(/\/(dynamics|people|duties|development|settings|staff|hours|schedule)\/.*$/, "/").replace(/index\.html$/, "");

  const bySurname = (fio) => (D.employees || []).find((e) => (e.fullName || "").split(" ")[0] === String(fio).split(" ")[0]) || null;
  const MKEYS = ["quality", "learnability", "initiative", "engagement", "discipline"];
  const ACTIVE = D.employees.filter((e) => e.status !== "left");   // уволенных не показываем
  const $ = (s) => document.querySelector(s);
  const WD_SHORT = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];
  const WD_FULL = ["воскресенье", "понедельник", "вторник", "среда", "четверг", "пятница", "суббота"];
  const MON_GEN = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];
  const isoOf = (dt) => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}`;
  const addDays = (dt, n) => { const d = new Date(dt.getTime()); d.setDate(d.getDate() + n); return d; };
  const surname = (f) => String(f || "").split(" ")[0].toLowerCase().replace("ё", "е");
  const samePerson = (a, b) => !!a && !!b && surname(a) === surname(b);

  /* ---------- накопленные часы ----------
     Правило одно на весь сайт (otp.reqDelta): увольнительная списывает до 4 ч, если
     руководитель не поставил «не списывать»; корректировка — по знаку; отгул за
     выходную смену и прочее часы не двигают. Автоматических исключений по KPI нет. */
  const hoursOfReq = (r) => otp.reqHours(r);
  function balanceOf(emp, reqs) {
    if (!emp) return null;
    let sum = emp.hours_base || 0;
    for (const r of reqs) {
      if (r.empSlug !== emp.slug || r.status !== "approved") continue;
      sum += otp.reqDelta(r);
    }
    return { balance: Math.round(sum * 10) / 10 };
  }
  const fmtH = (h) => (Math.round(h * 10) / 10).toString().replace(".", ",") + " ч";
  function hoursChip(emp, reqs) {
    const b = balanceOf(emp, reqs);
    if (!b) return "";
    return `<span class="hr-hours ${b.balance >= 0 ? "pos" : "neg"}" title="накопленная переработка или долг по часам">
      <i class="ph-bold ph-hourglass-high"></i> ${b.balance >= 0 ? "+" : "−"}${fmtH(Math.abs(b.balance))} ${b.balance >= 0 ? "накоплено" : "должен"}</span>`;
  }
  /* Часы и статусы: сначала рисуем по локальной копии (мгновенно), потом уточняем по облаку.
     Важно не блокировать отрисовку ожиданием сети — иначе страница остаётся пустой. */
  let hydrating = false;

  /* ---------- Журнал часов: все сотрудники, кто поставил/одобрил + CSV ---------- */
  async function renderHoursJournal() {
    const box = $("#hours-journal");
    if (!box || box.dataset.ready === "1") return;
    box.dataset.ready = "1";
    const escJ = (v) => String(v == null ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const cloud = window.OTP_CLOUD;
    let list = [];
    try { list = (cloud && (await cloud.all())) || []; } catch (e) { list = []; }
    if (!Array.isArray(list)) list = [];
    const isGone = (r) => r.empSlug === "deleted" || /^\[(удалено|тест)\]/.test(String(r.reason || "")) || /^DIAG TEST/i.test(String(r.reason || ""));
    list = list.filter((r) => !isGone(r));
    const TYPE = { adjust: "Корректировка (руководитель)", overtime: "Переработка", leave: "Увольнительная", dayoff: "Отгул за вых. смену" };
    const ST = { approved: "подтверждено", pending: "на рассмотрении", cancelled: "отменено", rejected: "отклонено" };
    const signed = (r) => otp.reqDelta(r);
    const names = [...new Set(list.map((r) => r.empName).filter(Boolean))].sort((a, b) => String(a).localeCompare(String(b), "ru"));
    const years = [...new Set(list.map((r) => String(r.date || "").slice(0, 4)).filter(Boolean))].sort().reverse();
    box.innerHTML = `
      <h3 class="hr-block-h"><i class="ph-bold ph-clock-counter-clockwise"></i> Журнал часов — все сотрудники</h3>
      <div class="hj-filters">
        <label class="hj-f"><span>Сотрудник</span><select id="hjx-emp"><option value="">Все</option>${names.map((n) => `<option value="${escJ(n)}">${n}</option>`).join("")}</select></label>
        <label class="hj-f"><span>Операции</span><select id="hjx-kind"><option value="">Все</option><option value="plus">Начисления</option><option value="minus">Списания</option></select></label>
        <label class="hj-f"><span>Источник</span><select id="hjx-src"><option value="">Все</option><option value="boss">Руководитель/главный</option><option value="emp">Заявка сотрудника</option></select></label>
        <label class="hj-f"><span>Период</span><select id="hjx-year"><option value="">Всё время</option>${years.map((y) => `<option value="${y}">${y}</option>`).join("")}</select></label>
        <label class="hj-f"><span>Статус</span><select id="hjx-status"><option value="">Все</option><option value="approved">Подтверждено</option><option value="pending">На рассмотрении</option><option value="cancelled">Отменено</option></select></label>
        <button class="btn btn-primary" type="button" id="hjx-csv"><i class="ph-bold ph-download-simple"></i> Выгрузить CSV</button>
      </div>
      <div class="hj-sum" id="hjx-sum"></div>
      <div class="hj-table-wrap"><table class="hj-table"><thead><tr>
        <th>Дата</th><th>Сотрудник</th><th>Кто</th><th>Источник</th><th>Тип</th><th class="num">Часы</th><th>Причина</th><th>Статус</th><th class="num">Остаток</th>
      </tr></thead><tbody id="hjx-body"></tbody></table></div>
      <div class="hj-pager" id="hjx-pager"></div>`;
    const f = { emp: "", kind: "", src: "", year: "", status: "" };
    let page = 0;
    let shown = [];
    function draw() {
      shown = list.filter((r) => {
        if (f.emp && r.empName !== f.emp) return false;
        if (f.src && (r.type === "adjust" ? "boss" : "emp") !== f.src) return false;
        if (f.status && r.status !== f.status) return false;
        if (f.year && String(r.date || "").slice(0, 4) !== f.year) return false;
        const hh = signed(r);
        if (f.kind === "plus" && !(hh > 0)) return false;
        if (f.kind === "minus" && !(hh < 0)) return false;
        return true;
      }).sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
      // остаток по хронологии
      const balMap = new Map();
      const baseBySlug = {};
      ((window.OTP_DATA && OTP_DATA.employees) || []).forEach((e) => { baseBySlug[e.slug || e.id] = e.hours_base || 0; });
      const byEmpBase = Object.assign({}, baseBySlug);
      shown.slice().reverse().forEach((r) => {
        if (r.status !== "approved") return;
        const hh = signed(r);
        byEmpBase[r.empSlug] = byEmpBase[r.empSlug] || 0;
        byEmpBase[r.empSlug] += hh;
        balMap.set(r.id, Math.round(byEmpBase[r.empSlug] * 10) / 10);
      });
      const PER = 10;
      const pages = Math.max(1, Math.ceil(shown.length / PER));
      if (page > pages - 1) page = pages - 1;
      const view = shown.slice(page * PER, page * PER + PER);
      document.getElementById("hjx-body").innerHTML = view.map((r) => {
        const hh = signed(r);
        const note = otp.reqDeltaNote(r);
        const who = r.decidedBy || (r.status === "approved" ? "руководитель (ранее)" : "—");
        return `<tr><td class="mono">${escJ(String(r.date || "—"))}</td><td>${escJ(String(r.empName || ""))}</td>
          <td class="hj-who">${escJ(String(who))}</td>
          <td>${r.type === "adjust" ? '<span class="hj-boss">руководитель</span>' : '<span class="hj-emp-src">заявка</span>'}</td>
          <td>${escJ(TYPE[r.type] || r.type || "")}</td>
          <td class="num ${hh < 0 ? "neg" : "pos"}"${note ? ` title="${escJ(note)}"` : ""}>${hh === 0 ? "0" : (hh > 0 ? "+" : "") + hh}${note ? '<sup class="hj-zero">·</sup>' : ""}</td>
          <td class="hj-why">${escJ(String(r.reason || ""))}${r.type === "adjust" ? "" : "<br>" + escJ(window.OTP_SHIFT_DETAILS.request(r, window.OTP_DATA?.schedule, r.empName))}</td>
          <td><span class="hj-st hj-${r.status || "pending"}">${ST[r.status] || r.status || ""}</span>${(() => { const d = otp.reqDecision(r); return d ? `<span class="hj-dec">${escJ(d)}</span>` : ""; })()}</td>
          <td class="num hj-left">${r.status === "approved" ? balMap.get(r.id) : "—"}</td></tr>`;
      }).join("");
      const pager = document.getElementById("hjx-pager");
      if (pager) {
        if (pages <= 1) pager.innerHTML = "";
        else {
          const nums = [];
          for (let i = 0; i < pages; i++) {
            if (pages > 7 && i > 0 && i < pages - 1 && Math.abs(i - page) > 1) {
              if (nums[nums.length - 1] !== "…") nums.push("…");
              continue;
            }
            nums.push(i);
          }
          pager.innerHTML = `<button class="hj-pg" data-pg="${page - 1}" ${page === 0 ? "disabled" : ""}>‹</button>`
            + nums.map((n) => n === "…" ? '<span class="hj-pg-dots">…</span>'
              : `<button class="hj-pg${n === page ? " on" : ""}" data-pg="${n}">${n + 1}</button>`).join("")
            + `<button class="hj-pg" data-pg="${page + 1}" ${page >= pages - 1 ? "disabled" : ""}>›</button>`
            + `<span class="hj-pg-info">${page * PER + 1}–${Math.min(shown.length, (page + 1) * PER)} из ${shown.length}</span>`;
          pager.querySelectorAll("button[data-pg]").forEach((b) => b.addEventListener("click", () => {
            const n = +b.dataset.pg;
            if (n >= 0 && n < pages) { page = n; draw(); }
          }));
        }
      }
      const ok = shown.filter((r) => r.status === "approved");
      const plus = ok.reduce((s, r) => s + Math.max(0, signed(r)), 0);
      const minus = ok.reduce((s, r) => s + Math.min(0, signed(r)), 0);
      document.getElementById("hjx-sum").innerHTML =
        `<span class="hj-chip">записей: <b>${shown.length}</b></span>
         <span class="hj-chip plus">начислено: <b>+${plus} ч</b></span>
         <span class="hj-chip minus">списано: <b>${minus} ч</b></span>`;
    }
    [["hjx-emp", "emp"], ["hjx-kind", "kind"], ["hjx-src", "src"], ["hjx-year", "year"], ["hjx-status", "status"]].forEach(([id, key]) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener("change", () => { f[key] = el.value; page = 0; draw(); });
    });
    const csv = document.getElementById("hjx-csv");
    if (csv) csv.addEventListener("click", () => {
      const q = (v) => `"${String(v == null ? "" : v).replace(/"/g, '""')}"`;
      const head = ["Дата", "Сотрудник", "Кто", "Источник", "Тип", "Часы", "Причина", "Статус", "Остаток часов"];
      const rows = [head.map(q).join(";")].concat(shown.map((r) => [r.date || "", r.empName || "", r.decidedBy || "", r.type === "adjust" ? "руководитель" : "заявка сотрудника", TYPE[r.type] || r.type || "", signed(r), r.reason || "", ST[r.status] || r.status || "", r.status === "approved" ? String(balMap.get(r.id)) : ""].map(q).join(";")));
      const blob = new Blob(["\ufeff" + rows.join("\r\n")], { type: "text/csv;charset=utf-8" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "zhurnal-chasov-" + new Date().toISOString().slice(0, 10) + ".csv";
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    });
    draw();
  }

  async function hydrateHours() {
    if (hydrating) return;
    hydrating = true;
    const paint = (reqs) => {
      document.querySelectorAll("[data-hours], [data-hoursfio]").forEach((el) => {
        const emp = bySlug(el.dataset.hours || "") || bySurname(el.dataset.hoursfio || "");
        if (emp) el.innerHTML = hoursChip(emp, reqs);
      });
      const now = new Date();
      document.querySelectorAll("[data-today]").forEach((el) => {
        const emp = bySlug(el.dataset.today);
        const st = emp ? todayState(emp, now, reqs) : null;
        el.innerHTML = st ? `<span class="td-chip k-${st.kind}" title="Линия, смена и отсутствия на сегодня"><i class="ph-bold ${tdIcon(st.kind)}"></i> ${st.text}</span>` : "";
      });
    };
    try {
      const local = window.OTP_CLOUD ? window.OTP_CLOUD.loadLocal() || [] : [];
      window.OTP_REQS = local;
      paint(local);
      renderHoursAdmin(local);
    } catch (e) { /* локальные данные могли быть битыми — не критично */ }
    try {
      const list = window.OTP_CLOUD ? await window.OTP_CLOUD.all() : null;
      if (list) { window.OTP_REQS = list; paint(list); renderHoursAdmin(list); }
    } catch (e) { /* нет сети — остаются локальные значения */ }
    hydrating = false;
  }
  /* ---------- Часы: начисление/списание от руководителя ---------- */
  const escT = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const HX_PER = 10;            // история начислений/списаний — по 10 на страницу
  let hxPage = 0;
  function renderHoursAdmin(reqs) {
    const box = $("#hours-admin");
    if (!box) return;
    const all = (reqs || []).filter((r) => r.type === "adjust")
      .sort((a, b) => String(b.created || "").localeCompare(String(a.created || "")));
    const pages = Math.max(1, Math.ceil(all.length / HX_PER));
    hxPage = Math.min(Math.max(0, hxPage), pages - 1);
    const list = all.slice(hxPage * HX_PER, hxPage * HX_PER + HX_PER);
    const emps = ACTIVE.filter((e) => e.slug && e.status !== "left");
    const row = (r) => {
      const h = +r.hours || 0;
      const d = String(r.date || (r.created || "").slice(0, 10));
      return `<div class="hx-row">
        <span class="hx-d">${escT(d)}</span>
        <span class="hx-n">${escT(r.empName || "")}</span>
        <b class="hx-h ${h >= 0 ? "pos" : "neg"}">${h >= 0 ? "+" : "−"}${fmtH(Math.abs(h))}</b>
        <span class="hx-r">${escT(r.reason || "")}</span>
      </div>`;
    };
    const pager = pages > 1 ? `<div class="hj-pager hx-pager">
      <button class="hj-pg" data-hxpg="${hxPage - 1}" ${hxPage === 0 ? "disabled" : ""}>‹</button>
      ${Array.from({ length: pages }, (_, i) => `<button class="hj-pg${i === hxPage ? " on" : ""}" data-hxpg="${i}">${i + 1}</button>`).join("")}
      <button class="hj-pg" data-hxpg="${hxPage + 1}" ${hxPage >= pages - 1 ? "disabled" : ""}>›</button>
      <span class="hj-pg-info">${hxPage * HX_PER + 1}–${Math.min(all.length, (hxPage + 1) * HX_PER)} из ${all.length}</span>
    </div>` : "";
    box.innerHTML = `<div class="hx-wrap">
      <div class="hx-head">
        <h3><i class="ph-bold ph-hourglass-high"></i> Часы: начислить или списать</h3>
        <span class="hx-note">решение руководителя · история видна всем сотрудникам</span>
      </div>
      <form class="hx-form" id="hx-form" autocomplete="off">
        <select id="hx-emp">${emps.map((e) => `<option value="${e.slug}">${escT(e.fullName)}</option>`).join("")}</select>
        <input id="hx-hours" type="number" step="0.5" inputmode="decimal" placeholder="часы: +2 или −1,5" required>
        <input id="hx-reason" type="text" maxlength="160" placeholder="Причина (обязательно)" required>
        <button type="submit" class="hx-btn"><i class="ph-bold ph-check"></i> Применить</button>
      </form>
      <p class="hx-rule"><i class="ph-bold ph-info"></i> Подтверждённая корректировка сдвигает часы: плюс начисляет, минус списывает. Увольнительная списывает до 4 ч, отгул за выходную смену — всегда 0.</p>
      <div class="hx-log">
        <div class="hx-log-h">История начислений и списаний <span>${all.length}</span></div>
        ${list.length ? list.map(row).join("") : `<div class="hx-empty">Пока нет записей.</div>`}
        ${pager}
      </div>
    </div>`;
    box.querySelectorAll("[data-hxpg]").forEach((b) => b.addEventListener("click", () => {
      const n = +b.dataset.hxpg;
      if (n < 0 || n > pages - 1) return;
      hxPage = n;
      renderHoursAdmin(window.OTP_REQS || []);
    }));
    const form = $("#hx-form");
    if (!form) return;
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const emp = bySlug($("#hx-emp").value);
      const h = parseFloat(String($("#hx-hours").value).replace(",", "."));
      const reason = $("#hx-reason").value.trim();
      if (!emp || !isFinite(h) || h === 0 || reason.length < 3) {
        form.classList.add("is-err");
        setTimeout(() => form.classList.remove("is-err"), 1200);
        return;
      }
      // минус тоже допустим: подтверждённая корректировка списывает часы
      const nowIso = new Date().toISOString();
      const rec = {
        id: "adj-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
        empSlug: emp.slug, empName: emp.fullName, type: "adjust",
        date: isoDate(new Date()), from: "", to: "", hours: h, reason,
        status: "approved", created: nowIso, decided: nowIso, decidedBy: window.OTP_ACTOR || "Яковлев Е.Е.",
      };
      try { if (window.OTP_CLOUD) await window.OTP_CLOUD.upsert(rec); } catch (err) {}
      $("#hx-hours").value = "";
      $("#hx-reason").value = "";
      hxPage = 0;                                   // свежая запись — на первую страницу
      await hydrateHours();
      renderHoursAdmin(window.OTP_REQS || []);
    });
  }

  const tdIcon = (k) => k === "shift" ? "ph-clock" : k === "vacation" ? "ph-airplane-tilt"
    : k === "leave" ? "ph-door-open" : k === "dayoff" ? "ph-calendar-minus" : "ph-moon";
  window.otpRefreshHours = hydrateHours;      // чтобы блок согласования заявок обновил часы сразу после решения

  /* ---------- кто на какой линии и кто отсутствует (общее для дашборда) ---------- */
  const SCH = D.schedule || null;
  const isoDate = (dt) => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
  function monthOf(dt) {
    if (!SCH) return null;
    const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}`;
    return SCH.months[key] || null;
  }
  function shiftOf(fio, dt) {
    const m = monthOf(dt);
    if (!m || !m.shifts) return null;
    let days = m.shifts[fio];
    if (!days) {                                // в графике ФИО может отличаться написанием — ищем по фамилии
      const key = Object.keys(m.shifts).find((k) => samePerson(k, fio));
      days = key ? m.shifts[key] : null;
    }
    return days ? days[String(dt.getDate())] || null : null;
  }
  /* Линии человека: все, где он указан на ТЕКУЩЕЙ неделе (может быть в нескольких,
     например L0 + L3). Если на этой неделе его в линиях нет — берём ближайшую неделю,
     где он есть, и помечаем её датой начала. */
  function linesOf(fio, dt) {
    if (shiftOf(fio, dt)?.approvedDayoff) return [];
    const m = monthOf(dt);
    if (!m || !m.lines) return [];
    const d0 = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate());
    const found = [];
    for (const [lid, info] of Object.entries(m.lines)) {
      if (window.OTP_CALENDAR?.showAssignment(isoDate(dt).slice(0, 7), lid) === false) continue;
      const labels = info.labels || [];
      const weeks = info.weeks || [];
      for (let i = 0; i < weeks.length; i++) {
        // в ячейке может быть несколько человек — приходит массивом
        const names = Array.isArray(weeks[i]) ? weeks[i] : [weeks[i]];
        if (!names.some((n) => samePerson(n, fio))) continue;
        const mm = /^(\d{2})\.(\d{2})\s*-\s*(\d{2})\.(\d{2})$/.exec(String(labels[i] || "").trim());
        if (!mm) continue;
        const y = dt.getFullYear();
        const from = new Date(y, +mm[2] - 1, +mm[1]);
        let to = new Date(y, +mm[4] - 1, +mm[3]);
        if (to < from) to = new Date(y + 1, +mm[4] - 1, +mm[3]);
        found.push({ id: lid, title: info.title, from, to });
      }
    }
    if (!found.length) return [];
    const cur = found.filter((f) => d0 >= f.from && d0 <= f.to);
    if (cur.length) return cur.map((f) => ({ ...f, current: true }));
    if (isoDate(dt).slice(0, 7) >= "2026-12") return [];
    const dist = (f) => Math.min(Math.abs(f.from - d0), Math.abs(f.to - d0));
    const best = Math.min(...found.map(dist));
    return found.filter((f) => dist(f) === best).map((f) => ({ ...f, current: false }));
  }
  const lineLabel = (list) => {
    if (!list || !list.length) return "";
    const f = list[0];
    const since = f.current ? "" : " · с " + String(f.from.getDate()).padStart(2, "0") + "." + String(f.from.getMonth() + 1).padStart(2, "0");
    return list.map((l) => l.id).join(" + ") + " · " + f.title + since;
  };
  function vacationOf(fio, dt) {
    if (!SCH || !SCH.vacations) return null;
    const y = String(dt.getFullYear());
    const iso = isoDate(dt);
    for (const [name, list] of Object.entries(SCH.vacations[y] || {})) {
      if (!samePerson(name, fio)) continue;
      for (const p of list || []) if (p.from <= iso && iso <= p.to) return p;
    }
    return null;
  }
  /* Что с сотрудником сегодня: заявка (увольнительная/отгул) -> отпуск -> смена/выходной */
  function todayState(emp, dt, reqs) {
    const iso = isoDate(dt);
    const list = (reqs || []).filter((r) => r.empSlug === emp.slug && r.status === "approved" &&
      (r.type === "leave" || r.type === "dayoff") && r.date === iso);
    const leave = list.find((r) => r.type === "leave");
    const dayoff = list.find((r) => r.type === "dayoff");
    if (leave) return { kind: "leave", text: `Увольнительная ${leave.from || ""}${leave.to ? "–" + leave.to : ""}`.trim(), hours: leave.hours };
    if (dayoff) return { kind: "dayoff", text: dayoff.date2 ? `Выходной · отгул за выходную смену ${dayoff.date2.slice(8, 10)}.${dayoff.date2.slice(5, 7)}` : "Отгул" };
    const vac = vacationOf(emp.fullName, dt);
    if (vac) {
      const to = new Date(vac.to + "T00:00:00");
      return { kind: "vacation", text: `Отпуск до ${to.getDate()} ${MON_GEN[to.getMonth()]}` };
    }
    const sh = shiftOf(emp.fullName, dt);
    if (!sh) return null;
    const lns = linesOf(emp.fullName, dt);
    const work = ["shift", "weekend", "duty", "extra", "workoff", "trip", "seminar", "study"].includes(sh.kind);
    if (!work) return { kind: "off", text: sh.kind === "dayoff" ? sh.title : "Выходной" };
    return { kind: "shift", text: [lineLabel(lns), sh.title, sh.time || ""].filter(Boolean).join(" · "), sym: sh.sym };
  }

  function initials(name) {
    const p = name.trim().split(/\s+/);
    return ((p[0] ? p[0][0] : "") + (p[1] ? p[1][0] : "")).toUpperCase();
  }

  const rated = D.employees.filter((e) => e.avg != null);
  const teamAvgNow = rated.length ? +(rated.reduce((s, e) => s + e.avg, 0) / rated.length).toFixed(2) : 0;
  // в рейтинг по KPI попадают только действующие сотрудники с оценкой:
  // уволенные и новички на адаптации (KPI ещё не ведётся) сюда не входят
  const ranked = D.employees.filter((e) => e.status === "active" && e.avg != null)
    .sort((a, b) => (b.avg ?? -1) - (a.avg ?? -1));
  const leader = ranked[0];
  const lastBonus = D.employees.reduce((s, e) => s + (e.history?.at(-1)?.bonus || 0), 0);

  /* ---------- шапка / подвал ---------- */
  if ($("#meta-count")) $("#meta-count").textContent = ACTIVE.length;   // без уволенных
  /* Кто сейчас на обучении/адаптации — чтобы новички были видны сразу на главной */
  const adaptBox = $("#adapt-strip");
  if (adaptBox) {
    const novices = D.employees.filter((e) => e.status === "adaptation");
    adaptBox.innerHTML = novices.length
      ? `<span class="adapt-strip-h"><i class="ph-bold ph-graduation-cap"></i> На обучении / адаптации:</span>
         ${novices.map((e) => `<a class="adapt-chip" href="${SITE_ROOT}team/${e.slug}/index.html" title="Открыть страницу сотрудника">${e.shortName} ${e.fullName.split(" ")[0] || ""}<small>${e.role.replace(/\s*\(.*\)$/, "")}</small></a>`).join("")}`
      : "";
  }
  if ($("#meta-month")) {
    const mm = $("#meta-month");
    mm.textContent = D.meta.updated;
    const bd = mm.closest(".badge");
    if (bd) bd.title = "Итоги за " + D.meta.updated + ". Текущий месяц появится после загрузки итогов.";
  }
  if ($("#stat-avg")) $("#stat-avg").textContent = teamAvgNow.toFixed(1);
  if ($("#stat-top")) $("#stat-top").textContent = leader.shortName;
  if ($("#stat-bonus")) $("#stat-bonus").textContent = otp.rub(lastBonus);
  const fm = $("#foot-month"); if (fm) fm.textContent = D.meta.updated;

  /* ---------- «Кто лучше»: лучший специалист месяца ---------- */
  const bestCard = $("#best-card");
  if (bestCard && leader && leader.avg != null) {
    const t = otp.trend(leader);
    const arrow = t.dir === "up" ? "▲" : t.dir === "down" ? "▼" : "▬";
    const metrics = MKEYS.map((k) => {
      const m = D.metrics[k];
      const v = leader.current ? leader.current[k] : "—";
      return `<span class="bc-m"><i class="ph-bold ${m.icon || "ph-chart-bar"}"></i><b>${v}</b><i>${m.label.split(" ")[0]}</i></span>`;
    }).join("");
    const awards = (leader.awards || []).slice(0, 2).map((a) => `<span class="bc-award" style="--ac:${a.color}">${otp.awardArt(a, SITE_ROOT)} ${a.title}</span>`).join("");
    bestCard.innerHTML = `
      <div class="bc-left">
        <span class="bc-crown">🏆 Лучший результат месяца</span>
        <div class="bc-who">
          <span class="bc-avatar">${initials(leader.fullName)}</span>
          <div>
            <a class="bc-name" href="${SITE_ROOT}team/${leader.slug}/index.html">${leader.fullName}</a>
            <div class="bc-role">${leader.role}</div>
          </div>
        </div>
        <div class="bc-metrics">${metrics}</div>
      </div>
      <div class="bc-right">
        <div class="bc-avg">${leader.avg.toFixed(1)}</div>
        <div class="bc-avg-l">средний KPI · <span class="bc-trend ${t.dir}">${arrow} ${t.delta > 0 ? "+" + t.delta : t.delta}</span></div>
        <div class="bc-badges"><span class="bc-badge">LVL ${leader.lvl} · ${leader.stars_in_level}/10</span>${awards}</div>
        <a class="btn btn-primary" href="${SITE_ROOT}team/${leader.slug}/index.html"><i class="ph ph-user"></i> Страница специалиста</a>
      </div>`;
  } else if (bestCard) {
    bestCard.remove();
  }

  /* ---------- рейтинг по KPI ---------- */
  const lb = $("#leaderboard");
  if (lb) lb.innerHTML = ranked.map((e, i) => {
    const hasKpi = e.avg != null;
    const t = otp.trend(e);
    const arrow = t.dir === "up" ? "▲" : t.dir === "down" ? "▼" : "▬";
    const cls = t.dir === "up" ? "up" : t.dir === "down" ? "down" : "flat";
    const rankCls = i === 0 ? "top1" : i === 1 ? "top2" : i === 2 ? "top3" : "";
    const medal = hasKpi ? (i === 0 ? "🥇" : i === 1 ? "🥈" : i === 2 ? "🥉" : i + 1) : "👑";
    const leftBadge = e.status === "left" ? '<span class="badge badge-left">выбыл</span>'
      : e.status === "adaptation" ? '<span class="badge badge-adapt">адаптация</span>' : "";
    const stars = hasKpi ? `<span class="lb-trend up" title="уровень">LVL ${e.lvl}</span>` : "";
    const trendCell = hasKpi
      ? `<span class="lb-trend ${cls}">${arrow} ${t.delta > 0 ? "+" + t.delta : t.delta}</span>`
      : '<span class="badge" style="font-size:.68rem"><i class="ph ph-crown"></i> руководитель</span>';
    return `
      <a class="lb-row" href="${SITE_ROOT}team/${e.slug}/index.html" data-reveal>
        <span class="lb-rank ${rankCls}">${medal}</span>
        <span class="lb-name">${e.fullName} ${leftBadge} ${stars}<small>${e.role}</small>
          <span class="lb-hours" data-hours="${e.slug}"></span>
          <span class="lb-today" data-today="${e.slug}"></span></span>
        ${trendCell}
        <span class="lb-avg">${hasKpi ? e.avg.toFixed(1) : "—"}</span>
      </a>`;
  }).join("");

  /* ---------- карточки специалистов ---------- */
  const grid = $("#emp-grid");
  if (grid) grid.innerHTML = ACTIVE.map((e) => {
    const hasKpi = e.avg != null;
    const mini = hasKpi
      ? MKEYS.map((k) => {
          const m = D.metrics[k];
          return `<div class="mm"><span style="font-size:1.15rem;line-height:1">${m.emoji || ""}</span><div class="v">${e.current[k]}</div><div class="l">${m.label.split(" ")[0]}</div></div>`;
        }).join("")
      : e.canManage
        ? '<div class="mm" style="grid-column:1/-1;color:var(--muted);padding:12px"><i class="ph ph-crown"></i> KPI не ведётся — руководитель</div>'
        : '<div class="mm" style="grid-column:1/-1;color:var(--muted);padding:12px">Оценки KPI ещё не опубликованы</div>';
    const leftTag = e.status === "left" ? '<span class="badge badge-left" style="font-size:.68rem">выбыл</span>'
      : e.status === "adaptation" ? '<span class="badge badge-adapt" style="font-size:.68rem">адаптация</span>' : "";
    const awardTop = (e.awards && e.awards[0]) ? `<span class="badge" style="font-size:.66rem;color:${e.awards[0].color};border-color:${otp.hexA(e.awards[0].color,0.3)}"><i class="${e.awards[0].icon}"></i> ${e.awards[0].title}</span>` : "";
    const stars = hasKpi ? `<span style="color:var(--warn);font-size:.75rem;font-weight:600"><i class="ph-fill ph-star"></i> LVL ${e.lvl} · ${e.stars_in_level}/10</span>` : "";
    return `
      <a class="card emp-card" href="${SITE_ROOT}team/${e.slug}/index.html" data-reveal>
        <div class="top">
          <div style="display:flex;gap:12px;align-items:center">
            <span class="avatar">${initials(e.fullName)}</span>
            <div>
              <h3>${e.shortName}</h3>
              <div class="role">${e.role}</div>
            </div>
          </div>
          <div style="text-align:right">
            <div class="avg">${hasKpi ? e.avg.toFixed(1) : "—"}</div>
            ${leftTag}
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;min-height:22px">${awardTop} ${stars}</div>
        <div class="pe-hours" data-hours="${e.slug}"></div>
        <div class="mini-metrics">${mini}</div>
      </a>`;
  }).join("");



  /* ---------- мои награды (руководитель): знаки признания + похвалы ИТ-директора ---------- */
  const maBox = $("#my-awards");
  const boss = D.bossAwards;
  if (maBox && boss && ((boss.recognition || []).length || (boss.praise || []).length)) {
    const esc = (s) => String(s || "").replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" }[c]));
    maBox.innerHTML = `
      <div class="my-awards-h">
        <h3><i class="ph-bold ph-medal"></i> Мои награды</h3>
        <span>признание компании и похвалы ИТ-директора</span>
      </div>
      <div class="my-awards-list">
        ${(boss.recognition || []).map((a) => `<div class="my-award">
          <img src="${SITE_ROOT}${String(a.image || "").replace(/^\/+/, "")}" alt="${esc(a.title)}" loading="lazy">
          <div class="my-award-body"><b>${a.degree} степень</b><span>${esc(String(a.title || "").replace(/^Признание:\s*/, ""))}</span></div>
        </div>`).join("")}
        ${(boss.praise || []).map((p) => `<div class="my-award praise">
          <span class="my-award-glyph">${otp.awardArt({ id: "praise", glyph: p.glyph || "🏅" }, SITE_ROOT)}</span>
          <div class="my-award-body"><b>${esc(p.month || "")}</b><span>${esc(p.title || "Похвала от ИТ Директора")} — за что: ${esc(p.reason || "")}</span></div>
        </div>`).join("")}
      </div>`;
  }

  /* ---------- признание: нагрудные знаки (вручает руководитель лично) ---------- */

  const recBox = $("#recognition-board");
  if (recBox && (D.recognition || []).length) {
    const rm = (s) => String(s || "").replace(/^Признание:\s*/, "");
    recBox.innerHTML = `
      <div class="rec-head">
        <h3><i class="ph-bold ph-medal"></i> Признание в Компании</h3>
        <span class="rec-hint">нагрудные знаки вручаются лично — вне метрик и рейтинга</span>
      </div>
      <div class="rec-list">
        ${D.recognition.map((c) => `<div class="rec-card" style="--rc:${c.color}">
          <img class="rec-img" src="${SITE_ROOT + String(c.image || "").replace(/^\/+/, "")}" alt="${c.title}" loading="lazy">
          <div class="rec-body">
            <div class="rec-degree">${c.degree} степень</div>
            <div class="rec-title">${rm(c.title)}</div>
            <div class="rec-desc">${c.desc || ""}</div>
            <div class="rec-holders">${(c.holders || []).map((h) => `<span class="rec-holder${h.role ? " boss" : ""}">${h.shortName}${h.role ? " · " + h.role : ""}</span>`).join("") || '<span class="rec-none">пока никто</span>'}</div>
          </div>
        </div>`).join("")}
      </div>`;
  }

  if (recBox) {
    const annual = (D.awardsCatalog || []).filter(a => a.annual);
    if (annual.length) {
      const cards = annual.map(a => {
        const holders = (D.employees || []).filter(e => e.awards?.some(item => item.id === a.id));
        const names = holders.map(e => `<span class="rec-holder">${String(e.shortName || e.fullName).replaceAll("&","&amp;").replaceAll("<","&lt;")}</span>`).join("");
        return `<div class="rec-card" style="--rc:${a.color}">
          <img class="rec-img" src="${SITE_ROOT}assets/img/awards/digital/${a.id}.svg" alt="" loading="lazy">
          <div class="rec-body"><div class="rec-title">${a.title}</div><div class="rec-desc">${a.desc}</div>
          <div class="rec-holders">${names || '<span class="rec-none">Пока не вручена</span>'}</div></div></div>`;
      });
      recBox.insertAdjacentHTML("beforeend", `<div class="rec-head"><h3>Ежегодное «Признание»</h3></div><div class="rec-list">${cards.join("")}</div>`);
    }
  }

  /* ---------- график отдела (смены + отпуска) ---------- */
  const dutyBox = $("#duty-board");
  if (dutyBox && D.schedule) {
    const S = D.schedule;
    const today = new Date(new Date().toLocaleString("en-US", { timeZone: "Europe/Moscow" }));
    let dutyDate = new Date(today);
    let dutyMode = "month";
    const dutyEsc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const iso = isoOf(today);
    const isWork = (sh) => sh && ["shift", "weekend", "duty", "extra", "workoff", "trip", "seminar", "study"].includes(sh.kind);
    const timeRank = (sh) => { const h = sh && sh.time ? parseInt(String(sh.time).slice(0, 2), 10) : NaN; return Number.isFinite(h) ? h : 9; };
    const dayList = (dt) => {
      const month = monthOf(dt);
      const out = [];
      for (const [fio, days] of Object.entries((month && month.shifts) || {})) {
        const person = bySurname(fio);
        if (person && person.status === "left") continue;      // уволенных в графике отдела нет
        const sh = days[String(dt.getDate())];
        if (!sh) continue;
        out.push({ fio, sh, ln: linesOf(fio, dt) });
      }
      out.sort((a, b) => timeRank(a.sh) - timeRank(b.sh) || a.fio.localeCompare(b.fio));
      return out;
    };
    const dayBlock = (dt, label) => {
      const list = dayList(dt);
      const work = list.filter((x) => isWork(x.sh));
      const off = list.filter((x) => !isWork(x.sh));
      return `<div class="dt-day">
        <div class="dt-day-h"><b>${label}</b><span>${WD_FULL[dt.getDay()]}, ${dt.getDate()} ${MON_GEN[dt.getMonth()]}</span><i>${work.length} на смене · ${off.length} отдыхают</i></div>
        <div class="dt-rows">
          ${work.map((x) => `<div class="dt-row"><span class="gs-sym k-${x.sh.kind}">${x.sh.sym}</span><span class="dt-fio">${x.fio} <span class="dt-hours" data-hoursfio="${x.fio}"></span></span><span class="dt-time">${x.sh.time || ""}</span><span class="dt-ln">${x.ln.length ? lineLabel(x.ln) : '<span class="dt-ln-none">без роли</span>'}</span></div>`).join("")}
          ${off.map((x) => `<div class="dt-row off"><span class="gs-sym k-${x.sh.kind}">${x.sh.sym}</span><span class="dt-fio">${x.fio}</span><span class="dt-time">${x.sh.title}</span></div>`).join("")}
        </div></div>`;
    };
    const periodBlock = () => {
      if (dutyMode === "day") return '<div class="dt-grid">' + dayBlock(dutyDate, "Выбранный день") + '</div>';
      const start = new Date(dutyDate);
      if (dutyMode === "month") start.setDate(1);
      else start.setDate(start.getDate() - (start.getDay() + 6) % 7);
      const count = dutyMode === "month" ? new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate() : 7;
      const dates = Array.from({ length: count }, (_, i) => addDays(start, i));
      const rows = new Map();
      dates.forEach((dt, i) => dayList(dt).forEach((item) => {
        if (!rows.has(item.fio)) rows.set(item.fio, Array(count).fill(null));
        rows.get(item.fio)[i] = item;
      }));
      const caption = dutyMode === "month" ? dutyDate.toLocaleDateString("ru-RU", { month: "long", year: "numeric" })
        : `${dates[0].toLocaleDateString("ru-RU")} — ${dates.at(-1).toLocaleDateString("ru-RU")}`;
      return `<div class="dt-calendar-scroll" role="region" tabindex="0" aria-label="График отдела за выбранный период"><table class="dt-calendar"><caption>${dutyEsc(caption)}</caption>
        <thead><tr><th scope="col">Сотрудник</th>${dates.map((dt) => `<th scope="col">${dt.getDate()}.${String(dt.getMonth() + 1).padStart(2, "0")}<br>${WD_FULL[dt.getDay()]}</th>`).join("")}</tr></thead>
        <tbody>${[...rows.entries()].sort(([a], [b]) => a.localeCompare(b, "ru")).map(([fio, days]) => `<tr><th scope="row">${dutyEsc(fio)}</th>${days.map((item) => item
          ? `<td class="${isWork(item.sh) ? "" : "dt-rest"}" title="${dutyEsc(item.sh.title || "")}"><b>${dutyEsc(item.sh.sym)}</b><small>${dutyEsc(item.sh.time || item.sh.title || "")}</small>${isWork(item.sh) && item.ln.some((l) => l.current) ? `<small>${dutyEsc(item.ln.filter((l) => l.current).map((l) => l.id).join(", "))}</small>` : ""}</td>`
          : '<td>—</td>').join("")}</tr>`).join("") || `<tr><td colspan="${count + 1}">График за этот период ещё не опубликован.</td></tr>`}</tbody></table></div>`;
    };
    const year = String(today.getFullYear());
    const vacAll = S.vacations && S.vacations[year] ? S.vacations[year] : {};
    // в отпусках отдела — только действующие сотрудники команды (без уволенных и посторонних)
    const vac = {};
    for (const [fio, list] of Object.entries(vacAll)) {
      const person = bySurname(fio);
      if (person && person.status !== "left") vac[fio] = list;
    }
    let showPast = false;                       // по умолчанию прошедшие отпуска скрыты
    const today0 = new Date(); today0.setHours(0, 0, 0, 0);
    const fmt = (p) => {
      const f = new Date(p.from + "T00:00:00"), t = new Date(p.to + "T00:00:00");
      return `с ${f.getDate()} ${MON_GEN[f.getMonth()]} по ${t.getDate()} ${MON_GEN[t.getMonth()]}`;
    };
    const renderDuty = () => {
      const vacRows = [];
      for (const [fio, list] of Object.entries(vac))
        for (const p of list) {
          if (!showPast && new Date(p.to + "T00:00:00") < today0) continue;
          vacRows.push({ fio, p });
        }
      vacRows.sort((a, b) => a.p.from.localeCompare(b.p.from));
      dutyBox.innerHTML = `
        <div class="dt-toolbar"><div class="dt-modes" role="group" aria-label="Период графика">
          ${[["month", "Месяц"], ["week", "Неделя"], ["day", "День"]].map(([mode, label]) => `<button class="btn btn-ghost" type="button" data-duty-mode="${mode}" aria-pressed="${dutyMode === mode}">${label}</button>`).join("")}</div>
          <label>Дата<input type="date" id="duty-date" value="${isoDate(dutyDate)}"></label>
          <button type="button" class="btn btn-ghost" data-duty-move="-1" aria-label="Предыдущий период">←</button>
          <button type="button" class="btn btn-ghost" data-duty-move="1" aria-label="Следующий период">→</button>
          <button type="button" class="btn btn-ghost" id="duty-today">Сегодня</button></div>
        ${periodBlock()}
        <div class="dt-sub-row">
          <h3 class="dt-sub"><i class="ph-bold ph-airplane-tilt"></i> Отпуска отдела · ${year}</h3>
          <label class="gs-past-toggle" title="Показать и уже прошедшие отпуска этого года">
            <input type="checkbox" id="duty-past"${showPast ? " checked" : ""}> <span>показывать прошедшие</span>
          </label>
        </div>
        <div class="gs-vac-table">
          <div class="gs-vac-tr head"><span>Период</span><span>Сотрудник</span><span>Дней</span></div>
          ${vacRows.length ? vacRows.map(({ fio, p }) => `<div class="gs-vac-tr${new Date(p.from + "T00:00:00") <= today0 && new Date(p.to + "T00:00:00") >= today0 ? " mine" : ""}">
            <span class="gs-vac-per">${fmt(p)}</span>
            <span class="gs-vac-who">${fio.split(" ")[0]} ${(fio.split(" ")[1] || "").slice(0, 1)}.${new Date(p.from + "T00:00:00") <= today0 && new Date(p.to + "T00:00:00") >= today0 ? ' <b class="gs-you">сейчас</b>' : ""}</span>
            <span class="gs-vac-dn">${p.days || ""}</span></div>`).join("") : '<div class="gs-vac-tr"><span class="gs-vac-per">Прошедших периодов нет</span><span></span><span></span></div>'}
        </div>`;
      const chk = $("#duty-past");
      if (chk) chk.addEventListener("change", () => { showPast = chk.checked; renderDuty(); });
      dutyBox.querySelectorAll("[data-duty-mode]").forEach((btn) => btn.addEventListener("click", () => { dutyMode = btn.dataset.dutyMode; renderDuty(); }));
      dutyBox.querySelector("#duty-date").addEventListener("change", (event) => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(event.target.value)) return;
        dutyDate = new Date(event.target.value + "T12:00:00"); renderDuty();
      });
      dutyBox.querySelectorAll("[data-duty-move]").forEach((btn) => btn.addEventListener("click", () => {
        const step = Number(btn.dataset.dutyMove);
        if (dutyMode === "month") { dutyDate.setDate(1); dutyDate.setMonth(dutyDate.getMonth() + step); }
        else dutyDate = addDays(dutyDate, step * (dutyMode === "week" ? 7 : 1));
        renderDuty();
      }));
      dutyBox.querySelector("#duty-today").addEventListener("click", () => { dutyDate = new Date(new Date().toLocaleString("en-US", { timeZone: "Europe/Moscow" })); renderDuty(); });
    };
    renderDuty();
    window.addEventListener("otp:schedule", renderDuty);
  }

  /* P1.3: индикатор синхронизации дашборда. Объявлен ДО первого вызова
     renderNowBoard(), иначе первый же рендер падал на TDZ (let __nowSyncOk)
     и плашки «Сейчас на смене» появлялись только со второго тика (60 с). */
  let __nowSyncOk = null;
  let nowLastSync = "";
  /* P2.2: активный фильтр списка сотрудников по статусу (null — все). */
  let nowFilter = null;
  /* План 24.11.2026: поиск по таблице команды на оперативной главной. */
  let nowSearch = "";
  const mskClock = () => new Date(Date.now() + 3 * 3600 * 1000);
  /* Сообщение, которое покажем после перезагрузки списка в «Админке». */
  let __staffMsg = "";
  /* Пароли, заданные в этом сеансе страницы: из базы их не показать (только хеш),
     но «Текст доступа» должен содержать именно заданный пароль. */
  const __sessionPass = new Map();
  function nowSyncSet(ok) {
    __nowSyncOk = ok;
    if (ok) nowLastSync = new Date().toLocaleTimeString("ru-RU", { timeZone: "Europe/Moscow", hour: "2-digit", minute: "2-digit" });
    const status = $("#op-board-status");
    if (status) status.innerHTML = nowSync();
  }
  function nowSync() {
    if (__nowSyncOk === null) return `<span class="now-chip s">… соединение</span>`;
    if (__nowSyncOk) return `<span class="now-chip s ok"><i class="ph-bold ph-check-circle" aria-hidden="true"></i> Обновлено ${nowLastSync} МСК</span>`;
    return `<span class="now-chip s warn"><i class="ph-bold ph-wifi-slash" aria-hidden="true"></i> Нет связи${nowLastSync ? " · данные на " + nowLastSync + " МСК" : ""}</span>`;
  }

  otp.reveal(document);
  hydrateHours();
  renderHoursJournal();
  renderNowBoard();
  setInterval(() => { if (!document.hidden) renderNowBoard(); }, 60000);

  /* P1.5: зеркало графика в БД. Дашборд — единственная страница, где гарантированно
     есть актуальный график И админ-сессия; раз в 10 минут копируем его в
     otp_schedule_cache, а cron при старте читает график сначала оттуда.
     Откат сайта к старой версии больше не закручивает уведомления. */
  (function mirrorSchedule() {
    const KEY = "otp_sched_mirror";
    // Версия сайта — из href тега <link main.css?v=N> (в HTML её печатает генератор).
    // Раньше здесь стояла переменная V, которой в main.js нет → ReferenceError
    // синхронно рвал весь скрипт для админа: не рендерились «Сейчас на смене»,
    // «Настройка» и «Админка». Теперь версия читается из DOM; если тега нет —
    // «runtime» (поле информационное, без него ничего не ломается).
    const mVer = /v=(\d+)/.exec((document.querySelector('link[href*="main.css"]') || {}).href || "");
    const VER = mVer ? "v" + mVer[1] : "runtime";
    const push = () => {
      if (!window.OTP_AUTH || !window.OTP_AUTH.token("admin")) return;
      const doc = { generated: VER, team: (D.schedule && D.schedule.people) || [], schedule: D.schedule || {} };
      let last = 0;
      try { last = +localStorage.getItem(KEY) || 0; } catch (e) {}
      if (Date.now() - last < 10 * 60 * 1000) return;
      try { localStorage.setItem(KEY, String(Date.now())); } catch (e) {}
      window.OTP_AUTH.scheduleSet(doc).then((r) => {
        if (r && r.ok) try { localStorage.setItem(KEY + "_ok", new Date().toISOString()); } catch (e) {}
      }).catch(() => {});
    };
    push();
    setInterval(push, 10 * 60 * 1000);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) push(); });
  })();

  /* P3: Realtime на дашборде — «Сейчас на смене» обновляется по факту события
     (с любого устройства), а не только раз в минуту. Если Realtime выключен
     в Supabase, подписка молча ничего не делает — опрос 60 с работает как раньше. */
  if (otp.realtime) {
    let rtT = 0;
    otp.realtime("otp_time_events", () => {
      clearTimeout(rtT);
      rtT = setTimeout(() => { if (!document.hidden) renderNowBoard(); }, 1200);
    });
  }

  /* ---------- «Сейчас на смене»: статусы по событиям «Стартовой» ---------- */
  window.addEventListener("otp:schedule", () => { renderNowBoard(); hydrateHours(); });
  async function renderNowBoard() {
    const box = $("#now-board");
    if (!box) return;
    const homeStatus = $("#op-board-status");
    if (!box.dataset.loaded) {
      if (homeStatus) homeStatus.innerHTML = nowSync();
      box.innerHTML = `${homeStatus ? "" : `<div class="now-head"><h3><i class="ph-bold ph-broadcast"></i> Сейчас на смене</h3>${nowSync()}</div>`}
        <div class="skl-grid">${Array.from({ length: 6 }).map(() => `<div class="skl-card"><div class="skl"></div><div class="skl"></div></div>`).join("")}</div>`;
    }
    const c = D.hrRules && D.hrRules.cloud;
    if (!c || !c.url) return;
    // данные доступны только после входа (прокси проверяет токен)
    if (!window.OTP_AUTH || !window.OTP_AUTH.token("admin")) return;
    const delegate = homeStatus ? window.OTP_STATUS_DELEGATE : null;
    delegate?.mount(box, (body) => window.OTP_AUTH.api("admin", "now_board_action", "POST", body), renderNowBoard);
    const dt = mskClock();
    const day = dt.toISOString().slice(0, 10);
    let rows = [];
    try {
      rows = await window.OTP_AUTH.api("admin", `otp_time_events?select=*&day=eq.${day}&order=at.asc`, "GET");
    } catch (e) { rows = null; }
    if (!Array.isArray(rows)) {
      nowSyncSet(false);
      if (!box.dataset.loaded) box.innerHTML = '<p class="op-empty">Не удалось загрузить статусы. Повторим при следующем обновлении.</p>';
      return;
    }

    const byEmp = new Map();
    for (const e of rows) {
      const k = e.empSlug || e.empName;
      if (!byEmp.has(k)) byEmp.set(k, []);
      byEmp.get(k).push(e);
    }
    /* Отпуска (из графика) и согласованные заявки (отгул, увольнительная) — чтобы
       вместо «не начинал» было видно, почему человека нет на смене. */
    const year = String(dt.getUTCFullYear());
    const vacAll = (D.schedule && D.schedule.vacations && D.schedule.vacations[year]) || {};
    const vacOf = (fio) => {
      const list = vacAll[fio] || [];
      return list.find((v) => day >= v.from && day <= v.to) || null;
    };
    let reqs = [];
    try {
      reqs = await window.OTP_AUTH.api("admin", `otp_requests?select=*&status=eq.approved&date=eq.${day}`, "GET");
      if (!Array.isArray(reqs)) reqs = [];
    } catch (e) { reqs = []; }
    const reqOf = (slug) => reqs.filter((r) => r.empSlug === slug || r.slug === slug);
    const nowMin = dt.getUTCHours() * 60 + dt.getUTCMinutes();
    const hhmmToMin = (s) => { const m = /^(\d{1,2}):(\d{2})/.exec(String(s || "")); return m ? +m[1] * 60 + +m[2] : null; };
    const escNow = (s) => String(s == null ? "" : s).replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" }[c]));
    const hms = (s) => [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60].map((x) => String(x).padStart(2, "0")).join(":");
    const hm = (ms) => { const d = new Date(ms + 3 * 3600 * 1000); return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`; };
    const SLOT = { tech1: ["тех.перерыв 1", "ph-coffee"], tech2: ["тех.перерыв 2", "ph-coffee"], lunch: ["обед", "ph-fork-knife"], absence: ["отсутствие", "ph-walking"] };
    const stateOf = (ev) => {
      let acc = 0, running = false, last = 0, started = 0, stopped = 0, active = null, note = "";
      for (const e of ev) {
        const t = Date.parse(e.at);
        if (e.type === "shift_start") { started = t; running = true; last = t; }
        else if (e.type === "shift_stop") { if (running) acc += t - last; running = false; stopped = t; }
        else if (e.type === "break_start" || e.type === "absence_start") {
          /* «Временное отсутствие: Без заявки…» — статус фиксируем, но рабочее
             время НЕ останавливаем. Сравнение по началу строки: после «Без заявки»
             часто идёт пояснение («— работа по ЦО»), строгое равенство не срабатывало. */
          const noStop = e.type === "absence_start" && ["Без заявки", "По заявке — ", "Собрание/созвон"].some((kind) => String(e.reason || "").trim().startsWith(kind));
          if (running) acc += t - last;
          if (noStop) { running = true; last = t; active = null; note = e.reason || ""; }
          else { running = false; active = e; note = ""; }
        }
        else if (e.type === "break_end" || e.type === "absence_end") { if (!running) { running = true; last = t; } active = null; note = ""; }
      }
      if (running) acc += Date.now() - last;
      const sec = Math.max(0, Math.round(acc / 1000));
      if (stopped) return { kind: "done", label: "смена завершена", icon: "ph-check-circle", since: stopped, started, sec };
      if (active) {
        const nm = SLOT[active.slot] || ["пауза", "ph-pause"];
        const since = Date.parse(active.at);
        const pauseSec = Math.max(0, (Date.now() - since) / 1000);
        return { kind: "pause", slot: active.slot, label: nm[0] + (active.reason ? ": " + active.reason : ""), icon: nm[1], since, started, sec, pauseSec };
      }
      if (started) return { kind: "work", label: "работает" + (note ? " · " + note : ""), icon: "ph-briefcase", since: last, started, sec };
      return { kind: "idle", label: "не начинал", icon: "ph-moon", since: null, sec };
    };
    let avatarBy = new Map();
    if (window.OTP_AUTH) {
      const sl = await window.OTP_AUTH.staffList();
      for (const s of (sl || [])) if (s.avatar) avatarBy.set(s.slug, s.avatar);
    }
    const fioOf = (id) => {
      const pl = (D.schedule && D.schedule.people) || [];
      const p = pl.find((x) => x.slug === id);
      return p ? p.fio : "";
    };
    const shiftPct = (e) => {
      const iso = day.slice(0, 7);
      const m = D.schedule && D.schedule.months && D.schedule.months[iso];
      if (!m || !m.shifts) return 0;
      const sh = m.shifts[fioOf(e.id)] && m.shifts[fioOf(e.id)][String(dt.getUTCDate())];
      if (!sh) return 0;
      const mm = /^(\d{1,2}):(\d{2})\s*[–-]\s*(\d{1,2}):(\d{2})/.exec(String(sh.time || ""));
      if (!mm) return 0;
      const s = Date.parse(day + "T" + mm[1].padStart(2, "0") + ":" + mm[2] + ":00+03:00");
      const en = Date.parse(day + "T" + mm[3].padStart(2, "0") + ":" + mm[4] + ":00+03:00");
      if (!(en > s)) return 0;
      return Math.max(0, Math.min(100, Math.round(((Date.now() - s) / (en - s)) * 100)));
    };
    const order = { work: 0, pause: 1, done: 2, leave: 3, dayoff: 4, vacation: 5, idle: 6 };
    /* Почему человека нет на смене: отпуск по графику, отгул или увольнительная по заявке. */
    const absenceStatus = (emp) => {
      const v = vacOf(emp.fullName);
      if (v) return { kind: "vacation", label: `в отпуске до ${String(v.to).split("-").reverse().join(".")}`, icon: "ph-airplane", since: null, sec: 0 };
      const rs = reqOf(emp.slug);
      const dayoff = rs.find((r) => r.type === "dayoff");
      if (dayoff) return { kind: "dayoff", label: "выходной · отгул за выходную смену", icon: "ph-calendar-minus", since: null, sec: 0 };
      const leave = rs.find((r) => r.type === "leave");
      if (leave) {
        const a = hhmmToMin(leave.from), b = hhmmToMin(leave.to);
        if (a != null && b != null && nowMin >= a && nowMin < b) {
          return { kind: "leave", label: `увольнительная ${leave.from}–${leave.to}`, icon: "ph-door-open", since: null, sec: 0 };
        }
        if (a != null && nowMin < a) {
          return { kind: "leave", label: `увольнительная с ${leave.from} до ${leave.to}`, icon: "ph-door-open", since: null, sec: 0 };
        }
      }
      return null;
    };
    // Руководитель ОТП не участвует в оперативном контроле смен.
    const list = D.employees.filter((e) => e.status !== "left"
      && e.id !== "cb3d9562760a" && e.slug !== "cb3d9562760a"
      && e.fullName !== "Яковлев Евгений Евгеньевич")
      .map((e) => {
        const events = byEmp.get(e.slug) || [];
        const st = events.length ? stateOf(events) : { kind: "idle", label: "не начинал", icon: "ph-moon", since: null, sec: 0 };
        if (st.kind === "idle") { const a = absenceStatus(e); if (a) return { emp: e, st: a }; }
        const statusEvent = events.findLast((event) => st.kind === "done" ? event.type === "shift_stop"
          : st.kind === "pause" ? ["break_start", "absence_start"].includes(event.type)
            : ["shift_start", "break_end", "absence_start", "absence_end"].includes(event.type));
        const lastAppHost = events.findLast(({ source }) => source?.kind === "app" && source.host)?.source.host;
        return { emp: e, st, source: statusEvent?.source, lastAppHost };
      })
      .sort((a, b) => order[a.st.kind] - order[b.st.kind] || String(a.emp.fullName).localeCompare(String(b.emp.fullName), "ru"));
    // кто сейчас отсутствует (последнее событие — начало отсутствия)
    const absNow = list.filter(({ emp }) => {
      const keys = [emp.id, emp.slug, emp.fullName].filter(Boolean);
      return rows.findLast((event) => keys.includes(event.empSlug || event.empName))?.type === "absence_start";
    }).map(({ emp }) => emp.fullName);
    // действующие увольнительные (approved leave, внутри интервала)
    let leaveNow = [];
    try {
      const rows2 = await window.OTP_AUTH.api("admin", `otp_requests?select=*&type=eq.leave&status=eq.approved&date=eq.${day}`, "GET");
      if (Array.isArray(rows2)) {
        const base = Date.parse(day + "T00:00:00+03:00");
        const minsOf = (s) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || "")); return m ? +m[1] * 60 + +m[2] : null; };
        leaveNow = (Array.isArray(rows2) ? rows2 : []).map((l) => {
          const a = minsOf(l.from), b = minsOf(l.to);
          if (a == null || b == null) return null;
          return { id: l.id, fio: l.empName, fromTxt: l.from, toTxt: l.to, start: base + a * 60000, end: base + b * 60000 };
        }).filter((x) => x && Date.now() >= x.start && Date.now() < x.end);
      }
    } catch (e) {}
    /* P2.2: кто должен был начать смену, но «Начало» не нажал (порог 5 минут,
       как у cron). График уже в памяти страницы — отдельный запрос не нужен. */
    const monSched = (D.schedule && D.schedule.months && D.schedule.months[day.slice(0, 7)]) || null;
    const dayNum = String(+day.slice(8, 10));
    const WORK_KINDS = new Set(["shift", "weekend", "duty", "extra"]);
    const shiftOf = (emp) => {
      const sh = monSched && monSched.shifts ? (monSched.shifts[fioOf(emp.id)] || monSched.shifts[emp.fullName]) : null;
      const s = sh && sh[dayNum];
      if (!s || !WORK_KINDS.has(String(s.kind))) return null;
      const m = /^(\d{1,2}):(\d{2})/.exec(String(s.time || ""));
      if (!m) return null;
      return { start: +m[1] * 60 + +m[2], startsAt: m[1].padStart(2, "0") + ":" + m[2], time: String(s.time).trim() };
    };
    const late = list
      .filter((x) => x.st.kind === "idle" && (() => { const s = shiftOf(x.emp); return !!s && nowMin > s.start + 5; })())
      .map((x) => ({ emp: x.emp, s: shiftOf(x.emp) }));
    /* Таблица команды (план 24.11.2026): ФИО ведёт в профиль, «Стартовая» — в учёт.
       Фильтр по статусу + поиск. Данные те же, что раньше рисовались карточками. */
    const filterList = (l) => l.filter((x) => {
      const byF = !nowFilter || (nowFilter === "v"
        ? ["vacation", "dayoff", "leave"].includes(x.st.kind)
        : x.st.kind === nowFilter);
      const byS = !nowSearch || String(x.emp.fullName).toLowerCase().includes(nowSearch);
      return byF && byS;
    });
    const opLink = (x, sec) => SITE_ROOT + "team/" + (x.emp.slug || x.emp.id) + "/" + (sec || "");
    const lineDate = new Date(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate());
    const linesByEmployee = new Map(homeStatus ? list.map(({ emp }) => [
      emp.id, linesOf(emp.fullName, lineDate).filter((line) => line.current).map((line) => line.id).join(", "),
    ]) : []);
    const sourceLabel = (source) => {
      if (!source || source.kind === "unknown") return "Источник не определён";
      if (source.kind === "app") return ["Приложение", source.host, source.os].filter(Boolean).join(" · ");
      if (source.kind === "manager") return ["За сотрудника", source.actor_name].filter(Boolean).join(" · ");
      return ["Сайт", source.browser, source.os, source.device].filter(Boolean).join(" · ");
    };
    const shiftStartHtml = ({ emp, st }) => {
      const planned = shiftOf(emp)?.startsAt;
      return `<span class="op-shift-start" title="Фактическое начало смены и время по графику">${st.started ? hm(st.started) : "—"}
        ${planned ? `<small>План ${escNow(planned)}</small>` : ""}</span>`;
    };
    const rowsHtml = (l) => filterList(l).map((x) => `<div class="op-tr k-${x.st.kind}" data-ns="${escNow(x.emp.id)}" role="row">
      <a class="op-name" href="${opLink(x)}" title="Открыть профиль">${escNow(x.emp.fullName)} <i class="ph-bold ph-arrow-up-right" aria-hidden="true"></i></a>
      ${homeStatus ? `<span class="op-line">${escNow(linesByEmployee.get(x.emp.id) || "—")}</span>` : ""}
      <span class="op-st"><span><i class="ph-bold ${x.st.icon}" aria-hidden="true"></i> ${escNow(x.st.label)}</span>
        ${homeStatus && ["work", "pause", "done"].includes(x.st.kind) ? `<small class="op-source">${escNow(sourceLabel(x.source))}</small>` : ""}
        ${homeStatus && x.source?.kind === "web" && x.lastAppHost ? `<small class="op-source">ПК приложения сегодня: ${escNow(x.lastAppHost)}</small>` : ""}</span>
      ${homeStatus ? shiftStartHtml(x) : ""}
      <span class="op-since">${x.st.since ? hm(x.st.since) : "—"}</span>
      <span class="op-time${x.st.kind === "idle" ? " is-idle" : ""}">${x.st.kind === "idle" ? "—" : hms(x.st.sec)}</span>
      <span class="op-row-actions"><a class="op-go" href="${opLink(x, "start/")}" title="«Стартовая»: смена, перерывы, отсутствие">Стартовая</a>
        ${delegate ? delegate.button(x.emp.id, x.emp.fullName) : ""}</span>
    </div>`).join("") || '<p class="muted op-empty">Никого не найдено — измени фильтр или поиск.</p>';
    const tableHtml = (l) => `<div class="op-table" role="table" aria-label="Сотрудники">
      <div class="op-tr op-th" role="row"><span>ФИО</span>${homeStatus ? '<span class="op-line">Линия</span>' : ""}<span class="op-th-state">Статус</span>${homeStatus ? '<span>Начало смены</span>' : ""}<span class="op-th-since">${homeStatus ? "Статус с" : "С"}</span><span>Таймер</span><span class="op-th-go">Учёт</span></div>
      ${rowsHtml(l)}
    </div>`;
    const repaintTable = () => {
      const tbl = box.querySelector(".op-table");
      if (tbl) tbl.outerHTML = tableHtml(window.__nowList || []);
    };
    const cnt = (k) => list.filter((x) => x.st.kind === k).length;
    document.querySelectorAll("[data-op-count]").forEach((item) => {
      item.textContent = cnt(item.dataset.opCount);
    });
    nowSyncSet(true);
    if (!list.length) {
      box.dataset.loaded = "1";
      box.innerHTML = `<p class="muted">Сегодня событий пока нет — никто не нажимал кнопки.</p>`;
      renderHomeSide({ late, absNow, leaveNow, list });
      return;
    }
    box.dataset.loaded = "1";
    window.__nowList = list;
    box.innerHTML = `
      <div class="op-tools">
        <input class="op-search" id="op-search" type="search" placeholder="Поиск сотрудника" value="${escNow(nowSearch)}" aria-label="Поиск сотрудника">
        <span class="op-filters">
          <button class="op-chip${!nowFilter ? " is-on" : ""}" data-f="">Все <b>${list.length}</b></button>
          <button class="op-chip${nowFilter === "work" ? " is-on" : ""}" data-f="work">Работают <b>${cnt("work")}</b></button>
          <button class="op-chip${nowFilter === "pause" ? " is-on" : ""}" data-f="pause">На паузе <b>${cnt("pause")}</b></button>
          <button class="op-chip${nowFilter === "idle" ? " is-on" : ""}" data-f="idle">Не начали <b>${cnt("idle")}</b></button>
        </span>
        ${homeStatus ? "" : nowSync()}
      </div>
      ${tableHtml(list)}`;
    renderHomeSide({ late, absNow, leaveNow, list });
    window.__nowState = list.map((x) => ({ slug: x.emp.id, sec: x.st.sec, running: x.st.kind === "work", base: Date.now() }));
    if (!box.dataset.tick) {
      box.dataset.tick = "1";
      setInterval(() => {
        if (document.hidden) return;
        for (const s of (window.__nowState || [])) {
          if (!s.running) continue;
          const el = box.querySelector(`[data-ns="${s.slug}"] .op-time`);
          if (el) el.textContent = hms(Math.max(0, Math.round(s.sec + (Date.now() - s.base) / 1000)));
        }
      }, 1000);
    }
    box.querySelectorAll(".op-filters .op-chip").forEach((c) => c.addEventListener("click", () => {
      const f = c.getAttribute("data-f") || null;
      nowFilter = nowFilter === f ? null : f;
      box.querySelectorAll(".op-filters .op-chip").forEach((x) => x.classList.toggle("is-on", (x.getAttribute("data-f") || null) === nowFilter));
      repaintTable();
    }));
    const opSearch = box.querySelector("#op-search");
    if (opSearch) {
      let t = 0;
      opSearch.addEventListener("input", () => {
        nowSearch = String(opSearch.value || "").trim().toLowerCase();
        clearTimeout(t);
        t = setTimeout(repaintTable, 250);
      });
    }
    box.querySelectorAll("[data-leave]").forEach((b) => b.addEventListener("click", async () => {
      const id = b.getAttribute("data-leave");
      if (!id) return;
      const d = new Date(Date.now() + 3 * 3600 * 1000);
      const hhmm = `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
      b.disabled = true;
      try {
        // v4: заявка — только через прокси `api` с админ-токеном (anon-запись закрыта)
        await window.OTP_AUTH.api("admin", `otp_requests?id=eq.${id}`, "PATCH", { to: hhmm });
      } catch (e) {}
      renderNowBoard();
    }));
    box.querySelectorAll("[data-abs]").forEach((b) => b.addEventListener("click", async () => {
      const slug = b.getAttribute("data-abs");
      const emp = b.getAttribute("data-emp");
      if (!slug) return;
      const d = new Date(Date.now() + 3 * 3600 * 1000);
      const hhmm = `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
      b.disabled = true;
      try {
        // v4: событие — только через прокси `api` (anon-insert закрыт RLS)
        await window.OTP_AUTH.api("admin", "otp_time_events", "POST", [{
          id: "mgr-" + Date.now() + "-" + String(slug).slice(0, 8),
          empSlug: slug, empName: emp, day, type: "absence_end", slot: "absence",
          at: new Date().toISOString(), reason: "закрыто руководителем",
        }]);
      } catch (e) {}
      renderNowBoard();
    }));
  }

  /* ---------- Правая колонка оперативной главной (план 24.11.2026) ---------- */
  async function renderHomeSide(att) {
    const box = $("#home-side");
    if (!box) return;
    if (!window.OTP_AUTH || !window.OTP_AUTH.token("admin")) { box.innerHTML = ""; return; }
    const day = mskClock().toISOString().slice(0, 10);
    const monthStart = day.slice(0, 8) + "01";
    let pending = [], monthReqs = [];
    try {
      pending = await window.OTP_AUTH.api("admin", "otp_requests?select=*&status=eq.pending&order=date.asc", "GET");
      monthReqs = await window.OTP_AUTH.api("admin", `otp_requests?select=*&date=gte.${monthStart}&date=lte.${day}&status=eq.approved&order=date.desc`, "GET");
    } catch (e) {}
    if (!Array.isArray(pending)) pending = [];
    if (!Array.isArray(monthReqs)) monthReqs = [];
    const esc = (s) => String(s == null ? "" : s).replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" }[c]));
    const TYPE = { leave: "Увольнительная", dayoff: "Отгул", overtime: "Переработка", adjust: "Корректировка" };
    const hhmm = (s) => String(s || "").slice(0, 5);
    const hrs = (r) => (r.hours != null ? +r.hours || 0 : 0);
    const short = (fio) => { const p = String(fio || "").split(" "); return p[0] + (p[1] ? " " + p[1].slice(0, 1) + "." : ""); };
    const notes = (rows) => rows.map((r) => `<a class="op-note" href="#hr-sec">
        <span class="op-note-t">${esc(TYPE[r.type] || r.type)} · ${esc(r.empName)}</span>
        <span class="op-note-d">${esc(r.date)}${r.from ? " · " + esc(hhmm(r.from)) + "–" + esc(hhmm(r.to)) : ""}${(r.type === "overtime" || r.type === "adjust") ? " · " + esc(hrs(r)) + " ч" : ""}</span></a>`).join("")
      || '<p class="muted op-empty">Пока нет.</p>';
    const attn = [];
    if (att && att.late && att.late.length) attn.push({ icon: "ph-alarm", cls: "late", text: `Не вышли к смене: ${att.late.map((l) => short(l.emp.fullName)).join(", ")}` });
    if (att && att.absNow && att.absNow.length) attn.push({ icon: "ph-walking", cls: "abs", text: `Отсутствуют: ${att.absNow.map(short).join(", ")}` });
    const longPause = ((att && att.list) || []).filter((x) => x.st.kind === "pause" && x.st.slot !== "lunch" && x.st.pauseSec > 15 * 60);
    if (longPause.length) attn.push({ icon: "ph-pause", cls: "pause", text: `Пауза больше 15 минут: ${longPause.map((x) => short(x.emp.fullName)).join(", ")}` });
    const longLunch = ((att && att.list) || []).filter((x) => x.st.kind === "pause" && x.st.slot === "lunch" && x.st.pauseSec > 60 * 60);
    if (longLunch.length) attn.push({ icon: "ph-fork-knife", cls: "pause", text: `Обед дольше 60 минут: ${longLunch.map((x) => short(x.emp.fullName)).join(", ")}` });
    const leaveRows = monthReqs.filter((r) => r.type === "leave" || r.type === "dayoff");
    const overRows = monthReqs.filter((r) => r.type === "overtime" || r.type === "adjust");
    const overTotal = overRows.reduce((s, r) => s + hrs(r), 0);
    box.innerHTML = `
      <section class="op-block op-attention">
        <h3>Требуют внимания</h3>
        ${attn.length ? attn.map((a) => `<div class="op-alert k-${a.cls}"><i class="ph-bold ${a.icon}" aria-hidden="true"></i><span>${esc(a.text)}</span></div>`).join("") : '<p class="muted op-empty">Отклонений нет.</p>'}
        <div class="op-sub">Заявки к решению${pending.length ? ` <b>${pending.length}</b>` : ""}</div>
        ${pending.length ? notes(pending.slice(0, 4)) : '<p class="muted op-empty">Заявок к решению нет.</p>'}
        ${pending.length > 4 ? '<a class="op-more" href="#hr-sec">Все заявки →</a>' : ""}
      </section>
      <section class="op-block op-month">
        <h3>В этом месяце</h3>
        <div class="op-sub">Увольнительные и отгулы <b>${leaveRows.length}</b></div>
        ${leaveRows.length ? notes(leaveRows.slice(0, 3)) : '<p class="muted op-empty">Пока нет.</p>'}
        <div class="op-sub">Переработки · ${overTotal} ч</div>
        ${overRows.length ? notes(overRows.slice(0, 3)) : '<p class="muted op-empty">Пока нет.</p>'}
        <a class="op-more" href="${DASH_BASE}hours/">Полный журнал часов →</a>
      </section>`;
  }

  /* Шапка оперативной главной + формы занесения (план 24.11.2026, этап 2). */
  (function initHomeChrome() {
    const dateEl = $("#op-date");
    if (dateEl) {
      const d = new Date();
      dateEl.textContent = d.toLocaleDateString("ru-RU", { timeZone: "Europe/Moscow", day: "numeric", month: "long", weekday: "long" });
    }

    const modal = $("#op-modal"), form = $("#op-form"), titleEl = $("#op-modal-title"), errEl = $("#op-form-err");
    if (!modal || !form) return;
    const LABEL = { leave: "Увольнительная", dayoff: "Отгул", overtime: "Начисление переработки" };
    const ICON = { leave: "ph-door-open", dayoff: "ph-calendar-minus", overtime: "ph-plus-circle" };
    const FIELDS = {
      leave: [["date", "Дата", "date", true], ["from", "Время с", "time", true], ["to", "Время до", "time", true], ["reason", "Причина", "textarea", true]],
      dayoff: [["date", "Дата отгула", "date", true], ["date2", "Дата выходной смены", "date", true], ["reason", "Комментарий", "textarea", false]],
      overtime: [["date", "Дата работы", "date", true], ["hours", "Часы", "number", true], ["reason", "Какие задачи выполнялись", "textarea", true]],
    };
    const todayIso = () => mskClock().toISOString().slice(0, 10);
    const parseHM = (s) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || "")); return m ? +m[1] * 60 + +m[2] : null; };
    const hm = (min) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
    let curType = null;
    let busy = false;
    let opener = null;

    const empOptions = () => (D.employees || []).filter((e) => e.status !== "left")
      .map((e) => `<option value="${escAttr(e.slug || e.id)}">${escAttr(e.fullName)}</option>`).join("");
    const escAttr = (s) => String(s == null ? "" : s).replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" }[c]));

    /* Собирает заявку из формы: {rec} или {err}. Часы — из времени или поля. */
    function buildRec() {
      const fd = Object.fromEntries(new FormData(form).entries());
      const emp = (D.employees || []).find((e) => (e.slug || e.id) === fd.emp);
      if (!emp) return { err: "Выбери сотрудника." };
      let hours = null;
      if (curType === "dayoff") hours = 8;
      else if (curType === "overtime") hours = Number(String(fd.hours || "").replace(",", "."));
      else {
        const a = parseHM(fd.from), b = parseHM(fd.to);
        hours = (a != null && b != null && b > a) ? Math.round((b - a) / 6) / 10 : null;
        if (hours == null) return { err: "Проверь время: конец должен быть позже начала." };
      }
      if (!fd.date) return { err: "Укажи дату." };
      const max = (D.hrRules && D.hrRules.leaveMaxHours) || 4;
      if (curType === "leave" && hours > max) return { err: `Увольнительная больше ${max} ч в день невозможна.` };
      if (curType === "overtime" && !(hours > 0 && hours <= 24)) return { err: "Часы должны быть от 0,5 до 24." };
      if (curType === "dayoff" && !fd.date2) return { err: "Укажи дату выходной смены." };
      const nowIso = new Date().toISOString();
      const rec = {
        id: "req-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
        empSlug: emp.slug || emp.id, empName: emp.fullName, type: curType,
        date: fd.date, date2: fd.date2 || "", from: fd.from || "", to: fd.to || "",
        hours, reason: String(fd.reason || "").trim(), status: "approved",
        created: nowIso, decided: nowIso, decidedBy: window.OTP_ACTOR || "Руководитель",
      };
      if (curType === "leave" && fd.noDeduct) rec.noDeduct = true;
      return { rec };
    }

    /* Расчёт по действующим правилам (otp.reqDelta): что произойдёт с часами. */
    function deltaText(rec) {
      if (!window.otp || !otp.reqDelta) return "";
      const d = otp.reqDelta(rec);
      if (rec.type === "dayoff") return "отгул часы не двигает";
      if (rec.type === "leave") return rec.noDeduct ? "часы не спишутся (решение руководителя)" : (d < 0 ? `спишется ${Math.abs(d)} ч` : "часы не спишутся");
      return d > 0 ? `начислится ${d} ч` : "часы не изменятся";
    }

    function preview() {
      const box = $("#op-preview");
      if (!box) return;
      const r = buildRec();
      if (r.err) { box.textContent = r.err; box.className = "op-preview is-err"; return; }
      box.textContent = `Итог: ${deltaText(r.rec)}`;
      box.className = "op-preview";
    }

    /* Пересечения: та же дата у того же сотрудника (для увольнительной — по времени). */
    async function conflict(rec) {
      try {
        const rows = await window.OTP_AUTH.api("admin", `otp_requests?select=*&empSlug=eq.${encodeURIComponent(rec.empSlug)}&type=eq.${rec.type}&date=eq.${rec.date}`, "GET");
        const list = (Array.isArray(rows) ? rows : []).filter((r) => r.status !== "rejected" && r.status !== "cancelled");
        for (const r of list) {
          if (rec.type === "leave") {
            const a1 = parseHM(rec.from), b1 = parseHM(rec.to), a2 = parseHM(r.from), b2 = parseHM(r.to);
            if (a1 != null && b1 != null && a2 != null && b2 != null && a1 < b2 && a2 < b1) {
              return `Пересечение с увольнительной ${hm(a2)}–${hm(b2)} в этот день.`;
            }
            if (r.noDeduct === true && !rec.noDeduct) return "На эту дату уже есть увольнительная без списания.";
          } else if (rec.type === "dayoff") {
            if (String(r.date2 || "") === String(rec.date2 || "")) return "Отгул за эту выходную смену уже зарегистрирован.";
            if (String(r.date || "") === String(rec.date || "")) return "На эту дату отгул уже есть.";
          } else {
            return "Переработка на эту дату уже зарегистрирована.";
          }
        }
      } catch (e) { /* нет связи — не блокируем, сервер всё равно проверит */ }
      return "";
    }

    function open(type, trigger) {
      opener = trigger;
      curType = type;
      titleEl.innerHTML = `<i class="ph-bold ${ICON[type]}" aria-hidden="true"></i> ${LABEL[type]}`;
      errEl.textContent = "";
      const fields = FIELDS[type].map(([name, label, kind, req]) => {
        if (kind === "textarea") return `<label class="op-f"><span>${label}</span><textarea name="${name}" rows="2" ${req ? "required" : ""}></textarea></label>`;
        if (kind === "number") return `<label class="op-f"><span>${label}</span><input type="number" name="${name}" step="0.5" min="0.5" max="24" ${req ? "required" : ""}></label>`;
        return `<label class="op-f"><span>${label}</span><input type="${kind}" name="${name}" value="${kind === "date" ? todayIso() : ""}" ${req ? "required" : ""}></label>`;
      }).join("");
      form.innerHTML = `<label class="op-f"><span>Сотрудник</span><select name="emp">${empOptions()}</select></label>
        ${fields}
        ${type === "leave" ? `<label class="op-check"><input type="checkbox" name="noDeduct"> <span>Не списывать часы</span></label>
          <div class="op-note">Увольнительная — не больше ${(D.hrRules && D.hrRules.leaveMaxHours) || 4} ч в день.</div>` : ""}
        <div class="op-preview" id="op-preview"></div>
        <div class="op-form-foot">
          <button class="btn btn-primary" type="submit"><i class="ph-bold ph-check" aria-hidden="true"></i> Зарегистрировать</button>
          <button class="btn btn-ghost" type="button" id="op-cancel">Отмена</button>
        </div>`;
      modal.hidden = false;
      $("#op-cancel").addEventListener("click", close);
      form.querySelectorAll("input,select,textarea").forEach((el) => el.addEventListener("input", preview));
      preview();
      const first = form.querySelector("select");
      if (first) first.focus();
    }
    function close() {
      modal.hidden = true;
      curType = null;
      opener?.focus();
      opener = null;
    }

    /* --- синхронизация графика с Confluence (кнопка на главной) ---
       Кнопка только пишет запрос в otp_sync_flags; сам график забирает локальный
       агент из Confluence (интранет): scripts/sync_schedule.py --if-requested. */
    const cloudCfg = () => (D.hrRules && D.hrRules.cloud) || null;
    const syncStateText = (flag) => otp.scheduleSyncText(D.schedule?.generated, flag);
    async function renderSyncState() {
      const el = $("#op-sync-state");
      if (!el) return;
      el.textContent = syncStateText(null);
      if (!window.OTP_AUTH || !window.OTP_AUTH.token("admin")) return;
      try {
        const rows = await window.OTP_AUTH.api("admin", "otp_sync_flags?select=*&id=eq.schedule", "GET");
        el.textContent = syncStateText(Array.isArray(rows) ? rows[0] : null);
      } catch (e) {}
    }
    function requestSync() {
      const el = $("#op-sync-state");
      if (!el) return;
      if (!window.OTP_AUTH || !window.OTP_AUTH.token("admin")) { el.textContent = "Синхронизация недоступна: нужен вход."; return; }
      el.textContent = "Отправляю запрос…";
      window.OTP_AUTH.api("admin", "otp_sync_flags?id=eq.schedule", "PATCH", {
        requested_at: new Date().toISOString(),
        requested_by: window.OTP_ACTOR || "Руководитель",
      }).then(() => {
        el.textContent = "Запрос на обновление отправлен. Ожидаем ответа агента.";
        setTimeout(renderSyncState, 90000);
      }).catch(() => { el.textContent = "Не удалось запросить синхронизацию — проверь связь."; });
    }
    renderSyncState();

    document.querySelectorAll(".op-actions [data-op]").forEach((b) => b.addEventListener("click", () => {
      const op = b.getAttribute("data-op");
      if (op === "sync") { requestSync(); return; }
      open(op, b);
    }));
    const x = $("#op-modal-x");
    if (x) x.addEventListener("click", close);
    modal.addEventListener("click", (e) => { if (e.target === modal) close(); });
    modal.addEventListener("keydown", (e) => {
      if (e.key === "Escape") close();
      if (e.key !== "Tab") return;
      const controls = [...modal.querySelectorAll("button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])")];
      const edge = e.shiftKey ? controls[0] : controls.at(-1);
      if (document.activeElement !== edge) return;
      e.preventDefault();
      (e.shiftKey ? controls.at(-1) : controls[0]).focus();
    });

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (busy) return;                       // двойное нажатие = одна операция
      const r = buildRec();
      if (r.err) { errEl.textContent = r.err; return; }
      busy = true;
      errEl.textContent = "Проверяю пересечения…";
      const bad = await conflict(r.rec);
      if (bad) { errEl.textContent = bad; busy = false; return; }
      errEl.textContent = "Сохраняю…";
      try {
        if (window.OTP_CLOUD) await window.OTP_CLOUD.upsert(r.rec);
        close();
        renderNowBoard();                    // обновить таблицу и правую колонку
        if (window.otpRefreshHours) window.otpRefreshHours();
      } catch (err) {
        errEl.textContent = "Не удалось сохранить — проверь связь и попробуй ещё раз.";
      }
      busy = false;
    });
  })();

  /* ---------- графики (страница «Динамика») ---------- */
  if (!window.Chart) return;

  if ($("#chart-team-avg")) {
    const KPI_EMPLOYEES = D.employees.filter((e) => e.current != null);
    const teamAvgSeries = D.months.map((_, i) => {
      const vals = KPI_EMPLOYEES.map((e) => otp.avgOf(e.history[i])).filter((v) => v > 0);
      return +(vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2);
    });
    new Chart($("#chart-team-avg"), {
      type: "line",
      data: { labels: D.months, datasets: [{
        label: "Средний KPI", data: teamAvgSeries,
        borderColor: "#22d3ee", borderWidth: 2.5, tension: 0.4,
        pointRadius: 3, pointHoverRadius: 6,
        pointBackgroundColor: "#22d3ee", pointBorderColor: "#0d1219", pointBorderWidth: 2,
        fill: true, backgroundColor: (c) => otp.lineGradient(c.chart, "#22d3ee"),
      }] },
      options: {
        responsive: true, maintainAspectRatio: false, interaction: { mode: "index", intersect: false },
        scales: {
          y: { min: 0, max: 10, grid: { color: "rgba(255,255,255,.05)" }, ticks: { stepSize: 2 } },
          x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 7 } },
        },
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => `Средний KPI: ${c.parsed.y}` } } },
      },
    });
  }

  if ($("#chart-bonus")) {
    const bonusSeries = D.months.map((_, i) =>
      D.employees.reduce((s, e) => s + (e.history[i].bonus || 0), 0));
    new Chart($("#chart-bonus"), {
      type: "bar",
      data: { labels: D.months, datasets: [{ label: "Бонусы", data: bonusSeries,
        backgroundColor: "#0e7490", hoverBackgroundColor: "#22d3ee", borderRadius: 6, maxBarThickness: 26 }] },
      options: {
        responsive: true, maintainAspectRatio: false,
        scales: {
          y: { grid: { color: "rgba(255,255,255,.05)" }, ticks: { callback: (v) => otp.fmt(v) + " ₽" } },
          x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 7 } },
        },
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => otp.rub(c.parsed.y) } } },
      },
    });
  }

  const sel = $("#radar-select");
  if (sel && $("#chart-radar")) {
    const teamProfile = {};
    const ratedEmployees = ACTIVE.filter((e) => e.current != null);
    MKEYS.forEach((k) => {
      teamProfile[k] = +(ratedEmployees.reduce((s, e) => s + e.current[k], 0) / ratedEmployees.length).toFixed(1);
    });
    sel.innerHTML = `<option value="__team__">Среднее по команде</option>` +
      D.employees.filter((e) => e.current != null)
        .map((e) => `<option value="${e.id}">${e.shortName} ${e.fullName.split(" ")[0]}</option>`).join("");
    let radarChart = null;
    const drawRadar = () => {
      const v = sel.value;
      const src = v === "__team__" ? teamProfile : (otp.byId(v)?.current || teamProfile);
      const label = v === "__team__" ? "Среднее по команде" : otp.byId(v).fullName;
      const data = MKEYS.map((k) => src[k]);
      if (radarChart) radarChart.destroy();
      radarChart = new Chart($("#chart-radar"), {
        type: "radar",
        data: { labels: MKEYS.map((k) => D.metrics[k].label), datasets: [{
          label, data, borderColor: "#22d3ee", backgroundColor: "rgba(34,211,238,.16)",
          borderWidth: 2, pointRadius: 4, pointHoverRadius: 7, pointBackgroundColor: "#22d3ee" }] },
        options: {
          responsive: true, maintainAspectRatio: false,
          scales: { r: { min: 0, max: 10, ticks: { stepSize: 2, display: false, backdropColor: "transparent" },
            grid: { color: "rgba(255,255,255,.08)" }, angleLines: { color: "rgba(255,255,255,.08)" },
            pointLabels: { color: "#8b96a8", font: { size: 12 } } } },
          plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => `${c.label}: ${c.parsed.r}` } } },
        },
      });
    };
    sel.addEventListener("change", drawRadar);
    drawRadar();
  }


  /* ---------- Настройки (страница /settings/) ---------- */
  function renderSettings() {
    const box = $("#settings-panel");
    const T = window.OTP_THEME;
    if (!box || !T) return;
    const st = T.get();
    const cur = T.themeOf(st.theme);
    box.innerHTML = `<div class="set-wrap">
      <section class="set-block">
        <div class="set-h"><i class="ph-bold ph-palette"></i><h3>Тема оформления</h3></div>
        <p class="set-sub">Тема меняет фон, элементы, иконки, эмблему и включает свою анимацию. Настройка личная — у сотрудников свои темы.</p>
        <div class="set-grid set-grid-themes" id="set-themes">
          ${T.themes.map((x) => `<button class="set-opt set-theme-card${st.theme === x.id ? " is-on" : ""}${["classic","light","dark","cyberpunk"].includes(x.id) ? "" : " set-hide"}" data-theme-id="${x.id}">
            <span class="set-thumb th-${x.id}">${(x.figures && x.figures[0]) ? `<img src="${T.img(x.figures[0])}" alt="${x.label}">` : `<span class="set-thumb-fx"></span>`}</span>
            <b>${x.label}</b><i>${x.hint}</i>
            <i class="ph-bold ph-check-circle set-tick"></i></button>`).join("")}
        </div>
        <button class="set-more" id="set-more">Показать все темы</button>
      </section>
      <section class="set-block">
        <div class="set-h"><i class="ph-bold ph-sparkle"></i><h3>Анимация</h3></div>
        <p class="set-sub">У каждой темы своя постоянная анимация на фоне — она не перекрывает текст.</p>
        <label class="set-row"><input type="checkbox" id="set-anim-on"${st.animOn ? " checked" : ""}>
          <span>Включить анимацию фона${cur && cur.anim ? " — " + cur.label : ""}</span></label>
        <div class="set-foot"><button class="set-btn ghost" id="set-reset"><i class="ph-bold ph-arrow-counter-clockwise"></i> Сбросить к классической</button></div>
      </section>
    </div>`;
    const more = document.getElementById("set-more");
    if (more) more.addEventListener("click", () => {
      const grid = document.getElementById("set-themes");
      if (!grid) return;
      const open = grid.classList.toggle("set-open");
      more.textContent = open ? "Свернуть темы" : "Показать все темы";
    });
    document.querySelectorAll("#set-themes .set-opt").forEach((b) =>
      b.addEventListener("click", () => {
        T.setTheme(b.dataset.themeId);
        document.querySelectorAll("#set-themes .set-opt").forEach((x) => x.classList.remove("is-on"));
        b.classList.add("is-on");
        const th = T.themeOf(b.dataset.themeId);
        const lbl = document.querySelector("#set-anim-on + span");
        if (lbl) lbl.textContent = "Включить анимацию фона" + (th.anim ? " — " + th.label : "");
        const chk = $("#set-anim-on"); if (chk) chk.checked = T.get().animOn;
      }));
    const chk = $("#set-anim-on");
    if (chk) chk.addEventListener("change", () => T.setAnim(chk.checked));
    const reset = $("#set-reset");
    if (reset) reset.addEventListener("click", () => {
      T.apply({ theme: "classic", animOn: true });
      document.querySelectorAll("#set-themes .set-opt").forEach((x) => x.classList.remove("is-on"));
      const c = document.querySelector('#set-themes .set-opt[data-theme-id="classic"]');
      if (c) c.classList.add("is-on");
      if (chk) chk.checked = true;
    });
  }

  renderSettings();
  initStaffPage();
  initSchedulePage();

  /* ---------- админка: сотрудники, логины, пароли ---------- */
  /* ---------------- v22: редактор графика месяца ---------------- */
  /* экранирование для шаблонов: нужно и редактору, и разделу «График на месяц»
     (раньше helper был только внутри initStaffPage — раздел падал с ошибкой) */
  const escNow = (s) => String(s == null ? "" : s).replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" }[c]));
  const SCH_SYMBOLS = ["2", "1", "3", "В", "I", "II", "III", "1!", "2!", "Ср", "Т", "О", "Б", "X", "НВ", "Я", "Д", "У", "К"];
  const SCH_DAY_OFF = new Map([
    ["В", "Выходной"], ["О", "Отпуск"], ["Б", "Больничный"], ["У", "Учебный отпуск"],
    ["X", "Отгул за свой счёт"], ["Х", "Отгул за свой счёт"], ["НВ", "Отгул с отработкой"],
  ]);
  const SCH_KIND = {
    "1": "shift", "2": "shift", "3": "shift", "I": "week", "II": "week", "III": "week", "1!": "week", "2!": "week",
    "В": "off", "О": "vac", "Б": "sick", "У": "study", "X": "dayoff",
    "НВ": "dayoff", "Я": "extra", "Д": "extra", "К": "trip", "Ср": "duty", "Т": "duty",
  };
  const SCH_SHIFT_CODES = new Set(["1", "2", "3", "I", "II", "III", "1!", "2!", "2Р", "3Р"]);
  const SCH_WORK_CODES = new Set([...SCH_SHIFT_CODES, "Д", "Ср", "Т", "Я"]);
  const schCanWeekend = (employee) => !schInLine([
    "yakovlev", "яковлев", "cb3d9562760a",
    "pospelova", "поспелова", "d2b44b366961",
  ], employee);
  const SCH_THIRD_EXCLUDED = ["pospelova", "yakovlev", "frolov", "bolgov", "pestovsky", "zavyalov",
    "поспелова", "яковлев", "фролов", "болгов", "пестовский", "завьялов"];
  const schCanThird = (employee) => !schInLine(SCH_THIRD_EXCLUDED, employee);
  // Сначала планируем весь месяц. Будни и роли строятся уже по итоговым выходным.
  function schPlanWeekends({ slots, team, priority, previous, forcedWork }) {
    const wanted = (e, s) => !e.none && (e.wishes.get(s.d) === s.time
      || (e.wishes.has(s.d) && e.extraTime === s.time));
    const days = new Set(slots.map(s => s.d));
    for (const e of team) {
      e.booked = new Set();
      e.options = new Set(slots.filter(s => wanted(e, s) && !e.block(s)).map(s => s.d)).size;
    }
    const reason = (e, s) => {
      const blocked = e.block(s);
      if (blocked) return blocked;
      if (e.booked.size >= e.max) return "личный максимум";
      if (e.booked.has(s.d)) return "другая смена в этот день";
      if (e.booked.has(s.d - 1) || e.booked.has(s.d + 1)) return "смена в соседний день";
      const work = d => e.booked.has(d) || e.makeup === d || (!days.has(d) && forcedWork(e, d));
      let streak = 1;
      for (let d = s.d - 1; d >= 1 && work(d); d--) streak++;
      if (streak === s.d) streak += e.carried;
      for (let d = s.d + 1; streak <= 6 && work(d); d++) streak++;
      return streak > 6 ? "больше шести смен подряд" : "";
    };
    const set = (s, e) => {
      if (s.owner) s.owner.booked.delete(s.d);
      s.owner = e;
      if (e) e.booked.add(s.d);
    };
    const count = e => e.booked.size;
    for (const s of slots.filter(s => s.fixed)) {
      const e = team.find(x => x.id === s.fixed);
      const error = e ? reason(e, s) : "нет сотрудника";
      if (error) return { error: s.d + "-е " + s.time + " — " + error };
      set(s, e);
    }
    const byLoad = (a, b) => count(a) - count(b) || b.preference - a.preference || previous(a) - previous(b);
    // В каждом проходе даём по одной смене, начиная с наименее гибких заявок.
    const order = team.slice().sort((a, b) => a.options - b.options || byLoad(a, b));
    const choose = e => slots.filter(s => !s.owner && wanted(e, s) && !reason(e, s))
      .map(s => ({ s, others: team.filter(x => x !== e && wanted(x, s) && !reason(x, s)).length }))
      .sort((a, b) => a.others - b.others || a.s.d - b.s.d)[0]?.s;
    const first = team.find(e => e.id === priority);
    if (first) {
      for (const s of slots) if (!s.owner && wanted(first, s) && !reason(first, s) && count(first) < first.target) set(s, first);
    }
    for (let pass = 0; pass < slots.length; pass++) {
      let changed = false;
      for (const e of order) {
        if (count(e) >= e.target) continue;
        const s = choose(e);
        if (s) { set(s, e); changed = true; }
      }
      if (!changed) break;
    }
    for (const s of slots.filter(s => !s.owner)) {
      const eligible = team.filter(e => !reason(e, s));
      eligible.sort((a, b) => Number(a.none) - Number(b.none)
        || Number(wanted(b, s)) - Number(wanted(a, s)) || byLoad(a, b));
      set(s, eligible[0]);
    }

    // Сравниваем целые планы по порядку критериев, без весов и общего лимита.
    function score() {
      let empty = 0, refused = 0, missed = 0, priorityMiss = 0, history = 0;
      for (const s of slots) {
        const e = s.owner;
        if (!e) { empty++; continue; }
        if (e.none) refused++;
        if (!wanted(e, s)) missed++;
        if (e === first && wanted(e, s) && -priorityMiss < e.target) priorityMiss--;
        history += previous(e);
      }
      let deficit = 0, excess = 0, spread = 0, scarcity = 0, preference = 0;
      for (const e of team) {
        const n = count(e);
        if (Number.isFinite(e.target)) {
          deficit += Math.max(0, e.target - n);
          excess += Math.max(0, n - e.target);
        }
        spread += n * n;
        preference -= n * e.preference;
        scarcity += n * e.options;
      }
      return [empty, refused, priorityMiss, deficit, excess, missed, spread, preference, scarcity, history];
    }
    let best = score();
    function improves() {
      const next = score();
      const i = next.findIndex((value, k) => value !== best[k]);
      if (i < 0 || next[i] >= best[i]) return false;
      best = next;
      return true;
    }
    // Пробуем замены и обмены. Обе стороны проверяются после снятия старых смен.
    for (let pass = 0; pass < slots.length; pass++) {
      let changed = false;
      for (const [i, s] of slots.entries()) {
        if (s.fixed) continue;
        for (const e of order) {
          const old = s.owner;
          if (e === old || reason(e, s)) continue;
          set(s, e);
          if (improves()) changed = true;
          else set(s, old);
        }
        for (const other of slots.slice(i + 1)) {
          const a = s.owner, b = other.owner;
          if (other.fixed || a === b) continue;
          set(s, null); set(other, null);
          if ((!a || !reason(a, other)) && (!b || !reason(b, s))) {
            set(s, b); set(other, a);
            if (improves()) { changed = true; continue; }
            set(s, null); set(other, null);
          }
          set(s, a); set(other, b);
        }
      }
      if (!changed) break;
    }
    return { slots, team, reason, wanted };
  }
  const schWeekendTime = (answer, day) => answer.weekend_times?.[day] || answer.weekend_time || "05:00";
  // Состояния с одинаковым числом недель у каждого сотрудника имеют
  // одинаковые варианты продолжения. Оставляем лучший из таких планов.
  function schPlanThirdWeeks({ weeks, team, fixed, priority }) {
    const better = (a, b) => {
      const i = a.findIndex((v, k) => v !== b[k]);
      return i >= 0 && a[i] < b[i];
    };
    const zero = team.map(() => 0);
    let plans = new Map([["", { counts: zero, score: [0, 0, 0, 0], picks: [] }]]);
    const rows = [];
    for (const key of Object.keys(fixed)) {
      if (!weeks.has(Number(key)) || String(Number(key)) !== key || !fixed[key]) {
        return { error: "Проверьте закрепление третьей смены на неделю " + key };
      }
    }
    for (const [start, dates] of weeks) {
      const pin = fixed[start];
      const options = team.map((member, index) => {
        const available = dates.filter(d => member.work.has(d)).length;
        const wanted = !member.none && member.wishes.has(start);
        const rank = [-available, -Number(start <= 0 && member.continues),
          -Number(member.person === priority && wanted), Number(member.person === priority && member.none),
          -Number(wanted)];
        return { member, index, available, wanted, rank };
      }).filter(x => x.available);
      const locked = options.find(x => x.member.person.slug === pin);
      if (pin && locked?.available !== dates.length) {
        return { error: "Закрепление третьей смены на " + dates[0] + "–" + dates.at(-1)
          + " недоступно. Проверьте допуск, отпуск, отгулы и отдых." };
      }
      const top = options.reduce((best, x) => !best || better(x.rank, best.rank) ? x : best, null);
      const choices = locked ? [locked] : options.filter(x => !better(top.rank, x.rank));
      rows.push({ start, dates, options, pin });
      const next = new Map();
      for (const plan of plans.values()) {
        for (const choice of choices.length ? choices : [null]) {
          const counts = plan.counts.slice(), score = plan.score.slice();
          if (choice) {
            const { index, member } = choice;
            score[0] += counts[index]++;
            score[1] += Number(member.none);
            score[2] += member.work.size;
            score[3] += member.history;
          }
          const key = counts.join(",");
          if (!next.has(key) || better(score, next.get(key).score)) {
            next.set(key, { counts, score, picks: [...plan.picks, choice] });
          }
        }
      }
      plans = next;
    }
    const best = [...plans.values()].reduce((a, b) => better(b.score, a.score) ? b : a);
    return { rows: rows.map((row, i) => ({ ...row, choice: best.picks[i] })) };
  }
  function schTotals(symbols) {
    const weekend = symbols.filter((s) => ["I", "II", "III", "1!", "2!", "2Р", "3Р"].includes(s)).length;
    const total = symbols.filter((s) => s && !["О", "В", "Б", "X", "Х", "НВ"].includes(s)).length;
    const weekday = total - weekend;
    return { total: weekday + weekend, weekday, weekend };
  }
  function schWorkingWeeks(month) {
    const weeks = [];
    for (const day of schMonthDays(month)) {
      if (day.wd === 0 || day.wd === 6) continue;
      const monday = day.d - (day.wd - 1);
      let week = weeks.find((w) => w.monday === monday);
      if (!week) { week = { monday, days: [] }; weeks.push(week); }
      week.days.push(day.d);
    }
    return weeks;
  }
  /* нормы линий и допустимые сотрудники (по правилам руководителя) */
  const SCH_LINES = [
    { line: "L0", need: 1, who: ["frolov", "bolgov"], shift: "2" },
    /* Вторыгин: у него нет «короткого» ключа — указываем его id */
    { line: "L1.1", need: 3, who: ["yuryev", "agarov", "b778327bcb2f", "vtorygin", "zavyalov", "khasanov"], shift: "2" },
    { line: "L1.2", need: 0, who: null, manual: true },
    { line: "L2.2", need: 1, who: ["pestovsky", "yuryev"], shift: "2" },
    { line: "L2.1", need: 2, who: ["melnikov", "pestovsky", "eliseev", "yuryev"], shift: "2" },
    { line: "L2.3", need: 1, who: ["melnikov", "eliseev"], shift: "2" },
    { line: "L2.4", need: 1, who: ["pospelova", "melnikov"], shift: "2" },
    { line: "L3", need: 0, who: ["frolov", "bolgov"], shift: "2" },
    { line: "ночной", need: 1, who: ["zavyalov"], shift: "1" },
    /* 3-я смена (L1.2): минимум 1, лучше 2 — из тех, кто указал недели в опросе */
    { line: "L1.2 (3-я смена)", need: 1, who: null, shift: "3" },
  ];
  const schLineMatches = (line, symbol) => symbol === line.shift
    || (symbol === "Т" && line.shift === "2" && line.line !== "L0");
  /* --- ручные нормы линий: по неделям месяца (правило владельца) --- */
  let SCH_LINE_NEED = {};        // {"all": {L0: 1, ...}, "2": {L1.1: 4, ...}}
  function schWeekOf(month, day) {
    const [y, m] = month.split("-").map(Number);
    const first = (new Date(y, m - 1, 1).getDay() + 6) % 7;   // сдвиг с понедельника
    return Math.floor((Number(day) - 1 + first) / 7) + 1;      // 1..6
  }
  function schScopeName(scope) {
    if (scope === "all") return "все недели";
    if (String(scope).startsWith("date:")) return "день " + String(scope).slice(5);
    if (String(scope).startsWith("week:")) return "неделя " + String(scope).slice(5);
    return scope;
  }
  /* сотрудник относится к линии, если совпал id, slug или фамилия */
  function schInLine(who, e) {
    if (!who || !e) return false;
    const keys = [e.slug, e.alias, e.surname].filter(Boolean).map((x) => String(x).toLowerCase());
    const family = String(e.fio || "").split(" ")[0].toLowerCase();
    return who.some((w) => {
      const k = String(w).toLowerCase();
      return keys.includes(k) || (family && k === family);
    });
  }

  function schDayLines(emps, day, needFor, whoFor, canAssign = () => false, assign = () => {}, byLoad = () => 0) {
    const result = new Map();
    const roster = (line) => line.line === "L2.2" ? line.who : whoFor(line) || line.who;
    const candidates = (line) => emps.filter((e) => schInLine(roster(line), e));
    const line22 = SCH_LINES.find((line) => line.line === "L2.2");
    const line21 = SCH_LINES.find((line) => line.line === "L2.1");
    const shared = new Set(candidates(line21).map((e) => e.slug));
    const inLine11 = new Set();
    for (const line of [line22, ...SCH_LINES.filter((x) => x.shift === "2" && x !== line22)]) {
      const pool = candidates(line).filter((e) =>
        (line !== line21 || !inLine11.has(e.slug))
        && (schLineMatches(line, day(e)) || (day(e) !== "Т" && canAssign(e))));
      const preferred = roster(line);
      pool.sort((a, b) => {
        if (line === line22) return preferred.findIndex((slug) => schInLine([slug], a))
          - preferred.findIndex((slug) => schInLine([slug], b));
        const distinct = line.line === "L1.1" ? Number(shared.has(a.slug)) - Number(shared.has(b.slug)) : 0;
        return distinct || Number(schLineMatches(line, day(b))) - Number(schLineMatches(line, day(a))) || byLoad(a, b);
      });
      const picked = pool.slice(0, needFor(line));
      for (const e of picked) {
        if (!schLineMatches(line, day(e))) assign(e);
        if (line.line === "L1.1") inLine11.add(e.slug);
      }
      result.set(line.line, picked);
    }
    return result;
  }

  function schDateKey(month, day) {
    return "date:" + month + "-" + String(day).padStart(2, "0");
  }
  function schRuleOf(line, month, day, weekOverride) {
    const dateKey = schDateKey(month, day);
    const week = weekOverride && weekOverride !== "all"
      ? "week:" + weekOverride
      : "week:" + schWeekOf(month, day);
    const byDate = (SCH_LINE_NEED[dateKey] || {})[line];
    if (byDate != null) return (typeof byDate === "object") ? byDate : { need: Number(byDate) };
    const byWeek = (SCH_LINE_NEED[week] || {})[line];
    if (byWeek != null) return (typeof byWeek === "object") ? byWeek : { need: Number(byWeek) };
    const all = (SCH_LINE_NEED.all || {})[line];
    if (all != null) return (typeof all === "object") ? all : { need: Number(all) };
    return {};
  }
  function schNeedFor(line, month, day, base, weekOverride) {
    if (line === "ЦО-С") return month >= "2027-01" ? 3 : 1;
    const r = schRuleOf(line, month, day, weekOverride);
    return (r && r.need != null) ? Number(r.need) : Number(base);
  }
  function schWhoFor(line, month, day, weekOverride) {
    const r = schRuleOf(line, month, day, weekOverride);
    return Array.isArray(r && r.who) ? r.who : null;
  }
  function schSetRule(line, scope, patch) {
    SCH_LINE_NEED[scope] = SCH_LINE_NEED[scope] || {};
    const cur = SCH_LINE_NEED[scope][line];
    const obj = (cur && typeof cur === "object") ? Object.assign({}, cur) : { need: cur != null ? Number(cur) : undefined };
    Object.assign(obj, patch);
    if (obj.need === undefined) delete obj.need;
    if (obj.who === undefined) delete obj.who;
    if (!Object.keys(obj).length) delete SCH_LINE_NEED[scope][line];
    else SCH_LINE_NEED[scope][line] = obj;
  }

  const SCH_FIXED_HOLIDAYS = ["01-01", "01-02", "01-03", "01-04", "01-05", "01-06", "01-07", "01-08", "02-23", "03-08", "05-01", "05-09", "06-12", "11-04"];
  /* Переносы по производственному календарю РФ, https://www.cbr.ru/other/holidays/ */
  const SCH_TRANSFERRED_DAYS = {
    2026: ["01-09", "03-09", "05-11", "12-31"],
    2027: ["02-22", "05-03", "05-10", "06-14", "11-05", "12-31"],
  };
  const SCH_NO_SHIFTS = ["01-01", "01-02", "03-08"];

  function schMonthDays(month) {
    const [y, m] = month.split("-").map(Number);
    const total = new Date(y, m, 0).getDate();
    const out = [];
    for (let d = 1; d <= total; d++) {
      const dt = new Date(y, m - 1, d);
      const mmdd = String(m).padStart(2, "0") + "-" + String(d).padStart(2, "0");
      out.push({
        d, wd: dt.getDay(),
        holiday: (month === "2027-01" && d <= 10) || SCH_FIXED_HOLIDAYS.includes(mmdd) || (SCH_TRANSFERRED_DAYS[y] || []).includes(mmdd),
        noShifts: SCH_NO_SHIFTS.includes(mmdd),
      });
    }
    return out;
  }

  async function initScheduleEditor(emps, hostEl, onMonthChanged) {
    const app = hostEl || document.getElementById("app");
    if (!app || !emps || !emps.length) return;
    const D = window.OTP_DATA || {};
    const A = window.OTP_AUTH;
    const nextMonth = (() => {
      const now = new Date();
      const d = new Date(now.getFullYear(), now.getMonth() + 1, 1);
      return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
    })();
    const box = document.createElement("div");
    box.className = "staff-add sch-editor";
    box.innerHTML = `<h4><i class="ph-bold ph-table"></i> График месяца</h4>
      <div class="staff-add-grid">
        <label>Месяц<input id="sch-month" type="month" value="${nextMonth}"></label>
        <label>День для отметки<input id="sch-flag-day" type="number" min="1" max="31" value="1"></label>
      </div>
      <div class="sch-toolbar">
        <label>Заполнение <select id="sch-fill-period" aria-label="Период заполнения"></select></label>
        ${SCH_SYMBOLS.map((s, i) => `<button type="button" class="sch-sym${i === 0 ? " is-on" : ""}" data-sym="${s}">${s}</button>`).join("")}
        <span class="staff-hint">выберите символ и нажимайте по ячейкам</span>
      </div>
      <div class="staff-add-foot">
        <button class="btn btn-primary" id="sch-load" type="button">Загрузить черновик</button>
        <button class="btn btn-ghost" id="sch-auto" type="button">Авто по пожеланиям</button>
        <button class="btn btn-ghost" id="sch-check" type="button">Проверить нормы</button>
        <button class="btn btn-ghost" id="sch-flag-short" type="button">День укороченный</button>
        <button class="btn btn-ghost" id="sch-flag-hol" type="button">В день смен нет</button>
        <button class="btn btn-ghost" id="sch-flag-clear" type="button">Снять отметку</button>
        <button class="btn btn-ghost" id="sch-undo" type="button">Отменить</button>
        <button class="btn btn-ghost" id="sch-redo" type="button">Повторить</button>
        <button class="btn btn-primary" id="sch-save" type="button">Сохранить черновик</button>
        <button class="btn btn-ghost" id="sch-publish" type="button">Опубликовать</button>
        <button class="btn btn-ghost" id="sch-csv" type="button">Выгрузить CSV</button>
        <button class="btn btn-ghost" id="sch-xlsx" type="button">XLSX с цветами</button>
        <button class="btn btn-ghost" id="sch-one-c" type="button" title="Опубликованные итоги выбранного месяца в Excel">Данные для 1С</button>
        <button class="btn btn-ghost" id="sch-conf" type="button">В Confluence</button>
        <span class="staff-hint" id="sch-msg"></span>
      </div>
      <p class="staff-hint">Выберите месяц — сохранённый график загрузится автоматически.
        «Загрузить черновик» повторяет загрузку. Перед обновлением страницы нажимайте «Сохранить черновик».</p>
      <section id="sch-publication" class="sch-publication" aria-label="Ход публикации графика" aria-live="polite"></section>
      <p class="staff-hint" id="sch-draft-status" role="status" aria-live="polite">Сохранённый черновик ещё не загружен.</p>
      <div class="staff-add" id="sch-auto-options" role="region" aria-labelledby="sch-auto-title" hidden>
        <h4 id="sch-auto-title">Приоритет пожеланий перед автосборкой</h4>
        <div class="staff-add-grid">
          <label>Приоритет пожеланий<select id="sch-wish-priority">
            <option value="">Общий порядок</option>
            ${emps.map((e) => `<option value="${escNow(e.slug)}">${escNow(e.fio || e.fullName || e.slug)}</option>`).join("")}
          </select></label>
        </div>
        <p class="staff-hint">Выберите сотрудника, чьи пожелания нужно выполнить первыми, или оставьте общий порядок.
          Учитываются отпуска, допуски и ограничения смен.</p>
        <div class="staff-add-foot">
          <button class="btn btn-primary" id="sch-auto-run" type="button">Собрать график</button>
          <button class="btn btn-ghost" id="sch-auto-cancel" type="button">Отмена</button>
        </div>
      </div>
      <details class="sch-report" id="sch-weekend-report" hidden></details>
      <details class="sch-report" id="sch-third-report" hidden></details>
      <details class="sch-report" id="sch-report" hidden>
        <summary id="sch-report-summary">Замечания автосборки</summary>
        <ul id="sch-report-list"></ul>
      </details>
      <details class="sch-report" id="sch-line-review" hidden open>
        <summary id="sch-line-review-summary">Требуется пересмотр ролей</summary>
        <ul id="sch-line-review-list"></ul>
      </details>
      <div class="sch-wrap" id="sch-wrap"></div>
      <h4>Роли сотрудников</h4>
      <div class="sch-toolbar" id="sch-line-tools"></div>
      <p class="staff-hint">Выберите роль и нажмите на ячейку сотрудника. Поле «Заполнение» действует и здесь.
        Роль можно назначить нескольким сотрудникам. Повторное нажатие снимает её только у выбранного сотрудника.
        Если роль уже есть в части периода, заполняются только пропущенные дни.</p>
      <p class="staff-hint" id="sch-role-feedback" role="status"></p>
      <div class="sch-wrap" id="sch-line-calendar"></div>
      <div class="sch-wrap" id="sch-line-summary"></div>
      <div class="sch-wrap" id="sch-north-summary" hidden></div>
      <p class="staff-hint" id="sch-north-feedback" role="status"></p>
      <div class="sch-lines" id="sch-lines"></div>
      <details class="sch-report" id="sch-workplace" hidden>
        <summary>Место работы</summary>
        <div id="sch-workplace-table" class="sch-wrap"></div>
      </details>
      <div class="sch-vac" id="sch-vac"></div>
      ${window.OTP_CALENDAR.scheduleLegend()}`;
    app.appendChild(box);

    let month = nextMonth;
    let cell = {};            // slug -> { day: symbol }
    let symbol = "2";
    let fillPeriod = "day";
    let roleHover = null;
    const roleGrid = box.querySelector("#sch-line-calendar");
    const highlightRoleCell = (target) => {
      roleGrid.querySelectorAll(".sch-hover-row, .sch-hover-column").forEach((cell) =>
        cell.classList.remove("sch-hover-row", "sch-hover-column"));
      if (!target) return;
      const column = target.parentElement.cellIndex;
      target.closest("tr").classList.add("sch-hover-row");
      for (const row of target.closest("table").rows) row.cells[column]?.classList.add("sch-hover-column");
    };
    roleGrid.addEventListener("pointerover", (event) => {
      const target = event.target.closest(".sch-line-cell");
      if (!target) { roleHover = null; highlightRoleCell(null); return; }
      roleHover = { slug: target.dataset.slug, day: target.dataset.day };
      highlightRoleCell(target);
    });
    roleGrid.addEventListener("pointerleave", () => { roleHover = null; highlightRoleCell(null); });
    let selectedLine = null;
    const roleMode = () => month >= "2026-12";
    const northAutomatic = () => month >= "2027-01";
    const lineCatalog = () => !roleMode() ? SCH_LINES : northAutomatic() ? window.OTP_CALENDAR.roles
      : window.OTP_CALENDAR.roles.map(r => r.line === "ЦО-С" ? {...r, need:1, min:1, max:3, title:"ЦО Северодвинска"} : r);
    const thirdLineName = () => roleMode() ? "С10" : "L1.2 (3-я смена)";
    let linesWeek = "day";      // «этот день» | «все недели» | 1..6
    let report = [];
    let occasions = {};
    const yearUnit = new Intl.PluralRules("ru-RU");
    /* отмена/повтор: до 10 состояний таблицы */
    const undoStack = [];
    const redoStack = [];
    const snap = () => JSON.stringify({ cell, needs: SCH_LINE_NEED });
    const restore = (snapshot) => {
      const state = JSON.parse(snapshot);
      cell = state.cell;
      SCH_LINE_NEED = state.needs;
    };
    const pushUndo = () => {
      undoStack.push(snap());
      if (undoStack.length > 10) undoStack.shift();
      redoStack.length = 0;
    };
    const undo = () => {
      if (!undoStack.length) { setMsg("Отменять нечего"); return; }
      redoStack.push(snap());
      restore(undoStack.pop());
      render();
      setMsg("Отменил последнее изменение");
    };
    const redo = () => {
      if (!redoStack.length) { setMsg("Повторять нечего"); return; }
      undoStack.push(snap());
      restore(redoStack.pop());
      render();
      setMsg("Повторил изменение");
    };

    const bySlug = new Map(emps.map((e) => [e.slug, e]));
    const roleAi = "__role_ai";
    const fio = (slug) => slug === roleAi ? "AI" : (bySlug.get(slug) || {}).fio || slug;
    const lead = (e) => schInLine(["frolov", "bolgov", "фролов", "болгов"], e);
    const roleCalendar = window.OTP_CALENDAR;
    const roleEligible = (role, slug, day, lines) => {
      if (roleCalendar.roleConflict(bySlug.get(slug), role.line, lines)) return false;
      if (slug === roleAi) return role.line === "SV";
      const employee = bySlug.get(slug);
      const shift = get(slug, day);
      if (["ЦО-А", "ЦО-С"].includes(role.line) && mustRemote(slug, day)) return false;
      return SCH_WORK_CODES.has(shift) && (!role.shift || role.shift === shift)
        && (!["SV", "UPR"].includes(role.line) || lead(employee))
        && (role.line === "ЦО-С" || !roleCalendar.fixedRoleRosters[role.line] || roleCalendar.fixedRoleRank(employee || {}, role.line) >= 0)
        && (role.line !== "С10" || (lineDay(day) && roleCalendar.startsAtTen(month, day, shift)));
    };

    const setMsg = (t) => {
      box.querySelector("#sch-msg").textContent = t;
      box.querySelector("#sch-role-feedback").textContent = "";
    };

    const get = (slug, d) => (cell[slug] || {})[String(d)] || "";
    let remoteAnswers = new Map();
    let loadedWorkplaceSnapshot = null;
    // Назначение ЦО-С не меняет состав офиса.
    const workplaceSnapshot = () => JSON.stringify({
      month, flags, priority: cell.__wishPriority, carry: cell.__northCarry,
      shifts: workplacePeople.map(({id}) => cell[id]),
      arkhangelsk: Object.entries(cell.__assignments || {}).filter(([, row]) => row?.["ЦО-А"]?.length)
        .map(([day, row]) => [day, row["ЦО-А"]]),
    });
    const workplacePeople = emps.map((e) => ({ id: e.slug, name: e.fio || e.fullName || e.slug }));
    const isWorkplaceShift = (slug, day) => roleCalendar.hasWorkplace(get(slug, day));
    const mustRemote = (slug, day) => roleCalendar.remoteOnly(get(slug, day));
    let currentPlaces = null;
    const workplaces = () => {
      if (month < "2027-01") return null;
      const days = schMonthDays(month).map(({ d, wd }) => ({ day: d, wd, office: lineDay(d) }));
      if (!days.some(({ day }) => workplacePeople.some(({ id }) => isWorkplaceShift(id, day)))) return null;
      return roleCalendar.planWorkplaces(workplacePeople, days, isWorkplaceShift,
        (day) => cell.__assignments?.[day]?.["ЦО-А"] || [],
        (slug, day) => (remoteAnswers.get(slug) || remoteAnswers.get(bySlug.get(slug)?.alias) || new Set()).has(day),
        cell.__wishPriority, cell.__northCarry, mustRemote);
    };
    const northTeam = () => workplacePeople.filter(p => roleCalendar.northRank(p.name) >= 0);
    const canAttend = (id, day, places) => isWorkplaceShift(id, day) && !mustRemote(id, day)
      && !places[day]?.arkhangelsk?.includes(id);
    const effectiveWorkplaces = () => {
      const plan = cell.__workplaces && loadedWorkplaceSnapshot === workplaceSnapshot()
        ? { places: cell.__workplaces } : workplaces();
      if (!plan || !cell.__north_manual) return plan;
      const places = { ...plan.places };
      for (const [key, ids] of Object.entries(cell.__north_manual)) {
        const day = Number(key);
        if (!places[day] || !Array.isArray(ids)) continue;
        const north = ids.filter(id => canAttend(id, day, places));
        places[day] = { ...places[day], north };
      }
      return { ...plan, places };
    };
    const changeNorth = (host, remote) => {
      const dates = host.dataset.northDays.split(",").map(Number);
      const team = northTeam();
      const ids = remote ? team.filter(p => p.id !== remote).map(p => p.id)
        : Array.from(host.querySelectorAll("input:checked"), input => input.value);
      const feedback = box.querySelector("#sch-north-feedback");
      if (ids.length > 3) {
        feedback.textContent = "В ЦО можно выбрать до трёх сотрудников.";
        return;
      }
      if (remote && !dates.some(day => isWorkplaceShift(remote, day))) {
        feedback.textContent = "У сотрудника нет смен на этой неделе.";
        return;
      }
      pushUndo();
      cell.__north_manual ||= {};
      for (const day of dates) cell.__north_manual[day] = ids.slice();
      render();
      const short = dates.filter(day => currentPlaces[day].north.length < 3);
      const forced = team.filter(p => ids.includes(p.id) && dates.some(day => mustRemote(p.id, day)));
      feedback.textContent = [
        "Состав изменён на " + dates[0] + "–" + dates.at(-1) + ".",
        ...forced.map(p => p.name + " остаётся на дистанте в смены с 10:00."),
        short.length ? "В ЦО меньше трёх сотрудников в эти дни — " + short.join(", ") + "." : "",
        "Нажмите «Сохранить черновик»."
      ].filter(Boolean).join(" ");
    };
    const northEditor = box.querySelector("#sch-north-summary");
    northEditor.addEventListener("change", event => {
      if (event.target.matches("[data-north-remote]") && event.target.value) {
        changeNorth(event.target.closest("[data-north-days]"), event.target.value);
      }
    });
    northEditor.addEventListener("click", event => {
      const apply = event.target.closest("[data-north-apply]");
      if (apply) changeNorth(apply.closest("[data-north-days]"));
    });
    const pollRemoteAnswers = (rows) => new Map((rows || []).map(({ emp_slug, answers }) =>
      [emp_slug, new Set(Array.isArray(answers?.remote_dates) ? answers.remote_dates.map(Number) : [])]));
    const put = (slug, d, v) => {
      cell[slug] = cell[slug] || {};
      if (v) cell[slug][String(d)] = v; else delete cell[slug][String(d)];
    };

    const render = () => {
      const workplace = effectiveWorkplaces();
      box.querySelector("#sch-north-feedback").textContent = "";
      currentPlaces = workplace?.places;
      box.querySelectorAll('.sch-sym[data-sym="Т"]').forEach((button) => { button.hidden = roleMode(); });
      if (roleMode() && symbol === "Т") symbol = "2";
      box.querySelector("#sch-wish-priority").value = cell.__wishPriority || "";
      const days = schMonthDays(month);
      const weeks = schWorkingWeeks(month);
      const periodSelect = box.querySelector("#sch-fill-period");
      if (fillPeriod !== "day" && !weeks.some((w) => String(w.monday) === fillPeriod)) fillPeriod = "day";
      periodSelect.innerHTML = '<option value="day">Один день</option>' + weeks.map((w) =>
        `<option value="${w.monday}">Будни ${w.days[0]}–${w.days[w.days.length - 1]}.${month.slice(5)}</option>`).join("");
      periodSelect.value = fillPeriod;
      const year = Number(month.slice(0, 4));
      const events = new Map(emps.map((e) => {
        const info = occasions[e.slug] || occasions[e.alias] || {};
        return [e.slug, new Map(days.map((x) => {
          const mmdd = month.slice(5) + "-" + String(x.d).padStart(2, "0");
          const markers = [];
          if (info.birthday === mmdd) markers.push({ kind: "birthday", title: "День рождения" });
          const completed = year - Number(info.started?.slice(0, 4));
          if (info.started?.slice(5) === mmdd && completed > 0) {
            const unit = { one: "год", few: "года", many: "лет" }[yearUnit.select(completed)] || "лет";
            markers.push({ kind: "anniversary", title: `Годовщина работы — ${completed} ${unit}` });
          }
          return [x.d, markers];
        }))];
      }));
      const head = days.map((x) => {
        const f = flagOf(x.d);
        const eve = month.endsWith("-12") && x.d === 31;
        const cls = `${x.wd === 0 || x.wd === 6 ? "is-sun" : ""}${x.holiday || f === "holiday" ? " is-holiday" : ""}${f === "short" ? " is-short" : ""}`;
        const hasEvent = emps.some((e) => events.get(e.slug).get(x.d).length);
        const title = [WD_FULL[x.wd], eve ? "31 декабря, особый график смен" : x.holiday ? "праздник по графику" : "",
          x.noShifts || f === "holiday" ? "смен нет" : "", f === "short" ? "укороченный день" : "",
          hasEvent ? "есть событие у сотрудника" : ""].filter(Boolean).join(" · ");
        return `<th scope="col" class="${cls}" title="${title}"><span class="sch-weekday">${WD_SHORT[x.wd]}</span>
          ${x.d}${eve ? window.OTP_CALENDAR.newYearEve : ""}${f === "short" ? "*" : ""}${hasEvent ? '<span class="sch-date-event" aria-label="Есть событие у сотрудника">•</span>' : ""}</th>`;
      }).join("");
      const rowsHtml = emps.map((e) => {
        const cells = days.map((x) => {
          const v = get(e.slug, x.d);
          const kind = SCH_KIND[v] || "";
          const markers = events.get(e.slug).get(x.d);
          const holiday = x.holiday || flagOf(x.d) === "holiday";
          const title = [fio(e.slug), x.d, ...markers.map((event) => event.title)].join(" · ");
          return `<td class="sch-cell ${kind}${v === "3" ? " is-third" : ""}${holiday ? " is-holiday" : ""}" data-slug="${escNow(e.slug)}"
            data-day="${x.d}" title="${escNow(title)}">${escNow(v)}${markers.map((event) =>
              `<span class="sch-event sch-event-${event.kind}" aria-label="${escNow(event.title)}">${event.kind === "birthday" ? "●" : "◆"}</span>`).join("")}</td>`;
        }).join("");
        const totals = schTotals(days.map((x) => get(e.slug, x.d)));
        return `<tr><th scope="row" class="sch-name">${escNow(fio(e.slug))}</th>${cells}
          <td class="sch-total">${totals.total}</td><td class="sch-total">${totals.weekday}</td><td class="sch-total">${totals.weekend}</td></tr>`;
      }).join("");
      const wrap = box.querySelector("#sch-wrap");
      if (wrap) wrap.innerHTML = `<table class="sch-table"><thead><tr><th scope="col" class="sch-name">ФИО</th>${head}
        <th scope="col">Всего</th><th scope="col">Будни</th><th scope="col">Вых.</th></tr></thead><tbody>${rowsHtml}</tbody></table>`;
      wrap.querySelectorAll(".sch-cell").forEach((td) => td.addEventListener("click", () => {
        const selected = weeks.find((w) => String(w.monday) === fillPeriod);
        const dates = ["1!", "2!"].includes(symbol)
          ? (month === "2027-01" && Number(td.dataset.day) === 7 ? [7] : [])
          : selected ? selected.days : [Number(td.dataset.day)];
        if (!dates.length) {
          setMsg("Смены 1! и 2! назначаются только 7 января 2027.");
          return;
        }
        pushUndo();
        if (roleMode()) cell.__role_version = 1;
        const changed = dates.filter((day) => get(td.dataset.slug, day) !== symbol || (symbol === "3" && lineDay(day)
          && (!assignments(day)[thirdLineName()].includes(td.dataset.slug)
            || (!roleMode() && SCH_LINES.some((line) => line.shift !== "3" && assignments(day)[line.line].includes(td.dataset.slug))))));
        for (const day of changed) {
          const previous = assignments(day);
          const oldSymbol = get(td.dataset.slug, day);
          put(td.dataset.slug, day, symbol);
          const thirdLine = thirdLineName();
          if (symbol === "3" && lineDay(day)) {
            if (!roleMode()) {
              for (const key of Object.keys(previous)) previous[key] = previous[key].filter((id) => id !== td.dataset.slug);
            }
            if (!previous[thirdLine].includes(td.dataset.slug)) previous[thirdLine].push(td.dataset.slug);
          } else if (oldSymbol === "3") {
            previous[thirdLine] = previous[thirdLine].filter((id) => id !== td.dataset.slug);
          }
          if (roleMode()) {
            const getShift = (employee) => get(employee.slug, day);
            const fixed = roleCalendar.fixedRoleAssignments(emps, month, day, getShift,
              (employee) => SCH_WORK_CODES.has(getShift(employee)), lineDay(day), previous.TN);
            if (previous["ЦО-С"]?.length) delete fixed["ЦО-С"];
            Object.assign(previous, fixed);
            previous["ЦО-А"] = previous["ЦО-А"].filter(id => isWorkplaceShift(id, day) && !mustRemote(id, day));
            for (const code of cell.__manual_roles?.[day] || []) {
              previous[code] = cell.__assignments?.[day]?.[code] || [];
            }
          }
          cell.__assignments = cell.__assignments || {};
          cell.__assignments[day] = previous;
        }
        render();
        if (selected) setMsg(`Заполнены будни ${dates[0]}–${dates[dates.length - 1]} для ${fio(td.dataset.slug)}. Изменение можно отменить.`);
      }));
      const rep = box.querySelector("#sch-report");
      if (rep) {
        rep.hidden = !report.length;
        box.querySelector("#sch-report-summary").textContent = `Замечания автосборки (${report.length})`;
        box.querySelector("#sch-report-list").innerHTML = report.map((r) => `<li>${escNow(r)}</li>`).join("");
      }
      renderLines();
      renderLineCalendar(head);
      renderVacs();
      box.querySelector("#sch-workplace").hidden = !workplace;
      const north = box.querySelector("#sch-north-summary");
      const workplaceArgs = [workplacePeople, days.map(({ d }) => d), workplace?.places, isWorkplaceShift];
      north.innerHTML = workplace ? roleCalendar.northWeekTable(...workplaceArgs, month, true) : "";
      north.hidden = !north.innerHTML;
      if (workplace && cell.__north_manual) {
        const short = Object.keys(cell.__north_manual).filter(d => workplace.places[d]?.north?.length < 3);
        if (short.length) box.querySelector("#sch-north-feedback").textContent =
          "В ЦО меньше трёх сотрудников в эти дни — " + short.join(", ") + ".";
      }
      box.querySelector("#sch-workplace-table").innerHTML = workplace
        ? roleCalendar.workplaceTable(...workplaceArgs) : "";
      const review = lineReview();
      const warning = box.querySelector("#sch-line-review");
      warning.hidden = !review.length;
      box.querySelector("#sch-line-review-summary").textContent = `Требуется пересмотр ролей (${review.length})`;
      box.querySelector("#sch-line-review-list").innerHTML = review.map((issue) => `<li>${escNow(issue.text)}</li>`).join("");
    };

    const lineDay = (day) => {
      const info = schMonthDays(month).find((x) => x.d === Number(day));
      return info && info.wd >= 1 && info.wd <= 5 && !info.holiday && !info.noShifts && flagOf(day) !== "holiday";
    };
    const computedAssignments = (day) => {
      const result = Object.fromEntries(lineCatalog().map((line) => [line.line, []]));
      if (!lineDay(day)) return result;
      if (roleMode()) return result;
      const needs = (line) => schNeedFor(line.line, month, day, line.need);
      const who = (line) => schWhoFor(line.line, month, day);
      const daily = schDayLines(emps, (e) => get(e.slug, day), needs, who);
      for (const line of SCH_LINES) {
        if (line.manual) continue;
        result[line.line] = line.shift === "2" ? daily.get(line.line).map((e) => e.slug)
          : emps.filter((e) => get(e.slug, day) === line.shift && (line.shift !== "3" || schCanThird(e))).map((e) => e.slug);
      }
      result.L3 = emps.filter((e) => schInLine(["frolov", "bolgov"], e) && ["2", "Т"].includes(get(e.slug, day))
        && !result.L0.includes(e.slug)).map((e) => e.slug);
      return result;
    };
    const inNorthOffice = (slug, day) => lineDay(day) && isWorkplaceShift(slug, day)
      && !mustRemote(slug, day) && (month < "2027-01" || currentPlaces?.[day]?.north?.includes(slug));
    const manualRole = (day, code) => cell.__manual_roles?.[day]?.includes(code);
    const assignments = (day) => {
      const saved = cell.__assignments?.[day];
      const lines = !saved ? computedAssignments(day) : Object.fromEntries(lineCatalog().map((line) => [line.line, (saved[line.line] || []).filter((slug) => {
        if (line.line === "С10" && !lineDay(day) && !manualRole(day, line.line)) return false;
        return bySlug.has(slug) || (slug === roleAi && line.line === "SV");
      })]));
      if (roleMode()) {
        if (northAutomatic() && !manualRole(day, "ЦО-С")) {
          lines["ЦО-С"] = lineDay(day) ? roleCalendar.northOwners(currentPlaces?.[day]?.north,
            emps.filter(e => !lines["ЦО-А"].includes(e.slug)), e => get(e.slug, day)) : [];
        }
        if (!manualRole(day, "RUK")) lines.RUK = lineDay(day) ? roleCalendar.fixedRoleOwner(
          emps.filter(e => SCH_WORK_CODES.has(get(e.slug, day))), "RUK") : [];
      }
      return lines;
    };
    const materializeAssignments = () => {
      if (roleMode()) cell.__role_version = 1;
      cell.__assignments = Object.fromEntries(schMonthDays(month).map((day) => [day.d, assignments(day.d)]));
    };
    const editLine = (slug, dates, lineName) => {
      if (!dates.length) return;
      const line = lineCatalog().find((item) => item.line === lineName);
      const e = bySlug.get(slug);
      if (!e && !(roleMode() && slug === roleAi && lineName === "SV")) return;
      const removing = line && dates.every((day) => assignments(day)[lineName].includes(slug));
      pushUndo();
      if (roleMode()) cell.__role_version = 1;
      cell.__assignments = cell.__assignments || {};
      for (const day of dates) {
        const next = assignments(day);
        if (roleMode()) {
          const changed = line ? [lineName] : Object.keys(next).filter(code => next[code].includes(slug));
          cell.__manual_roles ||= {};
          cell.__manual_roles[day] = [...new Set([...(cell.__manual_roles[day] || []), ...changed])];
        }
        if (!line) {
          for (const key of Object.keys(next)) next[key] = next[key].filter((id) => id !== slug);
        } else if (removing) {
          next[lineName] = next[lineName].filter(id => id !== slug);
        } else if (!next[lineName].includes(slug)) {
          next[lineName].push(slug);
        }
        cell.__assignments[day] = next;
      }
      render();
      const action = !line ? "Сняты все роли" : removing ? `Снята роль ${lineName}` : `Назначена роль ${lineName}`;
      const period = dates.length === 1 ? dates[0] : dates[0] + "–" + dates[dates.length - 1];
      const message = `${action}. ${fio(slug)} (${period}). Нажмите «Сохранить черновик».`;
      setMsg(message);
      box.querySelector("#sch-role-feedback").textContent = message;
    };
    function renderLineCalendar(head) {
      const days = schMonthDays(month);
      const tools = box.querySelector("#sch-line-tools");
      box.querySelector("#sch-role-feedback").textContent = "";
      const catalog = lineCatalog();
      if (selectedLine !== "" && !catalog.some((item) => item.line === selectedLine)) selectedLine = catalog[0].line;
      tools.innerHTML = catalog.map(({ line, title }) =>
        `<button type="button" class="sch-sym sch-line-tool" data-line="${escNow(line)}"
          title="${escNow(title || line)}">${escNow(line)}</button>`).join("")
        + '<button type="button" class="sch-sym sch-line-tool" data-line="">Снять все роли</button>';
      tools.querySelectorAll(".sch-line-tool").forEach((button) => {
        const active = button.dataset.line === selectedLine;
        button.classList.toggle("is-on", active);
        button.setAttribute("aria-pressed", String(active));
      });
      const daily = new Map(days.map((day) => [day.d, assignments(day.d)]));
      const review = lineReview();
      const publishedShifts = D.schedule?.months?.[month]?.shifts || {};
      const rows = emps.map((e) => {
        const published = publishedShifts[e.fullName] || publishedShifts[fio(e.slug)] || {};
        return `<tr><th scope="row" class="sch-name">${escNow(fio(e.slug))}</th>${days.map((day) => {
          const names = catalog.filter((line) => daily.get(day.d)[line.line].includes(e.slug)).map((line) => line.line);
          const warnings = review.filter((issue) => issue.day === day.d && issue.slugs.includes(e.slug));
          const shift = get(e.slug, day.d);
          const approvedDayoff = published[day.d]?.approvedDayoff;
          const absenceCode = approvedDayoff ? "В" : SCH_DAY_OFF.has(shift) ? shift
            : !shift && onVacation(e, day.d) ? "О" : "";
          const absence = approvedDayoff ? "Подтверждённый отгул" : SCH_DAY_OFF.get(absenceCode);
          const ordinaryDayOff = absenceCode === "В" && !approvedDayoff;
          const shortAbsence = approvedDayoff || ["X", "Х", "НВ"].includes(absenceCode) ? "Отгул" : absence;
          const info = [absence, ...warnings.map((issue) => issue.text)].filter(Boolean);
          const label = [absence, names.join(", ") || "роли не назначены"].filter(Boolean).join("; ");
          const roleLabels = names.map((name) => `<span>${escNow(name)}</span>`).join("");
          const absenceLabel = absence
            ? `<span class="sch-role-absence-mark" aria-hidden="true">${escNow(absenceCode)} · ${escNow(shortAbsence)}</span>` : "";
          return `<td><button type="button" class="sch-line-cell${warnings.length ? " sch-line-review" : ""}${absence
              ? ordinaryDayOff ? " sch-role-day-off" : " sch-role-absence" : ""}"
            title="${escNow(info.join("; "))}" data-slug="${escNow(e.slug)}" data-day="${day.d}"
            aria-label="${escNow(fio(e.slug))}, ${day.d}: ${escNow(label)}${warnings.length ? "; требуется пересмотр ролей" : ""}">
            ${absenceLabel}${roleLabels || (absence ? "" : "—")}</button></td>`;
        }).join("")}</tr>`;
      }).join("");
      const host = box.querySelector("#sch-line-calendar");
      host.innerHTML = `<table class="sch-table sch-assignment-table"><thead><tr><th scope="col" class="sch-name">ФИО</th>${head}
        </tr></thead><tbody>${rows}</tbody></table>`;
      const buttons = Array.from(host.querySelectorAll(".sch-line-cell"));
      if (roleHover) highlightRoleCell(buttons.find((button) =>
        button.dataset.slug === roleHover.slug && button.dataset.day === roleHover.day));
      buttons.forEach((button) => button.addEventListener("click", () => {
        const week = schWorkingWeeks(month).find((w) => String(w.monday) === fillPeriod);
        editLine(button.dataset.slug, week ? week.days : [Number(button.dataset.day)], selectedLine);
      }));
      const weeks = schWorkingWeeks(month);
      const date = (day) => String(day).padStart(2, "0") + "." + month.slice(5);
      box.querySelector("#sch-line-summary").innerHTML = `<table class="sch-table sch-line-summary">
        <caption>Роли по рабочим неделям</caption><thead><tr><th scope="col">Роль</th>${weeks.map((week) =>
          `<th scope="col">${date(week.days[0])}–${date(week.days[week.days.length - 1])}</th>`).join("")}</tr></thead>
        <tbody>${catalog.map((line) => `<tr><th scope="row">${escNow(line.line)}</th>${weeks.map((week) => {
          const groups = new Map();
          for (const day of week.days) {
            const names = daily.get(day)[line.line].map(fio).sort().join(", ") || "—";
            if (!groups.has(names)) groups.set(names, []);
            groups.get(names).push(day);
          }
          return `<td>${Array.from(groups, ([names, dates]) => `<div>${escNow(names)}${groups.size > 1
            ? ` <span class="staff-hint">(${dates.join(", ")})</span>` : ""}</div>`).join("") || "—"}</td>`;
        }).join("")}</tr>`).join("")}</tbody></table>`;
    }

    function lineReview() {
      const issues = [];
      for (const day of schMonthDays(month)) {
        const lines = assignments(day.d);
        const add = (line, slugs, text) => issues.push({ day: day.d, line, slugs, text: `${day.d}-е: ${text}` });
        if (!lineDay(day.d)) {
          if (roleMode()) for (const [code, members] of Object.entries(lines)) {
            if (members.length) add(code, members, `${code} назначена в нерабочий день`);
          }
          continue;
        }
        if (roleMode()) {
          for (const slug of lines["ЦО-С"]) {
            if (!inNorthOffice(slug, day.d)) add("ЦО-С", [slug], `${fio(slug)} на ЦО-С вне офиса Северодвинска`);
          }
          if (manualRole(day.d, "RUK")) {
            const expected = roleCalendar.fixedRoleOwner(emps.filter(e => SCH_WORK_CODES.has(get(e.slug, day.d))), "RUK");
            if (expected.join() !== lines.RUK.join()) add("RUK", lines.RUK, "RUK отличается от автоматического назначения");
          }
          for (const role of lineCatalog()) {
            const members = lines[role.line];
            const valid = members.filter((slug) => roleEligible(role, slug, day.d, lines));
            for (const slug of members.filter((id) => !valid.includes(id))) {
              add(role.line, [slug], roleCalendar.roleConflict(bySlug.get(slug), role.line, lines) || `${fio(slug)} на ${role.line}: проверьте смену`);
            }
            const need = schNeedFor(role.line, month, day.d, role.need);
            if (role.line === "ЦО-С" && northAutomatic() && valid.length < 2)
              add(role.line, [], "ЦО-С — ниже минимума 2, в офисе " + valid.length);
            else if (valid.length < need && !(role.line === "ЦО-С" && northAutomatic())) add(role.line, [], `${role.line} — ${valid.length} из ${need}`);
            if (role.max && members.length > role.max) add(role.line, members, `${role.line} — больше ${role.max} сотрудников`);
          }
          continue;
        }
        const third = thirdLineName();
        for (const e of emps) {
          const owned = SCH_LINES.filter((line) => lines[line.line].includes(e.slug)).map((line) => line.line);
          const value = get(e.slug, day.d);
          if (value === "3" && !owned.includes(third)) add(third, [e.slug], `${fio(e.slug)} — смена 3 без ${third}`);
          if (value !== "3" && owned.includes(third)) add(third, [e.slug], `${fio(e.slug)} — ${third} без смены 3`);
          if (value === "3" && !schCanThird(e)) add(third, [e.slug], `${fio(e.slug)} — ручное исключение из допуска к 3-й смене`);
          for (const name of owned) {
            if ((value === "3" && name !== third) || !SCH_WORK_CODES.has(value)) {
              add(name, [e.slug], `${fio(e.slug)} на ${name}: проверьте соответствие смене «${value || "пусто"}»`);
            }
          }
          if (SCH_WORK_CODES.has(value) && !owned.length && !schInLine(["yakovlev", "яковлев", "cb3d9562760a"], e)) add("", [e.slug], `${fio(e.slug)} — рабочая смена без назначенных линий`);
        }
        for (const line of SCH_LINES) {
          const valid = lines[line.line].filter((slug) => SCH_WORK_CODES.has(get(slug, day.d))
            && (line.line === third ? get(slug, day.d) === "3" : get(slug, day.d) !== "3"));
          const need = schNeedFor(line.line, month, day.d, line.need);
          if (valid.length < need) add(line.line, [], `${line.line} — ${valid.length} из ${need}`);
        }
      }
      return issues;
    }

    /* отпуска месяца с ВрИО: кто замещает */
    function renderVacs() {
      const hostV = box.querySelector("#sch-vac");
      if (!hostV) return;
      if (!vacations.length) { hostV.innerHTML = ""; return; }
      const rows = vacations.map((v) => `<div class="staff-dev-row">
          <b>${escNow(fio(v.emp_slug))}</b>
          <span>${v.from_day}–${v.to_day}</span>
          <span class="staff-hint">${escNow(v.raw || "")}</span>
        </div>`).join("");
      hostV.innerHTML = `<div class="sch-lines-head"><b>Отпуска месяца</b>
        <span class="staff-hint">из графика отпусков Confluence, ВрИО — кто замещает</span></div>
        <div class="staff-dev-list">${rows}</div>`;
    }

    /* линии на выбранный день: кто стоит и хватает ли людей по нормам */
    let linesDay = 1;
    function renderLines() {
      const hostL = box.querySelector("#sch-lines");
      if (!hostL) return;
      const day = Number(linesDay) || 1;
      const dayKey = schDateKey(month, day);
      const assigned = assignments(day);
      const rows = lineCatalog().map((line) => {
        const allMode = linesWeek === "all";
        const allRule = (SCH_LINE_NEED.all || {})[line.line];
        const allObj = (allRule && typeof allRule === "object") ? allRule : (allRule != null ? { need: Number(allRule) } : {});
        const ids = assigned[line.line] || [];
        const on = ids.map((slug) => slug === roleAi ? { slug } : bySlug.get(slug)).filter(Boolean);
        const pool = roleMode() ? [
          ...emps,
          ...(line.line === "SV" ? [{ slug: roleAi }] : []),
        ] : line.manual ? emps : line.who ? emps.filter((e) => schInLine(line.who, e) || on.includes(e)) : emps.filter(schCanThird);
        const autoNorth = northAutomatic() && line.line === "ЦО-С";
        const need = autoNorth ? 3 : allMode
          ? (allObj.need != null ? Number(allObj.need) : Number(line.need))
          : schNeedFor(line.line, month, day, line.need, linesWeek);
        const ok = on.length >= (autoNorth ? 2 : need) && (!line.max || on.length <= line.max);
        const chips = pool.map((e) => {
          const active = ids.includes(e.slug);
          const assigned = active;
          return `<button type="button" class="sch-who${active ? " is-on" : ""}${assigned ? " is-assigned" : ""}"
                    data-line="${escNow(line.line)}" data-slug="${escNow(e.slug)}"
                    title="${escNow(fio(e.slug))}${assigned ? " · назначен на роль" : ""}">${assigned ? '<span aria-hidden="true">✓ </span>' : ""}${escNow(fio(e.slug))}</button>`;
        }).join("");
        return `<div class="staff-dev-row sch-line-row">
          <b>${escNow(line.line)}</b>
          <span class="${ok ? "sch-ok" : "sch-bad"}">${on.length} из ${need}${autoNorth ? (on.length === 2 ? " · минимум" : on.length < 2 ? " · ниже минимума" : "") : ""}</span>
          ${autoNorth ? (manualRole(day, line.line)
            ? `<button type="button" class="btn" id="sch-north-auto">Вернуть состав ЦО на день ${day}</button>`
            : '<span class="staff-hint">По составу ЦО · минимум 2</span>') : `<label class="sch-need-wrap" title="Сколько человек нужно на роли в этот день">
            <input class="sch-need" type="number" min="0" max="${line.max || 9}" step="1"
                   data-line="${escNow(line.line)}" data-scope="${linesWeek === "all" ? "all" : linesWeek === "day" ? dayKey : "week:" + linesWeek}"
                   value="${need}" aria-label="Норма ${escNow(line.line)}">
          </label>`}
          <span class="sch-who-list">${chips || '<span class="staff-hint">нет списка</span>'}</span>
        </div>`;
      }).join("");
      const weekOpts = ["day", "all", "1", "2", "3", "4", "5", "6"]
        .map((w) => `<option value="${w}"${String(w) === String(linesWeek) ? " selected" : ""}>${w === "day" ? "этот день" : (w === "all" ? "все недели" : "неделя " + w)}</option>`)
        .join("");
      hostL.innerHTML = `<div class="sch-lines-head">
          <b>Роли на день</b>
          <label class="poll-inline">День <input id="sch-lines-day" type="number" min="1" max="31" value="${day}"></label>
          <label class="poll-inline">Правило <select id="sch-lines-week">${weekOpts}</select></label>
          <span class="staff-hint">число и фамилии можно менять: «этот день» — правка только на дату</span>
        </div>
        <div class="staff-dev-list">${rows}</div>`;
      hostL.querySelector("#sch-north-auto")?.addEventListener("click", () => {
        if (!northAutomatic() || !manualRole(day, "ЦО-С")) return;
        pushUndo();
        cell.__manual_roles[day] = cell.__manual_roles[day].filter(code => code !== "ЦО-С");
        render();
        setMsg(`На ${day}-е восстановлен состав ЦО. Нажмите «Сохранить черновик».`);
      });
      const inp = hostL.querySelector("#sch-lines-day");
      if (inp) inp.addEventListener("change", () => { linesDay = Number(inp.value) || 1; render(); });
      const wk = hostL.querySelector("#sch-lines-week");
      if (wk) wk.addEventListener("change", () => { linesWeek = wk.value; render(); });
      hostL.querySelectorAll(".sch-need").forEach((inpN) => {
        inpN.addEventListener("change", () => {
          const line = inpN.dataset.line;
          const scope = inpN.dataset.scope;
          const val = Math.max(0, Math.min(Number(inpN.max) || 9, Number(inpN.value) || 0));
          pushUndo();
          schSetRule(line, scope, { need: val });
          render();
          setMsg(`Норма ${line} (${schScopeName(scope)}): ${val}. Не забудь «Сохранить черновик»`);
        });
      });
      hostL.querySelectorAll(".sch-who").forEach((btn) => {
        btn.addEventListener("click", () => {
          const line = btn.dataset.line;
          const slug = btn.dataset.slug;
          const dates = schMonthDays(month).filter((date) => lineDay(date.d) &&
            (linesWeek === "all" || (linesWeek === "day" ? date.d === day : schWeekOf(month, date.d) === Number(linesWeek))))
            .map((date) => date.d);
          editLine(slug, dates, line);
        });
      });
    }

    /* отпуска из базы (заполняет агент из страницы отпусков Confluence) */
    let vacations = [];
    let flags = [];   // отметки дней: {day, kind: short|holiday}
    const flagsFor = async (m) => (await A.flagsGet(m))?.list || [];
    const flagOf = (d) => (flags.find((f) => Number(f.day) === Number(d)) || {}).kind || "";
    const vacationsFor = async (m) => (await A.vacationsGet(m))?.list || [];
    const onVacation = (e, d) => vacations.some((v) => (v.emp_slug === e.slug || v.emp_slug === e.alias)
      && d >= v.from_day && d <= v.to_day);

    /* проверка норм линий по текущей таблице */
    const checkNorms = () => {
      const days = schMonthDays(month);
      if (roleMode()) {
        const issues = lineReview();
        setMsg(issues.length ? `Замечаний по ролям: ${issues.length}` : "Нормы ролей соблюдены");
        return;
      }
      const bad = [];
      for (const day of days) {
        const dayLines = assignments(day.d);
        for (const line of SCH_LINES) {
          if (line.manual) continue;
          for (const slug of dayLines[line.line]) {
            const e = bySlug.get(slug);
            if (!lineDay(day.d) || !schLineMatches(line, get(slug, day.d))) {
              bad.push(`${day.d}-е: ${fio(slug)} на ${line.line} — ручное назначение отличается от обычной смены линии`);
            }
            if (line.who && !schInLine(line.who, e)) bad.push(`${day.d}-е: ${fio(slug)} на ${line.line} — вне обычного состава`);
          }
        }
        for (const slug of dayLines["L1.1"].filter((id) => dayLines["L2.1"].includes(id))) {
          bad.push(`${day.d}-е: ${fio(slug)} совмещает L1.1 и L2.1 вручную`);
        }
        for (const e of emps.filter((e) => get(e.slug, day.d) === "3" && !schCanThird(e))) {
          bad.push(`${day.d}-е: ${fio(e.slug)} не допущен к L1.2 (3-я смена)`);
        }
        if (day.noShifts || flagOf(day.d) === "holiday") continue;
        const weekend = day.wd === 0 || day.wd === 6 || day.holiday;
        if (weekend) continue;   // в выходные нормы линий не действуют
        const needFor = (line) => schNeedFor(line.line, month, day.d, line.need);
        for (const line of SCH_LINES) {
          const have = dayLines[line.line].length;
          const need = needFor(line);
          if (have < (northAutomatic() && line.line === "ЦО-С" ? 2 : need)) bad.push(`${day.d}-е: ${line.line} — ${have} из ${need}`);
        }
      }
      report = bad;
      render();
      setMsg(bad.length ? `Нарушений норм: ${bad.length}` : "Нормы линий соблюдены");
    };

    const autoBuild = async () => {
      const selected = box.querySelector("#sch-month").value || nextMonth;
      if (selected !== month && !await onLoad()) return;
      if (selected !== month || selected !== (box.querySelector("#sch-month").value || nextMonth)) return;

      const [year, monthNumber] = month.split("-").map(Number);
      const previousMonth = isoOf(new Date(year, monthNumber - 2, 1));
      const previousDays = schMonthDays(previousMonth);
      const days = schMonthDays(month);
      const overlap = (days[0].wd + 6) % 7;
      const hasRules = selected === "2027-01";
      const [poll, previous, vacationRes, flagRes, rulesRes] = await Promise.all([
        A.pollSummary("p-" + selected),
        A.scheduleGet(previousMonth),
        A.vacationsGet(selected),
        A.flagsGet(selected),
        hasRules ? A.profileGet("__schedule_rules_" + selected) : null,
      ]);
      if (month !== selected || selected !== (box.querySelector("#sch-month").value || nextMonth)) return;
      if (!poll?.ok) { setMsg("Не удалось загрузить пожелания. График не изменён."); return; }
      if (!vacationRes?.ok || !flagRes?.ok) {
        setMsg("Не удалось загрузить отпуска или отметки дней. График не изменён.");
        return;
      }
      const previousCell = previous?.schedule?.cell;
      const previousSource = D.schedule?.months?.[previousMonth]?.shifts;
      if (!previous?.ok && !previousSource) {
        setMsg("Не удалось загрузить график прошлого месяца. График не изменён.");
        return;
      }

      const byAnswer = new Map((poll.list || []).map((r) => [r.emp_slug, r.answers || {}]));
      const rules = rulesRes?.payload?.autoRules;
      if (hasRules && (!rulesRes?.ok || rules?.month !== selected || !Array.isArray(rules.fixed))) {
        setMsg("Не удалось загрузить индивидуальные условия месяца. График не изменён.");
        return;
      }
      const rule = e => rules?.people?.[e.slug] || {};
      const originalAnswer = e => byAnswer.get(e.slug) || byAnswer.get(e.alias) || {};
      const overrides = new Map(emps.map(e => {
        const a = originalAnswer(e);
        const { allowWeekend, maximum, leave } = rule(e);
        return [e.slug, { ...a, weekend_none: allowWeekend ? false : a.weekend_none,
          weekend_max: Math.min(a.weekend_max ?? Infinity, maximum ?? Infinity),
          off_dates: leave ? [...(a.off_dates || []), leave] : a.off_dates }];
      }));
      const putAuto = (slug, day, value) => {
        if (!lineDay(day) && (value === "X" || (!schCanWeekend(bySlug.get(slug)) && SCH_WORK_CODES.has(value)))) value = "В";
        put(slug, day, value);
      };
      const answer = (e) => overrides.get(e.slug) || {};
      const prioritySlug = cell.__wishPriority || "";
      const priority = emps.find((e) => e.slug === prioritySlug);
      const isPriority = (e) => e === priority;
      const wishesWeekend = (e, d) => !answer(e).weekend_none
        && (answer(e).weekend_dates || []).map(Number).includes(d);
      const offDay = (e, d) => (answer(e).off_dates || []).map(Number).includes(d);
      const consec = new Map();
      const load = new Map();
      const lastShift = new Map();
      const weekendUsed = new Map();
      const lastWeekend = new Map();
      const weeklyThird = new Map();
      const shiftHistory = new Map();
      const carried = new Map();
      const increment = (map, slug) => map.set(slug, (map.get(slug) || 0) + 1);
      const nightOnly = (e) => schInLine(["zavyalov"], e);
      const dayOnly = (e) => schInLine(["frolov", "bolgov"], e);
      const recordShift = (e, shift) => {
        increment(shiftHistory, `${e.slug}:${shift}`);
        if (SCH_KIND[shift] === "week" || shift === "2Р" || shift === "3Р") increment(weekendUsed, e.slug);
      };

      for (const e of emps) {
        const importedName = (D.schedule?.people || []).find((p) => p.slug === e.slug || p.slug === e.alias)?.fio;
        const row = previousCell?.[e.slug] || previousCell?.[e.alias];
        const imported = previousSource?.[importedName] || previousSource?.[e.fullName] || previousSource?.[e.fio];
        for (const day of previousDays) {
          const sym = String((row ? row[day.d] : imported?.[day.d]?.sym) || "");
          const sameWeek = day.d > previousDays.length - overlap;
          if (SCH_SHIFT_CODES.has(sym)) recordShift(e, sym);
          if (["I", "II", "III", "1!", "2!", "2Р", "3Р"].includes(sym)) lastWeekend.set(e.slug, day.d - previousDays.length);
          if (sym === "Я") lastWeekend.set(e.slug, day.d - previousDays.length);
          if (SCH_SHIFT_CODES.has(sym) || sym === "Д" || sym === "Я") increment(consec, e.slug);
          else consec.set(e.slug, 0);
          if (sameWeek && day.wd >= 1 && day.wd <= 5 && !day.holiday && ["1", "2", "3"].includes(sym)) {
            carried.set(e.slug, sym);
          }
        }
      }

      const previousVacations = vacations, previousFlags = flags;
      const rejectPlan = reason => {
        vacations = previousVacations;
        flags = previousFlags;
        setMsg("График не изменён. " + reason);
      };
      vacations = vacationRes.list || [];
      flags = flagRes.list || [];


      const assign = (e, day, shift) => {
        putAuto(e.slug, day.d, shift);
        increment(load, e.slug);
        recordShift(e, shift);
        if (SCH_KIND[shift] === "week") lastWeekend.set(e.slug, day.d);
        lastShift.set(e.slug, day.d);
      };
      const byLoad = (a, b) => (load.get(a.slug) || 0) - (load.get(b.slug) || 0)
        || (lastShift.get(a.slug) || 0) - (lastShift.get(b.slug) || 0);
      const byShift = (shift) => (a, b) =>
        (shiftHistory.get(`${a.slug}:${shift}`) || 0) - (shiftHistory.get(`${b.slug}:${shift}`) || 0)
        || (weekendUsed.get(a.slug) || 0) - (weekendUsed.get(b.slug) || 0) || byLoad(a, b);
      const hasRoom = (e) => (consec.get(e.slug) || 0) < 6;
      const l0Q = ["frolov", "bolgov"];
      const roleLoad = new Map();
      // Решаем задачу после заполнения всех смен, когда известна доступность на неделю.
      const planRoleWeek = (week) => {
        const dates = week.days.filter(lineDay);
        if (!dates.length) return;
        const roles = lineCatalog();
        const previousRoles = week.monday <= 0 && previousDays.slice(-overlap).reverse()
          .map(({ d }) => previousCell?.__assignments?.[d])
          .find(row => row && Object.values(row).some(ids => ids.length));
        const result = cell.__assignments ||= {};
        const used = new Map();
        for (const day of dates) {
          const shift = e => get(e.slug, day);
          const fixed = roleCalendar.fixedRoleAssignments(emps, selected, day, shift,
            e => SCH_WORK_CODES.has(shift(e)), true, [], currentPlaces?.[day]?.north);
          result[day] = Object.assign(Object.fromEntries(roles.map(({ line }) => [line, []])), fixed);
          used.set(day, new Set(Object.values(fixed).flat()));
        }
        const need = (role, day) => schNeedFor(role.line, selected, day, role.need);
        for (const code of ["TN", "SV", "UPR", "ЦО-А", "OLD", "ALL"]) {
          const role = roles.find(item => item.line === code);
          const carried = previousRoles?.[code] || [];
          const allowed = (e, day) => {
            if (!roleEligible(role, e.slug, day, result[day])) return false;
            if (code === "TN") return schInLine(["bolgov", "melnikov", "eliseev"], e)
              && get(e.slug, day) === "2" && answer(e).tania !== false;
            return code === "SV" || code === "UPR" || !used.get(day).has(e.slug);
          };
          const targets = new Map(dates.map(day => [day, code === "ALL" ? role.max
            : Math.min(role.max || 1, need(role, day))]));
          const sv = roles.find(item => item.line === "SV");
          const office = roles.find(item => item.line === "ЦО-А");
          const officeAvailable = (e, day) => !used.get(day).has(e.slug)
            && roleEligible(office, e.slug, day, result[day]);
          const candidates = emps.map(e => ({
            e, days: dates.filter(day => targets.get(day) && allowed(e, day)),
            blocksSV: code === "TN" && schInLine(["bolgov", "болгов"], e) && dates.some(day =>
              need(sv, day) && allowed(e, day) && !emps.some(other => other !== e && roleEligible(sv, other.slug, day))),
            carry: carried.includes(e.slug) || !!e.alias && carried.includes(e.alias),
            blocksOffice: code === "TN" && dates.some(day => need(office, day)
              && allowed(e, day) && officeAvailable(e, day)
              && !emps.some(other => other !== e && officeAvailable(other, day))),
            load: roleLoad.get(code + e.slug) || 0,
          })).filter(c => c.days.length);
          candidates.sort((a, b) => Number(a.blocksSV) - Number(b.blocksSV)
            || Number(a.blocksOffice) - Number(b.blocksOffice)
            || Number(b.carry) - Number(a.carry) || b.days.length - a.days.length
            || a.load - b.load || byLoad(a.e, b.e));
          // Один порядок на все дни. При отсутствии основного берём следующего только на его даты.
          for (const day of dates) {
            const count = targets.get(day);
            const team = candidates.filter(c => c.days.includes(day)).slice(0, count);
            for (const { e } of team) {
              result[day][code].push(e.slug);
              if (code !== "UPR") used.get(day).add(e.slug);
              increment(roleLoad, code + e.slug);
            }
            if (code !== "ALL" && count && team.length) {
              const primary = candidates.slice(0, count);
              const missing = primary.filter(c => !c.days.includes(day));
              const substitutes = team.filter(c => !primary.includes(c));
              substitutes.forEach(({ e }, i) => {
                const absent = missing[i].e.slug;
                const reason = !SCH_WORK_CODES.has(get(absent, day)) || code === "TN"
                  ? "смена " + (get(absent, day) || "не назначена") : "занят на другой роли";
                report.push(`${day}-е: ${code} — ${fio(e.slug)} заменяет ${fio(absent)} (${reason}).`);
              });
            }
          }
        }
        for (const day of dates) {
          for (const role of roles) {
            const count = result[day][role.line].length;
            const required = need(role, day);
            if (count < required) report.push(`${day}-е: ${role.line} — ${count} из ${required}`);
          }
        }
      };

      const weekdays = new Set(days.filter(day => lineDay(day.d)).map(day => day.d));
      const weekendSlots = days.filter(day => !day.noShifts && flagOf(day.d) !== "holiday"
        && (day.holiday || day.wd === 0 || day.wd === 6))
        .flatMap(day => window.OTP_CALENDAR.weekendSlots(selected, day.d)
          .map(([time, shift]) => ({ d: day.d, time, shift })));
      for (const { day, time, id } of rules?.fixed || []) {
        const slot = weekendSlots.find(s => s.d === day && s.time === time);
        if (!slot || slot.fixed || !id) return rejectPlan("Проверьте закрепление на " + day + "-е.");
        slot.fixed = id;
      }
      for (const [id, { leave, makeup }] of Object.entries(rules?.people || {})) {
        const person = emps.find(e => e.slug === id);
        if (!person) return rejectPlan("Проверьте состав сотрудников.");
        if (!leave && !makeup) continue;
        if (!weekdays.has(leave) || !weekendSlots.some(s => s.d === makeup) ||
            !schCanWeekend(person) || offDay(person, makeup) || onVacation(person, makeup) || onVacation(person, leave)) {
          return rejectPlan("Проверьте даты отгула и отработки для " + fio(id));
        }
      }
      const plannedWeekends = schPlanWeekends({
        slots: weekendSlots, priority: prioritySlug,
        previous: e => weekendUsed.get(e.id) || 0,
        forcedWork: (e, d) => weekdays.has(d)
          && !offDay(e.person, d) && !onVacation(e.person, d),
        team: emps.map(person => {
          const a = answer(person);
          const limit = value => Number.isInteger(value) && value >= 0 ? value : Infinity;
          return {
            person, id: person.slug, carried: consec.get(person.slug) || 0,
            preference: a.weekend_preference === "more" ? 1 : a.weekend_preference === "less" ? -1 : 0,
            makeup: rule(person).makeup, extraTime: rule(person).extraTime,
            none: !!a.weekend_none, target: limit(a.weekend_target), max: limit(a.weekend_max),
            wishes: new Map((a.weekend_dates || []).map(d => [Number(d), schWeekendTime(a, d)])),
            block: ({ d, shift }) => {
              if (!schCanWeekend(person)) return "нет допуска";
              if (Math.abs(d - rule(person).makeup) <= 1) return "отработка в этот или соседний день";
              if (onVacation(person, d)) return "отпуск";
              if (offDay(person, d)) return "обязательный выходной";
              if (d === 1 && lastWeekend.get(person.slug) === 0) return "смена в конце прошлого месяца";
              if (nightOnly(person) && !["I", "1!"].includes(shift)) return "только 05:00";
              return "";
            },
          };
        }),
      });
      if (plannedWeekends.error) return rejectPlan(plannedWeekends.error);
      const thirdRows = new Map();
      if (selected >= "2027-01") {
        const weeks = new Map();
        for (const { d, wd } of days.filter(x => weekdays.has(x.d))) {
          const start = d - ((wd + 6) % 7);
          if (!weeks.has(start)) weeks.set(start, []);
          weeks.get(start).push(d);
        }
        const team = plannedWeekends.team.filter(e => schCanThird(e.person)).map(e => {
          const a = answer(e.person), work = new Set();
          let streak = e.carried;
          for (const { d } of days) {
            const working = e.booked.has(d) || e.makeup === d ||
              (weekdays.has(d) && !onVacation(e.person, d) && !offDay(e.person, d));
            if (working && streak < 6) { work.add(d); streak++; }
            else streak = 0;
          }
          return { person: e.person, work, none: !!a.third_none,
            wishes: new Set((a.third_weeks || []).map(Number)),
            continues: carried.get(e.id) === "3", history: shiftHistory.get(e.id + ":3") || 0 };
        });
        const third = schPlanThirdWeeks({ weeks, team, fixed: rules?.thirdWeeks || {}, priority });
        if (third.error) return rejectPlan(third.error);
        for (const row of third.rows) {
          thirdRows.set(row.start, row);
          weeklyThird.set(row.start, row.choice ? [row.choice.member.person] : []);
        }
      }
      pushUndo();
      const exchangeRevision = cell.__exchange_revision;
      cell = priority ? { __wishPriority: priority.slug } : {};
      if (exchangeRevision) cell.__exchange_revision = exchangeRevision;
      if (selected >= "2027-01" && overlap > 0 && overlap < 5 && previousCell?.__workplaces) {
        const tail = previousDays.slice(-overlap).map(({ d }) => previousCell.__workplaces[d]?.north)
          .filter(Array.isArray);
        const remaining = workplacePeople.filter(({ name, id }) => roleCalendar.northRank(name) >= 0
          && tail.every(row => row.length === 3 && !row.includes(id)));
        if (tail.length && remaining.length === 1) cell.__northCarry = remaining[0].id;
      }
      if (selected >= "2026-12") cell.__role_version = 1;
      report = [];
      if (priority) {
        report.push(`Приоритет пожеланий — ${fio(priority.slug)}.`);
        if (!byAnswer.has(priority.slug) && !byAnswer.has(priority.alias)) {
          report.push(`${fio(priority.slug)} — ответы на опрос отсутствуют, приоритетные пожелания не заданы.`);
        }
      }
      remoteAnswers = pollRemoteAnswers(poll.list);
      if (overlap && !previousCell && !previousSource) report.push("График прошлого месяца отсутствует. Переходная неделя собрана по доступным пожеланиям.");
      for (const day of days) {
        const januaryClosure = selected.endsWith("-01") && day.d <= 2;
        const noShifts = day.noShifts || flagOf(day.d) === "holiday";
        const dec31 = selected.endsWith("-12") && day.d === 31;
        const weekend = day.wd === 0 || day.wd === 6 || day.holiday;
        const transition = overlap && day.d <= 7 - overlap;
        for (const e of emps) {
          if (januaryClosure) put(e.slug, day.d, "X");
          else if (rule(e).leave === day.d) put(e.slug, day.d, "НВ");
          else if (rule(e).makeup === day.d) assign(e, day, "Я");
          else putAuto(e.slug, day.d, onVacation(e, day.d) ? "О" : offDay(e, day.d) ? "X" : "В");
        }
        const available = (e) => get(e.slug, day.d) === "В" && !offDay(e, day.d) && hasRoom(e);

        if (!noShifts && weekend) {
          for (const slot of weekendSlots.filter(s => s.d === day.d)) {
            const e = slot.owner;
            const label = day.d + "-е: выходная смена " + slot.time;
            if (!e || !available(e.person)) {
              report.push(label + " — нет доступного сотрудника");
              continue;
            }
            assign(e.person, day, slot.shift);
            if (slot.fixed && !plannedWeekends.wanted(e, slot)) {
              report.push(label + " — закреплено руководителем: " + fio(e.id));
            } else if (!plannedWeekends.wanted(e, slot)) {
              report.push(label + (e.none ? " — вопреки просьбе без смен: " : " — назначен без пожелания: ") + fio(e.id));
            }
          }
          if (!dec31 && !(selected === "2027-01" && day.d <= 10) && day.wd === 0) {
            const queue = l0Q;
            const index = queue.findIndex((slug) => emps.some((e) => schInLine([slug], e) && available(e)
              && (day.wd !== 6 || answer(e).tania !== false)));
            if (index !== -1) {
              const e = emps.find((emp) => schInLine([queue[index]], emp));
              putAuto(e.slug, day.d, day.wd === 6 ? "Т" : "Ср");
              queue.push(...queue.splice(0, index + 1));
            }
          }
        } else if (!noShifts && !weekend) {
          const eligible = (e) => available(e);
          const eligibleDay = (e) => eligible(e) && !nightOnly(e);
          const needFor = (line) => schNeedFor(line.line, selected, day.d, line.need);
          const whoFor = (line) => schWhoFor(line.line, selected, day.d);
          const weekStart = day.d - ((day.wd + 6) % 7);
          const wantThird = (e) => schCanThird(e) && !answer(e).third_none && ((transition && carried.get(e.slug) === "3")
            || (answer(e).third_weeks || []).map(Number).includes(weekStart));
          const line22 = SCH_LINES.find((line) => line.line === "L2.2");
          const reserved22 = (date) => !roleMode() && line22.who.map((slug) => emps.find((e) => schInLine([slug], e)
            && !onVacation(e, date) && !offDay(e, date))).find(Boolean);
          if (!weeklyThird.has(weekStart)) {
            const workdays = days.filter((x) => x.d >= day.d && x.d < weekStart + 7
              && x.wd >= 1 && x.wd <= 5 && !x.holiday && !x.noShifts && flagOf(x.d) !== "holiday");
            const canThird = (e, date) => !onVacation(e, date) && !offDay(e, date) && reserved22(date) !== e;
            const decemberLastWeek = selected === "2026-12" && workdays.some((x) => x.d >= 28);
            const pinned = (e) => decemberLastWeek && schInLine(["b778327bcb2f", "vtorygin", "вторыгин"], e);
            const candidates = emps.filter(schCanThird)
              .sort((a, b) => Number(pinned(b)) - Number(pinned(a))
                || Number(isPriority(b) && wantThird(b)) - Number(isPriority(a) && wantThird(a))
                || Number(isPriority(a) && answer(a).third_none) - Number(isPriority(b) && answer(b).third_none)
                || workdays.filter((x) => canThird(b, x.d)).length - workdays.filter((x) => canThird(a, x.d)).length
                || Number(transition && carried.get(b.slug) === "3") - Number(transition && carried.get(a.slug) === "3")
                || Number(wantThird(b)) - Number(wantThird(a)) || byShift("3")(a, b));
            const need = roleMode() ? 1 : Math.max(1, ...workdays.map((x) => schNeedFor(thirdLineName(), selected, x.d, 1)));
            weeklyThird.set(weekStart, candidates.filter((e) => workdays.some((x) => canThird(e, x.d))).slice(0, need));
          }
          const thirdTeam = weeklyThird.get(weekStart);
          const weekPlan = thirdRows.get(weekStart);
          const line22Candidates = line22.who.map((key) => emps.find((e) => schInLine([key], e) && eligibleDay(e))).filter(Boolean);
          for (const e of line22Candidates.slice(0, roleMode() ? 0 : needFor(line22))) assign(e, day, "2");
          const firstCandidates = emps.filter((e) => eligible(e) && !dayOnly(e) && !thirdTeam.includes(e)).sort(byShift("1"));
          const firstRegular = firstCandidates.find((e) => transition && carried.get(e.slug) === "1")
            || firstCandidates.find(nightOnly);
          const first = firstRegular || firstCandidates.find((e) => !wantThird(e)) || firstCandidates[0];
          if (first) {
            assign(first, day, "1");
            if (!firstRegular) report.push(`${day.d}-е: смена «1» — назначен на замену: ${fio(first.slug)}`);
          } else {
            report.push(`${day.d}-е: смена «1» — нет доступного сотрудника`);
          }

          let thirdCount = 0;
          for (const e of thirdTeam.filter(eligibleDay)) {
            assign(e, day, "3");
            thirdCount++;
            if (!weekPlan && !wantThird(e)) report.push(`${day.d}-е: 3-я смена — назначен без пожелания: ${fio(e.slug)} (на рабочую неделю)`);
          }
          if (thirdCount < thirdTeam.length) {
            const candidates = emps.filter((e) => eligibleDay(e) && schCanThird(e))
              .sort((a, b) => Number(isPriority(b) && wantThird(b)) - Number(isPriority(a) && wantThird(a))
                || Number(isPriority(a) && answer(a).third_none) - Number(isPriority(b) && answer(b).third_none)
                || (weekPlan ? Number(wantThird(b)) - Number(wantThird(a))
                  || Number(!!answer(a).third_none) - Number(!!answer(b).third_none) : 0)
                || byShift("3")(a, b));
            for (const third of candidates.slice(0, thirdTeam.length - thirdCount)) {
              assign(third, day, "3");
              thirdCount++;
              report.push(`${day.d}-е: 3-я смена — замена отсутствующего сотрудника недели: ${fio(third.slug)}`);
            }
          }

          if (transition) {
            for (const e of emps.filter((e) => carried.get(e.slug) === "2" && eligibleDay(e))) assign(e, day, "2");
          }
          for (const e of emps.filter(eligibleDay)) assign(e, day, "2");
          if (!roleMode()) {
            const dayLines = schDayLines(emps, (e) => get(e.slug, day.d), needFor, whoFor, eligibleDay,
              (e) => assign(e, day, "2"), byLoad);
            for (const line of SCH_LINES.filter((x) => x.shift === "2")) {
              const count = dayLines.get(line.line).length;
              if (count < needFor(line)) report.push(`${day.d}-е: ${line.line} — недобор (${count} из ${needFor(line)})`);
            }

          }

          for (const e of emps.filter((e) => get(e.slug, day.d) === "В")) {
            report.push(`${day.d}-е: ${fio(e.slug)} — будничная смена не назначена из-за ограничения смен подряд или доступных типов смен`);
          }
          if (!thirdCount) {
            report.push(`${day.d}-е: нет доступного сотрудника на 3-ю смену`);
          } else if (!roleMode() && thirdCount === 1) {
            report.push(`${day.d}-е: L1.2 — 1 человек (норма от 1, лучше 2)`);
          }
        }

        for (const e of emps) {
          if (SCH_SHIFT_CODES.has(get(e.slug, day.d)) || get(e.slug, day.d) === "Я") {
            increment(consec, e.slug);
          } else {
            consec.set(e.slug, 0);
          }
        }
      }
      if (roleMode()) {
        currentPlaces = workplaces()?.places;
        schWorkingWeeks(selected).forEach(planRoleWeek);
      }
      if (priority) {
        const a = answer(priority);
        for (const day of days) {
          const shift = get(priority.slug, day.d);
          const weekendShift = SCH_KIND[shift] === "week";
          const wantedShift = window.OTP_CALENDAR.weekendSlots(selected, day.d)
            .find(([time]) => time === schWeekendTime(a, day.d))?.[1];
          const alternative = weekendSlots.some(s => s.d === day.d && s.time === rule(priority).extraTime && s.shift === shift);
          if (wishesWeekend(priority, day.d) && shift !== wantedShift && !alternative) {
            report.push(`${day.d}-е: пожелание ${fio(priority.slug)} на ${schWeekendTime(a, day.d)} не выполнено — ограничения графика или доступных смен.`);
          }
          if (a.weekend_none && weekendShift) report.push(`${day.d}-е: ${fio(priority.slug)} назначен вопреки просьбе без выходных смен — другие кандидаты недоступны.`);
          if (a.third_none && shift === "3") report.push(`${day.d}-е: ${fio(priority.slug)} назначен вопреки просьбе без 3-й смены — другие кандидаты недоступны.`);
          const weekStart = day.d - ((day.wd + 6) % 7);
          if (!day.holiday && day.wd >= 1 && day.wd <= 5 && !a.third_none
            && (a.third_weeks || []).map(Number).includes(weekStart) && shift !== "3") {
            report.push(`${day.d}-е: пожелание ${fio(priority.slug)} на 3-ю смену не выполнено — ограничения графика.`);
          }
        }
      }
      const weekendReport = box.querySelector("#sch-weekend-report");
      const lines = plannedWeekends.team.map(e => {
        const requested = e.none ? [] : [...e.wishes];
        const assigned = weekendSlots.filter(s => s.owner === e && get(e.id, s.d) === s.shift);
        const exact = assigned.filter(s => plannedWeekends.wanted(e, s));
        const other = assigned.filter(s => !plannedWeekends.wanted(e, s));
        const format = s => s.d + "-е " + s.time;
        const issues = [];
        for (const [d, time] of requested) {
          const s = weekendSlots.find(x => x.d === d && x.time === time);
          if (exact.some(slot => slot.d === d)) continue;
          const why = !s ? "нет такой смены" : s.fixed ? "закреплено за " + fio(s.fixed) : plannedWeekends.reason(e, s)
            || (s.owner ? "назначен " + fio(s.owner.id) : "смена свободна");
          issues.push(d + "-е " + time + " — " + why);
        }
        if (e.none && assigned.length) issues.push("Нарушена просьба без смен");
        if (assigned.some(s => s.fixed)) issues.push("Закреплено руководителем: " + assigned.filter(s => s.fixed).map(format).join(", "));
        if (e.makeup) issues.push("Отгул " + rule(e.person).leave + "-го, отработка " + e.makeup + "-го");
        if (e.extraTime) issues.push("Также согласовано " + e.extraTime);
        if (e.preference) issues.push(e.preference > 0 ? "Больше смен!" : "Меньше смен!");
        if (Number.isFinite(e.target) && assigned.length !== e.target) issues.push("Желаемое количество: " + e.target);
        const hasReply = byAnswer.has(e.id) || byAnswer.has(e.person.alias);
        const request = !schCanWeekend(e.person) ? "Нет допуска" : !hasReply ? "Нет ответа"
          : e.none ? "Без смен" : requested.length + " дат";
        const values = [fio(e.id), request, Number.isFinite(e.target) ? e.target : "—",
          Number.isFinite(e.max) ? e.max : "—", assigned.length, exact.length,
          exact.map(format).join(", ") || "—", other.map(format).join(", ") || "—", issues.join(" · ") || "—"];
        return "<tr>" + values.map(v => '<td style="white-space:normal;vertical-align:top">' + escNow(String(v)) + "</td>").join("") + "</tr>";
      });
      weekendReport.innerHTML = '<summary>Распределение выходных смен · результат автосборки за ' + escNow(selected)
        + '</summary><div style="overflow:auto"><table class="table" style="min-width:1000px;white-space:normal"><thead><tr>'
        + ["Сотрудник", "Заявка", "Желаемое", "Максимум", "Назначено", "Совпало", "Даты по заявке", "Без пожелания", "Что не учтено и почему"]
          .map(t => '<th scope="col">' + t + '</th>').join("")
        + '</tr></thead><tbody>' + lines.join("") + '</tbody></table></div>';
      weekendReport.hidden = false;
      const thirdReport = box.querySelector("#sch-third-report");
      thirdReport.hidden = !thirdRows.size;
      const thirdLines = [...thirdRows.values()].map(({ start, dates, options, choice, pin }) => {
        const range = dates[0] + "–" + dates.at(-1);
        if (!choice) return range + " — нет доступного сотрудника";
        const { member, wanted } = choice;
        const status = x => x.member.none ? "просил без третьей" : x.wanted ? "по заявке"
          : byAnswer.has(x.member.person.slug) || byAnswer.has(x.member.person.alias) ? "без заявки" : "нет ответа";
        const reason = pin ? "закреплено руководителем" : start <= 0 && member.continues ? "продолжение недели"
          : wanted ? (member.person === priority ? "приоритет по заявке" : "по заявке") : "баланс недель и нагрузки";
        const alternatives = options.filter(x => x !== choice && x.available === dates.length)
          .map(x => fio(x.member.person.slug) + " (" + status(x) + ")").join(", ");
        const note = range + " — " + fio(member.person.slug) + ", " + reason
          + (wanted ? "" : ", " + status(choice));
        if (!wanted) report.push("3-я смена " + note);
        return note + ". Рабочих дней за месяц — " + member.work.size
          + ", третьих смен в прошлом месяце — " + member.history
          + ". Другие кандидаты на всю неделю — " + (alternatives || "нет") + ".";
      });
      thirdReport.innerHTML = "<summary>Третьи смены · результат автосборки за " + escNow(selected)
        + "</summary><ul>" + thirdLines.map(line => "<li>" + escNow(line) + "</li>").join("") + "</ul>";
      materializeAssignments();
      const workplace = workplaces();
      if (workplace) report.push(...workplace.issues);
      render();
      setMsg("График собран. Чтобы сохранить результат, нажмите «Сохранить черновик».");
    };

    box.querySelectorAll(".sch-sym").forEach((btn) => btn.addEventListener("click", () => {
      if (!btn.hasAttribute("data-sym")) return;
      symbol = btn.getAttribute("data-sym");
      box.querySelectorAll(".sch-sym[data-sym]").forEach((b) => b.classList.toggle("is-on", b === btn));
    }));
    box.querySelector("#sch-line-tools").addEventListener("click", (event) => {
      const button = event.target.closest(".sch-line-tool");
      if (!button) return;
      selectedLine = button.dataset.line;
      roleHover = null;
      render();
    });
    let savedSnapshot = snap();
    let loadRequest = 0;
    let pendingMonth = "";
    let blockedControls = null;
    const monthInput = box.querySelector("#sch-month");
    const pollMonthInput = document.getElementById("sp-month");
    const syncMonth = () => {
      monthInput.value = month;
      if (pollMonthInput) pollMonthInput.value = month;
      onMonthChanged?.();
    };
    const btnLoad = box.querySelector("#sch-load");
    const setLoading = (busy) => {
      if (busy && !blockedControls) {
        blockedControls = Array.from(box.querySelectorAll("button, input, select"))
          .filter((element) => element !== monthInput).map((element) => [element, element.disabled]);
        blockedControls.forEach(([element]) => { element.disabled = true; });
      } else if (!busy && blockedControls) {
        blockedControls.forEach(([element, disabled]) => { element.disabled = disabled; });
        blockedControls = null;
      }
      for (const id of ["#sch-wrap", "#sch-line-calendar", "#sch-lines", "#sch-auto-options"]) {
        box.querySelector(id).inert = busy;
      }
      box.setAttribute("aria-busy", String(busy));
      btnLoad.textContent = busy ? "Загружаю график…" : "Загрузить черновик";
    };
    const onLoad = async () => {
      const selected = box.querySelector("#sch-month").value || nextMonth;
      monthInput.value = selected;
      if (!blockedControls && snap() !== savedSnapshot
        && !window.confirm(`В графике за ${month} есть несохранённые изменения. Загрузить сохранённый график и сбросить эти изменения?`)) {
        syncMonth();
        return false;
      }
      const request = ++loadRequest;
      pendingMonth = selected;
      setLoading(true);
      box.querySelector("#sch-draft-status").textContent = `Загружаю график за ${selected}…`;
      try {
        const [res, nextVacations, nextFlags, poll] = await Promise.all([
          A.scheduleGet(selected), vacationsFor(selected), flagsFor(selected),
          selected >= "2027-01" ? Promise.resolve(A.pollSummary?.("p-" + selected)).catch(() => null) : null,
        ]);
        if (request !== loadRequest || selected !== (monthInput.value || nextMonth)) return false;
        if (!res?.ok) throw new Error("schedule_load_failed");
        const message = res.schedule
          ? `${res.schedule.status === "published" ? "Опубликованный график" : "Черновик"} за ${selected} загружен.${res.schedule.version ? ` Версия ${res.schedule.version}.` : ""}`
          : `Сохранённого черновика за ${selected} пока нет. Соберите график и нажмите «Сохранить черновик».`;
        if (!res.schedule && month === selected) {
          const clean = snap() === savedSnapshot;
          vacations = nextVacations;
          flags = nextFlags;
          remoteAnswers = pollRemoteAnswers(poll?.list);
          for (const employee of emps) {
            for (const { d } of schMonthDays(month)) {
              if (!get(employee.slug, d) && onVacation(employee, d)) put(employee.slug, d, "О");
            }
          }
          render();
          if (clean) savedSnapshot = snap();
          syncMonth();
          box.querySelector("#sch-draft-status").textContent = message;
          setMsg(message);
          return true;
        }
        if (month === selected) pushUndo();
        else { undoStack.length = 0; redoStack.length = 0; }
        month = selected;
        vacations = nextVacations;
        flags = nextFlags;
        cell = res.schedule?.cell || {};
        remoteAnswers = pollRemoteAnswers(poll?.list);
        if (!res.schedule) {
          for (const employee of emps) {
            for (const { d } of schMonthDays(month)) if (onVacation(employee, d)) put(employee.slug, d, "О");
          }
        }
        SCH_LINE_NEED = (cell && cell.__lines) ? cell.__lines : {};
        /* совместимость: раньше ключи были «all» и «2» — приводим к «week:2» */
        Object.keys(SCH_LINE_NEED).forEach((k) => {
          if (/^\d+$/.test(k)) { SCH_LINE_NEED["week:" + k] = SCH_LINE_NEED[k]; delete SCH_LINE_NEED[k]; }
        });
        report = [];
        box.querySelector("#sch-weekend-report").hidden = true;
        box.querySelector("#sch-third-report").hidden = true;
        loadedWorkplaceSnapshot = cell.__workplaces ? workplaceSnapshot() : null;
        render();
        savedSnapshot = snap();
        syncMonth();
        box.querySelector("#sch-draft-status").textContent = message;
        setMsg(message);
        void publication?.refresh();
        return true;
      } catch (error) {
        if (request !== loadRequest) return false;
        syncMonth();
        const message = `Не удалось загрузить график за ${selected}. Проверьте соединение и повторите. В редакторе остаётся ${month}.`;
        box.querySelector("#sch-draft-status").textContent = message;
        setMsg(message);
        return false;
      } finally {
        if (request === loadRequest) { pendingMonth = ""; setLoading(false); }
      }
    };
    btnLoad.addEventListener("click", onLoad);
    box.querySelector("#sch-fill-period").addEventListener("change", (event) => {
      fillPeriod = event.target.value;
      setMsg(fillPeriod === "day" ? "Нажмите на нужную ячейку." : "Нажмите на строку сотрудника в таблице — заполнится выбранный период будней.");
    });
    box.querySelector("#sch-wish-priority").addEventListener("change", (event) => {
      pushUndo();
      if (bySlug.has(event.target.value)) cell.__wishPriority = event.target.value;
      else delete cell.__wishPriority;
      render();
      setMsg("Приоритет выбран. Нажмите «Собрать график».");
    });
    const btnAuto = box.querySelector("#sch-auto");
    const autoOptions = box.querySelector("#sch-auto-options");
    const btnAutoRun = box.querySelector("#sch-auto-run");
    btnAuto.addEventListener("click", async () => {
      if ((box.querySelector("#sch-month").value || nextMonth) !== month && !await onLoad()) return;
      autoOptions.hidden = false;
      autoOptions.scrollIntoView?.({ block: "nearest" });
      box.querySelector("#sch-wish-priority").focus?.();
      setMsg("Выберите приоритет пожеланий и нажмите «Собрать график».");
    });
    box.querySelector("#sch-auto-cancel").addEventListener("click", () => {
      autoOptions.hidden = true;
      btnAuto.focus?.();
      setMsg("Автосборка отменена.");
    });
    const chooseMonth = async (input) => {
      const selected = input.value;
      if (!selected || (selected === month && !blockedControls) || selected === pendingMonth) return;
      monthInput.value = selected;
      autoOptions.hidden = true;
      await onLoad();
    };
    for (const input of [monthInput, pollMonthInput].filter(Boolean)) {
      for (const event of ["input", "change"]) input.addEventListener(event, () => chooseMonth(input));
    }
    btnAutoRun.addEventListener("click", async () => {
      btnAutoRun.disabled = btnAuto.disabled = btnLoad.disabled = true;
      setMsg("Собираю график…");
      try {
        await autoBuild();
        autoOptions.hidden = true;
      }
      catch (error) {
        console.error("Ошибка автосборки графика", error);
        setMsg("Не удалось собрать график.");
      }
      finally { btnAutoRun.disabled = btnAuto.disabled = btnLoad.disabled = false; }
    });
    const btnCheck = box.querySelector("#sch-check"); if (btnCheck) btnCheck.addEventListener("click", checkNorms);
    const btnUndo = box.querySelector("#sch-undo"); if (btnUndo) btnUndo.addEventListener("click", undo);
    const btnRedo = box.querySelector("#sch-redo"); if (btnRedo) btnRedo.addEventListener("click", redo);
    box.addEventListener("keydown", (e) => {
      if (blockedControls) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    });
    const setFlag = async (kind) => {
      const dayEl = box.querySelector("#sch-flag-day");
      const day = dayEl ? Number(dayEl.value) : 1;
      if (!day) return;
      await A.flagSet(month, day, kind);
      flags = await flagsFor(month);
      render();
      setMsg(kind ? `Отметка для ${day}-го: ${kind === "short" ? "укороченный день" : "смен нет"}` : `Отметка для ${day}-го снята`);
    };
    [["sch-flag-short", "short"], ["sch-flag-hol", "holiday"], ["sch-flag-clear", ""]].forEach(([id, kind]) => {
      const b = box.querySelector("#" + id);
      if (b) b.addEventListener("click", () => setFlag(kind));
    });
    const packLines = (payload) => {
      const preservePlaces = cell.__workplaces && loadedWorkplaceSnapshot === workplaceSnapshot();
      if (northAutomatic()) {
        currentPlaces = effectiveWorkplaces()?.places;
      }
      materializeAssignments();
      const packed = Object.assign({}, payload, { __lines: SCH_LINE_NEED });
      if (preservePlaces) loadedWorkplaceSnapshot = workplaceSnapshot();
      const workplace = effectiveWorkplaces();
      if (workplace) packed.__workplaces = workplace.places;
      else delete packed.__workplaces;
      return packed;
    };
    const publication = window.OTP_PUBLICATION?.mount(box.querySelector("#sch-publication"), A, () => month);
    const btnSave = box.querySelector("#sch-save"); if (btnSave) btnSave.addEventListener("click", async () => {
      if ((box.querySelector("#sch-month").value || nextMonth) !== month) { setMsg("Сначала загрузите черновик выбранного месяца."); return; }
      btnSave.disabled = true;
      monthInput.disabled = true;
      try {
        const payload = packLines(cell);
        const submitted = snap();
        const res = await A.scheduleSave(month, payload, "draft", "черновик из админки");
        if (res?.ok) {
          savedSnapshot = submitted;
          box.querySelector("#sch-north-feedback").textContent = box.querySelector("#sch-north-feedback").textContent.replace("Нажмите «Сохранить черновик».", "Сохранено.");
          box.querySelector("#sch-draft-status").textContent = `Черновик за ${month} сохранён. После обновления страницы выберите этот месяц — он загрузится автоматически.`;
        }
        setMsg(res && res.ok ? `Сохранено (версия ${res.version})` : res?.error === "stale_schedule"
          ? "После обмена смен график изменился. Загрузите черновик заново; ваши несохранённые правки пока остаются в редакторе." : "Не удалось сохранить (нужен админ-вход)");
      } catch (error) { setMsg("Не удалось сохранить черновик. Проверьте соединение и повторите."); }
      finally { btnSave.disabled = false; monthInput.disabled = false; }
    });
    const btnPub = box.querySelector("#sch-publish"); if (btnPub) btnPub.addEventListener("click", async () => {
      if ((box.querySelector("#sch-month").value || nextMonth) !== month) { setMsg("Сначала загрузите черновик выбранного месяца."); return; }
      btnPub.disabled = true;
      monthInput.disabled = true;
      publication?.database("Сохранение графика в базе и постановка задач…");
      try {
        const payload = packLines(cell);
        const submitted = snap();
        const res = await A.schedulePublish(month, payload);
        if (!res?.ok) throw new Error(res?.error === "forbidden" ? "Нужен вход руководителя." : res?.error === "stale_schedule"
          ? "После обмена смен график изменился. Загрузите черновик заново перед публикацией." : "Сервер не подтвердил сохранение графика и постановку задач.");
        savedSnapshot = submitted;
        box.querySelector("#sch-draft-status").textContent = `График за ${month} опубликован в базе. Сохранённую версию можно восстановить кнопкой «Загрузить черновик».`;
        publication?.database(`График опубликован в базе · версия ${res.version}. Опрос закрыт. Задачи сайта и Confluence созданы.`);
        setMsg("График сохранён. Ход публикации сайта и Confluence показан ниже.");
        await publication?.refresh();
      } catch (error) {
        publication?.database("Сохранение не подтверждено. Обновите статус перед повторной отправкой.");
        publication?.problem("База данных / постановка задач: " + (window.OTP_PUBLICATION?.errorMessage(error) || error.message));
        setMsg("Публикация не подтверждена. Проверьте статус ниже; при потере связи обновите статус перед повторной отправкой.");
        await publication?.refresh();
      } finally { btnPub.disabled = false; monthInput.disabled = false; }
    });
    const btnCsv = box.querySelector("#sch-csv"); if (btnCsv) btnCsv.addEventListener("click", () => {
      const days = schMonthDays(month);
      const lines = [["ФИО", ...days.map((x) => String(x.d)), "Всего", "Будни", "Выходные"].join(";")];
      for (const e of emps) {
        const row = [fio(e.slug), ...days.map((x) => get(e.slug, x.d) || "")];
        const totals = schTotals(days.map((x) => get(e.slug, x.d)));
        row.push(String(totals.total), String(totals.weekday), String(totals.weekend));
        lines.push(row.map((v) => String(v).replace(/;/g, ",")).join(";"));
      }
      const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "grafik-" + month + ".csv";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setMsg("CSV выгружен: grafik-" + month + ".csv");
    });
    const enqueue = async (kind, button) => {
      if ((box.querySelector("#sch-month").value || nextMonth) !== month) { setMsg("Сначала загрузите выбранный месяц."); return; }
      button.disabled = true;
      try {
        const res = await A.scheduleEnqueue(month, kind);
        if (!res?.ok) throw new Error(res?.error === "not_published" ? "Сначала опубликуйте график в базе кнопкой «Опубликовать»." : "Сервер не подтвердил создание задачи.");
        setMsg(res.existing ? "Эта задача уже ожидает выполнения. Её статус показан ниже." : "Задача принята. Этапы выполнения и готовые ссылки появятся ниже.");
        await publication?.refresh();
      } catch (error) { const message = window.OTP_PUBLICATION?.errorMessage(error) || error.message; publication?.problem("Постановка задачи: " + message); setMsg(message); }
      finally { button.disabled = false; }
    };
    const btnXlsx = box.querySelector("#sch-xlsx");
    if (btnXlsx) btnXlsx.addEventListener("click", () => enqueue("export_schedule_xlsx", btnXlsx));
    box.querySelector("#sch-one-c").addEventListener("click", (event) => {
      const selectedMonth = box.querySelector("#sch-month").value;
      if (!window.OTP_MONTHLY?.download1C) return setMsg("Модуль итогов ещё не загружен. Повторите попытку.");
      window.OTP_MONTHLY.download1C(selectedMonth, event.currentTarget, setMsg);
    });
    const btnConf = box.querySelector("#sch-conf");
    if (btnConf) btnConf.addEventListener("click", () => enqueue("publish_confluence_schedule", btnConf));
    render();
    await onLoad();
    const calendar = await A.profileGet("__schedule_occasions");
    if (calendar?.ok && calendar.payload?.scheduleOccasions) {
      occasions = calendar.payload.scheduleOccasions;
      render();
    }
  }

  /* ---------------- «График на месяц»: опрос, ответы, редактор ---------------- */
  async function initSchedulePage() {
    const host = document.getElementById("schedule-app");
    if (!host || host.dataset.ready) return;
    host.dataset.ready = "1";
    const D = window.OTP_DATA || {};
    const A = window.OTP_AUTH;
    if (!A || !A.token("admin")) {
      host.innerHTML = `<div class="staff-add"><h4>Нужен вход руководителя</h4>
        <p class="staff-hint">Раздел доступен после входа в админку — откройте «Админку» и войдите.</p></div>`;
      return;
    }
    const staff = await A.staffList().catch(() => []);
    const bySlug = new Map((staff || []).map((s) => [s.slug, s]));
    const emps = ((D.employees || []).filter((e) => e.status !== "left"))
      .map((e) => ({ slug: e.id, alias: e.slug, fullName: e.fullName,
        fio: (bySlug.get(e.id) || bySlug.get(e.slug) || {}).fio || e.fullName }))
      .filter((e) => e.slug !== "admin");

    const nextMonth = (() => {
      const now = new Date();
      const d = new Date(now.getFullYear(), now.getMonth() + 1, 1);
      return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
    })();

    host.insertAdjacentHTML("beforeend", `<div class="staff-add" id="sched-poll">
      <h4><i class="ph-bold ph-calendar-check"></i> Опрос по графику</h4>
      <div class="staff-add-grid">
        <label>Месяц опроса и графика<input id="sp-month" type="month" value="${nextMonth}"></label>
        <label>Сдать до (МСК)<input id="sp-due" type="datetime-local"></label>
      </div>
      <div class="staff-add-foot">
        <button class="btn btn-primary" id="sp-create" type="button">Открыть опрос</button>
        <button class="btn btn-ghost" id="sp-close" type="button">Закрыть опрос</button>
        <button class="btn btn-ghost" id="sp-view-answers" type="button" aria-controls="sp-answers"
          aria-expanded="false">Пожелания по вопросам</button>
        <span class="staff-hint" id="sp-msg"></span>
      </div>
      <div id="sp-answers" hidden></div>
      <div id="sp-acks"></div>
      <div id="sp-tasks"></div>
    </div>`);

    const msg = $("#sp-msg");
    const month = () => (($("#sp-month") || {}).value || nextMonth);

    const answersPanel = $("#sp-answers");
    const answersButton = $("#sp-view-answers");
    let answersRequest = 0;
    const renderAnswers = async () => {
      if (answersPanel.hidden) return;
      const request = ++answersRequest;
      const m = month();
      answersPanel.innerHTML = `<p class="staff-hint" role="status">Загрузка пожеланий за ${escNow(m)}…</p>`;
      const res = await A.pollSummary("p-" + m);
      if (request !== answersRequest || answersPanel.hidden || m !== month()) return;
      if (!res?.ok) {
        answersPanel.innerHTML = '<p class="staff-hint" role="status">Не удалось загрузить пожелания. Откройте список ещё раз.</p>';
        return;
      }

      const employeeOrder = new Map(emps.flatMap((e, index) =>
        [e.slug, e.alias, e.fio, e.fullName].filter(Boolean).map((key) => [key, index])));
      const rank = (slug, name) => employeeOrder.get(slug) ?? employeeOrder.get(name) ?? emps.length;
      const list = (res.list || []).slice().sort((a, b) =>
        rank(a.emp_slug, a.fio) - rank(b.emp_slug, b.fio) || String(a.fio || "").localeCompare(String(b.fio || ""), "ru"));
      const missing = (res.missing || []).slice().sort((a, b) => rank("", a) - rank("", b) || a.localeCompare(b, "ru"));
      const [year, monthNumber] = m.split("-").map(Number);
      const lastDay = new Date(year, monthNumber, 0).getDate();
      const date = (day) => `${String(day).padStart(2, "0")}.${String(monthNumber).padStart(2, "0")}`;
      const days = (values) => Array.isArray(values) ? values : [];
      const questions = [
        ["Выходные смены", (a) => a.weekend_none ? "Без выходных смен"
          : days(a.weekend_dates).map((d) => `${date(d)} в ${schWeekendTime(a, d)}`).join(", ")],
          ["Желаемое количество", a => String(a.weekend_target ?? "Не указано")],
          ["Предпочтение", a => a.weekend_preference === "more" ? "Больше смен!" : a.weekend_preference === "less" ? "Меньше смен!" : "Без разницы"],
        ["Личный максимум", a => String(a.weekend_max ?? "Без ограничения")],
        ["Обязательные выходные", (a) => days(a.off_dates).map(date).join(", ")],
        ["3-я смена", (a) => a.third_none ? "Без 3-й смены" : days(a.third_weeks).map((d) =>
          `${date(d)}–${date(Math.min(Number(d) + 4, lastDay))}`).join(", ")],
        ["Готовность дежурить по «Тании»", (a) => a.tania === true ? "Да" : a.tania === false ? "Нет" : ""],
        ...(m >= "2027-01" ? [["Дистанционная работа · ЦО Северодвинск", (a) => days(a.remote_dates).map(date).join(", "),
          (r) => window.OTP_CALENDAR.northRank(r.fio) >= 0]] : []),
        ["Комментарии", (a) => a.comment || ""],
      ];
      answersPanel.innerHTML = `<p class="staff-hint">Ответили: <b>${list.length}</b> · не ответили: <b>${missing.length}</b>
        ${missing.length ? " — " + missing.map(escNow).join(", ") : ""}</p>
        ${list.length ? questions.map(([question, format, includes]) => `<table class="poll-question">
          <caption>${question}</caption>
          <thead><tr><th scope="col">ФИО</th><th scope="col">Ответ</th></tr></thead>
          <tbody>${(includes ? list.filter(includes) : list).map((r) => `<tr><th scope="row">${escNow(r.fio)}</th>
            <td>${escNow(format(r.answers || {}) || "Без ответа")}</td></tr>`).join("")}</tbody>
        </table>`).join("") : '<p class="staff-hint">Пока никто не ответил.</p>'}`;
    };
    answersButton.addEventListener("click", async () => {
      answersPanel.hidden = !answersPanel.hidden;
      answersButton.setAttribute("aria-expanded", String(!answersPanel.hidden));
      answersButton.textContent = answersPanel.hidden ? "Пожелания по вопросам" : "Свернуть пожелания";
      if (answersPanel.hidden) {
        answersRequest++;
        answersPanel.replaceChildren();
      } else {
        await renderAnswers();
      }
    });

    /* v25: кто уже ознакомился с опубликованным графиком */
    const renderAcks = async () => {
      const hostK = document.getElementById("sp-acks");
      if (!hostK) return;
      const m = month();
      const res = await A.acksList(m);
      if (!res || !res.ok) {
        hostK.innerHTML = `<p class="staff-hint">Сводка ознакомления недоступна (нужен админ-вход).</p>`;
        return;
      }
      const acked = res.acked || [];
      const missing = res.missing || [];
      const fmt = (iso) => iso ? new Date(iso).toLocaleString("ru-RU", { timeZone: "Europe/Moscow", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";
      hostK.innerHTML = `<div class="staff-devices">
        <h4><i class="ph-bold ph-check-circle"></i> Ознакомление с графиком на ${m}</h4>
        <p class="staff-hint">Ознакомились: <b>${acked.length}</b> · не ознакомились: <b>${missing.length}</b></p>
        ${acked.length ? `<div class="staff-dev-list">${acked.map((x) => `<div class="staff-dev-row">
          <b>${escNow(x.fio)}</b><span class="sch-ok">ознакомлен</span><span class="staff-hint">${escNow(fmt(x.at))}</span>
        </div>`).join("")}</div>` : ""}
        ${missing.length ? `<p class="staff-hint">Ждём: ${missing.map(escNow).join(", ")}</p>` : ""}
      </div>`;
    };

    /* v27: очередь задач агента (публикация, выгрузки) */
    const renderTasks = async () => {
      const hostT = document.getElementById("sp-tasks");
      if (!hostT) return;
      const res = await A.tasksRecent();
      if (!res || !res.ok) { hostT.innerHTML = ""; return; }
      const list = (res.list || []).slice(0, 6);
      if (!list.length) {
        hostT.innerHTML = `<p class="staff-hint">Очередь агента пуста — задач нет.</p>`;
        return;
      }
      const kindName = {
        add_employee: "создание сотрудника", apply_kpi: "KPI",
        publish_schedule: "публикация графика", export_schedule_xlsx: "XLSX",
        publish_confluence_schedule: "Confluence", sync_vacations: "отпуска",
      };
      const now = Date.now();
      const rows = list.map((t) => {
        const st = t.done_at
          ? (t.ok ? "выполнено" : "ошибка")
          : "в работе";
        const cls = t.done_at ? (t.ok ? "sch-ok" : "sch-bad") : "";
        const when = new Date(t.requested_at).toLocaleString("ru-RU", { timeZone: "Europe/Moscow", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
        return `<div class="staff-dev-row">
          <b>${escNow(kindName[t.kind] || t.kind)}</b>
          <span class="${cls}">${st}</span>
          <span class="staff-hint">${escNow(when)}${t.message ? " · " + escNow(String(t.message).slice(0, 70)) : ""}</span>
        </div>`;
      }).join("");
      const stuck = list.some((t) => !t.done_at && (now - Date.parse(t.requested_at)) > 12 * 3600 * 1000);
      hostT.innerHTML = `<div class="staff-devices">
        <h4><i class="ph-bold ph-list-checks"></i> Очередь агента</h4>
        ${stuck ? `<p class="staff-hint sch-bad">Агент не отвечал больше 12 часов — проверьте, что компьютер включён и агент запущен.</p>` : ""}
        <div class="staff-dev-list">${rows}</div>
      </div>`;
    };

    const createBtn = $("#sp-create");
    if (createBtn) createBtn.addEventListener("click", async () => {
      const due = ($("#sp-due") || {}).value;
      const res = await A.pollCreate(month(), due ? new Date(due + "+03:00").toISOString() : null, {});
      if (msg) msg.textContent = res && res.ok ? "Опрос открыт: " + month() : "Не удалось открыть опрос";
      renderAnswers();
      renderAcks();
    });
    const closeBtn = $("#sp-close");
    if (closeBtn) closeBtn.addEventListener("click", async () => {
      const res = await A.pollSetStatus("p-" + month(), "closed");
      if (msg) msg.textContent = res && res.ok ? "Опрос закрыт" : "Не удалось закрыть";
      renderAnswers();
      renderAcks();
    });
    initScheduleEditor(emps, host, () => { renderAnswers(); renderAcks(); });
    renderAcks();
    renderTasks();
  }

  async function initStaffPage() {
    const app = $("#staff-app");
    if (!app || !window.OTP_AUTH) return;
    const A = window.OTP_AUTH;
    const escNow = (s) => String(s == null ? "" : s).replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" }[c]));

    const loginForm = () => {
      app.innerHTML = `<div class="staff-login">
        <h3><i class="ph-bold ph-lock-key"></i> Вход для руководителя</h3>
        <p>Введите пароль администратора, чтобы управлять сотрудниками.</p>
        <input id="staff-pass" type="password" placeholder="пароль" autocomplete="current-password">
        <div class="staff-actions">
          <button class="btn btn-primary" id="staff-do-login">Войти</button>
          <span class="staff-err" id="staff-err"></span>
        </div>
      </div>`;
      const go = async () => {
        const pass = ($("#staff-pass") || {}).value || "";
        const err = $("#staff-err");
        const res = await A.login("admin", pass);
        if (res && res.ok) initStaffPage();
        else if (err) err.textContent = res && res.error === "bad_password" ? "Неверный пароль" : "Не удалось войти";
      };
      $("#staff-do-login").addEventListener("click", go);
      $("#staff-pass").addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
    };

    const sess = await A.session("admin");
    if (!sess || !sess.admin) { loginForm(); return; }

    const staff = await A.staffList();
    const bySlug = new Map((staff || []).map((s) => [s.slug, s]));
    /* v19: флаг «старт только из приложения» и код страницы — из otp_staff */
    const onlyAppOf = (s) => !!(s && (s.only_app || s.onlyApp));
    const rows = D.employees.filter((e) => e.status !== "left").map((e) => {
      const s = bySlug.get(e.id) || {};
      return {
        slug: e.id, hash: e.slug, fio: s.fio || e.fullName, login: s.login || "", pass: s.pass || "",
        avatar: s.avatar || "", active: s.active !== false,
        hasPass: !!s.has_pass, onlyApp: onlyAppOf(s),
      };
    });
    // сотрудники, которых нет в data.js (добавлены вручную в админке) — тоже показываем
    for (const s of (staff || [])) {
      if (!s || !s.slug || s.slug === "admin") continue;
      if (rows.some((r) => r.slug === s.slug)) continue;
      rows.push({
        slug: s.slug, hash: s.slug, fio: s.fio || s.slug, login: s.login || "", pass: "",
        avatar: s.avatar || "", active: s.active !== false, hasPass: !!s.has_pass,
        onlyApp: onlyAppOf(s), manual: true,
      });
    }
    // администратор — первым
    const admin = bySlug.get("admin");
    if (admin) rows.unshift({ slug: "admin", fio: admin.fio || "Руководитель", login: admin.login || "", pass: admin.pass || "", avatar: admin.avatar || "", active: admin.active !== false, hasPass: !!admin.has_pass });

    app.innerHTML = `<div class="staff-head">
        <h3><i class="ph-bold ph-identification-card"></i> Сотрудники и доступы</h3>
        <button class="btn btn-ghost" id="staff-out">Выйти</button>
      </div>
      <div class="staff-add">
        <h4><i class="ph-bold ph-user-plus"></i> Добавить сотрудника</h4>
        <div class="staff-add-grid">
          <label>ФИО<input id="sa-fio" placeholder="Иванов Иван Иванович"></label>
          <label>Код страницы<input id="sa-slug" placeholder="пусто — сгенерировать"></label>
          <label>Логин<input id="sa-login" placeholder="имя@ftech.io"></label>
          <label>Пароль<input id="sa-pass" type="password" placeholder="не короче 6 символов"></label>
          <label>Аватар (ссылка)<input id="sa-avatar" placeholder="https://..."></label>
        </div>
        <div class="staff-add-foot">
          <button class="btn btn-primary" id="sa-add" type="button"><i class="ph-bold ph-plus" aria-hidden="true"></i> Добавить</button>
          <label class="staff-add-check"><input type="checkbox" id="sa-pages" checked> создать страницы сразу</label>
          <span class="staff-hint" id="sa-msg"></span>
        </div>
      </div>
      <p class="staff-hint">KPI, бонусы и обратная связь — в разделе <a href="../results/index.html">«Итоги месяца»</a>.</p>
      <p class="staff-hint">Опрос по графику, пожелания сотрудников и сборка месяца — в разделе <a href="../schedule/index.html">«График на месяц»</a>.</p>
      <p class="staff-hint">Пароль: если оставить пустым — не меняется. Логин — для личных сообщений в Мессенджере (например, a.bolgov@ftech.io).</p>
      <div class="staff-list">
        ${rows.map((r) => `<div class="staff-row" data-slug="${escNow(r.slug)}">
          <div class="staff-cell"><label>ФИО</label><input data-f="fio" value="${escNow(r.fio)}"></div>
          <div class="staff-cell"><label>Логин</label><input data-f="login" value="${escNow(r.login)}" placeholder="имя@ftech.io"></div>
          <div class="staff-cell"><label>Пароль ${r.hasPass ? "(задан)" : "(нет)"}</label><div class="pass-wrap"><input data-f="pass" type="password" value="${escNow(r.pass || "")}" placeholder="новый пароль"><button type="button" data-eye title="Показать пароль"><i class="ph-bold ph-eye"></i></button></div></div>
          <div class="staff-cell"><label>Аватар</label><input data-f="avatar" value="${escNow(r.avatar)}" placeholder="https://..."><div class="staff-up"><button data-file>Загрузить фото</button><input type="file" data-file-inp accept="image/*" hidden></div></div>
          <div class="staff-cell staff-check"><label><input data-f="active" type="checkbox" ${r.active ? "checked" : ""}> активен</label></div>
          <div class="staff-cell staff-check"><label title="Смену можно начать только из приложения-трея"><input data-f="onlyapp" type="checkbox" ${r.onlyApp ? "checked" : ""}> только из приложения</label></div>
          <div class="staff-cell staff-save"><button class="btn btn-primary" data-save>Сохранить</button><button type="button" class="btn btn-ghost" data-access>Текст доступа</button><span class="staff-ok" hidden>сохранено</span></div>
        </div>`).join("")}
      </div>
      <div class="staff-devices" id="staff-devices"></div>`;
    /* P3: метрики — неудачные попытки входа за последние 15 минут (скрипт
       scripts/supabase_v6_realtime.sql). Показываем тихо, не мешая работе. */
    /* v19: переключатель «только из приложения» + список привязанных устройств */
    app.querySelectorAll('[data-f="onlyapp"]').forEach((box) => box.addEventListener("change", async () => {
      const row = box.closest(".staff-row");
      const slug = row && row.getAttribute("data-slug");
      const res = await A.setOnlyApp(slug, box.checked);
      if (res && res.ok) toast(box.checked ? "Старт смены — только из приложения" : "Старт смены разрешён и в браузере");
      else { box.checked = !box.checked; toast("Не удалось переключить (нужен админ-вход)"); }
    }));
    A.devicesList().then((list) => {
      const host = document.getElementById("staff-devices");
      if (!host) return;
      const bulk = `<div class="staff-dev-actions">
        <button class="btn btn-ghost" type="button" data-onlyapp-all="1">Правило для всех</button>
        <button class="btn btn-ghost" type="button" data-onlyapp-all="0">Разрешить браузер всем</button>
      </div>`;
      if (!Array.isArray(list) || !list.length) {
        host.innerHTML = `<h4><i class="ph-bold ph-device-mobile"></i> Устройства</h4>
          <p class="staff-hint">Пока ни одно устройство не привязано: сотрудник должен один раз войти в приложение.</p>${bulk}`;
      } else {
        host.innerHTML = `<h4><i class="ph-bold ph-device-mobile"></i> Устройства (${list.length})</h4>
          <div class="staff-dev-list">${list.map((d) => `<div class="staff-dev-row">
            <b>${escNow(d.fio || d.slug)}</b>
            <span>${escNow(d.label || "устройство")}</span>
            <span class="staff-hint">${d.last_seen ? "был онлайн " + new Date(d.last_seen).toLocaleString("ru-RU", { timeZone: "Europe/Moscow", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "не выходил на связь"}</span>
            <button class="btn btn-ghost" type="button" data-revoke="${escNow(d.slug)}|${escNow(d.device || "")}">Отвязать</button>
          </div>`).join("")}</div>${bulk}`;
      }
      host.querySelectorAll("[data-onlyapp-all]").forEach((btn) => btn.addEventListener("click", async () => {
        const on = btn.getAttribute("data-onlyapp-all") === "1";
        const res = await A.setOnlyAppAll(on);
        if (res && res.ok) toast(on ? `Правило включено: ${res.updated || 0} сотрудников` : "Браузер разрешён всем");
        else toast("Не удалось применить (нужен админ-вход)");
        initStaffPage();
      }));
      host.querySelectorAll("[data-revoke]").forEach((btn) => btn.addEventListener("click", async () => {
        const [slug, device] = btn.getAttribute("data-revoke").split("|");
        if (!device) { toast("Устройство не найдено — обновите список"); return; }
        const res = await A.revokeDevice(slug, device);
        if (res && res.ok) { toast("Устройство отвязано"); initStaffPage(); }
        else toast("Не удалось отвязать");
      }));
    }).catch(() => {});
    A.loginFails().then((list) => {
      if (!Array.isArray(list) || !list.length) return;
      const total = list.reduce((s, x) => s + (+x.fails || 0), 0);
      const head = app.querySelector(".staff-head");
      if (head && !document.getElementById("staff-fails")) {
        head.insertAdjacentHTML("afterend", `<p class="staff-hint" id="staff-fails">🔒 Неудачные входы (за 15 мин): <b>${total}</b> — ${list.map((x) => escNow(x.slug) + " ×" + (+x.fails || 0)).join(", ")}</p>`);
      }
    }).catch(() => {});
    app.insertAdjacentHTML("beforeend", `<div class="sc-wrap">
      <h3><i class="ph-bold ph-medal"></i> Достижения, бонусы и зоны роста</h3>
      <p class="staff-hint">Записи появляются на личной странице сотрудника в соответствующем разделе.</p>
      <div class="sc-form">
        <select id="sc-emp">${rows.map((r) => `<option value="${escNow(r.slug)}">${escNow(r.fio)}</option>`).join("")}</select>
        <select id="sc-section">
          <option value="bonus">Бонусы</option>
          <option value="awards">Награды</option>
          <option value="growth">Зоны роста</option>
          <option value="lvl">Достижения</option>
          <option value="stats">Статистика</option>
        </select>
        <input id="sc-title" placeholder="Заголовок">
        <input id="sc-value" placeholder="Сумма/подпись (5 000 ₽)">
        <input id="sc-date" type="date">
        <textarea id="sc-body" placeholder="Описание" rows="2"></textarea>
        <button class="btn btn-primary" id="sc-add">Добавить</button>
      </div>
      <div class="sc-list" id="sc-list"></div>
    </div>`);    $("#staff-out").addEventListener("click", () => { A.logout("admin"); initStaffPage(); });

    /* Добавление сотрудника: создаёт/обновляет запись otp_staff (логин, пароль).
       Если код страницы новый — страница появится после добавления в данные сайта. */
    const saAdd = $("#sa-add");
    if (saAdd) saAdd.addEventListener("click", async () => {
      const fio = ($("#sa-fio") || {}).value.trim();
      const pass = ($("#sa-pass") || {}).value;
      let slug = ($("#sa-slug") || {}).value.trim();
      const login = ($("#sa-login") || {}).value.trim();
      const avatar = ($("#sa-avatar") || {}).value.trim();
      const msg = $("#sa-msg");
      if (!msg) return;
      if (fio.length < 3) { msg.textContent = "Укажи ФИО."; return; }
      if (pass.length < 6) { msg.textContent = "Пароль не короче 6 символов."; return; }
      if (!slug) {
        const buf = new Uint8Array(6);
        crypto.getRandomValues(buf);
        slug = Array.from(buf, (b) => b.toString(16).padStart(2, "0")).join("");
      }
      saAdd.disabled = true;
      const res = await A.saveStaff({ slug, fio, login, pass, avatar, active: true }).catch(() => null);
      saAdd.disabled = false;
      if (!res || !res.ok) {
        msg.textContent = "Не удалось сохранить: " + ((res && res.error) || "ошибка связи");
        return;
      }
      const known = D.employees.some((e) => (e.slug || e.id) === slug);
      let queued = false;
      if (!known) {
        const chk = $("#sa-pages");
        const c = D.hrRules && D.hrRules.cloud;
        if (chk && chk.checked && c && c.url && c.key) {
          fetch(`${c.url.replace(/\/$/, "")}/rest/v1/otp_tasks`, {
            method: "POST",
            headers: { apikey: c.key, Authorization: "Bearer " + c.key, "Content-Type": "application/json", Prefer: "return=minimal" },
            body: JSON.stringify([{
              id: "task-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
              kind: "add_employee",
              payload: { fio, slug },
              requested_by: window.OTP_ACTOR || "Руководитель",
            }]),
          }).catch(() => {});
          queued = true;
        }
      }
      __staffMsg = known
        ? `Сохранено: ${fio}.`
        : `Сохранено: ${fio}. ` + (queued
          ? "Страница создаётся — появится в течение 5 минут."
          : `Страница появится после добавления в данные сайта: ${location.origin}${SITE_ROOT}team/${slug}/start/`);
      initStaffPage();
    });
    if (__staffMsg) { const m = $("#sa-msg"); if (m) m.textContent = __staffMsg; __staffMsg = ""; }
    const scList = $("#sc-list");
    const scEmp = $("#sc-emp");
    const escX = (s) => String(s == null ? "" : s).replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "\"": "&quot;" }[c]));
    const loadContent = async () => {
      if (!scList || !scEmp) return;
      const list = await A.contentList(scEmp.value);
      scList.innerHTML = (list || []).length
        ? list.map((x) => `<div class="sc-item"><div><b>${escX(x.title || "Без названия")}</b><span>${escX(x.section)}${x.on_date ? " · " + escX(x.on_date) : ""}${x.value ? " · " + escX(x.value) : ""}</span><p>${escX(x.body || "")}</p></div><button class="sc-del" data-del="${escX(x.id)}">Удалить</button></div>`).join("")
        : `<div class="sc-empty">Пока нет записей</div>`;
      scList.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", async () => {
        b.disabled = true;
        await A.delContent(b.getAttribute("data-del"));
        loadContent();
      }));
    };
    if (scEmp) { scEmp.addEventListener("change", loadContent); loadContent(); }
    if ($("#sc-add")) $("#sc-add").addEventListener("click", async () => {
      const row = { emp: scEmp.value, section: $("#sc-section").value, title: $("#sc-title").value.trim(), value: $("#sc-value").value.trim(), onDate: $("#sc-date").value, body: $("#sc-body").value.trim() };
      if (!row.title && !row.body) return;
      const res = await A.saveContent(row);
      if (res && res.ok) { $("#sc-title").value = ""; $("#sc-value").value = ""; $("#sc-body").value = ""; loadContent(); }
    });
    const toast = (text) => {
      const el = document.createElement("div");
      el.className = "toast";
      el.textContent = text;
      document.body.appendChild(el);
      setTimeout(() => el.remove(), 2600);
    };
    app.querySelectorAll("[data-eye]").forEach((b) => b.addEventListener("click", () => {
      const inp = b.closest(".pass-wrap") && b.closest(".pass-wrap").querySelector("input");
      if (!inp) return;
      inp.type = inp.type === "password" ? "text" : "password";
    }));
    app.querySelectorAll("[data-access]").forEach((btn) => btn.addEventListener("click", async () => {
      const row = btn.closest(".staff-row");
      if (!row) return;
      const slug = row.getAttribute("data-slug");
      const info = rows.find((x) => x.slug === slug) || {};
      const typedPass = ((row.querySelector(`[data-f="pass"]`) || {}).value || "").trim();
      /* Если пароль введён прямо сейчас — сначала сохраняем его, чтобы в тексте
         оказался рабочий пароль. Не сохранился — пароль в текст не попадёт. */
      if (typedPass) {
        if (typedPass.length < 6) { toast("Пароль короче 6 символов — сервер его не примет"); return; }
        const saved = await A.saveStaff({
          slug,
          fio: (row.querySelector(`[data-f="fio"]`) || {}).value.trim() || info.fio,
          login: (row.querySelector(`[data-f="login"]`) || {}).value.trim(),
          pass: typedPass,
          avatar: (row.querySelector(`[data-f="avatar"]`) || {}).value.trim(),
          active: true,
        }).catch(() => null);
        if (!saved || !saved.ok) {
          toast("Не удалось сохранить пароль: " + ((saved && saved.error) || "ошибка связи"));
          return;
        }
        const chk = await A.verifyPass(slug, typedPass);
        if (chk && chk.ok && chk.matches === false) {
          toast("Пароль НЕ записался в базу — текст доступа не копирую");
          return;
        }
        __sessionPass.set(slug, typedPass);
        const fld = row.querySelector(`[data-f="pass"]`);
        if (fld) fld.value = "";
      }
      const pass = typedPass || __sessionPass.get(slug) || __sessionPass.get(info.fio) || info.pass || "";
      if (!pass) {
        toast("Сначала задайте пароль: введите его в поле «Пароль» и нажмите «Текст доступа»");
        return;
      }
      const fio = (row.querySelector(`[data-f="fio"]`) || {}).value || info.fio || "";
      const hash = info.hash || "";
      const link = hash ? "https://videoxiter.github.io/9a57a59df2fd/team/" + hash + "/start/index.html" : "";
      const text = "Привет! Это «Мои результаты» — личный кабинет сотрудника отдела технической поддержки ОТП.\n\n"
        + (fio ? fio + ", твоя страница:\n" : "Твоя страница:\n") + link + "\n"
        + "Пароль: " + pass + "\n\n"
        + "Зачем это нужно:\n"
        + "• видеть свои результаты и расти осознанно: KPI по месяцам, место в рейтинге, бонусы и доход;\n"
        + "• не держать в голове часы: «Стартовая» считает смену, перерывы и прогресс дня;\n"
        + "• понимать, куда двигаться: зоны роста, награды, уровни и рекомендации руководителя;\n"
        + "• команде — прозрачность: видно, кто на смене, кто в перерыве, кто отсутствует.\n\n"
        + "Что внутри:\n"
        + "• «Стартовая» — начало и конец смены, перерывы, обед, отсутствие, таймер и норма 7:30 в день\n"
        + "• «Бонусы» и «Карта доходов» — из чего складывается премия и сколько начислено за месяц\n"
        + "• «Мой LVL», «Награды», «Мой рост» — достижения, уровни и зоны развития\n"
        + "• «Статистика» и «Мой график» — метрики и смены на месяц\n"
        + "• «Журнал часов» — увольнительные, переработки и корректировки с решениями руководителя\n"
        + "• «Правила» — как всё считается; «Настройки» — тема, фото и пароль\n\n"
        + "Как начать: открой ссылку на телефоне или ПК, введи пароль (запомнится на 60 дней), "
        + "на «Стартовой» нажми «Начало смены». Перерывы и завершение смены — по кнопкам.";
      try { await navigator.clipboard.writeText(text); toast("Текст доступа скопирован"); }
      catch (e) { window.prompt("Скопируйте текст:", text); }
    }));
    app.querySelectorAll("[data-file]").forEach((btn) => btn.addEventListener("click", () => {
      const row = btn.closest(".staff-row");
      const inp = row && row.querySelector("[data-file-inp]");
      if (inp) inp.click();
    }));
    app.querySelectorAll("[data-file-inp]").forEach((inp) => inp.addEventListener("change", async () => {
      const file = inp.files && inp.files[0];
      if (!file) return;
      const row = inp.closest(".staff-row");
      const slug = row.getAttribute("data-slug");
      const c = D.hrRules && D.hrRules.cloud;
      if (!c || !c.url) return;
      const btn = row.querySelector("[data-file]");
      if (btn) btn.disabled = true;
      const path = slug + "-" + Date.now() + "." + (file.name.split(".").pop() || "png");
      try {
        const res = await fetch(c.url.replace(/\/$/, "") + "/storage/v1/object/avatars/" + path, {
          method: "POST",
          headers: { apikey: c.key, Authorization: "Bearer " + c.key, "Content-Type": file.type, "x-upsert": "true" },
          body: file,
        });
        if (res.ok) {
          const url = c.url.replace(/\/$/, "") + "/storage/v1/object/public/avatars/" + path;
          row.querySelector(`[data-f="avatar"]`).value = url;
          await A.saveStaff({
            slug: slug,
            fio: row.querySelector(`[data-f="fio"]`).value.trim(),
            login: row.querySelector(`[data-f="login"]`).value.trim(),
            avatar: url,
            active: row.querySelector(`[data-f="active"]`).checked,
          });
        }
      } catch (e) {}
      if (btn) btn.disabled = false;
    }));
    app.querySelectorAll("[data-save]").forEach((btn) => btn.addEventListener("click", async () => {
      const row = btn.closest(".staff-row");
      const get = (f) => row.querySelector(`[data-f="${f}"]`);
      const ok = row.querySelector(".staff-ok");
      btn.disabled = true;
      const typed = (get("pass").value || "").trim();
      const res = await A.saveStaff({
        slug: row.getAttribute("data-slug"),
        fio: get("fio").value.trim(),
        login: get("login").value.trim(),
        pass: typed || null,
        avatar: get("avatar").value.trim(),
        active: get("active").checked,
      });
      btn.disabled = false;
      if (res && res.ok) {
        const hadPass = !!typed;
        if (hadPass) {
          /* v14: сверяем, что пароль действительно записался (crypt по хешу) */
          const chk = await A.verifyPass(row.getAttribute("data-slug"), typed);
          if (chk && chk.ok && chk.matches === false) {
            toast("Пароль НЕ записался в базу — повторите сохранение");
            return;
          }
          __sessionPass.set(row.getAttribute("data-slug"), typed);
          __sessionPass.set(String(get("fio").value.trim()), typed);
        }
        if (ok) { ok.hidden = false; setTimeout(() => { ok.hidden = true; }, 2000); }
        toast(hadPass ? "Пароль сохранён" : "Данные сохранены");
        if (hadPass) get("pass").value = "";
      }
    }));
  }

  /* аватар руководителя в шапке (v4: только если есть админ-сессия,
     иначе otp_staff_admin_list вернёт forbidden — просто без аватара) */
  if (window.OTP_AUTH && D.hrRules && D.hrRules.cloud && window.OTP_AUTH.token("admin")) {
    window.OTP_AUTH.staffList().then((list) => {
      const ad = (list || []).find((x) => x.slug === "admin");
      if (ad && ad.avatar) {
        const logo = document.querySelector(".nav-logo");
        if (logo && !document.querySelector(".nav-ava")) {
          logo.insertAdjacentHTML("afterend", `<span class="nav-ava"><img src="${ad.avatar}" alt=""></span>`);
        }
      }
    }).catch(() => {});
  }

  otp.reveal(document);
})();
