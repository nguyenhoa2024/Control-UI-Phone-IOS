/**
 * database/migrate.js
 * -----------------------------------------------------------------------------
 * Migration an toàn (non-destructive) chạy lúc khởi động & khi init-db:
 *  - Thêm cột `role` vào bảng admins (nếu chưa có) — phân quyền.
 *  - Thêm index tối ưu truy vấn (nếu chưa có).
 * Dùng try/catch để bỏ qua khi cột/index đã tồn tại (không phá dữ liệu).
 */
'use strict';

const db = require('./db');

const ROLES = ['admin', 'manager', 'viewer', 'developer'];

async function migrate() {
  // 1) Cột role cho admins
  try {
    await db.exec("ALTER TABLE admins ADD COLUMN role VARCHAR(16) NOT NULL DEFAULT 'admin'");
  } catch (_) { /* đã tồn tại -> bỏ qua */ }

  // 1b) Thời hạn link mặc định của mỗi thiết bị (giây) — thiết bị mới = 180s (3 phút)
  try {
    await db.exec('ALTER TABLE devices ADD COLUMN default_link_ttl INTEGER NOT NULL DEFAULT 180');
  } catch (_) { /* đã tồn tại -> bỏ qua */ }

  // 1c) Link: khi hết hạn có tự đổi mật khẩu thiết bị không (khoá khách cũ)
  try {
    await db.exec('ALTER TABLE links ADD COLUMN rotate_on_expire INTEGER NOT NULL DEFAULT 0');
  } catch (_) { /* đã tồn tại -> bỏ qua */ }

  // 1c2) Link: ghi đè chế độ chỉ-xem/điều-khiển cho riêng link (NULL = theo thiết bị)
  try {
    await db.exec('ALTER TABLE links ADD COLUMN view_only INTEGER');
  } catch (_) { /* đã tồn tại -> bỏ qua */ }

  // 1d) Lưu thêm mật khẩu web dạng mã hoá AES (giải mã được) để HIỂN THỊ cho admin
  try {
    await db.exec('ALTER TABLE devices ADD COLUMN web_password_enc TEXT');
  } catch (_) { /* đã tồn tại -> bỏ qua */ }

  // 1e) Loại màn hình: 'vnc' (CatVNC cũ) hoặc 'xxxviewcontrol' (app web screen.html mới)
  try { await db.exec("ALTER TABLE devices ADD COLUMN screen_type VARCHAR(16) NOT NULL DEFAULT 'vnc'"); } catch (_) {}
  // Cổng HTTP (screen.html/snapshot) và WebSocket (RC) của XXTouch
  try { await db.exec('ALTER TABLE devices ADD COLUMN http_port INTEGER NOT NULL DEFAULT 46952'); } catch (_) {}
  try { await db.exec('ALTER TABLE devices ADD COLUMN ws_port INTEGER NOT NULL DEFAULT 46968'); } catch (_) {}
  // 1f) Cho phép bấm nút Home hay không (chỉ khi điều khiển). NULL/1 = cho, 0 = không cho.
  try { await db.exec('ALTER TABLE links ADD COLUMN unlock_home INTEGER'); } catch (_) {}

  // 2) Index hiệu năng (bổ sung ngoài các index đã có trong schema)
  const indexes = [
    'CREATE INDEX IF NOT EXISTS idx_devices_status ON devices(status)',
    'CREATE INDEX IF NOT EXISTS idx_devices_customer ON devices(customer_id)',
    'CREATE INDEX IF NOT EXISTS idx_devices_enabled ON devices(enabled)',
    'CREATE INDEX IF NOT EXISTS idx_sessions_revoked ON sessions(revoked)',
  ];
  for (const sql of indexes) { try { await db.exec(sql); } catch (_) {} }
}

module.exports = { migrate, ROLES };
