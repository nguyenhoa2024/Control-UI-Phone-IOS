/**
 * controllers/gridShotController.js
 * -----------------------------------------------------------------------------
 * ẢNH LƯỚI GỘP — 1 request lấy ảnh của NHIỀU máy cùng lúc.
 *
 * Vì sao cần: lưới Control All có ~31 thẻ, mỗi thẻ tự gọi /api/device/snapshot/:id.
 * Ở mạng LAN thì không sao, nhưng qua đường hầm (Cloudflare) mỗi lượt đi–về tốn ~0.5–1.3s,
 * và 31 request chạy song song bịt hết làn -> HTML/JS/CSS xếp hàng phía sau, bấm F5 tải
 * trang mãi không xong (đo được: admin.js 2150ms qua tunnel, trong khi nội bộ chỉ 17ms).
 *
 * Ở đây gộp lại: trình duyệt gửi 1 request cho cả lưới, server đi lấy ảnh SONG SONG trong
 * mạng LAN (nhanh) rồi trả về một lượt. Qua tunnel chỉ còn 1 lượt đi–về cho mỗi vòng làm mới.
 *
 * KHÔNG dùng base64/JSON vì phình 33%. Trả BINARY thô, ghép liền:
 *   [4 byte id][4 byte độ dài][... bytes JPEG] lặp lại cho từng máy
 * Máy nào chậm/lỗi thì bỏ qua (độ dài 0) — trình duyệt giữ nguyên ảnh cũ của ô đó,
 * không để một máy chậm làm nghẽn cả lưới.
 */
'use strict';

const models = require('../database/models');
const shots = require('../services/shot-cache');

const MAX_IDS = 60;          // trần an toàn cho 1 lượt
const LAN_CONCURRENCY = 12;  // trong LAN nên lấy song song thoải mái

/** Chạy song song có giới hạn (không kéo cả 60 máy cùng lúc làm nghẽn card mạng). */
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  const workers = new Array(Math.min(limit, items.length)).fill(0).map(async () => {
    for (;;) {
      const k = i++;
      if (k >= items.length) return;
      out[k] = await fn(items[k], k);
    }
  });
  await Promise.all(workers);
  return out;
}

/**
 * GET /api/device/grid-shot?ids=1,2,3&compress=0.45&zoom=0.3
 * Trả binary ghép như mô tả ở đầu file. Header X-Grid-Ok cho biết lấy được mấy máy.
 */
async function gridShot(req, res) {
  const q = req.query || {};
  // Dạng v2: mỗi phần tử là "id.mã8kýtự" — mã của ẢNH TRÌNH DUYỆT ĐANG GIỮ.
  // Ảnh mới trùng mã cũ -> KHÔNG gửi lại bytes (học từ minicap của STF: chỉ đẩy khung khi
  // màn hình đổi). Đo thật: 4/5 máy đứng yên cho ảnh GIỐNG HỆT TỪNG BYTE 5/5 lần.
  const v2 = String(q.v || '') === '2';
  const want = [];                       // [{id, prev}]
  String(q.ids || '').split(',').forEach((tok) => {
    const dot = tok.indexOf('.');
    const idPart = dot >= 0 ? tok.slice(0, dot) : tok;
    const n = parseInt(idPart, 10);
    if (Number.isFinite(n) && n > 0 && want.length < MAX_IDS) want.push({ id: n, prev: dot >= 0 ? tok.slice(dot + 1, dot + 9) : '' });
  });
  const ids = want.map((w) => w.id);
  if (!ids.length) return res.status(400).json({ ok: false, error: 'Thiếu ids.' });

  const sq = {
    ext: 'jpg',
    compress: q.compress || '0.45',
    zoom: q.zoom || '0.3',
  };

  const crypto = require('crypto');
  const parts = await mapLimit(want, LAN_CONCURRENCY, async (w) => {
    let d = null;
    try { d = await models.resolveDevice(w.id); } catch (_) {}
    if (!d || !d.enabled || d.screen_type !== 'xxxviewcontrol') return { id: w.id, buf: null, hash: '' };
    const buf = await shots.get(d, sq);
    if (!buf) return { id: w.id, buf: null, hash: '' };
    const hash = crypto.createHash('md5').update(buf).digest('hex').slice(0, 8);
    return { id: w.id, buf, hash, same: v2 && w.prev && w.prev === hash };
  });

  const chunks = [];
  let ok = 0, unchanged = 0;
  for (const p of parts) {
    if (!p) continue;
    if (!v2) {                                   // dạng cũ: [id][len][JPEG] — cho tab chưa tải lại
      const head = Buffer.allocUnsafe(8);
      head.writeUInt32BE(p.id >>> 0, 0);
      head.writeUInt32BE(p.buf ? p.buf.length : 0, 4);
      chunks.push(head);
      if (p.buf) { chunks.push(p.buf); ok++; }
      continue;
    }
    // dạng v2: [4B id][1B trạng thái][4B độ dài][8B mã][JPEG]
    //   trạng thái 0 = không lấy được · 1 = ảnh mới · 2 = KHÔNG ĐỔI (không kèm bytes)
    const st = p.same ? 2 : (p.buf ? 1 : 0);
    const len = st === 1 ? p.buf.length : 0;
    const head = Buffer.allocUnsafe(17);
    head.writeUInt32BE(p.id >>> 0, 0);
    head.writeUInt8(st, 4);
    head.writeUInt32BE(len, 5);
    head.write((p.hash || '').padEnd(8, '0').slice(0, 8), 9, 8, 'ascii');
    chunks.push(head);
    if (st === 1) { chunks.push(p.buf); ok++; }
    if (st === 2) unchanged++;
  }
  const body = Buffer.concat(chunks);
  res.status(200);
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Grid-Ok', String(ok));
  res.setHeader('X-Grid-Same', String(unchanged));
  res.setHeader('X-Grid-Total', String(ids.length));
  res.end(body);
}

module.exports = { gridShot };
