/* Логика персональных страниц: разделы «Бонусы / Мой LVL / Награды / Мой рост / Статистика / Правила» */
(function () {
  "use strict";
  const D = window.OTP_EMP;
  const SECTION = window.OTP_SECTION || "bonus";
  const root = document.getElementById("root");
  const emp = D && D.employee;
  if (!emp) { root.innerHTML = '<p class="muted" style="padding:60px 0">Страница недоступна.</p>'; return; }

  const MKEYS = otp.MKEYS;
  const history = emp.history || [];
  const hasKpi = !!emp.current;
  const awaitingKpi = !hasKpi && emp.status === "active" && !emp.canManage;
  const personalStats = hasKpi || awaitingKpi;
  const monthHasData = (h) => MKEYS.every((k) => h[k] != null) || h.bonus != null;
  const filledMonths = history.map((h, i) => (monthHasData(h) ? i : -1)).filter((i) => i >= 0);
  let selected = filledMonths.length ? filledMonths[filledMonths.length - 1] : Math.max(0, history.length - 1);

  const SECTION_TITLES = { start: "Стартовая", bonus: "Бонусы", income: "Карта доходов", settings: "Настройки", lvl: "Мой LVL", awards: "Награды", growth: "Мой рост", stats: "Статистика", rules: "Правила", graph: "Мой график", poll: "Опрос", hours: "Журнал часов", links: "Ссылки" };
  document.title = `Мои результаты · ${SECTION_TITLES[SECTION] || ""} · ${emp.shortName}`;

  /* ---------- общие данные ---------- */
  const RULES = D.rules || {};
  // Поддержать ранее опубликованные профили до следующего штатного обновления данных.
  const RULE_LEVELS = (RULES.levels || []).map(level => ({ ...level, perks: (level.perks || []).map(text =>
    level.lvl === 5 && text.includes("L1") ? "Раз в месяц можно запросить удобную смену и роль в разделе «Мои привилегии»" :
    level.lvl === 10 && text === "Участник L3" ? "Возможность возглавить согласованный пилотный проект отдела" : text) }));
  const LVL_STEP = RULES.lvlStep || 10;
  const HOLD = RULES.hold || 9;
  const DROP = RULES.drop || 1;
  const GAIN_CAP = RULES.gainCap || 4;
  const LOSS_CAP = RULES.lossCap || 3;
  const lvl = emp.lvl || 1;
  const inLvl = emp.stars_in_level || 0;
  const delta = emp.stars_delta || 0;
  const lvlInfo = (n) => RULE_LEVELS.find((x) => x.lvl === n) || null;
  const lvlNow = lvlInfo(lvl);
  const lvlNext = lvlInfo(lvl + 1);
  const starsNeed = Math.max(0, LVL_STEP - inLvl);
  const starLog = emp.starLog || [];
  const awardsCatalog = D.awardsCatalog || [];
  const empAwards = emp.awards || [];
  const earnedIds = new Set(empAwards.map((a) => a.id));
  const totalAwardsCount = empAwards.reduce((s, a) => s + (a.count || 1), 0);

  const team = D.team || {};
  const teamProfileByMonth = team.profileByMonth || {};
  const teamAvgByMonth = team.avgByMonth || {};
  const teamMembers = team.memberCount || 0;
  const teamProfileOf = (key) => teamProfileByMonth[key] || null;
  const teamAvgOf = (key) => (teamAvgByMonth[key] != null ? teamAvgByMonth[key] : null);
  const leaderboardRows = D.leaderboard || [];
  /* Турнирная таблица (данные коллег) приходит в payload только тем, кому её отдаёт
     generate_pages.py (BOARD_IDS). У остальных массив пуст — доски нет ни в разметке,
     ни в исходнике страницы. */
  const showBoard = leaderboardRows.length > 0;

  let bestMonthKey = null;   // лучший месяц: заполняет sectionStats, читают обработчики карточек-сводок

  const trend = otp.trend(emp);
  const trendIcon = trend.dir === "up" ? "trend-up" : trend.dir === "down" ? "trend-down" : "minus";

  /** Всплывающие подсказки плиток под звездой: за что звёзды, какие награды, из чего средний KPI. */
  function renderTips(cur) {
    const rec = starLog.find((r) => r.key === cur.key) || null;
    const tipStars = document.getElementById("tip-stars");
    if (tipStars) {
      if (!rec) {
        tipStars.innerHTML = `<div class="tip-h">Звёзды за ${cur.month}</div><p class="tip-empty">Журнал ведётся со второго месяца с KPI — за первый месяц звёзды не начисляются.</p>`;
      } else {
        const ch = rec.stars || 0;
        const head = rec.kind === "start" ? "точка отсчёта" : ch > 0 ? `+${ch} ⭐` : ch < 0 ? `${ch} ⭐` : "без изменений";
        const items = (rec.reasons || []).map((x) => `<li>${x}</li>`).join("");
        const notes = (rec.notes || []).map((x) => `<li class="tip-note">${x}</li>`).join("");
        tipStars.innerHTML = `<div class="tip-h">Звёзды за ${cur.month}: ${head}</div><ul>${items}${notes}</ul>
          <div class="tip-row" style="margin-top:8px"><span>Всего звёзд на конец месяца</span><b>${rec.total} ⭐</b></div>
          <div class="tip-row"><span>Уровень</span><b>LVL ${Math.min(RULES.maxLvl || 10, 1 + Math.floor(rec.total / LVL_STEP))}</b></div>`;
      }
    }
    const tipAwards = document.getElementById("tip-awards");
    if (tipAwards) {
      const list = (cur.awards || []).map((a) => `<div class="tip-award"><b><span class="tip-g">${otp.awardArt(a, SITE_ROOT)}</span>${a.title}</b><i>${a.desc}</i></div>`).join("");
      tipAwards.innerHTML = `<div class="tip-h">Награды за ${cur.month}: ${(cur.awards || []).length}</div>${list || '<p class="tip-empty">В этом месяце наград нет — ближайшие условия: держи метрики 10/10 и рост среднего KPI.</p>'}`;
    }
    const tipAvg = document.getElementById("tip-avg");
    if (tipAvg) {
      const rows = MKEYS.map((k) => `<div class="tip-row"><span>${metricEmoji(k)} ${metricLabel(k)}</span><b>${cur[k] != null ? cur[k] : "—"}</b></div>`).join("");
      const a = avgOf(cur);
      tipAvg.innerHTML = `<div class="tip-h">Средний KPI за ${cur.month}: ${a != null ? a.toFixed(2) : "нет данных"}</div>${rows}
        <div class="tip-row" style="margin-top:8px"><span>Порог удержания</span><b>${HOLD.toFixed(1)}</b></div>
        <div class="tip-row"><span>До удержания</span><b>${a != null ? (a >= HOLD ? "взят ✓" : "не хватает " + (HOLD - a).toFixed(2)) : "—"}</b></div>`;
    }
    const tipAll = document.getElementById("tip-all");
    if (tipAll) {
      const list = empAwards.slice(0, 8).map((a) => `<div class="tip-award"><b><span class="tip-g">${otp.awardArt(a, SITE_ROOT)}</span>${a.title}${a.count > 1 ? " ×" + a.count : ""}</b><i>${(a.months || []).join(", ")}</i></div>`).join("");
      tipAll.innerHTML = `<div class="tip-h">Накоплено наград: ${totalAwardsCount} (уникальных ${empAwards.length} из ${awardsCatalog.length})</div>${list}${empAwards.length > 8 ? `<p class="tip-note">и ещё ${empAwards.length - 8} — все на странице «Награды»</p>` : ""}`;
    }
  }

  /** Сумма обязана целиком лежать внутри контура звезды: подгоняем кегль по фактической ширине. */
  function fitStarSum() {
    const star = document.querySelector(".money-star");
    const sum = document.getElementById("bonus-total-big");
    if (!star || !sum) return;
    const room = star.getBoundingClientRect().width * 0.56;
    // inline-block: ширина элемента = ширине самого текста, иначе меряем контейнер
    sum.style.display = "inline-block";
    sum.style.fontSize = "";
    let fs = parseFloat(getComputedStyle(sum).fontSize) || 20;
    let guard = 0;
    while (sum.getBoundingClientRect().width > room && fs > 11 && guard++ < 30) {
      fs -= 0.5;
      sum.style.fontSize = fs + "px";
    }
  }
  window.addEventListener("resize", fitStarSum);

  function plural(n) { const a = Math.abs(n) % 100, b = a % 10; if (a > 10 && a < 20) return "очков"; if (b > 1 && b < 5) return "очка"; if (b === 1) return "очко"; return "очков"; }
  function plStars(n) { const a = Math.abs(n) % 100, b = a % 10; if (a > 10 && a < 20) return "звёзд"; if (b > 1 && b < 5) return "звезды"; if (b === 1) return "звезда"; return "звёзд"; }
  function awardWord(n) {
    const a = Math.abs(n) % 100, b = a % 10;
    if (a > 10 && a < 20) return "наград";
    if (b > 1 && b < 5) return "награды";
    if (b === 1) return "награда";
    return "наград";
  }
  function plMonths(n) { const a = Math.abs(n) % 100, b = a % 10; if (a > 10 && a < 20) return "месяцев"; if (b > 1 && b < 5) return "месяца"; if (b === 1) return "месяц"; return "месяцев"; }
  function tickets(text) { return (text || "").match(/HELP-\d+/g) || []; }
  function tLinks(text) { return tickets(text).map((t) => `<a href="https://jira.centrofinans.ru/browse/${t}" target="_blank" rel="noopener">${t}</a>`).join(" "); }

  const awardTile = (a, extra = "", ttl = "") =>
    `<div class="award-tile${a.id === "perfect" ? " star-medal" : ""}${a.byBoss ? " from-boss" : ""}"${ttl ? ` title="${ttl}"` : ""}><span class="medal" style="--ac:${a.color}"><span class="medal-glyph">${otp.awardArt(a, SITE_ROOT)}</span></span><div class="a-t">${a.title}${extra}${a.byBoss ? '<span class="boss-tag"><i class="ph-bold ph-user-circle"></i> от руководителя</span>' : ""}</div><div class="a-r">${a.desc}</div></div>`;

  const metricLabel = (k) => (D.metrics[k] || {}).label || k;
  const metricColor = (k) => (D.metrics[k] || {}).color || "#22d3ee";
  const metricEmoji = (k) => (D.metrics[k] || {}).emoji || "";
  const avgOf = (h) => (h && MKEYS.every((k) => h[k] != null) ? Math.round((MKEYS.reduce((s, k) => s + h[k], 0) / 5) * 100) / 100 : null);

  /* ---------- шапка (компактная, одинаковая на всех разделах) ---------- */
  function heroHtml() {
    const deltaBadge = delta > 0
      ? `<span class="badge badge-good"><i class="ph-fill ph-star"></i> +${delta} ⭐ за месяц</span>`
      : delta < 0
        ? `<span class="badge badge-left"><i class="ph ph-star"></i> −${Math.abs(delta)} ⭐ за месяц</span>`
        : "";
    const statusBadge = emp.status === "left"
      ? `<span class="badge badge-left"><i class="ph ph-archive"></i> ${emp.statusNote || "выбыл"}</span>`
      : emp.status === "adaptation"
        ? '<span class="badge badge-adapt"><i class="ph ph-graduation-cap"></i> на обучении / адаптации</span>'
        : '<span class="badge badge-good"><i class="ph ph-check"></i> в команде</span>';
    return `
    ${emp.canManage ? '<div id="pending-hours" class="pending-hours" hidden></div>' : ""}
    <section class="p-hero" data-reveal>
      <span class="avatar-xl">${otp.initials(emp.fullName)}</span>
      <div class="p-hero-main">
        <span class="kicker">${emp.siteTitle}</span>
        <h1 class="p-hero-name">${emp.fullName}</h1>
        <div class="muted" style="font-size:.9rem">${emp.role} · <span class="p-sec-now">${SECTION_TITLES[SECTION] || ""}</span></div>
        ${emp.status === "adaptation" ? `<div class="adapt-note"><i class="ph-bold ph-info"></i>
          Пока идёт обучение и адаптация: KPI, звёзды, уровень и награды начнут считаться после её завершения.
          Заявки — отгулы, увольнительные, переработки — работают уже сейчас.</div>` : ""}
        ${awaitingKpi && ["bonus", "stats"].includes(SECTION) ? '<p class="muted">Личные оценки KPI появятся после публикации итогов месяца.</p>' : ""}
        <div class="p-hero-badges">
          ${statusBadge}${deltaBadge}
          ${hasKpi ? `<span class="badge"><i class="ph ph-${trendIcon}"></i> тренд ${trend.delta > 0 ? "+" + trend.delta : trend.delta} за период</span>` : ""}
        </div>
      </div>
      <a class="p-lvl-chip" href="${navHref("lvl")}" title="Перейти к уровням и звёздам">
        <span class="p-lvl-n">LVL ${lvl}</span>
        <span class="p-lvl-t">${lvlNow ? lvlNow.title : ""}</span>
        <span class="p-lvl-s">⭐ ${emp.stars || 0} всего · ${inLvl}/${LVL_STEP} до след.</span>
      </a>
    </section>`;
  }

  /* ---------- переходы по разделам (нижние «робо-кнопки») ---------- */
  const SECTION_DEFS = [
    { key: "bonus", label: "Бонусы", icon: "ph-wallet", note: "KPI и денежная часть" },
    { key: "lvl", label: "Мой LVL", icon: "ph-medal", note: "уровень и звёзды" },
    { key: "awards", label: "Награды", icon: "ph-trophy", note: "полученные и справочник" },
    { key: "growth", label: "Мой рост", icon: "ph-rocket-launch", note: "план развития" },
    { key: "graph", label: "Мой график", icon: "ph-calendar-check", note: "смены, отпуска, часы" },
    { key: "stats", label: "Статистика", icon: "ph-chart-line", note: "динамика и детализация" },
    { key: "income", label: "Карта доходов", icon: "ph-coins", note: "из чего складывается доход" },
    { key: "rules", label: "Правила", icon: "ph-book-open", note: "как всё устроено" },
    { key: "hours", label: "Журнал часов", icon: "ph-clock-counter-clockwise", note: "начисления и списания" },
    { key: "links", label: "Ссылки", icon: "ph-link", note: "сервисы и инструменты" },
    { key: "settings", label: "Настройки", icon: "ph-sliders", note: "тема, фон и анимация" },
  ];
  const NAV = window.OTP_NAV || {};
  const navHref = (key) => NAV[key] || (key === "bonus" ? "./" : key + "/");

  const THEME_SEC_IDX = { bonus: 0, income: 1, lvl: 2, awards: 3, growth: 4, stats: 5, rules: 6, hours: 7, links: 8, settings: 9, graph: 10 };
const THEME_FILES = { robots: "robots", matrix: "matrix", minecraft: "minecraft", mk: "mk", skyrim: "skyrim",
  anime: "anime", cs16: "cs16", synthwave: "synthwave", cyberpunk: "cyberpunk", space: "space", winter: "winter", ocean: "ocean" };

  function refreshSectionIcons() {
    document.querySelectorAll(".rb-btn[data-sec]").forEach((a) => {
      const key = a.getAttribute("data-sec");
      const box = a.querySelector(".rb-ic");
      if (!box) return;
      const src = themeIcon(key);
      const def = SECTION_DEFS.find((s) => s.key === key) || {};
      box.innerHTML = src ? `<img class="rb-ic-img" src="${src}" alt="" loading="lazy">`
                          : `<i class="ph-bold ${def.icon || "ph-circle"}"></i>`;
    });
  }
  window.addEventListener("otp-theme", refreshSectionIcons);
function themeIcon(key) {
  const th = document.documentElement.getAttribute("data-theme") || "classic";
  const id = THEME_FILES[th];
  const idx = THEME_SEC_IDX[key];
  if (!id || idx === undefined) return null;
  const base = location.pathname.replace(/team\/[^/]+\/([a-z]+\/)?$/, "");
  return base + "assets/img/themes/fig4-" + id + "-" + (idx + 1) + ".svg";
}
function robotMenuHtml() {
    return `<div class="robot-menu" data-reveal>
      <div class="robot-menu-title"><i class="ph-bold ph-robot"></i> Разделы</div>
      <div class="robot-grid">
        ${SECTION_DEFS.filter((s) => s.key !== "hours" || emp.canManage).map((s) => `<a class="rb-btn${s.key === SECTION ? " is-now" : ""}" data-sec="${s.key}" href="${navHref(s.key)}" title="${s.label} · ${s.note}">
            <span class="rb-corner tl"></span><span class="rb-corner tr"></span><span class="rb-corner bl"></span><span class="rb-corner br"></span>
            <span class="rb-ic">${themeIcon(s.key) ? `<img class="rb-ic-img" src="${themeIcon(s.key)}" alt="" loading="lazy">` : `<i class="ph-bold ${s.icon}"></i>`}</span>
            <span class="rb-tx"><b>${s.label}</b><i>${s.key === SECTION ? "вы здесь" : s.note}</i></span>
            <span class="rb-scan"></span>
          </a>`).join("")}
      </div>
      <div class="robot-menu-foot">
        <a class="btn btn-ghost" href="${navHref("bonus")}"><i class="ph ph-house"></i> На главную</a>
        <button class="btn btn-ghost" type="button" onclick="if(history.length>1){history.back()}else{location.href='${navHref("bonus")}'}"><i class="ph ph-arrow-left"></i> Назад</button>
      </div>
    </div>`;
  }

  /* ---------- табы месяцев ---------- */
  function monthTabsHtml() {
    return `<div class="month-tabs" id="month-tabs" data-reveal>${history.map((h, i) => `<button class="month-tab${monthHasData(h) ? "" : " empty"}" data-i="${i}"${monthHasData(h) ? "" : ' title="За этот месяц данных пока нет"'}>${h.month}</button>`).join("")}</div>`;
  }
  /** выбирает месяц по клику на график/таблицу (для страницы «Статистика») */
  function monthAt(key) { return history.findIndex((h) => h.key === key); }

  /* ================= РАЗДЕЛ: БОНУСЫ ================= */

  // Строки бонусов + «Прочее», если сумма детализации не сходится с итогом месяца
  function moneyRows(cur) {
    const items = ((cur && cur.money) || []).filter((b) => Number.isFinite(Number(b.amount)) && Number(b.amount) !== 0).map((b) => ({
      ...b, amount: Number(b.amount), text: String(b.text || "").replace(/((?:KPI|КПИ)(?:\s+месяца)?)\s*(?:\(\s*[+-]?\d+(?:[.,]\d+)?\s*%\s*\)|(?::|—|-)?\s*[+-]?\d+(?:[.,]\d+)?\s*%)/giu, "$1"),
    }));
    const sum = items.reduce((s, b) => s + (b.amount || 0), 0);
    const total = cur && cur.bonus;
    if (total != null && Math.abs(total - sum) >= 1) {
      items.push({ amount: total - sum, text: "Прочее — в итогах не расписано отдельной строкой", other: true });
    }
    return items;
  }

  function sectionBonus() {
    const cur = history[selected] || {};
    const money = moneyRows(cur);
    const bonus = cur.bonus;
    const strengths = cur.strengths || [];
    const growth = cur.growth || [];
    const mentor = cur.mentor || [];
    const planTxt = cur.planTxt || null;
    const planSteps = planTxt && planTxt.steps ? planTxt.steps : [];
    const recs = cur.recommendations || [];
    const whenTxt = planTxt && planTxt.title ? String(planTxt.title).replace(/^Твой план на\s*/i, "").trim() : "";

    const starsOfMonth = (starLog.find((r) => r.key === cur.key) || {}).stars || 0;
    const awardsOfMonth = cur.awards || [];

    return `
    <section class="p-sec p-sec-top" data-reveal>
      <div class="p-sec-head inline">
        <h2><i class="ph-bold ph-wallet"></i> Бонусы</h2>
        ${monthTabsHtml()}
      </div>
      ${hasKpi ? `<div class="kpi-strip-head"><i class="ph ph-chart-polar"></i> KPI за <span class="month-label">…</span></div>
      <div class="kpi-strip" id="metric-grid" data-stagger></div>` : ""}
      <div class="card bonus-unit" data-reveal>
        <div class="bu-left">
          <div class="sub-head" style="margin-top:0"><i class="ph ph-receipt"></i> Из чего сложилась сумма за <span class="month-label">…</span></div>
          <div id="bonus-items" class="bonus-items" data-stagger></div>
        </div>
        <div class="bu-right">
          <div class="money-wrap">
            <div class="ms-label">Бонусная часть</div>
            <div class="money-star">
              <span class="ms-star"></span>
              <span class="ms-in"><span class="ms-sum" id="bonus-total-big">—</span></span>
            </div>
            <div class="ms-month">за <span class="month-label">…</span></div>
          </div>
          <div class="bonus-side">
            <div class="bs-item" tabindex="0" aria-describedby="tip-stars"><span class="bs-k">Звёзды за месяц</span><span class="bs-v">${starsOfMonth > 0 ? "+" + starsOfMonth : starsOfMonth} ⭐</span><div class="tip-pop" id="tip-stars"></div></div>
            <div class="bs-item" tabindex="0" aria-describedby="tip-awards"><span class="bs-k">Награды за месяц</span><span class="bs-v">${awardsOfMonth.length}</span><div class="tip-pop" id="tip-awards"></div></div>
            ${hasKpi
              ? `<div class="bs-item" tabindex="0" aria-describedby="tip-avg"><span class="bs-k">Средний KPI</span><span class="bs-v" id="month-avg">—</span><div class="tip-pop" id="tip-avg"></div></div>`
              : `<div class="bs-item" tabindex="0" aria-describedby="tip-all"><span class="bs-k">Наград всего</span><span class="bs-v">${totalAwardsCount}</span><div class="tip-pop" id="tip-all"></div></div>`}
          </div>
        </div>
      </div>
    </section>

    <section class="p-sec">
      <div class="sub-head" data-reveal><i class="ph ph-scales"></i> Сильные стороны и зоны роста за <span class="month-label">…</span></div>
      <div class="two-col" id="notes-wrap">
        <div class="card" data-reveal id="strengths-card"><h3 style="margin-bottom:12px"><span style="color:var(--good)">✅</span> Что получается круто</h3><div id="strengths-list"></div></div>
        <div class="card" data-reveal id="growth-card"><h3 style="margin-bottom:12px"><span style="color:var(--warn)">⚠️</span> Зоны роста</h3><div id="growth-list"></div></div>
      </div>
    </section>

    <section class="p-sec" id="mentor-wrap" style="display:none">
      <div class="boss-board" id="boss-board" data-reveal></div>
      <div class="mentor-card" id="mentor-card" data-reveal></div>
    </section>

    <section class="p-sec" id="plan-wrap" style="display:none">
      <div class="sub-head"><i class="ph ph-target"></i> Рекомендации и план <span id="plan-when"></span></div>
      <div class="card" id="plan-grid"></div>
    </section>
    ${robotMenuHtml()}`;
  }

  /* ================= РАЗДЕЛ: МОЙ LVL ================= */
  function sectionLvl() {
    const starsBar = Array.from({ length: LVL_STEP }, (_, i) => `<span class="sb${i < inLvl ? " on" : ""}">${i < inLvl ? "★" : "☆"}</span>`).join("");
    const totalStars = emp.stars || 0;
    const gains = starLog.reduce((s, r) => s + Math.max(0, r.stars || 0), 0);
    const losses = starLog.reduce((s, r) => s + Math.min(0, r.stars || 0), 0);
    const bossGain = starLog.reduce((s, r) => s + Math.max(0, r.boss || 0), 0);
    const bossLoss = starLog.reduce((s, r) => s + Math.min(0, r.boss || 0), 0);
    const kinds = [
      { id: "рост KPI", re: /вырос/ },
      { id: "удержание " + HOLD.toFixed(1), re: /удержан/ },
      { id: "новые награды", re: /Новая награда/ },
      { id: "10 однотипных наград", re: /накопилось/ },
      { id: "решение руководителя", re: /руководител/ },
    ];
    const allReasons = starLog.flatMap((r) => r.reasons || []);
    const byKind = kinds.map((k) => ({ id: k.id, n: allReasons.filter((x) => k.re.test(x)).length }));

    const journal = starLog.length
      ? starLog.map((r) => {
          const ch = r.stars || 0;
          const sign = r.kind === "start" ? "старт" : ch > 0 ? `+${ch} ⭐` : ch < 0 ? `−${Math.abs(ch)} ⭐` : "0 ⭐";
          const cls = r.kind === "start" ? "start" : ch > 0 ? "gain" : ch < 0 ? "loss" : "hold";
          const items = (r.reasons && r.reasons.length ? r.reasons : [r.reason]).map((x) => `<li>${x}</li>`).join("");
          const notes = (r.notes || []).map((x) => `<li class="sl-note">${x}</li>`).join("");
          const bossRow = r.boss ? `<div class="boss-note"><i class="ph-bold ph-user-circle"></i> От руководителя ОТП: <b>${r.boss > 0 ? "+" + r.boss : r.boss} ⭐</b>${r.boss_reason ? ` — ${r.boss_reason}` : ""}</div>` : "";
          return `<div class="sl-row ${cls}${r.boss ? " is-boss" : ""}">
            <span class="sl-m">${r.month}</span>
            <span class="sl-k">${sign}</span>
            <div class="sl-r">${bossRow}<ul class="sl-list">${items}${notes}</ul></div>
            <span class="sl-t">${r.total} ⭐</span>
          </div>`;
        }).join("")
      : '<p class="muted">Журнал появится после второго месяца с KPI.</p>';

    return `
    <section class="p-sec" data-reveal>
      <div class="p-sec-head"><h2><i class="ph-bold ph-medal"></i> Мой LVL</h2><span class="p-sec-hint">звёзды копятся за рост, награды и особые заслуги</span></div>
      <div class="lvl-hero card" data-reveal>
        <div class="lh-left">
          <div class="lh-lvl">LVL ${lvl}</div>
          <div class="lh-name">${lvlNow ? lvlNow.title : ""}</div>
          <div class="stars-bar lg">${starsBar}</div>
          <div class="lvl-progress"><span style="width:${(inLvl / LVL_STEP) * 100}%"></span></div>
          <div class="lh-next">${lvlNext ? `До <b>LVL ${lvlNext.lvl} «${lvlNext.title}»</b> — <b>${starsNeed} ${plStars(starsNeed)}</b>` : "Максимальный уровень достигнут 🏆"}</div>
        </div>
        <div class="lh-right">
          <div class="lh-stat" tabindex="0"><span class="lh-k">Всего звёзд</span><span class="lh-v">${totalStars}</span><div class="tip-pop" id="tip-lvl-total"></div></div>
          <div class="lh-stat" tabindex="0"><span class="lh-k">Начислено за период</span><span class="lh-v good">+${gains}</span><div class="tip-pop" id="tip-lvl-gain"></div></div>
          <div class="lh-stat" tabindex="0"><span class="lh-k">Снято за период</span><span class="lh-v bad">${losses} ⭐</span><div class="tip-pop" id="tip-lvl-loss"></div></div>
          <div class="lh-stat" tabindex="0"><span class="lh-k">Последний месяц</span><span class="lh-v">${delta > 0 ? "+" + delta : delta} ⭐</span><div class="tip-pop" id="tip-lvl-month"></div></div>
        </div>
        ${bossGain || bossLoss ? `<div class="boss-chip"><i class="ph-bold ph-user-circle"></i> От руководителя ОТП за период:${bossGain ? ` <b>+${bossGain} ⭐</b>` : ""}${bossLoss ? ` <b class="bad">${bossLoss} ⭐</b>` : ""}</div>` : ""}
      </div>
    </section>

    <section class="p-sec">
      <div class="two-col">
        <div class="card" data-reveal>
          <h3 style="margin-bottom:10px"><i class="ph ph-gift"></i> Что даёт твой LVL ${lvl}${lvlNow ? " «" + lvlNow.title + "»" : ""}</h3>
          <ul class="perk-list">${(lvlNow ? lvlNow.perks : []).map((x) => `<li>${x}</li>`).join("") || "<li>Уровень только начинает действовать — выполняй план месяца.</li>"}</ul>
          ${lvlNext
            ? `<div class="next-unlock"><span class="nu-h">На LVL ${lvlNext.lvl} «${lvlNext.title}» откроется</span><ul class="perk-list next">${lvlNext.perks.map((x) => `<li>${x}</li>`).join("")}</ul>
               <div class="motiv-line">🚀 Ещё чуть-чуть. Действуй! До следующего уровня — <b>${starsNeed} ${plStars(starsNeed)}</b>.</div></div>`
            : `<div class="next-unlock"><div class="motiv-line">🏆 Максимальный уровень достигнут. Держи планку и помогай расти остальным!</div></div>`}
        </div>
        <div class="card" data-reveal>
          <h3 style="margin-bottom:10px"><i class="ph ph-chart-line-up"></i> За что набраны звёзды</h3>
          <div class="chart-toggle" id="star-mode">
            <button type="button" class="ct-btn is-on" data-mode="month">За месяц</button>
            <button type="button" class="ct-btn" data-mode="total">За год</button>
          </div>
          <div class="kind-stats">${byKind.map((k) => `<div class="ks-row"><span class="ks-k">${k.id}</span><span class="ks-bar"><span style="width:${gains ? Math.min(100, (k.n / Math.max(1, gains)) * 100) : 0}%"></span></span><span class="ks-v">${k.n}</span></div>`).join("")}</div>
          <div class="chart-box" style="height:180px;margin-top:18px"><canvas id="chart-stars"></canvas></div>
          <p class="tt-hint" style="margin:10px 0 0">накопление звёзд по месяцам</p>
        </div>
      </div>
    </section>

    <section class="p-sec">
      <div class="sub-head" data-reveal><i class="ph ph-clock-counter-clockwise"></i> Журнал звёзд: за что приходили и уходили</div>
      <div class="star-log">${journal}</div>
    </section>

    <section class="p-sec">
      <details class="rules-card">
        <summary><i class="ph ph-game-controller"></i> Напомнить правила начисления звёзд</summary>
        <div class="rules-body"><div class="rules-grid">${(RULES.stars || []).map((s) => `<div class="rule-tile"><span class="rule-ic">${s.icon}</span><div><div class="rule-t">${s.title}</div><div class="rule-d">${s.text}</div></div></div>`).join("")}</div></div>
      </details>
    </section>

    ${robotMenuHtml()}`;
  }

  /* ================= РАЗДЕЛ: НАГРАДЫ ================= */
  function sectionAwards() {
    const cur = history[selected] || {};
    const mAwards = cur.awards || [];
    /** Карточка награды: медальон + название, условие, мотивация, когда получена. */
    const medalBox = (g, got) => g.image
      ? `<span class="medal img-medal${got ? "" : " dim"}"><img src="${imgUrl(g.image)}" alt="${escHtml(g.title)}" loading="lazy"></span>`
      : `<span class="medal" style="--ac:${got ? g.color : "#3a4250"}"><span class="medal-glyph">${otp.awardArt(g, SITE_ROOT)}</span></span>`;
    const bookCard = (g, got, months) => `<div class="award-tile book${got ? " earned" : " locked"}${g.id === "perfect" ? " star-medal" : ""}">
        ${medalBox(g, got)}
        <div class="a-body">
          <div class="a-t">${g.title}${got && g.count > 1 ? ` <span class="got">· ×${g.count}</span>` : got ? ' <span class="got">· получена</span>' : ""}</div>
          <div class="a-r">${g.desc}</div>
          ${g.motiv ? `<div class="a-m">💪 ${g.motiv}</div>` : ""}
          <div class="a-when">${months && months.length ? "Получена: " + months.join(", ") : "Ещё не получена"}</div>
        </div>
      </div>`;
    /* «Хранитель времени» — автоматическая награда по итогам года:
       нет подтверждённых увольнительных и отгулов + есть накопленные часы. */
    const yearNow = String(new Date().getFullYear());
    const hasAbsence = myRequests().some((r) => r.status === "approved" &&
      (r.type === "leave" || r.type === "dayoff") && String(r.date || "").startsWith(yearNow));
    const balNow = hoursBalance();
    // без загруженных заявок судить нельзя: до синхронизации награду не показываем
    const timeKeeper = !!window.__reqsSynced && !hasAbsence && balNow.balance > 0;
    if (timeKeeper) earnedIds.add("time_keeper");
    const monthsOf = (g) => {
      if (g.id === "time_keeper" && timeKeeper) return [`итоги ${yearNow} года`];
      return (empAwards.find((a) => a.id === g.id) || {}).months;
    };
    const groupCards = annual => awardsCatalog.filter(g => !!g.annual === annual)
      .map(g => bookCard(g, earnedIds.has(g.id), monthsOf(g))).join("");
    const book = groupCards(false);
    const annualBook = groupCards(true);
    const accumulated = empAwards.map((a) => bookCard(a, true, a.months)).join("");

    const praises = emp.praise || [];
    const praiseBlock = praises.length ? `
      <div class="rec-block praise" data-reveal>
        <div class="rec-head">
          <h3><i class="ph-bold ph-megaphone"></i> Похвала от ИТ Директора</h3>
          <span class="rec-hint">вручается лично, с индивидуальной формулировкой «за что»</span>
        </div>
        <div class="rec-list">
          ${praises.map((x) => `<div class="rec-card" style="--rc:${x.color || "#f59e0b"}">
            <span class="rec-medal">${otp.awardArt({ id: "praise", glyph: x.glyph || "🏅" }, SITE_ROOT)}</span>
            <div class="rec-body">
              <div class="rec-degree">${escHtml(x.month || "")}</div>
              <div class="rec-title">${escHtml(x.title || "Похвала от ИТ Директора")}</div>
              <div class="rec-desc"><b>За что:</b> ${escHtml(x.reason || "")}</div>
            </div>
          </div>`).join("")}
        </div>
      </div>` : "";

    const rec = emp.recognition || [];
    const recBlock = rec.length ? `
      <div class="rec-block" data-reveal>
        <div class="rec-head">
          <h3><i class="ph-bold ph-medal"></i> Признание в Компании</h3>
          <span class="rec-hint">нагрудные знаки вручаются лично, вне метрик и рейтинга</span>
        </div>
        <div class="rec-list">
          ${rec.map((a) => `<div class="rec-card" style="--rc:${a.color}">
            <img class="rec-img" src="${imgUrl(a.image)}" alt="${escHtml(a.title)}" loading="lazy">
            <div class="rec-body">
              <div class="rec-degree">${a.degree} степень</div>
              <div class="rec-title">${escHtml(String(a.title).replace(/^Признание:\s*/, ""))}</div>
              <div class="rec-desc">${escHtml(a.desc || "")}</div>
            </div>
          </div>`).join("")}
        </div>
      </div>` : "";

    return `
    <section class="p-sec" data-reveal>
      ${praiseBlock}
      ${recBlock}
      <div class="awards-counter" data-reveal>
        <div class="ac-left">
          <div class="ac-num">${totalAwardsCount}</div>
          <div class="ac-cap">${awardWord(totalAwardsCount)} за всё время</div>
          <div class="ac-uniq">уникальных: <b>${empAwards.length}</b> из ${awardsCatalog.length}</div>
        </div>
        <div class="ac-top">
          ${empAwards.slice().sort((a, b) => (b.count || 1) - (a.count || 1)).slice(0, 5).map((a) => `<div class="ac-row"><span class="ac-g">${otp.awardArt(a, SITE_ROOT)}</span><span class="ac-n">${a.title}</span><span class="ac-c">×${a.count || 1}</span></div>`).join("") || '<span class="muted">Пока ни одной — всё впереди!</span>'}
          <div class="ac-hint">подробнее — карточками ниже: условие, мотивация и месяц получения</div>
        </div>
      </div>
    </section>

    <section class="p-sec">
      <div class="p-sec-head inline">
        <h2><i class="ph-bold ph-trophy"></i> Награды</h2>
        ${monthTabsHtml()}
      </div>
      <div class="sub-head" data-reveal><i class="ph ph-medal"></i> Награды за <span class="month-label">…</span></div>
      <div class="awards-row" id="month-awards" data-stagger></div>
      <div class="sub-head" data-reveal style="margin-top:22px">
        <i class="ph ph-stack"></i> Накоплено за всё время ·
        <b class="ac-inline">${totalAwardsCount}</b> ${awardWord(totalAwardsCount)}
        <span class="plan-when">· уникальных ${empAwards.length} из ${awardsCatalog.length}</span>
      </div>
      <div class="awards-book" data-stagger>${accumulated || '<p class="muted">Наград пока нет.</p>'}</div>
    </section>

    <section class="p-sec">
      <div class="sub-head" data-reveal><i class="ph ph-book-bookmark"></i> Справочник наград: что нужно сделать</div>
      <p class="tt-hint" style="margin:-6px 0 14px">условие получения, мотивация и месяц, когда награда уже была получена</p>
      <div class="awards-book">${book}</div>
      <h3 class="sub-head">Ежегодное «Признание»</h3>
      <p class="tt-hint">Награды вручает руководитель по итогам года.</p>
      <div class="awards-book">${annualBook || "Обновите страницу для загрузки наград."}</div>
    </section>

    ${robotMenuHtml()}`;
  }

  /* ================= РАЗДЕЛ: МОЙ РОСТ ================= */
  /* ================= РАЗДЕЛ: МОЙ РОСТ (дорожная карта развития) ================= */
  /* Путь до корня сайта (assets/ живут там) — вычисляем от текущего адреса страницы. */
  const SITE_ROOT = (() => {
    const parts = location.pathname.split("/").filter(Boolean);
    const t = parts.indexOf("team");
    if (t >= 0) return t ? "/" + parts.slice(0, t).join("/") + "/" : "/";
    return parts.length > 1 ? "/" + parts[0] + "/" : "/";
  })();
  const imgUrl = (rel) => SITE_ROOT + String(rel || "").replace(/^\/+/, "");

  function escHtml(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  const rmCard = () => D.roadmap || null;   // карта приходит только своя (OTP_EMP.roadmap)

  function rmLine(s) {
    // «Где брать: …» одной строкой, каждая часть с иконкой
    return escHtml(s).replace(/Где брать:\s*/, "")
      .replace(/Как делать:\s*/g, "</p><p class=\"rm-howline\">");
  }

  function rmStage(s, i, total) {
    return `<article class="rm-stage" data-rm="${s.n}" tabindex="0" role="button">
      <div class="rm-node">
        <span class="rm-num">${String(s.n).padStart(2, "0")}</span>
        ${i < total - 1 ? '<span class="rm-stem"></span>' : '<span class="rm-flag">🏁</span>'}
      </div>
      <div class="rm-body">
        <div class="rm-head">
          <h4>${escHtml(s.title)}</h4>
          ${s.tag ? `<span class="rm-tag">${escHtml(s.tag)}</span>` : ""}
        </div>
        ${(s.goals || []).length ? `<ul class="rm-goals">${s.goals.map((g) => `<li>${escHtml(g)}</li>`).join("")}</ul>` : ""}
        ${s.value ? `<div class="rm-value"><i class="ph-bold ph-heart"></i> ${escHtml(s.value)}</div>` : ""}
        <span class="rm-open">Что делать и где искать <i class="ph-bold ph-caret-right"></i></span>
      </div>
    </article>`;
  }

  function openStage(s) {
    const prev = document.getElementById("rm-modal");
    if (prev) prev.remove();
    const m = document.createElement("div");
    m.id = "rm-modal";
    m.className = "rm-modal";
    m.innerHTML = `<div class="rm-modal-box" role="dialog" aria-modal="true">
      <button class="rm-close" aria-label="Закрыть"><i class="ph-bold ph-x"></i></button>
      <div class="rm-modal-head">
        <span class="rm-num">${String(s.n).padStart(2, "0")}</span>
        <div>
          <h4>${escHtml(s.title)}</h4>
          ${s.tag ? `<span class="rm-tag">${escHtml(s.tag)}</span>` : ""}
        </div>
      </div>
      <div class="rm-modal-body">
        ${(s.goals || []).length ? `<div class="rm-block"><h5><i class="ph-bold ph-check-square"></i> Что нужно сделать</h5>
          <ul>${s.goals.map((g) => `<li>${escHtml(g)}</li>`).join("")}</ul></div>` : ""}
        ${s.theory ? `<div class="rm-block"><h5><i class="ph-bold ph-book-open"></i> Теория · около 10 часов, гибко</h5><p>${escHtml(s.theory)}</p></div>` : ""}
        ${s.practice ? `<div class="rm-block"><h5><i class="ph-bold ph-wrench"></i> Практика · 10 часов = 30 минут в день</h5><p>${escHtml(s.practice)}</p></div>` : ""}
        ${s.how ? `<div class="rm-block"><h5><i class="ph-bold ph-compass"></i> Где брать и как делать</h5><p>${rmLine(s.how)}</p></div>` : ""}
        ${s.mind ? `<div class="rm-block rm-mind"><h5>🧘 Личный навык и самопроверка</h5><p>${escHtml(s.mind)}</p></div>` : ""}
        ${s.value ? `<div class="rm-block rm-val"><h5><i class="ph-bold ph-heart"></i> Ценность этапа</h5><p>${escHtml(s.value)}</p></div>` : ""}
      </div>
    </div>`;
    document.body.appendChild(m);
    const close = () => m.remove();
    m.querySelector(".rm-close").addEventListener("click", close);
    m.addEventListener("click", (e) => { if (e.target === m) close(); });
    document.addEventListener("keydown", function onEsc(e) {
      if (e.key === "Escape") { close(); document.removeEventListener("keydown", onEsc); }
    });
  }

  function sectionGrowth() {
    const card = rmCard();
    if (!card) {
      return `
    <section class="p-sec" data-reveal>
      <div class="p-sec-head"><h2><i class="ph-bold ph-rocket-launch"></i> Мой рост</h2><span class="p-sec-hint">крупный план развития · пока в разработке</span></div>
      <div class="dev-card" data-reveal>
        <div class="dev-glow"></div>
        <div class="dev-ic"><i class="ph-bold ph-rocket-launch"></i></div>
        <div class="dev-big">В разработке</div>
        <p class="dev-sub">Здесь появится твой план развития: трек роста по метрикам, цели на квартал, ИПР и чек-листы для перехода на следующий уровень.</p>
        <div class="dev-steps">
          <div class="dev-step"><span>01</span> Индивидуальный план развития по зонам роста</div>
          <div class="dev-step"><span>02</span> Цели на квартал и прогресс по ним</div>
          <div class="dev-step"><span>03</span> Рекомендации наставника и чек-лист следующего уровня</div>
        </div>
      </div>
    </section>

    ${robotMenuHtml()}`;
    }

    return `
    <section class="p-sec" data-reveal>
      <div class="p-sec-head"><h2><i class="ph-bold ph-rocket-launch"></i> Мой рост</h2>
        <span class="p-sec-hint">индивидуальная дорожная карта развития</span></div>

      <div class="rm-hero" data-reveal>
        <div class="rm-hero-glow"></div>
        <div class="rm-hero-top">
          <span class="rm-badge"><i class="ph-bold ph-map-trifold"></i> Карта №${card.number} · ${escHtml(card.sheetLabel || "")}</span>
          ${card.subtitle ? `<span class="rm-route">${escHtml(card.subtitle)}</span>` : ""}
        </div>
        <h3 class="rm-path">Путь: <b>${escHtml(card.title)}</b></h3>
        ${card.goal ? `<p class="rm-goal"><i class="ph-bold ph-target"></i> <span>${escHtml(card.goal)}</span></p>` : ""}
        ${(card.values || []).length ? `<div class="rm-values">
          <span class="rm-values-h"><i class="ph-bold ph-diamond"></i> Ценности этого трека</span>
          <ul>${card.values.map((v) => `<li>${escHtml(v)}</li>`).join("")}</ul>
        </div>` : ""}
      </div>

      <div class="rm-map" data-reveal>
        <div class="rm-map-h">
          <h3><i class="ph-bold ph-signpost"></i> Этапы пути</h3>
          <span class="rm-hint">нажми на этап — покажу, что делать, где брать материалы и как закреплять навык</span>
        </div>
        <div class="rm-track">
          ${card.stages.map((s, i) => rmStage(s, i, card.stages.length)).join("")}
        </div>
      </div>
    </section>

    ${robotMenuHtml()}`;
  }

  /* ================= РАЗДЕЛ: СТАТИСТИКА ================= */
  function sectionStats() {
    const withKpi = history.filter((h) => avgOf(h) != null);
    const lastAvg = emp.avg;
    const best = withKpi.slice().sort((a, b) => avgOf(b) - avgOf(a))[0];
    bestMonthKey = best ? best.key : null;
    const bonusSum = history.reduce((s, h) => s + (h.bonus || 0), 0);
    const rows = history.map((h, i) => {
      const a = avgOf(h);
      const st = (starLog.find((r) => r.key === h.key) || {}).stars;
      return `<tr data-i="${i}" class="st-row${i === selected ? " is-now" : ""}">
        <td class="st-m">${h.month}</td>
        ${MKEYS.map((k) => `<td style="color:${h[k] != null ? metricColor(k) : "var(--muted)"}">${h[k] != null ? h[k] : "—"}</td>`).join("")}
        <td class="st-avg">${a != null ? a.toFixed(1) : "—"}</td>
        <td>${h.bonus != null ? otp.rub(h.bonus) : "—"}</td>
        <td>${st != null ? (st > 0 ? "+" + st : st) + " ⭐" : "—"}</td>
        <td>${(h.awards || []).length}</td>
      </tr>`;
    }).join("");

    return `
    <section class="p-sec" data-reveal>
      <div class="p-sec-head"><h2><i class="ph-bold ph-chart-line"></i> Статистика</h2><span class="p-sec-hint">вся динамика за период · клик по графику или строке — детализация месяца</span></div>
      <div class="stat-cards">
        <button type="button" class="stat-card is-link" data-action="avg" title="Показать KPI по каждому месяцу">
          <span class="sc-k">Средний KPI</span><span class="sc-v">${lastAvg != null ? lastAvg.toFixed(1) : "—"}</span>
          <span class="sc-s">${trend.delta > 0 ? "▲ +" + trend.delta : "▼ " + trend.delta} за период</span>
          <span class="sc-go">детализация по месяцам <i class="ph-bold ph-arrow-down"></i></span>
        </button>
        <button type="button" class="stat-card is-link" data-action="best" title="Открыть этот месяц в детализации">
          <span class="sc-k">Лучший месяц</span><span class="sc-v">${best ? best.month.split(" ")[0] : "—"}</span>
          <span class="sc-s">${best ? "avg " + avgOf(best).toFixed(1) : "нет данных"}</span>
          <span class="sc-go">перейти к месяцу <i class="ph-bold ph-arrow-down"></i></span>
        </button>
        <button type="button" class="stat-card is-link" data-action="stars" title="Журнал: когда и за что получены звёзды">
          <span class="sc-k">Звёзд всего</span><span class="sc-v">${emp.stars || 0}</span>
          <span class="sc-s">LVL ${lvl} · ${inLvl}/${LVL_STEP} до след.</span>
          <span class="sc-go">за что начислены <i class="ph-bold ph-arrow-right"></i></span>
        </button>
        <button type="button" class="stat-card is-link" data-action="bonus" title="Страница «Бонусы» — разбивка сумм">
          <span class="sc-k">Бонусы за период</span><span class="sc-v">${otp.rub(bonusSum)}</span>
          <span class="sc-s">${history.filter((h) => h.bonus != null).length} ${plMonths(history.filter((h) => h.bonus != null).length)} с бонусом</span>
          <span class="sc-go">из чего сложилось <i class="ph-bold ph-arrow-right"></i></span>
        </button>
        <button type="button" class="stat-card is-link" data-action="awards" title="Страница «Награды» — карточки и справочник">
          <span class="sc-k">Наград получено</span><span class="sc-v">${totalAwardsCount}</span>
          <span class="sc-s">уникальных ${empAwards.length} из ${awardsCatalog.length}</span>
          <span class="sc-go">все награды <i class="ph-bold ph-arrow-right"></i></span>
        </button>
      </div>
    </section>

    <section class="p-sec">
      <div class="detail-bar" data-reveal>
        <span class="db-k">Детализация месяца:</span>
        <b class="month-label">…</b>
        <span class="db-v" id="detail-avg"></span>
        <span class="db-sp"></span>
        ${monthTabsHtml()}
      </div>
      <div class="grid grid-2">
        <div class="card" data-reveal>
          <h3 style="margin-bottom:4px">${personalStats ? "Профиль за" : "Средний профиль команды за"} <span class="month-label">…</span></h3>
          <p class="tt-hint" style="margin-bottom:16px">${personalStats ? "5 метрик выбранного месяца" : "средние по " + teamMembers + " специалистам"}</p>
          <div class="chart-box"><canvas id="chart-radar"></canvas></div>
        </div>
        <div class="card" data-reveal>
          <h3 style="margin-bottom:4px">Средний KPI по месяцам</h3>
          <p class="tt-hint" style="margin-bottom:16px">клик по точке — показать этот месяц в детализации</p>
          <div class="chart-box"><canvas id="chart-avg"></canvas></div>
        </div>
        <div class="card" data-reveal>
          <h3 style="margin-bottom:4px">Бонусы по месяцам</h3>
          <p class="tt-hint" style="margin-bottom:16px">клик по столбцу — детализация месяца ниже</p>
          <div class="chart-box"><canvas id="chart-bonus"></canvas></div>
        </div>
        <div class="card" data-reveal>
          <h3 style="margin-bottom:4px">${personalStats ? "Все метрики в динамике" : "Все метрики команды в динамике"}</h3>
          <p class="tt-hint" style="margin-bottom:16px">клик по месяцу — детализация</p>
          <div class="chart-box"><canvas id="chart-lines"></canvas></div>
        </div>
      </div>
    </section>

    <section class="p-sec">
      <div class="sub-head" data-reveal><i class="ph ph-table"></i> Все данные по месяцам</div>
      <div class="stat-table-wrap" data-reveal>
        <table class="stat-table">
          <thead><tr><th>Месяц</th>${MKEYS.map((k) => `<th title="${metricLabel(k)}">${metricEmoji(k)} ${metricLabel(k)}</th>`).join("")}<th>Средний</th><th>Бонус</th><th>Звёзды</th><th>Награды</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <div class="grid grid-2" style="margin-top:20px">
        <div class="card" data-reveal><h3 style="margin-bottom:10px"><i class="ph ph-receipt"></i> Детализация бонусов: <span class="month-label">…</span></h3><div id="detail-money"></div></div>
        <div class="card" data-reveal><h3 style="margin-bottom:10px"><i class="ph ph-medal"></i> Награды месяца: <span class="month-label">…</span></h3><div class="awards-row" id="detail-awards"></div></div>
      </div>
      ${personalStats ? "" : `<p class="tt-hint" style="margin-top:12px">По должности KPI не ведётся — в таблице и графиках показаны средние значения команды (${teamMembers} специалистов).</p>`}
    </section>

    ${showBoard ? `<section class="p-sec"><div class="sub-head" data-reveal><i class="ph ph-trophy"></i> Турнирная таблица команды · ${D.meta.updated}</div><div id="leaderboard" class="lb" data-reveal></div></section>` : ""}

    ${robotMenuHtml()}`;
  }

  /* ================= РАЗДЕЛ: ПРАВИЛА (книга) ================= */
  function sectionRules() {
    return `
    <section class="p-sec" data-reveal>
      <div class="p-sec-head"><h2><i class="ph-bold ph-book-open"></i> Правила игры</h2><span class="p-sec-hint">листай страницы кнопкой «Далее»</span></div>
      <div class="book" id="book" data-reveal>
        <div class="book-frame">
          <div class="book-top"><span class="book-chapter" id="book-chapter">Глава 1</span><span class="book-pages" id="book-pages">1 / 1</span></div>
          <div class="book-stage" id="book-stage"><article class="book-page" id="book-page"></article></div>
          <div class="book-nav">
            <button class="bk-btn" type="button" id="bk-prev"><i class="ph-bold ph-caret-left"></i> Назад</button>
            <div class="bk-dots" id="bk-dots"></div>
            <button class="bk-btn bk-next" type="button" id="bk-next">Далее <i class="ph-bold ph-caret-right"></i></button>
          </div>
        </div>
      </div>
    </section>

    ${robotMenuHtml()}`;
  }

  /* ---------- галерея правил «как в книге» ---------- */
  function bookPages() {
    const lvlRows = (from, to) => RULE_LEVELS.filter((L) => L.lvl >= from && L.lvl <= to).map((L) => `
      <div class="bk-lvl${L.lvl === lvl ? " is-now" : ""}">
        <div class="bk-lvl-h"><span class="bk-lvl-n">LVL ${L.lvl}</span> <b>${L.title}</b> <span class="bk-lvl-s">${L.stars}</span>${L.lvl === lvl ? ' <span class="got">· твой уровень сейчас</span>' : ""}</div>
        <ul>${L.perks.map((x) => `<li>${x}</li>`).join("")}</ul>
      </div>`).join("");
    const starLead = (RULES.stars || []).filter((x) => x.kind === "info" && x.icon === "🎖").map((x) => `<div class="rule-tile"><span class="rule-ic">${x.icon}</span><div><div class="rule-t">${x.title}</div><div class="rule-d">${x.text}</div></div></div>`).join("");
    const starGain = (RULES.stars || []).filter((x) => x.kind === "gain").map((x) => `<div class="rule-tile"><span class="rule-ic">${x.icon}</span><div><div class="rule-t">${x.title}</div><div class="rule-d">${x.text}</div></div></div>`).join("");
    const starLose = (RULES.stars || []).filter((x) => x.kind === "loss").map((x) => `<div class="rule-tile"><span class="rule-ic">${x.icon}</span><div><div class="rule-t">${x.title}</div><div class="rule-d">${x.text}</div></div></div>`).join("");
    const bonusRules = (D.bonusRules || []).map((b) => `<div class="bk-bonus"><div class="bk-b-h"><span class="bk-b-ic">${b.icon}</span><b>${b.title}</b></div><div class="bk-b-t">${b.text}</div>${b.example ? `<div class="bk-b-e">${b.example}</div>` : ""}</div>`).join("");
    const award = (a) => `<div class="bk-award"><span class="bk-a-ic">${otp.awardArt(a, SITE_ROOT)}</span><div><div class="bk-a-t">${a.title}</div><div class="bk-a-d">${a.desc}</div>${a.motiv ? `<div class="bk-a-m">${a.motiv}</div>` : ""}</div></div>`;
    const cat = (id) => {
      const entry = awardsCatalog.find((a) => a.id === id);
      return entry ? award(entry) : "";
    };
    const autoAwards = ["legend", "pro", "growing", "starter"].map(cat).join("");
    const metricAwards = ["top", "perfect", "quality", "learning", "initiative", "engagement", "discipline"].map(cat).join("");
    const manualAwards = ["breakthrough", "stability", "hero", "changer", "seller", "budget", "ai_leader"].map(cat).join("");

    return [
      {
        chapter: "Глава 1", title: "Как устроена игра",
        html: `<p>Система держится на четырёх вещах: <b>KPI</b>, <b>звёзды</b>, <b>уровни</b> и <b>бонусы</b>.</p>
        <ol class="bk-list">
          <li>Каждый месяц руководитель оценивает пять метрик от 1 до 10: качество, обучаемость, инициатива, вовлечённость и требования к работе. Их средний балл — твой <b>средний KPI</b>.</li>
          <li>За результат месяца начисляются <b>звёзды</b> ⭐ — за рост, удержание высокой планки, награды и особые заслуги. Лимита нет: чем больше оснований, тем больше звёзд.</li>
          <li>Каждые <b>${LVL_STEP} звёзд</b> дают новый <b>уровень (LVL)</b>. Уровней десять: от «Новичка» до «Легенды отдела». Звёзды можно и терять — тогда уровень понижается.</li>
          <li>Уровень открывает возможности: приоритет в графике, отпуске и увольнительных, бонусные задачи, наставничество, своё направление, участие в жизни отдела.</li>
          <li>Параллельно идут <b>деньги</b>: KPI месяца, смены вне графика, продажа списанной техники, оптимизация связи, точечные задачи. Всё это — главы ниже.</li>
        </ol>
        <p class="bk-note">Сейчас ты на <b>LVL ${lvl} «${lvlNow ? lvlNow.title : ""}»</b>, у тебя <b>${emp.stars || 0} ⭐</b>${lvlNext ? ` — до LVL ${lvlNext.lvl} «${lvlNext.title}» осталось <b>${starsNeed} ${plStars(starsNeed)}</b>` : " — это максимальный уровень"}.</p>`,
      },
      {
        chapter: "Глава 2", title: "Как начисляются звёзды",
        html: `<p>Основания <b>суммируются</b> — за один месяц можно заработать столько звёзд, сколько оснований сработало. Лимита нет.</p>${starLead}${starGain}
        <p class="bk-note">Простой пример: месяц с ростом среднего KPI до 9.2, двумя новыми наградами и одной звездой от руководителя — это <b>4 звезды за месяц</b>.</p>`,
      },
      {
        chapter: "Глава 3", title: "Когда звёзды снимают и падает уровень",
        html: `<p>Звёзды можно терять — и потери тоже не ограничены.</p>${starLose}
        <p>Если снятие опускает счётчик ниже границы уровня, <b>уровень понижается</b>. Например: было ровно 10 звёзд (LVL 2), сняли одну — стало 9, и ты снова LVL 1. Ниже 1-го уровня не падаем, ниже нуля звёзды не уходят.</p>
        <p class="bk-note">Звёзды внутри уровня показаны в карточке «Мой LVL». Там же — журнал, за что именно пришла или ушла каждая звезда.</p>`,
      },
      {
        chapter: "Глава 4", title: "Как растёт уровень: таблица уровней",
        html: `<p>Стартовый уровень — <b>LVL 1 «Новичок»</b>. Каждые <b>${LVL_STEP} звёзд</b> поднимают на следующий уровень; потеря звёзд может опустить назад.</p>
        <div class="bk-table">
          <div class="bk-tr bk-th"><span>Уровень</span><span>Звание</span><span>Нужно звёзд</span></div>
          ${RULE_LEVELS.map((L) => `<div class="bk-tr${L.lvl === lvl ? " is-now" : ""}"><span>LVL ${L.lvl}</span><span>${L.title}</span><span>${L.stars}</span></div>`).join("")}
        </div>
        <p class="bk-note">Максимум — LVL ${RULES.maxLvl || 10} «Легенда отдела»: это 90+ звёзд за всю работу в отделе.</p>`,
      },
      { chapter: "Глава 5", title: "Что даёт LVL 1–3", html: `<p>Первые уровни — про базу: свои результаты, приоритет в личных планах и графике.</p>${lvlRows(1, 3)}` },
      { chapter: "Глава 6", title: "Что даёт LVL 4–6", html: `<p>Средние уровни — про деньги и влияние: отпуск, бонусные задачи, линия поддержки, наставничество.</p>${lvlRows(4, 6)}` },
      { chapter: "Глава 7", title: "Что даёт LVL 7–8", html: `<p>Здесь ты становишься тем, кто задаёт стандарты: своё направление, мини-команда, аудит качества коллег.</p>${lvlRows(7, 8)}` },
      { chapter: "Глава 8", title: "Что даёт LVL 9–10", html: `<p>Верхние уровни — прямое участие в управлении отделом и в распределении ресурсов.</p>${lvlRows(9, 10)}` },
      {
        chapter: "Глава 9", title: "Финансовые бонусы: за что платят",
        html: `<p>Бонус за месяц собирается из нескольких категорий. Ниже — что за ними стоит и какие суммы встречаются в отделе.</p>${bonusRules}
        <p class="bk-note">Твоя сумма за конкретный месяц — на странице «Бонусы», детализация по каждому начислению открывается там же.</p>`,
      },
      {
        chapter: "Глава 10", title: "Карта доходов: из чего складывается доход",
        html: `<p>Доход складывается из двух частей — <b>фиксированной оплаты</b> и <b>бонусной части</b>.</p>
        <ol class="bk-list">
          <li><b>Фиксированная оплата</b> — за выполнение должностных обязанностей в течение месяца. Состоит из оклада и премии; размер премии у каждого свой (25% или 30% от оклада).</li>
          <li>Премия считается как <b>100%</b> из четырёх критериев: стандарты и регламенты — 25%, закрыто или передано на другие линии не менее 80% заявок — 25%, задача завершена в срок заказчика — 10%, отсутствие денежных, репутационных и регуляторных потерь — 40%.</li>
          <li><b>Бонусная часть</b> — переменная и не гарантирована: выходные смены, индивидуальный KPI, командный KPI (SLA), продажа устаревшего оборудования, задачи ООО МКК «Тания», компенсация ИИ-инструментов, транспортные расходы, автоматизация и оптимизация, экономия расходов, работа в нерабочее время и решение руководителя.</li>
          <li>Бонус считается по итогам месяца и <b>может быть отрицательным</b>: при среднем KPI ниже 5 штраф вычитается из премии.</li>
        </ol>
        <p class="bk-note">Подробное описание каждого пункта и калькулятор, где можно посчитать свой вариант, — в разделе <b>«Карта доходов»</b>.</p>`,
      },
      { chapter: "Глава 11", title: "Награды за KPI месяца", html: `<p>Эти четыре награды приходят автоматически по среднему KPI месяца — они же дают звёзды за новые награды.</p>${autoAwards}` },
      { chapter: "Глава 12", title: "Награды за метрики и лидерство", html: `<p>Эти награды отмечают результат по конкретным метрикам и место в рейтинге месяца.</p>${metricAwards}` },
      { chapter: "Глава 13", title: "Награды за поступки и пользу отделу", html: `<p>Эти награды не считаются по формулам — их отмечает руководитель за конкретные дела месяца.</p>${manualAwards}
        <p class="bk-note">Отдельно по итогам: <b>«Хранитель времени»</b> — автоматическая награда тем, у кого за год нет увольнительных и отгулов и при этом есть накопленные часы; <b>«Лидер ИИ»</b> — тем, кто применяет ИИ в работе с ощутимым эффектом.</p>` },
      {
        chapter: "Глава 14", title: "Как заработать больше звёзд",
        html: `<ol class="bk-list">
          <li><b>Держи рост.</b> Даже +0.2 к среднему KPI — это звезда за рост.</li>
          <li><b>Не сбавляй после рывка.</b> Средний ${HOLD.toFixed(1)} и выше даёт звезду за удержание — отдельно от роста.</li>
          <li><b>Поднимай метрики до 10.</b> Каждая метрика 10/10 — своя награда, а каждая новая награда — звезда.</li>
          <li><b>Копи награды.</b> Каждые ${LVL_STEP} однотипных наград — ещё одна звезда.</li>
          <li><b>Бери сложные задачи.</b> Особые заслуги руководитель отмечает отдельной звездой — с записью в журнале, за что именно.</li>
          <li><b>Не роняй больше чем на ${DROP.toFixed(1)}.</b> Падение на ${DROP.toFixed(1)}+ снимает звезду, а средний ниже ${(RULES.low || 5).toFixed(1)} — ещё одну. Отыгрывать всегда дороже, чем удержать.</li>
        </ol>
        <p class="bk-note">Твой ориентир на следующий месяц: ${lvlNext ? `дойти до <b>LVL ${lvlNext.lvl} «${lvlNext.title}»</b> — это ${starsNeed} ${plStars(starsNeed)}` : "удержать максимальный уровень и помогать расти команде"}.</p>`,
      },
    ];
  }


  /* ================= РАЗДЕЛ: МОЙ ГРАФИК (смены, отпуска, часы) ================= */
  const SCHED = (D && D.schedule) || { months: {} };
  const ME_SLUG = emp.slug || emp.id;
  if (emp.canManage) window.OTP_ACTOR = emp.fullName;
  const isMine = (r) => [emp.slug, emp.id, window.OTP_BOOT?.slug].filter(Boolean).includes(r.empSlug);
  const ME_FIO = (SCHED && SCHED.fio) || emp.fullName;
  const WD = ["воскресенье", "понедельник", "вторник", "среда", "четверг", "пятница", "суббота"];
  const WD_SHORT = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];
  const MON_GEN = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];
  const isoOf = (dt) => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}`;
  const dmy = (dt) => `${String(dt.getDate()).padStart(2, "0")}.${String(dt.getMonth() + 1).padStart(2, "0")}.${dt.getFullYear()}`;
  const addDays = (dt, n) => { const d = new Date(dt.getTime()); d.setDate(d.getDate() + n); return d; };
  const surname = (f) => String(f || "").split(" ")[0].toLowerCase().replace("ё", "е");
  const samePerson = (a, b) => !!a && !!b && surname(a) === surname(b);
  const calendar = window.OTP_CALENDAR;
  const calendarHtml = (date) => calendar.html(date, D.calendarOccasions);

  const calendarToday = calendar.today();
  const CUR_YEAR = calendarToday.getFullYear();
  const requestedMonth = SECTION === "graph" ? new URLSearchParams(location.search).get("month") : null;
  const graphMonthOffset = [-1, 0, 1].find((offset) =>
    isoOf(new Date(CUR_YEAR, calendarToday.getMonth() + offset, 1)) === requestedMonth);
  const graphPeriod = { "-1": "prev", 0: "month", 1: "next" }[graphMonthOffset] || "today";
  const GS = { period: graphPeriod, scope: "me", year: CUR_YEAR, day: calendarToday.getDate(), showPast: false };
  /* порядок отделa: сначала по времени смены, затем по линии (L0 → L3) */
  const LINE_ORDER = [...calendar.roles.map((role) => role.line), "L0", "L1.1", "L1.2", "L2.1", "L2.2", "L2.3", "L2.4", "L3"];
  const timeRank = (sh) => { const h = sh && sh.time ? parseInt(String(sh.time).slice(0, 2), 10) : NaN; return Number.isFinite(h) ? h : 9; };
  const lineRank = (ln) => (ln ? (LINE_ORDER.indexOf(ln.id) < 0 ? 50 : LINE_ORDER.indexOf(ln.id)) : 99);

  const schedAvailable = (iso) => !!(SCHED && SCHED.months && SCHED.months[iso]);
  function schedFor(fio, iso) {
    const M = SCHED && SCHED.months && SCHED.months[iso];
    if (!M) return null;
    for (const [f, days] of Object.entries(M.shifts || {})) if (samePerson(f, fio)) return days;
    return null;
  }
  function shiftOn(fio, dt) {
    const days = schedFor(fio, isoOf(dt));
    const shift = days?.[dt.getDate()] || null;
    return dt.getMonth() === 0 && dt.getDate() <= 2 && ["X", "Х"].includes(shift?.sym)
      ? { ...shift, kind: "off", title: "Общий выходной" } : shift;
  }
  function lineOn(fio, dt) {
    if (shiftOn(fio, dt)?.approvedDayoff) return null;
    const weekend = dt.getDay() === 0 || dt.getDay() === 6;
    const M = SCHED && SCHED.months && SCHED.months[isoOf(dt)];
    if (!M || !M.lines) return null;
    const d0 = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate());
    const found = [];
    for (const [lid, info] of Object.entries(M.lines)) {
      if (!calendar.showAssignment(isoOf(dt), lid)) continue;
      const labels = info.labels || [];
      const weeks = info.weeks || [];
      for (let i = 0; i < labels.length; i++) {
        // в ячейке линии может быть несколько человек — приходит массивом
        const cell = weeks[i];
        const names = Array.isArray(cell) ? cell : [cell];
        if (!names.some((n) => samePerson(n, fio))) continue;
        const m = /^(\d{2})\.(\d{2})\s*-\s*(\d{2})\.(\d{2})$/.exec(String(labels[i]).trim());
        if (!m) continue;
        const y = dt.getFullYear();
        const from = new Date(y, +m[2] - 1, +m[1]);
        let to = new Date(y, +m[4] - 1, +m[3]);
        if (to < from) to = new Date(y + 1, +m[4] - 1, +m[3]);
        // Точное назначение руководителя на выходной отображается в личном графике.
        if (weekend && from.getTime() !== to.getTime()) continue;
        if (d0 >= from && d0 <= to) { found.push({ id: lid, title: info.title }); break; }
      }
    }
    if (!found.length) return null;
    // человек может стоять в нескольких линиях одной недели — показываем все
    return { id: found.map((f) => f.id).join(" + "), title: found[0].title, all: found };
  }
  const shiftBadge = (sh, opts = {}) => {
    if (!sh) return `<span class="gs-none">нет данных</span>`;
    const cls = `gs-sym k-${sh.kind}`;
    return `<span class="${cls}" title="${sh.title}${sh.time ? " · " + sh.time : ""}">${sh.sym}</span>`;
  };
  const isWork = (sh) => !!sh && ["shift", "weekend", "duty", "extra", "workoff", "trip", "seminar", "study"].includes(sh.kind);

  function vacationList(year) {
    const v = (SCHED && SCHED.vacations && SCHED.vacations[String(year)]) || null;
    if (!v) return [];
    for (const [fio, list] of Object.entries(v)) if (samePerson(fio, ME_FIO)) return list;
    return [];
  }
  function vacationsAll(year) {
    return (SCHED && SCHED.vacations && SCHED.vacations[String(year)]) || {};
  }
  function vacDiff(fromIso, toIso) {
    const a = new Date(fromIso + "T00:00:00"), b = new Date(toIso + "T00:00:00");
    return Math.round((b - a) / 86400000) + 1;
  }

  /* ---- заявки сотрудника (переработка / увольнительная / отгул) ---- */
  const REQ_KEY = "otp_hr_requests_v1";
  const loadReqs = () => { try { return JSON.parse(localStorage.getItem(REQ_KEY) || "[]"); } catch (e) { return []; } };
  const saveReqs = (list) => { try { localStorage.setItem(REQ_KEY, JSON.stringify(list)); } catch (e) {} };
  /* --- общий канал: заявки ходят через сервис Hermes, а не только в этом браузере --- */
  const CLOUD = window.OTP_CLOUD || null;
  async function remoteAll() { return CLOUD ? CLOUD.all() : null; }
  async function remotePush(list) { return CLOUD ? CLOUD.put(list) : false; }
  function mergeReqs(local, remote) {
    const by = {};
    for (const r of [...(remote || []), ...(local || [])]) {
      const prev = by[r.id];
      const fresh = (r.decided || r.created || "") > (prev && (prev.decided || prev.created || "") || "");
      if (!prev || fresh) by[r.id] = Object.assign({}, prev, r);
    }
    return Object.values(by);
  }
  async function syncReqs() {
    if (!CLOUD) return { online: false };
    const s = await CLOUD.sync();
    return s.online ? { online: true, count: (s.list || []).length } : { online: false };
  }
  const REQ_TYPES = {
    overtime: { label: "Переработка", icon: "ph-timer", accent: "good" },
    leave: { label: "Увольнительная", icon: "ph-door-open", accent: "warn" },
    dayoff: { label: "Отгул за вых. смену", icon: "ph-calendar-minus", accent: "info" },
  };
  function hoursOf(r) { return otp.reqHours(r); }        // «сырые» часы: время, hours или 8 ч за отгул
  function myRequests() {
    // показываем и отменённые — сотрудник должен видеть, что заявку сняли (и почему)
    const key = (r) => `${r.date || ""} ${r.type === "dayoff" ? "00:00" : (r.from || "00:00")}`;
    return loadReqs().filter(isMine)
      .sort((a, b) => key(b).localeCompare(key(a)));   // сверху — поздние даты, ниже — ранние
  }
  const HR_RULES = (D && D.hrRules) || { leaveMaxHours: 4, queueFromLvl: 2 };
  const MY_AVG = emp.avg;
  const QUEUE_LVL = (emp.lvl || 1) >= (HR_RULES.queueFromLvl || 2);
  function hoursBalance() {
    let plus = 0, minus = 0, dayoffs = 0;
    for (const r of myRequests()) {
      if (r.status !== "approved") continue;
      const h = hoursOf(r);
      if (r.type === "dayoff") { dayoffs += h; continue; }   // отгул — только справочная сумма
      // единое правило сайта: решает руководитель (галка «не списывать»), KPI не участвует
      const d = otp.reqDelta(r);
      if (d >= 0) plus += d; else minus += -d;
    }
    const base = emp.hours_base || 0;
    return { base, plus: Math.round(plus * 10) / 10, minus: Math.round(minus * 10) / 10,
             dayoffs: Math.round(dayoffs * 10) / 10,
             balance: Math.round((base + plus - minus) * 10) / 10 };
  }
  const fmtH = (h) => (Math.round(h * 10) / 10).toString().replace(".", ",") + " ч";
  const statusChip = (r) => {
    if (r.status === "approved") {
      const dec = otp.reqDecision(r);
      return `<span class="req-st ok"><i class="ph-bold ph-check-circle"></i> подтверждено</span>${dec ? `<span class="hj-dec">${dec}</span>` : ""}`;
    }
    if (r.status === "rejected") return `<span class="req-st no"><i class="ph-bold ph-x-circle"></i> отказано</span>`;
    if (r.status === "cancelled") return `<span class="req-st cancel"><i class="ph-bold ph-prohibit"></i> отменено${r.cancelledBy === "boss" ? " руководителем" : r.cancelledBy === "emp" ? " тобой" : ""}</span>`;
    return `<span class="req-st wait"><i class="ph-bold ph-hourglass-medium"></i> на согласовании</span>`;
  };

  function fmtPeriod(p) {
    const f = new Date(p.from + "T00:00:00"), t = new Date(p.to + "T00:00:00");
    const sameMonth = f.getMonth() === t.getMonth();
    return `с ${f.getDate()} ${MON_GEN[f.getMonth()]}${sameMonth ? "" : " " + (f.getFullYear() !== t.getFullYear() ? f.getFullYear() : "")} по ${t.getDate()} ${MON_GEN[t.getMonth()]} ${t.getFullYear()}`;
  }

  function dayCard(dt, fio, opts = {}) {
    const sh = shiftOn(fio, dt);
    const ln = lineOn(fio, dt);
    const workplace = workplaceOn(fio, dt, sh);
    const kind = sh ? sh.kind : "none";
    return `<div class="gd-card k-${kind}${opts.mine ? " mine" : ""}">
      <div class="gd-head"><span class="gd-wd">${WD_SHORT[dt.getDay()]}</span><span class="gd-date">${dt.getDate()} ${MON_GEN[dt.getMonth()].slice(0, 3)}</span>${opts.mine ? '<span class="gd-me">моя смена</span>' : ""}</div>
      ${calendarHtml(dt)}
      ${sh ? `<div class="gd-body">
          <div class="gd-shift"><span class="gs-sym k-${sh.kind}">${sh.sym}</span><span class="gd-shift-t">${sh.title}</span></div>
          ${sh.time ? `<div class="gd-time"><i class="ph ph-clock"></i> ${sh.time}</div>` : ""}
          ${workplace ? `<div class="gd-line"><i class="ph ph-map-pin"></i> ${workplace}</div>` : ""}
          ${(sh.breaks || []).length ? `<div class="gd-breaks"><span class="gd-bl"><i class="ph-bold ph-coffee"></i> Перерывы</span>${sh.breaks.map((b) => `<span class="gd-bv">${b}</span>`).join("")}</div>` : ""}
          ${sh.lunch ? `<div class="gd-breaks"><span class="gd-bl"><i class="ph-bold ph-fork-knife"></i> Обед</span><span class="gd-bv lunch">${sh.lunch}</span></div>` : ""}
          ${ln ? `<div class="gd-line"><i class="ph ph-git-branch"></i> ${ln.id} · ${ln.title}</div>` : ""}
        </div>` : `<div class="gd-body"><div class="gs-none">смена не найдена</div></div>`}
    </div>`;
  }

  function workplaceOn(fio, dt, shift) {
    const places = SCHED?.months?.[isoOf(dt)]?.workplaces;
    if (!places || !calendar.hasWorkplace(shift?.sym)) return "";
    return calendar.workplaceTitles[calendar.workplaceOf(places, dt.getDate(), fio)];
  }

  function sectionGraph() {
    if (!SCHED) {
      return `<section class="p-sec" data-reveal><div class="p-sec-head"><h2><i class="ph-bold ph-calendar-check"></i> Мой график</h2></div>
        <div class="dev-card"><div class="dev-ic"><i class="ph-bold ph-calendar-x"></i></div><h3>График не загружен</h3>
        <p>Данные берутся из Confluence скриптом <code>scripts/fetch_confluence.py</code>.</p></div></section>${robotMenuHtml()}`;
    }
    const today = calendar.today();
    const periods = [
      ["today", "Сегодня", "ph-calendar-check"],
      ["tomorrow", "На завтра", "ph-calendar-plus"],
      ["week", "На неделю", "ph-calendar-dots"],
      ["prev", "Прошлый месяц", "ph-calendar-minus"],
      ["month", "Текущий месяц", "ph-calendar-blank"],
      ["next", "Следующий месяц", "ph-calendar-star"],
    ];
    const scopes = [["me", "Только я", "ph-user"], ["team", "Весь отдел", "ph-users-three"]];
    return `
    <section class="p-sec" data-reveal>
      <div class="p-sec-head"><h2><i class="ph-bold ph-calendar-check"></i> Мой график</h2><span class="p-sec-hint">смены, роли, отпуска и накопленные часы</span></div>

      <div class="gs-controls">
        <div class="gs-switch" id="gs-period">
          ${periods.map(([k, label, ic]) => `<button class="gs-btn${k === GS.period ? " on" : ""}" data-period="${k}"><i class="ph ${ic}"></i><span>${label}</span></button>`).join("")}
        </div>
        <div class="gs-switch" id="gs-scope">
          ${scopes.map(([k, label, ic]) => `<button class="gs-btn${k === GS.scope ? " on" : ""}" data-scope="${k}"><i class="ph ${ic}"></i><span>${label}</span></button>`).join("")}
        </div>
      </div>

      <div class="gs-panel" id="gs-panel"></div>
      <div class="gs-scroll" id="gs-north-summary" hidden></div>
      <details class="gs-hist" id="gs-workplaces" hidden>
        <summary><i class="ph-bold ph-map-pin"></i> Место работы отдела <span class="muted" id="gs-workplaces-month"></span></summary>
        <div id="gs-workplaces-table"></div>
      </details>
      ${calendar.scheduleLegend()}
    </section>

    <section class="p-sec" data-reveal>
      <div class="p-sec-head"><h2><i class="ph-bold ph-airplane-tilt"></i> Мои отпуска</h2>
        <label class="gs-past-toggle" title="Прошедшие отпуска скрываются — включи, чтобы увидеть историю года">
          <input type="checkbox" id="gs-past"> <span>показывать прошедшие</span>
        </label>
        <div class="gs-years" id="gs-years">
          ${[{ y: CUR_YEAR, label: "Текущий" }, { y: CUR_YEAR + 1, label: "Следующий" }].map(({ y, label }) => {
            const has = !!(SCHED.vacations && SCHED.vacations[String(y)]);
            return `<button class="gs-year${y === GS.year ? " on" : ""}${has ? "" : " empty"}" data-year="${y}">${label} <b>${y}</b></button>`;
          }).join("")}
        </div>
      </div>
      <div id="gs-vac"></div>
    </section>

    <section class="p-sec" data-reveal>
      <div class="p-sec-head"><h2><i class="ph-bold ph-hourglass-high"></i> Накопленные часы</h2><span class="p-sec-hint">только по тебе · считается по подтверждённым заявкам</span></div>
      <div id="gs-hours"></div>
      <div class="gs-actions">
        <button class="gs-act" data-form="overtime"><i class="ph-bold ph-timer"></i><span><b>Зарегистрировать переработку</b><i>с указанием времени и задач</i></span></button>
        <button class="gs-act" data-form="leave"><i class="ph-bold ph-door-open"></i><span><b>Взять увольнительную</b><i>не более 4 часов в день</i></span></button>
        <button class="gs-act" data-form="dayoff"><i class="ph-bold ph-calendar-minus"></i><span><b>Взять отгул за вых. смену</b><i>компенсация выходной смены</i></span></button>
      </div>
      <details class="gs-hist">
        <summary><i class="ph-bold ph-clock-counter-clockwise"></i> История заявок <span class="muted" id="gs-req-count"></span><i class="ph-bold ph-caret-down gs-hist-ar"></i></summary>
        <div id="gs-history"></div>
      </details>
      <div id="gs-adj"></div>
    </section>

    <div class="otp-modal" id="gs-modal" hidden>
      <div class="otp-modal-box">
        <button class="otp-modal-x" type="button" id="gs-modal-x"><i class="ph-bold ph-x"></i></button>
        <h3 id="gs-modal-title">Заявка</h3>
        <form id="gs-form"></form>
      </div>
    </div>

    ${robotMenuHtml()}`;
  }

  function graphInit() {
    const panel = document.getElementById("gs-panel");
    if (!panel || !SCHED) return;
    const today = calendar.today();
    const isoMonthOf = (period) => {
      if (period === "next") { const d = new Date(today.getFullYear(), today.getMonth() + 1, 1); return isoOf(d); }
      if (period === "prev") { const d = new Date(today.getFullYear(), today.getMonth() - 1, 1); return isoOf(d); }
      return isoOf(today);
    };

    function renderPanel() {
      if (window.OTP_GRAPH && !window.OTP_GRAPH.ready()) return;
      const iso = isoMonthOf(GS.period);
      const locationMonth = GS.period === "tomorrow" ? isoOf(addDays(today, 1)) : iso;
      const locationSchedule = SCHED.months[locationMonth];
      const workplacePanel = document.getElementById("gs-workplaces");
      const north = document.getElementById("gs-north-summary");
      north.hidden = true;
      workplacePanel.hidden = !locationSchedule?.workplaces;
      if (!workplacePanel.hidden) {
        const [year, month] = locationMonth.split("-").map(Number);
        const people = Object.keys(locationSchedule.shifts || {}).sort((a, b) => a.localeCompare(b, "ru"))
          .map((name) => ({ id: name, name }));
        const days = Array.from({ length: new Date(year, month, 0).getDate() }, (_, index) => index + 1);
        document.getElementById("gs-workplaces-month").textContent = `${MON_GEN[month - 1]} ${year}`;
        const workplaceArgs = [people, days, locationSchedule.workplaces,
          (fio, day) => calendar.hasWorkplace(locationSchedule.shifts[fio]?.[day]?.sym)];
        north.innerHTML = calendar.northWeekTable(...workplaceArgs, locationMonth);
        north.hidden = !north.innerHTML;
        document.getElementById("gs-workplaces-table").innerHTML = calendar.workplaceTable(...workplaceArgs);
      }
      if (GS.period === "today" || GS.period === "tomorrow") {
        const dt = GS.period === "tomorrow" ? addDays(today, 1) : today;
        const head = `<div class="gs-day-head"><b>${WD[dt.getDay()]}, ${dt.getDate()} ${MON_GEN[dt.getMonth()]}</b>
          <span>${GS.scope === "me" ? "твоя смена" : "кто на смене"}</span></div>`;
        if (GS.scope === "me") { panel.innerHTML = head + dayCard(dt, ME_FIO, { mine: true }); return; }
        const M = SCHED.months[isoOf(dt)] || { shifts: {} };
        const working = [], offs = [];
        for (const fio of Object.keys(M.shifts || {})) {
          const sh = shiftOn(fio, dt);
          if (!sh) continue;
          (isWork(sh) ? working : offs).push([fio, sh]);
        }
        const lineOf_ = (fio) => { const l = lineOn(fio, dt); return l ? `${l.id} · ${l.title}` : ""; };
        working.sort((a, b) => timeRank(a[1]) - timeRank(b[1]) || lineRank(lineOn(a[0], dt)) - lineRank(lineOn(b[0], dt)) || a[0].localeCompare(b[0]));
        panel.innerHTML = head + calendarHtml(dt) + `<div class="gs-team-day">
          <div class="gs-team-col"><div class="gs-team-h"><i class="ph-bold ph-briefcase"></i> На смене — ${working.length}</div>
            ${working.map(([fio, sh]) => `<div class="gs-row${samePerson(fio, ME_FIO) ? " mine" : ""}">
              <span class="gs-sym k-${sh.kind}">${sh.sym}</span>
              <span class="gs-fio">${fio}</span>
              <span class="gs-time">${sh.time || ""}</span>
              <span class="gs-ln">${[lineOf_(fio), workplaceOn(fio, dt, sh)].filter(Boolean).join(" · ")}</span></div>`).join("") || '<p class="muted">Никто не работает</p>'}</div>
          <div class="gs-team-col"><div class="gs-team-h"><i class="ph-bold ph-moon"></i> Отдыхают — ${offs.length}</div>
            ${offs.map(([fio, sh]) => `<div class="gs-row${samePerson(fio, ME_FIO) ? " mine" : ""}">
              <span class="gs-sym k-${sh.kind}">${sh.sym}</span><span class="gs-fio">${fio}</span>
              <span class="gs-time">${sh.title}</span></div>`).join("") || '<p class="muted">Все на смене</p>'}</div>
        </div>`;
        return;
      }
      if (GS.period === "week") {
        const days = Array.from({ length: 7 }, (_, i) => addDays(today, i));
        const head = `<div class="gs-day-head"><b>7 дней: ${days[0].getDate()} ${MON_GEN[days[0].getMonth()].slice(0, 3)} — ${days[6].getDate()} ${MON_GEN[days[6].getMonth()].slice(0, 3)}</b><span>${GS.scope === "me" ? "твои смены" : "смены отдела"}</span></div>`;
        if (GS.scope === "me") {
          panel.innerHTML = head + `<div class="gs-week">${days.map((dt) => dayCard(dt, ME_FIO, { mine: true })).join("")}</div>`;
          return;
        }
        panel.innerHTML = head + `<div class="gs-scroll"><table class="gs-table">${weekTable(days)}</table></div>`;
        return;
      }
      // месяц (текущий) — сетка или таблица отдела
      const [y, m] = iso.split("-").map(Number);
      const first = new Date(y, m - 1, 1);
      const lastDay = new Date(y, m, 0).getDate();
      const head = `<div class="gs-day-head"><b>${MON_GEN[m - 1]} ${y}</b><span>${schedAvailable(iso)
        ? (GS.scope === "me" ? "твои смены" : "график отдела") : "смены ещё не загружены"}</span></div>`;
      if (GS.scope === "me") {
        const pad = (first.getDay() + 6) % 7;
        let cells = "";
        for (let i = 0; i < pad; i++) cells += `<div class="gs-cell empty"></div>`;
        for (let d = 1; d <= lastDay; d++) {
          const dt = new Date(y, m - 1, d);
          const sh = shiftOn(ME_FIO, dt);
          const ln = lineOn(ME_FIO, dt);
          const workplace = workplaceOn(ME_FIO, dt, sh);
          const cur = d === GS.day ? " cur" : "";
          cells += `<div class="gs-cell${cur}${sh ? " k-" + sh.kind : ""}" data-day="${d}" title="${sh ? sh.title + (sh.time ? " · " + sh.time : "") : ""}">
            <span class="gs-d">${d}</span>
            ${sh ? `<span class="gs-sym k-${sh.kind}">${sh.sym}</span><span class="gs-t">${(sh.time || "").slice(0, 5)}</span>` : ""}
            ${ln ? `<span class="gs-l">${ln.id}</span>` : ""}
            ${workplace ? `<span class="gs-l">${workplace}</span>` : ""}
            ${calendarHtml(dt)}
          </div>`;
        }
        panel.innerHTML = head + `<div class="gs-cal-head">${["пн", "вт", "ср", "чт", "пт", "сб", "вс"].map((x) => `<span>${x}</span>`).join("")}</div>
          <div class="gs-cal">${cells}</div><div id="gs-day-detail" class="gs-detail"></div>`;
        panel.querySelectorAll(".gs-cell[data-day]").forEach((c) => c.addEventListener("click", () => {
          GS.day = +c.dataset.day;
          renderPanel();
          const dt = new Date(y, m - 1, GS.day);
          const box = document.getElementById("gs-day-detail");
          if (box) box.innerHTML = `<div class="gs-det-h">${WD[dt.getDay()]}, ${dt.getDate()} ${MON_GEN[dt.getMonth()]}</div>` + dayCard(dt, ME_FIO, { mine: true });
        }));
        return;
      }
      const M = SCHED.months[iso] || { shifts: {} };
      const firstWork = (fio) => {
        for (let d = 1; d <= lastDay; d++) { const sh = (M.shifts[fio] || {})[String(d)]; if (isWork(sh)) return { sh, dt: new Date(y, m - 1, d) }; }
        return { sh: null, dt: new Date(y, m - 1, 1) };
      };
      const fios = Object.keys(M.shifts || {}).sort((a, b) => {
        const A = firstWork(a), B = firstWork(b);
        return timeRank(A.sh) - timeRank(B.sh) || lineRank(lineOn(a, A.dt)) - lineRank(lineOn(b, B.dt)) || a.localeCompare(b);
      });
      const rows = fios.map((fio) => `<tr class="${samePerson(fio, ME_FIO) ? "mine" : ""}">
        <td class="gs-fio-td">${fio}${samePerson(fio, ME_FIO) ? ' <span class="gs-you">ты</span>' : ""}</td>
        ${Array.from({ length: lastDay }, (_, i) => {
          const sh = shiftOn(fio, new Date(y, m - 1, i + 1));
          return `<td class="gs-td${sh ? " k-" + sh.kind : ""}" title="${sh ? sh.title : ""}">${sh ? sh.sym : ""}</td>`;
        }).join("")}</tr>`).join("");
      panel.innerHTML = head + `<div class="gs-scroll"><table class="gs-table gs-month">
        <thead><tr><th>Сотрудник</th>${Array.from({ length: lastDay }, (_, i) => {
          const date = new Date(y, m - 1, i + 1);
          return `<th>${WD_SHORT[date.getDay()]}<br>${i + 1}${calendarHtml(date)}</th>`;
        }).join("")}</tr></thead>
        <tbody>${rows}</tbody></table></div>`;

      function weekTable(days) {
        const iso = isoOf(today);
        const M = SCHED.months[iso] || { shifts: {} };
        const fios = Object.keys(M.shifts || {}).sort((a, b) => {
          const ka = days.map((dt) => shiftOn(a, dt)).find(isWork) || null;
          const kb = days.map((dt) => shiftOn(b, dt)).find(isWork) || null;
          return timeRank(ka) - timeRank(kb) || lineRank(lineOn(a, days[0])) - lineRank(lineOn(b, days[0])) || a.localeCompare(b);
        });
        return `<thead><tr><th>Сотрудник</th>${days.map((dt) => `<th>${WD_SHORT[dt.getDay()]}<br>${dt.getDate()}${calendarHtml(dt)}</th>`).join("")}</tr></thead>
          <tbody>${fios.map((fio) => `<tr class="${samePerson(fio, ME_FIO) ? "mine" : ""}">
            <td class="gs-fio-td">${fio}${samePerson(fio, ME_FIO) ? ' <span class="gs-you">ты</span>' : ""}</td>
            ${days.map((dt) => { const sh = shiftOn(fio, dt); return `<td class="gs-td${sh ? " k-" + sh.kind : ""}" title="${sh ? sh.title + (sh.time ? " · " + sh.time : "") : ""}">${sh ? sh.sym : ""}</td>`; }).join("")}
          </tr>`).join("")}</tbody>`;
      }
    }

    function renderVac() {
      const box = document.getElementById("gs-vac");
      if (!box) return;
      const has = !!(SCHED.vacations && SCHED.vacations[String(GS.year)]);
      if (!has) {
        box.innerHTML = `<div class="gs-empty small"><i class="ph-bold ph-calendar-x"></i><b>Не опубликовано</b>
          <span>График отпусков на ${GS.year} год ещё не опубликован. Обычно его строят с октября по декабрь предыдущего года.</span></div>`;
        return;
      }
      const now = new Date(); now.setHours(0, 0, 0, 0);
      const pastOk = (p) => GS.showPast || new Date(p.to + "T00:00:00") >= now;
      const mine = vacationList(GS.year).filter(pastOk);
      const allAll = vacationsAll(GS.year);
      const all = {};
      for (const [fio, list] of Object.entries(allAll)) {
        const kept = list.filter(pastOk);
        if (kept.length) all[fio] = kept;
      }
      const next = mine.find((p) => new Date(p.to + "T00:00:00") >= now);
      const upcoming = next ? Math.round((new Date(next.from + "T00:00:00") - now) / 86400000) : null;
      box.innerHTML = `
        <div class="gs-vac-grid">
          <div class="gs-vac-card">
            <div class="gs-vac-h"><i class="ph-bold ph-user"></i> Мои отпуска · ${GS.year}</div>
            ${mine.length ? mine.map((p) => {
              const isNext = next && p.from === next.from && p.to === next.to;
              const running = new Date(p.from + "T00:00:00") <= now && new Date(p.to + "T00:00:00") >= now;
              return `<div class="gs-vac-row${isNext ? " next" : ""}">
                <span class="gs-vac-d">${fmtPeriod(p)}</span>
                <span class="gs-vac-days">${p.days || vacDiff(p.from, p.to)} дн.</span>
                ${running ? '<span class="gs-vac-tag run">идёт сейчас</span>' : isNext ? `<span class="gs-vac-tag">ближайший${upcoming > 0 ? " · через " + upcoming + " дн." : ""}</span>` : ""}
              </div>`;
            }).join("") : '<p class="muted">За этот год отпусков не запланировано.</p>'}
          </div>
          <div class="gs-vac-card">
            <div class="gs-vac-h"><i class="ph-bold ph-users-three"></i> Отпуска отдела · ${GS.year}</div>
            <div class="gs-vac-table">
              <div class="gs-vac-tr head"><span>Период</span><span>Сотрудник</span><span>Дней</span></div>
              ${(() => {
                const rows = [];
                for (const [fio, list] of Object.entries(all))
                  for (const p of list) rows.push({ fio, p, mine: samePerson(fio, ME_FIO) });
                rows.sort((a, b) => a.p.from.localeCompare(b.p.from));
                return rows.map(({ fio, p, mine }) => `<div class="gs-vac-tr${mine ? " mine" : ""}">
                  <span class="gs-vac-per">${fmtPeriod(p)}</span>
                  <span class="gs-vac-who">${fio.split(" ")[0]} ${(fio.split(" ")[1] || "").slice(0, 1)}.${(fio.split(" ")[2] || "").slice(0, 1) ? " " + fio.split(" ")[2].slice(0, 1) + "." : ""}${mine ? ' <b class="gs-you">ты</b>' : ""}</span>
                  <span class="gs-vac-dn">${p.days || vacDiff(p.from, p.to)}</span>
                </div>`).join("");
              })()}
            </div>
          </div>
        </div>`;
    }

    const historyPanel = document.getElementById("gs-history")?.closest("details");
    const extraMonths = {};
    let historyRun = 0;
    async function loadHistoryMonths() {
      if (!window.OTP_GRAPH || !historyPanel?.open) return;
      const run = ++historyRun;
      const missing = [...new Set(myRequests().flatMap(r => [r.date, r.date2])
        .map(date => String(date || "").slice(0,7))
        .filter(m => /^\d{4}-\d{2}$/.test(m) && !SCHED.months[m] && !(m in extraMonths)))];
      if (!missing.length) return;
      try {
        for (let i=0; i<missing.length; i+=3) {
          const keys = missing.slice(i,i+3);
          const res = await window.OTP_AUTH.scheduleView(window.OTP_GRAPH.slug,"me",keys,null);
          if (run !== historyRun || !historyPanel.open) return;
          if (!res?.ok || !res.payload?.schedule) throw Error();
          for (const k of keys) extraMonths[k] = res.payload.schedule.months[k] || null;
        }
        renderHours();
      } catch (_) {
        const warning = document.createElement("p");
        warning.textContent = "Не удалось обновить смены в истории. Откройте историю повторно.";
        document.getElementById("gs-history").prepend(warning);
      }
    }
    historyPanel?.addEventListener("toggle",loadHistoryMonths);
    function requestDetails(r) {
      return window.OTP_SHIFT_DETAILS.request(r,{...SCHED,months:{...extraMonths,...SCHED.months}},ME_FIO);
    }
    function renderHours() {
      const box = document.getElementById("gs-hours");
      if (!box) return;
      const b = hoursBalance();
      loadHistoryMonths();
      const reqs = myRequests();
      const pending = reqs.filter((r) => r.status === "pending").length;
      const ruleNote = `<div class="hr-rule"><i class="ph-bold ph-info"></i> Списывается ли увольнительная, решает руководитель при подтверждении — отдельной галкой «не списывать». От показателей это больше не зависит.</div>`;
      const queueNote = QUEUE_LVL
        ? `<div class="hr-rule gold"><i class="ph-bold ph-crown-simple"></i> <b>LVL ${emp.lvl} · ${lvlNow ? lvlNow.title : ""}</b> — право увольнительной <b>вне очереди</b>: приоритет при выборе даты и времени.</div>`
        : `<div class="hr-rule muted"><i class="ph-bold ph-lock"></i> Внеочередная увольнительная откроется на <b>LVL ${HR_RULES.queueFromLvl}</b> «${(lvlInfo(HR_RULES.queueFromLvl) || {}).title || ""}» — сейчас LVL ${emp.lvl}.</div>`;
      box.innerHTML = `<div class="gs-hours">
        <div class="gs-h-card ${b.balance >= 0 ? "pos" : "neg"}">
          <span class="gs-h-k">${b.balance >= 0 ? "Переработка" : "Долг по часам"}</span>
          <span class="gs-h-v">${b.balance >= 0 ? "+" : "−"}${fmtH(Math.abs(b.balance))}</span>
          <span class="gs-h-s">${b.balance >= 0 ? "часов накоплено" : "часов нужно отработать"}${b.base ? ` · с учётом базы ${fmtH(b.base)}` : ""}</span>
        </div>
        <div class="gs-h-card"><span class="gs-h-k">Подтверждено</span><span class="gs-h-v good">+${fmtH(b.plus)}</span><span class="gs-h-s">переработки</span></div>
        <div class="gs-h-card"><span class="gs-h-k">Списано</span><span class="gs-h-v bad">−${fmtH(b.minus)}</span><span class="gs-h-s">по решению руководителя</span></div>
        <div class="gs-h-card"><span class="gs-h-k">Отгулы за вых. смены</span><span class="gs-h-v">${fmtH(b.dayoffs)}</span><span class="gs-h-s">компенсация выходных смен</span></div>
        <div class="gs-h-card"><span class="gs-h-k">На согласовании</span><span class="gs-h-v">${pending}</span><span class="gs-h-s">${pending === 1 ? "заявка" : "заявок"}</span></div>
      </div>
      <div class="hr-rules">${ruleNote}${queueNote}</div>`;
      const hist = document.getElementById("gs-history");
      if (hist) {
        hist.innerHTML = reqs.length ? reqs.map((r) => {
          const t = REQ_TYPES[r.type] || { label: r.type, icon: "ph-note" };
          return `<div class="req-row st-${r.status}">
            <span class="req-ic"><i class="ph-bold ${t.icon}"></i></span>
            <span class="req-main">
              <b>${t.label}</b>
              <i>${r.type === "dayoff" ? `отгул ${r.date} · за смену ${r.date2 || "—"}` : `${r.date} · ${r.from}–${r.to} (${fmtH(hoursOf(r))})`}</i>
              <i>${escHtml(requestDetails(r))}</i>
              ${r.reason ? `<em>${r.reason}</em>` : ""}
              ${r.status === "rejected" && r.reject ? `<em class="rej">Причина отказа: ${r.reject}</em>` : ""}
              ${r.status === "cancelled" ? `<em class="rej">Отменена${r.cancelledBy === "boss" ? " руководителем" : ""}${r.cancelReason ? ": " + r.cancelReason : ""}</em>` : ""}
            </span>
            ${statusChip(r)}
            <span class="req-tools">
              <button class="req-copy" data-copy="${r.id}" title="Скопировать заявку — можно отправить руководителю в мессенджере"><i class="ph-bold ph-copy"></i></button>
              ${r.status === "pending" ? `<button class="req-del" data-del="${r.id}" title="Отозвать заявку"><i class="ph-bold ph-trash"></i></button>` : ""}
              ${r.status === "approved" ? `<button class="req-del" data-cancel="${r.id}" title="Отменить подтверждённую заявку"><i class="ph-bold ph-prohibit"></i></button>` : ""}
            </span>
          </div>`;
        }).join("") : '<p class="muted">Заявок пока нет. Оформи первую — она появится на странице руководителя.</p>';
        /* Начисления и списания часов руководителем — историю видят все сотрудники */
        const adjBox = document.getElementById("gs-adj");
        if (adjBox) {
          const adj = loadReqs().filter((r) => r.type === "adjust" && r.status === "approved" && r.empSlug === ME_SLUG)
            .sort((a, b) => String(b.created || "").localeCompare(String(a.created || ""))).slice(0, 30);
          const escA = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
          adjBox.innerHTML = `<div class="gs-adj-block">
            <div class="gs-adj-h"><i class="ph-bold ph-receipt"></i> Начисления и списания часов
              <span>только по тебе</span></div>
            ${adj.length ? adj.map((r) => {
              const h = +r.hours || 0;
              return `<div class="gs-adj-row">
                <span class="gs-adj-d">${escA(r.date || (r.created || "").slice(0, 10))}</span>
                <span class="gs-adj-n">${escA(r.empName || "")}</span>
                <b class="gs-adj-h2 ${h >= 0 ? "pos" : "neg"}">${h >= 0 ? "+" : "−"}${fmtH(Math.abs(h))}</b>
                <span class="gs-adj-r">${escA(r.reason || "")}</span>
              </div>`;
            }).join("") : `<div class="gs-adj-empty">По тебе пока нет начислений или списаний.</div>`}
          </div>`;
        }
        hist.querySelectorAll("[data-copy]").forEach((b2) => b2.addEventListener("click", () => {
          const r = myRequests().find((x) => x.id === b2.dataset.copy);
          if (!r) return;
          const t = REQ_TYPES[r.type] || { label: r.type };
          const text = `Заявка ОТП — ${t.label}\nСотрудник: ${r.empName || ME_FIO}\n`
            + (r.type === "dayoff" ? `Дата отгула: ${r.date}\nВыходная смена: ${r.date2}`
                                   : `Дата: ${r.date}, время ${r.from}–${r.to} (${fmtH(hoursOf(r))})`)
            + `\n${requestDetails(r)}\nОснование: ${r.reason}`;
          if (navigator.clipboard) navigator.clipboard.writeText(text);
          b2.innerHTML = '<i class="ph-bold ph-check"></i>';
          setTimeout(() => { b2.innerHTML = '<i class="ph-bold ph-copy"></i>'; }, 1500);
        }));
        const cancelReq = (id, reason) => {
          // отмена = мягкое удаление (status=cancelled): иначе облачная копия вернула бы заявку
          const rec = myRequests().find((x) => x.id === id);
          if (!rec) return;
          rec.status = "cancelled";
          rec.cancelledBy = "emp";
          rec.cancelReason = reason || "";
          rec.cancelledAt = new Date().toISOString();
          rec.decided = rec.cancelledAt;
          if (CLOUD) CLOUD.upsert(rec);
          renderHours();
          const cnt = document.getElementById("gs-req-count");
          if (cnt) cnt.textContent = `· ${myRequests().length}`;
        };
        hist.querySelectorAll("[data-del]").forEach((b2) => b2.addEventListener("click", () => {
          cancelReq(b2.dataset.del, "");
        }));
        hist.querySelectorAll("[data-cancel]").forEach((b2) => b2.addEventListener("click", () => {
          const rowEl = b2.closest(".req-row");
          if (!rowEl || rowEl.querySelector(".req-cancel-form")) return;
          const f = document.createElement("div");
          f.className = "req-cancel-form";
          f.innerHTML = `<input type="text" placeholder="Почему отменяешь? (увидит руководитель)" />
            <button class="btn btn-ghost" type="button">Отменить заявку</button>`;
          rowEl.insertAdjacentElement("afterend", f);
      const focusIt = () => { const i2 = f.querySelector("input"); if (i2) { i2.focus(); f.scrollIntoView({ block: "nearest", behavior: "smooth" }); } };
      setTimeout(focusIt, 60);
          f.querySelector("button").addEventListener("click", () => cancelReq(b2.dataset.cancel, f.querySelector("input").value.trim()));
        }));
      }
      const cnt = document.getElementById("gs-req-count");
      if (cnt) cnt.textContent = reqs.length ? `· ${reqs.length}` : "";
    }

    function selectCalendar() {
      if (!window.OTP_GRAPH) return renderPanel();
      const last = GS.period === "week" ? 6 : GS.period === "tomorrow" ? 1 : 0;
      const months = last ? [...new Set([isoOf(today),isoOf(addDays(today,last))])] : [isoMonthOf(GS.period)];
      if (window.OTP_GRAPH.covers(GS.scope,months)) return renderPanel();
      window.OTP_GRAPH.refresh(true,GS.scope,months);
    }

    /* --- переключатели --- */
    document.querySelectorAll("#gs-period .gs-btn").forEach((b) => b.addEventListener("click", () => {
      GS.period = b.dataset.period;
      document.querySelectorAll("#gs-period .gs-btn").forEach((x) => x.classList.toggle("on", x === b));
      selectCalendar();
    }));
    document.querySelectorAll("#gs-scope .gs-btn").forEach((b) => b.addEventListener("click", () => {
      GS.scope = b.dataset.scope;
      document.querySelectorAll("#gs-scope .gs-btn").forEach((x) => x.classList.toggle("on", x === b));
      selectCalendar();
    }));
    const pastChk = document.getElementById("gs-past");
    if (pastChk) pastChk.addEventListener("change", () => { GS.showPast = pastChk.checked; renderVac(); });
    document.querySelectorAll("#gs-years .gs-year").forEach((b) => b.addEventListener("click", () => {
      GS.year = +b.dataset.year;
      document.querySelectorAll("#gs-years .gs-year").forEach((x) => x.classList.toggle("on", x === b));
      renderVac();
    }));

    /* --- формы заявок --- */
    const modal = document.getElementById("gs-modal");
    const form = document.getElementById("gs-form");
    const titleEl = document.getElementById("gs-modal-title");
    const FIELDS = {
      overtime: [["date", "Дата", "date", true], ["from", "Время с", "time", true], ["to", "Время до", "time", true],
                 ["reason", "Какие задачи выполнялись", "textarea", true]],
      leave: [["date", "Дата", "date", true], ["from", "Время с", "time", true], ["to", "Время до", "time", true],
              ["reason", "Причина", "textarea", true]],
      dayoff: [["date", "Дата отгула", "date", true], ["date2", "Дата выходной смены", "date", true],
               ["reason", "Причина", "textarea", true]],
    };
    function openForm(type) {
      const t = REQ_TYPES[type];
      titleEl.innerHTML = `<i class="ph-bold ${t.icon}"></i> ${t.label}`;
      form.innerHTML = FIELDS[type].map(([name, label, kind, req]) => kind === "textarea"
        ? `<label class="otp-f"><span>${label}</span><textarea name="${name}" rows="3" ${req ? "required" : ""} placeholder="Опиши подробно — это увидит руководитель"></textarea></label>`
        : `<label class="otp-f"><span>${label}</span><input type="${kind}" name="${name}" ${req ? "required" : ""}></label>`).join("")
        + (type === "leave" ? `<div class="otp-note"><i class="ph ph-info"></i> Увольнительная — не больше ${HR_RULES.leaveMaxHours} часов в день.</div>`
            + (QUEUE_LVL ? `<div class="otp-note gold"><i class="ph-bold ph-crown-simple"></i> LVL ${emp.lvl} — увольнительная вне очереди.</div>` : "")
            : "")
        + `<div class="otp-form-foot"><button class="btn btn-primary" type="submit"><i class="ph-bold ph-paper-plane-tilt"></i> Отправить руководителю</button>
             <button class="btn btn-ghost" type="button" id="gs-cancel">Отмена</button></div>
        <div class="otp-err" id="gs-err"></div>`;
      modal.hidden = false;
      document.getElementById("gs-cancel").addEventListener("click", () => { modal.hidden = true; });
      form.onsubmit = (e) => {
        e.preventDefault();
        const fd = Object.fromEntries(new FormData(form).entries());
        const err = document.getElementById("gs-err");
        const hours = type === "dayoff" ? 8 : (() => { const p = (x) => { const m = /^(\d{1,2}):(\d{2})$/.exec(x || ""); return m ? +m[1] + +m[2] / 60 : null; }; const a = p(fd.from), b = p(fd.to); return a == null || b == null ? null : Math.round((b - a) * 10) / 10; })();
        if (type !== "dayoff" && (hours == null || hours <= 0)) { err.textContent = "Проверь время: конец должен быть позже начала."; return; }
        if (type === "leave" && hours > 4) { err.textContent = `Увольнительная больше 4 часов в день недоступна (у тебя ${fmtH(hours)}).`; return; }
        if (type === "dayoff" && !fd.date2) { err.textContent = "Укажи дату выходной смены."; return; }
        const rec = { id: "r" + Date.now().toString(36), empSlug: ME_SLUG, empName: emp.fullName || ME_FIO,
                      type, date: fd.date, date2: fd.date2 || "", from: fd.from || "", to: fd.to || "",
                      hours, reason: fd.reason || "", status: "pending", reject: "", created: new Date().toISOString(), _local: true };
        const list = loadReqs(); list.push(rec); saveReqs(list);
        modal.hidden = true;
        renderHours();
        // Заявка уходит в облако; при сбое остаётся локальной (rec._local = true)
        // и отправится при следующей синхронизации — об этом честно сообщаем.
        if (CLOUD) {
          CLOUD.upsert(rec)
            .then((r) => !(r && r.online))
            .catch(() => true)
            .then((offline) => {
              const box = document.getElementById("gs-history");
              if (box && offline) box.insertAdjacentHTML("afterbegin",
                '<p class="muted">Заявка сохранена локально — сервис недоступен, уйдёт при следующем открытии.</p>');
            });
        }
      };
    }
    document.querySelectorAll(".gs-act").forEach((b) => b.addEventListener("click", () => openForm(b.dataset.form)));
    const mx = document.getElementById("gs-modal-x");
    if (mx) mx.addEventListener("click", () => { modal.hidden = true; });
    if (modal) modal.addEventListener("click", (e) => { if (e.target === modal) modal.hidden = true; });

    renderPanel();
    renderVac();
    renderHours();
    syncReqs().then((s) => { if (s.online) { renderHours(); renderPanel(); } });
    window.addEventListener("otp:schedule", () => { for (const k of Object.keys(extraMonths)) delete extraMonths[k]; renderPanel(); renderVac(); renderHours(); });
  }

  /* ---------- рендер раздела ---------- */
  /* клик по этапу дорожной карты — окно с деталями */
  document.addEventListener("click", (e) => {
    const stage = e.target.closest && e.target.closest(".rm-stage");
    if (!stage) return;
    const card = rmCard();
    if (!card) return;
    const st = (card.stages || []).find((s) => String(s.n) === stage.dataset.rm);
    if (st) openStage(st);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const stage = document.activeElement && document.activeElement.classList && document.activeElement.classList.contains("rm-stage")
      ? document.activeElement : null;
    if (!stage) return;
    e.preventDefault();
    const card = rmCard();
    const st = card && (card.stages || []).find((s) => String(s.n) === stage.dataset.rm);
    if (st) openStage(st);
  });


  /* ---------- Карта доходов ---------- */
  function sectionIncome() {
    const inc = D.employee.income || {};
    const R = D.incomeRules || {};
    const fixed = inc.fixed || 0;
    const salary = inc.salary || 0;
    const premium = inc.premium || 0;
    const pct = inc.premiumPct || 25;
    const noWeekend = !!inc.noWeekend;
    const noTania = !!inc.noTania, noTransport = !!inc.noTransport;
    const rub = (n) => (n < 0 ? "−" : "") + Math.abs(Math.round(n)).toLocaleString("ru-RU") + " ₽";
    const kpiMap = R.kpi || {};
    const crit = R.premiumCriteria || [];
    const nowM = new Date();
    const daysInMonth = new Date(nowM.getFullYear(), nowM.getMonth() + 1, 0).getDate();
    let maxWeekends = 0;
    for (let d = 1; d <= daysInMonth; d++) {
      const wd = new Date(nowM.getFullYear(), nowM.getMonth(), d).getDay();
      if (wd === 0 || wd === 6) maxWeekends++;
    }


    const critIcons = ["ph-shield-check", "ph-clipboard-text", "ph-clock-countdown", "ph-warning-octagon"];
    const critHtml = crit.map((c, i) => `
      <div class="inc-crit-row">
        <div class="inc-crit-t"><i class="ph-bold ${critIcons[i] || "ph-check"}"></i><b>${escHtml(c.label)}</b><span>${c.pct}%</span></div>
        <div class="inc-bar"><i style="width:${c.pct}%"></i></div>
      </div>`).join("");

    const bonuses = [
      { n: 1, icon: "ph-calendar-star", title: "Выходная смена", sum: "4 000 ₽ за смену",
        off: noWeekend, hide: noWeekend,
        rows: noWeekend ? [["ph-x", "для этой должности не применяется", ""]]
                        : [["ph-calendar-star", "смена в выходной или праздник", "+4 000 ₽"]] },
      { n: 2, icon: "ph-gauge", title: "Индивидуальный KPI", sum: "от −5 000 до +5 000 ₽",
        text: "по среднему KPI за месяц",
        rows: [[10, 5000], [9, 4000], [8, 3000], [7, 2000], [6, 1000], [5, 0], [4, -500], [3, -2500], [2, -5000], [1, -5000]] },
      { n: 3, icon: "ph-users-three", title: "Командный KPI (SLA)", sum: "500 – 2 000 ₽",
        text: "по успешности SLA отдела за месяц",
        rows: [["ниже 80%", 0], ["80–84%", 500], ["85–89%", 1000], ["90–97%", 1500], ["98–100%", 2000]] },
      { n: 4, icon: "ph-desktop-tower", title: "Продажа оборудования", sum: "10% от суммы",
        rows: [["ph-user", "продал сам", "10%"], ["ph-users", "вместе с менеджером", "5% + 5% менеджеру"],
               ["ph-chart-line-up", "обычно в месяц", "1 500–2 000 ₽"]] },
      { n: 5, icon: "ph-buildings", title: "Задачи «Тания»", hide: noTania, sum: "от 100 ₽ за задачу",
        rows: [["ph-check-circle", "за задачу (от 5 минут)", "от 100 ₽"], ["ph-clock", "ориентир за час", "≈ 1 000 ₽"],
               ["ph-calendar-check", "в месяц", "до 3 500 ₽"]] },
      { n: 6, icon: "ph-sparkle", title: "ИИ-инструменты", sum: "до 2 000 ₽",
        rows: [["ph-sparkle", "компенсация оплаты", "до 2 000 ₽"], ["ph-receipt", "условие", "чек + эффект в работе"]] },
      { n: 7, icon: "ph-truck", title: "Транспортные расходы", hide: noTransport, sum: rub(R.transport || 2000),
        rows: [["ph-truck", "за доставку", rub(R.transport || 2000)], ["ph-map-pin", "маршрут", "ЦО ↔ Архангельск"]] },
      { n: 8, icon: "ph-flow-arrow", title: "Автоматизация", sum: "от 500 до 10 000 ₽",
        rows: [["ph-kanban", "JIRA-процесс", "от 500 ₽"], ["ph-flow-arrow", "небольшой процесс", "от 1 000 ₽"],
               ["ph-cpu", "комплексная (в т.ч. с ИИ)", "от 3 000 ₽"], ["ph-trophy", "максимум", "10 000 ₽"]] },
      { n: 9, icon: "ph-piggy-bank", title: "Экономия расходов", sum: "25% от экономии",
        rows: [["ph-percent", "от сокращения расхода", "25%"], ["ph-arrow-down-right", "экономия 100 тыс. ₽", "+25 000 ₽"]] },
      { n: 10, icon: "ph-moon-stars", title: "Нерабочее время", sum: rub(R.offHours || 1500),
        rows: [["ph-moon-stars", "за вызов", rub(R.offHours || 1500)], ["ph-user-circle", "основание", "просьба руководителя"]] },
      { n: 11, icon: "ph-star", title: "По решению руководителя", sum: "от 2 000 ₽",
        rows: [["ph-star", "минимум", "от 2 000 ₽"], ["ph-medal", "за особые достижения", "переработки, экономия 20%+"]] },
    ];

    const cardHtml = bonuses.filter((b) => !b.hide).map((b) => {
      let body;
      if (b.rows && typeof b.rows[0][0] === "string" && b.rows[0].length === 3) {
        // формат [иконка, пояснение, значение]
        body = `<div class="inc-kpi-rows">${b.rows.map(([ic, l, v]) => `
          <div class="inc-kpi-row"><i class="ph-bold ${ic}"></i><span>${escHtml(l)}</span><b>${escHtml(v || "")}</b></div>`).join("")}</div>`;
      } else if (b.rows) {
        body = `<div class="inc-kpi-rows">${b.rows.map(([l, v]) => `
          <div class="inc-kpi-row"><i class="ph-bold ph-caret-right"></i><span>${escHtml(String(l))}</span><b class="${v > 0 ? "pos" : v < 0 ? "neg" : "zero"}">${v > 0 ? "+" : ""}${rub(v)}</b></div>`).join("")}</div>`;
      } else {
        body = `<p>${escHtml(b.text || "")}</p>`;
      }
      return `<article class="inc-card${b.off ? " is-off" : ""}">
        <div class="inc-card-h"><span class="inc-ic"><i class="ph-bold ${b.icon}"></i></span>
          <span class="inc-n">${b.n}</span></div>
        <h4>${escHtml(b.title)}</h4>
        <div class="inc-sum">${b.sum}</div>
        ${b.text && b.rows ? `<div class="inc-kpi-sub">${escHtml(b.text)}</div>` : ""}
        ${body}
      </article>`;
    }).join("");

    const scen = noWeekend ? [
      { title: "Отличный месяц", tag: "пример", tone: "good", items: [
        ["Индивидуальный KPI 10", 5000], ["SLA 90%", 1500],
        ["Продажа моноблока за 5 000 ₽", 500], ["Экономия на корп. связи 10 000 ₽ × 25%", 2500]] },
      { title: "Спокойный месяц", tag: "без инициатив", tone: "calm", items: [
        ["Индивидуальный KPI 8", 3000], ["SLA 85–89%", 1000], ["Выходных смен нет", 0]] },
      { title: "Сильная инициатива", tag: "автоматизация", tone: "good", items: [
        ["Индивидуальный KPI 9", 4000], ["SLA 90–97%", 1500],
        ["Комплексная автоматизация", 5000], ["Экономия расходов 20 000 ₽ × 25%", 5000]] },
      { title: "Провал по KPI", tag: "минус", tone: "bad", items: [
        ["Индивидуальный KPI 3", -2500], ["SLA 80–84%", 500], ["Бонусов нет", 0]] },
    ] : [
      { title: "Отличный месяц", tag: "пример", tone: "good", items: [
        ["4 выходные смены × 4 000 ₽", 16000], ["Индивидуальный KPI 10", 5000], ["SLA 90%", 1500],
        ["Продажа оборудования на 10 000 ₽", 1000], ["Агент ИИ (комплексная автоматизация)", 3000],
        ["Компенсация нейросети (Claude Code)", 2000], ["«Тания», 2 часа работы", 2000],
        ["Сложная заявка (решение руководителя)", 2000]] },
      { title: "Спокойный месяц", tag: "без инициатив", tone: "calm", items: [
        ["Индивидуальный KPI 8", 3000], ["SLA 85–89%", 1000], ["Выходных смен нет", 0]] },
      { title: "Сильная инициатива", tag: "автоматизация", tone: "good", items: [
        ["Индивидуальный KPI 9", 4000], ["SLA 90–97%", 1500],
        ["Комплексная автоматизация", 5000], ["Экономия расходов 20 000 ₽ × 25%", 5000]] },
      { title: "Провал по KPI", tag: "минус", tone: "bad", items: [
        ["Индивидуальный KPI 3", -2500], ["SLA 80–84%", 500], ["Бонусов нет", 0]] },
    ];
    const toneCls = { good: "t-good", calm: "t-calm", bad: "t-bad" };
    const scenHtml = scen.map((s) => {
      const sum = s.items.reduce((a, x) => a + x[1], 0);
      return `<article class="inc-ex ${toneCls[s.tone] || ""}">
        <div class="inc-ex-h"><h4>${escHtml(s.title)}</h4><span class="inc-ex-tag">${escHtml(s.tag)}</span></div>
        <div class="inc-ex-list">
          ${s.items.map(([l, v]) => `<div class="inc-ex-row"><span>${escHtml(l)}</span><b class="${v < 0 ? "neg" : ""}">${v ? rub(v) : "—"}</b></div>`).join("")}
        </div>
        <div class="inc-ex-total"><span>Бонусная часть</span><b class="${sum < 0 ? "neg" : ""}">${rub(sum)}</b></div>
      </article>`;
    }).join("");

    return `
    <div class="inc-wrap">
      <section class="inc-hero" data-reveal>
        <div class="inc-hero-l">
          <div class="inc-eyebrow"><i class="ph-bold ph-coins"></i> Карта доходов</div>
          <h2>Понятно, из чего складывается<br>твой доход и что на него влияет</h2>
          <p>Доход состоит из двух частей: фиксированной оплаты за должностные обязанности и бонусной части — она переменная и зависит от KPI, смен, инициатив и автоматизации. Здесь же есть калькулятор: подставь свои цифры и посмотри, как это работает именно у тебя.</p>
          <div class="inc-chips">
            <span><i class="ph-bold ph-lock-simple"></i> Фикс — гарантированно</span>
            <span><i class="ph-bold ph-trend-up"></i> Бонус — по результатам</span>
            <span><i class="ph-bold ph-calculator"></i> Расчёт — в калькуляторе</span>
          </div>
        </div>
        <div class="inc-hero-r" aria-hidden="true">
          <svg viewBox="0 0 260 200" class="inc-art">
            <defs>
              <linearGradient id="incg1" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stop-color="#fbbf24"/><stop offset="1" stop-color="#f97316"/>
              </linearGradient>
            </defs>
            <circle cx="130" cy="100" r="78" fill="none" stroke="rgba(251,191,36,.22)" stroke-width="1.5"/>
            <circle cx="130" cy="100" r="58" fill="none" stroke="rgba(251,191,36,.14)" stroke-width="1.5"/>
            <g class="inc-coin c1"><circle cx="78" cy="128" r="22" fill="url(#incg1)" opacity=".95"/><text x="78" y="135" text-anchor="middle" font-size="18" font-weight="700" fill="#3b2604">₽</text></g>
            <g class="inc-coin c2"><circle cx="132" cy="86" r="27" fill="url(#incg1)"/><text x="132" y="95" text-anchor="middle" font-size="22" font-weight="700" fill="#3b2604">₽</text></g>
            <g class="inc-coin c3"><circle cx="186" cy="122" r="19" fill="url(#incg1)" opacity=".85"/><text x="186" y="129" text-anchor="middle" font-size="15" font-weight="700" fill="#3b2604">₽</text></g>
            <path d="M60 60 L96 44 L138 52 L176 30" fill="none" stroke="#34d399" stroke-width="3" stroke-linecap="round" class="inc-line"/>
          </svg>
        </div>
      </section>
      <div class="inc-link inc-link-down" aria-hidden="true"><i class="inc-rail"></i><span class="inc-badge-ic"><i class="ph-bold ph-arrow-down"></i></span><i class="inc-rail"></i>
        <small class="inc-link-lbl">разберём, из чего состоит</small></div>

      <section class="inc-block" data-reveal>
        <div class="inc-h"><span class="inc-num">I</span><h3>Фиксированная оплата труда</h3>
          <span class="inc-badge">${rub(fixed)}</span></div>
        <p class="inc-sub">Выплачивается за выполнение должностных обязанностей в течение рабочего месяца. У каждого свой размер.</p>
        <div class="inc-split">
          <div class="inc-part"><span><i class="ph-bold ph-wallet"></i> Оклад</span><b>${rub(salary)}</b></div>
          <div class="inc-part"><span><i class="ph-bold ph-percent"></i> Премия ${pct}%</span><b>${rub(premium)}</b></div>
        </div>
        <div class="inc-crit">
          <div class="inc-crit-h">Премия складывается из 100%:</div>
          ${critHtml}
        </div>
      </section>
      <div class="inc-link inc-link-plus" aria-hidden="true"><i class="inc-rail"></i><span class="inc-badge-ic"><i class="ph-bold ph-plus"></i></span><i class="inc-rail"></i>
        <small class="inc-link-lbl">фиксированная оплата <b>+</b> бонусная часть</small></div>

      <section class="inc-block" data-reveal>
        <div class="inc-h"><span class="inc-num">II</span><h3>Бонусная часть</h3>
          <span class="inc-badge inc-badge-soft">динамическая · может быть в минусе</span></div>
        <p class="inc-sub">Складывается из пунктов ниже. Отрицательные значения вычитаются из премии.</p>
        <div class="inc-cards">${cardHtml}</div>
        ${noWeekend ? '<p class="inc-note">Для Поспеловой пункт 1 (оплата выходной смены) не применяется.</p>' : ""}
      </section>
      <section class="inc-examples" data-reveal>
        <div class="inc-h"><span class="inc-num">★</span><h3>Примеры</h3>
          <span class="inc-badge inc-badge-soft">как это складывается на практике</span></div>
        <p class="inc-sub">Это иллюстрации, а не гарантия: каждая сумма — раскладка по правилам выше на конкретный месяц.</p>
        <div class="inc-ex-grid">${scenHtml}</div>
      </section>

      <div class="inc-link inc-link-eq" aria-hidden="true"><i class="inc-rail"></i><span class="inc-badge-ic"><i class="ph-bold ph-equals"></i></span><i class="inc-rail"></i>
        <small class="inc-link-lbl">твой доход за месяц</small></div>

      <section class="inc-calc" data-reveal id="inc-calc">
        <div class="inc-h"><span class="inc-num">Σ</span><h3>Калькулятор дохода</h3>
          <span class="inc-badge inc-badge-soft">считает и запоминает</span></div>
        <p class="inc-sub">Подставь свои цифры — сумма посчитается сразу и сохранится в этом браузере. «Запомнить» добавит расчёт в историю.</p>
        <div class="inc-calc-grid">
          <div class="inc-fields">
            <div class="inc-group-h"><i class="ph-bold ph-calendar-check"></i> Смены и KPI</div>
            <label class="inc-chk inc-days-chk"><input type="checkbox" id="inc-days"><span>Учесть количество отработанных дней в этом месяце</span></label>
            ${noWeekend ? "" : `<label class="inc-f"><span>Выходные смены, шт (макс. ${maxWeekends} в этом месяце)</span><input type="number" min="0" max="${maxWeekends}" id="inc-weekend" value="0"></label>`}
            <label class="inc-f"><span>Индивидуальный KPI</span>
              <select id="inc-kpi">${[10,9,8,7,6,5,4,3,2,1].map((k) => `<option value="${k}"${k === 5 ? " selected" : ""}>${k} — ${rub(kpiMap[String(k)] || 0)}</option>`).join("")}</select></label>
            <label class="inc-f"><span>Командный KPI (SLA)</span>
              <select id="inc-sla"><option value="0">нет данных</option>
                ${(R.sla || []).map((s) => `<option value="${s.sum}">${s.from}–${s.to}% — ${rub(s.sum)}</option>`).join("")}
              </select></label>
            <div class="inc-group-h"><i class="ph-bold ph-shopping-cart"></i> Продажи, задачи, инициативы</div>
            <label class="inc-f"><span>Сумма продажи ИТ-оборудования, ₽</span><input type="number" min="0" step="100" id="inc-sale" value="0" placeholder="реальная сумма продажи"><small class="inc-hint">Внеси фактическую сумму, за которую продали технику: бонус = 10% от неё (или 5% при продаже с менеджером).</small></label>
            <label class="inc-chk"><input type="checkbox" id="inc-mgr"><span>продал вместе с менеджером (5%)</span></label>
            ${noTania ? "" : `<label class="inc-f"><span>«Тания», ₽</span><input type="number" min="0" step="100" id="inc-tania" value="0"></label>`}
            <label class="inc-f"><span>Компенсация нейросети, ₽ (макс. ${(R.aiCompMax||2000).toLocaleString("ru-RU")})</span><input type="number" min="0" max="${R.aiCompMax||2000}" step="100" id="inc-ai" value="0"></label>
            ${noTransport ? "" : `<label class="inc-chk"><input type="checkbox" id="inc-transport"><span>транспортные расходы (${rub(R.transport||2000)})</span></label>`}
            <label class="inc-f"><span>Автоматизация, ₽</span>
              <select id="inc-auto"><option value="0">нет</option>
                ${(R.automation || []).map((a) => `<option value="${a.from}">${escHtml(a.label)} — от ${a.from.toLocaleString("ru-RU")} ₽</option>`).join("")}
                <option value="other">Другое — своя сумма</option>
              </select></label>
            <label class="inc-f inc-auto-other" id="inc-auto-other-wrap" hidden><span>Своя сумма за автоматизацию, ₽</span><input type="number" min="0" step="500" id="inc-auto-other" value="0"></label>
            <div class="inc-group-h"><i class="ph-bold ph-chart-line-up"></i> Эффективность и особые случаи</div>
            <label class="inc-f"><span>Экономия расходов в месяц, ₽</span><input type="number" min="0" step="1000" id="inc-saving" value="0"></label>
            <label class="inc-chk"><input type="checkbox" id="inc-off"><span>Работа в нерабочее время (по звонку Руководителя) — +${(R.offHours||1500).toLocaleString("ru-RU")} ₽</span></label>
            <label class="inc-f"><span>По решению руководителя, ₽</span><input type="number" min="0" step="500" id="inc-boss" value="0"></label>
          </div>
          <aside class="inc-result">
            <div class="inc-res-lbl">Твой доход за месяц</div>
            <div class="inc-res-total" id="inc-total">0 ₽</div>
            <div class="inc-res-rows">
              <div><span>Фиксированная оплата</span><b id="inc-fixed">${rub(fixed)}</b></div>
              <div id="inc-days-row" hidden><span>Отработано дней</span><b id="inc-days-val">—</b></div>
              <div><span>Бонусная часть</span><b id="inc-bonus">0 ₽</b></div>
            </div>
            <div class="inc-res-actions">
              <button class="inc-btn ghost" id="inc-reset">Сброс</button>
              <button class="inc-btn" id="inc-remember">Запомнить</button>
            </div>
            <div class="inc-hist" id="inc-hist"></div>
          </aside>
        </div>
      </section>

      <section class="inc-block inc-note-block" data-reveal>
        <div class="inc-h"><span class="inc-num">!</span><h3>Что важно понимать</h3></div>
        <div class="inc-kpi-rows inc-note-rows">
          <div class="inc-kpi-row"><i class="ph-bold ph-lock-simple"></i><span>Фиксированная оплата — то, на что можно рассчитывать при выполнении обязанностей; премия в её составе зависит от четырёх критериев выше.</span></div>
          <div class="inc-kpi-row"><i class="ph-bold ph-trend-up"></i><span>Бонус не гарантирован: считается по итогам месяца — от KPI, смен, продаж, задач «Тании», инициатив.</span></div>
          <div class="inc-kpi-row"><i class="ph-bold ph-warning-circle"></i><span>Бонус может уйти в минус: при KPI ниже 5 штраф вычитается из премии.</span></div>
          <div class="inc-kpi-row"><i class="ph-bold ph-calculator"></i><span>Суммы в карточках — правила начисления; свой вариант посчитай в калькуляторе ниже.</span></div>
        </div>
      </section>
    </div>`;
  }

  function initIncome() {
    const R = D.incomeRules || {};
    const inc = D.employee.income || {};
    const fixed = inc.fixed || 0;
    const key = "otp_income_" + (D.employee.slug || D.employee.id);
    const hkey = key + "_hist";
    const $i = (id) => document.getElementById(id);
    const num = (id) => { const el = $i(id); return el ? Math.max(0, +el.value || 0) : 0; };
    const rub = (n) => (n < 0 ? "−" : "") + Math.abs(Math.round(n)).toLocaleString("ru-RU") + " ₽";
    const kpiMap = R.kpi || {};
    const nowM = new Date();
    const daysInMonth = new Date(nowM.getFullYear(), nowM.getMonth() + 1, 0).getDate();
    let maxWeekends = 0;
    for (let d = 1; d <= daysInMonth; d++) {
      const wd = new Date(nowM.getFullYear(), nowM.getMonth(), d).getDay();
      if (wd === 0 || wd === 6) maxWeekends++;
    }
    /* Рабочие дни для расчёта оклада:
       • всего рабочих дней в месяце — из графика Confluence («Всего в этом месяце 22 рабочих дня…»);
       • отработано — смены сотрудника по графику за месяц (смены и дежурства),
         выходные смены (I/II/III) и отпуска не считаем. */
    const calcDays = () => {
      const now = new Date();
      const iso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
      const M = SCHED && SCHED.months && SCHED.months[iso];
      if (!M) return { plan: 0, done: 0 };
      let plan = 0;
      for (const f of (M.facts || [])) {
        const m = /Всего в этом месяце\s+(\d+)\s+рабоч/i.exec(String(f));
        if (m) { plan = +m[1]; break; }
      }
      const last = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
      let done = 0;
      for (let d = 1; d <= last; d++) {
        const sh = shiftOn(ME_FIO, new Date(now.getFullYear(), now.getMonth(), d));
        if (sh && ["shift", "duty"].includes(sh.kind)) done++;
      }
      if (!plan) plan = last;
      return { plan, done };
    };
    const fields = ["inc-weekend", "inc-kpi", "inc-sla", "inc-sale", "inc-mgr", "inc-tania", "inc-ai",
                    "inc-transport", "inc-auto", "inc-auto-other", "inc-saving", "inc-off", "inc-boss", "inc-days"];

    const read = () => {
      const weekend = Math.min(num("inc-weekend"), maxWeekends);
      const kpi = $i("inc-kpi") ? +$i("inc-kpi").value : 5;
      const sla = $i("inc-sla") ? +$i("inc-sla").value : 0;
      const sale = num("inc-sale");
      const mgr = !!( $i("inc-mgr") && $i("inc-mgr").checked );
      const tania = inc.noTania ? 0 : num("inc-tania");
      const ai = Math.min(num("inc-ai"), R.aiCompMax || 2000);
      const transport = (!inc.noTransport && $i("inc-transport") && $i("inc-transport").checked) ? (R.transport || 2000) : 0;
      const autoSel = $i("inc-auto") ? $i("inc-auto").value : "0";
      const auto = autoSel === "other" ? num("inc-auto-other") : +autoSel || 0;
      const saving = num("inc-saving");
      const off = ($i("inc-off") && $i("inc-off").checked) ? 1 : 0;
      const boss = num("inc-boss");
      const salePct = mgr ? (R.saleWithManagerPct || 5) : (R.salePct || 10);
      const bonus = weekend * (R.weekendShift || 4000)
        + (kpiMap[String(kpi)] || 0)
        + sla
        + Math.round(sale * salePct / 100)
        + tania + ai + transport + auto
        + Math.round(saving * (R.savingPct || 25) / 100)
        + off * (R.offHours || 1500)
        + boss;
      return { weekend, kpi, sla, sale, mgr, tania, ai, transport, auto, autoOther: num("inc-auto-other"),
               autoSel, saving, off: !!off, days: !!($i("inc-days") && $i("inc-days").checked), boss, bonus };
    };

    const paint = () => {
      const v = read();
      const useDays = !!($i("inc-days") && $i("inc-days").checked);
      const dd = useDays ? calcDays() : null;
      const ratio = useDays && dd && dd.plan ? dd.done / dd.plan : 1;
      const fixedEff = Math.round(fixed * ratio);
      const total = fixedEff + v.bonus;
      const fEl = $i("inc-fixed");
      if (fEl) fEl.textContent = rub(fixedEff);
      const dRow = $i("inc-days-row"), dVal = $i("inc-days-val");
      if (dRow) dRow.hidden = !useDays;
      if (dVal) dVal.textContent = dd && dd.plan ? `${dd.done} из ${dd.plan}` : "нет данных";
      const tEl = $i("inc-total"), bEl = $i("inc-bonus");
      if (bEl) { bEl.textContent = rub(v.bonus); bEl.className = v.bonus < 0 ? "neg" : "pos"; }
      if (tEl) {
        const from = +String(tEl.dataset.v || 0);
        tEl.dataset.v = total;
        const t0 = performance.now(), dur = 420;
        const step = (now) => {
          const p = Math.min(1, (now - t0) / dur);
          const val = from + (total - from) * (1 - Math.pow(1 - p, 3));
          tEl.textContent = rub(val);
          if (p < 1) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
        tEl.classList.toggle("neg", total < 0);
      }
      try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) {}
    };

    const restore = () => {
      let saved = null;
      try { saved = JSON.parse(localStorage.getItem(key) || "null"); } catch (e) {}
      if (!saved) return;
      if ($i("inc-weekend")) $i("inc-weekend").value = saved.weekend || 0;
      if ($i("inc-kpi")) $i("inc-kpi").value = saved.kpi ?? 5;
      if ($i("inc-sla")) $i("inc-sla").value = saved.sla || 0;
      if ($i("inc-sale")) $i("inc-sale").value = saved.sale || 0;
      if ($i("inc-mgr")) $i("inc-mgr").checked = !!saved.mgr;
      if ($i("inc-tania")) $i("inc-tania").value = saved.tania || 0;
      if ($i("inc-ai")) $i("inc-ai").value = saved.ai || 0;
      if ($i("inc-transport")) $i("inc-transport").checked = !!saved.transport;
      if ($i("inc-auto")) {
        $i("inc-auto").value = saved.autoSel || (saved.auto ? String(saved.auto) : "0");
        if ($i("inc-auto-other")) $i("inc-auto-other").value = saved.autoOther || 0;
        toggleAutoOther();
      }
      if ($i("inc-saving")) $i("inc-saving").value = saved.saving || 0;
      if ($i("inc-off")) $i("inc-off").checked = !!saved.off;
      if ($i("inc-days")) $i("inc-days").checked = !!saved.days;
      if ($i("inc-boss")) $i("inc-boss").value = saved.boss || 0;
    };

    const drawHist = () => {
      const box = $i("inc-hist");
      if (!box) return;
      let hist = [];
      try { hist = JSON.parse(localStorage.getItem(hkey) || "[]"); } catch (e) {}
      box.innerHTML = hist.length
        ? `<div class="inc-hist-h">Мои расчёты</div>` + hist.map((h) => {
            const d = new Date(h.ts);
            return `<div class="inc-hist-row"><span>${d.toLocaleString("ru-RU", { timeZone: "Europe/Moscow", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).replace(", ", " ")}</span><b>${rub(h.total)}</b></div>`;
          }).join("")
        : "";
    };

    function toggleAutoOther() {
      const sel = $i("inc-auto"), wrap = $i("inc-auto-other-wrap");
      if (!sel || !wrap) return;
      wrap.hidden = sel.value !== "other";
    }
    const autoSelEl = $i("inc-auto");
    if (autoSelEl) autoSelEl.addEventListener("change", () => { toggleAutoOther(); paint(); });
    // ограничиваем ввод: нейросеть — до лимита, выходные — по числу выходных в месяце
    const aiEl = $i("inc-ai");
    if (aiEl) aiEl.addEventListener("input", () => {
      const lim = R.aiCompMax || 2000;
      if (+aiEl.value > lim) aiEl.value = lim;
    });
    const wkEl = $i("inc-weekend");
    if (wkEl) wkEl.addEventListener("input", () => {
      if (+wkEl.value > maxWeekends) wkEl.value = maxWeekends;
      if (+wkEl.value < 0) wkEl.value = 0;
    });
    fields.forEach((id) => { const el = $i(id); if (el) el.addEventListener("input", paint); });
    restore(); paint(); drawHist();

    const reset = $i("inc-reset");
    if (reset) reset.addEventListener("click", () => {
      try { localStorage.removeItem(key); } catch (e) {}
      fields.forEach((id) => { const el = $i(id); if (!el) return; if (el.type === "checkbox") el.checked = false; else el.value = el.id === "inc-kpi" ? 5 : 0; });
      toggleAutoOther();
      paint();
    });

    const rem = $i("inc-remember");
    if (rem) rem.addEventListener("click", () => {
      const v = read();
      const total = fixed + v.bonus;
      let hist = [];
      try { hist = JSON.parse(localStorage.getItem(hkey) || "[]"); } catch (e) {}
      hist.unshift({ ts: Date.now(), total });
      hist = hist.slice(0, 6);
      try { localStorage.setItem(hkey, JSON.stringify(hist)); } catch (e) {}
      drawHist();
      rem.textContent = "Запомнено ✓";
      setTimeout(() => { rem.textContent = "Запомнить"; }, 1400);
    });
  }


  /* ---------- Настройки: тема + анимация ---------- */


  /* ---------- Журнал часов: начисления/списания по всем сотрудникам ---------- */
  function allReqList() {
    let l = [];
    try { l = loadReqs(); } catch (e) { l = []; }
    return l.filter((r) => r.empSlug !== "deleted" && !/^\[(удалено|тест)\]/.test(String(r.reason || "")) && !/^DIAG TEST/i.test(String(r.reason || "")));
  }
  function reqSource(r) { return r.type === "adjust" ? "boss" : "emp"; }
  function reqHoursSigned(r) { return otp.reqDelta(r); }
  function sectionHours() {
    const list = allReqList();
    const years = [...new Set(list.map((r) => (r.date || "").slice(0, 4)).filter(Boolean))].sort().reverse();
    return `<section class="p-sec">
      <div class="p-sec-head"><h2><i class="ph-bold ph-clock-counter-clockwise"></i> Журнал часов</h2>
        <span class="p-sec-hint">начисления и списания · кто поставил и откуда</span></div>
      <div class="hj-filters">
        <label class="hj-f"><span>Сотрудник</span>
          <select id="hj-emp"><option value="">Все сотрудники</option></select></label>
        <label class="hj-f"><span>Операции</span>
          <select id="hj-kind"><option value="">Все</option><option value="plus">Только начисления</option><option value="minus">Только списания</option></select></label>
        <label class="hj-f"><span>Источник</span>
          <select id="hj-src"><option value="">Все</option><option value="boss">Поставил руководитель</option><option value="emp">По заявке сотрудника</option></select></label>
        <label class="hj-f"><span>Период</span>
          <select id="hj-year"><option value="">Всё время</option>${years.map((y) => `<option value="${y}">${y}</option>`).join("")}</select></label>
        <label class="hj-f"><span>Статус</span>
          <select id="hj-status"><option value="">Все</option><option value="approved">Подтверждено</option><option value="pending">На рассмотрении</option><option value="cancelled">Отменено</option></select></label>
        <button class="btn btn-primary" type="button" id="hj-csv"><i class="ph-bold ph-download-simple"></i> Выгрузить CSV</button>
      </div>
      ${emp.canManage ? '<div id="hj-manage"></div>' : ""}
      <div class="hj-sum" id="hj-sum"></div>
      <div class="hj-table-wrap"><table class="hj-table"><thead><tr>
        <th>Дата</th><th>Сотрудник</th><th>Кто</th><th>Источник</th><th>Тип</th><th class="num">Часы</th><th>Причина</th><th>Статус</th><th class="num">Остаток</th>
      </tr></thead><tbody id="hj-body"></tbody></table></div>
      <p class="muted" id="hj-empty" hidden>По выбранным фильтрам записей нет.</p>
      <div class="hj-pager" id="hj-pager"></div>
    </section>${robotMenuHtml()}`;
  }

  /* ============================ СТАРТОВАЯ ============================
     Учёт рабочего времени: смена, перерывы, обед, отсутствия. Отдельная таблица
     otp_time_events — с часами увольнительных и переработок не пересекается. */
  const ST_SLOTS = [
    { slot: "tech1", label: "Технологический перерыв №1", short: "Тех.перерыв 1", icon: "ph-coffee", min: 15, kind: "break1", over: "break_over" },
    { slot: "lunch", label: "Обед", short: "Обед", icon: "ph-fork-knife", min: 60, kind: "lunch", over: "lunch_over" },
    { slot: "tech2", label: "Технологический перерыв №2", short: "Тех.перерыв 2", icon: "ph-coffee", min: 15, kind: "break2", over: "break_over" },
  ];
  const ST_TICKET = "По заявке";
  const ST_TICKET_NUMBER = /^(?:[A-Za-z][A-Za-z0-9_]*-)?[0-9]+$/;
  const stReasonLabel = (reason) => reason === ST_TICKET ? "Номер заявки" :
    reason === ST_MEETING ? ST_MEETING_DETAILS : "Опиши причину (необязательно)";
  const stReasonHint = (reason) => reason === ST_TICKET ? "Например, HELP-123456" :
    reason === ST_MEETING ? "Например, планёрка отдела" : "Короткое пояснение";
  const ST_MEETING = "Собрание/созвон";
  const ST_MEETING_DETAILS = "Название собрания или с кем";
  const ST_ABSENCE = [
    "Без заявки",
    ST_TICKET,
    ST_MEETING,
    "Передохнуть на пару минут",
    "Зарядка для глаз",
    "Покурить",
    "Физ. потребность (туалет, попить, принять лекарство)",
    "Иное",
  ];
  const ST_KEY = "otp_time_events_v1";
  // Норма дня: 8 часов минус два тех.перерыва по 15 минут = 7 ч 30 мин.
  // Укороченный день и выходные — та же норма 07:30 (правило владельца).
  // Персональная норма: norm_min в данных сотрудника (Поспелова — 402 = 06:42).
  const ST_NORM_MIN = Number((((window.OTP_EMP || {}).employee || {}).norm_min) || 450);
  let ST_NORM_SEC = ST_NORM_MIN * 60;
  const stNormText = () => Math.floor(ST_NORM_MIN / 60) + ":" + String(ST_NORM_MIN % 60).padStart(2, "0");
  const ST_RING_R = 62, ST_RING_C = 2 * Math.PI * ST_RING_R;
  const ST_CLOUD = () => (D.hrRules && D.hrRules.cloud) || null;
  const stIsoDate = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Moscow", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  const ST_MISS_KEY = "otp_time_missing_at";
  const stMissing = () => { try { return Date.now() - +(localStorage.getItem(ST_MISS_KEY) || 0) < 10 * 60 * 1000; } catch (e) { return false; } };
  /* Все запросы к данным идут через прокси (Edge Function api) с токеном сотрудника. */
  let __stPend = 0;
  const stPendingInc = () => { __stPend++; };
  function stPendingDec(n) { __stPend = Math.max(0, __stPend - (n || 1)); renderStOutbox(); }
  /* P1.1: очередь неотправленных событий. Показываем строку ТОЛЬКО когда
     реально что-то не ушло (нет связи) — в обычной работе её не видно.
     Здесь же — диагностика: последняя ошибка отправки и причина словами,
     чтобы не гадать «почему не уходит в ДисКо». */
  const ST_ERR_KEY = "otp_last_err";
  const stLastErr = () => { try { return JSON.parse(localStorage.getItem(ST_ERR_KEY) || "null"); } catch (e) { return null; } };
  const stErrStatus = (err) => Number(/(?:^|\bHTTP\s+)(\d{3})\b/i.exec(String(err?.status || ""))?.[1] || 0);
  const stErrText = (err) => {
    const status = stErrStatus(err);
    if (status === 401) return "Нужно подтвердить вход. Нажмите «Войти заново» и войдите в ту же учётную запись.";
    if (err?.code === "start_only_from_app") return "Для этой учётной записи начало смены доступно в приложении ОТП. Откройте приложение и начните смену там.";
    if (err?.code === "not your event") return "Отметка относится к другому сотруднику. Войдите в нужную учётную запись и нажмите «Повторить».";
    if (err?.code === "action_unavailable" || err?.code === "linux_action_unavailable") {
      return "Действие недоступно на этом устройстве. Откройте учёт смены на рабочем компьютере.";
    }
    if (status === 403) return "Сервер отклонил отметку из-за ограничений доступа. Проверьте учётную запись. Если вход выполнен верно, сообщите руководителю.";
    if (status === 409) return "Часть отметок могла уже сохраниться. Нажмите «Повторить»: сайт сверит очередь с сервером.";
    if (status === 429) return "Сервис получил слишком много запросов. Подождите немного и нажмите «Повторить».";
    if (status >= 500) return "Сервис учёта временно недоступен. Подождите немного и нажмите «Повторить».";
    if (/failed to fetch|network(?:error| request failed)|load failed|\boffline\b|err_(?:network|connection|internet)/i.test(String(err?.status || ""))) {
      return "Не удалось связаться с сервером учёта. Проверьте интернет и нажмите «Повторить» в этом браузере.";
    }
    return "Не удалось отправить отметки. Нажмите «Повторить». Если сообщение появится снова, сообщите руководителю.";
  };
  // Сначала тот же ключ, по которому сервер только что выдал профиль.
  const stSessionSlug = auth => emp.slug && auth.token(String(emp.slug)) ? String(emp.slug)
    : (auth.token("admin") ? "admin" : String(emp.id));
  const renderStOutbox = () => {
    const el = document.getElementById("st-outbox");
    if (!el) return;
    try {
      const queue = stLocal().filter(row => row.empSlug === ME_SLUG).sort((a,b) => Date.parse(a.at) - Date.parse(b.at));
      const pend = queue.length;
      if (!pend) { el.hidden = true; return; }
      const first = queue[0];
      const label = ({shift_start:"Начало смены", shift_stop:"Завершение смены",
        absence_start:"Отсутствие", absence_end:"Возврат к работе",
        break_start:first.slot === "lunch" ? "Обед" : "Перерыв",
        break_end:first.slot === "lunch" ? "Возврат с обеда" : "Возврат с перерыва"})[first.type] || "Отметка";
      const at = new Date(first.at);
      const age = Math.max(0, Math.floor((Date.now() - at.getTime()) / 1000));
      const err = stLastErr();
      const when = err && err.at ? new Date(err.at).toLocaleTimeString("ru-RU", { timeZone: "Europe/Moscow", hour: "2-digit", minute: "2-digit" }) : "";
      el.hidden = false;
      el.innerHTML = `<i class="ph-bold ph-cloud-arrow-up"></i>
        <span><b>Не отправлено: ${pend}</b>.  ${escHtml(label)} · ${at.toLocaleTimeString("ru-RU", {timeZone:"Europe/Moscow"})} МСК · ожидание ${Math.floor(age/60)} мин ${age%60} с.
          Отметки сохранены в этом браузере с исходным временем. Повторно отмечаться не нужно.
          ${err ? ` ${escHtml(stErrText(err))}${when ? ` Последняя попытка в ${when} МСК.` : ""}`
            : " Если отправка задерживается, нажмите «Повторить»."}</span>
        <button class="st-out-btn" type="button" data-out-retry>Повторить</button>
        ${document.getElementById("otp-connection") ? '<button class="st-out-btn" type="button" data-out-diagnostics>Диагностика связи</button>' : ""}
        ${stErrStatus(err) === 401 || err?.code === "not your event" ? '<button class="st-out-btn" type="button" data-out-login>Войти заново</button>' : ""}`;
      el.querySelector("[data-out-diagnostics]")?.addEventListener("click", () => {
        const panel = document.getElementById("otp-connection");
        if (panel) { panel.open = true; panel.scrollIntoView({block:"center"}); }
      });
      const retry = el.querySelector("[data-out-retry]");
      if (retry) retry.addEventListener("click", () => { retry.disabled = true; stFlush(); setTimeout(() => { retry.disabled = false; }, 1500); });
      const login = el.querySelector("[data-out-login]");
      if (login) login.addEventListener("click", () => {
        try { if (window.OTP_AUTH) window.OTP_AUTH.logout(stSessionSlug(window.OTP_AUTH)); } catch (e) {}
        location.reload();
      });
    } catch (e) { el.hidden = true; }
  };
  function stApi(path, opts) {
    const A = window.OTP_AUTH;
    const c = ST_CLOUD();
    if (!A || !c || !c.url) return Promise.reject(new Error("offline"));
    const method = (opts && opts.method) || "GET";
    let body = opts && opts.body;
    if (typeof body === "string") { try { body = JSON.parse(body); } catch (e) { body = []; } }
    /* какую сессию использовать: свой id, код страницы (hash) или админ */
    const slug = stSessionSlug(A);
    const n = method === "POST" ? (Array.isArray(body) ? body.length : 1) : 0;
    const queueRequest = path === "otp_time_events" && method === "POST"
      || path.startsWith("otp_time_events?select=id,created&id=in.(");
    if (n) stPendingInc();
    return A.api(slug, path, method, body, opts?.signal || (path.startsWith("otp_time_events") ? AbortSignal.timeout(8000) : undefined))
      .then((r) => {
        // успех: счётчик «в пути» снимаем ровно на то число, что приросло,
        // иначе «события в пути» висит навсегда (был баг: dec только в catch).
        // if (n): только для POST (n=0) — иначе каждый GET уводит счётчик вниз.
        if (n) { stPendingDec(n); try { localStorage.removeItem(ST_ERR_KEY); } catch (e) {} }
        if (method === "POST") try { localStorage.setItem("otp_time_last_sync", String(Date.now())); } catch (e) {}
        renderStOutbox();
        return r;
      })
      .catch((e) => {
        // запоминаем последнюю ошибку — её показывает строка очереди на «Стартовой»
        if (queueRequest) {
          try {
            localStorage.setItem(ST_ERR_KEY, JSON.stringify({
              status: String((e && e.message) || e), code: e?.code, at: Date.now(),
            }));
          } catch (x) {}
        }
        if (n) stPendingDec(n);
        renderStOutbox();
        throw e;
      });
  }
  let queueReadOnly = false;
  function stLocal() {
    try {
      const raw = localStorage.getItem(ST_KEY);
      queueReadOnly = false;
      if (raw === null) return [];
      let parsed;
      try { parsed = JSON.parse(raw); } catch { parsed = null; }
      const rows = Array.isArray(parsed) ? parsed.filter(row => row && typeof row === "object"
        && typeof row.empSlug === "string" && typeof row.id === "string"
        && typeof row.day === "string" && typeof row.type === "string" && typeof row.at === "string") : [];
      if (!Array.isArray(parsed) || rows.length !== parsed.length) {
        window.otpConnection?.note("Очередь · повреждённые записи требуют проверки");
        // Сохраняем исходник до любой замены. Если места нет, отказываемся от перезаписи.
        queueReadOnly = true;
        try {
          const backup = ST_KEY + "_recovery_" + Date.now();
          localStorage.setItem(backup, raw);
          if (localStorage.getItem(ST_KEY) === raw) {
            localStorage.setItem(ST_KEY, JSON.stringify(rows));
            queueReadOnly = false;
          }
        } catch { /* Места для копии нет. Оставляем исходную очередь без перезаписи. */ }
      }
      return rows;
    } catch { return []; }
  }
  const stLocalSave = (list) => { try { if (!queueReadOnly) localStorage.setItem(ST_KEY, JSON.stringify(list)); } catch (e) {} };
  /* Уведомления в канал отправляет облачная функция cron по событиям в базе:
     свёрнутая вкладка на телефоне теряла сообщение, уходившее из браузера. */
  /* Мгновенное уведомление: сразу после записи события в базу зовём облачную
     функцию notify — она отправляет сообщение (в тред смены) и ставит отметку,
     чтобы cron не отправил его повторно. Если вкладка свёрнута, отправит cron. */
  function stNotifyEvent(ev) {
    const c = ST_CLOUD();
    if (!c || !c.url || !ev) return;
    const headers = { apikey: c.key, Authorization: "Bearer " + c.key, "Content-Type": "application/json" };
    // v4: notify закрыта секретом x-otp-key (иначе в «ДисКо» может писать любой).
    if (c.key) headers["x-otp-key"] = c.key;
    fetch(c.url.replace(/\/$/, "") + "/functions/v1/notify", {
      method: "POST",
      headers,
      body: JSON.stringify({ event: ev }),
    }).catch(() => {});
  }
  function stNotify() {}
  /* Облако — единственный источник истины: статусы и кнопки одинаковы на любом
     устройстве. Локальная копия работает только как офлайн-очередь и кэш. */
  const stReady = () => true;
  const stMarkReady = () => {};
  // Запоздалое начало и ручная отметка могут иметь разные id и время.
  // Другое начало относится к новой смене только после завершения предыдущей.
  function sameShiftStart(ev, rows, queued) {
    if (ev.type !== "shift_start") return false;
    const mine = row => row.empSlug === ev.empSlug && row.day === ev.day;
    const stops = rows.concat(queued).filter(row => mine(row) && row.type === "shift_stop");
    const a = Date.parse(ev.at);
    return rows.some(row => {
      if (!mine(row) || row.type !== "shift_start") return false;
      const b = Date.parse(row.at);
      return !stops.some(stop => Date.parse(stop.at) >= Math.min(a,b) && Date.parse(stop.at) < Math.max(a,b));
    });
  }
  const sendingIds = new Set();
  function traceEvent(ev, stage, row) {
    try {
      const key = "otp_event_delivery";
      const entries = JSON.parse(localStorage.getItem(key) || "[]");
      entries.push({id:ev.id,type:ev.type,action:ev.at,stage,time:new Date().toISOString(),saved:row?.created});
      localStorage.setItem(key,JSON.stringify(entries.slice(-40)));
    } catch (_) {}
  }
  function acknowledge(ev, row) {
    traceEvent(ev, "confirmed", row);
    stLocalSave(stLocal().filter(item => item.id !== ev.id));
    renderStOutbox();
  }
  let flushing = false;
  async function stFlush() {
    if (flushing) return;
    const pend = stLocal().filter(ev => ev.empSlug === ME_SLUG && ev.id && !sendingIds.has(ev.id));
    if (!pend.length) { renderStOutbox(); return; }
    flushing = true;
    try {
      const rows = await stApi(`otp_time_events?select=id,created&id=in.(${pend.map(e => encodeURIComponent(e.id)).join(",")})`);
      if (!Array.isArray(rows)) return;
      const have = new Set(rows.map(r => r.id));
      for (const ev of pend) {
        if (have.has(ev.id)) {
          acknowledge(ev, rows.find(r => r.id === ev.id));
          continue;
        }
        if (ev.type === "shift_start") {
          const saved = await stApi(`otp_time_events?select=*&day=eq.${encodeURIComponent(ev.day)}&empSlug=eq.${encodeURIComponent(ME_SLUG)}`);
          if (!Array.isArray(saved)) return;
          if (sameShiftStart(ev, saved, pend)) {
            acknowledge(ev, saved.find(r => r.type === "shift_start"));
            continue;
          }
        }
        // Не повторять POST, пока не проверена предыдущая попытка.
        if (!stLocal().some(row => row.id === ev.id)) continue;
        traceEvent(ev,"retry");
        let inserted;
        try { inserted = await stApi("otp_time_events", {method:"POST",body:[ev]}); }
        catch (error) {
          if (error?.code !== "work_until" || ev.type !== "shift_stop") throw error;
          stLocalSave(stLocal().filter(row => row.id !== ev.id));
          renderStOutbox();
          continue;
        }
        const row = Array.isArray(inserted) && inserted.find(item => item.id === ev.id);
        if (!row && !(ev.type === "shift_start" && Array.isArray(inserted) && !inserted.length)) return;
        acknowledge(ev, row);
      }
    } catch (_) {
      // Не теряем исходное время и порядок действий. Следующая сверка проверит id.
    } finally {
      flushing = false;
      window.dispatchEvent(new Event("otp:delivery"));
    }
  }
  function stEvents(day, strict = false, signal, onConfirmed) {
    const mine = (l) => l.filter((e) => e.empSlug === ME_SLUG && e.day === day);
    stFlush();   // догоняем очередь (в т.ч. прошлых дней), не ждём её
    return stApi(`otp_time_events?select=*&day=eq.${day}&empSlug=eq.${ME_SLUG}`, { signal })
      .then((rows) => {
        if (strict && !Array.isArray(rows)) throw new Error("Не подтверждено состояние смены");
        const list = Array.isArray(rows) ? rows : [];
        if (strict && list.some(row => !row || row.empSlug !== ME_SLUG || row.day !== day
            || typeof row.type !== "string" || !Number.isFinite(Date.parse(row.at)))) {
          throw new Error("Неверный формат отметок");
        }
        onConfirmed?.(mine(list));
        // события, которые ещё не ушли, показываем сразу (они в локальной очереди)
        const ids = new Set(list.map((e) => e.id));
        const queued = mine(stLocal());
        const pending = queued.filter(e => !ids.has(e.id) && !sameShiftStart(e, list, queued));
        if (pending.length) list.push(...pending);
        return mine(list);
      })
      .catch((error) => { if (strict) throw error; return mine(stLocal()); });
  }
  function stAdd(ev) {
    ev._source = ev._source || { kind: "web", userAgent: navigator.userAgent };
    const list = stLocal().filter((x) => x.id !== ev.id);
    list.push(ev); stLocalSave(list);
    sendingIds.add(ev.id);
    renderStOutbox();
    traceEvent(ev, "send");
    return stApi("otp_time_events", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify([ev]),
    }).then((r) => {
      const row = Array.isArray(r) && r.find(item => item.id === ev.id);
      if (!row && ev.type === "shift_start" && Array.isArray(r) && !r.length) {
        acknowledge(ev);
        return { rejected: true, alreadyStarted: true };
      }
      if (!row) throw new Error("Сервер не подтвердил отметку");
      acknowledge(ev, row);
      stNotifyEvent(ev);
      return r;
    }).catch((e) => {
      traceEvent(ev, "pending");
      renderStOutbox();
      if (ev.type === "shift_start") window.OTP_START_ISSUE?.("send");
      if (e?.code === "linux_action_unavailable" || e?.code === "work_until") {
        stLocalSave(stLocal().filter((x) => x.id !== ev.id));
        renderStOutbox();
        return { rejected: true };
      }
      /* v17: если у сотрудника включено «старт только из приложения», сервер
         отклонит shift_start из браузера. Объясняем это словами, а не молчим. */
      if (e?.code === "start_only_from_app" && ev.type === "shift_start") {
        const box = document.getElementById("st-msg") || document.getElementById("st-outbox");
        if (box) {
          box.hidden = false;
          box.innerHTML = `<i class="ph-bold ph-device-mobile"></i> <span>Смена начинается только из приложения: откройте «OTP» в трее (Windows/macOS) и нажмите «Начать смену» там.</span>`;
        }
      }
      setTimeout(stFlush, 1000);
      return null;
    }).finally(() => sendingIds.delete(ev.id));
  }
  const stWorkingAbsence = (reason) => ["Без заявки", "По заявке — ", ST_MEETING].some((kind) => String(reason || "").trim().startsWith(kind));
  function stCalc(events, nowMs, windows) {
    const wins = windows || [];
    const overlap = (a, b) => wins.reduce((s, w) => s + Math.max(0, Math.min(b, w.to) - Math.max(a, w.from)), 0);
    let acc = 0, running = false, last = 0, active = null, started = null, stopped = null;
    let noStopAbsence = false;
    const used = new Set();
    const sorted = events.slice().sort((a, b) => String(a.at).localeCompare(String(b.at)));
    for (const e of sorted) {
      const t = Date.parse(e.at);
      if (!Number.isFinite(t)) continue;
      if (e.type === "shift_start") { if (started != null && stopped == null) continue; started = t; stopped = null; running = true; last = t; }
      else if (e.type === "shift_stop") { if (running) { acc += (t - last) - overlap(last, t); running = false; } stopped = t; }
      else if (e.type === "break_start") {
        if (used.has(e.slot || "break") || active?.type === "break_start") continue;
        if (running) { acc += (t - last) - overlap(last, t); running = false; }
        active = { slot: e.slot || "break", reason: e.reason || "", at: t, type: "break_start" };
      } else if (e.type === "break_end") {
        if (active?.type !== "break_start" || (e.slot && active.slot !== e.slot) || stopped != null) continue;
        used.add(e.slot || "break");
        if (!running) { running = true; last = t; }
        active = null;
      } else if (e.type === "absence_start") {
        // «Без заявки» и созвон сохраняют рабочий интервал. Остальные причины ставят его на паузу.
        noStopAbsence = stWorkingAbsence(e.reason);
        if (!noStopAbsence && running) { acc += (t - last) - overlap(last, t); running = false; }
        active = { slot: "absence", reason: e.reason || "", at: t, type: "absence_start" };
      } else if (e.type === "absence_end") {
        if (active?.type !== "absence_start" || stopped != null) continue;
        if (noStopAbsence) noStopAbsence = false;          // время и так шло
        else if (!running) { running = true; last = t; }
        active = null;
      }
    }
    if (running) acc += (nowMs - last) - overlap(last, nowMs);
    return { sec: Math.max(0, Math.round(acc / 1000)), active, used, started, stopped, running };
  }
  /* окна увольнительных: в это время рабочее время автоматически на паузе */
  const stHHMMmin = (s) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || "")); return m ? +m[1] * 60 + +m[2] : null; };
  function stLeaveWins(rows) {
    const map = new Map();
    for (const r of rows || []) {
      if (r.type !== "leave" || r.status !== "approved") continue;
      const a = stHHMMmin(r.from), b = stHHMMmin(r.to);
      if (a == null || b == null || b <= a) continue;
      const base = new Date(String(r.date) + "T00:00:00+03:00").getTime();
      const key = `${r.empSlug}|${r.date}`;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push({ id: r.id, from: base + a * 60000, to: base + b * 60000, fromTxt: r.from, toTxt: r.to });
    }
    return map;
  }
  const stHms = (sec) => {
    const s = Math.max(0, Math.round(sec));
    return [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60].map((x) => String(x).padStart(2, "0")).join(":");
  };
  /* Длительность перерывов: у техперерывов и обеда есть лимит, у отсутствия — нет. */
  const ST_LIMIT_MIN = { tech1: 15, tech2: 15, lunch: 60 };
  const stShort = (sec) => {
    const s = Math.max(0, Math.round(sec));
    const m = Math.floor(s / 60), ss = s % 60;
    return `${m}:${String(ss).padStart(2, "0")}`;
  };
  /* Часы на кнопке активного перерыва: «осталось» для лимитированных, «прошло» для отсутствия. */
  function stSlotClock(state, slot) {
    const a = state && state.active;
    if (!a || a.type !== "break_start" || a.slot !== slot) return "";
    const elapsed = Math.max(0, Math.floor((Date.now() - (a.at || Date.now())) / 1000));
    const limit = ST_LIMIT_MIN[slot];
    if (!limit) return `прошло ${stShort(elapsed)}`;
    const left = limit * 60 - elapsed;
    return left >= 0 ? `осталось ${stShort(left)}` : `просрочено ${stShort(-left)}`;
  }
  const ST_SLOT_TITLE = { tech1: "Техперерыв №1", tech2: "Техперерыв №2", lunch: "Обед", absence: "Отсутствие" };
  /* Журнал перерывов по событиям дня: пары «начало — конец», причина у отсутствия. */
  function stBreakLog(events) {
    const out = [];
    const open = {};
    for (const e of (events || []).slice().sort((a, b) => new Date(a.at) - new Date(b.at))) {
      const t = new Date(e.at).getTime();
      if (e.type === "break_start" || e.type === "absence_start") {
        open[e.slot || "absence"] ??= { at: t, reason: e.reason || "" };
      } else if (e.type === "break_end" || e.type === "absence_end") {
        const k = e.slot || "absence";
        const o = open[k];
        if (!o) continue;
        out.push({ slot: k, from: o.at, to: t, sec: Math.max(0, Math.round((t - o.at) / 1000)), reason: o.reason });
        delete open[k];
      }
    }
    for (const [k, o] of Object.entries(open)) {
      out.push({ slot: k, from: o.at, to: null, sec: Math.max(0, Math.round((Date.now() - o.at) / 1000)), reason: o.reason, open: true });
    }
    return out;
  }
  // время всегда московское (UTC+3), независимо от пояса браузера
  const stHm = (ms) => { const d = new Date(ms + 3 * 3600 * 1000); return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`; };
  /* смена и линия на конкретный день из графика */
  function stShift(date) {
    const S = D.schedule;
    if (!S || !S.months) return null;
    const iso = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
    const m = S.months[iso];
    if (!m) return null;
    const fio = S.fio || emp.fullName;
    const sh = (m.shifts && m.shifts[fio]) ? m.shifts[fio][String(date.getDate())] : null;
    const lines = [];
    const d0 = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    for (const [lid, info] of Object.entries(m.lines || {})) {
      (info.weeks || []).forEach((week, i) => {
        const names = Array.isArray(week) ? week : [week];
        if (!names.some((n) => String(n).split(" ")[0] === String(fio).split(" ")[0])) return;
        const mm = /^(\d{2})\.(\d{2})\s*-\s*(\d{2})\.(\d{2})$/.exec(String((info.labels || [])[i] || "").trim());
        if (!mm) return;
        const from = new Date(date.getFullYear(), +mm[2] - 1, +mm[1]);
        let to = new Date(date.getFullYear(), +mm[4] - 1, +mm[3]);
        if (to < from) to = new Date(date.getFullYear() + 1, +mm[4] - 1, +mm[3]);
        if (d0 >= from && d0 <= to) lines.push({ id: lid, title: info.title });
      });
    }
    let vacation = false;
    const y = String(date.getFullYear());
    const vacs = (S.vacations && S.vacations[y]) ? S.vacations[y] : null;
    if (vacs) {
      for (const [fio2, list] of Object.entries(vacs)) {
        if (String(fio2).split(" ")[0] !== String(fio).split(" ")[0]) continue;
        if ((list || []).some((p) => p.from <= iso + "-" + String(date.getDate()).padStart(2, "0") && p.to >= iso + "-" + String(date.getDate()).padStart(2, "0"))) vacation = true;
      }
    }
    return { sh, lines, vacation };
  }
  /* день: выходной / отпуск / увольнительная / отгул / рабочая смена */
  function stDayKind(date, shiftInfo) {
    // Увольнительная — не «нерабочий день»: она просто ставит время на паузу
    // в свой интервал (см. stLeaveWins), кнопки остаются доступными.

    if (shiftInfo && shiftInfo.vacation) return { kind: "vacation", title: "Отпуск", icon: "ph-airplane-tilt" };
    const sh = shiftInfo && shiftInfo.sh;
    if (!sh) return { kind: "off", title: "Вне графика", icon: "ph-moon" };
    if (["shift", "weekend", "duty", "extra", "workoff", "trip", "seminar", "study"].includes(sh.kind)) return { kind: "work", title: sh.title || "Смена", icon: "ph-briefcase", sh };
    return { kind: "off", title: sh.title || "Выходной", icon: "ph-moon" };
  }
  function sectionStart() {
    return `<section class="p-sec st-sec">
      <div class="st-calendar" id="st-calendar" aria-live="polite" hidden></div>
      <div class="st-shift" id="st-shift"></div>
      <div class="st-top">
        <div class="st-status" id="st-status"><span class="st-si"><i class="ph-bold ph-hourglass"></i></span><span class="st-st-txt">Загрузка…</span></div>
        <div class="st-timer-wrap"><div class="st-timer" id="st-timer">00:00:00</div><div class="st-bar"><div class="st-bar-fg" id="st-bar"></div></div><span class="st-timer-h" id="st-norm-h">отработано за день · МСК</span></div>
      </div>
      <div class="st-actions" id="st-actions"></div>
      <div class="st-notifications" id="st-notifications"></div>
      <div class="st-outbox" id="st-outbox" hidden></div>
      <div class="st-note" id="st-note"></div>
      <div class="st-week" id="st-week"></div>
      ${emp.canManage ? '<div class="st-sync" id="st-sync" hidden></div><div class="st-reg" id="st-reg" hidden></div>' : ""}
    </section>
    ${emp.canManage ? `<section class="p-sec" id="st-report-sec">
      <div class="p-sec-head"><h2><i class="ph-bold ph-chart-bar"></i> Отчёт по рабочему времени</h2>
        <span class="p-sec-hint">кто сколько отработал по дням · норма 8 часов</span></div>
      <div class="hj-filters st-filters">
        <label class="hj-f"><span>Период с</span><input type="date" id="st-from"></label>
        <label class="hj-f"><span>по</span><input type="date" id="st-to"></label>
        <label class="hj-f"><span>Сотрудник</span><select id="st-emp"><option value="">Все</option></select></label>
        <button class="btn btn-primary" type="button" id="st-show"><i class="ph-bold ph-magnifying-glass"></i> Показать</button>
        <button class="btn btn-ghost" type="button" id="st-csv"><i class="ph-bold ph-download-simple"></i> CSV</button>
      </div>
      <div class="st-sum" id="st-sum"></div>
      <div class="st-table-wrap"><table class="hj-table st-table"><thead><tr>
        <th>Дата</th><th>Сотрудник</th><th>Начало</th><th>Конец</th><th class="num">Отработано</th><th class="num">Недоработка</th><th class="num">Перерывы</th><th class="num" id="st-edit-th" hidden>Правка</th>
      </tr></thead><tbody id="st-body"></tbody></table></div>
      <p class="muted" id="st-empty" hidden>За выбранный период записей нет.</p>
    </section>` : ""}`;
  }
  /* Синхронизация графика с Confluence — для главного специалиста (canManage).
     Право проверяет сервер (otp_staff.can_sync), поэтому чужой запрос вернёт отказ. */
  function initStartSync() {
    const el = document.getElementById("st-sync");
    if (!el || !emp.canManage) return;
    const label = (flag) => otp.scheduleSyncText(D.schedule?.generated, flag);
    const go = async () => {
      const b = document.getElementById("st-sync-go");
      const t = el.querySelector(".st-sync-t");
      if (b) b.disabled = true;
      if (t) t.textContent = "Отправляю запрос…";
      try {
        await stApi("otp_sync_flags?id=eq.schedule", {
          method: "PATCH",
          body: { requested_at: new Date().toISOString(), requested_by: emp.fullName },
        });
        if (t) t.textContent = "Запрос на обновление отправлен. Ожидаем ответа агента.";
        setTimeout(load, 90000);
      } catch (e) {
        if (t) t.textContent = "Не удалось запросить синхронизацию: нет прав или связи.";
      }
      if (b) b.disabled = false;
    };
    const paint = (f) => {
      el.hidden = false;
      el.innerHTML = `<div class="st-sync-h"><i class="ph-bold ph-arrows-clockwise"></i> График смен из Confluence</div>
        <div class="st-sync-t" role="status">${escHtml(label(f))}</div>
        <button class="btn btn-ghost" id="st-sync-go" type="button"><i class="ph-bold ph-arrows-clockwise"></i> Синхронизировать</button>`;
      const b = document.getElementById("st-sync-go");
      if (b) b.addEventListener("click", go);
    };
    const load = () => stApi("otp_sync_flags?select=*&id=eq.schedule")
      .then((rows) => paint((Array.isArray(rows) ? rows[0] : null)))
      .catch(() => paint(null));
    load();
  }

  /* Регистрация заявок для команды — главному специалисту (как на «Стартовой»
     руководителя, но без доступа ко всему журналу). Запись уходит подтверждённой,
     автором указывается он. Список сотрудников есть только у canManage. */
  function initStartRegister() {
    const host = document.getElementById("st-reg");
    if (!host || !emp.canManage) return;
    const list = (D.employeesList && D.employeesList.length)
      ? D.employeesList : [{ slug: emp.slug || emp.id, name: emp.fullName }];
    host.hidden = false;
    host.innerHTML = `<div class="st-reg-h"><i class="ph-bold ph-clipboard-text"></i> Заявки и начисления</div>
      <div class="st-reg-actions">
        <button class="btn btn-ghost" data-reg="leave" type="button"><i class="ph-bold ph-door-open"></i> Увольнительная</button>
        <button class="btn btn-ghost" data-reg="dayoff" type="button"><i class="ph-bold ph-calendar-minus"></i> Отгул</button>
        <button class="btn btn-ghost" data-reg="overtime" type="button"><i class="ph-bold ph-plus-circle"></i> Переработка</button>
      </div>
      <form class="st-reg-form" id="st-reg-form" hidden></form>
      <div class="st-reg-msg" id="st-reg-msg"></div>`;
    const form = document.getElementById("st-reg-form");
    const msg = document.getElementById("st-reg-msg");
    const FIELDS = {
      leave: [["date", "Дата", "date"], ["from", "Время с", "time"], ["to", "Время до", "time"], ["reason", "Причина", "textarea"]],
      dayoff: [["date", "Дата отгула", "date"], ["date2", "Дата выходной смены", "date"], ["reason", "Комментарий", "textarea"]],
      overtime: [["date", "Дата работы", "date"], ["hours", "Часы", "number"], ["reason", "Какие задачи выполнялись", "textarea"]],
    };
    const maxLeave = (D.hrRules && D.hrRules.leaveMaxHours) || 4;
    const open = (type) => {
      msg.textContent = "";
      const opts = list.map((e) => `<option value="${escHtml(e.slug)}">${escHtml(e.name)}</option>`).join("");
      const fields = FIELDS[type].map(([n, l, k]) => k === "textarea"
        ? `<label class="st-reg-f"><span>${l}</span><textarea name="${n}" rows="2"></textarea></label>`
        : `<label class="st-reg-f"><span>${l}</span><input type="${k}" name="${n}" ${k === "date" ? `value="${stIsoDate(new Date())}"` : ""}></label>`).join("");
      form.innerHTML = `<label class="st-reg-f"><span>Сотрудник</span><select name="emp">${opts}</select></label>
        ${fields}
        ${type === "leave" ? `<label class="st-reg-check"><input type="checkbox" name="noDeduct"> <span>Не списывать часы</span></label>` : ""}
        <div class="st-reg-foot"><button class="btn btn-primary" type="submit"><i class="ph-bold ph-check"></i> Зарегистрировать</button></div>`;
      form.hidden = false;
      form.onsubmit = async (e) => {
        e.preventDefault();
        const fd = Object.fromEntries(new FormData(form).entries());
        const who = list.find((x) => x.slug === fd.emp) || list[0];
        if (!who) { msg.textContent = "Выбери сотрудника."; return; }
        let hours = null;
        if (type === "dayoff") hours = 8;
        else if (type === "overtime") hours = Number(String(fd.hours || "").replace(",", "."));
        else {
          const p = (x) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(x || "")); return m ? +m[1] * 60 + +m[2] : null; };
          const a = p(fd.from), b = p(fd.to);
          hours = (a != null && b != null && b > a) ? Math.round((b - a) / 6) / 10 : null;
          if (hours == null) { msg.textContent = "Проверь время: конец должен быть позже начала."; return; }
          if (hours > maxLeave) { msg.textContent = `Увольнительная больше ${maxLeave} ч в день невозможна.`; return; }
        }
        if (type === "overtime" && !(hours > 0 && hours <= 24)) { msg.textContent = "Часы должны быть от 0,5 до 24."; return; }
        if (type === "dayoff" && !fd.date2) { msg.textContent = "Укажи дату выходной смены."; return; }
        if (!fd.date) { msg.textContent = "Укажи дату."; return; }
        const nowIso = new Date().toISOString();
        const rec = {
          id: "reg-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
          empSlug: who.slug, empName: who.name, type,
          date: fd.date, date2: fd.date2 || "", from: fd.from || "", to: fd.to || "",
          hours, reason: String(fd.reason || "").trim(), status: "approved",
          created: nowIso, decided: nowIso, decidedBy: emp.fullName,
        };
        if (type === "leave" && fd.noDeduct) rec.noDeduct = true;
        try {
          if (window.OTP_CLOUD) await window.OTP_CLOUD.upsert(rec);
          msg.textContent = "Зарегистрировано: " + (window.otp && otp.reqDelta ? (otp.reqDelta(rec) < 0 ? `спишется ${Math.abs(otp.reqDelta(rec))} ч` : otp.reqDelta(rec) > 0 ? `начислится ${otp.reqDelta(rec)} ч` : "часы не изменятся") : "сохранено");
          form.hidden = true;
        } catch (err) {
          msg.textContent = "Не удалось сохранить — проверь связь.";
        }
      };
    };
    host.querySelectorAll("[data-reg]").forEach((b) => b.addEventListener("click", () => open(b.getAttribute("data-reg"))));
  }

  function initStart() {
    const updateCalendar = () => {
      const host = document.getElementById("st-calendar");
      if (!host) return;
      const html = calendarHtml(calendar.today());
      host.hidden = !html;
      host.innerHTML = html ? "<h3>Сегодня</h3>" + html : "";
    };
    updateCalendar();
    setInterval(updateCalendar, 60000);
    const box = document.getElementById("st-actions");
    const statusEl = document.getElementById("st-status");
    const timerEl = document.getElementById("st-timer");
      { const ne = document.getElementById("st-norm-h"); if (ne) ne.textContent = "отработано за день · норма " + stNormText() + " · МСК"; }
    const shiftEl = document.getElementById("st-shift");
    const noteEl = document.getElementById("st-note");
    if (!box || !statusEl) return;

    let today = window.OTP_SHIFT_REMINDERS?.moscowDay(Date.now()) || stIsoDate(new Date());
    let now = new Date(`${today}T12:00:00`);
    let shiftInfo = stShift(now);
    let dayKind = stDayKind(now, shiftInfo);
    let isWorkDay = dayKind.kind === "work";
    // окна увольнительных на сегодня: в них рабочее время автоматически на паузе
    let leaveWins = stLeaveWins(loadReqs().filter((r) => r.date === today)).get(`${ME_SLUG}|${today}`) || [];
    const winsNow = () => leaveWins;
    const loadLeaveWins = () => {
      const c = ST_CLOUD();
      const local = () => stLeaveWins(loadReqs().filter((r) => r.date === today)).get(`${ME_SLUG}|${today}`) || [];
      if (!c || !c.url) return Promise.resolve(local());
      // v5 (P1.4): чтение — только через прокси `api` со своим токеном;
      // anon-ключ больше не участвует в REST напрямую.
      return stApi(`otp_requests?select=*&empSlug=eq.${ME_SLUG}&type=eq.leave&status=eq.approved&date=eq.${today}`)
        .then((rows) => stLeaveWins(Array.isArray(rows) ? rows : []).get(`${ME_SLUG}|${today}`) || [])
        .catch(local);
    };
    let events = [];
    const showEndNotice = rows => {
      const row = rows.filter(e => e.type === "shift_start" || e.type === "shift_stop")
        .sort((a,b) => Date.parse(b.at) - Date.parse(a.at))[0];
      const msg = row?.end_notice;
      if (!msg?.id || !msg.text || row.empSlug !== ME_SLUG || row.day !== today ||
          !window.OTP_STATUS_DELEGATE?.notice) return;
      const key = "otp_end_last_" + ME_SLUG;
      const show = () => {
        if (events !== rows || document.hidden) return;
        try {
          if (localStorage.getItem(key) === msg.id) return;
          localStorage.setItem(key,msg.id);
        } catch { if (showEndNotice.seen === msg.id) return; }
        showEndNotice.seen = msg.id;
        window.OTP_STATUS_DELEGATE.notice(msg.text);
      };
      if (navigator.locks) navigator.locks.request(key,show).catch(show);
      else show();
    };
    const workUntil = rows => {
      const row = rows.filter(e => e.type === "shift_start" || e.type === "shift_stop")
        .sort((a,b) => Date.parse(b.at) - Date.parse(a.at))[0];
      return row?.type === "shift_start" ? Date.parse(row.work_until || "") || 0 : 0;
    };
    let remindersReady = false, marksLoaded = false, marksFailed = false;
    const cacheKey = "otp_marks_view_4_" + ME_SLUG;
    let snapshot, checkedAt = 0, slowRead = false;
    try {
      const saved = JSON.parse(sessionStorage.getItem(cacheKey));
      if (saved?.day === today && Number.isFinite(saved.sec) && saved.at <= Date.now()
          && Date.now() - saved.at < 86400000 && ["Работа", "Перерыв", "Смена завершена", "До начала смены", "Отсутствие"].includes(saved.label)) snapshot = saved;
    } catch {}
    function remember(rows) {
      const st = stCalc(rows, checkedAt, winsNow());
      const label = st.stopped ? "Смена завершена" : !st.started ? "До начала смены" :
        st.active ? (st.active.type === "absence_start" ? "Отсутствие" : "Перерыв") : "Работа";
      snapshot = { day: today, at: checkedAt, sec: st.sec, running: !!st.running, label };
      try { sessionStorage.setItem(cacheKey, JSON.stringify(snapshot)); } catch {}
    }
    const lastTime = ms => new Date(ms).toLocaleTimeString("ru-RU", {timeZone:"Europe/Moscow"});
    const timerText = st => marksLoaded ? stHms(st.sec) : !snapshot ? "—:—:—" :
      stHms(snapshot.sec + (snapshot.running ? Math.max(0, Math.floor((Date.now() - snapshot.at) / 1000)) : 0));
    const syncNote = document.createElement("div");
    syncNote.setAttribute("role", "status");
    syncNote.className = "muted";
    statusEl.after(syncNote);
    const statusActionsAllowed = () => window.OTP_SHIFT_REMINDERS?.isSmartphone(navigator) === false;
    const actionAllowed = (act, st) => {
      if (!marksLoaded) return false;
      const ua = String(navigator.userAgent || "");
      const platform = String(navigator.userAgentData?.platform || "");
      const linux = !/Android|CrOS/i.test(ua) && !/^(?:Android|Chrome OS)$/i.test(platform)
        && (/^Linux$/i.test(platform) || /\bLinux\b/i.test(ua));
      const slot = String(act).startsWith("slot-");
      if (linux && (act === "start" || (slot && st.active?.type === "break_start" && act === "slot-" + st.active.slot))) return false;
      return statusActionsAllowed() || !(act === "start" || act === "stop" || act === "leave-end"
        || (act === "absence" && st.active?.type === "absence_start") || slot);
    };
    let timer = null;
    const barEl = document.getElementById("st-bar");
    let absenceOpen = false;
    let absenceReason = "";
    let customReason = "";

    /* P2.1: защита от missclick. И опасные завершения, И запуск (начало смены,
       открытие перерыва/обеда, отметка отсутствия) применяются через 10 секунд
       с видимым отсчётом и «Отмена». Pending живёт только в памяти вкладки:
       закрыл или обновил страницу в окне отсчёта — действие не применено.
       Повторный клик по той же кнопке — применить сейчас (без ожидания). */
    const ST_CONFIRM_MS = 10000;
    let pending = null;   // { act, dir: "open"|"close", until, extra? }
    const pendingLabel = (p) => {
      const open = p.dir === "open";
      if (p.act === "start") return "Смена начнётся";
      if (p.act === "leave-end") return "Увольнительная завершится";
      if (p.act === "absence" || p.act === "absence-ok") return open ? "Отсутствие начнётся" : "Отсутствие завершится";
      if (String(p.act).startsWith("slot-")) {
        const lunch = p.act === "slot-lunch";
        return lunch ? (open ? "Обед начнётся" : "Обед завершится") : (open ? "Перерыв начнётся" : "Перерыв завершится");
      }
      return "Действие применится";
    };
    const pendLeft = (p) => Math.max(0, Math.ceil((p.until - Date.now()) / 1000));
    /* что входит в отсчёт: начало смены, открытие/закрытие перерыва, отметка
       отсутствия, его завершение и завершение увольнительной. Открытие формы
       отсутствия — без отсчёта: форма сама по себе шаг подтверждения, а сама
       отметка («Отметить») уже под защитой. */
    const isConfirmable = (act, st) => (
      act === "start" || act === "absence-ok" || act === "leave-end" ||
      (act === "absence" && !!(st.active && st.active.type === "absence_start")) ||
      String(act).startsWith("slot-")
    );
    /* направление: открываем или закрываем состояние */
    const pendDir = (act, st) => {
      if (act === "start" || act === "absence-ok") return "open";
      if (act === "stop" || act === "leave-end") return "close";
      if (String(act).startsWith("slot-")) {
        const slot = act.slice(5);
        return (st.active && st.active.slot === slot && st.active.type === "break_start") ? "close" : "open";
      }
      if (act === "absence") return (st.active && st.active.type === "absence_start") ? "close" : "open";
      return "open";
    };

    /* шапка: смена, линия, перерывы, обед */
    const renderShift = () => {
      if (!shiftEl) return;
      const sh = dayKind.sh || (shiftInfo && shiftInfo.sh) || null;
      const lines = isWorkDay && shiftInfo ? shiftInfo.lines || [] : [];
      const ln = lines.map((l) => `${l.id}${l.title ? " · " + l.title : ""}`).join(", ");
      shiftEl.innerHTML = `
        <div class="st-sh">
          <span class="st-sh-day">${new Date().toLocaleDateString("ru-RU", { timeZone: "Europe/Moscow", weekday: "long", day: "numeric", month: "long" })}</span>
          <b class="st-sh-title">${escHtml(dayKind.title)}${sh && sh.time ? ` · ${escHtml(sh.time)}` : ""}</b>
          ${ln ? `<span class="st-sh-line"><i class="ph-bold ph-git-branch"></i> ${escHtml(ln)}</span>` : ""}
        </div>
        ${sh ? `<div class="st-sh-sub">
          ${sh.breaks && sh.breaks.length ? `<span><i class="ph-bold ph-coffee"></i> перерывы: ${sh.breaks.map(escHtml).join(", ")}</span>` : ""}
          ${sh.lunch ? `<span><i class="ph-bold ph-fork-knife"></i> обед: ${escHtml(sh.lunch)}</span>` : ""}
        </div>` : ""}`;
    };
    renderShift();
    window.addEventListener("otp:schedule", () => {
      shiftInfo = stShift(now);
      dayKind = stDayKind(now, shiftInfo);
      isWorkDay = dayKind.kind === "work";
      if (!isWorkDay && pending?.act === "start") pending = null;
      renderShift(); render();
    });

    /* Секундный тик НЕ перерисовывает кнопки и поле причины — иначе слетает курсор.
       Перестраиваем DOM только при изменении состояния (клик/загрузка событий). */
    const noteHtml = (sec) => !isWorkDay
      ? `<i class="ph-bold ph-info"></i> ${escHtml(dayKind.title)} — начало новой смены недоступно.`
      : stMissing()
        ? `<i class="ph-bold ph-warning"></i> Учёт ещё не подключён: выполните <b>scripts/supabase_time.sql</b> в Supabase. Пока время считается только в этом браузере.`
        : sec >= ST_NORM_SEC
          ? `<i class="ph-bold ph-check-circle"></i> Норма ${Math.floor(ST_NORM_MIN / 60)} ч ${String(ST_NORM_MIN % 60).padStart(2, "0")} мин на сегодня отработана.`
          : `<i class="ph-bold ph-info"></i> До нормы осталось ${stHms(ST_NORM_SEC - sec)}.`;
    let guarding = false;
    let checkingStart = false;
    const startMessage = document.createElement("p");
    startMessage.setAttribute("role", "status");
    startMessage.id = "st-start-check";
    box.before(startMessage);
    function undoInfo() {
      const row = events.reduce((last, item) => !last || Date.parse(item.at) >= Date.parse(last.at) ? item : last, null);
      if (row?.type !== "shift_stop" || /^(auto|board)-/.test(row.id) || row.day !== today) return null;
      const left = Math.ceil((Math.min(Date.parse(row.at), Date.parse(row.created || row.at)) + 180000 - Date.now())/1000);
      if (!(left > 0 && left <= 180)) return null;
      return {id:row.id, label:"Возобновить смену · " + Math.floor(left/60) + ":" + String(left%60).padStart(2,"0")};
    }
    async function guardShift(act) {
      if (guarding || pending || !statusActionsAllowed()) return;
      guarding = true;
      const day = today, auth = window.OTP_AUTH, user = stSessionSlug(auth), token = auth.token(user);
      try {
        if (act === "undo-stop") {
          const undo = undoInfo();
          if (!undo) return;
          const result = await auth.reopenShift(user, undo.id);
          if (!result?.ok) {
            window.alert("Отмена недоступна. Проверьте статус или обратитесь к руководителю.");
            return;
          }
          events = events.filter(row => row.id !== undo.id);
          stLocalSave(stLocal().filter(row => row.id !== undo.id));
          render();
          return;
        }
        const start = stCalc(events, Date.now(), winsNow()).started;
        const read = () => {
          const st = stCalc(events, Date.now(), winsNow());
          if (workUntil(events) > Date.now() || today !== day || !start || st.started !== start || st.stopped || st.active) return null;
          const until = workUntil(events);
          return {plan: until ? stHm(start) + "–" + stHm(until) : shiftInfo?.sh?.time, seconds: st.sec};
        };
        if (!read()) return;
        if (!window.OTP_STATUS_DELEGATE?.confirmStop) throw new Error("dialog");
        if (!await window.OTP_STATUS_DELEGATE.confirmStop(emp.fullName, read)) return;
        const at = new Date().toISOString();
        const latest = await stEvents(day, true);
        const live = stCalc(latest, Date.now(), winsNow());
        if (workUntil(latest) > Date.parse(at)) { events = latest; render(); return; }
        if (!read() || live.started !== start || live.stopped || live.active || auth.token(user) !== token ||
            pending || !statusActionsAllowed() || day !== window.OTP_SHIFT_REMINDERS.moscowDay(Date.now())) return;
        const ev = {id:"t"+crypto.randomUUID(), empSlug:ME_SLUG, empName:emp.fullName, day,
          type:"shift_stop", slot:null, at, _source:{kind:"web",userAgent:navigator.userAgent}};
        const sent = stAdd(ev);
        render();
        if (!Array.isArray(await sent)) return;
        events = latest.concat(ev);
        render();
      } catch {
        window.alert("Действие не подтверждено. Проверьте связь и текущий статус смены.");
      } finally {
        guarding = false;
        stSync();
      }
    }
    let lockedUntil = 0;
    const tickLive = () => {
      if (lockedUntil && Date.now() >= lockedUntil) render();
      const resume = box.querySelector('[data-act="undo-stop"]');
      if (resume) {
        const undo = undoInfo();
        if (undo) resume.querySelector("span").textContent = undo.label;
        else resume.remove();
      }
      const st = stCalc(events, Date.now(), winsNow());
      if (timerEl) timerEl.textContent = timerText(st);
      if (barEl) barEl.style.width = (Math.min(1, st.sec / ST_NORM_SEC) * 100).toFixed(1) + "%";
      if (noteEl) noteEl.innerHTML = noteHtml(st.sec);
      /* живой таймер на кнопке активного перерыва: обновляем только текст, без перерисовки */
      const live = st.active && st.active.type === "break_start" ? st.active.slot
        : (st.active && st.active.type === "absence_start" ? "absence" : "");
      if (live) {
        const actName = live === "absence" ? "absence" : "slot-" + live;
        const span = box.querySelector(`.st-btn.is-run[data-act="${actName}"] span`);
        if (span) {
          const name = live === "absence" ? "Отсутствие" : ((ST_SLOTS.find((x) => x.slot === live) || {}).short || "Перерыв");
          span.textContent = `${name} · ${stSlotClock(st, live)} — Завершить`;
        }
      }
      /* P2.1: отсчёт pending — секунды обновляем только в тексте кнопки,
         по истечении применяем действие (execute) и перерисовываем. */
      if (pending) {
        const span = box.querySelector(".st-btn.is-pending span");
        if (span) span.textContent = `${pendingLabel(pending)} · ${pendLeft(pending)} с`;
        if (statusEl) statusEl.innerHTML = `<span class="st-si k-pause"><i class="ph-bold ph-hourglass"></i></span><span class="st-st-txt">⏳ ${escHtml(pendingLabel(pending))} через ${pendLeft(pending)} с — «Отмена» рядом или повторный клик</span>`;
        if (Date.now() >= pending.until) {
          const p = pending;
          pending = null;
          execute(p.act, p.extra);
        }
      }
    };
    const render = () => {
      const st = stCalc(events, Date.now(), winsNow());
      const working = st.started && !st.stopped;
      const canAct = (isWorkDay || working) && !st.stopped;
      const lwNowActive = winsNow().find((w) => Date.now() >= w.from && Date.now() < w.to);
      if (barEl) barEl.style.width = (Math.min(1, st.sec / ST_NORM_SEC) * 100).toFixed(1) + "%";

      /* статус и иконка */
      let icon = "ph-hourglass", text = "", cls = "";
      const lwNow = winsNow().find((w) => Date.now() >= w.from && Date.now() < w.to);
      if (!isWorkDay && !working && !st.stopped) { icon = dayKind.icon; text = dayKind.title; cls = "off"; }
      else if (st.stopped) { icon = "ph-check-circle"; text = "Смена завершена"; cls = "done"; }
      else if (st.active) {
        const slot = ST_SLOTS.find((s) => s.slot === st.active.slot);
        if (st.active.type === "absence_start") {
          const ns = stWorkingAbsence(st.active.reason);
          icon = "ph-walking";
          text = `Временное отсутствие · ${st.active.reason || "без причины"}${ns ? " (время идёт)" : ""}`;
          cls = "pause";
        } else if (slot) {
          icon = slot.icon;
          const to = stHm(st.active.at + slot.min * 60000);
          text = `${slot.label} · с ${stHm(st.active.at)} до ${to}`;
          cls = "pause";
        } else { icon = "ph-pause"; text = "Пауза"; cls = "pause"; }
      } else if (lwNow) {
        // увольнительная на часть дня: статус виден, время в этом окне на паузе
        icon = "ph-door-open";
        text = `Увольнительная с ${lwNow.fromTxt} до ${lwNow.toTxt} (время на паузе)`;
        cls = "pause";
      } else if (!st.started) { icon = "ph-alarm"; text = "Ожидание начала смены"; cls = "wait"; }
      else { icon = "ph-briefcase"; text = "Работа"; cls = "work"; }
      if (pending) { icon = "ph-hourglass"; cls = "pause"; text = `⏳ ${pendingLabel(pending)} через ${pendLeft(pending)} с — «Отмена» рядом или повторный клик`; }
      const until = workUntil(events);
      lockedUntil = until > Date.now() ? until : 0;
      if (until) text += " · Работает до " + stHm(until) + " МСК";
      const waiting = stLocal().find(row => row.empSlug === ME_SLUG && row.day === today) || events.find(row => sendingIds.has(row.id));
      syncNote.textContent = marksFailed || slowRead || (!marksLoaded && snapshot)
        ? [slowRead ? "Сервер отвечает дольше обычного" : marksFailed ? "Повторяем проверку" : "Проверяем отметки",
           snapshot ? "расчёт по данным на " + lastTime(snapshot.at) + " МСК" : ""].filter(Boolean).join(" · ") : "";
      if (!marksLoaded) {
        statusEl.textContent = snapshot ? snapshot.label : marksFailed ? "Не удалось получить отметки. Повторяем проверку…" : "Проверяем отметки…";
      } else if (statusEl && waiting) {
        statusEl.textContent = sendingIds.has(waiting.id)
          ? (waiting.type === "break_end" ? "Возвращение к работе — сохраняем отметку…" : "Сохраняем отметку…")
          : "Ожидаем подтверждения сервера";
      } else if (statusEl) statusEl.innerHTML = `<span class="st-si k-${cls}"><i class="ph-bold ${icon}"></i></span><span class="st-st-txt">${escHtml(text)}</span>`;
      if (timerEl) timerEl.textContent = timerText(st);

      /* кнопки */
      const btn = (opts) => {
        const isPend = !!pending && opts.act === pending.act;
        const dis = checkingStart || opts.disabled || !actionAllowed(opts.act, st) || (pending && !isPend);
        const label = isPend ? `${pendingLabel(pending)} · ${pendLeft(pending)} с` : opts.label;
        const icon = isPend ? "ph-hourglass" : opts.icon;
        return `<button class="st-btn${opts.run ? " is-run" : ""}${opts.used && !isPend ? " is-used" : ""}${isPend ? " is-pending" : ""}" data-act="${opts.act}" ${dis ? "disabled" : ""}${isPend ? ' title="Повторный клик — применить сразу"' : ""}>
        <i class="ph-bold ${icon}" aria-hidden="true"></i><span>${escHtml(label)}</span>${(opts.used && !isPend) ? '<i class="ph-bold ph-x st-x" aria-hidden="true"></i>' : ""}${isPend ? '<i class="st-pend-bar"></i>' : ""}</button>`;
      };
      const startedUsed = !!st.started;
      const stopApplied = !!st.stopped;
      const inPause = !!st.active;
      const buttons = [];
      buttons.push(btn({
        act: "start", icon: "ph-play", label: startedUsed ? "Начало смены" : "Начало смены",
        disabled: !isWorkDay || !canAct || startedUsed, used: startedUsed,
      }));
      for (const s of ST_SLOTS) {
        const isActive = st.active && st.active.slot === s.slot && st.active.type === "break_start";
        const used = st.used.has(s.slot);
        buttons.push(btn({
          act: "slot-" + s.slot, icon: isActive ? "ph-stop-circle" : s.icon,
          label: isActive ? `${s.short} · ${stSlotClock(st, s.slot)} — Завершить` : s.label,
          run: isActive,
          disabled: !canAct || (!isActive && (used || inPause)),
          used: used && !isActive,
        }));
      }
      const absActive = st.active && st.active.type === "absence_start";
      // отсутствие многоразовое: после завершения кнопка снова доступна
      buttons.push(btn({
        act: "absence", icon: absActive ? "ph-stop-circle" : "ph-walking",
        label: absActive ? `Отсутствие · ${stSlotClock(st, "absence")} — Завершить` : "Временное отсутствие",
        run: absActive,
        disabled: !canAct || (!absActive && inPause),
      }));
      if (lwNowActive) {
        const lwPend = !!pending && pending.act === "leave-end";
        const lwDis = !statusActionsAllowed() || (pending && !lwPend);
        buttons.push(`<button class="st-btn st-btn-leave${lwPend ? " is-pending" : ""}" data-act="leave-end" ${lwDis ? "disabled" : ""}${lwPend ? ' title="Повторный клик — применить сразу"' : ""}><i class="ph-bold ${lwPend ? "ph-hourglass" : "ph-door-open"}" aria-hidden="true"></i><span>${escHtml(lwPend ? `${pendingLabel(pending)} · ${pendLeft(pending)} с` : "Завершить увольнительную")}</span>${lwPend ? '<i class="st-pend-bar"></i>' : ""}</button>`);
      }
      buttons.push(btn({
        act: "stop", icon: "ph-sign-out", label: "Завершить смену",
        disabled: until > Date.now() || !canAct || !working || inPause, used: stopApplied,
      }));
      const undo = stopApplied && statusActionsAllowed() && undoInfo();
      if (undo) buttons.push(btn({act:"undo-stop", icon:"ph-arrow-counter-clockwise", label:undo.label}));
      if (pending) {
        buttons.push(`<button class="st-btn st-pend-cancel" data-act="cancel-pending"><i class="ph-bold ph-x" aria-hidden="true"></i><span>Отмена</span></button>`);
      }
      if (absenceOpen) {
        buttons.push(`<div class="st-absence">
          <label><span>Причина отсутствия</span>
            <select id="st-reason" required><option value="" disabled${absenceReason ? "" : " selected"}>Выберите причину</option>${ST_ABSENCE.map((r) => `<option${r === absenceReason ? " selected" : ""}>${escHtml(r)}</option>`).join("")}</select></label>
          <label class="st-custom" id="st-custom-wrap"><span>${stReasonLabel(absenceReason)}</span>
            <input id="st-custom" type="text" maxlength="120" placeholder="${stReasonHint(absenceReason)}" value="${escHtml(customReason)}"></label>
          <div class="st-absence-a">
            <button class="btn btn-primary" data-act="absence-ok"><i class="ph-bold ph-check"></i> Отметить</button>
            <button class="btn btn-ghost" data-act="absence-cancel">Отмена</button>
          </div>
        </div>`);
      }
      box.innerHTML = buttons.join("");
      if (noteEl) noteEl.innerHTML = noteHtml(st.sec);

      /* опоздания и затянувшиеся перерывы проверяет облачная функция cron — без участия браузера */
    };

    /* действия: execute() — прежняя логика без изменений (её же зовёт отсчёт).
       extra передаётся из окна отсчёта: для отсутствия — выбранная причина
       (форма к моменту срабатывания уже перерисована, DOM читать нельзя). */
    const execute = async (act, extra) => {
      if (!actionAllowed(act, stCalc(events, Date.now(), winsNow()))) return;
      if (act === "start") {
        if (checkingStart) return;
        const requestedDay = today;
        checkingStart = true;
        startMessage.textContent = "Проверяем график и текущие отметки…";
        render();
        let stage = "schedule";
        const dayChanged = () => requestedDay !== today || requestedDay !== window.OTP_SHIFT_REMINDERS.moscowDay(Date.now());
        try {
          if (!await window.OTP_LIVE_SCHEDULE?.refresh(true, true)) {
            throw new Error("schedule");
          }
          if (dayChanged()) {
            startMessage.textContent = "Наступил новый день. Обновите страницу.";
            return;
          }
          if (!isWorkDay) {
            startMessage.textContent = "График обновился. На сегодня нет доступной смены.";
            return;
          }
          stage = "events";
          const latest = await stEvents(requestedDay, true, AbortSignal.timeout(15000));
          if (dayChanged()) {
            startMessage.textContent = "Наступил новый день. Обновите страницу.";
            return;
          }
          ++syncGeneration;
          events = latest;
          const state = stCalc(events, Date.now(), winsNow());
          if (state.started || state.stopped) {
            startMessage.textContent = "Начало смены уже отмечено. Повторная отметка не нужна.";
            return;
          }
          startMessage.textContent = "";
        } catch (_) {
          window.OTP_START_ISSUE?.(stage);
          startMessage.textContent = stage === "schedule"
            ? "Не удалось проверить график. Смена не начата. Нажмите «Начало смены» ещё раз."
            : "Не удалось проверить отметки. Начало смены не отправлено. Проверьте соединение и повторите.";
          return;
        } finally {
          checkingStart = false;
          render();
        }
      }
      const st = stCalc(events, Date.now(), winsNow());
      const at = new Date().toISOString();
      const base = { id: "t" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), empSlug: ME_SLUG, empName: emp.fullName, day: today };
      const push = (ev) => {
        events = events.concat([ev]);
        const sending = stAdd(ev);
        render();
        sending.then((result) => {
          render();
          if (result?.rejected) {
            events = events.filter(item => item.id !== ev.id);
            if (result.alreadyStarted) {
              checkingStart = true;
              startMessage.textContent = "Начало уже отмечено. Уточняем время…";
              stSync().finally(() => {
                checkingStart = false;
                startMessage.textContent = remindersReady ? "Начало смены уже отмечено." : "Не удалось обновить статус. Проверьте соединение.";
                render();
              });
            }
            render();
          }
        });
      };

      if (act === "start") {
        if (st.started) return;
        push({ ...base, type: "shift_start", slot: null, at });
        stNotify("shift_start");
        return;
      }
      if (act.startsWith("slot-")) {
        const slot = act.slice(5);
        const s = ST_SLOTS.find((x) => x.slot === slot);
        if (!s) return;
        /* защита от случайного двойного нажатия и от расхождения устройств:
           одно и то же действие в течение трёх секунд не повторяется */
        const nowMsClick = Date.now();
        if (window.__stLastAct && window.__stLastAct.act === act && nowMsClick - window.__stLastAct.at < 3000) return;
        window.__stLastAct = { act, at: nowMsClick };
        const active = st.active && st.active.slot === slot && st.active.type === "break_start";
        if (active) {
          // P2.1: молчаливый игнор «закрытие < 10 с после открытия» убран —
          // вместо него видимый отсчёт с «Отмена» (см. pending/click).
          push({ ...base, type: "break_end", slot, at });
          stNotify("return");
        } else {
          if (!st.running || st.active || st.used.has(slot)) return;
          push({ ...base, type: "break_start", slot, at });
          stNotify(s.kind);
        }
        return;
      }
      if (act === "absence") {
        const active = st.active && st.active.type === "absence_start";
        if (active) {
          push({ ...base, type: "absence_end", slot: "absence", at, reason: (st.active && st.active.reason) || "" });
          stNotify("return");
        } else {
          absenceOpen = true; render();
        }
        return;
      }
      if (act === "absence-cancel") { absenceReason = customReason = ""; absenceOpen = false; render(); return; }
      if (act === "leave-end") {
        const lw = winsNow().find((w) => Date.now() >= w.from && Date.now() < w.to);
        if (!lw) return;
        const d = new Date();
        const hhmm = stHm(d.getTime());
        const cl = ST_CLOUD();
        if (cl && cl.url && lw.id) {
          // v4: anon-PATCH закрыт — идём через прокси `api` со своим токеном.
          // Фильтр empSlug=eq.<свой slug> обязателен: прокси разрешает PATCH
          // только с такой привязкой к собственной заявке.
          stApi(`otp_requests?id=eq.${lw.id}&empSlug=eq.${ME_SLUG}`, {
            method: "PATCH",
            body: { to: hhmm },
          }).catch(() => {});
        }
        const all = loadReqs();
        const i = all.findIndex((r) => r.id === lw.id);
        if (i >= 0) { all[i].to = hhmm; saveReqs(all); }
        leaveWins = stLeaveWins(all.filter((r) => r.date === today)).get(`${ME_SLUG}|${today}`) || [];
        stNotify("leave_end", { to: hhmm });
        render();
        return;
      }
      if (act === "absence-ok") {
        const reason = extra?.reason;
        if (!reason || st.active) { render(); return; }
        absenceReason = "";
        customReason = "";
        absenceOpen = false;
        push({ ...base, type: "absence_start", slot: "absence", at, reason });
        stNotify("absence", { reason });
        return;
      }
    };

    /* P2.1: кроме завершения и возобновления смены, действие уходит в 10-секундный отсчёт
       с «Отмена». Повторный клик по той же кнопке — применить сразу, не ждать.
       Анти-двойной-клик 3 с остаётся внутри execute(). */
    box.addEventListener("click", (e) => {
      const b = e.target.closest("[data-act]");
      if (!b || b.disabled) return;
      const act = b.dataset.act;
      if (guarding || checkingStart) return;
      if (act === "stop" || act === "undo-stop") {
        guardShift(act);
        return;
      }
      if (act === "cancel-pending") {
        // отмена отметки отсутствия — возвращаем форму с выбранной причиной
        if (pending && pending.act === "absence-ok") absenceOpen = true;
        pending = null;
        render();
        return;
      }
      if (pending) {
        // второй клик по той же кнопке = подтверждаю немедленно
        if (act === pending.act) {
          const p = pending;
          pending = null;
          render();
          execute(p.act, p.extra);
        }
        return;                                   // остальные кнопки disabled
      }
      const st = stCalc(events, Date.now(), winsNow());
      if (!actionAllowed(act, st)) return;
      /* причина отсутствия снимается ДО отсчёта: кнопка «Отметить» исчезнет
         при перерисовке, а через 10 секунд форму уже не прочитать */
      let extra = null;
      if (act === "absence-ok") {
        const sel = document.getElementById("st-reason");
        const custom = document.getElementById("st-custom");
        if (!sel || !custom || !ST_ABSENCE.includes(sel.value)) {
          sel?.reportValidity();
          return;
        }
        const baseReason = sel.value;
        const note = custom.value.trim();
        if (baseReason === ST_TICKET && !ST_TICKET_NUMBER.test(note)) {
          custom.setCustomValidity("Введите номер заявки, например HELP-123456.");
          custom.reportValidity();
          return;
        }
        extra = { reason: baseReason === "Иное" && note ? note : (note ? `${baseReason} — ${note}` : baseReason) };
        absenceOpen = false;
      }
      startMessage.textContent = "";
      if (isConfirmable(act, st)) {
        pending = { act, dir: pendDir(act, st), until: Date.now() + ST_CONFIRM_MS, extra };
        render();
        return;
      }
      execute(act, extra);
    });

    box.addEventListener("change", (e) => {
      if (e.target.id === "st-reason") {
        absenceReason = e.target.value;
        box.querySelector("#st-custom-wrap span").textContent = stReasonLabel(absenceReason);
        const field = box.querySelector("#st-custom");
        field.value = customReason = "";
        field.placeholder = stReasonHint(absenceReason);
        field.setCustomValidity("");
      }
      if (e.target.id === "st-custom") customReason = e.target.value;
    });
    box.addEventListener("input", (e) => {
      if (e.target.id !== "st-custom") return;
      customReason = e.target.value;
      e.target.setCustomValidity("");
    });

    render();
    events = events || [];
    renderStOutbox();
    if (emp.canManage) initStartSync();   // главный специалист: синхронизация графика
    loadLeaveWins().then((w) => { leaveWins = w; render(); }).catch(() => {});
    window.OTP_SHIFT_REMINDERS?.mount({ host: document.getElementById("st-notifications"), slug: ME_SLUG, pollUrl: "../poll/",
      getPoll: window.OTP_AUTH.scheduleMessages ? null : () => window.OTP_AUTH.pollMy(String(emp.id)),
      read: () => ({ day: today, work: isWorkDay, shift: shiftInfo && shiftInfo.sh,
        ready: remindersReady, state: stCalc(events, Date.now(), winsNow()),
        onLeave: winsNow().some((w) => Date.now() >= w.from && Date.now() < w.to) }) });
    /* Синхронизация между устройствами: состояние и кнопки подтягиваются из облака,
       поэтому нажатие на телефоне и на компьютере не расходится. */
    let syncGeneration = 0, inFlight = null;
    const stSync = () => {
      const currentDay = window.OTP_SHIFT_REMINDERS?.moscowDay(Date.now()) || stIsoDate(new Date());
      if (today !== currentDay) {
        today = currentDay;
        now = new Date(`${today}T12:00:00`);
        events = []; snapshot = null; checkedAt = 0; remindersReady = marksLoaded = marksFailed = false; pending = null; leaveWins = [];
        shiftInfo = stShift(now); dayKind = stDayKind(now, shiftInfo); isWorkDay = dayKind.kind === "work";
        renderShift(); render();
        loadLeaveWins().then((w) => { leaveWins = w; render(); }).catch(() => {});
        window.OTP_LIVE_SCHEDULE?.refresh(true);
      }
      if (inFlight?.day === today) return inFlight.promise;
      const generation = ++syncGeneration;
      const before = events;
      const started = performance.now();
      const request = {day: today};
      inFlight = request;
      const trace = window.otpConnection;
      trace?.note("Проверяем отметки · очередь " + stLocal().filter(e => e.empSlug === ME_SLUG).length);
      const hint = setTimeout(() => {
        if (generation === syncGeneration) { slowRead = true; render(); }
      }, 5000);
      request.promise = stEvents(today, true, AbortSignal.timeout(15000), confirmed => {
        if (generation !== syncGeneration || events !== before) return;
        checkedAt = Date.now();
        remember(confirmed);
      }).then(rows => {
        if (generation !== syncGeneration || events !== before) return;
        events = rows;
        showEndNotice(rows);
        remindersReady = marksLoaded = true;
        marksFailed = false;
        trace?.note("Отметки получены · всего " + Math.round(performance.now() - started) + " мс");
      }).catch(error => {
        if (generation !== syncGeneration) return;
        remindersReady = false;
        const firstFailure = !marksFailed;
        marksFailed = true;
        const reason = error.name === "TimeoutError" || error.name === "AbortError" ? "истекло время ожидания" :
          error.name === "SyntaxError" ? "неполный или повреждённый ответ" :
          /^HTTP \d{3}$/.test(error.message) ? error.message :
          error.name === "TypeError" ? "сетевая ошибка или прерывание передачи" : "ошибка данных";
        trace?.note("Отметки · " + reason + " · " + Math.round(performance.now() - started) + " мс");
        window.OTP_START_ISSUE?.("events");
        if (!marksLoaded || firstFailure) setTimeout(() => {
          if (marksFailed && generation === syncGeneration) stSync();
        }, 2000);
      }).finally(() => {
        clearTimeout(hint);
        if (inFlight !== request) return;
        inFlight = null;
        slowRead = false;
        render();
        renderStOutbox();
      });
      return request.promise;
    };
    stSync();
    window.addEventListener("otp:delivery", render);
    const retryPending = () => {
      if (stLocal().some(e => e.empSlug === ME_SLUG)) { renderStOutbox(); stFlush(); }
    };
    for (const name of ["online","pageshow","focus"]) window.addEventListener(name, retryPending);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) retryPending(); });
    setInterval(retryPending, 10000);
    window.addEventListener("online", stSync);
    setInterval(stSync, 15000 + Math.floor(Math.random() * 1500));
    document.addEventListener("visibilitychange", stSync);
    window.addEventListener("focus", stSync);
    /* P3: Realtime — если событие появилось с другого устройства (или админ
       поправил журнал), статус обновится сразу, а не через 15 с. Опрос выше
       остаётся страховкой: при выключенном Realtime всё работает как раньше. */
    if (window.otp && otp.realtime) {
      let rtT = 0;
      otp.realtime("otp_time_events", () => {
        clearTimeout(rtT);
        rtT = setTimeout(stSync, 400);   // пачка изменений — одно обновление
      }, ST_CLOUD());
    }
    /* мини-график за 7 дней */
    const weekEl = document.getElementById("st-week");
    if (weekEl) {
      const days = [];
      for (let i = 6; i >= 0; i--) days.push(new Date(now.getFullYear(), now.getMonth(), now.getDate() - i));
      const from = stIsoDate(days[0]);
      stApi(`otp_time_events?select=*&day=gte.${from}&day=lte.${today}&empSlug=eq.${ME_SLUG}`)
        .then((rows) => {
          const all = Array.isArray(rows) ? rows : [];
          const wnames = ["пн", "вт", "ср", "чт", "пт", "сб", "вс"];
          weekEl.innerHTML = `<div class="st-week-t">Последние 7 дней</div><div class="st-week-list">` +
            days.map((d) => {
              const day = stIsoDate(d);
              const mine = all.filter((e) => e.day === day);
              const w = stLeaveWins(loadReqs().filter((r) => r.date === day)).get(`${ME_SLUG}|${day}`) || [];
              const sec = stCalc(mine, Date.now(), w).sec;
              const pct = Math.min(100, Math.round((sec / ST_NORM_SEC) * 100));
              const isToday = day === today;
              return `<div class="st-week-d${isToday ? " is-today" : ""}" title="${sec ? stHms(sec) : "нет данных"}">
                <div class="st-week-bar"><i style="height:${pct}%"></i></div>
                <span>${wnames[(d.getDay() + 6) % 7]} ${d.getDate()}</span>
                <b>${sec ? stHms(sec).slice(0, 5) : "—"}</b>
              </div>`;
            }).join("") + `</div>`;
        }).catch(() => {});
    }
    timer = setInterval(tickLive, 1000);
    window.addEventListener("beforeunload", () => clearInterval(timer));

    /* Отчёт по всему отделу (журнал всех сотрудников) — только администратору.
       Главный специалист (Павел) видит свои заявки и формы регистрации,
       без доступа ко всему журналу. */
    const reportSec = document.getElementById("st-report-sec");
    const hideReport = () => { if (reportSec) reportSec.hidden = true; };
    if (window.OTP_AUTH && window.OTP_AUTH.isAdmin) {
      window.OTP_AUTH.isAdmin().then((adm) => { if (adm) initStartReport(); else hideReport(); }).catch(hideReport);
    } else hideReport();
    if (emp.canManage) initStartRegister();
    /* v25: подтверждение опубликованного графика («ознакомлен») */
    initScheduleAckCard();
    /* v28: укороченный день — норма уменьшается на час */
    initShortDay();
    /* блок «Сейчас на смене»: руководителю, главному специалисту и Андрею Болгову */
    const wantNow = emp.canManage || emp.id === "bolgov";
    const withNow = (yes) => { if (yes) initNowBoard(); };
    if (wantNow) withNow(true);
    else if (window.OTP_AUTH && window.OTP_AUTH.isAdmin) window.OTP_AUTH.isAdmin().then(withNow);
  }

  /* Блок «Сейчас на смене» на личной странице: кто работает, кто на паузе,
     кто в отпуске, на отгуле или в увольнительной. */

  /* Раздел «Опрос»: пожелания по графику живут отдельной страницей.
     Пункт меню видим только когда опрос действительно открыт. */
  function hidePollNav(hide) {
    document.querySelectorAll('a.sec-chip[href$="poll/"]').forEach((a) => {
      if (hide) { a.style.display = "none"; }
      else { a.style.display = ""; }
    });
  }

  function initPollPage() {
    const rootEl = document.getElementById("root");
    const A = window.OTP_AUTH;
    if (!rootEl) return;
    // каркас раздела уже нарисован в sectionPoll — ищем его контейнер
    let host = document.getElementById("poll-here");
    if (!host) {
      const box = document.createElement("section");
      box.className = "p-sec";
      box.innerHTML = '<div class="p-sec-head"><h2><i class="ph-bold ph-clipboard-text"></i> Опрос по графику</h2>'
        + '<span class="p-sec-hint">пожелания на следующий месяц</span></div><div id="poll-here"></div>';
      rootEl.appendChild(box);
      host = document.getElementById("poll-here");
    }
    if (!host) return;
    if (!A || !A.pollMy) { host.innerHTML = '<p class="muted">Нет связи с сервером опроса.</p>'; return; }
    A.pollMy(String(emp.id)).then((res) => {
      if (res && res.ok === false && res.error === "unauthorized") {
        hidePollNav(true);
        host.innerHTML = '<div class="p-card"><p>Сессия истекла — нужно войти заново.</p>'
          + '<button class="btn btn-primary" id="poll-relogin" type="button">Войти заново</button></div>';
        const relog = document.getElementById("poll-relogin");
        if (relog) relog.addEventListener("click", () => {
          try {
            if (A.logout) A.logout(String(emp.id));
            if (A.logout) A.logout("admin");
          } catch (e) {}
          location.reload();
        });
        return;
      }
      if (!res || !res.ok) {
        hidePollNav(true);
        host.innerHTML = '<div class="p-card"><p>Не удалось узнать состояние опроса: нет связи. '
          + 'Проверьте интернет и обновите страницу (Ctrl+F5).</p></div>';
        return;
      }
      if (!res.poll) {
        hidePollNav(true);
        host.innerHTML = '<div class="p-card"><p>Сейчас опроса нет. Когда руководитель его откроет, '
          + 'здесь появится форма пожеланий, а в меню — пункт «Опрос».</p></div>';
        return;
      }
      hidePollNav(false);
      initPollCard(host);
    }).catch(() => {
      host.innerHTML = '<p class="muted">Не удалось узнать состояние опроса.</p>';
    });
  }

  /* «Пожелания по графику» — карточка на «Стартовой», если руководитель
     открыл опрос на следующий месяц (v21). Вопросы те же, что в WebAsk. */
  function initPollCard(hostEl, revision) {
    const A = window.OTP_AUTH;
    if (!revision && !A?.pollMy) return;
    const host = hostEl || document.getElementById("st-actions");
    if (!host) return;
    const sec = revision ? host : host.closest(".st-card") || host.parentNode;
    return (revision ? Promise.resolve(revision) : A.pollMy(String(emp.id))).then((res) => {
      if (!res || !res.ok || !res.poll) return;
      const poll = res.poll;
      const saved = res.answers || {};
      const [y, m] = String(poll.month).split("-").map(Number);
      const monthName = new Date(y, m - 1, 1).toLocaleDateString("ru-RU", { month: "long", year: "numeric" });
      const due = poll.due_at
        ? new Date(poll.due_at).toLocaleString("ru-RU", { timeZone: "Europe/Moscow", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })
        : "без срока";
      const FIXED = ["01-01", "01-02", "01-07", "02-23", "03-08", "05-01", "05-09", "06-12", "11-04", "12-31"];
      const lastDay = new Date(y, m, 0).getDate();
      const mm = String(m).padStart(2, "0");
      const dow = (d) => new Date(y, m - 1, d).getDay();
      const isHoliday = (d) => (poll.month === "2027-01" && d <= 10) || FIXED.includes(mm + "-" + String(d).padStart(2, "0"));
      const isFree = (d) => dow(d) === 0 || dow(d) === 6 || isHoliday(d);
      const chk = (arr, v) => (arr || []).map(String).includes(String(v)) ? "checked" : "";

      const freeDays = [];
      for (let d = 1; d <= lastDay; d++) if (isFree(d)) freeDays.push(d);
      const northPoll = poll.month >= "2027-01" && calendar.northRank(ME_FIO) >= 0;
      const officeDays = Array.from({ length: lastDay }, (_, index) => index + 1).filter((d) => !isFree(d));

      const weeks = [];
      for (let d = 1; d <= lastDay; d++) {
        if (dow(d) === 1) {
          const fri = Math.min(d + 4, lastDay);
          weeks.push({ from: d, label: `${String(d).padStart(2, "0")}.${mm}–${String(fri).padStart(2, "0")}.${mm}` });
        }
      }

      /* календарь: клик по выходному/празднику = выбор. Пн–Вс, как в графике. */
      /* время смены у каждого дня своё: по умолчанию — из выпадающего списка */
      const defTime = saved.weekend_time === "08:00" ? "08:00" : "05:00";
      const wtimes = {};
      (saved.weekend_times && typeof saved.weekend_times === "object" ? Object.keys(saved.weekend_times) : [])
        .forEach((k) => { wtimes[String(k)] = String(saved.weekend_times[k]); });
      (saved.weekend_dates || []).forEach((d) => { if (!wtimes[String(d)]) wtimes[String(d)] = defTime; });

      const calHtml = (kind) => {
        const selArr = kind === "weekend" ? saved.weekend_dates : saved.off_dates;
        const cells = [];
        const shift = (new Date(y, m - 1, 1).getDay() + 6) % 7;
        for (let i = 0; i < shift; i++) cells.push('<span class="poll-day is-blank"></span>');
        for (let d = 1; d <= lastDay; d++) {
          const on = (selArr || []).map(String).includes(String(d));
          const hold = isHoliday(d) ? " is-holiday" : "";
          if (!isFree(d)) {
            cells.push(`<span class="poll-day is-work">${d}</span>`);
            continue;
          }
          if (kind === "weekend") {
            // обычный выходной — 05:00 и 08:00; 31 декабря — три смены (05, 08, 10)
            const times = calendar.weekendSlots(poll.month, d).map(([time]) => time);
            if (!times.length) {
              cells.push(`<span class="poll-day is-work${hold}" title="Смен нет">${d}</span>`);
              continue;
            }
            const cur = on && times.includes(wtimes[String(d)]) ? wtimes[String(d)] : "";
            const halves = times.map((t) => {
              const cls = t === "05:00" ? "h05" : (t === "08:00" ? "h08" : "h10");
              return `<button type="button" class="poll-half ${cls}${cur === t ? " is-sel" : ""}"
                      data-cal="weekend" data-day="${d}" data-time="${t}">${t}</button>`;
            }).join("");
            cells.push(`<span class="poll-day2${hold}">
              <span class="poll-dn">${d}</span>${halves}
            </span>`);
            continue;
          }
          const cls = ["poll-day", "is-weekend" + hold];
          if (on) cls.push("is-on");
          cells.push(`<button type="button" class="${cls.join(" ")}" data-cal="${kind}" data-day="${d}">${d}</button>`);
        }
        return `<div class="poll-cal">
          <div class="poll-cal-week">${["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"].map((x) => `<span>${x}</span>`).join("")}</div>
          <div class="poll-cal-grid">${cells.join("")}</div>
          <div class="poll-cal-legend">
            <span><i class="poll-dot dot-free"></i> выходной</span>
            <span><i class="poll-dot dot-holiday"></i> праздник</span>
            <span><i class="poll-dot dot-on"></i> выбрано</span>
          </div>
        </div>`;
      };

      const hidden = (kind, arr) => `<div class="poll-hidden">${freeDays
        .filter((d) => kind !== "weekend" || calendar.weekendSlots(poll.month, d).length)
        .map((d) => `<input type="checkbox" data-pd="${kind}" value="${d}" ${chk(arr, d)}>`).join("")}</div>`;

      const box = document.createElement("div");
      box.className = "poll-ui";
      box.innerHTML = `
        <div class="poll-head">
          <div class="poll-head-l">
            <div class="poll-head-ico"><i class="ph-bold ph-calendar-check"></i></div>
            <div>
              <h3>Пожелания по графику</h3>
              <p>${escHtml(monthName)} · заполняется один раз, можно поправить до срока</p>
            </div>
          </div>
          <span class="poll-due"><i class="ph-bold ph-clock"></i> сдать до ${escHtml(due)}</span>
        </div>

        ${m === 12 || poll.month === "2027-01" ? `<section class="poll-note">
          <div class="poll-note-head"><i class="ph-bold ph-info"></i> ${m === 12 ? "31 декабря — три смены" : "7 января — две смены"}</div>
          <ul class="poll-note-list">${(m === 12 ? calendar.eveShifts : calendar.januaryShifts).map(([code, time, breaks]) =>
            `<li><b>${code}</b> ${time} · перерывы ${breaks} · без обеда</li>`).join("")}</ul>
          ${m === 1 ? "<p>1 и 2 января смен нет. Выходные смены идут с 3 по 10 января, затем по субботам и воскресеньям.</p>" : ""}
        </section>` : ""}

        <section class="poll-sec">
          <header class="poll-sec-head"><b>1. Желаемые выходные смены</b>
            <span>Оплата 4 000 ₽ за смену. Обычный день делится на 05:00 (голубая) и 08:00
            (тёмно-зелёная). Особые смены выделены в календаре.
            Повторное нажатие снимает выбор.</span></header>
          ${calHtml("weekend")}${hidden("weekend", saved.weekend_dates)}
          <div class="poll-row">
            <label class="poll-check"><input type="checkbox" id="poll-none" ${saved.weekend_none ? "checked" : ""}> Прошу без выходных смен</label>
          </div>
          <div class="poll-row">
            <label>Сколько выходных смен вы хотите в этом месяце?
              <input id="poll-weekend-target" type="number" min="1" step="1" placeholder="Не указано"
                value="${Number.isInteger(saved.weekend_target) ? saved.weekend_target : ""}">
            </label>
            <label>Личный максимум
              <input id="poll-weekend-max" type="number" min="0" step="1" placeholder="Без ограничения"
                value="${Number.isInteger(saved.weekend_max) ? saved.weekend_max : ""}">
            </label>
          </div>
          <fieldset style="border:0;padding:0;margin:12px 0">
            <legend>Если на смену претендует несколько человек</legend>
            <div class="poll-row">
              ${[["more","Больше смен!"],["less","Меньше смен!"],["neutral","Без разницы"]].map(([value,label]) =>
                `<label class="poll-check"><input type="radio" name="poll-weekend-preference" value="${value}"
                  ${(saved.weekend_preference || "neutral") === value ? "checked" : ""}> ${label}</label>`).join("")}
            </div>
          </fieldset>
          <div><p>При равной нагрузке учтём ваш выбор. Оба числовых поля необязательны.
            Отметьте все подходящие даты. Желаемое число — ориентир.
            Автосборка не превысит ваш максимум. Если не можете взять ни одной смены, укажите максимум 0.</p>
          </div>
        </section>

        <section class="poll-sec">
          <header class="poll-sec-head"><b>2. Обязательные выходные дни</b>
            <span>Даты, когда не можете работать (учтите отпуск).</span></header>
          ${calHtml("off")}${hidden("off", saved.off_dates)}
        </section>

        <section class="poll-sec">
          <header class="poll-sec-head"><b>3. 3-я смена (10:00–19:00)</b>
            <span>Недели, когда готовы выходить в 3-ю смену.</span></header>
          <div class="poll-chips">${weeks.map((w) => `<label class="poll-chip">
            <input type="checkbox" data-pd="third" value="${w.from}" ${chk(saved.third_weeks, w.from)}>
            <span>${escHtml(w.label)}</span></label>`).join("")}</div>
          <label class="poll-check"><input type="checkbox" id="poll-third-none" ${saved.third_none ? "checked" : ""}> Без 3-й смены</label>
        </section>

        <section class="poll-sec">
          <header class="poll-sec-head"><b>4. Дежурный по МКК «Тания»</b>
            <span>Готовы быть дежурным в этом месяце?</span></header>
          <div class="poll-seg">
            <label><input type="radio" name="poll-tania" value="1" ${saved.tania === true ? "checked" : ""}><span>Готов</span></label>
            <label><input type="radio" name="poll-tania" value="0" ${saved.tania === false ? "checked" : ""}><span>Не готов</span></label>
          </div>
        </section>

        ${northPoll ? `<section class="poll-sec">
          <header class="poll-sec-head"><b>5. Пожелания по дистанционной работе</b>
            <span>Выберите будние даты, когда предпочитаете работать дистанционно. При составлении графика учитывается присутствие трёх сотрудников в ЦО Северодвинск.</span></header>
          <div class="poll-chips">${officeDays.map((d) => `<label class="poll-chip">
            <input type="checkbox" data-pd="remote" value="${d}" ${chk(saved.remote_dates, d)}>
            <span>${d}.${mm}</span></label>`).join("")}</div>
        </section>` : ""}

        <section class="poll-sec">
          <header class="poll-sec-head"><b>${northPoll ? "6" : "5"}. Дополнительно</b>
            <span>Пожелания, ограничения, пояснения.</span></header>
          <textarea id="poll-comment" rows="3" placeholder="Например: 12–14 декабря не могу — семейные дела">${escHtml(saved.comment || "")}</textarea>
        </section>

        <div class="poll-foot">
          <button class="btn btn-primary" id="poll-save" type="button"><i class="ph-bold ph-check"></i> Сохранить пожелания</button>
          <span class="staff-hint" id="poll-msg">${Object.keys(saved).length ? "Ответ сохранён — можно поправить до срока." : ""}</span>
        </div>`;
      if (revision) {
        box.querySelector(".poll-head-l p").textContent = monthName + " · правка после закрытия";
        box.querySelector(".poll-due").textContent = "После согласования";
        box.querySelector("#poll-save").textContent = "Отправить правку на согласование";
        box.querySelector("#poll-msg").textContent = "До одобрения остаётся прежний ответ.";
      }
      sec.appendChild(box);

      /* клик по дню календаря = отметить/снять */
      const syncHalf = (wrap, day) => {
        const cur = wtimes[String(day)] || "";
        wrap.querySelectorAll(".poll-half").forEach((b) => {
          b.classList.toggle("is-sel", b.dataset.time === cur);
        });
      };

      box.querySelectorAll(".poll-half").forEach((half) => {
        half.addEventListener("click", () => {
          const day = half.dataset.day;
          const time = half.dataset.time;
          const inp = box.querySelector(`input[data-pd="weekend"][value="${day}"]`);
          if (!inp) return;
          const same = inp.checked && (wtimes[String(day)] || "") === time;
          if (same) {
            inp.checked = false;
            delete wtimes[String(day)];
          } else {
            inp.checked = true;
            wtimes[String(day)] = time;
            const n = box.querySelector("#poll-none");
            if (n) n.checked = false;
          }
          const wrap = half.closest(".poll-day2");
          if (wrap) syncHalf(wrap, day);
        });
      });

      /* второй календарь (обязательные выходные) — обычный клик */
      box.querySelectorAll(".poll-day[data-cal='off']").forEach((cell) => {
        cell.addEventListener("click", () => {
          const day = cell.dataset.day;
          const inp = box.querySelector(`input[data-pd="off"][value="${day}"]`);
          if (!inp) return;
          inp.checked = !inp.checked;
          cell.classList.toggle("is-on", inp.checked);
        });
      });

      box.querySelectorAll("[data-pd]").forEach((el) => el.addEventListener("change", () => {
        if (el.dataset.pd === "weekend" && el.checked) { const n = box.querySelector("#poll-none"); if (n) n.checked = false; }
        if (el.dataset.pd === "third" && el.checked) { const n = box.querySelector("#poll-third-none"); if (n) n.checked = false; }
        const cell = box.querySelector(`.poll-day[data-cal="${el.dataset.pd}"][data-day="${el.value}"]`);
        if (cell) cell.classList.toggle("is-on", el.checked);
      }));

      const save = box.querySelector("#poll-save");
      if (save) save.addEventListener("click", async () => {
        const pick = (kind) => Array.from(box.querySelectorAll(`[data-pd="${kind}"]:checked`)).map((x) => Number(x.value));
        const tania = box.querySelector('input[name="poll-tania"]:checked');
        const none = !!box.querySelector("#poll-none")?.checked;
        const target = box.querySelector("#poll-weekend-target");
        const maximum = box.querySelector("#poll-weekend-max");
        const quantity = input => input.value === "" ? null : Number(input.value);
        const weekend_target = quantity(target), weekend_max = quantity(maximum);
        const weekend_preference = box.querySelector('input[name="poll-weekend-preference"]:checked')?.value || "neutral";
        const invalid = [target, maximum].find(input => !input.validity.valid ||
          (input.value !== "" && !Number.isSafeInteger(quantity(input))));
        let problem = "";
        if (invalid) problem = "Введите целое число в допустимом диапазоне или оставьте поле пустым.";
        else if ((none || weekend_max === 0) && weekend_preference === "more")
          problem = "Выберите «Без разницы» или разрешите выходные смены.";
        else if (none && weekend_target !== null) problem = "Уберите желаемое количество или снимите галочку «Прошу без выходных смен».";
        else if (weekend_target !== null && weekend_max !== null && weekend_target > weekend_max)
          problem = "Желаемое количество превышает личный максимум.";
        else if (weekend_max === 0 && !none && pick("weekend").length)
          problem = "При максимуме 0 снимите выбранные выходные смены.";
        if (problem) {
          box.querySelector("#poll-msg").textContent = problem;
          (invalid || target).focus();
          return;
        }
        save.disabled = true;
        const proposal = {
          weekend_dates: pick("weekend"),
          weekend_time: (pick("weekend").map((d) => wtimes[String(d)]).filter(Boolean)[0]) || "05:00",
          weekend_times: (() => {
            const out = {};
            pick("weekend").forEach((d) => { out[String(d)] = wtimes[String(d)] || "05:00"; });
            return out;
          })(),
          weekend_none: none, weekend_target, weekend_max, weekend_preference,
          off_dates: pick("off"),
          ...(northPoll ? { remote_dates: pick("remote") } : {}),
          third_weeks: pick("third"),
          third_none: !!(box.querySelector("#poll-third-none") || {}).checked,
          tania: tania ? tania.value === "1" : null,
          comment: (box.querySelector("#poll-comment") || {}).value || "",
        };
        if (revision) {
          try { await revision.submit(proposal); } finally { save.disabled = false; }
          return;
        }
        const r = await A.pollSave(String(emp.id), poll.id, proposal);
        save.disabled = false;
        const msg = box.querySelector("#poll-msg");
        if (msg) msg.textContent = r && r.ok ? "Сохранено. Можно поправить до срока." : "Не удалось сохранить — попробуйте ещё раз.";
      });
    }).catch(error => { if (revision) throw error; });
  }
  if (["lvl", "awards"].includes(SECTION)) window.otpPerkPoll = initPollCard;

  /* «Ознакомлен»: показывает опубликованный график и отметку о подтверждении */
  function initScheduleAckCard() {
    const A = window.OTP_AUTH;
    if (!A || !A.ackMy) return;
    const host = document.getElementById("st-actions");
    if (!host) return;
    const sec = host.closest(".st-card") || host.parentNode;
    A.ackMy(String(emp.id)).then((res) => {
      if (!res || !res.ok || !res.month) return;
      const [y, m] = String(res.month).split("-").map(Number);
      const monthName = new Date(y, m - 1, 1).toLocaleDateString("ru-RU", { month: "long", year: "numeric" });
      const when = res.acked_at
        ? new Date(res.acked_at).toLocaleString("ru-RU", { timeZone: "Europe/Moscow", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })
        : "";
      const box = document.createElement("div");
      box.className = "now-block ack-card";
      box.innerHTML = `<div class="now-head">
          <h3><i class="ph-bold ph-check-circle"></i> График на ${escHtml(monthName)} утверждён</h3>
          <span class="now-sum">${res.acked_at ? "вы ознакомлены " + escHtml(when) : "нужно подтверждение"}</span>
        </div>
        <div class="poll-foot">
          ${res.acked_at ? "" : '<button class="btn btn-primary" id="ack-go" type="button"><i class="ph-bold ph-check"></i> Ознакомлен</button>'}
          <a class="btn btn-ghost" href="../graph/index.html?month=${encodeURIComponent(res.month)}">Открыть мой график</a>
          <span class="staff-hint" id="ack-msg">Подтверждение нужно, чтобы руководитель видел, кто график видел.</span>
        </div>
        ${calendar.scheduleLegend()}`;
      sec.appendChild(box);
      const btn = box.querySelector("#ack-go");
      if (btn) btn.addEventListener("click", async () => {
        btn.disabled = true;
        const r = await A.ackDo(String(emp.id), res.month);
        btn.disabled = false;
        const msg = box.querySelector("#ack-msg");
        if (r && r.ok) {
          box.querySelector(".now-sum").textContent = "вы ознакомлены " + new Date().toLocaleString("ru-RU", { timeZone: "Europe/Moscow", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
          btn.remove();
        } else if (msg) {
          msg.textContent = "Не удалось сохранить отметку — попробуйте позже.";
        }
      });
    }).catch(() => {});
  }

  /* Укороченный день: если в админке отмечено, норма дня 6:30 вместо 7:30 */
  function initShortDay() {
    const A = window.OTP_AUTH;
    if (!A || !A.flagsGet) return;
    const today = stIsoDate(new Date());
    const month = today.slice(0, 7);
    const day = Number(today.slice(8));
    A.flagsGet(month).then((res) => {
      const list = (res && res.ok && Array.isArray(res.list)) ? res.list : [];
      const f = list.find((x) => Number(x.day) === day);
      if (!f || f.kind !== "short") return;
      // укороченный день НЕ снижает норму (правило владельца): 07:30 остаётся
      const el = document.getElementById("st-norm-h");
      if (el) el.textContent = "отработано за день · норма " + stNormText() + " (укороченный день) · МСК";
      const note = document.getElementById("st-note");
      if (note) note.textContent = "Сегодня укороченный день по графику — норма 6 ч 30 мин.";
    }).catch(() => {});
  }

  function initNowBoard() {
    const host = document.getElementById("st-actions");
    if (!host) return;
    if (document.getElementById("now-personal")) return;
    const sec = host.closest(".st-card") || host.parentNode;
    const box = document.createElement("div");
    box.id = "now-personal";
    box.className = "now-block";
    sec.appendChild(box);
    const auth = window.OTP_AUTH;
    const operator = auth?.token?.("admin") ? "admin"
      : ["frolov", "bolgov"].includes(String(emp.id)) ? [emp.id, emp.slug].find((key) => key && auth?.token?.(key)) : "";
    const delegate = operator ? window.OTP_STATUS_DELEGATE : null;
    const esc2 = (s) => String(s == null ? "" : s).replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" }[c]));
    const SLOT2 = { tech1: "тех.перерыв 1", tech2: "тех.перерыв 2", lunch: "обед", absence: "отсутствие" };
    const stateOf = (ev, windows) => {
      const now = Date.now();
      const { sec, running, started, stopped, active } = stCalc(ev, now, windows);
      if (stopped) return { kind: "done", label: "смена завершена", icon: "ph-check-circle", since: stopped, sec };
      /* «Без заявки» (работа по ЦО): stCalc не останавливает рабочее время,
         поэтому показываем «работает» и продолжаем считать таймер. */
      if (active && running) return { kind: "work", label: "работает · " + (active.reason || "без заявки"), icon: "ph-briefcase", since: started || active.at, sec, running };
      if (active) return { kind: "pause", label: (SLOT2[active.slot] || "пауза") + (active.reason ? ": " + active.reason : ""), icon: "ph-pause", since: active.at, sec, running };
      const leave = (windows || []).find((w) => now >= w.from && now < w.to);
      if (started && leave) return { kind: "leave", label: `увольнительная ${leave.fromTxt}–${leave.toTxt}`, icon: "ph-door-open", since: leave.from, sec };
      if (started) return { kind: "work", label: "работает", icon: "ph-briefcase", since: started, sec, running };
      return { kind: "idle", label: "не начинал", icon: "ph-moon", since: null, sec: 0 };
    };
    const refresh = () => {
      const day = stIsoDate(new Date());
      const staffP = stApi("now_board_staff").catch(() =>
        window.OTP_AUTH?.staffList ? window.OTP_AUTH.staffList().catch(() => []) : []);
      Promise.all([
        stApi(`otp_time_events?select=*&day=eq.${day}&order=at.asc`),
        stApi(`otp_requests?select=*&status=eq.approved&date=eq.${day}`).catch(() => []),
        staffP,
      ]).then(([evs, reqs, staff]) => {
        const byEmp = new Map();
        for (const e of (evs || [])) {
          for (const k of new Set([e.empSlug, e.empName].filter(Boolean))) {
            if (!byEmp.has(k)) byEmp.set(k, []);
            byEmp.get(k).push(e);
          }
        }
        const year = day.slice(0, 4);
        const vacAll = (D.schedule && D.schedule.vacations && D.schedule.vacations[year]) || {};
        const nowMin = stHm(Date.now()).split(":").reduce((h, m) => h * 60 + Number(m), 0);
        const toMin = (s) => { const m = /^(\d{1,2}):(\d{2})/.exec(String(s || "")); return m ? +m[1] * 60 + +m[2] : null; };
        const absent = (e) => {
          const v = (vacAll[e.fullName] || []).find((x) => day >= x.from && day <= x.to);
          if (v) return { kind: "vacation", label: `в отпуске до ${String(v.to).split("-").reverse().join(".")}`, icon: "ph-airplane", since: null, sec: 0 };
          const rs = (reqs || []).filter((r) => r.empSlug === e.id || r.empSlug === e.slug || r.empName === e.fullName);
          if (rs.some((r) => r.type === "dayoff")) return { kind: "dayoff", label: "выходной · отгул за выходную смену", icon: "ph-calendar-minus", since: null, sec: 0 };
          const lv = rs.find((r) => r.type === "leave" && toMin(r.from) != null && toMin(r.to) != null);
          if (lv && nowMin >= toMin(lv.from) && nowMin < toMin(lv.to)) return { kind: "leave", label: `увольнительная ${lv.from}–${lv.to}`, icon: "ph-door-open", since: null, sec: 0 };
          return null;
        };
        const order = { work: 0, pause: 1, done: 2, leave: 3, dayoff: 4, vacation: 5, idle: 6 };
        const leaveByEmp = stLeaveWins(reqs);
        /* Кто в списке: админский список (если есть) → график отдела → данные сайта.
           Раньше без админ-токена список был пуст, и «Сейчас на смене» показывал нули
           (так было у Болгова и главного специалиста). */
        const src = (Array.isArray(staff) && staff.length)
          ? staff.map((x) => ({ id: x.slug, slug: x.page_hash || x.slug, fullName: x.fio || x.slug }))
          : ((D.schedule && D.schedule.people && D.schedule.people.length)
            ? D.schedule.people.map((p) => ({ id: p.slug, slug: p.slug, fullName: p.fio }))
            : ((D.employees || []).slice()));
        // Руководитель ОТП не участвует в оперативном контроле смен.
        const list = src.filter((e) => e.status !== "left"
          && e.id !== "cb3d9562760a" && e.slug !== "cb3d9562760a"
          && e.fullName !== "Яковлев Евгений Евгеньевич").map((e) => {
          const aliases = [...new Set([e.id, e.slug].filter(Boolean))];
          const identified = aliases.flatMap((id) => byEmp.get(id) || []);
          const events = [...new Set(identified.length ? identified : byEmp.get(e.fullName) || [])];
          const windows = aliases.flatMap((id) => leaveByEmp.get(id + "|" + day) || []);
          const st = stateOf(events, windows);
          if (st.kind === "idle") { const a = absent(e); if (a) return { emp: e, st: a }; }
          return { emp: e, st };
        }).sort((a, b) => order[a.st.kind] - order[b.st.kind] || String(a.emp.fullName).localeCompare(String(b.emp.fullName), "ru"));
        const cnt = (k) => list.filter((x) => x.st.kind === k).length;
        box.innerHTML = `<div class="now-head">
          <h3><i class="ph-bold ph-broadcast"></i> Сейчас на смене</h3>
          <span class="now-sum">
            <span class="now-chip w"><b>${cnt("work")}</b> работают</span>
            <span class="now-chip p"><b>${cnt("pause")}</b> на паузе</span>
            <span class="now-chip d"><b>${cnt("done")}</b> завершили</span>
            <span class="now-chip i"><b>${cnt("idle")}</b> не начинали</span>
            ${(cnt("vacation") + cnt("dayoff") + cnt("leave")) ? `<span class="now-chip v"><b>${cnt("vacation") + cnt("dayoff") + cnt("leave")}</b> отпуск / отгул</span>` : ""}
          </span>
        </div>
        <div class="now-grid">${list.map((x) => `<div class="now-card k-${x.st.kind}">
          <i class="ph-bold ${x.st.icon}"></i>
          <span class="now-body"><b>${esc2(x.emp.fullName)}</b><span>${esc2(x.st.label)}${x.st.since ? " · с " + stHm(x.st.since) : ""}</span></span>
          <span class="now-time"${x.st.running ? ` data-seconds="${x.st.sec}" data-since="${Date.now()}"` : ""}>${x.st.kind === "idle" ? "" : stHms(x.st.sec)}</span>
          ${delegate && (operator === "admin" || x.emp.id !== String(emp.id)) ? delegate.button(x.emp.id, x.emp.fullName) : ""}
        </div>`).join("")}</div>`;
      }).catch(() => { if (!box.innerHTML) box.textContent = "Не удалось загрузить статусы смен. Проверьте подключение и вход."; });
    };
    delegate?.mount(box, (body) => auth.api(operator, "now_board_action", "POST", body), refresh);
    refresh();
    setInterval(refresh, 15000);
    setInterval(() => {
      box.querySelectorAll("[data-seconds]").forEach((el) => {
        el.textContent = stHms(+el.dataset.seconds + Math.floor((Date.now() - +el.dataset.since) / 1000));
      });
    }, 1000);
  }
  function initStartReport() {
    const from = document.getElementById("st-from");
    const to = document.getElementById("st-to");
    const empSel = document.getElementById("st-emp");
    const body = document.getElementById("st-body");
    const sumEl = document.getElementById("st-sum");
    const empty = document.getElementById("st-empty");
    const show = document.getElementById("st-show");
    if (!from || !body) return;
    const ST_EV_NAME = { shift_start: "Начало смены", shift_stop: "Завершение смены", break_start: "Начало перерыва", break_end: "Конец перерыва", absence_start: "Начало отсутствия", absence_end: "Конец отсутствия" };
    const pad2 = (x) => String(x).padStart(2, "0");
    const now = new Date();
    // по умолчанию — сегодня; последний выбранный период запоминаем
    let savedPeriod = null;
    try { savedPeriod = JSON.parse(localStorage.getItem("otp_st_period") || "null"); } catch (e) { savedPeriod = null; }
    from.value = (savedPeriod && savedPeriod.from) || stIsoDate(now);
    to.value = (savedPeriod && savedPeriod.to) || stIsoDate(now);
    const names = new Map();
    for (const e of (window.OTP_EMP && window.OTP_EMP.employeesList ? window.OTP_EMP.employeesList : [])) names.set(e.slug, e.name);
    if (!names.size) names.set(ME_SLUG, emp.fullName);
    empSel.innerHTML = '<option value="">Все сотрудники</option>' + [...names.entries()]
      .sort((a, b) => String(a[1]).localeCompare(String(b[1]), "ru"))
      .map(([slug, name]) => `<option value="${escHtml(slug)}">${escHtml(name)}</option>`).join("");

    // P1.2: отчёт со всеми сотрудниками и правкой событий — только с админ-токеном
    // (прокси `api` отдаёт журналы всем, но PATCH — только админу). Без входа —
    // локальная очередь этого браузера, чтобы страница не была пустой.
    const adminOk = !!(window.OTP_AUTH && window.OTP_AUTH.token("admin"));
    const load = () => {
      const a = from.value || stIsoDate(now), b = to.value || a;
      if (!adminOk) {
        return Promise.resolve({
          ev: stLocal().filter((e) => e.day >= a && e.day <= b),
          lv: loadReqs().filter((r) => r.date >= a && r.date <= b),
          localOnly: true,
        });
      }
      const q = `otp_time_events?select=*&day=gte.${a}&day=lte.${b}&order=day.asc,at.asc`;
      const ev = stApi(q).catch(() => stLocal().filter((e) => e.day >= a && e.day <= b));
      // увольнительные за период — их время вычитается из отработанного
      const lv = stApi(`otp_requests?select=*&type=eq.leave&status=eq.approved&date=gte.${a}&date=lte.${b}`).catch(() => []);
      return Promise.all([ev, lv]).then(([e, l]) => ({ ev: e || [], lv: l || [], localOnly: false }));
    };

    let lastRows = [];                 // для выгрузки CSV
    let evIndex = new Map();           // slug|day -> события (для правки, P1.2)
    let evEditCtx = null;              // открытая строка редактора {day, slug, host}
    const paint = (data) => {
      if (evEditCtx) { try { evEditCtx.host.remove(); } catch (e) {} evEditCtx = null; }
      const localOnly = !!(data && data.localOnly);
      const rows = (data && data.ev) || [];
      const winsBy = stLeaveWins((data && data.lv) || []);
      const pick = empSel.value;
      const list = rows.filter((e) => !pick || e.empSlug === pick);
      const byDay = new Map();
      for (const e of list) {
        const k = e.empSlug + "|" + e.day;
        if (!byDay.has(k)) byDay.set(k, { slug: e.empSlug, name: e.empName || e.empSlug, day: e.day, ev: [] });
        byDay.get(k).ev.push(e);
      }
      const rowsOut = [...byDay.values()].map((d) => {
        const st = stCalc(d.ev, Date.now(), winsBy.get(`${d.slug}|${d.day}`) || []);
        return { ...d, sec: st.sec, started: st.started, stopped: st.stopped, breaks: st.used.size };
      }).sort((x, y) => y.day.localeCompare(x.day) || String(x.name).localeCompare(String(y.name), "ru"));
      for (const d of byDay.values()) evIndex.set(d.slug + "|" + d.day, d.ev);
      const total = rowsOut.reduce((s, r) => s + r.sec, 0);
      const deficit = rowsOut.reduce((s, r) => s + Math.max(0, ST_NORM_SEC - r.sec), 0);
      const editTh = document.getElementById("st-edit-th");
      if (editTh) editTh.hidden = !adminOk;
      if (sumEl) sumEl.innerHTML = `<span class="hj-chip">дней: <b>${rowsOut.length}</b></span>
        <span class="hj-chip plus">отработано: <b>${stHms(total)}</b></span>
        <span class="hj-chip minus">недоработка: <b>${stHms(deficit)}</b></span>`
        + (localOnly ? `<span class="hj-chip warn">только локальная очередь этого браузера — отчёт по всем и правка событий видны после входа в админ-сессию (дашборд)</span>` : "");
      body.innerHTML = rowsOut.slice(0, 200).map((r) => `<tr class="${r.sec < ST_NORM_SEC ? "neg" : "pos"}">
        <td class="mono">${escHtml(r.day)}</td><td>${escHtml(String(r.name))}</td>
        <td class="mono">${r.started ? stHm(r.started) : "—"}</td>
        <td class="mono">${r.stopped ? stHm(r.stopped) : "—"}</td>
        <td class="num">${stHms(r.sec)}</td>
        <td class="num">${r.sec < ST_NORM_SEC ? "−" + stHms(ST_NORM_SEC - r.sec) : "—"}</td>
        <td class="num">${r.breaks}</td>
        <td class="num st-edit-cell">${adminOk ? `<button class="btn btn-ghost st-ev-toggle" type="button" data-evday="${escHtml(r.slug)}|${escHtml(r.day)}" title="Показать события дня и поправить время/удалить лишнее">✎</button>` : ""}</td></tr>`).join("");
      if (empty) empty.hidden = rowsOut.length > 0;
      /* Детализация перерывов: кто, когда, на каком и сколько (руководителю и главному специалисту). */
      let brkHost = document.getElementById("st-breaks");
      if (!brkHost) {
        brkHost = document.createElement("div");
        brkHost.id = "st-breaks";
        brkHost.className = "st-breaks";
        if (body && body.parentNode) body.parentNode.insertBefore(brkHost, body.nextSibling);
      }
      const details = [];
      for (const r of rowsOut) {
        for (const b of stBreakLog(r.ev)) details.push({ day: r.day, name: r.name, ...b });
      }
      details.sort((x, y) => String(y.day).localeCompare(String(x.day)) || x.from - y.from);
      if (details.length) {
        const totalBreak = details.reduce((s, d) => s + d.sec, 0);
        const rowsHtml = details.map((d) => {
          const end = d.to ? stHm(d.to) : "идёт";
          return `<tr><td class="mono">${escHtml(d.day)}</td><td>${escHtml(String(d.name))}</td>` +
            `<td>${escHtml(ST_SLOT_TITLE[d.slot] || d.slot)}</td>` +
            `<td class="mono">${stHm(d.from)}</td><td class="mono">${end}</td>` +
            `<td class="num">${stHms(d.sec)}</td><td>${escHtml(d.reason || "—")}</td></tr>`;
        }).join("");
        brkHost.innerHTML = `<div class="hj-title">Перерывы за период: <b>${details.length}</b> · всего <b>${stHms(totalBreak)}</b></div>
          <div class="hj-table-wrap"><table class="hj-table"><thead><tr>
            <th>Дата</th><th>Сотрудник</th><th>Перерыв</th><th>Начало</th><th>Конец</th><th>Длительность</th><th>Причина / комментарий</th>
          </tr></thead><tbody>${rowsHtml}</tbody></table></div>`;
      } else {
        brkHost.innerHTML = "";
      }
      /* P1.2: страховочная правка журнала. Кнопка ✎ у строки дня раскрывает
         список событий: поменять время (at) или удалить лишнее. Только админ;
         пишет RPC otp_event_fix (админ-токен), после — отчёт пересобирается. */
      const evsHtml = (evs, day) => {
        const rows = evs.slice().sort((a, b) => String(a.at).localeCompare(String(b.at))).map((e) => {
          const ms = (Date.parse(e.at) + 3 * 3600 * 1000) % 86400000;   // время МСК
          return `<div class="st-ev-row" data-evid="${escHtml(e.id)}">
            <span class="st-ev-type">${escHtml(ST_EV_NAME[e.type] || e.type)}${e.slot && e.slot !== "break" ? " · " + escHtml(ST_SLOT_TITLE[e.slot] || e.slot) : ""}</span>
            <span class="st-ev-reason">${escHtml(e.reason || "")}</span>
            <input type="time" class="st-ev-time" step="1" value="${pad2(Math.floor(ms / 3600000))}:${pad2(Math.floor((ms % 3600000) / 60000))}:${pad2(Math.floor((ms % 60000) / 1000))}">
            <button class="btn btn-ghost st-ev-save" type="button">Сохранить</button>
            <button class="btn btn-ghost st-ev-del" type="button" title="Удалить событие из журнала (например, телефон «нажал сам» в кармане)">✕</button>
          </div>`;
        }).join("");
        return rows || '<p class="muted">Событий нет.</p>';
      };
      const evFlash = (row, txt) => {
        let f = row.querySelector(".st-ev-msg");
        if (!f) { f = document.createElement("span"); f.className = "st-ev-msg"; row.appendChild(f); }
        f.textContent = txt;
        clearTimeout(f._t);
        f._t = setTimeout(() => { f.textContent = ""; }, 3000);
      };
      if (adminOk) {
        for (const t of body.querySelectorAll(".st-ev-toggle")) {
          t.addEventListener("click", () => {
            const key = t.getAttribute("data-evday");
            const [slug, day] = key.split("|");
            const evs = evIndex.get(key) || [];
            const old = document.getElementById("st-ev-host");
            if (old) old.remove();
            if (evEditCtx && evEditCtx.key === key) { evEditCtx = null; return; }
            const host = document.createElement("tr");
            host.id = "st-ev-host";
            host.innerHTML = `<td colspan="8"><div class="st-ev">
              <div class="st-ev-title">События за ${escHtml(day)} — время в МСК. «✕» = удалить событие (нужен второй клик по тому же «✕»)</div>
              ${evsHtml(evs, day)}</div></td>`;
            const tr = t.closest("tr");
            if (tr) tr.parentNode.insertBefore(host, tr.nextSibling);
            evEditCtx = { key, host, slug, day };
            const A = window.OTP_AUTH;
            host.querySelectorAll(".st-ev-row").forEach((row) => {
              const id = row.getAttribute("data-evid");
              row.querySelector(".st-ev-save").addEventListener("click", async () => {
                const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(row.querySelector(".st-ev-time").value || ""));
                if (!m) { evFlash(row, "время не распознано"); return; }
                const btn = row.querySelector(".st-ev-save");
                btn.disabled = true;
                // +03:00 — время в поле это МСК; без зоны БД посчитала бы UTC
                // и событие сдвинулось бы на 3 часа (14:05 МСК → 17:05).
                const iso = `${day}T${m[1].padStart(2, "0")}:${m[2].padStart(2, "0")}:${(m[3] || "00").padStart(2, "0")}+03:00`;
                const r = await A.eventFix(slug, id, iso, false).catch(() => null);
                btn.disabled = false;
                if (r && r.ok) { evFlash(row, "✓ сохранено"); show.click(); }
                else evFlash(row, "не удалось — проверь вход");
              });
              row.querySelector(".st-ev-del").addEventListener("click", () => {
                const btn = row.querySelector(".st-ev-del");
                if (btn.dataset.arm) {
                  delete btn.dataset.arm;
                  btn.textContent = "✕";
                  btn.classList.remove("st-ev-danger");
                  A.eventFix(slug, id, null, true).then((r) => {
                    if (r && r.ok) { evFlash(row, "удалено"); show.click(); }
                    else evFlash(row, "не удалось");
                  }).catch(() => evFlash(row, "не удалось"));
                } else {
                  btn.dataset.arm = "1";
                  btn.textContent = "Точно удалить?";
                  btn.classList.add("st-ev-danger");
                  setTimeout(() => {
                    if (btn.isConnected) { delete btn.dataset.arm; btn.textContent = "✕"; btn.classList.remove("st-ev-danger"); }
                  }, 4000);
                }
              });
            });
          });
        }
      }
      lastRows = rowsOut;
    };

    show.addEventListener("click", () => {
      try { localStorage.setItem("otp_st_period", JSON.stringify({ from: from.value, to: to.value })); } catch (e) {}
      load().then(paint);
    });
    const csvBtn = document.getElementById("st-csv");
    if (csvBtn) csvBtn.addEventListener("click", () => {
      const q = (v) => `"${String(v == null ? "" : v).replace(/"/g, '""')}"`;
      const head = ["Дата", "Сотрудник", "Начало", "Конец", "Отработано", "Недоработка", "Перерывов"];
      const rows = lastRows.map((r) => [
        r.day, r.name, r.started ? stHm(r.started) : "", r.stopped ? stHm(r.stopped) : "",
        stHms(r.sec), r.sec < ST_NORM_SEC ? "-" + stHms(ST_NORM_SEC - r.sec) : "",
        String(r.breaks),
      ].map(q).join(";"));
      const csv = "\uFEFF" + [head.map(q).join(";")].concat(rows).join("\r\n");
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `rabochee-vremya-${from.value}_${to.value}.csv`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    });
    // автозагрузки нет: отчёт запрашивается кнопкой «Показать» (и не дёргает сеть до настройки)
    if (sumEl) sumEl.innerHTML = '<span class="hj-chip">нажми «Показать», чтобы построить отчёт</span>';
  }

  function sectionLinks() {
    const L = D.links || [];
    if (!L.length) return `<section class="p-sec"><p class="muted">Список ссылок ещё не заполнен.</p></section>`;
    const groups = [];
    L.forEach((x) => {
      let g = groups.find((y) => y.name === x.group);
      if (!g) { g = { name: x.group, items: [] }; groups.push(g); }
      g.items.push(x);
    });
    const card = (x) => `<a class="link-card" href="${x.url}" target="_blank" rel="noopener noreferrer" title="${escHtml(x.desc)}">
        <span class="link-ic"><img src="${imgUrl("assets/img/links/" + x.icon + ".svg")}" alt="" loading="lazy" width="44" height="44"></span>
        <span class="link-tx">
          <b class="link-title">${escHtml(x.title)}</b>
          <span class="link-desc">${escHtml(x.desc)}</span>
          <span class="link-host">${escHtml(new URL(x.url).hostname)}</span>
        </span>
        <span class="link-go"><i class="ph-bold ph-arrow-up-right"></i></span>
      </a>`;
    const groupsHtml = groups.map((g) => `<div class="link-group" data-reveal>
        <h3 class="link-group-h"><i class="ph-bold ph-folder-open"></i> ${escHtml(g.name)}</h3>
        <div class="link-grid">${g.items.map(card).join("")}</div>
      </div>`).join("");
    return `<section class="p-sec">
      <div class="p-sec-head"><h2><i class="ph-bold ph-link"></i> Ссылки</h2>
        <span class="p-sec-hint">${L.length} сервисов · открываются в новой вкладке</span></div>
      <p class="muted" style="margin:-6px 0 18px">Рабочие ресурсы отдела: заявки, знания, мониторинг, доступы, ИИ и личные сервисы.</p>
      ${groupsHtml}
    </section>`;
  }

  function sectionSettings() {
    const T = window.OTP_THEME;
    const st = T ? T.get() : { theme: "classic", animOn: true };
    const themes = (T && T.themes) || [];
    const cur = T ? T.themeOf(st.theme) : null;
    return `
    <div class="set-wrap">
      <section class="set-block" data-reveal>
        <div class="set-h"><i class="ph-bold ph-user-circle"></i><h3>Мой профиль</h3></div>
        <p class="set-sub">Аватар виден в шапке страницы и на дашборде. Пароль — для входа на эту страницу с любого устройства.</p>
        <div class="self-ava">
          <span class="self-ava-img" id="self-ava-img"><i class="ph-bold ph-user"></i></span>
          <div class="self-ava-btns">
            <button class="set-btn" type="button" id="self-ava-upload"><i class="ph-bold ph-upload"></i> Загрузить фото</button>
            <input type="file" id="self-ava-file" accept="image/*" hidden>
          </div>
        </div>
        <div class="self-pass">
          <input id="self-pass1" type="password" placeholder="новый пароль (мин. 4 символа)" autocomplete="new-password">
          <input id="self-pass2" type="password" placeholder="повтори пароль" autocomplete="new-password">
          <button class="set-btn" type="button" id="self-pass-save"><i class="ph-bold ph-lock-key"></i> Сохранить пароль</button>
        </div>
        <div class="self-msg" id="self-msg"></div>
      </section>
      <section class="set-block" data-reveal>
        <div class="set-h"><i class="ph-bold ph-palette"></i><h3>Тема оформления</h3></div>
        <p class="set-sub">Тема меняет фон, элементы, иконки и эмблему, а также свою анимацию. Выбор персональный — у коллег останутся их настройки.</p>
        <div class="set-grid set-grid-themes" id="set-themes">
          ${themes.map((x) => `<button class="set-opt set-theme-card${st.theme === x.id ? " is-on" : ""}" data-theme-id="${x.id}">
            <span class="set-thumb th-${x.id}">${(x.figures && x.figures[0]) ? `<img src="${T.img(x.figures[0])}" alt="">` : `<span class="set-thumb-fx"></span>`}</span>
            <b>${x.label}</b><i>${x.hint}</i>
            <i class="ph-bold ph-check-circle set-tick"></i></button>`).join("")}
        </div>
      </section>

      <section class="set-block" data-reveal>
        <div class="set-h"><i class="ph-bold ph-sparkle"></i><h3>Анимация</h3></div>
        <p class="set-sub">У каждой темы своя постоянная анимация на фоне. Она не перекрывает текст и элементы.</p>
        <label class="set-row"><input type="checkbox" id="set-anim-on"${st.animOn ? " checked" : ""}>
          <span>Включить анимацию фона${cur && cur.anim ? " — " + cur.label : ""}</span></label>
        <div class="set-foot"><button class="set-btn ghost" id="set-reset"><i class="ph-bold ph-arrow-counter-clockwise"></i> Сбросить к классической</button></div>
      </section>

      <section class="set-block" data-reveal>
        <div class="set-h"><i class="ph-bold ph-info"></i><h3>Как это работает</h3></div>
        <ul class="inc-list">
          <li>Настройки хранятся в браузере — у каждого сотрудника свои.</li>
          <li>Темы: классическая, светлая, тёмная и 12 тематических с эмблемами и анимацией.</li>
          <li>Анимация рисуется позади интерфейса. На слабом устройстве её можно выключить.</li>
        </ul>
      </section>
    </div>`;
  }

  function initSettings() {
    const T = window.OTP_THEME;
    if (!T) return;
    const selfMsg = document.getElementById("self-msg");
    const selfSay = (t, ok) => { if (!selfMsg) return; selfMsg.textContent = t; selfMsg.className = "self-msg " + (ok ? "ok" : "err"); };
    const AUTH = window.OTP_AUTH;
    if (AUTH) {
      // v4: otp_staff закрыт — свой аватар берём по своему токену (otp_self_info)
      (AUTH.selfInfo ? AUTH.selfInfo(String(emp.id)) : AUTH.staffList().then((l) => (l || []).find((x) => x.slug === emp.id))).then((row) => {
        const img = document.getElementById("self-ava-img");
        if (row && row.avatar && img) img.innerHTML = `<img src="${escHtml(row.avatar)}" alt="">`;
      }).catch(() => {});
    }
    const avaBtn = document.getElementById("self-ava-upload");
    const avaInp = document.getElementById("self-ava-file");
    if (avaBtn && avaInp) {
      avaBtn.addEventListener("click", () => avaInp.click());
      avaInp.addEventListener("change", async () => {
        const f = avaInp.files && avaInp.files[0];
        if (!f) return;
        const c = ST_CLOUD();
        if (!c || !c.url) return selfSay("Хранилище недоступно", false);
        avaBtn.disabled = true;
        const path = String(emp.id) + "-" + Date.now() + "." + (f.name.split(".").pop() || "png");
        try {
          const res = await fetch(c.url.replace(/\/$/, "") + "/storage/v1/object/avatars/" + path, {
            method: "POST",
            headers: { apikey: c.key, Authorization: "Bearer " + c.key, "Content-Type": f.type, "x-upsert": "true" },
            body: f,
          });
          if (res.ok) {
            const url = c.url.replace(/\/$/, "") + "/storage/v1/object/public/avatars/" + path;
            const r = await AUTH.selfUpdate(String(emp.id), null, url);
            if (r && r.ok) {
              const img = document.getElementById("self-ava-img");
              if (img) img.innerHTML = `<img src="${escHtml(url)}" alt="">`;
              applyAvatar();
              selfSay("Фото обновлено", true);
            } else selfSay("Не удалось сохранить фото", false);
          } else selfSay("Не удалось загрузить фото", false);
        } catch (e) { selfSay("Не удалось загрузить фото", false); }
        avaBtn.disabled = false;
      });
    }
    const passBtn = document.getElementById("self-pass-save");
    if (passBtn && AUTH) {
      passBtn.addEventListener("click", async () => {
        const pass1 = document.getElementById("self-pass1");
        const pass2 = document.getElementById("self-pass2");
        const password = pass1.value;
        if (password.length < 6) return selfSay("Пароль — минимум 6 символов", false);
        if (password !== pass2.value) return selfSay("Пароли не совпадают", false);

        passBtn.disabled = true;
        try {
          const ids = [...new Set([emp.id, emp.slug].filter(Boolean).map(String))];
          for (const id of ids) {
            if (!AUTH.token(id)) continue;
            const session = await AUTH.session(id);
            if (!session || !ids.includes(String(session.slug))) continue;
            const result = await AUTH.selfUpdate(id, password, null);
            if (result?.ok) {
              pass1.value = "";
              pass2.value = "";
              selfSay("Пароль обновлён", true);
              return;
            }
            if (result?.error !== "unauthorized") break;
          }
          selfSay("Не удалось сохранить пароль. Войдите в свою учётную запись заново.", false);
        } catch {
          selfSay("Не удалось сохранить пароль. Проверьте подключение и повторите.", false);
        } finally {
          passBtn.disabled = false;
        }
      });
    }
    document.querySelectorAll("#set-themes .set-opt").forEach((b) => {
      b.addEventListener("click", () => {
        T.setTheme(b.dataset.themeId);
        document.querySelectorAll("#set-themes .set-opt").forEach((x) => x.classList.remove("is-on"));
        b.classList.add("is-on");
        const chk = document.getElementById("set-anim-on");
        if (chk) chk.checked = T.get().animOn;
        const th = T.themeOf(b.dataset.themeId);
        const lbl = document.querySelector("#set-anim-on + span");
        if (lbl) lbl.textContent = "Включить анимацию фона" + (th.anim ? " — " + th.label : "");
      });
    });
    const chk = document.getElementById("set-anim-on");
    if (chk) chk.addEventListener("change", () => T.setAnim(chk.checked));
    const reset = document.getElementById("set-reset");
    if (reset) reset.addEventListener("click", () => {
      T.apply({ theme: "classic", animOn: true });
      document.querySelectorAll("#set-themes .set-opt").forEach((x) => x.classList.remove("is-on"));
      const c = document.querySelector('#set-themes .set-opt[data-theme-id="classic"]');
      if (c) c.classList.add("is-on");
      if (chk) chk.checked = true;
    });
  }

  /* Раздел «Опрос»: содержимое (форма пожеланий) дорисовывает initPollPage,
     здесь только каркас — иначе страница подставляла «Бонусы». */
  const sectionPoll = () => `
    <section class="p-sec p-sec-top">
      <div class="p-sec-head">
        <h2><i class="ph-bold ph-clipboard-text"></i> Опрос по графику</h2>
        <span class="p-sec-hint">пожелания на следующий месяц</span>
      </div>
      <div id="poll-here"></div>
    </section>`;

  const RENDER = { start: sectionStart, bonus: sectionBonus, income: sectionIncome, lvl: sectionLvl, awards: sectionAwards, growth: sectionGrowth, graph: sectionGraph, stats: sectionStats, rules: sectionRules, hours: sectionHours, links: sectionLinks, settings: sectionSettings, poll: sectionPoll };
  root.innerHTML = heroHtml() + (RENDER[SECTION] || sectionBonus)();

  /* ---------- общие обработчики ---------- */
  const tabs = document.querySelectorAll(".month-tab");
  tabs.forEach((t) => t.addEventListener("click", () => onPickMonth(+t.dataset.i)));
  function onPickMonth(i) { selected = i; renderMonth(i); }

  function renderMonth(i) {
    try { renderMonthInner(i); } catch (e) { console.error("RMERR", i, String(e && e.stack || e).slice(0, 400)); }
  }
  function renderMonthInner(i) {
    const cur = history[i];
    if (!cur) return;
    selected = i;
    const hasMk = MKEYS.every((k) => cur[k] != null);
    document.querySelectorAll(".month-tab").forEach((t, idx) => t.classList.toggle("active", idx === i));
    document.querySelectorAll(".month-label").forEach((el) => (el.textContent = cur.month));

    if (statsDetail) { statsDetail(); return; }

    const ma = document.getElementById("month-awards");
    if (ma) ma.innerHTML = (cur.awards || []).length ? (cur.awards || []).map((a) => awardTile(a)).join("") : `<p class="muted">За ${cur.month} наград не получено.</p>`;

    const tilesEl = document.getElementById("metric-grid");
    if (tilesEl) {
      const teamProf = hasKpi ? null : teamProfileOf(cur.key);
      tilesEl.innerHTML = hasMk
        ? MKEYS.map((k) => {
            const m = D.metrics[k];
            const prev = i > 0 ? history[i - 1][k] : null;
            const d = prev == null ? { s: "", c: "flat" } : cur[k] > prev ? { s: "▲", c: "up" } : cur[k] < prev ? { s: "▼", c: "down" } : { s: "▬", c: "flat" };
            const dc = d.c === "up" ? "good" : d.c === "down" ? "bad" : "muted";
            return `<div class="metric-tile"><span class="ic" style="background:${otp.hexA(m.color, 0.12)};color:${m.color}"><span style="font-size:1.3rem;line-height:1">${m.emoji || ""}</span></span><div style="flex:1"><div class="name">${m.label}</div><div class="val" style="color:${m.color}">${cur[k]}<span style="font-size:.8rem;color:var(--${dc})"> ${d.s}</span></div></div></div>`;
          }).join("")
        : teamProf
          ? MKEYS.map((k, j) => `<div class="metric-tile team-tile" title="Средний балл команды за ${cur.month}"><span class="ic" style="background:${otp.hexA(D.metrics[k].color, 0.12)};color:${D.metrics[k].color}"><span style="font-size:1.3rem;line-height:1">👥</span></span><div style="flex:1"><div class="name">${D.metrics[k].label}</div><div class="val" style="color:${D.metrics[k].color}">${teamProf[j].toFixed(1)}<span style="font-size:.72rem;color:var(--muted)"> · команда</span></div></div></div>`).join("")
          : `<div class="demo-banner" style="margin:0;grid-column:1/-1;border-color:rgba(34,211,238,.28);color:var(--accent-2)"><i class="ph ph-info"></i> За ${cur.month} KPI не зафиксирован.</div>`;
    }

    const big = document.getElementById("bonus-total-big");
    if (big) {
      big.textContent = cur.bonus != null ? otp.rub(cur.bonus) : "—";
      fitStarSum();
      const mon = document.querySelector(".ms-month");
      if (mon) mon.classList.toggle("is-empty", cur.bonus == null);
    }
    const mAvg = document.getElementById("month-avg");
    if (mAvg) { const a = avgOf(cur); mAvg.textContent = a != null ? a.toFixed(1) : "—"; }

    renderTips(cur);

    const money = moneyRows(cur);
    const it = document.getElementById("bonus-items");
    if (it) it.innerHTML = money.length
      ? money.map((b) => `<div class="bonus-item"><span class="amt">${b.amount > 0 ? "+" : ""}${otp.fmt(b.amount)} ₽</span><div><div class="d">${b.text}</div>${tickets(b.text).length ? `<div class="v">${tLinks(b.text)}</div>` : ""}</div></div>`).join("")
      : `<p class="muted">${cur.bonus === 0 ? "Начислений за месяц нет." : `Детализация бонуса за ${cur.month} — в процессе разработки.`}</p>`;

    const sl = document.getElementById("strengths-list");
    if (sl) sl.innerHTML = (cur.strengths || []).length
      ? (cur.strengths || []).map((s) => `<div class="plus-item"><i class="ph ph-check-circle"></i><div><div class="b">${s[0]}</div><div class="d">${s[1]}</div></div></div>`).join("")
      : '<p class="muted">За месяц сильных сторон не зафиксировано.</p>';
    const gl = document.getElementById("growth-list");
    if (gl) gl.innerHTML = (cur.growth || []).length
      ? (cur.growth || []).map((g) => `<div class="minus-item"><i class="ph ph-warning-circle"></i><div><div class="b">${g.zone}</div><div class="advice">${g.advice}</div><div class="fact">${g.fact} ${tLinks(g.fact)}</div></div></div>`).join("")
      : '<p class="muted">Замечаний нет — молодец!</p>';

    // пустые блоки не показываем: если руководитель за месяц ничего не отметил — не рисуем карточки
    const sCard = document.getElementById("strengths-card");
    const gCard = document.getElementById("growth-card");
    const sWrap = document.getElementById("notes-wrap");
    const hasS = (cur.strengths || []).length > 0;
    const hasG = (cur.growth || []).length > 0;
    if (sCard) sCard.style.display = hasS ? "" : "none";
    if (gCard) gCard.style.display = hasG ? "" : "none";
    if (sWrap) sWrap.style.display = (hasS || hasG) ? "" : "none";

    const mentor = cur.mentor || [];
    const mWrap = document.getElementById("mentor-wrap");
    if (mWrap) {
      const mCard = document.getElementById("mentor-card");
      const rec = starLog.find((r) => r.key === cur.key) || {};
      const bStars = rec.boss || 0;
      const bReason = rec.boss_reason || "";
      const bAwards = (cur.awards || []).filter((a) => a.byBoss);
      const hasBoss = bStars !== 0 || bAwards.length > 0;
      mWrap.style.display = (mentor.length || hasBoss) ? "" : "none";
      const board = document.getElementById("boss-board");
      if (board) {
        board.style.display = hasBoss ? "" : "none";
        board.innerHTML = hasBoss ? `
          <div class="bb-head"><i class="ph-bold ph-user-circle"></i> От руководителя ОТП<span class="bb-month">за ${cur.month}</span></div>
          ${bStars ? `<div class="bb-line"><span class="bb-ic">${bStars > 0 ? "⭐" : "🔻"}</span><span class="bb-txt"><b>${bStars > 0 ? "+" + bStars : bStars} ${plStars(Math.abs(bStars))}</b> ${bStars > 0 ? "начислено" : "снято"}${bReason ? ` — ${bReason}` : ""}</span></div>` : ""}
          ${bAwards.length ? `<div class="bb-line"><span class="bb-ic">🏅</span><span class="bb-txt">Награды от руководителя: <b>${bAwards.map((a) => a.title).join("</b>, <b>")}</b> — присвоены лично руководителем отдела</span></div>` : ""}
        ` : "";
      }
      mCard.innerHTML = mentor.length ? mentor.map((p, ix) => `<p class="${ix === 0 ? "lead" : ""}">${p}</p>`).join("") : "";
    }

    const planTxt = cur.planTxt || null;
    const planSteps = planTxt && planTxt.steps ? planTxt.steps : [];
    const recs = cur.recommendations || [];
    const planGrid = document.getElementById("plan-grid");
    const planWrap = document.getElementById("plan-wrap");
    if (planWrap) planWrap.style.display = planSteps.length || recs.length ? "" : "none";
    if (planGrid) {
      const rawTitle = planTxt && planTxt.title ? String(planTxt.title) : "";
      const whenTxt = /^Твой план на\s*/i.test(rawTitle) ? rawTitle.replace(/^Твой план на\s*/i, "").trim() : "";
      const whenEl = document.getElementById("plan-when");
      if (whenEl) whenEl.textContent = planSteps.length ? "· " + (whenTxt ? "на " + whenTxt : "по итогам " + cur.month) : "";
      planGrid.innerHTML = planSteps.length
        ? planSteps.map((s, n) => `<div class="step"><div class="n">0${n + 1}</div><div><div class="act">${s.title}</div>${s.text ? `<div class="zone-note">${s.text}</div>` : ""}${s.result ? `<div class="goal"><span class="goal-k">Твой результат</span>${s.result}</div>` : ""}</div></div>`).join("")
        : recs.length
          ? recs.map((r, n) => `<div class="step"><div class="n">0${n + 1}</div><div><div class="zone">${r.zone}</div><div class="act">${r.method}</div><div class="res">→ ${r.result}</div>${r.fact ? `<div class="fact-line"><i class="ph ph-quotes"></i> ${r.fact}</div>` : ""}<span class="dl">до ${r.deadline}</span></div></div>`).join("")
          : '<p class="muted">За месяц замечаний не было — продолжай в том же духе!</p>';
    }
  }

  /* ---------- слой подсказок: живут в body, позиционируются скриптом (ничего не обрезает) ---------- */
  function initTips() {
    document.querySelectorAll(".bs-item .tip-pop, .lh-stat .tip-pop").forEach((tip) => {
      if (tip.dataset.tipBound) return;
      tip.dataset.tipBound = "1";
      const host = tip.parentElement;
      const holder = document.createElement("div");
      holder.className = "tip-layer";
      document.body.appendChild(holder);
      holder.appendChild(tip);
      const place = () => {
        tip.classList.add("is-open");
        const r = host.getBoundingClientRect();
        const tw = tip.offsetWidth, th = tip.offsetHeight;
        const pad = 10;
        let top = r.top - th - 10;
        if (top < pad) top = Math.min(window.innerHeight - th - pad, r.bottom + 10);
        let left = r.left + r.width / 2 - tw / 2;
        left = Math.max(pad, Math.min(left, window.innerWidth - tw - pad));
        tip.style.top = Math.round(top) + "px";
        tip.style.left = Math.round(left) + "px";
      };
      const hide = () => tip.classList.remove("is-open");
      host.addEventListener("mouseenter", place);
      host.addEventListener("mouseleave", hide);
      host.addEventListener("focusin", place);
      host.addEventListener("focusout", hide);
      // при скролле логичнее спрятать, чем показывать «уехавшую» подсказку
      window.addEventListener("scroll", hide, { passive: true });
      window.addEventListener("resize", hide);
      document.addEventListener("keydown", (e) => { if (e.key === "Escape") hide(); });
    });
  }

  /* ---------- раздел «Мой LVL»: подсказки плиток ---------- */
  function renderLvlTips() {
    const allReasons = starLog.flatMap((r) => (r.reasons || []).map((x) => ({ x, r })));
    const kindStats = [
      { id: "рост среднего KPI", re: /вырос/ },
      { id: "удержание " + HOLD.toFixed(1) + "+", re: /удержан/ },
      { id: "новые награды", re: /Новая награда/ },
      { id: "каждые 10 однотипных наград", re: /накопилось/ },
      { id: "особые заслуги (руководитель)", re: /руководител/ },
    ].map((k) => ({ id: k.id, n: allReasons.filter((o) => k.re.test(o.x) && !/снята руководителем/.test(o.x)).length }));

    const t1 = document.getElementById("tip-lvl-total");
    if (t1) {
      t1.innerHTML = `<div class="tip-h">Всего звёзд: ${emp.stars || 0} · LVL ${lvl} «${lvlNow ? lvlNow.title : ""}»</div>
        ${kindStats.map((k) => `<div class="tip-row"><span>${k.id}</span><b>+${k.n}</b></div>`).join("")}
        <div class="tip-row" style="margin-top:8px"><span>До LVL ${lvl + 1} (${(lvlInfo(lvl + 1) || {}).title || "максимум"})</span><b>${starsNeed} ⭐</b></div>
        <div class="tip-row"><span>Уровней пройдено</span><b>${Math.max(0, lvl - 1)} из ${(RULES.maxLvl || 10) - 1}</b></div>`;
    }
    const gainMonths = starLog.filter((r) => (r.stars || 0) > 0);
    const t2 = document.getElementById("tip-lvl-gain");
    if (t2) {
      t2.innerHTML = `<div class="tip-h">Начислено за период: +${gainMonths.reduce((a, r) => a + r.stars, 0)} ⭐</div>
        ${gainMonths.map((r) => `<div class="tip-award"><b>${r.month}: +${r.stars} ⭐</b><i>${(r.reasons || []).slice(0, 2).join("; ").slice(0, 150)}</i></div>`).join("") || '<p class="tip-empty">Начислений пока не было.</p>'}`;
    }
    const lossMonths = starLog.filter((r) => (r.stars || 0) < 0);
    const t3 = document.getElementById("tip-lvl-loss");
    if (t3) {
      t3.innerHTML = `<div class="tip-h">Снято за период: ${lossMonths.reduce((a, r) => a + r.stars, 0)} ⭐</div>
        ${lossMonths.map((r) => `<div class="tip-award"><b>${r.month}: ${r.stars} ⭐</b><i>${(r.reasons || []).join("; ").slice(0, 170)}</i></div>`).join("") || '<p class="tip-empty">Снятий не было — так держать!</p>'}
        <p class="tip-note">Снятие может опустить счётчик ниже границы уровня — тогда уровень понижается.</p>`;
    }
    const last = starLog[starLog.length - 1];
    const t4 = document.getElementById("tip-lvl-month");
    if (t4) {
      t4.innerHTML = last
        ? `<div class="tip-h">${last.month}: ${last.stars > 0 ? "+" + last.stars : last.stars} ⭐</div>
           <ul>${(last.reasons || []).map((x) => `<li>${x}</li>`).join("")}</ul>
           ${(last.notes || []).map((x) => `<p class="tip-note">${x}</p>`).join("")}
           <div class="tip-row" style="margin-top:8px"><span>Всего на конец месяца</span><b>${last.total} ⭐</b></div>`
        : '<p class="tip-empty">Данных за последний месяц нет.</p>';
    }
  }

  /* ---------- раздел «Мой LVL»: график накопления звёзд ---------- */
  if (SECTION === "income") initIncome();
  if (SECTION === "settings") initSettings();
  if (SECTION === "awards") {
    syncReqs().then((s) => {
      if (!s.online) return;
      window.__reqsSynced = true;
      root.innerHTML = heroHtml() + sectionAwards();
      initMonthTabs();
      if (window.otp && otp.reveal) otp.reveal(document);
    });
  }
  if (SECTION === "lvl") { renderLvlTips(); initTips(); }
  if (SECTION === "graph") graphInit();

  if (SECTION === "lvl" && window.Chart) {
    const el = document.getElementById("chart-stars");
    let starChart = null;
    const MODES = {
      month: { label: "Изменение за месяц, ⭐", data: () => starLog.map((r) => r.stars || 0), fill: true, tip: (v) => (v > 0 ? `+${v} ⭐` : `${v} ⭐`), up: "#34d399", down: "#f87171" },
      total: { label: "Всего звёзд (накопление)", data: () => starLog.map((r) => r.total), fill: true, tip: (v) => `${v} ⭐ всего`, up: "#fbbf24", down: "#fbbf24" },
    };
    const paintStars = (mode) => {
      const m = MODES[mode];
      const ds = {
        label: m.label, data: m.data(), borderColor: m.up, backgroundColor: m.up + "2e", fill: m.fill,
        tension: .35, borderWidth: 2, pointRadius: 4, pointHoverRadius: 7,
        pointBackgroundColor: m.data().map((v) => (v < 0 ? "#f87171" : m.up)),
        segment: mode === "month" ? { borderColor: (c) => ((c.p1.parsed.y || 0) < 0 ? "#f87171" : "#34d399") } : undefined,
      };
      if (!starChart) {
        starChart = new Chart(el, {
          type: "line",
          data: { labels: starLog.map((r) => r.month), datasets: [ds] },
          options: { responsive: true, maintainAspectRatio: false, scales: { y: { grid: { color: "rgba(255,255,255,.05)" }, title: { display: true, text: "⭐", color: "#8b96a8" } }, x: { grid: { display: false } } }, plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => m.tip(c.parsed.y) } } } },
        });
      } else {
        starChart.data.datasets[0] = ds;
        starChart.update();
      }
    };
    if (el) {
      paintStars("month");
      const box = document.getElementById("star-mode");
      if (box) box.addEventListener("click", (ev) => {
        const b = ev.target.closest(".ct-btn");
        if (!b) return;
        box.querySelectorAll(".ct-btn").forEach((x) => x.classList.toggle("is-on", x === b));
        paintStars(b.dataset.mode);
      });
    }
  }

  /* ---------- раздел «Статистика» ---------- */
  let statsDetail = null;
  if (SECTION === "stats") {
    const radarEl = document.getElementById("chart-radar");
    let radar = null, avgChart = null, bonusChart = null;
    if (window.Chart) {
      if (radarEl) radar = new Chart(radarEl, {
        type: "radar",
        data: { labels: MKEYS.map((k) => D.metrics[k].label), datasets: [{ label: personalStats ? emp.shortName : "Команда", data: MKEYS.map(() => 0), borderColor: "#22d3ee", backgroundColor: "rgba(34,211,238,.16)", borderWidth: 2, pointRadius: 4, pointHoverRadius: 7, pointBackgroundColor: "#22d3ee" }] },
        options: { responsive: true, maintainAspectRatio: false, scales: { r: { min: 0, max: 10, ticks: { stepSize: 2, display: false, backdropColor: "transparent" }, grid: { color: "rgba(255,255,255,.08)" }, angleLines: { color: "rgba(255,255,255,.08)" }, pointLabels: { color: "#8b96a8", font: { size: 12 } } } }, plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => `${c.label}: ${c.parsed.r}` } } } },
      });
      const avgEl = document.getElementById("chart-avg");
      const avgData = personalStats ? history.map((h) => avgOf(h)) : history.map((h) => teamAvgOf(h.key));
      avgChart = new Chart(avgEl, {
        type: "line",
        data: { labels: D.months, datasets: [{ label: "Средний KPI", data: avgData, borderColor: "#22d3ee", backgroundColor: "#22d3ee", tension: .35, borderWidth: 2, spanGaps: true, pointRadius: 4, pointHoverRadius: 7 }] },
        options: { responsive: true, maintainAspectRatio: false, interaction: { mode: "index", intersect: false }, scales: { y: { min: 0, max: 10, grid: { color: "rgba(255,255,255,.05)" }, ticks: { stepSize: 2 } }, x: { grid: { display: false } } }, plugins: { legend: { display: false }, tooltip: { callbacks: { afterLabel: () => "клик — детализация месяца" } } } },
      });
      const bonusEl = document.getElementById("chart-bonus");
      bonusChart = new Chart(bonusEl, {
        type: "bar",
        data: { labels: D.months, datasets: [{ label: "Бонус", data: history.map((h) => (h.bonus == null ? 0 : h.bonus)), backgroundColor: "#0e7490", hoverBackgroundColor: "#22d3ee", borderRadius: 6, maxBarThickness: 28 }] },
        options: { responsive: true, maintainAspectRatio: false, interaction: { mode: "index", intersect: false }, scales: { y: { beginAtZero: true, grid: { color: "rgba(255,255,255,.05)" }, ticks: { callback: (v) => otp.fmt(v) + " ₽" } }, x: { grid: { display: false } } }, plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => (history[c.dataIndex] && history[c.dataIndex].bonus != null ? otp.rub(c.parsed.y) : "бонуса не было"), afterLabel: () => "клик — детализация месяца" } } } },
      });
      const linesEl = document.getElementById("chart-lines");
      new Chart(linesEl, {
        type: "line",
        data: { labels: D.months, datasets: MKEYS.map((k) => ({ label: D.metrics[k].label, data: history.map((h) => (personalStats ? h[k] : (teamProfileOf(h.key) ? teamProfileOf(h.key)[MKEYS.indexOf(k)] : null))), borderColor: D.metrics[k].color, backgroundColor: D.metrics[k].color, tension: .35, borderWidth: 2, spanGaps: true, pointRadius: 3, pointHoverRadius: 5, pointHitRadius: 8 })) },
        options: { responsive: true, maintainAspectRatio: false, interaction: { mode: "index", intersect: false }, scales: { y: { min: 0, max: 10, grid: { color: "rgba(255,255,255,.05)" }, ticks: { stepSize: 2 } }, x: { grid: { display: false } } }, plugins: { legend: { position: "top" }, tooltip: { callbacks: { afterLabel: () => "клик — детализация месяца" } } } },
      });
      const clickMonth = (chart, canvas) => canvas && canvas.addEventListener("click", (ev) => {
        const rect = canvas.getBoundingClientRect();
        const v = chart.scales.x.getValueForPixel(ev.clientX - rect.left);
        const i = Math.round(v);
        if (Number.isFinite(i) && i >= 0 && i < history.length) { selected = i; renderMonth(i); }
      });
      clickMonth(avgChart, avgEl); clickMonth(bonusChart, bonusEl);
    }
    document.querySelectorAll(".st-row").forEach((tr) => tr.addEventListener("click", () => renderMonth(+tr.dataset.i)));

    // карточки-сводки: детализация или переход на раздел
    document.querySelectorAll(".stat-card[data-action]").forEach((card) => card.addEventListener("click", () => {
      const act = card.dataset.action;
      if (act === "avg") {
        const t = document.querySelector(".stat-table-wrap");
        if (t) { t.scrollIntoView({ behavior: "smooth", block: "start" }); t.classList.remove("pulse"); void t.offsetWidth; t.classList.add("pulse"); }
      } else if (act === "best") {
        const idx = bestMonthKey ? history.findIndex((h) => h.key === bestMonthKey) : -1;
        if (idx >= 0) {
          renderMonth(idx);
          const d = document.querySelector(".detail-bar");
          if (d) { d.scrollIntoView({ behavior: "smooth", block: "start" }); d.classList.remove("pulse"); void d.offsetWidth; d.classList.add("pulse"); }
        }
      } else if (act === "stars") {
        location.href = navHref("lvl");
      } else if (act === "bonus") {
        location.href = navHref("bonus");
      } else if (act === "awards") {
        location.href = navHref("awards");
      }
    }));

    statsDetail = function () {
      const cur = history[selected] || {};
      document.querySelectorAll(".month-tab").forEach((t, idx) => t.classList.toggle("active", idx === selected));
      document.querySelectorAll(".month-label").forEach((el) => (el.textContent = cur.month));
      document.querySelectorAll(".st-row").forEach((tr) => tr.classList.toggle("is-now", +tr.dataset.i === selected));
      const a = avgOf(cur);
      const dv = document.getElementById("detail-avg");
      if (dv) dv.textContent = personalStats ? (a != null ? `средний ${a.toFixed(1)}` : "нет KPI") : `средний по команде ${teamAvgOf(cur.key) != null ? teamAvgOf(cur.key).toFixed(1) : "—"}`;
      if (radar) {
        radar.data.datasets[0].data = personalStats ? (MKEYS.every((k) => cur[k] != null) ? MKEYS.map((k) => cur[k]) : MKEYS.map(() => null)) : (teamProfileOf(cur.key) || MKEYS.map(() => 0));
        radar.data.datasets[0].label = personalStats ? emp.shortName : "Команда";
        radar.update();
      }
      const dm = document.getElementById("detail-money");
      if (dm) dm.innerHTML = moneyRows(cur).length
      ? moneyRows(cur).map((b) => `<div class="bonus-item"><span class="amt">${b.amount > 0 ? "+" : ""}${otp.fmt(b.amount)} ₽</span><div><div class="d">${b.text}</div>${tickets(b.text).length ? `<div class="v">${tLinks(b.text)}</div>` : ""}</div></div>`).join("") + `<div class="dm-total">Итого: <b>${cur.bonus != null ? otp.rub(cur.bonus) : "—"}</b></div>`
        : `<p class="muted">${cur.bonus === 0 ? "Начислений за месяц нет." : `Детализация за ${cur.month} — в процессе разработки.`}</p>`;
      const da = document.getElementById("detail-awards");
      if (da) da.innerHTML = (cur.awards || []).length ? (cur.awards || []).map((x) => awardTile(x)).join("") : '<p class="muted">Наград за этот месяц нет.</p>';
    };
    statsDetail();
    renderLeaderboard();
  }

  /* ---------- раздел «Правила»: книга с перелистыванием ---------- */
  if (SECTION === "rules") {
    const pages = bookPages();
    let page = 0, busy = false;
    const pageEl = document.getElementById("book-page");
    const chEl = document.getElementById("book-chapter");
    const pgEl = document.getElementById("book-pages");
    const dotsEl = document.getElementById("bk-dots");
    const prevBtn = document.getElementById("bk-prev");
    const nextBtn = document.getElementById("bk-next");
    dotsEl.innerHTML = pages.map((_, i) => `<span class="bk-dot" data-i="${i}"></span>`).join("");
    /** все страницы одинаковой высоты: заранее меряем самую большую и фиксируем размер сцены */
    const lockHeight = () => {
      const stage = document.getElementById("book-stage");
      if (!stage) return;
      const probe = document.createElement("article");
      probe.className = "book-page";
      probe.style.cssText = "position:absolute;left:0;top:0;visibility:hidden;pointer-events:none;width:" + stage.clientWidth + "px";
      stage.appendChild(probe);
      let max = 0;
      pages.forEach((pg) => {
        probe.innerHTML = `<h3 class="bk-h">${pg.title}</h3>${pg.html}`;
        max = Math.max(max, probe.getBoundingClientRect().height);
      });
      probe.remove();
      stage.style.height = Math.ceil(max + 4) + "px";
    };
    const paint = () => {
      pageEl.innerHTML = `<h3 class="bk-h">${pages[page].title}</h3>${pages[page].html}`;
      chEl.textContent = pages[page].chapter;
      pgEl.textContent = `${page + 1} / ${pages.length}`;
      document.querySelectorAll(".bk-dot").forEach((d, i) => d.classList.toggle("on", i === page));
      prevBtn.disabled = page === 0;
      nextBtn.disabled = page === pages.length - 1;
    };
    const turn = (to, dir) => {
      if (busy || to < 0 || to >= pages.length || to === page) return;
      busy = true;
      pageEl.classList.add(dir > 0 ? "flip-out" : "flip-out-back");
      setTimeout(() => {
        page = to; paint();
        pageEl.classList.remove("flip-out", "flip-out-back");
        pageEl.classList.add(dir > 0 ? "flip-in" : "flip-in-back");
        setTimeout(() => { pageEl.classList.remove("flip-in", "flip-in-back"); busy = false; }, 320);
      }, 320);
    };
    nextBtn.addEventListener("click", () => turn(page + 1, 1));
    prevBtn.addEventListener("click", () => turn(page - 1, -1));
    document.querySelectorAll(".bk-dot").forEach((d) => d.addEventListener("click", () => turn(+d.dataset.i, +d.dataset.i > page ? 1 : -1)));
    document.addEventListener("keydown", (e) => { if (e.key === "ArrowRight") turn(page + 1, 1); if (e.key === "ArrowLeft") turn(page - 1, -1); });
    paint();
    lockHeight();
    window.addEventListener("resize", lockHeight);
  }

  /* ---------- турнирная таблица команды (соревновательная форма) ---------- */
  function renderLeaderboard() {
    if (!showBoard) return;                              // доска — только на странице руководителя
    const el = document.getElementById("leaderboard");
    if (!el) return;
    const rows = leaderboardRows;
    if (!rows.length) { el.innerHTML = '<p class="muted">Рейтинг появится после первого месяца с KPI.</p>'; return; }
    const medal = (p) => (p === 1 ? "🥇" : p === 2 ? "🥈" : p === 3 ? "🥉" : p);
    const podium = rows.slice(0, 3).map((r) =>
      `<div class="lb-podium${r.id === emp.id ? " is-me" : ""}"><div class="lb-pm">${medal(r.place)}</div><div class="lb-pn">${r.short}</div><div class="lb-pt">${r.title}</div><div class="lb-ps">LVL ${r.lvl} · ⭐ ${r.stars}</div><div class="lb-pa">${r.glyphs.join(" ")}</div></div>`).join("");
    const list = rows.map((r) =>
      `<div class="lb-row${r.id === emp.id ? " is-me" : ""}">
        <span class="lb-place">${medal(r.place)}</span>
        <span class="lb-who">${r.name}${r.id === emp.id ? '<span class="lb-you">ты</span>' : ""}<span class="lb-title-inline">${r.title}</span></span>
        <span class="lb-lvl">LVL ${r.lvl}</span>
        <span class="lb-stars" title="${r.starsInLevel}/10 звёзд до следующего уровня">${"★".repeat(r.starsInLevel)}${"☆".repeat(Math.max(0, 10 - r.starsInLevel))}</span>
        <span class="lb-avg">${r.avg.toFixed(1)}</span>
        <span class="lb-awards" title="Наград всего: ${r.awards}">${r.glyphs.join("")}<b>${r.awards}</b></span>
      </div>`).join("");
    const me = rows.find((r) => r.id === emp.id);
    const tag = (r) => (r ? `${r.short} ${r.name.split(" ")[0].slice(0, 1)}.` : "—");
    let hint;
    if (!me && awaitingKpi) {
      hint = '<div class="lb-hint">Твоё место в рейтинге появится после публикации первых оценок KPI.</div>';
    } else if (!me) {
      hint = `<div class="lb-hint">Турнир ведётся между специалистами отдела — по должности руководителя KPI не оценивается, поэтому ты вне таблицы. Ниже — весь твой отдел: видно, кто на каком уровне и у кого сколько звёзд.</div>`;
    } else if (me.place === 1) {
      hint = `<div class="lb-hint lb-hint-top">🔥 Ты лидер турнира. Отрыв от ${tag(rows[1])} — ${me.gapDown} ${plural(me.gapDown)}. Держи темп: за тобой охотятся.</div>`;
    } else {
      const up = rows[me.place - 2], down = rows[me.place];
      const back = me.gapUp > 0
        ? `До ${me.place - 1}-го места (${tag(up)}) — ${me.gapUp} ${plural(me.gapUp)}.`
        : `По очкам ты вровень с ${tag(up)}, выше решает средний KPI (${up.avg.toFixed(1)} против твоих ${me.avg.toFixed(1)}).`;
      const ahead = down ? ` Отрыв от ${me.place + 1}-го (${tag(down)}) — ${me.gapDown} ${plural(me.gapDown)}.` : " Ты замыкаешь таблицу — вперёд.";
      hint = `<div class="lb-hint">Ты #${me.place} из ${rows.length}. ${back}${ahead}</div>`;
    }
    const sub = `<div class="lb-sub">Участников: ${rows.length} · очки = LVL × 10 + ⭐ · LVL — 10 ⭐ · звёзды и награды копятся за все месяцы</div>`;
    el.innerHTML = `<div class="lb-podium-wrap">${podium}</div><div class="lb-list">${list}</div>${hint}${sub}`;
  }



  let hjHistPage = 0;                 // страница истории начислений/списаний у главного специалиста
  const HJ_HIST_PER = 10;
  function renderManageBlock() {
    const box = document.getElementById("hj-manage");
    if (!box) return;
    const list = allReqList();
    const pending = list.filter((r) => r.status === "pending")
      .sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")));
    const emps = [...new Set(list.map((r) => r.empName).filter(Boolean))]
      .sort((a, b) => String(a).localeCompare(String(b), "ru"));
    const typeLbl = (r) => (REQ_TYPES[r.type] && REQ_TYPES[r.type].label) || r.type || "—";
    /* история корректировок с листанием: видно не только последние, но и более ранние */
    const adjusts = list.filter((r) => r.type === "adjust")
      .sort((a, b) => String(b.created || "").localeCompare(String(a.created || "")));
    const hPages = Math.max(1, Math.ceil(adjusts.length / HJ_HIST_PER));
    hjHistPage = Math.min(Math.max(0, hjHistPage), hPages - 1);
    const hView = adjusts.slice(hjHistPage * HJ_HIST_PER, hjHistPage * HJ_HIST_PER + HJ_HIST_PER);
    const hRow = (r) => {
      const h = +r.hours || 0;
      const d = String(r.date || (r.created || "").slice(0, 10));
      return `<div class="hx-row">
        <span class="hx-d">${escHtml(d)}</span>
        <span class="hx-n">${escHtml(String(r.empName || ""))}</span>
        <b class="hx-h ${h >= 0 ? "pos" : "neg"}">${h >= 0 ? "+" : "−"}${fmtH(Math.abs(h))}</b>
        <span class="hx-r">${escHtml(String(r.reason || ""))}</span>
      </div>`;
    };
    const hPager = hPages > 1 ? `<div class="hj-pager">
      <button class="hj-pg" data-hjhist="${hjHistPage - 1}" ${hjHistPage === 0 ? "disabled" : ""}>‹</button>
      ${Array.from({ length: hPages }, (_, i) => `<button class="hj-pg${i === hjHistPage ? " on" : ""}" data-hjhist="${i}">${i + 1}</button>`).join("")}
      <button class="hj-pg" data-hjhist="${hjHistPage + 1}" ${hjHistPage >= hPages - 1 ? "disabled" : ""}>›</button>
      <span class="hj-pg-info">${hjHistPage * HJ_HIST_PER + 1}–${Math.min(adjusts.length, (hjHistPage + 1) * HJ_HIST_PER)} из ${adjusts.length}</span>
    </div>` : "";
    const hist = `<div class="hj-panel hj-hist">
        <h3><i class="ph-bold ph-clock-counter-clockwise"></i> История начислений и списаний <span class="muted">· всего ${adjusts.length}</span></h3>
        ${hView.length ? hView.map(hRow).join("") : '<p class="muted">Пока нет записей.</p>'}
        ${hPager}
      </div>`;
    box.innerHTML = `
      <div class="hj-manage-grid">
        <div class="hj-panel">
          <h3><i class="ph-bold ph-inbox"></i> Заявки сотрудников <span class="muted">· ожидают решения: ${pending.length}</span></h3>
          ${pending.length ? pending.map((r) => `<div class="hj-req" data-id="${r.id}">
              <div class="hj-req-h"><b>${escHtml(String(r.empName || r.empSlug || ""))}</b>
                <span class="hj-req-type">${escHtml(typeLbl(r))}</span>
                <span class="hj-req-hours">${reqHoursSigned(r) > 0 ? "+" : ""}${otp.fmt(reqHoursSigned(r))} ч</span></div>
              <div class="hj-req-d">${escHtml(window.OTP_SHIFT_DETAILS.request(r, SCHED, r.empName))}</div>
              <div class="hj-req-d">${escHtml(String(r.date || ""))}${r.date2 ? " — " + escHtml(String(r.date2)) : ""}${r.from ? " · " + escHtml(String(r.from)) + "–" + escHtml(String(r.to || "")) : ""}</div>
              <div class="hj-req-r">${escHtml(String(r.reason || ""))}</div>
              <div class="hj-req-a">
                <button class="btn btn-primary" data-act="approve"><i class="ph-bold ph-check"></i> Одобрить</button>
                <button class="btn btn-ghost" data-act="reject"><i class="ph-bold ph-x"></i> Отклонить</button>
              </div>
            </div>`).join("") : '<p class="muted">Активных заявок нет.</p>'}
        </div>
        <div class="hj-panel">
          <h3><i class="ph-bold ph-plus-minus"></i> Начислить или списать часы</h3>
          <form id="hj-adjust" class="hj-form">
            <label>Сотрудник
              <select id="hj-a-emp" required>
                <option value="">— выбери —</option>
                ${emps.map((n) => `<option value="${escHtml(n)}">${escHtml(n)}</option>`).join("")}
              </select></label>
            <label>Часы (минус — списание)
              <input id="hj-a-hours" type="number" step="0.5" placeholder="например 2 или -1.5" required></label>
            <label>Причина
              <input id="hj-a-reason" type="text" placeholder="за что начисляем / почему списываем" required></label>
            <button class="btn btn-primary" type="submit"><i class="ph-bold ph-check"></i> Записать</button>
          </form>
        </div>
      </div>
      ${hist}`;

    box.querySelectorAll("[data-hjhist]").forEach((b) => b.addEventListener("click", () => {
      const n = +b.dataset.hjhist;
      if (n < 0 || n > hPages - 1) return;
      hjHistPage = n;
      renderManageBlock();
    }));

    box.querySelectorAll(".hj-req").forEach((el) => {
      el.querySelectorAll("button[data-act]").forEach((b) => b.addEventListener("click", async () => {
        const r = allReqList().find((x) => x.id === el.dataset.id);
        if (!r) return;
        r.status = b.dataset.act === "approve" ? "approved" : "rejected";
        r.decided = new Date().toISOString();
        r.decidedBy = ME_FIO;
        try { if (window.OTP_CLOUD) await window.OTP_CLOUD.upsert(r); } catch (e) {}
        renderManageBlock(); initHoursJournal();
      }));
    });

    const form = document.getElementById("hj-adjust");
    if (form) form.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const name = document.getElementById("hj-a-emp").value;
      const h = parseFloat(document.getElementById("hj-a-hours").value);
      const reason = document.getElementById("hj-a-reason").value.trim();
      if (!name || !Number.isFinite(h) || h === 0 || !reason) return;
      const rec = allReqList().find((r) => r.empName === name) || {};
      const nowIso = new Date().toISOString();
      const row = {
        id: "adj-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
        empSlug: rec.empSlug || "", empName: name, type: "adjust",
        date: nowIso.slice(0, 10), from: "", to: "", hours: h, reason,
        status: "approved", created: nowIso, decided: nowIso, decidedBy: ME_FIO,
      };
      try { if (window.OTP_CLOUD) await window.OTP_CLOUD.upsert(row); } catch (e) {}
      form.reset();
      hjHistPage = 0;                        // свежая запись — на первую страницу истории
      renderManageBlock(); initHoursJournal();
    });
  }


  /* Плашка новых заявок на часы (для главного специалиста) — над LVL и бонусами */
  function initPendingHours() {
    const box = document.getElementById("pending-hours");
    if (!box) return;
    const list = allReqList().filter((r) => r.status === "pending" && r.type !== "adjust");
    if (!list.length) { box.hidden = true; box.innerHTML = ""; return; }
    const T = { overtime: "Переработка", leave: "Увольнительная", dayoff: "Отгул за вых. смену" };
    const hrs = (r) => (r.type === "leave" ? "-" : "+") + otp.fmt(hoursOf(r));
    box.hidden = false;
    box.innerHTML = `<div class="ph-head"><i class="ph-bold ph-bell-ringing"></i>
        <b>Новые заявки на часы: ${list.length}</b>
        <a class="ph-all" href="${navHref("hours")}">журнал →</a></div>
      <div class="ph-list">${list.map((r) => `<div class="ph-row" data-id="${r.id}">
        <span class="ph-name">${escHtml(String(r.empName || r.empSlug || ""))}</span>
        <span class="ph-type">${T[r.type] || r.type}</span>
        <span class="ph-hours">${hrs(r)} ч</span>
        <span class="ph-date">${escHtml(String(r.date || ""))}${r.from ? " · " + r.from + "–" + (r.to || "") : ""}</span>
        <span class="ph-reason">${escHtml(String(r.reason || "").slice(0, 90))}</span>
        <span class="ph-act">
          <button class="btn btn-primary ph-ok" data-ok="${r.id}"><i class="ph-bold ph-check"></i> Одобрить</button>
          <button class="btn btn-ghost ph-no" data-no="${r.id}"><i class="ph-bold ph-x"></i> Отклонить</button>
        </span>
      </div>`).join("")}</div>`;

    box.querySelectorAll("button[data-ok], button[data-no]").forEach((b) => b.addEventListener("click", async () => {
      const id = b.dataset.ok || b.dataset.no;
      const r = allReqList().find((x) => x.id === id);
      if (!r) return;
      r.status = b.dataset.ok ? "approved" : "rejected";
      r.decided = new Date().toISOString();
      r.decidedBy = ME_FIO;
      try { if (window.OTP_CLOUD) await window.OTP_CLOUD.upsert(r); } catch (e) {}
      initPendingHours();
      if (typeof renderHours === "function") { try { renderHours(); } catch (e) {} }
    }));
  }

  function initHoursJournal() {
    const empSel = document.getElementById("hj-emp");
    const body = document.getElementById("hj-body");
    if (!empSel || !body) return;
    const all = allReqList();
    // сотрудник видит только свои записи, руководитель и главный специалист — всех
    const list = emp.canManage ? all : all.filter((r) => r.empSlug === ME_SLUG);
    const names = [...new Set(list.map((r) => r.empName || r.empSlug).filter(Boolean))].sort((a, b) => String(a).localeCompare(String(b), "ru"));
    empSel.innerHTML = '<option value="">Все сотрудники</option>' + names.map((n) => `<option value="${escHtml(String(n))}">${escHtml(String(n))}</option>`).join("");
    const f = { emp: "", kind: "", src: "", year: "", status: "" };
    const TYPE_LABEL = Object.assign({ adjust: "Корректировка (руководитель)" }, REQ_TYPES && Object.fromEntries(Object.entries(REQ_TYPES).map(([k, v]) => [k, v.label])) || {});
    const ST = { approved: "подтверждено", pending: "на рассмотрении", cancelled: "отменено", rejected: "отклонено" };
    function rows() {
      return list.filter((r) => {
        if (f.emp && String(r.empName || r.empSlug) !== f.emp) return false;
        if (f.src && reqSource(r) !== f.src) return false;
        if (f.status && r.status !== f.status) return false;
        if (f.year && String(r.date || "").slice(0, 4) !== f.year) return false;
        const h = reqHoursSigned(r);
        if (f.kind === "plus" && !(h > 0)) return false;
        if (f.kind === "minus" && !(h < 0)) return false;
        return true;
      }).sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
    }
    const PER = 10;
    let page = 0;
    const calcBalances = (list) => {
      // Остаток считается ПО КАЖДОМУ сотруднику отдельно: у главного специалиста в журнале
      // лежат записи всего отдела, и общий «котёл» давал бы ложные числа.
      const m = new Map();
      const run = new Map();
      const baseOf = (slug) => {
        if (slug === ME_SLUG) return emp.hours_base || 0;
        const info = (D.hoursBaseInfo || {})[slug];
        return info ? +info.base || 0 : 0;
      };
      for (const r of list.slice().reverse()) {
        const slug = r.empSlug || ME_SLUG;
        if (!run.has(slug)) run.set(slug, baseOf(slug));
        if (r.status === "approved") run.set(slug, run.get(slug) + otp.reqDelta(r));
        m.set(r.id, Math.round(run.get(slug) * 10) / 10);
      }
      return m;
    };
    let balanceMap = new Map();
    function render() {
      const R = rows();
      const pages = Math.max(1, Math.ceil(R.length / PER));
      if (page > pages - 1) page = pages - 1;
      const pageRows = R.slice(page * PER, page * PER + PER);
      // остаток часов после каждой операции (по хронологии от базы)
      const chrono = R.slice().reverse();
      const balanceAfter = balanceMap = calcBalances(R);
      body.innerHTML = pageRows.map((r) => {
        const h = reqHoursSigned(r);
        const zeroNote = otp.reqDeltaNote(r);
        const src = reqSource(r) === "boss" ? '<span class="hj-boss">руководитель</span>' : '<span class="hj-emp-src">заявка</span>';
        const dec = otp.reqDecision(r);
        const st = `<span class="hj-st hj-${r.status || "pending"}">${ST[r.status] || r.status || "—"}</span>${dec ? `<span class="hj-dec">${escHtml(dec)}</span>` : ""}`;
        return `<tr class="${h < 0 ? "neg" : "pos"}">
          <td class="mono">${escHtml(String(r.date || "—"))}</td>
          <td>${escHtml(String(r.empName || r.empSlug || "—"))}</td>
          <td class="hj-who">${escHtml(String(r.decidedBy || (r.status === "approved" ? "руководитель (ранее)" : "—")))}</td>
          <td>${src}</td>
          <td>${escHtml(TYPE_LABEL[r.type] || r.type || "—")}</td>
          <td class="num ${h < 0 ? "neg" : "pos"}"${zeroNote ? ` title="${escHtml(zeroNote)}"` : ""}>${h === 0 ? "0" : (h > 0 ? "+" : "") + otp.fmt(h)}${zeroNote ? '<sup class="hj-zero">·</sup>' : ""}</td>
          <td class="hj-why">${escHtml(String(r.reason || r.reject || ""))}${r.type === "adjust" ? "" : "<br>" + escHtml(window.OTP_SHIFT_DETAILS.request(r, SCHED, r.empName))}</td>
          <td>${st}</td>
          <td class="num hj-left">${r.status === "approved" ? otp.fmt(balanceAfter.get(r.id)) : "—"}</td>
        </tr>`;
      }).join("");
      document.getElementById("hj-empty").hidden = R.length > 0;
      const pager = document.getElementById("hj-pager");
      if (pager) {
        if (pages <= 1) { pager.innerHTML = ""; }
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
            + `<span class="hj-pg-info">${page * PER + 1}–${Math.min(R.length, (page + 1) * PER)} из ${R.length}</span>`;
          pager.querySelectorAll("button[data-pg]").forEach((b) => b.addEventListener("click", () => {
            const n = +b.dataset.pg;
            if (n >= 0 && n < pages) { page = n; render(); const wrapEl = document.querySelector(".hj-table-wrap");
            if (wrapEl) window.scrollTo({ top: wrapEl.getBoundingClientRect().top + window.scrollY - 120, behavior: "smooth" }); }
          }));
        }
      }
      const ok = R.filter((r) => r.status === "approved");
      const plus = ok.reduce((s, r) => s + Math.max(0, reqHoursSigned(r)), 0);
      const minus = ok.reduce((s, r) => s + Math.min(0, reqHoursSigned(r)), 0);
      const boss = ok.filter((r) => reqSource(r) === "boss").length;
      const empq = ok.length - boss;
      const scope = (emp.canManage && !f.emp) ? '<span class="hj-chip scope">весь отдел</span>' : "";
      document.getElementById("hj-sum").innerHTML =
        `${scope}<span class="hj-chip">записей: <b>${R.length}</b></span>
         <span class="hj-chip plus">начислено: <b>+${otp.fmt(plus)} ч</b></span>
         <span class="hj-chip minus">списано: <b>${otp.fmt(minus)} ч</b></span>
         <span class="hj-chip">руководитель: <b>${boss}</b></span>
         <span class="hj-chip">по заявкам: <b>${empq}</b></span>`;
      window.__hjRows = R;
    }
    const bind = (id, key) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener("change", () => { f[key] = el.value; render(); });
    };
    bind("hj-emp", "emp"); bind("hj-kind", "kind"); bind("hj-src", "src"); bind("hj-year", "year"); bind("hj-status", "status");
    const csvBtn = document.getElementById("hj-csv");
    if (csvBtn) csvBtn.addEventListener("click", () => {
      const R = window.__hjRows || [];
      const bal = calcBalances(R);
      const head = ["Дата", "Сотрудник", "Кто", "Источник", "Тип", "Часы", "Причина", "Статус", "Остаток часов"];
      const q = (v) => `"${String(v == null ? "" : v).replace(/"/g, '""')}"`;
      const lines = [head.map(q).join(";")].concat(R.map((r) => [
        r.date || "", r.empName || r.empSlug || "", r.decidedBy || "",
        reqSource(r) === "boss" ? "руководитель" : "заявка сотрудника",
        TYPE_LABEL[r.type] || r.type || "", String(reqHoursSigned(r)), r.reason || "",
        ST[r.status] || r.status || "",
        r.status === "approved" ? String(bal.get(r.id)) : "",
      ].map(q).join(";")));
      const blob = new Blob(["\ufeff" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "zhurnal-chasov-" + new Date().toISOString().slice(0, 10) + ".csv";
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    });
    render();
    if (emp.canManage) renderManageBlock();
  }

  function initMonthTabs() {
    renderMonth(selected);
    const tabsBox = document.getElementById("month-tabs");
    if (!tabsBox) return;
    tabsBox.querySelectorAll(".month-tab").forEach((btn, i) => {
      if (btn.dataset.bound) return;
      btn.dataset.bound = "1";
      btn.addEventListener("click", () => { selected = i; renderMonth(i); });
    });
  }
  function applyAvatar() {
    const A = window.OTP_AUTH;
    if (!A) return;
    A.staffList().then((list) => {
      const row = (list || []).find((x) => x.slug === emp.id);
      if (!row || !row.avatar) return;
      const el = document.querySelector(".avatar-xl");
      if (el) el.innerHTML = `<img src="${escHtml(row.avatar)}" alt="">`;
    }).catch(() => {});
  }
  // boot-profile.js загружает этот модуль только после подтверждения доступа
  // сервером и получения личного профиля. Проверки отдельных прав остаются в API.
  function initPersonalPage() {
    initMonthTabs();
    setTimeout(refreshSectionIcons, 60);
    setTimeout(refreshSectionIcons, 600);
    if (emp.canManage) { initPendingHours(); syncReqs().then(() => initPendingHours()).catch(() => {}); }
    if (SECTION === "start") { initStart(); window.OTP_START_READY = true; }
    if (SECTION === "poll") initPollPage();
    if (SECTION === "hours") { initHoursJournal(); if (window.OTP_CLOUD && CLOUD) syncReqs().then(() => initHoursJournal()).catch(() => {}); }
    if (SECTION === "bonus") initTips();
    setTimeout(() => { fitStarSum(); if (SECTION === "bonus") initTips(); }, 150);
    otp.reveal(document);
  }
  initPersonalPage();
})();
