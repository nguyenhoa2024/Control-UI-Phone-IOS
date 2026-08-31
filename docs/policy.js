/**
 * docs/policy.js
 * -----------------------------------------------------------------------------
 * CHÍNH SÁCH BẢO MẬT cho API Documentation (chỉ tác động tầng tài liệu).
 * - Chỉ công khai các API dành cho Developer tích hợp (Device/Viewer/Customer/Session/Logs).
 * - Ẩn hoàn toàn API quản trị/nội bộ (Authentication, System, /api/auth, /api/admin, ...).
 * - Xóa mọi field nhạy cảm (password, token, jwt, secret, cookie, ...) khỏi
 *   field list / example request / example response / header.
 *
 * KHÔNG đụng tới Backend hay các route thật — chỉ lọc dữ liệu hiển thị/tài liệu.
 */
'use strict';

const registry = require('./api-registry');

/** Nhóm công khai cho Developer. ĐÃ ẨN: Logs (Nhật ký), Viewer (Người xem), Session (Phiên), Customer (Khách hàng). */
const PUBLIC_GROUPS = new Set(['Devices', 'Lua', 'Reg']);

/** Đường dẫn nội bộ/quản trị bị chặn tuyệt đối khỏi tài liệu. */
const BLOCKED_PATH = new RegExp(
  '^/api/(auth|admin|system|config|security|root|internal|debug|private)(/|$)' +
  '|^/api/(backup|restore|dashboard)$' +
  '|^/api/server/' +
  '|^/api/session/admin/' +
  '|^/api/lua/(list|file|save|save-batch|rename|restore|history|manifest|download-all|sync)(/|$)', 'i'  // Docs chỉ hiện: version, download, zip, upload-file, delete (route bị ẩn vẫn chạy)
);

/** Từ khóa nhạy cảm trong TÊN field/header -> ẩn hoàn toàn. */
const SENSITIVE = [
  'password', 'passwd', 'pwd', 'secret', 'jwt', 'token',
  'aes_key', 'apikey', 'api_key', 'private_key', 'privatekey',
  'cookie', 'session_id', 'refresh_token', 'access_token',
  'credential', 'authorization', 'smtp', 'telegram_token',
];

function isSensitiveKey(k) {
  const s = String(k).toLowerCase();
  return SENSITIVE.some((w) => s.includes(w));
}

/** Endpoint có được công khai không? */
function isPublic(e) {
  if (!PUBLIC_GROUPS.has(e.group)) return false;
  if (BLOCKED_PATH.test(e.path)) return false;
  return true;
}

/** Xóa sâu các key nhạy cảm khỏi object/example. */
function stripDeep(v) {
  if (Array.isArray(v)) return v.map(stripDeep);
  if (v && typeof v === 'object') {
    const o = {};
    for (const [k, val] of Object.entries(v)) {
      if (isSensitiveKey(k)) continue;
      o[k] = stripDeep(val);
    }
    return o;
  }
  return v;
}

/** Header API Key cho Developer (giá trị chỉ là placeholder, không phải key thật). */
const API_KEY_HEADER = {
  name: 'X-API-Key',
  value: '<YOUR_API_KEY>',
  required: true,
  desc: { vi: 'API Key của bạn (lấy trong Cài đặt).', en: 'Your API Key (from Settings).' },
};

/** Trả về bản sao endpoint đã làm sạch (không lộ auth/field nhạy cảm). */
function sanitizeEndpoint(e) {
  const c = JSON.parse(JSON.stringify(e));
  delete c.auth; // không lộ cơ chế xác thực nội bộ (JWT/Cookie/CSRF)
  const rawHeaders = (c.headers || []).filter((h) => !isSensitiveKey(h.name)); // bỏ x-csrf-token/cookie...
  // Developer xác thực bằng API Key -> luôn hiển thị header X-API-Key.
  c.headers = [API_KEY_HEADER].concat(rawHeaders);
  if (c.body) {
    if (c.body.fields) c.body.fields = c.body.fields.filter((f) => !isSensitiveKey(f.name));
    if (c.body.example) c.body.example = stripDeep(c.body.example);
    // Nếu body rỗng hết sau khi lọc, vẫn giữ object rỗng để hiển thị nhất quán
  }
  if (c.responses) {
    for (const code of Object.keys(c.responses)) {
      if (c.responses[code].example) c.responses[code].example = stripDeep(c.responses[code].example);
    }
  }
  if (c.errors) c.errors = c.errors.map((er) => ({ ...er, example: er.example ? stripDeep(er.example) : er.example }));
  return c;
}

/** Danh sách endpoint công khai đã làm sạch. */
function publicEndpoints() {
  return registry.endpoints.filter(isPublic).map(sanitizeEndpoint);
}

/** Nhóm công khai (chỉ nhóm có endpoint công khai). */
function publicGroups() {
  const used = new Set(publicEndpoints().map((e) => e.group));
  return registry.groups.filter((g) => PUBLIC_GROUPS.has(g.id) && used.has(g.id));
}

/**
 * WebSocket công khai: chỉ giữ kênh xem màn hình (vnc) phục vụ tích hợp,
 * và LOẠI phần mô tả xác thực (cookie/token). Ẩn hoàn toàn Socket.IO admin (io).
 */
function publicWebsocket() {
  return {}; // ẨN toàn bộ WebSocket khỏi tài liệu (kênh WS thật vẫn hoạt động bình thường)
}

module.exports = {
  PUBLIC_GROUPS, BLOCKED_PATH, SENSITIVE,
  isSensitiveKey, isPublic, sanitizeEndpoint, stripDeep,
  publicEndpoints, publicGroups, publicWebsocket,
};
