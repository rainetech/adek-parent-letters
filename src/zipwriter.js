// A small zip writer for the download. The Word and Excel files inside are already compressed, so each entry is
// stored as it is. The zip is built one file at a time, so a school-sized download never needs one long step
// that would freeze the page, and the parts are joined only at the end (as a Blob in the browser, without copying).
// No dependencies. Nothing here is tied to the page.

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosDateTime(date) {
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { time, day };
}

export class ZipWriter {
  constructor(date = new Date()) {
    this.parts = [];
    this.entries = [];
    this.offset = 0;
    this.stamp = dosDateTime(date);
    this.encoder = new TextEncoder();
  }

  /** Add one file. path uses forward slashes; bytes is a Uint8Array. */
  add(path, bytes) {
    const name = this.encoder.encode(path);
    const crc = crc32(bytes);
    const header = new Uint8Array(30 + name.length);
    const v = new DataView(header.buffer);
    v.setUint32(0, 0x04034b50, true); // local file header
    v.setUint16(4, 20, true); // version needed
    v.setUint16(6, 0x0800, true); // names are UTF-8
    v.setUint16(8, 0, true); // stored
    v.setUint16(10, this.stamp.time, true);
    v.setUint16(12, this.stamp.day, true);
    v.setUint32(14, crc, true);
    v.setUint32(18, bytes.length, true);
    v.setUint32(22, bytes.length, true);
    v.setUint16(26, name.length, true);
    header.set(name, 30);
    this.entries.push({ name, crc, size: bytes.length, offset: this.offset });
    this.parts.push(header, bytes);
    this.offset += header.length + bytes.length;
    if (this.entries.length > 0xffff || this.offset > 0xffffffff) throw new Error('The download is too large for one zip file. Build it in smaller parts, for example one grade at a time.');
  }

  /** Close the zip. Returns the list of parts; join them with new Blob(parts) or concat(). */
  finish() {
    const start = this.offset;
    let size = 0;
    for (const e of this.entries) {
      const record = new Uint8Array(46 + e.name.length);
      const v = new DataView(record.buffer);
      v.setUint32(0, 0x02014b50, true); // central directory header
      v.setUint16(4, 20, true); // made by
      v.setUint16(6, 20, true); // version needed
      v.setUint16(8, 0x0800, true);
      v.setUint16(10, 0, true);
      v.setUint16(12, this.stamp.time, true);
      v.setUint16(14, this.stamp.day, true);
      v.setUint32(16, e.crc, true);
      v.setUint32(20, e.size, true);
      v.setUint32(24, e.size, true);
      v.setUint16(28, e.name.length, true);
      v.setUint32(42, e.offset, true);
      record.set(e.name, 46);
      this.parts.push(record);
      size += record.length;
    }
    const end = new Uint8Array(22);
    const v = new DataView(end.buffer);
    v.setUint32(0, 0x06054b50, true); // end of central directory
    v.setUint16(8, this.entries.length, true);
    v.setUint16(10, this.entries.length, true);
    v.setUint32(12, size, true);
    v.setUint32(16, start, true);
    this.parts.push(end);
    return this.parts;
  }
}

/** Join parts into one Uint8Array (for Node and the tests). */
export function concat(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
