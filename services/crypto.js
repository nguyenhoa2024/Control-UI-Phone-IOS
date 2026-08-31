/**
 * services/crypto.js
 * -----------------------------------------------------------------------------
 * Mã hóa/giải mã Password VNC bằng AES-256-GCM.
 * Khóa lấy từ config (AES_KEY - 64 ký tự HEX = 32 byte).
 * Định dạng lưu DB: base64(iv).base64(tag).base64(ciphertext)
 *
 * Ngoài ra cung cấp:
 *   - randomPassword(len)   : sinh mật khẩu mạnh
 *   - randomToken(bytes)    : sinh token ngẫu nhiên (dùng cho link/session)
 */
'use strict';

const crypto = require('crypto');
const config = require('../config/config');

const ALGO = 'aes-256-gcm';

/** Lấy khóa 32 byte từ config; nếu không hợp lệ thì phái sinh tạm (kèm cảnh báo). */
function getKey() {
  const hex = config.security.aesKey;
  if (/^[0-9a-fA-F]{64}$/.test(hex)) {
    return Buffer.from(hex, 'hex');
  }
  // Fallback: phái sinh từ sessionSecret để không crash, nhưng KHÔNG an toàn cho prod.
  return crypto.createHash('sha256').update(config.security.sessionSecret).digest();
}

const KEY = getKey();

/**
 * Mã hóa chuỗi plaintext -> chuỗi lưu DB.
 * @param {string} plain
 * @returns {string}
 */
function encrypt(plain) {
  if (plain == null || plain === '') return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGO, KEY, iv);
  const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv.toString('base64'), tag.toString('base64'), enc.toString('base64')].join('.');
}

/**
 * Giải mã chuỗi từ DB -> plaintext. Trả về '' nếu lỗi/không có.
 * @param {string} payload
 * @returns {string}
 */
function decrypt(payload) {
  if (!payload) return '';
  try {
    const [ivB64, tagB64, dataB64] = String(payload).split('.');
    const iv = Buffer.from(ivB64, 'base64');
    const tag = Buffer.from(tagB64, 'base64');
    const data = Buffer.from(dataB64, 'base64');
    const decipher = crypto.createDecipheriv(ALGO, KEY, iv);
    decipher.setAuthTag(tag);
    const dec = Buffer.concat([decipher.update(data), decipher.final()]);
    return dec.toString('utf8');
  } catch (_) {
    return '';
  }
}

/** Sinh mật khẩu mạnh (bỏ ký tự dễ nhầm). */
function randomPassword(len = 12) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(len);
  let out = '';
  for (let i = 0; i < len; i++) out += alphabet[bytes[i] % alphabet.length];
  return out;
}

/** Sinh token hex ngẫu nhiên. */
function randomToken(bytes = 24) {
  return crypto.randomBytes(bytes).toString('hex');
}

module.exports = { encrypt, decrypt, randomPassword, randomToken };
