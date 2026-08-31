/**
 * tools/test/suc-khoe.js — kiểm tra sức khoẻ + rò rỉ.
 * Dùng:  node tools/test/suc-khoe.js [--vong=4]
 */
'use strict';
const { execSync } = require('child_process');
const http = require('http'), https = require('https');
const L = require('./lib');
const WebSocket = require(L.ROOT + '/node_modules/ws');
const arg = (k, d) => { const m = process.argv.find((a) => a.startsWith('--' + k + '=')); return m ? +m.split('=')[1] : d; };
const VONG = arg('vong', 4);

function ps() {
  try {
    const o = execSync('powershell -NoProfile -Command "'
      + '$p = Get-NetTCPConnection -LocalPort 8000 -State Listen | Select-Object -First 1;'
      + '$n = Get-CimInstance Win32_Process -Filter (\'ProcessId=\' + $p.OwningProcess);'
      + 'Write-Output ([math]::Round($n.WorkingSetSize/1MB)); Write-Output $n.HandleCount;'
      + 'Write-Output @(Get-Process ffmpeg -ErrorAction SilentlyContinue).Count"',
      { encoding: 'utf8', timeout: 20000 }).trim().split(/\s+/);
    return { ram: +o[0], handle: +o[1], ffmpeg: +o[2] };
  } catch (_) { return { ram: -1, handle: -1, ffmpeg: -1 }; }
}
function http200(url) {
  return new Promise((r) => {
    const mod = url.startsWith('https') ? https : http;
    mod.get(url, (s) => { s.resume(); s.on('end', () => r(s.statusCode)); }).on('error', () => r(0));
  });
}

(async () => {
  console.log('=== SUC KHOE ===');
  console.log('  admin LAN:    HTTP ' + await http200('http://127.0.0.1:8000/admin/'));
  console.log('  admin domain: HTTP ' + await http200(require(L.ROOT + '/config/config').appUrl + '/admin/'));
  ['./services/h264', './services/view-stream', './services/ctl-stream', './services/grid-stream',
   './services/xvc-proxy', './services/monitor'].forEach((m) => require(L.ROOT + '/' + m.slice(2)));
  console.log('  module server: OK');
  const moc = ps();
  console.log('  RAM ' + moc.ram + ' MB · handle ' + moc.handle + ' · ffmpeg ' + moc.ffmpeg);

  console.log('\n=== RO RI: ' + VONG + ' vong mo/dong ket noi ===');
  for (let v = 1; v <= VONG; v++) {
    const s = await L.taoPhien(32, { dieuKhien: true });
    const ws = [];
    for (let i = 0; i < 3; i++) {
      const w = new WebSocket('ws://127.0.0.1:8000/view/' + s.slug + '/xscreen-fs?q=can',
        { headers: { Cookie: 'view_token=' + s.token, Origin: 'http://127.0.0.1:8000' } });
      w.on('error', () => {}); w.on('message', () => {}); ws.push(w);
    }
    await L.nghi(6000);
    ws.forEach((w) => { try { w.close(); } catch (_) {} });
    await L.xoaPhien();
    await L.nghi(3000);
    const m = ps();
    console.log('  vong ' + v + ': RAM ' + m.ram + ' MB (' + (m.ram - moc.ram >= 0 ? '+' : '') + (m.ram - moc.ram)
      + ') · handle ' + m.handle + ' · ffmpeg ' + m.ffmpeg);
  }
  console.log('  cho 20s cho bo ma hoa tu tat...');
  await L.nghi(20000);
  const cuoi = ps();
  console.log('  sau cung: RAM ' + cuoi.ram + ' MB (' + (cuoi.ram - moc.ram >= 0 ? '+' : '') + (cuoi.ram - moc.ram)
    + ') · ffmpeg ' + cuoi.ffmpeg + (cuoi.ffmpeg === 0 ? '  -> DA DON SACH' : '  -> CON SOT'));
  process.exit(0);
})().catch((e) => { console.error('LOI: ' + e.message); process.exit(1); });
