/**
 * services/lua-files.js
 * -----------------------------------------------------------------------------
 * KHO FILE LUA + GLOBAL LUA VERSION (đồng bộ cho phone).
 *
 * Nguyên tắc:
 *  - Duy trì MỘT "globalVersion" tổng cho toàn bộ kho .lua.
 *  - BẤT KỲ thay đổi nào (add/update/delete/rename/move/restore) -> tăng
 *    globalVersion ĐÚNG 1 lần (batch nhiều file -> vẫn 1 lần) + ghi History.
 *  - Phone chỉ cần check globalVersion; khác -> lấy manifest/changed-files rồi
 *    tải đúng file thay đổi (kèm sha256 để verify).
 *
 * Bảo mật:
 *  - MỌI đường dẫn đi qua safeRel(): chặn traversal (..), tuyệt đối, drive,
 *    NUL, và ép nằm trong ROOT. Ghi file bắt buộc đuôi .lua.
 *  - Thư mục .trash/ (khôi phục) là nội bộ, không cho thao tác trực tiếp.
 *
 * Metadata lưu database/lua-meta.json; cache trong RAM (1 tiến trình PM2) để
 * check version cực nhẹ (O(1)).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('../config/config');
const zip = require('./lua-zip');

const ROOT = config.paths.luaFiles;                          // kho .lua
const TRASH = path.join(ROOT, '.trash');                     // thùng rác (khôi phục)
const META = path.join(config.root, 'database', 'lua-meta.json');
const ROOT_ABS = path.resolve(ROOT);

const MAX_FILE = 4 * 1024 * 1024;   // 4MB / file .lua
const MAX_FILES = 5000;             // trần số file
const MAX_HISTORY = 1000;           // giữ lịch sử gần nhất

/* --------------------------- Lỗi có mã HTTP --------------------------- */
function err(msg, status) { const e = new Error(msg); e.status = status || 400; return e; }

/* ------------------------------ Tiện ích ------------------------------ */
function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }
function nowIso() { return new Date().toISOString(); }

/** Chuẩn hoá + kiểm tra đường dẫn tương đối AN TOÀN trong kho. */
function safeRel(p) {
  let s = String(p == null ? '' : p).trim().replace(/\\/g, '/');
  s = s.replace(/^\/+/, '');
  if (!s) throw err('Thiếu đường dẫn file.');
  if (s.includes('\0') || /^[a-zA-Z]:/.test(s)) throw err('Đường dẫn không hợp lệ.');
  const parts = s.split('/').filter((x) => x !== '' && x !== '.');
  if (parts.some((x) => x === '..')) throw err('Đường dẫn không hợp lệ (chứa "..").');
  if (parts[0] === '.trash') throw err('Đường dẫn không hợp lệ.');
  const rel = parts.join('/');
  if (rel.length > 400) throw err('Đường dẫn quá dài.');
  const abs = path.resolve(ROOT, rel);
  if (abs !== ROOT_ABS && !abs.startsWith(ROOT_ABS + path.sep)) throw err('Đường dẫn vượt ra ngoài kho.');
  return rel;
}
function absOf(rel) { return path.join(ROOT, rel); }
const ALLOW_EXT = /\.(lua|txt|json)$/i;   // giống 3002: .lua / .txt / .json
function ensureLuaName(rel) { if (!ALLOW_EXT.test(rel)) throw err('Chỉ chấp nhận file .lua / .txt / .json.'); return rel; }

/* --------------------------- Metadata (cache) ------------------------- */
let meta = null; // { globalVersion, files:{rel:{version,size,checksum,updatedAt}}, history:[], trash:[] }
let metaMtime = -1; // mtimeMs bản đã nạp -> tự nạp lại nếu file meta bị ghi ngoài tiến trình

function blankMeta() { return { globalVersion: 0, files: {}, history: [], trash: [], token: 'lua01', runLua: true }; }
function loadMeta() {
  try {
    const st = fs.statSync(META);
    if (meta && st.mtimeMs === metaMtime) return meta;      // cache còn mới
    const raw = JSON.parse(fs.readFileSync(META, 'utf8'));
    meta = {
      globalVersion: Number(raw.globalVersion) || 0,
      files: raw.files && typeof raw.files === 'object' ? raw.files : {},
      history: Array.isArray(raw.history) ? raw.history : [],
      trash: Array.isArray(raw.trash) ? raw.trash : [],
      token: typeof raw.token === 'string' ? raw.token : 'lua01',   // token tải (giống 3002)
      runLua: raw.runLua !== undefined ? !!raw.runLua : true,        // kill-switch /lua/run
    };
    metaMtime = st.mtimeMs;
  } catch (_) { if (!meta) meta = blankMeta(); }             // file chưa có -> mặc định
  return meta;
}
function saveMeta() {
  try { fs.mkdirSync(path.dirname(META), { recursive: true }); } catch (_) {}
  try {
    const tmp = META + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(meta, null, 2), 'utf8'); // ghi tạm + rename -> ATOMIC: crash/mất điện giữa chừng KHÔNG làm hỏng lua-meta.json
    fs.renameSync(tmp, META);
  } catch (_) {}
  try { metaMtime = fs.statSync(META).mtimeMs; } catch (_) {} // đánh dấu bản của chính mình -> không tự nạp lại thừa
}

/**
 * Ghi 1 lần thay đổi -> tăng globalVersion + thêm History.
 * changed: [{ path, action: 'add'|'update'|'delete' }]
 */
function commit(changed, user) {
  const m = loadMeta();
  m.globalVersion += 1;
  m.history.push({
    version: m.globalVersion,
    changedFiles: changed,
    createdAt: nowIso(),
    createdBy: String(user || 'system').slice(0, 60),
  });
  if (m.history.length > MAX_HISTORY) m.history = m.history.slice(-MAX_HISTORY);
  saveMeta();
  return m.globalVersion;
}

/* ------------------------------ Quét đĩa ------------------------------ */
/**
 * Quét kho. `known` = meta.files: file có size + mtime KHỚP bản đã ghi thì dùng lại checksum cũ,
 * KHÔNG đọc lại nội dung. Trước đây mỗi lần admin mở trang Lua là đọc + băm SHA-256 TOÀN BỘ kho
 * (đồng bộ, chặn event loop) — kho vài nghìn file là giật cả server. Nay chỉ tốn 1 stat/file.
 */
function walkDisk(known) {
  const out = [];
  function rec(dirAbs, prefix) {
    let ents = [];
    try { ents = fs.readdirSync(dirAbs, { withFileTypes: true }); } catch (_) { return; }
    for (const e of ents) {
      if (e.name === '.trash') continue;
      const rel = prefix ? prefix + '/' + e.name : e.name;
      const abs = path.join(dirAbs, e.name);
      if (e.isDirectory()) rec(abs, rel);
      else if (e.isFile() && ALLOW_EXT.test(e.name)) {
        try {
          const st = fs.statSync(abs);
          const cur = known && known[rel];
          if (cur && cur.checksum && cur.size === st.size && cur.mtimeMs === st.mtimeMs) {
            out.push({ rel, size: cur.size, checksum: cur.checksum, mtimeMs: st.mtimeMs });
            continue;
          }
          const buf = fs.readFileSync(abs);
          out.push({ rel, size: buf.length, checksum: sha256(buf), mtimeMs: st.mtimeMs });
        } catch (_) {}
      }
    }
  }
  rec(ROOT, '');
  return out;
}

/**
 * Đồng bộ metadata với đĩa (bắt cả file thả tay ngoài UI). Nếu có chênh lệch ->
 * commit 1 lần (add/update/delete). Chỉ gọi ở thao tác admin (list), KHÔNG gọi
 * ở version() để giữ check version cực nhẹ.
 */
function reconcile(user) {
  const m = loadMeta();
  const disk = walkDisk(m.files);
  const diskMap = {}; disk.forEach((d) => { diskMap[d.rel] = d; });
  const changed = [];
  let touched = false;   // chỉ ghi thêm mtime (không đổi nội dung) -> lưu meta nhưng KHÔNG tăng version
  // add / update
  for (const d of disk) {
    const cur = m.files[d.rel];
    if (!cur) { m.files[d.rel] = { version: 1, size: d.size, checksum: d.checksum, mtimeMs: d.mtimeMs, updatedAt: nowIso() }; changed.push({ path: d.rel, action: 'add' }); }
    else if (cur.checksum !== d.checksum) { m.files[d.rel] = { version: (cur.version || 0) + 1, size: d.size, checksum: d.checksum, mtimeMs: d.mtimeMs, updatedAt: nowIso() }; changed.push({ path: d.rel, action: 'update' }); }
    else if (cur.mtimeMs !== d.mtimeMs || cur.size !== d.size) { cur.mtimeMs = d.mtimeMs; cur.size = d.size; touched = true; }
  }
  // delete (có trong meta nhưng mất trên đĩa)
  for (const rel of Object.keys(m.files)) {
    if (!diskMap[rel]) { delete m.files[rel]; changed.push({ path: rel, action: 'delete' }); }
  }
  if (changed.length) commit(changed, user || 'system');
  else if (touched) saveMeta();
  return m;
}

/* ------------------------------ Đọc trạng thái ------------------------ */
function getVersion() { return loadMeta().globalVersion; }

function fileEntry(rel) {
  const f = loadMeta().files[rel];
  if (!f) return null;
  return { name: rel.split('/').pop(), path: rel, version: f.version, size: f.size, checksum: f.checksum, updatedAt: f.updatedAt };
}

function getManifest() {
  const m = loadMeta();
  const files = Object.keys(m.files).sort().map((rel) => fileEntry(rel));
  return { version: m.globalVersion, files };
}

/** Danh sách file thay đổi kể từ 1 version (dùng History). Không đủ dữ liệu -> full. */
function getChangesSince(sinceVersion) {
  const m = loadMeta();
  const v = m.globalVersion;
  const since = Number.isInteger(sinceVersion) ? sinceVersion : null;
  const full = () => Object.keys(m.files).sort().map((rel) => Object.assign(fileEntry(rel), { action: 'updated' }));

  if (since === null) return { updateAvailable: true, currentVersion: v, changedFiles: full() };
  if (since >= v) return { updateAvailable: false, currentVersion: v, changedFiles: [] };

  const earliest = m.history.length ? m.history[0].version : v + 1;
  if (since < earliest - 1) return { updateAvailable: true, currentVersion: v, changedFiles: full(), fullResync: true };

  // gộp thay đổi theo path (action mới nhất thắng)
  const lastAction = {};
  for (const h of m.history) {
    if (h.version <= since) continue;
    for (const cf of (h.changedFiles || [])) lastAction[cf.path] = cf.action;
  }
  const changedFiles = [];
  for (const rel of Object.keys(lastAction)) {
    const act = lastAction[rel];
    if (act === 'delete' || !m.files[rel]) changedFiles.push({ path: rel, name: rel.split('/').pop(), action: 'deleted' });
    else changedFiles.push(Object.assign(fileEntry(rel), { action: 'updated' }));
  }
  changedFiles.sort((a, b) => a.path.localeCompare(b.path));
  return { updateAvailable: true, currentVersion: v, changedFiles };
}

function getHistory(limit) {
  const m = loadMeta();
  const n = Math.min(Math.max(1, Number(limit) || 100), MAX_HISTORY);
  return m.history.slice(-n).reverse();
}

function stats() {
  const m = loadMeta();
  let total = 0; const keys = Object.keys(m.files);
  keys.forEach((k) => { total += (m.files[k].size || 0); });
  return { version: m.globalVersion, fileCount: keys.length, totalSize: total, trashCount: m.trash.length, historyCount: m.history.length };
}

/* ------------------------------ Đọc file ------------------------------ */
/** Nội dung 1 file để tải/sửa. Trả { path, content(Buffer), size, checksum } hoặc null. */
function readFile(p) {
  const rel = ensureLuaName(safeRel(p));
  const abs = absOf(rel);
  let buf; try { buf = fs.readFileSync(abs); } catch (_) { return null; }
  return { path: rel, name: rel.split('/').pop(), content: buf, size: buf.length, checksum: sha256(buf) };
}

/** Đường dẫn thật + stat (để STREAM tải xuống, không nạp cả file vào RAM). Null nếu không có. */
function filePath(p) {
  const rel = ensureLuaName(safeRel(p));
  const abs = absOf(rel);
  try { const st = fs.statSync(abs); if (!st.isFile()) return null; return { path: rel, name: rel.split('/').pop(), abs, size: st.size, mtime: st.mtime }; }
  catch (_) { return null; }
}

/** Tải cả folder: [{path, content(string), size, checksum}]. */
function readFolder(folder) {
  const m = loadMeta();
  let prefix = '';
  if (folder != null && String(folder).trim() !== '') { prefix = safeRel(folder).replace(/\/+$/, '') + '/'; }
  const out = [];
  for (const rel of Object.keys(m.files).sort()) {
    if (prefix && !(rel + '').startsWith(prefix)) continue;
    const r = readFile(rel);
    if (r) out.push({ path: r.path, content: r.content.toString('utf8'), size: r.size, checksum: r.checksum });
  }
  return out;
}

/* ------------------------------ Mutations ----------------------------- */
/**
 * Chuẩn hoá nội dung trước khi ghi -> tiếng Việt luôn nhất quán:
 *  - Bỏ BOM đầu file: Lua coi BOM là ký tự lạ, dòng 1 có "--" cũng thành lỗi cú pháp.
 *  - Chuẩn hoá Unicode về NFC: "ế" phải là 1 ký tự, không phải "e" + dấu rời (NFD).
 *    Không làm bước này thì cùng 1 chữ nhưng máy Mac (NFD) và Windows (NFC) ra checksum
 *    khác nhau, tìm kiếm không khớp, và độ dài file lệch nhau.
 */
/* Sửa chữ Việt bị "mã hoá 2 lần" (mojibake).
 * Bên đẩy code lên đọc file UTF-8 nhưng hiểu nhầm là cp1252 rồi mã hoá lại thành UTF-8:
 *   "Kéo xuống"  ->  "KÃ©o xuá»‘ng"      "BẢN TỐI ƯU" -> "Báº¢N Tá»I Æ¯U"
 * Chuỗi nhận được VẪN là UTF-8 hợp lệ nên không có cách nào chặn ở tầng HTTP — phải sửa ở đây.
 * Cách sửa = làm ngược lại: mỗi ký tự về đúng byte cp1252, rồi giải mã UTF-8 NGHIÊM NGẶT.
 * CHỈ nhận kết quả khi giải mã trót lọt; sai một byte là bỏ, trả nguyên văn -> không bao giờ
 * làm hỏng file vốn đang đúng. */
const CP1252_BACK = { 0x20AC: 0x80, 0x201A: 0x82, 0x0192: 0x83, 0x201E: 0x84, 0x2026: 0x85,
  0x2020: 0x86, 0x2021: 0x87, 0x02C6: 0x88, 0x2030: 0x89, 0x0160: 0x8A, 0x2039: 0x8B,
  0x0152: 0x8C, 0x017D: 0x8E, 0x2018: 0x91, 0x2019: 0x92, 0x201C: 0x93, 0x201D: 0x94,
  0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02DC: 0x98, 0x2122: 0x99, 0x0161: 0x9A,
  0x203A: 0x9B, 0x0153: 0x9C, 0x017E: 0x9E, 0x0178: 0x9F };
// Dấu hiệu mojibake: những cụm CHỈ xuất hiện khi UTF-8 bị đọc nhầm thành cp1252/latin1.
const MOJI_RE = /Ã[\u0080-\u00BF]|Â[\u00A0-\u00BF]|â€|áº|á»|Æ°|Ä‘/;

function unmojibake(t) {
  // Lặp tối đa 3 lần: có file bị mã hoá nhầm nhiều tầng (push đi push lại).
  for (let i = 0; i < 3 && MOJI_RE.test(t); i++) {
    const bytes = Buffer.alloc(t.length);
    let ok = true;
    for (let j = 0; j < t.length; j++) {
      const cp = t.charCodeAt(j);
      if (cp <= 0xFF) bytes[j] = cp;
      else if (CP1252_BACK[cp] != null) bytes[j] = CP1252_BACK[cp];
      else { ok = false; break; }              // ký tự không thuộc cp1252 -> KHÔNG phải mojibake
    }
    if (!ok) break;
    let dec;
    try { dec = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch (_) { break; }                       // không giải mã được -> chữ vốn đã đúng, để yên
    if (dec === t) break;
    t = dec;
  }
  return t;
}

/* Giải mã BYTE THÔ của file .lua -> chuỗi. Dùng cho đường push gửi raw bytes:
 * byte tới server còn NGUYÊN nên ở đây mới đủ thông tin để đoán bảng mã cho đúng.
 * Thứ tự: BOM -> UTF-8 nghiêm ngặt -> windows-1258 (bảng mã tiếng Việt cũ) -> windows-1252.
 * Trả { text, enc } để báo lại cho bên gửi biết file của họ đang là bảng mã gì. */
function decodeBytes(buf) {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf || []);
  const dec = (enc, bytes, fatal) => new TextDecoder(enc, { fatal: !!fatal }).decode(bytes);
  if (b.length >= 3 && b[0] === 0xEF && b[1] === 0xBB && b[2] === 0xBF) return { text: dec("utf-8", b.subarray(3)), enc: "utf-8-bom" };
  if (b.length >= 2 && b[0] === 0xFF && b[1] === 0xFE) return { text: dec("utf-16le", b.subarray(2)), enc: "utf-16le" };
  if (b.length >= 2 && b[0] === 0xFE && b[1] === 0xFF) return { text: dec("utf-16be", b.subarray(2)), enc: "utf-16be" };
  try { return { text: dec("utf-8", b, true), enc: "utf-8" }; } catch (_) {}   // fatal -> sai 1 byte là ném
  for (const enc of ["windows-1258", "windows-1252"]) {
    try { return { text: dec(enc, b, true), enc }; } catch (_) {}
  }
  return { text: dec("utf-8", b), enc: "utf-8-loi" };            // đành chịu, byte hỏng thành �
}
function normText(s) {
  let t = s == null ? '' : String(s);
  t = t.replace(/^\uFEFF/, '');   // BOM: dùng mã thoát cho rõ, tránh ký tự vô hình trong source
  t = unmojibake(t);              // sửa chữ Việt hỏng TRƯỚC khi chuẩn hoá + tính checksum
  try { t = t.normalize('NFC'); } catch (_) {}   // môi trường cũ không có normalize -> giữ nguyên
  return t;
}

/** Tạo/cập nhật 1 file .lua. */
function writeFile(p, content, user) {
  const m = loadMeta();
  const rel = ensureLuaName(safeRel(p));
  const buf = Buffer.from(normText(content), 'utf8');
  if (buf.length > MAX_FILE) throw err('File .lua vượt quá 4MB.', 413);
  const isNew = !m.files[rel];
  if (isNew && Object.keys(m.files).length >= MAX_FILES) throw err('Vượt quá số file tối đa.', 413);
  try { fs.mkdirSync(path.dirname(absOf(rel)), { recursive: true }); } catch (_) {}
  fs.writeFileSync(absOf(rel), buf);
  const prev = m.files[rel];
  m.files[rel] = { version: prev ? (prev.version || 0) + 1 : 1, size: buf.length, checksum: sha256(buf), updatedAt: nowIso() };
  const version = commit([{ path: rel, action: isNew ? 'add' : 'update' }], user);
  return { path: rel, action: isNew ? 'add' : 'update', version, file: fileEntry(rel) };
}

/** Ghi nhiều file trong 1 batch -> chỉ tăng version 1 lần. */
function batchWrite(items, user) {
  const m = loadMeta();
  if (!Array.isArray(items) || !items.length) throw err('Không có file để ghi.');
  const changed = [];
  for (const it of items) {
    const rel = ensureLuaName(safeRel(it.path));
    const buf = Buffer.from(normText(it.content), 'utf8');
    if (buf.length > MAX_FILE) throw err('File ' + rel + ' vượt quá 4MB.', 413);
    const isNew = !m.files[rel];
    try { fs.mkdirSync(path.dirname(absOf(rel)), { recursive: true }); } catch (_) {}
    fs.writeFileSync(absOf(rel), buf);
    const prev = m.files[rel];
    m.files[rel] = { version: prev ? (prev.version || 0) + 1 : 1, size: buf.length, checksum: sha256(buf), updatedAt: nowIso() };
    changed.push({ path: rel, action: isNew ? 'add' : 'update' });
  }
  const version = commit(changed, user);
  return { version, changed };
}

/** Đưa 1 file vào thùng rác (nội bộ, KHÔNG commit — người gọi tự commit). */
function trashOne(m, rel, user) {
  const f = m.files[rel];
  const id = 't_' + crypto.randomBytes(6).toString('hex');
  const storedAs = path.join('.trash', id, rel);
  try { fs.mkdirSync(path.dirname(path.join(ROOT, storedAs)), { recursive: true }); } catch (_) {}
  fs.renameSync(absOf(rel), path.join(ROOT, storedAs));
  m.trash.push({ id, path: rel, size: f.size, checksum: f.checksum, deletedAt: nowIso(), storedAs, deletedBy: String(user || 'system').slice(0, 60) });
  delete m.files[rel];
  return id;
}

/** Xoá file -> đưa vào thùng rác (khôi phục được). */
function deleteFile(p, user) {
  const m = loadMeta();
  const rel = safeRel(p);
  if (!m.files[rel]) throw err('File không tồn tại.', 404);
  let id; try { id = trashOne(m, rel, user); } catch (e) { throw err('Không xoá được file.', 500); }
  const version = commit([{ path: rel, action: 'delete' }], user);
  return { path: rel, trashId: id, version };
}

/* ------------------------------ Thư mục ------------------------------- */
/** Danh sách thư mục (gồm cả thư mục RỖNG trên đĩa). */
function listFolders() {
  const set = new Set();
  Object.keys(loadMeta().files).forEach((rel) => { const p = rel.split('/'); for (let i = 1; i < p.length; i++) set.add(p.slice(0, i).join('/')); });
  (function rec(dirAbs, prefix) {
    let ents = []; try { ents = fs.readdirSync(dirAbs, { withFileTypes: true }); } catch (_) { return; }
    for (const e of ents) { if (e.name === '.trash' || !e.isDirectory()) continue; const rel = prefix ? prefix + '/' + e.name : e.name; set.add(rel); rec(path.join(dirAbs, e.name), rel); }
  })(ROOT, '');
  return [...set].sort();
}

/** Tạo thư mục rỗng (không tăng version — chưa có file). */
function createFolder(p) {
  const rel = safeRel(p);
  if (ALLOW_EXT.test(rel)) throw err('Tên thư mục không được có đuôi file.');
  try { fs.mkdirSync(absOf(rel), { recursive: true }); } catch (e) { throw err('Không tạo được thư mục.', 500); }
  return { folder: rel };
}

/** Xoá cả thư mục: mọi file bên trong vào thùng rác (commit 1 lần) rồi xoá cây thư mục. */
function deleteFolder(p, user) {
  const m = loadMeta();
  const rel = safeRel(p);
  const prefix = rel + '/';
  const victims = Object.keys(m.files).filter((f) => f === rel || f.startsWith(prefix));
  const changed = [];
  for (const f of victims) { try { trashOne(m, f, user); changed.push({ path: f, action: 'delete' }); } catch (_) {} }
  try { fs.rmSync(absOf(rel), { recursive: true, force: true }); } catch (_) {}
  const version = changed.length ? commit(changed, user) : getVersion();
  return { folder: rel, deleted: changed.length, version };
}

/** Đổi tên / di chuyển cả thư mục (mọi file bên trong đổi path, commit 1 lần). */
function renameFolder(from, to, user) {
  const m = loadMeta();
  const relFrom = safeRel(from), relTo = safeRel(to);
  if (ALLOW_EXT.test(relTo)) throw err('Tên thư mục không được có đuôi file.');
  if (relFrom === relTo) return { from: relFrom, to: relTo, moved: 0, version: getVersion() };
  if (fs.existsSync(absOf(relTo))) throw err('Thư mục đích đã tồn tại.', 409);
  const prefix = relFrom + '/';
  const movers = Object.keys(m.files).filter((f) => f === relFrom || f.startsWith(prefix));
  try { fs.mkdirSync(path.dirname(absOf(relTo)), { recursive: true }); } catch (_) {}
  try { fs.renameSync(absOf(relFrom), absOf(relTo)); } catch (e) { throw err('Không di chuyển được thư mục.', 500); }
  const changed = [];
  for (const f of movers) {
    const nf = relTo + f.slice(relFrom.length);
    m.files[nf] = { version: 1, size: m.files[f].size, checksum: m.files[f].checksum, updatedAt: nowIso() };
    delete m.files[f];
    changed.push({ path: f, action: 'delete' }, { path: nf, action: 'add' });
  }
  const version = changed.length ? commit(changed, user) : getVersion();
  return { from: relFrom, to: relTo, moved: movers.length, version };
}

/** Đổi tên / di chuyển file (= xoá path cũ + thêm path mới). */
function renameFile(from, to, user) {
  const m = loadMeta();
  const relFrom = safeRel(from);
  const relTo = ensureLuaName(safeRel(to));
  if (!m.files[relFrom]) throw err('File nguồn không tồn tại.', 404);
  if (m.files[relTo]) throw err('File đích đã tồn tại.', 409);
  try { fs.mkdirSync(path.dirname(absOf(relTo)), { recursive: true }); } catch (_) {}
  try { fs.renameSync(absOf(relFrom), absOf(relTo)); } catch (e) { throw err('Không di chuyển được file.', 500); }
  const f = m.files[relFrom];
  m.files[relTo] = { version: 1, size: f.size, checksum: f.checksum, updatedAt: nowIso() };
  delete m.files[relFrom];
  const version = commit([{ path: relFrom, action: 'delete' }, { path: relTo, action: 'add' }], user);
  return { from: relFrom, to: relTo, version };
}

/** Khôi phục file từ thùng rác theo trashId. */
function restoreFile(trashId, user) {
  const m = loadMeta();
  const idx = m.trash.findIndex((t) => t.id === String(trashId));
  if (idx < 0) throw err('Không tìm thấy mục trong thùng rác.', 404);
  const t = m.trash[idx];
  const rel = safeRel(t.path);
  if (m.files[rel]) throw err('Đã tồn tại file cùng đường dẫn — không thể khôi phục đè.', 409);
  try { fs.mkdirSync(path.dirname(absOf(rel)), { recursive: true }); } catch (_) {}
  try { fs.renameSync(path.join(ROOT, t.storedAs), absOf(rel)); } catch (e) { throw err('Không khôi phục được file.', 500); }
  let buf; try { buf = fs.readFileSync(absOf(rel)); } catch (_) { buf = Buffer.from(''); }
  m.files[rel] = { version: 1, size: buf.length, checksum: sha256(buf), updatedAt: nowIso() };
  m.trash.splice(idx, 1);
  const version = commit([{ path: rel, action: 'add' }], user);
  return { path: rel, version };
}

/** Xoá vật lý 1 mục thùng rác (cả thư mục .trash/<id>). */
function purgeStored(t) {
  try { fs.rmSync(path.join(TRASH, t.id), { recursive: true, force: true }); }
  catch (_) { try { fs.rmSync(path.join(ROOT, t.storedAs), { force: true }); } catch (__) {} }
}

/** Xoá VĨNH VIỄN 1 mục trong thùng rác theo trashId — KHÔNG khôi phục lại được. */
function purgeTrash(trashId) {
  const m = loadMeta();
  const idx = m.trash.findIndex((t) => t.id === String(trashId));
  if (idx < 0) throw err('Không tìm thấy mục trong thùng rác.', 404);
  const t = m.trash[idx];
  purgeStored(t);
  m.trash.splice(idx, 1);
  saveMeta();                       // xoá thùng rác không đổi Global Version (file đã rời kho từ trước)
  return { id: t.id, path: t.path };
}

/** Xoá VĨNH VIỄN toàn bộ thùng rác. */
function emptyTrash() {
  const m = loadMeta();
  const count = m.trash.length;
  for (const t of m.trash) purgeStored(t);
  m.trash = [];
  saveMeta();
  return { count };
}

function listTrash() { return loadMeta().trash.slice().reverse(); }

/* --------------------- Cấu hình phân phối (tương thích 3002) --------------------- */
function getToken() { return loadMeta().token || ''; }
function setToken(v) { const m = loadMeta(); m.token = String(v == null ? '' : v).replace(/[\r\n]/g, '').slice(0, 120); saveMeta(); return m.token; }
function getRunLua() { return !!loadMeta().runLua; }
function setRunLua(v) { const m = loadMeta(); m.runLua = !!v; saveMeta(); return m.runLua; }

/** Danh sách file phẳng cho /lua/all (name = đường dẫn trong kho). */
function filesList() {
  const m = loadMeta();
  return Object.keys(m.files).sort().map((rel) => ({ name: rel, size: m.files[rel].size, checksum: m.files[rel].checksum, token_required: !!m.token }));
}

/** Đóng gói TẤT CẢ file thành ZIP (STORE) — cho /lua/zip. */
function zipAll() {
  const m = loadMeta();
  const files = [];
  for (const rel of Object.keys(m.files).sort()) {
    try { files.push({ name: rel, data: fs.readFileSync(absOf(rel)) }); } catch (_) {}
  }
  return zip.buildZip(files);
}

/** Đóng gói file trong 1 folder thành ZIP (STORE); folder rỗng = toàn bộ kho — cho /lua/zip?folder=. */
function zipFolder(folder) {
  const m = loadMeta();
  let prefix = '';
  if (folder != null && String(folder).trim() !== '') prefix = safeRel(folder).replace(/\/+$/, '') + '/';
  const rels = Object.keys(m.files).filter((rel) => !prefix || rel.startsWith(prefix)).sort();
  if (!rels.length) throw err('Thư mục trống hoặc không tồn tại.', 404);
  const files = [];
  for (const rel of rels) { try { files.push({ name: rel, data: fs.readFileSync(absOf(rel)) }); } catch (_) {} }
  return { buf: zip.buildZip(files), count: files.length };
}

module.exports = {
  unmojibake, normText, decodeBytes,   // xuất để kiểm thử được
  ROOT, safeRel,
  getVersion, getManifest, getChangesSince, getHistory, stats, fileEntry,
  readFile, readFolder,
  reconcile, writeFile, batchWrite, deleteFile, renameFile, restoreFile, listTrash, purgeTrash, emptyTrash,
  listFolders, createFolder, deleteFolder, renameFolder, filePath,
  getToken, setToken, getRunLua, setRunLua, filesList, zipAll, zipFolder,
};
