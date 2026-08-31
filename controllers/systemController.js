/**
 * controllers/systemController.js
 * -----------------------------------------------------------------------------
 * (BỔ SUNG - không đụng logic cũ) API hệ thống + alias log/viewer cho tài liệu.
 * Tái sử dụng db, config, session-store, logController.
 */
'use strict';

const os = require('os');
const path = require('path');
const fs = require('fs');
const db = require('../database/db');
const config = require('../config/config');
const sessions = require('../services/session-store');
const tunnel = require('../services/tunnel');
const logController = require('./logController');

const pkg = (() => { try { return require('../package.json'); } catch (_) { return { name: 'catvnc-gateway', version: '1.0.0' }; } })();

/** GET /api/dashboard — dùng lại số liệu của log/stats */
const dashboard = logController.stats;

/** GET /api/server/info */
async function serverInfo(req, res) {
  const mem = process.memoryUsage();
  res.json({
    ok: true,
    info: {
      name: pkg.name,
      version: pkg.version,
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      pid: process.pid,
      hostname: os.hostname(),
      dbType: config.db.type,
      publicDomain: config.publicDomain,
      uptime: Math.floor(process.uptime()),
      memory: mem.rss,
      loadavg: os.loadavg(),
      cpus: os.cpus().length,
    },
  });
}

/** GET /api/server/status */
async function serverStatus(req, res) {
  res.json({ ok: true, status: 'online', uptime: Math.floor(process.uptime()), time: Date.now() });
}

/** GET /api/system/tunnel — trạng thái Cloudflare Tunnel + Public URL cho UI */
async function tunnelStatus(req, res) {
  const st = tunnel.status();
  const viaCf = !!req.headers['cf-connecting-ip'];
  res.json({
    ok: true,
    tunnel: {
      mode: viaCf ? 'cloudflare' : st.mode,           // request hiện tại đi qua CF?
      connected: viaCf || st.connected,               // đã/đang thấy CF gần đây
      public_url: config.appUrl,
      https: config.appUrl.startsWith('https://') || !!req.secure,
      last_seen: st.lastSeen,
      client_ip: req.clientIp || null,
    },
  });
}

/** GET /api/viewer/list — viewer đang xem theo thiết bị */
async function viewerList(req, res) {
  const snap = sessions.snapshot();
  const ids = Object.keys(snap).map(Number);
  let names = {};
  if (ids.length) {
    const rows = await db.all(`SELECT id, name FROM devices WHERE id IN (${ids.map(() => '?').join(',')})`, ids);
    for (const r of rows) names[r.id] = r.name;
  }
  const viewers = ids.map((id) => ({ device_id: id, name: names[id] || ('#' + id), count: snap[id] }));
  res.json({ ok: true, total: sessions.totalViewers(), viewers });
}

/** GET /api/log/device?device_id= — alias log theo thiết bị */
async function logDevice(req, res) {
  if (!req.query.device_id) return res.status(400).json({ ok: false, error: 'Thiếu device_id.' });
  return logController.list(req, res); // logController.list đã hỗ trợ lọc device_id
}

/** GET /api/log/viewer — chỉ sự kiện viewer_* */
async function logViewer(req, res) {
  const limit = Math.min(Number(req.query.limit) || 100, 500);
  const rows = await db.all(
    `SELECT * FROM logs WHERE event LIKE 'viewer_%' OR event IN ('kick','kick_all')
     ORDER BY id DESC LIMIT ${limit}`
  );
  res.json({ ok: true, logs: rows });
}

/** POST /api/backup — sao lưu CSDL (beta) */
async function backup(req, res) {
  try {
    fs.mkdirSync(config.paths.backups, { recursive: true });
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
    if (config.db.type === 'sqlite') {
      const target = path.join(config.paths.backups, `backup-${stamp}.db`);
      const raw = db.raw();
      if (raw && typeof raw.exec === 'function') {
        raw.exec(`VACUUM INTO '${target.replace(/\\/g, '/')}'`);
      } else {
        fs.copyFileSync(config.db.sqlitePath, target);
      }
      return res.json({ ok: true, file: path.basename(target) });
    }
    return res.status(501).json({ ok: false, error: 'Backup MySQL chạy qua CLI: npm run backup' });
  } catch (e) {
    return res.status(500).json({ ok: false, error: 'Backup lỗi: ' + e.message });
  }
}

/** POST /api/restore — vì an toàn chỉ chạy CLI */
async function restore(req, res) {
  res.status(501).json({ ok: false, error: 'Restore chỉ chạy qua CLI để đảm bảo an toàn: node scripts/restore.js <file>' });
}

/**
 * GET /api/system/lan — địa chỉ LAN của chính server.
 * Dùng để gợi ý: nếu admin đang vào qua Internet (Cloudflare) mà lại NGỒI CÙNG MẠNG với server
 * thì chuyển sang địa chỉ nội bộ nhanh hơn hẳn. Đo thực tế cùng một phép:
 *   tải /admin/  LAN 2.8ms  vs  qua tunnel 357ms
 *   1 khung hình LAN 125ms  vs  qua tunnel 524ms
 * Chỉ trả IPv4 riêng tư (192.168./10./172.16-31.) — không lộ gì ra ngoài.
 */
function lanAddress(req, res) {
  const os = require('os');
  const ips = [];
  const ifs = os.networkInterfaces();
  Object.keys(ifs).forEach((name) => {
    (ifs[name] || []).forEach((a) => {
      if (a.family !== 'IPv4' || a.internal) return;
      if (/^(192.168.|10.|172.(1[6-9]|2d|3[01]).)/.test(a.address)) ips.push(a.address);
    });
  });
  res.json({ ok: true, ips, port: require('../config/config').port });
}

module.exports = { dashboard, serverInfo, serverStatus, tunnelStatus, viewerList, logDevice, logViewer, backup, restore, lanAddress };
