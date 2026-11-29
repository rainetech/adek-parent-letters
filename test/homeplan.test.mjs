// Run with: node --test
// The home learning plan page: the goal area it points to, which letters get one, and that it renders.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { readNweaFiles } from '../src/nwea.js';
import { prepare } from '../src/prepare.js';
import { attachHomePlans, areaCode, gradeBand, pickFocusArea, planSubject } from '../src/homeplan.js';
import { buildDownload, planFiles } from '../src/letters.js';
import { readRows } from '../src/excel.js';

const require = createRequire(import.meta.url);
const libs = { XLSX: require('xlsx'), PizZip: require('pizzip'), Docxtemplater: require('docxtemplater') };
const here = (p) => new URL(p, import.meta.url);
const rules = JSON.parse(readFileSync(here('../data/letter_rules.json')));
const plan = JSON.parse(readFileSync(here('../data/home_activities.json')));
const school = JSON.parse(readFileSync(here('./fixtures/school.json')));
const grades = JSON.parse(readFileSync(here('./fixtures/internal_grades.json')));
const sampleDir = here('../sample/');
const csvFiles = readdirSync(sampleDir).filter((f) => f.endsWith('.csv')).map((name) => ({ name, text: readFileSync(new URL(name, sampleDir), 'utf8') }));
const templates = Object.fromEntries(Object.values(rules.templates).map((t) => [t.file, new Uint8Array(readFileSync(here(`../templates/${t.file}`)))]));
const subject = (key) => rules.subjects.find((s) => s.key === key);
const EM_DASH = String.fromCharCode(0x2014);

test('the imported activities cover every subject, goal area and band for Grades 3 to 9', () => {
  for (const band of ['35', '68', '911']) {
    for (const code of ['ma', 'rd', 'lu', 'sc']) {
      assert.ok(plan.sets[`${code}.${band}.bal`], `${code}.${band}.bal`);
      for (const area of plan.areas[code].filter((a) => a.bands.includes(band))) assert.ok(plan.sets[`${code}.${band}.${area.code}`], `${code}.${band}.${area.code}`);
    }
  }
  for (const [key, set] of Object.entries(plan.sets)) {
    assert.ok(set.activities.length >= 2 && set.example.steps.length >= 1, key);
    assert.ok(!JSON.stringify(set).includes(EM_DASH), `${key} has an em dash`);
  }
});

test('grade bands and goal area names read as the dashboard reads them', () => {
  assert.deepEqual([3, 5, 6, 8, 9, '7', 2, 'KG2', null].map(gradeBand), ['35', '35', '68', '68', '911', '68', null, null, null]);
  assert.equal(areaCode(plan, 'ma', 'Operations and Algebraic Thinking'), 'alg');
  assert.equal(areaCode(plan, 'ma', 'Number and Operations'), 'num');
  assert.equal(areaCode(plan, 'ma', 'Measurement and Data'), 'geo');
  assert.equal(areaCode(plan, 'rd', 'Informational Text'), 'inf');
  assert.equal(areaCode(plan, 'rd', 'Literary Text'), 'lit');
  assert.equal(areaCode(plan, 'rd', 'Vocabulary Use and Functions'), 'voc');
  assert.equal(areaCode(plan, 'lu', 'Language: Understand, Edit for Mechanics'), 'cps');
  assert.equal(areaCode(plan, 'lu', 'Writing: Plan, Organize, Develop, Revise'), 'wri');
  assert.equal(areaCode(plan, 'sc', 'Earth and Space Science'), 'ear');
  assert.equal(areaCode(plan, 'sc', 'Something else'), null);
});

test('an area is named only when it sits more than 8 RIT below the overall score', () => {
  const areas = [{ name: 'A', rit: 210, code: 'num' }, { name: 'B', rit: 202, code: 'geo' }];
  assert.deepEqual(pickFocusArea(areas, 210, 8), { balanced: true }); // 8 below: inside the noise
  assert.deepEqual(pickFocusArea(areas, 211, 8), { balanced: false, name: 'B', code: 'geo' });
  assert.equal(pickFocusArea([], 210, 8), null);
  const named = planSubject(plan, subject('math'), { rit: 220, areas: [{ name: 'Geometry', rit: 205 }, { name: 'Number and Operations', rit: 224 }] }, '68');
  assert.match(named.focus_note, /shapes, measuring and space/);
  assert.equal(named.activities[0].title, plan.sets['ma.68.geo'].activities[0].title);
  const balanced = planSubject(plan, subject('math'), { rit: 220, areas: [{ name: 'Geometry', rit: 216 }] }, '68');
  assert.match(balanced.focus_note, /No single area stands out/);
  assert.equal(balanced.activities[0].title, plan.sets['ma.68.bal'].activities[0].title);
  assert.match(planSubject(plan, subject('sci'), undefined, '35').focus_note, /^These activities build all-round skills/);
});

const nwea = readNweaFiles(csvFiles);
const result = prepare(school, nwea, grades, [], rules);
const counts = attachHomePlans(result, nwea, rules, plan);

test('every Template 3 and 4 letter gets a plan for the subjects it is about, and Template 2 does not', () => {
  const letters = result.students.filter((s) => s.status === 'letter');
  assert.equal(counts.plans, letters.filter((s) => s.template !== 'T2').length);
  for (const s of letters) {
    assert.equal(s.data.has_plan, s.template !== 'T2', s.student_id);
    if (s.template === 'T2') { assert.deepEqual(s.data.plan_subjects, []); continue; }
    const about = rules.subjects.filter((sub) => s.outcomes[sub.key] === s.template).map((sub) => sub.label);
    assert.deepEqual([...s.data.plan_subjects.map((p) => p.subject_label)].sort(), [...about].sort(), s.student_id);
  }
  const b = result.students.find((s) => s.student_id === 'A02'); // Template 3: mathematics first, the weakest
  assert.deepEqual(b.data.plan_subjects.map((p) => p.subject_label), ['Mathematics', 'English: Reading']);
});

test('switched off, no letter has a plan', () => {
  const copy = prepare(school, nwea, grades, [], rules);
  assert.equal(attachHomePlans(copy, nwea, rules, plan, false).plans, 0);
  assert.ok(copy.students.filter((s) => s.data).every((s) => s.data.has_plan === false));
});

test('the plan renders after the letter, and each letter in a pack still starts one new page', async () => {
  const built = await buildDownload({ result, rules, templates, libs });
  const zip = new libs.PizZip(built.file);
  for (const job of planFiles(result, rules).filter((j) => j.kind !== 'school')) {
    const xml = new libs.PizZip(zip.file(job.path).asUint8Array()).file('word/document.xml').asText();
    assert.ok(!xml.includes('{{') && !xml.includes('undefined'), job.path);
    assert.equal((xml.match(/<w:pageBreakBefore\/>/g) || []).length, job.letters.length, job.path);
    const withPlan = job.letters.filter((l) => l.has_plan).length;
    assert.equal((xml.match(/Home learning plan/g) || []).length, withPlan, job.path);
    assert.equal((xml.match(/<w:br w:type="page"\/>/g) || []).length, withPlan, job.path);
    if (withPlan) {
      const first = job.letters.find((l) => l.has_plan).plan_subjects[0];
      assert.ok(xml.includes(first.activities[0].title.replace(/'/g, '&apos;').replace(/&(?!apos;)/g, '&amp;')) || xml.includes(first.activities[0].title), job.path);
      assert.ok(xml.indexOf('Home learning plan') > xml.indexOf('With kind regards'), `${job.path}: the plan comes after the letter`);
    }
  }
  const log = readRows(libs.XLSX, zip.file('Letter_Log.xlsx').asUint8Array());
  assert.equal(log.filter((r) => r.home_learning_plan === 'Yes').length, counts.plans);
});
