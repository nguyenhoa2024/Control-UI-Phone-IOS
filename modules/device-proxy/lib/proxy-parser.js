/**
 * modules/device-proxy/lib/proxy-parser.js
 * -----------------------------------------------------------------------------
 * Phân tích + kiểm tra 1 dòng proxy. Hỗ trợ:
 *   host:port
 *   host:port:username:password
 *   username:password@host:port
 *   protocol://host:port
 *   protocol://username:password@host:port
 * protocol: http | https | socks4 | socks5  (socks, socks5h -> socks5; socks4a -> socks4)
 */
'use strict';

const crypto = require('crypto');

const PROTOCOLS = ['http', 'https', 'socks4', 'socks5'];
const ALIASES = { socks: 'socks5', socks5h: 'socks5', socks4a: 'socks4' };

const HOST_RE = /^(?=.{1,253}$)(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)(?:\.(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?))*$/;
const IPV4_RE = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
// Ký tự cấm trong user/pass: khoảng trắng, ký tự điều khiển, nháy đơn (chặn chèn lệnh shell phía phone).
const CRED_BAD = /[\s\x00-\x1f\x7f']/;

function normProtocol(p) {
  const s = String(p || '').toLowerCase().trim();
  return ALIASES[s] || s;
}

function validHost(h) {
  if (!h) return false;
  if (/^[\d.]+$/.test(h)) return IPV4_RE.test(h); // toàn số -> bắt buộc là IPv4 đủ 4 phần
  return HOST_RE.test(h);
}

/**
 * @param {string} line
 * @param {string} defaultProtocol
 * @returns {{ok:true, proxy:object}|{ok:false, error:string}}
 */
function parseLine(line, defaultProtocol = 'http') {
  let s = String(line || '').trim();
  if (!s) return { ok: false, error: 'EMPTY' };
  if (s.length > 600) return { ok: false, error: 'Dòng quá dài' };

  let protocol = normProtocol(defaultProtocol);
  const m = s.match(/^([A-Za-z0-9]+):\/\/(.*)$/);
  if (m) { protocol = normProtocol(m[1]); s = m[2]; }
  s = s.replace(/\/+$/, '');
  if (!PROTOCOLS.includes(protocol)) return { ok: false, error: `Giao thức không hỗ trợ: ${protocol}` };

  let host; let port; let username = ''; let password = '';
  const at = s.lastIndexOf('@');
  if (at >= 0) {
    const cred = s.slice(0, at);
    const hp = s.slice(at + 1);
    const ci = cred.indexOf(':');
    if (ci < 0) return { ok: false, error: 'Thiếu mật khẩu (dạng user:pass@host:port)' };
    try {
      username = decodeURIComponent(cred.slice(0, ci));
      password = decodeURIComponent(cred.slice(ci + 1));
    } catch (_) { return { ok: false, error: 'User/Pass mã hoá URL sai' }; }
    const pi = hp.lastIndexOf(':');
    if (pi < 0) return { ok: false, error: 'Thiếu port' };
    host = hp.slice(0, pi); port = hp.slice(pi + 1);
  } else {
    const parts = s.split(':');
    if (parts.length === 2) { [host, port] = parts; }
    else if (parts.length >= 4) {
      host = parts[0]; port = parts[1]; username = parts[2]; password = parts.slice(3).join(':');
    } else return { ok: false, error: 'Sai định dạng (cần host:port hoặc host:port:user:pass)' };
  }

  host = String(host || '').trim().toLowerCase();
  if (!validHost(host)) return { ok: false, error: `Host không hợp lệ: ${host || '(trống)'}` };
  if (!/^\d{1,5}$/.test(String(port))) return { ok: false, error: 'Port không hợp lệ' };
  port = Number(port);
  if (port < 1 || port > 65535) return { ok: false, error: 'Port ngoài khoảng 1-65535' };
  if ((username && !password) || (!username && password)) return { ok: false, error: 'Phải có đủ cả user và pass' };
  if (username.length > 255 || password.length > 255) return { ok: false, error: 'User/Pass quá dài' };
  if (CRED_BAD.test(username) || CRED_BAD.test(password)) return { ok: false, error: 'User/Pass chứa ký tự không cho phép (khoảng trắng, nháy đơn)' };

  return { ok: true, proxy: { protocol, host, port, username, password } };
}

/** Khoá chống trùng: cùng protocol + host + port + username = 1 proxy. */
function fingerprint(p) {
  return crypto.createHash('sha256')
    .update([p.protocol, String(p.host).toLowerCase(), p.port, p.username || ''].join('|'))
    .digest('hex');
}

/** Hiển thị an toàn (KHÔNG có mật khẩu). */
function display(p) {
  const auth = p.username ? `${p.username}:***@` : '';
  return `${p.protocol}://${auth}${p.host}:${p.port}`;
}

module.exports = { parseLine, fingerprint, display, PROTOCOLS, normProtocol };
