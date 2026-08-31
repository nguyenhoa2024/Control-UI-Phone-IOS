/**
 * config/config.js
 * -----------------------------------------------------------------------------
 * Nạp và chuẩn hóa toàn bộ cấu hình từ file .env.
 * Không hardcode bí mật ở bất kỳ đâu khác trong source.
 * Mọi module khác đều import cấu hình từ đây.
 */
'use strict';

const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');

// Nạp .env ở thư mục gốc dự án (nếu tồn tại)
const ROOT = path.resolve(__dirname, '..');
dotenv.config({ path: path.join(ROOT, '.env') });

/** Đọc biến môi trường dạng string, có giá trị mặc định. */
function str(key, def = '') {
  const v = process.env[key];
  return v === undefined || v === '' ? def : String(v);
}

/** Đọc biến môi trường dạng số nguyên. */
function int(key, def = 0) {
  const v = parseInt(process.env[key], 10);
  return Number.isFinite(v) ? v : def;
}

/** Đọc biến môi trường dạng boolean ("true"/"1"/"yes"). */
function bool(key, def = false) {
  const v = String(process.env[key] || '').toLowerCase().trim();
  if (v === '') return def;
  return v === 'true' || v === '1' || v === 'yes' || v === 'on';
}

const config = {
  root: ROOT,

  env: str('NODE_ENV', 'production'),
  port: int('PORT', 8000),
  // Base URL công khai: ưu tiên APP_URL, sau đó PUBLIC_DOMAIN (tương thích ngược).
  publicDomain: (str('APP_URL', '') || str('PUBLIC_DOMAIN', 'http://localhost:8000')).replace(/\/+$/, ''),
  appUrl: (str('APP_URL', '') || str('PUBLIC_DOMAIN', 'http://localhost:8000')).replace(/\/+$/, ''),
  // Bật trust proxy để hoạt động đúng sau Cloudflare Tunnel (mặc định true).
  trustProxy: bool('TRUST_PROXY', true),

  https: {
    enabled: bool('HTTPS_ENABLED', false),
    key: str('HTTPS_KEY', './config/ssl/key.pem'),
    cert: str('HTTPS_CERT', './config/ssl/cert.pem'),
  },

  security: {
    jwtSecret: str('JWT_SECRET', 'CHANGE_ME_super_secret_jwt_key'),
    aesKey: str('AES_KEY', ''),               // 64 ký tự HEX = 32 byte
    sessionSecret: str('SESSION_SECRET', 'CHANGE_ME_session_secret'),
    sessionTimeout: int('SESSION_TIMEOUT', 3600),  // giây
    linkTimeout: int('LINK_TIMEOUT', 3600),        // giây
    // API Key cho Developer gọi API (nhiều key, phân tách bằng dấu phẩy).
    apiKeys: str('API_KEYS', '').split(',').map((s) => s.trim()).filter(Boolean),
  },

  admin: {
    username: str('ADMIN_USERNAME', 'admin'),
    password: str('ADMIN_PASSWORD', 'admin123'),
  },

  db: {
    type: str('DB_TYPE', 'sqlite').toLowerCase(),
    sqlitePath: path.resolve(ROOT, str('DB_SQLITE_PATH', './database/app.db')),
    mysql: {
      host: str('DB_MYSQL_HOST', '127.0.0.1'),
      port: int('DB_MYSQL_PORT', 3306),
      user: str('DB_MYSQL_USER', 'root'),
      password: str('DB_MYSQL_PASSWORD', ''),
      database: str('DB_MYSQL_DATABASE', 'catvnc'),
    },
  },

  monitor: {
    interval: int('MONITOR_INTERVAL', 5000), // ms
    pingTimeout: int('PING_TIMEOUT', 2000),  // ms
  },

  paths: {
    logs: path.join(ROOT, 'logs'),
    uploads: path.join(ROOT, 'uploads'),
    backups: path.join(ROOT, 'backups'),
    luaFiles: path.join(ROOT, 'lua-files'),     // kho file .lua cho phone đồng bộ (Global Lua Version)
  },
};

/**
 * Kiểm tra cảnh báo cấu hình yếu / thiếu ở môi trường production.
 * Không throw để tránh chặn dev, nhưng in cảnh báo rõ ràng.
 */
function validate() {
  const warns = [];
  const weak = (s) => !s || s.startsWith('CHANGE_ME') || s.startsWith('dev_') || s.length < 24;
  if (weak(config.security.jwtSecret)) warns.push('JWT_SECRET yếu/mặc định — ĐỔI NGAY (ai biết secret sẽ tự ký được JWT admin).');
  if (weak(config.security.sessionSecret)) warns.push('SESSION_SECRET yếu/mặc định — ĐỔI NGAY.');
  if (!/^[0-9a-fA-F]{64}$/.test(config.security.aesKey)) {
    warns.push('AES_KEY không hợp lệ (cần 64 ký tự HEX). Sinh bằng: node scripts/gen-aes-key.js');
  }
  if (config.env === 'production' && config.admin.password === 'admin123') {
    warns.push('ADMIN_PASSWORD đang là mặc định (admin123).');
  }
  // FAIL-CLOSED: TUYỆT ĐỐI không chạy production với secret mặc định (ai cũng biết -> tự ký JWT admin).
  const isDefaultSecret = (s) => !s || s.startsWith('CHANGE_ME') || s.startsWith('dev_');
  if (config.env === 'production' && (isDefaultSecret(config.security.jwtSecret) || isDefaultSecret(config.security.sessionSecret))) {
    throw new Error('[CONFIG] JWT_SECRET/SESSION_SECRET đang là MẶC ĐỊNH ở production — DỪNG khởi động. Đặt secret mạnh trong .env.');
  }
  if (warns.length) {
    // eslint-disable-next-line no-console
    console.warn('\n[CONFIG] ⚠  Cảnh báo cấu hình:\n  - ' + warns.join('\n  - ') + '\n');
  }
  return warns;
}

/** Đảm bảo các thư mục runtime tồn tại. */
function ensureDirs() {
  for (const p of Object.values(config.paths)) {
    try { fs.mkdirSync(p, { recursive: true }); } catch (_) { /* ignore */ }
  }
  try { fs.mkdirSync(path.dirname(config.db.sqlitePath), { recursive: true }); } catch (_) {}
}

config.validate = validate;
config.ensureDirs = ensureDirs;

module.exports = config;
