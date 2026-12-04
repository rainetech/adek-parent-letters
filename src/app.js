// The page. Reads the files the user picks, calls prepare(), shows the check and builds the downloads.
// All logic that is not about the page lives in nwea.js, prepare.js, routing.js, excel.js, letters.js,
// homeplan.js, booklet.js, brand.js and mapfiles.js. User content is only ever put into the page with textContent.

import { normaliseId, readNweaFile, readNweaFileInSteps, readNweaFiles } from './nwea.js';
import { csvFilesInZip, isCsv, isZip } from './mapfiles.js';
import { prepare, readGrades, readWording } from './prepare.js';
import { attachBooklets, BOOKLET_LENGTHS, bookletFileName, buildBooklets } from './booklet.js';
import { fillGradesTemplate, readRows, writeWorkbook } from './excel.js';
import {
  buildClassBooklets, buildClassDocument, buildDownload, classGroups, gradesRoster, letterLabel, letterLog, renderDocx, renderLetter,
  safeName, wordingSheet, zipName,
} from './letters.js';
import { BRAND_PRESETS, DEFAULT_BRAND, bookletTheme, brandTemplates, cleanHex, isCustomBrand, normaliseBrand } from './brand.js';

const ASSETS = globalThis.__ADEK_ASSETS__;
const RULES = ASSETS.rules;
const libs = { XLSX: globalThis.XLSX, PizZip: globalThis.PizZip, Docxtemplater: globalThis.docxtemplater, JsPDF: globalThis.jspdf.jsPDF };

const SCHOOL_FIELDS = [
  ['school_name', 'school name'],
  ['principal_name', "principal's name"],
  ['contact_name_title', 'who parents should contact'],
  ['contact_details', 'how to reach them'],
  ['letter_date', 'date on the letters'],
  ['assessment_window', 'assessment window'],
];
const REMEMBERED = ['school_name', 'principal_name', 'contact_name_title', 'contact_details'];
const STORE_KEY = 'adek-parent-letters.school';
const SCHOOLS_KEY = 'adek-parent-letters.schools';
const SCHOOLS_KEPT = 60;
const BRAND_KEY = 'adek-parent-letters.brand';
const OPTIONS_KEY = 'adek-parent-letters.booklets';
const TABLE_LIMIT = 200;
const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const PDF_TYPE = 'application/pdf';
const STEPS = ['data', 'school', 'review', 'print'];
const STEP_TITLE = { data: 'your data', school: 'your school', review: 'check the letters', print: 'print and send' };

// Support links. Plain links opened in a new tab: no third-party widget or script is loaded, so the page still
// makes no network request of its own. An empty entry hides its button and stops the prompt.
const SUPPORT_LINKS = { coffee: 'https://www.buymeacoffee.com/Rainetech' };
// The prompt comes a moment after the letters have downloaded, when the tool has just done its job.
const SUPPORT_PROMPT_DELAY_MS = 2500;
const SUPPORT_KEY = 'adek-parent-letters.support-prompt-off';

const state = {
  step: 'data',
  mapFiles: [], // the MAP files as readNweaFile leaves them: read once, their text let go
  school: '', // the school chosen, when the MAP files hold more than one
  nwea: null,
  grades: null, // { name, rows }
  gradesById: new Map(),
  wording: null, // { name, rows }
  result: null,
  booklets: { booklets: 0, unreviewed_sets: 0 },
  auto: { school_name: '', assessment_window: '' },
  showAll: false,
  busy: '', // what is being built: '', 'all', or a class key
  edits: new Map(), // wording typed into the page, by student ID. Held in memory only, never stored.
  unsavedEdits: false,
  open: '', // the student whose panel is open
  shown: [], // the students in the table as filtered, for Previous and Next
  brand: { ...DEFAULT_BRAND },
  audience: 'support',
  weeks: 4,
  duplex: true,
  branded: { key: '', templates: null },
  supportSnoozed: false,
  supportReturnFocus: null,
  drawerReturnFocus: null,
};

const $ = (id) => document.getElementById(id);
const number = (n) => Number(n).toLocaleString('en-GB');
const plural = (n, one, many) => `${number(n)} ${n === 1 ? one : many}`;

function el(tag, options = {}, children = []) {
  const node = document.createElement(tag);
  if (options.className) node.className = options.className;
  if (options.text !== undefined) node.textContent = options.text;
  if (options.attrs) for (const [k, v] of Object.entries(options.attrs)) node.setAttribute(k, v);
  if (options.on) for (const [k, v] of Object.entries(options.on)) node.addEventListener(k, v);
  for (const child of children) if (child) node.append(child);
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

const store = {
  get(key) { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } },
};

// ---------- School details ----------

function todayISO() {
  const d = new Date();
  const two = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

const saveOptions = () => store.set(OPTIONS_KEY, { audience: state.audience, duplex: state.duplex, weeks: state.weeks });

function loadRemembered() {
  const saved = store.get(STORE_KEY) || {};
  for (const key of REMEMBERED) $(`f_${key}`).value = typeof saved[key] === 'string' ? saved[key].slice(0, 200) : '';
  $('f_letter_date').value = todayISO();
  const options = store.get(OPTIONS_KEY) || {};
  if (['support', 'all', 'none'].includes(options.audience)) state.audience = options.audience;
  if (typeof options.duplex === 'boolean') state.duplex = options.duplex;
  if (BOOKLET_LENGTHS.includes(options.weeks)) state.weeks = options.weeks;
  for (const input of document.querySelectorAll('input[name="bookletAudience"]')) input.checked = input.value === state.audience;
  for (const input of document.querySelectorAll('input[name="bookletWeeks"]')) input.checked = Number(input.value) === state.weeks;
  $('duplexToggle').checked = state.duplex;
}

function remember() {
  store.set(STORE_KEY, Object.fromEntries(REMEMBERED.map((key) => [key, $(`f_${key}`).value.trim()])));
}

// A district makes one school after another from the same export, so each school's details are also kept under
// the school's name as the export gives it, and come back when that school is chosen again.
const schoolKey = (name) => String(name).trim().toLowerCase().replace(/\s+/g, ' ');

function keepSchoolDetails(name) {
  const details = Object.fromEntries(REMEMBERED.map((key) => [key, $(`f_${key}`).value.trim()]));
  if (!schoolKey(name) || !REMEMBERED.some((key) => key !== 'school_name' && details[key])) return;
  const all = store.get(SCHOOLS_KEY) || {};
  delete all[schoolKey(name)];
  all[schoolKey(name)] = details;
  const names = Object.keys(all);
  for (const old of names.slice(0, Math.max(0, names.length - SCHOOLS_KEPT))) delete all[old];
  store.set(SCHOOLS_KEY, all);
}

// The school chosen is named on the letters, with the details last typed for it. One school's principal must
// never sign another's letters, so with nothing kept for this school the details are emptied to be typed.
function useSchool(name, before) {
  keepSchoolDetails(before || $('f_school_name').value);
  if (!name) return;
  const saved = (store.get(SCHOOLS_KEY) || {})[schoolKey(name)];
  if (!saved && schoolKey($('f_school_name').value) === schoolKey(name)) return;
  for (const key of REMEMBERED) $(`f_${key}`).value = saved && typeof saved[key] === 'string' ? saved[key].slice(0, 200) : '';
  if (!$('f_school_name').value.trim()) $('f_school_name').value = name;
  state.auto.school_name = $('f_school_name').value;
  remember();
}

const schoolFromForm = () => Object.fromEntries(SCHOOL_FIELDS.map(([key]) => [key, $(`f_${key}`).value.trim()]));
const missingSchoolFields = () => { const school = schoolFromForm(); return SCHOOL_FIELDS.filter(([key]) => !school[key]); };

// Fill a field from the MAP files unless the user has typed something of their own.
function prefill(key, value) {
  const input = $(`f_${key}`);
  if (value && (input.value.trim() === '' || input.value === state.auto[key])) {
    input.value = value;
    state.auto[key] = value;
  }
}

// ---------- The school's look ----------

function loadBrand() {
  const saved = store.get(BRAND_KEY) || {};
  state.brand = {
    primary: cleanHex(saved.primary, DEFAULT_BRAND.primary),
    accent: cleanHex(saved.accent, DEFAULT_BRAND.accent),
    logo: saved.logo && typeof saved.logo.dataUrl === 'string' && /^data:image\/png;base64,/.test(saved.logo.dataUrl) && saved.logo.width > 0 && saved.logo.height > 0
      ? { dataUrl: saved.logo.dataUrl, png: bytesFromBase64(saved.logo.dataUrl.split(',')[1]), width: saved.logo.width, height: saved.logo.height }
      : null,
  };
}

function saveBrand() {
  const { primary, accent, logo } = state.brand;
  // A logo too big for the browser's storage is simply not remembered: the colours still are.
  if (!store.set(BRAND_KEY, { primary, accent, logo: logo ? { dataUrl: logo.dataUrl, width: logo.width, height: logo.height } : null })) {
    store.set(BRAND_KEY, { primary, accent, logo: null });
  }
}

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('could not be read'));
    reader.readAsDataURL(file);
  });
}

// The logo is redrawn at a sensible size as a PNG, whatever was chosen, so the letters stay small.
async function setLogoFile(file) {
  if (!file) return;
  if (!/^image\/(png|jpeg)$/.test(file.type)) { setStatus('logoStatus', `${file.name} is not a PNG or JPG image.`, 'bad'); return; }
  try {
    const image = new Image();
    image.src = await readAsDataUrl(file);
    await image.decode();
    const scale = Math.min(1, 720 / image.naturalWidth, 360 / image.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/png');
    state.brand.logo = { dataUrl, png: bytesFromBase64(dataUrl.split(',')[1]), width: canvas.width, height: canvas.height };
    saveBrand();
    setStatus('logoStatus', `${file.name} added. It is on every letter and booklet now.`, 'good');
    renderBrand();
    renderPack();
  } catch {
    setStatus('logoStatus', `${file.name} could not be read as an image. Try a PNG or JPG file.`, 'bad');
  }
}

/** The Word templates in the school's look, made once for each look. */
function templates() {
  const brand = state.brand;
  const key = `${brand.primary}|${brand.accent}|${brand.logo ? brand.logo.dataUrl.length : 0}|${brand.logo ? brand.logo.dataUrl.slice(-48) : ''}`;
  if (state.branded.key !== key) {
    const plain = Object.fromEntries(Object.entries(ASSETS.templates).map(([name, b64]) => [name, bytesFromBase64(b64)]));
    state.branded = { key, templates: brandTemplates(libs.PizZip, plain, brand) };
  }
  return state.branded.templates;
}

function renderBrand() {
  const shown = normaliseBrand(state.brand);
  $('brandPrimary').value = `#${state.brand.primary.toLowerCase()}`;
  $('brandAccent').value = `#${state.brand.accent.toLowerCase()}`;
  $('brandPrimaryCode').textContent = `#${state.brand.primary}`;
  $('brandAccentCode').textContent = `#${state.brand.accent}`;
  $('brandNote').textContent = shown.primary !== state.brand.primary
    ? 'This main colour is light, so it is printed a little darker to keep the white text on it easy to read.'
    : '';
  document.documentElement.style.setProperty('--brand', `#${shown.primary}`);
  document.documentElement.style.setProperty('--brand-accent', `#${shown.accent}`);
  for (const id of ['previewLetterLogo', 'previewBookletLogo']) {
    $(id).replaceChildren(...(state.brand.logo ? [el('img', { attrs: { src: state.brand.logo.dataUrl, alt: '' } })] : []));
  }
  $('logoPrompt').textContent = state.brand.logo ? 'Drop a different logo here' : 'Drop your logo here';
  $('clearLogoBtn').hidden = !state.brand.logo;
  for (const button of $('brandPresets').children) {
    button.setAttribute('aria-pressed', String(button.dataset.primary === state.brand.primary && button.dataset.accent === state.brand.accent));
  }
  $('previewSchool').textContent = $('f_school_name').value.trim() || 'Your school';
}

function setupBrand() {
  loadBrand();
  $('brandPresets').replaceChildren(...BRAND_PRESETS.map((preset) => el('button', {
    className: 'preset',
    attrs: { type: 'button', 'data-primary': preset.primary, 'data-accent': preset.accent, 'aria-pressed': 'false' },
    on: { click() { state.brand.primary = preset.primary; state.brand.accent = preset.accent; saveBrand(); renderBrand(); renderPack(); } },
  }, [swatch(preset.primary, preset.accent), el('span', { text: preset.name })])));
  for (const [id, key] of [['brandPrimary', 'primary'], ['brandAccent', 'accent']]) {
    $(id).addEventListener('input', () => { state.brand[key] = cleanHex($(id).value, DEFAULT_BRAND[key]); saveBrand(); renderBrand(); renderPack(); });
  }
  $('clearLogoBtn').addEventListener('click', () => { state.brand.logo = null; saveBrand(); setStatus('logoStatus', 'Logo removed.'); renderBrand(); renderPack(); });
  renderBrand();
}

function swatch(primary, accent) {
  const a = el('i');
  const b = el('i');
  a.style.background = `#${primary}`;
  b.style.background = `#${accent}`;
  return el('span', { className: 'preset-swatch', attrs: { 'aria-hidden': 'true' } }, [a, b]);
}

// ---------- Reading files ----------

// Reading a large data export takes a moment, so it is read a batch of rows at a time, and between batches the
// page is given a turn to say how far it has got.
const paint = () => new Promise((resolve) => { setTimeout(resolve, 0); });

async function readMapFile(file) {
  const job = readNweaFileInSteps(file);
  let shown = -1;
  setStatus('mapStatus', `Reading ${file.name}`);
  await paint();
  while (job.step()) {
    const percent = Math.floor(job.progress() * 100);
    if (percent !== shown) { shown = percent; setStatus('mapStatus', `Reading ${file.name}: ${percent}%`); }
    await paint();
  }
  state.mapFiles = state.mapFiles.filter((f) => f.name !== file.name);
  state.mapFiles.push(job.finish());
}

// Files added while others are still being read wait their turn, so none is lost and none is read twice at once.
let mapQueue = Promise.resolve();
function addMapFiles(fileList) {
  const files = [...fileList];
  if (files.length) mapQueue = mapQueue.then(() => readMapFiles(files)).catch((error) => setStatus('mapStatus', `Those files could not be read: ${errorText(error)}.`, 'bad'));
  return mapQueue;
}

async function readMapFiles(files) {
  const skipped = [];
  const unopened = [];
  for (const file of files) {
    if (isCsv(file.name)) { await readMapFile({ name: file.name, text: await file.text() }); continue; }
    if (!isZip(file.name)) { skipped.push(file.name); continue; }
    setStatus('mapStatus', `Opening ${file.name}`);
    await paint();
    let inside = null;
    try { inside = csvFilesInZip(libs.PizZip, new Uint8Array(await file.arrayBuffer()), file.name); } catch { inside = null; }
    if (!inside || !inside.length) { unopened.push(file.name); continue; }
    // The same zip added again replaces what it gave before.
    state.mapFiles = state.mapFiles.filter((f) => !f.name.startsWith(`${file.name}: `));
    for (const entry of inside) await readMapFile(entry);
  }
  recompute();
  if (unopened.length) setStatus('mapStatus', `${unopened.join(', ')}: no CSV files could be read from this zip, so it was not used. Add the zip as NWEA delivered it, or the CSV files inside it.`, 'bad');
  else if (skipped.length) setStatus('mapStatus', `${skipped.join(', ')}: not a CSV file or a zip of them, so it was not used. Export from NWEA as CSV.`, 'bad');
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
  if (error) { setStatus('wordingStatus', `${file.name} could not be read. Save it as .xlsx and try again.`, 'bad'); return; }
  state.wording = { name: file.name, rows };
  recompute();
}

function loadSample() {
  state.mapFiles = ASSETS.sample.csv.map((f) => readNweaFile({ name: f.name, text: f.text }));
  state.school = '';
  state.grades = { name: 'Internal_Grades.xlsx (sample)', rows: readRows(libs.XLSX, bytesFromBase64(ASSETS.sample.grades)) };
  state.wording = null;
  state.edits.clear();
  recompute();
}

function startAgain() {
  state.mapFiles = [];
  state.school = '';
  state.grades = null;
  state.wording = null;
  state.edits.clear();
  state.unsavedEdits = false;
  closeDrawer();
  recompute();
  go('data');
}

// ---------- The pipeline ----------

function recompute() {
  state.nwea = state.mapFiles.length ? readNweaFiles(state.mapFiles, { school: state.school }) : null;
  if (!state.nwea || !state.nwea.school_chosen) state.school = '';
  if (state.nwea && !needsSchool()) {
    prefill('school_name', state.nwea.school_name);
    prefill('assessment_window', state.nwea.window_label);
  }
  const ready = state.nwea && state.nwea.students.length && !needsSchool() && state.grades && state.grades.rows.length;
  state.result = ready ? prepare(schoolFromForm(), state.nwea, state.grades.rows, wordingRows(), RULES) : null;
  state.gradesById = state.grades ? readGrades(state.grades.rows).grades : new Map();
  state.booklets = state.result ? attachBooklets(state.result, state.nwea, RULES, ASSETS.homePlan, state.audience, state.weeks) : { booklets: 0, unreviewed_sets: 0 };
  if (state.open && !(state.result && state.result.students.some((s) => normaliseId(s.student_id) === state.open))) closeDrawer();
  render();
}

// The wording to use: the teacher wording file, if one was added, with any wording edited on this page on top.
function wordingRows() {
  const merged = readWording(state.wording ? state.wording.rows : []);
  for (const [key, edit] of state.edits) merged.set(key, { ...(merged.get(key) || {}), ...edit });
  return [...merged.values()].map((r) => ({ student_id: r.student_id, strengths: r.strengths || '', skills_to_develop: r.skills_to_develop || '', learning_goals: r.learning_goals || '' }));
}

let timer = 0;
function recomputeSoon() {
  clearTimeout(timer);
  timer = setTimeout(() => { timer = 0; recompute(); }, 200);
}
// What was typed a moment ago is taken in at once when the field is left, so a download never runs on the details
// as they stood before the last keystroke.
function settle() {
  if (!timer) return;
  clearTimeout(timer);
  timer = 0;
  recompute();
}

const checked = () => Boolean(state.result) && !state.result.missing_columns.length;
// A data export can hold a whole district. Nothing is made until the page knows which school the letters are for.
const needsSchool = () => Boolean(state.nwea) && state.nwea.schools.length > 1 && !state.nwea.school_chosen;

// ---------- Step 1: the files ----------

const KIND_LABEL = {
  asg: 'ASG', class_profile: 'Class Profile', results: 'Assessment results', students: 'Student list', classes: 'Class list',
  not_needed: 'Not needed', not_recognised: 'Not recognised',
};
const hasAreas = (nwea) => nwea.students.some((s) => Object.values(s.subjects).some((subject) => subject.areas.length));

function renderMap() {
  const body = $('mapFilesTable').tBodies[0];
  body.replaceChildren();
  const nwea = state.nwea;
  $('mapStats').hidden = !nwea;
  $('mapFilesWrap').hidden = !nwea;
  $('clearMapBtn').hidden = !nwea;
  $('schoolPick').hidden = !nwea || nwea.schools.length < 2;
  if (!nwea) { setStatus('mapStatus', 'No MAP files yet.'); return; }
  for (const f of nwea.files) {
    const remove = el('button', {
      className: 'btn small', text: 'Remove', attrs: { type: 'button', 'aria-label': `Remove ${f.name}` },
      on: { click() { state.mapFiles = state.mapFiles.filter((x) => x.name !== f.name); recompute(); } },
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

  // The school choice, shown only when the files hold more than one.
  const pick = $('schoolSelect');
  if (nwea.schools.length > 1) {
    pick.replaceChildren(
      el('option', { text: 'Choose a school', attrs: { value: '' } }),
      ...nwea.schools.map((school) => el('option', { text: `${school.name} (${plural(school.students, 'student', 'students')})`, attrs: { value: school.name } })),
    );
    pick.value = nwea.school_chosen;
  }

  const bad = nwea.files.filter((f) => f.kind === 'not_recognised').length;
  const lists = nwea.files.some((f) => f.kind === 'students' || f.kind === 'classes');
  if (needsSchool()) {
    setStatus('mapStatus', `These files hold ${plural(nwea.schools.length, 'school', 'schools')}. Choose the school the letters are for.`);
  } else if (!nwea.students.length) {
    setStatus('mapStatus', lists && !nwea.files.some((f) => f.kind === 'results')
      ? 'These files list students and classes but hold no results. Add AssessmentResults.csv from the same export.'
      : 'No MAP Growth results were found in these files. Add a Comprehensive Data File, or ASG and Class Profile CSV exports.', 'bad');
  } else if (bad) {
    setStatus('mapStatus', `${plural(bad, 'file was', 'files were')} not recognised and not used. ${plural(nwea.students.length, 'student', 'students')} read from the rest.`, 'bad');
  } else {
    const where = nwea.window_label ? ` in ${nwea.window_label}` : '';
    const at = nwea.school_chosen ? ` at ${nwea.school_chosen}` : '';
    setStatus('mapStatus', `${plural(nwea.files.length, 'file', 'files')} read. ${plural(nwea.students.length, 'student', 'students')} with MAP Growth results${where}${at}.`, 'good');
  }
}

function renderGrades() {
  const missing = state.result ? state.result.missing_columns : [];
  if (!state.grades) setStatus('gradesStatus', 'No school marks yet.');
  else if (!state.grades.rows.length) setStatus('gradesStatus', `${state.grades.name} has no student rows on its first sheet.`, 'bad');
  else if (missing.length) setStatus('gradesStatus', `${state.grades.name} is missing ${plural(missing.length, 'column', 'columns')}.`, 'bad');
  else setStatus('gradesStatus', `${state.grades.name} read. ${plural(state.grades.rows.length, 'row', 'rows')}.`, 'good');
  $('columnsNotice').hidden = !missing.length;
  if (missing.length) {
    $('columnsNotice').textContent = `The school marks file has no column for ${missing.join(', ')}. `
      + 'Add the missing column, using the heading shown here or the blank template, then add the file again. No letters can be made until then.';
  }
  $('filledTemplateBtn').hidden = !(state.nwea && state.nwea.students.length) || needsSchool();
  $('clearWordingBtn').hidden = !state.wording;
  if (!state.wording) setStatus('wordingStatus', 'No teacher wording file added.');
  else setStatus('wordingStatus', `${state.wording.name} read. ${plural(state.wording.rows.length, 'row', 'rows')}. Teacher wording replaces the drafts.`, 'good');

  // The form shows its own messages for blank school details, so those warnings are not repeated here.
  const warnings = (state.result ? state.result.warnings : state.nwea ? state.nwea.warnings : [])
    .filter((w) => !/^School sheet: /.test(w) && !/^letter_date could not be read/.test(w));
  $('warningsBox').hidden = !warnings.length;
  $('warningsSummary').textContent = `${plural(warnings.length, 'note', 'notes')} about your files`;
  $('warningsList').replaceChildren(...warnings.map((w) => el('li', { text: w })));
}

// ---------- Step 2: the school ----------

function renderSchool() {
  const missing = missingSchoolFields();
  for (const [key] of SCHOOL_FIELDS) $(`f_${key}`).classList.toggle('is-missing', checked() && missing.some(([k]) => k === key));
  $('formNotice').hidden = !(checked() && missing.length);
  if (missing.length) $('formNotice').textContent = `Still to fill in: ${missing.map(([, label]) => label).join(', ')}. These are printed on the letters, so the downloads wait for them.`;
  const due = state.result && state.result.students.find((s) => s.meeting_due_by);
  $('meetingHint').textContent = due ? `Meetings for Templates 3 and 4 are due by ${due.meeting_due_by}.` : `Meetings for Templates 3 and 4 are due ${RULES.meeting_due_days} days after this date.`;
  $('previewSchool').textContent = $('f_school_name').value.trim() || 'Your school';
}

// ---------- Step 3: the check ----------

const WORDING_LABEL = { teacher: 'Teacher file', drafted: 'Drafted', 'part drafted': 'Part drafted', missing: 'To write' };
const FIELD_LABEL = { strengths: 'Strengths', skills_to_develop: 'Skills to develop', learning_goals: 'Learning goals' };
const FIELD_HINT = {
  strengths: 'What the child does well. Printed under the heading about strengths.',
  skills_to_develop: 'The skills to work on first. Printed under the heading about skills to develop.',
  learning_goals: 'What comes next for the child. Printed under the heading about continuing to progress.',
};
const OUTCOME = {
  T2: ['On track', 'mark-ok'], T3: ['Marks ahead of MAP', 'mark-low'], T4: ['Needs support', 'mark-low'], REVIEW: ['To review', 'mark-review'],
};
const isPlaceholder = (v) => /^\[Teacher to complete/.test(String(v || ''));
const keyOf = (s) => normaliseId(s.student_id);
const wordingLabel = (s) => (state.edits.has(keyOf(s)) ? 'Edited here' : WORDING_LABEL[s.wording_source] || '');
const classLabel = (s) => [s.grade === null || s.grade === undefined || s.grade === '' ? '' : `Grade ${s.grade}`, s.class].filter(Boolean).join(', ');

function wordingKind(s) {
  if (s.status !== 'letter') return '';
  if (state.edits.has(keyOf(s))) return 'edited';
  if (s.wording_source === 'missing' || s.wording_source === 'part drafted') return 'complete';
  return s.wording_source === 'teacher' ? 'file' : 'drafted';
}

function letterPill(s) {
  if (s.status === 'letter') return el('span', { className: `pill ${s.template.toLowerCase()}`, text: letterLabel(s) });
  if (s.status === 'no_map') return el('span', { className: 'pill', text: 'Template 1B only' });
  if (s.status === 'held') return el('span', { className: 'pill held', text: 'Held for review' });
  return el('span', { className: 'pill', text: 'No letter' });
}

const holdReason = (s) => s.hold_reason.replace(/^Held for the school to review\.\s*/, '');

function aboutText(s) {
  if (s.status === 'letter') return s.data.focus_subject ? s.data.focus_subject.charAt(0).toUpperCase() + s.data.focus_subject.slice(1) : 'All subjects on track';
  return holdReason(s);
}

function renderCounts() {
  const c = state.result.counts;
  const active = $('filterLetter').value;
  const tiles = [
    ['T2', 'Template 2', 'On track', c.T2, ''],
    ['T3', 'Template 3', 'Marks ahead of MAP', c.T3, ''],
    ['T4', 'Template 4', 'Needs support', c.T4, ''],
    ['no_map', 'Template 1B only', 'No MAP result', c.no_map, ''],
    ['held', 'Held for review', 'No letter yet', c.held, c.held ? 'is-attention' : ''],
  ];
  const notes = el('p', { className: 'ledger-notes' }, [
    countNote('wording_drafted', c.wording_drafted, 'with wording drafted from the MAP results'),
    countNote('wording_missing', c.missing_teacher_wording, 'with wording still to write'),
    countNote('skipped', c.skipped, c.skipped === 1 ? 'student outside Grades 3 to 9, who gets no letter' : 'students outside Grades 3 to 9, who get no letter'),
  ]);
  $('countGrid').replaceChildren(...tiles.map(([key, label, sub, value, tone]) => el('button', {
    className: `count ${tone} ${value ? '' : 'is-zero'}`.trim().replace(/\s+/g, ' '),
    attrs: { type: 'button', 'data-count': key, 'aria-pressed': String(active === key), title: `Show ${label}` },
    on: { click() { $('filterLetter').value = active === key ? '' : key; state.showAll = false; renderCounts(); renderStudents(); } },
  }, [el('span', { className: 'value', text: number(value) }), el('span', { className: 'label', text: label }), el('span', { className: 'sub', text: sub })])));
  const old = $('countGrid').parentElement.querySelector('.ledger-notes');
  if (old) old.remove();
  $('countGrid').after(notes);
}

function countNote(key, value, text) {
  return el('span', { attrs: { 'data-count': key } }, [el('b', { className: 'value', text: number(value) }), document.createTextNode(` ${text}`)]);
}

function renderAttention() {
  const result = state.result;
  const c = result.counts;
  const items = [];
  const show = (label, action) => el('button', { className: 'link-btn', text: label, attrs: { type: 'button' }, on: { click: action } });
  const missing = missingSchoolFields();
  if (missing.length) {
    items.push([`${plural(missing.length, 'school detail is', 'school details are')} still to fill in. They are printed on every letter.`, show('Fill them in', () => go('school'))]);
  }
  if (c.held) {
    items.push([`${plural(c.held, 'student is', 'students are')} held for review and ${c.held === 1 ? 'gets' : 'get'} no letter until their marks or results are corrected.`,
      show('Show them', () => { $('filterLetter').value = 'held'; $('filterWording').value = ''; state.showAll = false; renderCounts(); renderStudents(); $('studentsTable').scrollIntoView({ block: 'nearest' }); })]);
  }
  if (c.missing_teacher_wording) {
    items.push([`${plural(c.missing_teacher_wording, 'letter still needs', 'letters still need')} wording from a teacher. Until then it prints a clear "Teacher to complete" placeholder.`,
      show('Show them', () => { $('filterLetter').value = ''; $('filterWording').value = 'complete'; state.showAll = false; renderCounts(); renderStudents(); $('studentsTable').scrollIntoView({ block: 'nearest' }); })]);
  }
  $('attentionBox').hidden = !items.length;
  $('attentionList').replaceChildren(...items.map(([text, action]) => el('li', {}, [el('span', { text }), action])));
}

function renderStudents() {
  const result = state.result;
  const letter = $('filterLetter').value;
  const grade = $('filterGrade').value;
  const wording = $('filterWording').value;
  const cls = $('filterClass').value;
  const query = $('searchInput').value.trim().toLowerCase();
  const rows = result.students.filter((s) => {
    const kind = s.status === 'letter' ? s.template : s.status;
    return (!letter || kind === letter) && (!grade || String(s.grade) === grade) && (!wording || wordingKind(s) === wording)
      && (!cls || (s.class || '') === cls)
      && (!query || `${s.student_name} ${s.student_id}`.toLowerCase().includes(query));
  });
  state.shown = rows.map(keyOf);
  const body = $('studentsTable').tBodies[0];
  const shown = state.showAll ? rows : rows.slice(0, TABLE_LIMIT);
  const fragment = document.createDocumentFragment();
  for (const s of shown) {
    const key = keyOf(s);
    const open = el('button', { className: 'link-btn', text: s.student_name || `(${s.student_id})`, attrs: { type: 'button', 'aria-label': `Open ${s.student_name || s.student_id}` } });
    const todo = s.status === 'letter' && s.missing_teacher_fields.length > 0;
    const row = el('tr', { className: state.open === key ? 'is-open' : '', attrs: { 'data-id': key } }, [
      el('td', { className: 'name' }, [open, el('small', { text: s.student_id })]),
      el('td', { className: 'nowrap', text: classLabel(s) }),
      el('td', {}, [letterPill(s)]),
      el('td', { className: 'wrap', text: aboutText(s) }),
      el('td', { className: 'nowrap', text: s.meeting_due_by }),
      el('td', {}, s.status === 'letter' ? [el('span', { className: `wording-label${todo ? ' is-todo' : ''}`, text: wordingLabel(s) })] : []),
      el('td', { text: s.booklet ? 'Yes' : '' }),
    ]);
    row.addEventListener('click', () => openStudent(key));
    fragment.append(row);
  }
  if (!rows.length) fragment.append(el('tr', {}, [el('td', { className: 'empty', text: 'No students match. Clear the search or the filters to see everyone.', attrs: { colspan: '7' } })]));
  body.replaceChildren(fragment);
  $('filterCount').textContent = rows.length === result.students.length
    ? plural(rows.length, 'student', 'students')
    : `${number(rows.length)} of ${plural(result.students.length, 'student', 'students')}`;
  const more = $('showAllBtn');
  more.hidden = rows.length <= shown.length;
  more.textContent = `Show all ${number(rows.length)} students`;
}

function fillSelect(id, values, label) {
  const select = $(id);
  const current = select.value;
  select.replaceChildren(el('option', { text: 'All', attrs: { value: '' } }), ...values.map((v) => el('option', { text: label(v), attrs: { value: String(v) } })));
  select.value = values.map(String).includes(current) ? current : '';
}

function renderFilters() {
  const students = state.result.students;
  fillSelect('filterGrade', [...new Set(students.map((s) => s.grade).filter((g) => g !== null))].sort((a, b) => a - b), (g) => `Grade ${g}`);
  const grade = $('filterGrade').value;
  const classes = [...new Set(students.filter((s) => !grade || String(s.grade) === grade).map((s) => s.class || ''))].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  fillSelect('filterClass', classes, (c) => c || 'No class');
}

function studentLine(s) {
  return [`${s.student_name || 'No name'} (${s.student_id || 'no ID'})`, classLabel(s)].filter(Boolean).join(', ');
}

function fillList(listId, titleId, title, students) {
  const list = $(listId);
  $(titleId).textContent = `${title}: ${number(students.length)}`;
  list.classList.toggle('is-empty', !students.length);
  list.replaceChildren(...(students.length ? students.map((s) => el('li', { text: studentLine(s) })) : [el('li', { text: 'None.' })]));
}

function renderReview() {
  const ok = checked();
  $('checkWaiting').hidden = ok;
  $('checkBody').hidden = !ok;
  if (!ok) {
    $('checkWaiting').textContent = !state.nwea ? 'Add the MAP files and the school marks in the first step to see the check.'
      : needsSchool() ? 'Choose the school in the first step to see the check.'
      : !state.grades ? 'Add the school marks file in the first step to see the check.'
      : state.result && state.result.missing_columns.length ? 'The school marks file is missing a column. The first step says which one.'
      : 'Add files with student rows to see the check.';
    return;
  }
  renderFilters();
  renderCounts();
  renderAttention();
  renderStudents();
  fillList('noGradesList', 'noGradesTitle', 'Tested, but not in the marks file', state.result.unmatched.no_grades);
  fillList('noMapList', 'noMapTitle', 'In the marks file, with no MAP result', state.result.unmatched.no_map);
}

// ---------- One student ----------

function levelChip(level) {
  return level ? el('span', { className: `level ${level.toLowerCase().replace(/\s+/g, '-')}`, text: level }) : null;
}

function whyTable(s) {
  const map = state.nwea.students.find((x) => x.id_key === keyOf(s));
  const marks = state.gradesById.get(keyOf(s)) || {};
  const ordinal = (n) => { const v = n % 100; return `${n}${v >= 11 && v <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`; };
  const rows = RULES.subjects.map((sub) => {
    const pct = map && map.subjects[sub.key] && Number.isFinite(map.subjects[sub.key].percentile) ? map.subjects[sub.key].percentile : null;
    const raw = marks[sub.mark_column];
    const mark = raw === null || raw === undefined || raw === '' || !Number.isFinite(Number(raw)) ? null : Math.round(Number(raw));
    const band = pct === null ? null : RULES.percentile_bands.find((b) => pct >= b.min && pct <= b.max);
    const outcome = OUTCOME[s.outcomes[sub.key]];
    return el('tr', {}, [
      el('td', { text: sub.label }),
      el('td', { text: mark === null ? 'No mark' : `${mark}%`, className: mark === null ? '' : mark >= RULES.school_mark_expected ? 'mark-ok' : 'mark-low' }),
      el('td', {}, pct === null ? [document.createTextNode('Not tested')] : [document.createTextNode(`${ordinal(pct)} `), levelChip(band ? band.level : '')]),
      el('td', { text: outcome ? outcome[0] : pct === null ? '' : 'Outside the letters', className: outcome ? outcome[1] : '' }),
    ]);
  });
  return el('table', { className: 'why' }, [
    el('thead', {}, [el('tr', {}, ['Subject', 'School mark', 'MAP Growth', 'Outcome'].map((t) => el('th', { text: t })))]),
    el('tbody', {}, rows),
  ]);
}

function verdictText(s) {
  if (s.status === 'held') return `${holdReason(s)}. No letter is made until this is put right: correct the marks or the results, then add the files again.`;
  if (s.status === 'no_map') return 'No MAP Growth result in this window, so this family gets Template 1B only.';
  if (s.status === 'skipped') return s.hold_reason;
  const meeting = s.meeting_due_by ? ` A meeting with the family is due by ${s.meeting_due_by}.` : '';
  if (s.template === 'T2') return 'School marks and MAP Growth results agree: on track in every subject tested.';
  if (s.template === 'T3') return `Good school marks, with MAP Growth below the expected level in ${s.data.focus_subjects_list}.${meeting}`;
  return `School marks and MAP Growth are both below the expected level in ${s.data.focus_subjects_list}.${meeting}`;
}

function wordingForm(s) {
  const key = keyOf(s);
  const needed = RULES.templates[s.template].teacher_fields;
  const areas = needed.map((f) => {
    const area = el('textarea', { attrs: { id: `edit_${f}`, rows: '4', maxlength: '1500', 'data-field': f } });
    area.value = isPlaceholder(s.data[f]) ? '' : s.data[f];
    return area;
  });
  const save = el('button', { className: 'btn primary small', text: 'Save wording', attrs: { type: 'button', 'data-action': 'save' } });
  save.addEventListener('click', () => {
    const edit = { ...(state.edits.get(key) || {}), student_id: s.student_id };
    for (const area of areas) edit[area.dataset.field] = area.value.trim();
    state.edits.set(key, edit);
    state.unsavedEdits = true;
    recompute();
    setStatus('drawerStatus', 'Saved. It is in the letter now.', 'good');
  });
  const actions = [save];
  if (state.edits.has(key)) {
    actions.push(el('button', {
      className: 'btn small', text: 'Go back to the draft', attrs: { type: 'button', 'data-action': 'undo' },
      on: { click() { state.edits.delete(key); recompute(); } },
    }));
  }
  return el('div', { className: 'drawer-section' }, [
    el('h3', { text: 'What the letter says' }),
    el('p', { text: wordingKind(s) === 'drafted' ? 'Drafted from the strongest and weakest areas in the MAP results. Rewrite it in your own words if you wish.'
      : wordingKind(s) === 'complete' ? 'This wording is still to write. Type it here, or leave it for the teacher to complete in Word.' : 'Change the wording here if you wish.' }),
    ...needed.map((f, i) => el('div', { className: 'edit-field' }, [
      el('label', { text: FIELD_LABEL[f], attrs: { for: `edit_${f}` } }),
      el('span', { className: 'edit-hint', text: FIELD_HINT[f] }),
      areas[i],
    ])),
    el('div', { className: 'btn-row' }, actions),
    el('div', { className: 'status-line', attrs: { id: 'drawerStatus', role: 'status', 'aria-live': 'polite' } }),
    el('p', { className: 'edit-note', text: 'What you type stays on this page only. It is not saved anywhere, so download the letters before you close the page.' }),
  ]);
}

const lowerFirst = (text) => text.charAt(0).toLowerCase() + text.slice(1);

function bookletCard(s) {
  if (s.status !== 'letter') return null;
  const ready = !missingSchoolFields().length;
  if (!s.booklet) {
    return el('div', { className: 'drawer-section' }, [
      el('h3', { text: 'Home learning booklet' }),
      el('p', { text: state.audience === 'none' ? 'Booklets are turned off. Turn them on in the last step.'
        : state.audience === 'support' && s.template === 'T2' ? 'No booklet: they are set to go to students on Templates 3 and 4. Change that in the last step to give every student one.'
        : 'No booklet: there are no home activities for this grade.' }),
    ]);
  }
  const button = el('button', { className: 'btn small', text: 'Booklet (PDF)', attrs: { type: 'button' }, on: { click: () => downloadStudentBooklet(s) } });
  button.disabled = !ready || Boolean(state.busy);
  return el('div', { className: 'drawer-section' }, [
    el('h3', { text: 'Home learning booklet' }),
    el('div', { className: 'booklet-card' }, [
      el('ul', {}, s.booklet.subjects.map((sub) => el('li', {}, [
        el('b', { text: `${sub.label}. ` }),
        el('span', { text: `Starts with ${lowerFirst(sub.start_with)}. ${sub.blocks.slice(1).map((block) => `Weeks ${block.from} to ${block.to}: ${lowerFirst(block.start_with)}. `).join('')}${sub.goal_line || 'The growth goal is agreed with the teacher.'}` }),
      ]))),
      el('div', { className: 'btn-row' }, [button]),
    ]),
  ]);
}

function renderDrawer() {
  const s = state.result && state.result.students.find((x) => keyOf(x) === state.open);
  if (!s) return;
  const held = document.activeElement && document.activeElement.id && $('drawer').contains(document.activeElement) ? document.activeElement.id : '';
  $('drawerName').textContent = s.student_name || `(${s.student_id})`;
  $('drawerMeta').textContent = [classLabel(s), s.student_id ? `ID ${s.student_id}` : ''].filter(Boolean).join(', ');
  const ready = !missingSchoolFields().length;
  const letterButton = s.status === 'letter' ? el('button', { className: 'btn small', text: 'Letter (Word)', attrs: { type: 'button' }, on: { click: () => downloadStudentLetter(s) } }) : null;
  if (letterButton) letterButton.disabled = !ready || Boolean(state.busy);
  $('drawerBody').replaceChildren(
    el('div', { className: 'drawer-section' }, [
      el('div', { className: 'verdict' }, [letterPill(s), el('p', { text: verdictText(s) })]),
      letterButton ? el('div', { className: 'btn-row' }, [letterButton]) : null,
      !ready && s.status === 'letter' ? el('p', { className: 'edit-note', text: 'Fill in the school details to download this letter.' }) : null,
    ]),
    ...(state.nwea ? [el('div', { className: 'drawer-section' }, [el('h3', { text: 'Why this letter' }), whyTable(s)])] : []),
    ...(s.status === 'letter' ? [wordingForm(s)] : []),
    ...[bookletCard(s)].filter(Boolean),
  );
  const at = state.shown.indexOf(state.open);
  $('drawerPrev').disabled = at <= 0;
  $('drawerNext').disabled = at < 0 || at >= state.shown.length - 1;
  $('drawerPlace').textContent = at >= 0 ? `${number(at + 1)} of ${number(state.shown.length)}` : '';
  for (const row of $('studentsTable').tBodies[0].rows) row.classList.toggle('is-open', row.dataset.id === state.open);
  if (held && $(held)) $(held).focus();
}

function openStudent(key) {
  if (!state.open) state.drawerReturnFocus = document.activeElement;
  state.open = key;
  $('drawer').hidden = false;
  $('drawerBackdrop').hidden = false;
  renderDrawer();
  $('drawerBody').scrollTop = 0;
  $('drawerClose').focus();
}

function closeDrawer() {
  if (!state.open) return;
  state.open = '';
  $('drawer').hidden = true;
  $('drawerBackdrop').hidden = true;
  for (const row of $('studentsTable').tBodies[0].rows) row.classList.remove('is-open');
  const back = state.drawerReturnFocus;
  state.drawerReturnFocus = null;
  if (back && typeof back.focus === 'function' && document.contains(back)) back.focus();
}

function stepStudent(by) {
  const at = state.shown.indexOf(state.open) + by;
  if (at >= 0 && at < state.shown.length) { state.open = state.shown[at]; renderDrawer(); $('drawerBody').scrollTop = 0; }
}

// ---------- Step 4: the downloads ----------

const SCHOOL_DOCS = [
  ['1A', 'Template 1A: Grades 1 and 2 (Word)'],
  ['1B', 'Template 1B: Grades 3 to 9 (Word)'],
  ['1C', 'Template 1C: Grades 10 to 12 (Word)'],
  ['FAQ', 'Parent FAQ (Word)'],
];

// What each length of booklet holds. The page counts are for one to three subjects, measured on sample booklets.
const WEEKS_NOTE = {
  4: 'One area of each subject: the one to work on first. About 9 to 14 pages.',
  8: 'Two areas of each subject, four weeks on each, the weakest first. About 16 to 28 pages.',
  12: 'Three areas of each subject, four weeks on each: about the time between two MAP windows. About 22 to 39 pages.',
};

function renderPrint() {
  const ok = checked();
  const result = state.result;
  const missing = missingSchoolFields();
  const ready = ok && !missing.length;
  $('printWaiting').hidden = ok;
  $('printBody').hidden = !ok;
  $('downloadBtn').disabled = !ready || Boolean(state.busy);
  $('weeksNote').textContent = WEEKS_NOTE[state.weeks] || '';
  if (!ok) return;

  const c = result.counts;
  const letters = c.T2 + c.T3 + c.T4;
  const groups = classGroups(result);
  const withLetters = groups.filter((g) => g.counts.letters).length;
  $('downloadName').textContent = ready ? zipName(result.school) : '';
  $('downloadSummary').textContent = `${plural(letters, 'letter', 'letters')} in ${plural(withLetters, 'class', 'classes')}, ${plural(state.booklets.booklets, 'home learning booklet', 'home learning booklets')}, `
    + 'the four letters for all families and the letter log.';
  if (!state.busy) {
    if (missing.length) setStatus('downloadStatus', `The downloads wait for your school details: ${missing.map(([, label]) => label).join(', ')}.`, 'bad');
    else setStatus('downloadStatus', '');
  }

  const note = $('planNote');
  note.hidden = !(state.booklets.booklets && state.booklets.unreviewed_sets);
  note.textContent = 'The activities and questions in the booklets are drafts that a teacher has not yet reviewed. Read one booklet through before you send them home.';

  const free = ready && !state.busy;
  $('classTable').tBodies[0].replaceChildren(...groups.map((g) => {
    const action = (label, what, enabled, aria) => {
      const b = el('button', { className: 'btn small', text: state.busy === `${g.key}|${what}` ? 'Making it…' : label, attrs: { type: 'button', 'aria-label': aria }, on: { click: () => downloadClass(g.key, what) } });
      b.disabled = !free || !enabled;
      return b;
    };
    const n = (v) => el('td', { className: 'num', text: v ? number(v) : '' });
    return el('tr', {}, [
      el('td', { className: 'name', text: g.label }), n(g.counts.letters), n(g.counts.booklets), n(g.counts.held), n(g.counts.no_map),
      el('td', {}, g.counts.letters ? [el('div', { className: 'row-actions' }, [
        action('Letters (Word)', 'letters', true, `Download the letters for ${g.label} (Word)`),
        action('Booklets (PDF)', 'booklets', g.counts.booklets > 0, `Download the booklets for ${g.label} (PDF)`),
        action('Both (zip)', 'zip', true, `Download the letters, booklets and log for ${g.label} (zip)`),
      ])] : [el('span', { className: 'wording-label', text: 'No letters' })]),
    ]);
  }));
  if (!groups.length) $('classTable').tBodies[0].append(el('tr', {}, [el('td', { className: 'empty', text: 'No classes with students in Grades 3 to 9.', attrs: { colspan: '6' } })]));

  $('schoolDocs').replaceChildren(...SCHOOL_DOCS.map(([id, label]) => {
    const b = el('button', { className: 'btn small', text: label, attrs: { type: 'button' }, on: { click: () => downloadSchoolDoc(id) } });
    b.disabled = !free;
    return b;
  }));
  $('logBtn').disabled = !free;
  $('wordingBtn').disabled = !letters;
  const drafts = hasAreas(state.nwea);
  $('wordingEdited').textContent = state.edits.size ? `Wording edited on this page for ${plural(state.edits.size, 'student', 'students')}.` : '';
  $('wordingHelp').textContent = state.wording
    ? `Teacher wording from ${state.wording.name} is in use. A cell left blank falls back to the draft, or to a placeholder for the teacher to complete in Word.`
    : drafts
      ? 'The letter log is your ADEK record. The wording file holds the drafted strengths, skills and goals for teachers to check in Excel: add the edited file in the first step and their wording replaces the drafts.'
      : 'The letter log is your ADEK record. These MAP files hold no instructional area scores, so there is no drafted wording: teachers can type it into the wording file, which you then add in the first step.';
}

// ---------- Your pack and the steps ----------

function renderPack() {
  const result = state.result;
  const missing = missingSchoolFields();
  const custom = isCustomBrand(state.brand);
  const item = (step, tone, title, detail) => el('li', {}, [el('button', {
    className: `pack-item ${tone}`, attrs: { type: 'button' }, on: { click: () => go(step) },
  }, [el('span', { className: 'mark', attrs: { 'aria-hidden': 'true' } }), el('strong', { text: title }), el('span', { text: detail })])]);
  const mapDone = Boolean(state.nwea && state.nwea.students.length) && !needsSchool();
  const marksBad = Boolean(state.grades) && (!state.grades.rows.length || Boolean(result && result.missing_columns.length));
  const c = result && checked() ? result.counts : null;
  $('packList').replaceChildren(
    item('data', mapDone ? 'is-done' : state.nwea ? 'is-todo' : '', 'MAP results', mapDone ? `${plural(state.nwea.students.length, 'student', 'students')}${state.nwea.window_label ? `, ${state.nwea.window_label}` : ''}` : needsSchool() ? 'Choose the school' : state.nwea ? 'No results found in these files' : 'Not added yet'),
    item('data', marksBad ? 'is-todo' : state.grades ? 'is-done' : '', 'School marks', marksBad ? 'Needs fixing' : state.grades ? plural(state.grades.rows.length, 'row', 'rows') : 'Not added yet'),
    item('school', missing.length ? (c ? 'is-todo' : '') : 'is-done', 'School details', missing.length ? `${number(missing.length)} still to fill in` : 'Ready for the letters'),
    item('school', custom ? 'is-done' : '', "Your school's look", state.brand.logo ? (custom ? 'Your logo and colours' : 'Your logo') : custom ? 'Your colours' : 'Standard colours, no logo'),
    item('review', c ? (c.held || c.missing_teacher_wording ? 'is-todo' : 'is-done') : '', 'Letters', c ? `${number(c.T2 + c.T3 + c.T4)} to print${c.held ? `, ${number(c.held)} held` : ''}` : 'Waiting for your files'),
    item('print', c && state.booklets.booklets ? 'is-done' : '', 'Home learning booklets', c ? (state.booklets.booklets ? number(state.booklets.booklets) : state.audience === 'none' ? 'Turned off' : 'None needed') : 'Waiting for your files'),
  );
}

function stepDone(step) {
  if (step === 'data') return checked();
  if (step === 'school') return !missingSchoolFields().length;
  if (step === 'review') return checked() && !state.result.counts.held && !state.result.counts.missing_teacher_wording && !missingSchoolFields().length;
  return false;
}

function renderSteps() {
  for (const tab of document.querySelectorAll('.step-tab')) {
    const step = tab.dataset.step;
    tab.classList.toggle('is-current', step === state.step);
    tab.classList.toggle('is-done', step !== state.step && stepDone(step));
    if (step === state.step) tab.setAttribute('aria-current', 'step'); else tab.removeAttribute('aria-current');
  }
  for (const view of document.querySelectorAll('.view')) view.hidden = view.dataset.view !== state.step;
  const at = STEPS.indexOf(state.step);
  const next = STEPS[at + 1];
  $('backBtn').hidden = at === 0;
  $('nextBtn').hidden = !next;
  $('nextBtn').textContent = next ? `Next: ${STEP_TITLE[next]}` : '';
  const missing = missingSchoolFields();
  let hint = '';
  let canNext = true;
  if (state.step === 'data') {
    canNext = checked();
    hint = canNext ? `${plural(state.result.students.length, 'student', 'students')} matched and ready.`
      : !state.nwea ? 'Start by adding your MAP Growth exports.'
      : needsSchool() ? 'Choose the school these letters are for.'
      : !state.nwea.students.length ? 'No MAP results were found in those files.'
      : !state.grades ? 'Now add your school marks.'
      : 'The school marks file needs fixing before you can go on.';
  } else if (state.step === 'school') {
    hint = missing.length ? `${plural(missing.length, 'detail', 'details')} still to fill in. You can come back to them.` : 'All set.';
  } else if (state.step === 'review') {
    canNext = checked();
    hint = canNext ? `${plural(state.result.counts.T2 + state.result.counts.T3 + state.result.counts.T4, 'letter', 'letters')} ready to print.` : '';
  } else {
    hint = checked() ? 'Finished with these files? Start again clears the students and keeps your school details.' : '';
  }
  $('nextBtn').disabled = !canNext;
  $('nextHint').textContent = hint;
  $('resetBtn').hidden = !(state.step === 'print' && (state.nwea || state.grades));
}

function go(step) {
  if (!STEPS.includes(step) || step === state.step) return;
  state.step = step;
  closeDrawer();
  render();
  window.scrollTo(0, 0);
  $('main').focus({ preventScroll: true });
}

function render() {
  renderMap();
  renderGrades();
  renderSchool();
  renderReview();
  renderPrint();
  renderPack();
  renderSteps();
  if (state.open) renderDrawer();
}

// ---------- Making the files ----------

// Hands control back to the browser so the page can redraw and stay responsive during a long build.
// A plain timer while the tab is in view, so every other timer and event gets its turn. In a hidden tab the
// browser holds timers back to once a second, so a message is used instead and the build keeps its pace.
const channel = new MessageChannel();
const pause = () => new Promise((resolve) => {
  if (document.hidden) { channel.port1.onmessage = () => resolve(); channel.port2.postMessage(0); } else setTimeout(resolve, 0);
});

const errorText = (error) => (error && error.message ? error.message : 'unknown error');

/** Runs one download: marks the page busy, reports where asked, and always frees the page again. */
async function make(what, statusId, task) {
  if (state.busy || !state.result) return;
  state.busy = what;
  renderPrint();
  if (state.open) renderDrawer();
  await pause();
  try {
    await task();
    state.unsavedEdits = false;
  } catch (error) {
    setStatus(statusId, `That could not be made: ${errorText(error)}. Nothing was downloaded.`, 'bad');
  } finally {
    state.busy = '';
    renderPrint();
    if (state.open) renderDrawer();
  }
}

function downloadAll() {
  const result = state.result;
  const bar = $('buildProgress');
  return make('all', 'downloadStatus', async () => {
    bar.hidden = false;
    bar.value = 0;
    setStatus('downloadStatus', 'Making the letters and booklets. Keep this tab open.');
    try {
      const built = await buildDownload({
        result, rules: RULES, templates: templates(), libs, theme: bookletTheme(state.brand), duplex: state.duplex, output: 'blob', pause,
        onProgress(done, total) {
          bar.max = total;
          bar.value = done;
          setStatus('downloadStatus', `Making the files: ${number(done)} of ${number(total)}.`);
        },
      });
      saveFile(built.file, built.name);
      const n = built.counts;
      // Set after the page is free again, so the message is not cleared by the redraw.
      setTimeout(() => setStatus('downloadStatus', `Done. ${built.name} holds ${plural(n.letters, 'letter', 'letters')}, ${plural(n.booklets, 'booklet', 'booklets')}, `
        + `${plural(n.classes, 'class file', 'class files')}, ${number(n.school)} letters for all families and the letter log.`, 'good'), 0);
      queueSupportPrompt();
    } finally {
      bar.hidden = true;
    }
  });
}

function downloadClass(key, what) {
  const group = classGroups(state.result).find((g) => g.key === key);
  if (!group) return undefined;
  return make(`${key}|${what}`, 'classStatus', async () => {
    const result = state.result;
    const theme = bookletTheme(state.brand);
    setStatus('classStatus', `Making the files for ${group.label}.`);
    let name;
    if (what === 'letters') {
      const built = buildClassDocument({ group, result, rules: RULES, templates: templates(), libs });
      saveFile(built.file, built.name, DOCX_TYPE);
      name = built.name;
    } else if (what === 'booklets') {
      const built = await buildClassBooklets({ group, result, libs, theme, duplex: state.duplex, pause });
      saveFile(built.file, built.name, PDF_TYPE);
      name = built.name;
    } else {
      const built = await buildDownload({ result, rules: RULES, templates: templates(), libs, theme, duplex: state.duplex, group, output: 'blob', pause });
      saveFile(built.file, built.name);
      name = built.name;
    }
    setTimeout(() => setStatus('classStatus', `Done: ${name}.`, 'good'), 0);
  });
}

function downloadStudentLetter(s) {
  return make('student', 'drawerStatus', async () => {
    const file = renderLetter({ student: s, result: state.result, rules: RULES, templates: templates(), libs });
    saveFile(file, `${safeName(s.student_id, 'No ID')}_${safeName(s.student_name, 'No name')}_${s.template}.docx`, DOCX_TYPE);
  });
}

function downloadStudentBooklet(s) {
  return make('student', 'drawerStatus', async () => {
    const built = await buildBooklets(libs.JsPDF, [s.booklet], bookletTheme(state.brand));
    saveFile(built.file, bookletFileName(s.booklet), PDF_TYPE);
  });
}

function downloadSchoolDoc(id) {
  return make('school', 'classStatus', async () => {
    const file = RULES.templates[id].file;
    saveFile(renderDocx(libs, templates()[file], state.result.school), file, DOCX_TYPE);
  });
}

// ---------- Support ----------

const hasCoffee = () => typeof SUPPORT_LINKS.coffee === 'string' && /^https:\/\//.test(SUPPORT_LINKS.coffee.trim());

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
  for (const type of ['dragenter', 'dragover']) zone.addEventListener(type, (event) => { event.preventDefault(); zone.classList.add('is-dragover'); });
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

function start() {
  // The action bar's quiet button on the last step.
  $('backBtn').after(el('button', { className: 'btn', text: 'Start again', attrs: { type: 'button', id: 'resetBtn', hidden: '' }, on: { click: startAgain } }));
  // The coffee link sits at the foot of the pack, not over the page.
  $('supportDock').prepend(el('span', { text: 'Free to use, with no accounts. If it saved your school some hours:' }));
  document.querySelector('.pack').append($('supportDock'));

  loadRemembered();
  setupBrand();
  setupSupport();
  // A file dropped outside a drop area must not make the browser leave the page.
  for (const type of ['dragover', 'drop']) window.addEventListener(type, (event) => event.preventDefault());

  wireDrop('mapDrop', 'mapInput', addMapFiles);
  wireDrop('gradesDrop', 'gradesInput', (files) => setGradesFile(files[0]));
  wireDrop('wordingDrop', 'wordingInput', (files) => setWordingFile(files[0]));
  wireDrop('logoDrop', 'logoInput', (files) => setLogoFile(files[0]));

  $('sampleBtn').addEventListener('click', loadSample);
  $('clearMapBtn').addEventListener('click', () => { state.mapFiles = []; state.school = ''; recompute(); });
  $('schoolSelect').addEventListener('change', () => { const before = state.school; state.school = $('schoolSelect').value; useSchool(state.school, before); closeDrawer(); recompute(); });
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
  $('logBtn').addEventListener('click', () => {
    if (state.result) saveFile(writeWorkbook(libs.XLSX, [letterLog(state.result, RULES)]), 'Letter_Log.xlsx', XLSX_TYPE);
  });
  $('downloadBtn').addEventListener('click', downloadAll);

  for (const input of document.querySelectorAll('input[name="bookletAudience"]')) {
    input.addEventListener('change', () => {
      if (!input.checked) return;
      state.audience = input.value;
      saveOptions();
      recompute();
    });
  }
  for (const input of document.querySelectorAll('input[name="bookletWeeks"]')) {
    input.addEventListener('change', () => {
      if (!input.checked) return;
      state.weeks = Number(input.value);
      saveOptions();
      recompute();
    });
  }
  $('duplexToggle').addEventListener('change', () => { state.duplex = $('duplexToggle').checked; saveOptions(); });

  $('schoolForm').addEventListener('submit', (event) => event.preventDefault());
  $('schoolForm').addEventListener('input', () => { remember(); renderSchool(); renderPack(); renderSteps(); recomputeSoon(); });
  $('schoolForm').addEventListener('change', () => { settle(); if (state.school) keepSchoolDetails(state.school); });
  const refilter = () => { state.showAll = false; renderCounts(); renderStudents(); };
  $('filterLetter').addEventListener('change', refilter);
  $('filterGrade').addEventListener('change', () => { state.showAll = false; renderFilters(); renderStudents(); });
  $('filterClass').addEventListener('change', refilter);
  $('filterWording').addEventListener('change', refilter);
  $('searchInput').addEventListener('input', () => { state.showAll = false; renderStudents(); });
  $('showAllBtn').addEventListener('click', () => { state.showAll = true; renderStudents(); });

  for (const tab of document.querySelectorAll('.step-tab')) tab.addEventListener('click', () => go(tab.dataset.step));
  $('backBtn').addEventListener('click', () => go(STEPS[STEPS.indexOf(state.step) - 1]));
  $('nextBtn').addEventListener('click', () => go(STEPS[STEPS.indexOf(state.step) + 1]));

  $('drawerClose').addEventListener('click', closeDrawer);
  $('drawerBackdrop').addEventListener('click', closeDrawer);
  $('drawerPrev').addEventListener('click', () => stepStudent(-1));
  $('drawerNext').addEventListener('click', () => stepStudent(1));
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (!$('supportBackdrop').hidden) closeSupportPrompt(false);
    else if (state.open) closeDrawer();
  });

  // Edits live only on this page, so warn before it closes with edits that have not been downloaded.
  window.addEventListener('beforeunload', (event) => {
    if (!state.unsavedEdits) return;
    event.preventDefault();
    event.returnValue = '';
  });

  render();
}

start();
