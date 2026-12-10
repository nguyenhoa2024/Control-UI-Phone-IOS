/**
 * controllers/regController.js
 * -----------------------------------------------------------------------------
 * Setting REG: admin xem/lưu công tắc REG ACCOUNT + danh sách phương thức verify
 * + site lấy mail/số của từng phương thức; phone gọi API công khai lấy trạng thái (JSON).
 */
'use strict';

const regSettings = require('../services/reg-settings');

/** ADMIN: lấy toàn bộ cài đặt. */
function get(req, res) {
  const sites = regSettings.getSites();
  res.json({ ok: true, regAccount: regSettings.getAccount(), restoreAccount: regSettings.getRestore(), methods: regSettings.load(), sites, mailDomains: sites.mail || [] });
}

/**
 * ADMIN: lưu cài đặt.
 * body: { regAccount?:bool, restoreAccount?:bool, methods?:[{key,label,enabled}],
 *         sites?:{ <methodKey>:[{domain,enabled}] }, mailDomains?:[…] (cũ = sites.mail) }
 */
function save(req, res) {
  const b = req.body || {};
  let sites;
  if (b.sites && typeof b.sites === 'object' && !Array.isArray(b.sites)) sites = Object.assign({}, b.sites);
  if (Array.isArray(b.mailDomains)) sites = Object.assign(sites || {}, { mail: b.mailDomains });
  const saved = regSettings.saveAll(
    Array.isArray(b.methods) ? b.methods : undefined,
    typeof b.regAccount === 'boolean' ? b.regAccount : undefined,
    typeof b.restoreAccount === 'boolean' ? b.restoreAccount : undefined,
    sites
  );
  res.json({ ok: true, regAccount: saved.regAccount, restoreAccount: saved.restoreAccount, methods: saved.methods, sites: saved.sites, mailDomains: saved.sites.mail || [] });
}

/** CÔNG KHAI cho phone: CHỈ các phương thức verify ĐANG BẬT. */
function publicMethods(req, res) {
  res.json({ ok: true, methods: regSettings.enabledKeys() });
}

/** CÔNG KHAI cho phone: công tắc REG ACCOUNT (bật/tắt). */
function publicAccount(req, res) {
  res.json({ ok: true, enabled: regSettings.getAccount() });
}

/** CÔNG KHAI cho phone: công tắc KHÔI PHỤC TÀI KHOẢN (bật/tắt). */
function publicRestore(req, res) {
  res.json({ ok: true, enabled: regSettings.getRestore() });
}

/** CÔNG KHAI cho phone: CHỈ các đầu Gmail (site lấy mail) ĐANG BẬT. (giữ cho tương thích) */
function publicMailDomains(req, res) {
  res.json({ ok: true, domains: regSettings.enabledMailDomains() });
}

/**
 * CÔNG KHAI cho phone: TOÀN BỘ cấu hình 1 lần gọi — phương thức nào bật + site đang bật của từng cái.
 * ?method=mail -> chỉ trả cấu hình của phương thức đó.
 */
function publicConfig(req, res) {
  const c = regSettings.publicConfig();
  const m = String((req.query && req.query.method) || '').trim().toLowerCase();
  if (m) {
    if (!c.config[m]) return res.status(404).json({ ok: false, error: `Không có phương thức "${m}".` });
    return res.json({ ok: true, method: m, ...c.config[m] });
  }
  res.json({ ok: true, ...c });
}

module.exports = { get, save, publicMethods, publicAccount, publicRestore, publicMailDomains, publicConfig };
