/**
 * modules/device-debug/test/harness.js — server THỬ NGHIỆM độc lập (không đụng PM2 :8000).
 * Bản sao CSDL + thứ tự middleware y như server.js, mount module TRƯỚC router /api cũ.
 *   node modules/device-debug/test/harness.js [port]
 */
'use strict';

const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const PORT = Number(process.argv[2] || 8011);
const COPY = path.join(ROOT, 'database', 'backup', `ddc-harness-${PORT}.db`);

async function main() {
  if (!fs.existsSync(COPY) || process.env.DDC_FRESH === '1') {
    const Database = require('better-sqlite3');
    fs.mkdirSync(path.dirname(COPY), { recursive: true });
    for (const ext of ['', '-wal', '-shm']) { try { fs.unlinkSync(COPY + ext); } catch (_) {} }
    const src = new Database(path.join(ROOT, 'database', 'app.db'), { readonly: true, fileMustExist: true });
    await src.backup(COPY); src.close();
  }
  process.env.DB_SQLITE_PATH = COPY;
  process.env.DB_TYPE = 'sqlite';
  process.env.DEVICE_DEBUG_PORT_OVERRIDE = String(PORT);
  // Thư mục ảnh RIÊNG cho server thử nghiệm (nằm trong database/backup, đã gitignore).
  // Bản sao CSDL trỏ tới file ảnh của web thật -> nếu dùng chung thư mục, test "xoá" sẽ xoá ảnh thật.
  const testUploads = path.join(ROOT, 'database', 'backup', `ddc-uploads-${PORT}`);
  if (process.env.DDC_FRESH === '1') {
    fs.rmSync(testUploads, { recursive: true, force: true });
    const live = path.join(ROOT, 'uploads', 'device-debug');
    if (fs.existsSync(live)) fs.cpSync(live, testUploads, { recursive: true }); // SAO CHÉP (chỉ đọc thư mục thật)
  }
  fs.mkdirSync(testUploads, { recursive: true });
  process.env.DEVICE_DEBUG_UPLOAD_DIR = testUploads;

  const express = require('express');
  const cookieParser = require('cookie-parser');
  const config = require(path.join(ROOT, 'config', 'config'));
  const db = require(path.join(ROOT, 'database', 'db'));
  const security = require(path.join(ROOT, 'middleware', 'security'));
  await db.init();
  await require(path.join(ROOT, 'services', 'apikeys')).init();

  const app = express();
  app.set('trust proxy', true);
  app.use(security.helmetMw());
  app.use(require(path.join(ROOT, 'services', 'tunnel')).middleware);
  app.use('/api', security.apiLimiter);
  app.use(express.json({ limit: '256kb' }));
  app.use(express.urlencoded({ extended: false }));
  app.use(cookieParser(config.security.sessionSecret));
  app.use(security.issueCsrf);
  app.use('/static', express.static(path.join(ROOT, 'public', 'static'))); // CSS/JS Dashboard (như server.js)
  require(path.join(ROOT, 'modules', 'device-debug')).mount(app);
  app.use('/api', require(path.join(ROOT, 'routes', 'api')));
  app.use('/api', (req, res) => res.status(404).json({ ok: false, error: 'Not found' }));
  app.listen(PORT, '0.0.0.0', () => console.log(`[harness] AI Device Debug test server http://0.0.0.0:${PORT} DB=${COPY}`)); // eslint-disable-line no-console
}
main().catch((e) => { console.error(e); process.exit(1); });
