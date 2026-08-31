/**
 * controllers/caGroupsController.js
 * -----------------------------------------------------------------------------
 * Metadata Control All (nhóm + tên máy) — lưu SERVER để dùng chung mọi trình duyệt/admin.
 */
'use strict';

const store = require('../services/ca-groups');

/** GET /api/ca-groups -> { ok, names, map, deviceNames } */
function get(req, res) {
  const g = store.load();
  res.json({ ok: true, names: g.names, map: g.map, deviceNames: g.deviceNames });
}

/** POST /api/ca-groups body: { names?, map?, deviceNames? } — chỉ cập nhật field gửi lên. */
function save(req, res) {
  const b = req.body || {};
  const out = store.save({ names: b.names, map: b.map, deviceNames: b.deviceNames });
  res.json({ ok: true, names: out.names, map: out.map, deviceNames: out.deviceNames });
}

module.exports = { get, save };
