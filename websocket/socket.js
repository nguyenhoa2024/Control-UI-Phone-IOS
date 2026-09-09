/**
 * websocket/socket.js
 * -----------------------------------------------------------------------------
 * Socket.IO cho Dashboard Admin (realtime): trạng thái thiết bị, viewer, log.
 * Chỉ admin đã đăng nhập (JWT trong cookie) mới được vào phòng 'admins'.
 */
'use strict';

const { Server } = require('socket.io');
const cookie = require('cookie');
const { verifyAdmin, ADMIN_COOKIE, STAFF_ROLES } = require('../middleware/auth');
const logger = require('../services/logger');
const monitor = require('../services/monitor');

/**
 * Gắn Socket.IO vào HTTP server.
 * @returns {Server} io
 */
function attach(httpServer) {
  const io = new Server(httpServer, {
    path: '/socket.io',
    cors: { origin: false },
  });

  // Middleware xác thực admin qua cookie
  io.use((socket, next) => {
    try {
      const raw = socket.handshake.headers.cookie || '';
      const cookies = cookie.parse(raw);
      const payload = verifyAdmin(cookies[ADMIN_COOKIE]);
      // Kiểm vai trò ĐÚNG NHƯ requireAdmin (trước đây chỉ cần có 'role' bất kỳ là vào được).
      if (!payload || !STAFF_ROLES.includes(payload.role)) return next(new Error('unauthorized'));
      socket.data.admin = payload;
      next();
    } catch (e) {
      next(new Error('unauthorized'));
    }
  });

  io.on('connection', (socket) => {
    socket.join('admins');
    socket.emit('ready', { ok: true, user: socket.data.admin.username });
  });

  // Cho logger & monitor & realtime phát sự kiện
  logger.attachIO(io);
  monitor.attachIO(io);
  require('../services/realtime').attach(io);
  require('../services/grid-stream').attach(io);   // đẩy khung hình lưới qua WebSocket (bỏ chặng hỏi từng lượt)

  return io;
}

module.exports = { attach };
