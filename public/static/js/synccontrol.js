/* synccontrol.js — ĐIỀU KHIỂN ĐỒNG BỘ / TRỰC TIẾP kiểu XXTouch LAN control (群控/局域网控制).
 * Layout console: PANEL THIẾT BỊ bên trái (preview nhỏ + tên/IP + trạng thái) · MÀN MASTER lớn ở giữa.
 * Thao tác trên master -> toạ độ chuẩn hoá 0..1 BROADCAST tới kênh RC của TẤT CẢ máy đã chọn.
 * Tái dùng đúng giao thức viewer (norm-touch/wheel/home/heart). Xuất: window.openSyncControl(devices).
 */
(function () {
  'use strict';
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  function getCookie(n) { var m = document.cookie.match(new RegExp('(?:^|; )' + n + '=([^;]*)')); return m ? decodeURIComponent(m[1]) : ''; }
  function toast(msg, t) { if (window.toast) window.toast(msg, t); }
  /* Hỏi xác nhận cho lệnh nguy hiểm — dùng hộp thoại riêng của app (đẹp, đồng bộ),
     admin.js mở nó ra window. Không có (file chưa nạp xong) thì mới đành dùng của trình duyệt. */
  function askRun(danger, commandId, target) {
    if (!danger) return Promise.resolve(true);
    if (window.confirmDialog) {
      return window.confirmDialog({
        title: 'Chạy lệnh này?', subject: commandId + '  ·  ' + target,
        message: 'Đây là lệnh có ảnh hưởng lớn tới thiết bị, kiểm tra lại trước khi chạy.',
        confirmText: 'Chạy lệnh', confirmIcon: 'bi-play-fill', danger: true,
      });
    }
    // Không có hộp thoại riêng -> CHẶN lệnh nguy hiểm, tuyệt đối không rơi về hộp thoại của trình duyệt
    toast('Chưa sẵn sàng, thử lại sau giây lát', 'warn');
    return Promise.resolve(false);
  }

  /* ---- XOAY MÀN dùng CHUNG cho lưới & cửa sổ nổi (nhớ theo từng máy) — giống phone farm ----
   * Góc HIỂN THỊ 0/90/180/270. Ảnh phone luôn dọc gốc; đây chỉ xoay CÁCH HIỂN THỊ + map ngược cảm ứng. */
  var rotMap = {};
  function rotGet(id) { id = String(id); if (rotMap[id] == null) { var v = 0; try { v = (parseInt(localStorage.getItem('gc_rot_' + id), 10) || 0) % 360; } catch (e) {} rotMap[id] = v; } return rotMap[id]; }
  function rotSet(id, deg) { id = String(id); deg = ((deg % 360) + 360) % 360; rotMap[id] = deg; try { localStorage.setItem('gc_rot_' + id, String(deg)); } catch (e) {} return deg; }
  // Áp góc xoay lên 1 cặp wrap/img: xoay ảnh + đổi khung (ngang/dọc) sao cho PHỦ KÍN, không méo.
  function rotApply(wrap, img, natW, natH, rot) {
    if (!wrap || !img || !natW || !natH) return;
    if (rot === 90 || rot === 270) {
      wrap.style.aspectRatio = natH + '/' + natW;                         // khung NGANG
      var bw = wrap.clientWidth || 1, bh = bw * natW / natH;              // cao = rộng × (W/H)
      img.style.position = 'absolute'; img.style.left = '50%'; img.style.top = '50%';
      img.style.width = bh + 'px'; img.style.height = bw + 'px';          // ảnh dọc (bh×bw) xoay 90° -> phủ kín khung ngang
      img.style.transform = 'translate(-50%,-50%) rotate(' + rot + 'deg)';
    } else {
      wrap.style.aspectRatio = natW + '/' + natH;                         // khung DỌC gốc
      img.style.position = ''; img.style.left = ''; img.style.top = '';
      img.style.width = ''; img.style.height = '';
      img.style.transform = rot ? 'rotate(' + rot + 'deg)' : '';
    }
  }
  window.gcRot = { get: rotGet, set: rotSet, next: function (id) { return rotSet(id, rotGet(id) + 90); }, apply: rotApply };

  window.openSyncControl = async function (devices) {
    if (!devices || !devices.length) return;

    // 1) Xin TOKEN điều khiển cho tất cả máy
    var resp = null;
    try {
      resp = await fetch('/api/device/connect-tokens', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'x-csrf-token': getCookie('csrf_token') },
        body: JSON.stringify({ ids: devices.map(function (d) { return d.id; }) }),
      }).then(function (r) { return r.json(); });
    } catch (e) {}
    if (!resp || !resp.ok || !(resp.devices || []).length) { toast('Không lấy được quyền điều khiển', 'err'); return; }
    var conns = resp.devices.map(function (d) { return { id: d.id, slug: d.slug, name: d.name, token: d.token, ws: null, ready: false, heart: null, recon: null, dead: false }; });
    var master = 0;
    var single = conns.length <= 1;

    // 2) Overlay (console)
    var ov = document.createElement('div');
    ov.className = 'sync-ov' + (single ? ' sc-single' : '');
    var titleHtml = single
      ? '<i class="bi bi-controller"></i> Điều khiển trực tiếp <span class="sc-mn2">' + esc(conns[0].name) + '</span>'
      : '<i class="bi bi-diagram-3"></i> Điều khiển đồng bộ <span class="sc-badge-n">' + conns.length + ' máy</span>';
    var hintHtml = single ? 'Chạm / vuốt / cuộn để điều khiển · chuột phải = Home'
      : 'Thao tác trên màn MASTER → tất cả máy làm y hệt · chuột phải = Home';
    ov.innerHTML =
      '<div class="sync-bar">' +
        '<span class="sync-title">' + titleHtml + '</span>' +
        '<span class="sc-ready"><span class="sc-ready-dot"></span><span class="sc-ready-txt">đang kết nối…</span></span>' +
        '<div class="ms-auto d-flex align-items-center gap-2">' +
          '<button class="btn btn-sm sc-home"><i class="bi bi-house-door"></i> Home tất cả</button>' +
          '<button class="btn btn-sm sc-exit"><i class="bi bi-x-lg"></i></button>' +
        '</div>' +
      '</div>' +
      '<div class="sync-body">' +
        '<div class="sync-side">' +
          '<div class="sync-side-h"><i class="bi bi-phone"></i> Thiết bị <span class="sc-count2">' + conns.length + '</span></div>' +
          '<div class="sync-devlist sc-devlist"></div>' +
        '</div>' +
        '<div class="sync-master">' +
          '<div class="sync-shot-wrap sc-master-wrap"><img class="sc-master-img" alt="master"><div class="live-off"><span class="spinner-border text-info"></span></div>' +
            '<div class="sc-master-tag"><i class="bi bi-controller"></i> <b class="sc-mn"></b></div></div>' +
          '<div class="sc-hint"><i class="bi bi-hand-index-thumb"></i> ' + hintHtml + '</div>' +
        '</div>' +
      '</div>';
    document.body.appendChild(ov);

    var masterImg = ov.querySelector('.sc-master-img');
    var masterWrap = ov.querySelector('.sc-master-wrap');
    var devlist = ov.querySelector('.sc-devlist');

    function subHtml(c) { return '<span class="sc-dot ' + (c.ready ? 'on' : 'off') + '"></span> ' + (c.ready ? 'sẵn sàng' : 'kết nối…'); }
    function renderDevList() {
      devlist.innerHTML = conns.map(function (c, i) {
        return '<div class="sync-dev' + (i === master ? ' is-master' : '') + '" data-i="' + i + '" title="Bấm để điều khiển máy này (master)">' +
          '<div class="sync-dev-thumb"><img class="sc-thumb-img" data-id="' + c.id + '" alt=""></div>' +
          '<div class="sync-dev-info"><div class="sync-dev-name">' + esc(c.name) + '</div><div class="sync-dev-sub">' + subHtml(c) + '</div></div>' +
          (i === master ? '<span class="sync-dev-badge">MASTER</span>' : '') + '</div>';
      }).join('');
      var mn = ov.querySelector('.sc-mn'); if (mn) mn.textContent = conns[master] ? conns[master].name : '';
    }
    renderDevList();

    // 3) Kênh WS "RC" từng máy (spawn -> WS -> heartbeat -> reconnect)
    function wsUrl(c) { var sc = location.protocol === 'https:' ? 'wss' : 'ws'; return sc + '://' + location.host + '/view/' + encodeURIComponent(c.slug) + '/xscreen-ws?token=' + encodeURIComponent(c.token); }
    function updateStatus() {
      var n = conns.filter(function (c) { return c.ready; }).length;
      var txt = ov.querySelector('.sc-ready-txt'), dot = ov.querySelector('.sc-ready-dot');
      if (txt) txt.textContent = n + '/' + conns.length + ' sẵn sàng';
      if (dot) dot.className = 'sc-ready-dot ' + (n === conns.length ? 'on' : (n > 0 ? 'part' : 'off'));
      conns.forEach(function (c, i) { var row = devlist.querySelector('.sync-dev[data-i="' + i + '"]'); if (row) { var sub = row.querySelector('.sync-dev-sub'); if (sub) sub.innerHTML = subHtml(c); } });
    }
    // Máy không mở cổng WS điều khiển -> gửi chạm bằng HTTP (gom theo khung hình)
    function hFlush(c) {
      c.hq = c.hq || []; if (!c.hq.length || c.hbusy) return;
      var evs = c.hq.splice(0, 60); c.hbusy = true;
      fetch('/api/device/touch', { method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'x-csrf-token': getCookie('csrf_token') },
        body: JSON.stringify({ id: c.id, events: evs }) })
        .catch(function () {})
        .then(function () { c.hbusy = false; if (c.hq.length) hFlush(c); });
    }
    function hSend(c, o) {
      var m = o && o.mode;
      if (m !== 'home' && m !== 'norm-touch-down' && m !== 'norm-touch-move' && m !== 'norm-touch-up' && m !== 'norm-touch-tap') return;
      c.hq = c.hq || [];
      if (m === 'norm-touch-move' && c.hq.length > 24) { for (var i = c.hq.length - 1; i >= 0; i--) { if (c.hq[i].mode === 'norm-touch-move' && c.hq[i].finger === o.finger) { c.hq.splice(i, 1); break; } } }
      while (c.hq.length > 180) { var j2 = c.hq.findIndex(function (e) { return e.mode === 'norm-touch-move'; }); if (j2 < 0) break; c.hq.splice(j2, 1); }
      c.hq.push(o);
      if (!c.hraf) { c.hraf = true; requestAnimationFrame(function () { c.hraf = false; hFlush(c); }); }
    }
    function send(c, o) {
      if (c.httpTouch) { hSend(c, o); return; }
      if (c.ws && c.ready) { if ((o.mode === 'norm-touch-move' || o.mode === 'wheel') && c.ws.bufferedAmount > 8192) return; try { c.ws.send(JSON.stringify(o)); } catch (e) {} } } // nghẽn -> bỏ frame move cũ (giữ đồng bộ)
    function broadcast(o) { for (var i = 0; i < conns.length; i++) send(conns[i], o); }
    function spawnThenConnect(c) {
      fetch('/view/' + encodeURIComponent(c.slug) + '/xscreen/daemon_spawn?token=' + encodeURIComponent(c.token), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
        .catch(function () {}).finally(function () { if (!c.dead) setTimeout(function () { connectWS(c); }, 600); });
    }
    function connectWS(c) {
      if (c.dead) return;
      if (c.ws && (c.ws.readyState === 0 || c.ws.readyState === 1)) return;
      try { c.ws = new WebSocket(wsUrl(c), 'RC'); } catch (e) { scheduleRecon(c); return; }
      c.ws.onopen = function () { c.everOpen = true; c.httpTouch = false; c.wsFail = 0; c.ready = true; updateStatus(); if (c.heart) clearInterval(c.heart); c.heart = setInterval(function () { send(c, { mode: 'heart' }); }, 5000); };
      c.ws.onmessage = function (ev) { var m; try { m = JSON.parse(ev.data); } catch (e) { return; } if (m && m.mode === 'heart') send(c, { mode: 'heart' }); };
      c.ws.onclose = function () {
        var neverOpened = !c.everOpen;
        c.ready = false; if (c.heart) { clearInterval(c.heart); c.heart = null; }
        if (c.dead) { updateStatus(); return; }
        c.wsFail = (c.wsFail || 0) + 1;
        // Vẫn thử lại (mỗi lần thử = một lần bật lại dịch vụ màn hình -> ảnh nhanh hơn hẳn),
        // đồng thời bật tạm chạm-qua-HTTP để không mất điều khiển trong lúc chờ.
        if (neverOpened && c.wsFail >= 2) { c.httpTouch = true; c.ready = true; }
        updateStatus(); scheduleRecon(c);
      };
      c.ws.onerror = function () { try { c.ws.close(); } catch (e) {} };
    }
    function scheduleRecon(c) {
      if (c.recon || c.dead) return;
      var k = Math.min(c.wsFail || 1, 4);
      var delay = [1200, 1200, 2500, 5000, 10000][k] || 10000;
      c.recon = setTimeout(function () { c.recon = null; spawnThenConnect(c); }, delay);
    }
    conns.forEach(spawnThenConnect);

    // 4) Ảnh: master mượt (180ms), preview trong panel chậm (600ms). Endpoint admin (miễn rate-limit).
    var loopGen = 0;
    function loopImg(img, id, interval, wrap, g) {
      if (g !== loopGen || !document.body.contains(img)) return;
      var p = new Image();
      p.onload = function () {
        img.src = p.src;
        if (wrap && p.naturalWidth && p.naturalHeight) wrap.style.aspectRatio = p.naturalWidth + '/' + p.naturalHeight;
        var off = img.parentElement.querySelector('.live-off'); if (off) off.remove();
        if (g === loopGen) setTimeout(function () { loopImg(img, id, interval, wrap, g); }, interval);
      };
      p.onerror = function () { if (g === loopGen) setTimeout(function () { loopImg(img, id, interval, wrap, g); }, 800); };
      p.src = '/api/device/snapshot/' + id + '?ext=jpg&compress=0.4&zoom=0.6&t=' + Date.now();
    }
    function startLoops() {
      loopGen++; var g = loopGen;
      loopImg(masterImg, conns[master].id, 180, masterWrap, g);
      devlist.querySelectorAll('.sc-thumb-img').forEach(function (im) { loopImg(im, im.dataset.id, 600, im.parentElement, g); });
    }
    startLoops();

    // 5) Thao tác trên MASTER -> broadcast toạ độ chuẩn hoá
    // Toạ độ CHUẨN theo vùng ẢNH thật (đo trên <img>, trừ viền + letterbox object-fit:contain)
    function norm(cx, cy) {
      var r = masterImg.getBoundingClientRect(); if (!r.width || !r.height) return null;
      var iw = masterImg.naturalWidth, ih = masterImg.naturalHeight, bx = 0, by = 0, bw = r.width, bh = r.height;
      if (iw && ih) { var s = Math.min(r.width / iw, r.height / ih); bw = iw * s; bh = ih * s; bx = (r.width - bw) / 2; by = (r.height - bh) / 2; }
      return { nx: Math.min(1, Math.max(0, (cx - r.left - bx) / bw)), ny: Math.min(1, Math.max(0, (cy - r.top - by) / bh)) };
    }
    var pool = [], used = {};
    function acquire(id) { if (used[id] != null) return used[id]; for (var f = 1; f <= 28; f++) { if (pool.indexOf(f) < 0) { pool.push(f); used[id] = f; return f; } } return 1; }
    function release(id) { var f = used[id]; if (f != null) { pool.splice(pool.indexOf(f), 1); delete used[id]; } return f; }
    function touch(phase, n, finger) { if (!n) return; broadcast({ mode: 'norm-touch-' + phase, x: n.nx, y: n.ny, norm: true, finger: finger }); }
    var pend = {}, flushReq = false, lastFlush = 0;
    function queueMove(finger, n) { if (!n) return; pend[finger] = n; if (!flushReq) { flushReq = true; requestAnimationFrame(flushMoves); } }
    function flushMoves() {
      flushReq = false;
      if (conns.length > 1) { var t = (window.performance && performance.now) ? performance.now() : Date.now(); if (t - lastFlush < 45) { flushReq = true; requestAnimationFrame(flushMoves); return; } lastFlush = t; } // nhiều máy -> ghìm ~22fps (pend giữ vị trí mới nhất)
      for (var f in pend) { var n = pend[f]; broadcast({ mode: 'norm-touch-move', x: n.nx, y: n.ny, norm: true, finger: +f }); } pend = {};
    }

    var mouseDown = false;
    masterWrap.addEventListener('mousedown', function (e) { if (e.button !== 0) return; e.preventDefault(); mouseDown = true; touch('down', norm(e.clientX, e.clientY), acquire('m')); });
    function mmove(e) { if (mouseDown) queueMove(acquire('m'), norm(e.clientX, e.clientY)); }
    function mup(e) { if (mouseDown) { mouseDown = false; var f = release('m') || 1; delete pend[f]; touch('up', norm(e.clientX, e.clientY), f); } }
    window.addEventListener('mousemove', mmove);
    window.addEventListener('mouseup', mup);
    masterWrap.addEventListener('contextmenu', function (e) {
      e.preventDefault();
      // WS điều khiển (cổng 46968) nhiều máy không mở -> Home đi HTTP qua CommandManager
      var mgr = window.deviceCommandManager;
      var ids = conns.map(function (c) { return Number(c.id); }).filter(function (v) { return v; });
      if (mgr && ids.length) mgr.execute('navigation.home', ids, {}).catch(function () { broadcast({ mode: 'home' }); });
      else broadcast({ mode: 'home' });
    });
    masterWrap.addEventListener('wheel', function (e) { e.preventDefault(); var n = norm(e.clientX, e.clientY); if (!n) return; var dy = e.deltaY; if (e.deltaMode === 1) dy *= 16; else if (e.deltaMode === 2) dy *= (masterWrap.clientHeight || 800); broadcast({ mode: 'wheel', x: n.nx, y: n.ny, norm: true, deltaY: dy, rotateQuarter: 0, enabled: true, natural: true, brakeEnabled: false, stepPx: 48, coalesceMs: 60, amp: 0.18, durBaseMs: 50, releaseDelayMs: 120, brakeReversePx: 5 }); }, { passive: false }); // wheel giống screen.html
    masterWrap.addEventListener('touchstart', function (e) { e.preventDefault(); for (var i = 0; i < e.changedTouches.length; i++) { var t = e.changedTouches[i]; touch('down', norm(t.clientX, t.clientY), acquire('t' + t.identifier)); } }, { passive: false });
    masterWrap.addEventListener('touchmove', function (e) { e.preventDefault(); for (var i = 0; i < e.changedTouches.length; i++) { var t = e.changedTouches[i]; queueMove(acquire('t' + t.identifier), norm(t.clientX, t.clientY)); } }, { passive: false });
    function endT(e) { e.preventDefault(); for (var i = 0; i < e.changedTouches.length; i++) { var t = e.changedTouches[i]; var f = release('t' + t.identifier) || 1; delete pend[f]; touch('up', norm(t.clientX, t.clientY), f); } }
    masterWrap.addEventListener('touchend', endT, { passive: false });
    masterWrap.addEventListener('touchcancel', endT, { passive: false });

    // 6) Toolbar + chọn master từ panel
    ov.querySelector('.sc-home').addEventListener('click', function () { broadcast({ mode: 'home' }); });
    devlist.addEventListener('click', function (e) { var t = e.target.closest('.sync-dev'); if (!t) return; var i = +t.dataset.i; if (i === master) return; master = i; renderDevList(); startLoops(); });

    function cleanup() { loopGen++; conns.forEach(function (c) { c.dead = true; if (c.heart) clearInterval(c.heart); if (c.recon) clearTimeout(c.recon); try { if (c.ws) c.ws.close(); } catch (e) {} }); window.removeEventListener('mousemove', mmove); window.removeEventListener('mouseup', mup); document.removeEventListener('keydown', onEsc); window.removeEventListener('beforeunload', cleanup); }
    function close() { cleanup(); ov.remove(); }
    function onEsc(e) { if (e.key === 'Escape') close(); }
    ov.querySelector('.sc-exit').addEventListener('click', close);
    document.addEventListener('keydown', onEsc);
    window.addEventListener('beforeunload', cleanup);
  };

  /* ---- ĐIỀU KHIỂN TRỰC TIẾP NGAY TRÊN LƯỚI Control All (không cần mở overlay) ----
   * Mỗi máy 1 kênh WS RC, kết nối LƯỜI (khi rê chuột / chạm vào ô mới mở). Chạm/vuốt trên ô = điều khiển máy đó. */
  window.createGridControl = async function (devices) {
    if (!devices || !devices.length) return null;
    var resp = null;
    try {
      resp = await fetch('/api/device/connect-tokens', { method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'x-csrf-token': getCookie('csrf_token') },
        body: JSON.stringify({ ids: devices.map(function (d) { return d.id; }) }) }).then(function (r) { return r.json(); });
    } catch (e) {}
    if (!resp || !resp.ok || !(resp.devices || []).length) return null;
    var byId = {};
    resp.devices.forEach(function (d) { byId[d.id] = { id: d.id, slug: d.slug, token: d.token, ws: null, ready: false, heart: null, recon: null, dead: false, card: null }; });
    function wsUrl(c) { var sc = location.protocol === 'https:' ? 'wss' : 'ws'; return sc + '://' + location.host + '/view/' + encodeURIComponent(c.slug) + '/xscreen-ws?token=' + encodeURIComponent(c.token); }

    /* ===== ĐƯỜNG DỰ PHÒNG: CHẠM QUA HTTP =====
       Kênh WebSocket điều khiển của máy (cổng ws_port, mặc định 46968) KHÔNG MỞ trên phần lớn
       máy (đo thực tế: 4/31), trong khi cổng HTTP 46952 mở 31/31. Trước đây WS chết là vuốt/chạm
       chết luôn mà màn hình vẫn hiện (màn đi bằng ảnh chụp HTTP) -> nhìn tưởng vẫn chạy.
       Ở đây: WS mở không được -> tự chuyển máy đó sang gửi chạm bằng HTTP.
       Gom sự kiện theo khung hình rồi bắn 1 request để vuốt không đẻ ra trăm request. */
    function httpFlush(c) {
      c.hq = c.hq || []; if (!c.hq.length || c.hbusy) return;
      var evs = c.hq.splice(0, 60); c.hbusy = true;
      fetch('/api/device/touch', { method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'x-csrf-token': getCookie('csrf_token') },
        body: JSON.stringify({ id: c.id, events: evs })
      }).then(function (r) { return r.json().catch(function () { return null; }); })
        .then(function (j) { if (j && j.ok === false && !c.hwarn) { c.hwarn = true; if (window.toast) toast('Máy không nhận lệnh chạm: ' + (j.error || ''), 'err'); } })
        .catch(function () {})
        .then(function () { c.hbusy = false; if (c.hq.length) httpFlush(c); });
    }
    function httpSend(c, o) {
      var m = o && o.mode;
      if (m !== 'home' && m !== 'norm-touch-down' && m !== 'norm-touch-move' && m !== 'norm-touch-up' && m !== 'norm-touch-tap') return; // 'wheel'/'heart' bỏ qua
      c.hq = c.hq || [];
      // vuốt dồn hàng -> bỏ bớt frame 'move' cũ, giữ điểm mới nhất (không tụt lag)
      if (m === 'norm-touch-move' && c.hq.length > 24) { for (var i = c.hq.length - 1; i >= 0; i--) { if (c.hq[i].mode === 'norm-touch-move' && c.hq[i].finger === o.finger) { c.hq.splice(i, 1); break; } } }
      // chặn phình vô hạn nếu mạng/máy chậm: bỏ các điểm move cũ nhất, GIỮ nguyên down/up
      while (c.hq.length > 180) { var j = c.hq.findIndex(function (e) { return e.mode === 'norm-touch-move'; }); if (j < 0) break; c.hq.splice(j, 1); }
      c.hq.push(o);
      if (!c.hraf) { c.hraf = true; requestAnimationFrame(function () { c.hraf = false; httpFlush(c); }); }
    }
    function raw(c, o) {
      if (c.httpTouch) { httpSend(c, o); return; }
      if (c.ws && c.ready) { try { c.ws.send(JSON.stringify(o)); } catch (e) {} }
    }
    function send(id, o) { var c = byId[id]; if (c) raw(c, o); }
    function connectWS(c) {
      if (c.dead) return; if (c.ws && (c.ws.readyState === 0 || c.ws.readyState === 1)) return;
      try { c.ws = new WebSocket(wsUrl(c), 'RC'); } catch (e) { recon(c); return; }
      c.ws.onopen = function () { c.everOpen = true; c.httpTouch = false; c.wsFail = 0; c.ready = true; if (c.card) c.card.classList.add('gc-live'); if (c.heart) clearInterval(c.heart); c.heart = setInterval(function () { raw(c, { mode: 'heart' }); }, 5000); };
      c.ws.onmessage = function (ev) { var m; try { m = JSON.parse(ev.data); } catch (e) { return; } if (m && m.mode === 'heart') raw(c, { mode: 'heart' }); };
      c.ws.onclose = function () {
        var neverOpened = !c.everOpen;
        c.ready = false; if (c.card) c.card.classList.remove('gc-live');
        if (c.heart) { clearInterval(c.heart); c.heart = null; }
        if (c.dead) return;
        c.wsFail = (c.wsFail || 0) + 1;
        // Cổng WS của máy chỉ MỞ SAU KHI daemon_spawn bật dịch vụ màn hình (web-screen.lua) —
        // và chính dịch vụ đó cũng làm ảnh màn nhanh hơn ~3 lần (178ms/31KB so với 580ms/52KB).
        // Nên KHÔNG được bỏ thử lại: mỗi lần thử lại là một lần bật lại dịch vụ.
        // Chỉ bật tạm chạm-qua-HTTP để vẫn điều khiển được trong lúc chờ; WS lên là tự quay về.
        if (neverOpened && c.wsFail >= 2) { c.httpTouch = true; c.ready = true; if (c.card) c.card.classList.add('gc-live'); }
        recon(c);
      };
      c.ws.onerror = function () { try { c.ws.close(); } catch (e) {} };
    }
    function spawnConnect(c) { fetch('/view/' + encodeURIComponent(c.slug) + '/xscreen/daemon_spawn?token=' + encodeURIComponent(c.token), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(function () {}).finally(function () { if (!c.dead) setTimeout(function () { connectWS(c); }, 500); }); }
    // Giãn dần 1.2s -> 2.5s -> 5s -> 10s (tối đa) để không dội request, nhưng luôn còn thử lại
    function recon(c) {
      if (c.recon || c.dead) return;
      var k = Math.min(c.wsFail || 1, 4);
      var delay = [1200, 1200, 2500, 5000, 10000][k] || 10000;
      c.recon = setTimeout(function () { c.recon = null; spawnConnect(c); }, delay);
    }
    function ensure(id) { var c = byId[id]; if (!c || c.dead) return; if (!c.ws && !c.recon) spawnConnect(c); }
    // NHÓM ĐỒNG BỘ (phone farm): các máy đã tích chọn. Chạm 1 máy TRONG nhóm -> phát tới CẢ nhóm.
    var group = new Set();
    function setGroup(ids) { group = new Set((ids || []).map(String)); if (group.size > 1) group.forEach(function (gid) { ensure(gid); }); } // tích nhóm -> kết nối SẴN tất cả để đồng bộ tức thì (không mất nhịp đầu)
    function targets(id) { return (group.size > 1 && group.has(String(id))) ? Array.from(group) : [String(id)]; }
    function emit(fromId, o) { var s = JSON.stringify(o); targets(fromId).forEach(function (gid) { var c = byId[gid]; if (!c) return; if (c.httpTouch) { httpSend(c, o); return; } if (c.ws && c.ready) { try { c.ws.send(s); } catch (e) {} } }); } // stringify 1 LẦN, gửi cả nhóm -> nhẹ CPU
    function ensureAll(fromId) { targets(fromId).forEach(function (gid) { ensure(gid); }); }
    function setActive(fromId, on) { targets(fromId).forEach(function (gid) { var cc = byId[gid]; if (!cc || !cc.card) return; if (!on) { cc.card.classList.remove('gc-active', 'gc-mirror'); } else { cc.card.classList.toggle('gc-active', gid === String(fromId)); cc.card.classList.toggle('gc-mirror', gid !== String(fromId)); } }); } // máy đang chạm = active(nhanh), máy theo = mirror(vừa)
    // Gắn ĐIỀU KHIỂN lên 1 phần tử cho device id. master=true (cửa sổ nổi) -> LUÔN phát tới CẢ NHÓM đã tích + chính nó.
    // getRot() (tuỳ chọn) trả góc xoay HIỂN THỊ 0/90/180/270 -> map ngược toạ độ về màn gốc của phone.
    function attachControl(wrap, getImg, id, master, getRot) {
      function norm(cx, cy) {
        var rot = getRot ? (getRot() || 0) : 0;
        var gimg = getImg(); var el = gimg || wrap; var r = el.getBoundingClientRect(); if (!r.width || !r.height) return null;
        var u, v;
        if (rot === 90 || rot === 270) {
          u = (cx - r.left) / r.width; v = (cy - r.top) / r.height; // ảnh đã xoay 90° -> bbox chính là vùng landscape (phủ kín)
        } else {
          var iw = gimg && gimg.naturalWidth, ih = gimg && gimg.naturalHeight, bx = 0, by = 0, bw = r.width, bh = r.height;
          if (iw && ih) { var s = Math.min(r.width / iw, r.height / ih); bw = iw * s; bh = ih * s; bx = (r.width - bw) / 2; by = (r.height - bh) / 2; }
          u = (cx - r.left - bx) / bw; v = (cy - r.top - by) / bh; // dọc: trừ letterbox object-fit
        }
        u = Math.min(1, Math.max(0, u)); v = Math.min(1, Math.max(0, v));
        // map ngược góc xoay -> toạ độ màn GỐC (phone luôn nhận toạ độ theo chiều dọc gốc)
        if (rot === 90) return { nx: v, ny: 1 - u };
        if (rot === 180) return { nx: 1 - u, ny: 1 - v };
        if (rot === 270) return { nx: 1 - v, ny: u };
        return { nx: u, ny: v };
      }
      // Đích: master -> nhóm ∪ {id}; ô lưới -> nhóm nếu id trong nhóm, else chính nó.
      function tgt() {
        if (master && group.size >= 1) { var s = new Set(group); s.add(String(id)); return Array.from(s); }
        return (group.size > 1 && group.has(String(id))) ? Array.from(group) : [String(id)];
      }
      function emitX(o) {
        var t = tgt(), s = JSON.stringify(o), drop = (o.mode === 'norm-touch-move' || o.mode === 'wheel'); // move/wheel BỎ được nếu nghẽn
        for (var i = 0; i < t.length; i++) { var c = byId[t[i]]; if (!c) continue; if (c.httpTouch) { httpSend(c, o); continue; } if (c.ws && c.ready) { if (drop && c.ws.bufferedAmount > 8192) continue; try { c.ws.send(s); } catch (e) {} } } // socket đang dồn hàng -> bỏ frame cũ, máy này KHÔNG tụt lại sau -> giữ đồng bộ
      }
      function ensureX() { tgt().forEach(function (gid) { ensure(gid); }); }
      /* VUỐT NGANG bằng bàn phím: mũi tên phải = sang trang sau (ngón vuốt sang TRÁI),
         mũi tên trái = về trang trước. Vuốt chậm nhiều bước cho iOS nhận ra là cử chỉ,
         không phải cú chạm. Dùng đúng đường chạm sẵn có nên tự chạy cả cho nhóm đã chọn. */
      var swBusy = false;
      function swReady() {                       // có máy nào sẵn sàng nhận chạm chưa
        var t = tgt();
        for (var i = 0; i < t.length; i++) { var c = byId[t[i]]; if (c && c.ready) return true; }
        return false;
      }
      wrap._gcSwipe = function (dir) {          // dir = -1: sang trang sau · +1: về trang trước
        if (swBusy) return; swBusy = true;
        ensureX();
        // Vừa mở cửa sổ, kênh điều khiển chưa nối xong -> bấm phát đầu bị rơi mất.
        // Chờ tối đa 2s cho tới khi có máy sẵn sàng rồi mới vuốt.
        var waited = 0;
        (function go() {
          if (!swReady() && waited < 2000) { waited += 150; setTimeout(go, 150); return; }
          swDo(dir);
        })();
      };
      function swDo(dir) {
        activeX(true);
        var y = 0.55, x0 = dir < 0 ? 0.85 : 0.15, x1 = dir < 0 ? 0.15 : 0.85, F = 1, STEP = 10;
        emitX({ mode: 'norm-touch-down', x: x0, y: y, norm: true, finger: F });
        var i = 0;
        var t = setInterval(function () {
          i++;
          var x = x0 + (x1 - x0) * (i / STEP);
          if (i < STEP) { emitX({ mode: 'norm-touch-move', x: x, y: y, norm: true, finger: F }); return; }
          clearInterval(t);
          emitX({ mode: 'norm-touch-move', x: x1, y: y, norm: true, finger: F });
          setTimeout(function () {
            emitX({ mode: 'norm-touch-up', x: x1, y: y, norm: true, finger: F });
            activeX(false); swBusy = false;
          }, 40);
        }, 22);
      };
      function activeX(on) { tgt().forEach(function (gid) { var cc = byId[gid]; if (!cc || !cc.card) return; if (!on) { cc.card.classList.remove('gc-active', 'gc-mirror'); } else { cc.card.classList.toggle('gc-active', gid === String(id)); cc.card.classList.toggle('gc-mirror', gid !== String(id)); } }); }
      // ĐA ĐIỂM CHẠM (như phone thật): mỗi con trỏ = 1 ngón riêng -> vuốt/giữ/kéo + 2 ngón (pinch/zoom) trên màn cảm ứng.
      var ptrs = {}, fpool = [], fused = {}, pend = {}, praf = false, plast = 0, pinch = null;
      function pnow() { return (window.performance && performance.now) ? performance.now() : Date.now(); }
      function facq(pid) { if (fused[pid] != null) return fused[pid]; for (var f = 1; f <= 10; f++) { if (fpool.indexOf(f) < 0) { fpool.push(f); fused[pid] = f; return f; } } return 1; }
      function frel(pid) { var f = fused[pid]; if (f != null) { fpool.splice(fpool.indexOf(f), 1); delete fused[pid]; } return f; }
      function anyDown() { for (var k in ptrs) return true; return false; }
      function pflush() {
        praf = false;
        if (tgt().length > 1) { var t = pnow(); if (t - plast < 45) { praf = true; requestAnimationFrame(pflush); return; } plast = t; } // nhiều máy -> ghìm ~22fps/ngón
        for (var f in pend) { var n = pend[f]; emitX({ mode: 'norm-touch-move', x: n.nx, y: n.ny, norm: true, finger: +f }); } pend = {};
      }
      wrap.addEventListener('pointerenter', function () { ensureX(); });
      wrap.addEventListener('pointerdown', function (e) {
        if (e.pointerType === 'mouse' && e.button !== 0) return; // nút phải để dành Home
        e.preventDefault(); ensureX(); var n = norm(e.clientX, e.clientY); if (!n) return;
        if (e.pointerType === 'mouse' && (e.ctrlKey || e.metaKey)) { // Ctrl+kéo = PINCH/ZOOM: 2 ngón đối xứng qua tâm (zoom/xoay như 2 ngón thật)
          pinch = e.pointerId; window.__gcBusy = true; activeX(true); try { wrap.setPointerCapture(e.pointerId); } catch (x) {}
          emitX({ mode: 'norm-touch-down', x: n.nx, y: n.ny, norm: true, finger: 1 });
          emitX({ mode: 'norm-touch-down', x: 1 - n.nx, y: 1 - n.ny, norm: true, finger: 2 }); return;
        }
        var f = facq(e.pointerId); ptrs[e.pointerId] = { finger: f, startN: n };
        window.__gcBusy = true; activeX(true); try { wrap.setPointerCapture(e.pointerId); } catch (x) {}
        emitX({ mode: 'norm-touch-down', x: n.nx, y: n.ny, norm: true, finger: f }); // CHẠM NGAY -> nhấn-giữ / kéo joystick / chơi game OK
      });
      wrap.addEventListener('pointermove', function (e) {
        if (pinch === e.pointerId) { var m = norm(e.clientX, e.clientY); if (!m) return; pend[1] = m; pend[2] = { nx: 1 - m.nx, ny: 1 - m.ny }; if (!praf) { praf = true; requestAnimationFrame(pflush); } return; }
        var p = ptrs[e.pointerId]; if (!p) return; var n = norm(e.clientX, e.clientY); if (!n) return;
        pend[p.finger] = n; if (!praf) { praf = true; requestAnimationFrame(pflush); }
      });
      function up(e) {
        if (pinch === e.pointerId) { pinch = null; delete pend[1]; delete pend[2]; var m = norm(e.clientX, e.clientY) || { nx: 0.5, ny: 0.5 }; emitX({ mode: 'norm-touch-up', x: m.nx, y: m.ny, norm: true, finger: 1 }); emitX({ mode: 'norm-touch-up', x: 1 - m.nx, y: 1 - m.ny, norm: true, finger: 2 }); if (!anyDown()) { window.__gcBusy = false; activeX(false); } return; }
        var p = ptrs[e.pointerId]; if (!p) return; delete ptrs[e.pointerId];
        delete pend[p.finger]; frel(e.pointerId);
        var n = norm(e.clientX, e.clientY) || p.startN; if (n) emitX({ mode: 'norm-touch-up', x: n.nx, y: n.ny, norm: true, finger: p.finger }); // nhả ngón
        if (!anyDown()) { window.__gcBusy = false; activeX(false); }
      }
      wrap.addEventListener('pointerup', up); wrap.addEventListener('pointercancel', up);
      wrap.addEventListener('contextmenu', function (e) {
        e.preventDefault();
        if (pinch != null) { pinch = null; delete pend[1]; delete pend[2]; emitX({ mode: 'norm-touch-up', x: 0.5, y: 0.5, norm: true, finger: 1 }); emitX({ mode: 'norm-touch-up', x: 0.5, y: 0.5, norm: true, finger: 2 }); }
        for (var pid in ptrs) { var p = ptrs[pid]; delete pend[p.finger]; frel(pid); if (p.startN) emitX({ mode: 'norm-touch-up', x: p.startN.nx, y: p.startN.ny, norm: true, finger: p.finger }); }
        ptrs = {}; window.__gcBusy = false; activeX(false); ensureX(); emitX({ mode: 'home' }); // chuột phải = nhả hết ngón + Home
      });
      // LĂN CHUỘT: gửi 'wheel' ĐẦY ĐỦ THAM SỐ y như screen.html (MKTouch) -> PHONE tự dựng swipe chuẩn XXTouch (natural=lăn xuống→vuốt lên). Gộp delta theo khung hình.
      var whAccum = 0, whRaf = false, whN = null;
      wrap.addEventListener('wheel', function (e) {
        e.preventDefault(); ensureX(); var n = norm(e.clientX, e.clientY); if (!n) return;
        var dy = e.deltaY; if (e.deltaMode === 1) dy *= 16; else if (e.deltaMode === 2) dy *= (wrap.clientHeight || 800); // dòng/trang -> px
        if (!dy) return; whAccum += dy; whN = n;
        if (!whRaf) {
          whRaf = true; requestAnimationFrame(function () {
            whRaf = false; var d = whAccum, nn = whN; whAccum = 0; if (!d || !nn) return;
            var rot = getRot ? (getRot() || 0) : 0;
            emitX({ mode: 'wheel', x: nn.nx, y: nn.ny, norm: true, deltaY: d, rotateQuarter: (rot / 90) % 4, enabled: true, natural: true, brakeEnabled: false, stepPx: 48, coalesceMs: 60, amp: 0.18, durBaseMs: 50, releaseDelayMs: 120, brakeReversePx: 5 });
          });
        }
      }, { passive: false });
    }
    function wire(card) {
      var id = card && card.dataset && card.dataset.id; var c = byId[id]; if (!c || card.__gcWired) return;
      var wrap = card.querySelector('.live-shot-wrap'); if (!wrap) return;
      card.__gcWired = true; c.card = card;
      attachControl(wrap, function () { return card.querySelector('.live-shot'); }, id, false, function () { return rotGet(id); });
    }
    // Gõ TEXT tới phone qua endpoint key.send_text (HTTP Lua) — kênh RC không hỗ trợ bàn phím.
    // Đồng bộ nhóm: gửi tới cả nhóm nếu máy đang trong nhóm.
    function httpType(id, text) {
      var ids = (group.size > 1 && group.has(String(id))) ? Array.from(group) : [String(id)];
      return fetch('/api/device/type-text', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'x-csrf-token': getCookie('csrf_token') }, body: JSON.stringify({ ids: ids, text: text }) }).then(function (r) { return r.json(); }).catch(function () { return null; });
    }
    function typeText(id, txt) { return txt ? httpType(id, txt) : Promise.resolve(null); }
    // CỬA SỔ NỔI: phóng to 1 phone điều khiển gốc, KÉO-THẢ di chuyển được (thấy phone khác phía sau) + bàn phím.
    /* CHỈ XEM 1 MÁY MỘT LÚC. Mỗi cửa sổ nổi tự kéo ảnh riêng của nó, để 2 cái cùng mở là
       nhân đôi băng thông + CPU và 2 máy cùng nhận thao tác -> dễ bấm nhầm máy.
       exceptId: giữ lại 1 máy (dùng khi vừa mở đúng máy đó). */
    function closeFloats(exceptId) {
      Object.keys(byId).forEach(function (k) {
        var c = byId[k];
        if (!c || !c.floatEl) return;
        if (exceptId != null && String(c.id) === String(exceptId)) return;
        c.floatAlive = false;                                  // dừng vòng kéo ảnh của nó
        try { c.floatEl.remove(); } catch (e) {}
        c.floatEl = null;
        if (window.__gcFloatSet) window.__gcFloatSet.delete(String(c.id));   // trả lưới về nhịp thường
      });
    }
    function openFloat(id) {
      var c = byId[id]; if (!c) return;
      closeFloats();                        // đóng máy đang mở (kể cả chính nó -> mở lại là dựng mới)
      var name = ''; if (c.card) { var nmEl = c.card.querySelector('.ca-nm, .dl-nm, .name'); if (nmEl) name = nmEl.textContent; }
      // Thanh LỆNH dọc bên phải cửa sổ nổi (chạy trên chính máy này). Chỉ lệnh không cần nhập.
      var FL_CMDS = [
        { cmd: 'screenshot', ic: '📷', t: 'Chụp màn' },
        { cmd: 'clipboard.get', ic: '📋', t: 'Đọc clipboard' },
        { cmd: 'power.lock', ic: '🔒', t: 'Khoá' }, { cmd: 'power.wake', ic: '🔓', t: 'Mở khoá' },
        { cmd: 'volume.up', ic: '🔊', t: 'Vol +' }, { cmd: 'volume.down', ic: '🔉', t: 'Vol −' },
        { cmd: 'device.flashOn', ic: '🔦', t: 'Đèn pin' }, { cmd: 'device.vibrate', ic: '📳', t: 'Rung' },
        { cmd: 'power.restart', ic: '⏻', t: 'Restart', danger: true },
        { cmd: 'power.respring', ic: '↻', t: 'Respring', danger: true },
      ];
      var flCmdsH = FL_CMDS.map(function (q) { return '<button class="gc-fl-cbtn' + (q.danger ? ' danger' : '') + '" data-cmd="' + esc(q.cmd) + '" title="' + esc(q.t) + '">' + esc(q.ic) + '</button>'; }).join('');
      // Cụm nút ĐIỀU KHIỂN cửa sổ (dồn từ header xuống thanh dọc -> phone không vỡ)
      var flCtlH = '<button class="gc-fl-ctl gc-fl-cmd" title="Bảng lệnh đầy đủ">⌘</button>' +
        '<button class="gc-fl-ctl gc-fl-full" title="Toàn màn XTouch">⛶</button>' +
        '<button class="gc-fl-ctl gc-fl-q" title="Chất lượng hình">⚡</button>' +
        '<button class="gc-fl-ctl gc-fl-rot" title="Xoay màn">⟳</button>' +
        '<button class="gc-fl-ctl gc-fl-cbtn gc-fl-apps" data-cmd="navigation.appSwitcher" title="App Switcher">▤</button>' +
        // Lật trang màn hình — trên điện thoại không có bàn phím nên phải có nút bấm
        '<button class="gc-fl-ctl gc-fl-prev" title="Trang trước (hoặc phím ←)">‹</button>' +
        '<button class="gc-fl-ctl gc-fl-next" title="Trang sau (hoặc phím →)">›</button>' +
        '<button class="gc-fl-ctl gc-fl-home" title="Home">⌂</button>';
      var fl = document.createElement('div'); fl.className = 'gc-float';
      fl.innerHTML =
        '<div class="gc-float-h"><i class="bi bi-arrows-move"></i><span class="t">' + esc(name || ('#' + id)) + '</span>' +
          '<button class="gc-float-btn gc-fl-close" title="Đóng">✕</button></div>' +
        '<div class="gc-float-main">' +
          '<div class="gc-float-body sync-shot-wrap"><canvas class="gc-float-cv"></canvas><div class="live-off"><span class="spinner-border spinner-border-sm text-info"></span></div></div>' +
          '<div class="gc-fl-cmds"><div class="gc-fl-col gc-fl-col-ctl">' + flCtlH + '</div><div class="gc-fl-col gc-fl-col-cmd">' + flCmdsH + '</div></div>' +
        '</div>' +
        '<div class="gc-float-kb"><input class="gc-kb-in" placeholder="Chạm ô nhập trên phone → gõ text → Gửi (gõ thẳng)"><button class="gc-kb-send">Gửi</button></div>';
      document.body.appendChild(fl); c.floatEl = fl; c.floatAlive = true;
      (window.__gcFloatSet = window.__gcFloatSet || new Set()).add(String(id)); // đang mở cửa sổ nổi -> lưới sau giảm tải
      var body = fl.querySelector('.gc-float-body'), cv = fl.querySelector('.gc-float-cv'), ctx = cv.getContext('2d', { alpha: false });
      // XOAY MÀN (giống phone farm): 0=dọc gốc, 90/270=ngang, 180=lộn ngược. Dùng CHUNG trạng thái với ô lưới (window.gcRot).
      if (rotGet(id) === 90 || rotGet(id) === 270) fl.classList.add('gc-rot-land'); // nhớ chế độ ngang -> mở rộng sẵn
      var natW = 0, natH = 0, lastImg = null, drawnRot = -1, drawnDim = '', centered = false;
      function recenter() { fl.style.left = Math.max(8, (window.innerWidth - fl.offsetWidth) / 2) + 'px'; fl.style.top = Math.max(8, (window.innerHeight - fl.offsetHeight) / 2) + 'px'; }
      recenter(); // căn giữa tạm; sẽ căn CHUẨN lại sau khung hình đầu khi biết kích thước thật
      // VẼ CANVAS: xoay + fit vào khung bằng transform, GPU tăng tốc -> KHÔNG reflow, KHÔNG nhân đôi tải -> mượt nhất.
      function drawFrame(im) {
        if (!im) return;
        // Nhận cả <img> (ảnh rời) lẫn VideoFrame/ImageBitmap (H.264)
        var iw = im.naturalWidth || im.displayWidth || im.codedWidth || im.width;
        var ih = im.naturalHeight || im.displayHeight || im.codedHeight || im.height;
        if (!iw || !ih) return;
        lastImg = im; natW = iw; natH = ih;
        var rot = rotGet(id), dw = (rot === 90 || rot === 270) ? ih : iw, dh = (rot === 90 || rot === 270) ? iw : ih, dk = dw + 'x' + dh;
        if (dk !== drawnDim) { cv.width = dw; cv.height = dh; body.style.aspectRatio = dw + '/' + dh; drawnDim = dk; if (!centered) { centered = true; recenter(); } } // đổi khung + căn giữa lại khi biết kích thước thật -> hết lệch
        if (rot !== drawnRot) { drawnRot = rot; fl.classList.toggle('gc-rot-land', rot === 90 || rot === 270); }
        ctx.save(); ctx.translate(dw / 2, dh / 2); if (rot) ctx.rotate(rot * Math.PI / 180); ctx.drawImage(im, -iw / 2, -ih / 2, iw, ih); ctx.restore();
      }
      attachControl(body, function () { return cv; }, id, true, function () { return rotGet(id); }); // MASTER + map theo góc xoay (đo trên canvas)
      ensure(id); if (group.size >= 1) group.forEach(function (gid) { ensure(gid); }); // kết nối sẵn cả nhóm để đồng bộ tức thì
      // Tải ẢNH SONG SONG (giấu độ trễ mạng) -> cửa sổ điều khiển MƯỢT như thật (giống viewer khách).
      // Chế độ: Mượt (nén cao, res thấp, 4 luồng) · Cân bằng · Nét. Nhớ theo máy dùng (gc_q).
      var FMODES = { smooth: { c: 0.32, z: 0.55, n: 6 }, balanced: { c: 0.5, z: 0.72, n: 5 }, hd: { c: 0.82, z: 1, n: 3 } };
      var qKey = 'smooth'; try { qKey = localStorage.getItem('gc_q') || 'smooth'; } catch (e) {}
      function qm() { return FMODES[qKey] || FMODES.smooth; }
      var fseq = 0, fdrawn = 0, finf = 0;
      function fpump() {
        if (!c.floatAlive || !document.body.contains(fl)) return;
        var m = qm();
        while (finf < m.n) {
          finf++; var my = ++fseq; var p = new Image();
          p.onload = (function (im2, my2) { return function () {
            finf--;
            if (my2 > fdrawn) { fdrawn = my2; drawFrame(im2); var off = body.querySelector('.live-off'); if (off) off.remove(); } // vẽ ảnh MỚI nhất lên canvas (bỏ ảnh cũ tới trễ)
            if (c.floatAlive) fpump();
          }; })(p, my);
          p.onerror = function () { finf--; if (c.floatAlive) setTimeout(fpump, 250); };
          p.src = '/api/device/snapshot/' + id + '?ext=jpg&compress=' + m.c + '&zoom=' + m.z + '&t=' + Date.now() + '.' + my;
        }
      }
      var qBtn = fl.querySelector('.gc-fl-q');
      var QLBL = { smooth: '⚡', balanced: '◐', hd: 'HD' }, QNAME = { smooth: 'Mượt', balanced: 'Cân bằng', hd: 'Nét' };
      function qRender() { if (qBtn) { qBtn.textContent = QLBL[qKey]; qBtn.title = 'Chất lượng: ' + QNAME[qKey] + ' — bấm đổi'; } }
      qRender();
      if (qBtn) qBtn.addEventListener('click', function () { qKey = qKey === 'smooth' ? 'balanced' : (qKey === 'balanced' ? 'hd' : 'smooth'); try { localStorage.setItem('gc_q', qKey); } catch (e) {} qRender(); });
      fpump();
      fl.querySelector('.gc-fl-rot').addEventListener('click', function () {
        var r = window.gcRot.next(id);                                  // xoay + nhớ (dùng chung ô lưới)
        drawFrame(lastImg);                                             // vẽ lại canvas ngay theo góc mới (tự đổi khung + class)
        if (c.card) { var w2 = c.card.querySelector('.live-shot-wrap'), i2 = c.card.querySelector('.live-shot'); if (w2 && i2 && i2.naturalWidth) rotApply(w2, i2, i2.naturalWidth, i2.naturalHeight, r); } // ô lưới xoay theo luôn
      });
      // Kéo-thả di chuyển bằng thanh tiêu đề
      // Phím mũi tên trái/phải -> lật trang màn hình của phone.
      // Bỏ qua khi đang gõ trong ô nhập hoặc đang mở hộp thoại, để không cướp phím.
      function flKey(e) {
        if (!c.floatAlive) { document.removeEventListener('keydown', flKey); return; }
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        var a = document.activeElement;
        if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return;
        if (document.querySelector('.sdc, .modal.show, .ca-modal-ov, .cfm-ov')) return;
        e.preventDefault();
        var b = fl.querySelector('.gc-float-body');
        if (b && b._gcSwipe) b._gcSwipe(e.key === 'ArrowRight' ? -1 : 1);
      }
      document.addEventListener('keydown', flKey);
      ['prev', 'next'].forEach(function (k) {
        var b = fl.querySelector('.gc-fl-' + k); if (!b) return;
        b.addEventListener('click', function () {
          var body = fl.querySelector('.gc-float-body');
          if (body && body._gcSwipe) body._gcSwipe(k === 'next' ? -1 : 1);
        });
      });

      var hdr = fl.querySelector('.gc-float-h'), dragging = false, ox = 0, oy = 0;
      hdr.addEventListener('pointerdown', function (e) { if (e.target.closest('.gc-float-btn')) return; dragging = true; var r = fl.getBoundingClientRect(); ox = e.clientX - r.left; oy = e.clientY - r.top; try { hdr.setPointerCapture(e.pointerId); } catch (x) {} });
      hdr.addEventListener('pointermove', function (e) { if (!dragging) return; fl.style.left = Math.max(-40, Math.min(window.innerWidth - 60, e.clientX - ox)) + 'px'; fl.style.top = Math.max(0, Math.min(window.innerHeight - 36, e.clientY - oy)) + 'px'; });
      function dstop() { dragging = false; } hdr.addEventListener('pointerup', dstop); hdr.addEventListener('pointercancel', dstop);
      fl.querySelector('.gc-fl-home').addEventListener('click', function (e) {
        var b = e.currentTarget;
        // Bấm dồn Home -> iOS hiểu là bấm đúp = mở đa nhiệm. Bỏ qua cú bấm trong 500ms.
        var t = Date.now(); if (b._hAt && t - b._hAt < 500) return; b._hAt = t;
        var ids = group.size >= 1 ? Array.from(new Set(Array.from(group).concat([String(id)]))) : [String(id)];
        var mgr = window.deviceCommandManager;
        if (!mgr) { toast('Chưa tải CommandManager', 'err'); return; }
        b.classList.add('loading');
        mgr.execute('navigation.home', ids.map(Number), {}).then(function (o) {
          b.classList.remove('loading');
          var sm = o.summary || {}, bad = (sm.error || 0) + (sm.timeout || 0);
          if (!sm.success) {
            var r0 = (o.results || []).find(function (r) { return r.status !== 'success'; });
            toast('Home lỗi: ' + ((r0 && r0.error && r0.error.message) || 'không máy nào nhận'), 'err');
          } else if (bad) toast('Home: ' + sm.success + ' OK · ' + bad + ' lỗi', 'warn');
        }).catch(function (err) { b.classList.remove('loading'); toast('Home lỗi: ' + (err.message || ''), 'err'); });
      });
      var cmdBtn = fl.querySelector('.gc-fl-cmd');
      if (cmdBtn) cmdBtn.addEventListener('click', function () { if (window.caCommandModal) window.caCommandModal([id]); else toast('Chưa tải panel lệnh', 'err'); }); // mở panel lệnh nhắm ĐÚNG máy này
      var fullBtn = fl.querySelector('.gc-fl-full');
      if (fullBtn) fullBtn.addEventListener('click', function () { c.floatAlive = false; try { fl.remove(); } catch (e) {} c.floatEl = null; if (window.__gcFloatSet) window.__gcFloatSet.delete(String(id)); openDeviceControl(id); }); // đóng cửa sổ nổi -> mở toàn màn XTouch
      // Thanh lệnh dọc bên phải -> chạy trên máy này (qua CommandManager)
      function flRun(commandId, btn, danger) {
        var mgr = window.deviceCommandManager; if (!mgr) { toast('Chưa tải CommandManager', 'err'); return; }
        askRun(danger, commandId, '1 máy').then(function (ok) { if (ok) flRunGo(mgr, commandId, btn); });
      }
      function flRunGo(mgr, commandId, btn) {
        if (btn) btn.classList.add('loading');
        mgr.execute(commandId, [id], {}).then(function (o) {
          if (btn) btn.classList.remove('loading'); var r = (o.results || [])[0] || {};
          if (r.status === 'success') {
            if (btn) { btn.classList.add('ok'); setTimeout(function () { btn.classList.remove('ok'); }, 800); }
            var msg = '✓ ' + commandId; if (commandId === 'clipboard.get' && r.data) msg = 'Clipboard: ' + String(r.data.text || '').slice(0, 40);
            toast(msg, 'ok');
            if (commandId === 'screenshot' && r.data && r.data.url) { var a = document.createElement('a'); a.href = r.data.url; a.download = 'phone-' + id + '.jpg'; document.body.appendChild(a); a.click(); a.remove(); }
          } else { if (btn) { btn.classList.add('err'); setTimeout(function () { btn.classList.remove('err'); }, 1200); } toast('✕ ' + commandId + ': ' + ((r.error && r.error.message) || r.status), 'err'); }
        }).catch(function (e) { if (btn) btn.classList.remove('loading'); toast('✕ ' + (e.message || 'Lỗi'), 'err'); });
      }
      fl.querySelectorAll('.gc-fl-cbtn').forEach(function (b) { b.addEventListener('click', function () { flRun(b.dataset.cmd, b, b.classList.contains('danger')); }); });
      fl.querySelector('.gc-fl-close').addEventListener('click', function () { c.floatAlive = false; try { fl.remove(); } catch (e) {} c.floatEl = null; if (window.__gcFloatSet) window.__gcFloatSet.delete(String(id)); });
      var kbIn = fl.querySelector('.gc-kb-in');
      function sendClip() {
        var t = kbIn.value; if (!t) return;
        typeText(id, t).then(function (resp) {             // key.send_text gõ THẲNG vào ô đang focus trên phone
          var rs = (resp && resp.results) || [];
          if (rs.some(function (x) { return x && x.mode === 'clipboard'; })) toast('Phone đang chạy script — đã CHÉP clipboard, dán tay trên phone', 'warn');
          else toast('Đã gõ text vào ' + (rs.filter(function (x) { return x && x.ok; }).length || 1) + ' phone', 'ok');
        });
      }
      fl.querySelector('.gc-kb-send').addEventListener('click', sendClip);
      kbIn.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendClip(); } });
    }
    // Gắn thẻ DOM cho device (viền trạng thái + mirror + tra tên khi mở cửa sổ nổi) — KHÔNG gắn điều khiển tap.
    function bindCard(card) { var id = card && card.dataset && card.dataset.id; var c = byId[id]; if (c) { c.card = card; if (c.ready) card.classList.add('gc-live'); } }
    function destroy() { Object.keys(byId).forEach(function (k) { var c = byId[k]; c.dead = true; if (c.floatEl) { c.floatAlive = false; try { c.floatEl.remove(); } catch (e) {} if (window.__gcFloatSet) window.__gcFloatSet.delete(String(c.id)); } if (c.heart) clearInterval(c.heart); if (c.recon) clearTimeout(c.recon); try { if (c.ws) c.ws.close(); } catch (e) {} }); }
    /* ====== LIVE CANVAS dùng chung: vẽ + pump song song + gắn điều khiển chạm (tái dùng cho Single Device Control) ====== */
    function mountLive(wrap, cv, id) {
      var ctx = cv.getContext('2d', { alpha: false });
      var natW = 0, natH = 0, lastImg = null, drawnRot = -1, drawnDim = '', alive = true;
      var FMODES = { eco: { c: 0.25, z: 0.38, n: 6 }, smooth: { c: 0.32, z: 0.55, n: 6 }, balanced: { c: 0.5, z: 0.72, n: 5 }, hd: { c: 0.82, z: 1, n: 3 } };
      var qKey = 'smooth', qManual = false;
      try { var sv = localStorage.getItem('gc_q'); if (sv) { qKey = sv; qManual = true; } } catch (e) {}
      function qm() { return FMODES[qKey] || FMODES.smooth; }
      /* TỰ CHỈNH CHẤT LƯỢNG theo thời gian tải khung hình THẬT.
         Mạng nhanh -> nâng lên cho nét; mạng chậm / qua đường hầm -> hạ xuống cho đỡ giật.
         Người dùng tự bấm nút chất lượng thì TÔN TRỌNG, thôi tự chỉnh. */
      var fTimes = [], qLast = 0;
      function qFeed(ms) {
        if (qManual) return;
        fTimes.push(ms); if (fTimes.length > 10) fTimes.shift();
        if (fTimes.length < 6) return;
        var now = Date.now(); if (now - qLast < 4000) return;      // đổi từ từ, không nhấp nháy
        var avg = fTimes.reduce(function (a, b) { return a + b; }, 0) / fTimes.length;
        var order = ['eco', 'smooth', 'balanced', 'hd'], i = order.indexOf(qKey);
        var next = i;
        // Điều khiển thì ĐỘ TRỄ quan trọng hơn độ nét: chỉ nâng khi mạng thật sự nhanh (LAN),
        // và hạ sớm khi bắt đầu chậm. Qua đường hầm thường ở mức 'smooth' — đúng ý muốn.
        // Điều khiển cần MƯỢT: dưới ~8 hình/giây là thấy giật -> hạ mức ngay.
        // Chỉ nâng khi đang trên ~16 hình/giây, để nâng xong vẫn còn dư.
        if (avg > 130 && i > 0) next = i - 1;
        else if (avg < 60 && i < order.length - 1) next = i + 1;
        if (next !== i) { qKey = order[next]; qLast = now; fTimes = []; if (typeof ctlSub === 'function' && wsOn) ctlSub(); if (typeof onQAuto === 'function') onQAuto(qKey); }
      }
      var onQAuto = null;
      function drawFrame(im) {
        if (!im) return;
        // Nhận cả <img> (ảnh rời) lẫn VideoFrame/ImageBitmap (H.264). Khung video KHÔNG có
        // naturalWidth — chỉ đọc thuộc tính đó thì hàm chặn ngay ở dòng đầu, giải mã ra 183 khung
        // mà canvas vẫn đen nguyên (đã dính, vì lúc vá tôi sửa nhầm hàm drawFrame của cửa sổ nổi).
        var iw = im.naturalWidth || im.displayWidth || im.codedWidth || im.width;
        var ih = im.naturalHeight || im.displayHeight || im.codedHeight || im.height;
        if (!iw || !ih) return;
        lastImg = im; natW = iw; natH = ih;
        var rot = rotGet(id), dw = (rot === 90 || rot === 270) ? ih : iw, dh = (rot === 90 || rot === 270) ? iw : ih, dk = dw + 'x' + dh;
        if (dk !== drawnDim) {
          cv.width = dw; cv.height = dh;
          wrap.style.aspectRatio = dw + '/' + dh;
          wrap.style.setProperty('--ar', (dw / dh).toFixed(4));   // CSS dùng để tính bề ngang tối đa
          drawnDim = dk;
        }
        if (rot !== drawnRot) drawnRot = rot;
        ctx.save(); ctx.translate(dw / 2, dh / 2); if (rot) ctx.rotate(rot * Math.PI / 180); ctx.drawImage(im, -iw / 2, -ih / 2, iw, ih); ctx.restore();
      }
      var fseq = 0, fdrawn = 0, finf = 0;
      function fpump() {
        if (!alive || !document.body.contains(cv)) return;
        var m = qm();
        while (finf < m.n) {
          finf++; var my = ++fseq; var p = new Image(); var ft0 = Date.now();
          p.onload = (function (im2, my2, t0) { return function () { finf--; qFeed(Date.now() - t0); if (my2 > fdrawn) { fdrawn = my2; drawFrame(im2); var off = wrap.querySelector('.live-off'); if (off) off.remove(); } if (alive) fpump(); }; })(p, my, ft0);
          p.onerror = function () { finf--; if (alive) setTimeout(fpump, 250); };
          p.src = '/api/device/snapshot/' + id + '?ext=jpg&compress=' + m.c + '&zoom=' + m.z + '&t=' + Date.now() + '.' + my;
        }
      }
      /* ===== NHẬN ẢNH QUA WEBSOCKET =====
         Hỏi từng khung bằng HTTP thì mỗi khung phải đi trọn vòng trình duyệt -> Cloudflare -> server
         (300–450ms chỉ cho chặng đi-về), trong khi server lấy ảnh từ phone trong LAN chỉ 66ms.
         Xem trong mạng nội bộ không thấy gì, nhưng qua tên miền công khai là lag rõ.
         Ở đây giữ 1 kết nối sẵn, server tự đẩy ảnh xuống. Không có socket -> quay về cách cũ. */
      var sk = window.__adminSocket, wsOn = false, wsUrlPrev = null;
      function ctlSub() {
        if (!sk || !sk.connected) return false;
        var m = qm();
        // auto=true -> SERVER tự chọn mức theo băng thông đo được (nó biết cỡ khung + độ trễ thật).
        // Người dùng bấm nút chất lượng -> auto=false, server tôn trọng đúng mức đã chọn.
        // Có WebCodecs -> xin đường H.264: đo qua tên miền được 21,2 hình/giây · 65 KB/s,
        // so với đường ảnh rời 11,8 hình/giây · 124 KB/s. Nhanh gần gấp đôi, tốn một nửa.
        sk.emit('ctl:sub', { id: id, zoom: m.z, compress: m.c, auto: !qManual, h264: hasVD() });
        return true;
      }
      function ctlFrame(b, fseqn) {
        if (!alive) return;
        try {
          var ab = b instanceof ArrayBuffer ? b : (b && b.buffer ? b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) : null);
          if (!ab) return;
          var url = URL.createObjectURL(new Blob([ab], { type: 'image/jpeg' }));
          var im = new Image();
          im.onload = function () {
            if (wsUrlPrev) { try { URL.revokeObjectURL(wsUrlPrev); } catch (e) {} }
            wsUrlPrev = url;
            /* KHÔNG lấy nhịp khung để chỉnh chất lượng nữa: màn hình đứng yên thì server
               không gửi gì, nhịp giãn ra, bản cũ tưởng mạng chậm rồi HẠ CHẤT LƯỢNG OAN
               (đang xem màn tĩnh bị tụt xuống mức thấp nhất). Việc chỉnh mức đã chuyển hẳn
               sang server — chỗ duy nhất biết cỡ khung, độ trễ và số byte thật sự qua được. */
            ctlLast = Date.now();
            drawFrame(im);
            var off = wrap.querySelector('.live-off'); if (off) off.remove();
            try { sk.emit('ctl:ack', fseqn); } catch (e) {}
          };
          im.onerror = function () { try { URL.revokeObjectURL(url); } catch (e) {} try { sk.emit('ctl:ack', fseqn); } catch (e) {} };
          im.src = url;
        } catch (e) { try { sk.emit('ctl:ack', fseqn); } catch (e2) {} }
      }
      var ctlLast = 0;

      /* ===== GIẢI MÃ H.264 ===== */
      function hasVD() { return typeof VideoDecoder !== 'undefined'; }
      var vdec = null, vNeedKey = true, vts = 0, vOn = false, vAskAt = 0;
      // Xin khung mốc khi giải mã lỗi: bộ mã hoá dùng intra-refresh (hết "dội" khung mốc qua tên miền) nên KHÔNG có mốc định kỳ để ngồi đợi
      function vAskKey() { var t = Date.now(); if (t - vAskAt < 1500) return; vAskAt = t; try { if (sk) sk.emit('ctl:key'); } catch (e) {} }
      function vNew() {
        try {
          vdec = new VideoDecoder({
            output: function (f) { try { if (alive) drawFrame(f); } catch (e) {} finally { try { f.close(); } catch (e) {} } },
            error: function () { try { vdec.close(); } catch (e) {} vdec = null; vNeedKey = true; vAskKey(); }
          });
          vdec.configure({ codec: 'avc1.42C01F', optimizeForLatency: true });   // Constrained Baseline 3.1
          vNeedKey = true; return true;
        } catch (e) { vdec = null; return false; }
      }
      function onPoster(j) {                       // ảnh tĩnh: thấy hình NGAY, khỏi chờ khung mốc
        if (!alive) return;
        try {
          var ab = j instanceof ArrayBuffer ? j : (j && j.buffer ? j.buffer.slice(j.byteOffset, j.byteOffset + j.byteLength) : null);
          if (!ab) return;
          createImageBitmap(new Blob([ab], { type: 'image/jpeg' }))
            .then(function (bm) { if (alive) drawFrame(bm); try { bm.close(); } catch (e) {} })
            .catch(function () {});
        } catch (e) {}
      }
      function onUnit(u, isKey) {
        if (!alive) return;
        try {
          var ab = u instanceof ArrayBuffer ? u : (u && u.buffer ? u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) : null);
          if (!ab) return;
          if (!vdec && !vNew()) return;
          if (vNeedKey) { if (!isKey) { vAskKey(); try { sk.emit('ctl:vack'); } catch (e) {} return; } vNeedKey = false; }
          if (!vOn) { vOn = true; var off = wrap.querySelector('.live-off'); if (off) off.remove(); }
          vdec.decode(new EncodedVideoChunk({ type: isKey ? 'key' : 'delta', timestamp: (vts += 40000), data: new Uint8Array(ab) }));
        } catch (e) { vNeedKey = true; vAskKey(); }
        try { sk.emit('ctl:vack'); } catch (e) {}
      }

      /* Server đổi mức chất lượng -> cập nhật nút cho khớp thực tế đang xem. */
      function ctlQ(p) {
        if (!alive || qManual || !p) return;
        var best = 'smooth', bd = 9;
        Object.keys(FMODES).forEach(function (k) { var d = Math.abs(FMODES[k].c - Number(p.c)); if (d < bd) { bd = d; best = k; } });
        if (best !== qKey) { qKey = best; if (typeof onQAuto === 'function') onQAuto(qKey); }
      }
      if (sk && sk.connected) {
        sk.on('ctl:frame', ctlFrame); sk.on('ctl:q', ctlQ);
        sk.on('ctl:poster', onPoster); sk.on('ctl:v', onUnit);
        wsOn = ctlSub();
      }

      attachControl(wrap, function () { return cv; }, id, true, function () { return rotGet(id); }); // master: nếu có nhóm chọn thì đồng bộ
      ensure(id); if (group.size >= 1) group.forEach(function (g) { ensure(g); });
      if (!wsOn) fpump();                       // không có WebSocket -> vẫn hỏi từng khung như cũ
      return {
        setQ: function (k) { qKey = k; qManual = true; try { localStorage.setItem('gc_q', k); } catch (e) {} if (wsOn) ctlSub(); },
        getQ: function () { return qKey; },
        onAuto: function (fn) { onQAuto = fn; },              // tự đổi mức -> báo để nút hiện đúng
        redraw: function () { if (lastImg) drawFrame(lastImg); },
        destroy: function () {
          alive = false;
          if (sk) {
            try { sk.off('ctl:frame', ctlFrame); } catch (e) {}
            try { sk.off('ctl:q', ctlQ); } catch (e) {}
            try { sk.off('ctl:poster', onPoster); } catch (e) {}
            try { sk.off('ctl:v', onUnit); } catch (e) {}
            try { sk.emit('ctl:unsub'); } catch (e) {}
          }
          if (vdec) { try { vdec.close(); } catch (e) {} vdec = null; }
          if (wsUrlPrev) { try { URL.revokeObjectURL(wsUrlPrev); } catch (e) {} }
        }
      };
    }

    /* ================= SINGLE DEVICE CONTROL — UI kiểu XTouch (3 cột) ================= */
    // Cấu hình bố cục lệnh (map sang commandId THẬT trong registry). App -> app.open {bundle}.
    var SDC_QUICK = [
      { cmd: 'navigation.home', ic: '⌂', t: 'Home' }, { cmd: 'screenshot', ic: '📷', t: 'Chụp màn' },
      { cmd: 'clipboard.get', ic: '📋', t: 'Đọc clipboard' }, { cmd: 'script.run', ic: '</>', t: 'Chạy Lua' },
      { cmd: 'deviceinfo', ic: 'ⓘ', t: 'Thông tin' }, { cmd: 'navigation.back', ic: '◀', t: 'Back' },
      { cmd: 'power.lock', ic: '🔒', t: 'Khoá' }, { cmd: 'power.restart', ic: '⏻', t: 'Restart', danger: true },
      { cmd: 'location.set', ic: '📍', t: 'Vị trí' },
    ];
    var SDC_PANEL = [
      { g: 'Thiết bị', cmds: ['deviceinfo', 'device.brightness', 'device.vibrate'] },
      { g: 'Clipboard', cmds: ['clipboard.get', 'clipboard.set', 'clipboard.clear'] },
      { g: 'Màn hình', cmds: ['screenshot'] },
      { g: 'Hệ thống', cmds: ['navigation.home', 'navigation.appSwitcher', 'power.lock', 'power.wake', 'power.restart', 'power.respring', 'volume.up', 'volume.down'] },
      { g: 'Kết nối', cmds: ['device.wifiOn', 'device.wifiOff', 'device.airplaneOn', 'device.airplaneOff', 'device.bluetoothOn', 'device.bluetoothOff', 'device.flashOn', 'device.flashOff'] },
      { g: 'Vị trí', cmds: ['location.servicesOn', 'location.servicesOff', 'location.set', 'location.clear'] },
      { g: 'Công cụ', cmds: ['script.run', 'script.stop', 'app.clearData', 'navigation.back', 'proxy.set'] },
    ];
    var SDC_APPS = [
      { n: 'Facebook', b: 'com.facebook.Facebook' }, { n: 'Messenger', b: 'com.facebook.Messenger' },
      { n: 'Instagram', b: 'com.burbn.instagram' }, { n: 'Telegram', b: 'ph.telegra.Telegraph' },
      { n: 'TikTok', b: 'com.zhiliaoapp.musically' }, { n: 'Safari', b: 'com.apple.mobilesafari' },
      { n: 'Settings', b: 'com.apple.Preferences' },
    ];
    // command cần nhập liệu -> mở hộp; parse chuỗi -> payload. else chạy thẳng.
    var SDC_INPUT = {
      'clipboard.set': { label: 'Nội dung clipboard', multiline: true, parse: function (v) { return { text: v }; } },

      'location.set': { label: 'Toạ độ (lat, lng)', placeholder: '21.028, 105.804', parse: function (v) { var a = String(v).split(/[,\s]+/).filter(Boolean); return { lat: a[0], lng: a[1] }; } },
      'device.brightness': { label: 'Độ sáng 0–100 (hoặc 0–1)', placeholder: '80', parse: function (v) { return { level: v }; } },
    };

    function openDeviceControl(id) {
      var c = byId[id]; if (!c) return;
      if (window.__sdcEl) { try { window.__sdcEl._live && window.__sdcEl._live.destroy(); window.__sdcEl.remove(); } catch (e) {} if (window.__gcFloatSet && window.__sdcEl._id != null) window.__gcFloatSet.delete(String(window.__sdcEl._id)); }
      closeFloats();                        // toàn màn che hết -> cửa sổ nổi còn sót chỉ tổ ngốn băng thông
      var name = ''; if (c.card) { var nmEl = c.card.querySelector('.ca-nm, .dl-nm, .name'); if (nmEl) name = nmEl.textContent; }
      name = name || ('#' + id);
      var host = c.card ? (c.card.querySelector('.dl-ip') ? c.card.querySelector('.dl-ip').textContent : '') : '';
      var reg = (window.__cmdReg || null);
      var mgr = window.deviceCommandManager;
      var cmdMap = {};
      function buildPanel() {
        var supById = {}; ((reg && reg.commands) || []).forEach(function (x) { supById[x.id] = x; cmdMap[x.id] = x; });
        var panelH = SDC_PANEL.map(function (sec) {
          var btns = sec.cmds.map(function (cid) { var m = supById[cid] || { id: cid, label: cid, supported: false, danger: false }; return m.hidden ? '' : sdcBtn(m); }).join('');
          return '<div class="sdc-sec"><div class="sdc-sec-h">' + esc(sec.g) + '</div><div class="sdc-sec-b">' + btns + '</div></div>';
        }).join('');
        var appsH = '<div class="sdc-sec"><div class="sdc-sec-h">Ứng dụng</div><div class="sdc-apps">' +
          SDC_APPS.map(function (a) { return '<button class="sdc-app" data-bundle="' + esc(a.b) + '"><span class="sdc-app-dot"></span>' + esc(a.n) + '</button>'; }).join('') + '</div></div>';
        return panelH + appsH;
      }
      function sdcBtn(m) {
        var sup = !!m.supported; var dg = m.danger ? ' danger' : '';
        return '<button class="sdc-cbtn' + (sup ? '' : ' unsup') + dg + '" data-cmd="' + esc(m.id) + '"' + (sup ? '' : ' disabled') + ' title="' + (sup ? esc(m.label) : 'Chưa hỗ trợ') + '">' + esc(m.label) + (sup ? '' : '<span class="sdc-x">chưa hỗ trợ</span>') + '</button>';
      }
      var quickH = SDC_QUICK.map(function (q) { return '<button class="sdc-q-btn' + (q.danger ? ' danger' : '') + '" data-cmd="' + esc(q.cmd) + '" title="' + esc(q.t) + '"><span class="sdc-q-ic">' + esc(q.ic) + '</span><span class="sdc-q-lb">' + esc(q.t) + '</span></button>'; }).join('');

      var ov = document.createElement('div'); ov.className = 'sdc'; window.__sdcEl = ov; ov._id = id;
      ov.innerHTML =
        '<div class="sdc-head">' +
          '<button class="sdc-hbtn sdc-back" title="Về Control All">← <b>' + esc(name) + '</b></button>' +
          '<div class="sdc-hinfo"><span class="sdc-dot on"></span><span class="sdc-hip">' + esc(host || name) + '</span><span class="sdc-hmeta">…</span></div>' +
          '<div class="sdc-hr">' +
            '<button class="sdc-hbtn sdc-q" title="Chất lượng">⚡</button>' +
            '<button class="sdc-hbtn sdc-rot" title="Xoay">⟳</button>' +
            '<button class="sdc-hbtn sdc-prev" title="Trang trước (hoặc phím ←)">‹</button>' +
            '<button class="sdc-hbtn sdc-next" title="Trang sau (hoặc phím →)">›</button>' +
            '<button class="sdc-hbtn sdc-home" title="Home">⌂</button>' +
            '<button class="sdc-hbtn sdc-close" title="Đóng">✕</button>' +
          '</div>' +
        '</div>' +
        '<div class="sdc-body">' +
          '<div class="sdc-live"><div class="sdc-live-wrap sync-shot-wrap"><canvas class="sdc-cv"></canvas><div class="live-off"><span class="spinner-border text-info"></span></div></div></div>' +
          '<div class="sdc-quick">' + quickH + '</div>' +
          '<div class="sdc-panel">' + buildPanel() + '</div>' +
        '</div>' +
        '<div class="sdc-console"><span class="sdc-cs-dot"></span><span class="sdc-cs-txt">Sẵn sàng — điều khiển ' + esc(name) + '</span></div>';
      document.body.appendChild(ov);
      (window.__gcFloatSet = window.__gcFloatSet || new Set()).add(String(id));
      var wrap = ov.querySelector('.sdc-live-wrap'), cv = ov.querySelector('.sdc-cv');
      if (rotGet(id) === 90 || rotGet(id) === 270) ov.classList.add('sdc-land');
      var live = mountLive(wrap, cv, id); ov._live = live;

      var csTxt = ov.querySelector('.sdc-cs-txt'), csDot = ov.querySelector('.sdc-cs-dot');
      function status(msg, type) { if (csTxt) csTxt.textContent = msg; if (csDot) csDot.className = 'sdc-cs-dot ' + (type || ''); }

      // Nạp registry (1 lần) + deviceinfo cho header
      function refreshPanel() { if (window.__cmdReg) { reg = window.__cmdReg; ov.querySelector('.sdc-panel').innerHTML = buildPanel(); wirePanel(); } }
      if (mgr && !window.__cmdReg) { mgr.list().then(function (r) { window.__cmdReg = r; reg = r; ov.querySelector('.sdc-panel').innerHTML = buildPanel(); wirePanel(); }).catch(function () {}); }
      if (mgr) mgr.execute('deviceinfo', [id], {}).then(function (o) { var r = (o.results || [])[0]; if (r && r.status === 'success' && r.data) { var d = r.data; var meta = ov.querySelector('.sdc-hmeta'); if (meta) meta.textContent = (d.marketing_name || d.devtype || '') + ' · iOS ' + (d.sysvertion || '?') + ' · ' + (d.battery_state || ''); } }).catch(function () {});

      // Chạy 1 lệnh trên ĐÚNG máy này (+ trạng thái nút + console)
      function run(commandId, btn, danger) {
        if (!mgr) { status('Chưa tải CommandManager', 'err'); return; }
        var inp = SDC_INPUT[commandId];
        var go = function (payload) {
          askRun(danger, commandId, 'máy này').then(function (ok) { if (ok) goRun(payload); });
        };
        var goRun = function (payload) {
          if (btn) btn.classList.add('loading');
          status('Đang chạy ' + commandId + '…');
          // Lệnh gửi/chạy FILE phải upload cả trăm KB -> nới timeout (mặc định 8s)
          var xo = (commandId === 'script.pushFile' || commandId === 'script.runFile') ? { timeout: 25000 } : null;
          mgr.execute(commandId, [id], payload || {}, xo).then(function (o) {
            var r = (o.results || [])[0] || {}; if (btn) btn.classList.remove('loading');
            if (r.status === 'success') {
              if (btn) { btn.classList.add('ok'); setTimeout(function () { btn.classList.remove('ok'); }, 900); }
              var extra = '';
              if (commandId === 'clipboard.get' && r.data) extra = ' → "' + String(r.data.text || '').slice(0, 60) + '"';
              if (commandId === 'app.list' && r.data) extra = ' → ' + (r.data.bundles || []).length + ' app';
              if (commandId === 'script.pushFile' && r.data) extra = ' → đã gửi "' + r.data.pushed + '" (' + Math.max(1, Math.round((r.data.size || 0) / 1024)) + ' KB), máy KHÔNG chạy';
              status('✓ ' + commandId + ' OK' + extra, 'ok');
              if (commandId === 'screenshot' && r.data && r.data.url) { var a = document.createElement('a'); a.href = r.data.url; a.download = 'phone-' + id + '.jpg'; document.body.appendChild(a); a.click(); a.remove(); }
            } else {
              if (btn) { btn.classList.add('err'); setTimeout(function () { btn.classList.remove('err'); }, 1400); }
              status('✕ ' + commandId + ': ' + ((r.error && r.error.message) || r.status), 'err');
            }
          }).catch(function (e) { if (btn) btn.classList.remove('loading'); status('✕ ' + (e.message || 'Lỗi'), 'err'); });
        };
        // "Chạy Lua": hộp riêng có chọn file trong Lua Files (admin.js mở ra window)
        if (commandId === 'script.run' && window.caLuaRunModal) {
          window.caLuaRunModal({ onRun: function (pick) {
            // 'push' = chỉ GỬI file xuống máy, KHÔNG chạy (máy đang bận code XTouch vẫn nhận)
            if (pick.mode === 'push') {
              var ps = pick.paths || [pick.path];
              if (ps.length > 1 && window.caPushLuaFile) { window.caPushLuaFile([id], ps); status('Đang gửi ' + ps.length + ' file…'); return; }
              commandId = 'script.pushFile'; goRun({ path: ps[0] });
            }
            else if (pick.mode === 'file') { commandId = 'script.runFile'; goRun({ path: pick.path }); }
            else goRun({ code: pick.code });
          } });
          return;
        }
        if (inp) {
          if (!window.caInputModal) { status('Chưa tải hộp nhập', 'err'); return; }
          window.caInputModal({ title: cmdMap[commandId] ? cmdMap[commandId].label : commandId, icon: 'play', label: inp.label, multiline: inp.multiline, placeholder: inp.placeholder || '', okText: 'Chạy', onOk: function (v) { go(inp.parse(v)); } });
        } else go();
      }
      function wirePanel() {
        ov.querySelectorAll('.sdc-cbtn:not(.unsup)').forEach(function (b) { b.addEventListener('click', function () { var m = cmdMap[b.dataset.cmd] || {}; run(b.dataset.cmd, b, b.classList.contains('danger') || !!m.danger); }); });
        ov.querySelectorAll('.sdc-app').forEach(function (b) { b.addEventListener('click', function () { if (!mgr) return; b.classList.add('loading'); status('Mở ' + b.textContent.trim() + '…'); mgr.execute('app.open', [id], { bundle: b.dataset.bundle }).then(function (o) { b.classList.remove('loading'); var r = (o.results || [])[0] || {}; if (r.status === 'success') { b.classList.add('ok'); setTimeout(function () { b.classList.remove('ok'); }, 900); status('✓ Mở ' + b.textContent.trim(), 'ok'); } else { status('✕ ' + ((r.error && r.error.message) || r.status), 'err'); } }).catch(function (e) { b.classList.remove('loading'); status('✕ ' + e.message, 'err'); }); }); });
      }
      // Quick bar
      ov.querySelectorAll('.sdc-q-btn').forEach(function (b) { b.addEventListener('click', function () { var cid = b.dataset.cmd; var m = cmdMap[cid]; if (m && !m.supported) { status('✕ ' + cid + ': chưa hỗ trợ', 'err'); b.classList.add('err'); setTimeout(function () { b.classList.remove('err'); }, 1200); return; } run(cid, b, b.classList.contains('danger') || !!(m && m.danger)); }); });
      wirePanel();

      // Header
      ov.querySelector('.sdc-close').addEventListener('click', closeSdc);
      ov.querySelector('.sdc-back').addEventListener('click', closeSdc);
      ['prev', 'next'].forEach(function (k) {
        var b = ov.querySelector('.sdc-' + k); if (!b) return;
        b.addEventListener('click', function () { if (wrap && wrap._gcSwipe) wrap._gcSwipe(k === 'next' ? -1 : 1); });
      });
      ov.querySelector('.sdc-home').addEventListener('click', function (e) {
        var b = e.currentTarget; var t = Date.now();
        if (b._hAt && t - b._hAt < 500) return; b._hAt = t;   // chống bấm dồn -> khỏi thành 'bấm đúp' mở đa nhiệm
        run('navigation.home', b);
      });
      ov.querySelector('.sdc-rot').addEventListener('click', function () { var r = window.gcRot.next(id); ov.classList.toggle('sdc-land', r === 90 || r === 270); live.redraw(); if (c.card) { var w2 = c.card.querySelector('.live-shot-wrap'), i2 = c.card.querySelector('.live-shot'); if (w2 && i2 && i2.naturalWidth) rotApply(w2, i2, i2.naturalWidth, i2.naturalHeight, r); } });
      var QN = { eco: '◔', smooth: '⚡', balanced: '◐', hd: 'HD' };
      var qBtn = ov.querySelector('.sdc-q'); function qShow() { qBtn.textContent = QN[live.getQ()] || '⚡'; qBtn.title = 'Chất lượng: ' + live.getQ() + ' — bấm để đổi (đang tự chỉnh theo tốc độ mạng)'; } qShow();
      if (live.onAuto) live.onAuto(function () { qShow(); });
      qBtn.addEventListener('click', function () { var o = ['eco', 'smooth', 'balanced', 'hd']; var k = o[(o.indexOf(live.getQ()) + 1) % o.length]; live.setQ(k); qShow(); });
      function onEsc(e) {
        if (e.key === 'Escape') { closeSdc(); return; }
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        var a = document.activeElement;
        if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return;
        if (document.querySelector('.modal.show, .ca-modal-ov, .cfm-ov')) return;
        e.preventDefault();
        if (wrap && wrap._gcSwipe) wrap._gcSwipe(e.key === 'ArrowRight' ? -1 : 1);   // lật trang màn hình
      }
      document.addEventListener('keydown', onEsc);
      function closeSdc() { try { live.destroy(); } catch (e) {} document.removeEventListener('keydown', onEsc); if (window.__gcFloatSet) window.__gcFloatSet.delete(String(id)); try { ov.remove(); } catch (e) {} if (window.__sdcEl === ov) window.__sdcEl = null; }
    }

    return { wire: wire, bindCard: bindCard, ensure: ensure, setGroup: setGroup, openFloat: openFloat, openDeviceControl: openDeviceControl, destroy: destroy };
  };
})();
