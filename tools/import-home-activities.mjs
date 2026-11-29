// Copies the home activities from the teacher MAP dashboard's Family Plan into data/home_activities.json,
// in English, for the grade bands the letters cover (Grades 3 to 9), with the goal areas and the rules
// that pick one. The site reads only that JSON file, so it needs nothing from the dashboard at build time.
//
// Usage: node tools/import-home-activities.mjs <path to a checkout of rainetech/teachermapdata.github.io>
// Run it again whenever the activities change in the dashboard, then run the tests and rebuild.
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';

const dashboard = process.argv[2];
if (!dashboard) {
  console.error('Usage: node tools/import-home-activities.mjs <dashboard checkout>');
  process.exit(1);
}
const require = createRequire(import.meta.url);
const Core = require(path.resolve(dashboard, 'family/core.js'));
const Activities = require(path.resolve(dashboard, 'family/activities.js'));
let commit = '';
try { commit = execFileSync('git', ['-C', dashboard, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { commit = 'unknown'; }

const BANDS = ['35', '68', '911']; // Grades 3 to 5, 6 to 8, and 9 (the letters cover Grades 3 to 9)
const EM_DASH = String.fromCharCode(0x2014);
const clean = (text, where) => {
  const t = String(text || '').trim();
  if (!t) throw new Error(`${where} is empty`);
  if (t.includes(EM_DASH)) throw new Error(`${where} contains an em dash`);
  return t;
};

const areas = {};
for (const [subject, list] of Object.entries(Core.AREAS)) {
  areas[subject] = list.filter((a) => a.bands.some((b) => BANDS.includes(b))).map((a) => ({
    code: a.code, label: a.en, match: a.match.source, flags: a.match.flags, bands: a.bands.filter((b) => BANDS.includes(b)),
  }));
}

const sets = {};
for (const slot of Core.allSlots()) {
  if (!BANDS.includes(slot.band)) continue;
  const entry = Activities[slot.key];
  if (!entry) throw new Error(`${slot.key} has no activities in the dashboard`);
  sets[slot.key] = {
    reviewed: Boolean(entry.reviewed && entry.reviewed.en),
    activities: entry.activities.map((a, i) => ({ title: clean(a.en.title, `${slot.key} activity ${i + 1} title`), text: clean(a.en.text, `${slot.key} activity ${i + 1}`) })),
    example: {
      question: clean(entry.example.en.question, `${slot.key} example`),
      steps: entry.example.en.steps.map((s, i) => clean(s, `${slot.key} example step ${i + 1}`)),
      answer: clean(entry.example.en.answer, `${slot.key} example answer`),
    },
  };
}

const out = {
  _about: 'Home activities for the home learning plan page. Copied from the Family Plan in the teacher MAP dashboard by tools/import-home-activities.mjs. Do not edit by hand: change them in the dashboard and import again.',
  source: { repository: 'rainetech/teachermapdata.github.io', commit, files: ['family/activities.js', 'family/core.js'] },
  area_gap_rit: Core.AREA_GAP_RIT,
  bands: Object.fromEntries(BANDS.map((b) => [b, Core.BANDS[b].en])),
  areas,
  sets,
};
const file = new URL('../data/home_activities.json', import.meta.url);
writeFileSync(file, `${JSON.stringify(out, null, 2)}\n`);
const unreviewed = Object.values(sets).filter((s) => !s.reviewed).length;
console.log(`data/home_activities.json: ${Object.keys(sets).length} activity sets from ${commit.slice(0, 7)}, ${unreviewed} not yet reviewed`);
