/**
 * services/apikeys.js
 * -----------------------------------------------------------------------------
 * Quản lý API Key cho Developer, LƯU TRONG DB để có thể đổi/tái tạo lúc chạy
 * (không cần sửa .env hay restart). Giữ cache trong bộ nhớ để middleware kiểm
 * tra nhanh (đồng bộ).
 *
 * - Lần đầu: seed từ .env (API_KEYS) nếu có, không thì tự sinh 1 key.
 * - regenerate(): thay toàn bộ bằng 1 key mới (key cũ hết hiệu lực ngay).
 * - addKey()/revoke(): thêm / thu hồi từng key.
 */
'use strict';

const crypto = require('crypto');
const db = require('../database/db');
const config = require('../config/config');

let cache = null; // mảng key đang hiệu lực (đồng bộ cho middleware)

async function ensureTable() {
  await db.exec('CREATE TABLE IF NOT EXISTS app_settings (k VARCHAR(64) PRIMARY KEY, v TEXT)');
}

function gen() { return 'ck_' + crypto.randomBytes(24).toString('hex'); }

async function readDb() {
  await ensureTable();
  const row = await db.get("SELECT v FROM app_settings WHERE k='api_keys'");
  if (row && row.v) { try { return JSON.parse(row.v); } catch (_) { return []; } }
  return [];
}

async function save(keys) {
  await ensureTable();
  const v = JSON.stringify(keys);
  const ex = await db.get("SELECT k FROM app_settings WHERE k='api_keys'");
  if (ex) await db.run("UPDATE app_settings SET v=? WHERE k='api_keys'", [v]);
  else await db.run("INSERT INTO app_settings (k, v) VALUES ('api_keys', ?)", [v]);
  cache = keys.slice();
  return cache;
}

/** Nạp cache lúc khởi động (seed nếu trống). */
async function init() {
  try {
    let keys = await readDb();
    if (!keys.length) {
      keys = (config.security.apiKeys && config.security.apiKeys.length)
        ? config.security.apiKeys.slice()
        : [gen()];
      await save(keys);
    }
    cache = keys;
  } catch (e) {
    // DB chưa sẵn sàng -> tạm dùng key từ .env
    cache = (config.security.apiKeys || []).slice();
  }
  return cache;
}

/** Danh sách key hiệu lực (đồng bộ). */
function getCached() { return cache || (config.security.apiKeys || []); }

/** Thay toàn bộ bằng 1 key mới -> trả key mới. */
async function regenerate() {
  const k = gen();
  await save([k]);
  return k;
}

/** Thêm 1 key mới -> trả key mới. */
async function addKey() {
  const k = gen();
  const keys = getCached().slice();
  keys.push(k);
  await save(keys);
  return k;
}

/** Thu hồi 1 key -> trả danh sách còn lại. */
async function revoke(key) {
  const keys = getCached().filter((x) => x !== key);
  await save(keys);
  return keys;
}

module.exports = { init, save, getCached, regenerate, addKey, revoke, gen };
