// Run with: node --test
// Checks the site's own Excel code and the download it builds, using the same libraries the page ships.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { readNweaFiles } from '../src/nwea.js';
import { prepare } from '../src/prepare.js';
import { fillGradesTemplate, readRows, writeWorkbook } from '../src/excel.js';
import { buildDownload, classGroups, gradesRoster, planFiles, safeName, wordingSheet, zipName } from '../src/letters.js';
import { attachBooklets } from '../src/booklet.js';

const require = createRequire(import.meta.url);
const XLSX = require('xlsx');
const PizZip = require('pizzip');
const Docxtemplater = require('docxtemplater');
const libs = { XLSX, PizZip, Docxtemplater, JsPDF: require('jspdf').jsPDF };

const here = (p) => new URL(p, import.meta.url);
const rules = JSON.parse(readFileSync(here('../data/letter_rules.json')));
const school = JSON.parse(readFileSync(here('./fixtures/school.json')));
const fixture = JSON.parse(readFileSync(here('./fixtures/internal_grades.json')));
const sampleDir = here('../sample/');
const csvFiles = readdirSync(sampleDir).filter((f) => f.endsWith('.csv')).map((name) => ({ name, text: readFileSync(new URL(name, sampleDir), 'utf8') }));
const templates = Object.fromEntries(Object.values(rules.templates).map((t) => [t.file, new Uint8Array(readFileSync(here(`../templates/${t.file}`)))]));
const bytesOf = (text) => new TextEncoder().encode(text);

test('sample/Internal_Grades.xlsx read with the site code gives the fixture rows', () => {
  const rows = readRows(XLSX, new Uint8Array(readFileSync(here('../sample/Internal_Grades.xlsx'))));
  assert.deepEqual(rows, fixture);
});

test('the blank grades template has the expected headings and no rows', () => {
  const book = XLSX.read(readFileSync(here('../data/Internal_Grades_Template.xlsx')));
  const headings = XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]], { header: 1 })[0];
  assert.deepEqual(headings, ['student_id', 'student_name', 'grade', 'class', 'english_mark', 'mathematics_mark', 'science_mark']);
  assert.deepEqual(readRows(XLSX, new Uint8Array(readFileSync(here('../data/Internal_Grades_Template.xlsx')))), []);
});

test('a CSV grades file keeps student IDs as text', () => {
  const rows = readRows(XLSX, bytesOf('﻿student_id,student_name,grade,class,english_mark,mathematics_mark,science_mark\n00123,"Student, Sample",7,7A,88,,84\n'));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].student_id, '00123');
  assert.equal(rows[0].student_name, 'Student, Sample');
  assert.equal(rows[0].mathematics_mark, null);
});

test('a workbook written by the site reads back the same', () => {
  const rows = [{ student_id: 'A01', strengths: 'Reads widely.' }, { student_id: 'A02', strengths: '' }];
  const back = readRows(XLSX, writeWorkbook(XLSX, [{ name: 'Teacher wording', columns: ['student_id', 'strengths'], rows }]));
  assert.deepEqual(back, [{ student_id: 'A01', strengths: 'Reads widely.' }, { student_id: 'A02', strengths: null }]);
});

test('file names are made safe', () => {
  assert.equal(safeName('  7/A: "Blue"  '), '7 A Blue');
  assert.equal(safeName('../../etc'), 'etc');
  assert.equal(safeName('O’Brien-Smith_2'), 'O Brien-Smith_2');
  assert.equal(safeName('', 'No class'), 'No class');
  assert.equal(zipName({ school_name: 'Sample Campus', assessment_window: 'Fall 2026' }), 'ADEK_Letters_Sample Campus_Fall 2026.zip');
});

const plan = { ...JSON.parse(readFileSync(here('../data/home_activities.json'))), more: JSON.parse(readFileSync(here('../data/home_activities_more.json'))) };
const nweaAll = readNweaFiles(csvFiles);
const result = prepare(school, nweaAll, fixture, [], rules);
attachBooklets(result, nweaAll, rules, plan, 'support');

test('the download from the samples has every file in the right place', async () => {
  const jobs = planFiles(result, rules);
  assert.equal(jobs.filter((j) => j.kind === 'school').length, 4);
  assert.equal(jobs.filter((j) => j.kind === 'single').length, 7);
  assert.equal(jobs.filter((j) => j.kind === 'class').reduce((n, j) => n + j.group.students.length, 0), 7);
  assert.equal(jobs.filter((j) => j.kind === 'booklet').length, 5);
  assert.ok(jobs.some((j) => j.path === '2_Print_by_class/Grade 7/7A_Parent_letters.docx'));
  assert.ok(jobs.some((j) => j.path === '2_Print_by_class/Grade 7/7A_Home_learning_booklets.pdf'));
  assert.ok(jobs.some((j) => j.path === '3_Individual_letters/Grade 7/7A/A02_Sample Student B_T3.docx'));
  assert.ok(jobs.some((j) => j.path === '4_Individual_booklets/Grade 7/7A/A02_Sample Student B_Home_learning_booklet.pdf'));
  assert.ok(jobs.every((j) => /^[\p{L}\p{N} _\-/.]+$/u.test(j.path)));

  const built = await buildDownload({ result, rules, templates, libs });
  assert.equal(built.name, 'ADEK_Letters_Sample Campus_Fall 2026.zip');
  assert.deepEqual(built.counts, { school: 4, classes: 6, letters: 7, booklets: 5 });
  const zip = new PizZip(built.file);
  const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
  assert.equal(names.filter((n) => n.startsWith('1_All_families/')).length, 4);
  assert.equal(names.filter((n) => n.startsWith('3_Individual_letters/')).length, 7);
  assert.equal(names.length, jobs.length + 1);

  const log = readRows(XLSX, zip.file('Letter_Log.xlsx').asUint8Array());
  assert.equal(log.length, 12);
  assert.deepEqual(Object.keys(log[0]).slice(-8), ['sent_on', 'sent_by', 'channel', 'meeting_date', 'meeting_attendees', 'plan_agreed', 'next_review_date', 'notes']);
  assert.equal(log.find((r) => r.student_id === 'A02').letter, 'Template 3');
  assert.equal(log.find((r) => r.student_id === 'A02').meeting_due_by, '19 January 2027');
  assert.equal(log.filter((r) => r.home_learning_booklet === 'Yes').length, 5);

  // Every Word file: no tags left, no "undefined", and one new page for each letter in a class file.
  for (const job of jobs.filter((j) => j.path.endsWith('.docx'))) {
    const xml = new PizZip(zip.file(job.path).asUint8Array()).file('word/document.xml').asText();
    assert.ok(!xml.includes('{{') && !xml.includes('}}'), `${job.path} still has a tag`);
    assert.ok(!xml.includes('undefined'), `${job.path} says undefined`);
    assert.ok(!xml.includes('Home learning plan'), `${job.path}: the home learning pages are in the booklet, not the letter`);
    if (job.kind === 'class') assert.equal((xml.match(/<w:pageBreakBefore\/>/g) || []).length, job.group.students.length, job.path);
    if (job.kind === 'single') assert.equal((xml.match(/<w:pageBreakBefore\/>/g) || []).length, 1, job.path);
  }
  // Every booklet is a PDF.
  for (const job of jobs.filter((j) => j.path.endsWith('.pdf'))) {
    assert.equal(Buffer.from(zip.file(job.path).asUint8Array().slice(0, 5)).toString('latin1'), '%PDF-', job.path);
  }
});

test('one class downloads as its own zip, with its own letter log', async () => {
  const group = classGroups(result).find((g) => g.label === 'Grade 7, 7A');
  const jobs = planFiles(result, rules, group);
  assert.deepEqual(jobs.map((j) => j.path), [
    '2_Print_by_class/Grade 7/7A_Parent_letters.docx',
    '3_Individual_letters/Grade 7/7A/A01_Sample Student A_T2.docx',
    '3_Individual_letters/Grade 7/7A/A02_Sample Student B_T3.docx',
    '2_Print_by_class/Grade 7/7A_Home_learning_booklets.pdf',
    '4_Individual_booklets/Grade 7/7A/A02_Sample Student B_Home_learning_booklet.pdf',
  ]);
  const built = await buildDownload({ result, rules, templates, libs, group });
  assert.equal(built.name, 'ADEK_Letters_Sample Campus_Fall 2026_Grade 7 7A.zip');
  const zip = new PizZip(built.file);
  assert.equal(Object.keys(zip.files).filter((n) => !zip.files[n].dir).length, jobs.length + 1);
  assert.deepEqual(readRows(XLSX, zip.file('Letter_Log.xlsx').asUint8Array()).map((r) => r.student_id), ['A01', 'A02']);
});

test('two students with the same ID and name still get two files', () => {
  const twin = JSON.parse(JSON.stringify(result));
  const first = twin.students.find((s) => s.status === 'letter');
  twin.students.push(JSON.parse(JSON.stringify(first)));
  const singles = planFiles(twin, rules).filter((j) => j.kind === 'single').map((j) => j.path);
  assert.equal(new Set(singles).size, singles.length);
});

test('a student with no class goes in a No class folder', () => {
  const copy = JSON.parse(JSON.stringify(result));
  const s = copy.students.find((x) => x.student_id === 'A02');
  s.class = '';
  const paths = planFiles(copy, rules).map((j) => j.path);
  assert.ok(paths.includes('2_Print_by_class/Grade 7/No class_Parent_letters.docx'));
  assert.ok(paths.includes('3_Individual_letters/Grade 7/No class/A02_Sample Student B_T3.docx'));
});

test('the wording file carries the drafts, and uploading it back makes them the teacher wording', () => {
  const sheet = wordingSheet(result);
  assert.equal(sheet.rows.length, 7);
  assert.ok(sheet.rows.every((r) => r.strengths && !r.strengths.includes('[Teacher to complete')));
  const edited = readRows(XLSX, writeWorkbook(XLSX, [sheet]));
  edited.find((r) => r.student_id === 'A02').strengths = 'Edited by the teacher.';
  const again = prepare(school, readNweaFiles(csvFiles), fixture, edited, rules);
  const b = again.students.find((s) => s.student_id === 'A02');
  assert.equal(b.data.strengths, 'Edited by the teacher.');
  assert.equal(b.wording_source, 'teacher');
  assert.equal(again.counts.missing_teacher_wording, 0);
});

test('with ASG files only, wording is missing and the wording file leaves those cells blank', () => {
  const asgOnly = prepare(school, readNweaFiles(csvFiles.filter((f) => f.name.startsWith('ASG'))), fixture, [], rules);
  assert.equal(asgOnly.counts.missing_teacher_wording, 7);
  assert.equal(asgOnly.counts.wording_drafted, 0);
  assert.ok(wordingSheet(asgOnly).rows.every((r) => r.strengths === ''));
});

test('the grades template can be filled with the students from the MAP files', () => {
  const nwea = readNweaFiles(csvFiles);
  const template = new Uint8Array(readFileSync(here('../data/Internal_Grades_Template.xlsx')));
  const filled = fillGradesTemplate(XLSX, template, gradesRoster(nwea));
  const rows = readRows(XLSX, filled);
  assert.equal(rows.length, 11);
  assert.deepEqual(Object.keys(rows[0]), ['student_id', 'student_name', 'grade', 'class', 'english_mark', 'mathematics_mark', 'science_mark']);
  assert.deepEqual(rows.find((r) => r.student_id === 'A02'), { student_id: 'A02', student_name: 'Sample Student B', grade: 7, class: '7A', english_mark: null, mathematics_mark: null, science_mark: null });
  assert.deepEqual(rows.map((r) => r.grade), [...rows.map((r) => r.grade)].sort((a, b) => a - b));
  assert.equal(XLSX.read(filled).SheetNames.length, XLSX.read(template).SheetNames.length); // the instructions sheet is kept
  // With the marks typed in, it routes like any other grades file.
  rows.forEach((r) => { const f = fixture.find((x) => x.student_id === r.student_id); Object.assign(r, { english_mark: f.english_mark, mathematics_mark: f.mathematics_mark, science_mark: f.science_mark }); });
  const routed = prepare(school, nwea, rows, [], rules);
  assert.deepEqual([routed.counts.T2, routed.counts.T3, routed.counts.T4, routed.counts.held], [2, 2, 3, 3]);
  assert.deepEqual(routed.missing_columns, []);
});

test('a student ID that looks like a number stays text in the filled template', () => {
  const template = new Uint8Array(readFileSync(here('../data/Internal_Grades_Template.xlsx')));
  const rows = readRows(XLSX, fillGradesTemplate(XLSX, template, [{ student_id: '00123', student_name: 'Sample Student', grade: 4, class: '4A' }]));
  assert.equal(rows[0].student_id, '00123');
});

test('the zip writer makes a valid zip that keeps every byte and UTF-8 names', async () => {
  const { ZipWriter, concat, crc32 } = await import('../src/zipwriter.js');
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926); // the standard check value
  const z = new ZipWriter(new Date(2027, 0, 5, 9, 30));
  const docx = new Uint8Array(readFileSync(here('../templates/Template_2_On_Track.docx')));
  z.add('3_Individual_letters/Grade 7/7A/A01_Maryam Al Nuaimi_T2.docx', docx);
  z.add('notes/مرحبا.txt', new TextEncoder().encode('hello'));
  z.add('empty.txt', new Uint8Array(0));
  const back = new PizZip(concat(z.finish()));
  assert.deepEqual(Object.keys(back.files).filter((n) => !back.files[n].dir).sort(), ['3_Individual_letters/Grade 7/7A/A01_Maryam Al Nuaimi_T2.docx', 'empty.txt', 'notes/مرحبا.txt']);
  assert.deepEqual(back.file('3_Individual_letters/Grade 7/7A/A01_Maryam Al Nuaimi_T2.docx').asUint8Array(), docx);
  assert.equal(back.file('notes/مرحبا.txt').asText(), 'hello');
});

test('every template and every Word file in the download is well-formed XML', async () => {
  const { DOMParser } = require('@xmldom/xmldom');
  const strict = (xml, where) => new DOMParser({ onError: (level, msg) => { if (level !== 'warning') throw new Error(`${where}: ${msg}`); } }).parseFromString(xml, 'text/xml');
  const parts = (bytes, where) => {
    const z = new PizZip(bytes);
    for (const n of Object.keys(z.files).filter((f) => /\.(xml|rels)$/.test(f))) strict(z.file(n).asText(), `${where} ${n}`);
  };
  for (const [name, bytes] of Object.entries(templates)) parts(bytes, name);
  const built = await buildDownload({ result, rules, templates, libs });
  const zip = new PizZip(built.file);
  for (const n of Object.keys(zip.files).filter((f) => f.endsWith('.docx') || f.endsWith('.xlsx'))) parts(zip.file(n).asUint8Array(), n);
});
