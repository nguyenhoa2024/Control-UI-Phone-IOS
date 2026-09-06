/**
 * controllers/authController.js
 * -----------------------------------------------------------------------------
 * Đăng nhập / đăng xuất / thông tin phiên cho ADMIN.
 */
'use strict';

const bcrypt = require('bcryptjs');
const db = require('../database/db');
const logger = require('../services/logger');
const { signAdmin, ADMIN_COOKIE } = require('../middleware/auth');
const config = require('../config/config');
const bruteforce = require('../services/bruteforce');

/** POST /api/auth/login */
async function login(req, res) {
  const { username, password } = req.body || {};
  if (!username || !password) {
    return res.status(400).json({ ok: false, error: 'Thiếu tên đăng nhập hoặc mật khẩu.' });
  }
  const admin = await db.get('SELECT * FROM admins WHERE username=?', [username]);
  const ok = admin && bcrypt.compareSync(password, admin.password_hash);
  if (!ok) {
    bruteforce.fail(req); // ghi nhận sai để chống brute-force
    await logger.warn('login_fail', { message: `admin=${username}`, ip: req.clientIp || req.ip });
    return res.status(401).json({ ok: false, error: 'Sai tên đăng nhập hoặc mật khẩu.' });
  }
  bruteforce.reset(req); // đăng nhập đúng -> xóa bộ đếm
  const token = signAdmin(admin);
  res.cookie(ADMIN_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.https.enabled || req.secure, // tự bật Secure khi truy cập qua HTTPS (vd Cloudflare Tunnel)
    maxAge: 12 * 60 * 60 * 1000,
    path: '/',
  });
  await logger.info('login_success', { message: `admin=${username}`, ip: req.clientIp || req.ip });
  res.json({ ok: true, user: { username: admin.username, role: admin.role || 'admin' } });
}

/** POST /api/auth/logout */
async function logout(req, res) {
  res.clearCookie(ADMIN_COOKIE, { path: '/' });
  res.json({ ok: true });
}

/** GET /api/auth/me */
async function me(req, res) {
  res.json({ ok: true, user: { username: req.admin.username, role: req.admin.role || 'admin' } });
}

/** POST /api/auth/change-account — đổi mật khẩu admin đang đăng nhập */
async function changeAccount(req, res) {
  const { oldPassword, newPassword } = req.body || {};
  if (!newPassword || newPassword.length < 6) {
    return res.status(400).json({ ok: false, error: 'Mật khẩu mới tối thiểu 6 ký tự.' });
  }
  const admin = await db.get('SELECT * FROM admins WHERE id=?', [req.admin.uid]);
  if (!admin || !(await bcrypt.compare(oldPassword || '', admin.password_hash))) {
    return res.status(401).json({ ok: false, error: 'Mật khẩu hiện tại không đúng.' });
  }
  const hash = await bcrypt.hash(newPassword, 10);
  await db.run('UPDATE admins SET password_hash=? WHERE id=?', [hash, admin.id]);
  await logger.info('admin_password_changed', { message: `admin=${admin.username}`, ip: req.clientIp || req.ip });
  res.json({ ok: true });
}

module.exports = { login, logout, me, changeAccount };
