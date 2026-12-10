/**
 * modules/device-proxy/service.js
 * -----------------------------------------------------------------------------
 * Nghiệp vụ Device Proxy Manager: Proxy Manager, Device Assignment, Task Queue,
 * Device Token, xác minh kết quả. Chỉ ĐỌC bảng devices của hệ thống cũ.
 */
'use strict';

const os = require('os');
const crypto = require('crypto');
const config = require('../../config/config');
const aes = require('../../services/crypto');
const store = require('./store');
const parser = require('./lib/proxy-parser');
// Nhóm thiết bị của Control All (CHỈ ĐỌC, dùng chung dữ liệu với trang Control All).
const caGroups = require('../../services/ca-groups');
const handlers = {
  shadowrocket: require('./handlers/shadowrocket'),
  vietspoof: require('./handlers/vietspoof'),
};
// Ghi file lên phone qua API file của XXTouch (dùng lại client có sẵn, CHỈ import).
const xtouch = require('../../services/xtouch/xtouch-client');

/* Sau khi set proxy THÀNH CÔNG: ghi proxy đang dùng ra file trên phone để script XXTouch đọc.
 * /var/mobile/Media/1ferver/lua/scripts/SettingProxy_Clonesnew.txt — 1 dòng host:port:user:pass (không auth: host:port). */
const PROXY_FILE = 'SettingProxy_Clonesnew.txt';
function proxyLine(p) { return p.username ? `${p.host}:${p.port}:${p.username}:${p.password || ''}` : `${p.host}:${p.port}`; }
async function writeProxyFile(dev, proxy) {
  const line = proxyLine(proxy);
  const md5 = crypto.createHash('md5').update(line).digest('hex');
  const d = { host: dev.host, http_port: dev.http_port || 46952, port: dev.http_port || 46952 };
  const sent = await xtouch.uploadFile(d, PROXY_FILE, Buffer.from(line, 'utf8')).catch(() => false);
  if (!sent) return { ok: false, file: PROXY_FILE, error: 'XXTouch không nhận file (máy offline?)' };
  const got = await xtouch.fileMd5(d, PROXY_FILE).catch(() => null);
  // fileMd5 null = bản XXTouch không có route md5 -> đã gửi được nhưng không xác minh được.
  return { ok: got ? got === md5 : true, verified: !!got, file: PROXY_FILE, error: got && got !== md5 ? 'MD5 không khớp sau khi ghi' : null };
}

const { db } = store;
const APPS = Object.keys(handlers);
const PROXY_STATUSES = ['AVAILABLE', 'ASSIGNED', 'USED', 'ERROR'];
const ACTIVE = ['PENDING', 'DISPATCHED', 'RUNNING'];
const TASK_UID_RE = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const nowMs = () => Date.now();
class HttpError extends Error { constructor(status, msg, code) { super(msg); this.status = status; this.code = code; } }

/* ================================ SETTINGS ================================ */
const DEFAULTS = {
  serverUrl: '',          // '' = tự đoán IP LAN của PC
  dispatchEnabled: '1',
  maxAttempts: '3',
  dispatchTimeoutSec: '60',
  runTimeoutSec: '150',
  pollSeconds: '10',
  requestTimeoutSec: '15',
  srClearBefore: '1',     // Shadowrocket: xoá hết server cũ trước khi add
  srSelectMain: '1',      // Shadowrocket: chọn proxy vừa add làm server chính
};

function lanUrl() {
  const port = process.env.DEVICE_PROXY_PORT_OVERRIDE || config.port;
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const n of nets[name] || []) {
      if (n.family === 'IPv4' && !n.internal && /^(192\.168|10\.|172\.(1[6-9]|2\d|3[01]))/.test(n.address)) {
        return `http://${n.address}:${port}`;
      }
    }
  }
  return `http://127.0.0.1:${port}`;
}

async function getSettings() {
  const out = {};
  for (const k of Object.keys(DEFAULTS)) out[k] = await store.getSetting(k, DEFAULTS[k]);
  out.effectiveServerUrl = out.serverUrl || lanUrl();
  return out;
}

async function saveSettings(body) {
  const b = body || {};
  if (b.serverUrl != null) {
    const u = String(b.serverUrl).trim().replace(/\/+$/, '');
    if (u && !/^https?:\/\/[A-Za-z0-9.\-]+(:\d{1,5})?$/.test(u)) throw new HttpError(400, 'Server URL không hợp lệ (vd http://192.168.4.251:8000)');
    await store.setSetting('serverUrl', u);
  }
  const ints = { maxAttempts: [1, 10], dispatchTimeoutSec: [15, 600], runTimeoutSec: [30, 900], pollSeconds: [3, 600], requestTimeoutSec: [3, 120] };
  for (const [k, [lo, hi]] of Object.entries(ints)) {
    if (b[k] == null) continue;
    const v = Number(b[k]);
    if (!Number.isInteger(v) || v < lo || v > hi) throw new HttpError(400, `${k} phải trong ${lo}-${hi}`);
    await store.setSetting(k, v);
  }
  if (b.dispatchEnabled != null) await store.setSetting('dispatchEnabled', b.dispatchEnabled ? '1' : '0');
  if (b.srClearBefore != null) await store.setSetting('srClearBefore', b.srClearBefore ? '1' : '0');
  if (b.srSelectMain != null) await store.setSetting('srSelectMain', b.srSelectMain ? '1' : '0');
  return getSettings();
}

/* ================================= PROXY ================================== */
function publicProxy(r) {
  if (!r) return null;
  return {
    id: r.id, protocol: r.protocol, host: r.host, port: r.port, username: r.username || '',
    hasAuth: !!r.username, label: r.label || '', status: r.status, lastError: r.last_error || '',
    lastCheckAt: r.last_check_at || null, lastCheckIp: r.last_check_ip || '',
    display: parser.display({ protocol: r.protocol, host: r.host, port: r.port, username: r.username }),
    createdAt: r.created_at, updatedAt: r.updated_at,
  };
}

/** Bản đầy đủ có mật khẩu — CHỈ dùng nội bộ (gửi agent / kiểm tra). */
async function proxyWithSecret(id) {
  const r = await db.get('SELECT * FROM device_proxies WHERE id = ?', [id]);
  if (!r) return null;
  return { id: r.id, protocol: r.protocol, host: r.host, port: Number(r.port), username: r.username || '', password: r.password_enc ? aes.decrypt(r.password_enc) : '', label: r.label || '', status: r.status };
}

async function importText(text, defaultProtocol, label) {
  const lines = String(text || '').split(/\r?\n/);
  if (lines.length > 5000) throw new HttpError(400, 'Tối đa 5000 dòng mỗi lần import.');
  const defProto = parser.normProtocol(defaultProtocol || 'http');
  if (!parser.PROTOCOLS.includes(defProto)) throw new HttpError(400, 'Giao thức mặc định không hợp lệ.');
  const lb = label ? String(label).trim().slice(0, 128) : null;
  const result = { added: 0, duplicates: [], invalid: [], total: 0 };
  const seen = new Set();
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].trim();
    if (!raw || raw.startsWith('#')) continue;
    result.total++;
    const p = parser.parseLine(raw, defProto);
    if (!p.ok) { result.invalid.push({ line: i + 1, error: p.error }); continue; }
    const fp = parser.fingerprint(p.proxy);
    const disp = parser.display(p.proxy);
    if (seen.has(fp)) { result.duplicates.push({ line: i + 1, proxy: disp, reason: 'Trùng trong file' }); continue; }
    seen.add(fp);
    const ex = await db.get('SELECT id FROM device_proxies WHERE fingerprint = ?', [fp]);
    if (ex) { result.duplicates.push({ line: i + 1, proxy: disp, reason: `Đã có (#${ex.id})` }); continue; }
    const t = nowMs();
    await db.run(
      'INSERT INTO device_proxies (fingerprint, protocol, host, port, username, password_enc, label, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [fp, p.proxy.protocol, p.proxy.host, p.proxy.port, p.proxy.username || null, p.proxy.password ? aes.encrypt(p.proxy.password) : null, lb, 'AVAILABLE', t, t]
    );
    result.added++;
  }
  return result;
}

async function listProxies(q = {}) {
  const where = []; const args = [];
  if (q.status && PROXY_STATUSES.includes(q.status)) { where.push('status = ?'); args.push(q.status); }
  if (q.protocol && parser.PROTOCOLS.includes(q.protocol)) { where.push('protocol = ?'); args.push(q.protocol); }
  if (q.q) {
    const s = `%${String(q.q).slice(0, 100)}%`;
    where.push('(host LIKE ? OR username LIKE ? OR label LIKE ? OR CAST(port AS CHAR) LIKE ?)'); args.push(s, s, s, s);
  }
  const rows = await db.all(`SELECT * FROM device_proxies ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT 2000`, args);
  const asg = await db.all('SELECT a.proxy_id, a.device_id, a.app, d.name AS device_name FROM device_proxy_assignments a LEFT JOIN devices d ON d.id = a.device_id');
  const byProxy = new Map(asg.map((a) => [a.proxy_id, a]));
  const stats = { total: 0, AVAILABLE: 0, ASSIGNED: 0, USED: 0, ERROR: 0 };
  for (const r of await db.all('SELECT status, COUNT(*) AS n FROM device_proxies GROUP BY status')) { stats[r.status] = Number(r.n); stats.total += Number(r.n); }
  return {
    stats,
    proxies: rows.map((r) => {
      const p = publicProxy(r); const a = byProxy.get(r.id);
      p.assignedTo = a ? { deviceId: a.device_id, deviceName: a.device_name, app: a.app } : null;
      return p;
    }),
  };
}

async function updateProxy(b) {
  const id = Number(b && b.id);
  const r = await db.get('SELECT * FROM device_proxies WHERE id = ?', [id]);
  if (!r) throw new HttpError(404, 'Không tìm thấy proxy.');
  const cur = await proxyWithSecret(id);
  const next = { ...cur };
  for (const k of ['protocol', 'host', 'port', 'username']) if (b[k] != null) next[k] = b[k];
  if (b.password != null && b.password !== '') next.password = b.password;     // '' = giữ mật khẩu cũ
  if (b.clearAuth) { next.username = ''; next.password = ''; }
  const line = `${parser.normProtocol(next.protocol)}://${next.username ? encodeURIComponent(next.username) + ':' + encodeURIComponent(next.password) + '@' : ''}${next.host}:${next.port}`;
  const p = parser.parseLine(line);
  if (!p.ok) throw new HttpError(400, p.error);
  const fp = parser.fingerprint(p.proxy);
  const dup = await db.get('SELECT id FROM device_proxies WHERE fingerprint = ? AND id <> ?', [fp, id]);
  if (dup) throw new HttpError(409, `Trùng với proxy #${dup.id}.`);
  let status = r.status;
  if (b.status != null) {
    if (!PROXY_STATUSES.includes(b.status)) throw new HttpError(400, 'Trạng thái không hợp lệ.');
    status = b.status;
  }
  const label = b.label != null ? String(b.label).trim().slice(0, 128) : r.label;
  await db.run(
    'UPDATE device_proxies SET fingerprint=?, protocol=?, host=?, port=?, username=?, password_enc=?, label=?, status=?, updated_at=? WHERE id=?',
    [fp, p.proxy.protocol, p.proxy.host, p.proxy.port, p.proxy.username || null, p.proxy.password ? aes.encrypt(p.proxy.password) : null, label, status, nowMs(), id]
  );
  return publicProxy(await db.get('SELECT * FROM device_proxies WHERE id = ?', [id]));
}

async function deleteProxies(ids) {
  const list = (Array.isArray(ids) ? ids : [ids]).map(Number).filter(Number.isInteger).slice(0, 2000);
  let deleted = 0; const blocked = [];
  for (const id of list) {
    const a = await db.get('SELECT device_id FROM device_proxy_assignments WHERE proxy_id = ?', [id]);
    const t = await db.get(`SELECT id FROM device_proxy_tasks WHERE proxy_id = ? AND status IN ('PENDING','DISPATCHED','RUNNING')`, [id]);
    if (a || t) { blocked.push({ id, reason: a ? `Đang gán cho device #${a.device_id}` : 'Có task đang chạy' }); continue; }
    const r = await db.run('DELETE FROM device_proxies WHERE id = ?', [id]);
    deleted += r.changes;
  }
  return { deleted, blocked };
}

async function markProxyCheck(id, ok, ip, err) {
  await db.run('UPDATE device_proxies SET last_check_at=?, last_check_ip=?, last_error=?, status=CASE WHEN ? = 1 AND status = \'ERROR\' THEN \'AVAILABLE\' WHEN ? = 0 THEN \'ERROR\' ELSE status END, updated_at=? WHERE id=?',
    [nowMs(), ip || null, ok ? null : String(err || '').slice(0, 500), ok ? 1 : 0, ok ? 1 : 0, nowMs(), id]);
}

/* ================================ DEVICES ================================= */
/** Nhóm Control All: { names, map{deviceId->group}, deviceNames{deviceId->tên tuỳ chỉnh} } */
function loadGroups() {
  try { return caGroups.load(); } catch (_) { return { names: [], map: {}, deviceNames: {} }; }
}

/** Danh sách nhóm kèm số máy (để UI/API chọn nhóm). */
async function listGroups() {
  const g = loadGroups();
  const devs = await db.all('SELECT id, status FROM devices');
  const out = g.names.map((name) => ({ name, total: 0, online: 0 }));
  const byName = new Map(out.map((x) => [x.name, x]));
  const none = { name: '', total: 0, online: 0 };
  for (const d of devs) {
    const gname = g.map[String(d.id)];
    const row = (gname && byName.get(gname)) || none;
    row.total++; if (d.status === 'online') row.online++;
  }
  return { groups: out, ungrouped: none };
}

/**
 * Gom deviceIds từ body: deviceIds[] / deviceId và/hoặc group (tên nhóm Control All;
 * group = '' hoặc '__none__' = máy chưa có nhóm). Trả mảng id duy nhất.
 */
async function resolveDeviceIds(b) {
  const body = b || {};
  const ids = new Set((Array.isArray(body.deviceIds) ? body.deviceIds : (body.deviceId != null ? [body.deviceId] : []))
    .map(Number).filter(Number.isInteger));
  if (body.group != null) {
    const g = loadGroups();
    const want = String(body.group);
    if (want !== '__none__' && !g.names.includes(want)) throw new HttpError(400, `Không có nhóm "${want}" trong Control All.`);
    const devs = await db.all('SELECT id FROM devices');
    for (const d of devs) {
      const gname = g.map[String(d.id)] || '';
      if (want === '__none__' ? !gname : gname === want) ids.add(d.id);
    }
  }
  return [...ids].slice(0, 500);
}

async function listDevices(q = {}) {
  const devs = await db.all('SELECT id, slug, name, host, http_port, screen_type, status, enabled, last_ping FROM devices ORDER BY id');
  const asg = await db.all('SELECT * FROM device_proxy_assignments');
  const byDev = new Map(asg.map((a) => [a.device_id, a]));
  const proxyIds = asg.map((a) => a.proxy_id);
  const proxies = proxyIds.length ? await db.all(`SELECT * FROM device_proxies WHERE id IN (${proxyIds.map(() => '?').join(',')})`, proxyIds) : [];
  const pById = new Map(proxies.map((p) => [p.id, p]));
  const latest = await db.all('SELECT t.* FROM device_proxy_tasks t JOIN (SELECT device_id, MAX(id) AS mid FROM device_proxy_tasks GROUP BY device_id) x ON x.mid = t.id');
  const tByDev = new Map(latest.map((t) => [t.device_id, t]));
  const tokens = new Set((await db.all('SELECT device_id FROM device_proxy_device_tokens')).map((r) => r.device_id));
  const g = loadGroups();
  const rows = devs.map((d) => {
    const a = byDev.get(d.id); const t = tByDev.get(d.id);
    return {
      id: d.id, slug: d.slug, name: d.name, host: d.host, status: d.status, enabled: !!d.enabled,
      group: g.map[String(d.id)] || '',                       // nhóm Control All
      displayName: g.deviceNames[String(d.id)] || d.name,     // tên tuỳ chỉnh ở Control All (nếu có)
      agentCapable: d.screen_type === 'xxxviewcontrol', hasToken: tokens.has(d.id),
      assignment: a ? { app: a.app, proxy: publicProxy(pById.get(a.proxy_id)), updatedAt: a.updated_at } : null,
      lastTask: t ? publicTask(t) : null,
    };
  });
  if (q.group == null || q.group === '') return rows;
  const want = String(q.group);
  return rows.filter((r) => (want === '__none__' ? !r.group : r.group === want));
}

async function getDevice(id) {
  return db.get('SELECT id, slug, name, host, http_port, port, screen_type, status, enabled FROM devices WHERE id = ?', [Number(id)]);
}

async function hasActiveTask(deviceId) {
  return db.get(`SELECT task_uid FROM device_proxy_tasks WHERE device_id = ? AND status IN ('PENDING','DISPATCHED','RUNNING') LIMIT 1`, [deviceId]);
}

/**
 * Gán proxy.
 *  - 1 device + proxyId cụ thể  -> gán (replace=true để thay proxy cũ)
 *  - nhiều device + auto=true   -> lấy lần lượt proxy AVAILABLE cho từng device chưa có proxy
 */
async function assign(b, actor) {
  const app = String((b && b.app) || '');
  if (!APPS.includes(app)) throw new HttpError(400, 'Chọn ứng dụng: shadowrocket hoặc vietspoof.');
  const deviceIds = await resolveDeviceIds(b);
  if (!deviceIds.length) throw new HttpError(400, 'Chưa chọn device.');
  const results = [];
  const handler = handlers[app];

  if (b.proxyId != null && deviceIds.length !== 1) throw new HttpError(400, 'Chọn proxy cụ thể thì chỉ gán cho 1 device (dùng "Tự động" cho nhiều device).');

  for (const deviceId of deviceIds) {
    const dev = await getDevice(deviceId);
    if (!dev) { results.push({ deviceId, ok: false, error: 'Device không tồn tại' }); continue; }
    if (await hasActiveTask(deviceId)) { results.push({ deviceId, ok: false, error: 'Device đang có task chạy' }); continue; }
    const cur = await db.get('SELECT * FROM device_proxy_assignments WHERE device_id = ?', [deviceId]);

    let proxyId;
    if (b.proxyId != null) proxyId = Number(b.proxyId);
    else {
      if (cur && !b.replace) { results.push({ deviceId, ok: true, skipped: true, note: 'Đã có proxy (giữ nguyên)' }); continue; }
      // Lấy proxy AVAILABLE đầu tiên mà app hỗ trợ giao thức.
      const cands = await db.all(`SELECT id, protocol FROM device_proxies WHERE status = 'AVAILABLE' AND id NOT IN (SELECT proxy_id FROM device_proxy_assignments) ORDER BY id LIMIT 200`);
      const c = cands.find((p) => handler.supports(p.protocol));
      if (!c) { results.push({ deviceId, ok: false, error: 'Hết proxy AVAILABLE phù hợp' }); continue; }
      proxyId = c.id;
    }
    const p = await db.get('SELECT * FROM device_proxies WHERE id = ?', [proxyId]);
    if (!p) { results.push({ deviceId, ok: false, error: 'Proxy không tồn tại' }); continue; }
    if (!handler.supports(p.protocol)) { results.push({ deviceId, ok: false, error: `${app} không hỗ trợ ${p.protocol}` }); continue; }
    const other = await db.get('SELECT device_id FROM device_proxy_assignments WHERE proxy_id = ? AND device_id <> ?', [proxyId, deviceId]);
    if (other) { results.push({ deviceId, ok: false, error: `Proxy #${proxyId} đang gán cho device #${other.device_id}` }); continue; }
    if (cur && cur.proxy_id !== proxyId && !b.replace && b.proxyId == null) { results.push({ deviceId, ok: false, error: 'Device đã có proxy' }); continue; }

    const t = nowMs();
    if (cur) {
      await db.run('UPDATE device_proxy_assignments SET proxy_id=?, app=?, created_by=?, updated_at=? WHERE device_id=?', [proxyId, app, actor, t, deviceId]);
      if (cur.proxy_id !== proxyId) await db.run(`UPDATE device_proxies SET status = CASE WHEN status='ERROR' THEN 'ERROR' ELSE 'AVAILABLE' END, updated_at=? WHERE id=?`, [t, cur.proxy_id]);
    } else {
      await db.run('INSERT INTO device_proxy_assignments (device_id, proxy_id, app, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)', [deviceId, proxyId, app, actor, t, t]);
    }
    await db.run(`UPDATE device_proxies SET status='ASSIGNED', updated_at=? WHERE id=?`, [t, proxyId]);
    await store.log(null, deviceId, 'assign', `${actor} gán ${parser.display(p)} (${app})${cur && cur.proxy_id !== proxyId ? ` thay proxy #${cur.proxy_id}` : ''}`);
    results.push({ deviceId, ok: true, proxyId, app });
  }
  return { results };
}

async function unassign(b, actor) {
  const deviceIds = await resolveDeviceIds(b);
  const results = [];
  for (const deviceId of deviceIds) {
    const cur = await db.get('SELECT * FROM device_proxy_assignments WHERE device_id = ?', [deviceId]);
    if (!cur) { results.push({ deviceId, ok: true, note: 'Không có proxy' }); continue; }
    if (await hasActiveTask(deviceId)) { results.push({ deviceId, ok: false, error: 'Device đang có task chạy' }); continue; }
    await db.run('DELETE FROM device_proxy_assignments WHERE device_id = ?', [deviceId]);
    await db.run(`UPDATE device_proxies SET status = CASE WHEN status='ERROR' THEN 'ERROR' ELSE 'AVAILABLE' END, updated_at=? WHERE id=?`, [nowMs(), cur.proxy_id]);
    await store.log(null, deviceId, 'unassign', `${actor} gỡ proxy #${cur.proxy_id}`);
    results.push({ deviceId, ok: true });
  }
  return { results };
}

/* ============================== DEVICE TOKEN ============================== */
async function ensureToken(deviceId, rotate = false) {
  const cur = await db.get('SELECT * FROM device_proxy_device_tokens WHERE device_id = ?', [deviceId]);
  if (cur && !rotate) {
    const plain = aes.decrypt(cur.token_enc);
    if (plain) return plain;
  }
  const token = crypto.randomBytes(32).toString('hex');
  if (cur) await db.run('UPDATE device_proxy_device_tokens SET token_hash=?, token_enc=?, created_at=? WHERE device_id=?', [sha(token), aes.encrypt(token), nowMs(), deviceId]);
  else await db.run('INSERT INTO device_proxy_device_tokens (device_id, token_hash, token_enc, created_at) VALUES (?, ?, ?, ?)', [deviceId, sha(token), aes.encrypt(token), nowMs()]);
  return token;
}

/** Xác thực Device Token (so hằng thời gian). Trả device hoặc null. */
async function verifyDeviceToken(deviceIdRaw, token) {
  const deviceId = Number(deviceIdRaw);
  if (!Number.isInteger(deviceId) || deviceId <= 0 || !/^[a-f0-9]{64}$/.test(String(token || ''))) return null;
  const row = await db.get('SELECT token_hash FROM device_proxy_device_tokens WHERE device_id = ?', [deviceId]);
  if (!row) return null;
  const a = Buffer.from(sha(token), 'hex'); const b = Buffer.from(row.token_hash, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  const dev = await getDevice(deviceId);
  if (!dev || !dev.enabled) return null;
  return dev;
}

/* ================================= TASKS ================================== */
function publicTask(t) {
  if (!t) return null;
  let result = null; try { result = t.result_json ? JSON.parse(t.result_json) : null; } catch (_) {}
  return {
    taskId: t.task_uid, deviceId: t.device_id, proxyId: t.proxy_id, app: t.app, label: t.label,
    status: t.status, attempts: t.attempts, maxAttempts: t.max_attempts,
    errorCode: t.error_code || null, error: t.error || null, result,
    createdBy: t.created_by, createdAt: t.created_at, updatedAt: t.updated_at,
    dispatchedAt: t.dispatched_at, startedAt: t.started_at, finishedAt: t.finished_at,
  };
}

function makeLabel(uid) { return `DPM-${uid.slice(0, 8)}`; }

async function createTasks(b, actor) {
  const deviceIds = await resolveDeviceIds(b);
  if (!deviceIds.length) throw new HttpError(400, 'Chưa chọn device.');
  const s = await getSettings();
  const results = [];
  for (const deviceId of deviceIds) {
    const dev = await getDevice(deviceId);
    if (!dev) { results.push({ deviceId, ok: false, error: 'Device không tồn tại' }); continue; }
    if (dev.screen_type !== 'xxxviewcontrol') { results.push({ deviceId, ok: false, error: 'Device không chạy XTouch' }); continue; }
    const a = await db.get('SELECT * FROM device_proxy_assignments WHERE device_id = ?', [deviceId]);
    if (!a) { results.push({ deviceId, ok: false, error: 'Device chưa được gán proxy' }); continue; }
    const active = await hasActiveTask(deviceId);
    if (active) { results.push({ deviceId, ok: false, error: `Trùng task: đang có ${active.task_uid}`, duplicate: true }); continue; }
    const p = await db.get('SELECT protocol FROM device_proxies WHERE id = ?', [a.proxy_id]);
    if (!p || !handlers[a.app].supports(p.protocol)) { results.push({ deviceId, ok: false, error: `${a.app} không hỗ trợ giao thức proxy` }); continue; }
    const uid = crypto.randomUUID();
    const t = nowMs();
    try {
      await db.run(
        'INSERT INTO device_proxy_tasks (task_uid, device_id, proxy_id, app, label, status, attempts, max_attempts, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)',
        [uid, deviceId, a.proxy_id, a.app, makeLabel(uid), 'PENDING', Number(s.maxAttempts), actor, t, t]
      );
    } catch (e) {
      // Ràng buộc UNIQUE 1-task-active/device (race giữa 2 request) -> coi là trùng.
      results.push({ deviceId, ok: false, error: 'Trùng task (device đang có task)', duplicate: true }); continue;
    }
    const row = await db.get('SELECT id FROM device_proxy_tasks WHERE task_uid = ?', [uid]);
    await store.log(row.id, deviceId, 'task_create', `${actor} tạo task ${uid} (${a.app}, proxy #${a.proxy_id})${dev.status !== 'online' ? ' — device OFFLINE, task được giữ lại chờ online' : ''}`);
    results.push({ deviceId, ok: true, taskId: uid, deviceOnline: dev.status === 'online' });
  }
  return { results };
}

/** Agent lấy task của CHÍNH device mình. Claim nguyên tử (chỉ 1 agent nhận được). */
async function claimPending(device) {
  const t = await db.get(`SELECT * FROM device_proxy_tasks WHERE device_id = ? AND status IN ('PENDING','DISPATCHED') ORDER BY id LIMIT 1`, [device.id]);
  if (!t) return null;
  const proxy = await proxyWithSecret(t.proxy_id);
  if (!proxy) {
    await finish(t, 'FAILED', 'PROXY_MISSING', 'Proxy đã bị xoá.', null);
    return null;
  }
  const claim = crypto.randomBytes(16).toString('hex');
  const ts = nowMs();
  const r = await db.run(
    `UPDATE device_proxy_tasks SET status='RUNNING', claim_hash=?, started_at=?, updated_at=?, attempts = CASE WHEN status='PENDING' THEN attempts+1 ELSE attempts END WHERE id=? AND status IN ('PENDING','DISPATCHED')`,
    [sha(claim), ts, ts, t.id]
  );
  if (r.changes !== 1) return null;
  let payload;
  const st = await getSettings();
  try { payload = handlers[t.app].buildPayload(proxy, t.label, { clearBefore: st.srClearBefore === '1', selectAsMain: st.srSelectMain === '1' }); } catch (e) {
    await finish({ ...t, status: 'RUNNING' }, 'FAILED', e.code || 'BUILD_FAILED', e.message, null);
    return null;
  }
  await store.log(t.id, device.id, 'task_claim', `Agent nhận task ${t.task_uid}`);
  return {
    taskId: t.task_uid, claim, app: t.app, label: t.label,
    proxy: { protocol: proxy.protocol, host: proxy.host, port: proxy.port, username: proxy.username },
    payload,
  };
}

async function finish(t, status, code, message, details) {
  const ts = nowMs();
  await db.run(
    'UPDATE device_proxy_tasks SET status=?, error_code=?, error=?, result_json=?, finished_at=?, updated_at=?, claim_hash=NULL WHERE id=?',
    [status, code || null, status === 'SUCCESS' ? null : (message || null), details ? JSON.stringify({ message, ...details }) : JSON.stringify({ message }), ts, ts, t.id]
  );
  if (status === 'SUCCESS') {
    await db.run(`UPDATE device_proxies SET status='USED', last_error=NULL, updated_at=? WHERE id=?`, [ts, t.proxy_id]);
  } else if (code === 'PROXY_CHECK_FAILED') {
    await db.run(`UPDATE device_proxies SET status='ERROR', last_error=?, updated_at=? WHERE id=?`, [String(message).slice(0, 500), ts, t.proxy_id]);
  }
  await store.log(t.id, t.device_id, status === 'SUCCESS' ? 'task_success' : 'task_' + status.toLowerCase(), `${code ? '[' + code + '] ' : ''}${message || ''}`, status === 'SUCCESS' ? 'info' : 'error');
}

async function submitResult(device, b) {
  const uid = String((b && b.taskId) || '');
  if (!TASK_UID_RE.test(uid)) throw new HttpError(400, 'Task ID không hợp lệ.');
  const t = await db.get('SELECT * FROM device_proxy_tasks WHERE task_uid = ?', [uid]);
  if (!t) throw new HttpError(404, 'Không có task.');
  if (t.device_id !== device.id) {
    await store.log(t.id, device.id, 'security', `Device #${device.id} cố gửi kết quả cho task của device #${t.device_id}`, 'warn');
    throw new HttpError(403, 'Task không thuộc device này.');
  }
  if (t.status !== 'RUNNING') throw new HttpError(409, `Task đang ở trạng thái ${t.status} — bỏ qua kết quả trùng.`, 'DUPLICATE_RESULT');
  if (!b.claim || sha(b.claim) !== t.claim_hash) throw new HttpError(409, 'Claim không khớp (kết quả cũ/trùng).', 'BAD_CLAIM');

  if (b.agentStatus !== 'done') {
    const code = String(b.errorCode || 'AGENT_ERROR').slice(0, 48);
    await finish(t, 'FAILED', code, String(b.error || 'Agent báo lỗi').slice(0, 1000), null);
  } else {
    const proxy = await proxyWithSecret(t.proxy_id);
    const v = handlers[t.app].verify(proxy, t.label, b.evidence || null);
    await finish(t, v.ok ? 'SUCCESS' : 'FAILED', v.ok ? null : v.code, v.message, v.details || null);
    if (v.details && v.details.check && v.details.check.ip) await markProxyCheck(t.proxy_id, !!v.ok, v.details.check.ip, v.ok ? null : v.message);
    if (v.ok) {
      // Ghi SettingProxy_Clonesnew.txt lên phone. Lỗi ghi file KHÔNG làm hỏng task (proxy đã set thật) — chỉ ghi nhận.
      let fr;
      try { fr = await writeProxyFile(await getDevice(t.device_id), proxy); } catch (e) { fr = { ok: false, file: PROXY_FILE, error: e.message }; }
      await store.log(t.id, t.device_id, 'proxy_file', fr.ok
        ? `Đã ghi lua/scripts/${PROXY_FILE} = ${proxy.host}:${proxy.port}${proxy.username ? ':<user>:<pass>' : ''}${fr.verified ? ' (MD5 khớp)' : ' (không kiểm được MD5)'}`
        : `KHÔNG ghi được ${PROXY_FILE}: ${fr.error}`, fr.ok ? 'info' : 'warn');
      try {
        const row = await db.get('SELECT result_json FROM device_proxy_tasks WHERE id = ?', [t.id]);
        const rj = JSON.parse((row && row.result_json) || '{}'); rj.proxyFile = { ok: fr.ok, verified: !!fr.verified, file: `lua/scripts/${PROXY_FILE}`, error: fr.error || null };
        await db.run('UPDATE device_proxy_tasks SET result_json = ? WHERE id = ?', [JSON.stringify(rj), t.id]);
      } catch (_) { /* chỉ là thông tin thêm */ }
    }
  }
  return publicTask(await db.get('SELECT * FROM device_proxy_tasks WHERE id = ?', [t.id]));
}

async function taskStatus(uid, device) {
  if (!TASK_UID_RE.test(String(uid))) throw new HttpError(400, 'Task ID không hợp lệ.');
  const t = await db.get('SELECT * FROM device_proxy_tasks WHERE task_uid = ?', [uid]);
  if (!t) throw new HttpError(404, 'Không có task.');
  if (device && t.device_id !== device.id) throw new HttpError(403, 'Task không thuộc device này.');
  return publicTask(t);
}

async function listTasks(q = {}) {
  const where = []; const args = [];
  if (q.deviceId) { where.push('t.device_id = ?'); args.push(Number(q.deviceId)); }
  if (q.status) { where.push('t.status = ?'); args.push(String(q.status)); }
  const limit = Math.min(Number(q.limit) || 200, 1000);
  const rows = await db.all(
    `SELECT t.*, d.name AS device_name, p.protocol, p.host, p.port, p.username FROM device_proxy_tasks t
     LEFT JOIN devices d ON d.id = t.device_id LEFT JOIN device_proxies p ON p.id = t.proxy_id
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY t.id DESC LIMIT ${limit}`, args);
  return rows.map((r) => ({ ...publicTask(r), deviceName: r.device_name, proxy: r.host ? parser.display(r) : '(đã xoá)' }));
}

async function taskLogs(q = {}) {
  const args = []; let where = '';
  if (q.taskId) {
    const t = await db.get('SELECT id FROM device_proxy_tasks WHERE task_uid = ?', [String(q.taskId)]);
    if (!t) throw new HttpError(404, 'Không có task.');
    where = 'WHERE task_id = ?'; args.push(t.id);
  } else if (q.deviceId) { where = 'WHERE device_id = ?'; args.push(Number(q.deviceId)); }
  return db.all(`SELECT id, task_id, device_id, ts, level, event, message FROM device_proxy_task_logs ${where} ORDER BY id DESC LIMIT 500`, args);
}

async function retryTask(uid, actor) {
  const t = await db.get('SELECT * FROM device_proxy_tasks WHERE task_uid = ?', [String(uid)]);
  if (!t) throw new HttpError(404, 'Không có task.');
  if (!['FAILED', 'TIMEOUT', 'CANCELLED'].includes(t.status)) throw new HttpError(409, `Chỉ retry task FAILED/TIMEOUT/CANCELLED (hiện ${t.status}).`);
  const a = await db.get('SELECT * FROM device_proxy_assignments WHERE device_id = ?', [t.device_id]);
  if (!a || a.proxy_id !== t.proxy_id) throw new HttpError(409, 'Proxy của device đã thay đổi — tạo task mới thay vì retry.');
  const r = await createTasks({ deviceIds: [t.device_id] }, actor);
  const res = r.results[0];
  if (!res.ok) throw new HttpError(409, res.error);
  const nt = await db.get('SELECT id FROM device_proxy_tasks WHERE task_uid = ?', [res.taskId]);
  await store.log(nt.id, t.device_id, 'task_retry', `Retry từ task ${uid}`);
  return res;
}

async function cancelTask(uid, actor) {
  const t = await db.get('SELECT * FROM device_proxy_tasks WHERE task_uid = ?', [String(uid)]);
  if (!t) throw new HttpError(404, 'Không có task.');
  if (!['PENDING', 'DISPATCHED'].includes(t.status)) throw new HttpError(409, `Không huỷ được task ${t.status}.`);
  const r = await db.run(`UPDATE device_proxy_tasks SET status='CANCELLED', finished_at=?, updated_at=? WHERE id=? AND status IN ('PENDING','DISPATCHED')`, [nowMs(), nowMs(), t.id]);
  if (r.changes !== 1) throw new HttpError(409, 'Task vừa đổi trạng thái.');
  await store.log(t.id, t.device_id, 'task_cancel', `${actor} huỷ task`);
  return { ok: true };
}

/** Quét timeout: DISPATCHED không ai nhận -> retry/FAILED; RUNNING quá hạn -> TIMEOUT. */
async function sweepTimeouts() {
  const s = await getSettings();
  const now = nowMs();
  const dispatched = await db.all(`SELECT * FROM device_proxy_tasks WHERE status='DISPATCHED' AND dispatched_at < ?`, [now - Number(s.dispatchTimeoutSec) * 1000]);
  for (const t of dispatched) {
    if (t.attempts < t.max_attempts) {
      const r = await db.run(`UPDATE device_proxy_tasks SET status='PENDING', updated_at=? WHERE id=? AND status='DISPATCHED'`, [now, t.id]);
      if (r.changes) await store.log(t.id, t.device_id, 'agent_no_claim', `Agent không nhận task sau ${s.dispatchTimeoutSec}s — thử lại (${t.attempts}/${t.max_attempts})`, 'warn');
    } else {
      await finish(t, 'FAILED', 'AGENT_NO_CLAIM', `Agent không nhận task sau ${t.attempts} lần gửi.`, null);
    }
  }
  const running = await db.all(`SELECT * FROM device_proxy_tasks WHERE status='RUNNING' AND started_at < ?`, [now - Number(s.runTimeoutSec) * 1000]);
  for (const t of running) {
    // KHÔNG tự retry task đã RUNNING: agent có thể đã add proxy -> retry tự động dễ tạo bản trùng.
    await finish(t, 'TIMEOUT', 'RUN_TIMEOUT', `Không nhận được kết quả sau ${s.runTimeoutSec}s. Kiểm tra máy rồi bấm Retry.`, null);
  }
}

module.exports = {
  writeProxyFile, PROXY_FILE,
  HttpError, APPS, getSettings, saveSettings,
  importText, listProxies, updateProxy, deleteProxies, proxyWithSecret, markProxyCheck,
  listDevices, listGroups, resolveDeviceIds, getDevice, assign, unassign,
  ensureToken, verifyDeviceToken,
  createTasks, claimPending, submitResult, taskStatus, listTasks, taskLogs, retryTask, cancelTask, sweepTimeouts,
  handlers,
};
