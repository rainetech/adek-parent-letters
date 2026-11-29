// Run with: node --test
// The home learning plan page: the goal area it points to, which letters get one, and that it renders.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { readNweaFiles } from '../src/nwea.js';
import { prepare } from '../src/prepare.js';
import { answerText, attachHomePlans, areaCode, gradeBand, pickFocusArea, planSubject } from '../src/homeplan.js';
import { buildDownload, planFiles } from '../src/letters.js';
import { readRows } from '../src/excel.js';

const require = createRequire(import.meta.url);
const libs = { XLSX: require('xlsx'), PizZip: require('pizzip'), Docxtemplater: require('docxtemplater') };
const here = (p) => new URL(p, import.meta.url);
const rules = JSON.parse(readFileSync(here('../data/letter_rules.json')));
const plan = { ...JSON.parse(readFileSync(here('../data/home_activities.json'))), more: JSON.parse(readFileSync(here('../data/home_activities_more.json'))) };
const school = JSON.parse(readFileSync(here('./fixtures/school.json')));
const grades = JSON.parse(readFileSync(here('./fixtures/internal_grades.json')));
const sampleDir = here('../sample/');
const csvFiles = readdirSync(sampleDir).filter((f) => f.endsWith('.csv')).map((name) => ({ name, text: readFileSync(new URL(name, sampleDir), 'utf8') }));
const templates = Object.fromEntries(Object.values(rules.templates).map((t) => [t.file, new Uint8Array(readFileSync(here(`../templates/${t.file}`)))]));
const subject = (key) => rules.subjects.find((s) => s.key === key);
const EM_DASH = String.fromCharCode(0x2014);
const SENSITIVE = /\b(pig|pigs|pork|bacon|ham|sausage|lard|alcohol|wine|beer|vodka|whisky|whiskey|liquor|cocktail|gambl\w*|casino|bet|betting|dating|boyfriend|girlfriend)\b/i;
const BLAME = /(?<!pass or )\b(fail(ed|ing|ure)?|behind|lazy|weak|poor|stupid|slow learner)\b/i;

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
  const named = planSubject(plan, subject('math'), { rit: 220, areas: [{ name: 'Geometry', rit: 205 }, { name: 'Number and Operations', rit: 224 }] }, 7);
  assert.match(named.focus_note, /shapes, measuring and space/);
  assert.equal(named.activities[0].text, plan.sets['ma.68.geo'].activities[0].text);
  const balanced = planSubject(plan, subject('math'), { rit: 220, areas: [{ name: 'Geometry', rit: 216 }] }, 7);
  assert.match(balanced.focus_note, /No single area stands out/);
  assert.equal(balanced.activities[0].text, plan.sets['ma.68.bal'].activities[0].text);
  assert.match(planSubject(plan, subject('sci'), undefined, 4).focus_note, /^These activities and questions build all-round skills/);
});

test('practice questions come from the booklet for the student\'s grade and goal area', () => {
  const named = planSubject(plan, subject('math'), { rit: 220, areas: [{ name: 'Geometry', rit: 205 }, { name: 'Number and Operations', rit: 224 }] }, 7);
  const sec = plan.practice['ma.7.geo'];
  assert.equal(named.questions.length, sec.items.length);
  assert.equal(named.questions[0].q, sec.items[0].q);
  assert.equal(named.example_question, sec.example.question); // the grade's own worked example
  assert.equal(named.answers.length, named.questions.length);
  assert.match(named.practice_intro, /Grade 7 level/);
  // Balanced: three questions from each area, so a mix across the subject.
  const mixed = planSubject(plan, subject('math'), { rit: 220, areas: [{ name: 'Geometry', rit: 216 }] }, 7);
  assert.equal(mixed.questions.length, 12);
  assert.deepEqual(mixed.questions.map((q) => q.number), ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12']);
  // Reading keeps to one section, with the texts its questions are about.
  const reading = planSubject(plan, subject('eng_read'), { rit: 200, areas: [{ name: 'Informational Text', rit: 198 }, { name: 'Literary Text', rit: 203 }] }, 5);
  assert.equal(reading.questions.length, plan.practice['rd.5.inf'].items.length);
  assert.ok(reading.passages.length >= 1 && reading.passages[0].paragraphs.length >= 1);
  // Each question with options shows them lettered, and its answer leads with the right one.
  const withOptions = sec.items.findIndex((it) => it.options.length);
  assert.equal(named.questions[withOptions].options[0].letter, 'A');
  assert.ok(named.answers[withOptions].answer.startsWith(`${'ABCD'[sec.items[withOptions].correct]}. ${sec.items[withOptions].options[sec.items[withOptions].correct]}`));
  assert.equal(answerText({ q: 'x', options: [], correct: null, a: '42' }), '42');
  assert.equal(answerText({ q: 'x', options: ['3', '4'], correct: 1, a: 'Two and two.' }), 'B. 4. Two and two.');
});

test('this site\'s further activities follow the dashboard\'s, each with a way to take it further', () => {
  for (const [key, list] of Object.entries(plan.more).filter(([k]) => k !== '_about')) {
    assert.ok(plan.sets[key], `${key} is not a known set`);
    const existing = new Set(plan.sets[key].activities.map((a) => a.title.toLowerCase()));
    for (const a of list) {
      assert.ok(a.title && a.text && a.further, key);
      assert.ok(!existing.has(a.title.toLowerCase()), `${key}: "${a.title}" repeats an activity`);
      const words = (t) => t.split(/\s+/).filter(Boolean).length;
      assert.ok(words(a.text) >= 50 && words(a.text) <= 150, `${key}: "${a.title}" is ${words(a.text)} words`);
      assert.ok(words(a.further) >= 10 && words(a.further) <= 60, `${key}: "${a.title}" further is ${words(a.further)} words`);
      const all = `${a.title} ${a.text} ${a.further}`;
      assert.ok(!all.includes(EM_DASH), `${key} has an em dash`);
      // The same word rules as the dashboard's booklets: nothing unsuitable for a UAE school, no blame.
      assert.ok(!SENSITIVE.test(all), `${key}: "${a.title}" has a word unsuitable for a UAE school`);
      assert.ok(!BLAME.test(all), `${key}: "${a.title}" has a blaming word`);
    }
  }
  const key = 'ma.68.bal';
  if (key) {
    const [code, band] = key.split('.');
    const sub = rules.subjects.find((x) => ({ eng_read: 'rd', eng_lang: 'lu', math: 'ma', sci: 'sc' })[x.key] === code);
    const grade = { 35: 4, 68: 7, 911: 9 }[band];
    if (key.endsWith('.bal')) {
      const part = planSubject(plan, sub, undefined, grade);
      assert.equal(part.activities.length, plan.sets[key].activities.length + plan.more[key].length);
      assert.equal(part.activities.at(-1).further, plan.more[key].at(-1).further);
      assert.deepEqual(part.activities.map((a) => a.n), part.activities.map((_, i) => String(i + 1)));
      assert.ok(part.activities.every((a) => !/\.$/.test(a.title)), 'titles stand alone on the card, with no full stop');
      assert.equal(part.activities[0].has_further, false);
    }
  }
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
    const withAnswers = job.letters.filter((l) => l.has_answers).length;
    assert.equal((xml.match(/<w:br w:type="page"\/>/g) || []).length, withPlan + withAnswers, job.path);
    if (withPlan) {
      const first = job.letters.find((l) => l.has_plan).plan_subjects[0];
      assert.ok(xml.includes(first.activities[0].title.replace(/&/g, '&amp;').replace(/'/g, '&apos;')) || xml.includes(first.activities[0].title), job.path);
      assert.ok(xml.indexOf('Home learning plan') > xml.indexOf('With kind regards'), `${job.path}: the plan comes after the letter`);
      // The answers start on a page of their own, after the last question, so a printed plan can be handed over without them.
      const key = xml.indexOf('Answers, for you');
      const lastQuestion = xml.lastIndexOf('Practice questions');
      assert.ok(key > lastQuestion && lastQuestion > 0, `${job.path}: the answers come after the questions`);
      assert.ok(xml.lastIndexOf('<w:br w:type="page"/>', key) > lastQuestion, `${job.path}: the answers start on a new page`);
      const between = xml.slice(xml.lastIndexOf('<w:br w:type="page"/>', key), key);
      assert.ok(!/Practice questions|THINGS TO TRY|Things to try/.test(between), `${job.path}: nothing from the plan shares the answers page`);
    }
  }
  const log = readRows(libs.XLSX, zip.file('Letter_Log.xlsx').asUint8Array());
  assert.equal(log.filter((r) => r.home_learning_plan === 'Yes').length, counts.plans);
});
