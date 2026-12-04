// Opens what a school adds as its MAP files. A CSV file is used as it is. The Comprehensive Data File comes from
// NWEA's Data Export Scheduler as a zip of CSV files, and that zip can be added whole.
// PizZip is passed in, as in brand.js, so this module has no dependencies of its own.

export const isCsv = (name) => /\.(csv|txt)$/i.test(String(name));
export const isZip = (name) => /\.zip$/i.test(String(name));

/**
 * The CSV files inside a zip, as [{ name, text }] in name order. Each is named "<zip name>: <its path in the zip>",
 * so the files of two exports can sit side by side. Folders, hidden files and anything that is not a CSV are left
 * out. Throws if the bytes are not a zip.
 */
export function csvFilesInZip(PizZip, bytes, zipName) {
  const zip = new PizZip(bytes);
  const decoder = new TextDecoder('utf-8');
  const out = [];
  for (const entry of Object.values(zip.files)) {
    const base = entry.name.split('/').pop();
    if (entry.dir || !isCsv(base) || base.startsWith('.') || entry.name.startsWith('__MACOSX/')) continue;
    out.push({ name: `${zipName}: ${entry.name}`, text: decoder.decode(entry.asUint8Array()) });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
