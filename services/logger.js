/**
 * services/logger.js
 * -----------------------------------------------------------------------------
 * Ghi log ra file (logs/app-YYYY-MM-DD.log) và vào bảng `logs` trong DB.
 * Đồng thời phát realtime qua Socket.IO (nếu đã gắn) để dashboard cập nhật.
 *
 * Danh sách sự kiện chuẩn hóa (event):
 *   login_success, login_fail, viewer_connect, viewer_disconnect,
 *   kick, kick_all, change_password, random_password,
 *   link_expired, customer_expired, password_rotated
 *   (KHÔNG log device_online/device_offline — nhiễu, đã bỏ)
 */
'use strict';

const fs = require('fs');
const path = require('path');
const config = require('../config/config');
const db = require('../database/db');

let io = null; // Socket.IO server, gắn sau khi khởi tạo

/** Gắn Socket.IO để phát log realtime. */
function attachIO(server) { io = server; }

/**
 * Che (mask) dữ liệu nhạy cảm trước khi ghi log: JWT, API key, chuỗi bí mật hex,
 * và các cặp key=value chứa password/token/secret/cookie...
 * Bảo đảm KHÔNG bao giờ ghi mật khẩu/JWT/secret vào file, DB hay realtime.
 */
const MASK_PATTERNS = [
  /eyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{4,}/g,  // JWT
  /\bck_[A-Fa-f0-9]{12,}\b/g,                                     // API key
  /\b[A-Fa-f0-9]{48,}\b/g,                                        // secret hex dài (AES...)
];
function maskSensitive(input) {
  let s = String(input == null ? '' : input);
  for (const re of MASK_PATTERNS) s = s.replace(re, '***');
  s = s.replace(
    /((?:password|passwd|pwd|pass|token|secret|jwt|cookie|api[_-]?key|session[_-]?id|refresh[_-]?token|access[_-]?token)\s*[=:]\s*)(\S+)/gi,
    '$1***'
  );
  return s;
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

function fileFor(day) {
  return path.join(config.paths.logs, `app-${day}.log`);
}

/**
 * Ghi một dòng log.
 * @param {string} event
 * @param {object} opts { level, deviceId, message, ip }
 */
async function log(event, opts = {}) {
  const ts = Date.now();
  const level = opts.level || 'info';
  const deviceId = opts.deviceId != null ? opts.deviceId : null;
  const message = maskSensitive(opts.message != null ? String(opts.message) : ''); // che dữ liệu nhạy cảm
  const ip = opts.ip || null;

  // 1) Ghi file
  const line = `${new Date(ts).toISOString()} [${level.toUpperCase()}] ${event}` +
    (deviceId != null ? ` device=${deviceId}` : '') +
    (ip ? ` ip=${ip}` : '') +
    (message ? ` :: ${message}` : '') + '\n';
  try {
    fs.appendFile(fileFor(today()), line, () => {});
  } catch (_) { /* ignore */ }

  // 2) Ghi DB (không chặn luồng chính nếu lỗi)
  try {
    await db.run(
      'INSERT INTO logs (ts, level, event, device_id, message, ip) VALUES (?,?,?,?,?,?)',
      [ts, level, event, deviceId, message, ip]
    );
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('[logger] Không ghi được log vào DB:', e.message);
  }

  // 3) Phát realtime
  if (io) {
    io.to('admins').emit('log', { ts, level, event, deviceId, message, ip });
  }
}

// Các helper tiện dụng
const info = (event, o = {}) => log(event, { ...o, level: 'info' });
const warn = (event, o = {}) => log(event, { ...o, level: 'warn' });
const error = (event, o = {}) => log(event, { ...o, level: 'error' });

module.exports = { log, info, warn, error, attachIO };
