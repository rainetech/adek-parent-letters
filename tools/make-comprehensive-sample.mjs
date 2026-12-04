// Writes sample/comprehensive/: the sample school again, as a Comprehensive Data File from NWEA's Data Export
// Scheduler would hold it (AssessmentResults.csv, StudentsBySchool.csv, ClassAssignments.csv).
//
//   node tools/make-comprehensive-sample.mjs
//
// The students, scores, instructional areas and growth projections are the ones in the sample ASG and Class
// Profile files, so the two forms of export must give the same letters (test/comprehensive.test.mjs holds them
// to that). The columns are the export's own, in its order, most of them left empty as they are not read. Two
// rows are added that a real export has and the reports do not: a screening test, and a second sitting that
// NWEA does not count towards growth. Everything here is fictional.
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { parseCSV, readNweaFiles } from '../src/nwea.js';

const root = new URL('..', import.meta.url);
const sampleDir = new URL('sample/', root);
const files = readdirSync(sampleDir).filter((f) => f.endsWith('.csv')).sort().map((name) => ({ name, text: readFileSync(new URL(name, sampleDir), 'utf8') }));
const school = readNweaFiles(files);

// Names as the reports write them (last name and first name apart), by student ID.
const written = new Map();
for (const f of files) for (const r of parseCSV(f.text).rows) if (r.id && (r.last || r.first) && !written.has(r.id)) written.set(r.id, { last: r.last || '', first: r.first || '' });

const TERM = 'Fall 2026-2027';
const DISTRICT = 'Sample District';
const SUBJECTS = {
  eng_read: ['Language Arts', 'Reading', 'Reading', '9/22/2026'],
  eng_lang: ['Language Arts', 'Language Usage', 'Language', '9/23/2026'],
  math: ['Mathematics', 'Math K-12', 'Math K-12', '9/21/2026'],
  sci: ['Science', 'Science K-12', 'Science', '9/24/2026'],
};
const WINDOWS = ['FallToFall', 'FallToWinter', 'FallToSpring', 'WinterToWinter', 'WinterToSpring', 'SpringToSpring'];
const GROWTH = ['ProjectedGrowth', 'ObservedGrowth', 'ObservedGrowthSE', 'MetProjectedGrowth', 'ConditionalGrowthIndex', 'ConditionalGrowthPercentile', 'GrowthQuintile'];
const GOALS = [1, 2, 3, 4, 5, 6, 7, 8];
const RESULT_COLUMNS = [
  'TermName', 'DistrictName', 'District_StateID', 'SchoolName', 'School_StateID', 'StudentID', 'Student_StateID', 'Subject', 'Course',
  'NormsReferenceData', 'WISelectedAYFall', 'WISelectedAYWinter', 'WISelectedAYSpring', 'WIPreviousAYFall', 'WIPreviousAYWinter', 'WIPreviousAYSpring',
  'TestType', 'TestName', 'TestID', 'TestStartDate', 'TestStartTime', 'TestDurationMinutes', 'TestRITScore', 'TestStandardError', 'TestPercentile',
  'AchievementQuintile', 'PercentCorrect', 'RapidGuessingPercentage', 'GrowthMeasureYN',
  ...WINDOWS.flatMap((w) => GROWTH.map((g) => `${w}${g}`)),
  'LexileScore', 'LexileMin', 'LexileMax', 'QuantileScore', 'QuantileMin', 'QuantileMax',
  ...GOALS.flatMap((n) => [`Goal${n}Name`, `Goal${n}RitScore`, `Goal${n}StdErr`, `Goal${n}Range`, `Goal${n}Adjective`]),
  ...WINDOWS.map((w) => `Typical${w}Growth`),
  'AccommodationCategories', 'Accommodations',
];
const STUDENT_COLUMNS = [
  'TermName', 'DistrictName', 'District_StateID', 'SchoolName', 'School_StateID', 'StudentLastName', 'StudentFirstName', 'StudentMI', 'StudentID',
  'Student_StateID', 'StudentDateOfBirth', 'StudentEthnicGroup', 'NWEAStandard_EthnicGroup', 'StudentGender', 'Grade', 'NWEAStandard_Grade', 'NWEAStandard_Gender',
];
const CLASS_COLUMNS = ['TermName', 'DistrictName', 'District_StateID', 'SchoolName', 'School_StateID', 'StudentID', 'Student_StateID', 'ClassName', 'TeacherID', 'Teacher_StateID', 'TeacherName'];

const quintile = (p) => (p === null ? '' : p <= 20 ? 'Low' : p <= 40 ? 'LoAvg' : p <= 60 ? 'Avg' : p <= 80 ? 'HiAvg' : 'High');
const cell = (v) => { const t = v === null || v === undefined ? '' : String(v); return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
const csv = (columns, rows) => `${[columns, ...rows.map((r) => columns.map((c) => r[c]))].map((line) => line.map(cell).join(',')).join('\r\n')}\r\n`;

const results = [];
let testId = 9000;
const test = (student, key, more = {}) => {
  const s = student.subjects[key];
  const [subject, course, title, date] = SUBJECTS[key];
  const band = Number(student.grade) >= 6 ? '6+' : '2-5';
  const row = {
    TermName: TERM, DistrictName: DISTRICT, SchoolName: school.school_name, StudentID: student.student_id, Subject: subject, Course: course,
    NormsReferenceData: '2025', TestType: 'Survey With Goals', TestName: `Growth: ${title} ${band} CCSS 2010 V2`, TestID: testId += 1,
    TestStartDate: date, TestStartTime: '08:30:00', TestDurationMinutes: 48, TestRITScore: s.rit, TestStandardError: 3.2, TestPercentile: s.percentile,
    AchievementQuintile: quintile(s.percentile), PercentCorrect: 51, RapidGuessingPercentage: 0, GrowthMeasureYN: 'TRUE',
  };
  s.areas.forEach((area, i) => {
    row[`Goal${i + 1}Name`] = area.name;
    row[`Goal${i + 1}RitScore`] = area.rit;
    row[`Goal${i + 1}StdErr`] = 6.4;
    row[`Goal${i + 1}Range`] = `${area.rit - 3}-${area.rit + 3}`;
    row[`Goal${i + 1}Adjective`] = quintile(s.percentile);
  });
  if (s.goal) {
    row.TypicalFallToSpringGrowth = s.goal.growth;
    row.TypicalFallToWinterGrowth = Math.round(s.goal.growth * 0.6);
    row.TypicalFallToFallGrowth = s.goal.growth + 1;
  }
  results.push({ ...row, ...more });
};
const byId = [...school.students].sort((a, b) => a.student_id.localeCompare(b.student_id));
for (const student of byId) for (const key of Object.keys(SUBJECTS)) if (student.subjects[key]) test(student, key);

// A screening test in reading, taken after the Growth test: it must not replace the Growth result.
const screened = byId.find((s) => s.student_id === 'A02');
test(screened, 'eng_read', { TestType: 'Survey', TestName: 'Screening: Reading 6+ CCSS 2010', TestStartDate: '10/6/2026', TestRITScore: 196, TestPercentile: 5, AchievementQuintile: 'Low', GrowthMeasureYN: 'FALSE' });
// A second sitting in mathematics, later and lower, that NWEA does not count towards growth: the first one stands.
const resat = byId.find((s) => s.student_id === 'A06');
test(resat, 'math', { TestStartDate: '10/7/2026', TestRITScore: resat.subjects.math.rit - 9, TestPercentile: Math.max(1, resat.subjects.math.percentile - 8), GrowthMeasureYN: 'FALSE' });

const students = byId.map((s, i) => ({
  TermName: TERM, DistrictName: DISTRICT, SchoolName: school.school_name, StudentLastName: written.get(s.student_id).last, StudentFirstName: written.get(s.student_id).first,
  StudentID: s.student_id, StudentDateOfBirth: `1/${i + 1}/${2026 - 6 - Number(s.grade)}`, StudentEthnicGroup: 'Not Specified or Other', NWEAStandard_EthnicGroup: 'Not Specified or Other',
  StudentGender: i % 2 ? 'F' : 'M', Grade: s.grade, NWEAStandard_Grade: s.grade, NWEAStandard_Gender: i % 2 ? 'F' : 'M',
}));
const classes = byId.map((s) => ({ TermName: TERM, DistrictName: DISTRICT, SchoolName: school.school_name, StudentID: s.student_id, ClassName: s.class, TeacherID: 'T01', TeacherName: s.teacher }));

const out = new URL('sample/comprehensive/', root);
mkdirSync(out, { recursive: true });
writeFileSync(new URL('AssessmentResults.csv', out), csv(RESULT_COLUMNS, results));
writeFileSync(new URL('StudentsBySchool.csv', out), csv(STUDENT_COLUMNS, students));
writeFileSync(new URL('ClassAssignments.csv', out), csv(CLASS_COLUMNS, classes));
console.log(`sample/comprehensive: ${results.length} results in ${RESULT_COLUMNS.length} columns, ${students.length} students, ${classes.length} class places`);
