/**
 * controllers/deviceController.js
 * -----------------------------------------------------------------------------
 * CRUD thiết bị + các thao tác vận hành: đổi/random password, kick viewer,
 * tạo link, bật/tắt, test kết nối, thu hồi phiên.
 *
 * Nguyên tắc: Password VNC lưu mã hóa AES-256; Website Password lưu bcrypt.
 * Không endpoint nào trả plaintext của hai loại này ra ngoài.
 */
'use strict';

const bcrypt = require('bcryptjs');
const db = require('../database/db');
const crypto = require('../services/crypto');
const logger = require('../services/logger');
const sessions = require('../services/session-store');
const monitor = require('../services/monitor');
const models = require('../database/models');
const config = require('../config/config');
const realtime = require('../services/realtime');
const { clientToken } = require('../middleware/auth');
const { VIEW_COOKIE } = require('./clientController');

/** Chạy fn(item) cho mọi item với GIỚI HẠN số việc chạy đồng thời (giữ thứ tự kết quả). */
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let idx = 0;
  const n = Math.min(Math.max(1, limit | 0), items.length || 1);
  async function worker() { while (idx < items.length) { const i = idx++; out[i] = await fn(items[i], i); } }
  await Promise.all(Array.from({ length: n }, worker));
  return out;
}

/** Chuẩn hóa slug từ chuỗi. */
function slugify(s) {
  return String(s || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd').replace(/Đ/g, 'd')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    .slice(0, 60) || ('dev-' + crypto.randomToken(3));
}

async function uniqueSlug(base, excludeId = null) {
  let slug = slugify(base);
  let i = 1;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const row = await db.get('SELECT id FROM devices WHERE slug=?', [slug]);
    if (!row || row.id === excludeId) return slug;
    slug = `${slugify(base)}-${++i}`;
  }
}

/** GET /api/device/list */
async function list(req, res) {
  const rows = await db.all('SELECT * FROM devices ORDER BY id DESC');
  const viewers = sessions.snapshot();
  // light=1 (vòng poll Live/Control All) hoặc API Key -> KHÔNG giải mã mật khẩu web (nhẹ + không gửi pass lặp)
  const light = req.query.light === '1' || req.viaApiKey;
  // Mật khẩu web dạng THÔ chỉ dành cho người quản lý thiết bị. Vai trò 'viewer' (chỉ đọc)
  // và 'developer' trước đây vẫn nhận được -> chỉ-đọc mà cầm được mật khẩu vào xem mọi máy.
  const role = (req.admin && req.admin.role) || '';
  const canSeePassword = !req.viaApiKey && (role === 'admin' || role === 'manager');
  const out = rows.map((d) => {
    const s = models.sanitizeForAdmin(d, { light });
    s.viewers = viewers[d.id] || 0;
    if (!canSeePassword) delete s.web_password; // API Key developer / vai trò chỉ đọc KHÔNG nhận mật khẩu thô
    return s;
  });
  res.json({ ok: true, devices: out });
}

/** GET /api/device/status — trạng thái realtime rút gọn */
async function status(req, res) {
  const rows = await db.all('SELECT id, status, last_ping FROM devices');
  const viewers = sessions.snapshot();
  res.json({
    ok: true,
    devices: rows.map((d) => ({
      id: d.id, status: d.status, ping: d.last_ping, viewers: viewers[d.id] || 0,
    })),
  });
}

/** POST /api/device/add */
// Chèn 1 thiết bị vào DB — dùng chung cho add() và addBulk(). Trả { id, slug, web_password? }.
async function insertDevice(b) {
  if (!b.host) b.host = b.name;   // Không nhập IP LAN -> dùng Tên máy làm host (khách hay đặt tên = IP)
  const now = Date.now();
  // Slug tự sinh: "phone-" + octet cuối của IP (vd 192.168.1.234 -> phone-234). Có nhập slug thì dùng slug.
  let slugBase = b.slug;
  if (!slugBase) {
    const lastOctet = String(b.host || '').split('.').pop().trim();
    slugBase = /^[0-9]+$/.test(lastOctet) ? ('phone-' + lastOctet) : (b.name || b.host);
  }
  const slug = await uniqueSlug(slugBase);
  const vncEnc = b.vnc_password ? crypto.encrypt(b.vnc_password) : '';
  // Không nhập mật khẩu web -> TỰ SINH ngẫu nhiên (trả về để admin cấp cho khách)
  const autoPw = !b.web_password;
  const webPw = autoPw ? crypto.randomPassword(10) : String(b.web_password);
  const webHash = await bcrypt.hash(webPw, 10); // async: ~100ms/lần, KHÔNG chặn event loop (add-bulk tới 512 máy)
  const webEnc = crypto.encrypt(webPw);

  const r = await db.run(
    `INSERT INTO devices
      (slug, name, model, ios_version, host, port, screen_type, http_port, ws_port,
       vnc_password_enc, web_password_hash, web_password_enc,
       customer_id, view_only, max_viewers, default_link_ttl, enabled, note, status, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      slug, b.name, b.model || '', b.ios_version || '', b.host, Number(b.port) || 5900,
      b.screen_type === 'xxxviewcontrol' ? 'xxxviewcontrol' : 'vnc',
      Number(b.http_port) || 46952, Number(b.ws_port) || 46968,
      vncEnc, webHash, webEnc, b.customer_id || null,
      b.view_only === false || b.view_only === 0 ? 0 : 1,
      Number.isFinite(+b.max_viewers) ? +b.max_viewers : 1,
      Number.isFinite(+b.default_link_ttl) ? +b.default_link_ttl : 180, // mặc định 3 phút
      1, b.note || '', 'offline', now, now,
    ]
  );
  return { id: r.lastID, slug, web_password: autoPw ? webPw : undefined };
}

async function add(req, res) {
  const b = req.body || {};
  if (!b.name) return res.status(400).json({ ok: false, error: 'Cần tối thiểu Tên máy.' });
  const out = await insertDevice(b);
  await logger.info('device_add', { deviceId: out.id, message: b.name + (out.web_password ? ' (tự sinh mật khẩu web)' : ''), ip: req.ip });
  res.json({ ok: true, id: out.id, slug: out.slug, web_password: out.web_password });
}

/* ----- QUÉT & THÊM NHIỀU IP 1 LẦN (phone farm) ----- */
const net = require('net');
// TCP probe nhanh (timeout ngắn) để quét cả dải cho lẹ.
function tcpProbe(host, port, timeoutMs) {
  return new Promise((resolve) => {
    const s = new net.Socket(); let done = false; const start = Date.now();
    const fin = (r) => { if (done) return; done = true; try { s.destroy(); } catch (_) {} resolve(r); };
    s.setTimeout(timeoutMs || 900);
    s.once('connect', () => fin({ online: true, ping: Date.now() - start }));
    s.once('timeout', () => fin({ online: false }));
    s.once('error', () => fin({ online: false }));
    try { s.connect(port, host); } catch (_) { fin({ online: false }); }
  });
}
// Phân tích ô nhập dải IP -> danh sách IP. Hỗ trợ: "a.b.c.x-y", "a.b.c" (=.1-254), IP đơn, "IP1-IP2", list phân cách phẩy/xuống dòng.
function parseIpRange(input) {
  const ips = [], seen = new Set();
  const MAX_IPS = 4096;                                     // chặn TỔNG IP (kể cả nhiều token IP đơn) -> tránh quét bùng nổ / cạn socket
  const push = (ip) => { if (ips.length >= MAX_IPS) return; if (!seen.has(ip) && ip.split('.').every((o) => +o >= 0 && +o <= 255)) { seen.add(ip); ips.push(ip); } };
  String(input || '').split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean).forEach((tok) => {
    let m;
    if ((m = tok.match(/^(\d{1,3}\.\d{1,3}\.\d{1,3})\.(\d{1,3})-(\d{1,3})$/))) {
      let a = +m[2], z = +m[3]; if (a > z) { const t = a; a = z; z = t; }
      for (let i = a; i <= z && ips.length < 2048; i++) push(m[1] + '.' + i);
    } else if ((m = tok.match(/^(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})-(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/))) {
      const p1 = m[1].split('.'), p2 = m[2].split('.');
      if (p1.slice(0, 3).join('.') === p2.slice(0, 3).join('.')) { const base = p1.slice(0, 3).join('.'); let a = +p1[3], z = +p2[3]; if (a > z) { const t = a; a = z; z = t; } for (let i = a; i <= z && ips.length < 2048; i++) push(base + '.' + i); }
    } else if (/^(\d{1,3}\.\d{1,3}\.\d{1,3})\.\*$/.test(tok)) { // a.b.c.* -> cả lớp .1-254
      const base = tok.slice(0, -2);
      for (let i = 1; i <= 254 && ips.length < 2048; i++) push(base + '.' + i);
    } else if (/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(tok)) {       // a.b.c -> cả lớp .1-254
      for (let i = 1; i <= 254 && ips.length < 2048; i++) push(tok + '.' + i);
    } else if (/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(tok)) { push(tok); }
  });
  return ips;
}

// POST /api/device/scan — dò cổng View Control trên từng IP, trả các máy ONLINE (kèm đã-có-chưa).
async function scan(req, res) {
  const b = req.body || {};
  const port = Number(b.httpPort) || 46952;
  const ips = parseIpRange(b.range);
  if (!ips.length) return res.status(400).json({ ok: false, error: 'Dải IP không hợp lệ. Ví dụ: 192.168.1.1-254' });
  const existing = new Set((await db.all('SELECT host FROM devices')).map((r) => String(r.host)));
  const results = [];
  let idx = 0; const CONC = 64;
  async function worker() { while (idx < ips.length) { const ip = ips[idx++]; const r = await tcpProbe(ip, port, 900); if (r.online) results.push({ host: ip, online: true, exists: existing.has(ip), ping: r.ping }); } }
  await Promise.all(Array.from({ length: Math.min(CONC, ips.length) }, worker));
  const num = (ip) => ip.split('.').reduce((a, o) => a * 256 + (+o), 0);
  results.sort((a, c) => num(a.host) - num(c.host));
  res.json({ ok: true, scanned: ips.length, port, results });
}

// POST /api/device/add-bulk — thêm hàng loạt IP thành thiết bị View Control (bỏ qua IP đã có).
async function addBulk(req, res) {
  const b = req.body || {};
  const hosts = (Array.isArray(b.hosts) ? b.hosts : []).map((h) => String(h).trim()).filter((h) => /^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h));
  if (!hosts.length) return res.status(400).json({ ok: false, error: 'Thiếu danh sách IP.' });
  if (hosts.length > 512) return res.status(413).json({ ok: false, error: 'Quá nhiều máy 1 lần (>512).' });
  const existing = new Set((await db.all('SELECT host FROM devices')).map((r) => String(r.host)));
  const httpPort = Number(b.httpPort) || 46952, wsPort = Number(b.wsPort) || 46968, port = Number(b.port) || 5900;
  const added = [], skipped = [];
  for (const host of hosts) {
    if (existing.has(host)) { skipped.push(host); continue; }
    const out = await insertDevice({ name: host, host, screen_type: 'xxxviewcontrol', http_port: httpPort, ws_port: wsPort, port });
    existing.add(host); added.push({ host, id: out.id, slug: out.slug });
  }
  await logger.info('device_scan_add', { message: `Quét thêm ${added.length} máy` + (skipped.length ? ` (bỏ ${skipped.length} đã có)` : ''), ip: req.ip });
  res.json({ ok: true, added, skipped });
}

/** POST /api/device/update */
async function update(req, res) {
  const b = req.body || {};
  const d = await models.resolveDevice(models.deviceRef(b));
  if (!d) return res.status(404).json({ ok: false, error: 'Không tìm thấy thiết bị.' });

  const fields = [];
  const params = [];
  const setIf = (col, val) => { if (val !== undefined) { fields.push(`${col}=?`); params.push(val); } };

  if (b.slug !== undefined) setIf('slug', await uniqueSlug(b.slug, d.id));
  setIf('name', b.name);
  setIf('model', b.model);
  setIf('ios_version', b.ios_version);
  setIf('host', b.host);
  if (b.port !== undefined) setIf('port', Number(b.port) || 5900);
  if (b.screen_type !== undefined) setIf('screen_type', b.screen_type === 'xxxviewcontrol' ? 'xxxviewcontrol' : 'vnc');
  if (b.http_port !== undefined) setIf('http_port', Number(b.http_port) || 46952);
  if (b.ws_port !== undefined) setIf('ws_port', Number(b.ws_port) || 46968);
  setIf('customer_id', b.customer_id === '' ? null : b.customer_id);
  if (b.view_only !== undefined) setIf('view_only', b.view_only ? 1 : 0);
  if (b.max_viewers !== undefined) setIf('max_viewers', Number(b.max_viewers) || 0);
  if (b.default_link_ttl !== undefined) setIf('default_link_ttl', Number(b.default_link_ttl) || 180);
  setIf('note', b.note);
  if (b.vnc_password) setIf('vnc_password_enc', crypto.encrypt(b.vnc_password));
  if (b.web_password) {                          // đổi mật khẩu web ngay trong form Sửa
    setIf('web_password_hash', await bcrypt.hash(b.web_password, 10));
    setIf('web_password_enc', crypto.encrypt(b.web_password));
  }

  if (!fields.length) return res.json({ ok: true, unchanged: true });
  fields.push('updated_at=?'); params.push(Date.now());
  params.push(d.id);
  await db.run(`UPDATE devices SET ${fields.join(', ')} WHERE id=?`, params);
  await logger.info('device_update', { deviceId: d.id, message: d.name, ip: req.ip });
  res.json({ ok: true });
}

/** POST /api/device/delete */
async function remove(req, res) {
  const d = await models.resolveDevice(models.deviceRef(req.body));
  if (!d) return res.status(404).json({ ok: false, error: 'Không tìm thấy thiết bị.' });
  const id = d.id;
  await sessions.kickDevice(id, 'kick_all');
  await db.run('DELETE FROM links WHERE device_id=?', [id]);
  await db.run('DELETE FROM sessions WHERE device_id=?', [id]);
  await db.run('DELETE FROM devices WHERE id=?', [id]);
  await logger.warn('device_delete', { deviceId: id, message: d.name, ip: req.ip });
  res.json({ ok: true });
}

/** POST /api/device/change-password — đổi Website Password của khách */
async function changePassword(req, res) {
  const { web_password } = req.body || {};
  const d = await models.resolveDevice(models.deviceRef(req.body));
  if (!d) return res.status(404).json({ ok: false, error: 'Không tìm thấy thiết bị.' });
  if (!web_password || web_password.length < 4) {
    return res.status(400).json({ ok: false, error: 'Mật khẩu tối thiểu 4 ký tự.' });
  }
  const id = d.id;
  await db.run('UPDATE devices SET web_password_hash=?, web_password_enc=?, updated_at=? WHERE id=?',
    [await bcrypt.hash(web_password, 10), crypto.encrypt(web_password), Date.now(), id]);
  // Thu hồi mọi phiên + kick viewer => khách cũ mất quyền ngay
  await sessions.kickDevice(id, 'change_password');
  await db.run('UPDATE sessions SET revoked=1 WHERE device_id=?', [id]);
  await logger.info('change_password', { deviceId: id, message: d.name, ip: req.ip });
  realtime.toAdmins('device_changed', { id });
  res.json({ ok: true });
}

/** POST /api/device/random-password — sinh Website Password mạnh */
async function randomPassword(req, res) {
  const d = await models.resolveDevice(models.deviceRef(req.body));
  if (!d) return res.status(404).json({ ok: false, error: 'Không tìm thấy thiết bị.' });
  const id = d.id;
  const pw = crypto.randomPassword(10);
  await db.run('UPDATE devices SET web_password_hash=?, web_password_enc=?, updated_at=? WHERE id=?',
    [await bcrypt.hash(pw, 10), crypto.encrypt(pw), Date.now(), id]);
  await sessions.kickDevice(id, 'random_password');
  await db.run('UPDATE sessions SET revoked=1 WHERE device_id=?', [id]);
  await logger.info('random_password', { deviceId: id, message: d.name, ip: req.ip });
  realtime.toAdmins('device_changed', { id });
  // Trả plaintext MỘT LẦN cho admin sao chép (đây là Website Password, không phải VNC password)
  res.json({ ok: true, password: pw });
}

/** POST /api/device/kick — kick 1 viewer theo sid */
async function kick(req, res) {
  const { sid } = req.body || {};
  if (!sid) return res.status(400).json({ ok: false, error: 'Thiếu sid.' });
  const done = await sessions.kickSession(sid, 'kick');
  res.json({ ok: true, kicked: done });
}

/** POST /api/device/kick-all — kick toàn bộ viewer 1 thiết bị */
async function kickAll(req, res) {
  const d = await models.resolveDevice(models.deviceRef(req.body));
  if (!d) return res.status(404).json({ ok: false, error: 'Không tìm thấy thiết bị.' });
  const n = await sessions.kickDevice(d.id, 'kick_all');
  res.json({ ok: true, kicked: n });
}

/** POST /api/device/reset-session — thu hồi toàn bộ phiên của thiết bị */
async function resetSession(req, res) {
  const d = await models.resolveDevice(models.deviceRef(req.body));
  if (!d) return res.status(404).json({ ok: false, error: 'Không tìm thấy thiết bị.' });
  await sessions.kickDevice(d.id, 'reset_session');
  await db.run('UPDATE sessions SET revoked=1 WHERE device_id=?', [d.id]);
  res.json({ ok: true });
}

/** POST /api/device/create-link — tạo link có thời hạn */
async function createLink(req, res) {
  const { ttl, rotate_on_expire, set_password, viewphone, unlock_home } = req.body || {};   // ttl: giây, 0/null = vĩnh viễn
  const d = await models.resolveDevice(models.deviceRef(req.body));
  if (!d) return res.status(404).json({ ok: false, error: 'Không tìm thấy thiết bị.' });
  const token = crypto.randomToken(16);
  const now = Date.now();
  const expires = ttl && Number(ttl) > 0 ? now + Number(ttl) * 1000 : null;
  // MẶC ĐỊNH tự đổi mật khẩu khi hết hạn (khoá khách cũ) — không cần truyền rotate_on_expire.
  // Chỉ TẮT khi truyền rotate_on_expire:false. Link vĩnh viễn (không có expires) thì không đổi.
  const rotate = (expires && rotate_on_expire !== false && rotate_on_expire !== 0
    && rotate_on_expire !== 'false' && rotate_on_expire !== '0') ? 1 : 0;
  // viewphone=true -> chỉ XEM (view_only=1); =false -> cho ĐIỀU KHIỂN (view_only=0); không truyền -> theo thiết bị (NULL)
  const linkViewOnly = (viewphone === undefined || viewphone === null || viewphone === '')
    ? null
    : ((viewphone === true || viewphone === 1 || viewphone === 'true' || viewphone === '1') ? 1 : 0);
  // unlock_home: khi ĐIỀU KHIỂN (viewphone=false) -> true = cho bấm nút Home; false = KHÔNG cho.
  // Không truyền -> NULL (mặc định CHO bấm, giữ nguyên hành vi cũ).
  const linkUnlockHome = (unlock_home === undefined || unlock_home === null || unlock_home === '')
    ? null
    : ((unlock_home === true || unlock_home === 1 || unlock_home === 'true' || unlock_home === '1') ? 1 : 0);

  // Tự sinh mật khẩu xem MỚI cho link này (mặc định bật; set_password:false để giữ pass cũ)
  const genPw = !(set_password === false || set_password === 0 || set_password === 'false');
  let password = null;
  if (genPw) {
    password = crypto.randomPassword(10);
    await db.run('UPDATE devices SET web_password_hash=?, web_password_enc=?, updated_at=? WHERE id=?',
      [await bcrypt.hash(password, 10), crypto.encrypt(password), now, d.id]);
    // Khoá khách cũ đang xem bằng mật khẩu cũ: đóng WS điều khiển + revoke phiên + XOÁ CACHE (đá ra NGAY)
    await sessions.kickDevice(d.id, 'change_password');
    await db.run('UPDATE sessions SET revoked=1 WHERE device_id=?', [d.id]);
    try { require('../services/xvc-proxy').bustDevice(d.id); } catch (_) {}
    // VÔ HIỆU các link CŨ: mật khẩu đã đổi -> link cũ vô dụng, và QUAN TRỌNG là khi chúng
    // hết hạn sẽ KHÔNG tự đổi mật khẩu nữa (tránh phá link/pass MỚI vừa tạo).
    await db.run('UPDATE links SET revoked=1 WHERE device_id=? AND revoked=0', [d.id]);
  }

  // viewphone BẬT/TẮT luôn công tắc "View only" của THIẾT BỊ: true=bật chỉ-xem, false=tắt=điều khiển.
  if (linkViewOnly != null) {
    await db.run('UPDATE devices SET view_only=?, updated_at=? WHERE id=?', [linkViewOnly, now, d.id]);
  }

  const r = await db.run(
    'INSERT INTO links (token, device_id, created_at, expires_at, rotate_on_expire, view_only, unlock_home, revoked) VALUES (?,?,?,?,?,?,?,0)',
    [token, d.id, now, expires, rotate, linkViewOnly, linkUnlockHome]
  );
  const url = `${config.publicDomain}/view/${d.slug}?t=${token}`;
  // URL 2 — LINK MÃ HÓA vào thẳng KHÔNG cần mật khẩu: chứa token link mã hóa AES (chỉ đúng URL này mới xem được)
  const autoKey = crypto.encrypt(JSON.stringify({ lt: token }));
  const urlAuto = `${config.publicDomain}/view/${d.slug}?k=${encodeURIComponent(autoKey)}`;
  await logger.info('link_create', { deviceId: d.id, message: `link#${r.lastID} ttl=${ttl || 'perm'}${genPw ? ' +newpass' : ''}${linkViewOnly != null ? (linkViewOnly ? ' view-only' : ' control') : ''}`, ip: req.ip });
  if (genPw || linkViewOnly != null) realtime.toAdmins('device_changed', { id: d.id });
  // url: cần nhập mật khẩu | url_auto: link mã hóa, vào thẳng không cần mật khẩu | viewphone: quyền | unlock_home: cho bấm Home
  res.json({ ok: true, id: r.lastID, token, url, url_auto: urlAuto, expires_at: expires, password,
    viewphone: linkViewOnly == null ? null : !!linkViewOnly,
    unlock_home: linkUnlockHome == null ? null : !!linkUnlockHome });
}

/** POST /api/device/disable */
async function disable(req, res) {
  const d = await models.resolveDevice(models.deviceRef(req.body));
  if (!d) return res.status(404).json({ ok: false, error: 'Không tìm thấy thiết bị.' });
  await db.run('UPDATE devices SET enabled=0, status=?, updated_at=? WHERE id=?', ['offline', Date.now(), d.id]);
  await sessions.kickDevice(d.id, 'kick_all');
  await logger.warn('device_disable', { deviceId: d.id, message: d.name, ip: req.ip });
  res.json({ ok: true });
}

/** POST /api/device/enable */
async function enable(req, res) {
  const d = await models.resolveDevice(models.deviceRef(req.body));
  if (!d) return res.status(404).json({ ok: false, error: 'Không tìm thấy thiết bị.' });
  await db.run('UPDATE devices SET enabled=1, updated_at=? WHERE id=?', [Date.now(), d.id]);
  await logger.info('device_enable', { deviceId: d.id, message: d.name, ip: req.ip });
  res.json({ ok: true });
}

/** POST /api/device/test — thử kết nối TCP tới CatVNC */
async function test(req, res) {
  const d = await models.resolveDevice(models.deviceRef(req.body));
  if (!d) return res.status(404).json({ ok: false, error: 'Không tìm thấy thiết bị.' });
  const r = await monitor.probe(d.host, d.port);
  res.json({ ok: true, online: r.online, ping: r.ping });
}

/** GET /api/device/link/:slug — lấy link cơ bản (không token, dùng web password) */
async function baseLink(req, res) {
  const d = await models.getDeviceBySlug(req.params.slug);
  if (!d) return res.status(404).json({ ok: false, error: 'Không tìm thấy thiết bị.' });
  res.json({ ok: true, url: `${config.publicDomain}/view/${d.slug}` });
}

/**
 * GET /api/device/connect/:id — ADMIN kết nối THẲNG tới thiết bị.
 * Tự tạo phiên xem cho admin (không cần nhập mật khẩu) rồi chuyển vào viewer.
 * Mở bằng link (tab mới): requireAdmin nhận cookie admin_token; GET nên bỏ qua CSRF.
 */
async function adminConnect(req, res) {
  const d = await models.resolveDevice(req.params.id);
  if (!d || !d.enabled) return res.status(404).send('Thiết bị không khả dụng.');
  if (d.screen_type !== 'xxxviewcontrol') return res.status(400).send('Thiết bị không hỗ trợ xem qua trình duyệt.');
  const sid = crypto.randomToken(16);
  const now = Date.now();
  const ttl = Math.max(300, config.security.sessionTimeout || 3600);
  await db.run("DELETE FROM sessions WHERE device_id=? AND user_agent='admin-connect' AND (revoked=1 OR expires_at < ?)", [d.id, now]); // chỉ dọn phiên HẾT HẠN, không đụng phiên đang dùng
  await db.run(
    'INSERT INTO sessions (sid, device_id, created_at, expires_at, ip, user_agent, revoked) VALUES (?,?,?,?,?,?,0)',
    [sid, d.id, now, now + ttl * 1000, req.clientIp || req.ip, 'admin-connect']
  );
  // Admin kết nối trực tiếp (Control All / Live Screen) -> LUÔN điều khiển ĐẦY ĐỦ + hiện nút Home,
  // KHÔNG theo chế độ chỉ-xem của link khách (vo=0) và luôn cho bấm Home (uh=1).
  const jwtToken = clientToken.sign({ sid, deviceId: d.id, slug: d.slug, vo: 0, uh: 1, adm: 1 }, ttl);
  res.cookie(VIEW_COOKIE, jwtToken, {
    httpOnly: true, sameSite: 'lax',
    secure: config.https.enabled || req.secure, maxAge: ttl * 1000, path: '/view/' + d.slug,
  });
  await logger.info('admin_connect', { deviceId: d.id, message: 'admin kết nối trực tiếp', ip: req.clientIp || req.ip });
  res.redirect('/view/' + encodeURIComponent(d.slug) + '/xscreen/');
}

/**
 * POST /api/device/connect-tokens — cấp TOKEN điều khiển cho NHIỀU máy cùng lúc (điều khiển đồng bộ / 群控).
 * Trả về token per-máy để client mở nhiều kênh WS RC (?token=) và broadcast lệnh chạm tới tất cả.
 * Token luôn ĐIỀU KHIỂN đầy đủ + cho Home (vo=0, uh=1) như adminConnect.
 */
async function connectTokens(req, res) {
  const ids = Array.isArray(req.body && req.body.ids) ? req.body.ids : [];
  if (!ids.length) return res.status(400).json({ ok: false, error: 'Thiếu danh sách thiết bị.' });
  const now = Date.now();
  const ttl = Math.max(300, config.security.sessionTimeout || 3600);
  const ip = req.clientIp || req.ip;
  /* Trước đây mỗi máy 3 câu SQL tuần tự (resolve + DELETE + INSERT): 300 máy = 900 lượt.
     Nay: 1 SELECT IN(...) cho cả danh sách, 1 DELETE gom, N INSERT trong 1 transaction. */
  const seen = new Set();
  const devs = (await models.resolveDevices(ids))
    .filter((d) => d && d.enabled && d.screen_type === 'xxxviewcontrol' && !seen.has(d.id) && seen.add(d.id));
  // Dọn token điều khiển CŨ CHỈ khi đã HẾT HẠN/thu hồi (không đụng phiên đang dùng -> không đứt điều khiển)
  for (let k = 0; k < devs.length; k += 400) {
    const chunk = devs.slice(k, k + 400).map((d) => d.id);
    await db.run(
      `DELETE FROM sessions WHERE user_agent='sync-control' AND (revoked=1 OR expires_at < ?) AND device_id IN (${chunk.map(() => '?').join(',')})`,
      [now, ...chunk]
    );
  }
  const rows = [], out = [];
  for (const d of devs) {
    const sid = crypto.randomToken(16);
    rows.push([sid, d.id, now, now + ttl * 1000, ip, 'sync-control']);
    out.push({ id: d.id, slug: d.slug, name: d.name, token: clientToken.sign({ sid, deviceId: d.id, slug: d.slug, vo: 0, uh: 1, adm: 1 }, ttl) });
  }
  await db.runMany('INSERT INTO sessions (sid, device_id, created_at, expires_at, ip, user_agent, revoked) VALUES (?,?,?,?,?,?,0)', rows);
  await logger.info('sync_control', { message: `admin điều khiển đồng bộ ${out.length} máy`, ip });
  res.json({ ok: true, devices: out, ttl });
}

/** GET /api/device/snapshot/:id — ADMIN lấy ảnh màn hình hiện tại của máy (cho Live Screen giám sát). */
// Cache thiết bị NGẮN cho endpoint ẢNH: nhiều thẻ × nhiều fps -> tránh SELECT * mỗi khung khi có nhiều máy.
const _snapDevCache = new Map(); // id -> { d, exp }
const SNAP_DEV_TTL = 3000;
async function snapDevice(id) {
  const now = Date.now();
  const hit = _snapDevCache.get(id);
  if (hit && hit.exp > now) return hit.d;
  const d = await models.resolveDevice(id);
  _snapDevCache.set(id, { d, exp: now + SNAP_DEV_TTL });
  if (_snapDevCache.size > 500) { for (const [k, v] of _snapDevCache) if (v.exp <= now) _snapDevCache.delete(k); }
  return d;
}
async function snapshotProxy(req, res) {
  const d = await snapDevice(req.params.id);
  if (!d || !d.enabled || d.screen_type !== 'xxxviewcontrol') return res.status(404).end();
  try {
    const out = await require('../services/xvc-proxy').adminSnapshot(d, req.query || {});
    res.status(out.status || 200);
    res.setHeader('Content-Type', (out.headers && out.headers['content-type']) || 'image/jpeg');
    res.setHeader('Cache-Control', 'no-store');
    res.end(out.buf);
  } catch (_) { res.status(502).end(); }
}

/**
 * POST /api/device/type-text — GÕ TEXT tới phone: ghi vào CLIPBOARD thiết bị (View Control chuẩn).
 * body: { ids:[...] hoặc id, text }. Sau đó DÁN trên phone (hoặc dùng cử chỉ paste đồng bộ).
 */
async function typeText(req, res) {
  const b = req.body || {};
  const ids = Array.isArray(b.ids) ? b.ids : (b.id != null ? [b.id] : (b.device != null ? [b.device] : []));
  const text = b.text != null ? String(b.text) : '';
  if (!ids.length || !text) return res.status(400).json({ ok: false, error: 'Thiếu thiết bị hoặc text.' });
  if (ids.length > 1000) return res.status(413).json({ ok: false, error: 'Quá nhiều thiết bị (>1000).' });
  const deviceLua = require('../services/device-lua');
  const results = await mapLimit(ids, 16, async (ref) => {
    const d = await models.resolveDevice(ref);
    if (!d || !d.enabled || d.screen_type !== 'xxxviewcontrol') return { id: ref, ok: false, error: 'not_found' };
    try { const mode = await deviceLua.typeText(d, text); return { id: d.id, ok: true, mode }; } // mode: 'ok' (gõ thẳng) | 'clipboard'
    catch (e) { return { id: d.id, ok: false, error: (e && e.message) || 'err' }; }
  });
  res.json({ ok: true, results });
}

// Chạy Lua tuỳ ý trên NHIỀU máy (Control All) — CHỈ admin/manager đăng nhập (route canManage + CSRF).
async function runScript(req, res) {
  const b = req.body || {};
  const ids = Array.isArray(b.ids) ? b.ids : (b.id != null ? [b.id] : []);
  const code = b.code != null ? String(b.code) : '';
  if (!ids.length || !code.trim()) return res.status(400).json({ ok: false, error: 'Thiếu thiết bị hoặc mã Lua.' });
  // Công tắc TẮT CHẠY LUA (Lua Files → Cài đặt). Trước đây công tắc này chỉ được lưu chứ
  // không ai kiểm -> tắt xong vẫn chạy được, tưởng đã khoá mà thật ra không khoá gì.
  if (!require('../services/lua-files').getRunLua()) {
    return res.status(403).json({ ok: false, error: 'Chạy Lua đang bị TẮT trong Cài đặt Lua Files.' });
  }
  if (code.length > 200000) return res.status(413).json({ ok: false, error: 'Mã Lua quá lớn (>200KB).' });
  if (ids.length > 1000) return res.status(413).json({ ok: false, error: 'Quá nhiều thiết bị (>1000).' });
  const deviceLua = require('../services/device-lua');
  const results = await mapLimit(ids, 16, async (ref) => {
    const d = await models.resolveDevice(ref);
    if (!d || !d.enabled || d.screen_type !== 'xxxviewcontrol') return { id: ref, ok: false, error: 'not_found' };
    try { const mode = await deviceLua.runLua(d, code); return { id: d.id, ok: mode === 'ok', mode }; } // 'ok' | 'busy' | 'fail'
    catch (e) { return { id: d.id, ok: false, error: (e && e.message) || 'err' }; }
  });
  const okN = results.filter((r) => r.ok).length;
  try { await logger.warn('script_run', { message: `Chạy Lua: ${okN}/${ids.length} máy (admin=${req.admin && req.admin.username})` }); } catch (_) {}
  res.json({ ok: true, results });
}

// Dừng script đang chạy trên NHIỀU máy — CHỈ admin/manager.
async function stopScript(req, res) {
  const b = req.body || {};
  const ids = Array.isArray(b.ids) ? b.ids : (b.id != null ? [b.id] : []);
  if (!ids.length) return res.status(400).json({ ok: false, error: 'Thiếu thiết bị.' });
  if (ids.length > 1000) return res.status(413).json({ ok: false, error: 'Quá nhiều thiết bị (>1000).' });
  const deviceLua = require('../services/device-lua');
  const results = await mapLimit(ids, 16, async (ref) => {
    const d = await models.resolveDevice(ref);
    if (!d) return { id: ref, ok: false, error: 'not_found' };
    try { const mode = await deviceLua.stopLua(d); return { id: d.id, ok: mode === 'ok', mode }; }
    catch (e) { return { id: d.id, ok: false, error: (e && e.message) || 'err' }; }
  });
  const okN = results.filter((r) => r.ok).length;
  try { await logger.warn('script_stop', { message: `Dừng script: ${okN}/${ids.length} máy (admin=${req.admin && req.admin.username})` }); } catch (_) {}
  res.json({ ok: true, results });
}

module.exports = {
  list, status, add, update, remove,
  changePassword, randomPassword,
  kick, kickAll, resetSession, createLink,
  disable, enable, test, baseLink, adminConnect, connectTokens, snapshotProxy, typeText,
  runScript, stopScript, scan, addBulk,
};
