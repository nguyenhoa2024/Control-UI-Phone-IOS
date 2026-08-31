/**
 * services/bruteforce.js
 * -----------------------------------------------------------------------------
 * (BỔ SUNG - không đổi logic đăng nhập) Chống brute-force đăng nhập:
 * đếm số lần sai theo IP+username, khóa tạm thời khi vượt ngưỡng.
 * Lưu trong bộ nhớ (đủ cho ~20 máy, 1 tiến trình PM2).
 */
'use strict';

const attempts = new Map(); // key -> { count, resetAt, until }
const MAX = 6;                 // số lần sai tối đa
const WINDOW = 15 * 60 * 1000; // cửa sổ đếm
const LOCK = 15 * 60 * 1000;   // thời gian khóa

function keyOf(req, extra) {
  // Ưu tiên IP thật CF-Connecting-IP (đã gắn ở req.clientIp) -> chống giả mạo.
  const ip = req.clientIp
    || (req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.ip || req.socket.remoteAddress || '')
      .toString().split(',')[0].trim();
  return ip + '|' + (extra || '');
}

/** Middleware chặn nếu đang bị khóa. getExtra(req) -> chuỗi phân biệt (vd username). */
function guard(getExtra) {
  return (req, res, next) => {
    const k = keyOf(req, getExtra ? getExtra(req) : '');
    req._bfKey = k;
    const rec = attempts.get(k);
    if (rec && rec.until && Date.now() < rec.until) {
      const mins = Math.ceil((rec.until - Date.now()) / 60000);
      return res.status(429).json({ ok: false, error: `Sai quá nhiều lần. Thử lại sau ${mins} phút.` });
    }
    next();
  };
}

/** Ghi nhận 1 lần sai. */
function fail(req) {
  const k = req._bfKey; if (!k) return;
  const now = Date.now();
  let rec = attempts.get(k);
  if (!rec || now > rec.resetAt) rec = { count: 0, resetAt: now + WINDOW, until: 0 };
  rec.count++;
  if (rec.count >= MAX) rec.until = now + LOCK;
  attempts.set(k, rec);
}

/** Xóa bộ đếm khi đăng nhập thành công. */
function reset(req) { if (req._bfKey) attempts.delete(req._bfKey); }

/**
 * Dọn entry đã HẾT cửa sổ đếm & HẾT khóa (chống phình RAM khi chạy lâu).
 * KHÔNG đổi logic đếm/khóa: chỉ bỏ entry mà guard/fail vốn đã coi là "mới lại".
 * @returns {number} số entry đã dọn
 */
function sweep() {
  const now = Date.now();
  let n = 0;
  for (const [k, rec] of attempts) {
    const lockDone = !rec.until || now > rec.until;
    const windowDone = now > rec.resetAt;
    if (lockDone && windowDone) { attempts.delete(k); n++; }
  }
  return n;
}

module.exports = { guard, fail, reset, sweep };
