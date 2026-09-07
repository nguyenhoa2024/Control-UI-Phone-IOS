/**
 * services/h264.js
 * -----------------------------------------------------------------------------
 * MÃ HOÁ MÀN HÌNH THÀNH H.264 — thay cho việc gửi từng ảnh JPEG rời.
 *
 * VÌ SAO: JPEG nén mỗi khung độc lập, khung nào cũng tốn đủ tiền. H.264 chỉ mã hoá
 * PHẦN KHÁC NHAU giữa hai khung liên tiếp — đúng cách scrcpy/AnyDesk/các dàn máy iOS làm.
 * Đo thật trên chính màn hình phone 192.168.1.227 (77 khung lúc đang vuốt):
 *     JPEG   16,0 KB/khung  ->  ~200 KB/s ở 25 hình/giây
 *     H.264   0,76 KB/khung ->    18 KB/s ở 25 hình/giây   (NHỎ HƠN 21 LẦN, PSNR 64 dB)
 *     màn hình đứng yên: nhỏ hơn 35 lần
 * Đường lên của server chỉ ~220 KB/s -> sức chứa đi từ 1 khách lên ~12 khách xem cùng lúc.
 *
 * MỘT BỘ MÃ HOÁ CHO MỖI MÁY, KHÔNG PHẢI MỖI NGƯỜI XEM:
 * 5 khách cùng xem 1 phone -> lấy ảnh 1 lần, mã hoá 1 lần, phát cho cả 5.
 * Hết người xem thì tự tắt ffmpeg, không để tiến trình mồ côi.
 *
 * Mã hoá tốn 9% một nhân CPU cho mỗi máy (đo: 275 hình/giây trên preset ultrafast).
 */
'use strict';

const { spawn } = require('child_process');
const crypto = require('crypto');

const xvc = require('./xvc-proxy');

/* Lấy ảnh RIÊNG cho luồng video, KHÔNG qua shot-cache.
   shot-cache lấy hụt 1 lần là nghỉ 5 GIÂY mới thử lại — hợp cho lưới (đỡ chờ máy chết),
   nhưng với video thì 5 giây đó là 125 khung mất trắng, hình đứng hẳn.
   Ở đây hụt thì bỏ qua đúng khung đó rồi đi tiếp. */
function grab(d, ms, src) {
  return new Promise((resolve) => {
    let done = false;
    const t = setTimeout(() => { if (!done) { done = true; resolve(null); } }, ms);
    xvc.adminSnapshot(d, src).then((out) => {
      if (done) return;
      done = true; clearTimeout(t);
      const ok = out && out.buf && out.buf.length && (out.status || 200) < 400;
      resolve(ok ? out.buf : null);
    }, () => { if (!done) { done = true; clearTimeout(t); resolve(null); } });
  });
}

let FFMPEG = null;
try { FFMPEG = require('ffmpeg-static'); } catch (_) { FFMPEG = null; }

const FPS = 25;                    // nhịp lấy ảnh từ phone (LAN đo được 82 h/giây, thừa sức)
/* KHỐNG CHẾ THẲNG TỐC ĐỘ BIT, không dùng CRF.
   CRF giữ ĐỘ NÉT cố định và để băng thông muốn phình bao nhiêu thì phình: đo được lúc vuốt
   trang vọt lên 212 KB/s, gần hết đường lên 220 KB/s của server — một khách là nghẹt cả nhà.
   Khống chế bit thì ngược lại: giữ BĂNG THÔNG cố định, lúc chuyển động mạnh thì tự giảm nét
   một chút rồi nét lại ngay khi màn hình lặng. Đúng thứ cần cho đường truyền hẹp.
   ~430 kbps = ~54 KB/s mỗi khách -> đường lên 220 KB/s nuôi được khoảng 4 khách xem CÙNG LÚC
   lúc ai cũng đang thao tác, và nhiều hơn nữa khi phần lớn chỉ ngồi xem. */
/* HAI ĐƯỜNG XEM TÁCH RIÊNG, mỗi đường một bộ thiết lập — chỉnh đường này không đụng đường kia.
     ctl  = cửa sổ điều khiển của admin: ưu tiên ĐỘ TRỄ THẤP, nét vừa phải
     view = khách xem qua link: cho khách tự chọn 3 mức
   Mỗi (máy + mức) là một bộ mã hoá riêng; nhiều khách cùng máy CÙNG mức thì vẫn dùng chung. */
/* gop = số khung giữa hai KHUNG MỐC. Khung mốc tốn ~100 KB nên càng thưa càng rẻ,
   NHƯNG mỗi lần nghẽn phải chờ khung mốc mới phát lại được — thưa quá thì màn hình
   đứng lâu ("bị treo"). Phiên CÓ ĐIỀU KHIỂN cần khung mốc dày để hồi phục nhanh;
   phiên chỉ ngồi xem thì để thưa cho tiết kiệm. */
/* ir = PERIODIC INTRA REFRESH (x264). Đo trong Chrome thật qua tên miền: màn tĩnh chỉ ~22 KB/s nhưng cứ mỗi
   khung mốc (37–54 KB, 2 giây/lần) là một khoảng đứng 400–700 ms — 5/9 khung mốc trong 20 giây đều gây đứng,
   vì khung mốc phải "dội" qua đường lên ~220 KB/s của server rồi đường hầm. Intra refresh rải phần intra đều
   vào từng khung: không còn khung mốc định kỳ, bitrate phẳng, hết đứng. Đổi lại: chỉ có IDR lúc khởi động,
   nên khách mới vào / giải mã lỗi phải xin khung mốc (requestKey -> khởi động lại bộ mã hoá). */
const PROFILES = {
  /* bufsize = maxrate (cửa sổ VBV 1 giây): đo lúc VUỐT qua tên miền, bufsize 900k cho phép khung phình tới
     16 KB rồi dồn qua đường lên -> khoảng trống 150–320 ms giữa hai khung ngay giữa cú vuốt ("khựng");
     mức Mượt (420k/500k) chỉ còn 116–163 ms. Siết VBV giữ khung lúc động nhỏ hơn, màn tĩnh không đổi (CRF lo). */
  ctl:      { zoom: '0.55', crf: 28, maxrate: '560k',  bufsize: '560k',  gop: 50, ir: true },   // cửa sổ admin cũng đi qua tên miền -> cùng hưởng
  'v-muot': { zoom: '0.45', crf: 30, maxrate: '360k',  bufsize: '600k',  gop: 125, ir: true },
  'v-can':  { zoom: '0.55', crf: 28, maxrate: '560k',  bufsize: '900k',  gop: 125, ir: true },
  'v-net':  { zoom: '0.75', crf: 24, maxrate: '1100k', bufsize: '1800k', gop: 125, ir: true },
  /* Khách ĐANG ĐIỀU KHIỂN. Trước để khung mốc mỗi 1 giây cho "hồi phục nhanh sau nghẽn", nhưng đo thật
     trên cùng máy: c-can 79 KB/s so với ctl (Control All) 54 KB/s — đắt hơn 46% chỉ vì khung mốc dày,
     nhịp hình thì y hệt (23,7 so với 23,4 h/s). Đường xuống của khách không kham nổi 79 KB/s là kẹt
     luôn = "bị treo", trong khi Control All ở 54 KB/s vẫn chạy. Hồi phục sau nghẽn giờ đã có
     requestKey() (khoá 1,2s) nên không cần khung mốc dày nữa -> để 2 giây như ctl, và c-can lấy
     ĐÚNG số của ctl: đường khách phải ngang Control All. */
  // Mức NỀN chỉ dành cho tự hạ (khách không chọn được): đường ~40 KB/s (3G/4G yếu) thì muot 52 KB/s vẫn kẹt
  'c-thap': { zoom: '0.38', crf: 32, maxrate: '240k',  bufsize: '300k',  gop: 50, ir: true },
  'c-muot': { zoom: '0.45', crf: 30, maxrate: '420k',  bufsize: '500k',  gop: 50, ir: true },
  'c-can':  { zoom: '0.55', crf: 28, maxrate: '560k',  bufsize: '560k',  gop: 50, ir: true },
  'c-net':  { zoom: '0.75', crf: 24, maxrate: '1200k', bufsize: '1200k', gop: 50, ir: true },
};
const DEFAULT_PROFILE = 'ctl';
/* KHUNG MỐC PHẢI THẬT THƯA. Đo trên màn hình iOS thật (ảnh nguồn 80 KB):
     khung mốc   ~119 KB   (to ngang cả tấm ảnh — chuyện bình thường của H.264)
     khung thường  ~0,6 KB
   Để khung mốc mỗi 1 giây thì riêng nó đã ngốn ~100 KB/s, nuốt gần hết đường lên 220 KB/s.
   Giãn ra 10 giây: ~12 KB/s cho khung mốc + ~11 KB/s cho khung thường = ~23 KB/s một khách.
   Khách mới vào không phải chờ 10 giây: xem addClient — có người vào là phát ngay khung mốc. */
const GOP = 125;                   // khung mốc mỗi 5 giây
const IDLE_OFF = 15000;            // hết người xem 15s -> tắt hẳn
const SRC_BASE = { ext: 'jpg', compress: '0.5' };   // do phan giai lay theo tung ho so
const POSTER_SRC = { ext: 'jpg', compress: '0.35', zoom: '0.35' };   // ảnh tĩnh mở màn: nhỏ, chỉ để có hình ngay

const encoders = new Map();        // deviceId -> Encoder
/* TRẦN SỐ BỘ MÃ HOÁ CHẠY CÙNG LÚC.
   Đo thật: mỗi tiến trình ffmpeg tốn đúng 18 MB và ~9% một nhân CPU, tăng tuyến tính
   (8 bộ = 144 MB). Không chặn thì mở 33 cửa sổ là 33 tiến trình ~600 MB + 3 nhân CPU.
   Mà băng thông mới là thứ cạn trước: 12 bộ đã ngốn 160–770 KB/s, vượt xa đường lên 220 KB/s.
   Vượt trần thì người xem tự quay về đường ảnh rời — vẫn xem được, chỉ tốn hơn. */
const MAX_ENCODERS = 12;
/* ffmpeg chết liên tiếp (chưa ra được khung mốc nào) quá số lần này -> tắt hẳn bộ mã hoá và BÁO khách
   để họ tự rơi về đường ảnh rời. Lỗi thoáng qua thì khởi động lại có giãn cách (0,5s -> 5s). */
const MAX_FAILS = 5;
/* Khách mới vào bộ mã hoá DÙNG CHUNG: nếu khung mốc tự nhiên kế tiếp còn xa hơn ngần này thì mới
   ép khởi động lại (mọi người cùng nhận lại khung mốc); gần hơn thì đợi, khách nhìn ảnh tĩnh trong lúc chờ. */
const KEY_WAIT_MAX = 1500;

function available() { return !!FFMPEG; }

/** Cắt luồng Annex-B thành từng ĐƠN VỊ TRUY CẬP (mỗi đơn vị = 1 khung hình hoàn chỉnh).
 *  Gom SPS(7)/PPS(8)/SEI(6) vào chung với khung ngay sau nó, để người xem mới nhận được
 *  đủ thông tin giải mã ngay ở khung mốc đầu tiên. */
function splitNals(buf, onUnit) {
  let i = 0, unitStart = -1, sawVcl = false;
  const n = buf.length;
  while (i + 3 < n) {
    // tìm mã bắt đầu 00 00 01 hoặc 00 00 00 01
    if (buf[i] === 0 && buf[i + 1] === 0 && (buf[i + 2] === 1 || (buf[i + 2] === 0 && buf[i + 3] === 1))) {
      const scLen = buf[i + 2] === 1 ? 3 : 4;
      const type = buf[i + scLen] & 0x1f;
      const isVcl = type === 1 || type === 5;
      if (unitStart < 0) unitStart = i;
      else if (isVcl && sawVcl) { onUnit(buf.slice(unitStart, i)); unitStart = i; sawVcl = false; }
      if (isVcl) sawVcl = true;
      i += scLen;
    } else i++;
  }
  return unitStart >= 0 ? buf.slice(unitStart) : Buffer.alloc(0);   // phần dư, ghép với lần sau
}

/** Khung mốc (IDR) hay không — người xem mới phải bắt đầu từ đây mới giải mã được.
 *  Phải có CẢ SPS (7) đi kèm: IDR trần không có SPS/PPS thì người mới không giải mã được, coi là khung thường
 *  (người đang xem vẫn hiểu vì đã có SPS từ trước). */
function isKey(unit) {
  let sps = false;
  for (let i = 0; i + 4 < unit.length; i++) {
    if (unit[i] === 0 && unit[i + 1] === 0 && (unit[i + 2] === 1 || (unit[i + 2] === 0 && unit[i + 3] === 1))) {
      const scLen = unit[i + 2] === 1 ? 3 : 4;
      const t = unit[i + scLen] & 0x1f;
      if (t === 7) sps = true;
      if (t === 5) return sps;
      if (t === 1) return false;
      i += scLen - 1;
    }
  }
  return false;
}

class Encoder {
  constructor(device, profKey) {
    this.d = device;
    this.profKey = profKey;
    this.prof = PROFILES[profKey] || PROFILES[DEFAULT_PROFILE];
    this.src = Object.assign({}, SRC_BASE, { zoom: this.prof.zoom });
    this.clients = new Set();      // mỗi phần tử: { onUnit, onPoster }
    this.proc = null;
    this.tail = Buffer.alloc(0);
    this.hdr = null;               // SPS/PPS gần nhất — gửi cho người mới vào
    this.lastJpeg = null;          // ảnh tĩnh gần nhất — cho người mới thấy hình NGAY
    this.pulling = false;
    this.offAt = 0;
    this.stopped = false;
    this.lastKeyAt = 0;
    this.restarting = false;
    this.miss = 0;                                   // số lần lấy ảnh hụt liên tiếp
    this.fails = 0;                                  // số lần ffmpeg chết sớm liên tiếp
    this.procAt = 0;                                 // thời điểm spawn tiến trình hiện tại
  }

  start() {
    if (this.proc || this.stopped) return;
    const args = [
      '-hide_banner', '-loglevel', 'error',
      // Bắt đầu phát NGAY, đừng dò định dạng rồi đệm: không có mấy dòng này khung đầu
      // mất 11,5 GIÂY mới ra (đã đo). Phát trực tiếp thì độ trễ quan trọng hơn tối ưu đầu vào.
      '-probesize', '32', '-analyzeduration', '0', '-fflags', 'nobuffer', '-flags', 'low_delay',
      '-f', 'image2pipe', '-framerate', String(FPS), '-i', 'pipe:0',
      '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',   // H.264 bắt buộc chiều chẵn (đo được 525x934 -> lỗi)
      '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency',
      '-pix_fmt', 'yuv420p', '-g', String(this.prof.gop || GOP),
      // CRF + TRẦN: màn tĩnh thì CRF quyết định nên rất rẻ; lúc chuyển động mạnh thì
      // trần chặn lại, tự giảm nét chút xíu thay vì phình băng thông (đo: 212 -> dưới 70 KB/s).
      '-crf', String(this.prof.crf), '-maxrate', this.prof.maxrate, '-bufsize', this.prof.bufsize,
      // Cố định profile để trình duyệt biết trước cách giải mã (chuỗi codec avc1.42E01F).
      // Baseline: không CABAC, không khung B — mọi trình duyệt có WebCodecs đều đọc được.
      '-profile:v', 'baseline', '-level:v', '3.1',
      '-bf', '0',                                    // không khung B -> không phải chờ khung sau
      // MỘT LÁT MỖI KHUNG. Mặc định x264 cắt khung thành nhiều lát để chia luồng,
      // mỗi lát là một NAL -> đếm nhầm thành nhiều khung (đo ra 153 hình/giây ảo).
      // MỘT LUỒNG. Tắt sliced-threads mà không ép threads=1 thì x264 quay sang chia luồng THEO KHUNG,
      // kiểu đó phải gom đủ ~20 khung mới nhả khung đầu -> đưa vào 15 ảnh mà không ra khung nào (đã dính).
      // Một luồng vẫn dư sức: đo được 275 hình/giây, ta chỉ cần 25.
      '-threads', '1',
      '-x264-params', 'sliced-threads=0:keyint=' + (this.prof.gop || GOP) + ':min-keyint=' + (this.prof.gop || GOP) + ':scenecut=0'
        + (this.prof.ir ? ':intra-refresh=1' : ''),   // rải intra đều, không dội khung mốc (xem PROFILES)
      '-flush_packets', '1',
      '-f', 'h264', 'pipe:1',
    ];
    const p = spawn(FFMPEG, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    this.proc = p;
    this.procAt = Date.now();
    /* XOÁ phần dư của tiến trình TRƯỚC. Giết ffmpeg giữa chừng để lấy khung mốc thì tail còn nửa NAL cũ;
       nối vào đầu luồng mới thì splitNals gom SPS/PPS vào chung với mẩu rác đó (thành "khung thường"),
       còn IDR đi một mình KHÔNG có SPS/PPS -> khách mới vào giải mã lỗi -> xin mốc -> lại giết -> lặp vô hạn
       (đo trong Chrome thật: 10 lần khởi động lại trong 15 giây, 0 khung giải mã được). */
    this.tail = Buffer.alloc(0);
    p.stdout.on('data', (chunk) => { if (this.proc === p) this._onEncoded(chunk); });
    p.stderr.on('data', () => {});
    p.stdin.on('error', () => {});
    /* 'error' và 'exit' có thể cùng bắn cho một tiến trình -> gom về một chỗ, chạy đúng 1 lần.
       Trước đây 'error' gọi thẳng stop(): xoá bộ mã hoá VĨNH VIỄN trong khi khách vẫn đang gắn,
       khách nhìn màn đứng hình tới khi tự F5. Nay: lỗi thoáng qua -> khởi động lại có giãn cách;
       chết liên tiếp MAX_FAILS lần -> mới tắt hẳn, và stop() báo cho khách tự rơi về ảnh rời. */
    let gone = false;
    const onGone = () => {
      if (gone) return; gone = true;
      if (this.proc !== p) return;                 // đã bị stop()/thay bằng tiến trình khác -> không làm gì
      this.proc = null;
      const quick = this.restarting; this.restarting = false;
      if (this.stopped) return;
      if (!quick) this.fails = (Date.now() - this.procAt < 3000) ? this.fails + 1 : 0;
      if (!this.clients.size) return;              // hết người xem: _pump tự tắt sau IDLE_OFF
      if (this.fails >= MAX_FAILS) { this.stop(); return; }
      const delay = quick ? 0 : Math.min(5000, 500 * Math.pow(2, this.fails));
      setTimeout(() => this.start(), delay);
    };
    p.on('error', onGone);
    p.on('exit', onGone);
    this._pump();
  }

  _onEncoded(chunk) {
    let buf = Buffer.concat([this.tail, chunk]);
    /* Chặn phình vô hạn: bình thường phần dư chỉ là một khung chưa trọn (<200 KB).
       Nếu vượt xa mức đó thì ffmpeg đang ra dữ liệu không phân tích được -> bỏ, chờ khung mốc sau.
       Không có trần này thì một sự cố mã hoá sẽ ăn dần hết RAM. */
    if (buf.length > 4 * 1024 * 1024) { buf = Buffer.alloc(0); this.tail = buf; return; }
    this.tail = splitNals(buf, (unit) => {
      const key = isKey(unit);
      if (key) { this.hdr = unit; this.lastKeyAt = Date.now(); this.fails = 0; }   // khung mốc đã kèm SPS/PPS ở đầu; ra được mốc = tiến trình lành
      for (const c of this.clients) {
        if (!c.ready) { if (!key) continue; c.ready = true; }   // chờ khung mốc mới bắt đầu
        try { c.onUnit(unit, key); } catch (_) {}
      }
    });
  }

  /** Vòng lấy ảnh từ phone rồi đẩy vào ffmpeg.
      LẤY SONG SONG nhưng GHI ĐÚNG THỨ TỰ: một ảnh mất ~80ms nên lấy tuần tự chỉ được
      8,6 hình/giây (đã đo). Phone chịu được 82 hình/giây khi mở 6 làn. Nhưng video mà ghi
      lộn thứ tự thì hình nhảy giật, nên ảnh nào về trước phải NẰM CHỜ đúng lượt của mình. */
  async _pump() {
    if (this.pulling) return;
    this.pulling = true;
    const gap = Math.round(1000 / FPS);
    const LANES = 6;   // phone đo được 82 hình/giây ở 6 làn — thừa sức nuôi 25 hình/giây
    let issue = 0, write = 0, lanes = 0, skipped = 0;
    const pend = new Map();                       // số thứ tự -> ảnh, chờ tới lượt mới ghi
    let gen = 0, curProc = null;                  // đổi tiến trình -> bỏ kết quả của tiến trình cũ
    /* CHỜ CÓ HẠN. Lấy ảnh song song thì ảnh về không theo thứ tự: đo thật lấy ảnh mất
       86ms (giữa) nhưng có lúc tới 643ms. Bắt ảnh về sớm nằm chờ ảnh về muộn thì cộng thêm
       tới 535ms độ trễ (đã đo) — chính là chỗ gây lag khi điều khiển.
       Video TRỰC TIẾP thì khung MỚI quan trọng hơn khung đúng thứ tự: quá hạn thì BỎ khung
       thiếu rồi đi tiếp, độ trễ cộng thêm bị chặn ở mức WAIT_MAX thay vì nửa giây. */
    const WAIT_MAX = 70;   // đã thử 40: chạm->thấy LAN 195 -> 227 ms (tệ hơn) vì bỏ khung sinh khoảng trống 150–184 ms; giữ 70
    let waitFrom = 0;
    const flush = () => {
      for (;;) {
        if (!pend.has(write)) {
          // khung đang đợi chưa về: quá hạn mà đã có khung sau -> bỏ khung thiếu, đi tiếp
          if (!waitFrom) { waitFrom = Date.now(); break; }
          if (Date.now() - waitFrom < WAIT_MAX || pend.size === 0) break;
          let nxt = -1;
          for (const k of pend.keys()) if (k > write && (nxt < 0 || k < nxt)) nxt = k;
          if (nxt < 0) break;
          skipped += nxt - write;
          write = nxt;
        }
        waitFrom = 0;
        const b = pend.get(write); pend.delete(write); write++;
        if (b && this.proc && this.proc.stdin.writable) {
          this.lastJpeg = b;
          /* ĐƯA VÀO ĐỀU ĐẶN, kể cả ảnh y hệt ảnh trước.
             Đã thử bỏ qua ảnh trùng cho tiết kiệm, nhưng màn hình đứng yên thì bộ mã hoá
             chỉ nhận đúng 1 ảnh rồi im — mà ffmpeg cần vài khung mới nhả ra khung đầu,
             nên khách ngồi nhìn màn trống mãi (đã dính, xem nhật ký +408ms không có khung nào).
             H.264 vốn đã xử lý màn tĩnh rất rẻ: đo được 0,4 KB/khung, tức ~10 KB/s ở 25 hình/giây.
             Đổi lấy sự chắc chắn thì rẻ hơn nhiều so với việc khách không thấy hình. */
          try { this.proc.stdin.write(b); } catch (_) {}
        }
      }
    };
    while (!this.stopped) {
      /* Vòng này phải SỐNG ĐỘC LẬP với tiến trình ffmpeg. Trước đây điều kiện lặp có kèm
         this.proc, nên lúc khởi động lại bộ mã hoá thì vòng thoát ra ĐÚNG LÚC start() gọi lại nó
         -> không vòng nào chạy nữa, cả 12 giây chỉ 1 ảnh lọt vào ffmpeg (đã dính). */
      if (!this.proc) { if (curProc) { curProc = null; gen++; issue = 0; write = 0; pend.clear(); } await sleep(40); continue; }
      if (curProc !== this.proc) {
        // Tiến trình mới -> QUÊN dấu vân ảnh cũ, để khung đầu chắc chắn được đưa vào
        // và trở thành khung mốc. Không có dòng này thì màn hình đứng yên = khách mới
        // không bao giờ nhận được khung mốc, ngồi nhìn màn trống (đã dính).
        curProc = this.proc; gen++; issue = 0; write = 0; pend.clear();
      }
      if (!this.clients.size) {
        if (!this.offAt) this.offAt = Date.now();
        else if (Date.now() - this.offAt > IDLE_OFF) { this.stop(); break; }
        await sleep(500); continue;
      }
      this.offAt = 0;
      /* MÁY CHẾT THÌ PHẢI NGHỈ. Vòng này lấy 25 ảnh/giây qua 6 làn; nếu phone rớt mạng mà
         cứ nện đều thì vừa vô ích vừa làm nghẽn card mạng và giữ chỗ của máy còn sống.
         Hụt liên tiếp 8 lần -> giãn ra 2 giây/lần cho tới khi máy trả lời lại. */
      if (this.miss >= 8) { await sleep(2000); }
      if (lanes < LANES) {
        const my = issue++;
        lanes++;
        const myGen = gen;
        grab(this.d, 1200, this.src)
          .then((b) => { lanes--; if (b) this.miss = 0; else this.miss++; if (myGen !== gen) return; pend.set(my, b || null); flush(); })
          .catch(() => { lanes--; this.miss++; if (myGen !== gen) return; pend.set(my, null); flush(); });
      }
      await sleep(gap);                           // phát lệnh đúng nhịp FPS, không dồn
    }
    this.pulling = false;
  }

  addClient(c) {
    c.ready = false;
    this.clients.add(c);
    this.offAt = 0;
    this.start();
    /* Khách mới cần khung mốc mới xem được. Với ffmpeg qua ống, cách duy nhất ép khung mốc là khởi
       động lại tiến trình — nhưng bộ mã hoá DÙNG CHUNG: khởi động lại là MỌI khách đang xem cùng nhận
       lại khung mốc ~119 KB và chịu một nhịp khựng. Trước đây cứ có người vào là giết ffmpeg vô điều
       kiện; nhiều khách vào/ra hoặc đổi mức nét liên tục thành bão khởi động lại.
       Nay chỉ ép khi: (a) không ai khác đang xem — chẳng ai bị ảnh hưởng; hoặc (b) khung mốc tự nhiên
       kế tiếp còn xa hơn KEY_WAIT_MAX. Còn gần thì đợi: khách vẫn thấy ảnh tĩnh (poster) bên dưới.
       requestKey() có khoá 1,2s + cờ restarting -> nhiều người vào dồn dập cũng chỉ tốn 1 lần. */
    if (this.proc && this.lastKeyAt) {
      const gopMs = ((this.prof.gop || GOP) / FPS) * 1000;
      // Hồ sơ intra-refresh không có khung mốc định kỳ -> người mới vào luôn phải xin (requestKey tự khoá 1,2s)
      const untilNext = this.prof.ir ? Infinity : gopMs - (Date.now() - this.lastKeyAt);
      if (this.clients.size === 1 || untilNext > KEY_WAIT_MAX) this.requestKey();
    }
    // Cho thấy hình NGAY bằng 1 ảnh tĩnh, khỏi ngồi nhìn màn trống tới khi có khung mốc.
    if (!c.onPoster) return;
    /* Ảnh tĩnh NHỎ (~12 KB) thay vì ảnh nguồn của bộ mã hoá (60–90 KB). Đo trong Chrome thật trên đường
       40 KB/s: ảnh to chắn trước khung mốc, khách chờ 14 giây mới thấy hình. Ảnh này chỉ để "có hình ngay",
       nét thật tới ngay sau bằng khung mốc. */
    grab(this.d, 1500, POSTER_SRC).then((b) => {
      if (b && this.clients.has(c)) { try { c.onPoster(b); } catch (_) {} }
    }).catch(() => {});
  }

  /** Xin một khung mốc NGAY (dùng khi người xem bị nghẽn phải phát lại từ đầu).
      Không có hàm này thì họ phải chờ tới khung mốc kế tiếp — tới 5 giây không thấy gì. */
  /** @returns {boolean} true = đã khởi động lại; false = bị khoá (vừa có mốc / đang khởi động lại), gọi lại sau. */
  requestKey() {
    if (!this.proc || this.restarting) return false;
    if (Date.now() - this.lastKeyAt < 1200) return false; // vừa có khung mốc rồi, khỏi
    this.restarting = true;
    try { this.proc.stdin.end(); } catch (_) {}
    try { this.proc.kill('SIGKILL'); } catch (_) {}
    return true;
  }

  removeClient(c) { this.clients.delete(c); if (!this.clients.size) this.offAt = Date.now(); }

  stop() {
    if (this.stopped) return;
    this.stopped = true;
    if (this.proc) { const p = this.proc; this.proc = null; try { p.stdin.end(); } catch (_) {} try { p.kill('SIGKILL'); } catch (_) {} }
    encoders.delete(this.d.id + ':' + this.profKey);
    // Còn người xem mà phải tắt (ffmpeg hỏng liên tiếp / tắt server) -> báo để họ tự rơi về đường ảnh rời
    const cs = [...this.clients]; this.clients.clear();
    for (const c of cs) { if (typeof c.onStop === 'function') { try { c.onStop(this); } catch (_) {} } }
  }
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

/** Lấy (hoặc tạo) bộ mã hoá dùng chung của một máy. */
function forDevice(device, profKey) {
  if (!FFMPEG) return null;
  profKey = PROFILES[profKey] ? profKey : DEFAULT_PROFILE;
  const key = device.id + ':' + profKey;
  let e = encoders.get(key);
  if (!e || e.stopped) {
    // Đếm số bộ ĐANG phục vụ; vượt trần thì trả null -> gọi bên ngoài tự lui về ảnh rời
    let live = 0;
    for (const x of encoders.values()) if (!x.stopped && x.clients.size) live++;
    if (live >= MAX_ENCODERS) return null;
    e = new Encoder(device, profKey); encoders.set(key, e);
  }
  else e.d = device;
  return e;
}

function stats() {
  return [...encoders.values()].map((e) => ({ id: e.d.id, profile: e.profKey, viewers: e.clients.size, on: !!e.proc }));
}

/* ===== DỌN TIẾN TRÌNH CON =====
   Trên Windows, tiến trình con KHÔNG chết theo cha. PM2 khởi động lại (rất thường xuyên khi
   bật chế độ theo dõi file) là bỏ lại ffmpeg mồ côi: mỗi cái 18 MB + vẫn ăn CPU, tích tụ mãi.
   Đã kiểm chứng: khởi động lại xong vẫn còn 1 tiến trình với cha là PID đã chết.
   Hai lớp phòng: bắt tín hiệu tắt để tự dọn, và quét mồ côi lúc khởi động. */
function stopAll() { for (const e of [...encoders.values()]) e.stop(); }
process.on('exit', stopAll);
['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK'].forEach((sig) => {
  try { process.on(sig, () => { stopAll(); process.exit(0); }); } catch (_) {}
});
process.on('beforeExit', stopAll);

/** Quét và diệt ffmpeg mồ côi của các lần chạy TRƯỚC (cha khác tiến trình hiện tại).
 *  Chỉ diệt đúng tiến trình do file này sinh ra — nhận dạng bằng chuỗi tham số riêng,
 *  không đụng tới ffmpeg người dùng đang chạy việc khác. */
function sweepOrphans() {
  if (process.platform !== 'win32') return;
  const { execFile } = require('child_process');
  // Dùng execFile (truyền thẳng tham số, KHÔNG qua shell) — đưa qua shell thì dấu nháy kép
  // lồng nhau làm đứt chuỗi lệnh và quét không chạy (đã dính).
  // Tránh -Filter vì nó cần nháy kép; lọc bằng Where-Object với nháy đơn là đủ.
  const ps = [
    "Get-CimInstance Win32_Process |",
    "Where-Object { $_.Name -eq 'ffmpeg.exe'",
    "  -and $_.CommandLine -like '*image2pipe*'",
    "  -and $_.CommandLine -like '*sliced-threads=0*'",
    "  -and $_.ParentProcessId -ne " + process.pid + " } |",
    "ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue; $_.ProcessId }",
  ].join(' ');
  execFile('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: 20000 }, (err, out) => {
    const n = String(out || '').trim().split(/s+/).filter(Boolean).length;
    if (n) { try { require('./logger').info('h264_sweep', { message: 'da don ' + n + ' tien trinh ffmpeg mo coi tu lan chay truoc' }); } catch (_) {} }
  });
}
setTimeout(sweepOrphans, 3000).unref();     // để server lên hẳn rồi mới quét

module.exports = { forDevice, available, stats, FPS, PROFILES, DEFAULT_PROFILE };
