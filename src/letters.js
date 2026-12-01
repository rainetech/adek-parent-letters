// Turns the result of prepare() into the files a school downloads: the letters, the class print packs,
// the all-family documents, the letter log and the teacher wording file.
// The Word, zip and Excel libraries are passed in. Nothing here is tied to the page.

import { writeWorkbook } from './excel.js';
import { ZipWriter, concat } from './zipwriter.js';
import { parseGrade } from './routing.js';

const TEMPLATE_NAME = { T2: 'Template 2', T3: 'Template 3', T4: 'Template 4' };
const SCHOOL_DOCS = ['1A', '1B', '1C', 'FAQ'];
const natural = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/** Letters, digits, spaces, hyphens and underscores only. Never empty. */
export function safeName(value, fallback = 'Unnamed') {
  const out = String(value === null || value === undefined ? '' : value)
    .normalize('NFC')
    .replace(/[^\p{L}\p{M}\p{N} _-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
    .trim();
  return out || fallback;
}

export function letterLabel(student) {
  if (student.status === 'letter') return TEMPLATE_NAME[student.template];
  if (student.status === 'no_map') return 'Template 1B only';
  return '';
}

export function statusLabel(student) {
  return { letter: 'Letter', no_map: 'Template 1B only', held: 'Held for review', skipped: 'Skipped' }[student.status] || student.status;
}

export function zipName(school) {
  return `ADEK_Letters_${safeName(school.school_name, 'School')}_${safeName(school.assessment_window, 'Window')}.zip`;
}

/**
 * The students found in the MAP files, as rows for the internal grades template: ID, name, grade and class.
 * Sorted by grade, class and name so a school can type the marks class by class.
 */
export function gradesRoster(nwea) {
  return nwea.students.map((s) => {
    const grade = parseGrade(s.grade);
    return { student_id: s.student_id, student_name: s.student_name, grade: grade === null ? s.grade : grade, class: s.class };
  }).sort((a, b) => natural.compare(String(a.grade), String(b.grade)) || natural.compare(a.class, b.class) || natural.compare(a.student_name, b.student_name));
}

const gradeFolder = (s) => (s.grade === null || s.grade === undefined || s.grade === '' ? 'No grade' : `Grade ${s.grade}`);
const classFolder = (s) => safeName(s.class, 'No class');

// One colour scale for the five performance levels, shared with the templates' guide to the results:
// [fill, text, bar]. Orange for the levels that need support, blue for those at or above the average.
const LEVEL_COLOURS = {
  High: ['2B5C8A', 'FFFFFF', '2B5C8A'],
  'High average': ['CFE0F0', '1F4468', '6F97C0'],
  Average: ['E6ECF2', '33475C', '9FB3C8'],
  'Low average': ['FCE3C7', '8A4A0C', 'F0A65A'],
  Low: ['F6C08A', '6B3405', 'E07B1A'],
};
const BAR_SEGMENTS = 10;
const xmlText = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const shadedRun = (text, fill, colour, extra = '') => (text
  ? `<w:r><w:rPr>${extra}<w:color w:val="${colour}"/><w:shd w:val="clear" w:color="auto" w:fill="${fill}"/></w:rPr><w:t xml:space="preserve">${xmlText(text)}</w:t></w:r>`
  : '');
const tableParagraph = (runs) => `<w:p><w:pPr><w:pStyle w:val="TableText"/><w:spacing w:before="0" w:after="0"/></w:pPr>${runs}</w:p>`;

/**
 * The parts of a letter that are drawn rather than written: for each subject, the percentile followed on the
 * same line by a short bar (one segment for each 10 percentiles), and a coloured label for the performance
 * level. They go into the template as raw Word XML ({{@eng_read_pct_xml}}, {{@eng_read_level_xml}}).
 * Returns a new data object.
 */
export function decorateLetter(letter, rules) {
  const out = { has_plan: false, has_answers: false, plan_subjects: [], ...letter };
  for (const sub of rules.subjects) {
    const level = letter[`${sub.key}_level`] || '';
    const pctText = letter[`${sub.key}_pct`] || '';
    const pct = parseInt(pctText, 10);
    const colours = LEVEL_COLOURS[level];
    out[`${sub.key}_level_xml`] = tableParagraph(colours ? shadedRun(`\u00a0${level}\u00a0`, colours[0], colours[1], '<w:b/><w:bCs/><w:sz w:val="19"/><w:szCs w:val="19"/>') : '');
    let runs = `<w:r><w:rPr><w:b/><w:bCs/></w:rPr><w:t xml:space="preserve">${xmlText(pctText)}</w:t></w:r>`;
    if (Number.isFinite(pct) && colours) {
      const on = Math.max(1, Math.min(BAR_SEGMENTS, Math.round(pct / (100 / BAR_SEGMENTS))));
      const size = '<w:sz w:val="17"/><w:szCs w:val="17"/>';
      runs += '<w:r><w:t xml:space="preserve">   </w:t></w:r>'
        + shadedRun('\u00a0'.repeat(on * 2), colours[2], colours[2], size) + shadedRun('\u00a0'.repeat((BAR_SEGMENTS - on) * 2), 'E3E8EE', 'E3E8EE', size);
    }
    out[`${sub.key}_pct_xml`] = tableParagraph(runs);
  }
  return out;
}

/** Render one Word template. A tag with no value is a bug in the data, so it throws instead of printing "undefined". */
export function renderDocx(libs, templateBytes, data) {
  const doc = new libs.Docxtemplater(new libs.PizZip(templateBytes), {
    delimiters: { start: '{{', end: '}}' },
    paragraphLoop: true,
    linebreaks: true,
    nullGetter(part) { throw new Error(`No value for {{${part.value}}}`); },
  });
  doc.render(data);
  return doc.getZip().generate({ type: 'uint8array', compression: 'DEFLATE' });
}

/**
 * List every Word file in the download, without rendering anything.
 * Returns [{ path, template, kind: 'school' | 'pack' | 'single', letters }]
 */
export function planFiles(result, rules) {
  const jobs = [];
  for (const id of SCHOOL_DOCS) {
    jobs.push({ path: `1_All_families/${rules.templates[id].file}`, template: id, kind: 'school', letters: null });
  }
  const withLetter = result.students.filter((s) => s.status === 'letter');
  const groups = new Map();
  for (const s of withLetter) {
    const key = `${gradeFolder(s)}\u0000${classFolder(s)}\u0000${s.template}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(s);
  }
  const keys = [...groups.keys()].sort((a, b) => natural.compare(a, b));
  for (const key of keys) {
    const [grade, cls, template] = key.split('\u0000');
    const members = groups.get(key).slice().sort((a, b) => natural.compare(a.student_name, b.student_name));
    jobs.push({
      path: `2_Print_packs/${grade}/${cls}_${TEMPLATE_NAME[template].replace(' ', '_')}.docx`,
      template, kind: 'pack', letters: members.map((s) => s.data),
    });
  }
  const used = new Set();
  const singles = withLetter.slice().sort((a, b) => natural.compare(gradeFolder(a), gradeFolder(b))
    || natural.compare(classFolder(a), classFolder(b)) || natural.compare(a.student_name, b.student_name));
  for (const s of singles) {
    const stem = `3_Individual_letters/${gradeFolder(s)}/${classFolder(s)}/${safeName(s.student_id, 'No ID')}_${safeName(s.student_name, 'No name')}_${s.template}`;
    let path = `${stem}.docx`;
    for (let n = 2; used.has(path.toLowerCase()); n += 1) path = `${stem} ${n}.docx`;
    used.add(path.toLowerCase());
    jobs.push({ path, template: s.template, kind: 'single', letters: [s.data] });
  }
  return jobs;
}

/**
 * The classes that have letters, in grade then class order, each with its students in name order.
 * Returns [{ key, grade, class, label, students, counts: { T2, T3, T4, held, no_map, letters } }]
 * Students held for review or with Template 1B only are counted, so a leader sees the whole class, but get no letter.
 */
export function classGroups(result) {
  const groups = new Map();
  for (const s of result.students) {
    if (s.status === 'skipped') continue;
    const key = `${gradeFolder(s)}\u0000${classFolder(s)}`;
    if (!groups.has(key)) {
      groups.set(key, {
        key, grade: s.grade === null || s.grade === undefined ? '' : s.grade, class: s.class || '',
        label: `${gradeFolder(s)}, ${s.class ? s.class : 'No class'}`, students: [],
        counts: { T2: 0, T3: 0, T4: 0, held: 0, no_map: 0, letters: 0 },
      });
    }
    const g = groups.get(key);
    if (s.status === 'letter') { g.students.push(s); g.counts[s.template] += 1; g.counts.letters += 1; } else g.counts[s.status] += 1;
  }
  const out = [...groups.values()].sort((a, b) => natural.compare(a.key, b.key));
  for (const g of out) g.students.sort((a, b) => natural.compare(a.student_name, b.student_name));
  return out;
}

export function classFileName(group, school) {
  return `${safeName(school.school_name, 'School')}_${safeName(group.label.replace(',', ''), 'Class')}_Parent_letters.docx`;
}

const BODY_OPEN = '<w:body>';
const BODY_CLOSE = '</w:body>';

/** The paragraphs and tables of a document's body, without its closing section properties. */
function bodyContent(xml) {
  const start = xml.indexOf(BODY_OPEN);
  const end = xml.lastIndexOf('<w:sectPr');
  if (start < 0 || end < start) throw new Error('A letter could not be read back to join it into the class file');
  return xml.slice(start + BODY_OPEN.length, end);
}

/**
 * Joins Word files made from the letter templates into one, in the order given. The templates share their styles,
 * header, footer and relationships, and Templates 3 and 4 carry every list Template 2 uses, so the package with
 * the most lists is kept and the other bodies are added to it. Each letter already starts with a page break.
 */
export function mergeDocx(PizZip, files) {
  if (!files.length) throw new Error('No letters to join');
  if (files.length === 1) return files[0];
  const zips = files.map((bytes) => new PizZip(bytes));
  const lists = (zip) => {
    const file = zip.file('word/numbering.xml');
    return file ? (file.asText().match(/<w:num w:numId=/g) || []).length : 0;
  };
  const base = zips.reduce((best, zip) => (lists(zip) > lists(best) ? zip : best), zips[0]);
  const baseXml = base.file('word/document.xml').asText();
  const body = zips.map((zip) => bodyContent(zip.file('word/document.xml').asText())).join('');
  const end = baseXml.lastIndexOf('<w:sectPr');
  const close = baseXml.lastIndexOf(BODY_CLOSE);
  base.file('word/document.xml', baseXml.slice(0, baseXml.indexOf(BODY_OPEN) + BODY_OPEN.length) + body + baseXml.slice(end, close) + baseXml.slice(close));
  return base.generate({ type: 'uint8array', compression: 'DEFLATE' });
}

/**
 * One class's letters as a single Word file, ready to print: every student in name order, each with their own
 * template and, after Template 3 and 4 letters, their home learning plan.
 */
export function buildClassDocument({ group, result, rules, templates, libs }) {
  const parts = group.students.map((s) => {
    const bytes = templates[rules.templates[s.template].file];
    if (!bytes) throw new Error(`Template file for ${s.template} is missing`);
    return renderDocx(libs, bytes, { ...result.school, letters: [decorateLetter(s.data, rules)] });
  });
  return { name: classFileName(group, result.school), file: mergeDocx(libs.PizZip, parts) };
}

const slug = (label) => label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
const OUTCOME_TEXT = { T2: 'Template 2', T3: 'Template 3', T4: 'Template 4', REVIEW: 'Review' };
const RECORD_COLUMNS = ['sent_on', 'sent_by', 'channel', 'meeting_date', 'meeting_attendees', 'plan_agreed', 'next_review_date', 'notes'];

/** Letter_Log.xlsx: one row per student, then empty columns for the school to complete as its record. */
export function letterLog(result, rules) {
  const outcomeColumns = rules.subjects.map((s) => `${slug(s.label)}_outcome`);
  const columns = ['student_id', 'student_name', 'grade', 'class', 'status', 'letter', 'focus_subject', ...outcomeColumns,
    'meeting_required', 'meeting_due_by', 'hold_reason', 'wording_source', 'home_learning_plan', ...RECORD_COLUMNS];
  const rows = result.students.map((s) => {
    const row = {
      student_id: s.student_id, student_name: s.student_name, grade: s.grade === null ? '' : s.grade, class: s.class,
      status: statusLabel(s), letter: letterLabel(s), focus_subject: s.data ? s.data.focus_subject : '',
      meeting_required: s.meeting_required ? 'Yes' : 'No', meeting_due_by: s.meeting_due_by,
      hold_reason: s.hold_reason, wording_source: s.wording_source || '', home_learning_plan: s.home_plan ? 'Yes' : 'No',
    };
    rules.subjects.forEach((sub, i) => { row[outcomeColumns[i]] = OUTCOME_TEXT[s.outcomes[sub.key]] || 'Not tested'; });
    return row;
  });
  const widths = { student_name: 28, focus_subject: 24, hold_reason: 60, meeting_due_by: 18, letter: 18, status: 18, meeting_attendees: 24, notes: 30 };
  return { name: 'Letter log', columns, rows, widths };
}

/** Teacher_Wording.xlsx: the drafts for every student who gets a letter. Fields with no draft are left blank. */
export function wordingSheet(result) {
  const columns = ['student_id', 'student_name', 'class', 'letter', 'focus_subject', 'strengths', 'skills_to_develop', 'learning_goals'];
  const rows = result.students.filter((s) => s.status === 'letter').map((s) => {
    const row = { student_id: s.student_id, student_name: s.student_name, class: s.class, letter: letterLabel(s), focus_subject: s.data.focus_subject };
    for (const f of ['strengths', 'skills_to_develop', 'learning_goals']) row[f] = s.missing_teacher_fields.includes(f) ? '' : s.data[f];
    return row;
  });
  const widths = { student_name: 28, focus_subject: 24, strengths: 70, skills_to_develop: 70, learning_goals: 70 };
  return { name: 'Teacher wording', columns, rows, widths };
}

/**
 * Build the whole download.
 * options: {
 *   result, rules      from prepare() and data/letter_rules.json
 *   templates          { 'Template_2_On_Track.docx': Uint8Array, ... }
 *   libs               { PizZip, Docxtemplater, XLSX }
 *   output             'blob' in the browser, 'uint8array' in Node
 *   onProgress(done, total, path)   optional
 *   pause()            optional async function, called now and then so the page can stay responsive
 * }
 * Returns { name, file, counts: { school, pack, single } }
 */
export async function buildDownload({ result, rules, templates, libs, output = 'uint8array', onProgress, pause }) {
  const jobs = planFiles(result, rules);
  const zip = new ZipWriter();
  const counts = { school: 0, pack: 0, single: 0 };
  const total = jobs.length + 1;
  let last = Date.now();
  for (let i = 0; i < jobs.length; i += 1) {
    const job = jobs[i];
    const bytes = templates[rules.templates[job.template].file];
    if (!bytes) throw new Error(`Template file for ${job.template} is missing`);
    // decorateLetter adds the drawn parts, and no home learning plan when attachHomePlans was not called.
    const data = job.letters ? { ...result.school, letters: job.letters.map((l) => decorateLetter(l, rules)) } : result.school;
    // The Word files are already compressed, so the zip only stores them.
    zip.add(job.path, renderDocx(libs, bytes, data));
    counts[job.kind] += 1;
    if (pause && Date.now() - last > 40) {
      if (onProgress) onProgress(i + 1, total, job.path);
      await pause();
      last = Date.now();
    }
  }
  zip.add('Letter_Log.xlsx', writeWorkbook(libs.XLSX, [letterLog(result, rules)]));
  if (onProgress) onProgress(total, total, 'Letter_Log.xlsx');
  if (pause) await pause();
  const parts = zip.finish();
  const mimeType = 'application/zip';
  const file = output === 'blob' ? new Blob(parts, { type: mimeType }) : concat(parts);
  return { name: zipName(result.school), file, counts };
}
