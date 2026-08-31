/**
 * controllers/clientController.js
 * -----------------------------------------------------------------------------
 * Phía KHÁCH: xem thông tin thiết bị (đã ẩn nhạy cảm) và xác thực để lấy phiên xem.
 * Không bao giờ trả IP/Port/Password VNC.
 */
'use strict';

const bcrypt = require('bcryptjs');
const db = require('../database/db');
const models = require('../database/models');
const crypto = require('../services/crypto');
const logger = require('../services/logger');
const sessions = require('../services/session-store');
const config = require('../config/config');
const { clientToken } = require('../middleware/auth');

const VIEW_COOKIE = 'view_token';

/** Kiểm tra token link (nếu có). Trả {ok, link|reason}. */
async function checkLink(token, deviceId) {
  if (!token) return { ok: true, link: null }; // không dùng link => cho phép (chỉ cần mật khẩu)
  const link = await db.get('SELECT * FROM links WHERE token=?', [token]);
  if (!link || link.device_id !== deviceId) return { ok: false, reason: 'invalid' };
  if (link.revoked) return { ok: false, reason: 'revoked' };
  if (link.expires_at && Date.now() > link.expires_at) return { ok: false, reason: 'expired' };
  return { ok: true, link };
}

/** GET /api/view/:slug/info?t= — thông tin cơ bản để hiển thị trang khách */
async function info(req, res) {
  const d = await models.getDeviceBySlug(req.params.slug);
  if (!d || !d.enabled) return res.status(404).json({ ok: false, error: 'Thiết bị không tồn tại.' });

  const linkCheck = await checkLink(req.query.t, d.id);
  const pub = models.sanitizeForClient(d);
  pub.require_password = !!d.web_password_hash;
  pub.link_valid = linkCheck.ok;
  if (!linkCheck.ok) pub.link_reason = linkCheck.reason;
  res.json({ ok: true, device: pub });
}

/** POST /api/view/:slug/auth — nhập mật khẩu để lấy phiên xem */
async function auth(req, res) {
  const d = await models.getDeviceBySlug(req.params.slug);
  if (!d || !d.enabled) return res.status(404).json({ ok: false, error: 'Thiết bị không tồn tại.' });

  const { password } = req.body || {};
  const token = (req.body && req.body.t) || req.query.t;
  const autoKey = (req.body && req.body.k) || req.query.k;

  // 1) Link. Nếu là LINK MÃ HÓA (?k=) -> xác thực bằng URL, KHÔNG cần mật khẩu.
  let linkCheck;
  let skipPassword = false;
  if (autoKey) {
    let dec = null;
    try { dec = JSON.parse(crypto.decrypt(String(autoKey))); } catch (_) { dec = null; }
    if (!dec || !dec.lt) return res.status(403).json({ ok: false, error: 'Link không hợp lệ.' });
    linkCheck = await checkLink(dec.lt, d.id);        // kiểm token link (đúng máy, chưa hết hạn/thu hồi)
    if (!linkCheck.ok) return res.status(403).json({ ok: false, error: 'Link không hợp lệ hoặc đã hết hạn.' });
    skipPassword = true;
  } else {
    linkCheck = await checkLink(token, d.id);
    if (!linkCheck.ok) return res.status(403).json({ ok: false, error: 'Link không hợp lệ hoặc đã hết hạn.' });
  }

  // 2) Khách hàng còn hạn?
  if (d.customer_id) {
    const c = await db.get('SELECT expires_at, name FROM customers WHERE id=?', [d.customer_id]);
    if (c && c.expires_at && Date.now() > c.expires_at) {
      return res.status(403).json({ ok: false, error: 'Quyền xem đã hết hạn.' });
    }
  }

  // 3) Mật khẩu website (BỎ QUA nếu vào bằng link mã hóa ?k=)
  if (!skipPassword && d.web_password_hash) {
    if (!password || !bcrypt.compareSync(password, d.web_password_hash)) {
      await logger.warn('login_fail', { deviceId: d.id, message: 'sai mật khẩu khách', ip: req.clientIp || req.ip });
      return res.status(401).json({ ok: false, error: 'Mật khẩu không đúng.' });
    }
  }

  // 4) Giới hạn người xem. Trước tiên DỌN viewer cũ CÙNG IP (khách vừa thoát vào lại) -> không tự chặn mình.
  sessions.kickDeviceByIp(d.id, req.clientIp || req.ip);
  if (d.max_viewers > 0 && sessions.count(d.id) >= d.max_viewers) {
    return res.status(429).json({ ok: false, error: 'Thiết bị đang có người xem.' });
  }

  // 5) Tạo phiên
  const sid = crypto.randomToken(16);
  const now = Date.now();
  // TTL phiên xem (hết là tự "đá" khách):
  //  - Nếu vào bằng link token: theo thời gian còn lại của link.
  //  - Nếu vào bằng link thường/mật khẩu: theo default_link_ttl của thiết bị (0 = không giới hạn).
  let ttl = config.security.sessionTimeout;
  if (linkCheck.link && linkCheck.link.expires_at) {
    ttl = Math.min(ttl, Math.floor((linkCheck.link.expires_at - now) / 1000));
  } else if (d.default_link_ttl > 0) {
    ttl = Math.min(ttl, d.default_link_ttl);
  }
  ttl = Math.max(30, ttl);
  const expires = now + ttl * 1000;

  await db.run(
    'INSERT INTO sessions (sid, device_id, created_at, expires_at, ip, user_agent, revoked) VALUES (?,?,?,?,?,?,0)',
    [sid, d.id, now, expires, req.clientIp || req.ip, (req.get('user-agent') || '').slice(0, 250)]
  );

  // Link có thể ghi đè chế độ chỉ-xem/điều-khiển (viewphone). NULL => theo thiết bị.
  const linkVO = (linkCheck.link && linkCheck.link.view_only != null) ? (linkCheck.link.view_only ? 1 : 0) : null;
  // unlock_home: 0 = KHÔNG cho bấm Home; null/1 = cho (mặc định). Chỉ có ý nghĩa khi điều khiển.
  const linkUH = (linkCheck.link && linkCheck.link.unlock_home != null) ? (linkCheck.link.unlock_home ? 1 : 0) : null;
  const jwtToken = clientToken.sign({ sid, deviceId: d.id, slug: d.slug, vo: linkVO, uh: linkUH }, ttl);
  // Cookie theo path RIÊNG từng máy -> 1 trình duyệt mở nhiều link (nhiều máy) không bị đè cookie lẫn nhau.
  res.cookie(VIEW_COOKIE, jwtToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.https.enabled || req.secure, // Secure tự bật khi qua HTTPS (Cloudflare Tunnel)
    maxAge: ttl * 1000,
    path: '/view/' + d.slug,
  });

  await logger.info('login_success', { deviceId: d.id, message: 'khách đăng nhập', ip: req.clientIp || req.ip });
  res.json({
    ok: true,
    token: jwtToken,       // dự phòng nếu client muốn truyền qua query
    view_only: !!d.view_only,
    ttl,
    expires_at: expires,
  });
}

/** POST /api/view/:slug/logout */
async function logout(req, res) {
  const token = (req.cookies && req.cookies[VIEW_COOKIE]);
  const payload = token && clientToken.verify(token);
  if (payload) await sessions.kickSession(payload.sid, 'viewer_disconnect');
  res.clearCookie(VIEW_COOKIE, { path: '/view/' + (req.params.slug || '') });
  res.clearCookie(VIEW_COOKIE, { path: '/' }); // dọn cả cookie cũ (path /) nếu còn
  res.json({ ok: true });
}

module.exports = { VIEW_COOKIE, info, auth, logout };
