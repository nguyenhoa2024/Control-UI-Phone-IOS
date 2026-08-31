/**
 * controllers/logController.js
 * -----------------------------------------------------------------------------
 * Đọc nhật ký + số liệu thống kê cho Dashboard.
 */
'use strict';

const db = require('../database/db');
const sessions = require('../services/session-store');

/** GET /api/log/list?limit=&event=&device_id= */
async function list(req, res) {
  const limit = Math.min(Number(req.query.limit) || 100, 500);
  const where = [];
  const params = [];
  if (req.query.event) { where.push('event=?'); params.push(req.query.event); }
  if (req.query.device_id) { where.push('device_id=?'); params.push(Number(req.query.device_id)); }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const rows = await db.all(
    `SELECT * FROM logs ${clause} ORDER BY id DESC LIMIT ${limit}`, params
  );
  res.json({ ok: true, logs: rows });
}

/** GET /api/log/stats — số liệu tổng quan cho Dashboard */
async function stats(req, res) {
  const total = (await db.get('SELECT COUNT(*) AS n FROM devices')).n;
  const online = (await db.get("SELECT COUNT(*) AS n FROM devices WHERE status='online'")).n;
  const offline = total - online;

  const now = new Date();
  const dayKey = now.toISOString().slice(0, 10);
  const startOfWeek = new Date(now); startOfWeek.setDate(now.getDate() - 6);
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  const dayMs = startOfWeek.setHours(0, 0, 0, 0);
  const monthMs = startOfMonth.getTime();
  const todayMs = new Date(dayKey + 'T00:00:00').getTime();

  const viewsToday = (await db.get(
    "SELECT COUNT(*) AS n FROM logs WHERE event='viewer_connect' AND ts>=?", [todayMs])).n;
  const viewsWeek = (await db.get(
    "SELECT COUNT(*) AS n FROM logs WHERE event='viewer_connect' AND ts>=?", [dayMs])).n;
  const viewsMonth = (await db.get(
    "SELECT COUNT(*) AS n FROM logs WHERE event='viewer_connect' AND ts>=?", [monthMs])).n;

  res.json({
    ok: true,
    stats: {
      total, online, offline,
      viewers: sessions.totalViewers(),
      uptime: Math.floor(process.uptime()),
      cpu: process.cpuUsage().user,
      mem: process.memoryUsage().rss,
      viewsToday, viewsWeek, viewsMonth,
    },
  });
}

module.exports = { list, stats };
