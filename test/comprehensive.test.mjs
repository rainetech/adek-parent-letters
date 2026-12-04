// Run with: node --test
// The Comprehensive Data File from NWEA's Data Export Scheduler (AssessmentResults.csv, StudentsBySchool.csv,
// ClassAssignments.csv), read in place of the ASG and Class Profile reports. sample/comprehensive/ holds the
// sample school in that form (tools/make-comprehensive-sample.mjs writes it), so the two must agree.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { parseCSV, readNweaFile, readNweaFileInSteps, readNweaFiles } from '../src/nwea.js';
import { prepare } from '../src/prepare.js';
import { gradesRoster } from '../src/letters.js';
import { attachBooklets } from '../src/booklet.js';
import { csvFilesInZip, isCsv, isZip } from '../src/mapfiles.js';

const require = createRequire(import.meta.url);
const PizZip = require('pizzip');
const here = (p) => new URL(p, import.meta.url);
const rules = JSON.parse(readFileSync(here('../data/letter_rules.json')));
const school = JSON.parse(readFileSync(here('./fixtures/school.json')));
const grades = JSON.parse(readFileSync(here('./fixtures/internal_grades.json')));
const plan = { ...JSON.parse(readFileSync(here('../data/home_activities.json'))), more: JSON.parse(readFileSync(here('../data/home_activities_more.json'))) };
const folder = (dir) => readdirSync(dir).filter((f) => f.endsWith('.csv')).sort().map((name) => ({ name, text: readFileSync(new URL(name, dir), 'utf8') }));
const reports = folder(here('../sample/'));
const exported = folder(here('../sample/comprehensive/'));
const file = (name) => exported.find((f) => f.name === name);
const counts = (c) => ({ T2: c.T2, T3: c.T3, T4: c.T4, no_map: c.no_map, held: c.held, skipped: c.skipped });

const fromReports = readNweaFiles(reports);
const fromExport = readNweaFiles(exported);

test('the three files of the export are recognised for what they are', () => {
  assert.deepEqual(fromExport.files, [
    { name: 'AssessmentResults.csv', kind: 'results', rows_used: 42 },
    { name: 'ClassAssignments.csv', kind: 'classes', rows_used: 11 },
    { name: 'StudentsBySchool.csv', kind: 'students', rows_used: 11 },
  ]);
  assert.equal(fromExport.window_label, 'Fall 2026');
  assert.equal(fromExport.school_name, 'Sample Campus');
  assert.deepEqual(fromExport.schools, [{ name: 'Sample Campus', students: 11 }]);
  assert.equal(fromExport.school_chosen, '');
});

test('the export gives the same students, scores, areas and growth goals as the reports', () => {
  const plain = (nwea) => nwea.students.map((s) => ({ ...s, subjects: Object.fromEntries(Object.entries(s.subjects).map(([k, v]) => [k, { ...v, sources: [] }])) }));
  assert.deepEqual(plain(fromExport), plain(fromReports));
  const b = fromExport.students.find((s) => s.student_id === 'A02');
  assert.equal(b.student_name, 'Sample Student B'); // from StudentsBySchool.csv
  assert.equal(b.class, '7A'); // from ClassAssignments.csv
  assert.equal(b.subjects.eng_read.percentile, 35); // the later screening test (5th) is not used
  assert.deepEqual(b.subjects.eng_read.goal, { rit: 229, growth: 7, by: 'Spring 2027' }); // TypicalFallToSpringGrowth
  assert.equal(b.subjects.math.areas.length, 4); // Goal1Name to Goal4Name
  assert.deepEqual(b.subjects.math.sources, ['results']);
  // The second mathematics sitting is later and lower, but NWEA does not count it towards growth.
  const reported = fromReports.students.find((s) => s.student_id === 'A06').subjects.math;
  assert.equal(fromExport.students.find((s) => s.student_id === 'A06').subjects.math.percentile, reported.percentile);
  assert.ok(fromExport.warnings.some((w) => /^AssessmentResults\.csv: 1 screening test row/.test(w)));
  assert.ok(fromExport.warnings.some((w) => /^1 student\(s\) sat a subject more than once in Fall 2026/.test(w)));
  assert.equal(fromExport.warnings.length, 2);
});

test('the export gives the same letters, wording and booklets as the reports', () => {
  const a = prepare(school, fromReports, grades, [], rules);
  const b = prepare(school, fromExport, grades, [], rules);
  assert.deepEqual(counts(b.counts), { T2: 2, T3: 2, T4: 3, no_map: 1, held: 3, skipped: 1 });
  assert.equal(b.counts.wording_drafted, 7);
  assert.deepEqual(b.students.map((s) => [s.student_id, s.status, s.template, s.class, s.data]), a.students.map((s) => [s.student_id, s.status, s.template, s.class, s.data]));
  assert.deepEqual(attachBooklets(b, fromExport, rules, plan), attachBooklets(a, fromReports, rules, plan));
  assert.deepEqual(b.students.map((s) => s.booklet), a.students.map((s) => s.booklet));
  assert.deepEqual(gradesRoster(fromExport), gradesRoster(fromReports));
});

test('a file read once can be handed on, and nothing of date of birth, gender or ethnic group is kept', () => {
  const read = exported.map(readNweaFile);
  assert.deepEqual(readNweaFiles(read), fromExport);
  assert.deepEqual(readNweaFiles(read), fromExport); // and again: reading does not use the files up
  const kept = JSON.stringify(read);
  assert.match(readFileSync(here('../sample/comprehensive/StudentsBySchool.csv'), 'utf8'), /StudentDateOfBirth.*StudentEthnicGroup.*StudentGender/);
  assert.doesNotMatch(kept, /Not Specified|\d+\/\d+\/20\d\d|"[MF]"/);
  assert.ok(read.every((f) => !('text' in f)));
});

test('a file read a batch of rows at a time is the same file, and says how far it has got', () => {
  for (const f of [...exported, ...reports, { name: 'notes.csv', text: 'a,b\n1,2' }, { name: 'empty.csv', text: '' }]) {
    const job = readNweaFileInSteps(f, 5);
    const seen = [job.progress()];
    let steps = 0;
    while (job.step()) { steps += 1; seen.push(job.progress()); }
    assert.equal(job.progress(), 1, f.name);
    assert.deepEqual(seen, [...seen].sort((a, b) => a - b), `${f.name}: progress only goes up`);
    assert.deepEqual(job.finish(), readNweaFile(f), f.name);
    assert.deepEqual(job.finish(), readNweaFile(f), `${f.name}: finishing twice adds nothing`);
    if (f.name === 'AssessmentResults.csv') assert.equal(steps, Math.floor(43 / 5)); // 43 rows, five at a time
  }
});

test('the results on their own take names, grades and classes from the school marks file', () => {
  const nwea = readNweaFiles([file('AssessmentResults.csv')]);
  assert.equal(nwea.students.length, 11);
  assert.ok(nwea.students.every((s) => s.student_name === '' && s.grade === '' && s.class === ''));
  assert.ok(nwea.warnings.some((w) => /^These results carry no student names\. Add StudentsBySchool\.csv/.test(w)));
  const r = prepare(school, nwea, grades, [], rules);
  assert.deepEqual(counts(r.counts), { T2: 2, T3: 2, T4: 3, no_map: 1, held: 3, skipped: 1 });
  const b = r.students.find((s) => s.student_id === 'A02');
  assert.deepEqual([b.student_name, b.grade, b.class, b.template], ['Sample Student B', 7, '7A', 'T3']);
  assert.equal(b.data.student_name, 'Sample Student B');
  // With the student list but no class list, only the class comes from the marks file.
  const named = readNweaFiles([file('AssessmentResults.csv'), file('StudentsBySchool.csv')]);
  assert.ok(named.students.every((s) => s.student_name && s.grade && s.class === ''));
  assert.equal(named.warnings.some((w) => /no student names/.test(w)), false);
  assert.equal(prepare(school, named, grades, [], rules).students.find((s) => s.student_id === 'A02').class, '7A');
});

test('a student list or a class list without results says nothing can be made yet', () => {
  const nwea = readNweaFiles([file('StudentsBySchool.csv'), file('ClassAssignments.csv')]);
  assert.deepEqual(nwea.files.map((f) => f.kind), ['students', 'classes']);
  assert.deepEqual([nwea.students.length, nwea.window_label, nwea.schools.length], [0, '', 0]);
});

// ---------- Small exports written here, to hold one rule each ----------

const RESULT_HEAD = 'TermName,DistrictName,SchoolName,StudentID,Subject,Course,TestType,TestName,TestStartDate,TestRITScore,TestPercentile,GrowthMeasureYN,FallToSpringProjectedGrowth,FallToSpringObservedGrowth,Goal1Name,Goal1RitScore,Goal2Name,Goal2RitScore,TypicalFallToWinterGrowth,TypicalFallToSpringGrowth,TypicalWinterToSpringGrowth,TypicalSpringToSpringGrowth';
// One Growth test in mathematics. more: the cells to set, by heading.
function result(id, more = {}) {
  const row = { TermName: 'Fall 2026-2027', DistrictName: 'Sample District', SchoolName: 'Sample Campus', StudentID: id, Subject: 'Mathematics', Course: 'Math K-12', TestType: 'Survey With Goals', TestName: 'Growth: Math 6+ CCSS 2010 V2', TestStartDate: '9/21/2026', TestRITScore: 220, TestPercentile: 50, GrowthMeasureYN: 'TRUE', ...more };
  return RESULT_HEAD.split(',').map((h) => (row[h] === undefined ? '' : row[h])).join(',');
}
const results = (...rows) => ({ name: 'AssessmentResults.csv', text: [RESULT_HEAD, ...rows].join('\n') });
const maths = (nwea, id) => nwea.students.find((s) => s.student_id === id).subjects.math;

test('when a subject was sat twice, the test NWEA counts towards growth is used, or else the latest', () => {
  const nwea = readNweaFiles([results(
    result('1', { TestPercentile: 40, TestStartDate: '9/21/2026' }), result('1', { TestPercentile: 22, TestStartDate: '10/5/2026', GrowthMeasureYN: 'FALSE' }),
    result('2', { TestPercentile: 61, TestStartDate: '9/21/2026', GrowthMeasureYN: '' }), result('2', { TestPercentile: 66, TestStartDate: '10/5/2026', GrowthMeasureYN: '' }),
    result('3', { TestPercentile: 70 }),
  )]);
  assert.deepEqual(['1', '2', '3'].map((id) => maths(nwea, id).percentile), [40, 66, 70]);
  assert.deepEqual(nwea.warnings.filter((w) => /more than once/.test(w)), ['2 student(s) sat a subject more than once in Fall 2026. The test NWEA counts towards growth was used, or else the latest']);
  assert.equal(nwea.warnings.some((w) => /files disagree/.test(w)), false);
});

test('the growth goal is the typical growth to the end of the school year', () => {
  const nwea = readNweaFiles([results(
    result('1', { TestRITScore: 220, TypicalFallToWinterGrowth: 4, TypicalFallToSpringGrowth: 7 }),
    result('2', { TestRITScore: 220, TypicalFallToWinterGrowth: 4 }), // no spring figure: the goal is for winter
    result('3', { TestRITScore: 220, FallToSpringProjectedGrowth: 6 }), // the projection under the growth summary's name
    result('4', { TestRITScore: 220, FallToSpringProjectedGrowth: 6, FallToSpringObservedGrowth: 9 }), // growth already observed: that period is over
    result('5', { TestRITScore: 220 }),
    result('6', { TestRITScore: 220.4, TypicalFallToSpringGrowth: 0 }),
  )]);
  assert.deepEqual(maths(nwea, '1').goal, { rit: 227, growth: 7, by: 'Spring 2027' });
  assert.deepEqual(maths(nwea, '2').goal, { rit: 224, growth: 4, by: 'Winter 2026-2027' });
  assert.deepEqual(maths(nwea, '3').goal, { rit: 226, growth: 6, by: 'Spring 2027' });
  assert.equal(maths(nwea, '4').goal, null);
  assert.equal(maths(nwea, '5').goal, null);
  assert.deepEqual(maths(nwea, '6').goal, { rit: 220, growth: 0, by: 'Spring 2027' });
  const winter = readNweaFiles([results(result('1', { TermName: 'Winter 2026-2027', TypicalWinterToSpringGrowth: 3, TypicalFallToSpringGrowth: 7 }))]);
  assert.equal(winter.window_label, 'Winter 2026-2027');
  assert.deepEqual(maths(winter, '1').goal, { rit: 223, growth: 3, by: 'Spring 2027' });
  // A spring test has no goal left in its year, as in a spring report.
  const spring = readNweaFiles([results(result('1', { TermName: 'Spring 2026-2027', TypicalSpringToSpringGrowth: 8 }))]);
  assert.equal(spring.window_label, 'Spring 2027');
  assert.equal(maths(spring, '1').goal, null);
});

test('an export of several schools lists them, and makes one school at a time', () => {
  const district = [results(
    result('1'), result('2'), result('3', { SchoolName: 'Sample Campus North' }),
    result('4', { SchoolName: 'Sample Campus North' }), result('5', { SchoolName: 'Sample Campus North' }),
  ), { name: 'StudentsBySchool.csv', text: ['TermName,SchoolName,StudentLastName,StudentFirstName,StudentID,Grade',
    ...[['Sample Campus', '1'], ['Sample Campus', '2'], ['Sample Campus North', '3'], ['Sample Campus North', '4'], ['Sample Campus North', '5']].map(([campus, id]) => `Fall 2026-2027,${campus},PUPIL,${'ABCDE'[id - 1]},${id},7`)].join('\n') }];
  const all = readNweaFiles(district);
  assert.deepEqual(all.schools, [{ name: 'Sample Campus North', students: 3 }, { name: 'Sample Campus', students: 2 }]);
  assert.deepEqual([all.school_chosen, all.students.length], ['', 5]);
  const one = readNweaFiles(district, { school: 'sample campus' }); // matched loosely, named as the file names it
  assert.deepEqual([one.school_chosen, one.school_name], ['Sample Campus', 'Sample Campus']);
  assert.deepEqual(one.students.map((s) => [s.student_id, s.student_name, s.school]), [['1', 'A Pupil', 'Sample Campus'], ['2', 'B Pupil', 'Sample Campus']]);
  assert.deepEqual(one.schools, all.schools); // the choice stays on offer
  assert.equal(readNweaFiles(district, { school: 'Another School' }).school_chosen, '');
});

test('a student in more than one class goes with the class in the marks file, or their first class by name', () => {
  const nwea = readNweaFiles([results(result('1'), result('2'), result('3')),
    { name: 'ClassAssignments.csv', text: ['TermName,SchoolName,StudentID,ClassName,TeacherID,TeacherName',
      'Fall 2026-2027,Sample Campus,1,7B Science,T2,"Two, Teacher"', 'Fall 2026-2027,Sample Campus,1,7A Maths,T1,"One, Teacher"', 'Fall 2026-2027,Sample Campus,1,7A Maths,T1,"One, Teacher"',
      'Fall 2026-2027,Sample Campus,2,10C,T3,"Three, Teacher"', 'Fall 2026-2027,Sample Campus,2,9C,T3,"Three, Teacher"',
      'Fall 2026-2027,Sample Campus,3,7A Maths,T1,"One, Teacher"',
      'Fall 2025-2026,Sample Campus,3,6A Maths,T9,"Nine, Teacher"', // last year's class is not this window's
    ].join('\n') }]);
  const by = Object.fromEntries(nwea.students.map((s) => [s.student_id, s]));
  assert.deepEqual([by['1'].class, by['1'].classes, by['1'].teacher], ['', ['7A Maths', '7B Science'], 'One, Teacher']);
  assert.deepEqual(by['2'].classes, ['9C', '10C']); // 9 before 10
  assert.deepEqual([by['3'].class, by['3'].classes], ['7A Maths', ['7A Maths']]);
  assert.ok(nwea.warnings.some((w) => /^2 student\(s\) are in more than one class in the class list/.test(w)));
  const marks = [{ student_id: '1', student_name: 'Pupil One', grade: 7, class: '7 Blue', english_mark: 80, mathematics_mark: 80, science_mark: 80 },
    { student_id: '2', student_name: 'Pupil Two', grade: 9, class: '', english_mark: 80, mathematics_mark: 80, science_mark: 80 }];
  const r = prepare(school, nwea, marks, [], rules);
  assert.deepEqual(r.students.slice(0, 2).map((s) => [s.student_id, s.class]).sort(), [['1', '7 Blue'], ['2', '9C']]);
  assert.deepEqual(gradesRoster(nwea).map((s) => [s.student_id, s.class]), [['1', '7A Maths'], ['3', '7A Maths'], ['2', '9C']]);
});

test('a student list covering several windows gives this window\'s grade', () => {
  const nwea = readNweaFiles([results(result('1')), { name: 'StudentsBySchool.csv', text: ['TermName,SchoolName,StudentLastName,StudentFirstName,StudentID,Grade',
    'Spring 2025-2026,Sample Campus,PUPIL,ONE,1,6', 'Fall 2026-2027,Sample Campus,PUPIL,ONE,1,7', 'Fall 2026-2027,Another Campus,PUPIL,ONE,1,8'].join('\n') }]);
  assert.deepEqual([nwea.students[0].student_name, nwea.students[0].grade], ['One Pupil', '7']);
  // Listed only in another window: still named, and the note says the list did not have them for this one.
  const older = readNweaFiles([results(result('1'), result('2')), { name: 'StudentsBySchool.csv', text: 'TermName,SchoolName,StudentLastName,StudentFirstName,StudentID,Grade\nSpring 2025-2026,Sample Campus,PUPIL,ONE,1,6' }]);
  assert.deepEqual(older.students.map((s) => [s.student_id, s.student_name, s.grade]), [['2', '', ''], ['1', 'One Pupil', '6']]);
  assert.ok(older.warnings.some((w) => /^1 student\(s\) with results are not in the student list for Fall 2026/.test(w)));
});

test('a Combined Data File, with the names beside the results, is read the same way', () => {
  const head = `TermName,SchoolName,StudentLastName,StudentFirstName,StudentID,StudentDateOfBirth,StudentGender,Grade,${RESULT_HEAD.split(',').slice(4).join(',')}`;
  const row = (id, last, grade, more) => `Fall 2026-2027,Sample Campus,${last},PUPIL,${id},1/1/2014,F,${grade},${result(id, more).split(',').slice(4).join(',')}`;
  const read = readNweaFile({ name: 'ComboStudentAssessment.csv', text: [head, row('1', 'ONE', 7, { Goal1Name: 'Geometry', Goal1RitScore: 214, Goal2Name: 'Number and Operations', Goal2RitScore: 226, TypicalFallToSpringGrowth: 5 })].join('\n') });
  assert.equal(read.kind, 'results');
  const nwea = readNweaFiles([read]);
  assert.deepEqual([nwea.students[0].student_name, nwea.students[0].grade, nwea.warnings.length], ['Pupil One', '7', 0]);
  assert.deepEqual(maths(nwea, '1'), { percentile: 50, rit: 220, areas: [{ name: 'Geometry', rit: 214 }, { name: 'Number and Operations', rit: 226 }], sources: ['results'], goal: { rit: 225, growth: 5, by: 'Spring 2027' } });
  assert.doesNotMatch(JSON.stringify(read), /2014/);
});

test('the export and the reports can be added together, and a difference between them is named', () => {
  const both = readNweaFiles([...exported, ...reports]);
  assert.equal(both.students.length, 11);
  assert.deepEqual(both.students.find((s) => s.student_id === 'A02').subjects.math.sources.sort(), ['asg', 'class_profile', 'results']);
  assert.equal(both.warnings.some((w) => /files disagree/.test(w)), false);
  const asg = { name: 'asg.csv', text: 'TermTested,SchoolName,ClassName,Subject,Course,GrowthComparisonPeriod,StudentID,StudentLastName,StudentFirstName,StudentGrade,TestDate,StartRIT,StartPercentile\nFall 2026-2027,Sample Campus,7A,Mathematics,Math K-12,Fall 2026 - Spring 2027,1,ONE,PUPIL,7,9/21/26,221,53' };
  const mixed = readNweaFiles([results(result('1')), asg]);
  assert.ok(mixed.warnings.some((w) => /^Pupil One \(1\): files disagree on the math percentile \(50, 53\)/.test(w)));
});

test('the other files of an export are set aside without a fuss, and a stray file is named', () => {
  const nwea = readNweaFiles([file('AssessmentResults.csv'),
    { name: 'StudentTestAccommodations.csv', text: 'TermName,TestID,StudentID,AccommodationCategory,Accommodations\nFall 2026-2027,9001,A01,Presentation,Text to speech' },
    { name: 'ProgramAssignments.csv', text: 'TermName,DistrictName,SchoolName,StudentID,Program\nFall 2026-2027,Sample District,Sample Campus,A01,Sample Programme' },
    { name: 'notes.csv', text: 'a,b\n1,2' }]);
  assert.deepEqual(nwea.files.map((f) => [f.kind, f.rows_used]), [['results', 42], ['not_needed', 0], ['not_needed', 0], ['not_recognised', 0]]);
  assert.deepEqual(nwea.warnings.filter((w) => /not recognised/.test(w)), ['notes.csv: not recognised as a MAP Growth export, so it was not used']);
});

// ---------- The zip NWEA delivers ----------

test('the zip from the Data Export Scheduler opens to its CSV files', () => {
  const zip = new PizZip();
  for (const f of exported) zip.file(f.name, `${String.fromCharCode(0xFEFF)}${f.text}`); // a byte order mark, as Excel and some exports write one
  zip.file('ReadMe.pdf', 'not a csv');
  zip.file('__MACOSX/._AssessmentResults.csv', 'resource fork');
  zip.file('.hidden.csv', 'a,b');
  zip.folder('empty');
  const inside = csvFilesInZip(PizZip, zip.generate({ type: 'uint8array', compression: 'DEFLATE' }), 'Fall_2026.zip');
  assert.deepEqual(inside.map((f) => f.name), ['Fall_2026.zip: AssessmentResults.csv', 'Fall_2026.zip: ClassAssignments.csv', 'Fall_2026.zip: StudentsBySchool.csv']);
  const nwea = readNweaFiles(inside);
  assert.deepEqual(nwea.files.map((f) => f.kind), ['results', 'classes', 'students']);
  assert.deepEqual(nwea.students, fromExport.students);
  const nested = new PizZip();
  nested.file('export/AssessmentResults.csv', file('AssessmentResults.csv').text);
  assert.deepEqual(csvFilesInZip(PizZip, nested.generate({ type: 'uint8array' }), 'a.zip').map((f) => f.name), ['a.zip: export/AssessmentResults.csv']);
  assert.throws(() => csvFilesInZip(PizZip, new TextEncoder().encode('TermName,StudentID\n'), 'not.zip'));
  assert.deepEqual([isZip('Export.ZIP'), isZip('a.csv'), isCsv('a.CSV'), isCsv('a.txt'), isCsv('a.xlsx')], [true, false, true, true, false]);
});

// ---------- Reading CSV row by row ----------

// The reader this file replaced, kept here as the rule: the new one must split any text the same way.
function splitAsBefore(text, delimiter) {
  const grid = []; let row = [], value = '', q = false;
  const push = () => { row.push(value); value = ''; if (row.some((c) => c.trim() !== '')) grid.push(row); row = []; };
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i], next = text[i + 1];
    if (ch === '"') { if (q && next === '"') { value += '"'; i += 1; } else q = !q; continue; }
    if (ch === delimiter && !q) { row.push(value); value = ''; continue; }
    if ((ch === '\n' || ch === '\r') && !q) { if (ch === '\r' && next === '\n') i += 1; push(); continue; }
    value += ch;
  }
  if (value !== '' || row.length) push();
  return grid;
}

test('CSV text is split as before: quotes, line breaks, blank lines and all', () => {
  const p = parseCSV('StudentID,Teacher,ClassName,TermTested\r\n1,"Teacher, ""The"" Test","7A\nand more",Fall 2026\r\n\r\n , ,\r\n2,plain"quoted,part"end,7B,\r3,,,');
  assert.deepEqual(p.rows.map((r) => [r._row, r.id, r.teacher, r.className, r.term]), [[2, '1', 'Teacher, "The" Test', '7A\nand more', 'Fall 2026'], [3, '2', 'plainquoted,partend', '7B', ''], [4, '3', '', '', '']]);
  assert.deepEqual(parseCSV('StudentID\tTeacher\n1\t"a\tb"\n').rows[0].teacher, 'a\tb');
  assert.deepEqual(parseCSV('').rows, []);
  assert.deepEqual(parseCSV('\n\nStudentID,Grade\n\n5,7').rows, [{ _row: 2, id: '5', grade: '7' }]);
  // A few thousand small texts built from the awkward characters, each split both ways.
  let seed = 20261204;
  const random = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const alphabet = ['a', 'b', ' ', ',', ',', '"', '"', '\n', '\r', '\r\n', ';', 'c'];
  for (let round = 0; round < 4000; round += 1) {
    let body = '';
    for (let i = random(40); i > 0; i -= 1) body += alphabet[random(alphabet.length)];
    const text = `h1,h2,h3,h4,h5,h6\n${body}`;
    const expected = splitAsBefore(text, ',').slice(1).map((cells) => ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].map((h, c) => (cells[c] === undefined ? '' : cells[c].trim())));
    const got = parseCSV(text).rows.map((r) => ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].map((h) => r[h]));
    assert.deepEqual(got, expected, JSON.stringify(text));
  }
});

test('a whole district reads in good time, keeping only the columns the letters use', () => {
  const head = readFileSync(here('../sample/comprehensive/AssessmentResults.csv'), 'utf8').split('\r\n')[0];
  const columns = head.split(',');
  const at = Object.fromEntries(columns.map((c, i) => [c, i]));
  const lines = [head];
  const subjects = [['Language Arts', 'Reading'], ['Language Arts', 'Language Usage'], ['Mathematics', 'Math K-12'], ['Science', 'Science K-12']];
  for (let student = 0; student < 6000; student += 1) {
    for (const [subject, course] of subjects) {
      const cells = columns.map(() => 'filler text nobody reads');
      Object.entries({
        TermName: 'Fall 2026-2027', SchoolName: `Sample Campus ${student % 6}`, StudentID: `S${student}`, Subject: subject, Course: course, TestName: `Growth: ${course}`,
        TestStartDate: '9/21/2026', TestRITScore: 180 + (student % 60), TestPercentile: 1 + (student % 99), GrowthMeasureYN: 'TRUE', Goal1Name: 'An instructional area with a long name',
        Goal1RitScore: 200, Goal2Name: 'Another instructional area', Goal2RitScore: 210, TypicalFallToSpringGrowth: 6, FallToSpringObservedGrowth: '',
      }).forEach(([k, v]) => { cells[at[k]] = v; });
      lines.push(cells.join(','));
    }
  }
  const text = lines.join('\n');
  assert.ok(text.length > 60e6 / 3, 'the text should be the size of a real export');
  const started = Date.now();
  const read = readNweaFile({ name: 'AssessmentResults.csv', text });
  const nwea = readNweaFiles([read], { school: 'Sample Campus 2' });
  const took = Date.now() - started;
  assert.deepEqual([read.rows_used, nwea.schools.length, nwea.students.length], [24000, 6, 1000]);
  assert.deepEqual(Object.keys(nwea.students[0].subjects).sort(), ['eng_lang', 'eng_read', 'math', 'sci']);
  assert.doesNotMatch(JSON.stringify(read.records[0]), /filler/);
  assert.ok(took < 20000, `read in ${took} ms`);
});
