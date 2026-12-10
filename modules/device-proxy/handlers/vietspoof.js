/**
 * modules/device-proxy/handlers/vietspoof.js
 * -----------------------------------------------------------------------------
 * VietSpoof Handler (phía server). ĐÃ KHẢO SÁT THỰC TẾ trên iPhone 192.168.5.21 (VietSpoof 1.3.88):
 *  - Bundle ID: vn.vietspoof (app jailbreak rootless, daemon root vn.vietspoof.apidaemon)
 *  - URL Scheme: KHÔNG có (Info.plist không khai báo CFBundleURLTypes)
 *  - API tích hợp: HTTP nội bộ 127.0.0.1:8080 (APIServerEnabled/APIServerPort trong VietSpoofConfig.plist),
 *    chỉ nghe localhost -> chỉ gọi được TỪ CHÍNH PHONE (agent XTouch).
 *      GET /                 -> trạng thái, có systemProxy {mode, host, port, hasAuth}
 *      GET /setoptions?proxyMode=&proxyHost=&proxyPort=&proxyUser=&proxyPass=   (đã kiểm chứng)
 *        (gửi JSON/form bằng POST trả code:1 nhưng KHÔNG đổi gì -> chỉ dùng query string)
 *      GET /checkproxy?timeout=  -> {ok, viaProxy, proxyLabel, geo{ip,...}}
 *  - proxyMode: off | http | https | socks (socks = SOCKS5). SOCKS4 không hỗ trợ.
 *  - Lưu tại /var/jb/usr/lib/TweakInject/VietSpoofConfig.plist (SystemProxyMode/Host/Port/User/Pass).
 *  - Giới hạn: VietSpoof chỉ có MỘT ô proxy -> thêm proxy = THAY proxy cũ. Agent ghi lại cấu hình
 *    cũ (không có mật khẩu — API không trả mật khẩu) vào log task.
 *  - Xác nhận: systemProxy sau khi set phải khớp mode/host/port/hasAuth VÀ /checkproxy viaProxy=true.
 */
'use strict';

const APP = 'vietspoof';
const BUNDLE_ID = 'vn.vietspoof';
const MODE_MAP = { http: 'http', https: 'https', socks5: 'socks' };

function supports(protocol) { return !!MODE_MAP[protocol]; }

function buildPayload(proxy) {
  if (!supports(proxy.protocol)) throw Object.assign(new Error(`VietSpoof không hỗ trợ ${proxy.protocol}`), { code: 'UNSUPPORTED_PROTOCOL' });
  const q = new URLSearchParams({
    proxyMode: MODE_MAP[proxy.protocol],
    proxyHost: proxy.host,
    proxyPort: String(proxy.port),
    proxyUser: proxy.username || '',
    proxyPass: proxy.password || '',
  });
  // bundleIds: bản jailbreak (daemon chạy nền) + bản TrollStore "VietSpoof TS" (API chỉ chạy khi APP ĐANG MỞ).
  return { bundleId: BUNDLE_ID, bundleIds: [BUNDLE_ID, 'vn.vietspoof.trollstore'], apiBase: 'http://127.0.0.1:8080', setQuery: '?' + q.toString().replace(/\+/g, '%20'), checkTimeout: 15 };
}

function pickSystemProxy(s) {
  if (!s) return null;
  if (typeof s === 'object') return s.systemProxy || null;
  try { return (JSON.parse(String(s)) || {}).systemProxy || null; } catch (_) { return null; }
}

/**
 * evidence = { before: <json status>, after: <json status>, check: <json checkproxy> }
 */
function verify(proxy, label, evidence) {
  if (!evidence || !evidence.after) return { ok: false, code: 'NO_EVIDENCE', message: 'Agent không gửi trạng thái VietSpoof sau khi set.' };
  const before = pickSystemProxy(evidence.before);
  const after = pickSystemProxy(evidence.after);
  const details = { previous: before ? { mode: before.mode, host: before.host, port: before.port, hasAuth: !!before.hasAuth } : null };
  if (!after) return { ok: false, code: 'BAD_EVIDENCE', message: 'Không đọc được systemProxy từ API VietSpoof.', details };
  details.applied = { mode: after.mode, host: after.host, port: after.port, hasAuth: !!after.hasAuth };
  const okCfg = String(after.mode) === MODE_MAP[proxy.protocol]
    && String(after.host || '').toLowerCase() === proxy.host.toLowerCase()
    && Number(after.port) === Number(proxy.port)
    && !!after.hasAuth === !!proxy.username;
  if (!okCfg) {
    return { ok: false, code: 'MISMATCH', message: `VietSpoof không nhận cấu hình (hiện: ${after.mode} ${after.host}:${after.port}).`, details };
  }
  let check = evidence.check;
  if (typeof check === 'string') { try { check = JSON.parse(check); } catch (_) { check = null; } }
  if (check) {
    details.check = { ok: !!check.ok, viaProxy: !!check.viaProxy, label: check.proxyLabel, ip: check.geo && check.geo.ip, country: check.geo && check.geo.cc, latencyMs: check.latencyMs, error: check.error || '' };
  }
  if (!check || !check.ok || !check.viaProxy) {
    const why = !check
      ? ' (VietSpoof /checkproxy không phản hồi trong thời gian chờ — proxy chết hoặc sai user/pass)'
      : (check.error ? ': ' + check.error : (check.viaProxy ? '' : ' (traffic không đi qua proxy)'));
    return {
      ok: false,
      code: 'PROXY_CHECK_FAILED',
      message: `Đã ghi proxy vào VietSpoof nhưng kiểm tra kết nối qua proxy THẤT BẠI${why}.`,
      details,
    };
  }
  return { ok: true, message: `VietSpoof đang dùng ${check.proxyLabel || proxy.host + ':' + proxy.port}, IP ra ${details.check.ip} (${details.check.country}).`, details };
}

module.exports = { APP, BUNDLE_ID, supports, buildPayload, verify };
