/**
 * scripts/restore.js
 * -----------------------------------------------------------------------------
 * Khôi phục CSDL từ file backup.
 *  - SQLite: copy đè file .db (dừng server trước khi chạy).
 *  - MySQL : nạp file .sql bằng client mysql.
 * Chạy: node scripts/restore.js <đường-dẫn-file-backup>
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const config = require('../config/config');

function main() {
  const file = process.argv[2];
  if (!file || !fs.existsSync(file)) {
    console.error('Cách dùng: node scripts/restore.js <file-backup>');
    process.exit(1);
  }

  if (config.db.type === 'sqlite') {
    fs.mkdirSync(path.dirname(config.db.sqlitePath), { recursive: true });
    fs.copyFileSync(file, config.db.sqlitePath);
    // Xóa WAL cũ nếu có
    for (const ext of ['-wal', '-shm']) {
      const p = config.db.sqlitePath + ext;
      if (fs.existsSync(p)) fs.unlinkSync(p);
    }
    console.log('[restore] ✓ Đã khôi phục SQLite từ', file);
  } else {
    try {
      const args = [
        '-h', config.db.mysql.host, '-P', String(config.db.mysql.port),
        '-u', config.db.mysql.user,
      ];
      if (config.db.mysql.password) args.push('-p' + config.db.mysql.password);
      args.push(config.db.mysql.database);
      execFileSync('mysql', args, { input: fs.readFileSync(file) });
      console.log('[restore] ✓ Đã khôi phục MySQL từ', file);
    } catch (e) {
      console.error('[restore] Lỗi mysql client:', e.message);
      process.exit(1);
    }
  }
}

main();
