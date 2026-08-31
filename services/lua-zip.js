/**
 * services/lua-zip.js
 * -----------------------------------------------------------------------------
 * Đóng gói nhiều file thành ZIP (method STORE, không nén) + CRC32 — PORT NGUYÊN
 * từ server 3002 để phone unzip GIỐNG HỆT (tương thích /lua/zip).
 */
'use strict';

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let j = 0; j < 8; j++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
  CRC_TABLE[i] = c;
}
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

/**
 * Cờ "general purpose bit flag" của ZIP, bit 11 (0x0800) = tên file mã hoá UTF-8.
 * Tên file ghi bằng UTF-8 mà KHÔNG bật cờ này thì trình giải nén hiểu là bảng mã cũ (CP437)
 * -> tên file/thư mục tiếng Việt bung ra thành chữ rác trên phone.
 */
const ZIP_UTF8 = 0x0800;

/** files: [{ name, data:Buffer }] -> Buffer ZIP (STORE). */
function buildZip(files) {
  const entries = [];
  let offset = 0;
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  for (const f of files) {
    const nameB = Buffer.from(f.name, 'utf8');
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(ZIP_UTF8, 6);     // cờ: tên file là UTF-8 (tiếng Việt không bị hỏng)
    header.writeUInt16LE(0, 8);            // STORE
    header.writeUInt16LE(dosTime, 10);
    header.writeUInt16LE(dosDate, 12);
    const crc = crc32(f.data);
    header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(f.data.length, 18);
    header.writeUInt32LE(f.data.length, 22);
    header.writeUInt16LE(nameB.length, 26);
    header.writeUInt16LE(0, 28);
    entries.push({ nameB, data: f.data, crc, offset, header });
    offset += 30 + nameB.length + f.data.length;
  }
  const cdBufs = [];
  for (const e of entries) {
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(ZIP_UTF8, 8);         // cờ UTF-8 (phải khớp với local header ở trên)
    cd.writeUInt16LE(0, 10);
    cd.writeUInt16LE(dosTime, 12);
    cd.writeUInt16LE(dosDate, 14);
    cd.writeUInt32LE(e.crc, 16);
    cd.writeUInt32LE(e.data.length, 20);
    cd.writeUInt32LE(e.data.length, 24);
    cd.writeUInt16LE(e.nameB.length, 28);
    cd.writeUInt16LE(0, 30);
    cd.writeUInt16LE(0, 32);
    cd.writeUInt16LE(0, 34);
    cd.writeUInt16LE(0, 36);
    cd.writeUInt32LE(0, 38);
    cd.writeUInt32LE(e.offset, 42);
    cdBufs.push(cd, e.nameB);
  }
  const cdData = Buffer.concat(cdBufs);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdData.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  const parts = [];
  for (const e of entries) { parts.push(e.header, e.nameB, e.data); }
  parts.push(cdData, eocd);
  return Buffer.concat(parts);
}

module.exports = { buildZip, crc32 };
