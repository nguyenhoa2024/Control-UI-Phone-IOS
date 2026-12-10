/**
 * modules/device-proxy/dispatcher.js
 * -----------------------------------------------------------------------------
 * Proxy Task Queue -> Phone.
 * XTouch chỉ chạy MỘT script mỗi lúc, nên agent KHÔNG chạy nền thường trực. Thay vào đó:
 *   mỗi vài giây, với task PENDING của device ONLINE:
 *     1) hỏi XTouch /is_running — nếu máy đang chạy script khác -> CHỜ (tuyệt đối không dừng script người dùng)
 *     2) máy rảnh -> POST /spawn agent.lua (ONESHOT, có Device Token) -> task DISPATCHED
 *   agent tự lấy task bằng token, chạy, gửi kết quả, rồi thoát (trả slot script).
 * Device offline -> task nằm yên trong CSDL tới khi online lại. Server restart -> tiếp tục từ CSDL.
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const store = require('./store');
const svc = require('./service');

const { db } = store;
const AGENT_TPL = path.join(__dirname, 'agent', 'agent.lua');
let timer = null;
let busy = false;
const lastBusyLog = new Map(); // task_id -> ts (chống spam log "máy bận")

function xreq(host, port, method, p, body, timeoutMs) {
  return new Promise((resolve) => {
    const headers = { Connection: 'close' };
    if (body) { headers['Content-Type'] = 'text/plain'; headers['Content-Length'] = Buffer.byteLength(body); }
    const req = http.request({ host, port, path: p, method, headers }, (r) => {
      const chunks = [];
      r.on('data', (c) => chunks.push(c));
      r.on('end', () => {
        let j = null; try { j = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch (_) {}
        resolve({ status: r.statusCode, json: j });
      });
      r.on('error', () => resolve({ status: 0, json: null }));
    });
    req.on('error', () => resolve({ status: 0, json: null }));
    req.setTimeout(timeoutMs || 6000, () => req.destroy());
    if (body) req.write(body);
    req.end();
  });
}

function luaStr(s) {
  const v = String(s);
  if (!/^[\x20-\x7e]*$/.test(v) || /["\\]/.test(v)) throw new Error('Giá trị không an toàn để nhúng vào Lua');
  return v;
}

/** Render agent.lua cho 1 device. mode = ONESHOT | LOOP */
async function renderAgent(deviceId, mode) {
  const s = await svc.getSettings();
  const token = await svc.ensureToken(deviceId);
  return fs.readFileSync(AGENT_TPL, 'utf8')
    .replace('__SERVER_URL__', luaStr(s.effectiveServerUrl))
    .replace('__DEVICE_ID__', luaStr(String(deviceId)))
    .replace('__DEVICE_TOKEN__', luaStr(token))
    .replace('__MODE__', mode === 'LOOP' ? 'LOOP' : 'ONESHOT')
    .replace('__POLL_SECONDS__', String(Number(s.pollSeconds) || 10))
    .replace('__TIMEOUT_SECONDS__', String(Number(s.requestTimeoutSec) || 15));
}

async function dispatchOne(t) {
  const dev = await svc.getDevice(t.device_id);
  if (!dev || !dev.enabled || dev.status !== 'online' || dev.screen_type !== 'xxxviewcontrol') return;
  const port = dev.http_port || 46952;
  const st = await xreq(dev.host, port, 'POST', '/is_running', null, 4000);
  if (!st.json) return; // không hỏi được -> lần sau
  if (st.json.code !== 0) {
    const last = lastBusyLog.get(t.id) || 0;
    if (Date.now() - last > 5 * 60 * 1000) {
      lastBusyLog.set(t.id, Date.now());
      await store.log(t.id, t.device_id, 'device_busy', 'XTouch đang chạy script khác — chờ máy rảnh (không dừng script đang chạy).', 'warn');
    }
    return;
  }
  // Đánh dấu DISPATCHED TRƯỚC khi spawn (nguyên tử) để không spawn 2 lần.
  const now = Date.now();
  const r = await db.run(`UPDATE device_proxy_tasks SET status='DISPATCHED', dispatched_at=?, attempts=attempts+1, updated_at=? WHERE id=? AND status='PENDING'`, [now, now, t.id]);
  if (r.changes !== 1) return;
  let code;
  try { code = await renderAgent(t.device_id, 'ONESHOT'); } catch (e) {
    await db.run(`UPDATE device_proxy_tasks SET status='PENDING', updated_at=? WHERE id=? AND status='DISPATCHED'`, [Date.now(), t.id]);
    await store.log(t.id, t.device_id, 'dispatch_error', e.message, 'error');
    return;
  }
  const sp = await xreq(dev.host, port, 'POST', '/spawn', code, 8000);
  if (sp.json && sp.json.code === 0) {
    lastBusyLog.delete(t.id);
    await store.log(t.id, t.device_id, 'dispatched', `Đã gửi XTouch Agent tới ${dev.name} (lần ${t.attempts + 1}/${t.max_attempts})`);
  } else {
    // spawn hỏng (máy vừa bận/lỗi) -> trả về PENDING, không tính lượt
    await db.run(`UPDATE device_proxy_tasks SET status='PENDING', attempts=attempts-1, updated_at=? WHERE id=? AND status='DISPATCHED'`, [Date.now(), t.id]);
    await store.log(t.id, t.device_id, 'dispatch_retry', `Spawn agent chưa được (http ${sp.status}, code ${sp.json && sp.json.code}) — sẽ thử lại`, 'warn');
  }
}

async function tick() {
  if (busy) return;
  busy = true;
  try {
    await svc.sweepTimeouts();
    const s = await svc.getSettings();
    if (s.dispatchEnabled !== '1') return;
    const tasks = await db.all(`SELECT * FROM device_proxy_tasks WHERE status='PENDING' ORDER BY id LIMIT 20`);
    // Mỗi device tối đa 1 task active (ràng buộc CSDL) -> chạy song song theo device an toàn.
    await Promise.all(tasks.map((t) => dispatchOne(t).catch(() => {})));
  } catch (_) { /* không làm sập server */ } finally { busy = false; }
}

function start(intervalMs = 4000) {
  if (timer) return;
  timer = setInterval(tick, intervalMs);
  if (timer.unref) timer.unref();
}
function stop() { if (timer) clearInterval(timer); timer = null; }

module.exports = { start, stop, tick, renderAgent };
