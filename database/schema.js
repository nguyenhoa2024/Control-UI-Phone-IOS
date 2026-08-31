/**
 * database/schema.js
 * -----------------------------------------------------------------------------
 * Định nghĩa lược đồ (schema) bảng cho cả SQLite và MySQL.
 * Dùng kiểu dữ liệu trung lập; adapter sẽ chuyển đổi nếu cần.
 */
'use strict';

/**
 * Trả về mảng câu lệnh CREATE TABLE phù hợp với loại DB.
 * @param {'sqlite'|'mysql'} type
 * @returns {string[]}
 */
function schemaFor(type) {
  const isMy = type === 'mysql';

  // Kiểu khóa chính tự tăng
  const PK = isMy
    ? 'INT AUTO_INCREMENT PRIMARY KEY'
    : 'INTEGER PRIMARY KEY AUTOINCREMENT';
  const TS = isMy ? 'BIGINT' : 'INTEGER';         // lưu epoch ms
  const TXT = isMy ? 'TEXT' : 'TEXT';
  const VC = (n) => (isMy ? `VARCHAR(${n})` : 'TEXT');
  const INT = isMy ? 'INT' : 'INTEGER';

  const engine = isMy ? ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4' : '';

  return [
    // ---- Admin (người quản trị) ----
    `CREATE TABLE IF NOT EXISTS admins (
      id ${PK},
      username ${VC(64)} NOT NULL UNIQUE,
      password_hash ${VC(255)} NOT NULL,
      role ${VC(16)} NOT NULL DEFAULT 'admin',
      created_at ${TS} NOT NULL
    )${engine}`,

    // ---- Khách hàng ----
    `CREATE TABLE IF NOT EXISTS customers (
      id ${PK},
      name ${VC(191)} NOT NULL,
      phone ${VC(32)},
      note ${TXT},
      created_at ${TS} NOT NULL,
      expires_at ${TS}
    )${engine}`,

    // ---- Thiết bị (iPhone) ----
    `CREATE TABLE IF NOT EXISTS devices (
      id ${PK},
      slug ${VC(64)} NOT NULL UNIQUE,          -- dùng trong link /view/<slug>
      name ${VC(191)} NOT NULL,
      model ${VC(64)},
      ios_version ${VC(32)},
      host ${VC(191)} NOT NULL,                -- IP nội bộ thiết bị (không lộ ra client)
      port ${INT} NOT NULL DEFAULT 5900,       -- cổng VNC (khi screen_type=vnc)
      screen_type ${VC(16)} NOT NULL DEFAULT 'vnc', -- 'vnc' | 'xxxviewcontrol'
      http_port ${INT} NOT NULL DEFAULT 46952, -- XXTouch: cổng HTTP (screen.html/snapshot)
      ws_port ${INT} NOT NULL DEFAULT 46968,   -- XXTouch: cổng WebSocket (RC)
      vnc_password_enc ${TXT},                 -- Password VNC mã hóa AES-256
      web_password_hash ${VC(255)},            -- Password khách (bcrypt - để xác thực)
      web_password_enc ${TXT},                 -- Password khách mã hóa AES (để hiển thị cho admin)
      customer_id ${INT},
      view_only ${INT} NOT NULL DEFAULT 1,
      max_viewers ${INT} NOT NULL DEFAULT 1,   -- 0 = unlimited
      default_link_ttl ${INT} NOT NULL DEFAULT 180, -- thời hạn link mặc định (giây)
      enabled ${INT} NOT NULL DEFAULT 1,
      note ${TXT},
      status ${VC(16)} NOT NULL DEFAULT 'offline',
      last_ping ${INT},                        -- ms
      created_at ${TS} NOT NULL,
      updated_at ${TS} NOT NULL
    )${engine}`,

    // ---- Link chia sẻ có thời hạn ----
    `CREATE TABLE IF NOT EXISTS links (
      id ${PK},
      token ${VC(64)} NOT NULL UNIQUE,
      device_id ${INT} NOT NULL,
      created_at ${TS} NOT NULL,
      expires_at ${TS},                        -- NULL = vĩnh viễn
      rotate_on_expire ${INT} NOT NULL DEFAULT 0, -- hết hạn -> tự đổi mật khẩu thiết bị
      view_only ${INT},                        -- ghi đè chỉ-xem(1)/điều-khiển(0) cho link; NULL = theo thiết bị
      revoked ${INT} NOT NULL DEFAULT 0
    )${engine}`,

    // ---- Phiên xem của khách (viewer session) ----
    `CREATE TABLE IF NOT EXISTS sessions (
      id ${PK},
      sid ${VC(64)} NOT NULL UNIQUE,           -- session id (jti của JWT)
      device_id ${INT} NOT NULL,
      created_at ${TS} NOT NULL,
      expires_at ${TS} NOT NULL,
      ip ${VC(64)},
      user_agent ${VC(255)},
      revoked ${INT} NOT NULL DEFAULT 0
    )${engine}`,

    // ---- Nhật ký ----
    `CREATE TABLE IF NOT EXISTS logs (
      id ${PK},
      ts ${TS} NOT NULL,
      level ${VC(16)} NOT NULL DEFAULT 'info',
      event ${VC(64)} NOT NULL,
      device_id ${INT},
      message ${TXT},
      ip ${VC(64)}
    )${engine}`,

    // ---- Chỉ số thống kê lượt xem (đếm theo ngày) ----
    `CREATE TABLE IF NOT EXISTS view_stats (
      id ${PK},
      day ${VC(10)} NOT NULL UNIQUE,           -- YYYY-MM-DD
      count ${INT} NOT NULL DEFAULT 0
    )${engine}`,
  ];
}

/** Các chỉ mục bổ sung để truy vấn nhanh. */
function indexesFor() {
  return [
    'CREATE INDEX IF NOT EXISTS idx_logs_ts ON logs(ts)',
    'CREATE INDEX IF NOT EXISTS idx_logs_device ON logs(device_id)',
    'CREATE INDEX IF NOT EXISTS idx_sessions_device ON sessions(device_id)',
    'CREATE INDEX IF NOT EXISTS idx_links_device ON links(device_id)',
  ];
}

module.exports = { schemaFor, indexesFor };
