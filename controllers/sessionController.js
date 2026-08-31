/**
 * controllers/sessionController.js
 * -----------------------------------------------------------------------------
 * (BỔ SUNG - không đụng logic cũ) API quản lý phiên xem cho tài liệu API.
 * Tái sử dụng service session-store hiện có.
 */
'use strict';

const db = require('../database/db');
const sessions = require('../services/session-store');

/** GET /api/session/list?all=&device_id= */
async function list(req, res) {
  const where = [];
  const params = [];
  if (!req.query.all) where.push('revoked=0 AND expires_at > ' + Date.now());
  if (req.query.device_id) { where.push('device_id=?'); params.push(Number(req.query.device_id)); }
  const clause = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const rows = await db.all(
    `SELECT s.sid, s.device_id, d.name AS device_name, s.created_at, s.expires_at, s.ip, s.user_agent, s.revoked
     FROM sessions s LEFT JOIN devices d ON d.id = s.device_id
     ${clause} ORDER BY s.id DESC LIMIT 300`, params
  );
  // Đánh dấu phiên nào đang có WebSocket mở (live)
  const live = sessions.snapshot();
  res.json({ ok: true, live_by_device: live, sessions: rows });
}

/** POST /api/session/remove { sid } */
async function remove(req, res) {
  const { sid } = req.body || {};
  if (!sid) return res.status(400).json({ ok: false, error: 'Thiếu sid.' });
  const removed = await sessions.kickSession(sid, 'kick');
  res.json({ ok: true, removed });
}

/** POST /api/session/remove-all { device_id? } */
async function removeAll(req, res) {
  const deviceId = (req.body || {}).device_id;
  let removed = 0;
  if (deviceId) {
    removed = await sessions.kickDevice(Number(deviceId), 'reset_session');
  } else {
    const rows = await db.all('SELECT DISTINCT device_id FROM sessions WHERE revoked=0');
    for (const r of rows) removed += await sessions.kickDevice(r.device_id, 'reset_session');
    await db.run('UPDATE sessions SET revoked=1 WHERE revoked=0');
  }
  res.json({ ok: true, removed });
}

module.exports = { list, remove, removeAll };
