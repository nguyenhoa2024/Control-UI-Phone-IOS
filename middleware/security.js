/**
 * middleware/security.js
 * -----------------------------------------------------------------------------
 * Tập hợp middleware bảo mật: Helmet, Rate limit, CSRF (double-submit cookie).
 */
'use strict';

const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const crypto = require('crypto');
const config = require('../config/config');
const tunnel = require('../services/tunnel');

// Khóa rate-limit theo IP THẬT (CF-Connecting-IP) — chống giả mạo sau Cloudflare Tunnel.
const ipKey = (req) => tunnel.realIp(req);

const CSRF_COOKIE = 'csrf_token';

/** Helmet với CSP nới lỏng vừa đủ để noVNC + Bootstrap (CDN) hoạt động. */
function helmetMw() {
  return helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        'default-src': ["'self'"],
        'script-src': ["'self'", "'unsafe-inline'", 'https://cdn.jsdelivr.net'],
        // Cho phép trình xử lý sự kiện inline (onclick) trong dashboard
        'script-src-attr': ["'unsafe-inline'"],
        'style-src': ["'self'", "'unsafe-inline'", 'https://cdn.jsdelivr.net'],
        'font-src': ["'self'", 'https://cdn.jsdelivr.net', 'data:'],
        'img-src': ["'self'", 'data:', 'blob:'],
        'connect-src': ["'self'", 'ws:', 'wss:'],
        'frame-ancestors': ["'self'"],
        // Chỉ nâng cấp lên HTTPS khi thật sự bật HTTPS; nếu không sẽ hỏng khi chạy HTTP/LAN.
        'upgrade-insecure-requests': config.https.enabled ? [] : null,
      },
    },
    crossOriginEmbedderPolicy: false,
    // Trên HTTP/LAN không dùng HSTS
    hsts: config.https.enabled,
  });
}

/** Giới hạn tần suất chung cho API. */
const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: ipKey,
  // MIỄN rate-limit cho endpoint ẢNH màn hình (Live Screen / Control All poll liên tục,
  // hàng chục ảnh/giây). Đã yêu cầu đăng nhập admin -> an toàn. Không tính vào rổ 300/phút,
  // nếu tính thì mở Control All ~9s là cạn rổ -> chặn oan cả login.
  // OPTIONS: nay limiter chạy TRƯỚC middleware CORS (để chặn body 5MB khi chưa xác thực),
  // nên phải bỏ qua preflight — nếu không nó ăn vào rổ 300/phút của chính request thật.
  skip: (req) => req.method === 'OPTIONS'
    || (req.method === 'GET' && req.originalUrl.startsWith('/api/device/snapshot/')),
  message: { ok: false, error: 'Quá nhiều yêu cầu, thử lại sau.' },
});

/** Giới hạn nghiêm ngặt cho đăng nhập / nhập mật khẩu. */
const authLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: ipKey,
  message: { ok: false, error: 'Nhập sai quá nhiều lần, vui lòng thử lại sau.' },
});

/** Middleware phát hành CSRF token (đặt cookie đọc được để JS gửi lại qua header). */
function issueCsrf(req, res, next) {
  let token = req.cookies && req.cookies[CSRF_COOKIE];
  if (!token) {
    token = crypto.randomBytes(24).toString('hex');
    // secure theo TỪNG request: qua tunnel HTTPS (req.secure đúng nhờ trust proxy) hoặc server tự bật HTTPS.
    // KHÔNG ép cứng theo APP_URL: admin còn vào thẳng LAN http://192.168.x.x:8000, cookie Secure sẽ không gửi -> hỏng CSRF.
    res.cookie(CSRF_COOKIE, token, { httpOnly: false, sameSite: 'lax', secure: config.https.enabled || !!req.secure, path: '/' });
  }
  res.locals.csrfToken = token;
  next();
}

/** Middleware kiểm tra CSRF cho các method thay đổi trạng thái. */
function verifyCsrf(req, res, next) {
  const safe = req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS';
  if (safe) return next();
  // Request xác thực bằng API Key không phải form trình duyệt -> không cần CSRF.
  if (req.viaApiKey) return next();
  const cookieToken = req.cookies && req.cookies[CSRF_COOKIE];
  const headerToken = req.get('x-csrf-token');
  if (!cookieToken || !headerToken || cookieToken !== headerToken) {
    return res.status(403).json({ ok: false, error: 'CSRF token không hợp lệ.' });
  }
  next();
}

module.exports = {
  CSRF_COOKIE, helmetMw, apiLimiter, authLimiter, issueCsrf, verifyCsrf,
};
