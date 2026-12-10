/**
 * modules/device-proxy/test/harness.js
 * -----------------------------------------------------------------------------
 * Server THỬ NGHIỆM độc lập cho Device Proxy Manager — KHÔNG đụng server thật (PM2 :8000).
 *  - Dùng BẢN SAO CSDL (sqlite backup) -> bảng mới chỉ tạo trong bản sao.
 *  - Lắp middleware y hệt thứ tự server.js rồi mount module TRƯỚC router /api cũ.
 * Chạy:  node modules/device-proxy/test/harness.js [port]
 */
'use strict';

const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const PORT = Number(process.argv[2] || 8010);
const COPY = path.join(ROOT, 'database', 'backup', `dpm-harness-${PORT}.db`);

async function main() {
  // 1) Bản sao CSDL (an toàn khi DB đang mở WAL bởi server thật).
  if (!fs.existsSync(COPY) || process.env.DPM_FRESH === '1') {
    const Database = require('better-sqlite3');
    fs.mkdirSync(path.dirname(COPY), { recursive: true });
    for (const ext of ['', '-wal', '-shm']) { try { fs.unlinkSync(COPY + ext); } catch (_) {} }
    const src = new Database(path.join(ROOT, 'database', 'app.db'), { readonly: true, fileMustExist: true });
    await src.backup(COPY);
    src.close();
  }
  process.env.DB_SQLITE_PATH = COPY;
  process.env.DB_TYPE = 'sqlite';
  process.env.DEVICE_PROXY_PORT_OVERRIDE = String(PORT);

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

  // === điểm gắn module (đúng vị trí đề xuất trong server.js) ===
  require(path.join(ROOT, 'modules', 'device-proxy')).mount(app);
  app.use('/api', require(path.join(ROOT, 'routes', 'api')));
  app.use('/api', (req, res) => res.status(404).json({ ok: false, error: 'Not found' }));

  app.listen(PORT, '0.0.0.0', () => {
    // eslint-disable-next-line no-console
    console.log(`[harness] Device Proxy Manager test server http://0.0.0.0:${PORT}  DB=${COPY}`);
  });
}

main().catch((e) => { console.error(e); process.exit(1); });
