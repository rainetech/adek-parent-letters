// Runs the sample ASG, Class Profile and school marks files through the whole pipeline and the real templates,
// the same way the site does, and writes the files a school would download: one folder to open and look through.
// Usage: npm ci && node tools/render-sample.mjs [out_dir]
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { readNweaFiles } from '../src/nwea.js';
import { prepare } from '../src/prepare.js';
import { attachBooklets, bookletFileName, buildBooklets } from '../src/booklet.js';
import { buildClassBooklets, buildClassDocument, classGroups, renderDocx, renderLetter } from '../src/letters.js';
import { bookletTheme } from '../src/brand.js';

const require = createRequire(import.meta.url);
const libs = { PizZip: require('pizzip'), Docxtemplater: require('docxtemplater'), JsPDF: require('jspdf').jsPDF };

const root = new URL('..', import.meta.url);
const out = process.argv[2] || 'sample_output';
const rules = JSON.parse(readFileSync(new URL('data/letter_rules.json', root)));
const schoolIn = JSON.parse(readFileSync(new URL('test/fixtures/school.json', root)));
const gradeRows = JSON.parse(readFileSync(new URL('test/fixtures/internal_grades.json', root))); // the site reads sample/Internal_Grades.xlsx instead
const csvFiles = readdirSync(new URL('sample/', root)).filter((f) => f.endsWith('.csv'))
  .map((name) => ({ name, text: readFileSync(new URL(`sample/${name}`, root), 'utf8') }));
const templates = Object.fromEntries(Object.values(rules.templates).map((t) => [t.file, new Uint8Array(readFileSync(new URL(`templates/${t.file}`, root)))]));
const homePlan = { ...JSON.parse(readFileSync(new URL('data/home_activities.json', root))), more: JSON.parse(readFileSync(new URL('data/home_activities_more.json', root))) };

const nwea = readNweaFiles(csvFiles);
const result = prepare(schoolIn, nwea, gradeRows, [], rules);
const booklets = attachBooklets(result, nwea, rules, homePlan, 'support');
const theme = bookletTheme(null);
mkdirSync(out, { recursive: true });

// One letter and, where there is one, one booklet for each student.
for (const student of result.students.filter((s) => s.status === 'letter')) {
  writeFileSync(`${out}/${student.student_id}_${student.template}.docx`, renderLetter({ student, result, rules, templates, libs }));
  if (student.booklet) writeFileSync(`${out}/${bookletFileName(student.booklet)}`, (await buildBooklets(libs.JsPDF, [student.booklet], theme)).file);
}
// Each class's letters as one Word file and its booklets as one PDF.
for (const group of classGroups(result).filter((g) => g.counts.letters)) {
  const letters = buildClassDocument({ group, result, rules, templates, libs });
  writeFileSync(`${out}/${letters.name}`, letters.file);
  if (!group.counts.booklets) continue;
  const pdf = await buildClassBooklets({ group, result, libs, theme });
  writeFileSync(`${out}/${pdf.name}`, pdf.file);
}
// The letters for all families.
for (const id of ['1A', '1B', '1C', 'FAQ']) writeFileSync(`${out}/${rules.templates[id].file}`, renderDocx(libs, templates[rules.templates[id].file], result.school));

console.log(result.counts);
console.log(`${booklets.booklets} booklets, ${result.warnings.length} warnings`);
