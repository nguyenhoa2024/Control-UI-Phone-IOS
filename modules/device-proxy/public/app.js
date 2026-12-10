/* Device Proxy Manager — UI (vanilla JS + Bootstrap 5).
   Dùng khung + CSS của Dashboard (server chèn sidebar/CSS). Không dùng chung biến với admin.js. */
(function () {
  'use strict';
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const csrf = () => (document.cookie.match(/(?:^|;\s*)csrf_token=([^;]+)/) || [])[1] || '';
  const fmt = (ms) => (ms ? new Date(ms).toLocaleString('vi-VN', { hour12: false }) : '');
  const ls = { get: (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : v; } catch (e) { return d; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* */ } } };
  const APP_NAME = { shadowrocket: 'Shadowrocket', vietspoof: 'VietSpoof' };
  const TASK_CLS = { PENDING: 'secondary', DISPATCHED: 'info', RUNNING: 'primary', SUCCESS: 'success', FAILED: 'danger', TIMEOUT: 'warning', CANCELLED: 'dark' };

  async function api(path, opts) {
    const o = opts || {};
    const init = { method: o.method || 'GET', credentials: 'same-origin', headers: {} };
    if (o.body !== undefined) { init.method = o.method || 'POST'; init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(o.body); }
    if (init.method !== 'GET') init.headers['x-csrf-token'] = decodeURIComponent(csrf());
    const r = await fetch(path.startsWith('/api/') ? path : '/api/device-proxy' + path, init);
    if (r.status === 401) { location.href = '/'; throw new Error('Hết phiên đăng nhập'); }
    const j = await r.json().catch(() => ({ ok: false, error: 'Phản hồi không hợp lệ' }));
    if (!j.ok) throw new Error(j.error || ('HTTP ' + r.status));
    return j;
  }
  function toast(msg, type) {
    const el = document.createElement('div');
    el.className = `toast align-items-center text-bg-${type || 'success'} border-0`;
    el.innerHTML = `<div class="d-flex"><div class="toast-body">${esc(msg)}</div><button type="button" class="btn-close btn-close-white me-2 m-auto" data-bs-dismiss="toast"></button></div>`;
    $('#toasts').appendChild(el);
    const t = new bootstrap.Toast(el, { delay: type === 'danger' ? 7000 : 3500 }); t.show();
    el.addEventListener('hidden.bs.toast', () => el.remove());
  }
  const guard = (fn) => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message, 'danger'); } };

  /* Hộp xác nhận riêng (KHÔNG dùng confirm() của trình duyệt) — cùng kiểu .cfm-* của Dashboard, z-index 1400 > modal.
   * askConfirm({title, subject, message, confirmText, confirmIcon, danger}) -> Promise<boolean> */
  function askConfirm(o = {}) {
    const danger = o.danger !== false;
    return new Promise((resolve) => {
      const ov = document.createElement('div'); ov.className = 'cfm-ov';
      ov.innerHTML = `<div class="cfm-box" role="dialog" aria-modal="true"><div class="cfm-ic ${danger ? 'danger' : 'info'}"><i class="bi ${o.icon || (danger ? 'bi-exclamation-triangle' : 'bi-question-circle')}"></i></div>
        <div class="cfm-title">${esc(o.title || 'Xác nhận')}</div>${o.subject ? `<div class="cfm-subject">${esc(o.subject)}</div>` : ''}${o.message ? `<div class="cfm-msg">${esc(o.message)}</div>` : ''}
        <div class="cfm-acts"><button class="btn btn-sm btn-outline-secondary cfm-no">${esc(o.cancelText || 'Huỷ')}</button><button class="btn btn-sm ${danger ? 'btn-danger' : 'btn-primary'} cfm-yes">${o.confirmIcon ? `<i class="bi ${o.confirmIcon}"></i> ` : ''}${esc(o.confirmText || 'Đồng ý')}</button></div></div>`;
      document.body.appendChild(ov);
      const done = (v) => { document.removeEventListener('keydown', onKey, true); ov.remove(); resolve(v); };
      const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(false); } else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); done(true); } };
      ov.querySelector('.cfm-no').onclick = () => done(false); ov.querySelector('.cfm-yes').onclick = () => done(true);
      ov.addEventListener('mousedown', (e) => { if (e.target === ov) done(false); });
      document.addEventListener('keydown', onKey, true);
      setTimeout(() => ov.querySelector('.cfm-yes').focus(), 30);
    });
  }
  const summarize = (results) => {
    const ok = results.filter((r) => r.ok && !r.skipped).length;
    const bad = results.filter((r) => !r.ok);
    const sk = results.filter((r) => r.skipped).length;
    const nm = (id) => { const d = devices.find((x) => x.id === id); return d ? d.displayName : '#' + id; };
    toast(`Thành công ${ok}${sk ? `, bỏ qua ${sk}` : ''}${bad.length ? `, lỗi ${bad.length}: ` + bad.slice(0, 3).map((b) => `${nm(b.deviceId)} — ${b.error}`).join('; ') : ''}`, bad.length ? 'warning' : 'success');
  };

  /* ================= KHUNG DASHBOARD (giống admin.js) ================= */
  // Sáng/Tối: dùng chung khoá 'admin_theme' + cùng biểu tượng với Dashboard.
  function applyTheme(theme) {
    document.documentElement.setAttribute('data-bs-theme', theme);
    const b = $('#themeToggle'); if (b) b.textContent = theme === 'light' ? '☀️' : '🌙';
    ls.set('admin_theme', theme);
  }
  applyTheme(ls.get('admin_theme', 'light'));
  $('#themeToggle').addEventListener('click', () => applyTheme(document.documentElement.getAttribute('data-bs-theme') === 'light' ? 'dark' : 'light'));
  // Thu gọn sidebar (PC) — chung khoá 'admin_side_collapsed'.
  (function () {
    const btn = $('#sideToggle'); if (!btn) return;
    const apply = (on) => { document.body.classList.toggle('side-collapsed', on); btn.title = on ? 'Hiện menu' : 'Ẩn menu'; };
    apply(ls.get('admin_side_collapsed', '0') === '1');
    btn.addEventListener('click', () => { const on = !document.body.classList.contains('side-collapsed'); apply(on); ls.set('admin_side_collapsed', on ? '1' : '0'); });
  })();
  $('#menuToggle').addEventListener('click', () => { const s = $('.sidebar'); if (s) s.classList.toggle('open'); });
  const brand = $('#brandHome'); if (brand) brand.addEventListener('click', () => { location.href = '/admin'; });
  const logout = $('#logoutBtn');
  if (logout) logout.addEventListener('click', async () => { try { await api('/api/auth/logout', { body: {} }); } catch (e) { /* */ } location.href = '/'; });
  // Ẩn mục menu theo vai trò — đồng bộ với MENU_ROLES trong admin.js.
  const MENU_ROLES = {
    dashboard: ['admin', 'manager', 'viewer', 'developer'], devices: ['admin', 'manager'], customers: ['admin', 'manager'],
    live: ['admin', 'manager', 'viewer'], controlall: ['admin', 'manager'], viewer: ['admin', 'manager', 'viewer'],
    logs: ['admin', 'manager', 'viewer'], api: ['admin', 'developer'], settings: ['admin'], regsetting: ['admin'],
    luafiles: ['admin'], account: ['admin', 'manager', 'viewer', 'developer'],
  };
  api('/api/auth/me').then((j) => {
    const a = j.user || j.admin || {};                  // /api/auth/me trả { ok, user: { username, role } }
    $('#whoami').textContent = a.username || '—';
    if (!a.role) return;                                 // không rõ vai trò -> không ẩn gì
    $$('#menu .nav-link[data-page]').forEach((el) => { const r = MENU_ROLES[el.dataset.page]; el.classList.toggle('d-none', !!r && !r.includes(a.role)); });
  }).catch(() => {});

  /* ================= TABS ================= */
  let tab = ls.get('dp_tab', 'devices');
  function showTab(t) {
    tab = t;
    $$('.dp-tabs .nav-link').forEach((b) => b.classList.toggle('active', b.dataset.tab === t));
    $$('.dp-pane').forEach((p) => p.classList.toggle('d-none', p.id !== 'tab-' + t));
    ls.set('dp_tab', t);
    refresh();
  }
  $$('.dp-tabs .nav-link').forEach((b) => { b.onclick = () => showTab(b.dataset.tab); });

  /* ================= DEVICES + NHÓM CONTROL ALL ================= */
  let devices = [];
  let proxies = [];
  let groups = { groups: [], ungrouped: { total: 0, online: 0 } };
  let curGroup = ls.get('dp_group', '');            // '' = tất cả · '__none__' = chưa có nhóm · tên nhóm
  const selected = new Set();

  function renderGroups() {
    const chip = (val, label, g) => `<button class="dp-gchip ${curGroup === val ? 'active' : ''}" data-g="${esc(val)}">${esc(label)}${g ? `<span class="n">${g.online}/${g.total}</span>` : ''}</button>`;
    const all = { online: devices.filter((d) => d.status === 'online').length, total: devices.length };
    $('#grpBar').innerHTML = chip('', 'Tất cả', all)
      + groups.groups.map((g) => chip(g.name, g.name, g)).join('')
      + (groups.ungrouped.total ? chip('__none__', 'Chưa có nhóm', groups.ungrouped) : '');
  }
  $('#grpBar').addEventListener('click', (e) => {
    const c = e.target.closest('[data-g]'); if (!c) return;
    curGroup = c.dataset.g; ls.set('dp_group', curGroup);
    selected.clear(); $('#devAll').checked = false;
    renderGroups(); renderDevices();
  });

  function taskCell(t) {
    if (!t) return '<span class="text-secondary">—</span>';
    const msg = t.status === 'SUCCESS' ? (t.result && t.result.message) : (t.error || '');
    return `<span class="badge text-bg-${TASK_CLS[t.status] || 'secondary'}">${esc(t.status)}</span>
      <div class="small text-secondary text-truncate" style="max-width:260px" title="${esc(msg)}">${esc(fmt(t.updatedAt))}${msg ? ' · ' + esc(msg) : ''}</div>`;
  }

  function visibleDevices() {
    const q = $('#devQ').value.trim().toLowerCase();
    const f = $('#devFilter').value;
    return devices.filter((d) => {
      if (curGroup === '__none__' ? d.group : (curGroup && d.group !== curGroup)) return false;
      if (q && !(`${d.displayName} ${d.name} ${d.host} ${d.slug}`.toLowerCase().includes(q))) return false;
      if (f === 'online' && d.status !== 'online') return false;
      if (f === 'offline' && d.status === 'online') return false;
      if (f === 'noproxy' && d.assignment) return false;
      if (f === 'hasproxy' && !d.assignment) return false;
      if (f === 'failed' && !(d.lastTask && ['FAILED', 'TIMEOUT'].includes(d.lastTask.status))) return false;
      return true;
    }).sort((a, b) => {
      const w = (d) => (d.assignment ? 2 : 0) + (d.lastTask ? 1 : 0);
      return w(b) - w(a) || a.id - b.id;
    });
  }

  function renderDevices() {
    const rows = visibleDevices();
    $('#devBody').innerHTML = rows.map((d) => {
      const a = d.assignment;
      const t = d.lastTask;
      const canRetry = t && ['FAILED', 'TIMEOUT'].includes(t.status);
      return `<tr>
        <td><input type="checkbox" class="form-check-input dsel" data-id="${d.id}" ${selected.has(d.id) ? 'checked' : ''}></td>
        <td><div class="fw-semibold">${esc(d.displayName)}</div><small class="text-secondary mono">${esc(d.host)}</small>${d.agentCapable ? '' : ' <small class="text-warning">· không phải XTouch</small>'}</td>
        <td>${d.group ? `<span class="dp-gtag">${esc(d.group)}</span>` : '<span class="text-secondary">—</span>'}</td>
        <td><span class="badge ${d.status === 'online' ? 'badge-on' : 'badge-off'}">${esc(d.status)}</span></td>
        <td>${a && a.proxy ? `<span class="mono small">${esc(a.proxy.display)}</span>` : '<span class="text-secondary">None</span>'}</td>
        <td>${a ? esc(APP_NAME[a.app] || a.app) : '<span class="text-secondary">None</span>'}</td>
        <td>${taskCell(t)}</td>
        <td class="text-end text-nowrap">
          ${canRetry ? `<button class="btn btn-sm btn-outline-warning icon" data-retry="${esc(t.taskId)}" title="Retry"><i class="bi bi-arrow-repeat"></i></button>` : ''}
          <button class="btn btn-sm btn-outline-info" data-manage="${d.id}">${a ? 'Manage' : 'Assign'}</button>
        </td></tr>`;
    }).join('') || '<tr><td colspan="8"><div class="state-box"><i class="bi bi-inbox"></i><div class="state-title">Không có device</div></div></td></tr>';
    $('#selCount').textContent = `${selected.size} chọn · ${rows.length} máy`;
  }

  async function loadDevices() {
    const [j, g] = await Promise.all([api('/devices'), api('/groups').catch(() => null)]);
    devices = j.devices;
    if (g) groups = g;
    if (curGroup && curGroup !== '__none__' && !groups.groups.some((x) => x.name === curGroup)) { curGroup = ''; ls.set('dp_group', ''); }
    for (const id of Array.from(selected)) if (!devices.find((d) => d.id === id)) selected.delete(id);
    renderGroups(); renderDevices(); fillDeviceSelects();
  }
  function fillDeviceSelects() {
    const opts = devices.map((d) => `<option value="${d.id}">${esc(d.displayName)} (${esc(d.host)})${d.group ? ' · ' + esc(d.group) : ''}</option>`).join('');
    const tk = $('#tkDevice'); const cur = tk.value; tk.innerHTML = '<option value="">Mọi device</option>' + opts; tk.value = cur;
    const ag = $('#agDev'); const c2 = ag.value; ag.innerHTML = opts; if (c2) ag.value = c2;
  }

  $('#devQ').oninput = renderDevices;
  $('#devFilter').onchange = renderDevices;
  const syncSel = () => { $('#selCount').textContent = `${selected.size} chọn · ${visibleDevices().length} máy`; };
  $('#devAll').onchange = (e) => {
    $$('.dsel').forEach((c) => { c.checked = e.target.checked; const id = Number(c.dataset.id); if (c.checked) selected.add(id); else selected.delete(id); });
    syncSel();
  };
  $('#selGroup').onclick = () => { visibleDevices().forEach((d) => selected.add(d.id)); renderDevices(); };
  $('#devBody').addEventListener('change', (e) => {
    if (!e.target.classList.contains('dsel')) return;
    const id = Number(e.target.dataset.id);
    if (e.target.checked) selected.add(id); else selected.delete(id);
    syncSel();
  });
  $('#devBody').addEventListener('click', guard(async (e) => {
    const m = e.target.closest('[data-manage]'); if (m) return openManage(Number(m.dataset.manage));
    const r = e.target.closest('[data-retry]');
    if (r) { await api('/task/retry', { body: { taskId: r.dataset.retry } }); toast('Đã tạo lại task'); await loadDevices(); }
  }));

  /** Đích thao tác hàng loạt: máy đã tick; nếu chưa tick mà đang lọc 1 nhóm -> cả nhóm (hỏi xác nhận). */
  async function bulkTarget(action) {
    if (selected.size) return { deviceIds: Array.from(selected) };
    if (curGroup) {
      const label = curGroup === '__none__' ? 'các máy CHƯA có nhóm' : `nhóm "${curGroup}"`;
      const n = devices.filter((d) => (curGroup === '__none__' ? !d.group : d.group === curGroup)).length;
      if (!(await askConfirm({ title: `${action}?`, subject: `TOÀN BỘ ${label} (${n} máy)`, message: 'Áp dụng cho mọi máy trong nhóm đang lọc.', confirmText: action, danger: false, icon: 'bi-collection' }))) return null;
      return { group: curGroup };
    }
    throw new Error('Chưa chọn device (tick máy, hoặc chọn 1 nhóm Control All).');
  }
  $('#bulkAssign').onclick = guard(async () => {
    const t = await bulkTarget('Gán proxy tự động'); if (!t) return;
    const j = await api('/assign', { body: { ...t, app: $('#bulkApp').value, auto: true } });
    summarize(j.results); await loadDevices();
  });
  $('#bulkTask').onclick = guard(async () => {
    const t = await bulkTarget('Gửi task Add Proxy'); if (!t) return;
    const j = await api('/task/create', { body: t });
    summarize(j.results); await loadDevices();
  });
  $('#bulkUnassign').onclick = guard(async () => {
    const t = await bulkTarget('Gỡ proxy'); if (!t) return;
    if (t.deviceIds && !(await askConfirm({ title: 'Gỡ proxy?', subject: `${t.deviceIds.length} device đã chọn`, message: 'Chỉ gỡ gán trên server — KHÔNG xoá proxy trong app trên phone.', confirmText: 'Gỡ proxy', confirmIcon: 'bi-x-circle' }))) return;
    const j = await api('/unassign', { body: t });
    summarize(j.results); await loadDevices();
  });

  /* ---- Manage modal ---- */
  let mgDev = null;
  const mManage = new bootstrap.Modal($('#mManage'));
  async function openManage(id) {
    mgDev = devices.find((d) => d.id === id);
    if (!mgDev) return;
    const pl = await api('/list');
    proxies = pl.proxies;
    const a = mgDev.assignment;
    $('#mgTitle').textContent = mgDev.displayName;
    $('#mgInfo').innerHTML = `<span class="badge ${mgDev.status === 'online' ? 'badge-on' : 'badge-off'}">${esc(mgDev.status)}</span> <span class="mono">${esc(mgDev.host)}</span>${mgDev.group ? ` · nhóm <b>${esc(mgDev.group)}</b>` : ''}`
      + (a && a.proxy ? `<br>Proxy hiện tại: <span class="mono">${esc(a.proxy.display)}</span> → ${esc(APP_NAME[a.app])}` : '<br>Chưa gán proxy.');
    $('#mgApp').value = a ? a.app : $('#bulkApp').value;
    const avail = proxies.filter((p) => (p.status === 'AVAILABLE' && !p.assignedTo) || (a && a.proxy && p.id === a.proxy.id));
    $('#mgProxy').innerHTML = avail.map((p) => `<option value="${p.id}" ${a && a.proxy && p.id === a.proxy.id ? 'selected' : ''}>#${p.id} ${esc(p.display)}${p.label ? ' · ' + esc(p.label) : ''}</option>`).join('')
      || '<option value="">(Không còn proxy AVAILABLE)</option>';
    $('#mgNote').textContent = 'Chỉ hiện proxy AVAILABLE chưa gán cho device khác (chống gán trùng). SOCKS4 không dùng được cho cả 2 app.';
    await loadMgTasks();
    mManage.show();
  }
  async function loadMgTasks() {
    const j = await api('/task/list?deviceId=' + mgDev.id + '&limit=20');
    $('#mgTasks').innerHTML = j.tasks.map((t) => `<div class="dp-log-row d-flex flex-wrap gap-2 align-items-center">
      <span class="badge text-bg-${TASK_CLS[t.status]}">${t.status}</span><span>${esc(fmt(t.createdAt))}</span><span>${esc(APP_NAME[t.app])}</span>
      <span class="mono">${esc(t.proxy)}</span><span class="text-secondary flex-grow-1">${esc((t.result && t.result.message) || t.error || '')}</span>
      <a href="#" data-log="${esc(t.taskId)}">Log</a></div>`).join('') || '<span class="text-secondary">Chưa có task.</span>';
  }
  $('#mgTasks').addEventListener('click', (e) => { const l = e.target.closest('[data-log]'); if (l) { e.preventDefault(); openLog(l.dataset.log); } });
  $('#mgAssign').onclick = guard(async () => {
    const pid = Number($('#mgProxy').value); if (!pid) throw new Error('Chưa chọn proxy.');
    const j = await api('/assign', { body: { deviceIds: [mgDev.id], proxyId: pid, app: $('#mgApp').value, replace: true } });
    if (!j.results[0].ok) throw new Error(j.results[0].error);
    toast('Đã gán proxy'); await loadDevices(); openManage(mgDev.id);
  });
  $('#mgTask').onclick = guard(async () => {
    const j = await api('/task/create', { body: { deviceIds: [mgDev.id] } });
    const r = j.results[0]; if (!r.ok) throw new Error(r.error);
    toast(r.deviceOnline ? 'Đã tạo task — đang chờ phone' : 'Device offline — task được giữ lại, tự gửi khi online');
    await loadDevices(); await loadMgTasks();
  });
  $('#mgUnassign').onclick = guard(async () => {
    if (!(await askConfirm({ title: 'Gỡ proxy khỏi device này?', subject: mgDev ? `#${mgDev.id} ${mgDev.name || ''}` : '', message: 'Chỉ gỡ gán trên server — KHÔNG xoá proxy trong app trên phone.', confirmText: 'Gỡ proxy', confirmIcon: 'bi-x-circle' }))) return;
    const j = await api('/unassign', { body: { deviceIds: [mgDev.id] } });
    if (!j.results[0].ok) throw new Error(j.results[0].error);
    toast('Đã gỡ'); await loadDevices(); openManage(mgDev.id);
  });

  /* ================= PROXIES ================= */
  const pxSel = new Set();
  async function loadProxies() {
    const qs = new URLSearchParams({ q: $('#pxQ').value.trim(), status: $('#pxStatus').value, protocol: $('#pxProto').value });
    const j = await api('/list?' + qs);
    proxies = j.proxies;
    const s = j.stats;
    $('#pxStats').innerHTML = [['', 'Tổng', s.total, 'text-info'], ['AVAILABLE', 'Available', s.AVAILABLE, 'text-success'], ['ASSIGNED', 'Assigned', s.ASSIGNED, 'text-primary'], ['USED', 'Used', s.USED, 'text-info'], ['ERROR', 'Error', s.ERROR, 'text-danger']]
      .map(([k, l, n, cls]) => `<div class="col-4 col-md"><div class="stat dp-stat-btn" data-st="${k}"><div class="val ${cls}">${n || 0}</div><div class="lbl">${l}</div></div></div>`).join('');
    $('#pxBody').innerHTML = proxies.map((p) => `<tr>
      <td><input type="checkbox" class="form-check-input psel" data-id="${p.id}" ${pxSel.has(p.id) ? 'checked' : ''}></td>
      <td class="text-secondary">${p.id}</td>
      <td><span class="badge text-bg-secondary">${esc(p.protocol.toUpperCase())}</span> <span class="mono">${esc(p.host)}:${p.port}</span></td>
      <td>${p.hasAuth ? `<i class="bi bi-lock-fill text-warning"></i> <small>${esc(p.username)}</small> <span class="text-secondary">/ ••••</span>` : '<span class="text-secondary">Không</span>'}</td>
      <td>${esc(p.label)}</td>
      <td><b class="st-${p.status}">${p.status}</b>${p.lastError ? `<div class="small text-danger text-truncate" style="max-width:220px" title="${esc(p.lastError)}">${esc(p.lastError)}</div>` : ''}</td>
      <td>${p.assignedTo ? `${esc(p.assignedTo.deviceName || '#' + p.assignedTo.deviceId)} · ${esc(APP_NAME[p.assignedTo.app])}` : '<span class="text-secondary">—</span>'}</td>
      <td class="small">${p.lastCheckAt ? `${esc(fmt(p.lastCheckAt))}${p.lastCheckIp ? '<br>IP ' + esc(p.lastCheckIp) : ''}` : '<span class="text-secondary">—</span>'}</td>
      <td class="text-end text-nowrap">
        <button class="btn btn-sm btn-outline-success icon" data-check="${p.id}" title="Kiểm tra từ server"><i class="bi bi-activity"></i></button>
        <button class="btn btn-sm btn-outline-primary icon" data-edit="${p.id}" title="Sửa"><i class="bi bi-pencil"></i></button>
        <button class="btn btn-sm btn-outline-danger icon" data-del="${p.id}" title="Xoá"><i class="bi bi-trash"></i></button>
      </td></tr>`).join('') || '<tr><td colspan="9"><div class="state-box"><i class="bi bi-inbox"></i><div class="state-title">Chưa có proxy</div></div></td></tr>';
  }
  let pxTimer = null;
  $('#pxQ').oninput = () => { clearTimeout(pxTimer); pxTimer = setTimeout(guard(loadProxies), 300); };
  $('#pxStatus').onchange = guard(loadProxies);
  $('#pxProto').onchange = guard(loadProxies);
  $('#pxStats').addEventListener('click', (e) => { const s = e.target.closest('[data-st]'); if (s) { $('#pxStatus').value = s.dataset.st; guard(loadProxies)(); } });
  $('#pxAll').onchange = (e) => { $$('.psel').forEach((c) => { c.checked = e.target.checked; const id = Number(c.dataset.id); if (c.checked) pxSel.add(id); else pxSel.delete(id); }); };
  $('#pxBody').addEventListener('change', (e) => { if (e.target.classList.contains('psel')) { const id = Number(e.target.dataset.id); if (e.target.checked) pxSel.add(id); else pxSel.delete(id); } });
  $('#pxBody').addEventListener('click', guard(async (e) => {
    const c = e.target.closest('[data-check]');
    if (c) {
      c.disabled = true;
      try {
        const j = await api('/proxy/check', { body: { id: Number(c.dataset.check) } });
        toast(j.check.ok ? `Proxy OK — IP ${j.check.ip} (${j.check.ms}ms)` : `Proxy lỗi: ${j.check.error}`, j.check.ok ? 'success' : 'danger');
      } finally { c.disabled = false; }
      return loadProxies();
    }
    const ed = e.target.closest('[data-edit]'); if (ed) return openEdit(Number(ed.dataset.edit));
    const d = e.target.closest('[data-del]');
    if (d) { if (!(await askConfirm({ title: 'Xoá proxy?', subject: 'Proxy #' + d.dataset.del, message: 'Proxy đang gán cho máy hoặc có task đang chạy sẽ được giữ lại.', confirmText: 'Xoá', confirmIcon: 'bi-trash3' }))) return; await delProxies([Number(d.dataset.del)]); }
  }));
  async function delProxies(ids) {
    const j = await api('/proxy/delete', { body: { ids } });
    toast(`Đã xoá ${j.deleted}${j.blocked.length ? ` · không xoá ${j.blocked.length}: ${j.blocked.map((b) => '#' + b.id + ' ' + b.reason).join('; ')}` : ''}`, j.blocked.length ? 'warning' : 'success');
    ids.forEach((i) => pxSel.delete(i));
    await loadProxies();
  }
  $('#pxDelSel').onclick = guard(async () => { if (!pxSel.size) throw new Error('Chưa chọn proxy.'); if (!(await askConfirm({ title: 'Xoá proxy đã chọn?', subject: `${pxSel.size} proxy`, message: 'Proxy đang gán cho máy hoặc có task đang chạy sẽ được giữ lại.', confirmText: 'Xoá', confirmIcon: 'bi-trash3' }))) return; await delProxies(Array.from(pxSel)); });

  $('#impFile').onchange = (e) => {
    const f = e.target.files[0]; if (!f) return;
    if (f.size > 2 * 1024 * 1024) { toast('File quá lớn (tối đa 2MB)', 'danger'); return; }
    const rd = new FileReader();
    rd.onload = () => { $('#impText').value = String(rd.result || ''); };
    rd.readAsText(f);
  };
  $('#impBtn').onclick = guard(async () => {
    const text = $('#impText').value;
    if (!text.trim()) throw new Error('Chưa nhập proxy.');
    const j = await api('/import', { body: { text, defaultProtocol: $('#impProto').value, label: $('#impLabel').value } });
    const r = j.result;
    $('#impResult').innerHTML = `<div class="text-success">Đã thêm <b>${r.added}</b>/${r.total} dòng.</div>`
      + (r.duplicates.length ? `<div class="text-warning">Trùng ${r.duplicates.length}: ${r.duplicates.slice(0, 20).map((d) => `dòng ${d.line} (${esc(d.proxy)} — ${esc(d.reason)})`).join('; ')}</div>` : '')
      + (r.invalid.length ? `<div class="text-danger">Sai định dạng ${r.invalid.length}: ${r.invalid.slice(0, 20).map((d) => `dòng ${d.line}: ${esc(d.error)}`).join('; ')}</div>` : '');
    if (r.added) { $('#impText').value = ''; $('#impFile').value = ''; }
    await loadProxies();
  });

  let edId = null;
  const mEdit = new bootstrap.Modal($('#mEdit'));
  function openEdit(id) {
    const p = proxies.find((x) => x.id === id); if (!p) return;
    edId = id;
    $('#edId').textContent = '#' + id;
    $('#edProto').value = p.protocol; $('#edStatus').value = p.status; $('#edHost').value = p.host; $('#edPort').value = p.port;
    $('#edUser').value = p.username; $('#edPass').value = ''; $('#edLabel').value = p.label; $('#edClear').checked = false;
    mEdit.show();
  }
  $('#edSave').onclick = guard(async () => {
    await api('/proxy/update', { body: { id: edId, protocol: $('#edProto').value, status: $('#edStatus').value, host: $('#edHost').value.trim(), port: Number($('#edPort').value), username: $('#edUser').value.trim(), password: $('#edPass').value, label: $('#edLabel').value, clearAuth: $('#edClear').checked } });
    mEdit.hide(); toast('Đã lưu'); await loadProxies();
  });

  /* ================= TASKS ================= */
  async function loadTasks() {
    const qs = new URLSearchParams({ status: $('#tkStatus').value, deviceId: $('#tkDevice').value, limit: 300 });
    const j = await api('/task/list?' + qs);
    const nm = (t) => { const d = devices.find((x) => x.id === t.deviceId); return d ? d.displayName : (t.deviceName || '#' + t.deviceId); };
    $('#tkBody').innerHTML = j.tasks.map((t) => `<tr>
      <td class="small text-nowrap">${esc(fmt(t.createdAt))}</td>
      <td>${esc(nm(t))}</td>
      <td>${esc(APP_NAME[t.app])}</td>
      <td class="mono small">${esc(t.proxy)}</td>
      <td><span class="badge text-bg-${TASK_CLS[t.status]}">${t.status}</span></td>
      <td>${t.attempts}/${t.maxAttempts}</td>
      <td class="dp-table-cell-wrap small">${t.errorCode ? `<b>[${esc(t.errorCode)}]</b> ` : ''}${esc((t.result && t.result.message) || t.error || '')}</td>
      <td class="text-end text-nowrap">
        ${['FAILED', 'TIMEOUT', 'CANCELLED'].includes(t.status) ? `<button class="btn btn-sm btn-outline-warning icon" data-retry="${esc(t.taskId)}" title="Retry"><i class="bi bi-arrow-repeat"></i></button>` : ''}
        ${['PENDING', 'DISPATCHED'].includes(t.status) ? `<button class="btn btn-sm btn-outline-secondary icon" data-cancel="${esc(t.taskId)}" title="Huỷ"><i class="bi bi-x-lg"></i></button>` : ''}
        <button class="btn btn-sm btn-outline-info" data-log="${esc(t.taskId)}">Log</button>
      </td></tr>`).join('') || '<tr><td colspan="8"><div class="state-box"><i class="bi bi-inbox"></i><div class="state-title">Chưa có task</div></div></td></tr>';
  }
  $('#tkStatus').onchange = guard(loadTasks);
  $('#tkDevice').onchange = guard(loadTasks);
  $('#tkReload').onclick = guard(loadTasks);
  $('#tkBody').addEventListener('click', guard(async (e) => {
    const r = e.target.closest('[data-retry]'); if (r) { await api('/task/retry', { body: { taskId: r.dataset.retry } }); toast('Đã tạo lại task'); return loadTasks(); }
    const c = e.target.closest('[data-cancel]'); if (c) { await api('/task/cancel', { body: { taskId: c.dataset.cancel } }); toast('Đã huỷ'); return loadTasks(); }
    const l = e.target.closest('[data-log]'); if (l) openLog(l.dataset.log);
  }));

  const mLog = new bootstrap.Modal($('#mLog'));
  async function openLog(taskId) {
    const [j, s] = await Promise.all([api('/task/logs?taskId=' + encodeURIComponent(taskId)), api('/task/status/' + encodeURIComponent(taskId))]);
    $('#lgTitle').textContent = 'Task ' + taskId;
    const det = s.task.result ? `<pre class="small p-2 rounded card-glass">${esc(JSON.stringify(s.task.result, null, 2))}</pre>` : '';
    $('#lgBody').innerHTML = det + j.logs.map((l) => `<div class="dp-log-row ${l.level}">${esc(fmt(l.ts))} [${esc(l.event)}] ${esc(l.message)}</div>`).join('');
    mLog.show();
  }

  /* ================= SETTINGS ================= */
  async function loadSettings() {
    const j = await api('/settings'); const s = j.settings;
    $('#stUrl').value = s.serverUrl; $('#stEff').textContent = s.effectiveServerUrl;
    $('#stMax').value = s.maxAttempts; $('#stDisp').value = s.dispatchTimeoutSec; $('#stRun').value = s.runTimeoutSec;
    $('#stTo').value = s.requestTimeoutSec; $('#stPoll').value = s.pollSeconds; $('#stEn').checked = s.dispatchEnabled === '1';
    $('#stSrClear').checked = s.srClearBefore === '1'; $('#stSrSel').checked = s.srSelectMain === '1';
    if (!devices.length) await loadDevices();
  }
  $('#stSave').onclick = guard(async () => {
    await api('/settings', { body: { serverUrl: $('#stUrl').value.trim(), maxAttempts: Number($('#stMax').value), dispatchTimeoutSec: Number($('#stDisp').value), runTimeoutSec: Number($('#stRun').value), requestTimeoutSec: Number($('#stTo').value), pollSeconds: Number($('#stPoll').value), dispatchEnabled: $('#stEn').checked, srClearBefore: $('#stSrClear').checked, srSelectMain: $('#stSrSel').checked } });
    toast('Đã lưu cài đặt'); loadSettings();
  });
  const dl = (mode) => { const id = $('#agDev').value; if (!id) return toast('Chọn device', 'danger'); location.href = `/api/device-proxy/agent/${encodeURIComponent(id)}?mode=${mode}`; };
  $('#agOne').onclick = () => dl('ONESHOT');
  $('#agLoop').onclick = () => dl('LOOP');
  $('#agTok').onclick = guard(async () => {
    if (!(await askConfirm({ title: 'Tạo lại Device Token?', subject: $('#agDev').selectedOptions[0] ? $('#agDev').selectedOptions[0].textContent : '', message: 'Token cũ ngừng hoạt động ngay — Agent LOOP đã cài trên máy đó phải tải lại.', confirmText: 'Tạo lại', confirmIcon: 'bi-key' }))) return;
    await api('/device-token/regenerate', { body: { deviceId: Number($('#agDev').value) } }); toast('Đã tạo lại Device Token');
  });

  /* ================= refresh ================= */
  async function refresh() {
    try {
      if (tab === 'devices') await loadDevices();
      else if (tab === 'proxies') await loadProxies();
      else if (tab === 'tasks') { if (!devices.length) await loadDevices(); await loadTasks(); }
      else if (tab === 'settings') await loadSettings();
    } catch (e) { toast(e.message, 'danger'); }
  }
  // Tự cập nhật khi đang có task chạy (Dashboard luôn đúng trạng thái).
  setInterval(() => {
    if (document.hidden) return;
    const active = devices.some((d) => d.lastTask && ['PENDING', 'DISPATCHED', 'RUNNING'].includes(d.lastTask.status));
    if (tab === 'devices' && (active || Date.now() % 20000 < 4000)) loadDevices().catch(() => {});
    if (tab === 'tasks') loadTasks().catch(() => {});
  }, 4000);

  showTab(tab);
})();
