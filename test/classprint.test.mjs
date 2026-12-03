// Run with: node --test
// The class print files: every letter for one class in one Word file, in name order, each on its own pages.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { readNweaFiles } from '../src/nwea.js';
import { prepare } from '../src/prepare.js';
import { attachBooklets } from '../src/booklet.js';
import { buildClassDocument, classFileName, classGroups, mergeDocx } from '../src/letters.js';

const require = createRequire(import.meta.url);
const { DOMParser } = require('@xmldom/xmldom');
const libs = { XLSX: require('xlsx'), PizZip: require('pizzip'), Docxtemplater: require('docxtemplater') };
const here = (p) => new URL(p, import.meta.url);
const rules = JSON.parse(readFileSync(here('../data/letter_rules.json')));
const plan = { ...JSON.parse(readFileSync(here('../data/home_activities.json'))), more: JSON.parse(readFileSync(here('../data/home_activities_more.json'))) };
const school = JSON.parse(readFileSync(here('./fixtures/school.json')));
const grades = JSON.parse(readFileSync(here('./fixtures/internal_grades.json')));
const sampleDir = here('../sample/');
const csvFiles = readdirSync(sampleDir).filter((f) => f.endsWith('.csv')).map((name) => ({ name, text: readFileSync(new URL(name, sampleDir), 'utf8') }));
const templates = Object.fromEntries(Object.values(rules.templates).map((t) => [t.file, new Uint8Array(readFileSync(here(`../templates/${t.file}`)))]));

const nwea = readNweaFiles(csvFiles);
const result = prepare(school, nwea, grades, [], rules);
attachBooklets(result, nwea, rules, plan, 'support');
const groups = classGroups(result);
const byLabel = Object.fromEntries(groups.map((g) => [g.label, g]));
const documentXml = (bytes) => new libs.PizZip(bytes).file('word/document.xml').asText();
const textOf = (xml) => (xml.match(/<w:t[^>]*>[^<]*<\/w:t>/g) || []).map((t) => t.replace(/<[^>]+>/g, '')).join('')
  .replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

test('classes are listed in grade and class order with every student counted', () => {
  assert.deepEqual(groups.map((g) => g.label), ['Grade 3, 3B', 'Grade 4, 4A', 'Grade 5, 5C', 'Grade 6, 6A', 'Grade 7, 7A', 'Grade 7, 7B', 'Grade 8, 8B', 'Grade 9, 9A']);
  assert.deepEqual(byLabel['Grade 7, 7A'].counts, { T2: 1, T3: 1, T4: 0, held: 0, no_map: 0, letters: 2, booklets: 1 });
  assert.deepEqual(byLabel['Grade 8, 8B'].counts, { T2: 0, T3: 0, T4: 1, held: 1, no_map: 0, letters: 1, booklets: 1 });
  assert.deepEqual(byLabel['Grade 9, 9A'].counts, { T2: 0, T3: 0, T4: 0, held: 0, no_map: 1, letters: 0, booklets: 0 });
  assert.equal(byLabel['Grade 3, 3B'].counts.letters, 0); // held only
  assert.ok(!groups.some((g) => g.label.startsWith('Grade 2'))); // Grade 2 is outside Grades 3 to 9
  assert.deepEqual(byLabel['Grade 7, 7A'].students.map((s) => s.student_id), ['A01', 'A02']);
});

test('a class file holds each student letter in name order, each starting a new page', () => {
  const group = byLabel['Grade 7, 7A'];
  const built = buildClassDocument({ group, result, rules, templates, libs });
  assert.equal(built.name, 'Sample Campus_Grade 7 7A_Parent_letters.docx');
  const xml = documentXml(built.file);
  new DOMParser({ onError: (level, msg) => { if (level !== 'warning') throw new Error(msg); } }).parseFromString(xml, 'text/xml');
  const text = textOf(xml);
  assert.ok(!text.includes('{{') && !text.includes('undefined'));
  const a = text.indexOf('Sample Student A');
  const b = text.indexOf('Sample Student B');
  assert.ok(a >= 0 && b > a, 'Student A comes before Student B');
  assert.ok(text.includes('Your child\'s NWEA MAP Growth results and the next steps in learning')); // Template 2
  assert.ok(text.includes('Attention: Your child\'s NWEA MAP Growth results')); // Template 3
  assert.ok(!text.includes('Home learning plan')); // the home learning booklet is a file of its own
  for (const [file, bytes] of Object.entries(templates)) assert.ok(!/has_plan|plan_subjects/.test(new libs.PizZip(bytes).file('word/document.xml').asText()), `${file} holds only the letter`);
  assert.equal((xml.match(/<w:pageBreakBefore\/>/g) || []).length, 2);
  assert.equal((xml.match(/<w:body>/g) || []).length, 1);
  assert.equal((xml.match(/<w:sectPr/g) || []).length, 1);
});

test('a class with only one letter is that letter as it is', () => {
  const group = byLabel['Grade 7, 7B'];
  const built = buildClassDocument({ group, result, rules, templates, libs });
  assert.ok(textOf(documentXml(built.file)).includes('Sample Student I'));
});

test('joining keeps the lists of the template that has them', () => {
  const one = (template, id) => buildClassDocument({ group: { label: 'x', students: result.students.filter((s) => s.student_id === id) }, result, rules, templates, libs }).file;
  const merged = mergeDocx(libs.PizZip, [one('T2', 'A01'), one('T3', 'A02')]);
  const zip = new libs.PizZip(merged);
  assert.equal((zip.file('word/numbering.xml').asText().match(/<w:num w:numId=/g) || []).length, 2);
  assert.throws(() => mergeDocx(libs.PizZip, []), /No letters/);
});

test('class file names are safe', () => {
  assert.equal(classFileName({ label: 'Grade 6, 6/A' }, { school_name: 'ENS: Sample' }), 'ENS Sample_Grade 6 6 A_Parent_letters.docx');
});
