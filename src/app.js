// The page. Reads the files the user picks, calls prepare(), shows the check and builds the download.
// All logic that is not about the page lives in nwea.js, prepare.js, routing.js, excel.js and letters.js.
// User content is only ever put into the page with textContent.

import { readNweaFiles } from './nwea.js';
import { prepare, readWording } from './prepare.js';
import { normaliseId } from './nwea.js';
import { attachHomePlans } from './homeplan.js';
import { fillGradesTemplate, readRows, writeWorkbook } from './excel.js';
import { buildClassDocument, buildDownload, classGroups, gradesRoster, letterLabel, wordingSheet, zipName } from './letters.js';

const ASSETS = globalThis.__ADEK_ASSETS__;
const RULES = ASSETS.rules;
const libs = { XLSX: globalThis.XLSX, PizZip: globalThis.PizZip, Docxtemplater: globalThis.docxtemplater };

const SCHOOL_FIELDS = [
  ['school_name', 'school name'],
  ['principal_name', 'principal name'],
  ['contact_name_title', 'contact name and title'],
  ['contact_details', 'contact details'],
  ['letter_date', 'letter date'],
  ['assessment_window', 'assessment window'],
];
const REMEMBERED = ['school_name', 'principal_name', 'contact_name_title', 'contact_details'];
const STORE_KEY = 'adek-parent-letters.school';
const PLAN_KEY = 'adek-parent-letters.home-plan';
const TABLE_LIMIT = 200;
const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

// Host mode (#host): another page of the same site, such as a school dashboard, hands the MAP results and the
// internal grades in through window.ParentLettersHost, so there is nothing to upload. See README.md.
const HOST = typeof location !== 'undefined' && location.hash === '#host';

// Support links. Plain links opened in a new tab: no third-party widget or script is loaded, so the page still
// makes no network request of its own. An empty entry hides its button and stops the prompt.
const SUPPORT_LINKS = { coffee: 'https://www.buymeacoffee.com/Rainetech' };
// The prompt comes a moment after the letters have downloaded, when the tool has just done its job.
const SUPPORT_PROMPT_DELAY_MS = 2500;
const SUPPORT_KEY = 'adek-parent-letters.support-prompt-off';
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const state = {
  mapFiles: [], // [{ name, text }]
  nwea: null,
  grades: null, // { name, rows }
  wording: null, // { name, rows }
  result: null,
  plans: { plans: 0, unreviewed_sets: 0 },
  auto: { school_name: '', assessment_window: '' },
  showAll: false,
  busy: false,
  supportSnoozed: false,
  edits: new Map(), // wording typed into the page, by student ID. Held in memory only, never stored.
  editing: '', // the student whose wording editor is open
  unsavedEdits: false,
  supportReturnFocus: null,
  host: null, // host mode: { nwea, hasAreas, note } handed in by the host page
  hostMessage: '', // host mode: what to say while there is no data
  classBusy: false,
};

const $ = (id) => document.getElementById(id);
const number = (n) => Number(n).toLocaleString('en-GB');
const plural = (n, one, many) => `${number(n)} ${n === 1 ? one : many}`;

function el(tag, options = {}, children = []) {
  const node = document.createElement(tag);
  if (options.className) node.className = options.className;
  if (options.text !== undefined) node.textContent = options.text;
  if (options.attrs) for (const [k, v] of Object.entries(options.attrs)) node.setAttribute(k, v);
  for (const child of children) node.append(child);
  return node;
}

function setStatus(id, text, tone) {
  const node = $(id);
  node.textContent = text;
  node.classList.toggle('is-bad', tone === 'bad');
  node.classList.toggle('is-good', tone === 'good');
}

function bytesFromBase64(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

function saveFile(data, name, type) {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const url = URL.createObjectURL(blob);
  const link = el('a', { attrs: { href: url, download: name } });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

// ---------- School details ----------

function todayISO() {
  const d = new Date();
  const two = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

// In host mode the details are remembered per school, because one person may make letters for more than one.
let storeKey = STORE_KEY;

function loadRemembered() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(storeKey) || '{}') || {}; } catch { saved = {}; }
  for (const key of REMEMBERED) {
    $(`f_${key}`).value = typeof saved[key] === 'string' ? saved[key].slice(0, 200) : '';
  }
  $('f_letter_date').value = todayISO();
  try { if (localStorage.getItem(PLAN_KEY) === 'off') $('planToggle').checked = false; } catch { /* storage is off: keep the default */ }
}

function remember() {
  const out = {};
  for (const key of REMEMBERED) out[key] = $(`f_${key}`).value.trim();
  try { localStorage.setItem(storeKey, JSON.stringify(out)); } catch { /* storage is off: the form still works */ }
}

function schoolFromForm() {
  return Object.fromEntries(SCHOOL_FIELDS.map(([key]) => [key, $(`f_${key}`).value.trim()]));
}

// Fill a field from the MAP files unless the user has typed something of their own.
function prefill(key, value) {
  const input = $(`f_${key}`);
  if (value && (input.value.trim() === '' || input.value === state.auto[key])) {
    input.value = value;
    state.auto[key] = value;
  }
}

// ---------- Reading files ----------

async function addMapFiles(fileList) {
  const files = [...fileList];
  if (!files.length) return;
  const skipped = [];
  for (const file of files) {
    if (!/\.(csv|txt)$/i.test(file.name)) { skipped.push(file.name); continue; }
    const text = await file.text();
    state.mapFiles = state.mapFiles.filter((f) => f.name !== file.name);
    state.mapFiles.push({ name: file.name, text });
  }
  recompute();
  if (skipped.length) setStatus('mapStatus', `${skipped.join(', ')}: not a CSV file, so it was not used. Export the report from NWEA as CSV.`, 'bad');
}

function readSheetFile(bytes) {
  try { return { rows: readRows(libs.XLSX, bytes) }; } catch (error) { return { error }; }
}

async function setGradesFile(file) {
  if (!file) return;
  const { rows, error } = readSheetFile(new Uint8Array(await file.arrayBuffer()));
  if (error) {
    state.grades = null;
    recompute();
    setStatus('gradesStatus', `${file.name} could not be read. Save it as .xlsx or .csv and try again.`, 'bad');
    return;
  }
  state.grades = { name: file.name, rows };
  recompute();
}

async function setWordingFile(file) {
  if (!file) return;
  const { rows, error } = readSheetFile(new Uint8Array(await file.arrayBuffer()));
  if (error) {
    setStatus('wordingStatus', `${file.name} could not be read. Save it as .xlsx and try again.`, 'bad');
    return;
  }
  state.wording = { name: file.name, rows };
  recompute();
}

function loadSample() {
  state.mapFiles = ASSETS.sample.csv.map((f) => ({ name: f.name, text: f.text }));
  state.grades = { name: 'Internal_Grades.xlsx (sample)', rows: readRows(libs.XLSX, bytesFromBase64(ASSETS.sample.grades)) };
  state.wording = null;
  recompute();
}

// ---------- The pipeline ----------

function recompute() {
  state.nwea = HOST ? (state.host ? state.host.nwea : null) : state.mapFiles.length ? readNweaFiles(state.mapFiles) : null;
  if (state.nwea && !HOST) {
    prefill('school_name', state.nwea.school_name);
    prefill('assessment_window', state.nwea.window_label);
  }
  const ready = state.nwea && state.nwea.students.length && state.grades && state.grades.rows.length;
  state.result = ready ? prepare(schoolFromForm(), state.nwea, state.grades.rows, wordingRows(), RULES) : null;
  state.plans = state.result ? attachHomePlans(state.result, state.nwea, RULES, ASSETS.homePlan, $('planToggle').checked) : { plans: 0, unreviewed_sets: 0 };
  render();
}

// The wording to use: the teacher wording file, if one was added, with any wording edited on this page on top.
const WORDING_FIELDS = ['strengths', 'skills_to_develop', 'learning_goals'];
function wordingRows() {
  const merged = readWording(state.wording ? state.wording.rows : []);
  for (const [key, edit] of state.edits) merged.set(key, { ...(merged.get(key) || {}), ...edit });
  return [...merged.values()].map((r) => ({ student_id: r.student_id, strengths: r.strengths || '', skills_to_develop: r.skills_to_develop || '', learning_goals: r.learning_goals || '' }));
}

let timer = 0;
function recomputeSoon() {
  clearTimeout(timer);
  timer = setTimeout(recompute, 200);
}

// ---------- Drawing ----------

const KIND_LABEL = { asg: 'ASG', class_profile: 'Class Profile', not_recognised: 'Not recognised' };

function renderMap() {
  const body = $('mapFilesTable').tBodies[0];
  body.replaceChildren();
  const nwea = state.nwea;
  $('mapStats').hidden = !nwea;
  $('mapFilesWrap').hidden = !nwea;
  $('clearMapBtn').hidden = !nwea;
  if (!nwea) {
    setStatus('mapStatus', 'Waiting for MAP files.');
    return;
  }
  for (const f of nwea.files) {
    const remove = el('button', { className: 'btn small ghost', text: 'Remove', attrs: { type: 'button', 'aria-label': `Remove ${f.name}` } });
    remove.addEventListener('click', () => {
      state.mapFiles = state.mapFiles.filter((x) => x.name !== f.name);
      recompute();
    });
    body.append(el('tr', {}, [
      el('td', { text: f.name }),
      el('td', {}, [el('span', { className: f.kind === 'not_recognised' ? 'pill bad' : 'pill', text: KIND_LABEL[f.kind] || f.kind })]),
      el('td', { className: 'num', text: number(f.rows_used) }),
      el('td', {}, [remove]),
    ]));
  }
  $('statWindow').textContent = nwea.window_label || 'Not found';
  $('statStudents').textContent = number(nwea.students.length);
  $('statFiles').textContent = number(nwea.files.length);
  const bad = nwea.files.filter((f) => f.kind === 'not_recognised').length;
  if (!nwea.students.length) {
    setStatus('mapStatus', 'No MAP Growth results were found in these files. Add an ASG or Class Profile CSV export.', 'bad');
  } else if (bad) {
    setStatus('mapStatus', `${plural(bad, 'file was', 'files were')} not recognised and not used. ${plural(nwea.students.length, 'student', 'students')} read from the rest.`, 'bad');
  } else {
    const where = nwea.window_label ? ` in ${nwea.window_label}` : '';
    setStatus('mapStatus', `${plural(nwea.files.length, 'file', 'files')} read. ${plural(nwea.students.length, 'student', 'students')} with MAP Growth results${where}.`, 'good');
  }
}

function renderGrades() {
  if (!state.grades) {
    setStatus('gradesStatus', 'Waiting for the internal grades file.');
  } else if (!state.grades.rows.length) {
    setStatus('gradesStatus', `${state.grades.name} has no student rows on its first sheet.`, 'bad');
  } else if (state.result && state.result.missing_columns.length) {
    setStatus('gradesStatus', `${state.grades.name} is missing ${plural(state.result.missing_columns.length, 'column', 'columns')}. See step 3.`, 'bad');
  } else {
    setStatus('gradesStatus', `${state.grades.name} read. ${plural(state.grades.rows.length, 'row', 'rows')}.`, 'good');
  }
  $('filledTemplateBtn').hidden = !(state.nwea && state.nwea.students.length);
  $('clearWordingBtn').hidden = !state.wording;
  if (!state.wording) setStatus('wordingStatus', 'No teacher wording file added.');
  else setStatus('wordingStatus', `${state.wording.name} read. ${plural(state.wording.rows.length, 'row', 'rows')}. Teacher wording replaces the drafts.`, 'good');
}

function studentLine(s) {
  const parts = [`${s.student_name || 'No name'} (${s.student_id || 'no ID'})`];
  if (s.grade !== null && s.grade !== undefined && s.grade !== '') parts.push(`Grade ${s.grade}`);
  if (s.class) parts.push(s.class);
  return parts.join(', ');
}

function fillList(listId, titleId, title, students) {
  const list = $(listId);
  list.replaceChildren();
  $(titleId).textContent = `${title}: ${number(students.length)}`;
  list.classList.toggle('is-empty', !students.length);
  if (!students.length) list.append(el('li', { text: 'None.' }));
  for (const s of students) list.append(el('li', { text: studentLine(s) }));
}

const WORDING_LABEL = { teacher: 'Teacher file', drafted: 'Drafted', 'part drafted': 'Part drafted', missing: 'To complete' };
const FIELD_LABEL = { strengths: 'Strengths', skills_to_develop: 'Skills to develop', learning_goals: 'Learning goals' };
const FIELD_HINT = {
  strengths: 'What the child does well. Printed under the heading about strengths.',
  skills_to_develop: 'The skills to work on first. Printed under the heading about skills to develop.',
  learning_goals: 'What comes next for the child. Printed under the heading about continuing to progress.',
};
const isPlaceholder = (v) => /^\[Teacher to complete/.test(String(v || ''));
const wordingLabel = (s) => (state.edits.has(normaliseId(s.student_id)) ? 'Edited here' : WORDING_LABEL[s.wording_source] || '');

function wordingKind(s) {
  if (s.status !== 'letter') return '';
  if (state.edits.has(normaliseId(s.student_id))) return 'edited';
  if (s.wording_source === 'missing' || s.wording_source === 'part drafted') return 'complete';
  return s.wording_source === 'teacher' ? 'file' : 'drafted';
}

// The editor opens under the student's row, with a box for each piece of wording their letter uses.
function wordingEditor(s) {
  const key = normaliseId(s.student_id);
  const needed = RULES.templates[s.template].teacher_fields;
  const boxes = needed.map((f) => {
    const id = `edit_${f}`;
    const area = el('textarea', { attrs: { id, rows: '3', maxlength: '1500', 'data-field': f } });
    area.value = isPlaceholder(s.data[f]) ? '' : s.data[f];
    return el('div', { className: 'edit-field' }, [
      el('label', { text: FIELD_LABEL[f], attrs: { for: id } }),
      el('span', { className: 'edit-hint', text: FIELD_HINT[f] }),
      area,
    ]);
  });
  const save = el('button', { className: 'btn primary small', text: 'Save wording', attrs: { type: 'button', 'data-action': 'save' } });
  const cancel = el('button', { className: 'btn small ghost', text: 'Cancel', attrs: { type: 'button' } });
  const actions = [save, cancel];
  if (state.edits.has(key)) actions.push(el('button', { className: 'btn small ghost', text: 'Undo my edits', attrs: { type: 'button', 'data-action': 'undo' } }));
  save.addEventListener('click', () => {
    const edit = { ...(state.edits.get(key) || {}), student_id: s.student_id };
    for (const area of boxes.map((b) => b.querySelector('textarea'))) edit[area.dataset.field] = area.value.trim();
    state.edits.set(key, edit);
    state.unsavedEdits = true;
    state.editing = '';
    recompute();
    setStatus('wordingStatus', `Wording saved for ${s.student_name}. It is in the letters now.`, 'good');
  });
  cancel.addEventListener('click', () => { state.editing = ''; renderStudents(); });
  if (actions[2]) actions[2].addEventListener('click', () => { state.edits.delete(key); state.editing = ''; recompute(); });
  const note = el('p', { className: 'edit-note', text: `${letterLabel(s)} for ${s.student_name}. Leave a box empty to use the draft, or the placeholder for the teacher to complete in Word. Edits stay on this page only: they are not saved anywhere, so download the letters before you close it.` });
  return el('tr', { className: 'edit-row' }, [el('td', { attrs: { colspan: '8' } }, [note, ...boxes, el('div', { className: 'btn-row' }, actions)])]);
}

function letterPill(s) {
  if (s.status === 'letter') return el('span', { className: `pill ${s.template.toLowerCase()}`, text: letterLabel(s) });
  if (s.status === 'no_map') return el('span', { className: 'pill', text: 'Template 1B only' });
  if (s.status === 'held') return el('span', { className: 'pill held', text: 'Held for review' });
  return el('span', { className: 'pill', text: 'Skipped' });
}

function notesFor(s) {
  if (s.status !== 'letter') return s.hold_reason;
  if (s.missing_teacher_fields.length) return `Teacher to complete: ${s.missing_teacher_fields.map((f) => f.replace(/_/g, ' ')).join(', ')}`;
  return '';
}

function renderStudents() {
  const result = state.result;
  const letter = $('filterLetter').value;
  const grade = $('filterGrade').value;
  const wording = $('filterWording').value;
  const cls = $('filterClass').value;
  const rows = result.students.filter((s) => {
    const kind = s.status === 'letter' ? s.template : s.status;
    return (!letter || kind === letter) && (!grade || String(s.grade) === grade) && (!wording || wordingKind(s) === wording)
      && (!cls || (s.class || '') === cls);
  });
  const body = $('studentsTable').tBodies[0];
  body.replaceChildren();
  const shown = state.showAll ? rows : rows.slice(0, TABLE_LIMIT);
  const fragment = document.createDocumentFragment();
  for (const s of shown) {
    fragment.append(el('tr', {}, [
      el('td', { className: 'name', text: s.student_name || `(${s.student_id})` }),
      el('td', { text: s.grade === null ? '' : String(s.grade) }),
      el('td', { text: s.class }),
      el('td', {}, [letterPill(s)]),
      el('td', { text: s.data ? s.data.focus_subject : '' }),
      el('td', { text: s.meeting_due_by }),
      el('td', {}, s.status === 'letter' ? [el('span', { className: 'wording-label', text: wordingLabel(s) }), editButton(s)] : []),
      el('td', { className: 'wrap', text: notesFor(s) }),
    ]));
    if (s.status === 'letter' && state.editing === normaliseId(s.student_id)) fragment.append(wordingEditor(s));
  }
  if (!rows.length) fragment.append(el('tr', {}, [el('td', { className: 'empty', text: 'No students match these filters.', attrs: { colspan: '8' } })]));
  body.append(fragment);
  $('filterCount').textContent = rows.length === result.students.length
    ? plural(rows.length, 'student', 'students')
    : `${number(rows.length)} of ${plural(result.students.length, 'student', 'students')}`;
  const more = $('showAllBtn');
  more.hidden = rows.length <= shown.length;
  more.textContent = `Show all ${number(rows.length)} students`;
}

function editButton(s) {
  const key = normaliseId(s.student_id);
  const open = state.editing === key;
  const b = el('button', { className: 'btn small ghost edit-btn', text: open ? 'Close' : 'Edit', attrs: { type: 'button', 'aria-expanded': String(open), 'aria-label': `${open ? 'Close' : 'Edit'} wording for ${s.student_name}` } });
  b.addEventListener('click', () => {
    state.editing = open ? '' : key;
    renderStudents();
    if (!open) { const first = document.querySelector('.edit-row textarea'); if (first) first.focus(); }
  });
  return b;
}

function renderClassFilter() {
  const select = $('filterClass');
  const current = select.value;
  const grade = $('filterGrade').value;
  const classes = [...new Set(state.result.students.filter((s) => !grade || String(s.grade) === grade).map((s) => s.class || ''))]
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  select.replaceChildren(el('option', { text: 'All', attrs: { value: '' } }));
  for (const c of classes) select.append(el('option', { text: c || 'No class', attrs: { value: c } }));
  select.value = classes.includes(current) ? current : '';
}

function renderGradeFilter() {
  const select = $('filterGrade');
  const current = select.value;
  const grades = [...new Set(state.result.students.map((s) => s.grade).filter((g) => g !== null))].sort((a, b) => a - b);
  select.replaceChildren(el('option', { text: 'All', attrs: { value: '' } }));
  for (const g of grades) select.append(el('option', { text: `Grade ${g}`, attrs: { value: String(g) } }));
  select.value = grades.map(String).includes(current) ? current : '';
}

function renderCheck() {
  const result = state.result;
  const missingColumns = result ? result.missing_columns : [];
  const ok = Boolean(result) && !missingColumns.length;
  $('checkWaiting').hidden = Boolean(result);
  $('columnsNotice').hidden = !missingColumns.length;
  $('checkBody').hidden = !ok;
  if (missingColumns.length) {
    $('columnsNotice').textContent = `The internal grades file has no column for ${missingColumns.join(', ')}. `
      + 'Add the missing column, using the heading shown here or the blank template, then upload the file again. No letters can be made until then.';
  }
  if (!result) {
    $('checkWaiting').textContent = HOST ? (state.hostMessage || 'Waiting for the results.')
      : !state.nwea ? 'Add the MAP files and the internal grades file to see the check.'
      : !state.grades ? 'Add the internal grades file in step 2 to see the check.'
      : 'Add files with student rows to see the check.';
  }
  if (!ok) return;

  const c = result.counts;
  const tiles = [
    ['T2', 'Template 2', c.T2, 'is-letter'], ['T3', 'Template 3', c.T3, 'is-letter'], ['T4', 'Template 4', c.T4, 'is-letter'],
    ['no_map', 'Template 1B only', c.no_map, ''], ['held', 'Held for review', c.held, c.held ? 'is-attention' : ''],
    ['skipped', 'Skipped', c.skipped, ''], ['wording_drafted', 'Wording drafted', c.wording_drafted, ''],
    ['wording_missing', 'Wording missing', c.missing_teacher_wording, c.missing_teacher_wording ? 'is-attention' : ''],
  ];
  $('countGrid').replaceChildren(...tiles.map(([key, label, value, tone]) => el('div', { className: `count ${tone}`.trim(), attrs: { 'data-count': key } }, [
    el('span', { className: 'label', text: label }), el('span', { className: 'value', text: number(value) }),
  ])));

  // The form shows its own messages for blank school details, so those warnings are not repeated here.
  const warnings = result.warnings.filter((w) => !/^School sheet: /.test(w) && !/^letter_date could not be read/.test(w));
  $('warningsBox').hidden = !warnings.length;
  $('warningsSummary').textContent = `${plural(warnings.length, 'warning', 'warnings')} to read`;
  $('warningsList').replaceChildren(...warnings.map((w) => el('li', { text: w })));

  fillList('noGradesList', 'noGradesTitle', HOST ? 'Tested, but no internal grades' : 'Tested, but not in the grades file', result.unmatched.no_grades);
  fillList('noMapList', 'noMapTitle', HOST ? 'Internal grades, with no MAP result' : 'In the grades file, with no MAP result', result.unmatched.no_map);

  const held = result.students.filter((s) => s.status === 'held');
  $('heldCard').hidden = !held.length;
  $('heldTitle').textContent = `Held for review: ${number(held.length)}`;
  $('heldTable').tBodies[0].replaceChildren(...held.map((s) => el('tr', {}, [
    el('td', { className: 'name', text: s.student_name }), el('td', { text: s.student_id }),
    el('td', { text: s.grade === null ? '' : String(s.grade) }), el('td', { text: s.class }),
    el('td', { className: 'wrap', text: s.hold_reason.replace(/^Held for the school to review\.\s*/, '') }),
  ])));

  const letters = c.T2 + c.T3 + c.T4;
  const hasProfiles = HOST ? Boolean(state.host && state.host.hasAreas) : state.nwea.files.some((f) => f.kind === 'class_profile');
  $('wordingBtn').disabled = !letters;
  const edited = state.edits.size ? ` Wording edited on this page for ${plural(state.edits.size, 'student', 'students')}.` : '';
  $('wordingEdited').textContent = edited.trim();
  $('wordingHelp').textContent = state.wording
    ? `Teacher wording from ${state.wording.name} is in use. Any cell left blank falls back to the draft, or to a placeholder for the teacher to complete in Word.`
    : hasProfiles
      ? `Strengths, skills to develop and learning goals were drafted from each student's strongest and weakest instructional area ${HOST ? 'in their MAP results' : 'in the Class Profile files'}. Edit any student\'s wording with the Edit button in the table below. Or download the drafts for teachers to edit in Excel, then add the file ${HOST ? 'below' : 'in step 2'}.`
      : HOST ? 'The MAP results have no instructional areas, so there are no drafts. Type each student\'s wording with the Edit button in the table below, or leave the placeholder for the teacher to complete in Word.'
      : 'No Class Profile files were loaded, so there are no drafts. Type each student\'s wording with the Edit button in the table below, or leave the placeholder for the teacher to complete in Word. You can also download this file for teachers to fill in, then add it in step 2.';

  renderGradeFilter();
  renderClassFilter();
  renderStudents();
}

function missingSchoolFields() {
  const school = schoolFromForm();
  return SCHOOL_FIELDS.filter(([key]) => !school[key]);
}

function renderDownload() {
  const result = state.result;
  const ok = Boolean(result) && !result.missing_columns.length;
  const missing = missingSchoolFields();
  for (const [key] of SCHOOL_FIELDS) $(`f_${key}`).classList.toggle('is-missing', ok && missing.some(([k]) => k === key));
  $('formNotice').hidden = !(ok && missing.length);
  if (missing.length) $('formNotice').textContent = `Fill in the ${missing.map(([, label]) => label).join(', ')}. These are printed on the letters.`;
  const ready = ok && !missing.length;
  $('downloadBtn').disabled = !ready || state.busy;
  $('downloadName').textContent = ready ? zipName(result.school) : '';
  if (state.busy) return;
  if (!ok) setStatus('downloadStatus', HOST ? 'Waiting for the results.' : 'Finish steps 1 to 3 first.');
  else if (missing.length) setStatus('downloadStatus', `Fill in the school details in step ${HOST ? '1' : '3'} first.`);
  else {
    const c = result.counts;
    const plans = state.plans.plans ? `, ${plural(state.plans.plans, 'home learning plan', 'home learning plans')}` : '';
    setStatus('downloadStatus', `Ready: ${plural(c.T2 + c.T3 + c.T4, 'student letter', 'student letters')}${plans}, the class print packs, 4 documents for all families and the letter log.`);
  }
}

function renderPlanNote() {
  const on = $('planToggle').checked;
  const note = $('planNote');
  note.hidden = !(on && state.plans.plans);
  if (note.hidden) return;
  note.textContent = `${plural(state.plans.plans, 'letter', 'letters')} will have a home learning plan page. `
    + (state.plans.unreviewed_sets
      ? 'The activities and questions come from the teacher MAP dashboard and are still marked as drafts awaiting review. Read the plan pages before you send them.'
      : 'The activities come from the Family Plan in the teacher MAP dashboard.');
}

function renderSteps() {
  const mapDone = Boolean(state.nwea && state.nwea.students.length);
  const gradesDone = Boolean(state.result) && !state.result.missing_columns.length;
  const checkDone = gradesDone && !missingSchoolFields().length;
  $('step1').classList.toggle('is-done', mapDone);
  $('step2').classList.toggle('is-done', gradesDone);
  $('step3').classList.toggle('is-done', checkDone);
  $('step4').classList.toggle('is-waiting', !checkDone);
}

// ---------- Print by class ----------

function renderClasses() {
  const result = state.result;
  const ok = Boolean(result) && !result.missing_columns.length;
  $('classCard').hidden = !ok;
  if (!ok) return;
  const groups = classGroups(result);
  const ready = !missingSchoolFields().length && !state.busy && !state.classBusy;
  const body = $('classTable').tBodies[0];
  body.replaceChildren(...groups.map((g) => {
    const button = el('button', { className: 'btn small', text: 'Download (Word)', attrs: { type: 'button', 'aria-label': `Download the letters for ${g.label} (Word)` } });
    button.disabled = !ready || !g.counts.letters;
    button.addEventListener('click', () => downloadClass(g.key));
    const n = (v) => el('td', { className: 'num', text: v ? number(v) : '' });
    return el('tr', {}, [el('td', { className: 'name', text: g.label }), n(g.counts.letters), n(g.counts.T2), n(g.counts.T3), n(g.counts.T4),
      n(g.counts.held), n(g.counts.no_map), el('td', {}, g.counts.letters ? [button] : [el('span', { className: 'wording-label', text: 'No letters' })])]);
  }));
  if (!groups.length) body.append(el('tr', {}, [el('td', { className: 'empty', text: 'No classes with students in Grades 3 to 9.', attrs: { colspan: '8' } })]));
  if (!state.classBusy && missingSchoolFields().length) setStatus('classStatus', `Fill in the school details in step ${HOST ? '1' : '3'} first.`);
  else if (!state.classBusy) setStatus('classStatus', '');
}

async function downloadClass(key) {
  if (state.classBusy || !state.result) return;
  const group = classGroups(state.result).find((g) => g.key === key);
  if (!group) return;
  state.classBusy = true;
  renderClasses();
  setStatus('classStatus', `Building the letters for ${group.label}.`);
  await pause();
  try {
    const templates = Object.fromEntries(Object.entries(ASSETS.templates).map(([name, b64]) => [name, bytesFromBase64(b64)]));
    const built = buildClassDocument({ group, result: state.result, rules: RULES, templates, libs });
    saveFile(built.file, built.name, DOCX_TYPE);
    state.unsavedEdits = false;
    setStatus('classStatus', `Done. ${built.name} holds ${plural(group.counts.letters, 'letter', 'letters')}.`, 'good');
  } catch (error) {
    setStatus('classStatus', `The letters for ${group.label} could not be built: ${error && error.message ? error.message : 'unknown error'}.`, 'bad');
  } finally {
    state.classBusy = false;
    renderClasses();
  }
}

function render() {
  renderMap();
  renderGrades();
  renderCheck();
  renderDownload();
  renderClasses();
  renderPlanNote();
  renderSteps();
}

// ---------- Download ----------

// Hands control back to the browser so the page can redraw and stay responsive during a long build.
// A plain timer while the tab is in view, so every other timer and event gets its turn. In a hidden tab the
// browser holds timers back to once a second, so a message is used instead and the build keeps its pace.
const channel = new MessageChannel();
const pause = () => new Promise((resolve) => {
  if (document.hidden) { channel.port1.onmessage = () => resolve(); channel.port2.postMessage(0); } else setTimeout(resolve, 0);
});

async function download() {
  if (state.busy || !state.result) return;
  const result = state.result;
  const bar = $('buildProgress');
  state.busy = true;
  $('downloadBtn').disabled = true;
  bar.hidden = false;
  bar.value = 0;
  renderClasses();
  setStatus('downloadStatus', 'Building the letters. Keep this tab open.');
  await pause();
  try {
    const templates = Object.fromEntries(Object.entries(ASSETS.templates).map(([name, b64]) => [name, bytesFromBase64(b64)]));
    const built = await buildDownload({
      result, rules: RULES, templates, libs, output: 'blob', pause,
      onProgress(done, total) {
        bar.max = total;
        bar.value = done;
        setStatus('downloadStatus', `Building the letters: ${number(done)} of ${number(total)} files.`);
      },
    });
    saveFile(built.file, built.name);
    state.unsavedEdits = false;
    const n = built.counts;
    setStatus('downloadStatus', `Done. ${built.name} holds ${plural(n.single, 'individual letter', 'individual letters')}, `
      + `${plural(n.pack, 'class print pack', 'class print packs')}, ${number(n.school)} documents for all families and the letter log.`, 'good');
    queueSupportPrompt();
  } catch (error) {
    setStatus('downloadStatus', `The letters could not be built: ${error && error.message ? error.message : 'unknown error'}. Nothing was downloaded.`, 'bad');
  } finally {
    state.busy = false;
    bar.hidden = true;
    renderClasses();
    $('downloadBtn').disabled = !state.result || Boolean(state.result.missing_columns.length) || Boolean(missingSchoolFields().length);
  }
}

// ---------- Support ----------

const hasCoffee = () => !HOST && typeof SUPPORT_LINKS.coffee === 'string' && /^https:\/\//.test(SUPPORT_LINKS.coffee.trim());

function supportPromptOff() {
  try { return localStorage.getItem(SUPPORT_KEY) === 'yes'; } catch { return false; }
}

function setupSupport() {
  const coffee = hasCoffee();
  $('supportDock').hidden = !coffee;
  if (!coffee) return;
  $('supportDockCoffee').href = SUPPORT_LINKS.coffee.trim();
  $('supportPromptCoffee').href = SUPPORT_LINKS.coffee.trim();
  $('supportClose').addEventListener('click', () => closeSupportPrompt(false));
  $('supportPromptLater').addEventListener('click', () => closeSupportPrompt(false));
  $('supportPromptNever').addEventListener('click', () => closeSupportPrompt(true));
  // Someone who clicked through has done their bit: stop asking. The link itself opens the page.
  $('supportPromptCoffee').addEventListener('click', () => closeSupportPrompt(true));
  $('supportBackdrop').addEventListener('click', (event) => { if (event.target === $('supportBackdrop')) closeSupportPrompt(false); });
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && !$('supportBackdrop').hidden) closeSupportPrompt(false); });
}

function queueSupportPrompt() {
  if (!hasCoffee() || state.supportSnoozed || supportPromptOff()) return;
  setTimeout(() => {
    if (state.busy || state.supportSnoozed || supportPromptOff() || !$('supportBackdrop').hidden) return;
    state.supportReturnFocus = document.activeElement;
    $('supportBackdrop').hidden = false;
    requestAnimationFrame(() => $('supportBackdrop').classList.add('is-open'));
    $('supportClose').focus();
  }, SUPPORT_PROMPT_DELAY_MS);
}

function closeSupportPrompt(permanently) {
  if ($('supportBackdrop').hidden) return;
  if (permanently) { try { localStorage.setItem(SUPPORT_KEY, 'yes'); } catch { /* storage is off */ } }
  state.supportSnoozed = true; // either way, not again on this visit
  $('supportBackdrop').classList.remove('is-open');
  $('supportBackdrop').hidden = true;
  const back = state.supportReturnFocus;
  state.supportReturnFocus = null;
  if (back && typeof back.focus === 'function' && document.contains(back)) back.focus();
}

// ---------- Wiring ----------

function wireDrop(zoneId, inputId, onFiles) {
  const zone = $(zoneId);
  const input = $(inputId);
  for (const type of ['dragenter', 'dragover']) {
    zone.addEventListener(type, (event) => { event.preventDefault(); zone.classList.add('is-dragover'); });
  }
  for (const type of ['dragleave', 'dragend', 'drop']) zone.addEventListener(type, () => zone.classList.remove('is-dragover'));
  zone.addEventListener('drop', (event) => {
    event.preventDefault();
    if (event.dataTransfer && event.dataTransfer.files.length) onFiles(event.dataTransfer.files);
  });
  input.addEventListener('change', () => {
    const files = [...input.files];
    input.value = ''; // so the same file can be chosen again after it is fixed
    if (files.length) onFiles(files);
  });
}

// ---------- Host mode ----------

function setupHost() {
  document.body.classList.add('is-host');
  $('step1').hidden = true;
  $('step2').hidden = true;
  // The teacher wording file is the one upload host mode keeps: it moves into the check, beside the wording.
  $('wordingCard').append($('wordingBlock'));
  $('wordingBlockHelp').textContent = 'If teachers have edited the Teacher_Wording.xlsx file, add it here. Their wording replaces the drafts.';
  for (const [id, n] of [['step3', 1], ['step4', 2]]) {
    $(id).querySelector('.step-number').textContent = String(n);
    $(id).querySelector('.eyebrow').textContent = `Step ${n}`;
  }
  $('lede').textContent = 'Every parent letter for the school, from the MAP results and internal grades already held here. Check the letters, then print them by class or download them all.';
  $('headPrivacy').hidden = true;
  $('noGradesHelp').textContent = 'These students have MAP results and no internal grades for English, mathematics or science in the term. They are held until their grades are in PowerSchool.';
  $('heldHelp').textContent = 'No letter is made for these students. Correct the grades in PowerSchool or the MAP record, and the letters follow when the results next refresh.';
  $('step3Help').textContent = 'These details are printed on every letter, and remembered on this device for this school. The results stay in this browser: nothing about students is saved or sent anywhere.';

  // The host page's own address does the work of finding the data; this page only receives it.
  //   ParentLettersHost.load({ nwea, grades, school, schoolKey, hasAreas, note })
  //     nwea     { students: [...], school_name, window_label, files: [], warnings: [] }, as readNweaFiles returns
  //     grades   rows with student_id, student_name, grade, class, english_mark, mathematics_mark, science_mark
  //     school   optional { school_name, assessment_window, principal_name, contact_name_title, contact_details }
  //     schoolKey optional short code for the school: the details typed in are remembered per school
  //     hasAreas whether the MAP results carry instructional areas (so the wording can be drafted)
  //     note     a line saying where the data came from
  //   ParentLettersHost.waiting(message), ParentLettersHost.empty(message)
  window.ParentLettersHost = {
    load(payload) {
      const nwea = payload && payload.nwea;
      if (!nwea || !Array.isArray(nwea.students) || !Array.isArray(payload.grades)) return { ok: false, students: 0 };
      state.host = {
        nwea: { school_name: '', window_label: '', files: [], warnings: [], ...nwea },
        hasAreas: Boolean(payload.hasAreas),
      };
      state.grades = { name: 'Internal grades', rows: payload.grades };
      state.wording = null;
      state.edits.clear();
      state.editing = '';
      state.unsavedEdits = false;
      state.hostMessage = '';
      const school = payload.school || {};
      const key = clean(payload.schoolKey).replace(/[^A-Za-z0-9_-]/g, '');
      const nextKey = key ? `${STORE_KEY}:${key}` : STORE_KEY;
      if (nextKey !== storeKey) {
        storeKey = nextKey;
        const date = $('f_letter_date').value;
        loadRemembered();
        $('f_letter_date').value = date || $('f_letter_date').value;
      }
      // What the host sends wins over what was remembered: it knows which school and window these are.
      for (const field of ['school_name', 'assessment_window', 'principal_name', 'contact_name_title', 'contact_details']) {
        const value = clean(school[field]) || (field === 'school_name' ? nwea.school_name : field === 'assessment_window' ? nwea.window_label : '');
        if (value) { $(`f_${field}`).value = value; state.auto[field] = value; }
      }
      remember();
      $('lede').textContent = clean(payload.note) || $('lede').textContent;
      recompute();
      return { ok: Boolean(state.result), students: state.result ? state.result.students.length : 0 };
    },
    waiting(message) { state.host = null; state.grades = null; state.hostMessage = clean(message) || 'Opening the results.'; recompute(); },
    empty(message) { state.host = null; state.grades = null; state.hostMessage = clean(message) || 'There are no results to make letters from.'; recompute(); },
  };
  function clean(v) { return typeof v === 'string' ? v.slice(0, 300) : ''; }
}

function start() {
  if (HOST) setupHost();
  loadRemembered();
  setupSupport();
  // A file dropped outside a drop area must not make the browser leave the page.
  for (const type of ['dragover', 'drop']) window.addEventListener(type, (event) => event.preventDefault());

  wireDrop('mapDrop', 'mapInput', addMapFiles);
  wireDrop('gradesDrop', 'gradesInput', (files) => setGradesFile(files[0]));
  wireDrop('wordingDrop', 'wordingInput', (files) => setWordingFile(files[0]));

  $('sampleBtn').addEventListener('click', loadSample);
  $('clearMapBtn').addEventListener('click', () => { state.mapFiles = []; recompute(); });
  $('clearWordingBtn').addEventListener('click', () => { state.wording = null; recompute(); });
  $('templateBtn').addEventListener('click', () => saveFile(bytesFromBase64(ASSETS.gradesTemplate), 'Internal_Grades_Template.xlsx', XLSX_TYPE));
  $('filledTemplateBtn').addEventListener('click', () => {
    if (!state.nwea) return;
    saveFile(fillGradesTemplate(libs.XLSX, bytesFromBase64(ASSETS.gradesTemplate), gradesRoster(state.nwea)), 'Internal_Grades_To_Complete.xlsx', XLSX_TYPE);
  });
  $('sampleGradesBtn').addEventListener('click', () => saveFile(bytesFromBase64(ASSETS.sample.grades), 'Sample_Internal_Grades.xlsx', XLSX_TYPE));
  $('wordingBtn').addEventListener('click', () => {
    if (state.result) { saveFile(writeWorkbook(libs.XLSX, [wordingSheet(state.result)]), 'Teacher_Wording.xlsx', XLSX_TYPE); state.unsavedEdits = false; }
  });
  $('downloadBtn').addEventListener('click', download);
  $('planToggle').addEventListener('change', () => {
    try { localStorage.setItem(PLAN_KEY, $('planToggle').checked ? 'on' : 'off'); } catch { /* storage is off */ }
    recompute();
  });

  $('schoolForm').addEventListener('submit', (event) => event.preventDefault());
  $('schoolForm').addEventListener('input', () => { remember(); recomputeSoon(); });
  $('filterLetter').addEventListener('change', () => { state.showAll = false; renderStudents(); });
  $('filterGrade').addEventListener('change', () => { state.showAll = false; renderClassFilter(); renderStudents(); });
  $('filterClass').addEventListener('change', () => { state.showAll = false; renderStudents(); });
  $('filterWording').addEventListener('change', () => { state.showAll = false; renderStudents(); });
  // Edits live only on this page, so warn before it closes with edits that have not been downloaded.
  window.addEventListener('beforeunload', (event) => {
    if (!state.unsavedEdits) return;
    event.preventDefault();
    event.returnValue = '';
  });
  $('showAllBtn').addEventListener('click', () => { state.showAll = true; renderStudents(); });

  render();
}

start();
