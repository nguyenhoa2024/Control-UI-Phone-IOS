/**
 * database/models.js
 * -----------------------------------------------------------------------------
 * Các hàm truy vấn dùng chung + tiện ích "làm sạch" dữ liệu thiết bị trước khi
 * trả ra ngoài (ẩn thông tin nhạy cảm tùy vai trò).
 */
'use strict';

const db = require('./db');
const cryptoSvc = require('../services/crypto');

/** Lấy thiết bị theo id. */
function getDevice(id) {
  return db.get('SELECT * FROM devices WHERE id=?', [id]);
}

/** Lấy thiết bị theo slug. */
function getDeviceBySlug(slug) {
  return db.get('SELECT * FROM devices WHERE slug=?', [slug]);
}

/**
 * Truy vấn thiết bị linh hoạt theo THAM CHIẾU: tên máy / slug / id.
 * Ưu tiên: id số -> slug -> tên (name). Dùng cho API (developer dùng tên máy, không cần id).
 */
async function resolveDevice(ref) {
  if (ref === undefined || ref === null || ref === '') return null;
  const s = String(ref).trim();
  if (/^\d+$/.test(s)) {                        // id số
    const byId = await getDevice(Number(s));
    if (byId) return byId;
  }
  const bySlug = await getDeviceBySlug(s);      // slug
  if (bySlug) return bySlug;
  return db.get('SELECT * FROM devices WHERE name=?', [s]); // tên máy
}

/**
 * Giải nhiều tham chiếu MỘT LƯỢT (điều khiển đồng bộ hàng trăm máy): id số gom vào 1 câu
 * `WHERE id IN (...)` thay vì N câu; slug/tên (hiếm) mới tra từng cái. Giữ nguyên thứ tự vào,
 * tham chiếu không tìm thấy -> null ở đúng vị trí.
 */
async function resolveDevices(refs) {
  const list = Array.isArray(refs) ? refs : [];
  const out = new Array(list.length).fill(null);
  const numIdx = [];
  for (let i = 0; i < list.length; i++) {
    const s = String(list[i] == null ? '' : list[i]).trim();
    if (/^\d+$/.test(s)) numIdx.push(i);
  }
  if (numIdx.length) {
    const byId = new Map();
    const ids = [...new Set(numIdx.map((i) => Number(String(list[i]).trim())))];
    for (let k = 0; k < ids.length; k += 400) {          // chia lô: an toàn với trần tham số của SQLite
      const chunk = ids.slice(k, k + 400);
      const rows = await db.all(`SELECT * FROM devices WHERE id IN (${chunk.map(() => '?').join(',')})`, chunk);
      for (const r of rows) byId.set(r.id, r);
    }
    for (const i of numIdx) out[i] = byId.get(Number(String(list[i]).trim())) || null;
  }
  // Còn lại (slug/tên, hoặc id số không thấy -> resolveDevice tự thử slug/tên như trước)
  for (let i = 0; i < list.length; i++) {
    if (out[i]) continue;
    try { out[i] = await resolveDevice(list[i]); } catch (_) { out[i] = null; }
  }
  return out;
}

/**
 * Trích tham chiếu thiết bị từ body.
 * - Ưu tiên `id` nếu có (UI admin gửi id + có thể kèm tên/slug mới -> tránh nhầm).
 * - Developer không gửi id: dùng `device` / `slug` / `name` (tên máy).
 */
function deviceRef(b) {
  if (!b) return undefined;
  if (b.id !== undefined && b.id !== null && b.id !== '') return b.id;
  if (b.device !== undefined && b.device !== '') return b.device;
  if (b.slug !== undefined && b.slug !== '') return b.slug;
  return b.name;
}

/**
 * Làm sạch thiết bị cho ADMIN: ẩn hash/enc nhưng cho biết có tồn tại hay không.
 * Password VNC KHÔNG trả plaintext qua API danh sách.
 */
function sanitizeForAdmin(d, opts) {
  if (!d) return null;
  const light = opts && opts.light; // light=true: BỎ giải mã mật khẩu (vòng poll không cần) -> nhẹ CPU + không gửi pass lặp
  return {
    id: d.id,
    slug: d.slug,
    name: d.name,
    model: d.model,
    ios_version: d.ios_version,
    host: d.host,
    port: d.port,
    screen_type: d.screen_type || 'vnc',
    http_port: d.http_port != null ? d.http_port : 46952,
    ws_port: d.ws_port != null ? d.ws_port : 46968,
    has_vnc_password: !!d.vnc_password_enc,
    has_web_password: !!d.web_password_hash,
    web_password: (!light && d.web_password_enc) ? cryptoSvc.decrypt(d.web_password_enc) : '', // hiển thị cho admin (bỏ qua khi light)

    customer_id: d.customer_id,
    view_only: !!d.view_only,
    max_viewers: d.max_viewers,
    default_link_ttl: d.default_link_ttl != null ? d.default_link_ttl : 180,
    enabled: !!d.enabled,
    note: d.note,
    status: d.status,
    last_ping: d.last_ping,
    created_at: d.created_at,
    updated_at: d.updated_at,
  };
}

/**
 * Làm sạch thiết bị cho KHÁCH: tuyệt đối không lộ host/port/password/mạng nội bộ.
 */
function sanitizeForClient(d) {
  if (!d) return null;
  return {
    slug: d.slug,
    name: d.name,
    status: d.status,
    view_only: !!d.view_only,
    screen_type: d.screen_type || 'vnc',
    online: d.status === 'online',
  };
}

module.exports = { getDevice, getDeviceBySlug, resolveDevice, resolveDevices, deviceRef, sanitizeForAdmin, sanitizeForClient };
