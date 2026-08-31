/**
 * services/realtime.js
 * -----------------------------------------------------------------------------
 * Cầu nối Socket.IO dùng chung để controller/service phát sự kiện realtime tới
 * phòng "admins" (vd: thiết bị đổi mật khẩu -> bảng admin tự cập nhật).
 */
'use strict';

let io = null;
function attach(server) { io = server; }
function toAdmins(event, data) { if (io) io.to('admins').emit(event, data); }

module.exports = { attach, toAdmins };
