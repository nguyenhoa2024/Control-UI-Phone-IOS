/**
 * middleware/auth.js
 * -----------------------------------------------------------------------------
 * Xác thực ADMIN bằng JWT lưu trong cookie HttpOnly.
 * - sign(admin)         : tạo JWT
 * - requireAdmin        : middleware bảo vệ route admin/API
 * - clientToken.sign/verify : JWT cho phiên xem của khách (mang jti = sid)
 */
'use strict';

const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const config = require('../config/config');
const apikeys = require('../services/apikeys');

const ADMIN_COOKIE = 'admin_token';

/* ------------------------------- ADMIN ------------------------------- */
function signAdmin(admin) {
  return jwt.sign(
    { uid: admin.id, username: admin.username, role: admin.role || 'admin' },
    config.security.jwtSecret,
    { expiresIn: '12h' }
  );
}

/** Vai trò được phép quản trị (đăng nhập vào admin panel). */
const STAFF_ROLES = ['admin', 'manager', 'viewer', 'developer'];

function verifyAdmin(token) {
  try { return jwt.verify(token, config.security.jwtSecret, { algorithms: ['HS256'] }); }
  catch (_) { return null; }
}

/**
 * Kiểm tra API Token của phone. Hướng chuẩn: ?token= (gắn vào URL, tải thẳng trên
 * trình duyệt) hoặc header X-API-Key. So khớp an toàn theo hằng thời gian.
 */
function checkApiKey(req) {
  const keys = apikeys.getCached();       // key lưu DB (đổi được lúc chạy) + fallback .env
  if (!keys || !keys.length) return false;
  // Ưu tiên hướng token: ?token= | header X-API-Key. Vẫn nhận ?api_key= & x-lua-token (tương thích phone cũ).
  const provided = (req.query && (req.query.token || req.query.api_key)) || req.get('x-api-key') || req.get('x-lua-token') || '';
  if (!provided) return false;
  // Băm cả hai vế về 32 byte rồi mới so: timingSafeEqual đòi cùng độ dài, mà so độ dài trước
  // lại để lộ độ dài khoá qua thời gian phản hồi. Băm xong thì mọi khoá đều so hết 32 byte.
  const h = (s) => crypto.createHash('sha256').update(String(s)).digest();
  const a = h(provided);
  return keys.some((k) => crypto.timingSafeEqual(a, h(k)));
}

/** Middleware: yêu cầu quyền admin — chấp nhận Cookie JWT HOẶC API Key. */
function requireAdmin(req, res, next) {
  // 1) API Key (dành cho Developer gọi API) — bỏ qua CSRF cho request loại này.
  if (checkApiKey(req)) {
    req.admin = { role: 'admin', via: 'apikey', username: 'apikey' };
    req.viaApiKey = true;
    return next();
  }
  // 2) Cookie JWT (đăng nhập trên trình duyệt)
  const token = req.cookies && req.cookies[ADMIN_COOKIE];
  const payload = token && verifyAdmin(token);
  if (!payload || !STAFF_ROLES.includes(payload.role)) {
    return res.status(401).json({ ok: false, error: 'Chưa đăng nhập hoặc thiếu API Key hợp lệ.' });
  }
  req.admin = payload;
  next();
}

/**
 * Middleware giới hạn theo vai trò (chạy SAU requireAdmin).
 * VD: requireRole('admin','manager')
 */
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.admin || !roles.includes(req.admin.role)) {
      return res.status(403).json({ ok: false, error: 'Không đủ quyền thực hiện thao tác này.' });
    }
    next();
  };
}

/* --------------------------- CLIENT (KHÁCH) --------------------------- */
const clientToken = {
  /**
   * Ký JWT cho phiên xem của khách.
   * @param {object} p { sid, deviceId, slug }
   * @param {number} ttlSeconds
   */
  sign(p, ttlSeconds) {
    // vo: ghi đè chế độ chỉ-xem cho phiên (1=chỉ xem, 0=điều khiển). Bỏ qua nếu null/undefined.
    const payload = { sid: p.sid, deviceId: p.deviceId, slug: p.slug, role: 'viewer' };
    if (p.vo != null) payload.vo = p.vo ? 1 : 0;
    if (p.uh != null) payload.uh = p.uh ? 1 : 0; // uh: cho bấm Home (1) hay không (0). Bỏ qua nếu null.
    if (p.adm) payload.adm = 1;                   // adm: phiên ADMIN -> bỏ qua giới hạn max_viewers khi mở WS điều khiển
    return jwt.sign(payload, config.security.jwtSecret, { expiresIn: ttlSeconds });
  },
  verify(token) {
    try {
      const d = jwt.verify(token, config.security.jwtSecret, { algorithms: ['HS256'] });
      return d.role === 'viewer' ? d : null;
    } catch (_) { return null; }
  },
};

module.exports = { ADMIN_COOKIE, signAdmin, verifyAdmin, requireAdmin, requireRole, STAFF_ROLES, clientToken };
