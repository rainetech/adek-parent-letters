// Run with: node --test
// The home learning booklet: who gets one, what it says, and that it draws as a PDF. Then the school's own look.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { readNweaFiles } from '../src/nwea.js';
import { prepare } from '../src/prepare.js';
import { BOOKLET, BOOKLET_LENGTHS, attachBooklets, bookletFileName, bookletModel, buildBooklets, firstName, pdfText, shareQuestions, tidyName, wantsBooklet } from '../src/booklet.js';
import { bookletTheme, brandColours, brandTemplate, brandTemplates, cleanHex, contrastWithWhite, isCustomBrand, normaliseBrand, readable } from '../src/brand.js';
import { buildClassBooklets, classGroups, renderLetter } from '../src/letters.js';

const require = createRequire(import.meta.url);
const libs = { XLSX: require('xlsx'), PizZip: require('pizzip'), Docxtemplater: require('docxtemplater'), JsPDF: require('jspdf').jsPDF };
const here = (p) => new URL(p, import.meta.url);
const rules = JSON.parse(readFileSync(here('../data/letter_rules.json')));
const plan = { ...JSON.parse(readFileSync(here('../data/home_activities.json'))), more: JSON.parse(readFileSync(here('../data/home_activities_more.json'))) };
const school = JSON.parse(readFileSync(here('./fixtures/school.json')));
const grades = JSON.parse(readFileSync(here('./fixtures/internal_grades.json')));
const sampleDir = here('../sample/');
const csvFiles = readdirSync(sampleDir).filter((f) => f.endsWith('.csv')).map((name) => ({ name, text: readFileSync(new URL(name, sampleDir), 'utf8') }));
const templates = Object.fromEntries(Object.values(rules.templates).map((t) => [t.file, new Uint8Array(readFileSync(here(`../templates/${t.file}`)))]));
const EM_DASH = String.fromCharCode(0x2014);

const nwea = readNweaFiles(csvFiles);
const result = prepare(school, nwea, grades, [], rules);
const counts = attachBooklets(result, nwea, rules, plan, 'support');
const by = Object.fromEntries(result.students.map((s) => [s.student_id, s]));
// How many pages a PDF has, read from its page tree.
const pagesOf = (bytes) => Number(Buffer.from(bytes).toString('latin1').match(/\/Type \/Pages[\s\S]*?\/Count (\d+)/)[1]);

test('the growth goal is read from the ASG file: the projected score at the end of the comparison period', () => {
  const f = nwea.students.find((s) => s.student_id === 'A06');
  assert.deepEqual(f.subjects.eng_read.goal, { rit: 211, growth: 7, by: 'Spring 2027' });
  // A file that already holds the End score has no goal still ahead.
  const done = readNweaFiles([{ name: 'ASG.csv', text: 'TermTested,GrowthComparisonPeriod,StudentID,StudentLastName,StudentFirstName,StudentGrade,Course,StartRIT,StartPercentile,EndRIT,EndPercentile,ProjectedRIT,ProjectedGrowth\n'
    + 'Spring 2026-2027,Fall 2026 - Spring 2027,Z1,Last,First,5,Reading,204,30,212,41,211,7\n' }]);
  assert.equal(done.students[0].subjects.eng_read.rit, 212);
  assert.equal(done.students[0].subjects.eng_read.goal, null);
});

test('by default the booklets go to students on Templates 3 and 4', () => {
  const letters = result.students.filter((s) => s.status === 'letter');
  assert.equal(counts.booklets, letters.filter((s) => s.template !== 'T2').length);
  assert.equal(counts.booklets, 5);
  for (const s of result.students) {
    assert.equal(Boolean(s.booklet), s.status === 'letter' && s.template !== 'T2', s.student_id);
    assert.equal(s.home_plan, Boolean(s.booklet));
  }
  assert.equal(wantsBooklet(by.A01, 'support'), false);
  assert.equal(wantsBooklet(by.A01, 'all'), true);
  assert.equal(wantsBooklet(by.A02, 'none'), false);
  assert.equal(wantsBooklet(by.A04, 'all'), false); // held: no letter, so no booklet
});

test('for everyone, a student who is on track gets a booklet for the two subjects with most room to grow', () => {
  const copy = prepare(school, nwea, grades, [], rules);
  assert.equal(attachBooklets(copy, nwea, rules, plan, 'all').booklets, 7);
  const a = copy.students.find((s) => s.student_id === 'A01').booklet;
  assert.equal(a.template, 'T2');
  assert.equal(a.subjects.length, 2);
  assert.match(a.intro, /is on track/);
  assert.equal(attachBooklets(copy, nwea, rules, plan, 'none').booklets, 0);
  assert.ok(copy.students.every((s) => s.booklet === null));
});

test('a booklet works on the subjects its letter is about, weakest first, and says where each starts and its goal', () => {
  const b = by.A02.booklet; // Template 3: mathematics, then English reading
  assert.deepEqual(b.subjects.map((s) => s.label), ['Mathematics', 'English: Reading']);
  assert.equal(b.first_name, 'Sample');
  assert.equal(b.meeting_due_by, '19 January 2027');
  assert.equal(b.results.length, 4);
  assert.deepEqual(b.results.filter((r) => r.in_booklet).map((r) => r.key).sort(), ['eng_read', 'math']);
  const maths = b.subjects[0];
  assert.ok(maths.rit > 0 && maths.goal.rit > maths.rit && maths.goal.by === 'Spring 2027');
  assert.match(maths.goal_line, /^From RIT \d+ now to RIT \d+ by Spring 2027: \d+ points? of growth\.$/);
  assert.ok(maths.start_with.length > 3);
  assert.equal(maths.blocks.length, 1);
  assert.deepEqual(maths.then, []);
  assert.deepEqual([maths.blocks[0].n, maths.blocks[0].from, maths.blocks[0].to], [1, 1, 4]);
  assert.equal(maths.blocks[0].activities.length, 6);
  assert.ok(maths.blocks[0].questions.length >= 10 && maths.blocks[0].answers.length === maths.blocks[0].questions.length);
  assert.match(b.scope, /^It works on mathematics and English reading/);
  // No more than three subjects, however many the letter is about.
  assert.equal(by.A03.booklet.subjects.length, BOOKLET.max_subjects);
  assert.match(by.A03.booklet.scope, /teachers will talk through science with you/);
});

test('the four weeks: one activity a subject each week, and every practice question used once in the quick checks', () => {
  for (const s of result.students.filter((x) => x.booklet)) {
    const b = s.booklet;
    assert.equal(b.weeks.length, 4);
    for (const subject of b.subjects) {
      const ranges = b.weeks.flatMap((w) => w.checks.filter((c) => c.key === subject.key));
      const used = ranges.flatMap((c) => Array.from({ length: c.to - c.from + 1 }, (_, i) => c.from + i));
      assert.deepEqual(used, subject.blocks[0].questions.map((q) => q.n), `${s.student_id} ${subject.key}`);
    }
    const perWeek = b.subjects.length === 1 ? 2 : b.subjects.length;
    for (const week of b.weeks.slice(0, 3)) assert.equal(week.sessions.length, perWeek, `${s.student_id} week ${week.n}`);
    const titles = b.weeks.flatMap((w) => w.sessions.filter((x) => x.kind === 'activity').map((x) => `${x.key}:${x.title}`));
    assert.equal(new Set(titles).size, titles.length, `${s.student_id}: an activity is not repeated`);
    assert.ok(!JSON.stringify(b).includes(EM_DASH));
    assert.ok(!JSON.stringify(b).includes('undefined'));
  }
  assert.equal(by.A06.booklet.subjects.length, 1); // one subject: two activities a week, then favourites
  assert.equal(by.A06.booklet.weeks[3].sessions[0].kind, 'choice');
  assert.deepEqual(shareQuestions(12, 4), [{ from: 1, to: 3 }, { from: 4, to: 6 }, { from: 7, to: 9 }, { from: 10, to: 12 }]);
  assert.deepEqual(shareQuestions(2, 4), [{ from: 1, to: 1 }, { from: 2, to: 2 }, null, null]);
});

test('eight or twelve weeks: four-week blocks, each on the next goal area, weakest first', async () => {
  assert.deepEqual(BOOKLET_LENGTHS, [4, 8, 12]);
  const mapOf = (id) => nwea.students.find((x) => x.student_id === id);
  const twelve = bookletModel(by.A02, mapOf('A02'), rules, plan, 12);
  assert.equal(twelve.weeks.length, 12);
  assert.deepEqual(twelve.weeks.map((w) => w.block), [1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3]);
  assert.match(twelve.intro, /for twelve weeks\.$/);
  assert.match(twelve.scope, /Every four weeks it moves on to a new area of each subject/);
  for (const subject of twelve.subjects) {
    assert.deepEqual(subject.blocks.map((b) => [b.n, b.from, b.to]), [[1, 1, 4], [2, 5, 8], [3, 9, 12]]);
    assert.equal(new Set(subject.blocks.map((b) => b.area_code)).size, 3, `${subject.key}: three different areas`);
    assert.equal(subject.start_with, subject.blocks[0].start_with);
    assert.deepEqual(subject.then, [subject.blocks[1].start_with, subject.blocks[2].start_with]);
    assert.match(subject.blocks[1].focus_note, /^Weeks 5 to 8 move on to /);
    for (const block of subject.blocks) {
      // Every question of a block is used once, in that block's own four weeks.
      const checks = twelve.weeks.flatMap((w) => w.checks.filter((c) => c.key === subject.key && c.block === block.n).map((c) => ({ week: w.block, ...c })));
      assert.ok(checks.every((c) => c.week === block.n));
      assert.deepEqual(checks.flatMap((c) => Array.from({ length: c.to - c.from + 1 }, (_, i) => c.from + i)), block.questions.map((q) => q.n));
      assert.equal(block.answers.length, block.questions.length);
    }
  }
  const titles = twelve.weeks.flatMap((w) => w.sessions.filter((x) => x.kind === 'activity').map((x) => `${x.key}:${x.title}`));
  assert.equal(new Set(titles).size, titles.length, 'twelve weeks, and no activity twice');
  assert.ok(!JSON.stringify(twelve).includes(EM_DASH));

  // Eight weeks is the first two of those blocks; four weeks is the booklet as before.
  const eight = bookletModel(by.A02, mapOf('A02'), rules, plan, 8);
  assert.equal(eight.weeks.length, 8);
  assert.deepEqual(eight.subjects[0].blocks.map((b) => b.area_code), twelve.subjects[0].blocks.slice(0, 2).map((b) => b.area_code));
  assert.deepEqual(bookletModel(by.A02, mapOf('A02'), rules, plan, 4), by.A02.booklet);

  // One subject: two activities a week for three weeks of each block, then favourites.
  const one = bookletModel(by.A06, mapOf('A06'), rules, plan, 12);
  assert.deepEqual(one.weeks.map((w) => w.sessions.length), [2, 2, 2, 1, 2, 2, 2, 1, 2, 2, 2, 1]);
  assert.deepEqual([3, 7, 11].map((i) => one.weeks[i].sessions[0].kind), ['choice', 'choice', 'choice']);

  // The whole set at once, and the PDFs grow with the weeks.
  const copy = prepare(school, nwea, grades, [], rules);
  assert.equal(attachBooklets(copy, nwea, rules, plan, 'support', 12).booklets, 5);
  assert.ok(copy.students.filter((s) => s.booklet).every((s) => s.booklet.weeks.length === 12));
  const four = await buildBooklets(libs.JsPDF, [by.A02.booklet]);
  const long = await buildBooklets(libs.JsPDF, [twelve]);
  assert.ok(long.pages > four.pages && long.pages <= 60, `${long.pages} pages`);
  assert.equal(pagesOf(long.file), long.pages);
});

test('names and text are made safe for the PDF', () => {
  assert.equal(tidyName('ARYA  MARTIN'), 'Arya Martin');
  assert.equal(tidyName("O'BRIEN-SMITH, AL"), "O'Brien-Smith, Al");
  assert.equal(tidyName('Sara bint Ali'), 'Sara bint Ali');
  assert.equal(firstName('ARYA MARTIN'), 'Arya');
  assert.equal(firstName('(A01)'), 'your child');
  assert.equal(pdfText('Mangrove trees (القرم) grow'), 'Mangrove trees grow');
  assert.equal(pdfText('h ≥ 120 and 3 × 4'), 'h ≥ 120 and 3 × 4'); // drawn from the Symbol font, and Latin-1
  assert.equal(pdfText('Zoë Łukasz 5 − 2'), 'Zoë Lukasz 5 - 2');
  assert.equal(bookletFileName(by.A02.booklet), 'A02_Sample Student B_Home_learning_booklet.pdf');
});

test('a booklet draws as a PDF, and a class file brings each booklet to an even number of pages', async () => {
  const one = await buildBooklets(libs.JsPDF, [by.A02.booklet]);
  assert.equal(Buffer.from(one.file.slice(0, 5)).toString('latin1'), '%PDF-');
  assert.ok(one.pages >= 8 && one.pages <= 16, `${one.pages} pages`);
  assert.equal(pagesOf(one.file), one.pages);
  const text = Buffer.from(one.file).toString('latin1');
  assert.match(text, /Home learning booklet: Sample Student B/); // the document title

  const group = classGroups(result).find((g) => g.label === 'Grade 8, 8B');
  const single = await buildClassBooklets({ group, result, libs, theme: bookletTheme(null) });
  assert.equal(single.name, 'Sample Campus_Grade 8 8B_Home_learning_booklets.pdf');
  assert.equal(single.booklets, 1);

  const models = result.students.filter((s) => s.booklet).map((s) => s.booklet);
  const duplex = await buildBooklets(libs.JsPDF, models, undefined, { duplex: true });
  const simplex = await buildBooklets(libs.JsPDF, models, undefined, { duplex: false });
  assert.equal(duplex.pages % 2, 0);
  assert.ok(duplex.pages >= simplex.pages && duplex.pages - simplex.pages <= models.length);
  await assert.rejects(() => buildBooklets(libs.JsPDF, []), /No booklets/);
});

test('a school look: colours are cleaned, kept readable and mapped onto the template colours', () => {
  assert.equal(cleanHex('#2b5c8a'), '2B5C8A');
  assert.equal(cleanHex('abc'), 'AABBCC');
  assert.equal(cleanHex('blue', '111111'), '111111');
  assert.ok(contrastWithWhite(readable('FFD400')) >= 4.5); // a yellow is darkened until white text reads on it
  assert.equal(readable('2B5C8A'), '2B5C8A');
  assert.equal(isCustomBrand(null), false);
  assert.equal(isCustomBrand({ primary: '#2B5C8A', accent: 'e07b1a' }), false);
  assert.equal(isCustomBrand({ primary: '1F6B4F' }), true);
  const colours = brandColours({ primary: '1F6B4F', accent: 'C98A1B' });
  assert.equal(colours['2B5C8A'], '1F6B4F');
  assert.equal(colours.E07B1A, 'C98A1B');
  assert.equal(normaliseBrand({ logo: { width: 0, height: 10, png: new Uint8Array(1) } }).logo, null);
  assert.equal(brandTemplates(libs.PizZip, templates, null), templates); // the default look leaves the templates alone
});

test('a school look: the letters carry the colours and the logo, and still fill in', () => {
  // The smallest PNG there is, standing in for a school's logo.
  const png = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'));
  const brand = { primary: '1F6B4F', accent: 'C98A1B', logo: { png, width: 300, height: 300 } };
  const file = rules.templates.T3.file;
  const branded = brandTemplate(libs.PizZip, templates[file], brand);
  const zip = new libs.PizZip(branded);
  const xml = zip.file('word/document.xml').asText();
  assert.ok(xml.includes('1F6B4F') && !xml.includes('2B5C8A') && !xml.includes('E07B1A'));
  assert.ok(zip.file('word/media/school-logo.png'));
  assert.ok(zip.file('word/header1.xml').asText().includes('r:embed="rIdSchoolLogo"'));
  assert.ok(zip.file('word/_rels/header1.xml.rels').asText().includes('media/school-logo.png'));
  // The text area is as tall as before: what the logo takes at the top is given back at the bottom.
  const [, top, bottom] = xml.match(/<w:pgMar w:top="(\d+)" w:right="1300" w:bottom="(\d+)"/).map(Number);
  assert.ok(top > 900 && top + bottom <= 2200, `${top} + ${bottom}`);
  // Without a logo only the colours change.
  const coloursOnly = new libs.PizZip(brandTemplate(libs.PizZip, templates[file], { primary: '1F6B4F' }));
  assert.equal(coloursOnly.file('word/media/school-logo.png'), null);
  assert.ok(coloursOnly.file('word/document.xml').asText().includes('<w:pgMar w:top="900"'));

  const all = brandTemplates(libs.PizZip, templates, brand);
  const letter = new libs.PizZip(renderLetter({ student: by.A02, result, rules, templates: all, libs })).file('word/document.xml').asText();
  assert.ok(letter.includes('Sample Student B') && !letter.includes('{{') && letter.includes('1F6B4F'));
  const theme = bookletTheme(brand);
  assert.equal(theme.primary, '1F6B4F');
  assert.equal(theme.logo.width, 300);
});
