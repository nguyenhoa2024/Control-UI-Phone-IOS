/**
 * controllers/luaController.js
 * -----------------------------------------------------------------------------
 * API Kho Lua + Global Lua Version.
 *  - PHONE (X-API-Key): version / manifest / download / download-all / sync
 *      -> chỉ ĐỌC. Check version cực nhẹ, chỉ tải file thực sự thay đổi.
 *  - ADMIN (đăng nhập trình duyệt): list / read / save / delete / rename /
 *      restore / history -> mọi thay đổi tự tăng Global Version.
 */
'use strict';

const fs = require('fs');
const lua = require('../services/lua-files');
const apikeys = require('../services/apikeys');
const logger = require('../services/logger');

function fail(res, e) {
  const status = (e && e.status) || 500;
  return res.status(status).json({ ok: false, error: (e && e.message) || 'Lỗi máy chủ.' });
}
function who(req) { return (req.admin && (req.admin.username || req.admin.via)) || 'system'; }
function intParam(v) { const n = parseInt(v, 10); return Number.isInteger(n) ? n : null; }

/* ============================ PHONE (API KEY) ============================ */

/** GET /api/lua/version[?version=N] — cực nhẹ: chỉ trả Global Version. */
function version(req, res) {
  const v = lua.getVersion();
  const since = intParam(req.query.version);
  if (since !== null) return res.json({ ok: true, version: v, updateAvailable: since !== v });
  return res.json({ ok: true, version: v });
}

/** GET /api/lua/manifest[?version=N] — không version: full; có version: file thay đổi. */
function manifest(req, res) {
  const since = intParam(req.query.version);
  if (since !== null) {
    const r = lua.getChangesSince(since);
    return res.json(Object.assign({ ok: true }, r));
  }
  const m = lua.getManifest();
  return res.json({ ok: true, version: m.version, files: m.files });
}

/**
 * GET /api/lua/download?path=Scripts/main.lua — TẢI FILE VỀ MÁY (stream từ đĩa).
 * Cơ chế giống /lua/download bên 3002: octet-stream + attachment + Content-Length +
 * Last-Modified, pipe thẳng file (không nạp cả file vào RAM). Thêm ?inline=1 để xem thẳng.
 */
function download(req, res) {
  let info;
  try { info = lua.filePath(req.query.path); } catch (e) { return fail(res, e); }
  if (!info) return res.status(404).json({ ok: false, error: 'File không tồn tại.' });
  const meta = lua.fileEntry(info.path);
  const safeName = info.name.replace(/[\r\n"\\]/g, '');
  const disp = String(req.query.inline || '') === '1' ? 'inline' : 'attachment';
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', disp + "; filename=\"" + safeName + "\"; filename*=UTF-8''" + encodeURIComponent(info.name));
  res.setHeader('Content-Length', info.size);
  res.setHeader('Last-Modified', info.mtime.toUTCString());
  res.setHeader('X-Lua-Version', lua.getVersion());
  if (meta) { res.setHeader('X-Lua-Checksum', meta.checksum); res.setHeader('X-Lua-File-Version', meta.version); } // checksum lấy từ meta -> khỏi hash lại
  res.setHeader('X-Content-Type-Options', 'nosniff');
  fs.createReadStream(info.abs)
    .on('error', () => { if (!res.headersSent) res.status(500); res.end(); })
    .pipe(res);
}

/** GET /api/lua/download-all[?folder=Scripts] — tải nhiều file (JSON). */
function downloadAll(req, res) {
  try {
    const files = lua.readFolder(req.query.folder);
    return res.json({ ok: true, version: lua.getVersion(), count: files.length, files });
  } catch (e) { return fail(res, e); }
}

/**
 * POST /api/lua/sync — thông minh: phone gửi { version, have:[{path,checksum}] }.
 * Trả về ĐÚNG file cần tải (bỏ file phone đã có đúng checksum) + file cần xoá.
 */
function sync(req, res) {
  try {
    const body = req.body || {};
    const since = intParam(body.version);
    const r = lua.getChangesSince(since);
    const have = {};
    if (Array.isArray(body.have)) body.have.forEach((h) => { if (h && h.path) have[String(h.path)] = String(h.checksum || ''); });
    const changedFiles = [];
    const deleted = [];
    for (const cf of r.changedFiles) {
      if (cf.action === 'deleted') { deleted.push(cf.path); continue; }
      if (have[cf.path] && have[cf.path] === cf.checksum) continue; // phone đã có bản đúng -> bỏ qua
      changedFiles.push(cf);
    }
    return res.json({ ok: true, version: r.currentVersion, updateAvailable: r.updateAvailable, changedFiles, deleted });
  } catch (e) { return fail(res, e); }
}

/**
 * GET /api/lua/zip?folder=Scripts — zip 1 folder (rỗng = cả kho) và ép tải về.
 * Gắn ?token= vào link là tải thẳng trên trình duyệt (Content-Disposition: attachment).
 */
function zip(req, res) {
  try {
    const folder = (req.query.folder || '').toString();
    const { buf } = lua.zipFolder(folder);
    const base = (folder.replace(/^\/+|\/+$/g, '').replace(/[\\/]/g, '_') || 'lua-files').replace(/[\r\n"]/g, '');
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="' + base + '.zip"');
    res.setHeader('Content-Length', buf.length);
    res.setHeader('X-Lua-Version', lua.getVersion());
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.end(buf);
  } catch (e) { return fail(res, e); }
}

/* ============================== ADMIN (WEB) ============================== */

/** GET /api/lua/list — cây file + thư mục + version + thùng rác (đồng bộ đĩa). */
function list(req, res) {
  try {
    lua.reconcile(who(req));                 // bắt cả file thả tay ngoài UI
    const m = lua.getManifest();
    return res.json({ ok: true, version: m.version, files: m.files, folders: lua.listFolders(), trash: lua.listTrash(), stats: lua.stats() });
  } catch (e) { return fail(res, e); }
}

/** POST /api/lua/folder { path } — tạo thư mục rỗng. */
function folderCreate(req, res) {
  try {
    const r = lua.createFolder((req.body || {}).path);
    logger.info('lua_folder_create', { folder: r.folder, by: who(req) }).catch(() => {});
    return res.json({ ok: true, folder: r.folder });
  } catch (e) { return fail(res, e); }
}

/** POST /api/lua/folder-delete { path } — xoá cả thư mục (file -> thùng rác). */
function folderDelete(req, res) {
  try {
    const r = lua.deleteFolder((req.body || {}).path, who(req));
    logger.info('lua_folder_delete', { folder: r.folder, deleted: r.deleted, version: r.version, by: who(req) }).catch(() => {});
    return res.json({ ok: true, folder: r.folder, deleted: r.deleted, version: r.version });
  } catch (e) { return fail(res, e); }
}

/** POST /api/lua/folder-rename { from, to } — đổi tên / di chuyển cả thư mục. */
function folderRename(req, res) {
  try {
    const { from, to } = req.body || {};
    const r = lua.renameFolder(from, to, who(req));
    logger.info('lua_folder_rename', { from: r.from, to: r.to, moved: r.moved, version: r.version, by: who(req) }).catch(() => {});
    return res.json({ ok: true, from: r.from, to: r.to, moved: r.moved, version: r.version });
  } catch (e) { return fail(res, e); }
}

/** GET /api/lua/file?path=... — đọc nội dung để sửa. */
function read(req, res) {
  try {
    const f = lua.readFile(req.query.path);
    if (!f) return res.status(404).json({ ok: false, error: 'File không tồn tại.' });
    const meta = lua.fileEntry(f.path) || {};
    return res.json({ ok: true, file: { path: f.path, name: f.name, content: f.content.toString('utf8'), size: f.size, checksum: f.checksum, version: meta.version } });
  } catch (e) { return fail(res, e); }
}

/** POST /api/lua/save { path, content } — tạo/cập nhật. */
function save(req, res) {
  try {
    const { path: p, content } = req.body || {};
    const r = lua.writeFile(p, content, who(req));
    logger.info('lua_save', { path: r.path, action: r.action, version: r.version, by: who(req) }).catch(() => {});
    return res.json({ ok: true, version: r.version, action: r.action, file: r.file });
  } catch (e) { return fail(res, e); }
}

/** POST /api/lua/save-batch { files:[{path,content}] } — batch (tăng version 1 lần). */
function saveBatch(req, res) {
  try {
    const r = lua.batchWrite((req.body || {}).files, who(req));
    logger.info('lua_save_batch', { count: r.changed.length, version: r.version, by: who(req) }).catch(() => {});
    return res.json({ ok: true, version: r.version, changed: r.changed });
  } catch (e) { return fail(res, e); }
}

/**
 * POST /api/lua/upload-file { folder?, name, content } — POST 1 file .lua/.txt/.json lên server,
 * gán vào folder ĐÃ CÓ (bỏ folder = gốc). Tự tăng Global Version.
 */
function uploadFile(req, res) {
  try {
    // 2 kiểu body:
    //  · RAW BYTES (Content-Type khác application/json) -> tên file lấy từ query/header.
    //    Byte tới đây còn NGUYÊN VẸN nên server tự đoán bảng mã -> chữ Việt không thể hỏng.
    //  · JSON { name, folder, content } -> giữ nguyên cho client cũ (normText vẫn tự sửa mojibake).
    const raw = Buffer.isBuffer(req.body) ? req.body : null;
    let b = raw ? {} : (req.body || {});
    let enc = null;
    if (raw) {
      const q = req.query || {};
      b = { name: q.name || req.get('X-Lua-Name') || '', folder: q.folder || req.get('X-Lua-Folder') || '' };
      // Bên gửi kèm SHA-256 của file gốc -> đối chiếu, sai là chặn luôn chứ không ghi file hỏng.
      const want = String(req.get('X-Lua-Sha256') || '').trim().toLowerCase();
      if (want) {
        const got = require('crypto').createHash('sha256').update(raw).digest('hex');
        if (got !== want) return res.status(400).json({ ok: false, error: 'Checksum không khớp (file hỏng trên đường truyền).', expected: want, got });
      }
      const d = lua.decodeBytes(raw);
      b.content = d.text; enc = d.enc;
    }
    const name = String(b.name || '').trim().replace(/^\/+|\/+$/g, '');
    if (!name || name.includes('/')) return res.status(400).json({ ok: false, error: 'Thiếu/sai "name" (chỉ tên file, không kèm đường dẫn).' });
    const folder = String(b.folder || '').trim().replace(/^\/+|\/+$/g, '');
    if (folder && !lua.listFolders().includes(folder)) return res.status(404).json({ ok: false, error: 'Folder không tồn tại: ' + folder });
    const r = lua.writeFile(folder ? folder + '/' + name : name, b.content, who(req));
    logger.info('lua_upload', { path: r.path, action: r.action, version: r.version, by: who(req) }).catch(() => {});
    return res.json({ ok: true, path: r.path, action: r.action, version: r.version, file: r.file, encoding: enc || 'json' });
  } catch (e) { return fail(res, e); }
}

/** POST /api/lua/delete { path }. */
function remove(req, res) {
  try {
    const r = lua.deleteFile((req.body || {}).path, who(req));
    logger.info('lua_delete', { path: r.path, version: r.version, by: who(req) }).catch(() => {});
    return res.json({ ok: true, version: r.version, trashId: r.trashId });
  } catch (e) { return fail(res, e); }
}

/** POST /api/lua/rename { from, to }. */
function rename(req, res) {
  try {
    const { from, to } = req.body || {};
    const r = lua.renameFile(from, to, who(req));
    logger.info('lua_rename', { from: r.from, to: r.to, version: r.version, by: who(req) }).catch(() => {});
    return res.json({ ok: true, version: r.version, from: r.from, to: r.to });
  } catch (e) { return fail(res, e); }
}

/** POST /api/lua/restore { trashId }. */
function restore(req, res) {
  try {
    const r = lua.restoreFile((req.body || {}).trashId, who(req));
    logger.info('lua_restore', { path: r.path, version: r.version, by: who(req) }).catch(() => {});
    return res.json({ ok: true, version: r.version, path: r.path });
  } catch (e) { return fail(res, e); }
}

/** POST /api/lua/trash-purge { trashId } — xoá vĩnh viễn 1 mục thùng rác. */
function trashPurge(req, res) {
  try {
    const r = lua.purgeTrash((req.body || {}).trashId);
    logger.info('lua_trash_purge', { path: r.path, id: r.id, by: who(req) }).catch(() => {});
    return res.json({ ok: true, id: r.id, path: r.path });
  } catch (e) { return fail(res, e); }
}

/** POST /api/lua/trash-empty — xoá vĩnh viễn TẤT CẢ thùng rác. */
function trashEmpty(req, res) {
  try {
    const r = lua.emptyTrash();
    logger.info('lua_trash_empty', { count: r.count, by: who(req) }).catch(() => {});
    return res.json({ ok: true, count: r.count });
  } catch (e) { return fail(res, e); }
}

/** GET /api/lua/history[?limit=N]. */
function history(req, res) {
  try { return res.json({ ok: true, version: lua.getVersion(), history: lua.getHistory(req.query.limit) }); }
  catch (e) { return fail(res, e); }
}

/** GET /api/lua/settings — API Key (để dựng URL cho phone) + kill-switch run. */
function getSettings(req, res) {
  try { const keys = apikeys.getCached() || []; return res.json({ ok: true, apiKey: keys[0] || '', runLua: lua.getRunLua() }); }
  catch (e) { return fail(res, e); }
}

/** POST /api/lua/settings { runLua? } — bật/tắt chạy (auth = API Key của server). */
function saveSettings(req, res) {
  try {
    const b = req.body || {};
    if (b.runLua !== undefined) lua.setRunLua(b.runLua);
    logger.info('lua_settings', { runLua: lua.getRunLua(), by: who(req) }).catch(() => {});
    return res.json({ ok: true, runLua: lua.getRunLua() });
  } catch (e) { return fail(res, e); }
}

module.exports = {
  version, manifest, download, downloadAll, sync, zip, // phone
  list, read, save, saveBatch, uploadFile, remove, rename, restore, trashPurge, trashEmpty, history, // admin
  folderCreate, folderDelete, folderRename,                // admin (thư mục)
  getSettings, saveSettings,                               // admin (token/run)
};
