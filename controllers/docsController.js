/**
 * controllers/docsController.js
 * -----------------------------------------------------------------------------
 * Phục vụ dữ liệu cho trang "API Documentation":
 *   GET /api/docs/spec           -> registry (nguồn dữ liệu UI)
 *   GET /api/docs/openapi.json   -> OpenAPI 3.0 (cũng là Swagger)
 *   GET /api/docs/postman.json   -> Postman Collection v2.1
 *   GET /api/docs/insomnia.json  -> Insomnia v4
 *   GET /api/docs/routes         -> Tự dò route Express thực tế + so khớp coverage
 *
 * Coverage giúp phát hiện API mới thêm vào Router nhưng chưa có trong tài liệu.
 */
'use strict';

const registry = require('../docs/api-registry');
const policy = require('../docs/policy');
const apikeys = require('../services/apikeys');
const { buildOpenAPI, buildPostman, buildInsomnia } = require('../docs/openapi');

/**
 * GET /api/docs/apikey — trả API Key hiện tại cho admin đang đăng nhập.
 */
function apikey(req, res) {
  const keys = apikeys.getCached() || [];
  res.json({ ok: true, header: 'X-API-Key', configured: keys.length > 0, keys });
}

/** POST /api/docs/apikey/regenerate — tạo API Key mới (key cũ hết hiệu lực ngay). */
async function apikeyRegenerate(req, res) {
  const key = await apikeys.regenerate();
  res.json({ ok: true, key, keys: apikeys.getCached() });
}

/** POST /api/docs/apikey/add — thêm 1 API Key mới. */
async function apikeyAdd(req, res) {
  const key = await apikeys.addKey();
  res.json({ ok: true, key, keys: apikeys.getCached() });
}

/** POST /api/docs/apikey/revoke — thu hồi 1 API Key. */
async function apikeyRevoke(req, res) {
  const { key } = req.body || {};
  if (!key) return res.status(400).json({ ok: false, error: 'Thiếu key.' });
  const keys = await apikeys.revoke(key);
  res.json({ ok: true, keys });
}

function spec(req, res) {
  // CHỈ trả API dành cho Developer, đã lọc nhóm nội bộ & xóa field nhạy cảm.
  // KHÔNG trả định nghĩa xác thực nội bộ (auth).
  res.json({
    ok: true,
    meta: registry.meta,
    groups: policy.publicGroups(),
    endpoints: policy.publicEndpoints(),
    websocket: policy.publicWebsocket(),
  });
}

function openapi(req, res) {
  const lang = req.query.lang === 'en' ? 'en' : 'vi';
  res.setHeader('Content-Disposition', 'inline; filename="openapi.json"');
  res.json(buildOpenAPI(lang));
}
function postman(req, res) {
  res.setHeader('Content-Disposition', 'attachment; filename="catvnc.postman_collection.json"');
  res.json(buildPostman());
}
function insomnia(req, res) {
  res.setHeader('Content-Disposition', 'attachment; filename="catvnc.insomnia.json"');
  res.json(buildInsomnia());
}

/** Chuẩn hóa path để so khớp: ':id' và '{id}' -> ':p' */
function norm(p) {
  return p.replace(/\{[^}]+\}/g, ':p').replace(/:[^/]+/g, ':p').replace(/\/+$/, '');
}

/** Lấy mount-path từ regexp của layer router (best-effort, nhiều phiên bản Express). */
function mountPath(layer) {
  try {
    if (!layer.regexp || layer.regexp.fast_slash) return '';
    const s = layer.regexp.toString();
    // /^\/api\/?(?=\/|$)/i  -> /api
    const m = s.match(/^\/\^\\\/(.*?)\\\/\?\(\?=/);
    if (m && m[1]) return '/' + m[1].replace(/\\\//g, '/');
  } catch (_) { /* ignore */ }
  return '';
}

/** Dò toàn bộ route đang gắn trên app (best-effort). */
function listRoutes(app) {
  const out = [];
  const root = app && app._router && app._router.stack;
  if (!root) return out;
  const walk = (stack, prefix) => {
    for (const layer of stack) {
      if (layer.route) {
        const methods = Object.keys(layer.route.methods || {}).filter((m) => layer.route.methods[m]);
        for (const m of methods) out.push({ method: m.toUpperCase(), path: prefix + layer.route.path });
      } else if (layer.name === 'router' && layer.handle && layer.handle.stack) {
        walk(layer.handle.stack, prefix + mountPath(layer));
      }
    }
  };
  try { walk(root, ''); } catch (_) { /* ignore */ }
  return out;
}

function routes(req, res) {
  // Bảo mật: CHỈ đối chiếu các endpoint công khai; KHÔNG liệt kê route nội bộ.
  const detected = listRoutes(req.app);
  const detKey = new Set(detected.map((d) => d.method + ' ' + norm(d.path)));
  const publicDocs = policy.publicEndpoints().map((e) => ({ method: e.method, path: e.path }));
  const missing = publicDocs.filter((d) => !detKey.has(d.method + ' ' + norm(d.path)));

  res.json({
    ok: true,
    documented_count: publicDocs.length,
    live: publicDocs.length - missing.length,   // số endpoint công khai đang hoạt động
  });
}

module.exports = { spec, openapi, postman, insomnia, routes, apikey, apikeyRegenerate, apikeyAdd, apikeyRevoke };
