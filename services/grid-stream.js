/**
 * services/grid-stream.js
 * -----------------------------------------------------------------------------
 * ĐẨY KHUNG HÌNH LƯỚI QUA WEBSOCKET (thay cho việc trình duyệt hỏi từng lượt).
 *
 * Vì sao: mỗi lượt hỏi ảnh bằng HTTP phải đi trọn vòng trình duyệt → Cloudflare → server,
 * tốn 300–450ms CHỈ cho chặng đi-về, trong khi server lấy ảnh từ phone trong LAN chỉ mất 66ms.
 * Ở đây giữ MỘT kết nối sẵn: server tự lấy ảnh rồi ĐẨY xuống ngay khi có — bỏ hẳn chặng hỏi.
 * Cách này học từ minicap của STF (openstf/minicap): đẩy khung qua socket nhị phân,
 * KHÔNG request từng khung, và CHỈ gửi khi màn hình thay đổi.
 *
 * Gói nhị phân (ghép nhiều máy trong 1 lần đẩy):
 *   [4B id][1B trạng thái][4B độ dài][8B mã][... bytes JPEG]
 *   trạng thái: 0 = không lấy được · 1 = ảnh mới · 2 = không đổi (không kèm bytes)
 *
 * ĐIỀU TIẾT (backpressure): server chỉ đẩy vòng tiếp theo SAU KHI trình duyệt báo đã vẽ xong
 * (sự kiện 'grid:ack'), hoặc quá 3s không thấy báo. Mạng chậm thì tự thưa ra, không dồn ứ.
 */
'use strict';

const crypto = require('crypto');
const models = require('../database/models');
const shots = require('./shot-cache');
const { attachCtl } = require('./ctl-stream');

const MAX_IDS = 60;
const LAN_CONCURRENCY = 12;
const ACK_TIMEOUT = 3000;      // không thấy báo vẽ xong -> vẫn đi tiếp, khỏi treo
const MIN_GAP = 120;           // nghỉ tối thiểu giữa 2 vòng, tránh quay tít khi mọi máy đứng yên
const IDLE_GAP = 700;          // cả vòng không máy nào đổi -> thưa ra cho nhẹ phone

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(new Array(Math.min(limit, items.length)).fill(0).map(async () => {
    for (;;) { const k = i++; if (k >= items.length) return; out[k] = await fn(items[k], k); }
  }));
  return out;
}

/** Gắn luồng ảnh lưới cho 1 kết nối socket admin. */
function attachSocket(socket) {
  let sub = null;            // { ids:[], sq:{}, sent:Map(id -> mã) }
  let running = false;
  let dead = false;
  let acked = true;
  let ackAt = 0;

  socket.on('disconnect', () => { dead = true; sub = null; });

  socket.on('grid:sub', (p) => {
    p = p || {};
    const ids = (Array.isArray(p.ids) ? p.ids : [])
      .map((n) => parseInt(n, 10)).filter((n) => Number.isFinite(n) && n > 0).slice(0, MAX_IDS);
    if (!ids.length) { sub = null; return; }
    // Giữ mã cũ CHỈ của máy còn trong danh sách -> đổi danh sách không phải gửi lại từ đầu,
    // mà máy đã bỏ thì không nằm lại trong Map mãi (phiên admin dài xem lần lượt nhiều máy).
    const old = sub && sub.sent;
    const keep = new Map();
    if (old) for (const id of ids) if (old.has(id)) keep.set(id, old.get(id));
    sub = {
      ids,
      sq: { ext: 'jpg', compress: String(p.compress || '0.45'), zoom: String(p.zoom || '0.3') },
      sent: keep,
    };
    acked = true;
    if (!running) loop();
  });

  socket.on('grid:unsub', () => { sub = null; });
  socket.on('grid:ack', () => { acked = true; });

  async function loop() {
    running = true;
    try {
      while (!dead && sub) {
        // chờ trình duyệt vẽ xong vòng trước (hoặc quá hạn) -> mạng chậm thì tự thưa ra
        if (!acked && Date.now() - ackAt < ACK_TIMEOUT) { await sleep(60); continue; }

        const cur = sub;
        const parts = await mapLimit(cur.ids, LAN_CONCURRENCY, async (id) => {
          let d = null;
          try { d = await models.resolveDevice(id); } catch (_) {}
          if (!d || !d.enabled || d.screen_type !== 'xxxviewcontrol') return { id, st: 0 };
          const buf = await shots.get(d, cur.sq);
          if (!buf) return { id, st: 0 };
          const hash = crypto.createHash('md5').update(buf).digest('hex').slice(0, 8);
          if (cur.sent.get(id) === hash) return { id, st: 2, hash };     // màn hình không đổi
          return { id, st: 1, hash, buf };
        });
        if (dead) break;
        if (sub !== cur) continue;   // danh sách máy vừa đổi -> LÀM LẠI vòng mới, KHÔNG được thoát

        const chunks = [];
        let fresh = 0;
        for (const it of parts) {
          if (!it) continue;
          const len = it.st === 1 ? it.buf.length : 0;
          const head = Buffer.allocUnsafe(17);
          head.writeUInt32BE(it.id >>> 0, 0);
          head.writeUInt8(it.st, 4);
          head.writeUInt32BE(len, 5);
          head.write((it.hash || '').padEnd(8, '0').slice(0, 8), 9, 8, 'ascii');
          chunks.push(head);
          if (it.st === 1) { chunks.push(it.buf); cur.sent.set(it.id, it.hash); fresh++; }
        }
        // Cả vòng không máy nào đổi -> KHÔNG đẩy gì cả, chỉ nghỉ lâu hơn chút.
        if (fresh) {
          acked = false; ackAt = Date.now();
          socket.emit('grid:frames', Buffer.concat(chunks));
        }
        await sleep(fresh ? MIN_GAP : IDLE_GAP);
      }
    } catch (_) { /* lỗi giữa chừng -> để đoạn dưới bật lại */ }
    running = false;
    if (!dead && sub) setTimeout(() => { if (!dead && sub && !running) loop(); }, 300); // tự hồi phục
  }
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

/* Luồng xem 1 máy đã tách sang services/ctl-stream.js
   (điều khiển tắc nghẽ̃n theo BDP — cần đo và chỉnh riêng, để chung file khó theo dõi). */

/** Gắn vào io: mỗi admin kết nối được cấp 1 luồng riêng. */
function attach(io) {
  io.on('connection', (socket) => { try { attachSocket(socket); attachCtl(socket); } catch (_) {} });
}

module.exports = { attach };
