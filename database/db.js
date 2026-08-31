/**
 * database/db.js
 * -----------------------------------------------------------------------------
 * Lớp trừu tượng CSDL: cùng một API cho cả SQLite (better-sqlite3) và MySQL (mysql2).
 * Tất cả phương thức trả về Promise để code gọi thống nhất (async/await).
 *
 * API:
 *   await db.init()                    -> khởi tạo kết nối
 *   await db.run(sql, params)          -> { lastID, changes }
 *   await db.get(sql, params)          -> row | undefined
 *   await db.all(sql, params)          -> row[]
 *   await db.exec(sqlMulti)            -> chạy nhiều câu lệnh (DDL)
 *   await db.close()
 *
 * Placeholder dùng dấu `?` (tương thích cả hai adapter).
 */
'use strict';

const config = require('../config/config');

let impl = null; // adapter đang dùng

/* ============================ SQLITE ADAPTER ============================ */
function createSqlite() {
  const Database = require('better-sqlite3');
  let conn = null;

  return {
    async init() {
      conn = new Database(config.db.sqlitePath);
      conn.pragma('journal_mode = WAL');
      conn.pragma('foreign_keys = ON');
    },
    async run(sql, params = []) {
      const info = conn.prepare(sql).run(...params);
      return { lastID: Number(info.lastInsertRowid), changes: info.changes };
    },
    async get(sql, params = []) {
      return conn.prepare(sql).get(...params);
    },
    async all(sql, params = []) {
      return conn.prepare(sql).all(...params);
    },
    async exec(sql) {
      conn.exec(sql);
    },
    async close() {
      if (conn) conn.close();
      conn = null;
    },
    raw() { return conn; },
  };
}

/* ============================ MYSQL ADAPTER ============================= */
function createMysql() {
  const mysql = require('mysql2/promise');
  let pool = null;

  return {
    async init() {
      pool = mysql.createPool({
        host: config.db.mysql.host,
        port: config.db.mysql.port,
        user: config.db.mysql.user,
        password: config.db.mysql.password,
        database: config.db.mysql.database,
        waitForConnections: true,
        connectionLimit: 10,
        charset: 'utf8mb4',
      });
      // Kiểm tra kết nối
      const c = await pool.getConnection();
      c.release();
    },
    async run(sql, params = []) {
      const [res] = await pool.execute(sql, params);
      return { lastID: res.insertId || 0, changes: res.affectedRows || 0 };
    },
    async get(sql, params = []) {
      const [rows] = await pool.execute(sql, params);
      return rows[0];
    },
    async all(sql, params = []) {
      const [rows] = await pool.execute(sql, params);
      return rows;
    },
    async exec(sql) {
      // mysql2 execute không chạy nhiều câu; tách theo dấu ; và chạy tuần tự
      const statements = sql.split(/;\s*[\r\n]/).map((s) => s.trim()).filter(Boolean);
      for (const st of statements) {
        await pool.query(st);
      }
    },
    async close() {
      if (pool) await pool.end();
      pool = null;
    },
    raw() { return pool; },
  };
}

/* ============================== FACADE ================================= */
const db = {
  get type() { return config.db.type; },

  async init() {
    if (impl) return db;
    impl = config.db.type === 'mysql' ? createMysql() : createSqlite();
    await impl.init();
    return db;
  },

  run(sql, params) { return impl.run(sql, params); },
  get(sql, params) { return impl.get(sql, params); },
  all(sql, params) { return impl.all(sql, params); },
  exec(sql) { return impl.exec(sql); },
  close() { return impl ? impl.close() : Promise.resolve(); },
  raw() { return impl ? impl.raw() : null; },
};

module.exports = db;
