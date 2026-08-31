# CatVNC Gateway — Web Live Screen cho iPhone Jailbreak

Hệ thống Website quản lý & chia sẻ màn hình iPhone Jailbreak (CatVNC) an toàn.
Khách chỉ cần mở web → nhập mật khẩu → xem đúng thiết bị được cấp.
**Khách không bao giờ biết** IP thật, Port VNC, Password VNC hay mạng nội bộ.

Chạy tốt trên **Windows 10/11**, có thể chuyển sang **Ubuntu** không cần sửa code.

---

## Kiến trúc

```
iPhone Jailbreak → CatVNC (RFB/TCP)
        │
        ▼
NodeJS Gateway  ── (RFB-aware proxy, tự xác thực VNC ở server) ──► noVNC (WebSocket) ──► Browser khách
        │
        ├─ Express API + Socket.IO (dashboard realtime)
        ├─ SQLite (mặc định) / MySQL
        └─ JWT · bcrypt · AES-256 · Helmet · Rate limit · CSRF
```

- Browser **chỉ** kết nối tới Gateway (`/ws/vnc`), **không bao giờ** nối trực tiếp CatVNC.
- Gateway đóng vai *client* với iPhone và tự thực hiện **VNC Authentication** bằng
  Password VNC lưu mã hóa AES-256 → trình duyệt không hề thấy password VNC.
- Với trình duyệt, Gateway chỉ chào kiểu bảo mật **None** → noVNC vào thẳng, không cần password VNC.

---

## Cài đặt (Windows)

```powershell
# 1) Cài Node.js LTS (>=18)

# 2) Trong thư mục dự án:
copy .env.example .env
node scripts/gen-aes-key.js      # sinh AES_KEY, dán vào .env
notepad .env                     # đổi JWT_SECRET, SESSION_SECRET, ADMIN_PASSWORD...

npm install                      # cài + tự copy noVNC vào public/novnc
npm run init-db                  # tạo bảng + tài khoản admin
npm start                        # chạy server
```

Hoặc chạy nhanh: `scripts\start.bat`

Mở trình duyệt:
- Admin: `http://localhost:8091/`
- Khách: `http://localhost:8091/view/<slug>`

### Chạy nền bằng PM2
```powershell
npm i -g pm2
pm2 start ecosystem.config.js
pm2 save
```
Chạy như Windows Service: dùng **NSSM** trỏ tới `node server.js` hoặc `pm2`.

---

## Cấu hình `.env`

| Biến | Ý nghĩa |
|------|---------|
| `PORT` | Cổng web (mặc định 8091) |
| `PUBLIC_DOMAIN` | Domain sinh link cho khách |
| `HTTPS_ENABLED` / `HTTPS_KEY` / `HTTPS_CERT` | Bật HTTPS |
| `JWT_SECRET` | Khóa ký JWT |
| `AES_KEY` | 64 ký tự HEX — mã hóa Password VNC (bắt buộc đổi) |
| `SESSION_SECRET` | Ký cookie |
| `SESSION_TIMEOUT` / `LINK_TIMEOUT` | Thời hạn phiên / link (giây) |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | Admin tạo lần đầu khi `init-db` |
| `DB_TYPE` | `sqlite` (mặc định) hoặc `mysql` |
| `MONITOR_INTERVAL` / `PING_TIMEOUT` | Chu kỳ & timeout kiểm tra online |

---

## Tính năng

- **Dashboard realtime**: tổng thiết bị, online/offline, viewer, uptime, RAM, lượt xem ngày/tuần/tháng.
- **Quản lý thiết bị**: thêm/sửa/xóa, test kết nối, copy link, tạo link hết hạn, đổi/random password,
  kick viewer, kick all, bật/tắt.
- **Quản lý khách hàng**: gán thiết bị, hạn dùng → hết hạn tự kick + hủy phiên.
- **Bảo mật**: HTTPS, JWT, cookie HttpOnly, bcrypt, AES-256, Helmet, Rate limit, CSRF, ẩn hoàn toàn thông tin nội bộ.
- **Ngắt quyền tức thì**: đổi/random password hoặc kick → hủy session + đóng WebSocket ngay, không cần restart server.

---

## Cấu trúc thư mục

```
config/        cấu hình (.env loader)
database/      db.js (SQLite/MySQL), schema, models
services/      crypto (AES), logger, session-store, vnc-proxy (RFB), monitor
middleware/    auth (JWT), security (helmet/ratelimit/csrf)
controllers/   auth, device, customer, log, client
routes/        api.js (admin), client.js (khách)
websocket/     socket.js (Socket.IO), vnc-ws.js (noVNC proxy)
public/        admin/ (dashboard), view/ (trang khách), static/, novnc/
scripts/       init-db, gen-aes-key, copy-novnc, backup, restore, start.bat
logs/ backups/ uploads/
server.js      điểm khởi động
```

---

## Backup / Restore

```powershell
npm run backup                      # -> backups/backup-YYYYMMDD-HHMMSS.db (hoặc .sql)
node scripts/restore.js backups\backup-xxxx.db
```

---

## Chuyển sang Ubuntu (tương lai)

Code không phụ thuộc HĐH. Trên Ubuntu:
```bash
npm install && npm run init-db && pm2 start ecosystem.config.js
```
Đặt **Nginx** reverse proxy (hỗ trợ WebSocket) trước cổng 8091, hoặc dùng Docker/Docker Compose.

---

## Lưu ý bảo mật khi triển khai thật
1. Đổi `JWT_SECRET`, `SESSION_SECRET`, `ADMIN_PASSWORD`.
2. Sinh `AES_KEY` mới bằng `node scripts/gen-aes-key.js`.
3. Bật HTTPS (hoặc đặt sau reverse proxy TLS).
4. Đặt CatVNC trong mạng nội bộ; chỉ Gateway được phép truy cập.
