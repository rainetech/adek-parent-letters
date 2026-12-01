// Browser checks for the built page. Run with Playwright:
//
//   npm run build && npm run check
//   TARGET=https://example.github.io/adek-parent-letters/ npm run check     (the live site)
//   BROWSER=webkit npm run check                                            (Safari's engine)
//   PW_CHANNEL=chrome npm run check                                         (an installed Chrome instead of Playwright's)
//   BIG=0 npm run check                                                     (leave out the 3,000 student run)
//   SLOWDOWN=6 npm run check                                                (the 3,000 student run on a slower computer)
//
// What it holds the page to:
//   - it loads with no script errors and no Content-Security-Policy violations, and the policy has connect-src 'none';
//   - from the first load to the last download it makes no network request other than the page itself;
//   - the six sample CSVs and the sample grades give Template 2: 2, Template 3: 2, Template 4: 3,
//     Template 1B only: 1, held: 3, skipped: 1, wording drafted: 7, wording missing: 0;
//   - the zip holds 7 individual letters, the class packs, the 4 all-family documents and a log with 12 rows,
//     with no {{ and no "undefined" in any letter, and every letter in a pack on a new page;
//   - the two ASG files alone still route everyone, with wording missing: 7;
//   - a grades file with a missing column is named and stops the download;
//   - school details are remembered, student data is never stored;
//   - a student name that looks like HTML is shown as text;
//   - the page fits a 1366 px wide laptop screen and contains no em dash;
//   - the Print by class list shows every class, and a class downloads as one Word file with its letters in name
//     order, each on a new page;
//   - in host mode (#host) the upload steps are gone, a host page's data gives the same counts as the samples,
//     and a class still downloads;
//   - a school of 3,000 students builds while the page keeps responding.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const PizZip = require('pizzip');
const XLSX = require('xlsx');
const playwright = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { readNweaFiles } = await import('../src/nwea.js');

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const rawTarget = process.env.TARGET || path.join(root, 'dist', 'index.html');
const TARGET = /^https?:/.test(rawTarget) ? rawTarget : pathToFileURL(path.resolve(rawTarget)).href;
const engine = process.env.BROWSER || 'chromium';
const sample = (name) => path.join(root, 'sample', name);
const csvNames = fs.readdirSync(path.join(root, 'sample')).filter((f) => f.endsWith('.csv')).sort();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'adek-check-'));

let failures = 0;
function check(condition, message) {
  if (condition) console.log(`  ok   ${message}`);
  else { failures += 1; console.log(`  FAIL ${message}`); }
}

const browser = await playwright[engine].launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
const requests = [];
const problems = [];

async function openPage(context) {
  const page = await context.newPage();
  page.on('request', (r) => { if (!/^(data|blob):/.test(r.url())) requests.push(r.url()); });
  page.on('pageerror', (e) => problems.push(`error: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
  await page.goto(TARGET);
  await page.waitForSelector('#downloadBtn');
  return page;
}

const counts = (page) => page.$$eval('[data-count]', (nodes) => Object.fromEntries(nodes.map((n) => [n.dataset.count, Number(n.querySelector('.value').textContent.replace(/,/g, ''))])));
const text = (page, selector) => page.$eval(selector, (n) => n.textContent.trim());

async function fillSchool(page) {
  await page.fill('#f_principal_name', 'Principal Name');
  await page.fill('#f_contact_name_title', 'Ms Sample, Head of Middle School');
  await page.fill('#f_contact_details', 'sample.contact@example.com');
  await page.fill('#f_letter_date', '2027-01-05');
  await page.waitForFunction(() => !document.getElementById('downloadBtn').disabled);
}

async function saveDownload(page, selector, name) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.click(selector)]);
  const file = path.join(tmp, name);
  await download.saveAs(file);
  return { file, suggested: download.suggestedFilename() };
}

const docXml = (zip, name) => new PizZip(zip.file(name).asUint8Array()).file('word/document.xml').asText();
const sheetRows = (bytes) => { const b = XLSX.read(bytes); return XLSX.utils.sheet_to_json(b.Sheets[b.SheetNames[0]], { defval: null }); };

// ---------- 1. The samples, all six CSVs ----------
console.log(`\n${engine}: ${TARGET}\n\nSample files`);
const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, acceptDownloads: true });
let page = await openPage(context);

const csp = await page.$eval('meta[http-equiv="Content-Security-Policy"]', (n) => n.content);
check(/default-src 'none'/.test(csp) && /connect-src 'none'/.test(csp) && !/unsafe/.test(csp), 'the policy is default-src none, connect-src none, with nothing unsafe');
check(await page.$eval('#downloadBtn', (n) => n.disabled), 'the download button is off before any file is loaded');
check(await page.$eval('#filledTemplateBtn', (n) => n.hidden), 'the filled template is not offered before the MAP files are loaded');
check(/never uploaded|stay on this device/.test(await text(page, '#step1')), 'the upload panel states the privacy promise');

await page.setInputFiles('#mapInput', csvNames.map(sample));
await page.waitForFunction(() => document.querySelectorAll('#mapFilesTable tbody tr').length === 6);
const kinds = await page.$$eval('#mapFilesTable tbody tr td:nth-child(2)', (cells) => cells.map((c) => c.textContent));
check(kinds.filter((k) => k === 'ASG').length === 2 && kinds.filter((k) => k === 'Class Profile').length === 4, 'two ASG and four Class Profile files recognised');
check(await text(page, '#statWindow') === 'Fall 2026', 'window found: Fall 2026');
check(await text(page, '#statStudents') === '11', '11 students with MAP results');
const rowsUsed = await page.$$eval('#mapFilesTable tbody tr td:nth-child(3)', (cells) => cells.map((c) => Number(c.textContent)));
check(rowsUsed.every((n) => n > 0), 'every file shows how many rows were used');

const filled = await saveDownload(page, '#filledTemplateBtn', 'filled.xlsx');
const filledRows = sheetRows(fs.readFileSync(filled.file));
check(filled.suggested === 'Internal_Grades_To_Complete.xlsx' && filledRows.length === 11 && filledRows.every((r) => r.student_id && r.student_name && r.grade && r.class && r.english_mark === null),
  'the grades template downloads with the 11 students filled in and the marks empty');
await page.setInputFiles('#gradesInput', sample('Internal_Grades.xlsx'));
await page.waitForSelector('[data-count="T2"]');
check(await page.inputValue('#f_school_name') === 'Sample Campus', 'school name prefilled from the MAP files');
check(await page.inputValue('#f_assessment_window') === 'Fall 2026', 'assessment window prefilled');
check(/^\d{4}-\d{2}-\d{2}$/.test(await page.inputValue('#f_letter_date')), 'letter date defaults to today');
const c1 = await counts(page);
const want = { T2: 2, T3: 2, T4: 3, no_map: 1, held: 3, skipped: 1, wording_drafted: 7, wording_missing: 0 };
check(JSON.stringify(c1) === JSON.stringify(want), `counts are ${JSON.stringify(want)} (got ${JSON.stringify(c1)})`);

// Editing wording on the page, without the spreadsheet.
await page.selectOption('#filterWording', 'drafted');
check((await page.$$('#studentsTable tbody tr')).length === 7, 'the wording filter shows the 7 drafted letters');
await page.selectOption('#filterWording', '');
const rowL = page.locator('#studentsTable tbody tr', { hasText: 'Sample Student L' });
await rowL.locator('.edit-btn').click();
const boxes = await page.$$eval('.edit-row textarea', (list) => list.map((t) => ({ field: t.dataset.field, value: t.value })));
check(boxes.map((b) => b.field).join(',') === 'strengths,skills_to_develop' && boxes.every((b) => b.value.length > 20), 'the editor opens with the drafts for the wording a Template 4 letter uses');
await page.fill('.edit-row textarea[data-field="strengths"]', 'Typed into the page for the check.');
await page.click('.edit-row [data-action="save"]');
await page.waitForFunction(() => !document.querySelector('.edit-row'));
check((await rowL.locator('.wording-label').textContent()) === 'Edited here', 'the saved wording is marked as edited here');
const c1b = await counts(page);
check(c1b.wording_drafted === 6 && c1b.T4 === 3, 'the counts follow the edit (wording drafted: 6)');
check(await page.evaluate(() => !JSON.stringify(Object.entries(localStorage)).includes('Typed into the page')), 'edited wording is not stored on the device');
check(await page.$eval('#downloadBtn', (n) => n.disabled) && !(await page.$eval('#formNotice', (n) => n.hidden)), 'blank school details are named and hold the download');
await fillSchool(page);

check(/: 0$/.test(await text(page, '#noGradesTitle')), 'tested but not in the grades file: 0');
check(/: 1$/.test(await text(page, '#noMapTitle')) && /Sample Student E/.test(await text(page, '#noMapList')), 'in the grades file with no MAP result: Sample Student E');
check((await page.$$('#heldTable tbody tr')).length === 3, 'three held students listed with a reason');
check((await page.$$eval('#heldTable tbody tr td:last-child', (cells) => cells.every((c) => c.textContent.length > 10))), 'each held student has a reason');
check((await page.$$('#studentsTable tbody tr')).length === 12, 'the student table has 12 rows');
await page.selectOption('#filterLetter', 'T4');
check((await page.$$('#studentsTable tbody tr')).length === 3, 'filter by letter: Template 4 shows 3');
await page.selectOption('#filterGrade', '6');
check((await page.$$('#studentsTable tbody tr')).length === 1, 'filter by letter and grade: Grade 6 Template 4 shows 1');
await page.selectOption('#filterLetter', '');
await page.selectOption('#filterGrade', '');
check(await page.evaluate(() => [...document.querySelectorAll('[hidden]')].every((n) => getComputedStyle(n).display === 'none')), 'everything marked hidden is hidden');
check(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), 'no sideways scrolling at 1366 px wide');
check(!(await page.evaluate(() => document.body.innerText)).includes(String.fromCharCode(0x2014)), 'no em dash anywhere on the page');

const wording = await saveDownload(page, '#wordingBtn', 'Teacher_Wording.xlsx');
const wordingRows = sheetRows(fs.readFileSync(wording.file));
check(wording.suggested === 'Teacher_Wording.xlsx' && wordingRows.length === 7, 'Teacher_Wording.xlsx has 7 rows');
check(JSON.stringify(Object.keys(wordingRows[0])) === JSON.stringify(['student_id', 'student_name', 'class', 'letter', 'focus_subject', 'strengths', 'skills_to_develop', 'learning_goals']), 'with the expected columns');
check(wordingRows.every((r) => r.strengths), 'and a drafted strength for every student');

const template = await saveDownload(page, '#templateBtn', 'template.xlsx');
check(template.suggested === 'Internal_Grades_Template.xlsx' && fs.readFileSync(template.file).equals(fs.readFileSync(path.join(root, 'data', 'Internal_Grades_Template.xlsx'))), 'the blank grades template downloads unchanged');
const sampleGrades = await saveDownload(page, '#sampleGradesBtn', 'sample.xlsx');
check(sheetRows(fs.readFileSync(sampleGrades.file)).length === 12, 'the sample grades file downloads');

const pack = await saveDownload(page, '#downloadBtn', 'letters.zip');
check(pack.suggested === 'ADEK_Letters_Sample Campus_Fall 2026.zip', `zip is named ${pack.suggested}`);
// The coffee button and prompt, as on the teacher MAP dashboard: a plain link, and a prompt after the download.
const coffee = await page.$eval('#supportDockCoffee', (a) => ({ href: a.href, rel: a.rel, target: a.target, shown: !a.closest('[hidden]') }));
check(coffee.shown && coffee.href === 'https://www.buymeacoffee.com/Rainetech' && /noopener/.test(coffee.rel) && /noreferrer/.test(coffee.rel) && coffee.target === '_blank',
  'the Buy me a coffee button is a plain link that opens in a new tab');
await page.waitForSelector('#supportBackdrop:not([hidden])', { timeout: 8000 });
check(/Was this useful/.test(await text(page, '#supportPrompt')) && await page.$eval('#supportPromptCoffee', (a) => a.href) === coffee.href, 'the coffee prompt appears after the letters download');
await page.click('#supportPromptNever');
check(await page.$eval('#supportBackdrop', (n) => n.hidden) && await page.evaluate(() => localStorage.getItem('adek-parent-letters.support-prompt-off')) === 'yes',
  'Don\'t show this again closes it and is remembered');
const zip = new PizZip(fs.readFileSync(pack.file));
const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
const singles = names.filter((n) => n.startsWith('3_Individual_letters/'));
const packs = names.filter((n) => n.startsWith('2_Print_packs/'));
check(singles.length === 7, '7 individual letters');
check(names.filter((n) => n.startsWith('1_All_families/')).length === 4, '4 documents for all families');
check(packs.length >= 5 && packs.includes('2_Print_packs/Grade 7/7A_Template_3.docx'), `${packs.length} class packs, one per class per template`);
check(singles.includes('3_Individual_letters/Grade 7/7A/A02_Sample Student B_T3.docx'), 'individual letters sit in grade and class folders');
check(names.every((n) => /^[\p{L}\p{N} _\-/.]+$/u.test(n)), 'every file name is safe');
const log = sheetRows(zip.file('Letter_Log.xlsx').asUint8Array());
check(log.length === 12, 'Letter_Log.xlsx has 12 rows');
check(['sent_on', 'sent_by', 'channel', 'meeting_date', 'meeting_attendees', 'plan_agreed', 'next_review_date', 'notes'].every((k) => k in log[0] && log.every((r) => r[k] === null)), 'the log ends with empty columns for the school record');
check(log.find((r) => r.student_id === 'A02').meeting_due_by === '19 January 2027', 'meeting due 14 days after the letter date');
const docs = names.filter((n) => n.endsWith('.docx'));
check(docs.every((n) => { const x = docXml(zip, n); return !x.includes('{{') && !x.includes('}}') && !x.includes('undefined'); }), `no {{ and no "undefined" in any of the ${docs.length} Word files`);
const singleXml = docXml(zip, '3_Individual_letters/Grade 7/7A/A02_Sample Student B_T3.docx');
// Each letter starts with one "page break before" paragraph, so a pack has exactly one per student in it.
const packStarts = packs.map((n) => (docXml(zip, n).match(/<w:pageBreakBefore\/>/g) || []).length);
const packSizes = packs.map((n) => {
  const [, grade, file] = n.split('/');
  const [cls, , num] = file.replace('.docx', '').split('_');
  return log.filter((r) => `Grade ${r.grade}` === grade && r.class === cls && r.letter === `Template ${num}`).length;
});
check(JSON.stringify(packStarts) === JSON.stringify(packSizes) && packStarts.reduce((a, b) => a + b, 0) === 7, `each letter in a pack starts on a new page (letters per pack: ${packStarts.join(', ')})`);
check((singleXml.match(/<w:pageBreakBefore\/>/g) || []).length === 1, 'an individual letter is one letter');
check(singleXml.includes('Home learning plan') && singleXml.indexOf('Home learning plan') > singleXml.indexOf('With kind regards'), 'a Template 3 letter is followed by its home learning plan');
check(singleXml.includes('Take it further') && singleXml.includes('Practice questions') && singleXml.includes('Answers, for you') && singleXml.includes('Grade 7 level'), 'the plan has further activities, Grade 7 practice questions and the answers');
check(!docXml(zip, '3_Individual_letters/Grade 7/7A/A01_Sample Student A_T2.docx').includes('Home learning plan'), 'a Template 2 letter has no home learning plan');
check(log.filter((r) => r.home_learning_plan === 'Yes').length === 5, 'the log records 5 home learning plans');
check(!(await page.$eval('#planNote', (n) => n.hidden)) && /drafts awaiting review/.test(await text(page, '#planNote')), 'the page says the activities are drafts to read first');
check(singleXml.includes('Sample Student B') && singleXml.includes('Principal Name') && singleXml.includes('5 January 2027'), 'an individual letter carries the student, the principal and the date');
check(docXml(zip, '3_Individual_letters/Grade 6/6A/A12_Sample Student L_T4.docx').includes('Typed into the page for the check.'), 'wording edited on the page is in the downloaded letter');
check(docXml(zip, '1_All_families/Template_1B_Grades_3-9_MAP_Growth.docx').includes('Sample Campus'), 'the all-family letters carry the school name');

await page.uncheck('#planToggle');
const noPlan = new PizZip(fs.readFileSync((await saveDownload(page, '#downloadBtn', 'letters_noplan.zip')).file));
check(Object.keys(noPlan.files).filter((n) => n.endsWith('.docx')).every((n) => !docXml(noPlan, n).includes('Home learning plan')), 'with the box unticked, no letter has a plan');
await page.check('#planToggle');
const stored = await page.evaluate(() => JSON.stringify(Object.entries(localStorage)));
check(stored.includes('Principal Name') && !/Sample Student|A0\d/.test(stored), 'school details are remembered, student data is not');

// Teacher wording uploaded back replaces the drafts.
wordingRows[0].strengths = 'Edited by the teacher for the check.';
const editedFile = path.join(tmp, 'Teacher_Wording_edited.xlsx');
const book = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(wordingRows), 'Teacher wording');
XLSX.writeFile(book, editedFile);
await page.setInputFiles('#wordingInput', editedFile);
await page.waitForFunction(() => /read\./.test(document.getElementById('wordingStatus').textContent));
const again = new PizZip(fs.readFileSync((await saveDownload(page, '#downloadBtn', 'letters2.zip')).file));
const editedName = Object.keys(again.files).find((n) => n.startsWith('3_') && n.includes(`/${wordingRows[0].student_id}_`));
check(docXml(again, editedName).includes('Edited by the teacher for the check.'), 'teacher wording uploaded in step 2 replaces the draft');
await page.waitForTimeout(3500);
check(await page.$eval('#supportBackdrop', (n) => n.hidden), 'the prompt does not come back after it was turned off');

// ---------- 2. A new visit remembers the school, then ASG files only ----------
console.log('\nASG files only');
await page.close();
page = await openPage(context);
check(await page.inputValue('#f_principal_name') === 'Principal Name', 'a later visit remembers the school details');
await page.setInputFiles('#mapInput', csvNames.filter((n) => n.startsWith('ASG')).map(sample));
await page.setInputFiles('#gradesInput', sample('Internal_Grades.xlsx'));
await page.waitForSelector('[data-count="T2"]');
const c2 = await counts(page);
const wantAsg = { ...want, wording_drafted: 0, wording_missing: 7 };
check(JSON.stringify(c2) === JSON.stringify(wantAsg), `everyone is still routed, with wording missing: 7 (got ${JSON.stringify(c2)})`);
await page.fill('#f_letter_date', '2027-01-05');
const asgZip = new PizZip(fs.readFileSync((await saveDownload(page, '#downloadBtn', 'letters3.zip')).file));
const asgSingle = Object.keys(asgZip.files).find((n) => n.startsWith('3_') && n.endsWith('.docx'));
check(docXml(asgZip, asgSingle).includes('[Teacher to complete: strengths]'), 'letters carry a clear placeholder for the teacher');
// With no drafts, wording can be typed straight in; closing the page with an edit not yet downloaded asks first.
await page.selectOption('#filterWording', 'complete');
check((await page.$$('#studentsTable tbody tr')).length === 7, 'the wording filter shows the 7 letters to complete');
await page.locator('#studentsTable tbody tr .edit-btn').first().click();
check(await page.$$eval('.edit-row textarea', (list) => list.every((t) => t.value === '')), 'with no draft, the boxes start empty rather than showing the placeholder');
await page.fill('.edit-row textarea[data-field="strengths"]', 'Typed with no draft.');
await page.click('.edit-row [data-action="save"]');
await page.waitForFunction(() => !document.querySelector('.edit-row'));
check((await counts(page)).wording_missing === 7, 'a letter with one box still empty is still counted as to complete');
let leaveAsked = false;
page.once('dialog', async (d) => { leaveAsked = d.type() === 'beforeunload'; await d.accept(); });
await page.close({ runBeforeUnload: true });
await page.waitForEvent('close', { timeout: 5000 }).catch(() => {});
check(leaveAsked, 'closing the page with edits that were not downloaded asks first');
page = await openPage(context);
await page.setInputFiles('#mapInput', csvNames.filter((n) => n.startsWith('ASG')).map(sample)); // the bad-input checks start from the ASG files

// ---------- 3. Bad input ----------
console.log('\nBad input');
const noMaths = path.join(tmp, 'grades_no_maths.csv');
fs.writeFileSync(noMaths, 'student_id,student_name,grade,class,english_mark,science_mark\nA01,Sample Student A,7,7A,88,84\n');
await page.setInputFiles('#gradesInput', noMaths);
await page.waitForFunction(() => !document.getElementById('columnsNotice').hidden);
check(/mathematics_mark/.test(await text(page, '#columnsNotice')) && !/english_mark|science_mark/.test(await text(page, '#columnsNotice')), 'a missing column is named exactly');
check(await page.$eval('#downloadBtn', (n) => n.disabled) && await page.$eval('#checkBody', (n) => n.hidden), 'and the check and the download stop');

const hostile = path.join(tmp, 'ASG_hostile.csv');
fs.writeFileSync(hostile, 'TermTested,SchoolName,ClassName,Subject,Course,StudentID,StudentLastName,StudentFirstName,StudentGrade,TestDate,StartRIT,StartPercentile\n'
  + 'Fall 2026-2027,Sample Campus,7A,Mathematics,Math K-12,Z99,<img src=x onerror=window.__hit=1>,<b>Bold</b>,7,9/22/26,220,50\n');
const hostileGrades = path.join(tmp, 'grades_hostile.csv');
fs.writeFileSync(hostileGrades, 'student_id,student_name,grade,class,english_mark,mathematics_mark,science_mark\nZ99,Hostile,7,"<script>window.__hit=1</script>",88,90,84\n');
await page.click('#clearMapBtn');
await page.setInputFiles('#mapInput', hostile);
await page.setInputFiles('#gradesInput', hostileGrades);
await page.waitForSelector('#studentsTable tbody tr td.name');
check(await page.evaluate(() => !window.__hit && !document.querySelector('#step3 img, #step3 b, #step1 img')), 'a name that looks like HTML is shown as text, not run');
check((await text(page, '#studentsTable tbody tr td.name')).includes('<'), 'and is shown as typed');

const notCsv = path.join(tmp, 'report.pdf');
fs.writeFileSync(notCsv, '%PDF-1.4 not a csv');
await page.setInputFiles('#mapInput', notCsv);
await page.waitForFunction(() => /not a CSV/.test(document.getElementById('mapStatus').textContent));
check(true, 'a file that is not a CSV is refused with a clear message');
const wrongCsv = path.join(tmp, 'other.csv');
fs.writeFileSync(wrongCsv, 'a,b,c\n1,2,3\n');
await page.setInputFiles('#mapInput', wrongCsv);
await page.waitForFunction(() => /Not recognised/.test(document.getElementById('mapFilesTable').textContent));
check(true, 'a CSV that is not a MAP export is shown as not recognised');

// ---------- 3b. Print by class, then host mode ----------
console.log('\nPrint by class');
await page.close();
page = await openPage(context);
await page.setInputFiles('#mapInput', csvNames.map(sample));
await page.setInputFiles('#gradesInput', sample('Internal_Grades.xlsx'));
await page.waitForSelector('[data-count="T2"]');
await fillSchool(page);
const classRows = await page.$$eval('#classTable tbody tr', (rows) => rows.map((r) => [...r.cells].map((c) => c.textContent.trim())));
check(classRows.length === 8 && classRows[4][0] === 'Grade 7, 7A' && classRows[4][1] === '2', `the class list has 8 classes (${classRows.map((r) => r[0]).join('; ')})`);
check(classRows.find((r) => r[0] === 'Grade 9, 9A')[7] === 'No letters', 'a class with no letters offers no download');
const classFile = await saveDownload(page, 'button[aria-label="Download the letters for Grade 7, 7A (Word)"]', 'class7A.docx');
const classXml = new PizZip(fs.readFileSync(classFile.file)).file('word/document.xml').asText();
check(classFile.suggested === 'Sample Campus_Grade 7 7A_Parent_letters.docx', `the class file is named ${classFile.suggested}`);
check((classXml.match(/<w:pageBreakBefore\/>/g) || []).length === 2 && classXml.indexOf('Sample Student A') < classXml.indexOf('Sample Student B') && !classXml.includes('{{'),
  'it holds both 7A letters in name order, each on a new page');
check(classXml.includes('Home learning plan'), 'with the home learning plan after the Template 3 letter');
await page.selectOption('#filterClass', '7A');
check((await page.$$('#studentsTable tbody tr')).length === 2, 'the class filter shows that class only');

console.log('\nHost mode');
await page.close();
const hostPage = await context.newPage();
hostPage.on('request', (r) => { if (!/^(data|blob):/.test(r.url())) requests.push(r.url()); });
hostPage.on('pageerror', (e) => problems.push(`error: ${e.message}`));
hostPage.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
await hostPage.goto(`${TARGET.split('#')[0]}#host`);
await hostPage.waitForSelector('#downloadBtn');
const hidden = await hostPage.evaluate(() => ['step1', 'step2', 'supportDock'].map((id) => document.getElementById(id).hidden));
check(hidden.every(Boolean), 'the upload steps and the coffee button are not shown');
check(await text(hostPage, '#step3 .step-number') === '1' && await text(hostPage, '#step4 .step-number') === '2', 'the two steps left are numbered 1 and 2');
check(/Waiting for the results/.test(await text(hostPage, '#checkWaiting')), 'it waits for the host page');
await hostPage.evaluate(() => window.ParentLettersHost.waiting('Opening the campus results.'));
check(await text(hostPage, '#checkWaiting') === 'Opening the campus results.', 'the host can say what it is doing');
const hostNwea = readNweaFiles(csvNames.map((name) => ({ name, text: fs.readFileSync(sample(name), 'utf8') })));
const hostGrades = JSON.parse(fs.readFileSync(path.join(root, 'test', 'fixtures', 'internal_grades.json'), 'utf8'));
const loaded = await hostPage.evaluate(({ nwea, grades }) => window.ParentLettersHost.load({
  nwea, grades, hasAreas: true, schoolKey: 'HC', note: 'From the host page.', school: { school_name: 'Host Campus', assessment_window: 'Fall 2026', principal_name: 'Host Principal' },
}), { nwea: hostNwea, grades: hostGrades });
check(loaded.ok && loaded.students === 12, `load() takes the data (${JSON.stringify(loaded)})`);
const hostCounts = await counts(hostPage);
check(JSON.stringify(hostCounts) === JSON.stringify(want), `the same counts as the samples: ${JSON.stringify(hostCounts)}`);
check(await hostPage.inputValue('#f_school_name') === 'Host Campus' && await hostPage.inputValue('#f_principal_name') === 'Host Principal', 'the school details come from the host');
check(await hostPage.evaluate(() => JSON.parse(localStorage.getItem('adek-parent-letters.school:HC')).school_name) === 'Host Campus', 'and are remembered for that school only');
check(await text(hostPage, '#lede') === 'From the host page.', 'with the host\'s line about where the data came from');
check(/instructional area in their MAP results/.test(await text(hostPage, '#wordingHelp')) && !(await hostPage.$eval('#wordingBlock', (n) => n.closest('[hidden]'))), 'wording is drafted, and the teacher wording file can still be added');
await fillSchool(hostPage);
const hostClass = await saveDownload(hostPage, 'button[aria-label="Download the letters for Grade 6, 6A (Word)"]', 'host6A.docx');
const hostXml = new PizZip(fs.readFileSync(hostClass.file)).file('word/document.xml').asText();
check(hostClass.suggested === 'Host Campus_Grade 6 6A_Parent_letters.docx' && hostXml.includes('Host Campus') && hostXml.includes('Sample Student L'), `a class downloads in host mode (${hostClass.suggested})`);
const hostZip = new PizZip(fs.readFileSync((await saveDownload(hostPage, '#downloadBtn', 'host.zip')).file));
check(Object.keys(hostZip.files).filter((n) => n.startsWith('3_') && n.endsWith('.docx')).length === 7, 'and the whole zip still downloads');
check(await hostPage.$eval('#supportBackdrop', (n) => n.hidden), 'no coffee prompt after the download');
await hostPage.evaluate(() => window.ParentLettersHost.empty('No results for this campus yet.'));
check(await text(hostPage, '#checkWaiting') === 'No results for this campus yet.' && await hostPage.$eval('#checkBody', (n) => n.hidden), 'empty() clears the letters and says why');
await hostPage.close();
page = await openPage(context);

// ---------- 4. A school of 3,000 students ----------
if (process.env.BIG !== '0') {
  console.log('\n3,000 students');
  const N = 3000;
  const subjects = [['Language Arts', 'Reading'], ['Language Arts', 'Language Usage'], ['Mathematics', 'Math K-12'], ['Science', 'Science K-12']];
  const asg = ['TermTested,SchoolName,ClassName,Subject,Course,StudentID,StudentLastName,StudentFirstName,StudentGrade,TestDate,StartRIT,StartPercentile'];
  const grades = ['student_id,student_name,grade,class,english_mark,mathematics_mark,science_mark'];
  for (let i = 0; i < N; i += 1) {
    const grade = 3 + (i % 7);
    const cls = `${grade}${'ABCDEFGHIJKLMNO'[Math.floor(i / 7) % 15]}`;
    const id = `S${String(i).padStart(5, '0')}`;
    subjects.forEach(([subject, course], k) => asg.push(`Fall 2026-2027,Big Sample School,${cls},${subject},${course},${id},FAMILY ${i},STUDENT,${grade},9/22/26,${190 + ((i * 7 + k * 11) % 50)},${1 + ((i * 13 + k * 17) % 99)}`));
    grades.push(`${id},Student Family ${i},${grade},${cls},${82 + (i % 15)},${60 + (i % 40)},${85 + (i % 10)}`);
  }
  const bigAsg = path.join(tmp, 'ASG_big.csv');
  const bigGrades = path.join(tmp, 'grades_big.csv');
  fs.writeFileSync(bigAsg, `${asg.join('\n')}\n`);
  fs.writeFileSync(bigGrades, `${grades.join('\n')}\n`);
  await page.close();
  page = await openPage(context);
  // SLOWDOWN=6 runs this part as if on a computer six times slower (Chromium only), like an older school laptop.
  const slowdown = Number(process.env.SLOWDOWN || 1);
  if (slowdown > 1 && engine === 'chromium') {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: slowdown });
    console.log(`  (running ${slowdown} times slower)`);
  }
  let started = Date.now();
  await page.setInputFiles('#mapInput', bigAsg);
  await page.setInputFiles('#gradesInput', bigGrades);
  await page.waitForSelector('[data-count="T2"]');
  await page.fill('#f_letter_date', '2027-01-05');
  await page.waitForFunction(() => !document.getElementById('downloadBtn').disabled);
  const c3 = await counts(page);
  const letters = c3.T2 + c3.T3 + c3.T4;
  check(await text(page, '#statStudents') === '3,000' && letters + c3.held === N, `3,000 students read and routed in ${((Date.now() - started) / 1000).toFixed(1)} s (${letters} letters, ${c3.held} held)`);
  check((await page.$$('#studentsTable tbody tr')).length === 200, 'the table shows the first 200 and offers the rest');
  // While the zip builds, a timer on the page records the longest stretch it could not run.
  await page.evaluate(() => {
    window.__gap = 0; let last = performance.now(); window.__tick = setInterval(() => { const now = performance.now(); window.__gap = Math.max(window.__gap, now - last); last = now; }, 20);
    window.__long = []; try { new PerformanceObserver((list) => list.getEntries().forEach((e) => window.__long.push(Math.round(e.duration)))).observe({ type: 'longtask' }); } catch { /* not supported */ }
  });
  started = Date.now();
  const [bigDownload] = await Promise.all([page.waitForEvent('download', { timeout: 300000 * slowdown }), page.click('#downloadBtn')]);
  const bigFile = path.join(tmp, 'big.zip');
  await bigDownload.saveAs(bigFile);
  const seconds = (Date.now() - started) / 1000;
  const gap = await page.evaluate(() => { clearInterval(window.__tick); return window.__gap; });
  const longTasks = await page.evaluate(() => window.__long.slice().sort((a, b) => b - a));
  console.log(`  (longest tasks: ${longTasks.slice(0, 5).join(', ') || 'none recorded'} ms; ${longTasks.length} over 50 ms)`);
  const bigZip = new PizZip(fs.readFileSync(bigFile));
  const bigSingles = Object.keys(bigZip.files).filter((n) => n.startsWith('3_') && n.endsWith('.docx')).length;
  check(bigSingles === letters, `${bigSingles} individual letters built in ${seconds.toFixed(1)} s (${(fs.statSync(bigFile).size / 1048576).toFixed(0)} MB zip)`);
  const bigLog = sheetRows(bigZip.file('Letter_Log.xlsx').asUint8Array());
  check(bigLog.length === N, 'the log has 3,000 rows');
  const bigPacks = Object.keys(bigZip.files).filter((n) => n.startsWith('2_') && n.endsWith('.docx'));
  const wrong = bigPacks.filter((n) => {
    const [, grade, file] = n.split('/');
    const [cls, , num] = file.replace('.docx', '').split('_');
    const size = bigLog.filter((r) => `Grade ${r.grade}` === grade && r.class === cls && r.letter === `Template ${num}`).length;
    const xml = docXml(bigZip, n);
    return size < 1 || (xml.match(/<w:pageBreakBefore\/>/g) || []).length !== size || xml.includes('{{') || xml.includes('undefined');
  });
  check(bigPacks.length > 100 && wrong.length === 0, `${bigPacks.length} class packs, each with one new page per student in it`);
  // A long task is time the page could not answer a click or redraw. Judge by those where the browser reports
  // them (Chromium); otherwise by the longest gap between ticks of a timer on the page.
  const longest = longTasks.length ? longTasks[0] : gap;
  const limit = 1000 * slowdown;
  check(longest < limit, `the page kept responding: longest task ${Math.round(longest)} ms, under ${limit} ms (timer gap ${Math.round(gap)} ms)`);
}

// ---------- 5. Across the whole run ----------
console.log('\nWhole run');
const outside = requests.filter((u) => u.split('#')[0] !== TARGET.split('#')[0]);
check(outside.length === 0, `no network request other than the page itself (${requests.length} page loads${outside.length ? `, plus ${outside.slice(0, 3).join(', ')}` : ''})`);
check(problems.length === 0, `no script errors or policy violations${problems.length ? `: ${problems.slice(0, 3).join(' | ')}` : ''}`);

await browser.close();
fs.rmSync(tmp, { recursive: true, force: true });
console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
