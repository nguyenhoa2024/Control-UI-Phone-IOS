/**
 * tools/test/so-sanh.js — SO XEN KẼ đường khách và đường Control All trên CÙNG máy.
 * Xen kẽ để loại nhiễu: đường hầm dao động tới 4 lần giữa hai lần đo cách nhau vài phút.
 *
 * Dùng:  node tools/test/so-sanh.js --may=32 --muc=can --luot=2
 */
'use strict';
const { execFileSync } = require('child_process');
const path = require('path');
const arg = (k, d) => { const m = process.argv.find((a) => a.startsWith('--' + k + '=')); return m ? m.split('=')[1] : d; };
const MAY = arg('may', '32'), MUC = arg('muc', 'can'), LUOT = +arg('luot', 2), QUA = arg('qua', 'domain');
const SC = path.join(__dirname, 'do-luong.js');
console.log('  So xen ke tren may ' + MAY + ', muc ' + MUC + ', qua ' + QUA + '\n');
for (let i = 1; i <= LUOT; i++) {
  for (const duong of ['admin', 'khach']) {
    process.stdout.write('  [luot ' + i + '] ');
    try {
      const out = execFileSync('node', [SC, '--may=' + MAY, '--duong=' + duong, '--muc=' + MUC, '--qua=' + QUA, '--giay=12'],
        { encoding: 'utf8', timeout: 120000 });
      const dong = out.trim().split('\n').filter((l) => /h\/giay/.test(l));
      console.log(dong.length ? dong[dong.length - 1].trim() : '(khong doc duoc)');
    } catch (e) { console.log('LOI: ' + String(e.message).slice(0, 80)); }
  }
}
