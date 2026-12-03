// Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { routeAll, routeStudent, ordinal, parseGrade, parseDate, formatDate, addDays } from '../src/routing.js';

const rules = JSON.parse(readFileSync(new URL('../data/letter_rules.json', import.meta.url)));
const sample = JSON.parse(readFileSync(new URL('./fixtures/routing_rows.json', import.meta.url)));
const result = routeAll(sample.school, sample.students, rules);
const by = Object.fromEntries(result.students.map((s) => [s.student_id, s]));

test('helpers', () => {
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 41].map(ordinal), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '41st']);
  assert.equal(parseGrade('Grade 8'), 8);
  assert.equal(parseGrade('G3'), 3);
  assert.equal(parseGrade(''), null);
  assert.equal(formatDate(parseDate('5 January 2027')), '5 January 2027');
  assert.equal(formatDate(parseDate('2027-01-05')), '5 January 2027');
  assert.equal(formatDate(addDays(parseDate('25 January 2027'), 14)), '8 February 2027');
  assert.equal(parseDate('next week'), null);
});

test('counts for the sample upload', () => {
  assert.deepEqual(result.counts, { T2: 2, T3: 2, T4: 3, no_map: 1, held: 3, skipped: 1, missing_teacher_wording: 1 });
});

test('A01: everything on track gets Template 2, no meeting', () => {
  const s = by.A01;
  assert.equal(s.template, 'T2');
  assert.equal(s.meeting_required, false);
  assert.equal(s.meeting_due_by, '');
  assert.equal(s.data.eng_read_mark, '88%');
  assert.equal(s.data.eng_lang_mark, '88%');
  assert.equal(s.data.math_pct, '85th');
  assert.equal(s.data.math_level, 'High');
  assert.equal(s.data.sci_level, 'Average');
  assert.equal(s.data.has_other_subjects_note, false);
});

test('A02: marks high, MAP low in two subjects gets Template 3 focused on the weakest', () => {
  const s = by.A02;
  assert.equal(s.template, 'T3');
  assert.equal(s.meeting_required, true);
  assert.equal(s.meeting_due_by, '19 January 2027');
  assert.equal(s.data.focus_subject, 'mathematics');
  assert.equal(s.data.focus_percentile, '18');
  assert.equal(s.data.focus_students_better, '82');
  assert.equal(s.data.other_subjects_note,
    'Their NWEA MAP Growth results in English reading are also below grade-level expectations, and we will cover these at the meeting. Their results in English language usage and science are at or above the level expected for their grade.');
  assert.deepEqual(s.outcomes, { eng_read: 'T3', eng_lang: 'T2', math: 'T3', sci: 'T2' });
});

test('A03: marks and MAP both low everywhere gets Template 4 with no extra note', () => {
  const s = by.A03;
  assert.equal(s.template, 'T4');
  assert.equal(s.data.focus_subject, 'English reading');
  assert.equal(s.data.focus_subjects_list, 'English reading, English language usage, mathematics and science');
  assert.equal(s.data.focus_students_better, '88');
  assert.equal(s.data.has_other_subjects_note, false);
  assert.equal(s.data.eng_read_level, 'Low');
  assert.equal(s.data.sci_level, 'Low average');
});

test('A04 and A11: mark below expected but MAP on track is held, no letter', () => {
  assert.equal(by.A04.status, 'held');
  assert.equal(by.A04.data, null);
  assert.match(by.A04.hold_reason, /mathematics: school mark below 65/);
  assert.equal(by.A11.status, 'held'); // English mark typed as "79", grade typed as "Grade 8"
  assert.equal(by.A11.grade, 8);
});

test('A05: no MAP results gets Template 1B only', () => {
  assert.equal(by.A05.status, 'no_map');
  assert.equal(by.A05.template, '1B');
});

test('A06: Template 4 wins over Template 3, other subjects are mentioned', () => {
  const s = by.A06;
  assert.equal(s.template, 'T4');
  assert.deepEqual(s.outcomes, { eng_read: 'T4', eng_lang: 'REVIEW', math: 'T3', sci: 'T2' });
  assert.equal(s.data.focus_subject, 'English reading');
  assert.equal(s.data.focus_subjects_list, 'English reading');
  assert.equal(s.data.other_subjects_note,
    'We will also discuss mathematics, where their NWEA MAP Growth results show they need support. Their results in science are at or above the level expected for their grade.');
});

test('A07: a subject not tested is shown as Not tested and ignored', () => {
  assert.equal(by.A07.template, 'T2');
  assert.equal(by.A07.data.sci_pct, 'Not tested');
  assert.equal(by.A07.data.sci_level, '');
});

test('A08: MAP result with no school mark is held', () => {
  assert.equal(by.A08.status, 'held');
  assert.match(by.A08.hold_reason, /mathematics: no school mark/);
});

test('A09: 40th is below expected, 41st is not; blank teacher wording is flagged', () => {
  const s = by.A09;
  assert.equal(s.template, 'T3');
  assert.deepEqual(s.outcomes, { eng_read: 'T3', eng_lang: 'T3', math: 'T2', sci: 'T3' });
  assert.equal(s.data.focus_subject, 'science');
  assert.equal(s.data.focus_students_better, '80');
  assert.deepEqual(s.missing_teacher_fields, ['strengths', 'skills_to_develop']);
  assert.equal(s.data.strengths, '[Teacher to complete: strengths]');
  assert.equal(s.data.learning_goals, '');
});

test('A10: grades outside 3 to 9 are skipped', () => {
  assert.equal(by.A10.status, 'skipped');
});

test('A12: ties keep the subject order', () => {
  assert.equal(by.A12.template, 'T4');
  assert.equal(by.A12.data.focus_subject, 'English reading');
  assert.equal(by.A12.data.focus_percentile, '20');
});

test('bad values are warned about and ignored', () => {
  const r = routeStudent({ grade: 5, english_mark: 150, mathematics_mark: 90, science_mark: 90, map_reading_percentile: 0, map_mathematics_percentile: 50, map_science_percentile: 120 }, rules);
  assert.equal(r.warnings.length, 3);
  assert.equal(r.template, 'T2');
  assert.equal(r.fields.eng_read_mark, 'No mark');
});
