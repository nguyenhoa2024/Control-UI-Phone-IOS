/**
 * controllers/commandController.js
 * -----------------------------------------------------------------------------
 * Control All → CommandManager. Frontend CHỈ gửi { commandId, deviceIds, payload }.
 * Server whitelist commandId (registry) + tự quyết endpoint (không cho gọi URL tuỳ ý).
 */
'use strict';

const registry = require('../services/xtouch/command-registry');
const manager = require('../services/xtouch/command-manager');
const logger = require('../services/logger');

/** GET /api/device/commands — danh sách lệnh (UI render nút + trạng thái hỗ trợ). */
function list(req, res) {
  res.json({ ok: true, commands: registry.list() });
}

/** POST /api/device/command — chạy 1 lệnh trên nhiều máy. */
async function execute(req, res) {
  const b = req.body || {};
  const commandId = String(b.commandId || '');
  const cmd = registry.get(commandId);
  if (!cmd) return res.status(400).json({ ok: false, error: 'Lệnh không hợp lệ.' });
  if (!cmd.supported) return res.status(400).json({ ok: false, error: 'Lệnh chưa được hỗ trợ.' });
  // Công tắc TẮT CHẠY LUA (Lua Files → Cài đặt) — chặn mọi lệnh THỰC THI mã Lua.
  // (clipboard/chạm/điều hướng vẫn chạy bình thường; chỉ cấm chạy code.)
  if (commandId === 'script.run' || commandId === 'script.runFile') {
    if (!require('../services/lua-files').getRunLua()) {
      return res.status(403).json({ ok: false, error: 'Chạy Lua đang bị TẮT trong Cài đặt Lua Files.' });
    }
  }
  const deviceIds = Array.isArray(b.deviceIds) ? b.deviceIds : [];
  if (!deviceIds.length) return res.status(400).json({ ok: false, error: 'Thiếu thiết bị.' });

  // CHỈ nhận field payload khai báo trong registry (chặn field lạ / URL tuỳ ý)
  const payload = {};
  (cmd.payload || []).forEach((k) => { if (b.payload && b.payload[k] != null) payload[k] = b.payload[k]; });

  try {
    const out = await manager.execute({
      commandId, deviceIds, payload,
      concurrency: b.concurrency, retry: b.retry, timeout: b.timeout,
    });
    // Lệnh nguy hiểm / quan trọng -> ghi Nhật ký
    if (cmd.danger || commandId === 'script.run') {
      try { await logger.warn('device_command', { message: `${commandId} · ${out.summary.success}/${out.total} OK (admin=${req.admin && req.admin.username})` }); } catch (_) {}
    }
    res.json(out);
  } catch (e) {
    res.status(400).json({ ok: false, error: (e && e.message) || 'Lỗi thực thi lệnh.' });
  }
}

module.exports = { list, execute };
