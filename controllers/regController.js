/**
 * controllers/regController.js
 * -----------------------------------------------------------------------------
 * Setting REG: admin xem/lưu công tắc REG ACCOUNT + danh sách phương thức verify;
 * phone gọi API công khai lấy trạng thái (JSON).
 */
'use strict';

const regSettings = require('../services/reg-settings');

/** ADMIN: lấy toàn bộ cài đặt. */
function get(req, res) {
  res.json({ ok: true, regAccount: regSettings.getAccount(), methods: regSettings.load() });
}

/** ADMIN: lưu cài đặt. body: { regAccount?:bool, methods?:[{key,label,enabled}] } */
function save(req, res) {
  const b = req.body || {};
  const saved = regSettings.saveAll(
    Array.isArray(b.methods) ? b.methods : undefined,
    typeof b.regAccount === 'boolean' ? b.regAccount : undefined
  );
  res.json({ ok: true, regAccount: saved.regAccount, methods: saved.methods });
}

/** CÔNG KHAI cho phone: CHỈ các phương thức verify ĐANG BẬT. */
function publicMethods(req, res) {
  res.json({ ok: true, methods: regSettings.enabledKeys() });
}

/** CÔNG KHAI cho phone: công tắc REG ACCOUNT (bật/tắt). */
function publicAccount(req, res) {
  res.json({ ok: true, enabled: regSettings.getAccount() });
}

module.exports = { get, save, publicMethods, publicAccount };
