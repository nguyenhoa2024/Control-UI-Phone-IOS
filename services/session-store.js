/**
 * services/session-store.js
 * -----------------------------------------------------------------------------
 * Quản lý phiên xem của khách (viewer sessions) ở tầng bộ nhớ + đồng bộ DB.
 *
 * - Mỗi phiên khách được cấp một `sid` (chính là jti trong JWT).
 * - Khi WebSocket noVNC kết nối, nó đăng ký (register) một "viewer" gắn với sid.
 * - Admin có thể kick 1 viewer, kick toàn bộ 1 thiết bị, hoặc thu hồi 1 sid.
 * - Thu hồi => đóng WebSocket đang mở + đánh dấu revoked trong DB => khách mất quyền ngay.
 *
 * Lưu ý: đây là registry realtime các kết nối đang MỞ. Tính hợp lệ lâu dài
 * (hết hạn, revoked) được kiểm tra qua bảng `sessions` khi bắt tay.
 */
'use strict';

const db = require('../database/db');
const logger = require('./logger');
const realtime = require('./realtime');

/** deviceId -> Set<viewer>  ; viewer = { sid, ws, ip, ua, at, close } */
const byDevice = new Map();
/** sid -> viewer (tra cứu nhanh) */
const bySid = new Map();

// Khách CHỈ XEM (view-only) không có kênh WS -> đếm qua hoạt động kéo snapshot (hết ~8s không kéo thì bỏ).
const SNAP_TTL = 10000; // 10s: đủ dài để không rớt khi mạng khách chập chờn (qua internet), vẫn ẩn hợp lý khi out
const snapSids = new Map(); // sid -> timeout (viewer do snapshot quản lý)

function set(deviceId) {
  let s = byDevice.get(deviceId);
  if (!s) { s = new Set(); byDevice.set(deviceId, s); }
  return s;
}

// Đếm CHỈ KHÁCH (bỏ qua viewer của admin: Control All / kết nối trực tiếp) -> admin không chiếm slot max_viewers, không phồng số "khách xem".
function custCount(s) { if (!s) return 0; let n = 0; for (const v of s) { if (!v.admin) n++; } return n; }

/** Số KHÁCH đang xem/điều khiển một thiết bị (không tính admin). */
function count(deviceId) {
  return custCount(byDevice.get(deviceId));
}

/** Tổng số KHÁCH đang xem toàn hệ thống (không tính admin). */
function totalViewers() {
  let n = 0;
  for (const s of byDevice.values()) n += custCount(s);
  return n;
}

/** Bản đồ deviceId -> số KHÁCH (cho dashboard; không tính admin). */
function snapshot() {
  const out = {};
  for (const [id, s] of byDevice.entries()) out[id] = custCount(s);
  return out;
}

/**
 * Đăng ký một viewer đang mở.
 * @param {object} v { sid, ws|close, deviceId, ip, ua }
 * `close` là hàm đóng kết nối (nếu không truyền, dùng ws.close()).
 */
function register(v) {
  const viewer = {
    sid: v.sid,
    deviceId: v.deviceId,
    ip: v.ip || null,
    ua: v.ua || null,
    admin: !!v.admin,   // viewer của ADMIN (Control All / kết nối trực tiếp) -> không tính vào giới hạn/đếm khách
    at: Date.now(),
    close: v.close || (() => { try { v.ws && v.ws.close(); } catch (_) {} }),
  };
  set(v.deviceId).add(viewer);
  bySid.set(v.sid, viewer);
  return viewer;
}

/** Gỡ đăng ký khi kết nối đóng. */
function unregister(viewer) {
  if (!viewer) return;
  const s = byDevice.get(viewer.deviceId);
  if (s) { s.delete(viewer); if (!s.size) byDevice.delete(viewer.deviceId); } // không giữ Set rỗng của máy đã hết viewer
  if (bySid.get(viewer.sid) === viewer) bySid.delete(viewer.sid);
}

/**
 * Xoá cache ngữ cảnh phiên ở proxy (ctxCache) -> kick/đổi mật khẩu có hiệu lực NGAY,
 * khách cũ không xem tiếp được ~2s cache và không tự đăng ký lại qua snapshot.
 * Lazy require để tránh vòng lặp require với xvc-proxy (xvc-proxy require file này).
 */
function bustCtx({ deviceId, sid }) {
  try {
    const proxy = require('./xvc-proxy');
    if (deviceId != null && proxy.bustDevice) proxy.bustDevice(deviceId);
    if (sid && proxy.bustSession) proxy.bustSession(sid);
  } catch (_) {}
}

/** Đóng toàn bộ viewer của một thiết bị (kick all). */
async function kickDevice(deviceId, reason = 'kick_all') {
  const s = byDevice.get(deviceId);
  const n = s ? s.size : 0;
  if (s) {
    for (const v of Array.from(s)) {
      try { v.close(); } catch (_) {}
      const t = snapSids.get(v.sid); if (t) clearTimeout(t); snapSids.delete(v.sid); // dọn timer snap-viewer (khỏi đá nhầm về sau)
      unregister(v);
    }
  }
  await db.run('DELETE FROM sessions WHERE device_id=?', [deviceId]); // xoá thẳng, không chờ janitor dọn theo chu kỳ
  bustCtx({ deviceId });                             // XOÁ CACHE -> khách cũ mất quyền tức thì (không nán ~2s)
  if (n) realtime.toAdmins('viewers', snapshot());   // admin thấy số viewer tụt NGAY (không chờ tick monitor ≤5s)
  // CHỈ ghi khi THẬT SỰ có kick. Trước đây ghi vô điều kiện, nên mấy chỗ gọi theo chu kỳ
  // (monitor xử lý khách hết hạn, 5s/lần) đẻ ra log rác không ngừng, đẩy hết log hữu ích
  // ra khỏi bảng (janitor chỉ giữ 20.000 dòng). Các hành động của admin đã có log riêng
  // (change_password, link_create, password_rotated…) nên không mất dấu vết gì.
  if (n) await logger.info(reason, { deviceId, message: `Đã kick ${n} viewer` });
  return n;
}

/** Thu hồi + đóng một phiên theo sid (kick 1 viewer / force logout). */
async function kickSession(sid, reason = 'kick') {
  const v = bySid.get(sid);
  let deviceId = v ? v.deviceId : null;
  if (v) {
    try { v.close(); } catch (_) {}
    const t = snapSids.get(sid); if (t) clearTimeout(t); snapSids.delete(sid);
    unregister(v);
  }
  const row = await db.get('SELECT device_id FROM sessions WHERE sid=?', [sid]);
  if (row) deviceId = row.device_id;
  await db.run('DELETE FROM sessions WHERE sid=?', [sid]); // xoá thẳng, không chờ janitor dọn theo chu kỳ
  bustCtx({ sid });                                  // XOÁ CACHE của đúng phiên này -> hiệu lực NGAY
  if (v) realtime.toAdmins('viewers', snapshot());
  // Phiên tự hết hạn là chuyện thường xuyên/không quan trọng -> KHÔNG ghi Nhật ký (đỡ rác), như chủ trương không log online/offline.
  if (reason !== 'session_expired') await logger.info(reason, { deviceId, message: `Thu hồi phiên ${sid}` });
  return !!v;
}

/**
 * Kiểm tra một sid còn hợp lệ không (chưa revoked, chưa hết hạn).
 * @returns {Promise<{ok:boolean, reason?:string, row?:object}>}
 */
async function isValid(sid) {
  const row = await db.get('SELECT * FROM sessions WHERE sid=?', [sid]);
  if (!row) return { ok: false, reason: 'not_found' };
  if (row.revoked) return { ok: false, reason: 'revoked' };
  if (row.expires_at && Date.now() > row.expires_at) return { ok: false, reason: 'expired' };
  return { ok: true, row };
}

/**
 * Ghi nhận khách ĐANG XEM qua snapshot (view-only). Đăng ký viewer nếu chưa có, và gia hạn
 * thời gian sống. Không đụng viewer đã có kênh WS (điều khiển) để tránh đếm trùng.
 */
function touchSnapshotViewer({ sid, deviceId, ip, ua }) {
  if (!sid) return;
  if (!bySid.has(sid)) {
    register({ sid, deviceId, ip, ua, close: () => {} });
    snapSids.set(sid, null);
    realtime.toAdmins('viewers', snapshot());
  }
  if (!snapSids.has(sid)) return;          // sid do WS quản lý -> không gắn expiry (tránh đá nhầm viewer WS)
  const prev = snapSids.get(sid); if (prev) clearTimeout(prev);
  snapSids.set(sid, setTimeout(() => {
    snapSids.delete(sid);
    const v = bySid.get(sid);
    if (v) { unregister(v); realtime.toAdmins('viewers', snapshot()); }
  }, SNAP_TTL));
}

/**
 * Dọn viewer CŨ của 1 thiết bị theo IP (khách quay lại cùng IP) -> tránh tự chặn chính mình
 * khi thoát rồi vào lại (viewer cũ còn TTL ~10s làm đầy max_viewers).
 */
function kickDeviceByIp(deviceId, ip) {
  if (!ip) return 0;
  const s = byDevice.get(deviceId);
  if (!s) return 0;
  let n = 0;
  for (const v of Array.from(s)) {
    if (v.ip && v.ip === ip) {
      try { v.close(); } catch (_) {}
      const t = snapSids.get(v.sid); if (t) clearTimeout(t); snapSids.delete(v.sid);
      unregister(v);
      n++;
    }
  }
  if (n) realtime.toAdmins('viewers', snapshot());
  return n;
}

/** Gỡ viewer-snapshot của 1 sid (gọi khi sid đó mở kênh WS điều khiển -> chuyển sang WS quản lý). */
/** Phiên này ĐÃ được tính là một người xem chưa?
 *  Cần cho việc: một khách mở HAI kênh (hình + điều khiển) thì chỉ được tính LÀ MỘT,
 *  nếu không hai kênh của cùng người sẽ tranh nhau suất max_viewers. */
function hasSid(sid) { return !!sid && bySid.has(sid); }

function dropSnapshotViewer(sid) {
  if (!snapSids.has(sid)) return;
  const t = snapSids.get(sid); if (t) clearTimeout(t);
  snapSids.delete(sid);
  const v = bySid.get(sid);
  if (v) unregister(v);
}

module.exports = {
  register, unregister, count, totalViewers, snapshot,
  kickDevice, kickSession, isValid,
  touchSnapshotViewer, dropSnapshotViewer, kickDeviceByIp, hasSid,
};
