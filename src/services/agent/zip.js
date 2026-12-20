'use strict';
const zlib = require('zlib');
/** Minimal ZIP writer. entries: [{ name, data: Buffer|string }] */
function zip(entries) {
  const parts = [], dir = []; let off = 0; const d = new Date(); const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  for (const e of entries) {
    const name = Buffer.from(e.name.replace(/\\/g, '/').replace(/^\/+/, '')), raw = Buffer.isBuffer(e.data) ? e.data : Buffer.from(String(e.data)); const def = zlib.deflateRawSync(raw); const store = def.length >= raw.length; const body = store ? raw : def;
    const h = Buffer.alloc(26); h.writeUInt16LE(20, 0); h.writeUInt16LE(0x800, 2); h.writeUInt16LE(store ? 0 : 8, 4); h.writeUInt16LE(time, 6); h.writeUInt16LE(date, 8); h.writeUInt32LE(zlib.crc32(raw), 10); h.writeUInt32LE(body.length, 14); h.writeUInt32LE(raw.length, 18); h.writeUInt16LE(name.length, 22);
    parts.push(Buffer.from([0x50, 0x4b, 3, 4]), h, name, body);
    const t = Buffer.alloc(14); t.writeUInt32LE(off, 10); dir.push(Buffer.from([0x50, 0x4b, 1, 2, 20, 0]), h, t, name); off += 30 + name.length + body.length;
  }
  const cd = Buffer.concat(dir), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, end]);
}
module.exports = { zip };
