/**
 * controllers/customerController.js
 * -----------------------------------------------------------------------------
 * Quản lý khách hàng và gán thiết bị. Khi khách hết hạn, monitor sẽ tự kick.
 */
'use strict';

const db = require('../database/db');
const logger = require('../services/logger');
const sessions = require('../services/session-store');

/** GET /api/customer/list */
async function list(req, res) {
  const rows = await db.all('SELECT * FROM customers ORDER BY id DESC');
  // Đếm số thiết bị của mỗi khách
  for (const c of rows) {
    const n = await db.get('SELECT COUNT(*) AS n FROM devices WHERE customer_id=?', [c.id]);
    c.device_count = n ? n.n : 0;
  }
  res.json({ ok: true, customers: rows });
}

/** POST /api/customer/add */
async function add(req, res) {
  const b = req.body || {};
  if (!b.name) return res.status(400).json({ ok: false, error: 'Cần tên khách.' });
  const r = await db.run(
    'INSERT INTO customers (name, phone, note, created_at, expires_at) VALUES (?,?,?,?,?)',
    [b.name, b.phone || '', b.note || '', Date.now(), b.expires_at ? Number(b.expires_at) : null]
  );
  await logger.info('customer_add', { message: b.name, ip: req.ip });
  res.json({ ok: true, id: r.lastID });
}

/** POST /api/customer/update */
async function update(req, res) {
  const b = req.body || {};
  const c = await db.get('SELECT * FROM customers WHERE id=?', [b.id]);
  if (!c) return res.status(404).json({ ok: false, error: 'Không tìm thấy khách.' });
  await db.run(
    'UPDATE customers SET name=?, phone=?, note=?, expires_at=? WHERE id=?',
    [
      b.name != null ? b.name : c.name,
      b.phone != null ? b.phone : c.phone,
      b.note != null ? b.note : c.note,
      b.expires_at !== undefined ? (b.expires_at ? Number(b.expires_at) : null) : c.expires_at,
      c.id,
    ]
  );
  await logger.info('customer_update', { message: c.name, ip: req.ip });
  res.json({ ok: true });
}

/** POST /api/customer/delete */
async function remove(req, res) {
  const { id } = req.body || {};
  const c = await db.get('SELECT * FROM customers WHERE id=?', [id]);
  if (!c) return res.status(404).json({ ok: false, error: 'Không tìm thấy khách.' });
  await db.run('UPDATE devices SET customer_id=NULL WHERE customer_id=?', [id]);
  await db.run('DELETE FROM customers WHERE id=?', [id]);
  await logger.warn('customer_delete', { message: c.name, ip: req.ip });
  res.json({ ok: true });
}

/** POST /api/customer/assign — gán/bỏ gán thiết bị cho khách */
async function assign(req, res) {
  const { device_id, customer_id } = req.body || {};
  const d = await db.get('SELECT id, name FROM devices WHERE id=?', [device_id]);
  if (!d) return res.status(404).json({ ok: false, error: 'Không tìm thấy thiết bị.' });
  await db.run('UPDATE devices SET customer_id=?, updated_at=? WHERE id=?',
    [customer_id || null, Date.now(), device_id]);
  // Nếu bỏ gán, kick viewer hiện tại cho an toàn
  if (!customer_id) await sessions.kickDevice(d.id, 'kick_all');
  res.json({ ok: true });
}

module.exports = { list, add, update, remove, assign };
