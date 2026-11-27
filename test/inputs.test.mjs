// Run with: node --test
// Reads the sample ASG and Class Profile exports and the internal grades, and checks the whole pipeline.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { readNweaFiles, parseCSV, parseTerm, subjectKey, normaliseId } from '../src/nwea.js';
import { prepare, readGrades } from '../src/prepare.js';

const here = (p) => new URL(p, import.meta.url);
const rules = JSON.parse(readFileSync(here('../data/letter_rules.json')));
const school = JSON.parse(readFileSync(here('./fixtures/school.json')));
const grades = JSON.parse(readFileSync(here('./fixtures/internal_grades.json')));
const sampleDir = here('../sample/');
const csvFiles = readdirSync(sampleDir).filter((f) => f.endsWith('.csv')).map((name) => ({ name, text: readFileSync(new URL(name, sampleDir), 'utf8') }));

test('helpers', () => {
  assert.equal(subjectKey('Reading', 'Language Arts'), 'eng_read');
  assert.equal(subjectKey('Language Usage', 'Language Arts'), 'eng_lang');
  assert.equal(subjectKey('Math K-12', 'Mathematics'), 'math');
  assert.equal(subjectKey('Science K-12', 'Science'), 'sci');
  assert.equal(subjectKey('', 'Language Arts'), null); // cannot tell Reading from Language Usage
  assert.equal(parseTerm('Fall 2026-2027 (Most Recent)').label, 'Fall 2026');
  assert.equal(parseTerm('Spring 2026-2027').label, 'Spring 2027');
  assert.equal(parseTerm('Spring 2027').key, parseTerm('Spring 2026-2027').key);
  assert.equal(normaliseId('00123'), normaliseId(123));
  assert.equal(normaliseId(' a01 '), 'A01');
  const p = parseCSV('﻿StudentID;Teacher;StartRIT\n1;"Teacher; Test";200\n');
  assert.deepEqual([p.rows[0].id, p.rows[0].teacher, p.rows[0].startRIT], ['1', 'Teacher; Test', '200']);
});

const nwea = readNweaFiles(csvFiles);

test('sample files are recognised and folded together', () => {
  assert.equal(nwea.files.filter((f) => f.kind === 'asg').length, 2);
  assert.equal(nwea.files.filter((f) => f.kind === 'class_profile').length, 4);
  assert.equal(nwea.window_label, 'Fall 2026');
  assert.equal(nwea.school_name, 'Sample Campus');
  assert.equal(nwea.students.length, 11); // A05 has no MAP results
  const b = nwea.students.find((s) => s.student_id === 'A02');
  assert.equal(b.student_name, 'Sample Student B');
  assert.equal(b.class, '7A');
  assert.equal(b.subjects.eng_read.percentile, 35); // the later screening test (5th) is not used
  assert.deepEqual(b.subjects.math.sources.sort(), ['asg', 'class_profile']);
  assert.equal(b.subjects.math.areas.length, 4);
  assert.ok(nwea.warnings.some((w) => /screening test row/.test(w)));
  assert.ok(nwea.warnings.some((w) => /no valid score/.test(w)));
  assert.equal(nwea.students.find((s) => s.student_id === 'A07').subjects.sci, undefined);
});

const result = prepare(school, nwea, grades, [], rules);
const by = Object.fromEntries(result.students.map((s) => [s.student_id, s]));

test('whole pipeline gives the expected letters', () => {
  assert.deepEqual(
    { T2: result.counts.T2, T3: result.counts.T3, T4: result.counts.T4, no_map: result.counts.no_map, held: result.counts.held, skipped: result.counts.skipped },
    { T2: 2, T3: 2, T4: 3, no_map: 1, held: 3, skipped: 1 });
  assert.deepEqual(['A01', 'A07'].map((id) => by[id].template), ['T2', 'T2']);
  assert.deepEqual(['A02', 'A09'].map((id) => by[id].template), ['T3', 'T3']);
  assert.deepEqual(['A03', 'A06', 'A12'].map((id) => by[id].template), ['T4', 'T4', 'T4']);
  assert.deepEqual(['A04', 'A08', 'A11'].map((id) => by[id].status), ['held', 'held', 'held']);
  assert.equal(by.A05.status, 'no_map');
  assert.equal(by.A10.status, 'skipped');
  assert.deepEqual(result.unmatched.no_map.map((s) => s.student_id), ['A05']);
  assert.deepEqual(result.unmatched.no_grades, []);
  assert.equal(by.A02.data.focus_subject, 'mathematics');
  assert.equal(by.A02.data.math_pct, '18th');
  assert.equal(by.A02.data.eng_read_mark, '90%');
  assert.equal(by.A02.meeting_due_by, '19 January 2027');
});

test('wording is drafted from the Class Profile areas and marked as drafted', () => {
  assert.equal(result.counts.missing_teacher_wording, 0);
  assert.equal(result.counts.wording_drafted, 7);
  assert.equal(by.A02.wording_source, 'drafted');
  assert.match(by.A02.data.strengths, /^On the NWEA MAP Growth assessment, their strongest area in science was /);
  assert.match(by.A02.data.skills_to_develop, /^The areas to develop first are .+ in mathematics and .+ in English reading\.$/);
  assert.match(by.A01.data.learning_goals, /^To build further on .+ in science, the area with the most room to grow\.$/);
  assert.match(by.A03.data.strengths, /their strongest area in English reading was /); // nothing on track: strongest area inside the weakest subject
  assert.doesNotMatch(JSON.stringify(result.students.map((s) => s.data)), /\u2014/);
});

test('teacher wording from the optional file wins over a draft', () => {
  const r = prepare(school, nwea, grades, [{ 'Student ID': 'a02', Strengths: 'Explains her reasoning clearly in class.', 'Skills to develop': '' }], rules);
  const b = r.students.find((s) => s.student_id === 'A02');
  assert.equal(b.data.strengths, 'Explains her reasoning clearly in class.');
  assert.deepEqual(b.drafted_fields, ['skills_to_develop']);
});

test('without Class Profiles the letters still route, with placeholders for wording', () => {
  const asgOnly = readNweaFiles(csvFiles.filter((f) => f.name.startsWith('ASG')));
  const r = prepare(school, asgOnly, grades, [], rules);
  assert.equal(r.counts.T3, 2);
  assert.equal(r.counts.missing_teacher_wording, 7);
  assert.equal(r.students.find((s) => s.student_id === 'A02').wording_source, 'missing');
});

test('students tested but missing from the grades file are held and listed', () => {
  const r = prepare(school, nwea, grades.filter((g) => g.student_id !== 'A01'), [], rules);
  assert.deepEqual(r.unmatched.no_grades.map((s) => s.student_id), ['A01']);
  assert.equal(r.students.find((s) => s.student_id === 'A01').status, 'held');
});

test('grade file headings are matched loosely and missing columns are reported', () => {
  const g = readGrades([{ 'Student ID': '7', English: 80, Maths: 70 }]);
  assert.deepEqual(g.missing_columns, ['science_mark']);
  assert.equal(g.grades.get('7').mathematics_mark, 70);
});

test('a growth export uses the End window only, and other windows are left out', () => {
  const head = 'TermTested,SchoolName,ClassName,Subject,Course,GrowthComparisonPeriod,StudentID,StudentLastName,StudentFirstName,StudentGrade,TestDate,StartRIT,StartPercentile,EndTestDate,EndRIT,EndPercentile';
  const spring = [head,
    'Spring 2026-2027,Sample Campus,5A,Mathematics,Math K-12,Fall 2026 - Spring 2027,1,ONE,PUPIL,5,9/21/26,200,40,5/20/27,210,55',
    'Spring 2026-2027,Sample Campus,5A,Mathematics,Math K-12,Fall 2026 - Spring 2027,2,TWO,PUPIL,5,9/21/26,205,50,,,'].join('\n');
  const fallProfile = ['StudentID,StudentLastName,StudentFirstName,Grade,TermTested,ClassName,Subject,Course,TestName,Status,DateTested,RitScore,AchievementPercentile,InstructionalArea1Name,InstructionalArea1RIT',
    '1,ONE,PUPIL,5,Fall 2026-2027,5A,Mathematics,Math K-12,Growth: Math K-12,Growth Event,09/21/2026,200,40,Geometry,203'].join('\n');
  const r = readNweaFiles([{ name: 'spring.csv', text: spring }, { name: 'fall-profile.csv', text: fallProfile }, { name: 'notes.csv', text: 'a,b\n1,2' }]);
  assert.equal(r.window_label, 'Spring 2027');
  assert.equal(r.students.length, 1); // pupil 2 has no spring score: the fall score is not reported as current
  assert.equal(r.students[0].subjects.math.percentile, 55);
  assert.deepEqual(r.students[0].subjects.math.areas, []); // the fall Class Profile is another window
  assert.ok(r.warnings.some((w) => /another window \(Fall 2026\)/.test(w)));
  assert.equal(r.files.find((f) => f.name === 'notes.csv').kind, 'not_recognised');
});
