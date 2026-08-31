/**
 * services/view-stream.js
 * -----------------------------------------------------------------------------
 * KÊNH PHÁT MÀN HÌNH CHO KHÁCH  —  /view/<slug>/xscreen-fs
 *
 * Trước đây trang khách tự hỏi từng ảnh JPEG (5 ảnh song song, chất lượng CỐ ĐỊNH).
 * Đường lên của server chỉ ~220 KB/s mà mỗi khách ngốn ~200 KB/s -> vừa đủ MỘT khách;
 * khách thứ hai vào là cả hai cùng đứng hình, vì không ai biết co lại.
 *
 * Ở đây đổi sang H.264 đẩy qua WebSocket. Đo thật trên phone 192.168.2.227:
 *     JPEG   16,0 KB/khung -> ~200 KB/s
 *     H.264   0,77 KB/khung ->  ~15 KB/s   (NHỎ HƠN 21 LẦN, PSNR 64 dB)
 * Sức chứa đi từ 1 khách lên khoảng 12 khách xem cùng lúc trên cùng đường truyền.
 *
 * BỘ MÃ HOÁ DÙNG CHUNG: nhiều khách xem cùng một máy -> lấy ảnh 1 lần, mã hoá 1 lần.
 *
 * ĐIỀU TIẾT KHI NGHẼN: H.264 KHÔNG được bỏ khung tuỳ tiện — mỗi khung delta dựa vào
 * khung trước, bỏ một cái là vỡ hình tới tận khung mốc sau. Nên khi hàng đợi socket phình,
 * ta NGỪNG HẲN rồi chờ khung mốc kế tiếp mới phát lại (mốc mỗi 1 giây).
 *
 * Gói tin nhị phân:  [1 byte loại][dữ liệu]
 *     0 = ảnh JPEG tĩnh (cho thấy hình ngay khi vừa vào, khỏi chờ khung mốc)
 *     1 = khung mốc H.264 (kèm SPS/PPS)
 *     2 = khung thường H.264
 */
'use strict';

const { WebSocketServer } = require('ws');
const url = require('url');
const config = require('../config/config');
const sessions = require('./session-store');
const h264 = require('./h264');
const { ctxFromReq } = require('./xvc-proxy');

const BACKLOG_MAX = 96 * 1024;    // hàng đợi socket vượt ngần này -> coi như khách không theo kịp
const TOUCH_MS = 5000;            // nhịp báo "khách này còn đang xem" (giữ đúng bộ đếm cũ)

const wss = new WebSocketServer({ noServer: true });

/** Có phục vụ được không (thiếu ffmpeg thì trang khách tự quay về cách cũ). */
function available() { return h264.available(); }

function handleUpgrade(req, socket, head) {
  socket.on('error', () => {});
  socket.setNoDelay(true);
  // Chống CSWSH: Origin phải khớp domain hoặc cùng host
  const origin = req.headers['origin'];
  if (origin) {
    let ohost = null; try { ohost = new url.URL(origin).host; } catch (_) {}
    if (origin !== config.appUrl && !(ohost && ohost === req.headers.host)) { try { socket.destroy(); } catch (_) {} return; }
  }
  if (!h264.available()) { try { socket.destroy(); } catch (_) {} return; }

  ctxFromReq(req).then((ctx) => {
    if (!ctx) { try { socket.destroy(); } catch (_) {} return; }
    const d = ctx.device;
    const ip = req.headers['cf-connecting-ip'] || (req.socket && req.socket.remoteAddress) || null;
    const ua = (req.headers['user-agent'] || '').slice(0, 250);
    /* KÊNH HÌNH KHÔNG PHẢI MỘT NGƯỜI XEM RIÊNG — nó là CÙNG phiên với kênh điều khiển.
       Mọi máy đang đặt max_viewers=1, nên nếu đếm riêng thì hai kênh của CÙNG MỘT khách
       tranh nhau đúng một suất: kênh nào nối sau bị đá ra. Tuỳ thời điểm mà mất hình
       hoặc mất điều khiển — đúng kiểu "lúc được lúc không" (đã dính).
       Phiên đã được tính rồi thì cho vào thẳng; chỉ chặn khi đây là phiên MỚI và đã đầy chỗ. */
    const daTinh = sessions.hasSid && sessions.hasSid(ctx.sid);
    if (!ctx.admin && !daTinh && d.max_viewers > 0 && sessions.count(d.id) >= d.max_viewers) {
      try { socket.destroy(); } catch (_) {} return;
    }

    const q = (url.parse(req.url, true).query || {}).q;
    wss.handleUpgrade(req, socket, head, (ws) => attach(ws, ctx, d, ip, ua, q));
  }).catch(() => { try { socket.destroy(); } catch (_) {} });
}

// Phien CO DIEU KHIEN dung ho so khung moc day (c-*) de nghen xong hoi phuc nhanh;
// phien chi xem dung ho so thua (v-*) cho tiet kiem bang thong.
const QMAP_VIEW = { muot: 'v-muot', can: 'v-can', net: 'v-net' };
const QMAP_CTL  = { muot: 'c-muot', can: 'c-can', net: 'c-net' };

function attach(ws, ctx, d, ip, ua, qual) {
  const QMAP = ctx.viewOnly ? QMAP_VIEW : QMAP_CTL;
  /* Duong KHACH tach hoan toan khoi duong admin: ho so rieng, tran bang thong rieng.
     Khach doi muc net -> doi sang bo ma hoa khac, khong dung chung voi cua so admin. */
  let profKey = QMAP[qual] || (ctx.viewOnly ? 'v-can' : 'c-can');
  let enc = h264.forDevice(d, profKey);
  if (!enc) { try { ws.close(); } catch (_) {} return; }

  let stalled = false, asked = false;   // đang chờ khung mốc để phát lại sau khi nghẽn
  let sent = 0, dropped = 0;
  let alive = true;

  // Giữ bộ đếm "khách đang xem" y như hồi kéo snapshot, để Live Screen hiện đúng
  const beat = setInterval(() => {
    if (!alive) return;
    try { sessions.touchSnapshotViewer({ sid: ctx.sid, deviceId: d.id, ip, ua }); } catch (_) {}
  }, TOUCH_MS);
  try { sessions.touchSnapshotViewer({ sid: ctx.sid, deviceId: d.id, ip, ua }); } catch (_) {}

  const send = (type, payload) => {
    if (!alive || ws.readyState !== ws.OPEN) return false;
    const head = Buffer.allocUnsafe(1); head.writeUInt8(type, 0);
    try { ws.send(Buffer.concat([head, payload]), { binary: true }); return true; } catch (_) { return false; }
  };

  const client = {
    onPoster: (jpeg) => { send(0, jpeg); },
    onUnit: (unit, key) => {
      if (!alive) return;
      // Khách không theo kịp -> ngừng, chờ khung mốc mới phát tiếp (bỏ giữa chừng là vỡ hình)
      if (ws.bufferedAmount > BACKLOG_MAX) { stalled = true; dropped++; return; }
      if (stalled) {
        /* Nghẽn xong phải chờ khung mốc mới phát lại được (khung thường dựa vào khung trước).
           Khung mốc 5 giây mới có một cái -> khách NHÌN MÀN ĐỨNG YÊN tới 5 giây = "bị treo".
           Xin khung mốc NGAY, đúng một lần cho mỗi lần nghẽn -> treo còn ~0,3 giây.
           (Đường admin đã có cơ chế này từ mục 39; đường khách thì tôi quên làm.) */
        if (!key) {
          if (!asked && enc) { asked = true; try { enc.requestKey(); } catch (_) {} }
          dropped++; return;
        }
        stalled = false; asked = false;
      }
      if (send(key ? 1 : 2, unit)) sent++;
    },
  };

  enc.addClient(client);

  /* KHÁCH ĐỔI MỨC NÉT khi đang xem -> chuyển sang bộ mã hoá khác.
     Gỡ khỏi bộ cũ trước rồi gắn vào bộ mới, để bộ cũ hết người xem thì tự tắt. */
  function switchProfile(q) {
    const next = QMAP[q];
    if (!next || next === profKey || !alive) return;
    const e2 = h264.forDevice(d, next);
    if (!e2) return;                      // chạm trần bộ mã hoá -> giữ nguyên mức cũ
    try { enc.removeClient(client); } catch (_) {}
    profKey = next; enc = e2; stalled = false; asked = false;
    client.ready = false;
    enc.addClient(client);
    try { ws.send(JSON.stringify({ q: q })); } catch (_) {}   // báo lại để nút hiện đúng
  }

  const close = () => {
    if (!alive) return;
    alive = false;
    clearInterval(beat);
    enc.removeClient(client);
    try { sessions.dropSnapshotViewer(ctx.sid); } catch (_) {}
    try { ws.close(); } catch (_) {}
  };
  ws.on('close', close);
  ws.on('error', close);
  ws.on('message', (m) => {          // chạm vẫn đi kênh RC; kênh này chỉ nhận lệnh đổi mức nét
    try {
      const j = JSON.parse(String(m).slice(0, 200));
      if (j && j.q) switchProfile(String(j.q));
    } catch (_) {}
  });
}

module.exports = { handleUpgrade, available };
