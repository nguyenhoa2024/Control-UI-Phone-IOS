/**
 * modules/device-proxy/handlers/shadowrocket.js
 * -----------------------------------------------------------------------------
 * Shadowrocket Handler (phía server). ĐÃ KHẢO SÁT THỰC TẾ trên iPhone 192.168.5.21 (SR 2.2.93):
 *  - Bundle ID: com.liguangming.Shadowrocket
 *  - URL Schemes (Info.plist): shadowrocket, socks, socks5, ss, vmess, sub, … (KHÔNG có http/https)
 *  - Import (ô "Nhận xét" để TRỐNG theo yêu cầu):
 *      SOCKS5 : socks://BASE64(user:pass@host:port)
 *      HTTP   : shadowrocket://add/http://BASE64(user:pass@host:port)
 *      HTTPS  : shadowrocket://add/https://BASE64(user:pass@host:port)
 *    (Dạng http://host:port không base64 bị hiểu nhầm thành "Subscribe" -> KHÔNG dùng.)
 *  - Nơi lưu: AppGroup(group.com.liguangming.Shadowrocket)/ServerManager (NSKeyedArchiver, DLWServer[]).
 *  - Xác nhận: so ServerManager TRƯỚC/SAU, phải có server MỚI (UUID mới) khớp type/host/port/user/pass.
 *  - Giới hạn: SOCKS4 không hỗ trợ; iOS hỏi "Mở trong Shadowrocket?" nếu app chưa ở foreground
 *    (agent tự mở app trước + tự bấm "Mở"); KHÔNG tự chọn/kích hoạt server vừa thêm.
 */
'use strict';

const bplist = require('../lib/bplist');

const APP = 'shadowrocket';
const BUNDLE_ID = 'com.liguangming.Shadowrocket';
const TYPE_MAP = { socks5: 'Socks5', http: 'HTTP', https: 'HTTPS' };

function supports(protocol) { return !!TYPE_MAP[protocol]; }

function credPart(p) {
  return p.username ? `${p.username}:${p.password}@${p.host}:${p.port}` : `${p.host}:${p.port}`;
}

/** Dựng URL import (chứa mật khẩu dạng base64 -> CHỈ gửi cho agent của đúng device, không log). */
function buildPayload(proxy, label, opts) {
  const o = opts || {};
  if (!supports(proxy.protocol)) throw Object.assign(new Error(`Shadowrocket không hỗ trợ ${proxy.protocol}`), { code: 'UNSUPPORTED_PROTOCOL' });
  // Theo yêu cầu người dùng: ô "Nhận xét" (remarks/title) trong Shadowrocket ĐỂ TRỐNG
  // -> không gắn ?remarks= / #tên vào link. Việc xác minh dựa vào UUID server mới + dữ liệu proxy.
  const b64 = Buffer.from(credPart(proxy), 'utf8').toString('base64');
  let url;
  if (proxy.protocol === 'socks5') url = `socks://${b64}`;
  else if (proxy.protocol === 'http') url = `shadowrocket://add/http://${b64}`;
  else url = `shadowrocket://add/https://${b64}`;
  return {
    bundleId: BUNDLE_ID, importUrl: url,
    clearBefore: o.clearBefore !== false,   // xoá hết server cũ trước khi add (mặc định bật)
    selectAsMain: o.selectAsMain !== false, // chọn proxy vừa add làm server chính (mặc định bật)
  };
}

/**
 * Xác minh bằng chứng do agent gửi về: evidence = { before: base64, after: base64 }.
 * @returns {{ok:boolean, code?:string, message:string, details?:object}}
 */
function verify(proxy, label, evidence) {
  if (!evidence || !evidence.after) return { ok: false, code: 'NO_EVIDENCE', message: 'Agent không gửi cấu hình Shadowrocket sau khi import.' };
  let before = [];
  let after = [];
  try { before = evidence.before ? bplist.shadowrocketServers(evidence.before) : []; } catch (_) { before = []; }
  try { after = bplist.shadowrocketServers(evidence.after); } catch (e) {
    return { ok: false, code: 'BAD_EVIDENCE', message: 'Không đọc được ServerManager: ' + e.message };
  }
  const beforeUuids = new Set(before.map((s) => s && s.uuid).filter(Boolean));
  const wantType = TYPE_MAP[proxy.protocol];
  const match = (s) => s
    && String(s.host || '').toLowerCase() === proxy.host.toLowerCase()
    && String(s.port) === String(proxy.port)
    && String(s.type || '') === wantType
    && String(s.user || '') === String(proxy.username || '')
    && String(s.password || '') === String(proxy.password || '');
  const desc = `${wantType} ${proxy.host}:${proxy.port}${proxy.username ? ', có auth' : ''}`;
  const details = { serversBefore: before.length, serversAfter: after.length };
  // 1) Ưu tiên: server MỚI (UUID chưa có trước khi import) khớp đúng proxy.
  if (evidence.cleared) {
    let removed = null;
    try { removed = evidence.beforeClear ? bplist.shadowrocketServers(evidence.beforeClear).length : 0; } catch (_) { removed = null; }
    details.cleared = true; details.removedServers = removed;
  }
  const added = after.find((s) => match(s) && !beforeUuids.has(s.uuid));
  if (added) {
    details.serverUuid = added.uuid; details.isNew = true; details.remarks = String(added.title || '');
    const parts = [`Shadowrocket đã thêm server ${desc} (nhận xét để trống)`];
    if (details.cleared) parts.push(`đã xoá ${details.removedServers == null ? '' : details.removedServers + ' '}server cũ`);
    // Xác nhận server CHÍNH: ưu tiên UUID trong plist; nếu iOS chưa ghi plist thì chấp nhận chấm chọn
    // ở dòng đầu KHI danh sách chỉ còn đúng server này (đã clear).
    const sel = evidence.selected;
    if (sel) {
      const byUuid = sel.uuid && String(sel.uuid) === String(added.uuid);
      const byDot = !!sel.row1Dot && after.length === 1;
      details.selectedAsMain = !!(byUuid || byDot);
      details.selectedVia = byUuid ? 'plist-uuid' : (byDot ? 'screen-dot' : null);
      if (!details.selectedAsMain) {
        return { ok: false, code: 'SELECT_NOT_CONFIRMED', message: `Đã thêm ${desc} nhưng CHƯA xác nhận được là server chính (đang chọn: ${sel.uuid || '?'}).`, details };
      }
      parts.push('đã chọn làm server chính');
    }
    if (details.cleared && after.length !== 1) parts.push(`⚠ sau khi xoá vẫn còn ${after.length} server`);
    return { ok: true, message: parts.join(', ') + '.', details };
  }
  // 2) Proxy đã có sẵn từ trước và vẫn còn -> proxy ĐANG có trong Shadowrocket (không thêm bản trùng).
  const existing = after.find((s) => match(s) && beforeUuids.has(s.uuid));
  if (existing) {
    details.serverUuid = existing.uuid; details.isNew = false;
    return { ok: true, message: `Proxy ${desc} đã có sẵn trong Shadowrocket (không thêm bản trùng).`, details };
  }
  const newOnes = after.filter((s) => s && !beforeUuids.has(s.uuid));
  if (newOnes.length) {
    const s = newOnes[0];
    return { ok: false, code: 'MISMATCH', message: `Shadowrocket thêm server nhưng dữ liệu không khớp (type=${s.type}, ${s.host}:${s.port}).`, details };
  }
  return { ok: false, code: 'NOT_FOUND', message: `Không thấy proxy ${desc} trong Shadowrocket sau khi import (trước ${before.length}, sau ${after.length}).`, details };
}

module.exports = { APP, BUNDLE_ID, supports, buildPayload, verify };
