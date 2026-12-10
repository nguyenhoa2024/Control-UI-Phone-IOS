/**
 * server.js
 * -----------------------------------------------------------------------------
 * Điểm khởi động hệ thống CatVNC Gateway.
 *  - Express (API + static) + Helmet + Rate limit + CSRF
 *  - Socket.IO (dashboard realtime)  /socket.io
 *  - WebSocket View Control          /xscreen-ws  (bắc cầu RC: xem + điều khiển)
 *  - Monitor định kỳ (online/offline, hết hạn link/khách)
 */
'use strict';

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const url = require('url');
const express = require('express');
const cookieParser = require('cookie-parser');

const config = require('./config/config');
const db = require('./database/db');
const security = require('./middleware/security');
const apiRoutes = require('./routes/api');
const clientRoutes = require('./routes/client');
const socketIO = require('./websocket/socket');
const monitor = require('./services/monitor');
const logger = require('./services/logger');

// Chống SẬP tiến trình: 1 lỗi async lẻ (stream reset, promise reject) không được giết cả gateway 24/7.
process.on('unhandledRejection', (reason) => {
  logger.error('unhandledRejection', { message: String((reason && reason.message) || reason) }).catch(() => {});
});
process.on('uncaughtException', (err) => {
  logger.error('uncaughtException', { message: err && err.message, stack: err && err.stack }).catch(() => {});
  // Không exit — giữ dịch vụ sống (PM2 vẫn giám sát nếu quá nặng).
});

async function main() {
  config.ensureDirs();
  config.validate();
  await db.init();
  await require('./database/migrate').migrate();  // migration an toàn (role, index)
  await require('./services/apikeys').init(); // nạp API Key (DB, đổi được lúc chạy)

  const app = express();
  // Trust proxy để nhận đúng HTTPS/real-IP sau Cloudflare Tunnel.
  app.set('trust proxy', config.trustProxy ? true : false);

  const tunnel = require('./services/tunnel');

  // Bảo mật + parser
  app.use(security.helmetMw());
  app.use(require('compression')()); // nén gzip -> tải nhanh hơn (#27 hiệu năng)
  app.use(tunnel.middleware);          // gắn req.clientIp + nhận diện Cloudflare Tunnel

  // Reverse-proxy màn hình XXTouch — ĐẶT TRƯỚC body parser để proxy pipe được body POST
  // (nếu để sau express.json() thì body /deviceinfo, /daemon_spawn bị nuốt -> lỗi). Auth bằng phiên khách.
  const xxProxy = require('./services/xvc-proxy');
  app.all(['/xscreen', '/xscreen/*'], (req, res) => xxProxy.httpProxy(req, res)); // (cũ, tương thích ngược)
  // Tài nguyên viewer theo path RIÊNG từng máy -> cookie device-scoped, mở nhiều link cùng lúc không đè nhau.
  app.all(['/view/:slug/xscreen/snapshot', '/view/:slug/xscreen/daemon_spawn', '/view/:slug/xscreen/deviceinfo'],
    (req, res) => xxProxy.httpProxy(req, res));

  /* Rate-limit ĐẶT TRƯỚC body parser.
     Trước đây nó nằm sau, nên /api/lua/upload-file (hạn 5MB) bị đọc trọn 5MB vào RAM
     RỒI MỚI tính lượt và mới kiểm quyền — người lạ không có token vẫn ép được server
     nuốt 5MB mỗi request. Chặn ngay từ đầu thì thân request kia không bao giờ được đọc. */
  app.use('/api', security.apiLimiter);

  /* Lua Files nhận CẢ FILE nên phải tách parser riêng, mount TRƯỚC parser chung 256kb:
     · /lua/upload-file gửi RAW BYTES (không JSON) -> express.raw giữ nguyên từng byte,
       server tự đoán bảng mã. Đây là cách DUY NHẤT không hỏng chữ Việt: đi JSON thì bên gửi
       buộc phải giải mã byte -> chuỗi trước, giải mã sai là mất dữ liệu trước cả khi lên mạng.
     · các route /lua khác vẫn JSON nhưng nới hạn, vì 256kb không đủ cho file .lua vài trăm KB. */
  const LUA_LIMIT = '5mb';
  app.use('/api/lua/upload-file', express.raw({
    type: (req) => { const ct = String(req.headers['content-type'] || ''); return !!ct && !/application\/json/i.test(ct); },
    limit: LUA_LIMIT,
  }));
  app.use('/api/lua', express.json({ limit: LUA_LIMIT }));
  app.use(express.json({ limit: '256kb' }));
  app.use(express.urlencoded({ extended: false }));
  app.use(cookieParser(config.security.sessionSecret));
  app.use(security.issueCsrf);

  // CORS cho API: chỉ cho phép APP_URL (không dùng '*'), hỗ trợ API Key từ site ngoài.
  app.use('/api', (req, res, next) => {
    const origin = req.headers.origin;
    if (origin && origin === config.appUrl) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-csrf-token, X-API-Key');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });

  // Static: tài nguyên public
  // /static: luôn revalidate bằng ETag (no-cache) để cập nhật JS/CSS hiện ngay sau khi sửa.
  app.use('/static', express.static(path.join(config.root, 'public', 'static'), {
    etag: true,
    maxAge: 0,
    setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache'),
  }));

  // Route khách (trang xem + API khách)
  app.use('/', clientRoutes);

  // Device Proxy Manager (module độc lập, modules/device-proxy) — PHẢI đặt trước router /api cũ
  // vì router cũ chặn mọi /api/* bằng requireAdmin (phone dùng Device Token). Lỗi module không làm sập server.
  try { require('./modules/device-proxy').mount(app); } catch (e) { logger.error('device_proxy_mount', { message: e.message }).catch(() => {}); }
  // AI Device Debug Center (module độc lập, modules/device-debug) — cùng lý do phải đặt trước router /api cũ.
  try { require('./modules/device-debug').mount(app); } catch (e) { logger.error('device_debug_mount', { message: e.message }).catch(() => {}); }

  // API admin
  app.use('/api', apiRoutes);

  // Trang admin (SPA) — phục vụ cho '/' và các đường dẫn admin còn lại
  const adminIndex = path.join(config.root, 'public', 'admin', 'index.html');
  app.get(['/', '/login', '/admin', '/admin/*'], (req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate'); // luôn lấy index.html mới -> UI cập nhật ngay sau update
    res.sendFile(adminIndex);
  });

  // Health check
  app.get('/healthz', (req, res) => res.json({ ok: true, uptime: process.uptime() }));
  app.get('/health', (req, res) => res.json({
    success: true,
    status: 'online',
    tunnel: req.headers['cf-connecting-ip'] ? 'cloudflare' : 'local',
    port: config.port,
  }));

  // 404 API
  app.use('/api', (req, res) => res.status(404).json({ ok: false, error: 'Not found' }));

  // Bắt lỗi tập trung
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    /* Lỗi do PHÍA GỬI (JSON hỏng, body quá hạn) không phải sự cố máy chủ:
       trả đúng mã 4xx và KHÔNG ghi Nhật ký — nếu không, ai gõ bậy vào /api cũng
       đẻ ra một dòng 'http_error', vừa sai mã vừa làm rác log. */
    /* CHỈ nhận diện bằng err.type của body-parser. KHÔNG bắt theo `instanceof SyntaxError`:
       một JSON.parse hỏng ở controller (lỗi THẬT của server) cũng là SyntaxError — bắt rộng
       như vậy sẽ biến bug của mình thành 400 và nuốt luôn Nhật ký, che mất lỗi. */
    const t = err && err.type;
    if (t === 'entity.parse.failed') {
      if (res.headersSent) return;
      return res.status(400).json({ ok: false, error: 'Dữ liệu gửi lên không hợp lệ (JSON sai).' });
    }
    if (t === 'entity.too.large') {
      if (res.headersSent) return;
      return res.status(413).json({ ok: false, error: 'Dữ liệu gửi lên quá lớn.' });
    }
    logger.error('http_error', { message: err.message }).catch(() => {});
    if (res.headersSent) return;
    res.status(500).json({ ok: false, error: 'Lỗi máy chủ.' });
  });

  // HTTP/HTTPS server
  let server;
  if (config.https.enabled) {
    const opts = {
      key: fs.readFileSync(path.resolve(config.root, config.https.key)),
      cert: fs.readFileSync(path.resolve(config.root, config.https.cert)),
    };
    server = https.createServer(opts, app);
  } else {
    server = http.createServer(app);
  }

  // Socket.IO
  const io = socketIO.attach(server);

  // Định tuyến HTTP upgrade: WS màn hình View Control; để Socket.IO tự xử lý path của nó.
  server.on('upgrade', (req, socket, head) => {
    const pathname = url.parse(req.url).pathname;
    // Chấp nhận /xscreen-ws (cũ) và /view/<slug>/xscreen-ws (device-scoped -> cookie riêng máy)
    if (pathname === '/xscreen-ws' || /\/xscreen-ws$/.test(pathname)) {
      xxProxy.handleUpgrade(req, socket, head); // WS màn hình XXTouch (protocol RC) — xem + điều khiển
    }
    // Kênh phát MÀN HÌNH cho khách bằng H.264 (/view/<slug>/xscreen-fs).
    // Tách khỏi kênh RC vì RC là ống thô nối thẳng tới phone, không chèn hình vào được.
    else if (pathname && pathname.endsWith('/xscreen-fs')) {
      try { require('./services/view-stream').handleUpgrade(req, socket, head); }
      catch (_) { try { socket.destroy(); } catch (_) {} }
    }
    // Các path khác (vd /socket.io) do listener của Socket.IO xử lý — không đụng vào.
  });

  // Khởi động monitor
  monitor.start();
  // Dọn rác định kỳ 24h (độc lập, không đụng luồng xem/điều khiển)
  try { require('./services/janitor').start(); } catch (_) {}

  server.listen(config.port, '0.0.0.0', () => {
    const scheme = config.https.enabled ? 'https' : 'http';
    // eslint-disable-next-line no-console
    console.log(`\n✅ CatVNC Gateway đang chạy: ${scheme}://0.0.0.0:${config.port}`);
    console.log(`   APP_URL: ${config.appUrl}`);
    console.log(`   Admin:  ${config.appUrl}/`);
    console.log(`   Khách:  ${config.appUrl}/view/<slug>\n`);
  });

  // Tắt an toàn
  const shutdown = async (sig) => {
    console.log(`\n${sig} - đang tắt...`);
    monitor.stop();
    try { await db.close(); } catch (_) {}
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((e) => {
  // eslint-disable-next-line no-console
  console.error('Không khởi động được server:', e);
  process.exit(1);
});
