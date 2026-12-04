// Browser checks for the built page. Run with Playwright:
//
//   npm run build && npm run check
//   TARGET=https://example.github.io/adek-parent-letters/ npm run check     (the live site)
//   BROWSER=webkit npm run check                                            (Safari's engine)
//   PW_CHANNEL=chrome npm run check                                         (an installed Chrome instead of Playwright's)
//   BIG=0 npm run check                                                     (leave out the 3,000 student run and the district export)
//   SLOWDOWN=6 npm run check                                                (the 3,000 student run on a slower computer)
//
// What it holds the page to:
//   - it loads with no script errors and no Content-Security-Policy violations, and the policy has connect-src 'none';
//   - from the first load to the last download it makes no network request other than the page itself;
//   - the four steps open in turn, and the later ones wait for the files;
//   - the six sample CSVs and the sample marks give Template 2: 2, Template 3: 2, Template 4: 3,
//     Template 1B only: 1, held: 3, other grades: 1, wording drafted: 7, wording to write: 0;
//   - a student opens in a panel that says why they get their letter, where the wording can be edited, and from
//     which their letter and booklet download;
//   - the zip holds 7 individual letters, a Word file and a booklet PDF for each class, 5 individual booklets, the
//     4 all-family documents and a log with 12 rows, with no {{ and no "undefined" in any letter;
//   - booklets go to Templates 3 and 4 by default, to everyone or to nobody when chosen;
//   - a school's logo and colours are carried by the letters and remembered, and student data is never stored;
//   - the two ASG files alone still route everyone, with wording to write: 7;
//   - the Comprehensive Data File, added as its zip, gives the same letters as the six report files; with two
//     schools in the files nothing is made until one is chosen; results without the student list take their
//     names from the marks file;
//   - a marks file with a missing column is named and stops the download;
//   - a student name that looks like HTML is shown as text;
//   - the page fits a 1366 px wide laptop screen and a phone, and contains no em dash;
//   - a school of 3,000 students builds while the page keeps responding;
//   - a district's data export (six schools, 36,000 results) reads with a progress line, and one school is made.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const PizZip = require('pizzip');
const XLSX = require('xlsx');
const playwright = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');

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
  await page.waitForSelector('#nextBtn');
  return page;
}

const counts = (page) => page.$$eval('[data-count]', (nodes) => Object.fromEntries(nodes.map((n) => [n.dataset.count, Number(n.querySelector('.value').textContent.replace(/,/g, ''))])));
const same = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());
const text = (page, selector) => page.$eval(selector, (n) => n.textContent.trim());
const step = async (page, name) => { await page.click(`.step-tab[data-step="${name}"]`); await page.waitForSelector(`#view-${name}:not([hidden])`); };
const rowsShown = (page) => page.$$eval('#studentsTable tbody tr[data-id]', (rows) => rows.length);

async function fillSchool(page) {
  await step(page, 'school');
  await page.fill('#f_principal_name', 'Principal Name');
  await page.fill('#f_contact_name_title', 'Ms Sample, Head of Middle School');
  await page.fill('#f_contact_details', 'sample.contact@example.com');
  await page.fill('#f_letter_date', '2027-01-05');
  await page.waitForFunction(() => !document.getElementById('downloadBtn').disabled);
}

async function saveDownload(page, selector, name, timeout = 60000) {
  const [download] = await Promise.all([page.waitForEvent('download', { timeout }), page.click(selector)]);
  const file = path.join(tmp, name);
  await download.saveAs(file);
  return { file, suggested: download.suggestedFilename() };
}

const docXml = (zip, name) => new PizZip(zip.file(name).asUint8Array()).file('word/document.xml').asText();
const isPdf = (bytes) => Buffer.from(bytes.slice(0, 5)).toString('latin1') === '%PDF-';
const sheetRows = (bytes) => { const b = XLSX.read(bytes); return XLSX.utils.sheet_to_json(b.Sheets[b.SheetNames[0]], { defval: null }); };

// ---------- 1. The samples, all six CSVs ----------
console.log(`\n${engine}: ${TARGET}\n\nSample files`);
const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, acceptDownloads: true });
let page = await openPage(context);

const csp = await page.$eval('meta[http-equiv="Content-Security-Policy"]', (n) => n.content);
check(/default-src 'none'/.test(csp) && /connect-src 'none'/.test(csp) && !/unsafe/.test(csp), 'the policy is default-src none, connect-src none, with nothing unsafe');
check(await page.$eval('#downloadBtn', (n) => n.disabled), 'the download button is off before any file is loaded');
check(await page.$eval('#nextBtn', (n) => n.disabled) && /MAP Growth exports/.test(await text(page, '#nextHint')), 'the first step says what to add before going on');
check(await page.$eval('#filledTemplateBtn', (n) => n.hidden), 'the filled template is not offered before the MAP files are loaded');
check(/never uploaded/.test(await text(page, '#privateNote')) && /stay on this device/.test(await text(page, '#headPrivacy')), 'the page states the privacy promise');
await step(page, 'review');
check(/first step/.test(await text(page, '#checkWaiting')) && await page.$eval('#checkBody', (n) => n.hidden), 'the check waits for the files and says so');
await step(page, 'data');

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
  'the marks template downloads with the 11 students filled in and the marks empty');
await page.setInputFiles('#gradesInput', sample('Internal_Grades.xlsx'));
await page.waitForFunction(() => !document.getElementById('nextBtn').disabled);
check(/12 students matched/.test(await text(page, '#nextHint')), 'with both files in, the page says how many students matched');
const template = await saveDownload(page, '#templateBtn', 'template.xlsx');
check(template.suggested === 'Internal_Grades_Template.xlsx' && fs.readFileSync(template.file).equals(fs.readFileSync(path.join(root, 'data', 'Internal_Grades_Template.xlsx'))), 'the blank marks template downloads unchanged');
const sampleGrades = await saveDownload(page, '#sampleGradesBtn', 'sample.xlsx');
check(sheetRows(fs.readFileSync(sampleGrades.file)).length === 12, 'the sample marks file downloads');

await page.click('#nextBtn');
await page.waitForSelector('#view-school:not([hidden])');
check(await page.inputValue('#f_school_name') === 'Sample Campus', 'Continue opens the school step, with the school name prefilled from the MAP files');
check(await page.inputValue('#f_assessment_window') === 'Fall 2026', 'assessment window prefilled');
check(/^\d{4}-\d{2}-\d{2}$/.test(await page.inputValue('#f_letter_date')), 'letter date defaults to today');

await step(page, 'review');
const c1 = await counts(page);
const want = { T2: 2, T3: 2, T4: 3, no_map: 1, held: 3, skipped: 1, wording_drafted: 7, wording_missing: 0 };
check(same(c1, want), `counts are ${JSON.stringify(want)} (got ${JSON.stringify(c1)})`);
check(await rowsShown(page) === 12, 'the student table has 12 rows');
check(/school details? (is|are) still to fill in/.test(await text(page, '#attentionList')) && /3 students are held/.test(await text(page, '#attentionList')), 'what needs attention before printing is listed');

// One student: why this letter, and its wording edited on the page.
await page.selectOption('#filterWording', 'drafted');
check(await rowsShown(page) === 7, 'the wording filter shows the 7 drafted letters');
await page.selectOption('#filterWording', '');
await page.fill('#searchInput', 'student l');
check(await rowsShown(page) === 1, 'the search finds one student by name');
await page.click('#studentsTable tbody tr[data-id] .link-btn');
await page.waitForSelector('#drawer:not([hidden])');
check(await text(page, '#drawerName') === 'Sample Student L' && /Template 4/.test(await text(page, '#drawerBody')), 'the student opens in a panel with their letter');
const why = await page.$$eval('#drawerBody .why tbody tr', (rows) => rows.map((r) => [...r.cells].map((c) => c.textContent.trim())));
check(why.length === 4 && why.every((r) => /%|No mark/.test(r[1])) && why.some((r) => r[3] === 'Needs support'), 'it sets each subject\'s school mark beside the MAP result');
const boxes = await page.$$eval('#drawerBody textarea', (list) => list.map((t) => ({ field: t.dataset.field, value: t.value })));
check(boxes.map((b) => b.field).join(',') === 'strengths,skills_to_develop' && boxes.every((b) => b.value.length > 20), 'the editor opens with the drafts for the wording a Template 4 letter uses');
check(/Home learning booklet/.test(await text(page, '#drawerBody')) && /Starts with/.test(await text(page, '#drawerBody .booklet-card')), 'and shows what the home learning booklet works on');
await page.fill('#drawerBody textarea[data-field="strengths"]', 'Typed into the page for the check.');
await page.click('#drawerBody [data-action="save"]');
await page.waitForFunction(() => /Saved/.test(document.getElementById('drawerStatus').textContent));
await page.keyboard.press('Escape');
check(await page.$eval('#drawer', (n) => n.hidden), 'Escape closes the panel');
check((await page.locator('#studentsTable tbody tr[data-id] .wording-label').textContent()) === 'Edited here', 'the saved wording is marked as edited here');
const c1b = await counts(page);
check(c1b.wording_drafted === 6 && c1b.T4 === 3, 'the counts follow the edit (wording drafted: 6)');
check(await page.evaluate(() => !JSON.stringify(Object.entries(localStorage)).includes('Typed into the page')), 'edited wording is not stored on the device');
await page.fill('#searchInput', '');

await page.click('[data-count="held"]');
check(await rowsShown(page) === 3, 'the Held for review tile filters the table to the 3 held students');
check(await page.$$eval('#studentsTable tbody tr[data-id] td.wrap', (cells) => cells.every((c) => c.textContent.length > 10)), 'each held student has a reason');
await page.click('[data-count="held"]');
await page.selectOption('#filterLetter', 'T4');
check(await rowsShown(page) === 3, 'filter by letter: Template 4 shows 3');
await page.selectOption('#filterGrade', '6');
check(await rowsShown(page) === 1, 'filter by letter and grade: Grade 6 Template 4 shows 1');
await page.selectOption('#filterLetter', '');
await page.selectOption('#filterGrade', '');
await page.selectOption('#filterClass', '7A');
check(await rowsShown(page) === 2, 'the class filter shows that class only');
await page.selectOption('#filterClass', '');
check(/: 0$/.test(await text(page, '#noGradesTitle')), 'tested but not in the marks file: 0');
check(/: 1$/.test(await text(page, '#noMapTitle')) && /Sample Student E/.test(await text(page, '#noMapList')), 'in the marks file with no MAP result: Sample Student E');
check(await page.evaluate(() => [...document.querySelectorAll('[hidden]')].every((n) => getComputedStyle(n).display === 'none')), 'everything marked hidden is hidden');
check(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), 'no sideways scrolling at 1366 px wide');
check(!(await page.evaluate(() => { const copy = document.body.cloneNode(true); copy.querySelectorAll('script').forEach((n) => n.remove()); return copy.textContent; })).includes(String.fromCharCode(0x2014)), 'no em dash anywhere on the page');

// The downloads wait for the school details.
await step(page, 'print');
check(await page.$eval('#downloadBtn', (n) => n.disabled) && /wait for your school details/.test(await text(page, '#downloadStatus')), 'blank school details are named and hold the downloads');
await fillSchool(page);
await step(page, 'print');
check(/7 letters in 6 classes, 5 home learning booklets/.test(await text(page, '#downloadSummary')), 'the last step says what will be made');
check(!(await page.$eval('#planNote', (n) => n.hidden)) && /drafts that a teacher has not yet reviewed/.test(await text(page, '#planNote')), 'and that the booklet activities are drafts to read first');

const wording = await saveDownload(page, '#wordingBtn', 'Teacher_Wording.xlsx');
const wordingRows = sheetRows(fs.readFileSync(wording.file));
check(wording.suggested === 'Teacher_Wording.xlsx' && wordingRows.length === 7, 'Teacher_Wording.xlsx has 7 rows');
check(JSON.stringify(Object.keys(wordingRows[0])) === JSON.stringify(['student_id', 'student_name', 'class', 'letter', 'focus_subject', 'strengths', 'skills_to_develop', 'learning_goals']), 'with the expected columns');
check(wordingRows.every((r) => r.strengths), 'and a drafted strength for every student');
const logFile = await saveDownload(page, '#logBtn', 'Letter_Log.xlsx');
check(logFile.suggested === 'Letter_Log.xlsx' && sheetRows(fs.readFileSync(logFile.file)).length === 12, 'the letter log downloads on its own, with 12 rows');

const pack = await saveDownload(page, '#downloadBtn', 'letters.zip');
check(pack.suggested === 'ADEK_Letters_Sample Campus_Fall 2026.zip', `zip is named ${pack.suggested}`);
// The coffee link, as on the teacher MAP dashboard: a plain link, and a prompt after the download.
const coffee = await page.$eval('#supportDockCoffee', (a) => ({ href: a.href, rel: a.rel, target: a.target, shown: !a.closest('[hidden]') }));
check(coffee.shown && coffee.href === 'https://www.buymeacoffee.com/Rainetech' && /noopener/.test(coffee.rel) && /noreferrer/.test(coffee.rel) && coffee.target === '_blank',
  'the Buy me a coffee link is a plain link that opens in a new tab');
await page.waitForSelector('#supportBackdrop:not([hidden])', { timeout: 8000 });
check(/Was this useful/.test(await text(page, '#supportPrompt')) && await page.$eval('#supportPromptCoffee', (a) => a.href) === coffee.href, 'the coffee prompt appears after the letters download');
await page.click('#supportPromptNever');
check(await page.$eval('#supportBackdrop', (n) => n.hidden) && await page.evaluate(() => localStorage.getItem('adek-parent-letters.support-prompt-off')) === 'yes',
  'Don\'t show this again closes it and is remembered');

const zip = new PizZip(fs.readFileSync(pack.file));
const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
const singles = names.filter((n) => n.startsWith('3_Individual_letters/'));
const classFiles = names.filter((n) => n.startsWith('2_Print_by_class/') && n.endsWith('.docx'));
const classBooklets = names.filter((n) => n.startsWith('2_Print_by_class/') && n.endsWith('.pdf'));
const booklets = names.filter((n) => n.startsWith('4_Individual_booklets/'));
check(singles.length === 7, '7 individual letters');
check(names.filter((n) => n.startsWith('1_All_families/')).length === 4, '4 documents for all families');
check(classFiles.length === 6 && classFiles.includes('2_Print_by_class/Grade 7/7A_Parent_letters.docx'), `${classFiles.length} class files of letters, one for each class`);
check(classBooklets.length === 5 && classBooklets.includes('2_Print_by_class/Grade 7/7A_Home_learning_booklets.pdf'), `${classBooklets.length} class files of booklets`);
check(booklets.length === 5 && booklets.includes('4_Individual_booklets/Grade 7/7A/A02_Sample Student B_Home_learning_booklet.pdf'), '5 individual booklets, in grade and class folders');
check([...classBooklets, ...booklets].every((n) => isPdf(zip.file(n).asUint8Array())), 'every booklet is a PDF');
check(singles.includes('3_Individual_letters/Grade 7/7A/A02_Sample Student B_T3.docx'), 'individual letters sit in grade and class folders');
check(names.every((n) => /^[\p{L}\p{N} _\-/.]+$/u.test(n)), 'every file name is safe');
const log = sheetRows(zip.file('Letter_Log.xlsx').asUint8Array());
check(log.length === 12, 'Letter_Log.xlsx has 12 rows');
check(['sent_on', 'sent_by', 'channel', 'meeting_date', 'meeting_attendees', 'plan_agreed', 'next_review_date', 'notes'].every((k) => k in log[0] && log.every((r) => r[k] === null)), 'the log ends with empty columns for the school record');
check(log.find((r) => r.student_id === 'A02').meeting_due_by === '19 January 2027', 'meeting due 14 days after the letter date');
check(log.filter((r) => r.home_learning_booklet === 'Yes').length === 5, 'the log records 5 home learning booklets');
const docs = names.filter((n) => n.endsWith('.docx'));
check(docs.every((n) => { const x = docXml(zip, n); return !x.includes('{{') && !x.includes('}}') && !x.includes('undefined'); }), `no {{ and no "undefined" in any of the ${docs.length} Word files`);
// Each letter starts with one "page break before" paragraph, so a class file has exactly one for each student in it.
const starts = classFiles.map((n) => (docXml(zip, n).match(/<w:pageBreakBefore\/>/g) || []).length);
const sizes = classFiles.map((n) => {
  const [, grade, file] = n.split('/');
  const cls = file.replace('_Parent_letters.docx', '');
  return log.filter((r) => `Grade ${r.grade}` === grade && r.class === cls && /^Template [234]$/.test(r.letter)).length;
});
check(JSON.stringify(starts) === JSON.stringify(sizes) && starts.reduce((a, b) => a + b, 0) === 7, `each letter in a class file starts on a new page (letters per class: ${starts.join(', ')})`);
const singleXml = docXml(zip, '3_Individual_letters/Grade 7/7A/A02_Sample Student B_T3.docx');
check((singleXml.match(/<w:pageBreakBefore\/>/g) || []).length === 1 && !singleXml.includes('Home learning plan'), 'an individual letter is one letter, with the home learning in its booklet');
check(singleXml.includes('Sample Student B') && singleXml.includes('Principal Name') && singleXml.includes('5 January 2027'), 'an individual letter carries the student, the principal and the date');
check(docXml(zip, '3_Individual_letters/Grade 6/6A/A12_Sample Student L_T4.docx').includes('Typed into the page for the check.'), 'wording edited on the page is in the downloaded letter');
check(docXml(zip, '1_All_families/Template_1B_Grades_3-9_MAP_Growth.docx').includes('Sample Campus'), 'the all-family letters carry the school name');

// Class by class.
const classRows = await page.$$eval('#classTable tbody tr', (rows) => rows.map((r) => [...r.cells].map((c) => c.textContent.trim())));
check(classRows.length === 8 && classRows[4][0] === 'Grade 7, 7A' && classRows[4][1] === '2' && classRows[4][2] === '1', `the class list has 8 classes (${classRows.map((r) => r[0]).join('; ')})`);
check(classRows.find((r) => r[0] === 'Grade 9, 9A')[5] === 'No letters', 'a class with no letters offers no download');
const classFile = await saveDownload(page, 'button[aria-label="Download the letters for Grade 7, 7A (Word)"]', 'class7A.docx');
const classXml = new PizZip(fs.readFileSync(classFile.file)).file('word/document.xml').asText();
check(classFile.suggested === 'Sample Campus_Grade 7 7A_Parent_letters.docx', `the class file is named ${classFile.suggested}`);
check((classXml.match(/<w:pageBreakBefore\/>/g) || []).length === 2 && classXml.indexOf('Sample Student A') < classXml.indexOf('Sample Student B') && !classXml.includes('{{'),
  'it holds both 7A letters in name order, each on a new page');
const classPdf = await saveDownload(page, 'button[aria-label="Download the booklets for Grade 7, 7A (PDF)"]', 'class7A.pdf');
check(classPdf.suggested === 'Sample Campus_Grade 7 7A_Home_learning_booklets.pdf' && isPdf(fs.readFileSync(classPdf.file)), `the class booklets download as ${classPdf.suggested}`);
const classZipFile = await saveDownload(page, 'button[aria-label="Download the letters, booklets and log for Grade 7, 7A (zip)"]', 'class7A.zip');
const classZip = new PizZip(fs.readFileSync(classZipFile.file));
check(classZipFile.suggested === 'ADEK_Letters_Sample Campus_Fall 2026_Grade 7 7A.zip' && Object.keys(classZip.files).filter((n) => !classZip.files[n].dir).length === 6
  && sheetRows(classZip.file('Letter_Log.xlsx').asUint8Array()).length === 2, 'a class also downloads as one zip: its letters, booklets and its own log');
const faq = await saveDownload(page, '#schoolDocs button:last-child', 'faq.docx');
check(faq.suggested === 'Parent_FAQ_Attachment.docx', 'a letter for all families downloads on its own');

// One student's letter and booklet, from their panel.
await step(page, 'review');
await page.click('#studentsTable tbody tr[data-id="A02"] .link-btn');
await page.waitForSelector('#drawer:not([hidden])');
const oneLetter = await saveDownload(page, '#drawerBody button:has-text("Letter (Word)")', 'A02.docx');
check(oneLetter.suggested === 'A02_Sample Student B_T3.docx', `a student's letter downloads from their panel (${oneLetter.suggested})`);
const oneBooklet = await saveDownload(page, '#drawerBody button:has-text("Booklet (PDF)")', 'A02.pdf');
check(oneBooklet.suggested === 'A02_Sample Student B_Home_learning_booklet.pdf' && isPdf(fs.readFileSync(oneBooklet.file)), `and their booklet (${oneBooklet.suggested})`);
await page.click('#drawerNext');
check(await text(page, '#drawerName') === 'Sample Student C', 'Next student moves through the table');
await page.click('#drawerClose');

// Who gets a booklet.
await step(page, 'print');
await page.check('input[name="bookletAudience"][value="all"]');
await page.waitForFunction(() => /7 home learning booklets/.test(document.getElementById('downloadSummary').textContent));
check(true, 'booklets for every student with a letter: 7');
await page.check('input[name="bookletAudience"][value="none"]');
await page.waitForFunction(() => /0 home learning booklets/.test(document.getElementById('downloadSummary').textContent));
const none = new PizZip(fs.readFileSync((await saveDownload(page, '#downloadBtn', 'letters_nobooklets.zip')).file));
check(Object.keys(none.files).every((n) => !n.endsWith('.pdf')), 'with booklets for nobody, the zip has none');
await page.check('input[name="bookletAudience"][value="support"]');
await page.waitForFunction(() => /5 home learning booklets/.test(document.getElementById('downloadSummary').textContent));

// How long a booklet runs.
check(/9 to 14 pages/.test(await text(page, '#weeksNote')), 'four weeks is the length to start with, and the page says what it holds');
await page.check('input[name="bookletWeeks"][value="12"]');
await page.waitForFunction(() => /22 to 39 pages/.test(document.getElementById('weeksNote').textContent));
const longBooklets = await saveDownload(page, '#classTable button[aria-label^="Download the booklets for"]:not([disabled])', 'class_12_weeks.pdf');
const longPages = Number(fs.readFileSync(longBooklets.file).toString('latin1').match(/\/Type \/Pages[\s\S]*?\/Count (\d+)/)[1]);
check(longPages >= 20, `a twelve-week class file of booklets is made (${longPages} pages)`);
await page.check('input[name="bookletWeeks"][value="4"]');
await page.waitForFunction(() => /9 to 14 pages/.test(document.getElementById('weeksNote').textContent));

// The school's own look.
const logoFile = path.join(tmp, 'logo.png');
fs.writeFileSync(logoFile, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNkYPhfz0AEYBxVSF+FAP5FDvcfRYWgAAAAAElFTkSuQmCC', 'base64'));
await step(page, 'school');
await page.setInputFiles('#logoInput', logoFile);
await page.waitForFunction(() => /added/.test(document.getElementById('logoStatus').textContent));
await page.click('.preset[data-primary="1F6B4F"]');
check(await page.$eval('#previewLetterLogo img', (img) => img.src.startsWith('data:image/png')) && await text(page, '#brandPrimaryCode') === '#1F6B4F', 'a logo and a colour set are taken, and the preview follows');
await step(page, 'print');
const brandedFile = await saveDownload(page, 'button[aria-label="Download the letters for Grade 7, 7A (Word)"]', 'class7A_branded.docx');
const brandedZip = new PizZip(fs.readFileSync(brandedFile.file));
check(Boolean(brandedZip.file('word/media/school-logo.png')) && brandedZip.file('word/document.xml').asText().includes('1F6B4F') && !brandedZip.file('word/styles.xml').asText().includes('2B5C8A'),
  'the letters carry the school\'s logo and colours');
const stored = await page.evaluate(() => JSON.stringify(Object.entries(localStorage)));
check(stored.includes('Principal Name') && stored.includes('1F6B4F') && !/Sample Student|A0\d/.test(stored), 'school details and the look are remembered, student data is not');
await step(page, 'school');
await page.click('#clearLogoBtn');
await page.click('.preset[data-primary="2B5C8A"]');

// Teacher wording uploaded back replaces the drafts.
wordingRows[0].strengths = 'Edited by the teacher for the check.';
const editedFile = path.join(tmp, 'Teacher_Wording_edited.xlsx');
const book = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(wordingRows), 'Teacher wording');
XLSX.writeFile(book, editedFile);
await step(page, 'data');
await page.click('#wordingBlock summary');
await page.setInputFiles('#wordingInput', editedFile);
await page.waitForFunction(() => /read\./.test(document.getElementById('wordingStatus').textContent));
await step(page, 'print');
const again = new PizZip(fs.readFileSync((await saveDownload(page, '#downloadBtn', 'letters2.zip')).file));
const editedName = Object.keys(again.files).find((n) => n.startsWith('3_') && n.includes(`/${wordingRows[0].student_id}_`));
check(docXml(again, editedName).includes('Edited by the teacher for the check.'), 'teacher wording added in the first step replaces the draft');
await page.waitForTimeout(3500);
check(await page.$eval('#supportBackdrop', (n) => n.hidden), 'the prompt does not come back after it was turned off');
await page.click('#resetBtn');
check(await page.$eval('#view-data', (n) => !n.hidden) && await page.$eval('#mapStats', (n) => n.hidden) && await page.inputValue('#f_principal_name') === 'Principal Name',
  'Start again clears the students and keeps the school details');

// ---------- 2. A new visit remembers the school, then ASG files only ----------
console.log('\nASG files only');
await page.close();
page = await openPage(context);
check(await page.inputValue('#f_principal_name') === 'Principal Name', 'a later visit remembers the school details');
await page.setInputFiles('#mapInput', csvNames.filter((n) => n.startsWith('ASG')).map(sample));
await page.setInputFiles('#gradesInput', sample('Internal_Grades.xlsx'));
await page.waitForFunction(() => !document.getElementById('nextBtn').disabled);
await step(page, 'review');
const c2 = await counts(page);
const wantAsg = { ...want, wording_drafted: 0, wording_missing: 7 };
check(same(c2, wantAsg), `everyone is still routed, with wording to write: 7 (got ${JSON.stringify(c2)})`);
check(/7 letters still need wording/.test(await text(page, '#attentionList')), 'and the check says so');
await step(page, 'school');
await page.fill('#f_letter_date', '2027-01-05');
await step(page, 'print');
await page.waitForFunction(() => !document.getElementById('downloadBtn').disabled);
const asgZip = new PizZip(fs.readFileSync((await saveDownload(page, '#downloadBtn', 'letters3.zip')).file));
const asgSingle = Object.keys(asgZip.files).find((n) => n.startsWith('3_') && n.endsWith('.docx'));
check(docXml(asgZip, asgSingle).includes('[Teacher to complete: strengths]'), 'letters carry a clear placeholder for the teacher');
// With no drafts, wording can be typed straight in; closing the page with an edit not yet downloaded asks first.
await step(page, 'review');
await page.selectOption('#filterWording', 'complete');
check(await rowsShown(page) === 7, 'the wording filter shows the 7 letters to write');
await page.click('#studentsTable tbody tr[data-id] .link-btn');
await page.waitForSelector('#drawer:not([hidden])');
check(await page.$$eval('#drawerBody textarea', (list) => list.every((t) => t.value === '')), 'with no draft, the boxes start empty rather than showing the placeholder');
await page.fill('#drawerBody textarea[data-field="strengths"]', 'Typed with no draft.');
await page.click('#drawerBody [data-action="save"]');
await page.waitForFunction(() => /Saved/.test(document.getElementById('drawerStatus').textContent));
await page.click('#drawerClose');
check((await counts(page)).wording_missing === 7, 'a letter with one box still empty is still counted as to write');
let leaveAsked = false;
page.once('dialog', async (d) => { leaveAsked = d.type() === 'beforeunload'; await d.accept(); });
await page.close({ runBeforeUnload: true });
await page.waitForEvent('close', { timeout: 5000 }).catch(() => {});
check(leaveAsked, 'closing the page with edits that were not downloaded asks first');

// ---------- 2b. The Comprehensive Data File ----------
console.log('\nThe Comprehensive Data File');
const exportDir = path.join(root, 'sample', 'comprehensive');
const exportFile = (name) => path.join(exportDir, name);
// The zip as the Data Export Scheduler delivers it, with one of the files a school does not need.
const exportZip = new PizZip();
for (const name of fs.readdirSync(exportDir)) exportZip.file(name, fs.readFileSync(exportFile(name)));
exportZip.file('StudentTestAccommodations.csv', 'TermName,TestID,StudentID,AccommodationCategory,Accommodations\r\nFall 2026-2027,9001,A01,Presentation,Text to speech\r\n');
const zipFile = path.join(tmp, 'Sample_District_Fall_2026.zip');
fs.writeFileSync(zipFile, exportZip.generate({ type: 'nodebuffer', compression: 'DEFLATE' }));
// A second school, as in an export for a whole district: the same results under another name and other IDs.
const north = (name) => {
  const file = path.join(tmp, `North_${name}`);
  fs.writeFileSync(file, fs.readFileSync(exportFile(name), 'utf8').replace(/Sample Campus/g, 'Sample Campus North').replace(/,A(\d\d),/g, ',N$1,'));
  return file;
};
const northFiles = ['AssessmentResults.csv', 'StudentsBySchool.csv', 'ClassAssignments.csv'].map(north);
const northGrades = path.join(tmp, 'North_grades.csv');
fs.writeFileSync(northGrades, XLSX.utils.sheet_to_csv(XLSX.utils.json_to_sheet(sheetRows(fs.readFileSync(sample('Internal_Grades.xlsx'))).map((r) => ({ ...r, student_id: String(r.student_id).replace(/^A/, 'N') })))));

page = await openPage(context);
check(/\.zip/.test(await page.$eval('#mapInput', (n) => n.accept)) && /Comprehensive Data File/.test(await text(page, '#step1')), 'the first step asks for the Comprehensive Data File or the reports, and takes a zip');
await page.setInputFiles('#mapInput', zipFile);
await page.waitForFunction(() => document.querySelectorAll('#mapFilesTable tbody tr').length === 4);
const exportKinds = await page.$$eval('#mapFilesTable tbody tr', (rows) => Object.fromEntries(rows.map((r) => [r.cells[0].textContent.replace(/^.*: /, ''), r.cells[1].textContent])));
check(same(exportKinds, { 'AssessmentResults.csv': 'Assessment results', 'StudentsBySchool.csv': 'Student list', 'ClassAssignments.csv': 'Class list', 'StudentTestAccommodations.csv': 'Not needed' }),
  `the zip opens to its files, each read for what it is (got ${JSON.stringify(exportKinds)})`);
check(await text(page, '#statWindow') === 'Fall 2026' && await text(page, '#statStudents') === '11' && await page.$eval('#mapStatus', (n) => n.classList.contains('is-good')),
  'window found: Fall 2026, with 11 students, and the file that is not needed is no cause for alarm');
check(await page.$eval('#schoolPick', (n) => n.hidden), 'one school in the files: no school to choose');
const exportRoster = sheetRows(fs.readFileSync((await saveDownload(page, '#filledTemplateBtn', 'filled_export.xlsx')).file));
check(same(Object.fromEntries(exportRoster.map((r) => [r.student_id, `${r.student_name}|${r.grade}|${r.class}`])), Object.fromEntries(filledRows.map((r) => [r.student_id, `${r.student_name}|${r.grade}|${r.class}`]))),
  'the marks template is filled in with the same names, grades and classes as from the reports');
await page.setInputFiles('#gradesInput', sample('Internal_Grades.xlsx'));
await page.waitForFunction(() => !document.getElementById('nextBtn').disabled);
await step(page, 'review');
const cExport = await counts(page);
check(same(cExport, want), `the export gives the same letters and drafted wording as the six report files (got ${JSON.stringify(cExport)})`);
await page.click('#studentsTable tbody tr[data-id="A02"] .link-btn');
await page.waitForSelector('#drawer:not([hidden])');
check(/Sample Student B/.test(await text(page, '#drawerName')) && /18th/.test(await text(page, '#drawerBody')) && /RIT/.test(await text(page, '#drawerBody')), 'a student opens with their name from the student list and their results');
await page.click('#drawerClose');
await step(page, 'data');
check(/sat a subject more than once/.test(await text(page, '#warningsList')) && /screening test row/.test(await text(page, '#warningsList')), 'the notes say a second sitting and a screening test were set aside');

// A second school arrives: nothing is made until one is chosen.
await page.setInputFiles('#mapInput', northFiles);
await page.waitForFunction(() => !document.getElementById('schoolPick').hidden);
check(/hold 2 schools/.test(await text(page, '#mapStatus')) && await page.$eval('#nextBtn', (n) => n.disabled) && /Choose the school/.test(await text(page, '#nextHint')),
  'with two schools in the files the page asks which one, and waits');
check(await page.$eval('#filledTemplateBtn', (n) => n.hidden) && await page.$eval('#downloadBtn', (n) => n.disabled) && /Choose the school/.test(await text(page, '#packList')), 'no template, check or download is offered for two schools at once');
check(same(await page.$$eval('#schoolSelect option', (list) => list.map((o) => o.textContent)), ['Choose a school', 'Sample Campus (11 students)', 'Sample Campus North (11 students)']), 'each school is offered with its number of students');
await page.selectOption('#schoolSelect', 'Sample Campus North');
await page.waitForFunction(() => /at Sample Campus North/.test(document.getElementById('mapStatus').textContent));
check(await text(page, '#statStudents') === '11' && await page.$eval('#schoolSelect', (n) => n.value) === 'Sample Campus North' && !(await page.$eval('#filledTemplateBtn', (n) => n.hidden)),
  'choosing a school reads that school only, and offers its marks template');
await step(page, 'review');
check(/: 11$/.test(await text(page, '#noGradesTitle')) && (await counts(page)).T2 === 0, 'the marks still loaded are the other school\'s, so its 11 students are listed as not in the marks file');
await step(page, 'data');
await page.setInputFiles('#gradesInput', northGrades);
await page.waitForFunction(() => /North_grades\.csv read/.test(document.getElementById('gradesStatus').textContent));
await step(page, 'review');
check(same(await counts(page), want) && await page.$$eval('#studentsTable tbody tr[data-id]', (rows) => rows.every((r) => r.dataset.id.startsWith('N'))), 'the letters are for the chosen school alone');
await step(page, 'school');
check(await page.inputValue('#f_school_name') === 'Sample Campus North' && await page.inputValue('#f_principal_name') === '' && await page.inputValue('#f_contact_details') === '' && !(await page.$eval('#formNotice', (n) => n.hidden)),
  'the chosen school is named on the letters, and the other school\'s principal and contact are not carried over');
await step(page, 'print');
check(await page.$eval('#downloadBtn', (n) => n.disabled), 'so nothing downloads until this school\'s details are typed');
await step(page, 'school');
await page.fill('#f_principal_name', 'Principal North');
await page.fill('#f_contact_name_title', 'Mr North, Head of Primary');
await page.fill('#f_contact_details', 'north.contact@example.com');
await page.fill('#f_letter_date', '2027-01-05');
await step(page, 'print');
await page.waitForFunction(() => !document.getElementById('downloadBtn').disabled);
const northPack = await saveDownload(page, '#downloadBtn', 'letters_north.zip');
const northNames = Object.keys(new PizZip(fs.readFileSync(northPack.file)).files);
const northLetter = docXml(new PizZip(fs.readFileSync(northPack.file)), northNames.find((n) => n.startsWith('3_Individual_letters/')));
check(northLetter.includes('Principal North') && northLetter.includes('Sample Campus North') && !northLetter.includes('Principal Name'), 'its letters carry its own principal');
check(/Sample Campus North/.test(northPack.suggested) && northNames.filter((n) => n.startsWith('3_Individual_letters/')).length === 7 && northNames.every((n) => !/\/A\d\d_/.test(n)),
  `the download holds the 7 letters of the chosen school and nobody from the other (got ${northPack.suggested}, ${northNames.filter((n) => n.startsWith('3_Individual_letters/')).length} letters)`);
await step(page, 'data');
await page.selectOption('#schoolSelect', 'Sample Campus');
await page.waitForFunction(() => /at Sample Campus\./.test(document.getElementById('mapStatus').textContent));
check(await page.inputValue('#f_school_name') === 'Sample Campus' && await page.inputValue('#f_principal_name') === 'Principal Name' && await page.inputValue('#f_contact_details') === 'sample.contact@example.com',
  'changing back to the first school brings back the details typed for it');
await page.selectOption('#schoolSelect', 'Sample Campus North');
await page.waitForFunction(() => /at Sample Campus North/.test(document.getElementById('mapStatus').textContent));
check(await page.inputValue('#f_principal_name') === 'Principal North' && await page.inputValue('#f_contact_name_title') === 'Mr North, Head of Primary', 'and each school keeps its own');
check(await page.evaluate(() => !/N0\d|Sample Student/.test(JSON.stringify(Object.entries(localStorage)))), 'what is kept on the device is the schools\' details, and nothing about students');
await page.selectOption('#schoolSelect', 'Sample Campus');
await page.waitForFunction(() => /at Sample Campus\./.test(document.getElementById('mapStatus').textContent));

// The results on their own, and a zip that is not one.
await page.click('#clearMapBtn');
await page.setInputFiles('#mapInput', exportFile('AssessmentResults.csv'));
await page.setInputFiles('#gradesInput', sample('Internal_Grades.xlsx'));
await page.waitForFunction(() => !document.getElementById('nextBtn').disabled);
check(/carry no student names/.test(await text(page, '#warningsList')), 'results added without the student list say that the names are missing');
await step(page, 'review');
check(same(await counts(page), want) && /Sample Student B/.test(await text(page, '#studentsTable tbody tr[data-id="A02"]')) && /7A/.test(await text(page, '#studentsTable tbody tr[data-id="A02"]')),
  'and the names, grades and classes are taken from the school marks file');
await step(page, 'data');
const notZip = path.join(tmp, 'broken.zip');
fs.writeFileSync(notZip, 'this is not a zip');
await page.setInputFiles('#mapInput', notZip);
await page.waitForFunction(() => /broken\.zip: no CSV files/.test(document.getElementById('mapStatus').textContent)); // not the "Opening broken.zip" that comes first
check(/no CSV files could be read from this zip/.test(await text(page, '#mapStatus')) && await page.$eval('#mapStatus', (n) => n.classList.contains('is-bad')) && await text(page, '#statStudents') === '11',
  'a zip that cannot be opened is named, and the files already added stay');
await page.close();

page = await openPage(context);
await page.setInputFiles('#mapInput', csvNames.filter((n) => n.startsWith('ASG')).map(sample)); // the bad-input checks start from the ASG files

// ---------- 3. Bad input ----------
console.log('\nBad input');
const noMaths = path.join(tmp, 'grades_no_maths.csv');
fs.writeFileSync(noMaths, 'student_id,student_name,grade,class,english_mark,science_mark\nA01,Sample Student A,7,7A,88,84\n');
await page.setInputFiles('#gradesInput', noMaths);
await page.waitForFunction(() => !document.getElementById('columnsNotice').hidden);
check(/mathematics_mark/.test(await text(page, '#columnsNotice')) && !/english_mark|science_mark/.test(await text(page, '#columnsNotice')), 'a missing column is named exactly');
check(await page.$eval('#nextBtn', (n) => n.disabled) && await page.$eval('#downloadBtn', (n) => n.disabled) && await page.$eval('#checkBody', (n) => n.hidden), 'and the check and the download stop');

const hostile = path.join(tmp, 'ASG_hostile.csv');
fs.writeFileSync(hostile, 'TermTested,SchoolName,ClassName,Subject,Course,StudentID,StudentLastName,StudentFirstName,StudentGrade,TestDate,StartRIT,StartPercentile\n'
  + 'Fall 2026-2027,Sample Campus,7A,Mathematics,Math K-12,Z99,<img src=x onerror=window.__hit=1>,<b>Bold</b>,7,9/22/26,220,50\n');
const hostileGrades = path.join(tmp, 'grades_hostile.csv');
fs.writeFileSync(hostileGrades, 'student_id,student_name,grade,class,english_mark,mathematics_mark,science_mark\nZ99,Hostile,7,"<script>window.__hit=1</script>",88,90,84\n');
await page.click('#clearMapBtn');
await page.setInputFiles('#mapInput', hostile);
await page.setInputFiles('#gradesInput', hostileGrades);
await page.waitForFunction(() => !document.getElementById('nextBtn').disabled);
await step(page, 'review');
await page.click('#studentsTable tbody tr[data-id] .link-btn');
await page.waitForSelector('#drawer:not([hidden])');
check(await page.evaluate(() => !window.__hit && !document.querySelector('#studentsTable img, #studentsTable b, #drawerName img, #drawerName b, #drawerMeta b, .why img, .why b, #mapFilesTable img, .list-card img')), 'a name that looks like HTML is shown as text, not run');
check((await text(page, '#drawerName')).includes('<') && (await text(page, '#studentsTable tbody tr td.name')).includes('<'), 'and is shown as typed');
await page.click('#drawerClose');
await step(page, 'data');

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
const notImage = path.join(tmp, 'logo.txt');
fs.writeFileSync(notImage, 'not an image');
await step(page, 'school');
await page.setInputFiles('#logoInput', notImage);
await page.waitForFunction(() => /not a PNG or JPG/.test(document.getElementById('logoStatus').textContent));
check(true, 'a logo that is not an image is refused with a clear message');

// ---------- 3b. A phone ----------
console.log('\nA phone');
await page.close();
const phone = await browser.newContext({ viewport: { width: 390, height: 800 }, acceptDownloads: true });
const small = await phone.newPage();
small.on('pageerror', (e) => problems.push(`error: ${e.message}`));
await small.goto(TARGET);
await small.click('#sampleBtn');
await small.waitForFunction(() => !document.getElementById('nextBtn').disabled);
for (const name of ['data', 'school', 'review', 'print']) {
  await step(small, name);
  check(await small.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), `no sideways scrolling on a phone: ${name}`);
}
await phone.close();
page = await openPage(context);

// ---------- 4. A school of 3,000 students ----------
if (process.env.BIG !== '0') {
  console.log('\n3,000 students');
  const N = 3000;
  const subjects = [['Language Arts', 'Reading'], ['Language Arts', 'Language Usage'], ['Mathematics', 'Math K-12'], ['Science', 'Science K-12']];
  const asg = ['TermTested,SchoolName,ClassName,Subject,Course,GrowthComparisonPeriod,StudentID,StudentLastName,StudentFirstName,StudentGrade,TestDate,StartRIT,StartPercentile,ProjectedRIT,ProjectedGrowth'];
  const grades = ['student_id,student_name,grade,class,english_mark,mathematics_mark,science_mark'];
  for (let i = 0; i < N; i += 1) {
    const grade = 3 + (i % 7);
    const cls = `${grade}${'ABCDEFGHIJKLMNO'[Math.floor(i / 7) % 15]}`;
    const id = `S${String(i).padStart(5, '0')}`;
    subjects.forEach(([subject, course], k) => {
      const rit = 190 + ((i * 7 + k * 11) % 50);
      asg.push(`Fall 2026-2027,Big Sample School,${cls},${subject},${course},Fall 2026 - Spring 2027,${id},FAMILY ${i},STUDENT,${grade},9/22/26,${rit},${1 + ((i * 13 + k * 17) % 99)},${rit + 6},6`);
    });
    grades.push(`${id},Student Family ${i},${grade},${cls},${55 + (i % 40)},${50 + (i % 45)},${60 + (i % 35)}`);
  }
  const bigAsg = path.join(tmp, 'ASG_big.csv');
  const bigGrades = path.join(tmp, 'grades_big.csv');
  fs.writeFileSync(bigAsg, `${asg.join('\n')}\n`);
  fs.writeFileSync(bigGrades, `${grades.join('\n')}\n`);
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
  await page.waitForFunction(() => !document.getElementById('nextBtn').disabled);
  check(await text(page, '#statStudents') === '3,000', '3,000 students read');
  await step(page, 'school');
  await page.fill('#f_letter_date', '2027-01-05');
  await step(page, 'review');
  const c3 = await counts(page);
  const letters = c3.T2 + c3.T3 + c3.T4;
  check(letters + c3.held === N, `3,000 students routed in ${((Date.now() - started) / 1000).toFixed(1)} s (${letters} letters, ${c3.held} held)`);
  check(await rowsShown(page) === 200, 'the table shows the first 200 and offers the rest');
  await step(page, 'print');
  await page.waitForFunction(() => !document.getElementById('downloadBtn').disabled);
  const summary = await text(page, '#downloadSummary');
  const bookletCount = Number((summary.match(/([\d,]+) home learning booklets/) || [0, '0'])[1].replace(/,/g, ''));
  // While the zip builds, a timer on the page records the longest stretch it could not run.
  await page.evaluate(() => {
    window.__gap = 0; let last = performance.now(); window.__tick = setInterval(() => { const now = performance.now(); window.__gap = Math.max(window.__gap, now - last); last = now; }, 20);
    window.__long = []; try { new PerformanceObserver((list) => list.getEntries().forEach((e) => window.__long.push(Math.round(e.duration)))).observe({ type: 'longtask' }); } catch { /* not supported */ }
  });
  started = Date.now();
  const big = await saveDownload(page, '#downloadBtn', 'big.zip', 600000 * slowdown);
  const seconds = (Date.now() - started) / 1000;
  const gap = await page.evaluate(() => { clearInterval(window.__tick); return window.__gap; });
  const longTasks = await page.evaluate(() => window.__long.slice().sort((a, b) => b - a));
  console.log(`  (longest tasks: ${longTasks.slice(0, 5).join(', ') || 'none recorded'} ms; ${longTasks.length} over 50 ms)`);
  const bigZip = new PizZip(fs.readFileSync(big.file));
  const bigNames = Object.keys(bigZip.files);
  const bigSingles = bigNames.filter((n) => n.startsWith('3_') && n.endsWith('.docx')).length;
  const bigBooklets = bigNames.filter((n) => n.startsWith('4_') && n.endsWith('.pdf')).length;
  check(bigSingles === letters && bigBooklets === bookletCount && bookletCount > 500,
    `${bigSingles} letters and ${bigBooklets} booklets built in ${seconds.toFixed(1)} s (${(fs.statSync(big.file).size / 1048576).toFixed(0)} MB zip)`);
  const bigLog = sheetRows(bigZip.file('Letter_Log.xlsx').asUint8Array());
  check(bigLog.length === N, 'the log has 3,000 rows');
  const bigClasses = bigNames.filter((n) => n.startsWith('2_') && n.endsWith('.docx'));
  const wrong = bigClasses.filter((n) => {
    const [, grade, file] = n.split('/');
    const cls = file.replace('_Parent_letters.docx', '');
    const size = bigLog.filter((r) => `Grade ${r.grade}` === grade && r.class === cls && /^Template [234]$/.test(r.letter)).length;
    const xml = docXml(bigZip, n);
    return size < 1 || (xml.match(/<w:pageBreakBefore\/>/g) || []).length !== size || xml.includes('{{') || xml.includes('undefined');
  });
  check(bigClasses.length > 100 && wrong.length === 0, `${bigClasses.length} class files, each with one new page for each student in it`);
  // A long task is time the page could not answer a click or redraw. Judge by those where the browser reports
  // them (Chromium); otherwise by the longest gap between ticks of a timer on the page.
  const longest = longTasks.length ? longTasks[0] : gap;
  const limit = 1000 * slowdown;
  check(longest < limit, `the page kept responding: longest task ${Math.round(longest)} ms, under ${limit} ms (timer gap ${Math.round(gap)} ms)`);

  // ---------- 4b. A district's data export: six schools in one zip ----------
  console.log('\nA district export');
  const SCHOOLS = 6;
  const EACH = 1500;
  const head = fs.readFileSync(exportFile('AssessmentResults.csv'), 'utf8').split('\r\n')[0].split(',');
  const at = Object.fromEntries(head.map((c, i) => [c, i]));
  const resultLines = [head.join(',')];
  const studentLines = ['TermName,DistrictName,SchoolName,StudentLastName,StudentFirstName,StudentID,StudentDateOfBirth,StudentEthnicGroup,StudentGender,Grade'];
  const classLines = ['TermName,DistrictName,SchoolName,StudentID,ClassName,TeacherID,TeacherName'];
  const districtMarks = ['student_id,student_name,grade,class,english_mark,mathematics_mark,science_mark'];
  for (let school = 1; school <= SCHOOLS; school += 1) {
    for (let i = 0; i < EACH; i += 1) {
      const grade = 3 + (i % 7);
      const cls = `${grade}${'ABCDEFGH'[Math.floor(i / 7) % 8]}`;
      const id = `D${school}${String(i).padStart(4, '0')}`;
      subjects.forEach(([subject, course], k) => {
        const cells = head.map(() => '12'); // a real export fills most of its columns, and almost none are read
        Object.entries({
          TermName: 'Fall 2026-2027', DistrictName: 'Big Sample District', SchoolName: `District School ${school}`, StudentID: id, Subject: subject, Course: course,
          TestType: 'Survey With Goals', TestName: `Growth: ${course} CCSS 2010 V2`, TestStartDate: '9/22/2026', TestRITScore: 190 + ((i * 7 + k * 11) % 50),
          TestPercentile: 1 + ((i * 13 + k * 17) % 99), GrowthMeasureYN: 'TRUE', Goal1Name: 'Operations and Algebraic Thinking', Goal1RitScore: 205, Goal2Name: 'Geometry', Goal2RitScore: 221,
          Goal3Name: 'Measurement and Data', Goal3RitScore: 213, Goal4Name: '', Goal5Name: '', Goal6Name: '', Goal7Name: '', Goal8Name: '', TypicalFallToSpringGrowth: 6, FallToSpringObservedGrowth: '',
        }).forEach(([name, value]) => { cells[at[name]] = value; });
        resultLines.push(cells.join(','));
      });
      studentLines.push(`Fall 2026-2027,Big Sample District,District School ${school},FAMILY ${i},STUDENT,${id},1/1/2015,Not Specified or Other,F,${grade}`);
      classLines.push(`Fall 2026-2027,Big Sample District,District School ${school},${id},${cls},T${school},"Teacher, Sample"`);
      if (school === 3) districtMarks.push(`${id},Student Family ${i},${grade},${cls},${55 + (i % 40)},${50 + (i % 45)},${60 + (i % 35)}`);
    }
  }
  const districtZip = new PizZip();
  districtZip.file('AssessmentResults.csv', resultLines.join('\r\n'));
  districtZip.file('StudentsBySchool.csv', studentLines.join('\r\n'));
  districtZip.file('ClassAssignments.csv', classLines.join('\r\n'));
  const districtFile = path.join(tmp, 'Big_Sample_District.zip');
  fs.writeFileSync(districtFile, districtZip.generate({ type: 'nodebuffer', compression: 'DEFLATE' }));
  const districtMarksFile = path.join(tmp, 'district_marks.csv');
  fs.writeFileSync(districtMarksFile, `${districtMarks.join('\n')}\n`);
  const megabytes = (resultLines.join('\r\n').length / 1048576).toFixed(0);

  await step(page, 'data');
  await page.click('#clearMapBtn');
  await page.evaluate(() => { window.__long = []; window.__said = new Set(); window.__watch = new MutationObserver(() => window.__said.add(document.getElementById('mapStatus').textContent)); window.__watch.observe(document.getElementById('mapStatus'), { childList: true, characterData: true, subtree: true }); });
  started = Date.now();
  await page.setInputFiles('#mapInput', districtFile);
  await page.waitForFunction(() => !document.getElementById('schoolPick').hidden, null, { timeout: 180000 * slowdown });
  const readSeconds = (Date.now() - started) / 1000;
  const readTasks = await page.evaluate(() => window.__long.slice().sort((a, b) => b - a));
  const said = await page.evaluate(() => { window.__watch.disconnect(); return [...window.__said]; });
  check(await text(page, '#statStudents') === (SCHOOLS * EACH).toLocaleString('en-US') && /hold 6 schools/.test(await text(page, '#mapStatus')),
    `a district export of ${(resultLines.length - 1).toLocaleString('en-US')} results in ${head.length} columns (${megabytes} MB) read in ${readSeconds.toFixed(1)} s, and the page asks which school`);
  check(said.some((line) => /^Opening /.test(line)) && said.filter((line) => /AssessmentResults\.csv: \d+%$/.test(line)).length > 5, 'while it reads, the page says which file it is on and how far through');
  const readLimit = 2000 * slowdown;
  check(!readTasks.length || readTasks[0] < readLimit, `the page kept responding while it read: longest task ${readTasks[0] || 0} ms, under ${readLimit} ms`);
  await page.selectOption('#schoolSelect', 'District School 3');
  await page.waitForFunction(() => /at District School 3/.test(document.getElementById('mapStatus').textContent), null, { timeout: 60000 * slowdown });
  check(await text(page, '#statStudents') === '1,500', 'choosing one school gives its 1,500 students');
  await page.setInputFiles('#gradesInput', districtMarksFile);
  await page.waitForFunction(() => /district_marks\.csv read/.test(document.getElementById('gradesStatus').textContent) && !document.getElementById('nextBtn').disabled, null, { timeout: 60000 * slowdown });
  await step(page, 'review');
  const c4 = await counts(page);
  check(c4.T2 + c4.T3 + c4.T4 + c4.held === EACH && c4.no_map === 0 && c4.wording_drafted === c4.T2 + c4.T3 + c4.T4,
    `that school's 1,500 students are routed, each letter with drafted wording (${c4.T2 + c4.T3 + c4.T4} letters, ${c4.held} held)`);
  check(/Student Family/.test(await text(page, '#studentsTable tbody tr[data-id]')) && await page.$$eval('#studentsTable tbody tr[data-id]', (rows) => rows.every((r) => r.dataset.id.startsWith('D3'))), 'and nobody from another school is among them');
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
