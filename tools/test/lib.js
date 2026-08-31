/**
 * tools/test/lib.js — hàm dùng chung cho bộ kiểm thử.
 * Chạy trực tiếp trên máy chủ (cần đọc được .env và cơ sở dữ liệu).
 */
'use strict';
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
process.chdir(ROOT);

const db = require(path.join(ROOT, 'database/db'));
const models = require(path.join(ROOT, 'database/models'));
const auth = require(path.join(ROOT, 'middleware/auth'));

/** Tạo phiên xem TẠM cho một máy. Nhớ gọi xoaPhien() sau khi đo xong. */
async function taoPhien(deviceId, { dieuKhien = true, admin = false, ttl = 900 } = {}) {
  await db.init();
  const d = await models.getDevice(deviceId);
  if (!d) throw new Error('Khong tim thay may id=' + deviceId);
  const sid = 'TEST-' + Math.random().toString(36).slice(2, 12);
  const now = Date.now();
  await db.run(
    'INSERT INTO sessions (sid, device_id, created_at, expires_at, ip, user_agent, revoked) VALUES (?,?,?,?,?,?,0)',
    [sid, deviceId, now, now + ttl * 1000, '127.0.0.1', 'test-kiem-thu']
  );
  const payload = { sid, deviceId, slug: d.slug };
  if (dieuKhien) { payload.vo = 0; payload.uh = 1; }   // cho điều khiển
  if (admin) payload.adm = 1;                          // bỏ qua giới hạn số người xem
  return { sid, token: auth.clientToken.sign(payload, ttl), slug: d.slug, device: d };
}

/** Xoá mọi phiên do bộ kiểm thử tạo ra. LUÔN gọi khi xong. */
async function xoaPhien() {
  await db.init();
  await db.run("DELETE FROM sessions WHERE user_agent LIKE 'test-%'");
}

/** Token admin để đo đường Control All. */
async function tokenAdmin(ttl = 1800) {
  await db.init();
  const a = await db.get('SELECT id, username, role FROM admins LIMIT 1');
  if (!a) throw new Error('Khong co tai khoan admin');
  return auth.signAdmin({ uid: a.id, username: a.username, role: a.role }, ttl);
}

/** Thống kê nhịp khung: nhịp, băng thông, độ trễ giữa các khung, tỷ lệ giật. */
function thongKe(moc, byte, giay) {
  const g = [];
  for (let i = 1; i < moc.length; i++) g.push(moc[i] - moc[i - 1]);
  g.sort((a, b) => a - b);
  const p = (x) => (g.length ? g[Math.min(g.length - 1, Math.floor(g.length * x))] : 0);
  const giat = g.filter((x) => x > 100).length;
  return {
    hinhGiay: +(moc.length / giay).toFixed(1),
    kbGiay: Math.round(byte / 1024 / giay),
    treGiua: p(0.5), tre90: p(0.9), treMax: g[g.length - 1] || 0,
    tyLeGiat: Math.round((giat * 100) / Math.max(1, g.length)),
  };
}

function inKetQua(ten, t) {
  console.log('  ' + String(ten).padEnd(22)
    + String(t.hinhGiay).padStart(5) + ' h/giay · '
    + String(t.kbGiay).padStart(5) + ' KB/giay · '
    + 'tre giua ' + String(t.treGiua).padStart(4) + 'ms · '
    + '90% ' + String(t.tre90).padStart(4) + 'ms · '
    + 'max ' + String(t.treMax).padStart(5) + 'ms · '
    + 'giat ' + String(t.tyLeGiat).padStart(2) + '%');
}

const nghi = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports = { ROOT, db, models, taoPhien, xoaPhien, tokenAdmin, thongKe, inKetQua, nghi };
