// Reads NWEA MAP Growth exports, in either of the two forms a school can have them:
//   - the reports: Achievement Status and Growth (ASG) CSV files and Class Profile CSV files;
//   - the Comprehensive Data File from the Data Export Scheduler: AssessmentResults.csv (the results, with the
//     instructional area scores and the growth projections), StudentsBySchool.csv (names and grades) and
//     ClassAssignments.csv (classes). The Combined Data File, which carries names and results in one file, is
//     read by the same rules.
// Follows the same reading rules as the teacher MAP dashboard:
//   - headers are matched ignoring case, spaces and punctuation
//   - the subject comes from Course (Reading, Language Usage, Math K-12, Science K-12), then Subject
//   - only Growth tests are used: screening tests are left out
//   - rows for the same student and subject, from whichever files, are folded into one record
// One difference, on purpose: in a growth export (two windows per row) a student with no End score
// is treated as not tested this window. The start-of-year score is never reported as the current result.
// A data export can cover a whole district, so a file is read once, row by row, keeping only the columns used
// here. Date of birth, gender and ethnic group are in StudentsBySchool.csv and are never read.
// Pure functions, no dependencies. Works in the browser (ES module) and in Node.

const clean = (v) => (v === null || v === undefined ? '' : String(v).trim());
const normKey = (v) => clean(v).toLowerCase().replace(/[^a-z0-9]/g, '');
const BLANK = /^(n\/?a|null|none|-+|\*+|missing)?$/i;
const num = (v) => { const t = clean(v).replace('%', ''); if (BLANK.test(t)) return null; const n = Number(t); return Number.isFinite(n) ? n : null; };

const ALIASES = {
  studentid: 'id', studentnumber: 'id',
  studentlastname: 'last', lastname: 'last', studentfirstname: 'first', firstname: 'first', studentname: 'fullName',
  studentgrade: 'grade', grade: 'grade', gradelevel: 'grade',
  classname: 'className', classsection: 'className', section: 'className',
  teacher: 'teacher', teachername: 'teacher', instructorname: 'teacher', instructor: 'teacher',
  schoolname: 'school', school: 'school',
  termtested: 'term', term: 'term', termname: 'term',
  growthcomparisonperiod: 'comparison', comparisonperiod: 'comparison',
  subject: 'subject', course: 'course', coursename: 'course', testname: 'testName', status: 'status',
  testdate: 'startDate', startrit: 'startRIT', startpercentile: 'startPct',
  endtestdate: 'endDate', datetested: 'endDate', endrit: 'endRIT', ritscore: 'endRIT', testritscore: 'endRIT',
  endpercentile: 'endPct', achievementpercentile: 'endPct', testpercentile: 'endPct',
  projectedrit: 'projRIT', projectedgrowth: 'projGrowth', observedgrowth: 'obsGrowth',
  // The data exports: one test per row, so its date and score are this window's.
  teststartdate: 'endDate', growthmeasureyn: 'growthTest',
};
const AREA = [[/^(?:instructionalarea|goal)(\d+)name$/, 'areaName'], [/^(?:instructionalarea|goal)(\d+)(?:rit|ritscore|score)$/, 'areaRIT']];

// The growth periods a data export projects for, by the season of the test: the rest of the same school year.
// [the export's name for the period, the season it ends in].
const PERIODS_AHEAD = { fall: [['falltospring', 'spring'], ['falltowinter', 'winter']], winter: [['wintertospring', 'spring']] };
const PERIOD_COLUMN = /^(?:typical(?:fall|winter)to(?:winter|spring)growth|(?:fall|winter)to(?:winter|spring)(?:projected|observed)growth)$/;
// Every column this file reads. A row keeps these and drops the rest, which in a data export is most of them.
const USED = new Set([...Object.values(ALIASES)]);
const isUsed = (key) => USED.has(key) || /^area(?:Name|RIT)\d+$/.test(key) || PERIOD_COLUMN.test(key);

function mapHeader(h) {
  const k = normKey(h);
  if (ALIASES[k]) return ALIASES[k];
  for (const [re, name] of AREA) { const m = k.match(re); if (m) return name + m[1]; }
  return k;
}

/**
 * Reads CSV text one row at a time. Returns a function that gives the next row that is not blank, as its cells,
 * or null at the end. A cell of a column that is not wanted comes back empty without being copied, which is what
 * keeps a 150 column data export cheap to read. Quotes work as in the reports: a quoted cell may hold the
 * delimiter or a line break, and two quotes inside one stand for a quote.
 */
function rowReader(input, delimiter) {
  const D = delimiter.charCodeAt(0);
  const n = input.length;
  let i = 0;
  function next(wanted) {
    while (i < n) {
      const cells = [];
      let any = false;
      for (;;) {
        const keep = !wanted || wanted[cells.length];
        let k = i, quoted = false;
        while (k < n) {
          const c = input.charCodeAt(k);
          if (c === D || c === 10 || c === 13) break;
          if (c === 34) { quoted = true; break; }
          k += 1;
        }
        let cell = '';
        if (quoted) {
          let q = false;
          cell = input.slice(i, k);
          while (k < n) {
            const c = input.charCodeAt(k);
            if (c === 34) {
              if (q && input.charCodeAt(k + 1) === 34) { cell += '"'; k += 2; } else { q = !q; k += 1; }
              continue;
            }
            if (!q && (c === D || c === 10 || c === 13)) break;
            let m = k + 1;
            while (m < n) {
              const d = input.charCodeAt(m);
              if (d === 34 || (!q && (d === D || d === 10 || d === 13))) break;
              m += 1;
            }
            cell += input.slice(k, m);
            k = m;
          }
          if (!any && cell.trim() !== '') any = true;
          if (!keep) cell = '';
        } else if (keep) {
          cell = input.slice(i, k);
          if (!any && cell.trim() !== '') any = true;
        } else if (!any) {
          for (let m = i; m < k; m += 1) if (input.charCodeAt(m) > 32) { any = true; break; }
        }
        cells.push(cell);
        if (k >= n) { i = n; break; }
        const c = input.charCodeAt(k);
        if (c === D) {
          i = k + 1;
          if (i >= n) { cells.push(''); break; }
          continue;
        }
        i = c === 13 && input.charCodeAt(k + 1) === 10 ? k + 2 : k + 1;
        break;
      }
      if (any) return cells;
    }
    return null;
  }
  // How far through the text the reader is, from 0 to 1.
  next.progress = () => (n ? i / n : 1);
  return next;
}

/**
 * Opens CSV text (comma, semicolon or tab; quoted cells; BOM): reads the heading row and gives back
 * { headers, rawHeaders, each(keep, onRow), walk(keep) }. headers are the mapped keys; each() hands on every row
 * as an object holding the columns keep(key) says yes to, or every column when keep is not given.
 */
function openCSV(text) {
  let input = String(text || '');
  if (input.charCodeAt(0) === 0xFEFF) input = input.slice(1);
  let first = '';
  for (let at = 0; at < input.length && !first;) {
    let end = input.indexOf('\n', at);
    if (end === -1) end = input.length;
    const line = input.slice(at, end);
    if (line.trim() !== '') first = line;
    at = end + 1;
  }
  let delimiter = ',', best = 0;
  for (const d of [',', ';', '\t']) {
    let count = 0, q = false;
    for (const ch of first) { if (ch === '"') q = !q; else if (ch === d && !q) count += 1; }
    if (count > best) { best = count; delimiter = d; }
  }
  const next = rowReader(input, delimiter);
  const head = next(null);
  if (!head) return { headers: [], rawHeaders: [], each() {}, walk: () => ({ step: () => false, progress: () => 1 }) };
  const rawHeaders = head.map(clean);
  const seen = new Set();
  const headers = rawHeaders.map((h) => { const k = mapHeader(h); if (!k || seen.has(k)) return ''; seen.add(k); return k; });
  // walk(keep) reads the rows a batch at a time: step(max, onRow) hands on up to max rows and says whether more are
  // left, so the page can draw between batches of a large file.
  const walk = (keep) => {
    const wanted = headers.map((h) => Boolean(h) && (!keep || keep(h)));
    const columns = [];
    wanted.forEach((yes, c) => { if (yes) columns.push(c); });
    let line = 1, done = false;
    return {
      step(max, onRow) {
        for (let count = 0; !done && count < max; count += 1) {
          const cells = next(wanted);
          if (!cells) { done = true; break; }
          line += 1;
          const r = { _row: line };
          for (const c of columns) r[headers[c]] = clean(cells[c]);
          onRow(r);
        }
        return !done;
      },
      progress: () => (done ? 1 : next.progress()),
    };
  };
  return { headers, rawHeaders, walk, each(keep, onRow) { walk(keep).step(Infinity, onRow); } };
}

/** Parse CSV text (comma, semicolon or tab; quoted cells; BOM). Returns { headers, rows } with mapped header keys. */
export function parseCSV(text) {
  const table = openCSV(text);
  const rows = [];
  table.each(null, (r) => rows.push(r));
  return { headers: table.headers, rawHeaders: table.rawHeaders, rows };
}

export function subjectKey(course, subject) {
  const pick = (v) => {
    const s = clean(v).toLowerCase();
    if (!s) return null;
    if (s.includes('language usage') || s === 'language') return 'eng_lang';
    if (s.includes('reading')) return 'eng_read';
    if (s.includes('math')) return 'math';
    if (s.includes('science')) return 'sci';
    return null;
  };
  return pick(course) || pick(subject);
}

// "Fall 2026-2027", "Fall 2026-2027 (Most Recent)", "Spring 2027" -> { season, order, startYear, label }
export function parseTerm(text) {
  const t = clean(text).replace(/\s*\([^)]*\)\s*$/, '');
  const m = t.match(/^(fall|autumn|winter|spring|summer)\s+(\d{4})(?:\s*[-–/]\s*(\d{2,4}))?$/i);
  if (!m) return null;
  const season = m[1].toLowerCase() === 'autumn' ? 'fall' : m[1].toLowerCase();
  const order = { fall: 0, winter: 1, spring: 2, summer: 3 }[season];
  const y1 = Number(m[2]);
  const ranged = Boolean(m[3]);
  const startYear = ranged || season === 'fall' ? y1 : y1 - 1;
  const cap = season[0].toUpperCase() + season.slice(1);
  const label = season === 'fall' ? `Fall ${startYear}` : season === 'winter' ? `Winter ${startYear}-${startYear + 1}` : `${cap} ${startYear + 1}`;
  return { season, order, startYear, label, key: `${startYear}-${order}` };
}

// "9/21/26", "04/18/2026" (month first, as NWEA writes them) or "2026-04-18" -> sortable number, or 0
function dateValue(v) {
  const t = clean(v);
  let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return +m[1] * 10000 + +m[2] * 100 + +m[3];
  m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (m) return (+m[3] < 100 ? 2000 + +m[3] : +m[3]) * 10000 + +m[1] * 100 + +m[2];
  return 0;
}

const PARTICLES = new Set(['bin', 'bint', 'ibn', 'van', 'von', 'de', 'da', 'di', 'del', 'la', 'le']);
function properCase(value) {
  return clean(value).split(/\s+/).filter(Boolean).map((w, i) => {
    const letters = w.replace(/[^\p{L}]/gu, '');
    if (!letters || (letters !== letters.toUpperCase() && letters !== letters.toLowerCase())) return w; // already mixed case
    const low = w.toLowerCase();
    if (i > 0 && PARTICLES.has(low)) return low;
    return low.replace(/(^|[-'’])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());
  }).join(' ');
}
function studentName(r) {
  if (r.first || r.last) return properCase(`${r.first || ''} ${r.last || ''}`);
  const full = clean(r.fullName);
  const m = full.match(/^([^,]+),\s*(.+)$/); // "Last, First"
  return properCase(m ? `${m[2]} ${m[1]}` : full);
}

const isScreening = (r) => (r.testName ? /\bscreen(ing|er)\b/i.test(r.testName) : /\bscreening\b/i.test(r.status || ''));
const isInvalid = (r) => /\b(not\s*valid|invalid|terminated|suspended|incomplete|abandoned)\b/i.test(r.status || '');
const mostCommon = (values) => {
  const counts = new Map();
  values.filter((v) => v !== null && v !== undefined && v !== '').forEach((v) => counts.set(v, (counts.get(v) || 0) + 1));
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
};

/** Same student ID whether Excel kept it as text, a number or with leading zeros. */
export function normaliseId(v) {
  const t = clean(v).replace(/\.0+$/, '').replace(/^0+(?=.)/, '');
  return t.toUpperCase();
}

const YES = /^(true|yes|y|1)$/i;
const NO = /^(false|no|n|0)$/i;
const natural = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const termLabel = (season, startYear) => (season === 'fall' ? `Fall ${startYear}` : season === 'winter' ? `Winter ${startYear}-${startYear + 1}` : `${season[0].toUpperCase()}${season.slice(1)} ${startYear + 1}`);
const later = (a, b) => (a.startYear - b.startYear) || (a.order - b.order);

// A long piece cut from a file's text would keep the whole text in memory for as long as it is held. This copies it.
const own = (v) => { const t = clean(v); return t.length < 13 ? t : (` ${t}`).slice(1); };

/**
 * The growth goal in a data export: NWEA's typical growth from this test to the end of the school year (to winter
 * if the export gives no spring figure). A spring test has no goal left in its year, as in the reports.
 */
function goalAhead(r, term, rit) {
  if (!term || rit === null) return null;
  for (const [period, endSeason] of PERIODS_AHEAD[term.season] || []) {
    let growth = num(r[`typical${period}growth`]);
    // Some exports give the projection under the growth summary's name, before there is growth to observe.
    if (growth === null && num(r[`${period}observedgrowth`]) === null) growth = num(r[`${period}projectedgrowth`]);
    if (growth === null) continue;
    const projected = Math.round(rit + growth);
    if (projected > 0) return { rit: projected, growth: projected - Math.round(rit), by: termLabel(endSeason, term.startYear) };
  }
  return null;
}

// Reading one export file, as a job that can be done a batch of rows at a time.
// Returns { step(max) -> whether rows are left, progress() -> 0 to 1, finish() -> the file as read }.
function startRead(f) {
  const table = openCSV(f.text);
  const has = (k) => table.headers.includes(k);
  const raw = new Set(table.rawHeaders.map(normKey));
  const scored = has('startRIT') || has('startPct') || has('endRIT') || has('endPct');
  const kind = !has('id') ? null
    : raw.has('testritscore') && has('term') ? 'results'
    : has('areaName1') || (has('testName') && has('endPct') && !has('startRIT')) ? 'class_profile'
    : scored ? 'asg'
    : has('first') || has('last') || has('fullName') ? 'students'
    : has('className') ? 'classes'
    : raw.has('accommodations') || raw.has('accommodationcategory') || raw.has('program') ? 'not_needed'
    : null;
  const out = { name: f.name, kind: kind || 'not_recognised', rows_used: 0, records: [], people: [], placements: [], warnings: [] };
  const nothing = { step: () => false, progress: () => 1, finish: () => out };
  if (!kind) { out.warnings.push(`${f.name}: not recognised as a MAP Growth export, so it was not used`); return nothing; }
  if (kind === 'not_needed') return nothing;

  const pool = new Map();
  const shared = (v) => { const t = clean(v); let s = pool.get(t); if (s === undefined) { s = own(t); pool.set(t, s); } return s; };
  const terms = new Map();
  const termOf = (v) => { const t = clean(v); if (!terms.has(t)) terms.set(t, parseTerm(t)); return terms.get(t); };

  if (kind === 'students' || kind === 'classes') {
    const walk = table.walk(isUsed);
    const readRow = (r) => {
      if (!r.id) return;
      const id = own(normaliseId(r.id)), term = termOf(r.term), school = shared(r.school);
      const name = studentName(r), grade = shared(r.grade);
      if (name || grade) out.people.push({ id, name: own(name), grade, school, term });
      if (r.className) out.placements.push({ id, className: shared(r.className), teacher: shared(r.teacher), school, term });
      out.rows_used += 1;
    };
    return { step: (max) => walk.step(max, readRow), progress: walk.progress, finish: () => out };
  }

  // A growth export carries two windows per row. If any row has an End score, End is this file's current window.
  // So a report is looked at whole before a row is read. The data export has one test per row and needs no look.
  let usesEnd = true;
  let screening = 0, otherSubject = 0, noScore = 0;
  const readRow = (r) => {
    if (!r.id) return;
    if (isScreening(r)) { screening += 1; return; }
    const key = subjectKey(r.course, r.subject);
    if (!key) { otherSubject += 1; return; }
    const pct = usesEnd ? num(r.endPct) : num(r.startPct);
    const rit = usesEnd ? num(r.endRIT) : num(r.startRIT);
    if (isInvalid(r) || (pct === null && rit === null)) { noScore += 1; return; }
    const areas = [];
    for (let i = 1; i <= 12; i += 1) {
      const name = clean(r[`areaName${i}`]); const aRit = num(r[`areaRIT${i}`]);
      if (name && !BLANK.test(name) && aRit !== null) areas.push({ name: shared(name), rit: aRit });
    }
    const comparisonEnd = clean(r.comparison).split(/\s+-\s+/)[1];
    const term = termOf(r.term) || (usesEnd && termOf(comparisonEnd)) || null;
    // The growth goal: NWEA's projection for a student who starts at this score. In a report it lies ahead only
    // when this row's score is the start of the comparison period (no End score yet).
    let goal = null;
    if (kind === 'results') goal = goalAhead(r, term, rit);
    else if (kind === 'asg' && !usesEnd && rit !== null) {
      const projected = num(r.projRIT) !== null ? num(r.projRIT) : num(r.projGrowth) !== null ? rit + num(r.projGrowth) : null;
      const end = parseTerm(comparisonEnd);
      if (projected !== null && projected > 0) goal = { rit: Math.round(projected), growth: Math.round(projected) - Math.round(rit), by: end ? end.label : '' };
    }
    out.records.push({
      id: own(normaliseId(r.id)), rawId: own(r.id), name: own(studentName(r)), grade: shared(r.grade), className: shared(r.className),
      teacher: shared(r.teacher), school: shared(r.school), term,
      key, pct: pct === null ? null : Math.round(pct), rit, date: dateValue(usesEnd ? r.endDate || r.startDate : r.startDate || r.endDate),
      areas, kind, file: f.name, goal,
      // Whether NWEA counts this test towards growth, when a student sat the subject more than once: 1 yes, -1 no, 0 not said.
      growthTest: YES.test(r.growthTest || '') ? 1 : NO.test(r.growthTest || '') ? -1 : 0,
    });
    out.rows_used += 1;
  };
  let finished = false;
  const finish = () => {
    if (finished) return out;
    finished = true;
    if (screening) out.warnings.push(`${f.name}: ${screening} screening test row(s) left out (only Growth tests are used)`);
    if (otherSubject) out.warnings.push(`${f.name}: ${otherSubject} row(s) in a subject other than Reading, Language Usage, Mathematics or Science were not used`);
    if (noScore) out.warnings.push(`${f.name}: ${noScore} row(s) with no valid score this window were not used`);
    return out;
  };
  if (kind === 'results') {
    const walk = table.walk(isUsed);
    return { step: (max) => walk.step(max, readRow), progress: walk.progress, finish };
  }
  let waiting = true;
  return {
    step() {
      if (!waiting) return false;
      waiting = false;
      const rows = [];
      table.each(isUsed, (r) => rows.push(r));
      usesEnd = kind !== 'asg' || rows.some((r) => num(r.endRIT) !== null || num(r.endPct) !== null);
      rows.forEach(readRow);
      return false;
    },
    progress: () => (waiting ? 0 : 1),
    finish,
  };
}

/**
 * Read one export file. f: { name, text }. Returns the file as this module holds it, with the text let go:
 * { name, kind, rows_used, records, people, placements, warnings }.
 * kind: 'asg', 'class_profile', 'results' (AssessmentResults.csv, or a Combined Data File), 'students'
 * (StudentsBySchool.csv), 'classes' (ClassAssignments.csv), 'not_needed' (another file of the export, such as the
 * accommodations) or 'not_recognised'.
 */
export function readNweaFile(f) {
  const job = startRead(f);
  job.step(Infinity);
  return job.finish();
}

/**
 * The same, a batch of rows at a time, for a page that should keep drawing while a large export is read.
 * Returns { step() -> whether rows are left, progress() -> 0 to 1, finish() -> the file as readNweaFile gives it }.
 */
export function readNweaFileInSteps(f, rowsPerStep = 3000) {
  const job = startRead(f);
  return { step: () => job.step(rowsPerStep), progress: job.progress, finish: job.finish };
}

// The entry of a student list or class list that fits best: this window and this school, then this window, then
// this school, then the newest there is.
function bestEntries(entries, window, schoolKey) {
  if (!entries || !entries.length) return [];
  const score = (e) => (window && e.term && e.term.key === window.key ? 2 : 0) + (schoolKey && e.school && normKey(e.school) === schoolKey ? 1 : 0);
  const top = Math.max(...entries.map(score));
  const fits = entries.filter((e) => score(e) === top);
  const newest = fits.map((e) => e.term).filter(Boolean).sort(later).pop();
  return newest ? fits.filter((e) => !e.term || e.term.key === newest.key) : fits;
}

/**
 * Read any number of export files together: ASG and Class Profile reports, the files of a Comprehensive Data
 * File, or a mix.
 * files: [{ name, text }], or files already read by readNweaFile (which is how the page avoids reading a large
 * export twice).
 * options.school: when the files hold more than one school, the one to make letters for.
 * Returns {
 *   students: [{ student_id, student_name, grade, class, classes, teacher, school, subjects: { eng_read: { percentile, rit, areas: [{name, rit}], sources: ['asg','class_profile','results'], goal: { rit, growth, by } | null }, ... } }],
 *   school_name, window_label, schools: [{ name, students }], school_chosen,
 *   files: [{ name, kind, rows_used }], warnings: [string]
 * }
 * A student in more than one class in a class list has class '' and every class in classes, for the school marks
 * file to settle.
 */
export function readNweaFiles(files, options = {}) {
  const read = files.map((f) => (Array.isArray(f.records) ? f : readNweaFile(f)));
  const warnings = [];
  const fileInfo = [];
  let records = [];
  const people = new Map();
  const placements = new Map();
  const file = (map, e) => { const list = map.get(e.id); if (list) list.push(e); else map.set(e.id, [e]); };
  for (const f of read) {
    fileInfo.push({ name: f.name, kind: f.kind, rows_used: f.rows_used });
    for (const w of f.warnings) warnings.push(w);
    for (const r of f.records) records.push(r);
    for (const p of f.people) file(people, p);
    for (const p of f.placements) file(placements, p);
  }

  // One window only. The newest term in the ASG files or the data export wins (or in the Class Profiles if there is neither).
  const newest = (pool) => { let best = null; for (const r of pool) if (r.term && (!best || later(r.term, best) > 0)) best = r.term; return best; };
  const window = newest(records.filter((r) => r.kind === 'asg' || r.kind === 'results')) || newest(records);
  if (window) {
    const other = records.filter((r) => r.term && r.term.key !== window.key);
    if (other.length) {
      const labels = [...new Set(other.map((r) => r.term.label))].join(', ');
      warnings.push(`${other.length} row(s) from another window (${labels}) were not used. Letters are for ${window.label} only`);
      records = records.filter((r) => !r.term || r.term.key === window.key);
    }
  }

  // A data export can hold a whole district. Letters are for one school.
  const keys = new Map();
  const schoolKey = (name) => { if (!name) return ''; let k = keys.get(name); if (k === undefined) { k = normKey(name); keys.set(name, k); } return k; };
  const tally = new Map();
  for (const r of records) {
    const k = schoolKey(r.school);
    if (!k) continue;
    let entry = tally.get(k);
    if (!entry) { entry = { name: r.school, ids: new Set() }; tally.set(k, entry); }
    entry.ids.add(r.id);
  }
  const schools = [...tally.values()].map((s) => ({ name: s.name, students: s.ids.size })).sort((a, b) => b.students - a.students || a.name.localeCompare(b.name));
  const chosen = options.school ? schools.find((s) => schoolKey(s.name) === normKey(options.school)) || null : null;
  if (chosen) {
    const k = schoolKey(chosen.name);
    records = records.filter((r) => !r.school || schoolKey(r.school) === k);
  }

  const byStudent = new Map();
  for (const r of records) {
    if (!byStudent.has(r.id)) byStudent.set(r.id, []);
    byStudent.get(r.id).push(r);
  }
  const students = [];
  let resat = 0, nameless = 0, manyClasses = 0;
  for (const [id, recs] of byStudent) {
    const subjects = {};
    let sawResit = false;
    for (const key of ['eng_read', 'eng_lang', 'math', 'sci']) {
      const mine = recs.filter((r) => r.key === key);
      if (!mine.length) continue;
      // Prefer a row with a percentile, then the test NWEA counts towards growth, then the latest test, then the ASG row.
      const ranked = [...mine].sort((a, b) => (b.pct !== null) - (a.pct !== null) || b.growthTest - a.growthTest || b.date - a.date || (b.kind === 'asg') - (a.kind === 'asg'));
      const main = ranked[0];
      // In a data export two rows for a subject are two sittings. That is said once for the school, not per student,
      // and only the sitting that is used is held against what the reports say.
      const sittings = ranked.filter((r) => r.kind === 'results');
      if (new Set(sittings.map((r) => `${r.date}:${r.rit}:${r.pct}`)).size > 1) sawResit = true;
      const compared = [...mine.filter((r) => r.kind !== 'results'), ...sittings.slice(0, 1)];
      const pcts = [...new Set(compared.filter((r) => r.pct !== null).map((r) => r.pct))].sort((a, b) => a - b);
      if (pcts.length > 1) warnings.push(`${main.name || mostCommon(recs.map((r) => r.name)) || 'Student'} (${main.rawId}): files disagree on the ${key} percentile (${pcts.join(', ')}). Used ${main.pct} from ${main.file}`);
      const withAreas = ranked.find((r) => r.areas.length);
      const withGoal = ranked.find((r) => r.goal);
      subjects[key] = {
        percentile: main.pct, rit: main.rit, areas: withAreas ? withAreas.areas : [], sources: [...new Set(mine.map((r) => r.kind))],
        goal: withGoal ? withGoal.goal : null,
      };
    }
    if (sawResit) resat += 1;
    const asg = recs.filter((r) => r.kind === 'asg');
    const pool = asg.length ? asg : recs;
    const school = mostCommon(recs.map((r) => r.school));
    const person = bestEntries(people.get(id), window, schoolKey(school))[0];
    const name = mostCommon(recs.map((r) => r.name)) || (person ? person.name : '');
    const reported = mostCommon(pool.map((r) => r.className));
    const placed = reported ? [] : bestEntries(placements.get(id), window, schoolKey(school));
    const classes = reported ? [reported] : [...new Set(placed.map((p) => p.className))].sort(natural.compare);
    const teacher = reported ? mostCommon(pool.map((r) => r.teacher)) : (placed.find((p) => p.className === classes[0]) || { teacher: '' }).teacher;
    if (!name && recs.some((r) => r.kind === 'results')) nameless += 1;
    if (classes.length > 1) manyClasses += 1;
    students.push({
      student_id: recs[0].rawId, id_key: id, student_name: name, grade: mostCommon(recs.map((r) => r.grade)) || (person ? person.grade : ''),
      class: classes.length === 1 ? classes[0] : '', classes, teacher, school, subjects,
    });
  }
  students.sort((a, b) => a.student_name.localeCompare(b.student_name));
  if (resat) warnings.push(`${resat} student(s) sat a subject more than once in ${window ? window.label : 'this window'}. The test NWEA counts towards growth was used, or else the latest`);
  if (nameless) {
    warnings.push(read.some((f) => f.kind === 'students')
      ? `${nameless} student(s) with results are not in the student list for ${window ? window.label : 'this window'}, so their names and grades are taken from the school marks file`
      : 'These results carry no student names. Add StudentsBySchool.csv from the same export. Until then the names and grades in the school marks file are used');
  }
  if (manyClasses) warnings.push(`${manyClasses} student(s) are in more than one class in the class list. Each is printed with the class named in the school marks file, or else with their first class by name`);
  return {
    students, school_name: chosen ? chosen.name : mostCommon(records.map((r) => r.school)), window_label: window ? window.label : '',
    schools, school_chosen: chosen ? chosen.name : '', files: fileInfo, warnings,
  };
}
