/**
 * services/xtouch/xtouch-client.js
 * -----------------------------------------------------------------------------
 * XTouchClient — lớp TRANSPORT THẬT tới TouchSprite/XXTouch ("xtouch").
 * CHỈ gói các endpoint ĐÃ xác nhận trong project (không bịa). Tái dùng:
 *   - services/device-lua.js  (writeClipboard, runLua, stopLua, typeText)
 *   - services/xvc-proxy.js   (adminSnapshot)
 * Cổng: http_port (46952) cho HTTP · ws_port (46968) proto "RC" cho điều khiển.
 */
'use strict';

const http = require('http');
const deviceLua = require('../device-lua');
const xvc = require('../xvc-proxy');
let WS = null; try { WS = require('ws'); } catch (_) {}

function port(d) { return d.http_port || d.port || 46952; }

/** HTTP request thô tới phone. Trả { status, body:Buffer }. */
function httpReq(d, method, path, body, headers, timeoutMs) {
  return new Promise((resolve, reject) => {
    const data = body == null ? null : (Buffer.isBuffer(body) ? body : Buffer.from(String(body)));
    const opts = { host: d.host, port: port(d), path, method, headers: Object.assign({ Connection: 'close' }, headers || {}) };
    if (data) opts.headers['Content-Length'] = data.length;
    const req = http.request(opts, (r) => {
      const chunks = []; r.on('data', (c) => chunks.push(c));
      r.on('error', reject);
      r.on('end', () => resolve({ status: r.statusCode || 0, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.setTimeout(timeoutMs || 6000, () => req.destroy(new Error('DEVICE_TIMEOUT')));
    if (data) req.write(data);
    req.end();
  });
}

/* ---------- Các thao tác THẬT (đã xác nhận) ---------- */

/** Ảnh màn hình hiện tại (GET /snapshot) — tái dùng adminSnapshot của xvc-proxy. */
async function snapshot(d, q) { return xvc.adminSnapshot(d, q || {}); } // { status, headers, buf }

/** Thông tin thiết bị (POST /deviceinfo) -> object data (hướng màn, iOS, model, pin, tsversion…). */
async function deviceInfo(d) {
  const r = await httpReq(d, 'POST', '/deviceinfo', '', {}, 5000);
  let j = {}; try { j = JSON.parse(r.body.toString('utf8')); } catch (_) {}
  return j && j.data ? j.data : null;
}

/**
 * TRẠNG THÁI SCRIPT trên máy (GET /is_running).
 *   { running:true }  -> đang có script chạy (slot bận)
 *   runtimeError      -> lỗi Lua của LẦN CHẠY GẦN NHẤT (máy giữ lại, không tự xoá)
 * Dùng để: (a) chờ máy rảnh trước khi bắn lệnh, (b) biết Lua có lỗi thật hay không.
 */
async function scriptState(d, timeoutMs) {
  const r = await httpReq(d, 'GET', '/is_running', null, {}, timeoutMs || 4000);
  let j = {}; try { j = JSON.parse(r.body.toString('utf8')); } catch (_) {}
  const data = j.data || {};
  return { running: j.code === 3, runtimeError: data.runtime_error || null, paused: !!data.is_script_paused };
}

/** Chờ máy RẢNH slot script. Trả true nếu rảnh, false nếu hết giờ vẫn bận. */
async function waitIdle(d, maxMs) {
  const end = Date.now() + (maxMs || 1200);
  for (;;) {
    let st = null; try { st = await scriptState(d, 2500); } catch (_) { return true; } // không hỏi được -> cứ thử bắn
    if (!st.running) return true;
    if (Date.now() >= end) return false;
    await new Promise((s) => setTimeout(s, 150));
  }
}

/**
 * Chạy 1 đoạn Lua NGẮN và BIẾT CHẮC nó chạy được hay không.
 * /spawn chỉ báo "đã phóng script", Lua lỗi giữa chừng vẫn trả code 0 -> lệnh báo THÀNH CÔNG GIẢ
 * (ví dụ gps.fake đã bị firmware gỡ mà UI vẫn báo OK). Ở đây bọc pcall rồi ném lỗi kèm một
 * NHÃN NGẪU NHIÊN; đọc /is_running thấy nhãn đó trong runtime_error nghĩa là ĐÚNG lần chạy này lỗi
 * (không nhầm với lỗi cũ máy còn giữ). Không đụng clipboard nên không phá dữ liệu của khách.
 * Trả true nếu chạy trót lọt; ném Error (code DEVICE_ERROR/BUSY) nếu không.
 */
async function luaChecked(d, lua, settleMs) {
  const tag = 'XTC' + Math.floor(Date.now() % 1e6) + Math.floor(Math.random() * 1000);
  const wrapped = 'local ok,err=pcall(function() ' + lua + ' end) if not ok then error("' + tag + '|"..tostring(err),0) end';
  // Máy chỉ có 1 SLOT script: bấm 2 nút liên tiếp thì nút sau đụng đúng lúc Lua trước chưa xong
  // -> trước đây báo "đang bận" oan. Giờ CHỜ máy rảnh rồi mới bắn, và thử lại vài nhịp.
  // Tổng thời gian chờ phải NHỎ HƠN timeout 8s của CommandManager, nếu không lệnh sẽ bị
  // báo 'Thiết bị không phản hồi' (sai bản chất) thay vì 'máy đang chạy script'.
  let r = null;
  const budget = [1200, 1400, 900];
  for (let i = 0; i < budget.length; i++) {
    await waitIdle(d, budget[i]);
    r = await spawn(d, wrapped, 5000);
    if (r.code !== 3) break;
    await new Promise((s2) => setTimeout(s2, 200));
  }
  if (r.code === 3) { const e = new Error('Máy đang chạy script khác — Dừng script rồi thử lại'); e.code = 'BUSY'; throw e; }
  if (r.code !== 0) { const e = new Error('Không chạy được Lua (code ' + r.code + ')'); e.code = 'DEVICE_ERROR'; throw e; }
  await new Promise((s) => setTimeout(s, settleMs || 320));
  let st = null; try { st = await scriptState(d, 3000); } catch (_) { return true; }
  const err = st.runtimeError || '';
  if (err.indexOf(tag) >= 0) {
    // Script Lua CRASH vẫn CHIẾM SLOT của máy (máy đứng đó hiện lỗi) -> mọi lệnh sau đó
    // báo "đang bận" oan. Đây là script của CHÍNH TA và nó đã chết -> dọn ngay, an toàn.
    try { await recycle(d); } catch (_) {}
    let msg = err.slice(err.indexOf(tag) + tag.length + 1).replace(/^[string[^]]*]:d+:s*/, '').trim();
    const e = new Error(msg || 'Lua báo lỗi'); e.code = 'DEVICE_ERROR'; throw e;
  }
  return true;
}

/** Kích thước màn THẬT của máy (deviceinfo.width/height) — nhớ lại để khỏi hỏi mỗi lần chạm. */
const _sizeCache = new Map();
async function screenSize(d) {
  const key = d.host + ':' + port(d);
  const hit = _sizeCache.get(key);
  if (hit && Date.now() - hit.t < 10 * 60 * 1000) return hit.v;
  const i = await deviceInfo(d);
  const v = { w: Number(i && i.width) || 0, h: Number(i && i.height) || 0 };
  if (v.w && v.h) _sizeCache.set(key, { t: Date.now(), v });
  return v;
}

/**
 * CHẠM qua HTTP (POST /api/touch/down|move|up|tap) — cổng 46952.
 * Vì sao cần: kênh WebSocket điều khiển (cổng 46968) ĐÓNG trên phần lớn máy
 * (đo thực tế: chỉ 4/31 máy mở) -> vuốt/chạm chết. Cổng HTTP thì mở 31/31.
 * Toạ độ tính theo PIXEL màn gốc (chiều dọc).
 */
async function touchAt(d, kind, finger, x, y, timeoutMs) {
  const path = '/api/touch/' + kind;
  const body = kind === 'up' ? { finger } : { finger, x: Math.round(x), y: Math.round(y) };
  const r = await httpReq(d, 'POST', path, JSON.stringify(body), { 'Content-Type': 'application/json' }, timeoutMs || 4000);
  if (r.status !== 204 && r.status !== 200) { const e = new Error('touch ' + kind + ' HTTP ' + r.status); e.code = 'DEVICE_ERROR'; throw e; }
  return true;
}

/** Chạy Lua thô (POST /spawn) -> { code, message }. code:0 ok, code:3 bận. */
async function spawn(d, luaCode, timeoutMs) {
  const r = await httpReq(d, 'POST', '/spawn', Buffer.from(String(luaCode == null ? '' : luaCode), 'utf8'), { 'Content-Type': 'text/plain' }, timeoutMs || 8000);
  let j = {}; try { j = JSON.parse(r.body.toString('utf8')); } catch (_) {}
  return { code: j.code, message: j.message, status: r.status };
}

/** Dừng script đang chạy (POST /recycle). */
async function recycle(d) { return deviceLua.stopLua(d); } // 'ok' | 'fail'

/** Ghi clipboard (POST /api/pasteboard/write). */
async function clipboardWrite(d, text) { return deviceLua.writeClipboard(d, text); }

/** Đọc clipboard (GET /api/pasteboard/read). */
async function clipboardRead(d) {
  const r = await httpReq(d, 'GET', '/api/pasteboard/read', null, {}, 4000);
  return r.body.toString('utf8');
}

/** Gõ text vào ô đang focus (Lua sys.input_text qua clipboard) — tái dùng device-lua.typeText. */
async function typeText(d, text) { return deviceLua.typeText(d, text); } // 'ok' | 'clipboard'

/**
 * Chạy Lua rồi ĐỌC KẾT QUẢ qua clipboard (pattern đã dùng khi dò app.bundles).
 * luaThatWritesClipboard: đoạn Lua tự pasteboard.write(kết_quả). Trả string clipboard.
 */
async function spawnRead(d, luaThatWritesClipboard, waitMs) {
  const r = await spawn(d, luaThatWritesClipboard, 8000);
  if (r.code === 3) throw Object.assign(new Error('Thiết bị đang chạy script khác'), { code: 'BUSY' });
  await new Promise((s) => setTimeout(s, waitMs || 700));
  return clipboardRead(d);
}

/**
 * Bấm 1 PHÍM CỨNG qua HTTP: POST /api/key/press {"code":"HOME"} -> 204.
 * Hơn hẳn đường WebSocket RC (cổng 46968): cổng đó NHIỀU MÁY KHÔNG MỞ (đã đo: chỉ 1/6 máy
 * mở, số còn lại ECONNREFUSED/timeout) nên nút Home trước đây luôn lỗi. Route này nằm trên
 * cổng HTTP 46952 vốn luôn mở, và KHÔNG chiếm slot script -> máy đang chạy Lua vẫn bấm được.
 * Router trên máy tự đổi "HOME" -> "HOMEBUTTON".
 * Trả { ok, status }. ok=true khi 2xx.
 */
async function keyPress(d, code, timeoutMs) {
  const r = await httpReq(d, 'POST', '/api/key/press', JSON.stringify({ code: String(code || '') }), { 'Content-Type': 'application/json' }, timeoutMs || 5000);
  return { ok: r.status >= 200 && r.status < 300, status: r.status, body: r.body.toString('utf8').slice(0, 200) };
}

/** Gửi 1 lệnh RC (home/…) qua WebSocket "RC" trực tiếp tới phone (dùng cho lệnh 1 phát). */
function rcSend(d, msg, timeoutMs) {
  return new Promise((resolve, reject) => {
    if (!WS) return reject(new Error('WS_UNAVAILABLE'));
    let done = false; const fin = (err) => { if (done) return; done = true; try { ws.close(); } catch (_) {} err ? reject(err) : resolve(true); };
    const ws = new WS('ws://' + d.host + ':' + (d.ws_port || 46968), 'RC');
    const to = setTimeout(() => fin(new Error('RC_TIMEOUT')), timeoutMs || 4000);
    ws.on('open', () => { try { ws.send(JSON.stringify(msg)); } catch (e) {} setTimeout(() => { clearTimeout(to); fin(null); }, 120); });
    ws.on('error', (e) => { clearTimeout(to); fin(e); });
  });
}

/** Encode buffer -> chuỗi Lua "..." AN TOÀN 100%: printable ASCII giữ nguyên, ký tự đặc biệt/UTF-8 -> \ddd (3 số). */
function luaBytes(buf) {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(String(buf == null ? '' : buf));
  let s = '"';
  for (let i = 0; i < b.length; i++) {
    const c = b[i];
    if (c === 0x5C) s += '\\\\';                 // backslash
    else if (c === 0x22) s += '\\"';             // quote
    else if (c >= 0x20 && c < 0x7F) s += String.fromCharCode(c);
    else s += '\\' + String(c).padStart(3, '0'); // \ddd (3 số -> không dính số kế)
  }
  return s + '"';
}

/**
 * Ghi 1 file .lua LÊN PHONE bằng Lua io.open (qua /spawn) — nội dung an toàn (escape \ddd),
 * thử vài đường dẫn kho scripts. Trả spawn code (0 = đã chạy ghi, 3 = máy bận).
 * Việc XÁC MINH file nằm đúng chỗ do adapter làm (re-select /api/script/selected).
 */
async function writeScriptFile(d, name, contentBuf) {
  const nm = String(name || '').replace(/["\\]/g, '');
  const lua =
    'local d=' + luaBytes(contentBuf) + '\n' +
    'local n="' + nm + '"\n' +
    'for _,p in ipairs({"lua/scripts/"..n, n, "scripts/"..n, "lua/"..n}) do\n' +
    '  pcall(function() local f=io.open(p,"wb"); if f then f:write(d); f:close() end end)\n' +
    'end';
  const r = await spawn(d, lua, 8000);
  return r.code;
}

/**
 * Gửi 1 file .lua LÊN PHONE qua API FILE (raw body) — KHÔNG dùng /spawn nên GHI ĐƯỢC
 * CẢ KHI MÁY ĐANG CHẠY SCRIPT (đã xác minh trên máy thật: đang bận /spawn trả code 3,
 * PUT /api/file vẫn trả 204 và md5 khớp).
 * Route THẬT của XXTouch Elite: PUT /api/file?path=<rel>  (rel tính từ /var/mobile/Media/1ferver).
 * Trả true nếu endpoint nhận (2xx). Việc XÁC MINH nội dung do fileMd5 làm.
 */
async function uploadFile(d, name, contentBuf) {
  const raw = Buffer.isBuffer(contentBuf) ? contentBuf : Buffer.from(String(contentBuf == null ? '' : contentBuf));
  const nm = String(name || '');
  const tries = [
    'lua/scripts/' + nm,   // kho scripts thật (đường đi chuẩn)
    nm,                    // bản Elite cũ: path đã tính sẵn trong scripts
  ];
  for (const rel of tries) {
    try { const r = await httpReq(d, 'PUT', '/api/file?path=' + encodeURIComponent(rel), raw, {}, 15000); if (r.status >= 200 && r.status < 300) return true; } catch (_) {}
  }
  return false;
}

/**
 * MD5 của 1 file trên phone (GET /api/file/md5?path=…) — dùng để XÁC MINH file đã gửi
 * đúng nội dung. Không đụng gì tới script đang chạy, không đổi 'file đang chọn'.
 * Trả hex string, hoặc null nếu máy không có file / route không hỗ trợ.
 */
async function fileMd5(d, name) {
  const nm = String(name || '');
  for (const rel of ['lua/scripts/' + nm, nm]) {
    try {
      const r = await httpReq(d, 'GET', '/api/file/md5?path=' + encodeURIComponent(rel), null, {}, 8000);
      const t = r.body.toString('utf8').trim();
      if (r.status === 200 && /^[0-9a-f]{32}$/i.test(t)) return t.toLowerCase();
    } catch (_) {}
  }
  return null;
}

/** Xoá 1 file .lua trên phone (DELETE /api/file?path=…). Trả true nếu 2xx. */
async function deleteScriptFile(d, name) {
  const nm = String(name || '');
  try { const r = await httpReq(d, 'DELETE', '/api/file?path=' + encodeURIComponent('lua/scripts/' + nm), null, {}, 8000); return r.status >= 200 && r.status < 300; }
  catch (_) { return false; }
}

module.exports = { httpReq, snapshot, deviceInfo, spawn, spawnRead, recycle, clipboardWrite, clipboardRead, typeText, rcSend, keyPress, writeScriptFile, uploadFile, fileMd5, deleteScriptFile,
  scriptState, waitIdle, luaChecked, screenSize, touchAt };
