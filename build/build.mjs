// Builds the whole site into one self-contained file: dist/index.html.
// Scripts, styles, the four libraries, the rules file, the seven Word templates and the sample files are all
// inlined, so the published page makes no network requests. Run with: npm run build
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { build } from 'esbuild';

const root = new URL('..', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const base64 = (p) => readFileSync(new URL(p, root)).toString('base64');
const sha256 = (text) => `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`;

// Our own text must not contain em dashes (house style). The libraries are not checked.
const own = ['src/page.html', 'src/styles.css', 'src/app.js', 'src/nwea.js', 'src/mapfiles.js', 'src/prepare.js', 'src/excel.js', 'src/letters.js', 'src/zipwriter.js', 'src/homeplan.js', 'src/booklet.js', 'src/brand.js', 'data/home_activities.json', 'data/home_activities_more.json', 'README.md'];
for (const file of own) {
  let text = '';
  try { text = read(file); } catch { continue; }
  if (text.includes(String.fromCharCode(0x2014))) throw new Error(`${file} contains an em dash`);
}

const rules = JSON.parse(read('data/letter_rules.json'));
const templates = {};
for (const t of Object.values(rules.templates)) templates[t.file] = base64(`templates/${t.file}`);
const sampleCsv = readdirSync(new URL('sample/', root)).filter((f) => f.endsWith('.csv')).sort()
  .map((name) => ({ name, text: read(`sample/${name}`) }));
const assets = {
  rules,
  homePlan: { ...JSON.parse(read('data/home_activities.json')), more: JSON.parse(read('data/home_activities_more.json')) },
  templates,
  gradesTemplate: base64('data/Internal_Grades_Template.xlsx'),
  sample: { csv: sampleCsv, grades: base64('sample/Internal_Grades.xlsx') },
};

// The libraries are the published browser builds, pinned in package.json and package-lock.json.
const libraries = [
  ['pizzip', 'dist/pizzip.min.js'],
  ['docxtemplater', 'build/docxtemplater.min.js'],
  ['xlsx', 'dist/xlsx.full.min.js'],
  ['jspdf', 'dist/jspdf.umd.min.js'],
].map(([name, file]) => {
  const pkg = JSON.parse(read(`node_modules/${name}/package.json`));
  const code = read(`node_modules/${name}/${file}`);
  return { name, version: pkg.version, license: pkg.license, code: `/* ${name} ${pkg.version}, licence ${pkg.license} */\n${code}` };
});

const bundle = await build({
  entryPoints: [new URL('src/app.js', root).pathname],
  bundle: true,
  format: 'iife',
  write: false,
  charset: 'utf8',
  target: ['chrome120', 'edge120', 'safari16'],
  legalComments: 'none',
});
const app = bundle.outputFiles[0].text;

// Inside an inline script the text "</script" or "<!--" would end or confuse the script element.
const inlineSafe = (js) => js.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
const script = inlineSafe([
  ...libraries.map((l) => l.code),
  `globalThis.__ADEK_ASSETS__ = ${JSON.stringify(assets)};`,
  app,
].join('\n;\n'));
const css = read('src/styles.css');
if (/<\/style/i.test(css)) throw new Error('styles.css must not contain </style');

const csp = [
  "default-src 'none'",
  `script-src ${sha256(script)}`,
  `style-src ${sha256(css)}`,
  'img-src data:',
  "connect-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

// split/join, not replace: the inlined code is full of "$" sequences that replace() would interpret.
let html = read('src/page.html');
for (const [token, value] of [['%%CSP%%', csp], ['%%CSS%%', css], ['%%JS%%', script]]) {
  if (html.split(token).length !== 2) throw new Error(`page.html must contain ${token} exactly once`);
  html = html.split(token).join(value);
}

mkdirSync(new URL('dist/', root), { recursive: true });
writeFileSync(new URL('dist/index.html', root), html);
console.log(`dist/index.html  ${(Buffer.byteLength(html) / 1024).toFixed(0)} KB`);
for (const l of libraries) console.log(`  ${l.name} ${l.version} (${l.license})`);
