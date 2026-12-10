/**
 * modules/device-proxy/lib/proxy-check.js
 * -----------------------------------------------------------------------------
 * Kiểm tra proxy TỪ SERVER (PC): mở kết nối qua proxy tới api.ipify.org:80 và đọc IP ra.
 * Hỗ trợ HTTP(S) proxy (CONNECT) + SOCKS5 (có/không auth) + SOCKS4.
 * Lưu ý: proxy chạy được từ PC chưa chắc chạy được từ phone (khác mạng) — chỉ là kiểm tra sơ bộ.
 */
'use strict';

const net = require('net');
const tls = require('tls');

const TARGET_HOST = 'api.ipify.org';
const TARGET_PORT = 80;

function readIpOverSocket(sock, timeoutMs) {
  return new Promise((resolve, reject) => {
    let buf = '';
    const done = (fn, v) => { sock.removeAllListeners('data'); fn(v); };
    sock.on('data', (c) => {
      buf += c.toString('latin1');
      const i = buf.indexOf('\r\n\r\n');
      if (i >= 0) {
        const body = buf.slice(i + 4).trim();
        if (/^\d+\.\d+\.\d+\.\d+$|^[0-9a-f:]+$/i.test(body)) done(resolve, body);
      }
    });
    sock.on('end', () => {
      const i = buf.indexOf('\r\n\r\n');
      const body = i >= 0 ? buf.slice(i + 4).trim() : '';
      if (body) done(resolve, body.slice(0, 64)); else done(reject, new Error('Không đọc được IP'));
    });
    sock.write(`GET / HTTP/1.1\r\nHost: ${TARGET_HOST}\r\nConnection: close\r\n\r\n`);
    sock.resume();
    setTimeout(() => reject(new Error('Timeout đọc IP')), timeoutMs);
  });
}

function connectTcp(p, timeoutMs) {
  return new Promise((resolve, reject) => {
    const s = p.protocol === 'https' ? tls.connect({ host: p.host, port: p.port, servername: p.host, rejectUnauthorized: false }) : net.connect(p.port, p.host);
    const ev = p.protocol === 'https' ? 'secureConnect' : 'connect';
    s.setTimeout(timeoutMs, () => { s.destroy(); reject(new Error('Timeout kết nối proxy')); });
    s.once(ev, () => resolve(s));
    s.once('error', (e) => reject(new Error(`Không kết nối được proxy: ${e.code || e.message}`)));
  });
}

function readN(sock, n, timeoutMs) {
  return new Promise((resolve, reject) => {
    let buf = Buffer.alloc(0);
    const t = setTimeout(() => { sock.removeListener('data', on); sock.pause(); reject(new Error('Timeout bắt tay proxy')); }, timeoutMs);
    function on(c) {
      buf = Buffer.concat([buf, c]);
      if (buf.length >= n) {
        clearTimeout(t); sock.removeListener('data', on);
        sock.pause(); // dừng luồng: không có listener thì dữ liệu tới sau sẽ bị rơi mất
        if (buf.length > n) sock.unshift(buf.slice(n));
        resolve(buf.slice(0, n));
      }
    }
    sock.on('data', on);
    sock.resume();
  });
}

async function viaHttp(p, timeoutMs) {
  const s = await connectTcp(p, timeoutMs);
  const auth = p.username ? `Proxy-Authorization: Basic ${Buffer.from(`${p.username}:${p.password}`).toString('base64')}\r\n` : '';
  s.write(`CONNECT ${TARGET_HOST}:${TARGET_PORT} HTTP/1.1\r\nHost: ${TARGET_HOST}:${TARGET_PORT}\r\n${auth}\r\n`);
  const head = await new Promise((resolve, reject) => {
    let b = '';
    const t = setTimeout(() => reject(new Error('Timeout CONNECT')), timeoutMs);
    function on(c) { b += c.toString('latin1'); const i = b.indexOf('\r\n\r\n'); if (i >= 0) { clearTimeout(t); s.removeListener('data', on); resolve(b.slice(0, i)); } }
    s.on('data', on);
  });
  const code = Number((head.match(/^HTTP\/\d\.\d (\d{3})/) || [])[1]);
  if (code === 407) { s.destroy(); throw new Error('Sai user/pass proxy (407)'); }
  if (code !== 200) { s.destroy(); throw new Error(`Proxy từ chối CONNECT (${code || 'không rõ'})`); }
  try { return await readIpOverSocket(s, timeoutMs); } finally { s.destroy(); }
}

async function viaSocks5(p, timeoutMs) {
  const s = await connectTcp(p, timeoutMs);
  try {
    s.write(Buffer.from(p.username ? [5, 2, 0, 2] : [5, 1, 0]));
    const m = await readN(s, 2, timeoutMs);
    if (m[0] !== 5) throw new Error('Không phải SOCKS5');
    if (m[1] === 2) {
      const u = Buffer.from(p.username || ''); const w = Buffer.from(p.password || '');
      s.write(Buffer.concat([Buffer.from([1, u.length]), u, Buffer.from([w.length]), w]));
      const a = await readN(s, 2, timeoutMs);
      if (a[1] !== 0) throw new Error('Sai user/pass proxy (SOCKS5)');
    } else if (m[1] !== 0) throw new Error('Proxy SOCKS5 yêu cầu phương thức xác thực không hỗ trợ');
    const h = Buffer.from(TARGET_HOST);
    s.write(Buffer.concat([Buffer.from([5, 1, 0, 3, h.length]), h, Buffer.from([TARGET_PORT >> 8, TARGET_PORT & 255])]));
    const r = await readN(s, 4, timeoutMs);
    if (r[1] !== 0) throw new Error(`SOCKS5 CONNECT lỗi (${r[1]})`);
    const rest = r[3] === 1 ? 6 : r[3] === 4 ? 18 : (await readN(s, 1, timeoutMs))[0] + 2;
    await readN(s, rest, timeoutMs);
    return await readIpOverSocket(s, timeoutMs);
  } finally { s.destroy(); }
}

async function viaSocks4(p, timeoutMs) {
  const s = await connectTcp(p, timeoutMs);
  try {
    const user = Buffer.from(p.username || '');
    // SOCKS4a: IP 0.0.0.1 + hostname
    s.write(Buffer.concat([Buffer.from([4, 1, TARGET_PORT >> 8, TARGET_PORT & 255, 0, 0, 0, 1]), user, Buffer.from([0]), Buffer.from(TARGET_HOST), Buffer.from([0])]));
    const r = await readN(s, 8, timeoutMs);
    if (r[1] !== 0x5a) throw new Error(`SOCKS4 từ chối (${r[1]})`);
    return await readIpOverSocket(s, timeoutMs);
  } finally { s.destroy(); }
}

/** @returns {Promise<{ok:boolean, ip?:string, ms:number, error?:string}>} */
async function check(p, timeoutMs = 12000) {
  const t0 = Date.now();
  try {
    let ip;
    if (p.protocol === 'socks5') ip = await viaSocks5(p, timeoutMs);
    else if (p.protocol === 'socks4') ip = await viaSocks4(p, timeoutMs);
    else ip = await viaHttp(p, timeoutMs);
    return { ok: true, ip, ms: Date.now() - t0 };
  } catch (e) {
    return { ok: false, ms: Date.now() - t0, error: e.message };
  }
}

module.exports = { check };
