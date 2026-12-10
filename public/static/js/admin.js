/* admin.js — logic Dashboard Admin (SPA) */
'use strict';

/* ----------------------------- Tiện ích ----------------------------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function getCookie(name) {
  const m = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
  return m ? decodeURIComponent(m[1]) : '';
}

async function api(path, opts = {}) {
  const headers = { 'Content-Type': 'application/json' };
  const method = (opts.method || 'GET').toUpperCase();
  if (method !== 'GET') headers['x-csrf-token'] = getCookie('csrf_token');
  const res = await fetch('/api' + path, {
    method, headers, credentials: 'same-origin',
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  let data = {};
  try { data = await res.json(); } catch (_) {}
  if (res.status === 401) { showLogin(); throw new Error(data.error || 'unauthorized'); }
  if (!res.ok || data.ok === false) throw new Error(data.error || ('HTTP ' + res.status));
  return data;
}

function toast(msg, type = 'info') {
  const map = { info: 'text-bg-primary', ok: 'text-bg-success', err: 'text-bg-danger', warn: 'text-bg-warning' };
  const el = document.createElement('div');
  el.className = `toast align-items-center ${map[type] || map.info} border-0 show`;
  el.innerHTML = `<div class="d-flex"><div class="toast-body">${esc(msg)}</div>
    <button class="btn-close btn-close-white me-2 m-auto" data-bs-dismiss="toast"></button></div>`;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), 4000);
}

/* Lỗi JS ngầm -> HIỆN RA MÀN HÌNH. Trang chặn F12 nên không có lỗi nào tự thấy được:
   trước đây một lỗi giữa chừng làm nút bấm "không phản ứng" mà không để lại dấu vết nào. */
(function wireErrorToast() {
  let last = 0;
  const show = (what, e) => {
    const now = Date.now(); if (now - last < 1500) return; last = now;   // không spam khi lỗi lặp
    const m = (e && (e.message || e.reason && (e.reason.message || e.reason))) || e;
    try { toast(what + ': ' + String(m).slice(0, 160), 'err'); } catch (_) {}
  };
  window.addEventListener('error', (e) => show('Lỗi JS', e));
  window.addEventListener('unhandledrejection', (e) => show('Lỗi', e));
})();

// Thông báo STICKY (không tự tắt) khi thiết bị đổi mật khẩu do link hết hạn — kèm nút copy
const fmtBytes = (n) => { if (!n) return '0'; const u = ['B', 'KB', 'MB', 'GB']; let i = 0; while (n >= 1024 && i < 3) { n /= 1024; i++; } return n.toFixed(1) + u[i]; };
const fmtTime = (ms) => new Date(ms).toLocaleString('vi-VN');
const fmtDur = (s) => { const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60); return `${d}d ${h}h ${m}m`; };
// IP -> số để sort đúng theo octet (192.168.1.9 < 192.168.1.10). Host không phải IP xếp cuối.
const ipNum = (h) => { const p = String(h || '').split('.'); return (p.length === 4 && p.every((o) => o !== '' && !isNaN(o))) ? p.reduce((a, o) => a * 256 + (+o), 0) : 1e12; };
// Gán STT đếm theo IP LAN (tăng dần) — dùng cho render đầu + khi có thay đổi realtime.
function applyDeviceOrder(devs) { [...devs].sort((a, b) => ipNum(a.host) - ipNum(b.host)).forEach((d, i) => { d.stt = i + 1; }); return devs; }

/* ----------------------------- Trạng thái ----------------------------- */
const state = { devices: [], customers: [], viewers: {}, socket: null, role: 'admin' };

// Các mốc thời hạn link (giây) dùng chung cho form thiết bị & tạo link
const TTL_OPTS = [[120, '2 phút'], [180, '3 phút'], [300, '5 phút'], [1800, '30 phút'], [3600, '1 giờ'], [21600, '6 giờ'], [43200, '12 giờ'], [86400, '24 giờ'], [259200, '3 ngày'], [604800, '7 ngày'], [0, 'Vĩnh viễn']];
function ttlOptions(sel) {
  const s = Number(sel);
  return TTL_OPTS.map(([v, l]) => `<option value="${v}" ${v === s ? 'selected' : ''}>${l}</option>`).join('');
}

/* ----------------------------- Đăng nhập ----------------------------- */
function showLogin() {
  $('#appView').classList.add('d-none');
  $('#loginView').classList.remove('d-none');
  if (state.socket) { state.socket.disconnect(); state.socket = null; }
}
function showApp() {
  $('#loginView').classList.add('d-none');
  $('#appView').classList.remove('d-none');
}

$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('#loginErr'); err.classList.add('d-none');
  try {
    const r = await api('/auth/login', { method: 'POST', body: { username: $('#loginUser').value, password: $('#loginPass').value } });
    state.role = r.user.role || 'admin';
    $('#whoami').textContent = r.user.username + (state.role !== 'admin' ? ` · ${state.role}` : '');
    showApp(); applyMenuByRole(); connectSocket(); route(startPage());
  } catch (ex) { err.textContent = ex.message; err.classList.remove('d-none'); }
});

$('#logoutBtn').addEventListener('click', async () => {
  try { await api('/auth/logout', { method: 'POST' }); } catch (_) {}
  showLogin();
});

/* ----------------------------- Socket.IO ----------------------------- */
function connectSocket() {
  if (state.socket) return;
  const s = io({ path: '/socket.io', withCredentials: true });
  state.socket = s;
  window.__adminSocket = s;   // synccontrol.js dùng chung để nhận luồng ảnh điều khiển
  s.on('connect', () => $('#connDot').className = 'dot dot-on');
  s.on('disconnect', () => $('#connDot').className = 'dot dot-off');
  s.on('device_status', (d) => {
    updateDeviceLocal(d.id, { status: d.status, last_ping: d.ping });
    caMarkDead(d.id, d.status !== 'online');      // thẻ đổi trạng thái NGAY, khỏi chờ vẽ lại cả lưới
    if (d.status !== 'online') caGridForget(d.id); // máy lên lại thì nạp ảnh mới ngay, không dùng mã cũ
    softRefreshDevices();
  });
  s.on('device_ping', (d) => { updateDeviceLocal(d.id, { last_ping: d.ping }); });
  s.on('viewers', (map) => {
    state.viewers = map || {};
    // Bản đồ này là NGUỒN CHUẨN số người xem hiện tại -> đồng bộ vào state.devices
    // để liveVc/Live hiện-ẩn đúng cả khi GIẢM về 0 (không còn dựa số cũ từ API).
    if (state.devices) state.devices.forEach((d) => { d.viewers = state.viewers[d.id] || 0; });
    softRefreshDevices();
  });
  s.on('log', (l) => {
    if (currentPage === 'logs' && state.logTable && state.logAll) {
      state.logAll.unshift(l);
      if (state.logAll.length > 500) state.logAll.pop();
      state.logTable.refresh(logFiltered());
    }
  });
  // Link hết hạn -> thiết bị tự đổi mật khẩu: hiện mật khẩu mới cho admin (không tự tắt)
  // Thiết bị đổi mật khẩu/thay đổi -> bảng Thiết bị tự cập nhật mật khẩu mới
  s.on('device_changed', async () => {
    if (currentPage === 'devices' && state.devTable) {
      try { const r = await api('/device/list'); state.devices = applyDeviceOrder(r.devices); state.devTable.refresh(r.devices); } catch (_) {}
    }
  });
}
function updateDeviceLocal(id, patch) {
  const d = state.devices.find((x) => x.id === id); if (d) Object.assign(d, patch);
}
function refreshIfPage(pages) { if (pages.includes(currentPage)) renderPage(currentPage, true); }
// Cập nhật bảng Thiết bị TẠI CHỖ (giữ nguyên sort/tìm kiếm/trang, KHÔNG gọi lại API) — hết "tự load" nhấp nháy.
function softRefreshDevices() {
  if (currentPage === 'devices' && state.devTable) state.devTable.refresh(state.devices);
  else if (currentPage === 'viewer') renderPage('viewer', true);
  else if (currentPage === 'live') reconcileLive(state.devices); // khách vào/ra -> cập nhật TỐI THIỂU (không dựng lại lưới, không gọi API, giữ vòng ảnh đang chạy)
}

/* ----------------------------- Bảng dữ liệu tái sử dụng ----------------------------- */
/**
 * Render bảng có: tìm kiếm, sắp xếp (click header), phân trang, export CSV, sticky header, empty state.
 * columns: [{ key, label, sortable, className, render(row)->html, value(row)->raw (dùng cho sort/search/export), export:false }]
 */
function dataTable(mount, opts) {
  const st = { page: 1, sort: opts.defaultSort || null, dir: opts.defaultDir || 1, q: '' };
  const val = (c, row) => (c.value ? c.value(row) : row[c.key]);

  function filtered() {
    let r = opts.rows || [];
    if (st.q) {
      const q = st.q.toLowerCase();
      r = r.filter((row) => opts.columns.some((c) => String(val(c, row) == null ? '' : val(c, row)).toLowerCase().includes(q)));
    }
    if (st.sort) {
      const c = opts.columns.find((x) => x.key === st.sort);
      if (c) r = r.slice().sort((a, b) => {
        let va = val(c, a), vb = val(c, b); va = va == null ? '' : va; vb = vb == null ? '' : vb;
        if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * st.dir;
        return String(va).localeCompare(String(vb), 'vi') * st.dir;
      });
    }
    return r;
  }
  function csv(rows) {
    const cols = opts.columns.filter((c) => c.export !== false);
    const esc2 = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    const lines = [cols.map((c) => esc2(c.label)).join(',')]
      .concat(rows.map((row) => cols.map((c) => esc2(val(c, row))).join(',')));
    const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    a.download = (opts.exportName || 'export') + '.csv'; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  }
  function render() {
    const all = filtered();
    const ps = opts.pageSize || 12;
    const pages = Math.max(1, Math.ceil(all.length / ps));
    if (st.page > pages) st.page = pages;
    const rows = all.slice((st.page - 1) * ps, st.page * ps);
    mount.innerHTML = `
      <div class="d-flex flex-wrap gap-2 mb-2 align-items-center">
        ${opts.toolbarLeft || ''}
        <div class="ms-auto d-flex gap-2">
          ${opts.search === false ? '' : `<input class="form-control form-control-sm dt-q" style="max-width:220px" placeholder="Tìm..." value="${esc(st.q)}">`}
          ${opts.export === false ? '' : '<button class="btn btn-sm btn-outline-secondary dt-exp" title="Xuất CSV"><i class="bi bi-download"></i></button>'}
        </div>
      </div>
      <div class="card-glass p-2 fade-in"><div class="table-responsive dt-scroll"><table class="table table-hover align-middle mb-0 tbl-sticky">
        <thead><tr>${opts.columns.map((c) => `<th class="${c.className || ''}${c.sortable ? ' dt-th-sort' : ''}" ${c.sortable ? `data-sort="${c.key}"` : ''}><span class="dt-th-in">${esc(c.label)}${c.sortable ? `<i class="bi ${st.sort === c.key ? (st.dir > 0 ? 'bi-sort-down-alt' : 'bi-sort-up') : 'bi-arrow-down-up'} dt-sort-ic${st.sort === c.key ? ' active' : ''}"></i>` : ''}</span></th>`).join('')}</tr></thead>
        <tbody>${rows.length
          ? rows.map((row) => `<tr>${opts.columns.map((c) => `<td class="${c.className || ''}">${c.render ? c.render(row) : esc(val(c, row))}</td>`).join('')}</tr>`).join('')
          : `<tr><td colspan="${opts.columns.length}"><div class="state-box"><i class="bi bi-inbox"></i><div class="state-title">${esc(opts.emptyText || 'Không có dữ liệu')}</div></div></td></tr>`}</tbody>
      </table></div>
      ${pages > 1 ? `<div class="d-flex justify-content-between align-items-center mt-2 px-1">
        <small class="text-secondary">${all.length} mục</small>
        <div class="btn-group btn-group-sm">
          <button class="btn btn-outline-secondary" data-pg="prev" ${st.page <= 1 ? 'disabled' : ''}>‹</button>
          <button class="btn btn-outline-secondary disabled">${st.page}/${pages}</button>
          <button class="btn btn-outline-secondary" data-pg="next" ${st.page >= pages ? 'disabled' : ''}>›</button>
        </div></div>` : ''}
      </div>`;
    const q = mount.querySelector('.dt-q');
    if (q) q.addEventListener('input', () => { st.q = q.value; st.page = 1; render(); const n = mount.querySelector('.dt-q'); if (n) { n.focus(); n.selectionStart = n.value.length; } });
    mount.querySelectorAll('[data-sort]').forEach((th) => th.addEventListener('click', () => { const k = th.dataset.sort; if (st.sort === k) st.dir = -st.dir; else { st.sort = k; st.dir = 1; } render(); }));
    mount.querySelectorAll('[data-pg]').forEach((b) => b.addEventListener('click', () => { st.page += b.dataset.pg === 'next' ? 1 : -1; render(); }));
    const ex = mount.querySelector('.dt-exp'); if (ex) ex.addEventListener('click', () => csv(all));
  }
  render();
  return { refresh: (newRows) => { if (newRows) opts.rows = newRows; render(); } };
}

/* ----------------------------- Router ----------------------------- */
let currentPage = 'dashboard';
const titles = { dashboard: 'Dashboard', devices: 'Thiết bị', customers: 'Khách hàng', live: 'Live Screen', controlall: 'Control All', viewer: 'Viewer', logs: 'Nhật ký', api: 'API Documentation', settings: 'Cài đặt', regsetting: 'Setting REG', luafiles: 'Lua Files', account: 'Tài khoản' };
// Phân quyền menu theo vai trò (đồng bộ với requireRole ở backend)
const MENU_ROLES = {
  dashboard: ['admin', 'manager', 'viewer', 'developer'],
  devices: ['admin', 'manager'],
  customers: ['admin', 'manager'],
  live: ['admin', 'manager', 'viewer'],
  controlall: ['admin', 'manager'],
  viewer: ['admin', 'manager', 'viewer'],
  logs: ['admin', 'manager', 'viewer'],
  api: ['admin', 'developer'],
  settings: ['admin'],
  regsetting: ['admin'],
  luafiles: ['admin'],
  account: ['admin', 'manager', 'viewer', 'developer'],
};
function pageAllowed(page) {
  const roles = MENU_ROLES[page];
  return !roles || roles.includes(state.role || 'admin');
}
function applyMenuByRole() {
  $$('#menu .nav-link').forEach((a) => a.classList.toggle('d-none', !pageAllowed(a.dataset.page)));
}

const validPage = (p) => Object.prototype.hasOwnProperty.call(titles, p);

$('#menu').addEventListener('click', (e) => {
  const a = e.target.closest('[data-page]'); if (!a) return;
  route(a.dataset.page);
});
$('#menuToggle').addEventListener('click', () => $('.sidebar').classList.toggle('open'));

/* Nút THU GỌN MENU (màn hình lớn): thu thanh bên còn dải icon, nhớ lại cho lần sau. */
(function setupSideToggle() {
  const btn = $('#sideToggle'); if (!btn) return;
  const KEY = 'admin_side_collapsed';
  const rd = () => { try { return localStorage.getItem(KEY) === '1'; } catch (e) { return false; } };
  const apply = (on) => {
    document.body.classList.toggle('side-collapsed', on);
    btn.title = on ? 'Hiện menu' : 'Ẩn menu';
    btn.setAttribute('aria-expanded', on ? 'false' : 'true');
  };
  apply(rd());
  btn.addEventListener('click', () => {
    const on = !document.body.classList.contains('side-collapsed');
    apply(on);
    try { localStorage.setItem(KEY, on ? '1' : '0'); } catch (e) {}
  });
})();

// Bấm logo/brand -> quay về Dashboard
const brandEl = $('#brandHome');
if (brandEl) brandEl.addEventListener('click', () => route('dashboard'));

// URL sạch (không dùng #). Dashboard = /admin ; trang khác = /admin/<page>
function pageUrl(page) { return page === 'dashboard' ? '/admin' : '/admin/' + page; }
function pageFromLocation() {
  // CHỈ lấy đoạn đầu: các trang có thể mang thêm đường dẫn con (vd /admin/luafiles/Scripts/main.lua)
  const p = location.pathname.replace(/^\/admin\/?/, '').replace(/\/+$/, '').split('/')[0];
  return validPage(p) ? p : 'dashboard';
}

function route(page, fromPop) {
  if (!validPage(page)) page = 'dashboard';
  if (!pageAllowed(page)) page = Object.keys(MENU_ROLES).find(pageAllowed) || 'account';
  currentPage = page;
  // Đổi URL bằng History API (không reload, KHÔNG có dấu #)
  if (!fromPop) {
    const u = pageUrl(page);
    const cur = location.pathname;
    // Đang ở ĐÚNG trang đó (kể cả khi URL có đường dẫn con như /admin/luafiles/A/B.lua) -> giữ nguyên URL
    const same = page === 'dashboard'
      ? (cur === '/' || cur === '/admin' || cur === '/admin/')
      : (cur === u || cur.startsWith(u + '/'));
    try { if (!same) history.pushState({ page }, '', u); } catch (_) {}
  }
  $$('#menu .nav-link').forEach((a) => a.classList.toggle('active', a.dataset.page === page));
  $('#pageTitle').textContent = titles[page] || page;
  $('.sidebar').classList.remove('open');
  renderPage(page);
}

// Back/forward của trình duyệt
window.addEventListener('popstate', () => {
  if ($('#appView').classList.contains('d-none')) return; // chưa đăng nhập -> bỏ qua
  route(pageFromLocation(), true);
});

/** Trang khởi điểm: theo URL nếu hợp lệ, mặc định Dashboard. */
function startPage() { return pageFromLocation(); }

async function renderPage(page, silent) {
  const c = $('#content');
  const px = $('#pageExtra'); if (px) px.innerHTML = '';    // xoá phụ đề cạnh tiêu đề khi đổi trang
  if (page !== 'dashboard') clearInterval(state.dashTimer); // dừng cập nhật dashboard khi rời trang
  if (page !== 'live' && page !== 'controlall') stopLivePolling(); // dừng poll ảnh khi rời cả Live lẫn Control All
  if (page !== 'controlall') clearInterval(state.caWatchTimer);    // dừng theo dõi tập máy của Control All
  if (page !== 'controlall' && state.gridCtl) { try { state.gridCtl.destroy(); } catch (_) {} state.gridCtl = null; } // đóng kênh điều khiển trực tiếp
  if (!silent) c.innerHTML = '<div class="text-center text-secondary py-5"><div class="spinner-border"></div></div>';
  try {
    if (page === 'dashboard') return renderDashboard(c);
    if (page === 'devices') return renderDevices(c);
    if (page === 'customers') return renderCustomers(c);
    if (page === 'live') return renderLive(c);
    if (page === 'controlall') return renderControlAll(c);
    if (page === 'viewer') return renderViewer(c);
    if (page === 'logs') return renderLogs(c);
    if (page === 'api') return renderApi(c);
    if (page === 'settings') return renderSettings(c);
    if (page === 'regsetting') return renderRegSetting(c);
    if (page === 'luafiles') return renderLuaFiles(c);
    if (page === 'account') return renderAccount(c);
  } catch (ex) { c.innerHTML = `<div class="alert alert-danger">${esc(ex.message)}</div>`; }
}

/* ----------------------------- DASHBOARD ----------------------------- */
function dashCards(stats) {
  return [
    ['total', 'Tổng thiết bị', stats.total, 'bi-phone', 'text-info'],
    ['online', 'Online', stats.online, 'bi-wifi', 'text-success'],
    ['offline', 'Offline', stats.offline, 'bi-wifi-off', 'text-secondary'],
    ['viewers', 'Đang xem', stats.viewers, 'bi-eye', 'text-warning'],
    ['uptime', 'Uptime', fmtDur(stats.uptime), 'bi-clock', 'text-info'],
    ['mem', 'RAM', fmtBytes(stats.mem), 'bi-memory', 'text-info'],
    ['today', 'Xem hôm nay', stats.viewsToday, 'bi-calendar-day', 'text-success'],
    ['week', 'Xem tuần', stats.viewsWeek, 'bi-calendar-week', 'text-success'],
    ['month', 'Xem tháng', stats.viewsMonth, 'bi-calendar-month', 'text-success'],
  ];
}
function dashCardValue(id, stats) {
  const m = { total: stats.total, online: stats.online, offline: stats.offline, viewers: stats.viewers,
    uptime: fmtDur(stats.uptime), mem: fmtBytes(stats.mem), today: stats.viewsToday, week: stats.viewsWeek, month: stats.viewsMonth };
  return m[id];
}

async function renderDashboard(c) {
  clearInterval(state.dashTimer);
  const [stats, tun] = await Promise.all([
    api('/log/stats').then((r) => r.stats),
    api('/system/tunnel').then((r) => r.tunnel).catch(() => null),
  ]);
  const cards = dashCards(stats);
  const tunBar = tun ? `
    <div class="card-glass p-2 px-3 mb-3 fade-in d-flex flex-wrap align-items-center gap-2">
      <i class="bi bi-cloud ${tun.connected ? 'text-success' : 'text-secondary'}"></i>
      <span class="fw-semibold">Cloudflare Tunnel</span>
      <span class="badge ${tun.connected ? 'badge-on' : 'badge-off'}">${tun.connected ? 'Connected' : 'Local Mode'}</span>
      <span class="text-secondary small ms-auto mono">${esc(tun.public_url || '')}</span>
      <button class="btn btn-sm btn-outline-info icon" title="Copy" onclick="copyText('${esc(tun.public_url || '')}').then(o=>toast(o!==false?'Đã copy URL':'',o!==false?'ok':'warn'))"><i class="bi bi-clipboard"></i></button>
    </div>` : '';
  c.innerHTML = tunBar + `
    <div class="row g-3 fade-in">${cards.map(([id, l, v, ic, cl]) => `
      <div class="col-6 col-md-4 col-xl-3">
        <div class="stat"><div class="d-flex justify-content-between"><span class="lbl">${l}</span><i class="bi ${ic} ${cl}"></i></div>
        <div class="val ${cl}" id="stat_${id}">${esc(v)}</div></div>
      </div>`).join('')}</div>
    <div class="card-glass p-3 mt-3 fade-in">
      <div class="d-flex justify-content-between align-items-center mb-2 flex-wrap gap-2">
        <span class="fw-semibold"><i class="bi bi-graph-up-arrow text-info"></i> Online & Viewer realtime</span>
        <div class="d-flex align-items-center gap-3 small">
          <span class="lg-chip"><span class="lg-dot on"></span>Online <b id="lg_on">${stats.online || 0}</b></span>
          <span class="lg-chip"><span class="lg-dot vw"></span>Viewer <b id="lg_vw">${stats.viewers || 0}</b></span>
          <span class="text-secondary d-none d-sm-inline">· 3s</span>
        </div>
      </div>
      <div style="position:relative;height:130px"><canvas id="dashChart"></canvas></div>
    </div>`;
  initDashChart();
  pushDashPoint(stats);
  // Tự cập nhật số liệu + biểu đồ (không reload trang)
  state.dashTimer = setInterval(async () => {
    try {
      const s = (await api('/log/stats')).stats;
      dashCards(s).forEach(([id]) => { const el = $('#stat_' + id); if (el) el.textContent = dashCardValue(id, s); });
      const on = $('#lg_on'); if (on) on.textContent = s.online || 0;
      const vw = $('#lg_vw'); if (vw) vw.textContent = s.viewers || 0;
      pushDashPoint(s);
    } catch (_) {}
  }, 3000);
}

function initDashChart() {
  state.dashSeries = state.dashSeries || [];
  const ctx = $('#dashChart'); if (!ctx || !window.Chart) return;
  if (state.dashChart) { try { state.dashChart.destroy(); } catch (_) {} }
  const grid = 'rgba(148,163,184,.15)';
  state.dashChart = new Chart(ctx, {
    type: 'line',
    data: {
      labels: state.dashSeries.map((p) => p.t),
      datasets: [
        { label: 'Online', data: state.dashSeries.map((p) => p.online), borderColor: '#22c55e', backgroundColor: 'rgba(34,197,94,.12)', fill: true, tension: .35, pointRadius: 0, borderWidth: 2 },
        { label: 'Viewer', data: state.dashSeries.map((p) => p.viewers), borderColor: '#f59e0b', backgroundColor: 'rgba(245,158,11,.12)', fill: true, tension: .35, pointRadius: 0, borderWidth: 2 },
      ],
    },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false,
      interaction: { intersect: false, mode: 'index' },
      scales: { x: { grid: { display: false }, border: { display: false }, ticks: { maxTicksLimit: 5, color: '#94a3b8', font: { size: 10 } } },
        y: { beginAtZero: true, grid: { color: grid }, border: { display: false }, ticks: { precision: 0, color: '#94a3b8', maxTicksLimit: 4 } } },
      plugins: { legend: { display: false } },
    },
  });
}
function pushDashPoint(stats) {
  state.dashSeries = state.dashSeries || [];
  const now = new Date();
  const t = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
  state.dashSeries.push({ t, online: stats.online || 0, viewers: stats.viewers || 0 });
  if (state.dashSeries.length > 30) state.dashSeries.shift();
  const ch = state.dashChart; if (!ch) return;
  ch.data.labels = state.dashSeries.map((p) => p.t);
  ch.data.datasets[0].data = state.dashSeries.map((p) => p.online);
  ch.data.datasets[1].data = state.dashSeries.map((p) => p.viewers);
  ch.update('none');
}

/* ----------------------------- DEVICES ----------------------------- */
// light=true: bản nhẹ (không kèm mật khẩu web) — dùng cho Live/Control All/vòng poll. Bảng Thiết bị gọi bản đầy đủ.
async function loadDevices(light) { const r = await api('/device/list' + (light ? '?light=1' : '')); state.devices = r.devices; return r.devices; }
async function loadCustomers() { const r = await api('/customer/list'); state.customers = r.customers; return r.customers; }

async function renderDevices(c) {
  const [devs] = await Promise.all([loadDevices(), state.customers.length ? null : loadCustomers()]);
  const custName = (id) => { const x = state.customers.find((k) => k.id === id); return x ? x.name : '—'; };
  // STT đếm theo IP LAN (192.168.1.238 -> .239 -> ...); không lộ id thật trong DB.
  applyDeviceOrder(devs);
  c.innerHTML = '<div id="devTable"></div>';
  state.devTable = dataTable($('#devTable'), {
    rows: devs,
    exportName: 'devices',
    emptyText: 'Chưa có thiết bị',
    pageSize: 50,                     // hiện nhiều máy/trang -> dễ quản lý, đỡ phải lật trang
    defaultSort: 'stt', defaultDir: 1,
    toolbarLeft: '<button class="btn btn-info btn-sm" onclick="devModal()"><i class="bi bi-plus-lg"></i> Thêm thiết bị</button>' +
      '<button class="btn btn-success btn-sm" onclick="scanModal()"><i class="bi bi-broadcast-pin"></i> Quét IP</button>' +
      '<button class="btn btn-outline-secondary btn-sm" onclick="renderPage(\'devices\')" title="Tải lại"><i class="bi bi-arrow-clockwise"></i></button>',
    columns: [
      { key: 'stt', label: 'STT', sortable: true, className: 'text-secondary', value: (d) => d.stt },
      { key: 'name', label: 'Tên máy', sortable: true, value: (d) => d.name,
        render: (d) => `<div class="fw-semibold copyable" data-copy="${esc(d.name)}" title="Bấm để copy tên máy">${esc(d.name)}</div>`
          + `<small class="text-info mono copyable d-inline-flex align-items-center" data-copy="${esc(d.slug)}" title="Bấm để copy slug (link)"><i class="bi bi-link-45deg me-1"></i>${esc(d.slug)}</small>` },
      { key: 'model', label: 'Model/iOS', sortable: true, value: (d) => (d.model || '') + ' ' + (d.ios_version || ''),
        render: (d) => `${esc(d.model || '')}<br><small class="text-secondary">iOS ${esc(d.ios_version || '?')}</small>` },
      { key: 'host', label: 'Nội bộ', className: 'small', value: (d) => d.host,
        // Chỉ hiện IP nội bộ — ẩn 2 cổng kết nối phone (HTTP/WebSocket) cho gọn/bảo mật.
        render: (d) => `<div class="mono fw-semibold">${esc(d.host)}</div>` },
      { key: 'customer', label: 'Khách', sortable: true, value: (d) => custName(d.customer_id), render: (d) => esc(custName(d.customer_id)) },
      { key: 'web_password', label: 'Mật khẩu web', className: 'text-nowrap', value: (d) => d.web_password || '',
        render: (d) => d.web_password
          ? `<span class="mono fw-semibold copyable" data-copy="${esc(d.web_password)}" title="Bấm để copy mật khẩu"><i class="bi bi-clipboard me-1 text-secondary"></i>${esc(d.web_password)}</span>`
          : '<span class="text-secondary small" title="Đặt lại mật khẩu để hiển thị">—</span>' },
      { key: 'status', label: 'Trạng thái', sortable: true, value: (d) => d.status,
        render: (d) => `<span class="badge ${d.status === 'online' ? 'badge-on' : 'badge-off'}">${d.status}</span>${d.last_ping != null ? `<br><small class="text-secondary">${d.last_ping}ms</small>` : ''}` },
      { key: 'viewers', label: 'Viewer', sortable: true, className: 'text-center', value: (d) => d.viewers || 0,
        render: (d) => `${d.viewers || 0}${d.max_viewers ? '/' + d.max_viewers : ''}` },
      { key: 'act', label: 'Thao tác', className: 'text-end text-nowrap', export: false,
        render: (d) => `
        <a class="btn btn-sm btn-info icon" title="Kết nối / xem màn hình ngay" href="/api/device/connect/${d.id}" target="_blank" rel="noopener"><i class="bi bi-display"></i></a>
        <button class="btn btn-sm btn-outline-info icon" title="Copy link" onclick="copyLink(${d.id})"><i class="bi bi-link-45deg"></i></button>
        <button class="btn btn-sm btn-outline-warning icon" title="Tạo link hết hạn" onclick="linkModal(${d.id})"><i class="bi bi-clock-history"></i></button>
        <button class="btn btn-sm btn-outline-success icon" title="Test" onclick="testDev(${d.id})"><i class="bi bi-activity"></i></button>
        <button class="btn btn-sm btn-outline-secondary icon" title="Mật khẩu" onclick="pwModal(${d.id})"><i class="bi bi-key"></i></button>
        <button class="btn btn-sm btn-outline-danger icon" title="Kick tất cả" onclick="kickAll(${d.id})"><i class="bi bi-person-x"></i></button>
        <button class="btn btn-sm btn-outline-primary icon" title="Sửa" onclick="devModal(${d.id})"><i class="bi bi-pencil"></i></button>
        <button class="btn btn-sm btn-outline-${d.enabled ? 'secondary' : 'success'} icon" title="${d.enabled ? 'Tắt' : 'Bật'}" onclick="toggleDev(${d.id},${d.enabled ? 0 : 1})"><i class="bi bi-power"></i></button>
        <button class="btn btn-sm btn-outline-danger icon" title="Xóa" onclick="delDev(${d.id})"><i class="bi bi-trash"></i></button>` },
    ],
  });
}

window.devModal = async function (id) {
  if (!state.customers.length) await loadCustomers();
  const d = id ? state.devices.find((x) => x.id === id) : {};
  const opts = ['<option value="">— Không —</option>'].concat(state.customers.map((c) =>
    `<option value="${c.id}" ${d.customer_id === c.id ? 'selected' : ''}>${esc(c.name)}</option>`)).join('');
  modal(id ? 'Sửa thiết bị' : 'Thêm thiết bị', `
    <div class="row g-2">
      <div class="col-6"><label class="form-label">Tên máy *</label><input id="f_name" class="form-control" value="${esc(d.name || '')}"></div>
      <div class="col-6"><label class="form-label">Slug (link)</label><input id="f_slug" class="form-control mono" value="${esc(d.slug || '')}" placeholder="tự sinh"></div>
      <div class="col-6"><label class="form-label">Model</label><input id="f_model" class="form-control" value="${esc(d.model || '')}"></div>
      <div class="col-6"><label class="form-label">iOS</label><input id="f_ios" class="form-control" value="${esc(d.ios_version || '')}"></div>
      <div class="col-6"><label class="form-label">IP nội bộ (host) ${id ? '' : '<span class="text-secondary">(để trống = Tên máy)</span>'}</label><input id="f_host" class="form-control mono" value="${esc(d.host || '')}" placeholder="${id ? '' : 'Để trống sẽ lấy Tên máy'}"></div>
      <div class="col-3"><label class="form-label">Port HTTP <i class="bi bi-info-circle text-secondary" title="Cổng màn hình View Control (mặc định 46952)"></i></label><input id="f_port" type="number" class="form-control" value="${d.http_port || 46952}"></div>
      <div class="col-3"><label class="form-label">WS port <i class="bi bi-info-circle text-secondary" title="Cổng WebSocket điều khiển (mặc định 46968)"></i></label><input id="f_wsport" type="number" class="form-control" value="${d.ws_port || 46968}"></div>
      <div class="col-6"><label class="form-label">Website Password ${id ? '(để trống = giữ nguyên)' : '(để trống = tự sinh)'}</label><input id="f_web" type="password" class="form-control" placeholder="${id ? '••••' : 'Để trống sẽ tự tạo mật khẩu'}"></div>
      <div class="col-6"><label class="form-label">Khách hàng</label><select id="f_cust" class="form-select">${opts}</select></div>
      <div class="col-3"><label class="form-label">Max viewer</label><input id="f_max" type="number" class="form-control" value="${d.max_viewers != null ? d.max_viewers : 1}"></div>
      <div class="col-3"><label class="form-label">View only</label><select id="f_vo" class="form-select"><option value="1" ${d.view_only !== false ? 'selected' : ''}>Bật</option><option value="0" ${d.view_only === false ? 'selected' : ''}>Tắt</option></select></div>
      <div class="col-6"><label class="form-label">Tự đá kết nối sau <i class="bi bi-info-circle text-secondary" title="Hết thời gian này khách bị ngắt tự động. Cũng là thời hạn mặc định khi tạo link. Vĩnh viễn = không tự đá."></i></label><select id="f_ttl" class="form-select">${ttlOptions(d.default_link_ttl != null ? d.default_link_ttl : 180)}</select></div>
      <div class="col-12"><label class="form-label">Ghi chú</label><textarea id="f_note" class="form-control" rows="2">${esc(d.note || '')}</textarea></div>
    </div>`, async () => {
    // Chỉ còn 1 loại màn: View Control (XXTouch web). VNC đã gỡ.
    const body = {
      name: $('#f_name').value.trim(), slug: $('#f_slug').value.trim() || undefined,
      model: $('#f_model').value, ios_version: $('#f_ios').value,
      host: $('#f_host').value.trim(),
      screen_type: 'xxxviewcontrol',
      http_port: +$('#f_port').value || 46952,
      ws_port: +$('#f_wsport').value || 46968,
      customer_id: $('#f_cust').value || '', max_viewers: +$('#f_max').value,
      view_only: $('#f_vo').value === '1', default_link_ttl: +$('#f_ttl').value, note: $('#f_note').value,
    };
    if ($('#f_web').value) body.web_password = $('#f_web').value;
    let addRes = null;
    if (id) { body.id = id; await api('/device/update', { method: 'POST', body }); }
    else addRes = await api('/device/add', { method: 'POST', body });
    if (addRes && addRes.web_password) {           // không nhập pass -> server tự sinh (KHÔNG tự copy)
      toast('Đã tạo máy · Mật khẩu web tự sinh: ' + addRes.web_password, 'ok');
    } else {
      toast('Đã lưu thiết bị', 'ok');
    }
    renderPage('devices');
  });
};
// (Đã gỡ VNC — không còn chọn loại màn; hàm giữ lại rỗng để tương thích nếu còn tham chiếu)
window.toggleScreenType = function () {};

// QUÉT & THÊM NHIỀU IP 1 LẦN: mỗi IP/dải 1 dòng + nút chọn nhanh lớp mạng. (Cổng mặc định 46952 — ẩn.)
window.scanModal = function () {
  modal('Quét & thêm thiết bị (theo IP)', `
    <label class="form-label">IP / dải cần quét <span class="text-secondary">— mỗi mục 1 dòng</span></label>
    <textarea id="sc_range" class="form-control mono" rows="3" spellcheck="false" placeholder="192.168.1.238 · 192.168.1.1-254 · 192.168.1.*"></textarea>
    <div class="sc-quick">
      <span class="text-secondary small">Chọn nhanh lớp mạng:</span>
      <div class="input-group input-group-sm sc-base-ig"><input id="sc_base" class="form-control mono" value="192.168"><span class="input-group-text">.</span></div>
      <span id="sc_octets" class="sc-octs"></span>
      <span class="text-secondary small">.*</span>
    </div>
    <div class="form-text">Bấm số = thêm/bỏ cả lớp <b>N</b>.* · cổng mặc định 46952.</div>
    <div class="mt-3"><button id="sc_go" class="btn btn-success"><i class="bi bi-broadcast-pin"></i> Quét</button></div>
    <div id="sc_status" class="small text-secondary mt-2"></div>
    <div id="sc_results" class="mt-2"></div>
  `, async () => {
    const hosts = Array.from(document.querySelectorAll('#sc_results .sc-cb:checked')).map((b) => b.value);
    if (!hosts.length) { toast('Chưa chọn máy nào để thêm', 'warn'); return false; }
    const r = await api('/device/add-bulk', { method: 'POST', body: { hosts } });
    toast('Đã thêm ' + ((r.added || []).length) + ' máy' + (r.skipped && r.skipped.length ? ' · bỏ ' + r.skipped.length + ' (đã có)' : ''), 'ok');
    renderPage('devices');
  }, () => {
    const saveBtn = document.querySelector('#modalSave');
    if (saveBtn) { saveBtn.innerHTML = '<i class="bi bi-plus-lg"></i> Thêm đã chọn'; saveBtn.disabled = true; }
    const ta = $('#sc_range'), octWrap = document.querySelector('#sc_octets'), baseInp = $('#sc_base');
    const base = () => (baseInp.value.trim().replace(/\.+$/, '') || '192.168');
    const lines = () => ta.value.split(/\n/).map((s) => s.trim()).filter(Boolean);
    const syncChips = () => { const set = new Set(lines()); const b = base(); octWrap.querySelectorAll('.sc-oct').forEach((btn) => btn.classList.toggle('on', set.has(b + '.' + btn.dataset.o + '.*'))); };
    let html = ''; for (let i = 0; i <= 15; i++) html += `<button type="button" class="sc-oct" data-o="${i}">${i}</button>`;
    octWrap.innerHTML = html;
    octWrap.querySelectorAll('.sc-oct').forEach((btn) => btn.addEventListener('click', () => {
      const line = base() + '.' + btn.dataset.o + '.*'; const arr = lines(); // vd 192.168.1.* (cả lớp)
      const i = arr.indexOf(line);
      if (i >= 0) arr.splice(i, 1); else arr.push(line);
      ta.value = arr.join('\n'); syncChips();
    }));
    ta.addEventListener('input', syncChips); baseInp.addEventListener('input', syncChips);
    const goBtn = document.querySelector('#sc_go');
    const doScan = async () => {
      const range = ta.value.trim(); if (!range) { toast('Nhập IP / dải hoặc chọn lớp mạng', 'warn'); return; }
      const st = $('#sc_status'), rc = $('#sc_results');
      goBtn.disabled = true; goBtn.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Đang quét…';
      st.textContent = 'Đang dò…'; rc.innerHTML = '';
      try {
        const r = await api('/device/scan', { method: 'POST', body: { range } });
        const found = r.results || []; const news = found.filter((x) => !x.exists);
        st.innerHTML = `Quét <b>${r.scanned}</b> IP · online <b>${found.length}</b> · <b class="text-success">${news.length}</b> mới · ${found.length - news.length} đã có`;
        if (!found.length) { rc.innerHTML = '<div class="text-secondary small py-2">Không thấy máy nào online. Kiểm tra lại IP/mạng.</div>'; if (saveBtn) saveBtn.disabled = true; return; }
        rc.innerHTML = `<div class="d-flex align-items-center gap-2 mb-2">
            <button class="btn btn-sm btn-outline-secondary" id="sc_all"><i class="bi bi-check2-all"></i> Chọn hết (mới)</button>
            <button class="btn btn-sm btn-outline-secondary" id="sc_none">Bỏ chọn</button></div>
          <div class="sc-list">${found.map((x) => `
            <label class="sc-row${x.exists ? ' exists' : ''}">
              <input type="checkbox" class="sc-cb" value="${esc(x.host)}" ${x.exists ? 'disabled' : 'checked'}>
              <span class="sc-dot"></span><span class="sc-ip mono">${esc(x.host)}</span>
              <span class="sc-ping text-secondary">${x.ping != null ? x.ping + 'ms' : ''}</span>
              <span class="sc-tag ${x.exists ? 'text-secondary' : 'text-success'}">${x.exists ? 'đã có' : 'MỚI'}</span>
            </label>`).join('')}</div>`;
        const upd = () => { if (saveBtn) saveBtn.disabled = !document.querySelector('#sc_results .sc-cb:checked'); };
        rc.querySelectorAll('.sc-cb').forEach((cb) => cb.addEventListener('change', upd));
        const allb = $('#sc_all'), noneb = $('#sc_none');
        if (allb) allb.addEventListener('click', () => { rc.querySelectorAll('.sc-cb:not(:disabled)').forEach((cb) => { cb.checked = true; }); upd(); });
        if (noneb) noneb.addEventListener('click', () => { rc.querySelectorAll('.sc-cb').forEach((cb) => { cb.checked = false; }); upd(); });
        upd();
      } catch (e) { st.innerHTML = '<span class="text-danger">Lỗi quét: ' + esc(e.message) + '</span>'; }
      finally { goBtn.disabled = false; goBtn.innerHTML = '<i class="bi bi-broadcast-pin"></i> Quét'; }
    };
    if (goBtn) goBtn.addEventListener('click', doScan);
  });
};

// Copy an toàn: dùng Clipboard API nếu có (https/localhost), fallback execCommand cho http-LAN.
async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (_) { /* rơi xuống fallback */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.focus(); ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch (_) { return false; }
}
window.copyText = copyText;
// synccontrol.js dùng chung hộp xác nhận này.
// KHÔNG bọc lại kiểu (o)=>confirmDialog(o): file này là script thường nên 'function confirmDialog'
// CHÍNH LÀ window.confirmDialog -> bọc lại là tự gán đè lên chính nó, gọi phát nào cũng đệ quy
// vô hạn (Maximum call stack size exceeded) và hộp thoại không bao giờ hiện.
window.confirmDialog = confirmDialog;
window.promptDialog = promptDialog;

// Hiển thị hộp link (input + Mở + Copy) — tái sử dụng cho copyLink & linkModal.
function linkResultHtml(url, expiresAt, password, urlAuto) {
  const exp = expiresAt ? `<div class="small text-secondary mt-1">Hết hạn: ${fmtTime(expiresAt)}</div>` : '';
  const pw = password ? `
    <label class="form-label small mt-2">Mật khẩu xem (mới)</label>
    <div class="input-group">
      <input id="l_pw" class="form-control mono" value="${esc(password)}" readonly onclick="this.select()">
      <button class="btn btn-outline-info" type="button" onclick="copyText($('#l_pw').value).then(o=>toast(o?'Đã copy mật khẩu':'Chọn & Ctrl+C', o?'ok':'warn'))"><i class="bi bi-clipboard"></i></button>
    </div>
    <div class="small text-warning mt-1">Gửi cả link + mật khẩu này cho khách. Khách cũ (pass cũ) không vào được nữa.</div>` : '';
  const autoBlock = urlAuto ? `
    <label class="form-label small mt-3"><i class="bi bi-unlock text-success"></i> Link vào thẳng — KHÔNG cần mật khẩu (đã mã hóa)</label>
    <div class="input-group">
      <input id="l_urlk" class="form-control mono" value="${esc(urlAuto)}" readonly onclick="this.select()">
      <button class="btn btn-outline-info" type="button" onclick="copyText($('#l_urlk').value).then(o=>toast(o?'Đã copy link vào thẳng':'Chọn & Ctrl+C', o?'ok':'warn'))"><i class="bi bi-clipboard"></i></button>
      <a class="btn btn-outline-success" href="${esc(urlAuto)}" target="_blank" rel="noopener"><i class="bi bi-box-arrow-up-right"></i> Mở</a>
    </div>
    <div class="small text-secondary mt-1">Chỉ đúng URL này (đã mã hóa) mới xem được — vào thẳng, không cần nhập mật khẩu.</div>` : '';
  return `<div class="mt-3">
    <label class="form-label small">Link cần mật khẩu</label>
    <div class="input-group">
      <input id="l_url" class="form-control mono" value="${esc(url)}" readonly onclick="this.select()">
      <button class="btn btn-outline-info" type="button" onclick="copyText($('#l_url').value).then(o=>toast(o?'Đã copy link':'Không copy được, hãy chọn & Ctrl+C', o?'ok':'warn'))"><i class="bi bi-clipboard"></i></button>
      <a class="btn btn-outline-success" href="${esc(url)}" target="_blank" rel="noopener"><i class="bi bi-box-arrow-up-right"></i> Mở</a>
    </div>${exp}${pw}${autoBlock}</div>`;
}

// Bấm vào ô (tên máy / slug / mật khẩu...) là copy luôn — data-copy chứa giá trị
window.copyCell = function (el) {
  const v = (el.dataset.copy != null ? el.dataset.copy : el.textContent).trim();
  if (!v) { toast('Không có gì để copy', 'warn'); return; }
  copyText(v).then((o) => {
    toast(o !== false ? ('Đã copy: ' + v) : 'Chọn & Ctrl+C', o !== false ? 'ok' : 'warn');
    if (o !== false) { el.classList.add('copied'); setTimeout(() => el.classList.remove('copied'), 600); }
  });
};

// Event delegation: mọi phần tử .copyable (kể cả sinh động trong bảng, bấm trúng icon con)
// đều copy được — không phụ thuộc inline onclick.
document.addEventListener('click', (e) => {
  const el = e.target.closest('.copyable');
  if (el && el.dataset.copy != null) { e.preventDefault(); window.copyCell(el); }
});

window.copyLink = async function (id) {
  const d = state.devices.find((x) => x.id === id);
  const r = await api('/device/link/' + d.slug);
  const ok = await copyText(r.url);
  toast((ok ? 'Đã copy: ' : 'Link: ') + r.url, 'ok');
};
window.linkModal = function (id) {
  const dev = state.devices.find((x) => x.id === id);
  const defTtl = dev && dev.default_link_ttl != null ? dev.default_link_ttl : 180; // mặc định theo thiết bị (3 phút)
  modal('Tạo link có thời hạn', `
    <label class="form-label">Thời hạn</label>
    <select id="l_ttl" class="form-select">${ttlOptions(defTtl)}</select>
    <label class="form-label mt-3">Quyền của link</label>
    <select id="l_view" class="form-select">
      <option value="">Theo thiết bị (${dev && dev.view_only === false ? 'điều khiển' : 'chỉ xem'})</option>
      <option value="1">Chỉ xem (không cho điều khiển)</option>
      <option value="0">Cho điều khiển</option>
    </select>
    <div class="form-check mt-3">
      <input class="form-check-input" type="checkbox" id="l_setpw" checked>
      <label class="form-check-label" for="l_setpw">
        <b>Tạo mật khẩu xem mới</b> <span class="text-secondary">(trả về kèm link — khoá khách cũ)</span>
      </label>
    </div>
    <div class="form-check mt-2">
      <input class="form-check-input" type="checkbox" id="l_rotate" checked>
      <label class="form-check-label" for="l_rotate">
        Hết hạn thì <b>tự đổi mật khẩu thiết bị</b> <span class="text-secondary">(khoá khách cũ — pass cũ hết dùng được)</span>
      </label>
    </div>
    <div id="l_out"></div>`, async () => {
    const body = { id, ttl: +$('#l_ttl').value, rotate_on_expire: $('#l_rotate').checked, set_password: $('#l_setpw').checked };
    const vp = $('#l_view').value;                    // '' = theo thiết bị; '1' = chỉ xem; '0' = điều khiển
    if (vp === '1') body.viewphone = true; else if (vp === '0') body.viewphone = false;
    const r = await api('/device/create-link', { method: 'POST', body });
    // Hiển thị link (+ mật khẩu mới nếu có) ngay trong modal.
    $('#l_out').innerHTML = linkResultHtml(r.url, r.expires_at, r.password, r.url_auto);
    const ok = await copyText(r.url);
    toast(ok ? 'Đã tạo & copy link' : 'Đã tạo link (bấm Copy để sao chép)', 'ok');
    return false; // giữ modal mở để hiện link
  });
};
window.testDev = async function (id) {
  toast('Đang test...', 'info');
  const r = await api('/device/test', { method: 'POST', body: { id } });
  toast(r.online ? `Online (${r.ping}ms)` : 'Offline / không kết nối được', r.online ? 'ok' : 'err');
};
window.kickAll = async function (id) {
  const ok = await confirmDialog({ title: 'Kick toàn bộ người xem?', message: 'Mọi khách đang xem thiết bị này sẽ bị ngắt kết nối ngay.', confirmText: 'Kick tất cả', confirmIcon: 'bi-person-x', danger: true });
  if (!ok) return;
  const r = await api('/device/kick-all', { method: 'POST', body: { id } });
  toast(`Đã kick ${r.kicked} viewer`, 'ok');
};
window.pwModal = function (id) {
  modal('Đổi mật khẩu website', `
    <label class="form-label">Mật khẩu mới</label>
    <div class="input-group">
      <input id="p_new" class="form-control" placeholder="Nhập mật khẩu">
      <button class="btn btn-outline-info" type="button" onclick="randPw(${id})">Random</button>
    </div>
    <small class="text-secondary">Đổi xong sẽ ngắt toàn bộ phiên đang xem.</small>`, async () => {
    const v = $('#p_new').value.trim();
    if (!v) { toast('Nhập mật khẩu', 'warn'); return false; }
    await api('/device/change-password', { method: 'POST', body: { id, web_password: v } });
    toast('Đã đổi mật khẩu & ngắt phiên cũ', 'ok');
  });
};
window.randPw = async function (id) {
  const r = await api('/device/random-password', { method: 'POST', body: { id } });
  $('#p_new').value = r.password;
  await navigator.clipboard.writeText(r.password).catch(() => {});
  toast('Đã random & copy: ' + r.password, 'ok');
};
window.toggleDev = async function (id, enable) {
  await api('/device/' + (enable ? 'enable' : 'disable'), { method: 'POST', body: { id } });
  toast(enable ? 'Đã bật' : 'Đã tắt', 'ok'); renderPage('devices');
};
window.delDev = async function (id) {
  const d = (state.devices || []).find((x) => x.id === id);
  const ok = await confirmDialog({ title: 'Xoá thiết bị?', subject: d ? (d.name || d.host) : ('ID ' + id), message: 'Thiết bị sẽ bị xoá khỏi hệ thống. KHÔNG thể hoàn tác.', confirmText: 'Xoá thiết bị', confirmIcon: 'bi-trash', danger: true });
  if (!ok) return;
  await api('/device/delete', { method: 'POST', body: { id } });
  toast('Đã xóa', 'ok'); renderPage('devices');
};

/* ----------------------------- CUSTOMERS ----------------------------- */
async function renderCustomers(c) {
  const custs = await loadCustomers();
  c.innerHTML = '<div id="custTable"></div>';
  dataTable($('#custTable'), {
    rows: custs, exportName: 'customers', emptyText: 'Chưa có khách', defaultSort: 'id',
    toolbarLeft: '<button class="btn btn-info btn-sm" onclick="custModal()"><i class="bi bi-plus-lg"></i> Thêm khách</button>',
    columns: [
      { key: 'id', label: 'ID', sortable: true },
      { key: 'name', label: 'Tên', sortable: true, render: (k) => `<span class="fw-semibold">${esc(k.name)}</span>` },
      { key: 'phone', label: 'SĐT', render: (k) => esc(k.phone || '') },
      { key: 'device_count', label: 'Số máy', sortable: true, className: 'text-center' },
      { key: 'expires_at', label: 'Hết hạn', sortable: true, value: (k) => k.expires_at || 0,
        render: (k) => k.expires_at ? fmtTime(k.expires_at) : '<span class="text-secondary">Vĩnh viễn</span>' },
      { key: 'act', label: 'Thao tác', className: 'text-end text-nowrap', export: false,
        render: (k) => `<button class="btn btn-sm btn-outline-primary icon" onclick="custModal(${k.id})"><i class="bi bi-pencil"></i></button>
          <button class="btn btn-sm btn-outline-danger icon" onclick="delCust(${k.id})"><i class="bi bi-trash"></i></button>` },
    ],
  });
}
window.custModal = function (id) {
  const k = id ? state.customers.find((x) => x.id === id) : {};
  const dtVal = k.expires_at ? new Date(k.expires_at - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '';
  modal(id ? 'Sửa khách' : 'Thêm khách', `
    <div class="row g-2">
      <div class="col-12"><label class="form-label">Tên *</label><input id="c_name" class="form-control" value="${esc(k.name || '')}"></div>
      <div class="col-6"><label class="form-label">SĐT</label><input id="c_phone" class="form-control" value="${esc(k.phone || '')}"></div>
      <div class="col-6"><label class="form-label">Hết hạn</label><input id="c_exp" type="datetime-local" class="form-control" value="${dtVal}"></div>
      <div class="col-12"><label class="form-label">Ghi chú</label><textarea id="c_note" class="form-control" rows="2">${esc(k.note || '')}</textarea></div>
    </div>`, async () => {
    const body = { name: $('#c_name').value.trim(), phone: $('#c_phone').value, note: $('#c_note').value,
      expires_at: $('#c_exp').value ? new Date($('#c_exp').value).getTime() : '' };
    if (id) { body.id = id; await api('/customer/update', { method: 'POST', body }); }
    else await api('/customer/add', { method: 'POST', body });
    toast('Đã lưu khách', 'ok'); renderPage('customers');
  });
};
window.delCust = async function (id) {
  const c = (state.customers || []).find((x) => x.id === id);
  const ok = await confirmDialog({ title: 'Xoá khách hàng?', subject: c ? c.name : ('ID ' + id), message: 'Khách sẽ bị xoá khỏi danh sách. Thiết bị đang gán sẽ về trạng thái chưa có khách.', confirmText: 'Xoá khách', confirmIcon: 'bi-trash', danger: true });
  if (!ok) return;
  await api('/customer/delete', { method: 'POST', body: { id } });
  toast('Đã xóa', 'ok'); renderPage('customers');
};

/* ----------------------------- LIVE SCREEN ----------------------------- */
const liveVc = (d) => Math.max(d.viewers || 0, (state.viewers && state.viewers[d.id]) || 0); // lấy giá trị lớn nhất -> không bị số cũ đè
// TẬP máy đang có khách (xem/điều khiển): lọc máy hợp lệ + có viewer, sort nhiều khách trước rồi theo IP LAN.
function computeWatching(devs) {
  const vc = liveVc;
  return (devs || [])
    .filter((d) => d.enabled && d.screen_type === 'xxxviewcontrol' && vc(d) > 0)
    .sort((a, b) => (vc(b) - vc(a)) || (ipNum(a.host) - ipNum(b.host)));
}
// Icon Lucide (inline SVG) cho Control All — nhẹ, không cần thư viện.
const CA_ICONS = {
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9z"/>',
  checksq: '<path d="m9 11 3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  play: '<polygon points="6 3 20 12 6 21 6 3"/>',
  square: '<rect x="5" y="5" width="14" height="14" rx="2"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M17 8l-5-5-5 5"/><path d="M12 3v12"/>',
  camera: '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/>',
  rotate: '<path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/>',
  maximize: '<path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/>',
  check: '<path d="M20 6L9 17l-5-5"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  phone: '<rect x="5" y="2" width="14" height="20" rx="3"/><path d="M12 18h.01"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M10 11v6"/><path d="M14 11v6"/>',
  folder: '<path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z"/>',
};
function caIco(n) { return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (CA_ICONS[n] || '') + '</svg>'; }

// HTML 1 thẻ phone Live — dùng CHUNG cho render đầy đủ & reconcile (một nguồn duy nhất, không lệch UI).
// pick=true (Control All): thẻ phone-farm CHỈ gồm TÊN + LIVE SCREEN (không IP/ping/thông tin dư).
function liveCardHtml(d, pick) {
  if (pick) {
    const on = d.status === 'online';
    const nm = esc(d.name || ('#' + d.id));
    return `<div class="live-card ca-card${on ? ' online' : ''}" data-id="${d.id}" data-name="${nm.toLowerCase()}" tabindex="0" title="Ctrl+bấm (hoặc nhấn giữ): chọn · Shift+bấm: chọn cả dải · Đúp: điều khiển · Chuột phải: menu">
        <div class="ca-bar"><span class="ca-dot${on ? ' on' : ''}"></span><span class="ca-nm">${nm}</span></div>
        <div class="ca-screen live-shot-wrap"><img class="live-shot" alt=""><div class="live-off"><span class="ca-spin"></span></div></div>
        <span class="ca-check">${caIco('check')}</span>
        <div class="ca-hover">
          <button class="ca-hbtn" data-act="shot" title="Chụp màn">${caIco('camera')}</button>
          <button class="ca-hbtn" data-act="rotate" title="Xoay màn">${caIco('rotate')}</button>
          <button class="ca-hbtn" data-act="deploy" title="Deploy Lua">${caIco('upload')}</button>
          <button class="ca-hbtn" data-act="full" title="Điều khiển">${caIco('maximize')}</button>
        </div>
      </div>`;
  }
  return `<div class="live-card" data-id="${d.id}">
        <div class="live-head"><span class="name" title="${esc(d.name)}">${esc(d.name)}</span><span class="badge badge-on flex-none"><i class="bi bi-eye"></i> ${liveVc(d)}</span></div>
        <div class="phone" onclick="liveZoom(${d.id})" title="Bấm để xem lớn"><div class="live-shot-wrap"><img class="live-shot" alt="màn hình"><div class="live-off"><span class="spinner-border spinner-border-sm text-info"></span></div></div></div>
        <a class="btn btn-sm btn-info w-100 mt-2" href="/api/device/connect/${d.id}" target="_blank" rel="noopener"><i class="bi bi-controller"></i> Điều khiển</a>
      </div>`;
}
// Control All: PHÓNG TO 1 máy -> cửa sổ nổi kéo-thả được để điều khiển gốc (đồng bộ nhóm nếu đang chọn).
window.caControl = function (id) {
  if (state.gridCtl && state.gridCtl.openFloat) { state.gridCtl.openFloat(id); return; } // cửa sổ NỔI (thấy lưới máy phía sau); nút ⛶ trong đó mở full XTouch
  const d = (state.devices || []).find((x) => x.id === id); // dự phòng nếu chưa gắn điều khiển-lưới
  if (d && window.openSyncControl) window.openSyncControl([{ id: d.id, slug: d.slug, name: d.name }]);
  else toast('Chưa tải được module điều khiển', 'err');
};
// Control All: XOAY màn 1 máy ngay trên ô lưới (dọc/ngang), nhớ theo máy — dùng chung với cửa sổ nổi.
window.caRotate = function (id) {
  if (!window.gcRot) return;
  const r = window.gcRot.next(id);
  const card = document.querySelector('.live-card[data-id="' + id + '"]');
  if (card) { const w = card.querySelector('.live-shot-wrap'), im = card.querySelector('.live-shot'); if (w && im && im.naturalWidth) window.gcRot.apply(w, im, im.naturalWidth, im.naturalHeight, r); }
};
async function renderLive(c) {
  state.liveContainer = c;
  const myId = (state.liveRenderId = (state.liveRenderId || 0) + 1);
  const devs = await loadDevices(true);
  if (myId !== state.liveRenderId || currentPage !== 'live') return; // đã có render mới hơn/rời trang -> bỏ (chống race, tránh mất màn)
  const vc = liveVc;
  // CHỈ hiện máy ĐANG CÓ KHÁCH xem/điều khiển — máy khác ẩn hết.
  const watching = computeWatching(devs);
  state.liveSetKey = watching.map((d) => d.id).join(',');
  let col = '240'; try { col = localStorage.getItem('live_col') || '240'; } catch (e) {}
  document.documentElement.style.setProperty('--live-col', col + 'px');
  // Phụ đề "N máy đang có khách" NẰM SAU tiêu đề Live Screen (gọn)
  const px = $('#pageExtra');
  if (px) px.innerHTML = watching.length ? `<span class="badge badge-on"><i class="bi bi-broadcast"></i> ${watching.length} máy đang có khách</span>` : '';
  c.innerHTML = watching.length ? `
    <div class="d-flex align-items-center gap-2 mb-3">
      <div class="ms-auto d-flex align-items-center gap-2"><span class="small text-secondary">Cỡ màn:</span>
        <div class="btn-group btn-group-sm live-size">
          <button class="btn btn-outline-secondary" data-col="160">Nhỏ</button>
          <button class="btn btn-outline-secondary" data-col="240">Vừa</button>
          <button class="btn btn-outline-secondary" data-col="330">Lớn</button>
          <button class="btn btn-outline-secondary" data-col="440">Rất lớn</button>
        </div>
      </div>
    </div>
    <div class="live-grid fade-in">${watching.map((d) => liveCardHtml(d)).join('')}</div>`
    : '<div class="state-box"><i class="bi bi-broadcast-pin"></i><div class="state-title">Chưa có khách nào xem</div><div class="text-secondary small">Khi có khách kết nối vào máy, màn hình thực sẽ tự hiện lên đây.</div></div>';
  wireLiveSize(col);
  startLivePolling(180);   // Live: mượt ~5fps (ít máy — chỉ máy đang có khách)
  startLiveWatch();
}
// Bấm vào phone -> xem LỚN (full res, mượt), đóng bằng X / bấm nền / Esc.
window.liveZoom = function (id) {
  const dev = state.devices.find((x) => x.id === id) || {};
  const ov = document.createElement('div');
  ov.className = 'live-zoom-ov';
  ov.innerHTML = `<div class="live-zoom-card">
    <div class="live-zoom-head"><span><i class="bi bi-phone"></i> ${esc(dev.name || '')}</span>
      <span class="d-flex gap-2"><a class="btn btn-sm btn-info" href="/api/device/connect/${id}" target="_blank" rel="noopener"><i class="bi bi-controller"></i> Điều khiển</a>
      <button class="btn btn-sm btn-outline-light zclose"><i class="bi bi-x-lg"></i></button></span></div>
    <div class="live-shot-wrap zoom"><img class="live-shot" alt="màn hình"><div class="live-off"><span class="spinner-border text-info"></span></div></div>
  </div>`;
  document.body.appendChild(ov);
  const gen = (state.zoomGen = (state.zoomGen || 0) + 1);
  const img = ov.querySelector('.live-shot');
  (function loop() {
    if (gen !== state.zoomGen || !document.body.contains(ov)) return;
    const p = new Image();
    p.onload = () => { img.src = p.src; if (p.naturalWidth && p.naturalHeight) { const w = ov.querySelector('.live-shot-wrap'); if (w) w.style.aspectRatio = p.naturalWidth + '/' + p.naturalHeight; } const o = ov.querySelector('.live-off'); if (o) o.remove(); if (gen === state.zoomGen) setTimeout(loop, 150); };
    p.onerror = () => { if (gen === state.zoomGen) setTimeout(loop, 500); };
    p.src = '/api/device/snapshot/' + id + '?ext=jpg&compress=0.7&zoom=1&t=' + Date.now();
  })();
  const close = () => { state.zoomGen = (state.zoomGen || 0) + 1; ov.remove(); document.removeEventListener('keydown', onEsc); };
  function onEsc(e) { if (e.key === 'Escape') close(); }
  ov.querySelector('.zclose').addEventListener('click', close);
  ov.addEventListener('click', (e) => { if (e.target === ov) close(); });
  document.addEventListener('keydown', onEsc);
};
// Kiểm tra định kỳ (an toàn khi lỡ event realtime): nếu TẬP máy đang xem đổi -> render lại Live.
function startLiveWatch() {
  clearInterval(state.liveWatchTimer);
  state.liveWatchTimer = setInterval(async () => {
    if (currentPage !== 'live') { clearInterval(state.liveWatchTimer); return; }
    try { reconcileLive(await loadDevices(true)); } catch (_) {} // làm mới an toàn (lỡ event) — vẫn cập nhật TỐI THIỂU
  }, 8000); // giãn ra (trước 3000ms) — đỡ SELECT * cạnh tranh CPU/DB với luồng snapshot đang chạy nhiều fps
}
// Cập nhật Live TỐI THIỂU: chỉ thêm/bớt/đổi-số thẻ máy thay đổi. KHÔNG dựng lại lưới, KHÔNG gọi API,
// KHÔNG restart vòng ảnh của các máy đang xem (giữ mượt) — chỉ khởi động vòng ảnh cho thẻ MỚI thêm.
function reconcileLive(devs) {
  if (currentPage !== 'live') return;
  const grid = document.querySelector('.live-grid');
  const watching = computeWatching(devs);
  const key = watching.map((d) => d.id).join(',');
  // Không có lưới (đang ở hộp "chưa có khách") hoặc vừa chuyển về RỖNG -> dựng lại đầy đủ (hiếm khi).
  if (!grid || !watching.length) {
    if (key !== state.liveSetKey) renderLive(state.liveContainer || $('#content'));
    return;
  }
  const want = new Map(watching.map((d) => [String(d.id), d]));
  // 1) Bỏ thẻ máy không còn khách — vòng ảnh của nó TỰ DỪNG (loopShot thấy card rời DOM).
  grid.querySelectorAll('.live-card[data-id]').forEach((card) => { if (!want.has(card.dataset.id)) card.remove(); });
  // 2) Cập nhật số cho thẻ cũ / thêm thẻ mới (chỉ thẻ MỚI mới khởi động vòng ảnh).
  watching.forEach((d) => {
    let card = grid.querySelector('.live-card[data-id="' + d.id + '"]');
    if (card) {
      const badge = card.querySelector('.live-head .badge');
      if (badge) badge.innerHTML = '<i class="bi bi-eye"></i> ' + liveVc(d);
    } else {
      const tmp = document.createElement('div'); tmp.innerHTML = liveCardHtml(d);
      card = tmp.firstElementChild; grid.appendChild(card);
      observeCards([card]); // theo dõi hiển thị -> observer tự bật vòng ảnh khi thẻ trong màn hình
    }
  });
  // 3) Sắp đúng thứ tự (nhiều khách trước) — appendChild chỉ DI CHUYỂN node, KHÔNG phá vòng ảnh.
  watching.forEach((d) => { const card = grid.querySelector('.live-card[data-id="' + d.id + '"]'); if (card) grid.appendChild(card); });
  state.liveSetKey = key;
  const px = $('#pageExtra');
  if (px) px.innerHTML = `<span class="badge badge-on"><i class="bi bi-broadcast"></i> ${watching.length} máy đang có khách</span>`;
}
// Dừng mọi vòng lặp Live: tăng "thế hệ" -> vòng cũ tự thoát; dừng cả vòng kiểm tra.
function stopLivePolling() { state.liveGen = (state.liveGen || 0) + 1; clearInterval(state.liveWatchTimer); if (liveVisObserver) liveVisObserver.disconnect(); }
// SCALE: chỉ vòng ảnh cho thẻ ĐANG trong màn hình. Thẻ ngoài màn hình DỪNG hẳn (không timer thừa);
// khi cuộn tới, observer tự khởi động lại. -> 100 máy cũng chỉ nạp ~6-8 thẻ đang thấy, không burst.
let liveVisObserver = null;
function ensureLoop(card) { // khởi động vòng ảnh nếu thẻ đang hiện & chưa chạy
  if (card.__vis !== false && !card.__looping && (currentPage === 'live' || currentPage === 'controlall')) loopShot(card, state.liveGen);
}
function observeCards(cards) {
  if (!('IntersectionObserver' in window)) { cards.forEach((c) => { c.__vis = true; loopShot(c, state.liveGen); }); return; } // trình duyệt cũ: poll hết
  if (!liveVisObserver) {
    liveVisObserver = new IntersectionObserver((entries) => {
      entries.forEach((e) => { e.target.__vis = e.isIntersecting; if (e.isIntersecting && state.gridBatch === false) ensureLoop(e.target); });
      caGridWsResync();                       // cuộn tới đâu đăng ký tới đó, khỏi tải ô ngoài màn hình
    }, { rootMargin: '150px' }); // nạp trước 150px cho mượt khi cuộn tới
  }
  cards.forEach((c) => { if (c.__vis == null) c.__vis = true; liveVisObserver.observe(c); });
}
function startLivePolling(intervalMs) {
  state.liveInterval = intervalMs || 180;   // Live: 180ms (mượt); Control All: chậm hơn vì NHIỀU máy cùng lúc
  state.liveGen = (state.liveGen || 0) + 1;
  if (liveVisObserver) liveVisObserver.disconnect(); // BỎ quan sát thẻ CŨ (đã bị re-render thay) -> tránh rò bộ nhớ khi re-render nhiều lần
  observeCards(Array.from(document.querySelectorAll('.live-card[data-id]'))); // observer chỉ để biết thẻ nào đang trong màn hình
  // Mặc định dùng vòng GỘP (1 request cho cả lưới). Vòng theo từng thẻ giữ lại làm đường lùi.
  if (state.gridBatch !== false) { state.gridBatch = true; caGridLoop(state.liveGen); }
  caLanHint();                                            // nhắc dùng địa chỉ LAN nếu đang vào qua Internet
}
/* ===== CỔNG CHẮN SỐ ẢNH TẢI CÙNG LÚC =====
   Lưới 30 máy, mỗi thẻ một vòng lặp riêng -> có lúc 30 request ảnh chạy song song.
   Trình duyệt (và đường hầm Cloudflare) chỉ có bấy nhiêu làn: HTML/JS/CSS bị xếp SAU đống ảnh
   -> bấm F5 tải trang mãi không xong (đo qua tunnel: admin.js mất 2150ms, nội bộ chỉ 17ms).
   Giữ tối đa 6 ảnh cùng lúc, số còn lại xếp hàng -> đường luôn còn chỗ cho trang và API.
   Mỗi thẻ chỉ có tối đa 1 request đang chờ nên hàng đợi không bao giờ phình quá số thẻ. */
const SHOT_GATE = { max: 8, cur: 0, q: [] };
function shotRun(fn) {
  if (SHOT_GATE.cur < SHOT_GATE.max) { SHOT_GATE.cur++; fn(); return; }
  SHOT_GATE.q.push(fn);
}
/* Nhịp cho ô lưới thường: ít máy thì nhanh như cũ, nhiều máy thì giãn ra.
   3 máy -> 180ms · 10 máy -> ~700ms · 31 máy -> ~2.2s (đủ để theo dõi, không nghẽn đường). */
function caShotInterval() {
  const cards = document.querySelectorAll('.ca-card[data-id], .live-card[data-id]').length || 1;
  const auto = Math.max(180, Math.min(2500, Math.round(cards * 72)));
  return Math.max(state.liveInterval || 180, auto);   // lấy cái CHẬM HƠN giữa mức đặt sẵn và mức tự tính
}
/* Đang vào qua Internet (Cloudflare) mà lại NGỒI CÙNG MẠNG với server -> gợi ý đổi sang
   địa chỉ nội bộ. Đo thực tế cùng phép: tải trang 2.8ms (LAN) so với 357ms (tunnel),
   1 khung hình điều khiển 125ms so với 524ms. Chênh nhau vài chục tới trăm lần.
   Trang chạy HTTPS nên KHÔNG thể tự dò địa chỉ http:// nội bộ (trình duyệt chặn nội dung hỗn hợp),
   vì vậy chỉ GỢI Ý, anh bấm thì mới chuyển. Bấm "Không hiện nữa" là im luôn. */
function caLanHint() {
  try { if (localStorage.getItem('lan_hint_off') === '1') return; } catch (_) {}
  const h = location.hostname;
  const isLocal = h === 'localhost' || h === '127.0.0.1' || /^(192.168.|10.|172.(1[6-9]|2d|3[01]).)/.test(h);
  if (isLocal) return;                                    // đã vào bằng địa chỉ nội bộ rồi
  api('/system/lan').then((r) => {
    const ip = r && r.ips && r.ips[0]; if (!ip) return;
    const url = 'http://' + ip + ':' + (r.port || 8000) + '/admin/';
    if (document.querySelector('.lan-hint')) return;
    const bar = document.createElement('div');
    bar.className = 'lan-hint';
    bar.innerHTML = '<span>Đang vào qua Internet nên hình chậm hơn nhiều. Nếu máy anh cùng mạng với server, dùng địa chỉ nội bộ sẽ nhanh hơn vài chục lần.</span>' +
      '<a class="lan-hint-go" href="' + url + '">Dùng ' + ip + '</a>' +
      '<button class="lan-hint-x" type="button">Không hiện nữa</button>';
    document.body.appendChild(bar);
    bar.querySelector('.lan-hint-x').onclick = () => { try { localStorage.setItem('lan_hint_off', '1'); } catch (_) {} bar.remove(); };
  }).catch(() => {});
}

/* ===== LƯỚI: LẤY ẢNH GỘP 1 REQUEST CHO CẢ LƯỚI =====
   Trước đây mỗi thẻ tự gọi /api/device/snapshot/:id -> 31 thẻ = 31 lượt đi–về.
   Trong LAN thì nhanh, nhưng qua đường hầm mỗi lượt tốn ~0.5–1.3s và 31 request song song
   bịt hết làn, HTML/JS/CSS xếp sau -> bấm F5 tải trang mãi không xong.
   Giờ gọi 1 lần /api/device/grid-shot cho tất cả thẻ đang hiện; server đi lấy song song
   trong LAN rồi trả một lượt. Qua tunnel chỉ còn 1 lượt đi–về mỗi vòng.
   Máy nào chậm/lỗi -> phần của nó rỗng, thẻ đó GIỮ ảnh cũ (không nháy, không kéo cả lưới chậm theo). */
function caGridForget(id) { if (state.gridHash) delete state.gridHash[id]; }

/* MÁY RỚT MẠNG -> báo NGAY trên thẻ.
   Trước đây thẻ chỉ bị gỡ khi vẽ lại cả lưới: phải chờ danh sách máy đổi và GIỮ NGUYÊN 2 nhịp
   (8 giây), lại còn bị hoãn khi đang mở hộp thoại hay đang điều khiển -> thẻ đứng im với ảnh cũ,
   nhìn y như máy vẫn chạy. Giờ đánh dấu ngay theo 2 nguồn:
     · server báo trạng thái (monitor ping 5s/lần) -> chắc chắn
     · lấy ảnh hụt 3 lần liên tiếp -> nhanh hơn, bắt được lúc máy vừa mất sóng */
function caMarkDead(id, dead) {
  const card = document.querySelector('.ca-card[data-id="' + id + '"], .live-card[data-id="' + id + '"]');
  if (!card) return;
  if (card.classList.contains('ca-dead') === !!dead) return;      // không đổi -> khỏi đụng DOM
  card.classList.toggle('ca-dead', !!dead);
  card.classList.toggle('online', !dead);
  const dot = card.querySelector('.ca-dot'); if (dot) dot.classList.toggle('on', !dead);
  let tag = card.querySelector('.ca-dead-tag');
  if (dead && !tag) {
    tag = document.createElement('div'); tag.className = 'ca-dead-tag'; tag.textContent = 'Mất kết nối';
    (card.querySelector('.ca-screen') || card).appendChild(tag);
  } else if (!dead && tag) tag.remove();
}
window.caMarkDead = caMarkDead;   // cho phép kiểm thử / gọi từ console
function caShotMiss(id, missed) {
  state.gridMiss = state.gridMiss || {};
  if (!missed) { if (state.gridMiss[id]) { state.gridMiss[id] = 0; caMarkDead(id, false); } return; }
  state.gridMiss[id] = (state.gridMiss[id] || 0) + 1;
  if (state.gridMiss[id] >= 3) caMarkDead(id, true);              // hụt 3 lần liên tiếp -> coi như mất
}

/* ===== LUỒNG ẢNH QUA WEBSOCKET =====
   Nhanh hơn hẳn cách hỏi từng lượt: mỗi lượt hỏi bằng HTTP tốn 300–450ms chỉ cho chặng
   trình duyệt → Cloudflare → server, trong khi server lấy ảnh trong LAN chỉ 66ms.
   Ở đây giữ MỘT kết nối sẵn, server tự đẩy ảnh xuống ngay khi có.
   Vẽ xong thì báo lại ('grid:ack') để server biết mà đẩy tiếp — mạng chậm thì tự thưa,
   không dồn ứ. Không có socket thì tự quay về cách hỏi từng lượt. */
function caGridWsReady() {
  const sk = state.socket;
  return !!(sk && sk.connected);
}
function caGridWsStart(gen) {
  const sk = state.socket;
  if (!sk) return false;
  if (!state.gridWsBound) {
    state.gridWsBound = true;
    sk.on('grid:frames', (ab) => {
      try {
        const buf = ab instanceof ArrayBuffer ? ab : (ab && ab.buffer ? ab.buffer.slice(ab.byteOffset, ab.byteOffset + ab.byteLength) : null);
        if (!buf) return;
        const dv = new DataView(buf); const u8 = new Uint8Array(buf); let o = 0;
        state.gridHash = state.gridHash || {};
        while (o + 17 <= buf.byteLength) {
          const id = dv.getUint32(o); const st = dv.getUint8(o + 4); const len = dv.getUint32(o + 5);
          let hash = ''; for (let k = 0; k < 8; k++) hash += String.fromCharCode(u8[o + 9 + k]);
          o += 17;
          if (st === 1 && len > 0 && o + len <= buf.byteLength) {
            state.gridHash[id] = hash;
            const card = document.querySelector('.ca-card[data-id="' + id + '"], .live-card[data-id="' + id + '"]');
            if (card) caGridApply(card, URL.createObjectURL(new Blob([buf.slice(o, o + len)], { type: 'image/jpeg' })), len);
          }
          caShotMiss(id, st === 0);                                // st=0: máy không trả ảnh
          o += len;
        }
      } catch (_) {}
      try { sk.emit('grid:ack'); } catch (_) {}     // báo đã vẽ xong -> server đẩy vòng tiếp
    });
    sk.on('disconnect', () => { state.gridWsOn = false; });
  }
  caGridWsSync();
  state.gridWsOn = true;
  return true;
}
/* Danh sách máy đang hiện đổi (lọc nhóm, cuộn, thêm/bớt máy) -> báo lại cho server */
function caGridWsSync() {
  const sk = state.socket;
  if (!sk || !sk.connected) return;
  /* CHỈ ĐĂNG KÝ MÁY ĐANG THẤY.
     - đúng nhóm đang chọn: caFilter() ẩn nhóm khác bằng display:none
     - đang trong/gần khung nhìn: IntersectionObserver, nạp trước 150px
     Trước đây đăng ký MỌI thẻ kể cả nhóm khác -> tốn băng thông cho máy chẳng ai nhìn.
     Đo thật: đường hầm chỉ ~150 KB/s và dao động 48–448 KB/s, phải dồn cho máy đang xem. */
  const cards = Array.from(document.querySelectorAll('.ca-card[data-id], .live-card[data-id]'))
    .filter((c) => c.style.display !== 'none' && c.offsetParent !== null && c.__vis !== false);
  if (!cards.length) { try { sk.emit('grid:unsub'); } catch (_) {} state.gridWsKey = ''; return; }
  const ids = cards.slice(0, 60).map((c) => Number(c.dataset.id));
  const cw = cards[0].clientWidth || 150;
  let zoom = Math.max(0.18, Math.min(0.45, Math.round((cw * 1.25 / 750) * 100) / 100));
  let compress = 0.45;
  // Đang mở cửa sổ điều khiển -> nhường đường cho nó, lưới nền hạ chất lượng xuống
  if (window.__gcFloatSet && window.__gcFloatSet.size) { zoom = Math.max(0.15, Math.round(zoom * 0.7 * 100) / 100); compress = 0.3; }
  const key = ids.join(',') + '|' + zoom + '|' + compress;
  if (key === state.gridWsKey) return;              // không đổi -> khỏi đăng ký lại
  state.gridWsKey = key;
  try { sk.emit('grid:sub', { ids, zoom, compress }); } catch (_) {}
}
function caGridWsStop() {
  const sk = state.socket;
  state.gridWsOn = false; state.gridWsKey = '';
  if (sk && sk.connected) { try { sk.emit('grid:unsub'); } catch (_) {} }
}
function caGridCards() {
  return Array.from(document.querySelectorAll('.ca-card[data-id], .live-card[data-id]'))
    .filter((c) => c.__vis !== false && c.offsetParent !== null);
}
/* MÀN ĐANG TẮT/KHOÁ -> ảnh gần như đen, dung lượng bé xíu.
   Đo thật ở cỡ ảnh lưới: máy khoá màn ~2.7KB, máy đang sáng 10–15KB -> tách bạch rất rõ.
   Báo rõ cho khỏi tưởng máy hỏng (khác hẳn "Mất kết nối"). */
const SCREEN_OFF_BYTES = 3600;
function caMarkScreenOff(card, off) {
  if (card.classList.contains('ca-off') === !!off) return;
  card.classList.toggle('ca-off', !!off);
  let tag = card.querySelector('.ca-off-tag');
  if (off && !tag) {
    tag = document.createElement('div'); tag.className = 'ca-off-tag'; tag.textContent = 'Màn đang tắt';
    (card.querySelector('.ca-screen') || card).appendChild(tag);
  } else if (!off && tag) tag.remove();
}
function caGridApply(card, blobUrl, size) {
  if (size != null) caMarkScreenOff(card, size < SCREEN_OFF_BYTES);
  const img = card.querySelector('.live-shot'); if (!img) { URL.revokeObjectURL(blobUrl); return; }
  const prev = img.dataset.blob;
  img.onload = () => {
    if (prev) { try { URL.revokeObjectURL(prev); } catch (_) {} }   // nhả ảnh cũ, tránh phình bộ nhớ
    const w = card.querySelector('.live-shot-wrap');
    if (w && img.naturalWidth && img.naturalHeight) {
      if (window.gcRot) window.gcRot.apply(w, img, img.naturalWidth, img.naturalHeight, window.gcRot.get(card.dataset.id));
      else w.style.aspectRatio = img.naturalWidth + '/' + img.naturalHeight;
    }
    const off = card.querySelector('.live-off'); if (off) off.remove();
  };
  img.dataset.blob = blobUrl;
  img.src = blobUrl;
}
function caGridLoop(gen) {
  if (gen !== state.liveGen || (currentPage !== 'live' && currentPage !== 'controlall')) { caGridWsStop(); return; }
  const again = (ms) => { if (gen === state.liveGen) setTimeout(() => caGridLoop(gen), ms); };
  const pause = (ms) => { if (state.gridWsOn) caGridWsStop(); return again(ms); };
  if (document.hidden) return pause(1200);                                   // tab ẩn -> nghỉ
  if (document.querySelector('.sdc')) return pause(3000);                    // toàn màn che kín lưới
  if (document.querySelector('.modal.show, .cfm-ov, .ca-modal-ov, .lua-modal')) return pause(1500);
  // CÓ WEBSOCKET -> server tự đẩy ảnh xuống; vòng này chỉ trông chừng danh sách máy đang hiện.
  if (caGridWsReady()) { caGridWsStart(gen); return again(1000); }
  if (state.gridWsOn) caGridWsStop();
  const cards = caGridCards();
  if (!cards.length) return again(800);
  const ids = cards.slice(0, 60).map((c) => c.dataset.id);
  // Ảnh chỉ cần hơn cỡ ô một chút là đủ nét; lấy to gấp đôi chỉ tốn đường truyền.
  // Ô ~150px -> zoom 0.25 (≈187x333, ~7KB) thay vì 0.4 (~14KB) -> cả lô nhẹ đi một nửa.
  const cw = cards[0].clientWidth || 150;
  const zoom = Math.max(0.18, Math.min(0.45, Math.round((cw * 1.25 / 750) * 100) / 100));
  // Chia LÔ ~12 máy: ảnh hiện dần thay vì chờ cả 31 máy xong mới thấy gì,
  // mà vẫn chỉ 2–3 request song song (không quay lại cảnh 31 request bịt đường).
  const CH = 8, lots = [];
  for (let i = 0; i < ids.length; i += CH) lots.push(ids.slice(i, i + CH));
  const t0 = Date.now();
  // Gửi kèm MÃ ẢNH ĐANG GIỮ của từng máy: máy nào màn hình không đổi thì server KHÔNG gửi lại bytes.
  // (Học từ minicap của STF: chỉ đẩy khung khi màn hình thay đổi. Đo thật: máy đứng yên cho ảnh
  //  giống hệt từng byte, nên phần lớn lưới không cần truyền gì thêm.)
  state.gridHash = state.gridHash || {};
  const tok = (id) => (state.gridHash[id] ? id + '.' + state.gridHash[id] : String(id));
  const one = (lot) => fetch('/api/device/grid-shot?ids=' + lot.map(tok).join(',') + '&zoom=' + zoom + '&compress=0.45&v=2', { credentials: 'same-origin', cache: 'no-store' })
    .then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.arrayBuffer(); })
    .then((ab) => {
      const dv = new DataView(ab); const u8 = new Uint8Array(ab); let o = 0;
      while (o + 17 <= ab.byteLength) {
        const id = dv.getUint32(o);
        const st = dv.getUint8(o + 4);
        const len = dv.getUint32(o + 5);
        let hash = ''; for (let k = 0; k < 8; k++) hash += String.fromCharCode(u8[o + 9 + k]);
        o += 17;
        if (st === 1 && len > 0 && o + len <= ab.byteLength) {
          state.gridHash[id] = hash;
          const card = document.querySelector('.ca-card[data-id="' + id + '"], .live-card[data-id="' + id + '"]');
          if (card) caGridApply(card, URL.createObjectURL(new Blob([ab.slice(o, o + len)], { type: 'image/jpeg' })), len);
        }
        // st === 2: màn hình không đổi -> giữ nguyên ảnh đang hiện, không tốn gì
        // st === 0: máy không trả ảnh  -> cũng giữ ảnh cũ
        o += len;
      }
      state.gridBatchOk = true;
    });
  Promise.all(lots.map(one))
    // Đích 1.2s cho MỖI VÒNG cả lưới. Vòng nào tải lâu hơn thì chạy tiếp gần như ngay,
    // không cộng dồn thêm thời gian chờ (trước đây cộng dồn -> 4s/vòng qua tunnel).
    .then(() => again(Math.max(150, 1200 - (Date.now() - t0))))
    .catch(() => {
      // Server chưa có endpoint gộp (bản cũ) -> quay về cách cũ: mỗi thẻ tự nạp
      if (state.gridBatchOk !== true) { state.gridBatch = false; caGridCards().forEach((c) => ensureLoop(c)); return; }
      again(1500);
    });
}
function shotDone() {
  SHOT_GATE.cur = Math.max(0, SHOT_GATE.cur - 1);
  const nx = SHOT_GATE.q.shift();
  if (nx) { SHOT_GATE.cur++; nx(); }
}

// Mỗi thẻ 1 vòng lặp LIÊN TỤC: nạp ảnh xong là nạp tiếp (gap nhỏ) -> mượt ~3-4fps.
function loopShot(card, gen) {
  if (gen !== state.liveGen || (currentPage !== 'live' && currentPage !== 'controlall') || !document.body.contains(card)) { card.__looping = false; return; }
  if (card.__vis === false) { card.__looping = false; return; } // NGOÀI màn hình -> DỪNG hẳn (observer bật lại khi hiện)
  const img = card.querySelector('.live-shot');
  if (!img) { card.__looping = false; return; }
  card.__looping = true;
  if (document.hidden) { setTimeout(() => loopShot(card, gen), 800); return; } // tab ẩn -> chậm lại, đỡ tải phone
  // Đang mở hộp thoại (Lệnh thiết bị, xác nhận…) -> lưới bị che, poll dày chỉ tổ nháy sau lưng + tốn băng thông
  if (document.querySelector('.modal.show, .cfm-ov, .ca-modal-ov, .lua-modal')) { setTimeout(() => loopShot(card, gen), 1500); return; }
  // Toàn màn XTouch che KÍN lưới -> ô sau lưng nạp ảnh chỉ tổ tranh băng thông với máy đang điều khiển
  if (document.querySelector('.sdc')) { setTimeout(() => loopShot(card, gen), 3000); return; }
  const probe = new Image();  // double-buffer: nạp xong mới thay -> không nháy
  let freed = false;
  const free = () => { if (!freed) { freed = true; shotDone(); } };   // nhả cổng đúng 1 lần
  const next = (ms) => { free(); if (gen === state.liveGen) setTimeout(() => loopShot(card, gen), ms); else card.__looping = false; };
  probe.onload = () => {
    img.src = probe.src;
    // Khung phone theo ĐÚNG tỉ lệ màn thật + áp GÓC XOAY đã chọn (auto-ngang khi ảnh về dạng ngang).
    if (probe.naturalWidth && probe.naturalHeight) {
      const w = card.querySelector('.live-shot-wrap');
      if (w && window.gcRot) window.gcRot.apply(w, img, probe.naturalWidth, probe.naturalHeight, window.gcRot.get(card.dataset.id));
      else if (w) w.style.aspectRatio = probe.naturalWidth + '/' + probe.naturalHeight;
    }
    const off = card.querySelector('.live-off'); if (off) off.remove();
    // Nhịp poll phân tầng: máy đang mở cửa sổ nổi -> ô lưới chỉ liếc (cửa sổ đã hiện, khỏi 2 luồng);
    // master đang chạm ~4.5fps; mirror đang kéo ~3fps; máy trong NHÓM ~2.4fps để THẤY theo cả khi tap; nền chậm cho nhẹ.
    // Đang mở CỬA SỔ ĐIỀU KHIỂN -> gần như DỪNG lưới nền, dồn toàn bộ băng thông tunnel cho cửa sổ (hết lag khi điều khiển).
    const floatOn = window.__gcFloatSet && window.__gcFloatSet.size;
    let ms;
    if (floatOn) {
      if (window.__gcFloatSet.has(card.dataset.id)) ms = 2500;                  // cửa sổ đã hiện máy này -> lưới ô này gần như dừng
      else if (card.classList.contains('gc-mirror')) ms = 400;                  // máy nhóm ĐANG làm theo (kéo) -> vẫn hiện để thấy
      else if (card.classList.contains('gc-sync')) ms = 900;                    // trong nhóm đã chọn -> chậm
      else ms = 2500;                                                           // ô sau lưng cửa sổ -> gần dừng
    } else if (card.classList.contains('gc-active')) ms = 220;
    else if (card.classList.contains('gc-mirror')) ms = 340;
    else ms = caShotInterval();
    next(ms);
  };
  probe.onerror = () => next(700);
  // Lấy ảnh VỪA ĐÚNG cỡ ô (x2 cho màn retina), không lấy thừa:
  // ô lưới ~150px mà trước đây luôn tải ảnh 450x800 (~44KB) -> giờ ~225x400 (~14KB), nhẹ gấp 3.
  const cw = card.clientWidth || 150;
  const zoom = Math.max(0.22, Math.min(0.6, Math.round((cw * 2 / 750) * 100) / 100));
  const url = '/api/device/snapshot/' + card.dataset.id + '?ext=jpg&compress=0.45&zoom=' + zoom + '&t=' + Date.now();
  shotRun(() => {
    // thẻ bị gỡ / đổi trang trong lúc XẾP HÀNG -> bỏ, trả cổng lại ngay cho thẻ khác
    if (gen !== state.liveGen || !document.body.contains(card)) { card.__looping = false; shotDone(); return; }
    probe.src = url;
  });
}

/* --------------------------- CONTROL ALL (giám sát mọi máy đang hoạt động) --------------------------- */
// Mọi phone ĐANG HOẠT ĐỘNG (bật + View Control + online). Sort theo IP LAN.
function computeActive(devs) {
  return (devs || [])
    .filter((d) => d.enabled && d.screen_type === 'xxxviewcontrol' && d.status === 'online')
    .sort((a, b) => ipNum(a.host) - ipNum(b.host));
}
// Trang riêng: admin xem MÀN HÌNH THẬT của TẤT CẢ máy đang hoạt động, chỉnh cỡ đồng bộ, mỗi máy có nút Điều khiển.
async function renderControlAll(c) {
  state.caContainer = c;
  const myId = (state.caRenderId = (state.caRenderId || 0) + 1);
  const [devs, gres] = await Promise.all([loadDevices(true), api('/ca-groups').catch(() => null)]); // nạp máy + NHÓM (server) song song
  if (myId !== state.caRenderId || currentPage !== 'controlall') return; // có render mới hơn / rời trang -> bỏ
  if (gres && gres.ok) state.caGroups = { names: Array.isArray(gres.names) ? gres.names : [], map: (gres.map && typeof gres.map === 'object') ? gres.map : {}, deviceNames: (gres.deviceNames && typeof gres.deviceNames === 'object') ? gres.deviceNames : {} };
  else if (!state.caGroups) state.caGroups = { names: [], map: {}, deviceNames: {} };
  // Di trú localStorage cũ (nhóm + tên máy) -> server (1 lần, nếu server còn trống)
  {
    const payload = {};
    if (!state.caGroups.names.length && !Object.keys(state.caGroups.map).length) {
      try { const ln = JSON.parse(localStorage.getItem('ca_groups') || '[]'); const lm = JSON.parse(localStorage.getItem('ca_devgroup') || '{}');
        if ((Array.isArray(ln) && ln.length) || (lm && Object.keys(lm).length)) { state.caGroups.names = Array.isArray(ln) ? ln : []; state.caGroups.map = (lm && typeof lm === 'object') ? lm : {}; payload.names = state.caGroups.names; payload.map = state.caGroups.map; } } catch (e) {}
    }
    if (!Object.keys(state.caGroups.deviceNames || {}).length) {
      try { const lnm = JSON.parse(localStorage.getItem('ca_names') || '{}'); if (lnm && Object.keys(lnm).length) { state.caGroups.deviceNames = lnm; payload.deviceNames = lnm; } } catch (e) {}
    }
    if (Object.keys(payload).length) api('/ca-groups', { method: 'POST', body: payload }).catch(() => {});
  }
  const active = computeActive(devs);
  state.caSetKey = active.map((d) => d.id).join(',');
  const px = $('#pageExtra'); if (px) px.innerHTML = '';
  caWireGlobal(); // đóng menu/thoát fullscreen (gắn 1 lần)
  if (!active.length) {
    c.innerHTML = `<div class="ca"><div class="ca-empty">${caIco('phone')}<div class="ca-empty-t">Chưa có máy nào hoạt động</div><div class="ca-empty-s">Máy bật + đang online sẽ tự hiện màn hình tại đây.</div></div></div>`;
    startControlAllWatch(); return;
  }
  c.innerHTML = `
    <div class="ca">
      <div class="ca-bar-top">
        <div class="ca-search">${caIco('search')}<input class="ca-q" type="text" placeholder="Tìm tên máy…" autocomplete="off" spellcheck="false"></div>
        <div class="ca-meta">
          <span class="ca-count-chip">${active.length} máy</span>
          <span class="ca-realtime"><span class="ca-rt-dot"></span>Realtime</span>
          <span class="ca-selinfo"><b class="ca-seln">0</b> đã chọn</span>
          <button class="ca-ico ca-refresh" title="Làm mới">${caIco('refresh')}</button>
        </div>
      </div>
      <div class="ca-toolbar">
        <button class="ca-tb ca-selall">${caIco('checksq')}<span>Chọn tất cả</span></button>
        <button class="ca-tb ca-clear">${caIco('x')}<span>Bỏ chọn</span></button>
        <button class="ca-tb ca-assign">${caIco('folder')}<span>Gán nhóm</span></button>
        <span class="ca-tb-sep"></span>
        <button class="ca-tb ca-run" title="Chạy Lua trên máy đã chọn (hoặc tất cả)">${caIco('play')}<span>Chạy script</span></button>
        <button class="ca-tb ca-stop" title="Dừng script đang chạy">${caIco('square')}<span>Dừng script</span></button>
        <button class="ca-tb ca-deploy" title="Mở file .lua rồi chạy / kéo-thả .lua vào máy">${caIco('upload')}<span>Deploy Lua</span></button>
        <button class="ca-tb ca-cleardata" title="Xoá Data app theo Bundle ID (chạy Lua trên máy đã chọn)">${caIco('trash')}<span>Xóa Data</span></button>
        <button class="ca-tb ca-cmd" title="Bảng lệnh thiết bị (XTouch command)">${caIco('grid')}<span>Lệnh</span></button>
        <span class="ca-tb-sep"></span>
        <button class="ca-tb ca-shot">${caIco('camera')}<span>Chụp màn</span></button>
        <button class="ca-tb ca-rotate">${caIco('rotate')}<span>Xoay</span></button>
        <button class="ca-tb ca-full">${caIco('maximize')}<span>Toàn màn</span></button>
      </div>
      <div class="ca-groups"></div>
      <div class="ca-grid">${active.map((d) => liveCardHtml(d, true)).join('')}</div>
    </div>`;
  state.caActive = active;
  caSetupSelect(active);
  caSetupGroups(active);
  startLivePolling(500);      // NHIỀU máy cùng lúc -> poll chậm hơn (~2fps) cho nhẹ server & phone
  startControlAllWatch();
  setupGridControl(active);   // giữ kết nối WS + nhóm đồng bộ + cửa sổ nổi (điều khiển qua đúp/phóng to)
}
// Gắn điều khiển trực tiếp lên từng ô Control All (mỗi máy 1 kênh WS, kết nối lười khi rê/chạm tới).
async function setupGridControl(active) {
  if (state.gridCtl) { try { state.gridCtl.destroy(); } catch (_) {} state.gridCtl = null; }
  if (!window.createGridControl || !active.length) return;
  const myId = state.caRenderId;
  const ctl = await window.createGridControl(active.map((d) => ({ id: d.id, slug: d.slug, name: d.name })));
  if (!ctl) return;
  if (myId !== state.caRenderId || currentPage !== 'controlall') { try { ctl.destroy(); } catch (_) {} return; } // đã render mới/rời trang
  state.gridCtl = ctl;
  ctl.setGroup(Array.from(state.caSelected || [])); // áp nhóm đã chọn (nếu có) cho điều khiển đồng bộ
  state.caContainer.querySelectorAll('.live-card[data-id]').forEach((card) => ctl.bindCard(card)); // gắn thẻ (viền/mirror/tên) — điều khiển qua đúp/phóng to
}
// Control All: chọn (click/Ctrl/Shift) · tìm · toolbar · menu chuột phải · hover. Giữ lựa chọn qua re-render.
function caSetupSelect(active) {
  const root = state.caContainer.querySelector('.ca'); if (!root) return;
  const grid = root.querySelector('.ca-grid'); if (!grid) return;
  // Ctrl + lăn chuột (hoặc pinch trackpad) -> phóng to/thu nhỏ ô device. Nhớ mức zoom theo localStorage.
  (function () {
    const CA_MIN = 90, CA_MAX = 380;
    let col = state.caCol;
    if (col == null) { try { col = parseInt(localStorage.getItem('ca_col'), 10); } catch (e) {} }
    if (!col || isNaN(col)) col = 150;
    const setCol = (px) => {
      px = Math.max(CA_MIN, Math.min(CA_MAX, Math.round(px)));
      state.caCol = px; root.style.setProperty('--ca-col', px + 'px');
      try { localStorage.setItem('ca_col', String(px)); } catch (e) {}
    };
    setCol(col); // áp mức đã lưu ngay khi vẽ lại
    grid.addEventListener('wheel', (e) => {
      if (!e.altKey) return;    // chỉ zoom khi giữ Alt -> cuộn thường vẫn bình thường
      e.preventDefault();        // chặn zoom cả trang
      setCol((state.caCol || 150) + (e.deltaY < 0 ? 18 : -18)); // lăn lên = to, xuống = nhỏ
    }, { passive: false });
  })();
  state.caSelected = state.caSelected || new Set();
  const activeIds = new Set(active.map((d) => String(d.id)));
  for (const id of Array.from(state.caSelected)) if (!activeIds.has(id)) state.caSelected.delete(id); // bỏ máy đã tắt
  const order = active.map((d) => String(d.id));
  const selnEl = root.querySelector('.ca-seln');

  // Áp tên hiển thị đã đổi (từ SERVER -> dùng chung mọi trình duyệt)
  const dnames = (state.caGroups && state.caGroups.deviceNames) || {};
  grid.querySelectorAll('.ca-card[data-id]').forEach((cd) => { const v = dnames[cd.dataset.id]; if (v) { const e = cd.querySelector('.ca-nm'); if (e) e.textContent = v; cd.dataset.name = String(v).toLowerCase(); } });

  const refresh = () => {
    const many = state.caSelected.size > 1;
    grid.querySelectorAll('.ca-card[data-id]').forEach((card) => {
      const on = state.caSelected.has(card.dataset.id);
      card.classList.toggle('ca-sel', on);
      card.classList.toggle('gc-sync', on && many); // nhóm đồng bộ -> poll nhanh hơn + broadcast
    });
    if (selnEl) selnEl.textContent = state.caSelected.size;
    if (state.gridCtl && state.gridCtl.setGroup) state.gridCtl.setGroup(Array.from(state.caSelected));
  };

  const pick = (id, additive, range) => {
    id = String(id); const idx = order.indexOf(id);
    if (range && state.caLastPick != null && state.caLastPick >= 0 && idx >= 0) {
      const a = Math.min(state.caLastPick, idx), b = Math.max(state.caLastPick, idx);
      for (let i = a; i <= b; i++) { // Shift: chọn cả vùng — CHỈ máy đang hiện (theo nhóm/tìm), bỏ máy ẩn nhóm khác
        const el = grid.querySelector('.ca-card[data-id="' + order[i] + '"]');
        if (el && el.style.display !== 'none') state.caSelected.add(order[i]);
      }
    } else if (additive) {
      if (state.caSelected.has(id)) state.caSelected.delete(id); else state.caSelected.add(id); // Ctrl: thêm/bớt
    } else {
      const only = state.caSelected.size === 1 && state.caSelected.has(id);
      state.caSelected.clear(); if (!only) state.caSelected.add(id); // click thường: chọn riêng (bấm lại = bỏ)
    }
    state.caLastPick = idx; refresh();
  };

  grid.addEventListener('click', (e) => {
    const btn = e.target.closest('.ca-hbtn');
    if (btn) { e.stopPropagation(); const card = btn.closest('.ca-card[data-id]'); if (card) caCardAct(btn.dataset.act, +card.dataset.id); return; }
    const card = e.target.closest('.ca-card[data-id]'); if (!card) return;
    if (card._caLongDone) { card._caLongDone = false; return; }     // vừa nhấn giữ để chọn -> bỏ qua click kèm theo
    const id = card.dataset.id, add = e.ctrlKey || e.metaKey, rng = e.shiftKey;
    if (add || rng) { pick(id, add, rng); return; }                 // Ctrl+bấm: thêm/bớt · Shift+bấm: chọn cả dải
    // Bấm THƯỜNG: KHÔNG chọn gì cả. Trước đây bấm phát nào là chọn phát đó, rất dễ bấm nhầm
    // rồi chạy lệnh lên máy không định chọn. Muốn chọn thì phải Ctrl+bấm cho chắc tay.
  });
  // Cảm ứng: NHẤN GIỮ 0.5s trên thẻ = chọn/bỏ chọn (thay cho Ctrl+bấm của chuột).
  // Nhả tay sớm hoặc di ngón (đang cuộn) thì huỷ, không chọn gì.
  let lpT = null, lpCard = null;
  const lpCancel = () => { if (lpT) { clearTimeout(lpT); lpT = null; } lpCard = null; };
  grid.addEventListener('touchstart', (e) => {
    const card = e.target.closest('.ca-card[data-id]'); if (!card) return;
    if (e.target.closest('.ca-hbtn')) return;                       // nút trên thẻ -> để nút xử lý
    lpCancel(); lpCard = card;
    lpT = setTimeout(() => {
      lpT = null;
      if (!lpCard) return;
      lpCard._caLongDone = true;                                    // chặn click phát sinh sau khi nhả tay
      pick(lpCard.dataset.id, true, false);                         // thêm/bớt như Ctrl+bấm
      if (navigator.vibrate) try { navigator.vibrate(15); } catch (_) {}
    }, 500);
  }, { passive: true });
  ['touchend', 'touchmove', 'touchcancel'].forEach((k) => grid.addEventListener(k, lpCancel, { passive: true }));

  grid.addEventListener('dblclick', (e) => {
    const card = e.target.closest('.ca-card[data-id]'); if (!card) return;
    e.preventDefault(); window.caControl(+card.dataset.id);         // ĐÚP -> điều khiển (đồng bộ cả nhóm)
  });
  grid.addEventListener('contextmenu', (e) => {
    const card = e.target.closest('.ca-card[data-id]'); if (!card) return;
    e.preventDefault(); caContextMenu(e.clientX, e.clientY, +card.dataset.id);
  });

  const q = root.querySelector('.ca-q');
  if (q) q.addEventListener('input', () => caFilter()); // lọc theo nhóm + tên

  const bind = (sel, fn) => { const el = root.querySelector(sel); if (el) el.addEventListener('click', fn); };
  bind('.ca-selall', () => { grid.querySelectorAll('.ca-card[data-id]').forEach((c) => { if (c.style.display !== 'none') state.caSelected.add(c.dataset.id); }); refresh(); }); // chỉ chọn máy ĐANG HIỆN (theo nhóm/tìm)
  bind('.ca-clear', () => { state.caSelected.clear(); refresh(); });
  bind('.ca-assign', () => caAssignGroup(root.querySelector('.ca-assign')));
  bind('.ca-refresh', () => renderPage('controlall', true));
  bind('.ca-dark', () => { document.body.classList.toggle('ca-light'); try { localStorage.setItem('ca_light', document.body.classList.contains('ca-light') ? '1' : '0'); } catch (e) {} });
  bind('.ca-rotate', () => caTargets().forEach((id) => window.caRotate(id)));
  bind('.ca-shot', () => caTargets().forEach((id) => caScreenshot(id)));
  bind('.ca-full', () => caPageFullscreen(root));
  bind('.ca-run', () => caOpenScript());
  bind('.ca-stop', async () => {
    const ids = caTargets(); if (!ids.length) return;
    const ok = await confirmDialog({ title: 'Dừng script?', subject: ids.length + ' máy', message: 'Script đang chạy trên các máy này sẽ bị dừng ngay.', confirmText: 'Dừng script', confirmIcon: 'bi-stop-circle', danger: true });
    if (ok) caStopLua(ids);
  });
  bind('.ca-deploy', () => caPickLua());
  bind('.ca-cleardata', () => caClearData());
  bind('.ca-cmd', () => caCommandModal());
  try { if (localStorage.getItem('ca_light') === '1') document.body.classList.add('ca-light'); } catch (e) {}

  // Kéo-thả file .lua vào máy -> mở hộp Chạy Lua (đích: máy được thả / cả nhóm nếu nó đang chọn)
  grid.addEventListener('dragover', (e) => {
    if (!e.dataTransfer || Array.from(e.dataTransfer.types || []).indexOf('Files') < 0) return;
    e.preventDefault(); const cd = e.target.closest('.ca-card[data-id]');
    grid.querySelectorAll('.ca-drop').forEach((x) => { if (x !== cd) x.classList.remove('ca-drop'); }); if (cd) cd.classList.add('ca-drop');
  });
  grid.addEventListener('dragleave', (e) => { const cd = e.target.closest && e.target.closest('.ca-card[data-id]'); if (cd && !cd.contains(e.relatedTarget)) cd.classList.remove('ca-drop'); });
  grid.addEventListener('drop', (e) => {
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]; if (!f) return;
    e.preventDefault(); grid.querySelectorAll('.ca-drop').forEach((x) => x.classList.remove('ca-drop'));
    if (!/\.lua$/i.test(f.name) && !/text/i.test(f.type)) { toast('Chỉ nhận file .lua', 'warn'); return; }
    const cd = e.target.closest('.ca-card[data-id]');
    let ids; if (cd) { const cid = cd.dataset.id; ids = state.caSelected.has(cid) ? Array.from(state.caSelected).map(Number) : [+cid]; } else ids = caTargets();
    f.arrayBuffer().then((b) => caOpenScript(decodeUpload(b).text, ids)).catch(() => {});   // đọc đúng bảng mã (tiếng Việt)
  });

  refresh();
}
// Đích thao tác hàng loạt: máy đang chọn; nếu chưa chọn gì -> tất cả máy ĐANG HIỆN (theo nhóm/tìm).
function caTargets() {
  const sel = Array.from(state.caSelected || []);
  if (sel.length) return sel.map(Number);
  const g = state.caContainer && state.caContainer.querySelector('.ca-grid');
  return g ? Array.from(g.querySelectorAll('.ca-card[data-id]')).filter((c) => c.style.display !== 'none').map((c) => +c.dataset.id) : [];
}
/* ---------- PHÂN NHÓM THIẾT BỊ (UI-only, localStorage — không đổi backend/DB) ---------- */
/* NHỚ NHÓM ĐANG CHỌN qua F5.
   Trước đây nhóm chỉ nằm trong bộ nhớ trang: tải lại là nhảy về "Tất cả", đang lọc dở
   phải chọn lại từ đầu. Lưu ở máy người dùng (localStorage) nên mỗi người giữ lựa chọn riêng,
   không ảnh hưởng admin khác. */
const CA_GROUP_KEY = 'ca_group_sel';
function caGroupRemember(key) { try { localStorage.setItem(CA_GROUP_KEY, key == null ? '' : String(key)); } catch (_) {} }
function caGroupRestore() { try { return localStorage.getItem(CA_GROUP_KEY) || ''; } catch (_) { return ''; } }

// Nhóm lưu SERVER (dùng chung mọi trình duyệt/admin) — cache trong state.caGroups, nạp ở renderControlAll.
function caGroupsLoad() {
  const g = state.caGroups || { names: [], map: {} };
  return { names: Array.isArray(g.names) ? g.names.slice() : [], map: Object.assign({}, g.map || {}) };
}
function caGroupsSave(names, map) {
  const dn = (state.caGroups && state.caGroups.deviceNames) || {}; // GIỮ tên máy trong cache (chỉ đổi nhóm)
  state.caGroups = { names: Array.isArray(names) ? names : [], map: (map && typeof map === 'object') ? map : {}, deviceNames: dn };
  api('/ca-groups', { method: 'POST', body: { names: state.caGroups.names, map: state.caGroups.map } }).catch(() => {}); // server tự merge, giữ deviceNames
}
// Hộp NHẬP 1 dòng đẹp (thay prompt cùi) — dùng cho tạo nhóm / đổi tên. onOk(value) khi bấm OK/Enter.
function caInputModal(opts) {
  opts = opts || {};
  caCloseScript();
  const ov = document.createElement('div'); ov.className = 'ca-modal-ov'; state.caModal = ov;
  ov.innerHTML = `<div class="ca-modal ca-input-modal">
      <div class="ca-modal-h">${caIco(opts.icon || 'folder')}<span>${esc(opts.title || '')}</span><button class="ca-modal-x" title="Đóng">${caIco('x')}</button></div>
      <div class="ca-cd-body">
        ${opts.label ? `<label class="ca-cd-lb">${esc(opts.label)}</label>` : ''}
        ${opts.multiline ? `<textarea class="ca-cd-in ca-im-in" rows="6" spellcheck="false" placeholder="${esc(opts.placeholder || '')}"></textarea>`
          : `<input class="ca-cd-in ca-im-in" spellcheck="false" autocomplete="off" placeholder="${esc(opts.placeholder || '')}">`}
      </div>
      <div class="ca-modal-f">
        <span class="ca-modal-sp"></span>
        <button class="ca-tb ca-im-cancel">${caIco('x')}<span>Huỷ</span></button>
        <button class="ca-tb ca-modal-run ca-im-ok">${caIco(opts.okIcon || 'folder')}<span>${esc(opts.okText || 'OK')}</span></button>
      </div>
    </div>`;
  document.body.appendChild(ov);
  let done = false;
  const finish = (v) => { if (done) return; done = true; caCloseScript(); if (v !== undefined) { if (opts.onOk) opts.onOk(v); } else if (opts.onCancel) opts.onCancel(); };
  ov._caCancel = () => finish(undefined); // ESC / đóng ngoài luồng -> báo huỷ (resolve null cho bên đang await)
  const inp = ov.querySelector('.ca-im-in'); inp.value = opts.value || ''; setTimeout(() => { inp.focus(); inp.select(); }, 30);
  ov.querySelector('.ca-modal-x').onclick = () => finish(undefined);
  ov.querySelector('.ca-im-cancel').onclick = () => finish(undefined);
  ov.addEventListener('mousedown', (e) => { if (e.target === ov) finish(undefined); });
  const ok = () => { const v = inp.value.trim(); if (!v) { inp.focus(); return; } finish(v); };
  ov.querySelector('.ca-im-ok').onclick = ok;
  if (!opts.multiline) inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
}
/* Đổ danh sách file Lua Files vào 1 thẻ <select>, gom nhóm theo thư mục. Dùng chung 2 hộp chạy Lua. */
function caFillLuaSelect(sel, after) {
  const done = () => { if (after) try { after(); } catch (_) {} };
  api('/lua/list').then((r) => {
    const files = (r && r.files) || [];
    if (!files.length) { sel.innerHTML = '<option value="">— Lua Files trống —</option>'; caLuaListPaint(sel, []); return done(); }
    const byDir = {};
    files.forEach((x) => { const i = x.path.lastIndexOf('/'); const d = i < 0 ? '(gốc)' : x.path.slice(0, i); (byDir[d] = byDir[d] || []).push(x); });
    sel.innerHTML = '<option value="">— Dán code bên dưới —</option>' + Object.keys(byDir).sort().map((d) =>
      '<optgroup label="' + esc(d) + '">' + byDir[d].map((x) =>
        '<option value="' + esc(x.path) + '">' + esc(x.name) + '  ·  ' + Math.round(x.size / 1024) + ' KB</option>').join('') + '</optgroup>').join('');
    caLuaListPaint(sel, files);
    done();
  }).catch(() => { sel.innerHTML = '<option value="">— Không tải được danh sách —</option>'; caLuaListPaint(sel, null); done(); });
}

/* Vẽ DANH SÁCH FILE nhìn thấy được, gắn vào cùng 1 <select> (select bị ẩn, chỉ còn giữ
   trạng thái để mọi logic cũ — caWireLuaPicker, nút Gửi file — dùng lại y nguyên).
   sel._caList = phần tử khung do hộp thoại tạo ra (không có thì bỏ qua, không vẽ gì). */
function caLuaListPaint(sel, files) {
  const box = sel && sel._caList; if (!box) return;
  if (files === null) { box.innerHTML = '<div class="ca-lf-empty">Không tải được danh sách Lua Files</div>'; return; }
  if (!files.length) { box.innerHTML = '<div class="ca-lf-empty">Lua Files đang trống — dán code vào ô bên dưới</div>'; return; }
  const byDir = {};
  files.forEach((x) => { const i = x.path.lastIndexOf('/'); const d = i < 0 ? '(gốc)' : x.path.slice(0, i); (byDir[d] = byDir[d] || []).push(x); });
  /* THƯ MỤC GẬP LẠI mặc định: mở hộp chỉ thấy vài dòng thư mục, bấm tên thư mục mới xổ file ra.
     Kho vài chục file thì danh sách phẳng dài lê thê, phải cuộn mới thấy hết. */
  box.innerHTML = Object.keys(byDir).sort().map((d) =>
    '<div class="ca-lf-grp" data-d="' + esc(d) + '">' +
      '<button type="button" class="ca-lf-g" aria-expanded="false" title="' + esc(d) + ' — bấm để xem file bên trong">' +
        '<span class="ca-lf-gar">▸</span><span class="ca-lf-gn">' + esc(d) + '</span>' +
        '<span class="ca-lf-gsel" hidden></span><span class="ca-lf-gc">' + byDir[d].length + ' file</span>' +
      '</button>' +
      '<div class="ca-lf-fs" hidden>' + byDir[d].map((x) =>
        '<button type="button" class="ca-lf-i" data-p="' + esc(x.path) + '" title="' + esc(x.path) + '">' +
          '<span class="ca-lf-ck" title="Tick để GỬI NHIỀU FILE cùng lúc"></span>' +
          '<span class="ca-lf-n">' + esc(x.name) + '</span><span class="ca-lf-s">' + Math.round(x.size / 1024) + ' KB</span></button>').join('') +
      '</div>' +
    '</div>'
  ).join('');
  box.querySelectorAll('.ca-lf-g').forEach((g) => g.addEventListener('click', (e) => {
    e.preventDefault(); e.stopPropagation();
    const grp = g.closest('.ca-lf-grp');
    grp.dataset.open = grp.dataset.open === '1' ? '0' : '1';
    caLuaGrpApply(grp, !!sel._caQ);
  }));
  // Hai thao tác trên cùng 1 dòng:
  //   · bấm Ô TICK  -> thêm/bớt file vào danh sách GỬI NHIỀU, panel giữ nguyên để tick tiếp
  //   · bấm THÂN DÒNG -> chọn đúng 1 file rồi gập panel (đường nhanh cũ, để Chạy thẳng file)
  box.querySelectorAll('.ca-lf-i').forEach((b) => b.addEventListener('click', (e) => {
    const set = sel._caSet || (sel._caSet = new Set());
    if (e.target.closest('.ca-lf-ck')) {
      e.preventDefault(); e.stopPropagation();
      if (set.has(b.dataset.p)) set.delete(b.dataset.p); else set.add(b.dataset.p);
      caLuaSyncSet(sel);
      return;
    }
    const same = set.size === 1 && set.has(b.dataset.p);
    set.clear(); if (!same) set.add(b.dataset.p);   // bấm lại file đang chọn -> bỏ chọn, quay về dán code
    caLuaSyncSet(sel);
    if (sel._caClose) sel._caClose();               // chọn xong thì gập lại như select thật
  }));
  caLuaListMark(sel);
  // Mở sẵn thư mục đang có file được chọn -> mở lại hộp là thấy ngay file mình đang dùng
  box.querySelectorAll('.ca-lf-grp.sel').forEach((grp) => { grp.dataset.open = '1'; caLuaGrpApply(grp, !!sel._caQ); });
}

/* Đóng/mở một thư mục. Đang TÌM thì luôn xổ ra (để thấy kết quả), xoá ô tìm thì trả lại trạng thái người dùng. */
function caLuaGrpApply(grp, searching) {
  const open = grp.dataset.open === '1' || !!searching;
  grp.classList.toggle('open', open);
  const fs = grp.querySelector('.ca-lf-fs'); if (fs) fs.hidden = !open;
  const g = grp.querySelector('.ca-lf-g'); if (g) g.setAttribute('aria-expanded', open ? 'true' : 'false');
}
/* Danh sách file đang tick -> mảng path (nút "Gửi file" dùng để gửi nhiều file 1 lần) */
function caLuaPaths(sel) { return sel && sel._caSet ? Array.from(sel._caSet) : (sel && sel.value ? [sel.value] : []); }

/* Set (tick nhiều) là NGUỒN THẬT; <select> ẩn chỉ giữ trường hợp ĐÚNG 1 file để mọi logic cũ
   (nạp code vào ô, chạy thẳng file) chạy y như trước. Chọn từ 2 file trở lên -> select rỗng,
   nút Chạy sẽ chặn lại vì chạy chỉ nhận 1 file. */
function caLuaSyncSet(sel) {
  const set = sel._caSet || (sel._caSet = new Set());
  const one = set.size === 1 ? Array.from(set)[0] : '';
  if (sel.value !== one) { sel.value = one; sel.dispatchEvent(new Event('change')); }
  else caLuaListMark(sel);
}

/* Tô dòng đang chọn/đang tick + ghi chữ lên ô dropdown (dùng cả khi select tự đổi do poll) */
function caLuaListMark(sel) {
  const box = sel && sel._caList; if (!box) return;
  let set = sel._caSet;
  if (!set) set = sel._caSet = new Set(sel.value ? [sel.value] : []);
  // select tự đổi (poll bản mới / nạp lại danh sách) mà Set chưa theo kịp -> đồng bộ lại
  if (set.size <= 1 && (set.size === 1 ? Array.from(set)[0] : '') !== sel.value) { set.clear(); if (sel.value) set.add(sel.value); }
  box.querySelectorAll('.ca-lf-i').forEach((b) => b.classList.toggle('on', set.has(b.dataset.p)));
  // Thư mục đang gập vẫn cho biết bên trong có mấy file được chọn (khỏi mở từng cái ra dò)
  box.querySelectorAll('.ca-lf-grp').forEach((grp) => {
    const n = [...grp.querySelectorAll('.ca-lf-i')].filter((b) => set.has(b.dataset.p)).length;
    const s = grp.querySelector('.ca-lf-gsel');
    if (s) { s.textContent = n ? ('· ' + n + ' chọn') : ''; s.hidden = !n; }
    grp.classList.toggle('sel', !!n);
  });
  const cur = sel._caCur;
  if (cur) {
    cur.textContent = set.size > 1 ? ('Đã chọn ' + set.size + ' file') : (set.size === 1 ? Array.from(set)[0].split('/').pop() : '— Dán code bên dưới —');
    cur.classList.toggle('none', set.size === 0);
  }
  if (sel._caOnSet) try { sel._caOnSet(set.size); } catch (_) {}
}
/* Dropdown TỰ VẼ — nhìn y hệt ô select cũ, nhưng mở ra là panel HTML nên BẤM ĐƯỢC TRÊN PHONE
   (picker native của iOS/Android trong lớp phủ điều khiển hay không mở ra được).
   Trạng thái vẫn nằm ở <select> ẩn -> mọi logic cũ (caWireLuaPicker, nút Gửi file) giữ nguyên. */
function caLuaDropWire(sel, root) {
  const btn = root.querySelector('.ca-lf-btn'), pop = root.querySelector('.ca-lf-pop'), q = root.querySelector('.ca-lf-q');
  sel._caCur = root.querySelector('.ca-lf-cur');
  sel._caList = root.querySelector('.ca-lf-list');
  const box = root.closest('.ca-modal');
  const open = (v) => {
    root.classList.toggle('on', v); pop.hidden = !v;
    if (box) box.classList.toggle('lf-open', v);   // đang xem file -> ẩn ô code cho gọn; gập lại là hiện
    if (v) { setTimeout(() => { try { q.focus({ preventScroll: true }); } catch (_) { q.focus(); } }, 20); }
    else { q.value = ''; caLuaListFilter(sel, ''); }
  };
  btn.addEventListener('click', (e) => { e.stopPropagation(); open(pop.hidden); });
  q.addEventListener('input', () => caLuaListFilter(sel, q.value));
  // Enter trong ô tìm: còn đúng 1 file -> chọn luôn (thao tác nhanh trên phone)
  q.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const vis = [...sel._caList.querySelectorAll('.ca-lf-i')].filter((b) => b.style.display !== 'none');
    if (vis.length === 1) vis[0].click();
  });
  // Esc: đóng dropdown TRƯỚC, không để lọt lên làm đóng cả hộp Chạy Lua
  root.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !pop.hidden) { e.stopPropagation(); open(false); } });
  // bấm ra ngoài -> đóng
  const outside = (e) => { if (!root.contains(e.target)) open(false); };
  document.addEventListener('mousedown', outside);
  document.addEventListener('touchstart', outside, { passive: true });
  root._caOff = () => { document.removeEventListener('mousedown', outside); document.removeEventListener('touchstart', outside); };
  sel._caClose = () => open(false);
  return open;
}
/* Lọc danh sách theo ô tìm tên */
function caLuaListFilter(sel, q) {
  const box = sel && sel._caList; if (!box) return;
  const s = String(q || '').trim().toLowerCase();
  sel._caQ = s;
  let shown = 0;
  box.querySelectorAll('.ca-lf-i').forEach((b) => { const ok = !s || b.dataset.p.toLowerCase().indexOf(s) >= 0; b.style.display = ok ? '' : 'none'; if (ok) shown++; });
  box.querySelectorAll('.ca-lf-grp').forEach((grp) => {   // thư mục không còn file khớp -> ẩn cả dòng thư mục
    const any = [...grp.querySelectorAll('.ca-lf-i')].some((b) => b.style.display !== 'none');
    grp.style.display = any ? '' : 'none';
    caLuaGrpApply(grp, !!s);                             // đang tìm -> xổ ra; xoá ô tìm -> gập lại như cũ
  });
  const em = box.querySelector('.ca-lf-none'); if (em) em.remove();
  if (!shown && box.querySelector('.ca-lf-i')) box.insertAdjacentHTML('beforeend', '<div class="ca-lf-empty ca-lf-none">Không có file khớp "' + esc(s) + '"</div>');
}

/* Gắn ô chọn Lua Files vào 1 ô code.
   Chọn file -> NẠP CODE MỚI NHẤT từ server vào ô (mỗi lần chọn là một lần tải, không cache)
   -> nhìn thấy đúng thứ sắp chạy, và vẫn sửa tại chỗ được.
   Lúc bấm Chạy:
     · code y nguyên như file  -> chạy THẲNG file trên máy (giữ require/dofile, không phải đẩy nội dung)
     · đã sửa                  -> chạy CODE TRONG Ô (bản vừa sửa), không đụng file trên máy
   Trả về hàm cho biết đang ở kiểu nào. */
function caWireLuaPicker(sel, ta, hint, runBtn) {
  const HINT0 = 'Chọn file: nạp code mới nhất từ Lua Files. Để trống: tự dán code.';
  let orig = null, path = '';
  /* Textarea TỰ đổi CRLF -> LF khi gán value. File .lua lưu CRLF mà so thẳng với chuỗi
     gốc thì LÚC NÀO CŨNG lệch -> hộp báo "đã sửa" ngay khi vừa chọn file, và bấm Chạy
     sẽ đẩy code inline thay vì chạy thẳng file trên máy (mất require). Chuẩn hoá y hệt
     cách trình duyệt làm bằng 1 textarea rời -> so sánh mới đúng. */
  const NORM = document.createElement('textarea');
  const norm = (t) => { NORM.value = String(t == null ? '' : t); return NORM.value; };
  const setBusy = (b) => { if (runBtn) { runBtn.disabled = b; runBtn.style.opacity = b ? '.5' : ''; } };
  const paint = () => {
    if (!path || orig == null) { hint.textContent = HINT0; return; }
    const nm = path.split('/').pop();
    hint.textContent = ta.value === orig
      ? 'Chạy thẳng "' + nm + '" trên máy — giữ được require (file phải đã đồng bộ).'
      : 'Đã sửa — sẽ chạy CODE TRONG Ô, không phải file trên máy.';
  };
  sel.addEventListener('change', () => {
    caLuaListMark(sel);                       // danh sách nhìn thấy được bám theo select
    path = sel.value; orig = null;
    if (!path) { paint(); return; }
    setBusy(true); hint.textContent = 'Đang nạp ' + path.split('/').pop() + '…';
    api('/lua/file?path=' + encodeURIComponent(path)).then((r) => {
      orig = norm((r && r.file && r.file.content) || '');
      ta.value = orig; setBusy(false); paint();
    }).catch((e) => { setBusy(false); path = ''; sel.value = ''; hint.textContent = 'Không đọc được file: ' + ((e && e.message) || ''); });
  });
  ta.addEventListener('input', paint);

  /* BÁM BẢN MỚI THEO THỜI GIAN THỰC — hộp đang mở, PC push code lên Lua Files thì ô này
     tự đổi theo, KHÔNG phải chọn lại file. /lua/version chỉ 24 byte nên 4s/lần không tốn gì.
     Đang sửa dở thì KHÔNG ghi đè — chỉ báo có bản mới, để anh tự quyết. */
  let ver = null;
  const poll = setInterval(() => {
    if (sel.isConnected === false) { clearInterval(poll); return; }   // hộp đóng -> tự dừng
    api('/lua/version').then((r) => {
      const v = r && r.version;
      if (ver === null || v === ver) { ver = v; return; }
      ver = v;
      // Danh sách cũng nạp lại: file VỪA push mới hiện ra mà không phải đóng/mở hộp
      caFillLuaSelect(sel, () => {
        if (!path) return;
        sel.value = path;
        if (sel.value !== path) { path = ''; orig = null; hint.textContent = 'File không còn trong Lua Files.'; return; }
        if (ta.value !== orig) { hint.textContent = 'Lua Files có bản mới (v' + v + ') — chọn lại file để nạp (đang giữ code anh sửa).'; return; }
        api('/lua/file?path=' + encodeURIComponent(path)).then((r2) => {
          const c = norm((r2 && r2.file && r2.file.content) || '');
          if (c === orig) { paint(); return; }
          orig = c; ta.value = c;
          hint.textContent = 'Đã tự nạp bản mới nhất (v' + v + ') của "' + path.split('/').pop() + '".';
        }).catch(() => {});
      });
    }).catch(() => {});
  }, 4000);

  paint();
  // get()      -> thứ sắp CHẠY: 'file' (y nguyên file) | 'code' (đã sửa / tự dán)
  // get.path() -> file đang chọn trong Lua Files, KỂ CẢ khi code đã sửa (nút "Gửi file" cần)
  // get.dirty()-> code trong ô khác file gốc
  const get = () => (path && orig != null && ta.value === orig) ? { mode: 'file', path } : { mode: 'code', code: ta.value };
  get.path = () => path;
  get.dirty = () => !!(path && orig != null && ta.value !== orig);
  return get;
}

/* Hộp CHẠY LUA — 2 cách, cùng 1 chỗ:
   · Chọn file trong Lua Files -> chạy THẲNG file đó trên máy (script.runFile): giữ được require/dofile
     file anh em, không phải bắn cả trăm KB nội dung cho từng máy. Máy phải đã đồng bộ Lua Files.
   · Không chọn file -> dán code như cũ (script.run).
   onRun({ mode:'file', path }) | onRun({ mode:'code', code }) */
function caLuaRunModal(opts) {
  opts = opts || {};
  caCloseScript();
  const ov = document.createElement('div'); ov.className = 'ca-modal-ov'; state.caModal = ov;
  ov.innerHTML = `<div class="ca-modal ca-lua-modal">
      <div class="ca-modal-h">${caIco('play')}<span>${esc(opts.title || 'Chạy Lua')}</span><button class="ca-modal-x" title="Đóng">${caIco('x')}</button></div>
      <div class="ca-cd-body">
        <label class="ca-cd-lb">File trong Lua Files</label>
        <div class="ca-lf">
          <button type="button" class="ca-cd-in ca-lf-btn"><span class="ca-lf-cur none">— Dán code bên dưới —</span><span class="ca-lf-arw">⌄</span></button>
          <div class="ca-lf-pop" hidden>
            <input class="ca-lf-q" type="search" placeholder="Tìm tên file…" spellcheck="false">
            <div class="ca-lf-list">Đang tải danh sách…</div>
          </div>
          <select class="ca-cd-in ca-lua-sel" hidden><option value="">— Đang tải danh sách… —</option></select>
        </div>
        <div class="ca-lua-hint">Chọn file: máy chạy file đã đồng bộ sẵn. Để trống: dán code bên dưới.</div>
        <div class="ca-lua-codewrap">
          <label class="ca-cd-lb" style="margin-top:12px">Mã Lua</label>
          <textarea class="ca-cd-in ca-lua-code" rows="7" spellcheck="false" placeholder="-- dán code Lua vào đây"></textarea>
        </div>
      </div>
      <div class="ca-modal-f">
        <span class="ca-modal-sp"></span>
        <button class="ca-tb ca-lua-cancel">${caIco('x')}<span>Huỷ</span></button>
        <button class="ca-tb ca-lua-push" title="Chỉ GỬI file xuống máy, KHÔNG chạy — máy đang bận chạy code XTouch vẫn nhận được">${caIco('upload')}<span>Gửi file</span></button>
        <button class="ca-tb ca-modal-run ca-lua-ok">${caIco('play')}<span>Chạy</span></button>
      </div>
    </div>`;
  document.body.appendChild(ov);
  const sel = ov.querySelector('.ca-lua-sel');
  const code = ov.querySelector('.ca-lua-code');
  const hint = ov.querySelector('.ca-lua-hint');

  let done = false;
  const finish = (v) => { if (done) return; done = true; caCloseScript(); if (v !== undefined) { if (opts.onRun) opts.onRun(v); } else if (opts.onCancel) opts.onCancel(); };
  ov._caCancel = () => finish(undefined);
  ov.querySelector('.ca-modal-x').onclick = () => finish(undefined);
  ov.querySelector('.ca-lua-cancel').onclick = () => finish(undefined);
  ov.addEventListener('mousedown', (e) => { if (e.target === ov) finish(undefined); });

  caLuaDropWire(sel, ov.querySelector('.ca-lf'));      // dropdown tự vẽ (bấm được trên phone)
  const target = caWireLuaPicker(sel, code, hint, ov.querySelector('.ca-lua-ok'));
  const push = ov.querySelector('.ca-lua-push');
  // "Gửi file" chỉ có nghĩa khi ĐANG chọn file trong Lua Files (gửi bản trên server xuống máy)
  const pushTx = push.querySelector('span');
  const syncPush = (nSel) => {
    const k = nSel != null ? nSel : caLuaPaths(sel).length;
    push.disabled = !k; push.style.opacity = k ? '' : '.45';
    pushTx.textContent = k > 1 ? ('Gửi ' + k + ' file') : 'Gửi file';
    hint.classList.toggle('multi', k > 1);
    if (k > 1) hint.textContent = 'Đã tick ' + k + ' file — bấm "Gửi ' + k + ' file". (Nút Chạy chỉ nhận 1 file.)';
  };
  sel._caOnSet = syncPush;
  caFillLuaSelect(sel, () => syncPush());
  syncPush();

  ov.querySelector('.ca-lua-ok').onclick = () => {
    if (caLuaPaths(sel).length > 1) { toast('Chạy chỉ nhận 1 file — bỏ bớt tick, hoặc dùng nút "Gửi file"', 'warn'); return; }
    const t = target();
    if (t.mode === 'code' && !t.code.trim()) { code.focus(); return; }
    finish(t);
  };
  push.onclick = () => {
    const paths = caLuaPaths(sel);
    if (!paths.length) { toast('Tick file trong Lua Files để gửi', 'warn'); return; }
    if (paths.length === 1 && target.dirty()) toast('Gửi BẢN TRÊN LUA FILES (không phải code anh vừa sửa)', 'warn');
    finish({ mode: 'push', paths, path: paths[0] });
  };
  setTimeout(() => code.focus(), 30);
}
window.caLuaRunModal = caLuaRunModal;   // synccontrol.js (bảng lệnh 1 máy) dùng chung

/* ================= XTouch COMMAND — UI gọi qua CommandManager (không fetch thẳng phone) ================= */
window.deviceCommandManager = {
  list: () => api('/device/commands'),
  execute: (commandId, deviceIds, payload, opts) => api('/device/command', { method: 'POST', body: Object.assign({ commandId, deviceIds, payload: payload || {} }, opts || {}) }),
};
const CMD_CAT_LABEL = { screen: 'Màn hình', clipboard: 'Clipboard', input: 'Nhập liệu', script: 'Script', nav: 'Điều hướng', power: 'Nguồn', device: 'Thiết bị', app: 'Ứng dụng', proxy: 'Proxy', location: 'Vị trí', file: 'File' };
async function caCommandModal(forceIds) {
  const single = !!(forceIds && forceIds.length);
  const ids = single ? forceIds.map(Number) : caTargets();
  if (!ids.length) { toast('Chưa có máy target', 'warn'); return; }
  let reg; try { reg = await deviceCommandManager.list(); } catch (e) { toast('Không tải được danh sách lệnh', 'err'); return; }
  const cmds = (reg && reg.commands) || [];
  const cats = []; cmds.forEach((c) => { if (!c.hidden && !cats.includes(c.cat)) cats.push(c.cat); });
  const bodyHtml = cats.map((cat) => `<div class="cmd-cat"><div class="cmd-cat-h">${esc(CMD_CAT_LABEL[cat] || cat)}</div><div class="cmd-row">${
    cmds.filter((c) => c.cat === cat && !c.hidden).map((c) => `<button class="cmd-btn${c.supported ? '' : ' unsup'}${c.danger ? ' danger' : ''}" data-cmd="${esc(c.id)}"${c.supported ? '' : ' disabled'} title="${c.supported ? esc(c.label) : 'Chưa hỗ trợ trên API này'}">${esc(c.label)}${c.supported ? '' : '<span class="cmd-x">chưa hỗ trợ</span>'}</button>`).join('')
  }</div></div>`).join('');
  const selN = state.caSelected && state.caSelected.size;
  const tlabel = single ? '(máy đang điều khiển)' : (selN ? '(đang chọn)' : '(tất cả đang hiện)');
  modal('Lệnh thiết bị · ' + ids.length + ' máy', `
    <div class="cmd-target">Target: <b>${ids.length}</b> máy ${tlabel} · tự bỏ máy offline</div>
    ${bodyHtml}
    <div id="cmd-result" class="cmd-result"></div>`, null, () => {
    const sb = document.querySelector('#modalSave'); if (sb) sb.style.display = 'none';
    // Lấy cờ nguy hiểm TỪ CHÍNH CÁI NÚT (class .danger — cũng là thứ làm nút hiện màu đỏ).
    // Trước đây tra lại trong mảng lệnh; nếu tra hụt thì cmd = undefined -> lỗi ngầm, không hỏi
    // xác nhận và cũng không báo gì. Giờ nút đỏ = chắc chắn phải xác nhận.
    document.querySelectorAll('.cmd-btn:not(.unsup)').forEach((btn) => btn.addEventListener('click', () => {
      const found = cmds.find((c) => c.id === btn.dataset.cmd);
      const cmd = Object.assign({ id: btn.dataset.cmd, label: (btn.textContent || btn.dataset.cmd).trim() }, found || {});
      cmd.danger = btn.classList.contains('danger') || !!(found && found.danger);
      caRunCommand(btn.dataset.cmd, ids, cmd);
    }));
  });
}
window.caCommandModal = caCommandModal; // cho cửa sổ điều khiển nổi gọi (nhắm đúng 1 máy)
window.caInputModal = caInputModal;     // cho Single Device Control gọi nhập liệu (set clipboard / lua…)
async function caRunCommand(commandId, ids, cmd) {
  // Bọc toàn bộ: trước đây lỗi ở giữa chừng làm hàm dừng IM LẶNG (không hộp thoại, không báo gì)
  try { await caRunCommandInner(commandId, ids, cmd); }
  catch (e) { toast('Lỗi khi chạy lệnh: ' + ((e && e.message) || e), 'err'); }
}
async function caRunCommandInner(commandId, ids, cmd) {
  cmd = cmd || { id: commandId, label: commandId };
  // "Chạy Lua" có 2 cách trong CÙNG 1 hộp: chọn file trong Lua Files, hoặc dán code như cũ.
  // Chọn file -> đổi sang script.runFile (chạy thẳng file trên máy).
  if (commandId === 'script.run') {
    const pick = await new Promise((res) => caLuaRunModal({ onRun: res, onCancel: () => res(null) }));
    if (!pick) return;
    if (pick.mode === 'push') return caPushLuaFile(ids, pick.paths || [pick.path]);
    if (pick.mode === 'file') {
      const nm = pick.path.split('/').pop();
      return caExecCommand('script.runFile', ids, { path: pick.path }, { id: 'script.runFile', label: 'Chạy ' + nm }, { timeout: 25000 });
    }
    return caExecCommand('script.run', ids, { code: pick.code }, cmd);
  }
  const payload = {};
  const pl = cmd.payload || [];
  const META = { text: ['Nội dung text', false], code: ['Mã Lua', true], bundle: ['Bundle ID app', false], lat: ['Vĩ độ (lat)', false], lng: ['Kinh độ (lng)', false], level: ['Độ sáng 0–100 (hoặc 0–1, vd 0.8)', false], host: ['Proxy host', false], port: ['Proxy port', false], user: ['Proxy user', false], pass: ['Proxy pass', false] };
  for (const k of pl) {
    const meta = META[k] || [k, false];
    const val = await new Promise((resolve) => caInputModal({ title: pl.length > 1 ? (cmd.label + ' · ' + meta[0]) : cmd.label, icon: 'play', label: meta[0], multiline: meta[1], okText: 'OK', onOk: resolve, onCancel: () => resolve(null) }));
    if (val == null) return;               // huỷ ở bất kỳ bước nào -> bỏ lệnh
    payload[k] = val;
  }
  if (cmd.danger) {
    const ok = await confirmDialog({ title: 'Chạy lệnh này?', subject: cmd.label + '  ·  ' + ids.length + ' máy', message: 'Đây là lệnh có ảnh hưởng lớn, kiểm tra lại số máy trước khi chạy.', confirmText: 'Chạy lệnh', confirmIcon: 'bi-play-fill', danger: true });
    if (!ok) return;
  }
  return caExecCommand(commandId, ids, payload, cmd);
}
/* Gửi lệnh + hiện kết quả. Tách ra để "Chạy Lua" dùng lại được với commandId/payload khác. */
async function caExecCommand(commandId, ids, payload, cmd, opts) {
  const rEl = document.querySelector('#cmd-result');
  if (rEl) rEl.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Đang chạy ' + esc(cmd.label) + ' trên ' + ids.length + ' máy…';
  try {
    const out = await deviceCommandManager.execute(commandId, ids, payload, opts);
    const s = out.summary || {};
    if (rEl) rEl.innerHTML = renderCmdResult(cmd, out);
    toast(cmd.label + ': ' + (s.success || 0) + ' OK' + ((s.error || 0) + (s.timeout || 0) ? ' · ' + ((s.error || 0) + (s.timeout || 0)) + ' lỗi' : '') + (s.skipped ? ' · ' + s.skipped + ' bỏ' : ''), s.success ? 'ok' : 'warn');
    if (commandId === 'screenshot') (out.results || []).filter((r) => r.status === 'success' && r.data && r.data.url).forEach((r) => { const a = document.createElement('a'); a.href = r.data.url; a.download = 'phone-' + r.deviceId + '.jpg'; document.body.appendChild(a); a.click(); a.remove(); });
  } catch (e) { if (rEl) rEl.innerHTML = '<span class="text-danger">Lỗi: ' + esc(e.message) + '</span>'; }
}
function renderCmdResult(cmd, out) {
  const s = out.summary || {}; const rs = out.results || [];
  let h = `<div class="cmd-sum"><span class="badge bg-success">OK ${s.success || 0}</span> <span class="badge bg-danger">Lỗi ${(s.error || 0) + (s.timeout || 0)}</span> <span class="badge bg-secondary">Bỏ ${s.skipped || 0}</span></div>`;
  // Hiện data đọc được (clipboard.get / app.list / deviceinfo) + lỗi từng máy
  const dataRows = rs.filter((r) => r.status === 'success' && r.data && (r.data.text != null || r.data.bundles || r.data.marketing_name));
  if (dataRows.length) h += '<div class="cmd-data">' + dataRows.map((r) => {
    let v = ''; if (r.data.text != null) v = r.data.text; else if (r.data.bundles) v = r.data.bundles.join(', '); else if (r.data.marketing_name) v = r.data.marketing_name + ' · iOS ' + (r.data.sysvertion || '?') + ' · pin ' + (r.data.battery_state || '?');
    return `<div class="cmd-data-row"><b>${esc(String(r.host || r.deviceId))}</b>: <span>${esc(String(v).slice(0, 200))}</span></div>`;
  }).join('') + '</div>';
  const errs = rs.filter((r) => r.status === 'error' || r.status === 'timeout');
  if (errs.length) h += '<div class="cmd-errs">' + errs.slice(0, 30).map((r) => `<div class="cmd-err-row"><b>${esc(String(r.host || r.deviceId))}</b>: <span class="text-danger">${esc((r.error && r.error.message) || r.status)}</span></div>`).join('') + '</div>';
  return h;
}
// Bỏ chọn TẤT CẢ device đang chọn (dùng khi đổi nhóm -> tránh điều khiển nhầm máy nhóm khác)
function caClearSelection() {
  if (state.caSelected) state.caSelected.clear();
  state.caLastPick = null;
  const root = state.caContainer && state.caContainer.querySelector('.ca');
  if (root) {
    root.querySelectorAll('.ca-card.ca-sel, .ca-card.gc-sync').forEach((c) => c.classList.remove('ca-sel', 'gc-sync'));
    const n = root.querySelector('.ca-seln'); if (n) n.textContent = '0';
  }
  if (state.gridCtl && state.gridCtl.setGroup) state.gridCtl.setGroup([]);
}
// Lọc lưới theo NHÓM đang chọn + ô tìm tên (một nguồn lọc duy nhất)
function caFilter() {
  const root = state.caContainer && state.caContainer.querySelector('.ca'); if (!root) return;
  const grid = root.querySelector('.ca-grid'); if (!grid) return;
  const map = caGroupsLoad().map;
  const g = state.caGroup || '';
  const qEl = root.querySelector('.ca-q'); const s = qEl ? qEl.value.trim().toLowerCase() : '';
  grid.querySelectorAll('.ca-card[data-id]').forEach((card) => {
    const dg = map[card.dataset.id] || '';
    let show = (g === '') || (g === '__none__' ? !dg : dg === g);
    if (show && s) show = (card.dataset.name || '').indexOf(s) >= 0;
    card.style.display = show ? '' : 'none';
  });
  caGridWsResync();          // đổi nhóm -> đăng ký lại, thôi tải máy nhóm khác
}
/* Cuộn trang / đổi nhóm làm danh sách máy ĐANG THẤY thay đổi -> đăng ký lại (gộp nhịp cho đỡ dồn). */
let caGridResyncT = null;
function caGridWsResync() {
  if (caGridResyncT) return;
  caGridResyncT = setTimeout(() => { caGridResyncT = null; try { caGridWsSync(); } catch (_) {} }, 250);
}
// Thanh nhóm: chip lọc [Tất cả][<nhóm>…][Chưa phân nhóm] + nút tạo nhóm
function caSetupGroups(active) {
  const root = state.caContainer && state.caContainer.querySelector('.ca'); if (!root) return;
  const bar = root.querySelector('.ca-groups'); if (!bar) return;
  const { names, map } = caGroupsLoad();
  if (state.caGroup == null) state.caGroup = caGroupRestore();                 // F5 -> lấy lại nhóm đang xem
  if (state.caGroup && state.caGroup !== '__none__' && names.indexOf(state.caGroup) < 0) { state.caGroup = ''; caGroupRemember(''); } // nhóm đã xoá -> Tất cả
  const cnt = (g) => active.filter((d) => { const dg = map[String(d.id)] || ''; return g === '' ? true : (g === '__none__' ? !dg : dg === g); }).length;
  // Chip CHỈ có tên + số máy (không nhét nút × vào trong -> hàng chip gọn, không rối mắt).
  // Muốn xoá nhóm: CHUỘT PHẢI vào chip (hoặc nhấn giữ trên điện thoại) -> hiện menu Xoá nhóm.
  const chip = (key, label, count, del) => `<button class="ca-gchip${state.caGroup === key ? ' on' : ''}${del ? ' del' : ''}" data-g="${esc(key)}" title="${esc(label)} · ${count} máy${del ? ' · kéo để đổi thứ tự · chuột phải để xoá nhóm' : ''}">` +
    `<span class="ca-gtx">${esc(label)}</span><span class="ca-gn">${count}</span></button>`;
  let html = chip('', 'Tất cả', active.length, false);
  if (names.length) html += '<span class="ca-gsep"></span>';   // vạch ngăn: "Tất cả" | các nhóm
  names.forEach((n) => { html += chip(n, n, cnt(n), true); });
  const none = cnt('__none__');
  if (none && names.length) html += chip('__none__', 'Chưa phân nhóm', none, false); // chỉ hiện khi ĐÃ có nhóm (khỏi trùng "Tất cả")
  // Chip cuộn ngang trên màn hẹp, nút "Nhóm" ghim bên phải (không bị cuộn mất)
  bar.innerHTML = `<div class="ca-gwrap">${html}</div><button class="ca-gadd" title="Tạo nhóm mới">${caIco('folder')}<span>Nhóm</span></button>`;
  bar.querySelectorAll('.ca-gchip').forEach((b) => b.addEventListener('click', (e) => {
    if (b._caLongDone) { b._caLongDone = false; return; }  // vừa nhấn-giữ mở menu -> bỏ qua click kèm theo
    if (state.caGroup !== b.dataset.g) caClearSelection(); // ĐỔI nhóm -> bỏ chọn máy cũ (tránh điều khiển nhầm)
    state.caGroup = b.dataset.g;
    caGroupRemember(state.caGroup);                       // giữ nguyên nhóm này sau khi F5
    bar.querySelectorAll('.ca-gchip').forEach((x) => x.classList.toggle('on', x === b));
    caFilter();
  }));
  // XOÁ NHÓM: chuột phải vào chip -> menu "Xoá nhóm". Trên điện thoại: NHẤN GIỮ ~0.5s.
  // (Trước đây mỗi chip đeo 1 dấu × -> hàng chip rối và dễ bấm nhầm khi đang lọc nhanh.)
  // KÉO THẢ SẮP XẾP NHÓM: chuột -> nhấn & kéo; cảm ứng -> nhấn giữ 0.5s rồi kéo (giữ mà không kéo = menu Xoá nhóm).
  const wrap = bar.querySelector('.ca-gwrap');
  const dragMove = (b, x, y) => {
    if (wrap && wrap.scrollWidth > wrap.clientWidth) { // màn hẹp: chip cuộn ngang -> tự cuộn khi kéo sát mép
      const wr = wrap.getBoundingClientRect();
      if (x < wr.left + 28) wrap.scrollLeft -= 10; else if (x > wr.right - 28) wrap.scrollLeft += 10;
    }
    const others = Array.from(bar.querySelectorAll('.ca-gchip.del')).filter((c) => c !== b);
    let before = null;
    for (const c of others) { const r = c.getBoundingClientRect(); if (y < r.top || (y <= r.bottom && x < r.left + r.width / 2)) { before = c; break; } }
    if (before) { if (b.nextElementSibling !== before) wrap.insertBefore(b, before); }
    else if (others.length) { const last = others[others.length - 1]; if (last.nextElementSibling !== b) last.after(b); }
  };
  const dragEnd = (b) => {
    b.classList.remove('ca-gdrag'); bar.classList.remove('ca-gsorting');
    const order = Array.from(bar.querySelectorAll('.ca-gchip.del')).map((c) => c.dataset.g);
    const g = caGroupsLoad();
    const next = order.filter((n) => g.names.indexOf(n) >= 0).concat(g.names.filter((n) => order.indexOf(n) < 0));
    if (next.join('\u0001') !== g.names.join('\u0001')) { caGroupsSave(next, g.map); toast('Đã đổi thứ tự nhóm', 'ok'); }
    setTimeout(() => caSetupGroups(state.caActive || active), 0); // vẽ lại sau khi click (nếu có) đã bị nuốt
  };
  bar.querySelectorAll('.ca-gchip.del').forEach((b) => {
    const openMenu = (x, y) => caGroupMenu(x, y, b.dataset.g, active);
    b.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); openMenu(e.clientX, e.clientY); });
    // Chuột / bút: kéo quá 5px mới tính là kéo (bấm thường vẫn là lọc)
    b.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch' || e.button !== 0) return;
      const x0 = e.clientX, y0 = e.clientY; let on = false;
      const mv = (ev) => {
        if (!on) { if (Math.abs(ev.clientX - x0) + Math.abs(ev.clientY - y0) < 6) return; on = true; b.classList.add('ca-gdrag'); bar.classList.add('ca-gsorting'); }
        ev.preventDefault(); dragMove(b, ev.clientX, ev.clientY);
      };
      const up = () => {
        document.removeEventListener('pointermove', mv); document.removeEventListener('pointerup', up); document.removeEventListener('pointercancel', up);
        if (on) { b._caLongDone = true; setTimeout(() => { b._caLongDone = false; }, 60); dragEnd(b); }
      };
      document.addEventListener('pointermove', mv); document.addEventListener('pointerup', up); document.addEventListener('pointercancel', up);
    });
    // Cảm ứng: nhấn giữ 500ms -> chip "nhấc lên"; kéo đi = đổi chỗ, nhả tay tại chỗ = menu Xoá nhóm.
    // Di ngón trước 500ms -> huỷ (để vuốt cuộn hàng chip như bình thường).
    let t = null, armed = false, moved = false, p0 = null;
    const cancel = () => { if (t) { clearTimeout(t); t = null; } };
    b.addEventListener('touchstart', (ev) => {
      cancel(); b._caLongDone = false; armed = false; moved = false; // chạm mới -> xoá cờ cũ
      p0 = ev.touches && ev.touches[0] ? { x: ev.touches[0].clientX, y: ev.touches[0].clientY } : null;
      t = setTimeout(() => {
        t = null; armed = true; b._caLongDone = true;   // chặn click lọc phát sinh sau khi nhả tay
        b.classList.add('ca-gdrag'); bar.classList.add('ca-gsorting');
        try { if (navigator.vibrate) navigator.vibrate(15); } catch (e) {}
      }, 500);
    }, { passive: true });
    b.addEventListener('touchmove', (ev) => {
      if (!armed) { cancel(); return; }
      ev.preventDefault();                                // đang kéo -> không cuộn trang
      const tc = ev.touches && ev.touches[0]; if (!tc) return;
      if (!moved && p0 && Math.abs(tc.clientX - p0.x) + Math.abs(tc.clientY - p0.y) < 8) return;
      moved = true; dragMove(b, tc.clientX, tc.clientY);
    }, { passive: false });
    const tEnd = (ev) => {
      cancel(); if (!armed) return; armed = false;
      if (ev && ev.cancelable) ev.preventDefault();       // chặn mousedown/click giả sau khi nhả tay (nếu không sẽ đóng ngay menu vừa mở)
      if (moved) dragEnd(b);
      else { b.classList.remove('ca-gdrag'); bar.classList.remove('ca-gsorting'); const r = b.getBoundingClientRect(); openMenu(p0 ? p0.x : r.left + 10, p0 ? p0.y : r.bottom); }
    };
    b.addEventListener('touchend', tEnd); b.addEventListener('touchcancel', tEnd);
  });
  const add = bar.querySelector('.ca-gadd');
  if (add) add.addEventListener('click', () => {
    const sel = Array.from(state.caSelected || []);
    caInputModal({
      title: sel.length ? ('Tạo nhóm cho ' + sel.length + ' máy') : 'Tạo nhóm mới', icon: 'folder',
      label: 'Tên nhóm', placeholder: 'vd: Nuôi TikTok', okText: 'Tạo nhóm', okIcon: 'folder',
      onOk: (nm) => {
        const g = caGroupsLoad(); if (g.names.indexOf(nm) < 0) g.names.push(nm);
        sel.forEach((id) => g.map[String(id)] = nm); // gán máy đang chọn (nếu có)
        caGroupsSave(g.names, g.map);
        toast(sel.length ? ('Tạo nhóm "' + nm + '" + gán ' + sel.length + ' máy') : ('Đã tạo nhóm "' + nm + '"'), 'ok');
        state.caGroup = nm; caGroupRemember(nm);
        caSetupGroups(state.caActive || active);
      },
    });
  });
  caFilter();
}
// Menu "Gán nhóm": gán các máy ĐANG CHỌN vào 1 nhóm (có sẵn / mới) hoặc bỏ khỏi nhóm
function caAssignGroup(btn) {
  const ids = Array.from(state.caSelected || []);
  if (!ids.length) { toast('Chọn máy trước rồi Gán nhóm', 'warn'); return; }
  const { names } = caGroupsLoad();
  caCloseMenu();
  const m = document.createElement('div'); m.className = 'ca-menu'; state.caMenu = m;
  let html = names.map((n) => `<button data-g="${esc(n)}">${caIco('folder')}<span>${esc(n)}</span></button>`).join('');
  html += `<button data-g="__new__">${caIco('folder')}<span>＋ Nhóm mới…</span></button>`;
  html += `<button data-g="__clear__">${caIco('x')}<span>Bỏ khỏi nhóm</span></button>`;
  m.innerHTML = html; document.body.appendChild(m);
  const r = btn ? btn.getBoundingClientRect() : { left: 100, bottom: 100 };
  m.style.left = Math.max(8, Math.min(r.left, window.innerWidth - m.offsetWidth - 8)) + 'px';
  m.style.top = (r.bottom + 4) + 'px';
  m.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return; const g = b.dataset.g; caCloseMenu();
    if (g === '__new__') { // mở hộp nhập đẹp -> tạo & gán
      caInputModal({ title: 'Nhóm mới cho ' + ids.length + ' máy', icon: 'folder', label: 'Tên nhóm', placeholder: 'vd: Facebook', okText: 'Tạo & gán', onOk: (nm) => {
        const gr = caGroupsLoad(); if (gr.names.indexOf(nm) < 0) gr.names.push(nm);
        ids.forEach((id) => gr.map[String(id)] = nm); caGroupsSave(gr.names, gr.map);
        toast('Đã gán ' + ids.length + ' máy vào "' + nm + '"', 'ok'); caSetupGroups(state.caActive || []);
      } });
      return;
    }
    const gr = caGroupsLoad();
    if (g === '__clear__') ids.forEach((id) => delete gr.map[String(id)]);
    else ids.forEach((id) => gr.map[String(id)] = g);
    caGroupsSave(gr.names, gr.map);
    toast('Đã cập nhật nhóm cho ' + ids.length + ' máy', 'ok');
    caSetupGroups(state.caActive || []);
  });
}
// Hành động trên 1 thẻ (nút hover / menu)
function caCardAct(act, id) {
  if (act === 'shot') caScreenshot(id);
  else if (act === 'rotate') window.caRotate(id);
  else if (act === 'full') window.caControl(id);
  else if (act === 'rename') caRename(id);
  else if (act === 'deploy') caOpenScript('', [id]);
}
// Tải ảnh màn hình 1 máy (dùng endpoint snapshot có sẵn — không đổi API)
function caScreenshot(id) {
  const a = document.createElement('a');
  a.href = '/api/device/snapshot/' + id + '?ext=jpg&compress=0.92&zoom=1&t=' + Date.now();
  a.download = 'phone-' + id + '-' + Date.now() + '.jpg';
  document.body.appendChild(a); a.click(); a.remove();
}
// Toàn màn hình trang Control All (ẩn header/toolbar) — ESC thoát
function caPageFullscreen(root) {
  const toFs = !root.classList.contains('ca-fs');
  root.classList.toggle('ca-fs', toFs);
  try { if (toFs) { if (root.requestFullscreen) root.requestFullscreen(); } else if (document.exitFullscreen && document.fullscreenElement) document.exitFullscreen(); } catch (e) {}
}
// Menu chuột phải
function caContextMenu(x, y, id) {
  caCloseMenu();
  const items = [['full', 'Điều khiển', 'maximize'], ['shot', 'Chụp màn', 'camera'], ['rotate', 'Xoay màn', 'rotate'], ['rename', 'Đổi tên', 'edit'], ['deploy', 'Deploy Lua', 'upload']];
  const m = document.createElement('div'); m.className = 'ca-menu'; state.caMenu = m;
  m.innerHTML = items.map(([a, t, ic]) => `<button data-act="${a}">${caIco(ic)}<span>${t}</span></button>`).join('');
  document.body.appendChild(m);
  m.style.left = Math.min(x, window.innerWidth - m.offsetWidth - 8) + 'px';
  m.style.top = Math.min(y, window.innerHeight - m.offsetHeight - 8) + 'px';
  m.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; const act = b.dataset.act; caCloseMenu(); caCardAct(act, id); });
}
function caCloseMenu() { if (state.caMenu) { try { state.caMenu.remove(); } catch (e) {} state.caMenu = null; } }
/* Menu chuột phải của 1 CHIP NHÓM — hiện ở đúng chỗ bấm, dùng chung kiểu .ca-menu với menu thẻ máy. */
function caGroupMenu(x, y, name, active) {
  caCloseMenu();
  const m = document.createElement('div'); m.className = 'ca-menu ca-gmenu'; state.caMenu = m;
  m.innerHTML = `<div class="ca-gmenu-h">${esc(name)}</div>` +
    `<button data-act="del" class="danger">${caIco('trash')}<span>Xoá nhóm</span></button>`;
  document.body.appendChild(m);
  m.style.left = Math.max(8, Math.min(x, window.innerWidth - m.offsetWidth - 8)) + 'px';
  m.style.top = Math.max(8, Math.min(y, window.innerHeight - m.offsetHeight - 8)) + 'px';
  m.addEventListener('click', async (e) => {
    const b = e.target.closest('button'); if (!b) return;
    caCloseMenu();
    if (b.dataset.act !== 'del') return;
    const ok = await confirmDialog({ title: 'Xoá nhóm?', subject: name, message: 'Máy trong nhóm sẽ chuyển về "Chưa phân nhóm", không máy nào bị xoá.', confirmText: 'Xoá nhóm', confirmIcon: 'bi-trash', danger: true });
    if (!ok) return;
    const g = caGroupsLoad(); const i = g.names.indexOf(name); if (i >= 0) g.names.splice(i, 1);
    Object.keys(g.map).forEach((k) => { if (g.map[k] === name) delete g.map[k]; });
    caGroupsSave(g.names, g.map);
    if (state.caGroup === name) { state.caGroup = ''; caGroupRemember(''); }
    toast('Đã xoá nhóm "' + name + '"', 'ok');
    caSetupGroups(state.caActive || active || []);
    caFilter();
  });
}
// Đổi tên HIỂN THỊ (chỉ UI, lưu localStorage — không đổi Database)
function caRename(id) {
  const card = state.caContainer.querySelector('.ca-card[data-id="' + id + '"]'); if (!card) return;
  const el = card.querySelector('.ca-nm');
  caInputModal({ title: 'Đổi tên hiển thị', icon: 'edit', label: 'Tên máy (chỉ trên giao diện)', placeholder: 'Tên hiển thị', value: el ? el.textContent : '', okText: 'Lưu', okIcon: 'edit', onOk: (name) => {
    if (el) el.textContent = name; card.dataset.name = name.toLowerCase();
    if (!state.caGroups) state.caGroups = { names: [], map: {}, deviceNames: {} };
    const dn = Object.assign({}, state.caGroups.deviceNames || {}); dn[String(id)] = name; state.caGroups.deviceNames = dn;
    api('/ca-groups', { method: 'POST', body: { deviceNames: dn } }).catch(() => {}); // lưu server (dùng chung)
  } });
}
// Listener toàn cục (gắn 1 lần): đóng menu khi bấm ra ngoài · ESC đóng menu/thoát fullscreen
function caWireGlobal() {
  if (state.caGlobalWired) return; state.caGlobalWired = true;
  document.addEventListener('mousedown', (e) => { if (state.caMenu && !e.target.closest('.ca-menu')) caCloseMenu(); });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    // Đóng theo thứ tự lớp trên cùng xuống dưới -> Esc luôn đóng đúng cái đang che mặt.
    if (state.caModal) { caCloseScript(); return; }                 // Chạy Lua / nhập liệu
    // Hộp "Lệnh thiết bị": từ khi tắt bẫy focus của Bootstrap (để gõ được vào ô nhập),
    // Esc mặc định của Bootstrap không còn ăn vì phím không đi qua phần tử modal -> đóng tay.
    const bsm = document.querySelector('.modal.show');
    if (bsm && window.bootstrap && bootstrap.Modal.getInstance) {
      const inst = bootstrap.Modal.getInstance(bsm);
      if (inst) { inst.hide(); return; }
    }
    if (document.querySelector('.sdc')) return;                     // toàn màn XTouch tự lo Esc của nó
    const fl = document.querySelector('.gc-float .gc-fl-close');    // cửa sổ điều khiển nổi
    if (fl) { fl.click(); return; }
    caCloseMenu();
    const r = document.querySelector('.ca.ca-fs'); if (r) { r.classList.remove('ca-fs'); try { if (document.fullscreenElement) document.exitFullscreen(); } catch (x) {} }
  });
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) { const r = document.querySelector('.ca.ca-fs'); if (r) r.classList.remove('ca-fs'); } });
}
// ===== Chạy Lua (Control All) — endpoint /device/run-lua (admin/manager + CSRF) =====
function caOpenScript(prefill, forceIds) {
  const ids = (forceIds && forceIds.length) ? forceIds : caTargets();
  if (!ids.length) { toast('Chưa có máy để chạy', 'warn'); return; }
  caCloseScript();
  const ov = document.createElement('div'); ov.className = 'ca-modal-ov'; state.caModal = ov;
  ov.innerHTML = `<div class="ca-modal">
      <div class="ca-modal-h">${caIco('play')}<span>Chạy Lua · ${ids.length} máy</span><button class="ca-modal-x" title="Đóng">${caIco('x')}</button></div>
      <div class="ca-run-pick">
        <div class="ca-lf">
          <button type="button" class="ca-cd-in ca-lf-btn"><span class="ca-lf-cur none">— Dán code bên dưới —</span><span class="ca-lf-arw">⌄</span></button>
          <div class="ca-lf-pop" hidden>
            <input class="ca-lf-q" type="search" placeholder="Tìm tên file trong Lua Files…" spellcheck="false">
            <div class="ca-lf-list">Đang tải danh sách…</div>
          </div>
          <select class="ca-cd-in ca-run-sel" hidden><option value="">— Đang tải danh sách… —</option></select>
        </div>
        <div class="ca-lua-hint">Chọn file: Chạy sẽ tự gửi bản mới nhất xuống máy rồi chạy (không cần Gửi file trước). Để trống: dán code bên dưới.</div>
      </div>
      <textarea class="ca-code" spellcheck="false" placeholder="-- Dán mã Lua XXTouch tại đây (chạy trên ${ids.length} máy đã chọn)"></textarea>
      <div class="ca-modal-f">
        <label class="ca-tb ca-file">${caIco('upload')}<span>Mở .lua</span><input type="file" accept=".lua,text/*" hidden></label>
        <span class="ca-modal-sp"></span>
        <button class="ca-tb ca-modal-cancel">${caIco('x')}<span>Huỷ</span></button>
        <button class="ca-tb ca-modal-push" title="Chỉ GỬI file xuống ${ids.length} máy, KHÔNG chạy — máy đang bận chạy code XTouch vẫn nhận được">${caIco('upload')}<span>Gửi file (${ids.length})</span></button>
        <button class="ca-tb ca-modal-run" title="Chọn file: tự gửi bản mới nhất xuống máy rồi chạy. Dán code: chạy thẳng mã bên dưới">${caIco('play')}<span>Chạy (${ids.length})</span></button>
      </div>
    </div>`;
  document.body.appendChild(ov);
  const ta = ov.querySelector('.ca-code'); if (prefill) ta.value = prefill; setTimeout(() => ta.focus(), 30);
  ov.querySelector('.ca-modal-x').onclick = caCloseScript;
  ov.querySelector('.ca-modal-cancel').onclick = caCloseScript;
  ov.addEventListener('mousedown', (e) => { if (e.target === ov) caCloseScript(); });
  // Nạp .lua từ máy tính -> báo cho picker biết nội dung đã đổi (gán .value không tự phát 'input')
  ov.querySelector('.ca-file input').onchange = (e) => { const f = e.target.files[0]; if (!f) return; f.arrayBuffer().then((b) => { ta.value = decodeUpload(b).text; ta.dispatchEvent(new Event('input')); }).catch(() => {}); };
  const rsel = ov.querySelector('.ca-run-sel'), rhint = ov.querySelector('.ca-run-pick .ca-lua-hint');
  caLuaDropWire(rsel, ov.querySelector('.ca-lf'));
  const target = caWireLuaPicker(rsel, ta, rhint, ov.querySelector('.ca-modal-run'));
  const pushBtn = ov.querySelector('.ca-modal-push');
  // "Gửi file" gửi BẢN TRÊN LUA FILES -> chỉ bật khi đang chọn file trong danh sách
  const pushTx = pushBtn.querySelector('span');
  const syncPush = (nSel) => {
    const k = nSel != null ? nSel : caLuaPaths(rsel).length;
    pushBtn.disabled = !k; pushBtn.style.opacity = k ? '' : '.45';
    pushTx.textContent = k > 1 ? ('Gửi ' + k + ' file (' + ids.length + ' máy)') : ('Gửi file (' + ids.length + ')');
  };
  rsel._caOnSet = syncPush;
  caFillLuaSelect(rsel, () => syncPush());
  syncPush();
  pushBtn.onclick = () => {
    const paths = caLuaPaths(rsel);
    if (!paths.length) { toast('Tick file trong Lua Files để gửi', 'warn'); return; }
    if (paths.length === 1 && target.dirty()) toast('Gửi BẢN TRÊN LUA FILES (không phải code anh vừa sửa)', 'warn');
    caCloseScript(); caPushLuaFile(ids, paths);
  };
  ov.querySelector('.ca-modal-run').onclick = () => {
    if (caLuaPaths(rsel).length > 1) { toast('Chạy chỉ nhận 1 file — bỏ bớt tick, hoặc dùng nút "Gửi file"', 'warn'); return; }
    const t = target();
    if (t.mode === 'file') { caCloseScript(); caRunLuaFile(ids, t.path); return; }
    if (!t.code.trim()) { toast('Chưa có mã Lua', 'warn'); return; }
    caCloseScript(); caRunLua(ids, t.code);
  };
}
function caCloseScript() {
  if (!state.caModal) return;
  const c = state.caModal._caCancel;
  state.caModal.querySelectorAll('.ca-lf').forEach((r) => { if (r._caOff) try { r._caOff(); } catch (_) {} }); // gỡ listener document của dropdown
  try { state.caModal.remove(); } catch (e) {}
  state.caModal = null;
  if (c) try { c(); } catch (_) {}
}
async function caRunLua(ids, code) {
  try {
    const r = await api('/device/run-lua', { method: 'POST', body: { ids, code } });
    const rs = (r && r.results) || []; const ok = rs.filter((x) => x.ok).length; const busy = rs.filter((x) => x.mode === 'busy').length;
    toast('Đã chạy Lua: ' + ok + '/' + rs.length + ' máy' + (busy ? ' · ' + busy + ' đang bận' : ''), ok ? 'ok' : 'warn');
  } catch (e) { toast('Chạy Lua lỗi: ' + (e.message || ''), 'err'); }
}
/* Chạy 1 file .lua trong Lua Files: server TỰ so md5 với bản trên máy, khác thì gửi bản mới nhất
   (file API, không đụng script đang chạy) rồi PUT /api/script/selected + POST /api/script/run.
   Khác caRunLua: require/dofile file anh em vẫn chạy vì file nằm đúng kho scripts trên máy. */
async function caRunLuaFile(ids, path) {
  const nm = path.split('/').pop();
  try {
    // 25s: máy chưa có bản mới thì lệnh này còn phải GỬI FILE trước khi chạy
    const out = await deviceCommandManager.execute('script.runFile', ids, { path }, { timeout: 25000 });
    const s = out.summary || {}; const bad = (s.error || 0) + (s.timeout || 0);
    const rs = out.results || [];
    const up = rs.filter((r) => r.status === 'success' && r.data && r.data.uploaded).length;
    const same = rs.filter((r) => r.status === 'success' && r.data && r.data.synced === 'same').length;
    const inl = rs.filter((r) => r.status === 'success' && r.data && r.data.mode === 'inline').length;
    let extra = ''; if (up) extra += ' · ⬆ đã gửi bản mới ' + up; if (same) extra += ' · đã có sẵn ' + same; if (inl) extra += ' · inline ' + inl;
    toast('Chạy ' + nm + ': ' + (s.success || 0) + '/' + (out.total || ids.length) + ' máy' + extra + (bad ? ' · ' + bad + ' lỗi' : ''), s.success ? 'ok' : 'warn');
    const first = rs.find((r) => r.status === 'error' || r.status === 'timeout');
    if (first && first.error) toast(String(first.host || first.deviceId) + ': ' + first.error.message, 'err');
    // Máy đang chạy code XTouch -> chỉ đường sang nút "Gửi file" (đưa file xuống, không chạy)
    if (rs.some((r) => r.error && /bận|BUSY/i.test(r.error.message || ''))) toast('Máy đang chạy script — dùng nút "Gửi file" để đưa file xuống mà không chạy', 'warn');
  } catch (e) { toast('Chạy file lỗi: ' + (e.message || ''), 'err'); }
}
/* GỬI 1 file .lua xuống máy mà KHÔNG chạy (script.pushFile).
   Đây là lối thoát khi máy đang chạy code XTouch: script.runFile sẽ báo "đang bận",
   còn cái này ghi thẳng vào kho scripts qua file API của máy — script đang chạy không bị dừng. */
async function caPushLuaFile(ids, paths) {
  const list = Array.isArray(paths) ? paths : [paths];
  if (!list.length) return;
  let okAll = 0, badAll = 0, spawnAll = 0; const errs = []; const perFile = [];
  for (const path of list) {
    const nm = path.split('/').pop();
    try {
      // 25s: file trăm KB qua WiFi yếu vượt mức mặc định 8s của CommandManager.
      // Gửi TỪNG FILE một (lệnh script.pushFile nhận 1 path), nhưng mỗi lần vẫn bắn song song mọi máy.
      const out = await deviceCommandManager.execute('script.pushFile', ids, { path }, { timeout: 25000 });
      const s = out.summary || {}; const rs = out.results || [];
      const bad = (s.error || 0) + (s.timeout || 0);
      okAll += (s.success || 0); badAll += bad;
      spawnAll += rs.filter((r) => r.status === 'success' && r.data && r.data.via === 'spawn').length;
      perFile.push(nm + ' ' + (s.success || 0) + '/' + (out.total || ids.length));
      const f = rs.find((r) => r.status === 'error' || r.status === 'timeout');
      if (f && f.error) errs.push(nm + ' · ' + String(f.host || f.deviceId) + ': ' + f.error.message);
    } catch (e) { badAll += ids.length; errs.push(nm + ': ' + (e.message || 'lỗi')); }
  }
  const total = ids.length * list.length;
  const head = list.length > 1 ? ('Gửi ' + list.length + ' file × ' + ids.length + ' máy: ') : ('Gửi ' + list[0].split('/').pop() + ': ');
  toast(head + okAll + '/' + total + ' lượt OK' + (spawnAll ? ' · ' + spawnAll + ' qua Lua' : '') + (badAll ? ' · ' + badAll + ' lỗi' : ''), okAll ? (badAll ? 'warn' : 'ok') : 'err');
  if (list.length > 1) toast(perFile.join('  ·  '), badAll ? 'warn' : 'ok');
  if (errs.length) toast(errs[0], 'err');
}
window.caPushLuaFile = caPushLuaFile;   // synccontrol.js (gửi nhiều file cho 1 máy) dùng chung
async function caStopLua(ids) {
  try {
    const r = await api('/device/stop-lua', { method: 'POST', body: { ids } });
    const rs = (r && r.results) || []; const ok = rs.filter((x) => x.ok).length;
    toast('Đã dừng script: ' + ok + '/' + (rs.length || ids.length) + ' máy', ok ? 'ok' : 'warn');
  } catch (e) { toast('Dừng script lỗi: ' + (e.message || ''), 'err'); }
}
function caPickLua() {
  const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.lua,text/*';
  inp.onchange = () => { const f = inp.files[0]; if (!f) return; f.arrayBuffer().then((b) => caOpenScript(decodeUpload(b).text, caTargets())).catch(() => {}); };
  inp.click();
}
// Lua XÓA DATA chuẩn (đã xác minh trên phone): app.data_path -> rm -rf Documents/Library/tmp/SystemData.
function caClearDataLua(bundle, n) {
  return [
    '-- XÓA DATA app "' + bundle + '" (chạy trên ' + n + ' máy)',
    'local bundle = "' + bundle + '"',
    'pcall(function() if app.quit then app.quit(bundle) end end)  -- tắt app',
    'pcall(function() if app.close then app.close(bundle) end end)',
    'sys.msleep(700)',
    'local dp = app.data_path and app.data_path(bundle)           -- thư mục Data container',
    'if dp and #dp > 20 then',
    "  os.execute(string.format(\"rm -rf '%s/Documents' '%s/Library' '%s/tmp' '%s/SystemData'\", dp, dp, dp, dp))",
    'end',
  ].join('\n');
}
// UI XÓA DATA: hộp nhập Bundle ID (gợi ý app phổ biến) -> Xem Lua / Xóa ngay. Chạy trên máy đã chọn (đồng bộ).
function caClearData() {
  const ids = caTargets();
  if (!ids.length) { toast('Chưa chọn máy nào', 'warn'); return; }
  caCloseScript();
  const ov = document.createElement('div'); ov.className = 'ca-modal-ov'; state.caModal = ov;
  ov.innerHTML = `<div class="ca-modal ca-cd">
      <div class="ca-modal-h">${caIco('trash')}<span>Xóa Data App · ${ids.length} máy</span><button class="ca-modal-x" title="Đóng">${caIco('x')}</button></div>
      <div class="ca-cd-body">
        <label class="ca-cd-lb">Bundle ID của app cần xóa data</label>
        <input class="ca-cd-in" spellcheck="false" autocomplete="off" placeholder="vd: com.zhiliaoapp.musically">
        <div class="ca-cd-chips">
          <button data-b="com.zhiliaoapp.musically">TikTok</button>
          <button data-b="com.burbn.instagram">Instagram</button>
          <button data-b="com.facebook.Facebook">Facebook</button>
          <button data-b="net.whatsapp.WhatsApp">WhatsApp</button>
          <button data-b="com.atebits.Tweetie2">X/Twitter</button>
          <button data-b="ph.telegra.Telegraph">Telegram</button>
        </div>
        <div class="ca-cd-warn">${caIco('trash')} Xóa sạch Documents/Library/tmp — app sẽ như mới cài. <b>KHÔNG hoàn tác.</b></div>
      </div>
      <div class="ca-modal-f">
        <span class="ca-modal-sp"></span>
        <button class="ca-tb ca-cd-cancel">${caIco('x')}<span>Huỷ</span></button>
        <button class="ca-tb ca-cd-view">${caIco('play')}<span>Xem Lua</span></button>
        <button class="ca-tb ca-cd-run">${caIco('trash')}<span>Xóa Data (${ids.length})</span></button>
      </div>
    </div>`;
  document.body.appendChild(ov);
  const inp = ov.querySelector('.ca-cd-in'); setTimeout(() => inp.focus(), 30);
  const bid = () => inp.value.trim().replace(/["'\n\r]/g, '');
  ov.querySelector('.ca-modal-x').onclick = caCloseScript;
  ov.querySelector('.ca-cd-cancel').onclick = caCloseScript;
  ov.addEventListener('mousedown', (e) => { if (e.target === ov) caCloseScript(); });
  ov.querySelectorAll('.ca-cd-chips button').forEach((b) => { b.onclick = () => { inp.value = b.dataset.b; inp.focus(); }; });
  ov.querySelector('.ca-cd-view').onclick = () => { const b = bid(); if (!b) { toast('Chưa nhập Bundle ID', 'warn'); return; } caCloseScript(); caOpenScript(caClearDataLua(b, ids.length), ids); };
  ov.querySelector('.ca-cd-run').onclick = async () => {
    const b = bid(); if (!b) { toast('Chưa nhập Bundle ID', 'warn'); inp.focus(); return; }
    const ok = await confirmDialog({ title: 'Xoá DATA của app?', subject: b + '  ·  ' + ids.length + ' máy', message: 'App sẽ trở về như mới cài (mất đăng nhập, mất dữ liệu trong app). KHÔNG thể hoàn tác.', confirmText: 'Xoá data', confirmIcon: 'bi-trash3', danger: true });
    if (!ok) return;
    caCloseScript(); caRunLua(ids, caClearDataLua(b, ids.length));
  };
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ov.querySelector('.ca-cd-run').click(); } });
}
// Theo dõi: nếu TẬP máy đang hoạt động đổi (máy on/off) -> vẽ lại. Nhẹ, 4s/lần.
function startControlAllWatch() {
  clearInterval(state.caWatchTimer);
  state.caWatchTimer = setInterval(async () => {
    if (currentPage !== 'controlall') { clearInterval(state.caWatchTimer); return; }
    // ĐANG điều khiển (chạm) hoặc mở cửa sổ nổi -> HOÃN re-render, khỏi hủy WS làm đứt điều khiển giữa chừng
    if (window.__gcBusy || (window.__gcFloatSet && window.__gcFloatSet.size)) { state._caPendKey = null; return; }
    // ĐANG mở hộp thoại (Lệnh thiết bị, xác nhận, chạy Lua…) -> cũng HOÃN.
    // Vẽ lại cả lưới sẽ nạp lại toàn bộ ảnh phone cùng lúc -> nháy màn ngay sau lưng hộp thoại.
    if (document.querySelector('.modal.show, .cfm-ov, .ca-modal-ov, .lua-modal')) { state._caPendKey = null; return; }
    try {
      const key = computeActive(await loadDevices(true)).map((d) => d.id).join(',');
      if (key === state.caSetKey) { state._caPendKey = null; return; }                          // không đổi -> yên
      if (state._caPendKey === key) { state._caPendKey = null; renderPage('controlall', true); }  // đổi & GIỮ NGUYÊN 2 nhịp (8s) -> mới vẽ lại (chống bão re-render do máy nhấp nháy)
      else state._caPendKey = key;                                                               // đổi lần đầu -> chờ xác nhận
    } catch (_) {}
  }, 4000);
}
// Gắn nút chỉnh cỡ màn (dùng chung cho Live Screen & Control All) — chỉnh to/nhỏ ĐỒNG BỘ mọi phone.
function wireLiveSize(col) {
  document.querySelectorAll('.live-size button').forEach((b) => {
    b.classList.toggle('active', b.dataset.col === col);
    b.addEventListener('click', () => {
      try { localStorage.setItem('live_col', b.dataset.col); } catch (e) {}
      document.documentElement.style.setProperty('--live-col', b.dataset.col + 'px');
      document.querySelectorAll('.live-size button').forEach((x) => x.classList.toggle('active', x === b));
    });
  });
}

/* ----------------------------- VIEWER ----------------------------- */
async function renderViewer(c) {
  const devs = await loadDevices(true);
  const rows = devs.filter((d) => (state.viewers[d.id] || 0) > 0).map((d) => `
    <tr><td class="fw-semibold">${esc(d.name)}</td><td class="text-center">${state.viewers[d.id]}</td>
    <td class="text-end"><button class="btn btn-sm btn-outline-danger" onclick="kickAll(${d.id})"><i class="bi bi-person-x"></i> Kick tất cả</button></td></tr>`).join('');
  c.innerHTML = `<div class="card-glass p-2 fade-in"><div class="table-responsive dt-scroll"><table class="table align-middle mb-0 tbl-sticky">
    <thead><tr><th>Thiết bị</th><th class="text-center">Đang xem</th><th class="text-end"></th></tr></thead>
    <tbody>${rows || '<tr><td colspan="3" class="text-center text-secondary py-4">Không có ai đang xem</td></tr>'}</tbody></table></div></div>`;
}

/* ----------------------------- LOGS ----------------------------- */
// Icon + nhãn tiếng Việt cho từng sự kiện (log chuyên nghiệp)
const LOG_EVENTS = {
  login_success: ['bi-box-arrow-in-right', 'Đăng nhập thành công'],
  login_fail: ['bi-shield-exclamation', 'Đăng nhập thất bại'],
  admin_password_changed: ['bi-key', 'Đổi mật khẩu admin'],
  viewer_connect: ['bi-eye', 'Khách kết nối'],
  viewer_disconnect: ['bi-eye-slash', 'Khách ngắt kết nối'],
  viewer_error: ['bi-exclamation-triangle', 'Lỗi phiên xem'],
  kick: ['bi-person-x', 'Kick 1 viewer'],
  kick_all: ['bi-people', 'Kick tất cả'],
  reset_session: ['bi-arrow-counterclockwise', 'Reset phiên'],
  change_password: ['bi-key', 'Đổi mật khẩu web'],
  random_password: ['bi-shuffle', 'Random mật khẩu'],
  link_create: ['bi-link-45deg', 'Tạo link'],
  link_expired: ['bi-clock-history', 'Link hết hạn'],
  customer_expired: ['bi-hourglass-bottom', 'Khách hết hạn'],
  session_expired: ['bi-hourglass', 'Phiên hết hạn'],
  device_add: ['bi-plus-circle', 'Thêm thiết bị'],
  device_update: ['bi-pencil', 'Sửa thiết bị'],
  device_delete: ['bi-trash', 'Xóa thiết bị'],
  device_enable: ['bi-power', 'Bật thiết bị'],
  device_disable: ['bi-power', 'Tắt thiết bị'],
  device_online: ['bi-wifi', 'Thiết bị online'],
  device_offline: ['bi-wifi-off', 'Thiết bị offline'],
  customer_add: ['bi-person-plus', 'Thêm khách'],
  customer_update: ['bi-person-gear', 'Sửa khách'],
  customer_delete: ['bi-person-dash', 'Xóa khách'],
  http_error: ['bi-bug', 'Lỗi HTTP'],
};
const logEvt = (e) => LOG_EVENTS[e] || ['bi-dot', e];
const logDevId = (l) => (l.device_id != null ? l.device_id : (l.deviceId != null ? l.deviceId : null));
function logFiltered() {
  const lv = state.logLevel || 'all';
  const all = state.logAll || [];
  return lv === 'all' ? all : all.filter((l) => (l.level || 'info') === lv);
}
function buildLogTable() {
  state.logTable = dataTable($('#logTable'), {
    rows: logFiltered(), exportName: 'logs', emptyText: 'Chưa có log', pageSize: 15,
    defaultSort: 'ts', defaultDir: -1,
    columns: [
      { key: 'ts', label: 'Thời gian', sortable: true, className: 'mono small text-nowrap', value: (l) => l.ts, render: (l) => fmtTime(l.ts) },
      { key: 'level', label: 'Mức', sortable: true, value: (l) => l.level || 'info',
        render: (l) => { const lv = l.level || 'info'; return `<span class="lv-badge lv-${lv}">${lv}</span>`; } },
      { key: 'event', label: 'Sự kiện', sortable: true, value: (l) => logEvt(l.event)[1],
        render: (l) => { const [ic, lb] = logEvt(l.event); return `<i class="bi ${ic} me-1 text-secondary"></i><b>${esc(lb)}</b>`; } },
      { key: 'dev', label: 'Máy', className: 'text-center', value: (l) => logDevId(l) || '',
        render: (l) => logDevId(l) != null ? `<span class="badge badge-off">#${logDevId(l)}</span>` : '' },
      { key: 'message', label: 'Chi tiết', value: (l) => l.message || '', render: (l) => `<span class="text-secondary">${esc(l.message || '')}</span>` },
      { key: 'ip', label: 'IP', className: 'mono small', render: (l) => esc(l.ip || '') },
    ],
  });
}
async function renderLogs(c) {
  const r = await api('/log/list?limit=300');
  state.logAll = r.logs;
  state.logLevel = state.logLevel || 'all';
  const counts = { all: state.logAll.length, info: 0, warn: 0, error: 0 };
  state.logAll.forEach((l) => { counts[l.level || 'info'] = (counts[l.level || 'info'] || 0) + 1; });
  const lv = (id, label, cls) => `<button class="btn ${state.logLevel === id ? cls : 'btn-outline-secondary'}" data-lv="${id}">${label} <span class="badge badge-off ms-1">${counts[id] || 0}</span></button>`;
  c.innerHTML = `
    <div class="d-flex flex-wrap gap-2 mb-3 align-items-center">
      <div class="btn-group btn-group-sm" id="logLevels">
        ${lv('all', 'Tất cả', 'btn-secondary')}
        ${lv('info', 'Info', 'btn-info')}
        ${lv('warn', 'Warning', 'btn-warning')}
        ${lv('error', 'Error', 'btn-danger')}
      </div>
      <button class="btn btn-sm btn-outline-secondary ms-auto" onclick="renderPage('logs')" title="Tải lại"><i class="bi bi-arrow-clockwise"></i></button>
    </div>
    <div id="logTable"></div>`;
  buildLogTable();
  $('#logLevels').addEventListener('click', (e) => {
    const b = e.target.closest('[data-lv]'); if (!b) return;
    state.logLevel = b.dataset.lv;
    renderPage('logs');
  });
}

/* ----------------------------- API DOCUMENTATION ----------------------------- */
function renderApi(c) {
  // Giao diện Swagger-like được dựng bởi /static/js/apidocs.js (tự sinh từ registry).
  if (window.renderApiDocs) return window.renderApiDocs(c);
  c.innerHTML = '<div class="alert alert-warning">Không tải được module tài liệu API (apidocs.js).</div>';
}

/* ----------------------------- SETTING REG (Reg Account + Server Mail / verify) ----------------------------- */
async function renderRegSetting(c) {
  let data;
  try { data = await api('/reg/settings'); } catch (e) { c.innerHTML = `<div class="alert alert-danger">${esc(e.message)}</div>`; return; }
  const st = ((data && data.methods) || []).map((m) => ({ key: m.key, label: m.label, enabled: !!m.enabled }));
  let regAccount = !!(data && data.regAccount);
  // Công tắc thứ hai, độc lập: cho phép phone KHÔI PHỤC tài khoản.
  let restoreAccount = !!(data && data.restoreAccount);
  c.innerHTML = `
    <div class="reg-wrap reg-v2">
      <section class="reg-card">
        <div class="reg-card-h"><div class="reg-card-t"><i class="bi bi-toggles"></i> Công tắc chung</div></div>
        <div class="reg-master ${regAccount ? 'on' : 'off'}">
          <div class="reg-master-l">
            <span class="reg-ico"><i class="bi bi-person-plus"></i></span>
            <div class="reg-master-txt"><div class="reg-master-title">Reg Account</div><div class="reg-master-sub">Cho phép phone đăng ký tài khoản</div></div>
          </div>
          <div class="reg-master-r">
            <span class="reg-master-state">${regAccount ? 'ĐANG BẬT' : 'ĐANG TẮT'}</span>
            <button class="reg-switch ${regAccount ? 'on' : ''}" data-master aria-label="Bật/tắt Reg Account"><span class="reg-switch-knob"></span></button>
          </div>
        </div>
        <div class="reg-master ${restoreAccount ? 'on' : 'off'}" data-card="restore">
          <div class="reg-master-l">
            <span class="reg-ico"><i class="bi bi-arrow-counterclockwise"></i></span>
            <div class="reg-master-txt"><div class="reg-master-title">Restore Account</div><div class="reg-master-sub">Cho phép phone khôi phục tài khoản</div></div>
          </div>
          <div class="reg-master-r">
            <span class="reg-master-state">${restoreAccount ? 'ĐANG BẬT' : 'ĐANG TẮT'}</span>
            <button class="reg-switch ${restoreAccount ? 'on' : ''}" data-restore aria-label="Bật/tắt Restore Account"><span class="reg-switch-knob"></span></button>
          </div>
        </div>
      </section>

      <section class="reg-card">
        <div class="reg-card-h"><div class="reg-card-t"><i class="bi bi-shield-check"></i> Phương thức verify</div><span class="reg-card-note">Bấm để bật/tắt · TẮT = không trả về phone</span></div>
        <div class="reg-grid">
          ${st.map((m) => `<button class="reg-tog ${m.enabled ? 'on' : 'off'}" data-key="${esc(m.key)}">
            <span class="reg-dot"></span><span class="reg-name">${esc(m.label)}</span><span class="reg-state">${m.enabled ? 'BẬT' : 'TẮT'}</span>
          </button>`).join('')}
        </div>
      </section>

      <section class="reg-card">
        <div class="reg-card-h"><div class="reg-card-t"><i class="bi bi-globe2"></i> Site lấy mail / số</div><span class="reg-card-note">Mỗi phương thức một danh sách riêng</span></div>
        <div class="reg-site-tabs" id="regSiteTabs" role="tablist"></div>
        <div class="reg-dom-add">
          <div class="input-group reg-dom-in">
            <input id="regDomIn" class="form-control" autocomplete="off" aria-label="Tên miền site">
            <button class="btn btn-primary" id="regDomAdd"><i class="bi bi-plus-lg"></i> Thêm</button>
          </div>
          <div class="reg-dom-bulk">
            <button class="btn btn-outline-success" id="regDomOn" title="Bật tất cả site của phương thức này"><i class="bi bi-check2-all"></i> Bật hết</button>
            <button class="btn btn-outline-danger" id="regDomOff" title="Tắt tất cả site của phương thức này"><i class="bi bi-slash-circle"></i> Tắt hết</button>
          </div>
        </div>
        <div class="reg-hint">Nhập tên miền (VD gmail94.com), nhiều cái cách nhau dấu phẩy, Enter để thêm. Bấm vào site để bật/tắt.</div>
        <div class="reg-grid reg-dom-grid" id="regDomGrid"></div>
      </section>
    </div>`;
  const px = $('#pageExtra'); if (px) px.innerHTML = '<span class="badge badge-on"><i class="bi bi-shield-check"></i> Setting REG</span>';
  const save = async () => { try { await api('/reg/settings', { method: 'POST', body: { regAccount, restoreAccount, methods: st } }); toast('Đã lưu', 'ok'); return true; } catch (e) { toast('Lưu lỗi: ' + e.message, 'err'); return false; } };
  // Công tắc tổng Reg Account
  // Chọn ĐÍCH DANH, không lấy "cái đầu tiên" — nay có hai thẻ nên lấy nhầm là hỏng.
  const msw = c.querySelector('[data-master]'), wrap = msw && msw.closest('.reg-master');
  const paintMaster = () => { if (msw) msw.classList.toggle('on', regAccount); if (wrap) { wrap.classList.toggle('on', regAccount); wrap.classList.toggle('off', !regAccount); const s = wrap.querySelector('.reg-master-state'); if (s) s.textContent = regAccount ? 'ĐANG BẬT' : 'ĐANG TẮT'; } };
  if (msw) msw.addEventListener('click', async () => {
    const prev = regAccount; regAccount = !regAccount; paintMaster();
    if (!(await save())) { regAccount = prev; paintMaster(); }
  });

  // Công tắc Restore Account — cùng cách làm: đổi ngay cho mượt tay, lưu hỏng thì trả lại.
  const rsw = c.querySelector('[data-restore]'), rwrap = c.querySelector('[data-card="restore"]');
  const paintRestore = () => {
    if (rsw) rsw.classList.toggle('on', restoreAccount);
    if (rwrap) {
      rwrap.classList.toggle('on', restoreAccount); rwrap.classList.toggle('off', !restoreAccount);
      const s = rwrap.querySelector('.reg-master-state');
      if (s) s.textContent = restoreAccount ? 'ĐANG BẬT' : 'ĐANG TẮT';
    }
  };
  if (rsw) rsw.addEventListener('click', async () => {
    const prev = restoreAccount; restoreAccount = !restoreAccount; paintRestore();
    if (!(await save())) { restoreAccount = prev; paintRestore(); }
  });
  // Toggle phương thức verify
  c.querySelectorAll('.reg-tog').forEach((btn) => btn.addEventListener('click', async () => {
    const m = st.find((x) => x.key === btn.dataset.key); if (!m) return;
    const prev = m.enabled; m.enabled = !m.enabled;
    btn.classList.toggle('on', m.enabled); btn.classList.toggle('off', !m.enabled); btn.querySelector('.reg-state').textContent = m.enabled ? 'BẬT' : 'TẮT';
    if (!(await save())) { m.enabled = prev; btn.classList.toggle('on', m.enabled); btn.classList.toggle('off', !m.enabled); btn.querySelector('.reg-state').textContent = m.enabled ? 'BẬT' : 'TẮT'; }
  }));

  // Site lấy mail / số THEO TỪNG PHƯƠNG THỨC: chọn tab phương thức -> thêm / bật-tắt / xoá site.
  // Chỉ gửi { sites: { <key>: [...] } } của phương thức đang chọn -> mọi thứ khác giữ nguyên.
  const allSites = {};
  st.forEach((m) => { allSites[m.key] = (((data && data.sites) || {})[m.key] || []).map((d) => ({ domain: d.domain, enabled: !!d.enabled })); });
  let cur = (() => { try { const k = localStorage.getItem('reg_site_method'); if (k && allSites[k]) return k; } catch (_) {} return st[0] && st[0].key; })();
  let doms = allSites[cur] || [];
  const grid = c.querySelector('#regDomGrid'); const tabs = c.querySelector('#regSiteTabs');
  const labelOf = (k) => { const m = st.find((x) => x.key === k); return m ? m.label : k; };
  const paintTabs = () => {
    allSites[cur] = doms;
    tabs.innerHTML = st.map((m) => { const l = allSites[m.key] || []; const on = l.filter((d) => d.enabled).length;
      return `<button class="reg-site-tab ${m.key === cur ? 'active' : ''} ${m.enabled ? 'm-on' : 'm-off'}" role="tab" aria-selected="${m.key === cur}" data-mkey="${esc(m.key)}" title="${esc(m.label)} — phương thức đang ${m.enabled ? 'BẬT' : 'TẮT'}">
        <span class="reg-site-dot"></span>${esc(m.label)}<span class="reg-site-cnt">${on}/${l.length}</span></button>`; }).join('');
    const tot = st.reduce((a, m) => a + (allSites[m.key] || []).filter((d) => d.enabled).length, 0);
    const px2 = $('#pageExtra'); if (px2) px2.innerHTML = `<span class="badge badge-on"><i class="bi bi-shield-check"></i> Setting REG</span> <span class="badge badge-on"><i class="bi bi-globe2"></i> ${tot} site đang bật</span>`;
  };
  const paintDoms = () => {
    const lab = esc(labelOf(cur)); const mOn = (st.find((x) => x.key === cur) || {}).enabled;
    grid.innerHTML = (mOn ? '' : `<div class="reg-site-warn"><i class="bi bi-exclamation-triangle"></i> Phương thức <b>${lab}</b> đang TẮT ở Server Mail — phone sẽ không dùng các site này cho tới khi bật lại.</div>`)
      + (doms.map((d, i) => `<div class="reg-tog reg-dom ${d.enabled ? 'on' : 'off'}" role="button" tabindex="0" data-dom="${i}" title="Bấm để ${d.enabled ? 'TẮT' : 'BẬT'}">
        <span class="reg-dot"></span><span class="reg-name" title="${esc(d.domain)}">${esc(d.domain)}</span><span class="reg-state">${d.enabled ? 'BẬT' : 'TẮT'}</span>
        <span class="reg-dom-del" data-del="${i}" role="button" title="Xoá site này"><i class="bi bi-x-lg"></i></span>
      </div>`).join('') || `<div class="reg-empty"><i class="bi bi-inbox"></i> ${lab} chưa có site nào — nhập tên miền ở trên rồi bấm Thêm.</div>`);
    paintTabs();
  };
  const saveDoms = async (prev) => {
    const key = cur; paintDoms();
    try {
      const r = await api('/reg/settings', { method: 'POST', body: { sites: { [key]: allSites[key] } } });
      allSites[key] = ((r.sites || {})[key] || allSites[key]).map((d) => ({ domain: d.domain, enabled: !!d.enabled }));
      if (key === cur) doms = allSites[key];
      paintDoms(); toast('Đã lưu', 'ok');
    } catch (e) { allSites[key] = prev; if (key === cur) doms = prev; paintDoms(); toast('Lưu lỗi: ' + e.message, 'err'); }
  };
  tabs.addEventListener('click', (e) => {
    const b = e.target.closest('[data-mkey]'); if (!b || b.dataset.mkey === cur) return;
    allSites[cur] = doms; cur = b.dataset.mkey; doms = allSites[cur] || (allSites[cur] = []);
    try { localStorage.setItem('reg_site_method', cur); } catch (_) {}
    paintDoms();
  });
  // Bật/tắt phương thức ở Server Mail -> cập nhật chấm trạng thái trên tab + cảnh báo.
  c.querySelectorAll('.reg-grid:not(.reg-dom-grid) .reg-tog').forEach((b) => b.addEventListener('click', () => setTimeout(paintDoms, 0)));
  const snap = () => doms.map((d) => ({ ...d }));
  const cleanDom = (v) => {
    const d = String(v || '').trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/^.*@/, '').replace(/[/?#].*$/, '').replace(/:\d+$/, '').replace(/\.+$/, '');
    return /^(?=.{3,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(d) ? d : '';
  };
  const addDoms = () => {
    const inp = c.querySelector('#regDomIn'); const parts = inp.value.split(/[\s,;]+/).filter(Boolean);
    if (!parts.length) return;
    const bad = []; const prev = snap(); let added = 0;
    parts.forEach((p) => { const d = cleanDom(p); if (!d) { bad.push(p); return; } if (!doms.some((x) => x.domain === d)) { doms.push({ domain: d, enabled: true }); added++; } });
    if (bad.length) toast('Tên miền không hợp lệ: ' + bad.join(', '), 'err');
    if (added) { inp.value = ''; saveDoms(prev); } else if (!bad.length) toast('Site đã có trong danh sách', 'err');
  };
  c.querySelector('#regDomAdd').addEventListener('click', addDoms);
  c.querySelector('#regDomIn').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addDoms(); } });
  const setAll = (on) => { if (!doms.length || doms.every((d) => d.enabled === on)) return; const prev = snap(); doms.forEach((d) => { d.enabled = on; }); saveDoms(prev); };
  c.querySelector('#regDomOn').addEventListener('click', () => setAll(true));
  c.querySelector('#regDomOff').addEventListener('click', () => setAll(false));
  const onTile = (e) => {
    const del = e.target.closest('[data-del]');
    if (del) {
      e.stopPropagation(); const d = doms[Number(del.dataset.del)]; if (!d) return;
      confirmDialog({ title: 'Xoá site?', subject: d.domain, message: `Gỡ khỏi danh sách ${labelOf(cur)}.`, confirmText: 'Xoá', confirmIcon: 'bi-trash3' }).then((ok) => {
        if (!ok) return; const i = doms.indexOf(d); if (i < 0) return; // tìm lại theo đối tượng: danh sách có thể đã đổi trong lúc hộp đang mở
        const prev = snap(); doms.splice(i, 1); saveDoms(prev);
      });
      return;
    }
    const t = e.target.closest('[data-dom]'); if (!t) return;
    const prev = snap(); const d = doms[Number(t.dataset.dom)]; d.enabled = !d.enabled; saveDoms(prev);
  };
  grid.addEventListener('click', onTile);
  grid.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[data-dom]')) { e.preventDefault(); onTile(e); } });
  paintDoms();
}

/* ----------------------------- SETTINGS ----------------------------- */
async function renderSettings(c) {
  // Trạng thái Cloudflare Tunnel (realtime)
  let tun = null;
  try { tun = (await api('/system/tunnel')).tunnel; } catch (_) {}
  const tunHtml = tun ? `
    <div class="card-glass p-3 fade-in mb-3" style="max-width:640px">
      <div class="d-flex align-items-center justify-content-between mb-2">
        <h6 class="text-info m-0"><i class="bi bi-cloud"></i> Cloudflare Tunnel</h6>
        <span class="badge ${tun.connected ? 'badge-on' : 'badge-off'}">${tun.connected ? 'Connected' : 'Disconnected'}</span>
      </div>
      <div class="small text-secondary mb-1">Chế độ: <b>${tun.mode === 'cloudflare' ? 'Cloudflare Tunnel' : 'Local Mode'}</b>${tun.https ? ' · HTTPS' : ''}</div>
      <label class="form-label small mb-1">Public URL</label>
      <div class="input-group input-group-sm">
        <input class="form-control mono" id="tun_url" value="${esc(tun.public_url || '')}" readonly onclick="this.select()">
        <button class="btn btn-outline-info" onclick="copyText($('#tun_url').value).then(o=>toast(o!==false?'Đã copy URL':'Chọn & Ctrl+C',o!==false?'ok':'warn'))"><i class="bi bi-clipboard"></i></button>
        <a class="btn btn-outline-success" href="${esc(tun.public_url || '#')}" target="_blank" rel="noopener"><i class="bi bi-box-arrow-up-right"></i></a>
      </div>
      ${tun.client_ip ? `<div class="small text-secondary mt-2">IP của bạn: <span class="mono">${esc(tun.client_ip)}</span></div>` : ''}
    </div>` : '';
  c.innerHTML = tunHtml + `<div class="card-glass p-3 fade-in" style="max-width:640px">
    <h6 class="text-info mb-3">Cài đặt hệ thống</h6>
    <p class="text-secondary">Cấu hình đọc từ file <code>.env</code> (Domain, HTTPS, JWT, AES, Database, Timeout...).
    Đổi giá trị trong <code>.env</code> rồi khởi động lại server để áp dụng.</p>
    <ul class="text-secondary small">
      <li>Chu kỳ kiểm tra online/offline: cấu hình <code>MONITOR_INTERVAL</code></li>
      <li>Thời gian phiên khách: <code>SESSION_TIMEOUT</code></li>
      <li>Khóa AES: sinh bằng <code>node scripts/gen-aes-key.js</code></li>
    </ul>
    <hr class="border-secondary">
    <h6 class="text-info mb-2"><i class="bi bi-key"></i> API Key cho Developer</h6>
    <p class="text-secondary small mb-1">Developer gọi API công khai bằng header <code>X-API-Key: &lt;API_KEY&gt;</code> (không cần đăng nhập trình duyệt).</p>
    <p class="text-secondary small">Cấu hình danh sách key trong file <code>.env</code> → <code>API_KEYS=key1,key2</code> rồi khởi động lại server. Xem chi tiết ở mục <b>API</b>.</p></div>`;
}

/* ----------------------------- ACCOUNT ----------------------------- */
function renderAccount(c) {
  c.innerHTML = `<div class="card-glass p-3 fade-in" style="max-width:480px">
    <h6 class="text-info mb-3">Đổi mật khẩu quản trị</h6>
    <div class="mb-2"><label class="form-label">Mật khẩu hiện tại</label><input id="a_old" type="password" class="form-control"></div>
    <div class="mb-3"><label class="form-label">Mật khẩu mới</label><input id="a_new" type="password" class="form-control"></div>
    <button class="btn btn-info" onclick="changeAccount()">Cập nhật</button></div>`;
}
window.changeAccount = async function () {
  try {
    await api('/auth/change-account', { method: 'POST', body: { oldPassword: $('#a_old').value, newPassword: $('#a_new').value } });
    toast('Đã đổi mật khẩu', 'ok'); $('#a_old').value = ''; $('#a_new').value = '';
  } catch (ex) { toast(ex.message, 'err'); }
};

/* ----------------------------- Modal helper ----------------------------- */
let modalInst = null;
function modal(title, bodyHtml, onSave, onShown) {
  const wrap = document.createElement('div');
  wrap.className = 'modal fade';
  wrap.innerHTML = `<div class="modal-dialog modal-dialog-centered modal-dialog-scrollable modal-lg"><div class="modal-content">
    <div class="modal-header" title="Kéo thanh này để di chuyển hộp · Đúp để đưa về giữa"><h5 class="modal-title">${esc(title)}</h5>
    <button class="btn-close" data-bs-dismiss="modal"></button></div>
    <div class="modal-body">${bodyHtml}</div>
    <div class="modal-footer"><button class="btn btn-secondary" data-bs-dismiss="modal">Đóng</button>
    <button class="btn btn-info" id="modalSave">Lưu</button></div></div></div>`;
  document.body.appendChild(wrap);
  // focus:false -> TẮT bẫy focus của Bootstrap.
  // Bẫy này ép focus phải nằm trong .modal: mở hộp phụ đè lên (Mở app / nhập Bundle ID,
  // Chạy Lua, hộp xác nhận…) thì vừa bấm vào ô nhập là focus bị giật ngay về nút Đóng của
  // bảng lệnh -> GÕ KHÔNG ĐƯỢC CHỮ NÀO. Các hộp phụ tự quản focus của chúng rồi.
  modalInst = new bootstrap.Modal(wrap, { focus: false });
  wrap.querySelector('#modalSave').addEventListener('click', async () => {
    try { const keep = await onSave(); if (keep !== false) modalInst.hide(); }
    catch (ex) { toast(ex.message, 'err'); }
  });
  wrap.addEventListener('hidden.bs.modal', () => wrap.remove());
  modalDrag(wrap);
  modalInst.show();
  if (onShown) onShown();
}

/* KÉO THANH TIÊU ĐỀ ĐỂ DI CHUYỂN hộp thoại — giống cửa sổ điều khiển nổi (.gc-float),
   để vừa mở "Lệnh thiết bị" vừa nhìn được màn phone phía sau.
   Dùng transform nên KHÔNG phá bố cục căn giữa của Bootstrap; đóng rồi mở lại là về giữa.
   Đúp vào tiêu đề = đưa hộp về giữa ngay. */
function modalDrag(wrap) {
  const dlg = wrap.querySelector('.modal-dialog'), hdr = wrap.querySelector('.modal-header');
  if (!dlg || !hdr) return;
  let dx = 0, dy = 0, sx = 0, sy = 0, on = false;
  const apply = () => { dlg.style.transform = dx || dy ? 'translate(' + dx + 'px,' + dy + 'px)' : ''; };
  hdr.addEventListener('pointerdown', (e) => {
    if (e.button != null && e.button !== 0) return;
    if (e.target.closest('button,a,input,select,textarea')) return;   // nút Đóng vẫn bấm được
    on = true; sx = e.clientX - dx; sy = e.clientY - dy;
    hdr.classList.add('dragging');
    dlg.classList.add('ca-dragging');   // tắt transition .3s của Bootstrap -> kéo bám tay, không trôi
    wrap.style.overflow = 'hidden';     // chặn thanh cuộn lớp ngoài mọc ra làm hộp lệch khỏi tay
    try { hdr.setPointerCapture(e.pointerId); } catch (_) {}
  });
  hdr.addEventListener('pointermove', (e) => {
    if (!on) return;
    e.preventDefault();
    const r = dlg.getBoundingClientRect();
    const ox = r.left - dx, oy = r.top - dy;                          // toạ độ gốc (chưa dịch)
    // Luôn chừa ít nhất 80px bề ngang + thanh tiêu đề trong màn -> không kéo mất hộp
    dx = Math.max(80 - r.width - ox, Math.min(window.innerWidth - 80 - ox, e.clientX - sx));
    dy = Math.max(-oy, Math.min(window.innerHeight - 40 - oy, e.clientY - sy));
    apply();
  });
  const stop = () => { on = false; hdr.classList.remove('dragging'); dlg.classList.remove('ca-dragging'); };
  hdr.addEventListener('pointerup', stop);
  hdr.addEventListener('pointercancel', stop);
  hdr.addEventListener('dblclick', () => { dx = dy = 0; apply(); });
}

/* ----------------------------- Theme sáng / tối ----------------------------- */
function applyTheme(theme) {
  document.documentElement.setAttribute('data-bs-theme', theme);
  const b = $('#themeToggle');
  if (b) b.textContent = theme === 'light' ? '☀️' : '🌙';
  try { localStorage.setItem('admin_theme', theme); } catch (_) {}
}
(function initTheme() {
  let saved = 'light'; // Stripe: mặc định sáng
  try { saved = localStorage.getItem('admin_theme') || 'light'; } catch (_) {}
  applyTheme(saved);
  const b = $('#themeToggle');
  if (b) b.addEventListener('click', () =>
    applyTheme(document.documentElement.getAttribute('data-bs-theme') === 'light' ? 'dark' : 'light'));
})();

/* ----------------------------- Command Palette (Ctrl+K) ----------------------------- */
function buildCmdItems() {
  const items = [];
  Object.keys(titles).forEach((p) => {
    if (pageAllowed(p)) items.push({ group: 'Trang', icon: 'bi-window-stack', label: titles[p], sub: '#' + p, action: () => route(p) });
  });
  (state.devices || []).forEach((d) => items.push({
    group: 'Thiết bị', icon: 'bi-phone', label: d.name, sub: d.slug,
    action: () => { route('devices'); },
  }));
  items.push({ group: 'Hành động', icon: 'bi-circle-half', label: 'Đổi giao diện Sáng / Tối', action: () => $('#themeToggle').click() });
  return items;
}
function openCommandPalette() {
  if (document.querySelector('.cmdk-overlay')) return;
  const items = buildCmdItems();
  const ov = document.createElement('div');
  ov.className = 'cmdk-overlay';
  ov.innerHTML = `<div class="cmdk"><div class="cmdk-input"><i class="bi bi-search"></i>
    <input id="cmdkQ" placeholder="Tìm trang, thiết bị, hành động…" autocomplete="off"></div>
    <div class="cmdk-list" id="cmdkList"></div></div>`;
  document.body.appendChild(ov);
  let active = 0, filtered = items;
  const draw = () => {
    const q = $('#cmdkQ').value.toLowerCase();
    filtered = items.filter((it) => (it.label + ' ' + (it.sub || '') + ' ' + it.group).toLowerCase().includes(q));
    const list = $('#cmdkList');
    if (!filtered.length) { list.innerHTML = '<div class="cmdk-empty"><i class="bi bi-search"></i><div>Không có kết quả</div></div>'; return; }
    let html = '', lastG = '';
    filtered.forEach((it, i) => {
      if (it.group !== lastG) { html += `<div class="cmdk-group">${esc(it.group)}</div>`; lastG = it.group; }
      html += `<div class="cmdk-item ${i === active ? 'active' : ''}" data-i="${i}"><span class="ci-ico"><i class="bi ${it.icon}"></i></span>
        <span><div>${esc(it.label)}</div>${it.sub ? `<div class="ci-sub">${esc(it.sub)}</div>` : ''}</span></div>`;
    });
    list.innerHTML = html;
    list.querySelectorAll('.cmdk-item').forEach((el) => el.addEventListener('click', () => run(filtered[+el.dataset.i])));
  };
  const run = (it) => { close(); if (it && it.action) it.action(); };
  const close = () => { ov.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => {
    if (e.key === 'Escape') return close();
    if (e.key === 'ArrowDown') { e.preventDefault(); active = Math.min(active + 1, filtered.length - 1); draw(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(active - 1, 0); draw(); }
    if (e.key === 'Enter') { e.preventDefault(); run(filtered[active]); }
  };
  ov.addEventListener('click', (e) => { if (e.target === ov) close(); });
  $('#cmdkQ').addEventListener('input', () => { active = 0; draw(); });
  document.addEventListener('keydown', onKey);
  draw(); $('#cmdkQ').focus();
}
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openCommandPalette(); }
});
(function wireSearch() { const b = $('#globalSearch'); if (b) b.addEventListener('click', openCommandPalette); })();

/* ===================== HỘP XÁC NHẬN CHUYÊN NGHIỆP ===================== */
/* confirmDialog(opts) -> Promise<boolean>. Thay confirm() mặc định (đẹp + Esc/Enter). */
/* Khung chung 2 hộp thoại: lớp phủ + Esc/Enter + bấm ra nền + tự gỡ listener.
   opts: { esc: giá trị khi huỷ, enter: (done,ov)=>…, wire: (ov,done)=>…, focus: selector } */
function cfmShell(inner, opts) {
  return new Promise((resolve) => {
    const ov = document.createElement('div');
    ov.className = 'cfm-ov';
    ov.innerHTML = '<div class="cfm-box" role="dialog" aria-modal="true">' + inner + '</div>';
    document.body.appendChild(ov);
    const done = (v) => { document.removeEventListener('keydown', onKey); ov.remove(); resolve(v); };
    // Nghe ở document chứ không dựa vào nút đang focus: hộp này hay mở ĐÈ LÊN modal Bootstrap,
    // mà modal Bootstrap giành lại focus -> Enter/Esc gắn vào nút sẽ không nhận được.
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); done(opts.esc); }
      else if (e.key === 'Enter' && opts.enter) { e.preventDefault(); opts.enter(done, ov); }
    };
    ov.querySelector('.cfm-no').addEventListener('click', () => done(opts.esc));
    ov.addEventListener('click', (e) => { if (e.target === ov) done(opts.esc); });
    document.addEventListener('keydown', onKey);
    opts.wire(ov, done);
    setTimeout(() => { const el = ov.querySelector(opts.focus); if (el) { el.focus(); if (el.select) el.select(); } }, 30);
  });
}

/* confirmDialog(opts) -> Promise<boolean>. Thay confirm() mặc định (đẹp + Esc/Enter). */
function confirmDialog(opts = {}) {
  const danger = opts.danger !== false;
  const inner = `
    <div class="cfm-ic ${danger ? 'danger' : 'info'}"><i class="bi ${opts.icon || (danger ? 'bi-exclamation-triangle' : 'bi-question-circle')}"></i></div>
    <div class="cfm-title">${esc(opts.title || 'Xác nhận')}</div>
    ${opts.subject ? `<div class="cfm-subject">${esc(opts.subject)}</div>` : ''}
    ${opts.message ? `<div class="cfm-msg">${esc(opts.message)}</div>` : ''}
    <div class="cfm-acts">
      <button class="btn btn-sm btn-outline-secondary cfm-no">${esc(opts.cancelText || 'Huỷ')}</button>
      <button class="btn btn-sm ${danger ? 'btn-danger' : 'btn-primary'} cfm-yes">${opts.confirmIcon ? `<i class="bi ${opts.confirmIcon}"></i> ` : ''}${esc(opts.confirmText || 'Đồng ý')}</button>
    </div>`;
  return cfmShell(inner, {
    esc: false, focus: '.cfm-yes', enter: (done) => done(true),
    wire: (ov, done) => ov.querySelector('.cfm-yes').addEventListener('click', () => done(true)),
  });
}

/* promptDialog(opts) -> Promise<string|null>. Thay prompt() mặc định (đẹp, đồng bộ UI, Esc/Enter). */
function promptDialog(opts = {}) {
  const inner = `
    <div class="cfm-ic info"><i class="bi ${opts.icon || 'bi-pencil-square'}"></i></div>
    <div class="cfm-title">${esc(opts.title || 'Nhập thông tin')}</div>
    ${opts.message ? `<div class="cfm-msg">${esc(opts.message)}</div>` : ''}
    <input type="text" class="form-control form-control-sm cfm-input mono" value="${esc(opts.value || '')}" placeholder="${esc(opts.placeholder || '')}">
    <div class="cfm-acts">
      <button class="btn btn-sm btn-outline-secondary cfm-no">${esc(opts.cancelText || 'Huỷ')}</button>
      <button class="btn btn-sm btn-primary cfm-yes">${opts.confirmIcon ? `<i class="bi ${opts.confirmIcon}"></i> ` : ''}${esc(opts.confirmText || 'Lưu')}</button>
    </div>`;
  const submit = (done, ov) => { const v = ov.querySelector('.cfm-input').value.trim(); done(v || null); };
  return cfmShell(inner, {
    esc: null, focus: '.cfm-input', enter: submit,
    wire: (ov, done) => {
      ov.querySelector('.cfm-yes').addEventListener('click', () => submit(done, ov));
    },
  });
}

/* ============================== LUA FILES ============================== */
/* Tô màu cú pháp Lua (kiểu XXTouch/Monokai). Cùng khuôn với highlightJson() ở apidocs.js:
   quét 1 LƯỢT bằng 1 regex tổng, các nhánh xếp theo ĐÚNG thứ tự ưu tiên -> từ khoá nằm
   trong chuỗi/chú thích KHÔNG bị tô nhầm. Escape từng token (không escape trước cả file,
   vì Lua có " ' < > ~= sẽ thành entity làm regex khớp sai). */
const LUA_KW = new Set(['and','break','do','else','elseif','end','false','for','function','goto','if','in','local','nil','not','or','repeat','return','then','true','until','while']);
const LUA_GLB = new Set([
  // thư viện chuẩn Lua
  'string','table','math','os','io','coroutine','debug','pcall','xpcall','require','dofile','loadstring','tostring','tonumber','type','pairs','ipairs','next','select','print','error','assert','setmetatable','getmetatable','rawget','rawset','unpack','_G',
  // global của XXTouch / View Control
  'sys','file','script','app','device','screen','touch','key','image','pasteboard','dialog','http','json','thread','proc','utils','timer','ocr','net','sqlite3',
]);
/* LINK của file Lua = đường dẫn thật: /admin/luafiles/Scripts/main.lua
   Mã hoá TỪNG đoạn nên dấu "/" vẫn là dấu phân cách (không thành %2F), tên có dấu/khoảng trắng vẫn an toàn.
   Dùng replaceState -> đổi file không làm rác lịch sử Back/Forward. */
const luaPathToUrl = (p) => '/admin/luafiles' + (p ? '/' + String(p).split('/').map(encodeURIComponent).join('/') : '');
function setLuaUrl(path) {
  try {
    const u = luaPathToUrl(path);
    if (location.pathname + location.search !== u) history.replaceState({ page: 'luafiles', f: path || '' }, '', u);
  } catch (_) {}
}
/** Đọc đường dẫn file từ URL hiện tại. Vẫn nhận link cũ dạng ?f=... để không hỏng link đã lưu. */
function luaPathFromUrl() {
  try {
    const m = location.pathname.match(/^\/admin\/luafiles\/(.+)$/);
    if (m) return m[1].split('/').map(decodeURIComponent).join('/');
    return new URLSearchParams(location.search).get('f') || '';
  } catch (_) { return ''; }
}

/* KHÔNG chặn F5 bằng hộp thoại của trình duyệt: bản nháp đã tự lưu + F5 mở lại đúng file,
   nên hỏi lại chỉ gây vướng. Giữ biến này cho các chỗ khác kiểm tra "có thay đổi chưa lưu". */
let luaIsDirty = null, luaFlushDraft = null;
/* Trang sắp đóng/ẩn -> ghi nháp NGAY (bình thường ghi trễ 0,4s để đỡ nặng khi gõ nhanh).
   Thiếu bước này, bấm F5 ngay sau khi gõ sẽ mất vài chữ cuối. */
const luaFlush = () => { try { if (luaFlushDraft) luaFlushDraft(); } catch (_) {} };
window.addEventListener('pagehide', luaFlush);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') luaFlush(); });

/* Ctrl+S / Cmd+S = lưu nhanh file Lua đang mở.
   PHẢI gắn trên WINDOW ở capture phase: index.html có handler chống DevTools gắn trên DOCUMENT
   (cũng capture) chặn sẵn Ctrl+S bằng stopPropagation. Window là cấp trên document nên chạy TRƯỚC,
   nhờ vậy phím tới được đây. Không mở editor Lua thì để nguyên hành vi cũ (vẫn bị chặn như trước). */
let luaQuickSave = null, luaKeyHook = null;
window.addEventListener('keydown', (e) => {
  if (luaQuickSave && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey
      && String(e.key || '').toLowerCase() === 's') {
    e.preventDefault(); e.stopPropagation();
    try { luaQuickSave(); } catch (_) {}
    return;
  }
  if (luaKeyHook) { try { luaKeyHook(e); } catch (_) {} }   // Ctrl+H tìm kiếm, F3 nhảy kết quả
}, true);

/**
 * Đọc file tải lên cho ĐÚNG tiếng Việt. Không dùng file.text() vì hàm đó luôn coi mọi file
 * là UTF-8 -> file lưu bằng bảng mã khác sẽ ra chữ rác mà không hề báo lỗi.
 * Thứ tự: nhận diện BOM -> thử UTF-8 nghiêm ngặt -> hạ xuống bảng mã cũ hay gặp.
 * Cuối cùng chuẩn hoá NFC để "ế" là 1 ký tự (không phải "e" + dấu rời).
 */
function decodeUpload(arrayBuf) {
  const b = new Uint8Array(arrayBuf);
  const dec = (enc, bytes, fatal) => new TextDecoder(enc, { fatal: !!fatal }).decode(bytes);
  const done = (text, enc) => ({ text: (() => { try { return text.normalize('NFC'); } catch (_) { return text; } })(), enc });

  if (b.length >= 3 && b[0] === 0xEF && b[1] === 0xBB && b[2] === 0xBF) return done(dec('utf-8', b.subarray(3)), 'utf-8');   // BOM UTF-8 -> cắt bỏ
  if (b.length >= 2 && b[0] === 0xFF && b[1] === 0xFE) return done(dec('utf-16le', b.subarray(2)), 'utf-16le');
  if (b.length >= 2 && b[0] === 0xFE && b[1] === 0xFF) return done(dec('utf-16be', b.subarray(2)), 'utf-16be');
  try { return done(dec('utf-8', b, true), 'utf-8'); } catch (_) {}          // fatal:true -> sai UTF-8 là ném lỗi ngay
  for (const enc of ['windows-1258', 'windows-1252']) {                       // 1258 = bảng mã tiếng Việt cũ
    try { return done(dec(enc, b, true), enc); } catch (_) {}
  }
  return done(dec('utf-8', b), 'utf-8 (có ký tự hỏng)');                      // đành chấp nhận, ký tự lỗi thành �
}

/** marks: mảng {s,e,cur} (đã sắp xếp, không chồng nhau) = các đoạn kết quả tìm kiếm cần đánh dấu. */
function highlightLua(src, marks) {
  // Khối/chuỗi CHƯA ĐÓNG (đang gõ dở) vẫn tô đúng nhờ nhánh "(?:...|$)" và dấu "?" ở cuối chuỗi nháy.
  const RE = new RegExp([
    '(--\\[(=*)\\[[\\s\\S]*?(?:\\]\\2\\]|$))',  // 1,2: chú thích dài --[[ ]] / --[==[ ]==]
    '(--[^\\n]*)',                              // 3: chú thích dòng
    '(\\[(=*)\\[[\\s\\S]*?(?:\\]\\5\\]|$))',    // 4,5: chuỗi dài [[ ]] (\\5 = số dấu "=" mở, phải khớp khi đóng)
    '("(?:\\\\.|[^"\\\\\\n])*"?|\'(?:\\\\.|[^\'\\\\\\n])*\'?)', // 6: chuỗi nháy (cho phép chưa đóng)
    '\\b(0[xX][0-9a-fA-F]+|\\d+\\.?\\d*(?:[eE][+-]?\\d+)?)\\b', // 7: số
    '\\b(function)(\\s+)([A-Za-z_][\\w.:]*)',   // 8,9,10: định nghĩa hàm + tên
    '\\b([A-Za-z_]\\w*)\\b',                    // 11: định danh (từ khoá / global / thường)
    '([+\\-*/%^#=~<>(){}\\[\\];:,.]+)',         // 12: toán tử & dấu câu
  ].join('|'), 'g');
  // Quét 1 lượt -> danh sách mẩu {cls, s: vị trí trong src, t: văn bản}
  const parts = [];
  const push = (cls, s, t) => { if (t) parts.push({ cls, s, t }); };
  let last = 0, m;
  while ((m = RE.exec(src)) !== null) {
    if (m.index > last) push('', last, src.slice(last, m.index)); // phần không khớp (khoảng trắng…)
    const s = m.index;
    if (m[1] || m[3]) push('lk-cmt', s, m[0]);
    else if (m[4] || m[6]) push('lk-str', s, m[0]);
    else if (m[7]) push('lk-num', s, m[0]);
    else if (m[8]) {                                   // function <tên>
      push('lk-kw', s, m[8]);
      push('', s + m[8].length, m[9]);
      push('lk-fn', s + m[8].length + m[9].length, m[10]);
    }
    else if (m[11]) {
      let cls = '';
      if (LUA_KW.has(m[11])) cls = 'lk-kw';
      // CHỈ tô global khi thực sự dùng như thư viện/hàm: sys.log(...) / print(...) / file.exists(...).
      // Tránh tô nhầm biến local trùng tên (local file = io.open(...) -> "file" để trơn).
      else if (LUA_GLB.has(m[11]) && /^[ \t]*[.:("'{[]/.test(src.slice(RE.lastIndex))) cls = 'lk-glb';
      push(cls, s, m[11]);
    }
    else push('lk-op', s, m[0]);
    last = RE.lastIndex;
  }
  push('', last, src.slice(last));

  // Ghép lại; nếu đang tìm kiếm thì CẮT mẩu theo vùng kết quả để bọc thêm lớp đánh dấu.
  const wrap = (cls, t) => (cls ? '<span class="' + cls + '">' + esc(t) + '</span>' : esc(t));
  if (!marks || !marks.length) {
    let out = ''; for (const p of parts) out += wrap(p.cls, p.t);
    return out + '\n';
  }
  let out = '', mi = 0;
  for (const p of parts) {
    const pEnd = p.s + p.t.length;
    while (mi < marks.length && marks[mi].e <= p.s) mi++;   // bỏ qua vùng đã ở phía trước
    let i = mi, off = 0;
    while (off < p.t.length) {
      const abs = p.s + off, mk = marks[i];
      if (!mk || mk.s >= pEnd) { out += wrap(p.cls, p.t.slice(off)); break; }   // hết vùng -> phần còn lại bình thường
      if (abs < mk.s) { out += wrap(p.cls, p.t.slice(off, mk.s - p.s)); off = mk.s - p.s; continue; }
      const end = Math.min(mk.e, pEnd);
      out += '<span class="lk-find' + (mk.cur ? ' cur' : '') + '">' + wrap(p.cls, p.t.slice(off, end - p.s)) + '</span>';
      off = end - p.s;
      if (mk.e <= pEnd) i++;                                // vùng này đã hết trong mẩu hiện tại
    }
  }
  return out + '\n'; // <pre> nuốt newline cuối -> thêm 1 dòng để không lệch dòng cuối
}

/* Kho .lua + Global Lua Version. Mọi thay đổi tự tăng version (server lo). */
async function renderLuaFiles(c) {
  const st = { files: [], folders: [], trash: [], version: 0, stats: {}, editing: null, folder: '', open: new Set(['']),
                 q: '', sort: 'name' };

  c.innerHTML = `
    <div class="lua-mgr">
      <div class="lua-top glass">
        <div class="lua-ver"><span class="lua-ver-lbl">Global Lua Version</span><span class="lua-ver-num" id="luaVer">—</span></div>
        <div class="lua-meta" id="luaMeta"></div>
        <span class="lua-target" id="luaTarget"></span>
        <div class="lua-acts">
          <button class="btn btn-sm btn-primary" id="luaNew"><i class="bi bi-file-earmark-plus"></i> File mới</button>
          <button class="btn btn-sm btn-outline-info" id="luaNewFolder"><i class="bi bi-folder-plus"></i> Thư mục</button>
          <button class="btn btn-sm btn-outline-light" id="luaUpBtn"><i class="bi bi-upload"></i> Tải lên</button>
          <button class="btn btn-sm btn-outline-info" id="luaHist"><i class="bi bi-clock-history"></i> Lịch sử</button>
          <button class="btn btn-sm btn-outline-warning" id="luaTrash"><i class="bi bi-trash"></i> Thùng rác <span class="badge text-bg-secondary" id="luaTrashN">0</span></button>
          <button class="btn btn-sm btn-outline-secondary" id="luaReload" title="Tải lại"><i class="bi bi-arrow-clockwise"></i></button>
          <input type="file" id="luaUp" accept=".lua,.txt,.json" multiple hidden>
        </div>
      </div>
      <div class="lua-body" id="luaBody">
        <div class="lua-side">
          <div class="lua-tools">
            <div class="lua-find-w"><i class="bi bi-search"></i>
              <input id="luaQ" class="lua-q" type="search" placeholder="Tìm thư mục / file…" spellcheck="false" autocomplete="off">
              <button class="lua-q-x" id="luaQX" type="button" title="Xoá tìm" hidden><i class="bi bi-x-lg"></i></button>
            </div>
            <select id="luaSort" class="lua-sort" title="Sắp xếp">
              <option value="name">A → Z</option><option value="name2">Z → A</option>
              <option value="new">Mới nhất</option><option value="old">Cũ nhất</option>
            </select>
          </div>
        <div class="lua-list glass" id="luaList"></div>
        </div>
        <div class="lua-split" id="luaSplit" title="Kéo sang trái/phải để đổi độ rộng · Bấm đúp để thu gọn">
          <span class="lua-split-grip"></span>
          <button class="lua-split-btn" id="luaSplitBtn" type="button"><i class="bi bi-chevron-left"></i></button>
        </div>
        <div class="lua-edit glass" id="luaEdit"></div>
      </div>
    </div>`;

  const $list = $('#luaList'), $edit = $('#luaEdit');
  const joinPath = (a, b) => (a ? a + '/' : '') + b;

  /* --------- Thanh chia: KÉO trái/phải đổi độ rộng + nút THU GỌN (nhớ theo trình duyệt) --------- */
  (function setupSplitter() {
    const body = $('#luaBody'), split = $('#luaSplit'), btn = $('#luaSplitBtn');
    if (!body || !split || !btn) return;
    const MINW = 180, MAXW = 640, DEFW = 320;
    const rd = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : v; } catch (e) { return d; } };
    const wr = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
    const clamp = (n) => Math.min(MAXW, Math.max(MINW, n));
    let w = clamp(parseInt(rd('lua_listw', DEFW), 10) || DEFW);
    let collapsed = rd('lua_listc', '0') === '1';

    function apply() {
      body.classList.toggle('collapsed', collapsed);
      body.style.setProperty('--lua-listw', w + 'px');
      btn.innerHTML = '<i class="bi bi-chevron-' + (collapsed ? 'right' : 'left') + '"></i>';
      btn.title = collapsed ? 'Mở lại danh sách file' : 'Thu gọn danh sách file';
    }
    const toggle = () => { collapsed = !collapsed; apply(); wr('lua_listc', collapsed ? '1' : '0'); };
    apply();

    // Kéo thanh chia — pointer event nên chạy cả chuột lẫn cảm ứng
    split.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.lua-split-btn') || collapsed) return;
      e.preventDefault();
      const x0 = e.clientX, w0 = w;
      body.classList.add('dragging');
      document.body.style.cursor = 'col-resize';
      try { split.setPointerCapture(e.pointerId); } catch (_) {}
      const onMove = (ev) => { w = clamp(w0 + (ev.clientX - x0)); apply(); };
      const onUp = () => {
        body.classList.remove('dragging'); document.body.style.cursor = '';
        split.removeEventListener('pointermove', onMove);
        split.removeEventListener('pointerup', onUp);
        split.removeEventListener('pointercancel', onUp);
        wr('lua_listw', w);
      };
      split.addEventListener('pointermove', onMove);
      split.addEventListener('pointerup', onUp);
      split.addEventListener('pointercancel', onUp);
    });
    split.addEventListener('dblclick', (e) => { if (!e.target.closest('.lua-split-btn')) toggle(); });
    btn.addEventListener('click', toggle);
  })();

  function drawMeta() {
    $('#luaVer').textContent = 'v' + st.version;
    $('#luaMeta').innerHTML = `<span><i class="bi bi-files"></i> ${st.stats.fileCount || 0} file</span><span><i class="bi bi-folder"></i> ${(st.folders || []).length} thư mục</span><span><i class="bi bi-hdd"></i> ${fmtBytes(st.stats.totalSize || 0)}</span>`;
    $('#luaTrashN').textContent = st.trash.length;
    const tg = $('#luaTarget'); if (tg) tg.innerHTML = `<i class="bi bi-bullseye"></i> Đích: <b>${st.folder ? esc(st.folder) : '/ (gốc)'}</b>`;
  }

  // Gom file theo thư mục (kèm cả thư mục RỖNG); mỗi thư mục 1 khối, có thụt lề theo cấp.
    /* Một dòng tệp = [biểu tượng] [TÊN + phiên bản/dung lượng] [nút ⋯]
       Giống hệt dòng thư mục: 4 thao tác gom vào một menu thả xuống có chữ,
       trả lại chỗ cho tên tệp và giữ hàng gọn. */
    function fileRow(f, pad) {
      const on = st.editing && st.editing.path === f.path ? ' active' : '';
      const muc = [
        ['edit', 'bi-pencil', 'Sửa nội dung', ''],
        ['rename', 'bi-input-cursor-text', 'Đổi tên / di chuyển', ''],
        ['dl', 'bi-download', 'Tải xuống', ''],
        ['del', 'bi-trash', 'Xoá tệp', ' nguy'],
      ];
      return `<div class="lua-row${on}" data-path="${esc(f.path)}" style="padding-left:${pad}px">
        <i class="bi bi-file-earmark-code lua-ic"></i>
        <div class="lua-row-main"><div class="lua-row-path">${esc(f.path.split('/').pop())}</div>
          <div class="lua-row-sub">v${f.version} · ${fmtBytes(f.size)}</div></div>
        <button class="lua-more" data-more="1" title="Thao tác" aria-label="Thao tác"><i class="bi bi-three-dots"></i></button>
        <div class="lua-menu">${muc.map(([a, ic, tx, cls]) =>
          `<button class="lua-menu-i${cls}" data-a="${a}"><i class="bi ${ic}"></i><span>${tx}</span></button>`).join('')}</div>
      </div>`;
    }
    /* Một dòng thư mục = [mũi tên] [biểu tượng] [TÊN] [số file] [nút ⋯]
       Nút ⋯ mở MENU THẢ XUỐNG có chữ, không chen nút vào hàng nữa — bản trước chen vào
       làm bóp mất tên thư mục (thấy rõ: "AEON" biến mất khi mở nút). */
    function folderHead(dir, label, depth, count, ops, open) {
      const sel = st.folder === dir ? ' sel' : '';
      const pad = 8 + depth * 15;
      const fic = dir === '' ? 'bi-hdd-stack' : (open ? 'bi-folder2-open' : 'bi-folder2');
      const mucMenu = [
        ['newfile', 'bi-file-earmark-plus', 'File mới', ''],
        ['upload', 'bi-upload', 'Tải file lên', ''],
      ].concat(ops ? [
        ['frename', 'bi-input-cursor-text', 'Đổi tên', ''],
        ['fdel', 'bi-trash', 'Xoá thư mục', ' nguy'],
      ] : []);
      return `<div class="lua-folder${sel}${open ? ' open' : ''}" data-folder="${esc(dir)}" style="padding-left:${pad}px">
        <i class="bi bi-chevron-right lua-chev"></i><i class="bi ${fic} lua-fic"></i>
        <span class="lua-folder-name" title="${esc(dir || '/ (gốc)')}">${esc(label)}</span>
        <span class="lua-folder-n">${count}</span>
        <button class="lua-more" data-more="1" title="Thao tác" aria-label="Thao tác"><i class="bi bi-three-dots"></i></button>
        <div class="lua-menu">${mucMenu.map(([fa, ic, tx, cls]) =>
          `<button class="lua-menu-i${cls}" data-fa="${fa}"><i class="bi ${ic}"></i><span>${tx}</span></button>`).join('')}</div>
      </div>`;
    }
  // Thư mục chỉ hiện khi MỌI cha đang mở (đóng cha -> ẩn con)
  const ancestorsOpen = (d) => { const p = d.split('/'); for (let k = 1; k < p.length; k++) { if (!st.open.has(p.slice(0, k).join('/'))) return false; } return true; };
  function drawList() {
    const folders = new Set(st.folders || []);
    const byDir = {};
    st.files.forEach((f) => { const i = f.path.lastIndexOf('/'); const d = i > 0 ? f.path.slice(0, i) : ''; (byDir[d] = byDir[d] || []).push(f); if (i > 0) { const p = d.split('/'); for (let k = 1; k <= p.length; k++) folders.add(p.slice(0, k).join('/')); } });
    /* Thời điểm của một thư mục = tệp MỚI NHẤT bên trong nó (kể cả thư mục con),
       vì bản thân thư mục không có mốc thời gian riêng. */
    const thoiDiem = {};
    st.files.forEach((f) => { const t = Date.parse(f.updatedAt || 0) || 0; const i2 = f.path.lastIndexOf("/");
      const d0 = i2 > 0 ? f.path.slice(0, i2) : "";
      const pp = d0 ? d0.split("/") : [];
      for (let k = 0; k <= pp.length; k++) { const key = pp.slice(0, k).join("/");
        if (!thoiDiem[key] || t > thoiDiem[key]) thoiDiem[key] = t; } });
    const tuKhoa = (st.q || "").trim().toLowerCase();
    const khop = (s2) => !tuKhoa || String(s2).toLowerCase().includes(tuKhoa);
    const xepDir = (a, b) => {
      if (st.sort === "name2") return b.localeCompare(a);
      if (st.sort === "new") return (thoiDiem[b] || 0) - (thoiDiem[a] || 0) || a.localeCompare(b);
      if (st.sort === "old") return (thoiDiem[a] || 0) - (thoiDiem[b] || 0) || a.localeCompare(b);
      return a.localeCompare(b);
    };
    const xepFile = (a, b) => {
      if (st.sort === "name2") return b.path.localeCompare(a.path);
      if (st.sort === "new") return (Date.parse(b.updatedAt || 0) || 0) - (Date.parse(a.updatedAt || 0) || 0);
      if (st.sort === "old") return (Date.parse(a.updatedAt || 0) || 0) - (Date.parse(b.updatedAt || 0) || 0);
      return a.path.localeCompare(b.path);
    };
    Object.keys(byDir).forEach((k) => byDir[k].sort(xepFile));
    /* Đang tìm: chỉ giữ thư mục khớp tên HOẶC có tệp khớp bên trong; và mở sẵn để thấy ngay. */
    let dirs = [...folders].filter(Boolean).sort(xepDir);
    if (tuKhoa) {
      dirs = dirs.filter((d) => khop(d.split("/").pop()) || (byDir[d] || []).some((f) => khop(f.path.split("/").pop())));
      dirs.forEach((d) => { const pp = d.split("/"); for (let k = 1; k <= pp.length; k++) st.open.add(pp.slice(0, k).join("/")); });
    }
    let html = '<div class="lua-dz-hint"><i class="bi bi-cloud-arrow-up"></i> Kéo-thả file .lua vào đây (thả lên 1 thư mục để lưu vào đúng thư mục đó)</div>';
    const rootFiles = byDir[''] || [], rootOpen = st.open.has('');
    html += folderHead('', '/ (gốc)', 0, rootFiles.length, false, rootOpen);
    if (rootOpen) html += rootFiles.filter((f) => khop(f.path.split("/").pop())).map((f) => fileRow(f, 8 + 34)).join('');
    dirs.forEach((d) => {
      if (!ancestorsOpen(d)) return;                       // cha đang đóng -> ẩn cả nhánh
      const depth = d.split('/').length, open = st.open.has(d);
      html += folderHead(d, d.split('/').pop(), depth, (byDir[d] || []).length, true, open);
      if (open) html += (byDir[d] || []).filter((f) => khop(f.path.split("/").pop())).map((f) => fileRow(f, 8 + depth * 15 + 34)).join('');
    });
    if (!dirs.length && !rootFiles.length) html += '<div class="lua-empty">Chưa có file/thư mục — bấm “Thư mục”, “File mới” hoặc kéo-thả .lua vào đây.</div>';
    $list.innerHTML = html;
  }

  function blankEditor() { st.editing = null; luaIsDirty = null; luaQuickSave = null; luaKeyHook = null; luaFlushDraft = null; setLuaUrl(''); $edit.innerHTML = '<div class="lua-empty">Chọn 1 file để sửa, hoặc bấm “File mới”.</div>'; drawList(); }

  function openEditor(file) {
    const prefill = file ? file.path : (st.folder ? st.folder + '/' : '');
    if (file) { const i = file.path.lastIndexOf('/'); st.open.add(i > 0 ? file.path.slice(0, i) : ''); } // mở thư mục chứa file đang sửa
    st.editing = { path: file ? file.path : '', isNew: !file };
    setLuaUrl(file ? file.path : '');   // ghi vào URL -> F5 vẫn ở đúng file này
    $edit.innerHTML = `
      <div class="lua-edit-h">
        <input class="form-control form-control-sm lua-path" id="luaPath" placeholder="Scripts/main.lua" value="${esc(prefill)}" ${file ? 'readonly' : ''}>
        <div class="lua-find" id="luaFind" hidden>
          <i class="bi bi-search"></i>
          <textarea id="luaFindQ" class="lua-find-q" rows="1" wrap="off" placeholder="Tìm trong file… (dán được nhiều dòng)" spellcheck="false" autocomplete="off"></textarea>
          <span class="lua-find-n" id="luaFindN">0/0</span>
          <button class="lua-find-b" id="luaFindPrev" type="button" title="Kết quả trước (Shift+F3)"><i class="bi bi-chevron-up"></i></button>
          <button class="lua-find-b" id="luaFindNext" type="button" title="Kết quả tiếp theo (F3)"><i class="bi bi-chevron-down"></i></button>
          <button class="lua-find-b" id="luaFindAa" type="button" title="Phân biệt hoa/thường">Aa</button>
          <button class="lua-find-b" id="luaFindX" type="button" title="Đóng (Esc)"><i class="bi bi-x-lg"></i></button>
        </div>
        <button class="btn btn-sm btn-success" id="luaSave" title="Lưu file (Ctrl+S)"><i class="bi bi-save"></i> Lưu</button>
        ${file ? '<button class="btn btn-sm btn-outline-info lua-h-ico" id="luaCopyLink" title="Sao chép link mở thẳng file này"><i class="bi bi-link-45deg"></i></button>' : ''}
        <button class="btn btn-sm btn-outline-secondary" id="luaCancel">Huỷ</button>
        <button class="btn btn-sm btn-outline-secondary lua-h-ico" id="luaFindBtn" title="Tìm trong file (Ctrl+H)"><i class="bi bi-search"></i></button>
      </div>
      <div class="lua-code-wrap">
        <div class="lua-ln" id="luaLn"></div>
        <div class="lua-code-scroll" id="luaScroll">
          <pre class="lua-hl" id="luaHl" aria-hidden="true"></pre>
          <textarea class="lua-code" id="luaCode" spellcheck="false" wrap="off"></textarea>
        </div>
      </div>
      <div class="lua-edit-f">${file ? ('v' + (file.version || '?') + ' · ' + fmtBytes(file.size || 0)) : 'File mới — nhập đường dẫn .lua rồi Lưu'}</div>`;
    $('#luaSave').addEventListener('click', doSave);
    const cp = $('#luaCopyLink');
    if (cp) cp.addEventListener('click', async () => {
      const link = location.origin + luaPathToUrl(file.path);
      const ok = await copyText(link);
      toast(ok !== false ? 'Đã copy link file' : link, ok !== false ? 'ok' : 'warn');
    });

    // --- Trình soạn thảo có tô màu: textarea (chữ trong suốt) nằm TRÊN lớp <pre> đã tô màu ---
    const ta = $('#luaCode'), hl = $('#luaHl'), ln = $('#luaLn');
    // Gán bằng .value (không nhúng vào HTML). Chuẩn hoá NFC để chữ tiếng Việt trong file
    // cùng dạng với chữ gõ ở ô tìm -> tìm kiếm mới khớp (file cũ có thể đang ở dạng NFD).
    let _c = file ? String(file.content) : '';
    try { _c = _c.normalize('NFC'); } catch (_) {}
    ta.value = _c;
    const PLACEHOLDER = '-- code Lua...';
    let rafId = 0, findMarks = [];        // vùng kết quả tìm kiếm -> tô nổi trong lớp màu
    function paint() {
      const src = ta.value;
      hl.innerHTML = src
        ? highlightLua(src, findMarks)
        : '<span class="lk-ph">' + esc(PLACEHOLDER) + '</span>\n';   // file rỗng -> gợi ý mờ
      const n = src ? src.split('\n').length : 1;
      let s = '';
      for (let i = 1; i <= n; i++) s += i + '\n';
      ln.textContent = s;
    }
    const schedule = () => { if (rafId) return; rafId = requestAnimationFrame(() => { rafId = 0; paint(); }); };
    const syncScroll = () => { hl.scrollTop = ta.scrollTop; hl.scrollLeft = ta.scrollLeft; ln.scrollTop = ta.scrollTop; };
    ta.addEventListener('input', () => { schedule(); syncScroll(); });
    ta.addEventListener('scroll', syncScroll);
    // Tab = thụt lề 2 dấu cách (không nhảy focus sang nút khác)
    ta.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab' || e.ctrlKey || e.altKey || e.metaKey) return;
      e.preventDefault();
      const s = ta.selectionStart, en = ta.selectionEnd;
      ta.setRangeText('  ', s, en, 'end');
      paint(); markDirty();
    });

    /* --- CHỐNG MẤT BÀI khi F5 / đóng tab: tự lưu NHÁP vào máy + cảnh báo khi thoát --- */
    const baseline = file ? file.content : '';
    const draftKey = 'lua_draft:' + (file ? file.path : '__new__');
    st.draftKey = draftKey;
    let dTimer = 0;
    const isDirty = () => ta.value !== baseline;
    function saveDraft() {
      try {
        if (!isDirty()) localStorage.removeItem(draftKey);
        else localStorage.setItem(draftKey, JSON.stringify({ c: ta.value, t: Date.now() }));
      } catch (_) {}   // hết dung lượng / chặn cookie -> bỏ qua, không làm hỏng việc gõ
    }
    // Không hiện chỉ báo "Chưa lưu" nữa — chân khung luôn giữ nguyên version/dung lượng.
    function markDirty() {
      clearTimeout(dTimer); dTimer = setTimeout(saveDraft, 400);   // gõ liên tục thì gom lại 1 lần ghi
    }
    luaIsDirty = isDirty;
    luaFlushDraft = () => { clearTimeout(dTimer); saveDraft(); };   // dùng khi trang sắp đóng
    st.clearDraft = () => { try { localStorage.removeItem(draftKey); } catch (_) {} luaIsDirty = null; luaFlushDraft = null; };

    // Khôi phục bản nháp lần trước (nếu có và khác bản trên server)
    try {
      const raw = localStorage.getItem(draftKey);
      if (raw) {
        const d = JSON.parse(raw);
        // Khôi phục IM LẶNG — không bật thông báo, vì F5 là thao tác rất hay dùng.
        // Trạng thái "Chưa lưu" ở chân khung đã đủ để biết còn thay đổi chưa lưu.
        if (d && typeof d.c === 'string' && d.c !== baseline) ta.value = d.c;
      }
    } catch (_) {}

    // Huỷ: nếu đang có thay đổi chưa lưu thì hỏi lại, đồng ý mới bỏ nháp
    $('#luaCancel').addEventListener('click', async () => {
      if (isDirty()) {
        const ok = await confirmDialog({
          title: 'Bỏ thay đổi chưa lưu?', subject: file ? file.path : 'File mới',
          message: 'Nội dung đang sửa sẽ bị xoá khỏi bản nháp và không khôi phục được.',
          confirmText: 'Bỏ thay đổi', confirmIcon: 'bi-trash', danger: true,
        });
        if (!ok) return;
      }
      st.clearDraft(); blankEditor();
    });

    ta.addEventListener('input', markDirty);
    luaQuickSave = doSave;              // bật Ctrl+S cho đúng lúc đang mở file

    /* ---------------- TÌM TRONG FILE: Ctrl+H mở, F3 nhảy kết quả ---------------- */
    const fBar = $('#luaFind'), fQ = $('#luaFindQ'), fN = $('#luaFindN');
    let hits = [], hitAt = -1, matchCase = false;

    /* Chuẩn hoá chuỗi tìm cho khớp với nội dung trong khung soạn:
       - \r\n / \r  ->  \n  : dán code từ Windows hay từ web thường kèm \r, textarea thì chỉ dùng \n
                              -> không xử lý là tìm đoạn NHIỀU DÒNG sẽ không bao giờ khớp.
       - NFC        : chữ tiếng Việt gõ ra và chữ trong file phải cùng một dạng mới so khớp được. */
    const qText = () => { let q = fQ.value.replace(/\r\n?/g, '\n'); try { q = q.normalize('NFC'); } catch (_) {} return q; };

    function findAll() {
      const q = qText(); hits = []; hitAt = -1;
      if (q) {
        const hay = matchCase ? ta.value : ta.value.toLowerCase();
        const nd = matchCase ? q : q.toLowerCase();
        for (let i = hay.indexOf(nd); i !== -1; i = hay.indexOf(nd, i + Math.max(1, nd.length))) hits.push(i);
      }
      fQ.classList.toggle('miss', !!q && !hits.length);   // gõ mà không thấy -> viền đỏ
      syncMarks(); paintCount();
    }
    // Dựng lại danh sách vùng cần tô + vẽ lại lớp màu
    function syncMarks() {
      const len = qText().length;
      findMarks = (fBar.hidden || !len) ? [] : hits.map((s, i) => ({ s, e: s + len, cur: i === hitAt }));
      paint();
    }
    const paintCount = () => { fN.textContent = hits.length ? ((hitAt + 1) + '/' + hits.length) : (fQ.value ? '0/0' : ''); };

    // Cuộn tới đúng dòng chứa kết quả (đặt vào giữa khung cho dễ nhìn)
    function scrollToIdx(idx) {
      const line = ta.value.slice(0, idx).split('\n').length - 1;
      const cs = getComputedStyle(ta);
      const lh = parseFloat(cs.lineHeight) || 18, pt = parseFloat(cs.paddingTop) || 0;
      ta.scrollTop = Math.max(0, pt + line * lh - ta.clientHeight / 2);
      syncScroll();
    }
    function gotoHit(step, focusCode) {
      if (!hits.length) return;
      hitAt = hitAt === -1 ? (step < 0 ? hits.length - 1 : 0) : (hitAt + step + hits.length) % hits.length;
      const s = hits[hitAt], e = s + qText().length;
      ta.setSelectionRange(s, e);
      scrollToIdx(s);
      if (focusCode) ta.focus();        // focus vào code -> vệt chọn nổi rõ
      syncMarks(); paintCount();        // đổi kết quả đang chọn -> tô lại (cam đậm ở kết quả hiện tại)
    }
    function openFind() {
      fBar.hidden = false;
      const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd);
      if (sel) fQ.value = sel;   // đang bôi đen đoạn nào thì tìm sẵn đoạn đó (kể cả nhiều dòng)
      findAll(); if (hits.length) gotoHit(1, false);
      fQ.focus(); fQ.select();
    }
    function closeFind() { fBar.hidden = true; hits = []; hitAt = -1; fQ.classList.remove('miss'); syncMarks(); ta.focus(); }

    fQ.addEventListener('input', () => { findAll(); if (hits.length) gotoHit(1, false); });
    fQ.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); gotoHit(e.shiftKey ? -1 : 1, false); }
      else if (e.key === 'Escape') { e.preventDefault(); closeFind(); }
    });
    $('#luaFindNext').addEventListener('click', () => gotoHit(1, false));
    $('#luaFindPrev').addEventListener('click', () => gotoHit(-1, false));
    $('#luaFindX').addEventListener('click', closeFind);
    $('#luaFindBtn').addEventListener('click', () => { if (fBar.hidden) openFind(); else closeFind(); });
    $('#luaFindAa').addEventListener('click', (e) => {
      matchCase = !matchCase;
      e.currentTarget.classList.toggle('on', matchCase);
      findAll(); if (hits.length) gotoHit(1, false);
    });
    // Sửa nội dung -> vị trí kết quả cũ không còn đúng, tính lại
    ta.addEventListener('input', () => { if (!fBar.hidden) findAll(); });

    // Phím tắt toàn cục (chỉ khi đang mở file này)
    luaKeyHook = (e) => {
      const k = String(e.key || '').toLowerCase();
      if ((e.ctrlKey || e.metaKey) && !e.altKey && k === 'h') { e.preventDefault(); e.stopPropagation(); openFind(); return; }
      if (e.key === 'F3') { e.preventDefault(); e.stopPropagation(); if (fBar.hidden) openFind(); else gotoHit(e.shiftKey ? -1 : 1, true); return; }
      if (e.key === 'Escape' && !fBar.hidden) { e.preventDefault(); closeFind(); }
    };

    paint(); markDirty();
    drawList(); ta.focus();
  }

  let saving = false;                   // chặn bấm Ctrl+S dồn dập -> lưu trùng, tăng version oan
  async function doSave() {
    if (saving) return;
    saving = true;
    try { await doSaveInner(); } finally { saving = false; }
  }
  async function doSaveInner() {
    const path = $('#luaPath').value.trim(), content = $('#luaCode').value;
    if (!path) return toast('Nhập đường dẫn file (.lua)', 'warn');
    try {
      const r = await api('/lua/save', { method: 'POST', body: { path, content } });
      toast('Đã lưu → Global v' + r.version, 'ok');
      // Lưu xong -> bỏ bản nháp (cả khoá cũ lẫn khoá theo đường dẫn mới khi tạo file mới)
      try { if (st.draftKey) localStorage.removeItem(st.draftKey); localStorage.removeItem('lua_draft:' + r.file.path); } catch (_) {}
      luaIsDirty = null;
      const di = r.file.path.lastIndexOf('/'); st.open.add(di > 0 ? r.file.path.slice(0, di) : ''); // mở thư mục chứa file vừa lưu
      await refresh();
      const f = await api('/lua/file?path=' + encodeURIComponent(r.file.path));
      openEditor(f.file);
    } catch (e) { toast(e.message, 'err'); }
  }
  async function editFile(path) { try { const r = await api('/lua/file?path=' + encodeURIComponent(path)); openEditor(r.file); } catch (e) { toast(e.message, 'err'); } }
  async function renameFile(path) {
    const to = await promptDialog({ title: 'Đổi tên / di chuyển file', message: 'Nhập đường dẫn .lua mới:', value: path, icon: 'bi-input-cursor-text' });
    if (!to || to.trim() === path) return;
    try { const r = await api('/lua/rename', { method: 'POST', body: { from: path, to: to.trim() } }); toast('Đã đổi → Global v' + r.version, 'ok'); blankEditor(); await refresh(); } catch (e) { toast(e.message, 'err'); }
  }
  async function delFile(path) {
    const ok = await confirmDialog({ title: 'Xoá file Lua?', subject: path, message: 'File sẽ được đưa vào Thùng rác — có thể khôi phục lại. Global Version sẽ tăng.', confirmText: 'Xoá file', confirmIcon: 'bi-trash', danger: true });
    if (!ok) return;
    try {
      const r = await api('/lua/delete', { method: 'POST', body: { path } }); toast('Đã xoá → Global v' + r.version, 'ok');
      try { localStorage.removeItem('lua_draft:' + path); } catch (_) {}   // xoá luôn nháp của file đã xoá
      if (st.editing && st.editing.path === path) blankEditor(); await refresh();
    } catch (e) { toast(e.message, 'err'); }
  }
  function dlFile(path) { window.open('/api/lua/download?path=' + encodeURIComponent(path), '_blank'); }

  /* --------- Thư mục --------- */
  async function newFolder(parent) {
    const name = await promptDialog({ title: 'Thư mục mới', message: parent ? ('Nhập tên thư mục (trong ' + parent + '):') : 'Nhập tên thư mục:', placeholder: 'Ví dụ: Scripts', icon: 'bi-folder-plus' });
    if (!name) return;
    const p = joinPath(parent || '', name.trim().replace(/^\/+|\/+$/g, ''));
    try { const r = await api('/lua/folder', { method: 'POST', body: { path: p } }); toast('Đã tạo thư mục ' + r.folder, 'ok'); st.folder = r.folder; if (parent) st.open.add(parent); st.open.add(r.folder); await refresh(); } catch (e) { toast(e.message, 'err'); }
  }
  async function renameFolder(dir) {
    const to = await promptDialog({ title: 'Đổi tên / di chuyển thư mục', message: 'Nhập đường dẫn thư mục mới:', value: dir, icon: 'bi-input-cursor-text' });
    if (!to || to.trim() === dir) return;
    const ok = await confirmDialog({ title: 'Đổi tên thư mục?', subject: dir + '  →  ' + to.trim(), message: 'Mọi file bên trong sẽ đổi đường dẫn. Global Version sẽ tăng.', confirmText: 'Đổi tên', confirmIcon: 'bi-input-cursor-text', danger: false });
    if (!ok) return;
    try { const r = await api('/lua/folder-rename', { method: 'POST', body: { from: dir, to: to.trim() } }); toast('Đã đổi (' + r.moved + ' file) → v' + r.version, 'ok'); blankEditor(); st.folder = r.to; await refresh(); } catch (e) { toast(e.message, 'err'); }
  }
  async function delFolder(dir) {
    const ok = await confirmDialog({ title: 'Xoá cả thư mục?', subject: dir, message: 'TẤT CẢ file trong thư mục sẽ vào Thùng rác (khôi phục được). Global Version sẽ tăng.', confirmText: 'Xoá thư mục', confirmIcon: 'bi-trash', danger: true });
    if (!ok) return;
    try { const r = await api('/lua/folder-delete', { method: 'POST', body: { path: dir } }); toast('Đã xoá thư mục (' + r.deleted + ' file) → v' + r.version, 'ok'); if (st.folder === dir || st.folder.indexOf(dir + '/') === 0) st.folder = ''; blankEditor(); await refresh(); } catch (e) { toast(e.message, 'err'); }
  }

  /* --------- Tìm kiếm + sắp xếp thư mục/file --------- */
  /* Bấm ra ngoài -> đóng menu thư mục đang mở (thói quen thường thấy ở mọi menu). */
  document.addEventListener('click', (ev) => {
    if (ev.target.closest('.lua-menu') || ev.target.closest('[data-more]')) return;
    $$('.lua-folder.acts, .lua-row.acts').forEach((x) => x.classList.remove('acts'));
  });

  (function noiTimVaSapXep() {
    const $q = $('#luaQ'), $x = $('#luaQX'), $s = $('#luaSort');
    if (!$q || !$s) return;
    let hen = null;
    const apDung = () => {
      st.q = $q.value || '';
      if ($x) $x.hidden = !st.q;
      drawList();
    };
    // gõ tới đâu lọc tới đó, nhưng chờ 120ms cho khỏi vẽ lại liên tục
    $q.addEventListener('input', () => { clearTimeout(hen); hen = setTimeout(apDung, 120); });
    $q.addEventListener('keydown', (e) => { if (e.key === 'Escape') { $q.value = ''; apDung(); } });
    if ($x) $x.addEventListener('click', () => { $q.value = ''; apDung(); $q.focus(); });
    try { const luu = localStorage.getItem('lua_sort'); if (luu) { st.sort = luu; $s.value = luu; } } catch (_) {}
    $s.addEventListener('change', () => {
      st.sort = $s.value;
      try { localStorage.setItem('lua_sort', st.sort); } catch (_) {}   // nhớ lựa chọn cho lần sau
      drawList();
    });
  })();

  /* --------- Upload (nút + kéo thả) --------- */
  async function uploadFiles(fileList, targetFolder) {
    const files = [...fileList].filter((f) => /\.(lua|txt|json)$/i.test(f.name));
    if (!files.length) return toast('Chỉ nhận file .lua / .txt / .json', 'warn');
    const folder = ((targetFolder != null ? targetFolder : st.folder) || '').replace(/^\/+|\/+$/g, '');
    try {
      const read = await Promise.all(files.map(async (f) => {
        const d = decodeUpload(await f.arrayBuffer());
        return { path: joinPath(folder, f.name), content: d.text, enc: d.enc, name: f.name };
      }));
      const items = read.map((x) => ({ path: x.path, content: x.content }));
      const r = await api('/lua/save-batch', { method: 'POST', body: { files: items } });
      toast('Đã tải lên ' + r.changed.length + ' file' + (folder ? ' → ' + folder : '') + ' → v' + r.version, 'ok');
      // File không phải UTF-8 -> đã chuyển đổi, báo để còn kiểm lại chữ có dấu
      const conv = read.filter((x) => x.enc !== 'utf-8');
      if (conv.length) {
        toast('Đã chuyển ' + conv.length + ' file sang UTF-8 (' + conv.map((x) => x.name + ': ' + x.enc).join(', ') + ') — kiểm lại chữ có dấu giúp mình', 'warn');
      }
      st.open.add(folder); await refresh(); // mở thư mục vừa tải lên

    } catch (e) { toast(e.message, 'err'); }
  }

  $list.addEventListener('click', (e) => {
    const fh = e.target.closest('.lua-folder');
    if (fh) {
      /* Nút ba chấm: gom 4 thao tác lại một chỗ cho gọn, bấm mới hiện.
         Trước đây 4 nút luôn nằm đó nên tên thư mục bị cắt cụt (FB_CO…). */
      const more = e.target.closest('[data-more]');
      if (more) {
        e.stopPropagation();
        const dangMo = fh.classList.contains('acts');
        $$('.lua-folder.acts, .lua-row.acts').forEach((x) => x.classList.remove('acts'));
        if (!dangMo) fh.classList.add('acts');
        return;
      }
      const dir = fh.dataset.folder, fb = e.target.closest('[data-fa]');
      if (!fb) { st.folder = dir; if (st.open.has(dir)) st.open.delete(dir); else st.open.add(dir); drawMeta(); drawList(); return; } // click = mở/đóng thư mục
      const fa = fb.dataset.fa;
      if (fa === 'newfile') { st.folder = dir; st.open.add(dir); drawMeta(); openEditor(null); }
      else if (fa === 'upload') { st.folder = dir; st.open.add(dir); drawMeta(); $('#luaUp').click(); }
      else if (fa === 'frename') renameFolder(dir);
      else if (fa === 'fdel') delFolder(dir);
      return;
    }
    const row = e.target.closest('.lua-row'); if (!row) return;
    /* Nút ⋯ trên dòng TỆP: mở/đóng menu, giống hệt dòng thư mục. */
    const rowMore = e.target.closest('[data-more]');
    if (rowMore) {
      e.stopPropagation();
      const dangMo = row.classList.contains('acts');
      $$('.lua-folder.acts, .lua-row.acts').forEach((x) => x.classList.remove('acts'));
      if (!dangMo) row.classList.add('acts');
      return;
    }
    const path = row.dataset.path, btn = e.target.closest('[data-a]');
    if (!btn) return editFile(path);
    const a = btn.dataset.a;
    if (a === 'edit') editFile(path); else if (a === 'rename') renameFile(path); else if (a === 'del') delFile(path); else if (a === 'dl') dlFile(path);
  });

  // Kéo-thả file .lua để upload
  ['dragenter', 'dragover'].forEach((ev) => $list.addEventListener(ev, (e) => {
    e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    $list.classList.add('drag');
    const fh = e.target.closest('.lua-folder');
    $list.querySelectorAll('.lua-folder.drop').forEach((x) => x.classList.remove('drop'));
    if (fh) fh.classList.add('drop');
  }));
  $list.addEventListener('dragleave', (e) => { if (e.target === $list) $list.classList.remove('drag'); });
  $list.addEventListener('drop', (e) => {
    e.preventDefault(); $list.classList.remove('drag');
    let target = st.folder;
    const fh = e.target.closest('.lua-folder');
    const row = e.target.closest('.lua-row');
    if (fh) target = fh.dataset.folder;
    else if (row) { const p = row.dataset.path, i = p.lastIndexOf('/'); target = i > 0 ? p.slice(0, i) : ''; }
    $list.querySelectorAll('.lua-folder.drop').forEach((x) => x.classList.remove('drop'));
    const dt = e.dataTransfer;
    if (dt && dt.files && dt.files.length) uploadFiles(dt.files, target);
  });

  $('#luaNew').addEventListener('click', () => openEditor(null));
  $('#luaNewFolder').addEventListener('click', () => newFolder(st.folder));
  $('#luaReload').addEventListener('click', () => refresh());
  $('#luaHist').addEventListener('click', showHistory);
  $('#luaTrash').addEventListener('click', showTrash);
  $('#luaUpBtn').addEventListener('click', () => $('#luaUp').click());
  $('#luaUp').addEventListener('change', (e) => { if (e.target.files && e.target.files.length) uploadFiles(e.target.files, st.folder); e.target.value = ''; });

  function luaModal(title, inner) {
    const ov = document.createElement('div'); ov.className = 'lua-modal';
    ov.innerHTML = `<div class="lua-modal-box glass"><div class="lua-modal-h"><b>${esc(title)}</b><button class="btn-close btn-close-white" id="luaMx"></button></div><div class="lua-modal-b">${inner}</div></div>`;
    document.body.appendChild(ov);
    ov.addEventListener('click', (e) => { if (e.target === ov) ov.remove(); });
    ov.querySelector('#luaMx').addEventListener('click', () => ov.remove());
    return ov;
  }
  async function showHistory() {
    try {
      const r = await api('/lua/history?limit=100');
      const items = r.history.map((hh) => `<div class="lua-hrow"><div><b>v${hh.version}</b> <span class="lua-htime">${fmtTime(new Date(hh.createdAt).getTime())}</span> <span class="lua-hby">${esc(hh.createdBy || '')}</span></div>
        <div class="lua-hfiles">${(hh.changedFiles || []).map((cf) => `<span class="lua-chip lua-a-${cf.action}">${cf.action} · ${esc(cf.path)}</span>`).join('')}</div></div>`).join('') || '<div class="lua-empty">Chưa có lịch sử.</div>';
      luaModal('Lịch sử Global Version (hiện tại v' + r.version + ')', items);
    } catch (e) { toast(e.message, 'err'); }
  }
  async function showTrash() {
    if (!st.trash.length) return toast('Thùng rác trống', 'info');
    const bar = `<div class="lua-trash-bar"><span><i class="bi bi-exclamation-triangle text-warning"></i> Xoá vĩnh viễn KHÔNG khôi phục được.</span>
      <button class="btn btn-sm btn-danger lua-empty"><i class="bi bi-trash3"></i> Xoá tất cả vĩnh viễn</button></div>`;
    const items = bar + st.trash.map((t) => `<div class="lua-hrow"><div class="lua-row-main"><div class="lua-row-path">${esc(t.path)}</div><div class="lua-row-sub">${fmtBytes(t.size || 0)} · ${fmtTime(new Date(t.deletedAt).getTime())}</div></div>
      <div class="lua-trash-acts"><button class="btn btn-sm btn-outline-success lua-restore" data-id="${esc(t.id)}"><i class="bi bi-arrow-counterclockwise"></i> Khôi phục</button>
      <button class="btn btn-sm btn-outline-danger lua-purge" data-id="${esc(t.id)}" data-path="${esc(t.path)}"><i class="bi bi-trash3"></i> Xoá vĩnh viễn</button></div></div>`).join('');
    const m = luaModal('Thùng rác (' + st.trash.length + ')', items);
    m.querySelectorAll('.lua-restore').forEach((b) => b.addEventListener('click', async () => {
      try { const r = await api('/lua/restore', { method: 'POST', body: { trashId: b.dataset.id } }); toast('Đã khôi phục → Global v' + r.version, 'ok'); m.remove(); await refresh(); } catch (e) { toast(e.message, 'err'); }
    }));
    m.querySelectorAll('.lua-purge').forEach((b) => b.addEventListener('click', async () => {
      const ok = await confirmDialog({ title: 'Xoá vĩnh viễn file này?', subject: b.dataset.path, message: 'File sẽ bị xoá khỏi thùng rác và KHÔNG thể khôi phục.', confirmText: 'Xoá vĩnh viễn', confirmIcon: 'bi-trash3', danger: true });
      if (!ok) return;
      try { await api('/lua/trash-purge', { method: 'POST', body: { trashId: b.dataset.id } }); toast('Đã xoá vĩnh viễn', 'ok'); m.remove(); await refresh(); if (st.trash.length) showTrash(); } catch (e) { toast(e.message, 'err'); }
    }));
    const eb = m.querySelector('.lua-empty');
    if (eb) eb.addEventListener('click', async () => {
      const ok = await confirmDialog({ title: 'Xoá TẤT CẢ thùng rác?', subject: st.trash.length + ' mục', message: 'Toàn bộ file trong thùng rác sẽ bị xoá vĩnh viễn, KHÔNG thể khôi phục.', confirmText: 'Xoá tất cả', confirmIcon: 'bi-trash3', danger: true });
      if (!ok) return;
      try { const r = await api('/lua/trash-empty', { method: 'POST' }); toast('Đã xoá ' + (r.count || 0) + ' mục', 'ok'); m.remove(); await refresh(); } catch (e) { toast(e.message, 'err'); }
    });
  }

  async function refresh() {
    const r = await api('/lua/list');
    st.files = r.files || []; st.folders = r.folders || []; st.trash = r.trash || []; st.version = r.version; st.stats = r.stats || {};
    drawMeta(); drawList();
  }

  // Đọc file cần mở TỪ URL TRƯỚC, vì blankEditor() ngay dưới sẽ dọn đường dẫn con khỏi thanh địa chỉ
  const want = luaPathFromUrl();

  blankEditor();
  try { await refresh(); } catch (e) { $list.innerHTML = `<div class="alert alert-danger m-2">${esc(e.message)}</div>`; }

  // F5 / mở lại link -> tự mở đúng file đang sửa dở
  try {
    if (want) {
      if ((st.files || []).some((f) => f.path === want)) {
        const r = await api('/lua/file?path=' + encodeURIComponent(want));
        openEditor(r.file);
      } else { setLuaUrl(''); }   // file đã bị xoá/đổi tên -> dọn URL cho sạch
    }
  } catch (_) {}
}

/* ----------------------------- Khởi động ----------------------------- */
(async function init() {
  try {
    const r = await api('/auth/me');
    state.role = r.user.role || 'admin';
    $('#whoami').textContent = r.user.username + (state.role !== 'admin' ? ` · ${state.role}` : '');
    showApp(); applyMenuByRole(); connectSocket(); route(startPage());
  } catch (_) { showLogin(); }
})();
