/**
 * services/janitor.js
 * -----------------------------------------------------------------------------
 * DỌN RÁC ĐỊNH KỲ (mỗi 24h) — ĐỘC LẬP HOÀN TOÀN với luồng xem/điều khiển.
 *
 * Nguyên tắc an toàn:
 *  - Mọi thao tác bọc try/catch riêng: lỗi janitor KHÔNG bao giờ ảnh hưởng code chính.
 *  - Chỉ XOÁ dữ liệu ĐÃ CHẾT / QUÁ CŨ theo tham số giữ-lại; không đụng dữ liệu đang dùng.
 *  - Timer riêng, không chen vào monitor/proxy.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const db = require('../database/db');
const config = require('../config/config');
const logger = require('./logger');
const bruteforce = require('./bruteforce');

const DAY = 24 * 60 * 60 * 1000;

// ---- Tham số GIỮ-LẠI (đủ để tra cứu, vẫn không phình vô hạn) ----
const SESSION_GRACE_MS = 1 * DAY;   // phiên đã chết (revoked/hết hạn) + tạo cách đây > 1 ngày -> xoá
const LINK_GRACE_MS    = 7 * DAY;   // link chia sẻ đã revoked/hết hạn + tạo cách đây > 7 ngày -> xoá (đủ thời gian tra cứu)
const LOG_DAYS_KEEP    = 30;        // giữ log DB 30 ngày...
const LOG_ROWS_KEEP    = 20000;     // ...và tối đa 20.000 dòng mới nhất
const FILE_DAYS_KEEP   = 30;        // xoá file .log cũ hơn 30 ngày
const INTERVAL_MS      = 1 * DAY;   // 24h chạy 1 lần
const FIRST_DELAY_MS   = 60 * 1000; // lần đầu chạy sau 60s (để server ổn định)

let timer = null;
let firstT = null;

/** Dọn bảng sessions + logs trong DB. Trả số dòng đã xoá từng loại. */
async function sweepDb() {
  const now = Date.now();
  const out = { sessions: 0, links: 0, logsByDay: 0, logsByCap: 0 };
  // 1) Phiên đã CHẾT (revoked hoặc hết hạn) và tạo cách đây > grace -> xoá.
  try {
    const r = await db.run(
      'DELETE FROM sessions WHERE (revoked=1 OR (expires_at IS NOT NULL AND expires_at < ?)) AND created_at < ?',
      [now, now - SESSION_GRACE_MS]
    );
    out.sessions = (r && r.changes) || 0;
  } catch (_) {}
  // 1b) Link chia sẻ đã CHẾT (revoked hoặc hết hạn) và tạo cách đây > grace -> xoá.
  try {
    const r = await db.run(
      'DELETE FROM links WHERE (revoked=1 OR (expires_at IS NOT NULL AND expires_at < ?)) AND created_at < ?',
      [now, now - LINK_GRACE_MS]
    );
    out.links = (r && r.changes) || 0;
  } catch (_) {}
  // 2) logs cũ hơn N ngày.
  try {
    const r = await db.run('DELETE FROM logs WHERE ts < ?', [now - LOG_DAYS_KEEP * DAY]);
    out.logsByDay = (r && r.changes) || 0;
  } catch (_) {}
  // 3) logs vẫn quá nhiều -> chỉ giữ N dòng mới nhất.
  try {
    const c = await db.get('SELECT COUNT(*) n FROM logs');
    if (c && c.n > LOG_ROWS_KEEP) {
      const r = await db.run('DELETE FROM logs WHERE id NOT IN (SELECT id FROM logs ORDER BY id DESC LIMIT ?)', [LOG_ROWS_KEEP]);
      out.logsByCap = (r && r.changes) || 0;
    }
  } catch (_) {}
  return out;
}

/** Xoá file .log cũ hơn N ngày. File đang ghi có mtime MỚI -> luôn được giữ lại. */
function sweepFiles() {
  let removed = 0;
  try {
    const dir = config.paths.logs;
    const cut = Date.now() - FILE_DAYS_KEEP * DAY;
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.log')) continue;
      const fp = path.join(dir, f);
      try {
        const st = fs.statSync(fp);
        if (st.isFile() && st.mtimeMs < cut) { fs.unlinkSync(fp); removed++; }
      } catch (_) {}
    }
  } catch (_) {}
  return removed;
}

/** Co file WAL (chỉ SQLite) -> trả dung lượng đĩa. Không bắt buộc, lỗi thì bỏ qua. */
function checkpointWal() {
  try {
    if (db.type === 'sqlite' && typeof db.raw === 'function') {
      const conn = db.raw();
      if (conn && conn.pragma) conn.pragma('wal_checkpoint(TRUNCATE)');
    }
  } catch (_) {}
}

/** Một lần dọn đầy đủ. Không ném lỗi ra ngoài. */
async function runOnce() {
  try {
    const dbRes = await sweepDb();
    const files = sweepFiles();
    const bf = (typeof bruteforce.sweep === 'function' && bruteforce.sweep()) || 0;
    checkpointWal();
    const total = dbRes.sessions + dbRes.links + dbRes.logsByDay + dbRes.logsByCap + files + bf;
    if (total > 0) { // chỉ ghi Nhật ký khi CÓ dọn gì đó (tránh nhiễu)
      await logger.info('janitor', {
        message: `Dọn rác: sessions=${dbRes.sessions}, links=${dbRes.links}, logs=${dbRes.logsByDay + dbRes.logsByCap}, file=${files}, bruteforce=${bf}`,
      });
    }
    return { ...dbRes, files, bruteforce: bf };
  } catch (_) { return null; } // janitor tuyệt đối không làm hỏng tiến trình
}

function start() {
  if (timer) return;
  firstT = setTimeout(runOnce, FIRST_DELAY_MS);
  timer = setInterval(runOnce, INTERVAL_MS);
  if (timer.unref) timer.unref();       // không giữ tiến trình sống chỉ vì timer janitor
  if (firstT.unref) firstT.unref();
}
function stop() {
  if (timer) { clearInterval(timer); timer = null; }
  if (firstT) { clearTimeout(firstT); firstT = null; }
}

module.exports = { start, stop, runOnce };
