/**
 * services/shot-cache.js
 * -----------------------------------------------------------------------------
 * LẤY ẢNH MÀN CHO LƯỚI — dùng chung cho cả 2 đường: WebSocket (grid-stream) và
 * HTTP gộp (gridShotController). Trước đây mỗi file một bản sao, sửa một chỗ quên chỗ kia.
 *
 * Ba việc:
 *  1) GỘP CHUNG: nhiều admin/tab cùng xem -> chỉ chụp 1 lần, ai cũng dùng ảnh đó
 *     (đang chụp thì đi chung; vừa chụp xong trong 400ms thì lấy lại).
 *  2) BỎ QUA MÁY ĐÃ BIẾT LÀ CHẾT: máy offline hoặc vừa lấy hụt thì KHÔNG gọi nữa,
 *     tránh cả vòng phải chờ hết 1,5s timeout.
 *     Đo thật: 10 máy sống = 1053ms/vòng, thêm 1 máy chết -> 1502ms/vòng (+43%).
 *  3) THỬ LẠI CÓ GIÃN: máy lấy hụt thì 5 giây sau mới thử lại, không thử mỗi vòng.
 */
'use strict';

const xvc = require('./xvc-proxy');

const FRESH_MS = 400;          // ảnh vừa chụp xong còn dùng lại được trong 400ms
const RETRY_MS = 5000;         // máy lấy hụt -> 5s sau mới thử lại
const TIMEOUT_MS = 1500;

const cache = new Map();       // key -> { t, buf, p }
const failAt = new Map();      // deviceId -> thời điểm được phép thử lại

function withTimeout(p, ms) {
  return new Promise((resolve) => {
    let done = false;
    const t = setTimeout(() => { if (!done) { done = true; resolve(null); } }, ms);
    p.then((v) => { if (!done) { done = true; clearTimeout(t); resolve(v); } },
           () => { if (!done) { done = true; clearTimeout(t); resolve(null); } });
  });
}

/**
 * Lấy ảnh 1 máy. Trả Buffer, hoặc null nếu không lấy được / đang trong thời gian nghỉ.
 * @param {object} d  bản ghi thiết bị (cần .id, .host, .status)
 * @param {object} sq { ext, compress, zoom }
 */
function get(d, sq) {
  const now = Date.now();
  // Máy server đã biết là offline -> khỏi gọi, khỏi chờ timeout
  if (d.status && d.status !== 'online') return Promise.resolve(null);
  const nextTry = failAt.get(d.id) || 0;
  if (now < nextTry) return Promise.resolve(null);

  const key = d.id + '|' + sq.compress + '|' + sq.zoom;
  const hit = cache.get(key);
  if (hit) {
    if (hit.p) return hit.p;
    if (now - hit.t < FRESH_MS) return Promise.resolve(hit.buf);
  }
  const p = withTimeout(xvc.adminSnapshot(d, sq), TIMEOUT_MS).then((out) => {
    const buf = out && out.buf && out.buf.length && (out.status || 200) < 400 ? out.buf : null;
    cache.set(key, { t: Date.now(), buf });
    if (buf) failAt.delete(d.id); else failAt.set(d.id, Date.now() + RETRY_MS);
    return buf;
  }).catch(() => { cache.delete(key); failAt.set(d.id, Date.now() + RETRY_MS); return null; });
  cache.set(key, { t: now, buf: (hit && hit.buf) || null, p });
  return p;
}

/**
 * Lấy ảnh TƯƠI, KHÔNG qua bộ đệm — dành cho cửa sổ điều khiển 1 máy.
 * Đệm 400ms hợp cho lưới (làm mới ~1s/lần) nhưng bóp chết luồng điều khiển:
 * đo thật chỉ còn 1,3 hình/giây. Ở đây bỏ đệm, vẫn tôn trọng thời gian nghỉ của máy lỗi.
 */
function getFresh(d, sq) {
  const now = Date.now();
  if (d.status && d.status !== 'online') return Promise.resolve(null);
  if (now < (failAt.get(d.id) || 0)) return Promise.resolve(null);
  return withTimeout(xvc.adminSnapshot(d, sq), TIMEOUT_MS).then((out) => {
    const buf = out && out.buf && out.buf.length && (out.status || 200) < 400 ? out.buf : null;
    if (buf) failAt.delete(d.id); else failAt.set(d.id, Date.now() + RETRY_MS);
    return buf;
  }).catch(() => { failAt.set(d.id, Date.now() + RETRY_MS); return null; });
}

/** Máy vừa lên lại -> cho thử ngay, không đợi hết 5s nghỉ. */
function revive(id) { failAt.delete(id); }

setInterval(() => {
  const cut = Date.now() - 60000;
  for (const [k, v] of cache) if (!v.p && v.t < cut) cache.delete(k);
  for (const [k, t] of failAt) if (t < cut) failAt.delete(k);
}, 60000).unref();

module.exports = { get, getFresh, revive, FRESH_MS, TIMEOUT_MS };
