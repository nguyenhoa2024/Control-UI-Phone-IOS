/**
 * services/reg-settings.js
 * -----------------------------------------------------------------------------
 * Cài đặt "Setting REG":
 *  - regAccount:     BẬT/TẮT việc REG ACCOUNT (công tắc tổng cho phone).
 *  - restoreAccount: BẬT/TẮT việc KHÔI PHỤC tài khoản (công tắc riêng, phone hỏi qua API).
 *  - methods: danh sách phương thức verify (Gmail/Hotmail/Phone/iCloud…) mỗi cái BẬT/TẮT.
 * Lưu file JSON (không cần bảng DB). Phone gọi API lấy trạng thái.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'database', 'reg-settings.json');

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

function loadRaw() {
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return {
      methods: normalize(raw && raw.methods),
      regAccount: raw && typeof raw.regAccount === 'boolean' ? raw.regAccount : true,
      restoreAccount: raw && typeof raw.restoreAccount === 'boolean' ? raw.restoreAccount : true,
    };
  } catch (_) {
    return { methods: DEFAULTS.map((m) => ({ key: m.key, label: m.label, enabled: m.enabled })), regAccount: true, restoreAccount: true };
  }
}

function writeRaw(obj) {
  try {
    fs.writeFileSync(FILE, JSON.stringify({
      regAccount: !!obj.regAccount,
      restoreAccount: !!obj.restoreAccount,
      methods: normalize(obj.methods),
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

/** Lưu methods + regAccount + restoreAccount. Tham số nào không truyền thì giữ nguyên. */
function saveAll(methods, regAccount, restoreAccount) {
  const cur = loadRaw();
  const m = Array.isArray(methods) ? normalize(methods) : cur.methods;
  const acc = typeof regAccount === 'boolean' ? regAccount : cur.regAccount;
  const res = typeof restoreAccount === 'boolean' ? restoreAccount : cur.restoreAccount;
  writeRaw({ methods: m, regAccount: acc, restoreAccount: res });
  return { methods: m, regAccount: acc, restoreAccount: res };
}

/** Chỉ các key ĐANG BẬT (cho phone). */
function enabledKeys() { return load().filter((m) => m.enabled).map((m) => m.key); }

module.exports = { load, getAccount, getRestore, saveAll, enabledKeys, DEFAULTS };
