/* Bản Node tương đương gobench: cùng dàn phone, cùng cách lấy ảnh + băm.
   Viết theo đúng lối Node vẫn dùng trong dự án (http.Agent giữ kết nối, vòng lặp bất đồng bộ). */
'use strict';
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');

const hosts = fs.readFileSync(__dirname + '/hosts.txt', 'utf8').split('\n').map(s => s.trim()).filter(Boolean);
const SECS = Number(process.argv[2] || 12);
const MULT = Number(process.argv[3] || 1);
let all = [];
for (let k = 0; k < MULT; k++) all = all.concat(hosts);

const agent = new http.Agent({ keepAlive: true, maxSockets: 8, maxFreeSockets: 8, keepAliveMsecs: 30000 });

let fetches = 0, failed = 0, bytes = 0, changed = 0;
const lat = [];
const seen = new Map();
let maxRSS = 0;

function get(host) {
  return new Promise((resolve) => {
    const [h, p] = host.split(':');
    const t0 = Date.now();
    const req = http.get({
      host: h, port: +p, agent,
      path: '/snapshot?ext=jpg&compress=0.45&zoom=0.3&t=' + process.hrtime.bigint(),
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const b = Buffer.concat(chunks);
        if (!b.length) { failed++; return resolve(); }
        const ms = Date.now() - t0;
        const sum = crypto.createHash('md5').update(b).digest('hex').slice(0, 8);
        fetches++; bytes += b.length; lat.push(ms);
        if (seen.get(host) !== sum) { seen.set(host, sum); changed++; }
        resolve();
      });
    });
    req.on('error', () => { failed++; resolve(); });
    req.setTimeout(3000, () => { req.destroy(); failed++; resolve(); });
  });
}

(async () => {
  const stop = Date.now() + SECS * 1000;
  const mem = setInterval(() => { const r = process.memoryUsage().rss; if (r > maxRSS) maxRSS = r; }, 150);
  const t0 = Date.now();
  // mỗi phone một vòng riêng, chạy song song — tương đương goroutine bên Go
  await Promise.all(all.map(async (host) => {
    while (Date.now() < stop) await get(host);
  }));
  clearInterval(mem);
  const el = (Date.now() - t0) / 1000;
  lat.sort((a, b) => a - b);
  const p = (f) => lat.length ? lat[Math.min(lat.length - 1, Math.floor(lat.length * f))] : 0;
  console.log(JSON.stringify({
    rounds: all.length, fetches, failed, bytes, seconds: el,
    fetch_per_s: fetches / el, mb_per_s: bytes / 1048576 / el,
    p50_ms: p(0.5), p90_ms: p(0.9), max_rss_mb: Math.round(maxRSS / 1048576),
  }));
  process.exit(0);
})();
