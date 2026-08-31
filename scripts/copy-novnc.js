/**
 * scripts/copy-novnc.js
 * -----------------------------------------------------------------------------
 * Sao chép thư viện noVNC (ES modules) từ node_modules ra public/novnc để
 * trình duyệt khách nạp trực tiếp: import RFB from '/novnc/core/rfb.js'.
 * Chạy tự động ở postinstall, hoặc: npm run copy-novnc
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'node_modules', '@novnc', 'novnc');
const DEST = path.join(ROOT, 'public', 'novnc');

// Chỉ cần các thư mục này để nhúng noVNC như một module
const WANT = ['core', 'vendor'];

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

function main() {
  if (!fs.existsSync(SRC)) {
    console.warn('[copy-novnc] Chưa cài @novnc/novnc (bỏ qua). Chạy `npm install` trước.');
    return;
  }
  fs.mkdirSync(DEST, { recursive: true });
  for (const dir of WANT) {
    const s = path.join(SRC, dir);
    if (fs.existsSync(s)) {
      copyDir(s, path.join(DEST, dir));
      console.log(`[copy-novnc] ✓ ${dir}/`);
    }
  }
  console.log('[copy-novnc] Hoàn tất -> public/novnc');
}

main();
