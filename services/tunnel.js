/**
 * services/tunnel.js
 * -----------------------------------------------------------------------------
 * (BỔ SUNG) Hỗ trợ Cloudflare Tunnel:
 *  - Lấy IP thật của client: CF-Connecting-IP > X-Forwarded-For > socket.remoteAddress.
 *  - Middleware gắn req.clientIp và tự nhận diện đang chạy qua Cloudflare Tunnel.
 *  - status(): trạng thái tunnel (connected/mode/lastSeen) cho Dashboard/Settings.
 * KHÔNG đổi logic nghiệp vụ.
 */
'use strict';

let lastCf = 0; // thời điểm gần nhất thấy header CF-Connecting-IP

/** Có phải là địa chỉ loopback không (để không log IP localhost). */
function isLocal(ip) {
  return !ip || ip === '::1' || ip === '127.0.0.1' || ip.startsWith('::ffff:127.');
}

/**
 * Lấy IP thật của client.
 * BẢO MẬT: chỉ TIN header CF-Connecting-IP/X-Forwarded-For khi request đến TRỰC TIẾP từ loopback
 * (cloudflared chạy cùng máy -> 127.0.0.1). Nếu ai đó gọi thẳng cổng gốc từ LAN/internet và bơm
 * CF-Connecting-IP giả để né rate-limit/brute-force thì KHÔNG được tin -> dùng IP socket thật.
 */
function realIp(req) {
  const peer = String((req.socket && req.socket.remoteAddress) || req.ip || '').replace(/^::ffff:/, '');
  if (isLocal(peer)) {
    const cf = req.headers['cf-connecting-ip'];
    if (cf) return String(cf).trim();
    const xff = req.headers['x-forwarded-for'];
    if (xff) return String(xff).split(',')[0].trim();
  }
  return peer;
}

/** Middleware: gắn req.clientIp + đánh dấu tunnel đang hoạt động. */
function middleware(req, res, next) {
  if (req.headers['cf-connecting-ip']) lastCf = Date.now();
  req.clientIp = realIp(req);
  req.viaCloudflare = !!req.headers['cf-connecting-ip'];
  next();
}

/** Trạng thái tunnel cho UI. */
function status() {
  const connected = lastCf > 0 && (Date.now() - lastCf < 5 * 60 * 1000);
  return {
    connected,
    mode: connected ? 'cloudflare' : 'local',
    lastSeen: lastCf || null,
  };
}

module.exports = { realIp, isLocal, middleware, status };
