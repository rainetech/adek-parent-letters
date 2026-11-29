// Runs the sample ASG, Class Profile and internal grades files through the whole pipeline and the real
// templates, the same way the site must.
// Usage: npm install --no-save docxtemplater pizzip && node tools/render-sample.mjs [out_dir]
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { readNweaFiles } from '../src/nwea.js';
import { prepare } from '../src/prepare.js';
import { attachHomePlans } from '../src/homeplan.js';
import { decorateLetter } from '../src/letters.js';

const require = createRequire(import.meta.url);
const PizZip = require('pizzip');
const Docxtemplater = require('docxtemplater');

const root = new URL('..', import.meta.url);
const out = process.argv[2] || 'sample_output';
const rules = JSON.parse(readFileSync(new URL('data/letter_rules.json', root)));
const schoolIn = JSON.parse(readFileSync(new URL('test/fixtures/school.json', root)));
const gradeRows = JSON.parse(readFileSync(new URL('test/fixtures/internal_grades.json', root))); // the site reads sample/Internal_Grades.xlsx instead
const csvFiles = readdirSync(new URL('sample/', root)).filter((f) => f.endsWith('.csv'))
  .map((name) => ({ name, text: readFileSync(new URL(`sample/${name}`, root), 'utf8') }));

export function render(templateBytes, data) {
  const doc = new Docxtemplater(new PizZip(templateBytes), {
    delimiters: { start: '{{', end: '}}' },
    paragraphLoop: true,
    linebreaks: true,
    // A tag with no value is a bug in the data, not something to print as "undefined".
    nullGetter(part) { throw new Error(`No value for {{${part.value}}}`); },
  });
  doc.render(data);
  return doc.getZip().generate({ type: 'uint8array', compression: 'DEFLATE' });
}

const tpl = (id) => readFileSync(new URL(`templates/${rules.templates[id].file}`, root));
const homePlan = { ...JSON.parse(readFileSync(new URL('data/home_activities.json', root))), more: JSON.parse(readFileSync(new URL('data/home_activities_more.json', root))) };
const nwea = readNweaFiles(csvFiles);
const prepared = prepare(schoolIn, nwea, gradeRows, [], rules);
attachHomePlans(prepared, nwea, rules, homePlan); // a home learning plan page after each Template 3 and 4 letter
const { school, students, counts, warnings } = prepared;
mkdirSync(out, { recursive: true });

// One file per student
for (const s of students.filter((x) => x.status === 'letter')) {
  writeFileSync(`${out}/${s.student_id}_${s.template}.docx`, render(tpl(s.template), { ...school, letters: [decorateLetter(s.data, rules)] }));
}
// One pack per template (the site makes these per class)
for (const t of ['T2', 'T3', 'T4']) {
  const letters = students.filter((x) => x.template === t && x.status === 'letter').map((x) => decorateLetter(x.data, rules));
  if (letters.length) writeFileSync(`${out}/PACK_${t}.docx`, render(tpl(t), { ...school, letters }));
}
// School-level letters
for (const t of ['1A', '1B', '1C', 'FAQ']) writeFileSync(`${out}/${rules.templates[t].file}`, render(tpl(t), school));

console.log(counts);
console.log(`${warnings.length} warnings`);
