/**
 * services/ca-groups.js
 * -----------------------------------------------------------------------------
 * Metadata Control All lưu SERVER (dùng chung mọi trình duyệt/admin):
 *  - names:       danh sách tên nhóm.
 *  - map:         { deviceId -> tên nhóm }.
 *  - deviceNames: { deviceId -> tên hiển thị tuỳ chỉnh (đổi tên) }.
 * Lưu file JSON. save() nhận PARTIAL và GIỮ NGUYÊN field không truyền (không ghi đè mất).
 */
'use strict';

const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'database', 'ca-groups.json');

function normNames(arr) {
  return (Array.isArray(arr) ? arr : []).map((s) => String(s).slice(0, 60)).filter(Boolean).slice(0, 200);
}
function normMap(obj) {
  const m = {};
  if (obj && typeof obj === 'object') {
    for (const k of Object.keys(obj)) { const v = obj[k]; if (v != null && String(v)) m[String(k)] = String(v).slice(0, 60); }
  }
  return m;
}

function load() {
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return {
      names: normNames(raw.names),
      map: normMap(raw.map),
      deviceNames: normMap(raw.deviceNames),
    };
  } catch (_) {
    return { names: [], map: {}, deviceNames: {} };
  }
}

/** save(partial) — chỉ cập nhật field có trong partial, giữ nguyên các field khác. */
function save(partial) {
  const p = partial || {};
  const cur = load();
  const out = {
    names: p.names !== undefined ? normNames(p.names) : cur.names,
    map: p.map !== undefined ? normMap(p.map) : cur.map,
    deviceNames: p.deviceNames !== undefined ? normMap(p.deviceNames) : cur.deviceNames,
  };
  try { const tmp = FILE + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(Object.assign({}, out, { updated_at: Date.now() }), null, 2), 'utf8'); fs.renameSync(tmp, FILE); } catch (_) {} // ghi tạm + rename -> ATOMIC
  return out;
}

module.exports = { load, save };
