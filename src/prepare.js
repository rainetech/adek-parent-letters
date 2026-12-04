// Joins the three inputs (NWEA files, internal grades, optional teacher wording) into the rows that
// routing.js expects, drafts wording from the instructional areas in the MAP files, and routes everyone.
// Pure functions, no dependencies beyond routing.js and nwea.js.

import { routeAll, parseGrade, joinAnd } from './routing.js';
import { normaliseId } from './nwea.js';

const clean = (v) => (v === null || v === undefined ? '' : String(v).trim());
const normKey = (v) => clean(v).toLowerCase().replace(/[^a-z0-9]/g, '');

const GRADE_ALIASES = {
  student_id: ['studentid', 'id', 'studentnumber', 'studentno', 'esisid', 'esis'],
  student_name: ['studentname', 'name', 'fullname', 'student'],
  grade: ['grade', 'gradelevel', 'studentgrade', 'year'],
  class: ['class', 'classname', 'section', 'homeroom'],
  english_mark: ['englishmark', 'english', 'ela', 'englishlanguagearts', 'languagearts'],
  mathematics_mark: ['mathematicsmark', 'mathematics', 'math', 'maths', 'mathmark', 'mathsmark'],
  science_mark: ['sciencemark', 'science'],
};
const WORDING_FIELDS = ['strengths', 'skills_to_develop', 'learning_goals'];

function remap(rows, aliases) {
  if (!rows.length) return { rows: [], found: [] };
  const lookup = {};
  for (const [field, names] of Object.entries(aliases)) names.forEach((n) => { lookup[n] = field; });
  const headerMap = {};
  Object.keys(rows[0]).forEach((h) => { const f = lookup[normKey(h)]; if (f && !Object.values(headerMap).includes(f)) headerMap[h] = f; });
  return { found: Object.values(headerMap), rows: rows.map((r) => Object.fromEntries(Object.entries(headerMap).map(([h, f]) => [f, r[h]]))) };
}

/**
 * Internal grades. rows: array of objects keyed by the file's own column headings (from Excel or CSV).
 * Returns { grades: Map(id_key -> row), warnings, missing_columns }
 */
export function readGrades(rows) {
  const warnings = [];
  const { rows: mapped, found } = remap(rows, GRADE_ALIASES);
  const missing = ['student_id', 'english_mark', 'mathematics_mark', 'science_mark'].filter((c) => !found.includes(c));
  const grades = new Map();
  if (missing.includes('student_id')) return { grades, warnings, missing_columns: missing };
  mapped.forEach((r, i) => {
    const key = normaliseId(r.student_id);
    if (!key) return;
    if (grades.has(key)) warnings.push(`Internal grades row ${i + 2}: student ID ${clean(r.student_id)} appears more than once. The first row was used`);
    else grades.set(key, r);
  });
  return { grades, warnings, missing_columns: missing };
}

/** Optional teacher wording file: student_id, strengths, skills_to_develop, learning_goals. Returns Map(id_key -> row). */
export function readWording(rows) {
  const { rows: mapped } = remap(rows, {
    student_id: GRADE_ALIASES.student_id, strengths: ['strengths', 'strength'],
    skills_to_develop: ['skillstodevelop', 'skills', 'areastodevelop'], learning_goals: ['learninggoals', 'goals'],
  });
  const out = new Map();
  mapped.forEach((r) => { const key = normaliseId(r.student_id); if (key) out.set(key, r); });
  return out;
}

/** Build the rows routing.js expects. Students come from the NWEA files, plus anyone only in the grades file. */
export function buildRows(nwea, grades, wording, rules) {
  const rows = [];
  const noGrades = [];
  const noMap = [];
  const seen = new Set();
  for (const s of nwea.students) {
    seen.add(s.id_key);
    const g = grades.get(s.id_key);
    const w = wording.get(s.id_key) || {};
    // A data export added without its student list has no names or grades, and its class list can give a student
    // several classes. The school marks file settles both.
    const row = {
      student_id: s.student_id, student_name: s.student_name || clean(g && g.student_name), grade: clean(s.grade) === '' && g ? g.grade : s.grade,
      class: s.class || clean(g && g.class) || (s.classes && s.classes[0]) || '',
    };
    for (const sub of rules.subjects) {
      row[sub.pct_column] = s.subjects[sub.key] ? s.subjects[sub.key].percentile : null;
      row[sub.mark_column] = g ? g[sub.mark_column] : null;
    }
    WORDING_FIELDS.forEach((f) => { row[f] = clean(w[f]); });
    if (!g) noGrades.push(s);
    rows.push(row);
  }
  // In the grades file but with no MAP result this window: routing sends them Template 1B only.
  for (const [key, g] of grades) {
    if (seen.has(key)) continue;
    const row = { student_id: clean(g.student_id), student_name: clean(g.student_name), grade: g.grade, class: clean(g.class) };
    for (const sub of rules.subjects) { row[sub.pct_column] = null; row[sub.mark_column] = g[sub.mark_column]; }
    WORDING_FIELDS.forEach((f) => { row[f] = ''; });
    noMap.push({ student_id: row.student_id, student_name: row.student_name, grade: parseGrade(row.grade), class: row.class });
    rows.push(row);
  }
  return { rows, noGrades, noMap };
}

/**
 * Draft parent-friendly wording from the instructional areas (from a Class Profile file or a data export).
 * Only states what the files show: the highest and lowest scoring area in a subject.
 * Returns {} for any field it cannot draft, so the routing placeholder is used instead.
 */
export function draftWording(nweaStudent, routed, rules) {
  if (!nweaStudent || routed.status !== 'letter') return {};
  const prose = Object.fromEntries(rules.subjects.map((s) => [s.key, s.prose]));
  const withAreas = rules.subjects.map((s) => s.key).filter((k) => nweaStudent.subjects[k] && nweaStudent.subjects[k].areas.length >= 2 && routed.outcomes[k]);
  if (!withAreas.length) return {};
  const pct = (k) => nweaStudent.subjects[k].percentile ?? -1;
  const high = (k) => [...nweaStudent.subjects[k].areas].sort((a, b) => b.rit - a.rit)[0].name;
  const low = (k) => [...nweaStudent.subjects[k].areas].sort((a, b) => a.rit - b.rit)[0].name;
  const strongest = [...withAreas].sort((a, b) => pct(b) - pct(a))[0];
  const weakest = [...withAreas].sort((a, b) => pct(a) - pct(b))[0];
  const out = {};
  if (routed.template === 'T2') {
    out.strengths = `On the NWEA MAP Growth assessment, their highest result was in ${prose[strongest]}, where their strongest area was ${high(strongest)}.`;
    out.learning_goals = `To build further on ${low(weakest)} in ${prose[weakest]}, the area with the most room to grow.`;
    return out;
  }
  // Template 3 or 4: the subjects the letter is about are the ones with the template's own outcome.
  const concern = withAreas.filter((k) => routed.outcomes[k] === routed.template).sort((a, b) => pct(a) - pct(b));
  // Prefer a subject that is on track for the strength; otherwise the strongest area inside the subject of concern.
  const onTrack = withAreas.filter((k) => routed.outcomes[k] === 'T2').sort((a, b) => pct(b) - pct(a));
  const strengthSubject = onTrack[0] || concern[0] || strongest;
  out.strengths = `On the NWEA MAP Growth assessment, their strongest area in ${prose[strengthSubject]} was ${high(strengthSubject)}.`;
  if (concern.length) {
    const parts = concern.map((k) => `${low(k)} in ${prose[k]}`);
    out.skills_to_develop = `${concern.length === 1 ? 'The area to develop first is' : 'The areas to develop first are'} ${joinAnd(parts)}.`;
  }
  return out;
}

/**
 * The whole pipeline.
 * school:      { school_name, principal_name, contact_name_title, contact_details, letter_date, assessment_window }
 * nwea:        result of readNweaFiles
 * gradeRows:   rows from the internal grades file (objects keyed by its headings)
 * wordingRows: rows from the optional teacher wording file, or []
 * Returns the routeAll result, with each student given wording_source ('teacher', 'drafted', 'part drafted', 'missing' or '')
 * and drafted_fields, plus unmatched.no_grades (tested, but not in the grades file), unmatched.no_map (in the grades
 * file, but no MAP result this window) and missing_columns (required grade columns that were not found).
 */
export function prepare(school, nwea, gradeRows, wordingRows, rules) {
  const g = readGrades(gradeRows);
  const wording = readWording(wordingRows || []);
  const { rows, noGrades, noMap } = buildRows(nwea, g.grades, wording, rules);
  const byKey = new Map(nwea.students.map((s) => [s.id_key, s]));

  const first = routeAll(school, rows, rules); // pass 1: which letter, which subjects
  const drafted = new Map();
  first.students.forEach((s, i) => {
    const d = draftWording(byKey.get(normaliseId(s.student_id)), s, rules);
    const fields = [];
    for (const f of WORDING_FIELDS) if (!rows[i][f] && d[f]) { rows[i][f] = d[f]; fields.push(f); }
    drafted.set(i, fields);
  });
  const result = routeAll(school, rows, rules); // pass 2: same routing, wording filled in
  result.students.forEach((s, i) => {
    s.drafted_fields = drafted.get(i);
    s.wording_source = s.status !== 'letter' ? ''
      : s.missing_teacher_fields.length ? (s.drafted_fields.length ? 'part drafted' : 'missing')
      : s.drafted_fields.length ? 'drafted' : 'teacher';
  });
  result.counts.wording_drafted = result.students.filter((s) => s.wording_source === 'drafted' || s.wording_source === 'part drafted').length;
  result.warnings = [...nwea.warnings, ...g.warnings, ...result.warnings];
  result.missing_columns = g.missing_columns;
  result.unmatched = {
    no_grades: noGrades.map((s) => ({ student_id: s.student_id, student_name: s.student_name, grade: parseGrade(s.grade), class: s.class || (s.classes && s.classes[0]) || '' })),
    no_map: noMap,
  };
  return result;
}
