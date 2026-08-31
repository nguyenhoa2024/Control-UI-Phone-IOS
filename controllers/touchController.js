/**
 * controllers/touchController.js
 * -----------------------------------------------------------------------------
 * ĐIỀU KHIỂN CHẠM QUA HTTP — đường dự phòng khi kênh WebSocket của máy (cổng ws_port,
 * mặc định 46968) không mở. Đo thực tế trên dàn máy: cổng đó chỉ mở 4/31 máy, trong khi
 * cổng HTTP 46952 mở 31/31 -> vuốt/chạm chết trên phần lớn máy dù màn hình vẫn hiện
 * (màn hình đi bằng ảnh chụp HTTP nên nhìn như vẫn chạy tốt).
 *
 * Giao diện gửi toạ độ CHUẨN HOÁ 0..1 theo chiều DỌC GỐC của máy (giống hệt kênh WS),
 * server quy ra pixel bằng kích thước màn thật (deviceinfo.width/height, có nhớ đệm).
 */
'use strict';

const models = require('../database/models');
const client = require('../services/xtouch/xtouch-client');

const KIND = { 'norm-touch-down': 'down', 'norm-touch-move': 'move', 'norm-touch-up': 'up', 'norm-touch-tap': 'tap' };

/** POST /api/device/touch  { id, events:[{mode,x,y,finger}] } */
async function send(req, res) {
  const b = req.body || {};
  const id = Number(b.id);
  // KHÔNG cắt cụt loạt sự kiện: nếu cắt trúng đoạn có 'nhả ngón' thì phone KẸT NGÓN
  // (màn hình coi như đang bị giữ). Nhận tới 200 sự kiện; phần 'kéo' ở giữa sẽ được rút gọn
  // bên dưới nên loạt nào cũng gửi nhanh, còn 'chạm xuống' và 'nhả ra' thì GIỮ NGUYÊN HẾT.
  const events = Array.isArray(b.events) ? b.events.slice(0, 200) : [];
  if (!id || !events.length) return res.status(400).json({ ok: false, error: 'Thiếu id hoặc events.' });

  let d = null;
  try { d = await models.resolveDevice(id); } catch (_) {}
  if (!d) return res.status(404).json({ ok: false, error: 'Không có thiết bị.' });

  let size;
  try { size = await client.screenSize(d); } catch (e) { return res.status(502).json({ ok: false, error: 'Không đọc được kích thước màn: ' + (e.message || '') }); }
  if (!size.w || !size.h) return res.status(502).json({ ok: false, error: 'Máy không báo kích thước màn.' });

  // Mỗi sự kiện là 1 request HTTP tới máy (~20-40ms). Vuốt dài đẻ ra hàng chục điểm 'move'
  // -> loạt gửi mất cả giây, cảm giác dính tay. Giữ nguyên down/up (bắt buộc) và rút bớt
  // điểm move ở giữa, tối đa 12 điểm — vẫn đủ để máy nhận ra cú vuốt.
  const moves = events.filter((e) => e.mode === 'norm-touch-move');
  let keep = events;
  if (moves.length > 12) {
    const step = moves.length / 12;
    const pick = new Set();
    for (let i = 0; i < 12; i++) pick.add(moves[Math.min(moves.length - 1, Math.floor(i * step))]);
    pick.add(moves[moves.length - 1]);                 // luôn giữ điểm cuối -> nhả tay đúng chỗ
    keep = events.filter((e) => e.mode !== 'norm-touch-move' || pick.has(e));
  }

  let done = 0; let firstErr = null;
  for (const ev of keep) {
    const mode = String(ev.mode || '');
    try {
      if (mode === 'home') { await client.keyPress(d, 'HOME', 4000); done++; continue; }
      const kind = KIND[mode];
      if (!kind) continue;                        // mode lạ (wheel…) -> bỏ qua, không làm hỏng cả loạt
      const finger = Math.max(0, Math.min(29, Math.floor(Number(ev.finger) || 1)));
      const x = Math.max(0, Math.min(size.w - 1, Number(ev.x) * size.w));
      const y = Math.max(0, Math.min(size.h - 1, Number(ev.y) * size.h));
      await client.touchAt(d, kind, finger, x, y, 4000);
      done++;
    } catch (e) { if (!firstErr) firstErr = e; }
  }
  if (!done && firstErr) return res.status(502).json({ ok: false, error: firstErr.message || 'Máy không nhận lệnh chạm.' });
  res.json({ ok: true, sent: done, dropped: events.length - keep.length, size });
}

module.exports = { send };
