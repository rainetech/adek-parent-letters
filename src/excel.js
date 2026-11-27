// Reads and writes spreadsheets for the site: the internal grades file, the teacher wording file and the letter log.
// The SheetJS library is passed in, so this file works the same in the browser and in Node and holds nothing
// tied to the page.

const isZip = (b) => b.length > 3 && b[0] === 0x50 && b[1] === 0x4b; // .xlsx
const isOle = (b) => b.length > 3 && b[0] === 0xd0 && b[1] === 0xcf; // .xls

function decodeText(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  return new TextDecoder('utf-8').decode(bytes).replace(/^﻿/, '');
}

/**
 * Read the first sheet of an .xlsx (or .xls) file, or a CSV file, into rows keyed by the file's own headings.
 * bytes: Uint8Array. Blank cells are null. Blank rows are left out.
 * CSV cells stay as text, so a student ID such as 00123 keeps its zeros.
 */
export function readRows(XLSX, bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const workbook = isZip(data) || isOle(data)
    ? XLSX.read(data, { type: 'array' })
    : XLSX.read(decodeText(data), { type: 'string', raw: true });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  if (!sheet) return [];
  return XLSX.utils.sheet_to_json(sheet, { defval: null });
}

/**
 * The blank internal grades template with one row per student already filled in, so the school only types the marks.
 * students: [{ student_id, student_name, grade, class }]. Values go under the template's own headings.
 * Returns a Uint8Array holding the .xlsx file.
 */
export function fillGradesTemplate(XLSX, templateBytes, students) {
  const workbook = XLSX.read(templateBytes, { type: 'array' });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  const headings = XLSX.utils.sheet_to_json(sheet, { header: 1 })[0] || [];
  const grid = students.map((s) => headings.map((h) => (s[h] === undefined || s[h] === '' ? null : s[h])));
  XLSX.utils.sheet_add_aoa(sheet, grid, { origin: 'A2' });
  sheet['!cols'] = headings.map((h) => ({ wch: h === 'student_name' ? 30 : Math.max(12, String(h).length + 2) }));
  return new Uint8Array(XLSX.write(workbook, { type: 'array', bookType: 'xlsx', compression: true }));
}

/**
 * Write a workbook. sheets: [{ name, columns: [string], rows: [object keyed by column], widths?: { column: characters } }]
 * Returns a Uint8Array holding the .xlsx file.
 */
export function writeWorkbook(XLSX, sheets) {
  const workbook = XLSX.utils.book_new();
  for (const s of sheets) {
    const grid = [s.columns, ...s.rows.map((r) => s.columns.map((c) => (r[c] === undefined || r[c] === '' ? null : r[c])))]; // null leaves the cell empty
    const sheet = XLSX.utils.aoa_to_sheet(grid);
    sheet['!cols'] = s.columns.map((c) => ({ wch: (s.widths && s.widths[c]) || Math.max(12, c.length + 2) }));
    XLSX.utils.book_append_sheet(workbook, sheet, s.name);
  }
  return new Uint8Array(XLSX.write(workbook, { type: 'array', bookType: 'xlsx', compression: true }));
}
