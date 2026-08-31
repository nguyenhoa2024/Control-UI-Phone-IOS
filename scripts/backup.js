/**
 * scripts/backup.js
 * -----------------------------------------------------------------------------
 * Sao lưu CSDL.
 *  - SQLite: copy file .db (an toàn với WAL bằng VACUUM INTO).
 *  - MySQL : xuất bằng mysqldump nếu có, ngược lại cảnh báo.
 * Kết quả lưu ở backups/ với tên kèm thời gian (truyền qua tham số để không dùng Date.now trực tiếp).
 * Chạy: npm run backup
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const config = require('../config/config');

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

async function main() {
  fs.mkdirSync(config.paths.backups, { recursive: true });
  const out = path.join(config.paths.backups, `backup-${stamp()}`);

  if (config.db.type === 'sqlite') {
    const Database = require('better-sqlite3');
    const conn = new Database(config.db.sqlitePath, { readonly: true });
    const target = out + '.db';
    conn.exec(`VACUUM INTO '${target.replace(/\\/g, '/')}'`);
    conn.close();
    console.log('[backup] ✓ SQLite ->', target);
  } else {
    const target = out + '.sql';
    try {
      const args = [
        '-h', config.db.mysql.host, '-P', String(config.db.mysql.port),
        '-u', config.db.mysql.user,
      ];
      if (config.db.mysql.password) args.push('-p' + config.db.mysql.password);
      args.push(config.db.mysql.database);
      const dump = execFileSync('mysqldump', args);
      fs.writeFileSync(target, dump);
      console.log('[backup] ✓ MySQL ->', target);
    } catch (e) {
      console.error('[backup] Lỗi mysqldump (cần cài MySQL client):', e.message);
      process.exit(1);
    }
  }
}

main().catch((e) => { console.error('[backup] Lỗi:', e); process.exit(1); });
