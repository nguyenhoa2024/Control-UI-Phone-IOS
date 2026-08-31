/**
 * services/device-lua.js
 * -----------------------------------------------------------------------------
 * GÕ TEXT tới phone bằng key.send_text — CHUẨN XXTouch: POST /spawn chạy Lua trên phone
 * (tài liệu OpenAPI XXTouch/XXTouchNG). key.send_text gõ THẲNG vào ô đang focus, không cần dán.
 * Nếu phone đang chạy script khác (code 3) -> fallback ghi CLIPBOARD để dán tay.
 *
 * BẢO MẬT: client CHỈ gửi TEXT; server tự dựng lệnh key.send_text (không cho chạy Lua tuỳ ý).
 */
'use strict';

const http = require('http');

function httpReq(host, port, method, pathStr, body, headers, timeoutMs) {
  return new Promise((resolve, reject) => {
    const opts = { host, port, path: pathStr, method, headers: Object.assign({ Connection: 'close' }, headers || {}) };
    if (body) opts.headers['Content-Length'] = Buffer.byteLength(body);
    const req = http.request(opts, (r) => {
      const chunks = [];
      r.on('data', (c) => chunks.push(c));
      r.on('error', reject);
      r.on('end', () => resolve({ status: r.statusCode || 0, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.setTimeout(timeoutMs || 6000, () => req.destroy(new Error('TIMEOUT')));
    if (body) req.write(body);
    req.end();
  });
}

/** Ghi TEXT vào clipboard phone (giữ nguyên UTF-8 tiếng Việt). */
async function writeClipboard(d, text) {
  const port = d.http_port || d.port || 46952;
  const body = Buffer.from(JSON.stringify({ uti: 'public.plain-text', data: String(text == null ? '' : text) }), 'utf8');
  const r = await httpReq(d.host, port, 'POST', '/api/pasteboard/write', body, { 'Content-Type': 'application/json' }, 4000);
  if (r.status >= 200 && r.status < 300) return true;
  throw new Error('HTTP ' + r.status);
}

// Lua: đọc clipboard rồi CHÈN text vào ô đang focus. sys.input_text hỗ trợ UNICODE (tiếng Việt);
// key.send_text (giả lập phím) chỉ chuẩn với ASCII -> ưu tiên sys.input_text.
const LUA_INPUT_FROM_CLIP = 'local t = (pasteboard and pasteboard.read and pasteboard.read()) or ""\n' +
  'if sys and sys.input_text then sys.input_text(t)\n' +
  'elseif key and key.send_text then key.send_text(t, 20) end';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Gõ text vào phone (ô đang focus) — MỌI NGÔN NGỮ (Unicode). Trả 'ok' (chèn thẳng) | 'clipboard' (bận, đã chép). */
async function typeText(d, text) {
  const port = d.http_port || d.port || 46952;
  await writeClipboard(d, text);                              // chép UTF-8 vào clipboard (chuẩn mọi ngôn ngữ)
  for (let attempt = 0; attempt < 2; attempt++) {
    let r;
    try { r = await httpReq(d.host, port, 'POST', '/spawn', Buffer.from(LUA_INPUT_FROM_CLIP, 'utf8'), { 'Content-Type': 'text/plain' }, 6000); }
    catch (e) { return 'clipboard'; }                         // không spawn được -> clipboard đã set (dán tay)
    let j = {}; try { j = JSON.parse(r.body.toString('utf8')); } catch (_) {}
    if (j.code === 0) return 'ok';                            // đã chèn text (sys.input_text, Unicode)
    if (j.code === 3 && attempt === 0) { await sleep(450); continue; } // script trước chưa xong -> chờ rồi thử lại
    return 'clipboard';                                       // vẫn bận/endpoint khác -> clipboard đã set, dán tay
  }
  return 'clipboard';
}

/** Chạy Lua tuỳ ý trên phone (ADMIN) — POST /spawn (text/plain). Trả 'ok' | 'busy' | 'fail'. */
async function runLua(d, code) {
  const port = d.http_port || d.port || 46952;
  const body = Buffer.from(String(code == null ? '' : code), 'utf8');
  const once = async () => {
    let r; try { r = await httpReq(d.host, port, 'POST', '/spawn', body, { 'Content-Type': 'text/plain' }, 8000); } catch (e) { return 'fail'; }
    let j = {}; try { j = JSON.parse(r.body.toString('utf8')); } catch (_) {}
    if (j.code === 0) return 'ok';        // script đã khởi chạy
    if (j.code === 3) return 'busy';      // slot script đang bận
    return 'fail';
  };
  let m = await once();
  if (m === 'busy') { await stopLua(d); await sleep(450); m = await once(); } // slot kẹt/script cũ -> DỪNG rồi chạy lại (khỏi "busy" giả)
  return m;
}

/**
 * Dừng script đang chạy trên phone. Máy có thể là XXTouch Elite (script chạy bằng
 * /api/script/run -> phải /api/script/stop) HOẶC classic (/spawn -> /recycle).
 * Gọi CẢ HAI để chắc chắn giải phóng slot script (endpoint nào không có -> bỏ qua).
 */
async function stopLua(d) {
  const port = d.http_port || d.port || 46952;
  let ok = false;
  try { const r = await httpReq(d.host, port, 'POST', '/api/script/stop', null, {}, 5000); if (r.status >= 200 && r.status < 300) ok = true; } catch (_) {}
  try { const r = await httpReq(d.host, port, 'POST', '/recycle', null, {}, 6000); if (r.status >= 200 && r.status < 300) ok = true; } catch (_) {}
  return ok ? 'ok' : 'fail';
}

module.exports = { typeText, writeClipboard, runLua, stopLua };
