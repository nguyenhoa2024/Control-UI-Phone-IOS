# Khôi phục chế độ XEM QUA VNC (đã gỡ khỏi runtime — lưu phòng ngừa)

> Ngày gỡ: 2026-07 (bản hiện tại chỉ còn "View Control" — XXTouch web screen `xvc-proxy.js`).
> Toàn bộ code VNC được giữ nguyên trong thư mục này. Muốn dùng lại → làm theo hướng dẫn dưới.

## PROMPT tái tạo nhanh (dán cho Claude Code)

```
Khôi phục lại chế độ xem màn hình qua VNC (RFB) song song với View Control.
Code gốc nằm ở _archive/vnc-viewing/. Hãy:
1. Copy lại 3 file: _archive/vnc-viewing/vnc-proxy.js -> services/vnc-proxy.js,
   des.js -> services/des.js, vnc-ws.js -> websocket/vnc-ws.js.
2. Copy lại thư viện noVNC: _archive/vnc-viewing/novnc -> public/novnc
   (hoặc chạy: node scripts/copy-novnc.js).
3. Trong server.js: thêm lại `const vncWS = require('./websocket/vnc-ws');`,
   `vncWS.attachIO(io);`, route static `app.use('/novnc', express.static(config.paths.novnc,{maxAge:'7d'}))`,
   và nhánh upgrade `if (pathname === '/ws/vnc') vncWS.handleUpgrade(req, socket, head);`.
4. Trang khách public/view/index.html: khôi phục bản _archive/vnc-viewing/view-index-with-novnc.html
   (có sẵn noVNC + nhánh: nếu screen_type==='xxxviewcontrol' -> /view/<slug>/xscreen/, ngược lại connectVNC()).
5. Admin form (public/static/js/admin.js): thêm lại option loại màn value="vnc" + nhãn Port VNC (5900).
6. Thiết bị VNC cần: host, port(5900), vnc_password_enc (đã có sẵn cột trong DB, không cần migrate lại).
Sau đó restart PM2 và test noVNC WSS.
```

## Cách hoạt động (tóm tắt kiến trúc VNC)

- iPhone chạy CatVNC (RFB, port **5900**).
- `services/vnc-proxy.js`: bắc cầu **WS ↔ TCP**, RFB-aware. Tự xác thực VNC bằng **DES** ở server
  (browser KHÔNG thấy password VNC), chào "None" với noVNC, lọc input khi view-only.
- `services/des.js`: DES thuần JS (OpenSSL 3 tắt des-ecb). Đã verify FIPS vector `85E813540F0AB405`.
- `websocket/vnc-ws.js`: route **`/ws/vnc`**, xác thực phiên khách (cookie view_token),
  giới hạn `max_viewers`, `sessions.register()` viewer, rồi gọi `vncProxy.bridge()`.
- noVNC ở `public/novnc/core/rfb.js` (import trong public/view/index.html).
- DB: thiết bị lưu `host`, `port`(5900), `vnc_password_enc` (AES-256). Các cột NÀY VẪN CÒN trong schema/migrate
  (không xoá) nên khôi phục không cần đụng DB.

## Còn giữ nguyên (không cần khôi phục)
- Cột DB: `vnc_password_enc`, `port` — vẫn tồn tại (schema.js/migrate.js không đổi).
- `services/crypto.js` (dùng chung), `session-store.js` (dùng chung cho cả View Control).
- Tài liệu API (docs/*) có thể còn nhắc VNC — vô hại.

## Đã đổi khi gỡ VNC (để khôi phục thì đảo lại)
- server.js: bỏ require vnc-ws, bỏ `vncWS.attachIO`, bỏ nhánh `/ws/vnc`, bỏ static `/novnc`.
- Xoá services/vnc-proxy.js, services/des.js, websocket/vnc-ws.js (bản gốc ở đây).
- Chuyển public/novnc -> _archive/vnc-viewing/novnc.
- public/view/index.html: viết lại thành trang cổng gọn, chỉ điều hướng View Control;
  thiết bị loại 'vnc' hiện thông báo "đã ngừng hỗ trợ".
- admin.js: bỏ option tạo máy loại VNC (chỉ còn View Control).
