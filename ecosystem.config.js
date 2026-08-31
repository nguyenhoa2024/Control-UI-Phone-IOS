/**
 * ecosystem.config.js — cấu hình PM2
 * Chạy: pm2 start ecosystem.config.js
 * Đã bật watch: PM2 tự restart khi file backend thay đổi (load code mới).
 */
module.exports = {
  apps: [
    {
      name: 'catvnc-gateway',
      script: 'server.js',
      instances: 1,
      exec_mode: 'fork',            // giữ 1 tiến trình (WebSocket có trạng thái)
      max_memory_restart: '500M',
      env: { NODE_ENV: 'production' },
      out_file: './logs/pm2-out.log',
      error_file: './logs/pm2-err.log',
      time: true,

      // --- Tự động reload code mới ---
      // KHÔNG watch 'database' (DB app.db + app.db-wal/-shm ghi liên tục -> restart loop).
      // Sửa file database/*.js thì restart tay: pm2 restart catvnc-gateway
      watch: [
        'server.js', 'config', 'controllers',
        'docs', 'middleware', 'routes', 'services', 'websocket',
      ],
      // Bỏ qua file runtime để tránh restart loop (DB ghi liên tục, log, backup...).
      ignore_watch: [
        'node_modules', 'logs', 'backups', 'uploads', 'public', 'database',
        'app.db', '\\.db', '\\.sqlite', '\\.log', '.git',
      ],
      watch_delay: 800,             // gộp nhiều lần lưu file trong 0.8s
    },
  ],
};
