/**
 * services/xvc-proxy.js
 * -----------------------------------------------------------------------------
 * Reverse-proxy cho thiết bị View Control (app web XXTouch/MKTouch).
 *  - HTTP: /xscreen/*  -> http://<device>:<http_port>  (chỉ viewer riêng + /snapshot + deviceinfo/daemon_spawn)
 *  - WS:   /xscreen-ws -> ws://<device>:<ws_port>  (raw pipe, protocol "RC" — điều khiển chạm)
 * Xác thực bằng cookie view_token (phiên khách). ẨN IP/port + chặn API file/code của phone.
 *
 * Tối ưu: (1) cache ngữ cảnh phiên (khỏi query DB mỗi khung), (2) gộp+cache snapshot theo
 * thiết bị (nhiều viewer cùng máy chỉ kéo 1 ảnh). Bền vững: buffer response + timeout + dọn socket.
 */
'use strict';

const http = require('http');
const net = require('net');
const url = require('url');
// Agent keep-alive tới PHONE: tái dùng TCP giữa các frame snapshot -> bỏ bắt tay TCP mỗi khung
// => độ trễ thấp hơn, FPS cao hơn (điều khiển MƯỢT hơn). Phone không hỗ trợ keep-alive -> tự về như cũ.
const phoneAgent = new http.Agent({ keepAlive: true, keepAliveMsecs: 15000, maxSockets: 12, maxFreeSockets: 6 });
const fs = require('fs');
const path = require('path');
const cookie = require('cookie');
const config = require('../config/config');
const models = require('../database/models');
const sessions = require('./session-store');
const realtime = require('./realtime');
const { clientToken } = require('../middleware/auth');
const { VIEW_COOKIE } = require('../controllers/clientController');

// Đường dẫn dịch vụ màn hình (ép cứng khi spawn — chặn chạy script khác)
const SCREEN_SERVICE = '/var/mobile/Media/1ferver/bin/web-screen.lua';
const DEVICE_TIMEOUT = 15000;   // ms: timeout mọi request tới phone (tránh treo/rò FD)
const CTX_TTL = 2000;           // ms: cache ngữ cảnh phiên (kick/revoke có hiệu lực trong ~2s)

// Trang "vào xem" -> phục vụ VIEWER RIÊNG của gateway (không dùng screen.html của phone)
const VIEWER_PATHS = new Set(['/', '/screen.html', '/index.html', '/xscreen', '/xscreen/']);

// Nạp & cache template viewer tự build (public/view/xvc.html)
let _tpl = null;
let _tplMtime = 0;
/* Nhớ nội dung trang khách để khỏi đọc file mỗi lượt, NHƯNG phải kiểm tra file có đổi không.
   Bản cũ đọc MỘT LẦN rồi nhớ mãi: sửa xvc.html xong mà tiến trình chưa khởi động lại thì
   khách VẪN NHẬN BẢN CŨ. Đã dính thật — sửa nhiều lần mà người dùng vẫn báo lỗi y nguyên,
   vì thứ họ nhận được không phải thứ mình vừa sửa.
   Kiểm tra thời điểm sửa file rất rẻ (statSync ~microgiây) so với việc gửi nhầm bản cũ. */
function viewerTemplate() {
  const f = path.join(__dirname, '..', 'public', 'view', 'xvc.html');
  try {
    const m = fs.statSync(f).mtimeMs;
    if (_tpl == null || m !== _tplMtime) { _tpl = fs.readFileSync(f, 'utf8'); _tplMtime = m; }
  } catch (_) {
    if (_tpl == null) _tpl = fs.readFileSync(f, 'utf8');
  }
  return _tpl;
}

/** Trả HTML viewer, bơm cấu hình thiết bị. Không obfuscate (giữ điều khiển ổn định). */
function serveViewer(res, d, viewOnly, unlockHome) {
  const cfg = JSON.stringify({ name: d.name, slug: d.slug, viewOnly: !!viewOnly, unlockHome: unlockHome !== false }).replace(/</g, '\\u003c');
  const html = viewerTemplate().replace('<head>', '<head>\n<script>window.__XVC__=' + cfg + ';</script>');
  res.status(200);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(html);
}

// ---- Cache ngữ cảnh phiên: khỏi jwt.verify + 2 query SQLite mỗi khung snapshot ----
const ctxCache = new Map(); // token -> { ctx, exp }
async function ctxFromReq(req) {
  const raw = req.headers.cookie || '';
  const q = url.parse(req.url, true).query || {};
  const token = (cookie.parse(raw)[VIEW_COOKIE]) || q.token;
  if (!token) return null;
  const now = Date.now();
  const hit = ctxCache.get(token);
  if (hit && hit.exp > now) return hit.ctx;

  const payload = clientToken.verify(token);
  if (!payload) { ctxCache.delete(token); return null; }
  const valid = await sessions.isValid(payload.sid);
  if (!valid.ok) { ctxCache.delete(token); return null; }
  const d = await models.getDevice(payload.deviceId);
  if (!d || !d.enabled || d.screen_type !== 'xxxviewcontrol') return null;
  // Ưu tiên ghi đè của link (payload.vo: 1=chỉ xem, 0=điều khiển); nếu không có thì theo thiết bị.
  const viewOnly = (payload.vo != null) ? !!payload.vo : !!d.view_only;
  const unlockHome = (payload.uh != null) ? !!payload.uh : true; // mặc định CHO bấm Home (giữ hành vi cũ)
  const ctx = { device: d, sid: payload.sid, viewOnly, unlockHome, admin: !!payload.adm };

  if (ctxCache.size > 500) { for (const [k, v] of ctxCache) if (v.exp <= now) ctxCache.delete(k); }
  ctxCache.set(token, { ctx, exp: now + CTX_TTL });
  return ctx;
}
/** Xoá cache 1 phiên (gọi khi kick/revoke để có hiệu lực tức thì). */
function bustSession(sid) {
  if (!sid) return;
  for (const [k, v] of ctxCache) if (v.ctx && v.ctx.sid === sid) ctxCache.delete(k);
}
/** Xoá cache MỌI phiên của 1 thiết bị -> đổi mật khẩu/kick có hiệu lực NGAY (khách cũ không xem tiếp được). */
function bustDevice(deviceId) {
  for (const [k, v] of ctxCache) if (v.ctx && v.ctx.device && v.ctx.device.id === deviceId) ctxCache.delete(k);
}
// Quét định kỳ entry hết hạn (trước chỉ dọn cơ hội khi chèn mới và size > 500 -> token đã hết hạn nằm lại mãi)
setInterval(() => { const now = Date.now(); for (const [k, v] of ctxCache) if (v.exp <= now) ctxCache.delete(k); }, 30000).unref();

/** Gọi phone, BUFFER toàn bộ response (JPG/JSON đều nhỏ) + timeout + bắt lỗi (không để crash). */
function proxyToDevice(d, method, pathStr, body) {
  return new Promise((resolve, reject) => {
    const headers = { host: d.host + ':' + d.http_port };
    if (body != null) { headers['content-type'] = 'application/json'; headers['content-length'] = Buffer.byteLength(body); }
    const preq = http.request({ host: d.host, port: d.http_port, path: pathStr, method, headers, agent: phoneAgent }, (pres) => {
      const chunks = [];
      let n = 0;
      pres.on('data', (c) => { n += c.length; if (n > 8 * 1024 * 1024) { pres.destroy(); reject(new Error('too_large')); } else chunks.push(c); });
      pres.on('end', () => resolve({ status: pres.statusCode || 200, headers: pres.headers, buf: Buffer.concat(chunks) }));
      pres.on('error', reject);
    });
    preq.on('error', reject);
    preq.setTimeout(DEVICE_TIMEOUT, () => preq.destroy(new Error('device_timeout')));
    preq.end(body != null ? body : undefined);
  });
}

// Snapshot: forward CHỈ tham số hợp lệ (chặn truyền tham số lạ vào API phone). Bỏ 't' (cache-buster của browser).
// KHÔNG gộp/cache chung: giữ n luồng song song của viewer -> FPS cao (đa số máy 1 viewer).
// LUÔN tôn trọng compress/zoom client gửi (kể cả khách chọn "HD" khi xem qua domain public) — KHÔNG tự ý ép chất lượng thấp hơn.
function buildSnapshotPath(q) {
  const p = new url.URLSearchParams();
  p.set('ext', ['jpg', 'png'].includes(String(q.ext)) ? String(q.ext) : 'jpg');
  const c = Number(q.compress); p.set('compress', c >= 0 && c <= 1 ? String(c) : '0.5');
  const z = Number(q.zoom); p.set('zoom', z > 0 && z <= 1 ? String(z) : '1');
  return '/snapshot?' + p.toString();
}

const HOP = new Set(['connection', 'keep-alive', 'transfer-encoding', 'content-length', 'content-encoding']);
function sendBuf(res, out, extraNoStore) {
  if (res.writableEnded) return;
  res.status(out.status || 200);
  for (const [k, v] of Object.entries(out.headers || {})) { if (!HOP.has(k.toLowerCase())) res.setHeader(k, v); }
  if (extraNoStore) res.setHeader('Cache-Control', 'no-store');
  res.end(out.buf);
}

/** Express handler cho /xscreen/* — chỉ phục vụ XEM + ĐIỀU KHIỂN, không lộ code phone. */
async function httpProxy(req, res) {
  let ctx;
  try { ctx = await ctxFromReq(req); } catch (_) { ctx = null; }
  if (!ctx) return res.status(401).send('Phiên xem không hợp lệ.');
  const d = ctx.device;

  const method = (req.method || 'GET').toUpperCase();
  // Chấp nhận cả /xscreen/... lẫn /view/<slug>/xscreen/... (device-scoped) -> lấy phần sau /xscreen.
  const rawPath = req.url.replace(/^.*?\/xscreen/, '') || '/';
  let pathname = rawPath.split('?')[0];
  // Chuẩn hoá + chặn traversal (kể cả %2e-encoded, backslash, null byte)
  let decoded; try { decoded = decodeURIComponent(pathname); } catch (_) { return res.status(400).send('Đường dẫn không hợp lệ.'); }
  if (/\.\.|[\\\0]/.test(decoded)) return res.status(403).send('Không hợp lệ.');
  pathname = decoded;

  // Trang xem -> viewer riêng của gateway (không proxy screen.html/js của phone)
  if (method === 'GET' && VIEWER_PATHS.has(pathname)) return serveViewer(res, d, ctx.viewOnly, ctx.unlockHome);

  try {
    if (method === 'GET' && pathname === '/snapshot') {
      // Đếm khách CHỈ XEM đang kéo snapshot (view-only không có WS) -> Live Screen/viewer count hiện đúng.
      const ip = req.headers['cf-connecting-ip'] || (req.socket && req.socket.remoteAddress) || null;
      sessions.touchSnapshotViewer({ sid: ctx.sid, deviceId: d.id, ip, ua: (req.headers['user-agent'] || '').slice(0, 250) });
      const q = url.parse(req.url, true).query || {};
      const out = await proxyToDevice(d, 'GET', buildSnapshotPath(q), null); // buffer + timeout, song song theo request
      return sendBuf(res, out, true);
    }
    if (method === 'POST' && pathname === '/daemon_spawn') {
      if (ctx.viewOnly) return res.status(403).send('Thiết bị ở chế độ chỉ xem.');
      const out = await proxyToDevice(d, 'POST', '/daemon_spawn', JSON.stringify({ filename: SCREEN_SERVICE }));
      return sendBuf(res, out);
    }
    if (method === 'POST' && pathname === '/deviceinfo') {
      const out = await proxyToDevice(d, 'POST', '/deviceinfo', '');
      return sendBuf(res, out);
    }
    return res.status(403).send('Không cho phép thao tác này.'); // chặn WebDAV, read_file, spawn tuỳ ý...
  } catch (_) {
    if (!res.headersSent) res.status(502).send('Thiết bị không phản hồi.');
  }
}

/**
 * Trang viewer giữ slug trên URL: GET /view/:slug/xscreen(/)
 * Thiết bị lấy từ phiên (cookie), bắt buộc khớp slug — sai/chưa đăng nhập thì về cổng nhập mật khẩu.
 */
async function viewerPage(req, res) {
  const slug = (req.params && req.params.slug) || '';
  let ctx;
  try { ctx = await ctxFromReq(req); } catch (_) { ctx = null; }
  if (!ctx || (slug && ctx.device.slug !== slug)) {
    return res.redirect('/view/' + encodeURIComponent(slug));
  }
  return serveViewer(res, ctx.device, ctx.viewOnly, ctx.unlockHome);
}

const cleanHdr = (v) => String(v || '').replace(/[\r\n]/g, ''); // chặn header injection vào handshake phone

/** Xử lý HTTP upgrade cho /xscreen-ws -> ws://device:ws_port (raw pipe). */
function handleUpgrade(req, socket, head) {
  socket.on('error', () => {}); // guard: gắn 'error' NGAY để client reset trong lúc chờ ctxFromReq không gây uncaughtException
  socket.setNoDelay(true); // tắt Nagle chiều browser->gateway (đối xứng với dev.setNoDelay) -> giảm độ trễ lệnh chạm
  // Chống CSWSH: Origin phải khớp domain hoặc cùng host (local). Bỏ qua nếu không có Origin (client không phải browser).
  const origin = req.headers['origin'];
  if (origin) {
    let ohost = null; try { ohost = new url.URL(origin).host; } catch (_) {}
    if (origin !== config.appUrl && !(ohost && ohost === req.headers.host)) { try { socket.destroy(); } catch (_) {} return; }
  }

  ctxFromReq(req).then((ctx) => {
    if (!ctx || ctx.viewOnly) { try { socket.destroy(); } catch (_) {} return; } // chỉ-xem: cấm điều khiển
    const d = ctx.device;
    sessions.dropSnapshotViewer(ctx.sid); // sid này chuyển sang kênh WS -> gỡ bản đếm-qua-snapshot TRƯỚC khi đếm (khỏi tự chặn mình)
    // ADMIN điều khiển (Control All / đồng bộ) -> BỎ QUA giới hạn max_viewers (luôn vào được, không "máy được máy không")
    if (!ctx.admin && d.max_viewers > 0 && sessions.count(d.id) >= d.max_viewers) { try { socket.destroy(); } catch (_) {} return; }

    const ip = req.headers['cf-connecting-ip'] || (req.socket && req.socket.remoteAddress) || null;
    const viewer = sessions.register({
      sid: ctx.sid, deviceId: d.id, ip,
      ua: (req.headers['user-agent'] || '').slice(0, 250),
      admin: ctx.admin, // ADMIN điều khiển -> không chiếm slot khách, không đếm là "khách xem"
      close: () => { try { socket.destroy(); } catch (_) {} },
    });
    realtime.toAdmins('viewers', sessions.snapshot());

    let dev = null, cleaned = false;
    const cleanup = () => {
      if (cleaned) return; cleaned = true;
      try { if (dev) dev.destroy(); } catch (_) {}   // LUÔN đóng socket tới phone (kể cả client đóng sạch)
      sessions.unregister(viewer);
      realtime.toAdmins('viewers', sessions.snapshot());
    };
    socket.on('close', cleanup);
    socket.on('error', cleanup);

    dev = net.connect(d.ws_port, d.host, () => {
      dev.setTimeout(0); // đã kết nối -> tắt idle-timeout (phiên điều khiển có thể im lặng ngắn)
      const lines = [
        'GET / HTTP/1.1',
        'Host: ' + d.host + ':' + d.ws_port,
        'Upgrade: websocket',
        'Connection: Upgrade',
        'Sec-WebSocket-Key: ' + cleanHdr(req.headers['sec-websocket-key']),
        'Sec-WebSocket-Version: ' + cleanHdr(req.headers['sec-websocket-version'] || '13'),
      ];
      if (req.headers['sec-websocket-protocol']) lines.push('Sec-WebSocket-Protocol: ' + cleanHdr(req.headers['sec-websocket-protocol']));
      if (origin) lines.push('Origin: ' + cleanHdr(origin));
      dev.write(lines.join('\r\n') + '\r\n\r\n');
      if (head && head.length) dev.write(head);
      dev.pipe(socket);
      socket.pipe(dev);
    });
    dev.setNoDelay(true);
    dev.setTimeout(DEVICE_TIMEOUT, () => { try { dev.destroy(); } catch (_) {} });
    dev.on('error', () => { try { socket.destroy(); } catch (_) {} });
    dev.on('close', () => { try { socket.destroy(); } catch (_) {} });
  }).catch(() => { try { socket.destroy(); } catch (_) {} });
}

/** Lấy 1 ảnh snapshot của thiết bị cho ADMIN giám sát (Live Screen) — không cần phiên khách. */
async function adminSnapshot(d, q) { return proxyToDevice(d, 'GET', buildSnapshotPath(q || {}), null); }

module.exports = { httpProxy, handleUpgrade, ctxFromReq, viewerPage, bustSession, bustDevice, adminSnapshot };
