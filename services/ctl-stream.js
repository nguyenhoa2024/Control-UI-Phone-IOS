/**
 * services/ctl-stream.js
 * -----------------------------------------------------------------------------
 * LUỒNG XEM 1 MÁY (cửa sổ điều khiển) — tách khỏi grid-stream để dễ đo và sửa riêng.
 *
 * ĐIỀU KHIỂN TẮC NGHẼN ĐO THẬT (cách scrcpy/VNC vẫn làm) — đo 3 đại lượng rồi tự chỉnh:
 *   1) rtt      — từ lúc đẩy khung tới lúc trình duyệt báo đã vẽ xong
 *   2) goodput  — số byte ĐƯỢC XÁC NHẬN mỗi giây (byte còn kẹt hàng đợi KHÔNG tính)
 *   3) lấy được / gửi trót lọt — server lấy bao nhiêu khung khác nhau, đẩy qua được bao nhiêu
 *
 * CỬA SỔ GỬI = băng thông × độ trễ ÷ cỡ khung   (tích BDP, đúng như TCP tính)
 *   - LAN    rtt ~2ms   -> cửa sổ 2 khung : gần như không có độ trễ hàng đợi
 *   - Domain rtt ~250ms -> cửa sổ ~7 khung: lấp đầy đường truyền mà không dồn ứ
 * Cố định 24 như bản trước thì qua domain có tới ~1 GIÂY khung nằm chờ trong hàng đợi:
 * nhìn thì "nhiều hình" nhưng bấm xong một lúc mới thấy phản hồi.
 * Đo thật: đường hầm dao động 48–448 KB/s (9,2 lần) trong 1 phút -> MỌI SỐ CỐ ĐỊNH ĐỀU SAI.
 *
 * CHẤT LƯỢNG tự lên/xuống theo TỶ LỆ GỬI TRÓT LỌT, KHÔNG theo nhịp khung.
 * Màn hình đứng yên thì chẳng có khung nào để gửi — lấy nhịp khung làm căn cứ sẽ tưởng
 * mạng chậm rồi hạ chất lượng oan (lỗi cũ: xem màn tĩnh bị tụt xuống mức thấp nhất).
 */
'use strict';

const crypto = require('crypto');
const models = require('../database/models');
const shots = require('./shot-cache');
const h264 = require('./h264');

// Bậc thang chất lượng; cỡ khung đo thật trên 192.168.1.227 ghi ở cuối mỗi dòng
const LADDER = [
  { c: '0.22', z: '0.32' },   // 0  ~4 KB  — đường truyền rất xấu
  { c: '0.28', z: '0.42' },   // 1  ~6 KB
  { c: '0.34', z: '0.55' },   // 2  ~8 KB  — mức khởi động
  { c: '0.45', z: '0.70' },   // 3  ~14 KB
  { c: '0.60', z: '0.85' },   // 4  ~28 KB
  { c: '0.80', z: '1.00' },   // 5  ~45 KB — chỉ hợp LAN
];
const START = 2, WIN_MIN = 2, WIN_MAX = 32, LANES_MAX = 8;
const ADAPT_MS = 1500;        // giãn nhịp đổi mức, tránh nhấp nháy
// Ngưỡng cảm nhận: dưới 14 hình/giây là thấy giật; trên 22 là đủ mượt, dư thì đổi lấy độ nét.
const FPS_LOW = 14, FPS_HIGH = 22;
// Ngân sách độ trễ bấm–thấy: dưới 300ms là còn dư, trên 450ms là tay bấm đã thấy trễ.
const RTT_GOOD = 300, RTT_BAD = 450;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ewma = (o, v, a) => o * (1 - a) + v * a;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function attachCtl(socket) {
  /* ĐƯỜNG H.264 (ưu tiên khi trình duyệt có WebCodecs).
     Đo cùng lúc, cùng phone, qua cùng tên miền:
        JPEG có điều tiết : 11,8 hình/giây · 124 KB/s
        H.264             : 21,2 hình/giây ·  65 KB/s
     Nhanh gần gấp đôi mà tốn một nửa — vì H.264 chỉ mã hoá phần KHÁC NHAU giữa hai khung.
     Dùng chung bộ mã hoá với trang khách: cùng một máy thì chỉ 1 tiến trình ffmpeg cho tất cả.
     Trình duyệt không có WebCodecs -> tự chạy đường JPEG cũ bên dưới, không mất gì. */
  let vEnc = null, vClient = null, vStall = false, vUnacked = 0, vAckAt = 0, vAsked = false, vBusy = false;
  // Nới rộng: khung H.264 rất nhẹ (1–4 KB) nên để nhiều khung đang bay cũng không dồn ứ,
  // mà lại tránh được việc dừng-chờ-khung-mốc vốn tốn tới 5 giây mỗi lần.
  const V_MAX_UNACKED = 40, V_STALL_MS = 2500, V_BACKLOG = 96 * 1024;

  function vDetach() {
    if (vEnc && vClient) { try { vEnc.removeClient(vClient); } catch (_) {} }
    vEnc = null; vClient = null; vStall = false; vUnacked = 0;
  }

  async function vAttach(id, manual) {
    if (vBusy) return true;                     // đang gắn dở -> khỏi gắn chồng (ctl:sub gọi dồn)
    vBusy = true;
    try { return await vAttachInner(id, manual); } finally { vBusy = false; }
  }

  async function vAttachInner(id, manual) {
    let d = null;
    try { d = await models.resolveDevice(id); } catch (_) {}
    if (!d || !d.enabled) return false;
    const e = h264.forDevice(d, 'ctl');   // duong ADMIN — tach rieng khoi duong khach
    if (!e) return false;
    vDetach();
    vEnc = e;
    vAckAt = Date.now();
    vClient = {
      onPoster: (jpeg) => { try { socket.emit('ctl:poster', jpeg); } catch (_) {} },
      // Bộ mã hoá tắt hẳn (ffmpeg hỏng liên tiếp) -> rơi về đường ảnh rời, admin không bị đứng hình
      onStop: () => {
        if (vEnc !== e) return;
        vDetach();
        if (!dead) { sub = { id, manual: manual || null }; lastAck = Date.now(); if (!running) loop(); }
      },
      onUnit: (unit, key) => {
        // Trình duyệt im lặng quá lâu -> ngừng, chờ khung mốc mới phát tiếp.
        // KHÔNG được bỏ khung giữa chừng: khung thường dựa vào khung trước, bỏ là vỡ hình.
        /* Tín hiệu nghẽn: ưu tiên đọc THẲNG hàng đợi của socket — chính xác hơn nhiều so với
           đếm xác nhận, vì xác nhận phải đi trọn vòng đi-về (qua Hồng Kông là ~250ms) nên báo
           nghẽn quá trễ. Trang khách dùng cách này đo được 20,2 hình/giây trong khi cửa sổ admin
           dùng cách đếm xác nhận chỉ được 6,9 ở cùng thời điểm. */
        var q = -1;
        try { q = socket.conn.transport.socket.bufferedAmount; } catch (_) {}
        var ngen = (q >= 0) ? (q > V_BACKLOG) : (vUnacked >= V_MAX_UNACKED);
        if (ngen || (vUnacked > 0 && Date.now() - vAckAt > V_STALL_MS)) { vStall = true; return; }
        if (vStall) {
          if (!key) {
            // Xin khung mốc ĐÚNG MỘT LẦN cho mỗi lần nghẽn. Gọi mỗi khung thì mạng xấu kéo dài
            // sẽ khởi động lại ffmpeg liên tục (mỗi lần là một tiến trình mới) — rất tốn.
            // requestKey() trả false khi đang bị khoá -> thử lại ở khung sau, không đặt vAsked oan
            if (!vAsked && vEnc) { vAsked = !!vEnc.requestKey(); }
            return;
          }
          vStall = false; vAsked = false; vUnacked = 0;
        }
        vUnacked++;
        try { socket.emit('ctl:v', unit, key ? 1 : 0); } catch (_) {}
      },
    };
    e.addClient(vClient);
    vStall = false; vAsked = false; vUnacked = 0;
    return true;
  }

  socket.on('ctl:vack', () => { if (vUnacked > 0) vUnacked--; vAckAt = Date.now(); });
  // Trình duyệt giải mã lỗi -> xin khung mốc (bộ mã hoá intra-refresh không có mốc định kỳ để đợi; requestKey tự khoá 1,2s)
  socket.on('ctl:key', () => { if (vEnc) { try { vEnc.requestKey(); } catch (_) {} } });

  let sub = null, running = false, dead = false, lastHash = '';
  let devCache = null, devAt = 0;
  let seq = 0;
  const inflight = new Map();                       // seq -> { at, bytes }
  let rtt = 80, goodput = 150 * 1024, frameAvg = 8 * 1024;
  let winCur = 6, rttMin = 99999, rttMinAt = Date.now();   // cửa sổ thăm dò + độ trễ nền của đường truyền
  let lvl = START, lvlAt = 0, autoQ = true;
  let produced = 0, delivered = 0, ackBytes = 0, winSum = 0, winN = 0;
  let lastAck = Date.now();

  /** Cửa sổ gửi hiện tại. KHÔNG tính từ băng thông đo được — làm vậy là TỰ QUY CHIẾU:
      cửa sổ nhỏ -> gửi ít -> đo ra băng thông thấp -> cửa sổ càng nhỏ -> TỰ KHOÁ CHÍNH MÌNH
      (đã dính: qua domain kẹt ở 30 KB/s trong khi đường hầm chịu được 150–448 KB/s).
      Thay bằng THĂM DÒ TĂNG DẦN, lấy ĐỘ TRỄ PHÌNH RA làm tín hiệu nghẽn — cách TCP Vegas/BBR
      vẫn dùng: rttMin là độ trễ đi-về thật của đường truyền; khi khung bắt đầu phải xếp hàng
      thì rtt vọt lên trên rttMin, đó là lúc phải lùi. */
  function win() { return winCur; }
  /* Nới/thu cửa sổ theo ĐỘ TRỄ TUYỆT ĐỐI, không so với rttMin.
     Qua Cloudflare thì chính độ trễ nền đã nhảy loạn (đo được 48–448 KB/s, bắt tay TLS 0,18–3,5s),
     lấy nó làm mốc so sánh thì lúc nào cũng tưởng đang nghẽn rồi thu cửa sổ oan.
     Ngưỡng tuyệt đối lại đúng thứ ta cần cho việc điều khiển: bấm xong bao lâu thì THẤY phản hồi.
       < 300ms  -> còn nhanh, nới thêm để dùng hết đường truyền
       > 450ms  -> đã xếp hàng quá lâu, thu lại cho tay bấm không bị trễ
     LAN rtt ~6ms  -> nới thẳng lên trần, được 60 hình/giây.
     Domain rtt nền ~250ms -> nới tới khi chạm 450ms rồi dừng, tức ~200ms xếp hàng: vừa đủ. */
  function winAdjust() {
    if (rtt > RTT_BAD) winCur = clamp(Math.floor(winCur * 0.7), WIN_MIN, WIN_MAX);
    else if (rtt < RTT_GOOD) winCur = clamp(winCur + 2, WIN_MIN, WIN_MAX);
  }

  socket.on('disconnect', () => { dead = true; sub = null; inflight.clear(); vDetach(); });

  socket.on('ctl:sub', (p) => {
    p = p || {};
    const id = parseInt(p.id, 10);
    if (!Number.isFinite(id) || id <= 0) { sub = null; return; }
    const same = sub && sub.id === id;
    autoQ = p.auto !== false;                       // người dùng tự bấm mức -> tôn trọng, thôi tự chỉnh
    let manual = null;
    if (!autoQ) {
      manual = { c: String(p.compress || '0.34'), z: String(p.zoom || '0.55') };
      const ci = LADDER.findIndex((L) => Math.abs(Number(L.c) - Number(manual.c)) < 0.06);
      if (ci >= 0) lvl = ci;
    }
    // Trình duyệt báo có WebCodecs -> đi đường H.264, tắt hẳn đường ảnh rời cho khỏi chạy 2 luồng
    if (p.h264 && h264.available()) {
      sub = null; inflight.clear();
      vAttach(id, manual).then((ok) => { if (!ok) { sub = { id, manual }; lastAck = Date.now(); if (!running) loop(); } });
      return;
    }
    vDetach();
    sub = { id, manual };
    if (!same) { lastHash = ''; inflight.clear(); }
    lastAck = Date.now();
    if (!running) loop();
  });

  socket.on('ctl:unsub', () => { sub = null; inflight.clear(); vDetach(); });

  /* Trình duyệt báo đã vẽ xong. Bản mới gửi kèm số thứ tự -> đo đúng độ trễ từng khung.
     Bản cũ (bộ đệm trình duyệt chưa nạp lại) không gửi gì -> vẫn chạy, chỉ kém chính xác hơn. */
  socket.on('ctl:ack', (s) => {
    const now = Date.now();
    lastAck = now;
    let rec = null;
    if (typeof s === 'number' && inflight.has(s)) { rec = inflight.get(s); inflight.delete(s); }
    else { const k = inflight.keys().next(); if (!k.done) { rec = inflight.get(k.value); inflight.delete(k.value); } }
    if (!rec) return;
    const sample = clamp(now - rec.at, 1, 4000);
    rtt = ewma(rtt, sample, 0.2);
    if (sample < rttMin) { rttMin = sample; rttMinAt = now; }
    ackBytes += rec.bytes; delivered++;
  });

  function sq() {
    if (sub && sub.manual) return { ext: 'jpg', compress: sub.manual.c, zoom: sub.manual.z };
    const L = LADDER[clamp(lvl, 0, LADDER.length - 1)];
    return { ext: 'jpg', compress: L.c, zoom: L.z };
  }

  /** Mỗi 1,5s: nhìn SỐ HÌNH/GIÂY THỰC NHẬN rồi nâng/hạ một bậc.
      Căn cứ phải là thứ người dùng cảm nhận được — không phải "gửi hết những gì lấy được".
      Phone sản xuất 33–38 khung/giây (đo thật) nhưng ~24 hình/giây đã mượt mắt rồi;
      lấy tỷ lệ gửi-hết làm căn cứ thì qua domain luôn bị coi là "đuối" -> hạ bậc mãi ->
      khung nhỏ đi -> đo được băng thông càng thấp -> KẸT LUÔN Ở BẬC THẤP NHẤT (đã dính lỗi này).
      Độ đầy hàng đợi cũng KHÔNG dùng để hạ bậc: hàng đợi đầy tới cửa sổ là dấu hiệu
      đang dùng hết đường truyền — đúng như mong muốn, không phải sự cố. */
  function adapt(now) {
    const dt = (now - lvlAt) / 1000;
    if (dt < ADAPT_MS / 1000) return;
    if (ackBytes > 0) goodput = ewma(goodput, ackBytes / dt, 0.4);
    // Đường truyền đổi (đổi mạng, đổi nút Cloudflare) -> quên độ trễ nền cũ, học lại từ đầu
    if (now - rttMinAt > 12000) { rttMin = rtt; rttMinAt = now; }
    winAdjust();
    const fps = delivered / dt;
    const before = lvl;
    // Màn hình đứng yên (gần như không có khung nào để gửi) -> GIỮ NGUYÊN, đừng hạ oan.
    if (autoQ && produced >= 8) {
      if (fps < FPS_LOW && lvl > 0) lvl--;                          // giật -> hạ cho mượt
      else if (fps > FPS_HIGH && lvl < LADDER.length - 1) lvl++;    // còn dư -> nâng cho nét
    }
    if (lvl !== before) { lastHash = ''; socket.emit('ctl:q', { c: LADDER[lvl].c, z: LADDER[lvl].z, lvl }); }
    if (process.env.CTL_DEBUG) console.log(`[ctl] bac=${lvl} fps=${fps.toFixed(1)} cua-so=${winCur} rtt=${Math.round(rtt)}ms nen=${Math.round(rttMin)}ms khung=${Math.round(frameAvg/1024*10)/10}KB`);
    produced = 0; delivered = 0; ackBytes = 0; winSum = 0; winN = 0; lvlAt = now;
  }

  async function loop() {
    running = true;
    lvlAt = Date.now();
    try {
      let lanes = 0;
      while (!dead && sub) {
        const now = Date.now();
        adapt(now);
        winSum += inflight.size; winN++;
        // Trình duyệt im lặng quá lâu (treo / mạng đứt) -> ngừng đẩy, dọn hàng đợi
        if (inflight.size && now - lastAck > 2500) { inflight.clear(); await sleep(150); continue; }
        if (inflight.size >= win() || lanes >= LANES_MAX) { await sleep(8); continue; }
        const cur = sub;
        let d = devCache;
        if (!d || d.id !== cur.id || now - devAt > 2000) {
          try { d = await models.resolveDevice(cur.id); } catch (_) {}
          devCache = d; devAt = Date.now();
          if (dead || sub !== cur) continue;
        }
        if (!d || !d.enabled) { await sleep(500); continue; }
        lanes++;
        shots.getFresh(d, sq()).then((buf) => {
          lanes--;
          if (dead || sub !== cur || !buf) return;
          const hash = crypto.createHash('md5').update(buf).digest('hex').slice(0, 8);
          if (hash === lastHash) return;                     // màn không đổi -> khỏi gửi lại
          lastHash = hash;
          produced++;
          frameAvg = ewma(frameAvg, buf.length, 0.2);
          // Hàng đợi đã đầy -> BỎ HẲN khung này. Khung mới hơn tới ngay sau;
          // gửi khung cũ chỉ làm tăng độ trễ chứ không giúp gì.
          if (inflight.size >= win()) return;
          const s = ++seq;
          inflight.set(s, { at: Date.now(), bytes: buf.length });
          socket.emit('ctl:frame', buf, s);
        }, () => { lanes--; }).catch(() => {});   // trừ làn đúng 1 lần (bản cũ .catch trừ thêm khi thân .then ném lỗi)
        await sleep(6);
      }
    } catch (_) {}
    running = false;
    if (!dead && sub) setTimeout(() => { if (!dead && sub && !running) loop(); }, 300);
  }
}

module.exports = { attachCtl, LADDER };
