/**
 * docs/api-registry.js
 * -----------------------------------------------------------------------------
 * NGUỒN DỮ LIỆU DUY NHẤT (single source of truth) cho "API Documentation".
 *
 * Thêm 1 API mới = thêm 1 mục trong mảng `endpoints` -> Tự động cập nhật:
 *   - Trang tài liệu (Swagger-like UI)
 *   - Try API (playground)
 *   - Sinh code mẫu (curl/axios/fetch/python/php/nodejs/lua/json)
 *   - Xuất OpenAPI 3.0 / Postman / Insomnia
 * KHÔNG cần sửa tay từng trang, KHÔNG hardcode trong UI.
 *
 * Mọi mô tả song ngữ: { vi, en }.
 */
'use strict';

/* --------- Header dùng lại --------- */
const H_JSON = { name: 'Content-Type', value: 'application/json', required: true };
const H_CSRF = {
  name: 'x-csrf-token', value: '{{csrf_token}}', required: true,
  desc: { vi: 'Lấy từ cookie csrf_token (SPA tự gửi).', en: 'Read from csrf_token cookie (auto-sent by SPA).' },
};

/* --------- Query dùng lại: TOKEN cho phone (thay / đi kèm header X-API-Key) --------- */
const Q_TOKEN = {
  name: 'token', type: 'string', required: false,
  desc: { vi: 'API Token của phone. Gắn ?token= để tải thẳng trên trình duyệt (thay cho header X-API-Key).', en: 'Phone API token. Append ?token= to download directly in a browser (alternative to the X-API-Key header).' },
};

/* --------- Định nghĩa cách xác thực --------- */
const AUTH = {
  public: {
    id: 'public',
    label: { vi: 'Công khai', en: 'Public' },
    scheme: 'none',
    desc: { vi: 'Không cần đăng nhập.', en: 'No authentication required.' },
  },
  admin: {
    id: 'admin',
    label: { vi: 'Admin · Cookie JWT + CSRF', en: 'Admin · JWT Cookie + CSRF' },
    scheme: 'cookie',
    cookie: 'admin_token',
    desc: {
      vi: 'Cần đăng nhập admin (cookie HttpOnly admin_token). Thao tác ghi (POST/PUT/DELETE) cần thêm header x-csrf-token.',
      en: 'Requires admin login (HttpOnly admin_token cookie). Write operations require x-csrf-token header.',
    },
  },
  viewer: {
    id: 'viewer',
    label: { vi: 'Khách · Website Password / Cookie phiên', en: 'Viewer · Website Password / Session Cookie' },
    scheme: 'cookie',
    cookie: 'view_token',
    desc: {
      vi: 'Khách nhập mật khẩu website của thiết bị; sau khi đúng nhận cookie phiên (view_token) để mở WebSocket xem màn hình.',
      en: 'Client submits the device website password; on success receives a session cookie (view_token) used to open the VNC WebSocket.',
    },
  },
  apikey: {
    id: 'apikey',
    label: { vi: 'Phone · API Token', en: 'Phone · API Token' },
    scheme: 'apiKey',
    header: 'X-API-Key',
    desc: {
      vi: 'Phone xác thực bằng TOKEN: gắn ?token=<API_TOKEN> vào URL (tải thẳng được trên trình duyệt) HOẶC gửi header X-API-Key. Chỉ ĐỌC kho Lua — không sửa được kho.',
      en: 'Phone authenticates via TOKEN: append ?token=<API_TOKEN> to the URL (downloads directly in a browser) OR send the X-API-Key header. Read-only Lua store — cannot modify it.',
    },
  },
};

/* --------- Bộ lỗi chuẩn dùng lại --------- */
const ERR = {
  401: { code: 401, message: 'Unauthorized', example: { ok: false, error: 'Chưa đăng nhập hoặc phiên đã hết hạn.' } },
  403: { code: 403, message: 'Forbidden / CSRF', example: { ok: false, error: 'CSRF token không hợp lệ.' } },
  404: { code: 404, message: 'Not Found', example: { ok: false, error: 'Không tìm thấy thiết bị.' } },
  429: { code: 429, message: 'Too Many Requests', example: { ok: false, error: 'Quá nhiều yêu cầu, thử lại sau.' } },
  500: { code: 500, message: 'Internal Server Error', example: { ok: false, error: 'Lỗi máy chủ.' } },
  400: { code: 400, message: 'Bad Request', example: { ok: false, error: 'Thiếu tham số bắt buộc.' } },
};

/** Helper tạo endpoint gọn gàng. */
function ep(o) {
  return Object.assign({
    version: 'v1',
    status: 'stable',          // stable | beta | deprecated | offline
    headers: [],
    pathParams: [],
    query: [],
    body: null,                // { example, fields:[{name,type,required,desc}] }
    responses: {},
    errors: [],
  }, o);
}

/* ============================ NHÓM API ============================ */
const groups = [
  { id: 'Authentication', icon: 'bi-shield-lock', label: { vi: 'Xác thực', en: 'Authentication' } },
  { id: 'Devices', icon: 'bi-phone', label: { vi: 'Thiết bị', en: 'Devices' } },
  { id: 'Viewer', icon: 'bi-eye', label: { vi: 'Người xem', en: 'Viewer' } },
  { id: 'Customer', icon: 'bi-people', label: { vi: 'Khách hàng', en: 'Customer' } },
  { id: 'Session', icon: 'bi-hdd-stack', label: { vi: 'Phiên', en: 'Session' } },
  { id: 'Logs', icon: 'bi-journal-text', label: { vi: 'Nhật ký', en: 'Logs' } },
  { id: 'System', icon: 'bi-gear', label: { vi: 'Hệ thống', en: 'System' } },
  { id: 'Lua', icon: 'bi-code-square', label: { vi: 'Lua File API', en: 'Lua File API' } },
  { id: 'Reg', icon: 'bi-person-plus', label: { vi: 'Đăng ký tài khoản', en: 'Account Registration' } },
];

/* ============================ ENDPOINTS ============================ */
const endpoints = [
  /* -------- Authentication -------- */
  ep({
    id: 'auth_login', group: 'Authentication', method: 'POST', path: '/api/auth/login',
    auth: 'public',
    summary: { vi: 'Đăng nhập admin', en: 'Admin login' },
    description: { vi: 'Đăng nhập quản trị, trả về cookie HttpOnly admin_token. Bị giới hạn tần suất.', en: 'Authenticate admin, sets HttpOnly admin_token cookie. Rate-limited.' },
    headers: [H_JSON],
    body: {
      example: { username: 'admin', password: 'admin123' },
      fields: [
        { name: 'username', type: 'string', required: true, desc: { vi: 'Tên đăng nhập', en: 'Username' } },
        { name: 'password', type: 'string', required: true, desc: { vi: 'Mật khẩu', en: 'Password' } },
      ],
    },
    responses: { 200: { example: { ok: true, user: { username: 'admin' } } } },
    errors: [ERR[401], ERR[429]],
  }),
  ep({
    id: 'auth_logout', group: 'Authentication', method: 'POST', path: '/api/auth/logout',
    auth: 'public',
    summary: { vi: 'Đăng xuất admin', en: 'Admin logout' },
    description: { vi: 'Xóa cookie phiên admin.', en: 'Clears the admin session cookie.' },
    responses: { 200: { example: { ok: true } } },
  }),
  ep({
    id: 'auth_me', group: 'Authentication', method: 'GET', path: '/api/auth/me',
    auth: 'admin',
    summary: { vi: 'Thông tin admin hiện tại', en: 'Current admin info' },
    description: { vi: 'Trả về admin đang đăng nhập (kiểm tra phiên).', en: 'Returns the logged-in admin (session check).' },
    responses: { 200: { example: { ok: true, user: { username: 'admin' } } } },
    errors: [ERR[401]],
  }),
  ep({
    id: 'auth_change', group: 'Authentication', method: 'POST', path: '/api/auth/change-account',
    auth: 'admin',
    summary: { vi: 'Đổi mật khẩu admin', en: 'Change admin password' },
    description: { vi: 'Đổi mật khẩu tài khoản admin đang đăng nhập.', en: 'Change the current admin account password.' },
    headers: [H_JSON, H_CSRF],
    body: {
      example: { oldPassword: 'admin123', newPassword: 'NewPass456' },
      fields: [
        { name: 'oldPassword', type: 'string', required: true, desc: { vi: 'Mật khẩu hiện tại', en: 'Current password' } },
        { name: 'newPassword', type: 'string', required: true, desc: { vi: 'Mật khẩu mới (>=6 ký tự)', en: 'New password (>=6 chars)' } },
      ],
    },
    responses: { 200: { example: { ok: true } } },
    errors: [ERR[401], ERR[403]],
  }),

  /* -------- Devices -------- */
  ep({
    id: 'device_list', group: 'Devices', method: 'GET', path: '/api/device/list',
    auth: 'admin',
    summary: { vi: 'Danh sách thiết bị', en: 'List devices' },
    description: { vi: 'Danh sách thiết bị (đã ẩn password/enc). Kèm số viewer đang xem.', en: 'All devices (secrets hidden), including current viewer counts.' },
    responses: { 200: { example: { ok: true, devices: [{ id: 1, slug: 'iphone-01', name: 'iPhone 01', host: '192.168.1.100', port: 5900, status: 'online', viewers: 0, max_viewers: 1, view_only: true, enabled: true }] } } },
    errors: [ERR[401]],
  }),
  ep({
    id: 'device_status', group: 'Devices', method: 'GET', path: '/api/device/status',
    auth: 'admin',
    summary: { vi: 'Trạng thái thiết bị (rút gọn)', en: 'Device status (compact)' },
    description: { vi: 'Trạng thái realtime rút gọn: online/offline, ping, số viewer.', en: 'Compact realtime status: online/offline, ping, viewers.' },
    responses: { 200: { example: { ok: true, devices: [{ id: 1, status: 'online', ping: 12, viewers: 0 }] } } },
    errors: [ERR[401]],
  }),
  ep({
    id: 'device_add', group: 'Devices', method: 'POST', path: '/api/device/add',
    auth: 'admin',
    summary: { vi: 'Thêm thiết bị', en: 'Add device' },
    description: { vi: 'Thêm iPhone mới (View Control). Website Password lưu bcrypt + AES để hiển thị.', en: 'Add a new iPhone (View Control). Website password stored bcrypt + AES.' },
    headers: [H_JSON, H_CSRF],
    body: {
      example: { name: 'iPhone 01', slug: 'iphone01', host: '192.168.1.100', http_port: 46952, ws_port: 46968, web_password: 'abc123', model: 'iPhone 8', ios_version: '14.8', max_viewers: 1, view_only: true, note: '' },
      fields: [
        { name: 'name', type: 'string', required: true, desc: { vi: 'Tên máy', en: 'Device name' } },
        { name: 'host', type: 'string', required: true, desc: { vi: 'IP nội bộ thiết bị (không lộ ra khách)', en: 'Internal device IP (never exposed to clients)' } },
        { name: 'http_port', type: 'number', required: false, desc: { vi: 'Cổng HTTP màn hình (mặc định 46952)', en: 'Screen HTTP port (default 46952)' } },
        { name: 'ws_port', type: 'number', required: false, desc: { vi: 'Cổng WebSocket điều khiển (mặc định 46968)', en: 'Control WebSocket port (default 46968)' } },
        { name: 'web_password', type: 'string', required: false, desc: { vi: 'Mật khẩu khách nhập trên web', en: 'Website password for clients' } },
        { name: 'slug', type: 'string', required: false, desc: { vi: 'Định danh trong link (tự sinh nếu trống)', en: 'Link slug (auto if empty)' } },
        { name: 'max_viewers', type: 'number', required: false, desc: { vi: 'Số người xem tối đa (0 = không giới hạn)', en: 'Max viewers (0 = unlimited)' } },
        { name: 'view_only', type: 'boolean', required: false, desc: { vi: 'Chỉ xem / điều khiển (mặc định true = chỉ xem)', en: 'View only vs control (default true)' } },
      ],
    },
    responses: { 200: { example: { ok: true, id: 1, slug: 'iphone01' } } },
    errors: [ERR[400], ERR[401], ERR[403]],
  }),
  ep({
    id: 'device_update', group: 'Devices', method: 'POST', path: '/api/device/update',
    auth: 'admin',
    summary: { vi: 'Cập nhật thiết bị', en: 'Update device' },
    description: { vi: 'Sửa thông tin thiết bị. Bỏ trống web_password để giữ nguyên.', en: 'Edit device. Leave web_password empty to keep current.' },
    headers: [H_JSON, H_CSRF],
    body: {
      example: { device: 'iPhone 01', name: 'iPhone 01 (mới)', http_port: 46952, max_viewers: 2 },
      fields: [{ name: 'device', type: 'string', required: true, desc: { vi: 'Tên máy / slug / id', en: 'Device name / slug / id' } }],
    },
    responses: { 200: { example: { ok: true } } },
    errors: [ERR[401], ERR[403], ERR[404]],
  }),
  ep({
    id: 'device_delete', group: 'Devices', method: 'POST', path: '/api/device/delete',
    auth: 'admin',
    summary: { vi: 'Xóa thiết bị', en: 'Delete device' },
    description: { vi: 'Xóa thiết bị + kick toàn bộ viewer + xóa link & phiên liên quan.', en: 'Delete device, kick all viewers, remove related links & sessions.' },
    headers: [H_JSON, H_CSRF],
    body: { example: { device: 'iPhone 01' }, fields: [{ name: 'device', type: 'string', required: true, desc: { vi: 'Tên máy / slug / id', en: 'Device name / slug / id' } }] },
    responses: { 200: { example: { ok: true } } },
    errors: [ERR[401], ERR[403], ERR[404]],
  }),
  ep({
    id: 'device_test', group: 'Devices', method: 'POST', path: '/api/device/test',
    auth: 'admin',
    summary: { vi: 'Test kết nối', en: 'Test connection' },
    description: { vi: 'Thử mở TCP tới View Control để đo ping.', en: 'Probe TCP to View Control and measure ping.' },
    headers: [H_JSON, H_CSRF],
    body: { example: { device: 'iPhone 01' }, fields: [{ name: 'device', type: 'string', required: true, desc: { vi: 'Tên máy / slug / id', en: 'Device name / slug / id' } }] },
    responses: { 200: { example: { ok: true, online: true, ping: 12 } } },
    errors: [ERR[401], ERR[403], ERR[404]],
  }),
  ep({
    id: 'device_enable', group: 'Devices', method: 'POST', path: '/api/device/enable',
    auth: 'admin',
    summary: { vi: 'Bật thiết bị', en: 'Enable device' },
    description: { vi: 'Cho phép thiết bị hoạt động trở lại.', en: 'Re-enable a device.' },
    headers: [H_JSON, H_CSRF],
    body: { example: { device: 'iPhone 01' }, fields: [{ name: 'device', type: 'string', required: true, desc: { vi: 'Tên máy / slug / id', en: 'Device name / slug / id' } }] },
    responses: { 200: { example: { ok: true } } },
    errors: [ERR[401], ERR[403], ERR[404]],
  }),
  ep({
    id: 'device_disable', group: 'Devices', method: 'POST', path: '/api/device/disable',
    auth: 'admin',
    summary: { vi: 'Tắt thiết bị', en: 'Disable device' },
    description: { vi: 'Vô hiệu hóa thiết bị + kick toàn bộ viewer.', en: 'Disable device and kick all viewers.' },
    headers: [H_JSON, H_CSRF],
    body: { example: { device: 'iPhone 01' }, fields: [{ name: 'device', type: 'string', required: true, desc: { vi: 'Tên máy / slug / id', en: 'Device name / slug / id' } }] },
    responses: { 200: { example: { ok: true } } },
    errors: [ERR[401], ERR[403], ERR[404]],
  }),
  ep({
    id: 'device_change_password', group: 'Devices', method: 'POST', path: '/api/device/change-password',
    auth: 'admin',
    summary: { vi: 'Đổi Website Password', en: 'Change website password' },
    description: { vi: 'Đổi mật khẩu khách + hủy toàn bộ phiên đang xem ngay lập tức.', en: 'Change client password and immediately revoke all active viewer sessions.' },
    headers: [H_JSON, H_CSRF],
    body: {
      example: { device: 'iPhone 01', web_password: 'newpass123' },
      fields: [
        { name: 'device', type: 'string', required: true, desc: { vi: 'Tên máy / slug / id', en: 'Device name / slug / id' } },
        { name: 'web_password', type: 'string', required: true, desc: { vi: 'Mật khẩu mới (>=4 ký tự)', en: 'New password (>=4 chars)' } },
      ],
    },
    responses: { 200: { example: { ok: true } } },
    errors: [ERR[401], ERR[403], ERR[404]],
  }),
  ep({
    id: 'device_random_password', group: 'Devices', method: 'POST', path: '/api/device/random-password',
    auth: 'admin',
    summary: { vi: 'Random Website Password', en: 'Randomize website password' },
    description: { vi: 'Sinh mật khẩu mạnh, hủy phiên cũ, trả plaintext MỘT LẦN cho admin sao chép.', en: 'Generate a strong password, revoke old sessions, return plaintext once.' },
    headers: [H_JSON, H_CSRF],
    body: { example: { device: 'iPhone 01' }, fields: [{ name: 'device', type: 'string', required: true, desc: { vi: 'Tên máy / slug / id', en: 'Device name / slug / id' } }] },
    responses: { 200: { example: { ok: true, password: 'H8kLm29QaP' } } },
    errors: [ERR[401], ERR[403], ERR[404]],
  }),
  ep({
    id: 'device_kick', group: 'Devices', method: 'POST', path: '/api/device/kick',
    auth: 'admin',
    summary: { vi: 'Kick 1 viewer', en: 'Kick one viewer' },
    description: { vi: 'Ngắt 1 phiên xem theo sid (đóng WebSocket + thu hồi phiên).', en: 'Disconnect one viewer session by sid.' },
    headers: [H_JSON, H_CSRF],
    body: {
      example: { sid: '1543baf8221caed0ac774710462f7163' },
      fields: [{ name: 'sid', type: 'string', required: true, desc: { vi: 'ID phiên xem', en: 'Viewer session id' } }],
    },
    responses: { 200: { example: { ok: true, kicked: true } } },
    errors: [ERR[401], ERR[403]],
  }),
  ep({
    id: 'device_kick_all', group: 'Devices', method: 'POST', path: '/api/device/kick-all',
    auth: 'admin',
    summary: { vi: 'Kick toàn bộ viewer', en: 'Kick all viewers' },
    description: { vi: 'Ngắt tất cả viewer của một thiết bị.', en: 'Disconnect all viewers of a device.' },
    headers: [H_JSON, H_CSRF],
    body: { example: { device: 'iPhone 01' }, fields: [{ name: 'device', type: 'string', required: true, desc: { vi: 'Tên máy / slug / id', en: 'Device name / slug / id' } }] },
    responses: { 200: { example: { ok: true, kicked: 2 } } },
    errors: [ERR[401], ERR[403], ERR[404]],
  }),
  ep({
    id: 'device_reset_session', group: 'Devices', method: 'POST', path: '/api/device/reset-session',
    auth: 'admin',
    summary: { vi: 'Thu hồi mọi phiên thiết bị', en: 'Reset device sessions' },
    description: { vi: 'Thu hồi toàn bộ phiên của thiết bị + kick viewer.', en: 'Revoke all sessions of a device and kick viewers.' },
    headers: [H_JSON, H_CSRF],
    body: { example: { device: 'iPhone 01' }, fields: [{ name: 'device', type: 'string', required: true, desc: { vi: 'Tên máy / slug / id', en: 'Device name / slug / id' } }] },
    responses: { 200: { example: { ok: true } } },
    errors: [ERR[401], ERR[403], ERR[404]],
  }),
  ep({
    id: 'device_create_link', group: 'Devices', method: 'POST', path: '/api/device/create-link',
    auth: 'admin',
    summary: { vi: 'Tạo link có thời hạn', en: 'Create timed link' },
    description: {
      vi: 'Sinh link xem có hạn (giây). ttl=0/bỏ trống = vĩnh viễn. Mặc định tự sinh MẬT KHẨU XEM MỚI và trả về (khoá khách cũ), và khi link CÓ HẠN thì mật khẩu sẽ TỰ ĐỔI lúc hết hạn (không cần cấu hình gì thêm). Đặt set_password:false để giữ mật khẩu cũ.',
      en: 'Generate a time-limited view link (seconds). ttl=0 = permanent. By default it generates a NEW view password and returns it (locks out old clients); for timed links the password auto-rotates on expiry (no extra config). Set set_password:false to keep the current password.',
    },
    headers: [H_JSON, H_CSRF],
    body: {
      example: { device: 'iPhone 01', ttl: 3600, set_password: true, viewphone: false, unlock_home: false },
      fields: [
        { name: 'device', type: 'string', required: true, desc: { vi: 'Tên máy / slug / id', en: 'Device name / slug / id' } },
        { name: 'ttl', type: 'number', required: false, desc: { vi: 'Thời hạn (giây): 120/180/300/1800/3600/.../0', en: 'TTL seconds; 0 = permanent' } },
        { name: 'set_password', type: 'boolean', required: false, desc: { vi: 'Tự sinh mật khẩu xem mới & trả về (mặc định true)', en: 'Generate & return a new view password (default true)' } },
        { name: 'viewphone', type: 'boolean', required: false, desc: { vi: 'true = CHỈ XEM (không cho điều khiển); false = CHO ĐIỀU KHIỂN; bỏ trống = theo cài đặt thiết bị', en: 'true = view only (no control); false = allow control; omit = follow device setting' } },
        { name: 'unlock_home', type: 'boolean', required: false, desc: { vi: 'Chỉ khi ĐIỀU KHIỂN (viewphone=false): true = hiện nút Home cho khách bấm về màn hình chính; false = VẪN điều khiển được nhưng KHÔNG hiện nút Home; bỏ trống = mặc định cho', en: 'Only when controlling (viewphone=false): true = show Home button; false = control allowed but Home button hidden; omit = default allowed' } },
      ],
    },
    responses: { 200: { example: { ok: true, id: 1, token: 'ddf97d92...', url: 'https://domain.com/view/iphone01?t=ddf97d92...', url_auto: 'https://domain.com/view/iphone01?k=<mã hóa>', expires_at: 1783795932721, password: 'H8kLm29QaP', viewphone: false, unlock_home: false } } },
    errors: [ERR[401], ERR[403], ERR[404]],
  }),
  ep({
    id: 'device_link', group: 'Devices', method: 'GET', path: '/api/device/link/{slug}',
    auth: 'admin',
    summary: { vi: 'Lấy link cơ bản', en: 'Get base link' },
    description: { vi: 'Trả link xem cơ bản (không token) cho một slug.', en: 'Return the base (token-less) view link for a slug.' },
    pathParams: [{ name: 'slug', example: 'iphone01', desc: { vi: 'Slug thiết bị', en: 'Device slug' } }],
    responses: { 200: { example: { ok: true, url: 'https://domain.com/view/iphone01' } } },
    errors: [ERR[401], ERR[404]],
  }),

  /* -------- Viewer (khách) -------- */
  ep({
    id: 'view_info', group: 'Viewer', method: 'GET', path: '/api/view/{slug}/info',
    auth: 'public',
    summary: { vi: 'Thông tin thiết bị cho khách', en: 'Public device info' },
    description: { vi: 'Thông tin hiển thị trang khách (đã ẩn IP/Port/Password). Kiểm tra token link nếu có ?t=.', en: 'Client-facing device info (internal data hidden). Validates ?t= link token if present.' },
    pathParams: [{ name: 'slug', example: 'iphone01' }],
    query: [{ name: 't', required: false, example: '', desc: { vi: 'Token link (tùy chọn)', en: 'Link token (optional)' } }],
    responses: { 200: { example: { ok: true, device: { slug: 'iphone01', name: 'iPhone 01', status: 'online', online: true, view_only: true, require_password: true, link_valid: true } } } },
    errors: [ERR[404]],
  }),
  ep({
    id: 'view_auth', group: 'Viewer', method: 'POST', path: '/api/view/{slug}/auth',
    auth: 'viewer',
    summary: { vi: 'Đăng nhập xem (login)', en: 'Viewer login' },
    description: { vi: 'Khách nhập mật khẩu -> tạo phiên + cookie view_token, trả ws_path để mở WebSocket noVNC.', en: 'Client submits password -> creates session + view_token cookie, returns ws_path for the noVNC WebSocket.' },
    headers: [H_JSON],
    pathParams: [{ name: 'slug', example: 'iphone01' }],
    body: {
      example: { password: 'abc123', t: '' },
      fields: [
        { name: 'password', type: 'string', required: false, desc: { vi: 'Mật khẩu website (nếu thiết bị yêu cầu)', en: 'Website password (if required)' } },
        { name: 't', type: 'string', required: false, desc: { vi: 'Token link (nếu dùng link hết hạn)', en: 'Link token (if using a timed link)' } },
      ],
    },
    responses: { 200: { example: { ok: true, token: 'eyJhbGciOi...', view_only: true, ttl: 3600, expires_at: 1783795933131 } } },
    errors: [ERR[401], { code: 403, message: 'Link/expired', example: { ok: false, error: 'Link không hợp lệ hoặc đã hết hạn.' } }, { code: 429, message: 'Viewer limit', example: { ok: false, error: 'Thiết bị đang có người xem.' } }, ERR[404]],
  }),
  ep({
    id: 'view_logout', group: 'Viewer', method: 'POST', path: '/api/view/{slug}/logout',
    auth: 'viewer',
    summary: { vi: 'Đăng xuất xem (logout)', en: 'Viewer logout' },
    description: { vi: 'Kết thúc phiên xem, thu hồi cookie view_token.', en: 'End the viewer session and clear the view_token cookie.' },
    pathParams: [{ name: 'slug', example: 'iphone01' }],
    responses: { 200: { example: { ok: true } } },
  }),
  ep({
    id: 'viewer_list', group: 'Viewer', method: 'GET', path: '/api/viewer/list',
    auth: 'admin', status: 'stable',
    summary: { vi: 'Người xem đang hoạt động', en: 'Active viewers' },
    description: { vi: 'Số viewer đang mở theo từng thiết bị (realtime).', en: 'Live viewer count per device.' },
    responses: { 200: { example: { ok: true, total: 1, viewers: [{ device_id: 1, name: 'iPhone 01', count: 1 }] } } },
    errors: [ERR[401]],
  }),

  /* -------- Customer -------- */
  ep({
    id: 'customer_list', group: 'Customer', method: 'GET', path: '/api/customer/list',
    auth: 'admin',
    summary: { vi: 'Danh sách khách hàng', en: 'List customers' },
    description: { vi: 'Danh sách khách + số thiết bị được gán.', en: 'Customers with assigned device counts.' },
    responses: { 200: { example: { ok: true, customers: [{ id: 1, name: 'Anh Tú', phone: '090...', device_count: 2, expires_at: null }] } } },
    errors: [ERR[401]],
  }),
  ep({
    id: 'customer_add', group: 'Customer', method: 'POST', path: '/api/customer/add',
    auth: 'admin',
    summary: { vi: 'Thêm khách hàng', en: 'Add customer' },
    description: { vi: 'Tạo khách hàng mới.', en: 'Create a new customer.' },
    headers: [H_JSON, H_CSRF],
    body: {
      example: { name: 'Anh Tú', phone: '0900000000', note: '', expires_at: null },
      fields: [
        { name: 'name', type: 'string', required: true },
        { name: 'phone', type: 'string', required: false },
        { name: 'expires_at', type: 'number|null', required: false, desc: { vi: 'Epoch ms hết hạn (null = vĩnh viễn)', en: 'Expiry epoch ms (null = never)' } },
      ],
    },
    responses: { 200: { example: { ok: true, id: 1 } } },
    errors: [ERR[401], ERR[403]],
  }),
  ep({
    id: 'customer_update', group: 'Customer', method: 'POST', path: '/api/customer/update',
    auth: 'admin',
    summary: { vi: 'Cập nhật khách hàng', en: 'Update customer' },
    description: { vi: 'Sửa thông tin/hạn dùng khách hàng.', en: 'Edit customer info/expiry.' },
    headers: [H_JSON, H_CSRF],
    body: { example: { id: 1, name: 'Anh Tú', expires_at: 1789999999999 }, fields: [{ name: 'id', type: 'number', required: true }] },
    responses: { 200: { example: { ok: true } } },
    errors: [ERR[401], ERR[403], ERR[404]],
  }),
  ep({
    id: 'customer_delete', group: 'Customer', method: 'POST', path: '/api/customer/delete',
    auth: 'admin',
    summary: { vi: 'Xóa khách hàng', en: 'Delete customer' },
    description: { vi: 'Xóa khách + bỏ gán khỏi thiết bị.', en: 'Delete customer and unassign devices.' },
    headers: [H_JSON, H_CSRF],
    body: { example: { id: 1 }, fields: [{ name: 'id', type: 'number', required: true }] },
    responses: { 200: { example: { ok: true } } },
    errors: [ERR[401], ERR[403], ERR[404]],
  }),
  ep({
    id: 'customer_assign', group: 'Customer', method: 'POST', path: '/api/customer/assign',
    auth: 'admin',
    summary: { vi: 'Gán thiết bị cho khách', en: 'Assign device to customer' },
    description: { vi: 'Gán/bỏ gán một thiết bị cho khách hàng.', en: 'Assign/unassign a device to a customer.' },
    headers: [H_JSON, H_CSRF],
    body: {
      example: { device_id: 1, customer_id: 1 },
      fields: [
        { name: 'device_id', type: 'number', required: true },
        { name: 'customer_id', type: 'number|null', required: false, desc: { vi: 'Bỏ trống/null = bỏ gán', en: 'Empty/null = unassign' } },
      ],
    },
    responses: { 200: { example: { ok: true } } },
    errors: [ERR[401], ERR[403], ERR[404]],
  }),

  /* -------- Session -------- */
  ep({
    id: 'session_list', group: 'Session', method: 'GET', path: '/api/session/list',
    auth: 'admin',
    summary: { vi: 'Danh sách phiên', en: 'List sessions' },
    description: { vi: 'Danh sách phiên xem (mặc định chỉ phiên còn hiệu lực). Thêm ?all=1 để xem cả phiên đã thu hồi/hết hạn.', en: 'Viewer sessions (active by default). Use ?all=1 to include revoked/expired.' },
    query: [{ name: 'all', required: false, example: '', desc: { vi: '1 = hiển thị tất cả', en: '1 = include all' } }, { name: 'device_id', required: false, example: '', desc: { vi: 'Lọc theo thiết bị', en: 'Filter by device' } }],
    responses: { 200: { example: { ok: true, sessions: [{ sid: '1543baf8...', device_id: 1, device_name: 'iPhone 01', created_at: 1783792333131, expires_at: 1783795933131, ip: '192.168.1.254', revoked: 0 }] } } },
    errors: [ERR[401]],
  }),
  ep({
    id: 'session_remove', group: 'Session', method: 'POST', path: '/api/session/remove',
    auth: 'admin',
    summary: { vi: 'Thu hồi 1 phiên', en: 'Remove one session' },
    description: { vi: 'Thu hồi + đóng WebSocket của 1 phiên theo sid.', en: 'Revoke and close a session by sid.' },
    headers: [H_JSON, H_CSRF],
    body: { example: { sid: '1543baf8221caed0ac774710462f7163' }, fields: [{ name: 'sid', type: 'string', required: true }] },
    responses: { 200: { example: { ok: true, removed: true } } },
    errors: [ERR[401], ERR[403]],
  }),
  ep({
    id: 'session_remove_all', group: 'Session', method: 'POST', path: '/api/session/remove-all',
    auth: 'admin',
    summary: { vi: 'Thu hồi tất cả phiên', en: 'Remove all sessions' },
    description: { vi: 'Thu hồi mọi phiên; kèm device_id để giới hạn theo thiết bị.', en: 'Revoke all sessions; pass device_id to scope to a device.' },
    headers: [H_JSON, H_CSRF],
    body: { example: { device_id: 1 }, fields: [{ name: 'device_id', type: 'number', required: false, desc: { vi: 'Bỏ trống = tất cả thiết bị', en: 'Empty = all devices' } }] },
    responses: { 200: { example: { ok: true, removed: 3 } } },
    errors: [ERR[401], ERR[403]],
  }),

  /* -------- Logs -------- */
  ep({
    id: 'log_list', group: 'Logs', method: 'GET', path: '/api/log/list',
    auth: 'admin',
    summary: { vi: 'Nhật ký', en: 'List logs' },
    description: { vi: 'Danh sách log mới nhất. Lọc theo event/device_id, limit tối đa 500.', en: 'Recent logs. Filter by event/device_id, max limit 500.' },
    query: [
      { name: 'limit', required: false, example: '100' },
      { name: 'event', required: false, example: '' },
      { name: 'device_id', required: false, example: '' },
    ],
    responses: { 200: { example: { ok: true, logs: [{ id: 10, ts: 1783792333131, level: 'info', event: 'viewer_connect', device_id: 1, message: 'iPhone 01', ip: '192.168.1.254' }] } } },
    errors: [ERR[401]],
  }),
  ep({
    id: 'log_stats', group: 'Logs', method: 'GET', path: '/api/log/stats',
    auth: 'admin',
    summary: { vi: 'Thống kê Dashboard', en: 'Dashboard stats' },
    description: { vi: 'Số liệu tổng quan: thiết bị, online/offline, viewer, uptime, RAM, lượt xem.', en: 'Overview metrics: devices, online/offline, viewers, uptime, RAM, view counts.' },
    responses: { 200: { example: { ok: true, stats: { total: 2, online: 1, offline: 1, viewers: 0, uptime: 3600, mem: 40345600, viewsToday: 5, viewsWeek: 20, viewsMonth: 80 } } } },
    errors: [ERR[401]],
  }),
  ep({
    id: 'log_device', group: 'Logs', method: 'GET', path: '/api/log/device',
    auth: 'admin',
    summary: { vi: 'Nhật ký theo thiết bị', en: 'Logs by device' },
    description: { vi: 'Nhật ký của một thiết bị cụ thể.', en: 'Logs for a specific device.' },
    query: [{ name: 'device_id', required: true, example: '1' }, { name: 'limit', required: false, example: '100' }],
    responses: { 200: { example: { ok: true, logs: [] } } },
    errors: [ERR[401]],
  }),
  ep({
    id: 'log_viewer', group: 'Logs', method: 'GET', path: '/api/log/viewer',
    auth: 'admin',
    summary: { vi: 'Nhật ký người xem', en: 'Viewer logs' },
    description: { vi: 'Chỉ các sự kiện liên quan viewer (connect/disconnect/kick).', en: 'Only viewer-related events (connect/disconnect/kick).' },
    query: [{ name: 'limit', required: false, example: '100' }],
    responses: { 200: { example: { ok: true, logs: [] } } },
    errors: [ERR[401]],
  }),

  /* -------- System -------- */
  ep({
    id: 'dashboard', group: 'System', method: 'GET', path: '/api/dashboard',
    auth: 'admin',
    summary: { vi: 'Dashboard tổng hợp', en: 'Aggregated dashboard' },
    description: { vi: 'Số liệu tổng hợp cho trang Dashboard (tương đương /api/log/stats).', en: 'Aggregated dashboard metrics (same shape as /api/log/stats).' },
    responses: { 200: { example: { ok: true, stats: { total: 2, online: 1, offline: 1, viewers: 0, uptime: 3600 } } } },
    errors: [ERR[401]],
  }),
  ep({
    id: 'server_info', group: 'System', method: 'GET', path: '/api/server/info',
    auth: 'admin',
    summary: { vi: 'Thông tin máy chủ', en: 'Server info' },
    description: { vi: 'Phiên bản Node, nền tảng, DB, bộ nhớ, uptime.', en: 'Node version, platform, DB, memory, uptime.' },
    responses: { 200: { example: { ok: true, info: { name: 'catvnc-gateway', version: '1.0.0', node: 'v20.20.2', platform: 'win32', arch: 'x64', dbType: 'sqlite', uptime: 3600, memory: 40345600 } } } },
    errors: [ERR[401]],
  }),
  ep({
    id: 'server_status', group: 'System', method: 'GET', path: '/api/server/status',
    auth: 'admin',
    summary: { vi: 'Trạng thái máy chủ', en: 'Server status' },
    description: { vi: 'Trạng thái sống + uptime.', en: 'Liveness + uptime.' },
    responses: { 200: { example: { ok: true, status: 'online', uptime: 3600, time: 1783792333131 } } },
    errors: [ERR[401]],
  }),
  ep({
    id: 'backup', group: 'System', method: 'POST', path: '/api/backup',
    auth: 'admin', status: 'beta',
    summary: { vi: 'Sao lưu CSDL', en: 'Backup database' },
    description: { vi: 'Tạo bản sao lưu (SQLite: VACUUM INTO). Trả tên file trong thư mục backups/.', en: 'Create a DB backup (SQLite: VACUUM INTO). Returns file name under backups/.' },
    headers: [H_JSON, H_CSRF],
    body: { example: {}, fields: [] },
    responses: { 200: { example: { ok: true, file: 'backup-20260712-101500.db' } } },
    errors: [ERR[401], ERR[403], ERR[500]],
  }),
  ep({
    id: 'restore', group: 'System', method: 'POST', path: '/api/restore',
    auth: 'admin', status: 'beta',
    summary: { vi: 'Khôi phục CSDL (CLI-only)', en: 'Restore database (CLI-only)' },
    description: { vi: 'Vì an toàn, khôi phục chỉ chạy qua CLI: node scripts/restore.js <file>. Endpoint trả 501.', en: 'For safety, restore runs via CLI only: node scripts/restore.js <file>. Endpoint returns 501.' },
    headers: [H_JSON, H_CSRF],
    body: { example: { file: 'backup-20260712-101500.db' }, fields: [{ name: 'file', type: 'string', required: true }] },
    responses: { 501: { example: { ok: false, error: 'Restore chỉ chạy qua CLI để đảm bảo an toàn.' } } },
    errors: [ERR[401], ERR[403]],
  }),

  /* -------- Lua File API (đồng bộ cho phone) -------- */
  ep({
    id: 'lua_version', group: 'Lua', method: 'GET', path: '/api/lua/version',
    auth: 'apikey',
    summary: { vi: 'Global Lua Version', en: 'Global Lua version' },
    description: { vi: 'Trả version TỔNG của kho Lua (cực nhẹ để phone poll thường xuyên). Kèm ?version=N để biết có update.', en: 'Returns the global Lua store version (very light for frequent polling). Add ?version=N to get updateAvailable.' },
    query: [Q_TOKEN, { name: 'version', type: 'integer', required: false, desc: { vi: 'Version phone đang giữ (tuỳ chọn)', en: 'Version phone currently holds (optional)' } }],
    responses: { 200: { example: { ok: true, version: 129, updateAvailable: true } } },
    errors: [ERR[401]],
  }),
  ep({
    id: 'lua_manifest', group: 'Lua', method: 'GET', path: '/api/lua/manifest',
    auth: 'apikey',
    summary: { vi: 'Manifest kho Lua', en: 'Lua manifest' },
    description: { vi: 'Không kèm version: trả TOÀN BỘ file. Kèm ?version=N: chỉ trả file thay đổi kể từ N (action updated|deleted).', en: 'Without version: full file list. With ?version=N: only files changed since N (action updated|deleted).' },
    query: [Q_TOKEN, { name: 'version', type: 'integer', required: false }],
    responses: { 200: { example: { ok: true, version: 129, files: [{ name: 'main.lua', path: 'Scripts/main.lua', version: 12, size: 28412, checksum: 'sha256...' }] } } },
    errors: [ERR[401]],
  }),
  ep({
    id: 'lua_download', group: 'Lua', method: 'GET', path: '/api/lua/download',
    auth: 'apikey',
    summary: { vi: 'Tải 1 file Lua', en: 'Download one Lua file' },
    description: { vi: 'Trả nội dung text/plain; header X-Lua-Checksum + X-Lua-File-Version để verify.', en: 'Returns text/plain content; X-Lua-Checksum + X-Lua-File-Version headers for verification.' },
    query: [Q_TOKEN, { name: 'path', type: 'string', required: true, desc: { vi: 'Đường dẫn trong kho, vd Scripts/main.lua', en: 'Path inside store, e.g. Scripts/main.lua' } }],
    responses: { 200: { example: '-- main.lua ...' } },
    errors: [ERR[401], ERR[404]],
  }),
  ep({
    id: 'lua_download_all', group: 'Lua', method: 'GET', path: '/api/lua/download-all',
    auth: 'apikey',
    summary: { vi: 'Tải nhiều file (theo folder)', en: 'Download many files (by folder)' },
    description: { vi: 'Trả JSON [{path, content, checksum, size}]. Dùng ?folder= để giới hạn thư mục.', en: 'Returns JSON [{path, content, checksum, size}]. Use ?folder= to limit a folder.' },
    query: [Q_TOKEN, { name: 'folder', type: 'string', required: false }],
    responses: { 200: { example: { ok: true, version: 129, count: 2, files: [{ path: 'Scripts/main.lua', content: '...', checksum: 'sha256...', size: 28412 }] } } },
    errors: [ERR[401]],
  }),
  ep({
    id: 'lua_sync', group: 'Lua', method: 'POST', path: '/api/lua/sync',
    auth: 'apikey',
    query: [Q_TOKEN],
    summary: { vi: 'Đồng bộ thông minh', en: 'Smart sync' },
    description: { vi: 'Phone gửi version + file đang có (have). Server trả ĐÚNG file cần tải (bỏ file trùng checksum) + file cần xoá.', en: 'Phone sends version + files it holds (have). Server returns exactly the files to fetch (skipping matching checksums) + files to delete.' },
    headers: [H_JSON],
    body: {
      example: { version: 128, have: [{ path: 'Scripts/main.lua', checksum: 'sha256...' }] },
      fields: [
        { name: 'version', type: 'integer', required: false, desc: { vi: 'Version phone đang giữ', en: 'Phone current version' } },
        { name: 'have', type: 'array', required: false, desc: { vi: '[{path, checksum}] file phone đã có', en: '[{path, checksum}] files phone holds' } },
      ],
    },
    responses: { 200: { example: { ok: true, version: 129, updateAvailable: true, changedFiles: [{ path: 'Scripts/tools.lua', checksum: 'sha256...', action: 'updated' }], deleted: ['Scripts/old.lua'] } } },
    errors: [ERR[401]],
  }),
  ep({
    id: 'lua_zip', group: 'Lua', method: 'GET', path: '/api/lua/zip',
    auth: 'apikey',
    summary: { vi: 'Tải folder dạng ZIP', en: 'Download folder as ZIP' },
    description: { vi: 'Zip các file trong 1 folder (bỏ ?folder= = cả kho) và ép tải về. Gắn ?token= là tải thẳng trên trình duyệt.', en: 'Zips the files in a folder (omit ?folder= = whole store) and forces a download. Append ?token= to download directly in a browser.' },
    query: [Q_TOKEN, { name: 'folder', type: 'string', required: false, desc: { vi: 'Thư mục cần zip, vd Scripts (bỏ trống = cả kho)', en: 'Folder to zip, e.g. Scripts (empty = whole store)' } }],
    responses: { 200: { example: '(application/zip — <folder>.zip)' } },
    errors: [ERR[401], ERR[404]],
  }),
  ep({
    id: 'lua_list', group: 'Lua', method: 'GET', path: '/api/lua/list',
    auth: 'admin',
    summary: { vi: 'DS file (quản trị)', en: 'List files (admin)' },
    description: { vi: 'Đồng bộ đĩa + trả files, thùng rác, thống kê. Dùng cho trang “Lua Files”.', en: 'Reconciles disk + returns files, trash, stats. Used by the Lua Files page.' },
    responses: { 200: { example: { ok: true, version: 129, files: [], trash: [], stats: { fileCount: 3, totalSize: 148 } } } },
    errors: [ERR[401]],
  }),
  ep({
    id: 'lua_save', group: 'Lua', method: 'POST', path: '/api/lua/save',
    auth: 'admin',
    summary: { vi: 'Tạo/sửa file (quản trị)', en: 'Create/update file (admin)' },
    description: { vi: 'Ghi 1 file .lua -> TỰ TĂNG Global Version. CHỈ admin đăng nhập trình duyệt (token phone không sửa được kho).', en: 'Writes one .lua file -> auto-increments Global Version. Browser admin only (phone token cannot mutate).' },
    headers: [H_JSON, H_CSRF],
    body: { example: { path: 'Scripts/main.lua', content: '-- code' }, fields: [{ name: 'path', type: 'string', required: true }, { name: 'content', type: 'string', required: true }] },
    responses: { 200: { example: { ok: true, version: 130, action: 'update' } } },
    errors: [ERR[401], ERR[403]],
  }),
  ep({
    id: 'lua_upload_file', group: 'Lua', method: 'POST', path: '/api/lua/upload-file',
    auth: 'apikey',
    query: [Q_TOKEN],
    summary: { vi: 'Upload file Lua vào folder', en: 'Upload Lua file into a folder' },
    description: { vi: 'POST 1 file .lua/.txt/.json lên server bằng TOKEN, gán vào folder ĐÃ CÓ (bỏ folder = gốc). Tự tăng Global Version.', en: 'POST one .lua/.txt/.json file to the server via TOKEN, into an EXISTING folder (omit folder = root). Auto-increments Global Version.' },
    headers: [H_JSON],
    body: {
      example: { folder: 'Scripts', name: 'main.lua', content: '-- code' },
      fields: [
        { name: 'folder', type: 'string', required: false, desc: { vi: 'Folder đã có (bỏ trống = gốc)', en: 'Existing folder (empty = root)' } },
        { name: 'name', type: 'string', required: true, desc: { vi: 'Tên file, vd main.lua (không kèm đường dẫn)', en: 'File name, e.g. main.lua (no path)' } },
        { name: 'content', type: 'string', required: true, desc: { vi: 'Nội dung file', en: 'File content' } },
      ],
    },
    responses: { 200: { example: { ok: true, path: 'Scripts/main.lua', action: 'add', version: 131 } } },
    errors: [ERR[400], ERR[401], ERR[403], ERR[404]],
  }),
  ep({
    id: 'lua_delete', group: 'Lua', method: 'POST', path: '/api/lua/delete',
    auth: 'apikey',
    query: [Q_TOKEN],
    summary: { vi: 'Xoá file (vào thùng rác)', en: 'Delete file (to trash)' },
    description: { vi: 'Xoá 1 file bằng TOKEN -> vào thùng rác (khôi phục được) -> tăng Global Version.', en: 'Deletes a file via TOKEN to trash (restorable) -> increments Global Version.' },
    headers: [H_JSON],
    body: { example: { path: 'Scripts/old.lua' }, fields: [{ name: 'path', type: 'string', required: true }] },
    responses: { 200: { example: { ok: true, version: 131, trashId: 't_ab12cd' } } },
    errors: [ERR[401], ERR[403], ERR[404]],
  }),
  ep({
    id: 'lua_rename', group: 'Lua', method: 'POST', path: '/api/lua/rename',
    auth: 'admin',
    summary: { vi: 'Đổi tên / di chuyển', en: 'Rename / move' },
    description: { vi: 'Đổi path file -> tăng Global Version (xoá path cũ + thêm path mới).', en: 'Change file path -> increments Global Version (delete old + add new).' },
    headers: [H_JSON, H_CSRF],
    body: { example: { from: 'Scripts/main.lua', to: 'Scripts/core.lua' }, fields: [{ name: 'from', type: 'string', required: true }, { name: 'to', type: 'string', required: true }] },
    responses: { 200: { example: { ok: true, version: 132, from: 'Scripts/main.lua', to: 'Scripts/core.lua' } } },
    errors: [ERR[401], ERR[403], ERR[404], ERR[409] || ERR[400]],
  }),
  ep({
    id: 'lua_restore', group: 'Lua', method: 'POST', path: '/api/lua/restore',
    auth: 'admin',
    summary: { vi: 'Khôi phục từ thùng rác', en: 'Restore from trash' },
    description: { vi: 'Đưa file từ thùng rác về lại kho -> tăng Global Version.', en: 'Moves a file from trash back to the store -> increments Global Version.' },
    headers: [H_JSON, H_CSRF],
    body: { example: { trashId: 't_ab12cd' }, fields: [{ name: 'trashId', type: 'string', required: true }] },
    responses: { 200: { example: { ok: true, version: 133, path: 'Scripts/old.lua' } } },
    errors: [ERR[401], ERR[403], ERR[404]],
  }),
  ep({
    id: 'lua_history', group: 'Lua', method: 'GET', path: '/api/lua/history',
    auth: 'admin',
    summary: { vi: 'Lịch sử Global Version', en: 'Global version history' },
    description: { vi: 'Danh sách các mốc version + file đã thay đổi ở mỗi mốc.', en: 'List of version bumps + files changed at each.' },
    query: [{ name: 'limit', type: 'integer', required: false }],
    responses: { 200: { example: { ok: true, version: 133, history: [{ version: 133, changedFiles: [{ path: 'Scripts/old.lua', action: 'add' }], createdAt: '2026-08-13T00:00:00.000Z', createdBy: 'admin' }] } } },
    errors: [ERR[401]],
  }),

  /* -------- Reg Account (đăng ký tài khoản qua phone) -------- */
  ep({
    id: 'reg_account', group: 'Reg', method: 'GET', path: '/api/reg/account',
    auth: 'public',
    summary: { vi: 'Trạng thái Reg Account', en: 'Reg Account status' },
    description: {
      vi: 'Phone gọi để biết server có đang cho phép đăng ký tài khoản mới hay không (bật/tắt ở trang Setting REG).',
      en: 'Phone calls this to check whether the server currently allows new account registration (toggled on the Setting REG page).',
    },
    responses: { 200: { example: { ok: true, enabled: true } } },
    errors: [ERR[500]],
  }),
  ep({
    id: 'reg_methods', group: 'Reg', method: 'GET', path: '/api/reg/methods',
    auth: 'public',
    summary: { vi: 'Phương thức verify đang bật', en: 'Enabled verify methods' },
    description: {
      vi: 'Danh sách phương thức xác thực (mail/hotmail/phone/icloud) đang BẬT — phone chỉ nên dùng các phương thức có trong danh sách này.',
      en: 'List of currently-enabled verification methods (mail/hotmail/phone/icloud) — the phone should only offer methods present in this list.',
    },
    responses: { 200: { example: { ok: true, methods: ['mail'] } } },
    errors: [ERR[500]],
  }),
  ep({
    id: 'reg_restore', group: 'Reg', method: 'GET', path: '/api/reg/restore',
    auth: 'public',
    summary: { vi: 'Trạng thái Restore Account', en: 'Restore Account status' },
    description: {
      vi: 'Phone gọi để biết server có đang cho phép KHÔI PHỤC tài khoản hay không (bật/tắt ở trang Setting REG). Độc lập với /api/reg/account.',
      en: 'Phone calls this to check whether account RESTORE is currently allowed (toggled on the Setting REG page). Independent from /api/reg/account.',
    },
    responses: { 200: { example: { ok: true, enabled: true } } },
    errors: [ERR[500]],
  }),
  ep({
    id: 'reg_mail_domains', group: 'Reg', method: 'GET', path: '/api/reg/mail-domains',
    auth: 'public',
    summary: { vi: 'Đầu Gmail đang bật', en: 'Enabled mail domains' },
    description: {
      vi: 'Danh sách ĐẦU GMAIL / site lấy mail (VD gmail94.com, checkotpgmail.live) đang BẬT ở trang Setting REG — phone chỉ dùng các đầu mail có trong danh sách này. Thêm / bật / tắt / xoá trên web có hiệu lực ngay ở lần gọi kế tiếp. Rỗng = không có đầu mail nào đang bật.',
      en: 'Mail domains / mail sites (e.g. gmail94.com, checkotpgmail.live) currently ENABLED on the Setting REG page — the phone should only use domains in this list. Changes on the web apply on the next call. Empty = none enabled.',
    },
    responses: { 200: { example: { ok: true, domains: ['gmail94.com', 'checkotpgmail.live'] } } },
    errors: [ERR[500]],
  }),
  ep({
    id: 'reg_config', group: 'Reg', method: 'GET', path: '/api/reg/config',
    auth: 'public',
    summary: { vi: 'Toàn bộ cấu hình REG (phương thức + site)', en: 'Full REG config (methods + sites)' },
    description: {
      vi: 'Phone gọi 1 lần lấy TẤT CẢ: Reg/Restore đang bật hay tắt, phương thức verify nào đang BẬT (mail / hotmail / phone / icloud …) và danh sách SITE ĐANG BẬT để lấy mail / lấy số của TỪNG phương thức (bật/tắt ở trang Setting REG). '
        + 'Cách dùng: chỉ dùng config.<phương thức> có enabled=true, và chỉ lấy mail/số từ các site trong sites của phương thức đó. '
        + 'Phương thức mới thêm sau này tự xuất hiện trong config, không cần đổi API. Thêm ?method=mail để chỉ lấy 1 phương thức.',
      en: 'One call returns EVERYTHING: Reg/Restore switches, which verify methods are ENABLED, and the ENABLED sites to get mail / phone numbers from for EACH method. '
        + 'Only use config.<method> with enabled=true and only the sites listed for it. New methods appear automatically. Add ?method=mail for a single method.',
    },
    query: [{ name: 'method', type: 'string', required: false, desc: { vi: 'Chỉ lấy 1 phương thức (mail, hotmail, phone, icloud…)', en: 'Only this method' } }],
    responses: { 200: { example: {
      ok: true, regAccount: true, restoreAccount: true, methods: ['mail', 'phone'],
      config: {
        mail: { label: 'Gmail', enabled: true, sites: ['gmail94.com', 'checkotpgmail.live'] },
        hotmail: { label: 'Hotmail', enabled: false, sites: [] },
        phone: { label: 'Phone', enabled: true, sites: ['viotp.com'] },
        icloud: { label: 'iCloud', enabled: false, sites: [] },
      },
    } } },
    errors: [{ code: 404, message: 'Not Found', example: { ok: false, error: 'Không có phương thức "abc".' } }, ERR[500]],
  }),
];

/* ============================ WEBSOCKET ============================ */
const websocket = {
  screen: {
    title: { vi: 'WebSocket điều khiển màn hình (View Control)', en: 'Screen control WebSocket (View Control)' },
    address: '/xscreen-ws',
    fullExample: 'wss://domain.com/xscreen-ws',
    auth: {
      vi: 'Cookie view_token (HttpOnly) từ /api/view/{slug}/auth. Chỉ mở khi thiết bị ở chế độ điều khiển (view_only=false).',
      en: 'view_token cookie from /api/view/{slug}/auth. Only opens when device is in control mode (view_only=false).',
    },
    protocol: {
      vi: 'Subprotocol "RC" (JSON). Màn hình lấy qua ảnh /xscreen/snapshot; điều khiển gửi {mode:"norm-touch-down|move|up", x, y, norm:true, finger} với x,y chuẩn hoá 0–1.',
      en: 'Subprotocol "RC" (JSON). Screen via /xscreen/snapshot images; control sends {mode:"norm-touch-down|move|up", x, y, norm:true, finger} with normalized x,y.',
    },
    example: `const ws = new WebSocket((location.protocol==='https:'?'wss':'ws')+'://'+location.host+'/xscreen-ws', 'RC');
ws.onopen = () => ws.send(JSON.stringify({ mode:'norm-touch-down', x:0.5, y:0.5, norm:true, finger:1 }));
// ảnh màn hình: <img src="/xscreen/snapshot?ext=jpg&compress=0.5&zoom=0.7&t="+Date.now()>`,
  },
  io: {
    title: { vi: 'Socket.IO Dashboard (realtime)', en: 'Socket.IO Dashboard (realtime)' },
    address: '/socket.io',
    auth: { vi: 'Cookie admin_token (đăng nhập admin). Kết nối sẽ vào phòng "admins".', en: 'admin_token cookie (admin login). Joins the "admins" room.' },
    heartbeat: { vi: 'Socket.IO tự ping/pong; tự reconnect khi rớt mạng.', en: 'Socket.IO auto ping/pong; auto-reconnect on drop.' },
    receive: [
      { event: 'ready', desc: { vi: 'Kết nối thành công', en: 'Connected' }, payload: { ok: true, user: 'admin' } },
      { event: 'device_status', desc: { vi: 'Thiết bị online/offline', en: 'Device online/offline' }, payload: { id: 1, status: 'online', ping: 12 } },
      { event: 'device_ping', desc: { vi: 'Cập nhật ping', en: 'Ping update' }, payload: { id: 1, ping: 12 } },
      { event: 'viewers', desc: { vi: 'Bản đồ số viewer theo thiết bị', en: 'Viewer count map' }, payload: { 1: 2 } },
      { event: 'log', desc: { vi: 'Log realtime', en: 'Realtime log' }, payload: { ts: 1783792333131, level: 'info', event: 'viewer_connect', deviceId: 1 } },
    ],
    events: [
      { event: 'viewer_connected', desc: { vi: 'Có viewer kết nối (event log)', en: 'Viewer connected (log)' } },
      { event: 'viewer_disconnected', desc: { vi: 'Viewer ngắt (event log)', en: 'Viewer disconnected (log)' } },
      { event: 'kick_viewer', desc: { vi: 'Admin kick viewer (event log)', en: 'Admin kicked viewer (log)' } },
      { event: 'password_changed', desc: { vi: 'Đổi mật khẩu thiết bị (event log)', en: 'Device password changed (log)' } },
    ],
    example: `const socket = io({ path: '/socket.io', withCredentials: true });
socket.on('device_status', d => console.log('device', d.id, d.status));
socket.on('viewers', map => console.log('viewers', map));
socket.on('log', l => console.log('log', l.event));`,
  },
};

const meta = {
  title: 'View Control Gateway API',
  version: '1.0.0',
  description: {
    vi: 'Tài liệu API hệ thống Web Live Screen (View Control Gateway).',
    en: 'API documentation for the View Control Gateway live-screen system.',
  },
};

module.exports = { meta, AUTH, groups, endpoints, websocket };
