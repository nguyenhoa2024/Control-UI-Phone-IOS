# Bộ công cụ kiểm thử

Xem hướng dẫn đầy đủ ở `docs/KIEM-THU.md`.

| Tệp | Việc |
|---|---|
| `lib.js` | hàm dùng chung: tạo/xoá phiên tạm, token admin, thống kê |
| `do-luong.js` | đo một luồng xem (khách hoặc admin, mọi mức nét, LAN hoặc domain) |
| `so-sanh.js` | so xen kẽ hai đường trên cùng máy — dùng khi đo qua tên miền |
| `suc-khoe.js` | kiểm tra sức khoẻ + rò rỉ bộ nhớ |

Mọi công cụ tự dọn phiên tạm khi chạy xong (`user_agent LIKE 'test-%'`).
