/**
 * services/reg-settings.js
 * -----------------------------------------------------------------------------
 * Cài đặt "Setting REG":
 *  - regAccount:     BẬT/TẮT việc REG ACCOUNT (công tắc tổng cho phone).
 *  - restoreAccount: BẬT/TẮT việc KHÔI PHỤC tài khoản (công tắc riêng, phone hỏi qua API).
 *  - methods: danh sách phương thức verify (Gmail/Hotmail/Phone/iCloud…) mỗi cái BẬT/TẮT.
 *  - sites:   SITE LẤY MAIL / LẤY SỐ cho TỪNG phương thức, mỗi site BẬT/TẮT:
 *             { mail: [{domain:'gmail94.com', enabled:true}, …], phone: […], hotmail: […], icloud: […] }
 *             Thêm phương thức mới -> tự có danh sách site riêng, không phải sửa code.
 *             (Bản cũ lưu đầu Gmail ở `mailDomains` -> tự chuyển sang sites.mail khi đọc.)
 * Lưu file JSON (không cần bảng DB). Phone gọi API lấy trạng thái.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'database', 'reg-settings.json');
const MAX_SITES = 200; // mỗi phương thức

// Mẫu mặc định — key trả về cho phone: mail / hotmail / phone / icloud.
// Cái nào thêm SAU này để enabled:false, tránh tự bật rồi phone nhận thêm phương thức chưa ai chọn.
const DEFAULTS = [
  { key: 'mail', label: 'Gmail', enabled: true },
  { key: 'hotmail', label: 'Hotmail', enabled: true },
  { key: 'phone', label: 'Phone', enabled: true },
  { key: 'icloud', label: 'iCloud', enabled: false },
];

function normalize(arr) {
  const map = {};
  (Array.isArray(arr) ? arr : []).forEach((m) => {
    if (!m || m.key == null) return;
    const key = String(m.key).trim().toLowerCase().replace(/[^a-z0-9_]/g, '');
    if (!key) return;
    map[key] = { key, label: String(m.label || key).slice(0, 40), enabled: !!m.enabled };
  });
  DEFAULTS.forEach((d) => { if (!map[d.key]) map[d.key] = { key: d.key, label: d.label, enabled: d.enabled }; });
  return Object.keys(map).map((k) => map[k]);
}

/** Chuẩn hoá 1 tên miền: bỏ http(s)://, @, đường dẫn, cổng; viết thường. Không hợp lệ -> ''. */
function cleanDomain(v) {
  let d = String(v == null ? '' : v).trim().toLowerCase();
  d = d.replace(/^[a-z]+:\/\//, '').replace(/^.*@/, '').replace(/[/?#].*$/, '').replace(/:\d+$/, '').replace(/\.+$/, '');
  return /^(?=.{3,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(d) ? d : '';
}
/** 1 danh sách site: bỏ trùng, giữ thứ tự, tối đa MAX_SITES. */
function normalizeDomains(arr) {
  const seen = new Set(); const out = [];
  (Array.isArray(arr) ? arr : []).forEach((m) => {
    const d = cleanDomain(m && typeof m === 'object' ? m.domain : m);
    if (!d || seen.has(d) || out.length >= MAX_SITES) return;
    seen.add(d); out.push({ domain: d, enabled: m && typeof m === 'object' ? !!m.enabled : true });
  });
  return out;
}
/** Site của MỌI phương thức (theo danh sách methods) — phương thức nào chưa có site -> []. */
function normalizeSites(obj, methods) {
  const src = obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : {};
  const out = {};
  methods.forEach((m) => { out[m.key] = normalizeDomains(src[m.key]); });
  return out;
}

function loadRaw() {
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    const methods = normalize(raw && raw.methods);
    const srcSites = Object.assign({}, raw && raw.sites);
    if (!srcSites.mail && Array.isArray(raw && raw.mailDomains)) srcSites.mail = raw.mailDomains; // bản cũ
    return {
      methods,
      regAccount: raw && typeof raw.regAccount === 'boolean' ? raw.regAccount : true,
      restoreAccount: raw && typeof raw.restoreAccount === 'boolean' ? raw.restoreAccount : true,
      sites: normalizeSites(srcSites, methods),
    };
  } catch (_) {
    const methods = DEFAULTS.map((m) => ({ key: m.key, label: m.label, enabled: m.enabled }));
    return { methods, regAccount: true, restoreAccount: true, sites: normalizeSites({}, methods) };
  }
}

function writeRaw(obj) {
  try {
    const methods = normalize(obj.methods);
    fs.writeFileSync(FILE, JSON.stringify({
      regAccount: !!obj.regAccount,
      restoreAccount: !!obj.restoreAccount,
      methods,
      sites: normalizeSites(obj.sites, methods),
      updated_at: Date.now(),
    }, null, 2), 'utf8');
  } catch (_) {}
}

/** Danh sách methods (kèm bật/tắt). */
function load() { return loadRaw().methods; }
/** Công tắc tổng REG ACCOUNT (mặc định BẬT). */
function getAccount() { return loadRaw().regAccount; }
/** Công tắc KHÔI PHỤC TÀI KHOẢN (mặc định BẬT) — độc lập với REG ACCOUNT. */
function getRestore() { return loadRaw().restoreAccount; }
/** Site của mọi phương thức (kèm bật/tắt) — cho trang admin. */
function getSites() { return loadRaw().sites; }

/** Đầu Gmail (giữ cho API cũ /api/reg/mail-domains). */
function getMailDomains() { return getSites().mail || []; }
function enabledMailDomains() { return getMailDomains().filter((d) => d.enabled).map((d) => d.domain); }

/**
 * Lưu. Tham số nào không truyền thì giữ nguyên.
 * sites: object { <methodKey>: [{domain,enabled}] } — CHỈ thay danh sách của các key có trong object.
 */
function saveAll(methods, regAccount, restoreAccount, sites) {
  const cur = loadRaw();
  const m = Array.isArray(methods) ? normalize(methods) : cur.methods;
  const acc = typeof regAccount === 'boolean' ? regAccount : cur.regAccount;
  const res = typeof restoreAccount === 'boolean' ? restoreAccount : cur.restoreAccount;
  const merged = Object.assign({}, cur.sites);
  if (sites && typeof sites === 'object' && !Array.isArray(sites)) {
    Object.keys(sites).forEach((k) => { if (Array.isArray(sites[k])) merged[String(k).toLowerCase()] = sites[k]; });
  }
  const st = normalizeSites(merged, m);
  writeRaw({ methods: m, regAccount: acc, restoreAccount: res, sites: st });
  return { methods: m, regAccount: acc, restoreAccount: res, sites: st };
}

/** Chỉ các key ĐANG BẬT (cho phone). */
function enabledKeys() { return load().filter((m) => m.enabled).map((m) => m.key); }

/**
 * TOÀN BỘ cấu hình cho phone trong 1 lần gọi:
 * phương thức nào đang bật + các site ĐANG BẬT của từng phương thức.
 */
function publicConfig() {
  const r = loadRaw();
  const config = {};
  r.methods.forEach((m) => {
    config[m.key] = { label: m.label, enabled: m.enabled, sites: (r.sites[m.key] || []).filter((s) => s.enabled).map((s) => s.domain) };
  });
  return { regAccount: r.regAccount, restoreAccount: r.restoreAccount, methods: r.methods.filter((m) => m.enabled).map((m) => m.key), config };
}

module.exports = {
  load, getAccount, getRestore, saveAll, enabledKeys, DEFAULTS,
  getSites, getMailDomains, enabledMailDomains, cleanDomain, publicConfig,
};
