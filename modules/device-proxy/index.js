/**
 * modules/device-proxy/index.js
 * -----------------------------------------------------------------------------
 * DEVICE PROXY MANAGER — điểm gắn module (độc lập với code cũ).
 *
 *   require('./modules/device-proxy').mount(app)   // gọi TRƯỚC app.use('/api', apiRoutes)
 *
 * Gắn:
 *   /api/device-proxy/*   API riêng (admin: cookie JWT/API Key + CSRF; phone: Device Token)
 *   /device-proxy/        Trang UI "Quản lý Proxy" (đăng nhập admin)
 * Dùng lại (CHỈ IMPORT, không sửa): middleware/auth, middleware/security, database/db, services/crypto.
 */
'use strict';

const path = require('path');
const fs = require('fs');
const express = require('express');
const { requireAdmin, requireRole, verifyAdmin, ADMIN_COOKIE, STAFF_ROLES } = require('../../middleware/auth');
const { verifyCsrf } = require('../../middleware/security');
const store = require('./store');
const svc = require('./service');
const dispatcher = require('./dispatcher');
const proxyCheck = require('./lib/proxy-check');

const canManage = requireRole('admin', 'manager', 'developer');
let readyPromise = null;

function ready() {
  if (!readyPromise) readyPromise = store.init().then(() => dispatcher.start());
  return readyPromise;
}

const h = (fn) => (req, res) => Promise.resolve()
  .then(() => ready())
  .then(() => fn(req, res))
  .then((data) => { if (!res.headersSent) res.json({ ok: true, ...(data || {}) }); })
  .catch((e) => {
    if (res.headersSent) return;
    if (e instanceof svc.HttpError) return res.status(e.status).json({ ok: false, error: e.message, code: e.code });
    // eslint-disable-next-line no-console
    console.error('[device-proxy]', e && e.message);
    res.status(500).json({ ok: false, error: 'Lỗi máy chủ (device-proxy).' });
  });

const actorOf = (req) => (req.admin && (req.admin.username || req.admin.via)) || 'unknown';

/** Xác thực PHONE bằng Device Token (header X-Device-Id + X-Device-Token). */
async function requireDevice(req, res, next) {
  try {
    await ready();
    const dev = await svc.verifyDeviceToken(req.get('x-device-id'), req.get('x-device-token'));
    if (!dev) return res.status(401).json({ ok: false, error: 'Device Token không hợp lệ.' });
    req.dpDevice = dev;
    next();
  } catch (e) { next(e); }
}

/** Admin HOẶC device (device chỉ xem task của chính mình). */
function adminOrDevice(req, res, next) {
  if (req.get('x-device-token')) return requireDevice(req, res, next);
  return requireAdmin(req, res, next);
}

function buildRouter() {
  const r = express.Router();

  /* ------------------------- PHONE (Device Token) ------------------------- */
  r.get('/task/pending', requireDevice, h(async (req) => ({ task: await svc.claimPending(req.dpDevice) })));
  r.post('/task/result', requireDevice, h(async (req) => {
    const t = await svc.submitResult(req.dpDevice, req.body || {});
    return { status: t.status, task: t };
  }));
  r.get('/task/status/:taskId', adminOrDevice, h(async (req) => ({ task: await svc.taskStatus(req.params.taskId, req.dpDevice || null) })));

  /* -------------------------------- ADMIN --------------------------------- */
  r.use(requireAdmin);
  r.use(verifyCsrf);

  // Proxy
  r.post('/import', canManage, h(async (req) => ({ result: await svc.importText(req.body.text, req.body.defaultProtocol, req.body.label) })));
  r.get('/list', h(async (req) => svc.listProxies(req.query || {})));
  r.post('/proxy/update', canManage, h(async (req) => ({ proxy: await svc.updateProxy(req.body || {}) })));
  r.post('/proxy/delete', canManage, h(async (req) => svc.deleteProxies(req.body.ids)));
  r.post('/proxy/check', canManage, h(async (req) => {
    const p = await svc.proxyWithSecret(Number(req.body.id));
    if (!p) throw new svc.HttpError(404, 'Không tìm thấy proxy.');
    const c = await proxyCheck.check(p);
    await svc.markProxyCheck(p.id, c.ok, c.ip, c.error);
    return { check: c };
  }));

  // Device + gán
  r.get('/devices', h(async (req) => ({ devices: await svc.listDevices(req.query || {}) })));   // ?group=<tên nhóm Control All> | __none__
  r.get('/groups', h(async () => svc.listGroups()));                                            // nhóm Control All + số máy
  r.post('/assign', canManage, h(async (req) => svc.assign(req.body || {}, actorOf(req))));
  r.post('/unassign', canManage, h(async (req) => svc.unassign(req.body || {}, actorOf(req))));

  // Task
  r.post('/task/create', canManage, h(async (req) => {
    const out = await svc.createTasks(req.body || {}, actorOf(req));
    setImmediate(() => dispatcher.tick());
    return out;
  }));
  r.get('/task/list', h(async (req) => ({ tasks: await svc.listTasks(req.query || {}) })));
  r.get('/task/logs', h(async (req) => ({ logs: await svc.taskLogs(req.query || {}) })));
  r.post('/task/retry', canManage, h(async (req) => {
    const out = await svc.retryTask(req.body.taskId, actorOf(req));
    setImmediate(() => dispatcher.tick());
    return { result: out };
  }));
  r.post('/task/cancel', canManage, h(async (req) => svc.cancelTask(req.body.taskId, actorOf(req))));

  // Agent + token + cài đặt
  r.get('/agent/:deviceId', canManage, h(async (req, res) => {
    const dev = await svc.getDevice(req.params.deviceId);
    if (!dev) throw new svc.HttpError(404, 'Device không tồn tại.');
    const mode = req.query.mode === 'LOOP' ? 'LOOP' : 'ONESHOT';
    const code = await dispatcher.renderAgent(dev.id, mode);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="dpm-agent-${dev.id}-${mode.toLowerCase()}.lua"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(code);
  }));
  r.post('/device-token/regenerate', canManage, h(async (req) => {
    const dev = await svc.getDevice(req.body.deviceId);
    if (!dev) throw new svc.HttpError(404, 'Device không tồn tại.');
    await svc.ensureToken(dev.id, true);
    await store.log(null, dev.id, 'token_rotate', `${actorOf(req)} tạo lại Device Token`);
    return { deviceId: dev.id };
  }));
  r.get('/settings', h(async () => ({ settings: await svc.getSettings() })));
  r.post('/settings', requireRole('admin'), h(async (req) => ({ settings: await svc.saveSettings(req.body || {}) })));

  // Không rơi xuống router API cũ.
  r.use((req, res) => res.status(404).json({ ok: false, error: 'Not found' }));
  return r;
}

/**
 * ĐỒNG BỘ GIAO DIỆN với Dashboard: đọc (CHỈ ĐỌC) public/admin/index.html mỗi lần mở trang,
 * lấy đúng CSS của dashboard (kèm ?v=) + nguyên khối sidebar -> chèn vào trang Quản lý Proxy.
 * Menu/CSS cũ đổi thế nào trang này tự theo, không cần sửa admin.js.
 */
function renderShell(pub) {
  const tpl = fs.readFileSync(path.join(pub, 'index.html'), 'utf8');
  let adminHtml = '';
  try { adminHtml = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'admin', 'index.html'), 'utf8'); } catch (_) {}
  const css = (adminHtml.match(/<link[^>]+href="\/static\/css\/[^"]+"[^>]*>/g) || []).join('\n');
  let side = (adminHtml.match(/<aside class="sidebar[\s\S]*?<\/aside>/) || [''])[0];
  side = side
    // Trang này không chạy SPA admin.js -> mục menu cũ thành link thật về /admin/<trang>.
    .replace(/<a class="nav-link( active)?" data-page="([a-z]+)"/g, (m, act, page) =>
      `<a class="nav-link" data-page="${page}" href="${page === 'dashboard' ? '/admin' : '/admin/' + page}"`)
    .replace(/<a class="nav-link" href="\/device-proxy\/"/, '<a class="nav-link active" href="/device-proxy/"');
  if (!side) {
    side = '<aside class="sidebar glass"><div class="brand"><a href="/admin" class="text-reset text-decoration-none"><i class="bi bi-broadcast text-info"></i> <span>View Control</span></a></div>'
      + '<nav class="nav flex-column" id="menu"><a class="nav-link" href="/admin"><i class="bi bi-speedometer2"></i> <span class="nav-txt">Dashboard</span></a>'
      + '<a class="nav-link active" href="/device-proxy/"><i class="bi bi-diagram-3"></i> <span class="nav-txt">Quản lý Proxy</span></a></nav></aside>';
  }
  return tpl.replace('<!--DP_ADMIN_CSS-->', css).replace('<!--DP_SIDEBAR-->', side);
}

/** Gắn module vào app Express hiện có. */
function mount(app) {
  app.use('/api/device-proxy', buildRouter());

  const pub = path.join(__dirname, 'public');
  app.use('/device-proxy/assets', express.static(pub, {
    index: false, etag: true, maxAge: 0,
    setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache'),
  }));
  app.get(['/device-proxy', '/device-proxy/'], (req, res) => {
    const tok = req.cookies && req.cookies[ADMIN_COOKIE];
    const p = tok && verifyAdmin(tok);
    if (!p || !STAFF_ROLES.includes(p.role)) return res.redirect('/');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.type('html').send(renderShell(pub));
  });

  ready().catch((e) => {
    // eslint-disable-next-line no-console
    console.error('[device-proxy] init lỗi:', e && e.message);
    readyPromise = null; // lần gọi API sau sẽ thử lại
  });
}

module.exports = { mount, ready, dispatcher };
