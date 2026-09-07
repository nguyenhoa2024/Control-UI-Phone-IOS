/**
 * services/view-stream.js
 * -----------------------------------------------------------------------------
 * KÊNH PHÁT MÀN HÌNH CHO KHÁCH  —  /view/<slug>/xscreen-fs
 *
 * Trước đây trang khách tự hỏi từng ảnh JPEG (5 ảnh song song, chất lượng CỐ ĐỊNH).
 * Đường lên của server chỉ ~220 KB/s mà mỗi khách ngốn ~200 KB/s -> vừa đủ MỘT khách;
 * khách thứ hai vào là cả hai cùng đứng hình, vì không ai biết co lại.
 *
 * Ở đây đổi sang H.264 đẩy qua WebSocket. Đo thật trên phone 192.168.1.227:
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
const crypto = require('crypto');
const xvc2 = require('./xvc-proxy');
const { ctxFromReq } = require('./xvc-proxy');

const BACKLOG_MAX = 96 * 1024;    // hàng đợi socket vượt ngần này -> coi như khách không theo kịp
const TOUCH_MS = 5000;            // nhịp báo "khách này còn đang xem" (giữ đúng bộ đếm cũ)

const wss = new WebSocketServer({ noServer: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

    const truyVan = url.parse(req.url, true).query || {};
    const q = truyVan.q;
    /* Trình duyệt tự báo có giải mã được H.264 không (?h264=1/0).
       Không báo gì -> coi như CÓ, để bản trang cũ đang chạy dở vẫn hoạt động như trước. */
    const coH264 = truyVan.h264 !== '0';
    /* CẢ HAI đều đi H.264.
       Trước đây tôi cho phiên ĐIỀU KHIỂN dùng ảnh rời vì đo thấy H.264 kém hơn. Kết luận đó SAI:
       lúc so, đường H.264 của khách còn ba lỗi mà tôi sửa sau đó (thiếu requestKey nên treo 5 giây,
       bộ đệm sắp thứ tự chờ vô hạn, khung mốc quá thưa). Tôi đã so bản hỏng với bản lành.

       Đo lại xen kẽ trên CÙNG máy, cùng lúc, qua tên miền — H.264 thắng ở MỌI chỉ số:
         nhịp hình      20,3 so với  8,9 h/giây
         băng thông       55 so với 576 KB/giây   (rẻ hơn 10 lần)
         độ trễ 90%      127 so với 301 ms
         khung cách >100ms (giật thấy được): 14% so với 39%
       Đó cũng đúng cảm nhận của người dùng: Control All mượt hơn link khách. */
    wss.handleUpgrade(req, socket, head, (ws) => {
      // Giải mã được H.264 -> gửi video (nhẹ hơn 10 lần).
      // Không giải mã được -> gửi ảnh rời ĐẨY XUỐNG: nặng hơn nhưng vẫn nhanh hơn hẳn
      // so với để trình duyệt tự hỏi từng tấm (546ms so với ~30ms mỗi khung).
      if (coH264 && h264.available()) attach(ws, ctx, d, ip, ua, q);
      else attachJpeg(ws, ctx, d, ip, ua, q);
    });
  }).catch(() => { try { socket.destroy(); } catch (_) {} });
}

// Phien CO DIEU KHIEN dung ho so khung moc day (c-*) de nghen xong hoi phuc nhanh;
// phien chi xem dung ho so thua (v-*) cho tiet kiem bang thong.
const QMAP_VIEW = { muot: 'v-muot', can: 'v-can', net: 'v-net' };
const QMAP_CTL  = { thap: 'c-thap', muot: 'c-muot', can: 'c-can', net: 'c-net' };   // thap: mức nền chỉ để tự hạ

/* ===== ĐƯỜNG ĐIỀU KHIỂN CHO KHÁCH — ẢNH RỜI ĐẨY QUA WEBSOCKET =====
   Vì sao KHÔNG dùng H.264 ở đây: mã hoá video cộng thêm 100–150ms (lấy theo nhịp -> xếp thứ tự
   -> mã hoá -> chờ khung mốc). Với người đang bấm thì đó là hỏng.
   Vì sao KHÔNG để trình duyệt tự hỏi từng ảnh như trước: mỗi tấm phải đi TRỌN một vòng
   hỏi–đáp qua đường hầm. Đo thật qua tên miền: 546–632ms độ trễ, chỉ 7–10 hình/giây.
   Ở đây server tự ĐẨY ảnh xuống ngay khi có -> bỏ hẳn chặng hỏi, ảnh chỉ đi MỘT CHIỀU.
   Kèm: bỏ khung không đổi (màn tĩnh = 0 byte) và tự chỉnh độ nét theo tốc độ thật đo được. */
/* Ba mức khách bấm phải ĐÚNG BẰNG bản cũ, vì người dùng đã quen mắt với chúng:
     Mượt 0.32/0.50 · Cân bằng 0.50/0.70 · Nét 0.80/1.00
   Xen giữa là các bậc lùi, chỉ dùng khi mạng thật sự không tải nổi. */
const JQ = [
  { c: '0.25', z: '0.38' },   // 0 — bậc lùi dưới Mượt
  { c: '0.32', z: '0.50' },   // 1 = MƯỢT      (đúng bản cũ)
  { c: '0.40', z: '0.60' },   // 2 — bậc lùi dưới Cân bằng
  { c: '0.50', z: '0.70' },   // 3 = CÂN BẰNG  (đúng bản cũ)
  { c: '0.64', z: '0.85' },   // 4 — bậc lùi dưới Nét
  { c: '0.80', z: '1.00' },   // 5 = NÉT       (đúng bản cũ)
];
/* NÉT KHI ĐỨNG, NHẸ KHI ĐANG ĐỘNG.
   Lúc màn hình chuyển động, mắt không phân biệt được chi tiết — mà đó lại ĐÚNG LÚC
   băng thông vọt lên (đo được mức Nét ngốn 3012 KB/giây khi đang vuốt).
   Nên: đang động thì hạ mức nén, vừa dừng là trả lại độ nét đầy đủ ngay tấm kế tiếp.
   Người dùng nhìn vào ảnh TĨNH là chính, nên không thấy mất mát.

   Đo trên phone thật (ảnh gốc 750x1334) cho thấy điều quan trọng:
   GIẢM ĐỘ PHÂN GIẢI phá chất lượng nhanh hơn GIẢM MỨC NÉN rất nhiều —
   cùng ~150 KB thì 0.65/1.00 được PSNR 43,3 còn 0.80/0.85 chỉ 33,4 (kém 10 dB).
   Vì vậy khi cần tiết kiệm thì hạ MỨC NÉN và GIỮ NGUYÊN độ phân giải. */
const J_MOTION_DROP = 0.42;   // đang động -> nhân mức nén với hệ số này
const J_MOTION_MIN = '0.30';  // nhưng không xuống dưới mức này
const J_MOTION_ON = 3;        // đổi liên tiếp bấy nhiêu tấm thì coi là đang động
/* KHÔNG đặt trần nhịp hình bằng cách vứt tấm đã lấy xong.
   Đã thử: chặn ở 30 hình/giây bằng cách bỏ tấm gửi quá dày -> tụt xuống 9–11 hình/giây,
   vì vứt một tấm là phí công lấy nó, mà tấm kế tiếp phải đợi thêm ~80ms nữa mới có.
   Băng thông đã được cửa sổ-theo-byte ghìm rồi: mạng đông thì độ trễ tăng, cửa sổ tự thu,
   nhịp tự giảm. Để cơ chế đó lo, đừng chặn cứng. */
const JMAP = { muot: 1, can: 3, net: 5 };
const J_DROP_MAX = 2;         // chỉ được lùi tối đa 2 bậc so với mức khách chọn
/* Ngưỡng hàng đợi phải LỚN HƠN vài tấm ảnh, nếu không thì một tấm 60KB đã gần chạm ngưỡng
   64KB -> phanh liên tục, kẹt ở 12–13 hình/giây (đã đo). Để 3–4 tấm bay cùng lúc là đủ
   lấp đường truyền mà vẫn không dồn ứ quá lâu. */
/* KHÔNG dùng bufferedAmount làm tín hiệu nghẽn được nữa: đó là hàng đợi PHÍA SERVER,
   nó rót vào Cloudflare rất nhanh rồi báo "rỗng" trong khi máy khách phía sau vẫn đang ngộp.
   Qua đường hầm thì tín hiệu đó VÔ NGHĨA — server cứ đẩy, khung dồn giữa đường,
   khách xem hình cũ (đo được: đẩy 2533 KB/giây xuống điện thoại 5G).
   Thay bằng PHẢN HỒI THẬT: khách vẽ xong tấm nào thì báo lại tấm đó; server chỉ cho
   một số tấm nhất định "đang bay". Khách chậm thì tự động gửi thưa ra, không bao giờ dồn. */
const J_BACKLOG = 220 * 1024;      // vẫn giữ làm chốt chặn phụ
/* CỬA SỔ GỬI ĐẾM THEO BYTE, KHÔNG PHẢI SỐ TẤM.
   Tấm ảnh chênh nhau rất xa: lúc màn đứng 191 KB, lúc đang động chỉ 76 KB.
   Đếm theo số tấm thì 8 tấm nét = 1,5 MB đang bay — quá nhiều, độ trễ vọt lên,
   cửa sổ tự co về mức nhỏ nhất rồi kẹt ở 8,4 hình/giây (đã đo), dù phone thừa sức
   đẻ 28–40 hình/giây. Đếm theo byte thì cửa sổ tự hợp lý cho MỌI cỡ tấm. */
const J_BYTES_MIN = 96 * 1024, J_BYTES_MAX = 900 * 1024, J_STALL = 2500;
const J_FPS_LOW = 12, J_FPS_HIGH = 20;
const J_ADAPT = 1500;

function attachJpeg(ws, ctx, d, ip, ua, qual) {
  /* Mức khách chọn chỉ là ĐIỂM KHỞI ĐẦU — vẫn cho tự chỉnh theo mạng thật.
     Không làm vậy thì mạng yếu sẽ kẹt ở mức nặng rồi giật, mà không tự hạ được. */
  /* Mức khách chọn là TRẦN, không phải gợi ý. Bản trước tôi cho hệ thống tự hạ khi thấy
     ngốn quá 700 KB/s — nên khách bấm "Nét" xong bị tụt thẳng về mức 1, nhìn không ra Nét.
     Nay: chỉ hạ khi THẬT SỰ GIẬT (nhịp hình thấp), hạ tối đa 2 bậc, và hồi lại ngay khi
     mạng khá lên. Khách chọn gì thì mặc định thấy đúng cái đó. */
  let pick = JMAP[qual] != null ? JMAP[qual] : JMAP.can;
  let lvl = pick;
  let alive = true, lastHash = '', lanes = 0;
  let sentN = 0, sentBy = 0, adaptAt = Date.now();
  let inflight = 0, inBytes = 0, ackAt = Date.now(), rtt = 120;
  let winBytes = 300 * 1024;                       // lượng byte cho phép "đang bay"
  const sentTs = new Map();          // số thứ tự -> thời điểm gửi
  let seq = 0;

  const beat = setInterval(() => {
    if (alive) { try { sessions.touchSnapshotViewer({ sid: ctx.sid, deviceId: d.id, ip, ua }); } catch (_) {} }
  }, TOUCH_MS);
  try { sessions.touchSnapshotViewer({ sid: ctx.sid, deviceId: d.id, ip, ua }); } catch (_) {}

  let moiNhat = 0;                      // thời điểm chụp của tấm MỚI NHẤT đã gửi
  let changeStreak = 0;                 // số tấm ĐỔI liên tiếp -> nhận biết đang động
  const sq = () => {
    const q = JQ[lvl];
    if (changeStreak < J_MOTION_ON) return { ext: 'jpg', compress: q.c, zoom: q.z };
    // đang động: hạ mức nén, GIỮ NGUYÊN độ phân giải
    const c = Math.max(Number(J_MOTION_MIN), Number(q.c) * J_MOTION_DROP).toFixed(2);
    return { ext: 'jpg', compress: c, zoom: q.z };
  };

  function grab(ms) {
    return new Promise((resolve) => {
      let done = false;
      const t = setTimeout(() => { if (!done) { done = true; resolve(null); } }, ms);
      xvc2.adminSnapshot(d, sq()).then((o) => {
        if (done) return; done = true; clearTimeout(t);
        resolve(o && o.buf && o.buf.length && (o.status || 200) < 400 ? o.buf : null);
      }, () => { if (!done) { done = true; clearTimeout(t); resolve(null); } });
    });
  }

  function adapt() {
    const now = Date.now(), dt = (now - adaptAt) / 1000;
    if (dt < J_ADAPT / 1000) return;
    const fps = sentN / dt;
    if (sentN >= 4) {
      /* CĂN CỨ LÀ ĐỘ TRỄ PHẢN HỒI CỦA MÁY KHÁCH, không phải nhịp hình.
         Nhịp hình bị chính PHONE giới hạn: ở mức Nét nó chỉ đẻ được 7,1 hình/giây (đo thật),
         nên lấy nhịp làm chuẩn thì mức Nét LÚC NÀO CŨNG bị coi là "giật" rồi bị hạ oan —
         đúng chuyện người dùng phàn nàn.
         Độ trễ gửi->báo-vẽ-xong mới nói đúng máy khách có theo kịp hay không. */
      const san = Math.max(0, pick - J_DROP_MAX);        // sàn: không lùi quá 2 bậc
      const truoc = lvl;
      if (rtt > 900 && lvl > san) lvl--;                 // khách đuối thật -> lùi một bậc
      else if (rtt < 350 && lvl < pick) lvl++;           // khách thoải mái -> trả về mức đã chọn
      if (lvl !== truoc) { lastHash = ''; try { ws.send(JSON.stringify({ lvl, pick })); } catch (_) {} }
    }
    sentN = 0; sentBy = 0; adaptAt = now;
  }

  (async function loop() {
    while (alive && ws.readyState === ws.OPEN) {
      adapt();
      // Khách im lặng quá lâu (treo/mất mạng) -> dọn sổ, khỏi kẹt vĩnh viễn
      if (inflight > 0 && Date.now() - ackAt > J_STALL) { inflight = 0; inBytes = 0; sentTs.clear(); }
      /* SÁU LÀN, không phải bốn. Đo trên phone thật:
           4 làn: 24,7 hình/giây · độ trễ 90% = 475ms
           6 làn: 51,0 hình/giây · độ trễ 90% = 240ms
         Nhiều làn hơn thì một tấm chậm KHÔNG còn chặn các tấm khác — vừa nhanh gấp đôi
         vừa giảm nửa độ trễ đuôi, tức bớt hẳn những cú khựng thấy được. */
      /* BA LÀN cho đường ảnh rời, không phải sáu.
         Ảnh rời nặng gấp 20 lần khung H.264 (63 KB so với 3 KB), nên mở nhiều làn chỉ làm
         ảnh về lộn xộn rồi bị bỏ vì "đến muộn" — phí công lấy. Đo thật: 6 làn chỉ cho
         5,9 hình/giây vì quá nửa số tấm lấy về bị vứt. Ba làn giữ được nhiều tấm hơn. */
      if (inBytes >= winBytes || ws.bufferedAmount > J_BACKLOG || lanes >= 3) { await sleep(8); continue; }
      lanes++;
      const batDau = Date.now();          // thời điểm BẮT ĐẦU lấy tấm này
      grab(1500).then((b) => {
        lanes--;
        if (!alive || !b) return;
        /* BỎ TẤM ĐẾN MUỘN. Lấy 6 làn song song thì tấm có thể về không theo thứ tự:
           một tấm chụp SỚM hơn lại về SAU tấm đã gửi. Gửi nó đi là màn hình GIẬT LÙI
           về quá khứ rồi nhảy tới — nhìn rất khó chịu, mà lại tốn băng thông vô ích. */
        /* Chỉ bỏ tấm CŨ HẲN. Bản trước bỏ mọi tấm chụp trước tấm đã gửi, dù chỉ sớm vài chục
           mili-giây — vứt quá nửa số tấm lấy về. Chênh dưới một nhịp lấy ảnh thì mắt không
           thấy khác, giữ lại còn hơn để màn hình trống. */
        if (batDau < moiNhat - 120) return;
        if (batDau > moiNhat) moiNhat = batDau;
        const h = crypto.createHash('md5').update(b).digest('hex').slice(0, 8);
        if (h === lastHash) { changeStreak = 0; return; }   // màn đứng -> 0 byte, và trả lại độ nét
        lastHash = h;
        if (changeStreak < 99) changeStreak++;
        if (inBytes >= winBytes) return;           // vừa đầy chỗ -> bỏ tấm này, tấm sau tươi hơn
        const sq2 = (++seq) & 0xffff;
        const head = Buffer.allocUnsafe(3);
        head.writeUInt8(3, 0);                     // loại 3 = ảnh JPEG
        head.writeUInt16BE(sq2, 1);                // số thứ tự để khách báo lại
        try {
          ws.send(Buffer.concat([head, b]), { binary: true });
          inflight++; inBytes += b.length;
          sentTs.set(sq2, { at: Date.now(), n: b.length });
          sentN++; sentBy += b.length;
          /* Dọn sổ cũ thì PHẢI TRẢ LẠI byte, nếu không inBytes chỉ tăng mà không giảm
             -> cửa sổ đầy vĩnh viễn, luồng đứng hẳn (đo được tụt còn 0,1 hình/giây). */
          if (sentTs.size > 64) {
            const k = sentTs.keys().next();
            if (!k.done) { const old = sentTs.get(k.value); sentTs.delete(k.value);
              if (old) { inBytes = Math.max(0, inBytes - (old.n || 0)); if (inflight > 0) inflight--; } }
          }
        } catch (_) {}
      // lanes-- ở nhánh lỗi CHỈ khi grab() reject (không bao giờ, nó tự resolve null); thân .then ném lỗi thì
      // đã trừ ở đầu rồi — bản cũ để trong .catch nên trừ 2 lần -> đếm âm -> mở quá 3 làn.
      }, () => { lanes--; }).catch(() => {});
      await sleep(10);
    }
  })();

  const close = () => {
    if (!alive) return;
    alive = false; clearInterval(beat);
    try { sessions.dropSnapshotViewer(ctx.sid); } catch (_) {}
    try { ws.close(); } catch (_) {}
  };
  ws.on('close', close); ws.on('error', close);
  ws.on('message', (m) => {
    try {
      const j = JSON.parse(String(m).slice(0, 200));
      if (j && j.q && JMAP[j.q] != null) { pick = JMAP[j.q]; lvl = pick; lastHash = ''; return; }
      if (j && j.a != null) {          // khách báo đã VẼ XONG tấm số j.a
        const t = sentTs.get(j.a);
        if (t != null) {
          sentTs.delete(j.a);
          rtt = rtt * 0.8 + Math.min(4000, Math.max(1, Date.now() - t.at)) * 0.2;
          inBytes = Math.max(0, inBytes - (t.n || 0));
        }
        if (inflight > 0) inflight--;
        ackAt = Date.now();
        /* THĂM DÒ TĂNG DẦN, KHÔNG tính cửa sổ từ tốc độ đo được.
           Lần đầu tôi làm: cửa sổ = tốc-độ-đo-được × thời-gian. Nhưng tốc độ lại đo từ
           chính lượng đã gửi, mà lượng đó bị cửa sổ giới hạn -> TỰ QUY CHIẾU, càng nhỏ
           càng nhỏ, tụt xuống 1,7 hình/giây (đã đo). Đây đúng là lỗi tôi đã ghi ở mục 37
           cho đường admin mà vẫn lặp lại.
           Cách đúng: nới đều khi độ trễ còn thấp, thu mạnh khi độ trễ vọt lên. */
        if (rtt < 350) winBytes = Math.min(J_BYTES_MAX, winBytes * 1.25 + 16 * 1024);
        else if (rtt > 700) winBytes = Math.max(J_BYTES_MIN, winBytes * 0.7);
      }
    } catch (_) {}
  });
}

function attach(ws, ctx, d, ip, ua, qual) {
  const QMAP = ctx.viewOnly ? QMAP_VIEW : QMAP_CTL;
  /* Duong KHACH tach hoan toan khoi duong admin: ho so rieng, tran bang thong rieng.
     Khach doi muc net -> doi sang bo ma hoa khac, khong dung chung voi cua so admin. */
  const ORDER = QMAP.thap ? ['thap', 'muot', 'can', 'net'] : ['muot', 'can', 'net'];
  let pick = (QMAP[qual] && qual !== 'thap') ? String(qual) : 'can';   // mức KHÁCH chọn = TRẦN; tự hạ khi nghẽn, trả lại khi êm
  let curQ = pick;
  let profKey = QMAP[curQ];
  let enc = h264.forDevice(d, profKey);
  if (!enc) { try { ws.close(); } catch (_) {} return; }

  let stalled = false, asked = false;   // đang chờ khung mốc để phát lại sau khi nghẽn
  let sent = 0, dropped = 0;
  let alive = true;
  /* ĐIỀU TIẾT BẰNG PHẢN HỒI THẬT — y như Control All (ctl:vack).
     Trước đây đường khách H.264 chỉ nhìn ws.bufferedAmount: đó là hàng đợi PHÍA SERVER rót vào
     cloudflared cục bộ, qua đường hầm nó báo "rỗng" trong khi khách phía sau vẫn ngộp -> server cứ
     đẩy, khung dồn giữa đường, khách xem hình cũ, kẹt luôn = "bị treo" (đường ảnh rời đã sửa bằng
     ack từ lâu, đường H.264 thì chưa). Nay trang khách báo {v:n} mỗi khung nhận được; server giữ
     số khung "đang bay" trong V_WIN và coi im lặng quá V_STALL_MS là nghẽn.
     ackSeen: trang khách BẢN CŨ đang mở sẵn không gửi ack -> vẫn chạy như trước bằng bufferedAmount. */
  let unacked = 0, ackAt = Date.now(), ackSeen = false;
  const V_WIN = 24, V_STALL_MS = 3000;   // 3s: khung mốc ~55 KB trên đường 40 KB/s đã mất 1,5s mới tới, 2s là báo treo oan
  /* ĐỘ TRỄ THẬT TỪNG KHUNG qua ack (như WebRTC/scrcpy). Đo lúc VUỐT qua tên miền: khung lúc động to hơn,
     dồn qua đường lên -> khoảng trống 150–320 ms giữa hai khung = "khựng", trong khi nghẽn (stall) chưa hề
     xảy ra nên bộ hạ-mức-theo-nghẽn đứng ngoài cuộc. Nay rtt = gửi -> khách báo nhận; phình quá RTT_BAD
     kéo dài BAD_HOLD thì hạ 1 mức; êm dưới RTT_GOOD đủ lâu thì trả lại. Cứ lên-xuống thì lần chờ nâng
     sau dài gấp đôi (tới 5 phút) để không dao động. LAN rtt ~2 ms nên không bao giờ đụng tới. */
  const sendTs = [];                     // thời điểm gửi từng khung chưa ack (FIFO, cùng nhịp với unacked)
  let rtt = 0, badSince = 0, goodSince = 0, upAfter = 20000;
  const RTT_BAD = 280, RTT_GOOD = 160, BAD_HOLD = 1200, UP_MAX = 300000;
  /* TỰ HẠ MỨC KHI NGHẼN LẶP LẠI, TRẢ LẠI KHI ÊM — Control All chỉ có một mức nên không cần,
     khách thì có 3 mức mà bản cũ không tự đổi: đường xuống không kham nổi mức đang chọn là kẹt mãi. */
  let stallTimes = [], lastStall = 0, lastSwitch = 0, stallStart = 0;
  const DOWN_N = 2, DOWN_WIN = 10000, UP_AFTER = 30000, SWITCH_GAP = 3000;
  const STALL_REAL_MS = 300;      // nghẽn ngắn hơn = một khung mốc to vừa ghi vào socket, không phải mạng yếu
  const STALL_LONG_MS = 1500;     // nghẽn không thoát nổi lâu thế này -> hạ mức ngay, khỏi đợi đủ 2 lần (đo: 3s làm khách chờ 14s mới có hình)
  function noteStall(now) {
    if (!stalled) { stalled = true; lastStall = now; stallStart = now; return; }
    const i = ORDER.indexOf(curQ);
    if (now - stallStart > STALL_LONG_MS && i > 0 && now - lastSwitch > SWITCH_GAP) { stallTimes = []; switchProfile(ORDER[i - 1], true); }
  }
  function stallOver(now) {       // vừa thoát nghẽn: chỉ nghẽn THẬT mới tính vào quyết định hạ mức
    // "Thật" = kéo dài ≥300ms, HOẶC đã phải xin khung mốc (khởi động lại bộ mã hoá) — đường 40 KB/s đo được
    // khởi động lại mỗi 1–2s mà không hạ tiếp vì từng lần đều ngắn hơn 300ms.
    const real = (now - stallStart >= STALL_REAL_MS) || asked;
    stalled = false; asked = false; unacked = 0; sendTs.length = 0;
    if (!real) return;
    stallTimes.push(now); stallTimes = stallTimes.filter((t) => now - t < DOWN_WIN);
    const i = ORDER.indexOf(curQ);
    if (stallTimes.length >= DOWN_N && i > 0 && now - lastSwitch > SWITCH_GAP) { stallTimes = []; switchProfile(ORDER[i - 1], true); }
  }
  function maybeUp(now) {
    const i = ORDER.indexOf(curQ), p = ORDER.indexOf(pick);
    if (i < p && now - lastStall > UP_AFTER && now - lastSwitch > SWITCH_GAP && (!rtt || rtt < RTT_GOOD) && (!goodSince || now - goodSince > upAfter)) switchProfile(ORDER[i + 1], true);
  }
  function onAck(n, now) {
    for (let k = 0; k < n && sendTs.length; k++) {
      const sample = Math.min(4000, Math.max(1, now - sendTs.shift()));
      rtt = rtt ? rtt * 0.7 + sample * 0.3 : sample;
    }
    if (rtt > RTT_BAD) {
      goodSince = 0;
      if (!badSince) badSince = now;
      else if (now - badSince > BAD_HOLD) {
        badSince = 0;
        const i = ORDER.indexOf(curQ);
        if (i > 0 && now - lastSwitch > SWITCH_GAP) { switchProfile(ORDER[i - 1], true); upAfter = Math.min(UP_MAX, upAfter * 2); }
      }
    } else if (rtt < RTT_GOOD) { badSince = 0; if (!goodSince) goodSince = now; }
    else badSince = 0;
  }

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
      const now = Date.now();
      // Khách không theo kịp -> ngừng, chờ khung mốc mới phát tiếp (bỏ giữa chừng là vỡ hình)
      // Đã có ack thì ack là tín hiệu chính; bufferedAmount chỉ còn là chốt phụ, nới ngưỡng để một khung mốc
      // ~100 KB vừa ghi vào socket không bị coi là nghẽn (đã dính: hạ mức oan ngay sau khung mốc).
      const backlog = ws.bufferedAmount > (ackSeen ? BACKLOG_MAX * 3 : BACKLOG_MAX);
      let late = ackSeen && (unacked >= V_WIN || (unacked > 0 && now - ackAt > V_STALL_MS));
      // Im lặng quá lâu mà đường không nghẽn -> coi như ack đã mất (khách đổi tab/giải mã lỗi), quên sổ cũ để không kẹt vĩnh viễn
      if (late && !backlog && stalled && now - lastStall > 5000) { unacked = 0; ackAt = now; late = false; }
      if (backlog || late) { noteStall(now); dropped++; return; }
      if (stalled) {
        /* Nghẽn xong phải chờ khung mốc mới phát lại được (khung thường dựa vào khung trước).
           Khung mốc 5 giây mới có một cái -> khách NHÌN MÀN ĐỨNG YÊN tới 5 giây = "bị treo".
           Xin khung mốc NGAY, đúng một lần cho mỗi lần nghẽn -> treo còn ~0,3 giây.
           (Đường admin đã có cơ chế này từ mục 39; đường khách thì tôi quên làm.) */
        if (!key) {
          // requestKey() trả false khi đang bị khoá (vừa có mốc/đang khởi động lại) -> thử lại ở khung sau,
          // không đặt asked=true oan rồi ngồi chờ tới mốc tự nhiên (5s với hồ sơ chỉ-xem).
          if (!asked && enc) { try { asked = !!enc.requestKey(); } catch (_) {} }
          dropped++; return;
        }
        stallOver(now);
      }
      if (send(key ? 1 : 2, unit)) { sent++; unacked++; if (sendTs.length < 200) sendTs.push(now); }
      if ((sent & 31) === 0) maybeUp(now);   // ~1,3s xét một lần (intra-refresh không còn khung mốc định kỳ để bám)
    },
    // Bộ mã hoá tắt hẳn (ffmpeg hỏng liên tiếp) -> đóng kênh; trang khách tự rơi về ảnh rời rồi thử lại H.264
    onStop: () => close(),
  };

  enc.addClient(client);

  /* KHÁCH ĐỔI MỨC NÉT khi đang xem -> chuyển sang bộ mã hoá khác.
     Gỡ khỏi bộ cũ trước rồi gắn vào bộ mới, để bộ cũ hết người xem thì tự tắt. */
  function switchProfile(q, auto) {
    const next = QMAP[q];
    if (!next || next === profKey || !alive) return;
    const e2 = h264.forDevice(d, next);
    if (!e2) return;                      // chạm trần bộ mã hoá -> giữ nguyên mức cũ
    try { enc.removeClient(client); } catch (_) {}
    profKey = next; enc = e2; curQ = q; stalled = false; asked = false; unacked = 0; ackAt = Date.now();
    lastSwitch = Date.now(); sendTs.length = 0; rtt = 0; badSince = 0; goodSince = 0;
    client.ready = false;
    enc.addClient(client);
    try { ws.send(JSON.stringify({ q: q, auto: auto ? 1 : 0 })); } catch (_) {}   // báo lại để nút hiện đúng
  }

  const close = () => {
    if (!alive) return;
    alive = false;
    clearInterval(beat);
    try { enc.removeClient(client); } catch (_) {}
    try { sessions.dropSnapshotViewer(ctx.sid); } catch (_) {}
    try { ws.close(); } catch (_) {}
  };
  ws.on('close', close);
  ws.on('error', close);
  ws.on('message', (m) => {          // chạm vẫn đi kênh RC; kênh này nhận ack khung + lệnh đổi mức nét
    try {
      const j = JSON.parse(String(m).slice(0, 200));
      if (!j) return;
      if (j.v != null) {               // khách báo đã nhận n khung
        const now = Date.now(), n = Number(j.v) || 1;
        ackSeen = true; ackAt = now;
        unacked = Math.max(0, unacked - n);
        onAck(n, now);
        return;
      }
      if (j.k) {                       // khách giải mã lỗi -> xin khung mốc (intra-refresh không có mốc định kỳ để đợi)
        if (enc) { try { enc.requestKey(); } catch (_) {} }
        return;
      }
      if (j.q && QMAP[String(j.q)] && String(j.q) !== 'thap') { pick = String(j.q); stallTimes = []; switchProfile(pick, false); }
    } catch (_) {}
  });
}

module.exports = { handleUpgrade, available };
