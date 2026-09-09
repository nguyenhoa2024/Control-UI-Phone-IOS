/**
 * services/monitor.js
 * -----------------------------------------------------------------------------
 * Kiểm tra định kỳ trạng thái Online/Offline của từng thiết bị bằng cách thử
 * mở kết nối TCP tới CatVNC (host:port). Cập nhật DB + phát realtime + ghi log
 * khi trạng thái thay đổi. Đồng thời xử lý hết hạn Link & Khách hàng.
 */
'use strict';

const net = require('net');
const bcrypt = require('bcryptjs');
const config = require('../config/config');
const db = require('../database/db');
const logger = require('./logger');
const sessions = require('./session-store');
const crypto = require('./crypto');

let io = null;
let timer = null;

function attachIO(server) { io = server; }

/**
 * Thử kết nối TCP để đo ping. Resolve {online, ping}.
 */
function probe(host, port) {
  return new Promise((resolve) => {
    const start = Date.now();
    const sock = new net.Socket();
    let done = false;
    const finish = (online) => {
      if (done) return;
      done = true;
      try { sock.destroy(); } catch (_) {}
      resolve({ online, ping: online ? Date.now() - start : null });
    };
    sock.setTimeout(config.monitor.pingTimeout);
    sock.once('connect', () => finish(true));
    sock.once('timeout', () => finish(false));
    sock.once('error', () => finish(false));
    try { sock.connect(Number(port), String(host)); } catch (_) { finish(false); }
  });
}

/** Chạy fn cho từng phần tử nhưng TỐI ĐA `limit` cái đồng thời (chống burst khi nhiều thiết bị). */
async function mapLimit(items, limit, fn) {
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) { const idx = i++; try { await fn(items[idx]); } catch (_) {} }
  });
  await Promise.all(workers);
}

/** Một vòng quét toàn bộ thiết bị. */
async function tick() {
  let devices = [];
  try {
    devices = await db.all('SELECT id, name, host, port, screen_type, http_port, status, enabled FROM devices');
  } catch (e) {
    return; // DB chưa sẵn sàng
  }

  // Probe TỐI ĐA 25 máy đồng thời (nhiều máy cũng không mở 100+ socket 1 lúc). ~5s vẫn quét hết.
  /* SỐ LUỒNG DÒ PHẢI THEO SỐ MÁY.
     Máy sống trả lời trong 66ms, nhưng máy CHẾT phải chờ hết 2 giây mới biết (đo thật).
     Cố định 25 luồng thì 100 máy mà nhiều máy offline đã mất 8 giây/vòng — vượt nhịp 5 giây,
     vòng sau chồng lên vòng trước. 1000 máy thì 80 giây.
     Chia đủ luồng để cả vòng luôn xong trong ~1 nhịp, kể cả khi TẤT CẢ máy đều chết.
     Dò mạng là việc chờ chứ không tốn CPU, nên mở nhiều luồng không hại gì. */
  const to = config.monitor.pingTimeout || 2000;
  const iv = Math.max(1000, config.monitor.interval);
  const maxBatches = Math.max(1, Math.floor(iv / to));      // moi dot mat toi da 'to' ms
  const lanes = Math.min(400, Math.max(25, Math.ceil(devices.length / maxBatches)));
  await mapLimit(devices, lanes, async (d) => {
    try {
      // Probe ĐÚNG cổng dịch vụ: View Control dùng http_port (46952), VNC dùng port (5900)
      const probePort = d.screen_type === 'xxxviewcontrol' ? (d.http_port || d.port) : d.port;
      // Thiết bị bị vô hiệu hóa => coi như offline, không probe
      const res = d.enabled ? await probe(d.host, probePort) : { online: false, ping: null };
      const newStatus = res.online ? 'online' : 'offline';

      if (newStatus !== d.status) {
        // Máy vừa lên lại -> xoá thời gian nghỉ ở shot-cache để lưới/Live Screen lấy ảnh NGAY, khỏi đợi hết 5s phạt
        if (newStatus === 'online') { try { require('./shot-cache').revive(d.id); } catch (_) {} }
        // CHỈ ghi DB khi ĐỔI trạng thái (không ghi last_ping mỗi tick -> tránh ghi WAL đồng bộ liên tục).
        await db.run('UPDATE devices SET status=?, last_ping=? WHERE id=?', [newStatus, res.ping, d.id]);
        if (io) io.to('admins').emit('device_status', { id: d.id, status: newStatus, ping: res.ping });
      } else if (res.ping != null && io) {
        // Ping không đổi trạng thái: chỉ cập nhật realtime cho dashboard (KHÔNG ghi DB).
        io.to('admins').emit('device_ping', { id: d.id, ping: res.ping });
      }
    } catch (_) { /* 1 thiết bị lỗi không được làm hỏng cả vòng (còn handleExpirations bên dưới) */ }
  });

  await handleExpirations();

  // Phát tổng quan viewer CHỈ khi có thay đổi (tránh làm bảng admin "tự load" mỗi tick).
  if (io) {
    const snap = sessions.snapshot();
    const key = JSON.stringify(snap);
    if (key !== lastViewersKey) { lastViewersKey = key; io.to('admins').emit('viewers', snap); }
  }
}
let lastViewersKey = '';

/** customerId -> expires_at đã xử lý (chống lặp lại mỗi tick). */
const handledExpiry = new Map();

/** Hết hạn Link & Khách hàng => kick viewer liên quan. */
async function handleExpirations() {
  const now = Date.now();

  // Link hết hạn
  const expiredLinks = await db.all(
    'SELECT id, device_id, rotate_on_expire FROM links WHERE revoked=0 AND expires_at IS NOT NULL AND expires_at < ?',
    [now]
  );
  for (const l of expiredLinks) {
    await db.run('UPDATE links SET revoked=1 WHERE id=?', [l.id]);
    await logger.info('link_expired', { deviceId: l.device_id, message: `link#${l.id}` });

    // Nếu link cấu hình "đổi mật khẩu khi hết hạn" -> random mật khẩu mới, khoá khách cũ
    if (l.rotate_on_expire) {
      const dev = await db.get('SELECT id, name FROM devices WHERE id=?', [l.device_id]);
      if (dev) {
        const newPw = crypto.randomPassword(10);
        const hash = await bcrypt.hash(newPw, 10); // async: không chặn event loop (~80ms)
        await db.run('UPDATE devices SET web_password_hash=?, web_password_enc=?, updated_at=? WHERE id=?',
          [hash, crypto.encrypt(newPw), now, dev.id]);
        await sessions.kickDevice(dev.id, 'link_expire_rotate');       // đóng WebSocket + kick
        await db.run('UPDATE sessions SET revoked=1 WHERE device_id=?', [dev.id]);
        try { require('./xvc-proxy').bustDevice(dev.id); } catch (_) {} // xoá cache -> khách cũ mất quyền NGAY
        await logger.warn('password_rotated', { deviceId: dev.id, message: `Đổi mật khẩu do link hết hạn (${dev.name})` });
        // KHÔNG bắn thông báo nổi (device_password_rotated) nữa — chỉ ghi Nhật ký. Mật khẩu mới xem ở bảng Thiết bị.
        if (io) io.to('admins').emit('device_changed', { id: dev.id }); // bảng admin tự cập nhật (hiện pass mới)
      }
    }
  }

  /* Khách hàng hết hạn => kick toàn bộ thiết bị của khách — CHỈ MỘT LẦN.
     Trước đây vòng này chạy lại mỗi tick (5 giây) cho MỌI khách đã hết hạn, mãi mãi:
       · mỗi máy một dòng Nhật ký mỗi 5 giây -> 1 khách 30 máy = ~518.000 dòng/ngày,
         thổi bay toàn bộ log hữu ích (janitor chỉ giữ 20.000 dòng mới nhất);
       · kickDevice() XOÁ MỌI phiên của máy, kể cả phiên ADMIN -> admin đang xem/điều khiển
         máy của khách hết hạn thì cứ 5 giây lại bị rớt một lần.
     Khách không thể tạo phiên mới sau khi hết hạn (clientController.auth đã chặn ở bước 2),
     nên xử lý một lần là đủ.
     Dấu ĐÃ XỬ LÝ gồm CẢ expires_at LẪN danh sách máy, nên vẫn kick lại đúng lúc cần:
       · gia hạn rồi hết hạn lại  -> expires_at đổi;
       · gán thêm máy cho khách đã hết hạn -> danh sách máy đổi (nếu chỉ nhớ theo khách thì
         máy vừa gán sẽ KHÔNG bao giờ bị kick — đúng thứ tôi suýt bỏ sót).
     Câu SELECT máy chạy mỗi tick nhưng chỉ ĐỌC (có idx_devices_customer), không ghi WAL. */
  const expiredCustomers = await db.all(
    'SELECT id, name, expires_at FROM customers WHERE expires_at IS NOT NULL AND expires_at < ?',
    [now]
  );
  const stillExpired = new Set();
  for (const c of expiredCustomers) {
    stillExpired.add(c.id);
    const devs = await db.all('SELECT id FROM devices WHERE customer_id=? ORDER BY id', [c.id]);
    const dau = c.expires_at + '|' + devs.map((d) => d.id).join(',');
    if (handledExpiry.get(c.id) === dau) continue;            // đã xử lý đúng trạng thái này
    handledExpiry.set(c.id, dau);
    for (const d of devs) {
      await sessions.kickDevice(d.id, 'customer_expired');
    }
    if (devs.length) {
      await logger.warn('customer_expired', { message: `Khách ${c.name} (#${c.id}) hết hạn` });
    }
  }
  // Khách đã gia hạn/bị xoá -> bỏ khỏi bộ nhớ (không phình theo thời gian chạy)
  for (const id of handledExpiry.keys()) if (!stillExpired.has(id)) handledExpiry.delete(id);

  // Phiên hết hạn (dọn dẹp + kick nếu còn mở)
  const expiredSessions = await db.all(
    'SELECT sid FROM sessions WHERE revoked=0 AND expires_at < ?', [now]
  );
  for (const s of expiredSessions) {
    await sessions.kickSession(s.sid, 'session_expired');
  }
}

let ticking = false;
async function safeTick() {
  if (ticking) return;            // chống tick chồng lấn khi 1 vòng chạy chậm (nhiều máy/DB chậm)
  ticking = true;
  try { await tick(); } catch (_) {} finally { ticking = false; }
}
function start() {
  if (timer) return;
  safeTick();
  timer = setInterval(safeTick, config.monitor.interval);
}

function stop() {
  if (timer) { clearInterval(timer); timer = null; }
}

module.exports = { start, stop, attachIO, probe, tick };
