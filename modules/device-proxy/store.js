/**
 * modules/device-proxy/store.js
 * -----------------------------------------------------------------------------
 * Lược đồ + truy vấn CSDL của Device Proxy Manager.
 * CHỈ TẠO BẢNG MỚI (tiền tố device_proxy_) bằng CREATE TABLE IF NOT EXISTS,
 * dùng chung kết nối database/db.js hiện có. KHÔNG đụng bảng cũ (chỉ ĐỌC bảng devices).
 */
'use strict';

const db = require('../../database/db');

function ddl() {
  const isMy = db.type === 'mysql';
  const PK = isMy ? 'INT AUTO_INCREMENT PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
  const TS = isMy ? 'BIGINT' : 'INTEGER';
  const INT = isMy ? 'INT' : 'INTEGER';
  const VC = (n) => (isMy ? `VARCHAR(${n})` : 'TEXT');
  const E = isMy ? ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4' : '';
  return [
    // Danh sách proxy. Mật khẩu lưu AES-256-GCM (services/crypto.js), KHÔNG lưu bản rõ.
    `CREATE TABLE IF NOT EXISTS device_proxies (
      id ${PK},
      fingerprint ${VC(64)} NOT NULL UNIQUE,
      protocol ${VC(16)} NOT NULL,
      host ${VC(253)} NOT NULL,
      port ${INT} NOT NULL,
      username ${VC(255)},
      password_enc TEXT,
      label ${VC(128)},
      status ${VC(16)} NOT NULL DEFAULT 'AVAILABLE',
      last_error TEXT,
      last_check_at ${TS},
      last_check_ip ${VC(64)},
      created_at ${TS} NOT NULL,
      updated_at ${TS} NOT NULL
    )${E}`,
    // Gán proxy cho device: 1 device <-> 1 proxy (UNIQUE 2 chiều => không gán trùng/nhầm).
    `CREATE TABLE IF NOT EXISTS device_proxy_assignments (
      id ${PK},
      device_id ${INT} NOT NULL UNIQUE,
      proxy_id ${INT} NOT NULL UNIQUE,
      app ${VC(16)} NOT NULL,
      created_by ${VC(64)},
      created_at ${TS} NOT NULL,
      updated_at ${TS} NOT NULL
    )${E}`,
    // Task Add Proxy. task_uid là Task ID công khai (chống trùng/đoán).
    `CREATE TABLE IF NOT EXISTS device_proxy_tasks (
      id ${PK},
      task_uid ${VC(40)} NOT NULL UNIQUE,
      device_id ${INT} NOT NULL,
      proxy_id ${INT} NOT NULL,
      app ${VC(16)} NOT NULL,
      label ${VC(64)} NOT NULL,
      status ${VC(16)} NOT NULL DEFAULT 'PENDING',
      attempts ${INT} NOT NULL DEFAULT 0,
      max_attempts ${INT} NOT NULL DEFAULT 3,
      claim_hash ${VC(64)},
      error_code ${VC(48)},
      error TEXT,
      result_json TEXT,
      created_by ${VC(64)},
      created_at ${TS} NOT NULL,
      updated_at ${TS} NOT NULL,
      dispatched_at ${TS},
      started_at ${TS},
      finished_at ${TS}
    )${E}`,
    `CREATE TABLE IF NOT EXISTS device_proxy_task_logs (
      id ${PK},
      task_id ${INT},
      device_id ${INT},
      ts ${TS} NOT NULL,
      level ${VC(8)} NOT NULL DEFAULT 'info',
      event ${VC(48)} NOT NULL,
      message TEXT
    )${E}`,
    // Device Token cho XTouch Agent: lưu HASH (xác thực) + bản mã hoá AES (để nhúng vào agent).
    `CREATE TABLE IF NOT EXISTS device_proxy_device_tokens (
      device_id ${INT} NOT NULL PRIMARY KEY,
      token_hash ${VC(64)} NOT NULL,
      token_enc TEXT NOT NULL,
      created_at ${TS} NOT NULL
    )${E}`,
    `CREATE TABLE IF NOT EXISTS device_proxy_settings (
      skey ${VC(64)} NOT NULL PRIMARY KEY,
      svalue TEXT
    )${E}`,
  ];
}

const INDEXES = [
  'CREATE INDEX IF NOT EXISTS idx_dpt_device ON device_proxy_tasks(device_id)',
  'CREATE INDEX IF NOT EXISTS idx_dpt_status ON device_proxy_tasks(status)',
  'CREATE INDEX IF NOT EXISTS idx_dptl_task ON device_proxy_task_logs(task_id)',
  'CREATE INDEX IF NOT EXISTS idx_dptl_device ON device_proxy_task_logs(device_id)',
];
// SQLite: chỉ cho phép MỘT task đang hoạt động mỗi device (chặn ở tầng CSDL, kể cả race).
const SQLITE_ONLY = [
  "CREATE UNIQUE INDEX IF NOT EXISTS uq_dpt_active_device ON device_proxy_tasks(device_id) WHERE status IN ('PENDING','DISPATCHED','RUNNING')",
];

async function init() {
  for (const sql of ddl()) await db.exec(sql);
  for (const sql of INDEXES) { try { await db.exec(sql); } catch (_) { /* MySQL không có IF NOT EXISTS cho index */ } }
  if (db.type !== 'mysql') for (const sql of SQLITE_ONLY) await db.exec(sql);
}

/* ------------------------------- settings ------------------------------- */
async function getSetting(k, def = null) {
  const r = await db.get('SELECT svalue FROM device_proxy_settings WHERE skey = ?', [k]);
  return r ? r.svalue : def;
}
async function setSetting(k, v) {
  const ex = await db.get('SELECT skey FROM device_proxy_settings WHERE skey = ?', [k]);
  if (ex) await db.run('UPDATE device_proxy_settings SET svalue = ? WHERE skey = ?', [String(v), k]);
  else await db.run('INSERT INTO device_proxy_settings (skey, svalue) VALUES (?, ?)', [k, String(v)]);
}

/* --------------------------------- log ---------------------------------- */
async function log(taskId, deviceId, event, message, level = 'info') {
  try {
    await db.run(
      'INSERT INTO device_proxy_task_logs (task_id, device_id, ts, level, event, message) VALUES (?, ?, ?, ?, ?, ?)',
      [taskId || null, deviceId || null, Date.now(), level, String(event).slice(0, 48), message == null ? null : String(message).slice(0, 4000)]
    );
  } catch (_) { /* log không được làm hỏng luồng chính */ }
}

module.exports = { init, getSetting, setSetting, log, db };
