/**
 * websocket/vnc-ws.js
 * -----------------------------------------------------------------------------
 * Xử lý kết nối WebSocket của noVNC (đường dẫn /ws/vnc) và bắc cầu tới CatVNC
 * qua services/vnc-proxy. Đây là nơi thực thi:
 *   - Xác thực phiên khách (JWT + kiểm tra revoked/expired)
 *   - Giới hạn số người xem (max_viewers) - kiểm tra AUTHORITATIVE
 *   - Ghi log viewer_connect / viewer_disconnect + phát realtime
 */
'use strict';

const { WebSocketServer } = require('ws');
const cookie = require('cookie');
const url = require('url');

const db = require('../database/db');
const models = require('../database/models');
const cryptoSvc = require('../services/crypto');
const logger = require('../services/logger');
const sessions = require('../services/session-store');
const vncProxy = require('../services/vnc-proxy');
const { clientToken } = require('../middleware/auth');
const { VIEW_COOKIE } = require('../controllers/clientController');

let io = null;
function attachIO(server) { io = server; }

// noServer: server.js sẽ chuyển upgrade tới đây.
// - perMessageDeflate:false: KHÔNG nén lại (dữ liệu VNC đã nén sẵn) -> giảm CPU & độ trễ.
// - skipUTF8Validation:true: bỏ kiểm tra UTF8 vì là dữ liệu nhị phân -> nhanh hơn.
const wss = new WebSocketServer({
  noServer: true,
  handleProtocols: () => 'binary',
  perMessageDeflate: false,
  skipUTF8Validation: true,
});

/**
 * Lấy JWT khách từ query (?token=) hoặc cookie view_token.
 */
function extractToken(req) {
  const q = url.parse(req.url, true).query;
  if (q && q.token) return q.token;
  const raw = req.headers.cookie || '';
  const cookies = cookie.parse(raw);
  return cookies[VIEW_COOKIE];
}

wss.on('connection', async (ws, req) => {
  let viewer = null;
  let deviceId = null;
  const ip = (req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();

  const fail = (msg) => {
    try { ws.close(4001, msg); } catch (_) {}
  };

  try {
    // 1) Xác thực token
    const token = extractToken(req);
    const payload = token && clientToken.verify(token);
    if (!payload) return fail('unauthorized');

    // 2) Phiên còn hợp lệ?
    const valid = await sessions.isValid(payload.sid);
    if (!valid.ok) return fail('session_' + valid.reason);

    // 3) Thiết bị
    const d = await models.getDevice(payload.deviceId);
    if (!d || !d.enabled) return fail('device_unavailable');
    deviceId = d.id;

    // 4) Giới hạn viewer (authoritative)
    if (d.max_viewers > 0 && sessions.count(d.id) >= d.max_viewers) {
      return fail('viewer_limit');
    }

    // 5) Giải mã password VNC (chỉ ở server)
    const vncPassword = cryptoSvc.decrypt(d.vnc_password_enc);

    // 6) Đăng ký viewer + log
    viewer = sessions.register({
      sid: payload.sid, deviceId: d.id, ip,
      ua: (req.headers['user-agent'] || '').slice(0, 250),
      ws,
    });
    await logger.info('viewer_connect', { deviceId: d.id, message: d.name, ip });
    if (io) io.to('admins').emit('viewers', sessions.snapshot());

    // 7) Bắc cầu RFB
    await vncProxy.bridge({
      ws,
      device: { host: d.host, port: d.port },
      vncPassword,
      viewOnly: !!d.view_only,
      onClose: () => { /* dọn dẹp ở sự kiện close bên dưới */ },
    }).catch(async (err) => {
      await logger.warn('viewer_error', { deviceId: d.id, message: err.message, ip });
      fail('proxy_error');
    });
  } catch (err) {
    await logger.error('viewer_error', { deviceId, message: err.message, ip });
    fail('error');
  }

  // Dọn dẹp khi đóng
  ws.on('close', async () => {
    if (viewer) {
      sessions.unregister(viewer);
      await logger.info('viewer_disconnect', { deviceId, ip });
      if (io) io.to('admins').emit('viewers', sessions.snapshot());
    }
  });
});

/**
 * Được gọi từ server.js khi có HTTP upgrade tới /ws/vnc.
 */
function handleUpgrade(req, socket, head) {
  wss.handleUpgrade(req, socket, head, (ws) => {
    wss.emit('connection', ws, req);
  });
}

module.exports = { handleUpgrade, attachIO, wss };
