// Reads NWEA MAP Growth exports: Achievement Status and Growth (ASG) CSV files and Class Profile CSV files.
// Follows the same reading rules as the teacher MAP dashboard:
//   - headers are matched ignoring case, spaces and punctuation
//   - the subject comes from Course (Reading, Language Usage, Math K-12, Science K-12), then Subject
//   - only Growth tests are used: screening tests are left out
//   - an ASG row and a Class Profile row for the same student and subject are folded into one record
// One difference, on purpose: in a growth export (two windows per row) a student with no End score
// is treated as not tested this window. The start-of-year score is never reported as the current result.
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
};
const AREA = [[/^(?:instructionalarea|goal)(\d+)name$/, 'areaName'], [/^(?:instructionalarea|goal)(\d+)(?:rit|ritscore|score)$/, 'areaRIT']];

function mapHeader(h) {
  const k = normKey(h);
  if (ALIASES[k]) return ALIASES[k];
  for (const [re, name] of AREA) { const m = k.match(re); if (m) return name + m[1]; }
  return k;
}

/** Parse CSV text (comma, semicolon or tab; quoted cells; BOM). Returns { headers, rows } with mapped header keys. */
export function parseCSV(text) {
  const input = String(text || '').replace(/^﻿/, '');
  const first = input.split(/\r?\n/).find((l) => l.trim() !== '') || '';
  let delimiter = ',', best = 0;
  for (const d of [',', ';', '\t']) {
    let n = 0, q = false;
    for (const ch of first) { if (ch === '"') q = !q; else if (ch === d && !q) n += 1; }
    if (n > best) { best = n; delimiter = d; }
  }
  const grid = []; let row = [], value = '', q = false;
  const push = () => { row.push(value); value = ''; if (row.some((c) => c.trim() !== '')) grid.push(row); row = []; };
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i], next = input[i + 1];
    if (ch === '"') { if (q && next === '"') { value += '"'; i += 1; } else q = !q; continue; }
    if (ch === delimiter && !q) { row.push(value); value = ''; continue; }
    if ((ch === '\n' || ch === '\r') && !q) { if (ch === '\r' && next === '\n') i += 1; push(); continue; }
    value += ch;
  }
  if (value !== '' || row.length) push();
  if (!grid.length) return { headers: [], rawHeaders: [], rows: [] };
  const rawHeaders = grid.shift().map(clean);
  const seen = new Set();
  const headers = rawHeaders.map((h) => { const k = mapHeader(h); if (!k || seen.has(k)) return ''; seen.add(k); return k; });
  const rows = grid.map((cells, i) => {
    const r = { _row: i + 2 };
    headers.forEach((h, c) => { if (h) r[h] = clean(cells[c]); });
    return r;
  });
  return { headers, rawHeaders, rows };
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

/**
 * Read any number of ASG and Class Profile CSV files together.
 * files: [{ name, text }]
 * Returns {
 *   students: [{ student_id, student_name, grade, class, teacher, subjects: { eng_read: { percentile, rit, areas: [{name, rit}], sources: ['asg','class_profile'], goal: { rit, growth, by } | null }, ... } }],
 *   school_name, window_label, files: [{ name, kind, rows_used }], warnings: [string]
 * }
 */
export function readNweaFiles(files) {
  const warnings = [];
  const fileInfo = [];
  let records = [];
  for (const f of files) {
    const { headers, rows } = parseCSV(f.text);
    const has = (k) => headers.includes(k);
    const kind = has('areaName1') || (has('testName') && has('endPct') && !has('startRIT')) ? 'class_profile'
      : has('startRIT') || has('startPct') || has('endRIT') || has('endPct') ? 'asg' : null;
    if (!kind || !has('id')) {
      fileInfo.push({ name: f.name, kind: 'not_recognised', rows_used: 0 });
      warnings.push(`${f.name}: not recognised as an ASG or Class Profile CSV export, so it was not used`);
      continue;
    }
    // A growth export carries two windows per row. If any row has an End score, End is this file's current window.
    const usesEnd = kind === 'class_profile' || rows.some((r) => num(r.endRIT) !== null || num(r.endPct) !== null);
    let used = 0, screening = 0, otherSubject = 0, noScore = 0;
    for (const r of rows) {
      if (!clean(r.id)) continue;
      if (isScreening(r)) { screening += 1; continue; }
      const key = subjectKey(r.course, r.subject);
      if (!key) { otherSubject += 1; continue; }
      const pct = usesEnd ? num(r.endPct) : num(r.startPct);
      const rit = usesEnd ? num(r.endRIT) : num(r.startRIT);
      if (isInvalid(r) || (pct === null && rit === null)) { noScore += 1; continue; }
      const areas = [];
      for (let i = 1; i <= 12; i += 1) {
        const name = clean(r[`areaName${i}`]); const aRit = num(r[`areaRIT${i}`]);
        if (name && !BLANK.test(name) && aRit !== null) areas.push({ name, rit: aRit });
      }
      const comparisonEnd = clean(r.comparison).split(/\s+-\s+/)[1];
      // The growth goal: NWEA's projection for a student who starts at this score. It lies ahead only when this
      // row's score is the start of the comparison period (no End score yet).
      let goal = null;
      if (kind === 'asg' && !usesEnd && rit !== null) {
        const projected = num(r.projRIT) !== null ? num(r.projRIT) : num(r.projGrowth) !== null ? rit + num(r.projGrowth) : null;
        const end = parseTerm(comparisonEnd);
        if (projected !== null && projected > 0) goal = { rit: Math.round(projected), growth: Math.round(projected) - Math.round(rit), by: end ? end.label : '' };
      }
      records.push({
        id: normaliseId(r.id), rawId: clean(r.id), name: studentName(r), grade: clean(r.grade), className: clean(r.className),
        teacher: clean(r.teacher), school: clean(r.school), term: parseTerm(r.term) || (usesEnd && parseTerm(comparisonEnd)) || null,
        key, pct: pct === null ? null : Math.round(pct), rit, date: dateValue(usesEnd ? r.endDate || r.startDate : r.startDate || r.endDate),
        areas, kind, file: f.name, goal,
      });
      used += 1;
    }
    fileInfo.push({ name: f.name, kind, rows_used: used });
    if (screening) warnings.push(`${f.name}: ${screening} screening test row(s) left out (only Growth tests are used)`);
    if (otherSubject) warnings.push(`${f.name}: ${otherSubject} row(s) in a subject other than Reading, Language Usage, Mathematics or Science were not used`);
    if (noScore) warnings.push(`${f.name}: ${noScore} row(s) with no valid score this window were not used`);
  }

  // One window only. The newest term in the ASG files wins (or in the Class Profiles if there is no ASG file).
  const termPool = records.filter((r) => r.term && r.kind === 'asg').length ? records.filter((r) => r.term && r.kind === 'asg') : records.filter((r) => r.term);
  const window = termPool.map((r) => r.term).sort((a, b) => (b.startYear - a.startYear) || (b.order - a.order))[0] || null;
  if (window) {
    const other = records.filter((r) => r.term && r.term.key !== window.key);
    if (other.length) {
      const labels = [...new Set(other.map((r) => r.term.label))].join(', ');
      warnings.push(`${other.length} row(s) from another window (${labels}) were not used. Letters are for ${window.label} only`);
      records = records.filter((r) => !r.term || r.term.key === window.key);
    }
  }

  const byStudent = new Map();
  for (const r of records) {
    if (!byStudent.has(r.id)) byStudent.set(r.id, []);
    byStudent.get(r.id).push(r);
  }
  const students = [];
  for (const [id, recs] of byStudent) {
    const subjects = {};
    for (const key of ['eng_read', 'eng_lang', 'math', 'sci']) {
      const mine = recs.filter((r) => r.key === key);
      if (!mine.length) continue;
      // Prefer a row with a percentile, then the latest test, then the ASG row.
      const ranked = [...mine].sort((a, b) => (b.pct !== null) - (a.pct !== null) || b.date - a.date || (b.kind === 'asg') - (a.kind === 'asg'));
      const main = ranked[0];
      const pcts = [...new Set(mine.filter((r) => r.pct !== null).map((r) => r.pct))];
      if (pcts.length > 1) warnings.push(`${main.name} (${main.rawId}): files disagree on the ${key} percentile (${pcts.join(', ')}). Used ${main.pct} from ${main.file}`);
      const withAreas = ranked.find((r) => r.areas.length);
      const withGoal = ranked.find((r) => r.goal);
      subjects[key] = {
        percentile: main.pct, rit: main.rit, areas: withAreas ? withAreas.areas : [], sources: [...new Set(mine.map((r) => r.kind))],
        goal: withGoal ? withGoal.goal : null,
      };
    }
    const asg = recs.filter((r) => r.kind === 'asg');
    const pool = asg.length ? asg : recs;
    students.push({
      student_id: recs[0].rawId, id_key: id, student_name: mostCommon(recs.map((r) => r.name)), grade: mostCommon(recs.map((r) => r.grade)),
      class: mostCommon(pool.map((r) => r.className)), teacher: mostCommon(pool.map((r) => r.teacher)), subjects,
    });
  }
  students.sort((a, b) => a.student_name.localeCompare(b.student_name));
  return { students, school_name: mostCommon(records.map((r) => r.school)), window_label: window ? window.label : '', files: fileInfo, warnings };
}
