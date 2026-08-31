# Sổ tay kiểm thử & triển khai

Viết ra để lần sau khỏi phải mò lại. Mọi lệnh chạy từ thư mục gốc dự án.

---

## 1. SAU KHI SỬA, LÀM SAO CHO SERVER NHẬN BẢN MỚI

Đây là chỗ từng làm mất rất nhiều công: sửa xong, đo thấy đúng, mà người dùng vẫn gặp lỗi cũ —
vì thứ họ nhận **không phải** thứ vừa sửa.

| Sửa file nào | Cần làm gì | Vì sao |
|---|---|---|
| `services/*.js`, `controllers/*.js`, `routes/*.js` | PM2 tự nạp lại (watch bật) — chờ ~5s | mã chạy trên server |
| `public/view/xvc.html` (trang khách) | **KHÔNG cần làm gì** kể từ bản sửa mtime | server tự đọc lại khi file đổi |
| `public/static/js/admin.js` | **TĂNG `?v=` trong `public/admin/index.html`** | trình duyệt giữ bản cũ |
| `public/static/js/synccontrol.js` | **TĂNG `?v=`** | như trên |
| `public/static/css/admin.css` | **TĂNG `?v=`** | như trên |
| `~/.cloudflared/config.yml` | `npx pm2 restart cf-catvnc` | tiến trình riêng |

**Kiểm tra server ĐANG PHỤC VỤ gì (không phải file nguồn có gì):**
```bash
# thay <chuoi> bằng đoạn mã vừa thêm
curl -s -b "view_token=<token>" http://127.0.0.1:8000/view/<slug>/xscreen/ | grep -c "<chuoi>"
```
Ra 0 nghĩa là server vẫn phục vụ bản cũ.

**Tăng số phiên bản tệp tĩnh:**
```bash
node -e "const f=require('fs'),p='public/admin/index.html';let s=f.readFileSync(p,'utf8');
s=s.replace(/(admin|synccontrol)\.(js|css)\?v=(\d+)/g,(m,a,b,v)=>a+'.'+b+'?v='+(+v+1));
f.writeFileSync(p,s);console.log(s.match(/\w+\.\w+\?v=\d+/g).join(' '))"
```

---

## 2. BỘ CÔNG CỤ ĐO

### Đo một luồng
```bash
node tools/test/do-luong.js --may=32 --duong=khach --muc=can --qua=domain
node tools/test/do-luong.js --may=32 --duong=admin  --muc=can --qua=lan
```
- `--duong` `khach` (link gửi khách) · `admin` (cửa sổ Control All)
- `--muc` `muot` · `can` · `net`
- `--qua` `lan` · `domain`
- `--giay` số giây đo · `--vuot=0` để đo lúc màn đứng yên

Tự tạo phiên tạm, tự vuốt trên phone, tự xoá phiên khi xong.

### So xen kẽ hai đường
```bash
node tools/test/so-sanh.js --may=32 --muc=can --luot=2
```
Xen kẽ là BẮT BUỘC khi đo qua tên miền: đường hầm dao động tới 4 lần giữa hai lần đo
cách nhau vài phút. Đo hai bản ở hai thời điểm khác nhau là **vô nghĩa**.

### Sức khoẻ + rò rỉ
```bash
node tools/test/suc-khoe.js --vong=4
```
Kiểm tra HTTP, nạp module, RAM/handle/ffmpeg, rồi mở-đóng kết nối nhiều vòng xem có rò rỉ.

---

## 3. CÁC CON SỐ MỐC (đo trên dàn 33 phone, qua tên miền)

| Hạng mục | Mốc |
|---|---|
| Link khách điều khiển (H.264) | 19–21 h/giây · 60–65 KB/giây · giật 14–18% |
| Control All (H.264) | 19–20 h/giây · 52–55 KB/giây · giật 14–19% |
| Khách chỉ xem (H.264) | 18–19 h/giây · 25–31 KB/giây |
| Lấy 1 ảnh từ phone | 86ms (giữa) · 240ms (90%) |
| Phone chịu được | 28–40 h/giây ở 4–6 làn song song |
| Đường lên của server | 23–35 Mbps · qua hầm 8 luồng: 4,17 MB/giây |
| Độ trễ tới Cloudflare | 26ms (Hồng Kông) |
| RAM server | 55–65 MB · mỗi ffmpeg 18 MB |

Lệch nhiều so với mốc này thì có gì đó hỏng.

---

## 4. NHỮNG CÁI BẪY ĐÃ DÍNH (đừng lặp lại)

1. **Nhớ nội dung file vĩnh viễn** — sửa xong người dùng vẫn nhận bản cũ. Phải kiểm `mtime`.
2. **Tính cửa sổ gửi từ tốc độ đo được** — tự quy chiếu, càng nhỏ càng nhỏ. Phải thăm dò tăng dần.
3. **`bufferedAmount` qua đường hầm là vô nghĩa** — đó là hàng đợi phía server. Phải hỏi máy khách.
4. **Nhịp hình không phải dấu hiệu nghẽn** — phone chỉ đẻ 7 h/giây ở mức nét cao. Dùng độ trễ.
5. **So hai công nghệ khi một bên còn lỗi** — phải hỏi "bản này đúng chưa" trước "bản nào tốt hơn".
6. **Đo qua tên miền một lần rồi kết luận** — phải xen kẽ, nhiều mẫu.
7. **Tiến trình con không chết theo cha trên Windows** — phải bắt tín hiệu tắt + quét mồ côi.
8. **`user-scalable=no` vô dụng trên iOS Safari** — dùng `touch-action: manipulation`.
9. **Vá bằng thay-chuỗi phải đếm số chỗ khớp** — khớp 2 nơi thì chỉ sửa nơi đầu, im lặng.
10. **Kiểm tra tới khâu CUỐI** — "giải mã ra 183 khung, không lỗi" không có nghĩa người dùng thấy gì.

---

## 5. KHI NGƯỜI DÙNG BÁO LỖI

Thứ tự nên làm:
1. Kiểm **server đang phục vụ bản nào** (mục 1) — trước khi đọc mã.
2. Kiểm **cấu hình thiết bị**: `view_only` chặn điều khiển, `max_viewers` chặn kết nối thứ hai.
3. Đo bằng `do-luong.js` để có số, đừng đoán.
4. Nếu người dùng nói ngược với số liệu của mình → **nghi số liệu trước**, họ dùng hằng ngày.

---

## 6. QUY TẮC SỬA MÃ (học từ 4 lần vấp trong một phiên)

**Mọi sửa mã có `$`, backtick, hoặc ký tự đặc biệt: ghi ra tệp `.js` rồi cho node chạy.**
Truyền chuỗi mã qua `node -e` trong heredoc của shell thì:
- `$$` bị nuốt thành `$` -> `querySelector` thay vì `querySelectorAll` -> `TypeError`
- backtick bị hiểu là lệnh -> mất nguyên đoạn chữ trong tài liệu

```bash
# SAI
node -e "let s=f.readFileSync(p); s=s.replace('$$(x)', ...)"

# ĐÚNG
cat > /tmp/fix.js <<'EOF'
  ...mã sửa ở đây, không lo escape...
EOF
node /tmp/fix.js && rm -f /tmp/fix.js
```

**Sau mỗi lần vá, `grep` lại đúng dòng vừa sửa** để xem nội dung có đúng ý không —
đừng tin script báo "ok". Script báo ok chỉ nghĩa là nó tìm thấy chuỗi, không nghĩa là
chuỗi thay vào đúng như mình định.

**Thay-chuỗi phải đếm số chỗ khớp trước.** Khớp 2 nơi thì `String.replace` chỉ sửa nơi
đầu tiên rồi im lặng.
