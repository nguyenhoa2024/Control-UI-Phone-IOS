/**
 * scripts/init-db.js
 * -----------------------------------------------------------------------------
 * Tạo bảng (nếu chưa có) và tài khoản admin mặc định từ .env.
 * Chạy: npm run init-db
 */
'use strict';

const bcrypt = require('bcryptjs');
const config = require('../config/config');
const db = require('../database/db');
const { schemaFor, indexesFor } = require('../database/schema');

async function main() {
  config.ensureDirs();
  await db.init();

  console.log(`[init-db] Loại DB: ${config.db.type}`);

  // Tạo bảng
  for (const sql of schemaFor(config.db.type)) {
    await db.exec(sql);
  }
  // Chỉ mục (SQLite hỗ trợ IF NOT EXISTS; MySQL có thể báo lỗi nếu đã tồn tại -> bỏ qua)
  for (const sql of indexesFor()) {
    try { await db.exec(sql); } catch (_) { /* ignore */ }
  }
  console.log('[init-db] ✓ Đã tạo bảng & chỉ mục.');

  // Migration an toàn (role, index bổ sung)
  await require('../database/migrate').migrate();
  console.log('[init-db] ✓ Migration (role, index).');

  // Tạo admin mặc định nếu chưa có
  const existing = await db.get('SELECT id FROM admins WHERE username=?', [config.admin.username]);
  if (!existing) {
    const hash = bcrypt.hashSync(config.admin.password, 10);
    await db.run('INSERT INTO admins (username, password_hash, created_at) VALUES (?,?,?)',
      [config.admin.username, hash, Date.now()]);
    console.log(`[init-db] ✓ Tạo admin mặc định: ${config.admin.username}`);
  } else {
    console.log('[init-db] Admin đã tồn tại, bỏ qua.');
  }

  await db.close();
  console.log('[init-db] Hoàn tất.');
}

main().catch((e) => { console.error('[init-db] Lỗi:', e); process.exit(1); });
