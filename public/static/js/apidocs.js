/* apidocs.js — Trang "API Documentation" kiểu Swagger/Postman.
 * Tự sinh từ /api/docs/spec (registry). Có Search, Filter, Try, Copy code, Export, i18n.
 * Xuất ra: window.renderApiDocs(container)
 */
(function () {
  'use strict';

  const D = {
    spec: null,
    lang: localStorage.getItem('apidocs_lang') || 'vi',
    // Theme: BÁM THEO theme toàn cục của admin (data-bs-theme) — không dùng theme riêng.
    methods: new Set(['GET', 'POST', 'PUT', 'DELETE']),
    search: '',
    current: null,     // endpoint id hoặc 'ws:vnc' / 'ws:io'
    apiKey: '', apiKeys: [],
  };

  /* ----------------- tiện ích ----------------- */
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const t = (o) => (o ? (o[D.lang] || o.vi || o.en || '') : '');
  const getCookie = (n) => { const m = document.cookie.match(new RegExp('(?:^|; )' + n + '=([^;]*)')); return m ? decodeURIComponent(m[1]) : ''; };
  const methodColor = { GET: 'm-get', POST: 'm-post', PUT: 'm-put', DELETE: 'm-del' };
  const statusColor = { stable: 'st-stable', beta: 'st-beta', deprecated: 'st-dep', offline: 'st-off' };

  function highlightJson(obj) {
    let json = typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2);
    json = esc(json);
    return json.replace(/("(\\u[a-zA-Z0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+-]?\d+)?)/g,
      (m) => {
        let cls = 'j-num';
        if (/^"/.test(m)) cls = /:$/.test(m) ? 'j-key' : 'j-str';
        else if (/true|false/.test(m)) cls = 'j-bool';
        else if (/null/.test(m)) cls = 'j-null';
        return '<span class="' + cls + '">' + m + '</span>';
      });
  }

  function toast(msg, type) {
    if (window.toast) return window.toast(msg, type);
    // fallback
    const el = document.createElement('div');
    el.className = 'toast align-items-center text-bg-' + (type === 'err' ? 'danger' : 'success') + ' show position-fixed bottom-0 end-0 m-3';
    el.style.zIndex = 2000;
    el.innerHTML = '<div class="toast-body">' + esc(msg) + '</div>';
    document.body.appendChild(el); setTimeout(() => el.remove(), 3000);
  }

  const L = {
    vi: { search: 'Tìm API...', try: 'Thử', send: 'Gửi', copy: 'Sao chép', auth: 'Xác thực', headers: 'Header', body: 'Body (JSON)', response: 'Response', example: 'Ví dụ', errors: 'Mã lỗi', status: 'Status Code', desc: 'Mô tả', ep: 'Endpoint', reqbody: 'Request Body', tryhint: 'Nhập dữ liệu rồi bấm Gửi — chạy trực tiếp, không cần Postman.', coverage: 'Độ phủ tài liệu', exp: 'Xuất', ws: 'WebSocket', receive: 'Nhận (Receive)', emit: 'Sự kiện (Event)', address: 'Địa chỉ', proto: 'Giao thức', running: 'Đang gửi...', pathq: 'Tham số', apikey_hint: 'Dùng API Key ở header X-API-Key', apikey_title: 'Xác thực bằng API Key', apikey_desc: 'Gửi kèm header X-API-Key: <YOUR_API_KEY> trong mỗi request. API Key do admin cấu hình trong file .env (API_KEYS).' },
    en: { search: 'Search API...', try: 'Try', send: 'Send', copy: 'Copy', auth: 'Auth', headers: 'Headers', body: 'Body (JSON)', response: 'Response', example: 'Example', errors: 'Error codes', status: 'Status code', desc: 'Description', ep: 'Endpoint', reqbody: 'Request Body', tryhint: 'Enter data then press Send — runs live, no Postman needed.', coverage: 'Doc coverage', exp: 'Export', ws: 'WebSocket', receive: 'Receive', emit: 'Event', address: 'Address', proto: 'Protocol', running: 'Sending...', pathq: 'Parameters', apikey_hint: 'Use API Key via X-API-Key header', apikey_title: 'Authenticate with API Key', apikey_desc: 'Send header X-API-Key: <YOUR_API_KEY> with every request. The admin configures API keys in the .env file (API_KEYS).' },
  };
  const tr = (k) => L[D.lang][k] || k;

  /* ----------------- sinh code mẫu ----------------- */
  function sampleFor(kind, e) {
    const base = location.origin;
    let url = base + e.path;
    (e.pathParams || []).forEach((p) => { url = url.replace('{' + p.name + '}', p.example || (':' + p.name)); });
    const qs = (e.query || []).filter((q) => q.example).map((q) => q.name + '=' + encodeURIComponent(q.example));
    if (qs.length) url += '?' + qs.join('&');
    // Điền API Key thật vào header X-API-Key trong code mẫu (nếu đã cấu hình)
    const hdrs = (e.headers || []).map((h) =>
      (h.name.toLowerCase() === 'x-api-key' && D.apiKey) ? { ...h, value: D.apiKey } : h);
    const hasBody = !!e.body;
    const bodyStr = hasBody ? JSON.stringify(e.body.example, null, 2) : '';
    const bodyInline = hasBody ? JSON.stringify(e.body.example) : '';
    const hObj = {}; hdrs.forEach((h) => { hObj[h.name] = h.value; });

    switch (kind) {
      case 'curl': {
        let s = `curl -X ${e.method} "${url}"`;
        hdrs.forEach((h) => { s += ` \\\n  -H "${h.name}: ${h.value}"`; });
        if (hasBody) s += ` \\\n  -d '${bodyInline}'`;
        return s;
      }
      case 'axios': {
        return `import axios from 'axios';\n\nawait axios({\n  method: '${e.method}',\n  url: '${url}',${Object.keys(hObj).length ? `\n  headers: ${JSON.stringify(hObj, null, 2)},` : ''}${hasBody ? `\n  data: ${bodyStr},` : ''}\n});`;
      }
      case 'fetch': {
        return `await fetch('${url}', {\n  method: '${e.method}',${Object.keys(hObj).length ? `\n  headers: ${JSON.stringify(hObj, null, 2)},` : ''}${hasBody ? `\n  body: JSON.stringify(${bodyStr}),` : ''}\n}).then(r => r.json());`;
      }
      case 'nodejs': {
        return `// Node.js 18+ (fetch có sẵn)\nconst res = await fetch('${url}', {\n  method: '${e.method}',${hdrs.length ? `\n  headers: {${hdrs.map((h) => `\n    '${h.name}': '${h.value}',`).join('')}\n  },` : ''}${hasBody ? `\n  body: JSON.stringify(${bodyStr}),` : ''}\n});\nconsole.log(await res.json());`;
      }
      case 'python': {
        return `import requests\n\nres = requests.${e.method.toLowerCase()}(\n    "${url}",${Object.keys(hObj).length ? `\n    headers=${JSON.stringify(hObj)},` : ''}${hasBody ? `\n    json=${bodyStr.replace(/true/g, 'True').replace(/false/g, 'False').replace(/null/g, 'None')},` : ''}\n)\nprint(res.json())`;
      }
      case 'php': {
        let s = `<?php\n$ch = curl_init("${url}");\ncurl_setopt($ch, CURLOPT_CUSTOMREQUEST, "${e.method}");\ncurl_setopt($ch, CURLOPT_RETURNTRANSFER, true);\n`;
        if (hdrs.length) s += `curl_setopt($ch, CURLOPT_HTTPHEADER, [${hdrs.map((h) => `"${h.name}: ${h.value}"`).join(', ')}]);\n`;
        if (hasBody) s += `curl_setopt($ch, CURLOPT_POSTFIELDS, '${bodyInline}');\n`;
        s += `$response = curl_exec($ch);\ncurl_close($ch);\necho $response;`;
        return s;
      }
      case 'lua': {
        // XXTouch / AutoTouch style
        const hdrLua = '{ ' + hdrs.map((h) => `["${h.name}"] = "${h.value}"`).join(', ') + ' }';
        if (e.method === 'GET') {
          return `-- XXTouch / AutoTouch\nlocal http = require("http")\nlocal code, resp = http.get("${url}", 30, ${hdrLua})\nlog(resp)\nlocal data = json.decode(resp)`;
        }
        return `-- XXTouch / AutoTouch\nlocal http = require("http")\nlocal body = json.encode(${luaTable(e.body ? e.body.example : {})})\nlocal code, resp = http.post("${url}", 30, ${hdrLua}, body)\nlog(resp)\nlocal data = json.decode(resp)`;
      }
      case 'json':
        return hasBody ? bodyStr : '{}';
      default: return '';
    }
  }
  function luaTable(obj) {
    if (Array.isArray(obj)) return '{ ' + obj.map(luaVal).join(', ') + ' }';
    const parts = Object.entries(obj).map(([k, v]) => `["${k}"] = ${luaVal(v)}`);
    return '{ ' + parts.join(', ') + ' }';
  }
  function luaVal(v) {
    if (v === null) return 'nil';
    if (typeof v === 'number' || typeof v === 'boolean') return String(v);
    if (typeof v === 'object') return luaTable(v);
    return '"' + String(v).replace(/"/g, '\\"') + '"';
  }

  const CODE_LANGS = [
    ['curl', 'cURL'], ['axios', 'Axios'], ['fetch', 'Fetch'], ['nodejs', 'NodeJS'],
    ['python', 'Python'], ['php', 'PHP'], ['lua', 'Lua (XXTouch)'], ['json', 'JSON'],
  ];

  /* ----------------- fetch spec ----------------- */
  async function loadSpec() {
    const r = await fetch('/api/docs/spec', { credentials: 'same-origin' });
    D.spec = await r.json();
    if (!D.spec.websocket) D.spec.websocket = {};
    // Lấy API Key thật (chỉ admin đăng nhập mới nhận được) để hiển thị & điền vào code mẫu
    try {
      const kr = await fetch('/api/docs/apikey', { credentials: 'same-origin' });
      const kj = await kr.json();
      D.apiKeys = kj.keys || [];
      D.apiKey = D.apiKeys[0] || '';
    } catch (_) { D.apiKeys = []; D.apiKey = ''; }
  }

  /* ----------------- render ----------------- */
  function endpointsFiltered() {
    const q = D.search.trim().toLowerCase();
    return D.spec.endpoints.filter((e) => {
      if (!D.methods.has(e.method)) return false;
      if (!q) return true;
      return (e.path.toLowerCase().includes(q) ||
        e.method.toLowerCase().includes(q) ||
        t(e.summary).toLowerCase().includes(q) ||
        t(e.description).toLowerCase().includes(q) ||
        e.id.toLowerCase().includes(q));
    });
  }

  function renderMenu() {
    const list = endpointsFiltered();
    const byGroup = {};
    list.forEach((e) => { (byGroup[e.group] = byGroup[e.group] || []).push(e); });
    // Nhóm "Bắt đầu" (Overview) — luôn hiện, mở là thấy ngay
    let html = D.search ? '' : `<div class="ad-group">
      <div class="ad-group-h" data-grp="__start"><i class="bi bi-rocket-takeoff"></i> ${D.lang === 'en' ? 'Get started' : 'Bắt đầu'} <i class="bi bi-chevron-down ms-auto ad-chev"></i></div>
      <div class="ad-group-body">
        <div class="ad-item ${D.current === 'overview' ? 'active' : ''}" data-ep="overview"><span class="ad-m m-doc">DOC</span><span class="ad-path">${D.lang === 'en' ? 'Overview' : 'Tổng quan'}</span></div>
      </div></div>`;
    D.spec.groups.forEach((g) => {
      const items = byGroup[g.id] || [];
      if (!items.length && D.search) return;
      const coll = D.search ? '' : ' collapsed'; // MẶC ĐỊNH thu gọn — click vào nhóm mới bung list API (trừ khi đang tìm kiếm)
      html += `<div class="ad-group${coll}">
        <div class="ad-group-h" data-grp="${g.id}"><i class="bi ${g.icon}"></i> ${esc(t(g.label))} <span class="ad-count">${items.length}</span><i class="bi bi-chevron-down ms-auto ad-chev"></i></div>
        <div class="ad-group-body">${items.map((e) => `
          <div class="ad-item ${D.current === e.id ? 'active' : ''}" data-ep="${e.id}">
            <span class="ad-m ${methodColor[e.method]}">${e.method}</span>
            <span class="ad-path">${esc(e.path)}</span>
          </div>`).join('')}</div>
      </div>`;
    });
    // WebSocket group (chỉ các kênh công khai do server trả về)
    const wsKeys = Object.keys(D.spec.websocket || {});
    if (wsKeys.length && !D.search) {
      const wsColl = wsKeys.some((k) => ('ws:' + k) === D.current) ? '' : ' collapsed';
      html += `<div class="ad-group${wsColl}">
        <div class="ad-group-h" data-grp="__ws"><i class="bi bi-diagram-3"></i> WebSocket <span class="ad-count">${wsKeys.length}</span><i class="bi bi-chevron-down ms-auto ad-chev"></i></div>
        <div class="ad-group-body">${wsKeys.map((k) => {
          const w = D.spec.websocket[k];
          return `<div class="ad-item ${D.current === 'ws:' + k ? 'active' : ''}" data-ep="ws:${k}"><span class="ad-m m-ws">WS</span><span class="ad-path">${esc(w.address)}</span></div>`;
        }).join('')}</div></div>`;
    }
    return html;
  }


  function renderDetail(e) {
    const st = e.status || 'stable';
    const respCodes = Object.keys(e.responses || {});
    let html = `<div class="ad-detail fade-in">
      <div class="ad-head">
        <span class="ad-m lg ${methodColor[e.method]}">${e.method}</span>
        <code class="ad-url">${esc(e.path)}</code>
        <span class="ad-badge ${statusColor[st]}">${st}</span>
        <span class="ad-authpill" title="${esc(tr('apikey_desc'))}"><i class="bi bi-key-fill"></i> API Key</span>
      </div>
      <h5 class="ad-title">${esc(t(e.summary))}</h5>
      ${t(e.description) ? `<p class="ad-desc">${esc(t(e.description))}</p>` : ''}`;

    // Headers
    if (e.headers && e.headers.length) {
      html += `<h6 class="ad-h6">${tr('headers')}</h6><table class="ad-table"><tbody>${e.headers.map((h) =>
        `<tr><td class="mono">${esc(h.name)}</td><td class="mono text-info">${esc(h.value)}</td><td class="text-secondary small">${h.required ? '<span class="req">required</span> ' : ''}${h.desc ? esc(t(h.desc)) : ''}</td></tr>`).join('')}</tbody></table>`;
    }
    // Path params + query
    const params = (e.pathParams || []).map((p) => ({ ...p, in: 'path', required: true }))
      .concat((e.query || []).map((q) => ({ ...q, in: 'query' })));
    if (params.length) {
      html += `<h6 class="ad-h6">${tr('pathq')}</h6><table class="ad-table"><thead><tr><th>Name</th><th>In</th><th>${tr('desc')}</th></tr></thead><tbody>${params.map((p) =>
        `<tr><td class="mono">${esc(p.name)} ${p.required ? '<span class="req">*</span>' : ''}</td><td><span class="ad-in">${p.in}</span></td><td class="text-secondary small">${p.desc ? esc(t(p.desc)) : ''}</td></tr>`).join('')}</tbody></table>`;
    }
    // Body fields
    if (e.body && e.body.fields && e.body.fields.length) {
      html += `<h6 class="ad-h6">${tr('reqbody')}</h6><table class="ad-table"><thead><tr><th>Field</th><th>Type</th><th></th><th>${tr('desc')}</th></tr></thead><tbody>${e.body.fields.map((f) =>
        `<tr><td class="mono">${esc(f.name)}</td><td class="mono text-info">${esc(f.type)}</td><td>${f.required ? '<span class="req">required</span>' : '<span class="text-secondary small">optional</span>'}</td><td class="text-secondary small">${f.desc ? esc(t(f.desc)) : ''}</td></tr>`).join('')}</tbody></table>`;
    }

    // Try panel
    html += `<h6 class="ad-h6">${tr('try')} API</h6>
      <div class="ad-try">
        <div class="ad-try-params"></div>
        ${e.body ? `<label class="form-label small mt-2">${tr('body')}</label><textarea class="form-control mono ad-try-body" rows="6">${esc(JSON.stringify(e.body.example, null, 2))}</textarea>` : ''}
        <div class="d-flex gap-2 mt-2">
          <button class="btn btn-warning btn-sm ad-send"><i class="bi bi-play-fill"></i> ${tr('send')}</button>
          <span class="ad-try-status small align-self-center text-secondary"></span>
        </div>
        <div class="ad-try-resp mt-2"></div>
      </div>`;

    // Code samples
    html += `<h6 class="ad-h6">Code</h6>
      <div class="ad-code">
        <div class="ad-code-tabs">${CODE_LANGS.map(([k, lbl], i) =>
          `<button class="ad-tab ${i === 0 ? 'active' : ''}" data-lang="${k}">${lbl}</button>`).join('')}</div>
        <div class="ad-code-body"><button class="ad-copy" title="${tr('copy')}"><i class="bi bi-clipboard"></i></button><pre class="ad-code-pre"></pre></div>
      </div>`;

    // Responses + errors
    html += `<h6 class="ad-h6">${tr('response')} · ${tr('example')}</h6>`;
    respCodes.forEach((code) => {
      html += `<div class="ad-resp"><span class="ad-badge ${String(code).startsWith('2') ? 'st-stable' : 'st-beta'}">${code}</span>
        <pre class="ad-json">${highlightJson(e.responses[code].example)}</pre></div>`;
    });
    if (e.errors && e.errors.length) {
      html += `<h6 class="ad-h6">${tr('errors')}</h6>`;
      e.errors.forEach((er) => {
        html += `<div class="ad-resp"><span class="ad-badge st-dep">${er.code} ${esc(er.message)}</span>
          <pre class="ad-json">${highlightJson(er.example)}</pre></div>`;
      });
    }

    html += `</div>`;
    return html;
  }

  function renderWs(which) {
    const w = D.spec.websocket[which];
    let html = `<div class="ad-detail fade-in">
      <div class="ad-head"><span class="ad-m lg m-ws">WS</span><code class="ad-url">${esc(w.address)}</code></div>
      <h5 class="mt-2">${esc(t(w.title))}</h5>`;
    if (w.auth) html += `<div class="ad-auth auth-lock"><i class="bi bi-lock-fill"></i><div><b>${tr('auth')}</b><div class="small text-secondary">${esc(t(w.auth))}</div></div></div>`;
    if (w.fullExample) html += `<p class="mono text-info">${esc(w.fullExample)}</p>`;
    if (w.protocol) html += `<h6 class="ad-h6">${tr('proto')}</h6><p class="text-secondary">${esc(t(w.protocol))}</p>`;
    if (w.heartbeat) html += `<h6 class="ad-h6">Heartbeat / Reconnect</h6><p class="text-secondary">${esc(t(w.heartbeat))}</p>`;
    if (w.receive) {
      html += `<h6 class="ad-h6">${tr('receive')}</h6><table class="ad-table"><thead><tr><th>Event</th><th>${tr('desc')}</th><th>Payload</th></tr></thead><tbody>${w.receive.map((r) =>
        `<tr><td class="mono text-info">${esc(r.event)}</td><td class="small text-secondary">${esc(t(r.desc))}</td><td><code class="small">${esc(JSON.stringify(r.payload))}</code></td></tr>`).join('')}</tbody></table>`;
    }
    if (w.events) {
      html += `<h6 class="ad-h6">${tr('emit')}</h6><table class="ad-table"><tbody>${w.events.map((r) =>
        `<tr><td class="mono text-warning">${esc(r.event)}</td><td class="small text-secondary">${esc(t(r.desc))}</td></tr>`).join('')}</tbody></table>`;
    }
    if (w.example) {
      html += `<h6 class="ad-h6">${tr('example')}</h6><div class="ad-code"><div class="ad-code-body"><button class="ad-copy" data-static="1"><i class="bi bi-clipboard"></i></button><pre class="ad-code-pre">${esc(w.example)}</pre></div></div>`;
    }
    html += `</div>`;
    return html;
  }

  /* ----------------- Try (gọi thật) ----------------- */
  async function runTry(e, root) {
    const statusEl = root.querySelector('.ad-try-status');
    const respEl = root.querySelector('.ad-try-resp');
    statusEl.textContent = tr('running');
    respEl.innerHTML = '';
    // build path
    let path = e.path;
    root.querySelectorAll('.ad-try-param[data-kind="path"]').forEach((inp) => {
      path = path.replace('{' + inp.dataset.name + '}', encodeURIComponent(inp.value || ''));
    });
    const qs = [];
    root.querySelectorAll('.ad-try-param[data-kind="query"]').forEach((inp) => {
      if (inp.value) qs.push(inp.dataset.name + '=' + encodeURIComponent(inp.value));
    });
    if (qs.length) path += '?' + qs.join('&');

    const opts = { method: e.method, credentials: 'same-origin', headers: {} };
    if (e.method !== 'GET') opts.headers['x-csrf-token'] = getCookie('csrf_token');
    const bodyEl = root.querySelector('.ad-try-body');
    if (bodyEl && e.method !== 'GET') {
      try { JSON.parse(bodyEl.value); } catch (_) { statusEl.textContent = 'JSON không hợp lệ'; return; }
      opts.headers['Content-Type'] = 'application/json';
      opts.body = bodyEl.value;
    }
    const start = performance.now();
    try {
      const res = await fetch(path, opts);
      const ms = Math.round(performance.now() - start);
      let data; const ct = res.headers.get('content-type') || '';
      data = ct.includes('json') ? await res.json() : await res.text();
      statusEl.innerHTML = `<span class="ad-badge ${res.ok ? 'st-stable' : 'st-dep'}">${res.status}</span> ${ms}ms`;
      respEl.innerHTML = `<pre class="ad-json">${highlightJson(data)}</pre>`;
    } catch (ex) {
      statusEl.innerHTML = `<span class="ad-badge st-dep">ERR</span>`;
      respEl.innerHTML = `<pre class="ad-json">${esc(ex.message)}</pre>`;
    }
  }

  /* ----------------- gắn sự kiện chi tiết ----------------- */
  function wireDetail(e, panel) {
    // Try params
    const pbox = panel.querySelector('.ad-try-params');
    if (pbox) {
      const params = (e.pathParams || []).map((p) => ({ ...p, kind: 'path' }))
        .concat((e.query || []).map((q) => ({ ...q, kind: 'query' })));
      pbox.innerHTML = params.map((p) =>
        `<div class="mb-1"><label class="form-label small mb-0">${esc(p.name)} <span class="ad-in">${p.kind}</span></label>
         <input class="form-control form-control-sm mono ad-try-param" data-kind="${p.kind}" data-name="${esc(p.name)}" value="${esc(p.example || '')}"></div>`).join('');
    }
    const sendBtn = panel.querySelector('.ad-send');
    if (sendBtn) sendBtn.addEventListener('click', () => runTry(e, panel));

    // Code tabs
    const pre = panel.querySelector('.ad-code-pre');
    const setLang = (lang) => { pre.dataset.lang = lang; pre.textContent = sampleFor(lang, e); };
    setLang('curl');
    panel.querySelectorAll('.ad-tab').forEach((tab) => tab.addEventListener('click', () => {
      panel.querySelectorAll('.ad-tab').forEach((x) => x.classList.remove('active'));
      tab.classList.add('active'); setLang(tab.dataset.lang);
    }));
    const copyBtn = panel.querySelector('.ad-copy');
    if (copyBtn) copyBtn.addEventListener('click', () => {
      navigator.clipboard.writeText(pre.textContent).then(() => toast(tr('copy') + ' ✓', 'ok'));
    });
  }

  /* ----------------- hộp API Key (hiển thị key thật) ----------------- */
  function apiKeyBoxHtml() {
    return `<div class="ad-key">
      <div class="small text-secondary mb-1 d-flex justify-content-between">
        <span><i class="bi bi-key-fill text-warning"></i> API Key${D.apiKeys && D.apiKeys.length > 1 ? ' (' + D.apiKeys.length + ')' : ''}</span>
      </div>
      <div class="input-group input-group-sm">
        <input class="form-control mono ad-key-input" value="${esc(D.apiKey || '')}" readonly onclick="this.select()" placeholder="chưa có key">
        <button class="btn btn-outline-info ad-key-copy" title="Copy"><i class="bi bi-clipboard"></i></button>
        <button class="btn btn-outline-warning ad-key-regen" title="Đổi API Key mới"><i class="bi bi-arrow-repeat"></i></button>
      </div>
    </div>`;
  }

  function copyKey() {
    const doCopy = window.copyText || ((txt) => navigator.clipboard && navigator.clipboard.writeText(txt));
    Promise.resolve(doCopy(D.apiKey)).then((ok) => toast(ok === false ? 'Không copy được, hãy chọn & Ctrl+C' : 'Đã copy API Key', ok === false ? 'err' : 'ok'));
  }

  async function regenKey() {
    // Hộp xác nhận của Dashboard (admin.js) — không dùng confirm() của trình duyệt.
    const ok = await window.confirmDialog({ title: 'Đổi API Key mới?', message: 'Key hiện tại sẽ NGỪNG hoạt động ngay lập tức — mọi phone/tool đang dùng key cũ phải cập nhật.', confirmText: 'Đổi key', confirmIcon: 'bi-arrow-repeat' });
    if (!ok) return;
    const btns = document.querySelectorAll('.ad-key-regen');
    btns.forEach((b) => { b.disabled = true; b.innerHTML = '<span class="spinner-border spinner-border-sm"></span>'; });
    try {
      const res = await fetch('/api/docs/apikey/regenerate', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'x-csrf-token': getCookie('csrf_token'), 'Content-Type': 'application/json' },
      });
      let d = {};
      try { d = await res.json(); } catch (_) {}
      if (!res.ok || !d.ok) {
        toast(d.error || ('Lỗi đổi key (HTTP ' + res.status + ')'), 'err');
        btns.forEach((b) => { b.disabled = false; b.innerHTML = '<i class="bi bi-arrow-repeat"></i>'; });
        return;
      }
      D.apiKey = d.key; D.apiKeys = d.keys || [d.key];
      // Vẽ lại toàn bộ để MỌI nơi (sidebar + Overview + code mẫu) đồng bộ key mới
      if (D.container) paint(D.container);
      toast('Đã tạo API Key mới ✓', 'ok');
    } catch (ex) {
      toast('Lỗi kết nối khi đổi key', 'err');
      btns.forEach((b) => { b.disabled = false; b.innerHTML = '<i class="bi bi-arrow-repeat"></i>'; });
    }
  }

  function wireKeyBox(root) {
    const c = root.querySelector('.ad-key-copy'); if (c) c.onclick = copyKey;
    const r = root.querySelector('.ad-key-regen'); if (r) r.onclick = regenKey;
  }

  /* ----------------- Overview (hiện ngay khi mở API Documentation) ----------------- */
  function renderOverview() {
    return `<div class="ad-detail fade-in">
      <span class="ad-badge st-stable">v${esc((D.spec.meta && D.spec.meta.version) || '1.0.0')}</span>
      <h4 class="mt-2 mb-1">${esc((D.spec.meta && D.spec.meta.title) || 'API Documentation')}</h4>
      <p class="text-secondary">${esc(D.spec.meta ? t(D.spec.meta.description) : '')} ${D.lang === 'en' ? 'Public REST API for developer integration.' : 'REST API công khai dành cho Developer tích hợp.'}</p>

      <h6 class="ad-h6">${tr('apikey_title')}</h6>
      <p class="ad-desc">${tr('apikey_desc')}</p>
      <div class="ov-key">${apiKeyBoxHtml()}</div>
    </div>`;
  }
  function wireOverview(root) {
    wireKeyBox(root);
  }

  /* ----------------- vẽ toàn trang ----------------- */
  function paint(container) {
    container.innerHTML = `
      <div class="apidocs">
        <div class="ad-overlay" id="adOverlay"></div>
        <div class="ad-side glass">
          <div class="ad-search"><i class="bi bi-search"></i><input id="adSearch" placeholder="${tr('search')}" value="${esc(D.search)}"></div>
          <div class="ad-filters">${['GET', 'POST', 'PUT', 'DELETE'].map((m) =>
            `<button class="ad-fbtn ${methodColor[m]} ${D.methods.has(m) ? 'on' : ''}" data-m="${m}">${m}</button>`).join('')}</div>
          <div class="ad-menu" id="adMenu">${renderMenu()}</div>
        </div>
        <div class="ad-main">
          <div class="ad-topbar glass">
            <button class="ad-burger" id="adBurger" aria-label="menu"><i class="bi bi-list"></i></button>
            <div class="text-secondary small fw-semibold ad-topttl"><i class="bi bi-file-earmark-code me-1"></i>API Documentation</div>
            <div class="d-flex gap-2 ms-auto">
              <div class="ad-lang btn-group btn-group-sm">
                <button class="btn ${D.lang === 'vi' ? 'btn-info' : 'btn-outline-info'}" data-lang="vi">VI</button>
                <button class="btn ${D.lang === 'en' ? 'btn-info' : 'btn-outline-info'}" data-lang="en">EN</button>
              </div>
            </div>
          </div>
          <div class="ad-content" id="adContent"></div>
        </div>
      </div>`;

    const menu = container.querySelector('#adMenu');
    const content = container.querySelector('#adContent');

    // Drawer cho màn nhỏ (tablet/phone): mở/đóng sidebar dạng trượt + lớp phủ
    const sideEl = container.querySelector('.ad-side');
    const overlayEl = container.querySelector('#adOverlay');
    const burgerEl = container.querySelector('#adBurger');
    const openSide = (v) => { if (sideEl) sideEl.classList.toggle('open', v); if (overlayEl) overlayEl.classList.toggle('show', v); };
    if (burgerEl) burgerEl.addEventListener('click', () => openSide(!sideEl.classList.contains('open')));
    if (overlayEl) overlayEl.addEventListener('click', () => openSide(false));

    function showCurrent() {
      if (!D.current || D.current === 'overview') { content.innerHTML = renderOverview(); wireOverview(content); return; }
      if (D.current.startsWith('ws:')) { content.innerHTML = renderWs(D.current.slice(3)); return; }
      const e = D.spec.endpoints.find((x) => x.id === D.current);
      if (!e) { content.innerHTML = renderOverview(); wireOverview(content); return; }
      content.innerHTML = renderDetail(e);
      wireDetail(e, content.querySelector('.ad-detail'));
    }

    // menu clicks (delegate)
    menu.addEventListener('click', (ev) => {
      const grp = ev.target.closest('.ad-group-h');
      if (grp) { grp.parentElement.classList.toggle('collapsed'); return; }
      const item = ev.target.closest('.ad-item');
      if (item) {
        D.current = item.dataset.ep;
        menu.querySelectorAll('.ad-item').forEach((x) => x.classList.toggle('active', x === item));
        showCurrent();
        openSide(false); // chọn xong -> đóng drawer để xem nội dung ngay (phone)
      }
    });
    // Cho phép chọn endpoint từ bảng Overview (data-goto)
    content.addEventListener('click', (ev) => {
      const g = ev.target.closest('[data-goto]'); if (!g) return;
      D.current = g.dataset.goto;
      menu.querySelectorAll('.ad-item').forEach((x) => x.classList.toggle('active', x.dataset.ep === D.current));
      showCurrent();
      openSide(false);
    });

    // API key box (copy + regenerate)
    wireKeyBox(container);

    // search
    const searchEl = container.querySelector('#adSearch');
    searchEl.addEventListener('input', () => { D.search = searchEl.value; menu.innerHTML = renderMenu(); });

    // filters
    container.querySelectorAll('.ad-fbtn').forEach((b) => b.addEventListener('click', () => {
      const m = b.dataset.m;
      if (D.methods.has(m)) D.methods.delete(m); else D.methods.add(m);
      b.classList.toggle('on');
      menu.innerHTML = renderMenu();
    }));

    // language
    container.querySelectorAll('.ad-lang [data-lang]').forEach((b) => b.addEventListener('click', () => {
      D.lang = b.dataset.lang; localStorage.setItem('apidocs_lang', D.lang);
      paint(container);
    }));

    // (Theme bám theo data-bs-theme toàn cục — nút Sáng/Tối trên header admin điều khiển)

    showCurrent();
  }

  /* ----------------- entry ----------------- */
  window.renderApiDocs = async function (container) {
    container.innerHTML = '<div class="text-center text-secondary py-5"><div class="spinner-border"></div></div>';
    try {
      D.container = container;
      if (!D.spec) await loadSpec();
      if (!D.current) D.current = 'overview'; // mở là thấy trang Bắt đầu (Tổng quan) ngay
      paint(container);
    } catch (ex) {
      container.innerHTML = `<div class="alert alert-danger">Lỗi tải tài liệu: ${esc(ex.message)}</div>`;
    }
  };
})();
