/**
 * routes/api.js
 * -----------------------------------------------------------------------------
 * Toàn bộ API cho ADMIN (yêu cầu đăng nhập) + endpoint đăng nhập công khai.
 * Áp dụng CSRF cho các thao tác thay đổi trạng thái.
 */
'use strict';

const express = require('express');
const router = express.Router();

const { requireAdmin, requireRole } = require('../middleware/auth');
const { authLimiter, verifyCsrf } = require('../middleware/security');
// Nhóm quyền: admin toàn quyền · manager quản lý (không xóa) · viewer chỉ đọc · developer dùng API
const adminOnly = requireRole('admin');
const canManage = requireRole('admin', 'manager', 'developer');
// CHỈ admin đăng nhập trên TRÌNH DUYỆT (loại cả API Key). Vì API Key được cấp role 'admin'
// (auth.js), adminOnly không chặn được nó -> phải loại thêm req.viaApiKey. Dùng cho API Key.
const webAdminOnly = (req, res, next) => {
  if (req.viaApiKey || !req.admin || req.admin.role !== 'admin') {
    return res.status(403).json({ ok: false, error: 'Chỉ quản trị viên đăng nhập mới được phép.' });
  }
  next();
};
// Cho phép TOKEN phone (API Key) HOẶC admin đăng nhập web. Dùng cho upload/xoá file bằng token.
const tokenOrAdmin = (req, res, next) => {
  if (req.viaApiKey || (req.admin && req.admin.role === 'admin')) return next();
  return res.status(403).json({ ok: false, error: 'Cần token hợp lệ hoặc quyền admin.' });
};
const bruteforce = require('../services/bruteforce');

const authC = require('../controllers/authController');
const deviceC = require('../controllers/deviceController');
const regC = require('../controllers/regController');
const caGroupsC = require('../controllers/caGroupsController');
const commandC = require('../controllers/commandController');
const touchC = require('../controllers/touchController');
const gridC = require('../controllers/gridShotController');
const luaC = require('../controllers/luaController');
const customerC = require('../controllers/customerController');
const logC = require('../controllers/logController');
// --- Bổ sung cho tài liệu API (không đụng logic cũ) ---
const sessionC = require('../controllers/sessionController');
const systemC = require('../controllers/systemController');
const docsC = require('../controllers/docsController');

// Bọc async để tự bắt lỗi
const h = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/* ------------------------------- AUTH ------------------------------- */
router.post('/auth/login', authLimiter, bruteforce.guard((req) => (req.body && req.body.username) || ''), h(authC.login));
router.post('/auth/logout', h(authC.logout));
router.get('/auth/me', requireAdmin, h(authC.me));
router.post('/auth/change-account', requireAdmin, verifyCsrf, h(authC.changeAccount));

/* --------- CÔNG KHAI cho PHONE: trạng thái REG (account + methods) --------- */
router.get('/reg/account', h(regC.publicAccount)); // GET /api/reg/account -> { ok, enabled:true|false }
router.get('/reg/methods', h(regC.publicMethods)); // GET /api/reg/methods -> { ok, methods:[...] }
router.get('/reg/restore', h(regC.publicRestore)); // GET /api/reg/restore -> { ok, enabled:true|false }
router.get('/reg/config', h(regC.publicConfig)); // GET /api/reg/config -> { ok, regAccount, restoreAccount, methods, config:{<key>:{label,enabled,sites}} }
router.get('/reg/mail-domains', h(regC.publicMailDomains)); // GET /api/reg/mail-domains -> { ok, domains:[...] } (đầu Gmail đang BẬT)

/* ----------------------- Từ đây yêu cầu ADMIN ----------------------- */
router.use(requireAdmin);
router.use(verifyCsrf); // mọi POST/PUT/DELETE phải kèm CSRF token

/* ------------------------------ DEVICE ------------------------------ */
router.get('/device/list', h(deviceC.list));
router.get('/device/status', h(deviceC.status));
router.get('/device/link/:slug', h(deviceC.baseLink));
// Cấp phiên ĐIỀU KHIỂN ĐẦY ĐỦ (vo=0, uh=1, bỏ qua max_viewers) -> phải chặn vai trò chỉ-đọc.
router.get('/device/connect/:id', canManage, h(deviceC.adminConnect)); // admin kết nối thẳng (mở tab mới)
router.post('/device/connect-tokens', canManage, h(deviceC.connectTokens)); // cấp token điều khiển đồng bộ nhiều máy
router.post('/device/type-text', canManage, h(deviceC.typeText)); // gõ text tới phone (bàn phím) qua key.send_text
router.get('/device/commands', h(commandC.list));               // registry lệnh (UI render nút)
router.post('/device/command', canManage, h(commandC.execute));  // CommandManager: chạy 1 lệnh nhiều máy (whitelist)
router.post('/device/touch', canManage, h(touchC.send));         // chạm qua HTTP (dự phòng khi WS 46968 của máy đóng)
router.post('/device/run-lua', canManage, h(deviceC.runScript)); // chạy Lua trên nhiều máy (Control All) — admin/manager
router.post('/device/stop-lua', canManage, h(deviceC.stopScript)); // dừng script đang chạy trên nhiều máy
router.get('/device/grid-shot', h(gridC.gridShot));                 // 1 request lấy ảnh CẢ LƯỚI (đỡ nghẽn khi qua tunnel)
router.get('/device/snapshot/:id', h(deviceC.snapshotProxy)); // ảnh màn hình cho Live Screen giám sát
router.post('/device/add', canManage, h(deviceC.add));
router.post('/device/scan', canManage, h(deviceC.scan));        // quét dải IP tìm device View Control
router.post('/device/add-bulk', canManage, h(deviceC.addBulk)); // thêm hàng loạt IP đã quét
router.post('/device/update', canManage, h(deviceC.update));
router.post('/device/delete', adminOnly, h(deviceC.remove));
router.post('/device/change-password', canManage, h(deviceC.changePassword));
router.post('/device/random-password', canManage, h(deviceC.randomPassword));
router.post('/device/kick', canManage, h(deviceC.kick));
router.post('/device/kick-all', canManage, h(deviceC.kickAll));
router.post('/device/reset-session', canManage, h(deviceC.resetSession));
router.post('/device/create-link', canManage, h(deviceC.createLink));
router.post('/device/disable', canManage, h(deviceC.disable));
router.post('/device/enable', canManage, h(deviceC.enable));
router.post('/device/test', canManage, h(deviceC.test)); // mở kết nối ra ngoài -> không cho vai trò chỉ-đọc

/* ----------------------------- CUSTOMER ----------------------------- */
router.get('/customer/list', h(customerC.list));
router.post('/customer/add', canManage, h(customerC.add));
router.post('/customer/update', canManage, h(customerC.update));
router.post('/customer/delete', adminOnly, h(customerC.remove));
router.post('/customer/assign', canManage, h(customerC.assign));

/* ------------------------------- LOG -------------------------------- */
router.get('/log/list', h(logC.list));
router.get('/log/stats', h(logC.stats));
router.get('/log/device', h(systemC.logDevice));
router.get('/log/viewer', h(systemC.logViewer));

/* ------------------------------ VIEWER ------------------------------ */
router.get('/viewer/list', h(systemC.viewerList));

/* ------------------------------ SESSION ----------------------------- */
router.get('/session/list', h(sessionC.list));
router.post('/session/remove', canManage, h(sessionC.remove));
router.post('/session/remove-all', canManage, h(sessionC.removeAll));

/* ------------------------------ SYSTEM ------------------------------ */
router.get('/dashboard', h(systemC.dashboard));
router.get('/server/info', h(systemC.serverInfo));
router.get('/system/lan', h(systemC.lanAddress));           // gợi ý dùng địa chỉ LAN cho nhanh
router.get('/server/status', h(systemC.serverStatus));
router.get('/system/tunnel', h(systemC.tunnelStatus));

/* --------------------- NHÓM THIẾT BỊ (Control All) ------------------ */
router.get('/ca-groups', h(caGroupsC.get));               // dùng chung mọi trình duyệt/admin
router.post('/ca-groups', canManage, h(caGroupsC.save));

/* --------------------------- SETTING REG --------------------------- */
router.get('/reg/settings', h(regC.get));                 // admin: xem cài đặt (bật/tắt)
router.post('/reg/settings', adminOnly, h(regC.save));    // admin: lưu cài đặt
router.post('/backup', adminOnly, h(systemC.backup));
router.post('/restore', adminOnly, h(systemC.restore));

/* ---------------------------- LUA FILE API -------------------------- */
// PHONE (X-API-Key qua requireAdmin) — CHỈ ĐỌC, dùng để đồng bộ Global Lua Version.
router.get('/lua/version', h(luaC.version));           // cực nhẹ: chỉ trả version tổng
router.get('/lua/manifest', h(luaC.manifest));         // full | ?version= -> file thay đổi
router.get('/lua/download', h(luaC.download));          // ?path=Scripts/main.lua
router.get('/lua/download-all', h(luaC.downloadAll));   // ?folder=Scripts
router.get('/lua/zip', h(luaC.zip));                    // ?folder=Scripts -> zip folder, gắn ?token= tải thẳng trên trình duyệt
router.post('/lua/sync', h(luaC.sync));                 // { version, have:[{path,checksum}] }
// ADMIN đọc (quản lý kho)
router.get('/lua/list', canManage, h(luaC.list));
router.get('/lua/file', canManage, h(luaC.read));
router.get('/lua/history', canManage, h(luaC.history));
// ADMIN ghi — CHỈ admin đăng nhập TRÌNH DUYỆT (không cho API Key sửa/xoá kho)
router.post('/lua/save', webAdminOnly, h(luaC.save));
router.post('/lua/save-batch', webAdminOnly, h(luaC.saveBatch));
router.post('/lua/upload-file', tokenOrAdmin, h(luaC.uploadFile));      // POST file .lua vào folder đã có (bằng token hoặc admin)
router.post('/lua/delete', tokenOrAdmin, h(luaC.remove));               // xoá file (bằng token hoặc admin)
router.post('/lua/rename', webAdminOnly, h(luaC.rename));
router.post('/lua/restore', webAdminOnly, h(luaC.restore));
router.post('/lua/trash-purge', webAdminOnly, h(luaC.trashPurge));       // xoá vĩnh viễn 1 file trong thùng rác
router.post('/lua/trash-empty', webAdminOnly, h(luaC.trashEmpty));       // xoá vĩnh viễn TẤT CẢ thùng rác
router.post('/lua/folder', webAdminOnly, h(luaC.folderCreate));         // tạo thư mục
router.post('/lua/folder-delete', webAdminOnly, h(luaC.folderDelete));  // xoá cả thư mục
router.post('/lua/folder-rename', webAdminOnly, h(luaC.folderRename));  // đổi tên/di chuyển thư mục
router.get('/lua/settings', webAdminOnly, h(luaC.getSettings));         // API Key + kill-switch run (chỉ admin)
router.post('/lua/settings', webAdminOnly, h(luaC.saveSettings));

/* --------------------------- API DOCUMENTATION ---------------------- */
router.get('/docs/spec', h(docsC.spec));
router.get('/docs/openapi.json', h(docsC.openapi));
router.get('/docs/postman.json', h(docsC.postman));
router.get('/docs/insomnia.json', h(docsC.insomnia));
router.get('/docs/routes', h(docsC.routes));
router.get('/docs/apikey', webAdminOnly, h(docsC.apikey));                 // CHỈ admin đăng nhập mới XEM danh sách key (API Key không được)
router.post('/docs/apikey/regenerate', webAdminOnly, h(docsC.apikeyRegenerate)); // ...và không cho phép API Key tự xoay/đổi key
router.post('/docs/apikey/add', webAdminOnly, h(docsC.apikeyAdd));
router.post('/docs/apikey/revoke', webAdminOnly, h(docsC.apikeyRevoke));

module.exports = router;
