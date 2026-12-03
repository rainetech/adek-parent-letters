// Turns the result of prepare() into the files a school downloads: the letters and home learning booklets for
// each class and each student, the all-family documents, the letter log and the teacher wording file.
// The Word, PDF, zip and Excel libraries are passed in. Nothing here is tied to the page.

import { writeWorkbook } from './excel.js';
import { ZipWriter, concat } from './zipwriter.js';
import { parseGrade } from './routing.js';
import { bookletFileName, buildBooklets } from './booklet.js';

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
 * Every file in the download, without making any of them. With a class (one of classGroups()), only that
 * class's files. Returns [{ path, kind, template?, group?, student? }], where kind is
 *   'school'          a document for all families (Template 1A, 1B, 1C or the FAQ)
 *   'class'           one class's letters as a single Word file, in name order
 *   'class_booklets'  one class's home learning booklets as a single PDF, in the same order
 *   'single'          one student's letter
 *   'booklet'         one student's home learning booklet
 */
export function planFiles(result, rules, group = null) {
  const jobs = [];
  if (!group) for (const id of SCHOOL_DOCS) jobs.push({ path: `1_All_families/${rules.templates[id].file}`, kind: 'school', template: id });
  const groups = classGroups(result).filter((g) => g.counts.letters && (!group || g.key === group.key));
  const used = new Set();
  const unique = (stem, ext) => {
    let path = `${stem}.${ext}`;
    for (let n = 2; used.has(path.toLowerCase()); n += 1) path = `${stem} ${n}.${ext}`;
    used.add(path.toLowerCase());
    return path;
  };
  // Class by class, so that only one class's letters are held in memory while the zip is built.
  for (const g of groups) {
    jobs.push({ path: `2_Print_by_class/${g.folder}/${g.file}_Parent_letters.docx`, kind: 'class', group: g });
    for (const s of g.students) {
      jobs.push({ path: unique(`3_Individual_letters/${g.folder}/${g.file}/${safeName(s.student_id, 'No ID')}_${safeName(s.student_name, 'No name')}_${s.template}`, 'docx'), kind: 'single', student: s });
    }
    if (!g.counts.booklets) continue;
    jobs.push({ path: `2_Print_by_class/${g.folder}/${g.file}_Home_learning_booklets.pdf`, kind: 'class_booklets', group: g });
    for (const s of g.students) {
      if (s.booklet) jobs.push({ path: unique(`4_Individual_booklets/${g.folder}/${g.file}/${bookletFileName(s.booklet).replace(/\.pdf$/, '')}`, 'pdf'), kind: 'booklet', student: s });
    }
  }
  return jobs;
}

/**
 * The classes that have letters, in grade then class order, each with its students in name order.
 * Returns [{ key, grade, class, label, folder, file, students, counts: { T2, T3, T4, held, no_map, letters, booklets } }]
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
        label: `${gradeFolder(s)}, ${s.class ? s.class : 'No class'}`, folder: gradeFolder(s), file: classFolder(s), students: [],
        counts: { T2: 0, T3: 0, T4: 0, held: 0, no_map: 0, letters: 0, booklets: 0 },
      });
    }
    const g = groups.get(key);
    if (s.status === 'letter') {
      g.students.push(s); g.counts[s.template] += 1; g.counts.letters += 1;
      if (s.booklet) g.counts.booklets += 1;
    } else g.counts[s.status] += 1;
  }
  const out = [...groups.values()].sort((a, b) => natural.compare(a.key, b.key));
  for (const g of out) g.students.sort((a, b) => natural.compare(a.student_name, b.student_name));
  return out;
}

export function classFileName(group, school, what = 'Parent_letters.docx') {
  return `${safeName(school.school_name, 'School')}_${safeName(group.label.replace(',', ''), 'Class')}_${what}`;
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

/** One student's letter as a Word file. */
export function renderLetter({ student, result, rules, templates, libs }) {
  const bytes = templates[rules.templates[student.template].file];
  if (!bytes) throw new Error(`Template file for ${student.template} is missing`);
  return renderDocx(libs, bytes, { ...result.school, letters: [decorateLetter(student.data, rules)] });
}

/** One class's letters as a single Word file, ready to print: every student in name order, each with their own template. */
export function buildClassDocument({ group, result, rules, templates, libs }) {
  const parts = group.students.map((student) => renderLetter({ student, result, rules, templates, libs }));
  return { name: classFileName(group, result.school), file: mergeDocx(libs.PizZip, parts) };
}

/**
 * One class's home learning booklets as a single PDF, in the same name order as its letters.
 * duplex brings each booklet to an even number of pages, so a booklet never shares a sheet with the next child's.
 */
export async function buildClassBooklets({ group, result, libs, theme, duplex = true, pause, onProgress }) {
  const models = group.students.filter((s) => s.booklet).map((s) => s.booklet);
  if (!models.length) throw new Error(`No home learning booklets for ${group.label}`);
  const built = await buildBooklets(libs.JsPDF, models, theme, { duplex, pause, onProgress, title: `Home learning booklets: ${group.label}` });
  return { name: classFileName(group, result.school, 'Home_learning_booklets.pdf'), file: built.file, pages: built.pages, booklets: built.booklets };
}

/** The same result, cut down to one class: its students only, with the class's own counts. */
export function classResult(result, group) {
  const students = result.students.filter((s) => s.status !== 'skipped' && `${gradeFolder(s)}\u0000${classFolder(s)}` === group.key);
  const counts = { ...result.counts, T2: 0, T3: 0, T4: 0, no_map: 0, held: 0, skipped: 0, missing_teacher_wording: 0, wording_drafted: 0 };
  for (const s of students) {
    if (s.status === 'letter') counts[s.template] += 1; else counts[s.status] += 1;
    if (s.missing_teacher_fields.length) counts.missing_teacher_wording += 1;
    if (s.wording_source === 'drafted' || s.wording_source === 'part drafted') counts.wording_drafted += 1;
  }
  return { ...result, students, counts };
}

const slug = (label) => label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
const OUTCOME_TEXT = { T2: 'Template 2', T3: 'Template 3', T4: 'Template 4', REVIEW: 'Review' };
const RECORD_COLUMNS = ['sent_on', 'sent_by', 'channel', 'meeting_date', 'meeting_attendees', 'plan_agreed', 'next_review_date', 'notes'];

/** Letter_Log.xlsx: one row per student, then empty columns for the school to complete as its record. */
export function letterLog(result, rules) {
  const outcomeColumns = rules.subjects.map((s) => `${slug(s.label)}_outcome`);
  const columns = ['student_id', 'student_name', 'grade', 'class', 'status', 'letter', 'focus_subject', ...outcomeColumns,
    'meeting_required', 'meeting_due_by', 'hold_reason', 'wording_source', 'home_learning_booklet', ...RECORD_COLUMNS];
  const rows = result.students.map((s) => {
    const row = {
      student_id: s.student_id, student_name: s.student_name, grade: s.grade === null ? '' : s.grade, class: s.class,
      status: statusLabel(s), letter: letterLabel(s), focus_subject: s.data ? s.data.focus_subject : '',
      meeting_required: s.meeting_required ? 'Yes' : 'No', meeting_due_by: s.meeting_due_by,
      hold_reason: s.hold_reason, wording_source: s.wording_source || '', home_learning_booklet: s.booklet ? 'Yes' : 'No',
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
 * Build the whole download as one zip, or one class's part of it.
 * options: {
 *   result, rules      from prepare() and data/letter_rules.json, after attachBooklets()
 *   templates          { 'Template_2_On_Track.docx': Uint8Array, ... }, already in the school's look
 *   libs               { PizZip, Docxtemplater, XLSX, JsPDF }
 *   theme              the booklets' colours and logo (bookletTheme())
 *   duplex             bring each booklet in a class PDF to an even number of pages (default true)
 *   group              one of classGroups(): only that class, with its own letter log
 *   output             'blob' in the browser, 'uint8array' in Node
 *   onProgress(done, total, path)   optional
 *   pause()            optional async function, called now and then so the page can stay responsive
 * }
 * Returns { name, file, counts: { school, classes, letters, booklets } }
 */
export async function buildDownload({ result, rules, templates, libs, theme, duplex = true, group = null, output = 'uint8array', onProgress, pause }) {
  const jobs = planFiles(result, rules, group);
  const zip = new ZipWriter();
  const counts = { school: 0, classes: 0, letters: 0, booklets: 0 };
  const total = jobs.length + 1;
  // A letter is made once and used twice: on its own, and in its class's file.
  const letters = new Map();
  const letterOf = (student) => {
    if (!letters.has(student)) letters.set(student, renderLetter({ student, result, rules, templates, libs }));
    return letters.get(student);
  };
  let last = Date.now();
  for (let i = 0; i < jobs.length; i += 1) {
    const job = jobs[i];
    // Word and PDF files are already compressed, so the zip only stores them.
    if (job.kind === 'school') {
      const bytes = templates[rules.templates[job.template].file];
      if (!bytes) throw new Error(`Template file for ${job.template} is missing`);
      zip.add(job.path, renderDocx(libs, bytes, result.school));
      counts.school += 1;
    } else if (job.kind === 'class') {
      zip.add(job.path, mergeDocx(libs.PizZip, job.group.students.map(letterOf)));
      counts.classes += 1;
    } else if (job.kind === 'class_booklets') {
      zip.add(job.path, (await buildBooklets(libs.JsPDF, job.group.students.filter((s) => s.booklet).map((s) => s.booklet), theme, { duplex, pause, title: `Home learning booklets: ${job.group.label}` })).file);
    } else if (job.kind === 'single') {
      zip.add(job.path, letterOf(job.student));
      letters.delete(job.student);
      counts.letters += 1;
    } else {
      zip.add(job.path, (await buildBooklets(libs.JsPDF, [job.student.booklet], theme)).file);
      counts.booklets += 1;
    }
    if (pause && Date.now() - last > 40) {
      if (onProgress) onProgress(i + 1, total, job.path);
      await pause();
      last = Date.now();
    }
  }
  zip.add('Letter_Log.xlsx', writeWorkbook(libs.XLSX, [letterLog(group ? classResult(result, group) : result, rules)]));
  if (onProgress) onProgress(total, total, 'Letter_Log.xlsx');
  if (pause) await pause();
  const parts = zip.finish();
  const file = output === 'blob' ? new Blob(parts, { type: 'application/zip' }) : concat(parts);
  const name = group ? zipName(result.school).replace(/\.zip$/, `_${safeName(group.label.replace(',', ''), 'Class')}.zip`) : zipName(result.school);
  return { name, file, counts };
}
