// Отчёт без запросов к сторонним сервисам. Расчёт общий с формой итогов.
const headers = ["Сотрудник", "Показатель", "План", "Факт", "Выполнение", "Коэффициент",
  "Стоимость бонуса", "Сумма бонуса", "Комментарий"];
const extraLabel = "Доп.выплаты тех.поддержка (выходные/ночные/доп.)";

function cents(value) {
  if (!Number.isFinite(value)) throw new Error("Не удалось определить сумму выплаты");
  return Math.round(value * 100);
}

function reason(text) {
  return String(text || "").replace(/^\s*[+−-]?\s*\d+(?:[.,]\d+)?\s*[-–—]\s*/, "")
    .replace(/\s+/g, " ").trim();
}

function itemReason(item) {
  if (item.kind === "sale" && !item.textEdited) return "продажа оборудования";
  if (item.kind === "tania" && !item.textEdited) return 'ООО МКК "Тания"';
  return reason(item.text)
    .replace(/\s*\(оф\.[^)]*\)$/iu, "")
    .replace(/^оптимизация работы интернет на (\d+) офисах \(смена тарифных планов,.*$/iu, "оптимизация тарифов на $1 офисах");
}

const commentLimit = 250;

function shorten(text, limit, fallback) {
  if (text.length <= limit) return text;
  const words = text.slice(0, limit + 1).replace(/\S*$/, "").trimEnd();
  return words.replace(/[\s,;:—–-]+$/u, "") || fallback;
}

function briefReason(label) {
  if (/наставничеств/iu.test(label)) {
    const person = label.match(/(?:обучение|наставничество)\s+([А-ЯЁ][а-яё-]+)\s+([А-ЯЁ])\.\s*([А-ЯЁ])\./u);
    return person ? "наставничество " + person[1] + " " + person[2] + "." + person[3] + "." : "наставничество";
  }
  if (/стартов[а-яё]*\s+страниц/iu.test(label) && /установк|настройк|внедрени/iu.test(label)) {
    return "внедрение стартовой страницы";
  }
  return label;
}

function formatParts(parts) {
  return parts.map(({value, label}, i) =>
    (!i && value > 0 ? "+" : "") + String(value / 100).replace(".", ",") + " - " + label
  ).join(" ; ");
}

function paymentComment(parts) {
  const full = formatParts(parts);
  if (full.length <= commentLimit) return full;

  const compact = [];
  const topics = new Set();
  let projects;
  for (const part of parts) {
    const {value, label, kind} = part;
    if (kind === "extra") {
      const brief = briefReason(label);
      if (brief !== label) {
        compact.push({...part, label: brief});
        continue;
      }
      const matches = [];
      if (/оптимизац|оптимизир/iu.test(label)) matches.push("оптимизация");
      if (/автоматизац|автоматизир/iu.test(label)) matches.push("автоматизация");
      if (/внедрени|внедрил/iu.test(label)) matches.push("внедрение решений");
      if (matches.length) {
        if (!projects) {
          projects = {value: 0, label: ""};
          compact.push(projects);
        }
        projects.value += value;
        for (const topic of matches) topics.add(topic);
        continue;
      }
    }
    compact.push({...part});
  }
  if (projects) {
    if (topics.has("оптимизация") && topics.has("автоматизация")) {
      projects.label = "оптимизация и автоматизация";
    } else {
      projects.label = [...topics].join(" и ");
    }
  }
  let result = formatParts(compact);
  if (result.length <= commentLimit) return result;

  // Сначала сокращаем наиболее длинные основания, оставляя суммы целиком.
  for (const part of [...compact].sort((a,b) => b.label.length - a.label.length)) {
    if (part.label.length <= 24) break;
    if (part === projects) continue;
    const target = Math.max(24, part.label.length - (result.length - commentLimit));
    part.label = shorten(part.label, target, "доплата");
    result = formatParts(compact);
    if (result.length <= commentLimit) return result;
  }

  // Даже при большом числе выплат смены и SLA остаются в начале строки.
  if (projects) {
    compact.splice(compact.indexOf(projects), 1);
    const firstItem = compact.findIndex(part => part.kind);
    compact.splice(firstItem < 0 ? compact.length : firstItem, 0, projects);
  }
  let rest = 0;
  while (compact.length) {
    rest += compact.pop().value;
    result = formatParts([...compact, {value: rest, label: "прочие доплаты"}]);
    if (result.length <= commentLimit) return result;
  }
  throw new Error("Не удалось сократить комментарий для 1С");
}

export function rowsFor1C(snapshot, calculate) {
  const rows = [headers];
  const people = new Set(snapshot.people.map(p => p.id));
  const items = snapshot.items.filter(x => x.included !== false);
  if (items.some(x => !people.has(x.employee))) throw new Error("У начисления нет получателя");
  for (const p of snapshot.people) {
    const name = p.scheduleName?.trim() || p.name;
    const c = calculate(p, snapshot);
    if (!c.complete) throw new Error(name + " — неполный расчёт");
    if (cents(c.kpi)) {
      const metrics = c.pct == null ? [null, null, null, null] : [100, c.pct, c.pct / 100, 1];
      rows.push([name, "KPI (тех.поддержка)", ...metrics, null, c.kpi, shorten(p.kpi_reason || "", commentLimit, "премия KPI")]);
    }
    const parts = [];
    let sum = 0;
    function add(amount, label, kind) {
      const value = cents(amount);
      if (!value) return;
      if (!label) throw new Error(name + " — нет основания доплаты");
      sum += value;
      parts.push({value, label, kind});
    }
    if (snapshot.rulesVersion === 2) {
      add(c.weekend, reason(p.weekend_reason) || "смены в вых. дни");
    } else {
      add(c.night, reason(p.night_reason) || "ночные смены");
      add(c.day, reason(p.day_reason) || "смены в вых. дни");
    }
    add(c.sla, reason(p.sla_reason) || "SLA команды (" + String(snapshot.sla).replace(".", ",") + "%)");
    const own = items.filter(x => x.employee === p.id);
    for (const x of own.filter(x => x.kind !== "sale" && x.kind !== "tania")) add(Number(x.amount), itemReason(x), x.kind);
    for (const kind of ["sale", "tania"]) {
      const group = own.filter(x => x.kind === kind);
      const standard = group.filter(x => !x.textEdited);
      if (standard.length) add(standard.reduce((s,x) => s + cents(Number(x.amount)), 0) / 100, itemReason(standard[0]));
      for (const x of group.filter(x => x.textEdited)) add(Number(x.amount), itemReason(x), x.kind);
    }
    if (sum + cents(c.kpi) !== cents(c.total)) throw new Error(name + " — сумма не совпадает с итогом");
    if (sum) rows.push([name, extraLabel, null, null, null, null, null, sum / 100, paymentComment(parts)]);
  }
  if (rows.length === 1) throw new Error("В опубликованных итогах нет ненулевых выплат");
  return rows;
}

// Минимальный ZIP без сжатия для шести небольших частей OOXML.
function archive(files) {
  const encoder = new TextEncoder();
  const local = [], central = [];
  let offset = 0;
  const u16 = n => [n & 255, (n >>> 8) & 255];
  const u32 = n => [...u16(n), ...u16(n >>> 16)];
  for (const [path, content] of Object.entries(files)) {
    const name = encoder.encode(path), bytes = encoder.encode(content);
    let crc = -1;
    for (const byte of bytes) {
      crc ^= byte;
      for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    const header = [20,0, 0,0, 0,0, 0,0, 33,0, ...u32(~crc), ...u32(bytes.length), ...u32(bytes.length), ...u16(name.length), 0,0];
    const record = Uint8Array.from([80,75,3,4, ...header, ...name]);
    local.push(record, bytes);
    central.push(Uint8Array.from([80,75,1,2, 20,0, ...header, 0,0, 0,0, 0,0, 0,0,0,0, ...u32(offset), ...name]));
    offset += record.length + bytes.length;
  }
  const size = central.reduce((s,b) => s + b.length, 0);
  const end = Uint8Array.from([80,75,5,6, 0,0,0,0, ...u16(central.length), ...u16(central.length), ...u32(size), ...u32(offset), 0,0]);
  return new Blob([...local, ...central, end], {type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"});
}

const ns = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const types = "application/vnd.openxmlformats-officedocument.spreadsheetml.";
const relationships = parts => '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  parts.map(([kind,path],i) => '<Relationship Id="rId'+(i+1)+'" Type="'+rel+'/'+kind+'" Target="'+path+'"/>').join("") + '</Relationships>';

function cell(value, i, j) {
  if (value == null) return "";
  const style = i === 1 ? 1 : j === 4 ? 2 : j === 7 ? 3 : 0;
  const start = '<c r="' + "ABCDEFGHI"[j] + i + '" s="' + style + '"';
  if (typeof value === "number") return start + '><v>' + value + '</v></c>';
  if (value.length > 32767) throw new Error("Слишком длинный комментарий для Excel в строке " + i);
  const safe = value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
  return start + ' t="inlineStr"><is><t xml:space="preserve">' + safe + '</t></is></c>';
}

export function workbook(rows, month) {
  if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(month)) throw new Error("Выберите месяц");
  const widths = [42,59,10,10,17,17,22,19,100];
  const cols = widths.map((w,i) => '<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+w+'" customWidth="1"/>').join("");
  const lines = rows.map((row,i) => {
    const height = i ? Math.min(405, 22 * Math.ceil(((row[8] || "").length + 1) / 76)) : 28;
    return '<row r="'+(i+1)+'" ht="'+height+'" customHeight="1">'+row.map((v,j) => cell(v,i+1,j)).join("")+'</row>';
  });
  const formats = [0,0,9,4].map((fmt,i) => '<xf numFmtId="'+fmt+'" fontId="'+Number(i===1)+'" fillId="'+(i===1?2:0)+'" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>').join("");
  return archive({
    "[Content_Types].xml": '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="'+types+'sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="'+types+'worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="'+types+'styles+xml"/></Types>',
    "_rels/.rels": relationships([["officeDocument","xl/workbook.xml"]]),
    "xl/workbook.xml": '<workbook xmlns="'+ns+'" xmlns:r="'+rel+'"><sheets><sheet name="'+month+'" sheetId="1" r:id="rId1"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels": relationships([["worksheet","worksheets/sheet1.xml"],["styles","styles.xml"]]),
    "xl/styles.xml": '<styleSheet xmlns="'+ns+'"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF204463"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4">'+formats+'</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>',
    "xl/worksheets/sheet1.xml": '<worksheet xmlns="'+ns+'"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>'+cols+'</cols><sheetData>'+lines.join("")+'</sheetData><autoFilter ref="A1:I'+rows.length+'"/><pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>'
  });
}
