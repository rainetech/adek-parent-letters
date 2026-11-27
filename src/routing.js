// Routing for the ADEK ECO/2026/015 parent letters.
// Pure functions, no dependencies. Works in the browser (ES module) and in Node.
// Input rows are built by prepare.js from the NWEA files and the internal grades file.
// Column names per subject are listed in data/letter_rules.json (pct_column, mark_column).
// Output `data` objects carry exactly the tags used in the Word templates.

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function ordinal(n) {
  const v = Math.trunc(Number(n));
  const s = v % 100 >= 11 && v % 100 <= 13 ? 'th' : { 1: 'st', 2: 'nd', 3: 'rd' }[v % 10] || 'th';
  return `${v}${s}`;
}

export function joinAnd(items) {
  if (items.length <= 1) return items[0] || '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

// "Grade 7", "G7", "7", 7 -> 7. Anything else -> null.
export function parseGrade(v) {
  if (v === null || v === undefined) return null;
  const m = String(v).match(/\d{1,2}/);
  return m ? Number(m[0]) : null;
}

// 88, "88", "88%", " 88.4 " -> number. Blank or not a number -> null.
export function parseNumber(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const t = String(v).replace('%', '').trim();
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

const text = (v) => (v === null || v === undefined ? '' : String(v).trim());

// Accepts a Date, "5 January 2027" or "2027-01-05". Returns {y, m, d} or null.
export function parseDate(v) {
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    // Spreadsheet dates arrive as local midnight (sometimes a few seconds off); round to the nearest day.
    const r = new Date(v.getTime() + 12 * 3600 * 1000);
    return { y: r.getFullYear(), m: r.getMonth() + 1, d: r.getDate() };
  }
  const t = text(v);
  let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return { y: +m[1], m: +m[2], d: +m[3] };
  m = t.match(/^(\d{1,2})\s+([A-Za-z]+),?\s+(\d{4})$/);
  if (m) {
    const i = MONTHS.findIndex((x) => x.toLowerCase().startsWith(m[2].toLowerCase().slice(0, 3)));
    if (i >= 0) return { y: +m[3], m: i + 1, d: +m[1] };
  }
  return null;
}

export function formatDate(p) {
  return `${p.d} ${MONTHS[p.m - 1]} ${p.y}`;
}

export function addDays(p, days) {
  const dt = new Date(Date.UTC(p.y, p.m - 1, p.d + days));
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() };
}

function levelFor(pct, rules) {
  const b = rules.percentile_bands.find((x) => pct >= x.min && pct <= x.max);
  return b ? b.level : '';
}

/**
 * Route one student row.
 * Returns { status, template, hold_reason, meeting_required, outcomes, fields, missing_teacher_fields, warnings }
 * status: 'letter' (T2, T3 or T4), 'no_map' (send Template 1B only), 'held' (school reviews), 'skipped' (grade not 3 to 9)
 */
export function routeStudent(row, rules) {
  const warnings = [];
  const grade = parseGrade(row.grade);
  const base = { status: 'skipped', template: '', hold_reason: '', meeting_required: false, outcomes: {}, fields: {}, missing_teacher_fields: [], warnings };
  if (grade === null || !rules.eligible_grades.includes(grade)) {
    return { ...base, hold_reason: `Grade ${text(row.grade) || '(blank)'} is outside Grades 3 to 9: no MAP results letter` };
  }
  const severity = Object.fromEntries(rules.outcomes.map((o) => [o.outcome, o.severity]));
  const fields = {};
  const judged = []; // { key, prose, outcome, pct, has_mark }
  const badMarks = new Set(); // the English mark feeds two subjects: warn once
  for (const s of rules.subjects) {
    let pct = parseNumber(row[s.pct_column]);
    let mark = parseNumber(row[s.mark_column]);
    if (pct !== null && (pct < 1 || pct > 99)) { warnings.push(`${s.label}: percentile ${pct} is not between 1 and 99, treated as not tested`); pct = null; }
    if (mark !== null && (mark < 0 || mark > 100)) {
      if (!badMarks.has(s.mark_column)) warnings.push(`${s.mark_column}: ${mark} is not between 0 and 100, treated as no mark`);
      badMarks.add(s.mark_column); mark = null;
    }
    if (pct !== null) pct = Math.round(pct);
    fields[`${s.key}_mark`] = mark !== null ? `${Math.round(mark)}%` : 'No mark';
    fields[`${s.key}_pct`] = pct !== null ? ordinal(pct) : 'Not tested';
    fields[`${s.key}_level`] = pct !== null ? levelFor(pct, rules) : '';
    if (pct === null) continue;
    let outcome = 'REVIEW';
    if (mark !== null) {
      const markOk = mark >= rules.school_mark_expected;
      const mapOk = pct >= rules.map_expected_percentile;
      outcome = rules.outcomes.find((o) => o.mark_ok === markOk && o.map_ok === mapOk).outcome;
    }
    judged.push({ key: s.key, prose: s.prose, outcome, pct, has_mark: mark !== null });
  }
  const outcomes = Object.fromEntries(judged.map((j) => [j.key, j.outcome]));
  if (judged.length === 0) {
    return { ...base, status: 'no_map', template: '1B', outcomes, fields, hold_reason: 'No MAP Growth results this window: send Template 1B only and keep a record' };
  }
  const top = judged.reduce((a, b) => (severity[b.outcome] > severity[a.outcome] ? b : a)).outcome;
  const review = judged.filter((j) => j.outcome === 'REVIEW');
  if (top === 'REVIEW' || (top === 'T2' && review.length > 0)) {
    const reasons = review.map((j) => (j.has_mark ? `${j.prose}: school mark below ${rules.school_mark_expected} but MAP at or above the ${ordinal(rules.map_expected_percentile)} percentile` : `${j.prose}: no school mark`));
    return { ...base, status: 'held', outcomes, fields, hold_reason: `Held for the school to review. ${reasons.join('; ')}` };
  }
  // T2, T3 or T4
  fields.focus_subject = ''; fields.focus_percentile = ''; fields.focus_students_better = '';
  fields.focus_subjects_list = ''; fields.other_subjects_note = ''; fields.has_other_subjects_note = false;
  if (top === 'T3' || top === 'T4') {
    // Weakest subject first. Array.sort is stable, so ties keep the subject order in the rules file.
    const same = judged.filter((j) => j.outcome === top).sort((a, b) => a.pct - b.pct);
    const focus = same[0];
    fields.focus_subject = focus.prose;
    fields.focus_percentile = String(focus.pct);
    fields.focus_students_better = String(100 - focus.pct);
    fields.focus_subjects_list = joinAnd(same.map((j) => j.prose));
    const sameKeys = new Set(same.map((j) => j.key));
    const othersBelow = judged.filter((j) => !sameKeys.has(j.key) && (j.outcome === 'T3' || j.outcome === 'T4')).map((j) => j.prose);
    const onTrack = judged.filter((j) => j.outcome === 'T2').map((j) => j.prose);
    const notes = [];
    if (top === 'T3' && same.length > 1) {
      notes.push(`Their NWEA MAP Growth results in ${joinAnd(same.slice(1).map((j) => j.prose))} are also below grade-level expectations, and we will cover these at the meeting.`);
    }
    if (othersBelow.length) notes.push(`We will also discuss ${joinAnd(othersBelow)}, where their NWEA MAP Growth results show they need support.`);
    if (onTrack.length) notes.push(`Their results in ${joinAnd(onTrack)} are at or above the level expected for their grade.`);
    fields.other_subjects_note = notes.join(' ');
    fields.has_other_subjects_note = notes.length > 0;
  }
  const t = rules.templates[top];
  const missing = [];
  for (const f of ['strengths', 'skills_to_develop', 'learning_goals']) {
    const v = text(row[f]);
    const needed = t.teacher_fields.includes(f);
    if (needed && !v) missing.push(f);
    fields[f] = v || (needed ? `[Teacher to complete: ${f.replace(/_/g, ' ')}]` : '');
  }
  return { status: 'letter', template: top, hold_reason: '', meeting_required: t.meeting, outcomes, fields, missing_teacher_fields: missing, warnings };
}

/**
 * Route a whole upload.
 * school: { school_name, principal_name, contact_name_title, contact_details, letter_date, assessment_window }
 * rows:   array of objects keyed by the Students sheet column names
 * Returns { school, students, counts, warnings }
 *   school:   the school fields as used in the templates (letter_date formatted)
 *   students: one entry per row: { student_id, student_name, grade, class, status, template, hold_reason,
 *             meeting_required, meeting_due_by, outcomes, missing_teacher_fields, data }
 *             `data` is the object to render one letter: pass { ...school, letters: [data, ...] } to the template.
 */
export function routeAll(school, rows, rules) {
  const warnings = [];
  const parsed = parseDate(school.letter_date);
  const letterDate = parsed ? formatDate(parsed) : text(school.letter_date);
  if (!parsed) warnings.push('letter_date could not be read as a date (use the form 5 January 2027): meeting dates are shown as "within 14 days of the letter"');
  const due = parsed ? formatDate(addDays(parsed, rules.meeting_due_days)) : `Within ${rules.meeting_due_days} days of the letter`;
  const schoolOut = {};
  for (const k of ['school_name', 'principal_name', 'contact_name_title', 'contact_details', 'assessment_window']) {
    schoolOut[k] = text(school[k]);
    if (!schoolOut[k]) warnings.push(`School sheet: ${k} is blank`);
  }
  schoolOut.letter_date = letterDate;

  const seen = new Set();
  const counts = { T2: 0, T3: 0, T4: 0, no_map: 0, held: 0, skipped: 0, missing_teacher_wording: 0 };
  const students = [];
  rows.forEach((row, i) => {
    const id = text(row.student_id);
    const name = text(row.student_name);
    if (!id && !name) return; // empty row
    const where = name ? `${name}${id ? ` (${id})` : ''}` : `Row ${i + 2}`;
    if (!id) warnings.push(`${where}: student_id is blank`);
    if (!name) warnings.push(`${where}: student_name is blank`);
    if (id && seen.has(id)) warnings.push(`${where}: student_id ${id} appears more than once`);
    seen.add(id);
    const r = routeStudent(row, rules);
    r.warnings.forEach((w) => warnings.push(`${where}: ${w}`));
    if (r.status === 'letter') counts[r.template] += 1; else counts[r.status] += 1;
    if (r.missing_teacher_fields.length) counts.missing_teacher_wording += 1;
    const grade = parseGrade(row.grade);
    students.push({
      student_id: id, student_name: name, grade, class: text(row.class),
      status: r.status, template: r.template, hold_reason: r.hold_reason,
      meeting_required: r.meeting_required, meeting_due_by: r.meeting_required ? due : '',
      outcomes: r.outcomes, missing_teacher_fields: r.missing_teacher_fields,
      data: r.status === 'letter' ? { ...schoolOut, student_name: name, grade: grade === null ? '' : String(grade), ...r.fields } : null,
    });
  });
  return { school: schoolOut, students, counts, warnings };
}
