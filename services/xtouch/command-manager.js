/**
 * services/xtouch/command-manager.js
 * -----------------------------------------------------------------------------
 * DeviceCommandManager — điều phối: queue + concurrency + retry + timeout,
 * bỏ device offline, chuẩn hoá CommandResult. KHÔNG biết endpoint (adapter lo).
 * 1 device lỗi KHÔNG làm dừng device khác.
 */
'use strict';

const models = require('../../database/models');
const adapter = require('./xtouch-adapter');
const registry = require('./command-registry');

const NO_RETRY = new Set(['UNSUPPORTED', 'UNKNOWN_COMMAND', 'INVALID_PAYLOAD', 'NOT_FOUND', 'OFFLINE', 'BUSY']);

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => { const e = new Error('Thiết bị không phản hồi'); e.code = 'TIMEOUT'; reject(e); }, ms);
    promise.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

async function runOne(commandId, device, payload, opts) {
  const start = Date.now();
  const base = { deviceId: device.id, host: device.host, command: commandId };
  let attempt = 0, lastErr = null;
  const maxTry = 1 + Math.max(0, opts.retry || 0);
  while (attempt < maxTry) {
    attempt++;
    try {
      const out = await withTimeout(adapter.run(commandId, device, payload), opts.timeout || 8000);
      return Object.assign(base, { status: 'success', duration: Date.now() - start, attempt, data: (out && out.data) || {}, error: null });
    } catch (e) {
      lastErr = e;
      const code = (e && e.code) || 'ERROR';
      if (NO_RETRY.has(code) || attempt >= maxTry) break; // lỗi chắc chắn / hết lượt -> dừng retry
      await new Promise((s) => setTimeout(s, 250 * attempt));
    }
  }
  return Object.assign(base, { status: (lastErr && lastErr.code === 'TIMEOUT') ? 'timeout' : 'error', duration: Date.now() - start, attempt, data: null, error: { code: (lastErr && lastErr.code) || 'ERROR', message: (lastErr && lastErr.message) || 'Lỗi' } });
}

/**
 * execute({ commandId, deviceIds, payload, concurrency, retry, timeout }) -> { ok, command, results[] }
 * Bỏ qua device offline (status !== 'online') -> result 'skipped'.
 */
async function execute(o) {
  const commandId = o.commandId;
  const cmd = registry.get(commandId);
  if (!cmd) { const e = new Error('Lệnh không hợp lệ'); e.code = 'UNKNOWN_COMMAND'; throw e; }
  if (!cmd.supported) { const e = new Error('Lệnh chưa được hỗ trợ'); e.code = 'UNSUPPORTED'; throw e; }

  const ids = Array.isArray(o.deviceIds) ? o.deviceIds.slice(0, 1000) : [];
  const conc = Math.min(50, Math.max(1, Number(o.concurrency) || 10));
  const opts = { retry: Math.min(3, Math.max(0, Number(o.retry) || 0)), timeout: Math.min(30000, Math.max(1000, Number(o.timeout) || cmd.timeout || 8000)) }; // cmd.timeout: lệnh chậm tự khai (vd bật/tắt định vị)
  const payload = o.payload || {};

  // Nạp device + lọc: chỉ view control; offline -> skipped ngay (không gửi lệnh vô ích)
  const tasks = [];
  const results = [];
  for (const ref of ids) {
    const d = await models.resolveDevice(ref);
    if (!d || d.screen_type !== 'xxxviewcontrol') { results.push({ deviceId: ref, command: commandId, status: 'skipped', error: { code: 'NOT_FOUND', message: 'Không tìm thấy máy' } }); continue; }
    if (!d.enabled) { results.push({ deviceId: d.id, host: d.host, command: commandId, status: 'skipped', error: { code: 'DISABLED', message: 'Máy đã tắt' } }); continue; }
    if (d.status !== 'online') { results.push({ deviceId: d.id, host: d.host, command: commandId, status: 'skipped', error: { code: 'OFFLINE', message: 'Máy offline' } }); continue; }
    tasks.push(d);
  }

  // Queue theo concurrency
  let idx = 0;
  async function worker() { while (idx < tasks.length) { const d = tasks[idx++]; results.push(await runOne(commandId, d, payload, opts)); } }
  await Promise.all(Array.from({ length: Math.min(conc, tasks.length) }, worker));

  const sum = { success: 0, error: 0, timeout: 0, skipped: 0 };
  results.forEach((r) => { sum[r.status] = (sum[r.status] || 0) + 1; });
  return { ok: true, command: commandId, concurrency: conc, total: ids.length, summary: sum, results };
}

module.exports = { execute };
