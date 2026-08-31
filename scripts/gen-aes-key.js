/**
 * scripts/gen-aes-key.js
 * -----------------------------------------------------------------------------
 * Sinh khóa AES-256 (64 ký tự HEX) để dán vào .env (AES_KEY=...).
 * Chạy: node scripts/gen-aes-key.js
 */
'use strict';

const crypto = require('crypto');
const key = crypto.randomBytes(32).toString('hex');
console.log('AES_KEY=' + key);
console.log('\n(Chép dòng trên vào file .env)');
