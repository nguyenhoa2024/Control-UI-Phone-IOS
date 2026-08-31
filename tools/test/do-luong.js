/**
 * tools/test/do-luong.js — ĐO một luồng xem, có tạo chuyển động thật trên phone.
 *
 * Dùng:
 *   node tools/test/do-luong.js --may=32 --duong=khach --muc=can --qua=domain
 *   node tools/test/do-luong.js --may=32 --duong=admin  --qua=lan
 *
 *   --duong  khach | admin   (khach = link gửi khách · admin = cửa sổ Control All)
 *   --muc    muot | can | net
 *   --qua    lan | domain
 *   --giay   số giây đo (mặc định 12)
 *   --vuot   1 = vuốt liên tục trên phone khi đo (mặc định 1)
 */
'use strict';
const http = require('http');
const L = require('./lib');
const WebSocket = require(L.ROOT + '/node_modules/ws');

const arg = (k, d) => {
  const m = process.argv.find((a) => a.startsWith('--' + k + '='));
  return m ? m.split('=').slice(1).join('=') : d;
};
const MAY = +arg('may', 32), DUONG = arg('duong', 'khach'), MUC = arg('muc', 'can');
const QUA = arg('qua', 'domain'), GIAY = +arg('giay', 12), VUOT = arg('vuot', '1') === '1';
const TLS = QUA === 'domain';
// Tên miền lấy từ APP_URL trong .env — không viết cứng, để máy khác dùng được ngay
const CAUHINH = require(L.ROOT + '/config/config');
const HOST = TLS ? new URL(CAUHINH.appUrl).hostname : '127.0.0.1';
const PORT = TLS ? 443 : 8000;
const GOC = (TLS ? 'https://' : 'http://') + HOST + (TLS ? '' : ':8000');

function phone(d, p, body) {
  return new Promise((r) => {
    const q = http.request({ host: d.host, port: d.http_port || 46952, path: p, method: body ? 'POST' : 'GET', agent: false },
      (s) => { s.resume(); s.on('end', () => r()); });
    q.on('error', () => r()); q.setTimeout(5000, () => { q.destroy(); r(); });
    if (body) q.write(body); q.end();
  });
}
function post(p, cookie) {
  return new Promise((r) => {
    const mod = TLS ? require('https') : http;
    const q = mod.request({ host: HOST, port: PORT, path: p, method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json', 'Content-Length': 2 } },
      (s) => { s.resume(); s.on('end', () => r(s.statusCode)); });
    q.on('error', () => r(0)); q.setTimeout(9000, () => { q.destroy(); r(0); }); q.write('{}'); q.end();
  });
}

(async () => {
  const s = await L.taoPhien(MAY, { dieuKhien: true });
  const d = s.device;
  console.log('  may ' + MAY + ' (' + d.name + ') · duong=' + DUONG + ' · muc=' + MUC + ' · qua=' + QUA);

  let vuot = VUOT;
  const chayVuot = async () => {
    while (vuot) {
      await phone(d, '/api/touch/down', JSON.stringify({ finger: 1, x: 600, y: 700 }));
      for (let i = 1; i <= 8; i++) { await L.nghi(30); await phone(d, '/api/touch/move', JSON.stringify({ finger: 1, x: 600 - i * 55, y: 700 })); }
      await phone(d, '/api/touch/up', JSON.stringify({ finger: 1, x: 160, y: 700 }));
      await L.nghi(500);
    }
  };
  if (VUOT) chayVuot();

  const moc = []; let byte = 0;
  try {
    if (DUONG === 'admin') {
      const { io } = require(L.ROOT + '/node_modules/socket.io-client');
      const tok = await L.tokenAdmin();
      const sk = io(GOC, { path: '/socket.io', transports: ['websocket'], extraHeaders: { Cookie: 'admin_token=' + tok } });
      await new Promise((r) => { sk.on('ready', r); sk.on('connect_error', r); setTimeout(r, 12000); });
      sk.on('ctl:v', (u) => { moc.push(Date.now()); byte += (u.byteLength || u.length || 0); sk.emit('ctl:vack'); });
      sk.emit('ctl:sub', { id: MAY, h264: true });
      await L.nghi(3000); moc.length = 0; byte = 0;
      const t0 = Date.now(); await L.nghi(GIAY * 1000);
      L.inKetQua('admin/' + MUC, L.thongKe(moc, byte, (Date.now() - t0) / 1000));
      sk.close();
    } else {
      const ck = 'view_token=' + s.token;
      await post('/view/' + s.slug + '/xscreen/daemon_spawn', ck);
      await L.nghi(800);
      const wsUrl = (TLS ? 'wss://' : 'ws://') + HOST + (TLS ? '' : ':8000') + '/view/' + s.slug + '/xscreen-fs?q=' + MUC;
      const w = new WebSocket(wsUrl, { headers: { Cookie: ck, Origin: GOC } });
      w.on('message', (m, nhiPhan) => {
        if (nhiPhan === false) return;
        const b = Buffer.isBuffer(m) ? m : Buffer.from(m);
        if (b[0] === 1 || b[0] === 2) { moc.push(Date.now()); byte += b.length; }
        else if (b[0] === 3) { moc.push(Date.now()); byte += b.length; const sq = (b[1] << 8) | b[2]; try { w.send(JSON.stringify({ a: sq })); } catch (_) {} }
      });
      w.on('error', (e) => console.log('  loi ket noi: ' + e.message));
      await new Promise((r) => { w.on('open', r); setTimeout(r, 10000); });
      await L.nghi(3000); moc.length = 0; byte = 0;
      const t0 = Date.now(); await L.nghi(GIAY * 1000);
      L.inKetQua('khach/' + MUC, L.thongKe(moc, byte, (Date.now() - t0) / 1000));
      try { w.close(); } catch (_) {}
    }
  } finally {
    vuot = false;
    await phone(d, '/api/touch/up', JSON.stringify({ finger: 1, x: 400, y: 700 }));
    await L.xoaPhien();
  }
  process.exit(0);
})().catch((e) => { console.error('  LOI: ' + e.message); L.xoaPhien().finally(() => process.exit(1)); });
