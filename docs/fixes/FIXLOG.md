# NHẬT KÝ SỬA LỖI

Mỗi lần sửa ghi 1 mục. Ghi đủ: **triệu chứng → nguyên nhân thật → cách sửa → số đo trước/sau**.
Số đo phải là **đo thật trên máy thật**, không phỏng đoán.

Quy ước bắt buộc:
- Sửa file tĩnh (`admin.js`, `admin.css`, `synccontrol.js`) thì **phải tăng `?v=`** trong `public/admin/index.html`, nếu không trình duyệt vẫn dùng bản cũ.
- Sửa backend trong `server.js`, `config`, `controllers`, `middleware`, `routes`, `services`, `websocket` thì PM2 tự nạp lại (đã bật watch). Sửa `database/*.js` phải `pm2 restart catvnc-gateway` bằng tay.

---

## 2026-08-25

### 1. Nút "Gửi file" — gửi file Lua xuống máy đang bận

**Triệu chứng.** Máy đang chạy code XTouch, chọn file rồi bấm Chạy thì báo "đang bận".

**Nguyên nhân.** XXTouch chỉ có **1 slot script**. `script.runFile` phải chiếm slot đó nên bị chặn.

**Cách sửa.** Thêm lệnh `script.pushFile`: chỉ *gửi* file, không chạy.
Ghi bằng `PUT /api/file?path=lua/scripts/<tên>` (cổng HTTP 46952) — route này **không chiếm slot script**.
Xác minh bằng `GET /api/file/md5?path=…` so với md5 file gốc; không đụng clipboard, không đổi "file đang chọn" của máy.
Máy đời cũ không có file API thì lùi về ghi qua Lua `/spawn`.

**Đo thật (192.168.1.227).** Máy đang bận (`/spawn` trả code 3): gửi `main_2.lua` 105 KB → **success 248ms, via=file-api**, md5 khớp, script cũ **vẫn chạy**.
Gửi 3 file × 3 máy = **9/9 lượt OK**, md5 khớp cả 3.

**File.** `services/xtouch/xtouch-client.js`, `services/xtouch/xtouch-adapter.js`, `services/xtouch/command-registry.js`, `public/static/js/admin.js`, `public/static/js/synccontrol.js`

---

### 2. Hộp Chạy Lua — không chọn được file trên điện thoại

**Triệu chứng.** Trong cửa sổ điều khiển phone, ô chọn file chỉ thấy "— Dán code bên dưới —".

**Nguyên nhân.** `<select>` gốc của trình duyệt: picker bung ra rất khó/không bấm được khi đang ở lớp phủ điều khiển, nhất là trên điện thoại.

**Cách sửa.** Giữ nguyên hình dáng ô select, thay ruột bằng **dropdown tự vẽ**: bấm vào là bung panel HTML có ô tìm + danh sách file nhóm theo thư mục. Trạng thái vẫn giữ trong `<select>` ẩn nên toàn bộ logic cũ dùng lại được.
Mở panel thì ẩn ô "Mã Lua" cho gọn, gập lại thì hiện lại.

**Đo thật.** PC / phone dọc / phone ngang: chạm là bung panel, **7 file bấm được**, chọn xong panel tự gập, nút Chạy/Gửi luôn nằm trong màn.

**File.** `public/static/js/admin.js`, `public/static/css/admin.css`

---

### 3. File CRLF luôn bị coi là "đã sửa"

**Triệu chứng.** Vừa chọn file, chưa gõ gì, hint đã báo *"Đã sửa — sẽ chạy CODE TRONG Ô"*.

**Nguyên nhân.** `textarea` tự đổi CRLF → LF khi gán `value`, nên so `ta.value === orig` **luôn lệch** với file lưu CRLF.
Hậu quả: bấm Chạy sẽ đẩy code inline thay vì chạy thẳng file trên máy → **mất `require` / `dofile`**.

**Cách sửa.** Chuẩn hoá `orig` đúng cách trình duyệt làm (gán qua 1 `textarea` rời rồi đọc lại).

**Đo thật.** 7/7 file đều báo đúng *"Chạy thẳng … giữ được require"*; sửa tay 1 chữ mới chuyển sang *"Đã sửa"*.

**File.** `public/static/js/admin.js`

---

### 4. Gửi nhiều file cùng lúc

**Cách làm.** Mỗi dòng file có ô tick. Bấm **ô tick** = thêm/bớt vào danh sách gửi (panel giữ nguyên); bấm **thân dòng** = chọn nhanh 1 file rồi gập (đường cũ, để Chạy).
Tick từ 2 file trở lên thì nút Chạy bị chặn kèm nhắc, vì chạy chỉ nhận 1 file.

**Đo thật.** Tick 3 file → 3 máy đang bận → **9/9 lượt OK**, md5 khớp cả 3, script cũ vẫn chạy.

**File.** `public/static/js/admin.js`, `public/static/js/synccontrol.js`, `public/static/css/admin.css`

---

### 5. Nút Home không hoạt động

**Triệu chứng.** Bấm Home không có phản ứng.

**Nguyên nhân.** `navigation.home` chỉ đi **WebSocket RC cổng 46968**. Cổng này đóng trên phần lớn máy → lệnh luôn lỗi. Nút Home ở cửa sổ nổi còn bắn thẳng vào WS nên **lỗi im lặng**, không báo gì.

**Cách sửa.** Đọc file router trên máy (`bin/open-http-router.lua`) lấy danh sách route thật → tìm được `POST /api/key/press {"code":"HOME"}` (router tự đổi `HOME` → `HOMEBUTTON`), nằm trên cổng 46952, **không chiếm slot script**.
Thứ tự dự phòng: `key/press` → WebSocket RC → Lua `device.home_tap()`.

**Đo thật.** Xác minh **bằng ảnh chụp màn hình**: máy đang mở Cài đặt → bấm Home → **19ms, via=key-api**, về màn chính. Máy **đang chạy script** vẫn về được home và **script không bị giết**. 12 máy cùng lúc: **12/12 success**.

> Bẫy khi kiểm thử: lúc đầu bấm Home mà màn không đổi là do iOS đang hiện hộp cảnh báo **"Pin Yếu"** chắn phím Home — không phải lỗi code.

**File.** `services/xtouch/xtouch-client.js`, `services/xtouch/xtouch-adapter.js`, `public/static/js/synccontrol.js`

---

### 6. Bấm Home 2 lần → máy vào màn đa nhiệm

**Triệu chứng.** Bấm Home 2 phát, máy không về màn chính.

**Nguyên nhân.** **Không phải lệnh không tới máy** — cả 2 lần đều `success`. iOS hiểu **2 lần bấm Home sát nhau = mở App Switcher**, y như nút Home vật lý.

**Cách sửa.** **Hàng đợi bấm Home theo từng máy** ở server: lệnh sau chờ lệnh trước xong *và* đủ 800ms mới bắn → mỗi lần là một cú bấm đơn.
Giao diện: nút Home bỏ qua cú bấm trong 500ms; nút đang gửi lệnh thì khoá bấm.

> Bản sửa đầu chỉ so mốc thời gian → **vẫn hỏng khi 2 request tới cùng lúc** (cả hai đọc mốc cũ rồi cùng bắn). Phải nối chuỗi promise thật sự.

**Đo thật (ảnh chụp).** Bấm 2 lần cách 0 / 150 / 400 / 1000ms → **cả 4 đều về màn chính**. Dồn 5 lần song song → 5/5 success, về màn chính. App Switcher (vốn cố ý bấm đúp) vẫn chạy.

**File.** `services/xtouch/xtouch-adapter.js`, `public/static/js/synccontrol.js`, `public/static/css/admin.css`

---

### 7. Set Location báo thành công giả

**Triệu chứng.** Bấm Set Location báo OK nhưng máy không đổi vị trí.

**Nguyên nhân.** `/spawn` chỉ báo *"đã phóng script"*; Lua lỗi giữa chừng vẫn tính là thành công. Thực tế `gps.fake` / `gps.clear` **đã bị firmware gỡ**: `"has been removed for policy reasons"` (TouchSprite 1.3.8 — kiểm tra 4 máy iOS 15.8 / 16.4, bị gỡ trên tất cả).

**Cách sửa.** Thêm `luaChecked()`: bọc Lua trong `pcall`, lỗi thì `error("<nhãn ngẫu nhiên>|"..err)`, rồi đọc `GET /is_running` — thấy nhãn đó trong `runtime_error` là biết **đúng lần chạy này** lỗi (máy giữ lỗi cũ nên phải có nhãn để khỏi nhầm). Không đụng clipboard của khách.

**Đo thật.** `location.set` → `DEVICE_ERROR: gps.fake has been removed for policy reasons`.

**File.** `services/xtouch/xtouch-client.js`, `services/xtouch/xtouch-adapter.js`

---

### 8. Nhãn "Độ sáng" sai đơn vị

**Triệu chứng.** Bảng lệnh ghi "Độ sáng 0–100", gõ `80` thì lỗi `INVALID_PAYLOAD`.

**Nguyên nhân.** Server chỉ nhận 0..1. Hai giao diện ghi mâu thuẫn nhau (cửa sổ 1 máy ghi "0..1").

**Cách sửa.** Nhận **cả hai kiểu**: giá trị `>1` hiểu là phần trăm. Nhãn hai nơi thống nhất.

**Đo thật.** `80` → `{level:0.8, percent:80}`; `0.8` → như trên; `150` → lỗi rõ ràng.

**File.** `services/xtouch/xtouch-adapter.js`, `public/static/js/admin.js`, `public/static/js/synccontrol.js`

---

### 9. Bấm 2 nút liên tiếp báo "đang bận"

**Triệu chứng.** Bấm 2 nút lệnh liền nhau thì nút sau báo "Thiết bị đang bận", **kể cả khi máy rảnh**.

**Nguyên nhân.** Hai lớp:
1. Máy chỉ có 1 slot script; Lua trước chưa xong thì Lua sau bị chặn. `simpleLua` cũ chỉ thử lại 1 lần sau 500ms.
2. **Script Lua bị crash vẫn GIỮ slot** → mọi lệnh sau đó bận oan. Đây là lý do sau khi `location.set` lỗi thì các lệnh kế tiếp đều hỏng theo.

**Cách sửa.** `luaChecked()` lo cả hai: `waitIdle` chờ `/is_running` rảnh → thử lại 3 nhịp (1200 / 1400 / 900ms) → và **dọn slot ngay khi phát hiện chính script của mình crash**.
Tổng thời gian chờ giữ **dưới timeout 8s** của CommandManager, nếu không lỗi trả về sẽ là "không phản hồi" thay vì "đang chạy script".

**Đo thật.** Bấm 6 nút liên tiếp cách 150ms trên máy rảnh: **6/6 OK, 0 lỗi**.
Quét đủ 24 lệnh:

| | Trước | Sau |
|---|---|---|
| Máy rảnh | 18 OK / **6 bận oan** | **22 OK** / 2 lỗi thật (gps) |
| Đang chạy script | 16 OK / **8 hỏng** | **22 OK** / 2 lỗi thật (gps) |

Máy đang chạy script khách thì báo đúng *"Máy đang chạy script khác — Dừng script rồi thử lại"*, **script khách không bị giết**.

**File.** `services/xtouch/xtouch-client.js`, `services/xtouch/xtouch-adapter.js`

---

### 10. Điều khiển chạm + lag khi xem — ⚠ CÓ CHẨN ĐOÁN SAI, ĐÃ SỬA LẠI

**Triệu chứng ban đầu.** Quét thấy cổng WS điều khiển 46968 chỉ mở **4/31 máy** → kết luận "chạm chết trên 27 máy".

**Sửa lần 1 (đúng một nửa).** Thêm `POST /api/device/touch`: giao diện gửi toạ độ 0..1, server quy ra pixel bằng `deviceinfo.width/height` rồi bắn `/api/touch/down|move|up|tap` trên cổng 46952. Giao diện tự chuyển sang HTTP khi WS lỗi.
→ Chạm chạy được thật (ảnh chụp xác nhận mở đúng app), **nhưng** phần "WS thất bại thì thôi thử lại" đã gây hậu quả.

**CHẨN ĐOÁN SAI.** Cổng 46968 **không hỏng**. Nó chỉ mở sau khi gọi `POST /daemon_spawn` — lệnh bật dịch vụ màn hình `web-screen.lua` trên máy. Luồng bình thường của app là `spawnConnect` → `daemon_spawn` → nối WS.
Vì bản sửa lần 1 **ngừng gọi `daemon_spawn`** sau 2 lần WS lỗi nên dịch vụ màn hình không bật → **ảnh màn đi đường chậm → lag**.

| Trạng thái | Ảnh màn | Cổng 46968 |
|---|---|---|
| Chưa bật daemon | 580ms · 52 KB | đóng |
| Đã bật daemon | **178ms · 31 KB** | **mở sau 1s** |

**Sửa lần 2 (đúng).**
- Luôn thử lại WS với nhịp giãn dần 1.2 → 2.5 → 5 → 10s (mỗi lần thử = một lần bật lại dịch vụ màn hình). Không bao giờ bỏ hẳn.
- Chạm-qua-HTTP chỉ là **lưới an toàn tạm thời**; WS lên là tự quay về WS.
- Toàn màn XTouch che kín lưới → ô lưới sau lưng nghỉ 3s/lần.
- Ảnh ô lưới lấy **vừa đúng cỡ ô** (×2 cho màn retina) thay vì luôn tải 450×800.

**Đo thật.**

| | Trước | Sau |
|---|---|---|
| Độ trễ ảnh máy đang điều khiển | 580ms (p90 1.3s) | **79ms** |
| Tốc độ | 14 hình/s | **25 hình/s** |
| Máy khác tải ngầm khi đang điều khiển | 60 ảnh/10s từ 20 máy | **0** |
| Băng thông lưới Control All | 324 KB/s | 243 KB/s |

**File.** `controllers/touchController.js` (mới), `routes/api.js`, `services/xtouch/xtouch-client.js`, `public/static/js/synccontrol.js`, `public/static/js/admin.js`

**Bài học.** Cổng đóng ≠ tính năng hỏng. Phải kiểm tra xem có bước khởi tạo nào cần gọi trước không, rồi mới kết luận.

---

### 11. Không gõ được vào ô nhập (Mở app / Bundle ID…)

**Triệu chứng.** Bấm vào ô "Bundle ID app" không gõ được chữ nào.

**Nguyên nhân.** **Bẫy focus của Bootstrap modal.** Bảng lệnh là Bootstrap modal, Bootstrap ép focus phải nằm trong `.modal`; hộp nhập là lớp phủ riêng đè lên trên nên vừa bấm vào ô là focus bị giật về `BUTTON.btn-close`.

**Cách sửa.** `new bootstrap.Modal(wrap, { focus: false })`.

**Đo thật.** Bấm ô → `activeElement`: `BUTTON.btn-close` ❌ → `INPUT.ca-cd-in` ✅; gõ phím thật: `""` → `"com.apple"`. Đúng trên PC và phone. 5 hộp nhập khác (`clipboard.set`, `text.input`, `device.brightness`, `location.set`, `app.clearData`) đều gõ được.

> Bẫy khi kiểm thử: **sự kiện chuột/chạm giả lập bằng JS không bao giờ focus được input** ở bất kỳ trình duyệt nào. Hai lần test đầu cho kết quả sai là "vẫn gõ được". Phải bắn sự kiện tin cậy qua CDP (`Input.dispatchMouseEvent` / `Input.dispatchKeyEvent`).

**File.** `public/static/js/admin.js`

---

### 12. Giao diện tràn ngang trên điện thoại

**Triệu chứng.** Mở admin trên điện thoại, chữ và nút bé tí, bảng lệnh cụt mép phải.

**Nguyên nhân.** `<main>` là flex item, mặc định `min-width:auto` nên **không chịu co nhỏ hơn nội dung** → cả trang rộng 673px trên màn 390px → trình duyệt phóng nhỏ toàn trang.

**Cách sửa.** `.main{min-width:0}`.

**Đo thật.** `body.scrollWidth` 673 → **390**, hết tràn ngang.

**File.** `public/static/css/admin.css`

---

### 13. Giao diện điều khiển trên điện thoại

- **Nút bị trống**: icon `</>` của nút "Chạy Lua" bị nhét thô vào HTML → trình duyệt hiểu là thẻ đóng hỏng và **nuốt mất**. Sửa: `esc()`.
- **Màn máy bé**: trước chỉ ép theo chiều cao. Sửa: JS ghi tỉ lệ màn thật ra biến CSS `--ar`, khung nở theo bề ngang. Dọc 151×277 → **209×371**; ngang 120×224 → **172×306**; tỉ lệ khung = tỉ lệ ảnh → không méo.
- Nút nhanh có **nhãn chữ**, cao 58px; nút lệnh 36 → 42px; chừa lề `env(safe-area-inset)` cho iPhone tai thỏ.
- Xoay ngang: cột nút nhanh dọc bên trái, màn máy ăn trọn chiều cao.

**File.** `public/static/js/synccontrol.js`, `public/static/css/admin.css`

---

### 14. Hộp thoại: cao quá màn + kéo di chuyển

- **Hộp Chạy Lua cao cố định 459px** → màn thấp (phone ngang 330px) tràn ra ngoài, **không cuộn được**, mất nút Chạy/Gửi. Sửa: tiêu đề + hàng nút ghim, ruột hộp tự cuộn, `max-height` theo `dvh`. Phone ngang: hộp còn 318px, đủ nút.
- **Kéo di chuyển hộp thoại** bằng thanh tiêu đề (đúp = về giữa). Hai chỗ phải xử lý: Bootstrap có sẵn `transition .3s` trên `.modal-dialog` làm kéo bị trôi ì → tắt lúc kéo; kéo sang phải/xuống làm `.modal` mọc thanh cuộn đẩy hộp lệch ~5px so với tay → chặn cuộn lớp ngoài khi kéo.

**Đo thật.** Kéo +200/+120 dịch đúng 200/120px ở PC / laptop / phone; kéo văng ra ngoài bị chặn biên, luôn chừa 80px trong màn.

**File.** `public/static/js/admin.js`, `public/static/css/admin.css`

---

### 15. Thanh nhóm máy + xoá nhóm bằng chuột phải

- Chip gọn lại (30 → 28px), số máy canh đều, thêm vạch ngăn "Tất cả" với các nhóm, tên dài tự cắt `…`.
- Màn ≤820px: chip **cuộn ngang 1 hàng**, nút "Nhóm" ghim bên phải.
- **Bỏ dấu ×** trong chip → xoá nhóm bằng **chuột phải** (điện thoại: **nhấn giữ 0.5s**) → menu có mục "Xoá nhóm", vẫn qua hộp xác nhận.

**Đo thật.** Menu nằm trọn trong màn; giữ 0.2s chưa hiện, 0.65s mới hiện; giữ rồi di ngón thì không bung menu; bấm thường vẫn lọc đúng.

> Lỗi phát sinh đã sửa: cờ chặn click sau khi nhấn giữ không được reset → **cú bấm kế tiếp bị nuốt**.

**File.** `public/static/js/admin.js`, `public/static/css/admin.css`

---

### 16. Vào Control All lag, bấm F5 không tải nổi trang

**Triệu chứng.** Lưới Control All chậm; bấm F5 trang tải mãi không xong.

**Nguyên nhân.** Lưới có 31 thẻ, **mỗi thẻ một vòng lặp riêng gọi `/api/device/snapshot/:id`** -> có lúc 31 request ảnh chạy song song.
Trong LAN thì không sao, nhưng qua đường hầm Cloudflare mỗi lượt đi–về tốn ~0.5–1.3s và số làn có hạn, nên HTML/JS/CSS **xếp hàng sau đống ảnh**.
Ngoài ra mỗi thẻ đòi ~5 hình/giây bất kể có 3 hay 31 máy, và ảnh lấy to gấp đôi cỡ ô.

**Đo được (qua tunnel, trước khi sửa).** `admin.js` mất **2150ms** trong khi nội bộ chỉ 17ms — đúng cảnh "F5 không nổi".

**Tra cứu.** Cách làm phổ biến cho bảng nhiều camera: MJPEG (`multipart/x-mixed-replace`) cho ĐỘ TRỄ THẤP nhưng **30–50 luồng là ngốn sạch đường truyền**; polling thì kiểm soát được nhịp. Kết luận: giữ polling, nhưng phải **gộp request** + **giới hạn số luồng** + **lấy ảnh vừa cỡ**.

**Cách sửa.**
1. **Gộp request** — thêm `GET /api/device/grid-shot?ids=…`: 1 request lấy ảnh cả lưới. Server đi lấy song song trong LAN (12 luồng) rồi trả một lượt. Trả **binary thô** `[4B id][4B len][JPEG]…` (không dùng base64 vì phình 33%). Máy nào chậm quá 1.5s thì phần của nó rỗng, thẻ đó giữ ảnh cũ — một máy chậm không kéo cả lưới.
2. **Chia lô 12 máy** — ảnh hiện dần thay vì chờ cả 31 máy, mà vẫn chỉ 2–3 request song song.
3. **Ảnh vừa cỡ ô** — ô ~150px thì lấy zoom 0.25 (~7KB) thay vì 0.4 (~14KB).
4. **Nhịp theo số máy** — 3 máy: 180ms · 10 máy: ~700ms · 31 máy: ~2.2s.
5. **Toàn màn XTouch che kín lưới** -> lưới nền nghỉ 3s/lần.

**Đo thật (qua tunnel domain.com, 31 máy).**

| | Trước | Sau |
|---|---|---|
| Bấm F5: tải `admin.js` | **2150ms** | **191ms** |
| Bấm F5: tải `/admin/` | 280ms | **190ms** |
| Số request ảnh trong 10s | ~140 | **8** |
| Băng thông | 277 KB/s | **81 KB/s** |
| Mỗi máy làm mới | ~2.2s (trễ 1097ms/ảnh) | **~1.3s** |
| Thẻ có ảnh | 31/31 | 31/31 |

Điều khiển 1 máy (nội bộ): **25 hình/s, độ trễ 75ms**, lưới nền ngừng hẳn.

**File.** `controllers/gridShotController.js` (mới), `routes/api.js`, `public/static/js/admin.js`

---

### 17. F5 bị thoát khỏi nhóm đang xem

**Triệu chứng.** Đang lọc theo nhóm, bấm F5 là nhảy về "Tất cả", phải chọn lại.

**Nguyên nhân.** `state.caGroup` chỉ nằm trong bộ nhớ trang, không lưu đâu cả.

**Cách sửa.** Lưu nhóm đang chọn vào `localStorage` (mỗi người một lựa chọn riêng, không ảnh hưởng admin khác). Nhóm bị xoá thì tự về "Tất cả" và quên.

**Đo thật.** Chọn `FB_REG_ACCOUNT` (4 máy) → F5 → vẫn `FB_REG_ACCOUNT`, vẫn đúng 4 máy. Chọn "Tất cả" → F5 → "Tất cả", 31 máy. 0 lỗi JS.

**File.** `public/static/js/admin.js`

---

### 18. Nhiều admin cùng xem thì phone chịu tải nhân đôi

**Triệu chứng.** Không ai báo, tìm ra khi rà soát.

**Nguyên nhân.** 2 admin (hoặc 2 tab) cùng mở Control All -> mỗi bên bắn một loạt `grid-shot` riêng -> phone phải chụp gấp đôi, gấp ba dù nội dung y hệt.

**Cách sửa.** Gộp chung ở server cho **ảnh lưới**: đang lấy ảnh máy X mà có người hỏi tiếp thì đi chung lượt đang chạy; vừa lấy xong trong 400ms thì trả lại ảnh đó. Luồng xem/điều khiển 1 máy **vẫn đi đường riêng, không gộp**, để giữ FPS cao.

**Đo thật.** 3 bên cùng hỏi ảnh 12 máy: **tổng 605ms** cho cả 3 (mỗi bên ~0.5s), cả 3 đều nhận đủ 12/12 ảnh — phone chỉ chụp 12 lần thay vì 36.

**File.** `controllers/gridShotController.js`

---

### 19. Vẫn lag: lưới cộng dồn nhịp chờ + điều khiển mặc định chất lượng quá nặng

**Triệu chứng.** Sau đợt tối ưu trước vẫn thấy lag.

**Nguyên nhân 1 — lưới cộng dồn thời gian chờ.** Vòng gộp nghỉ thêm `caShotInterval()` (31 máy = 2,2s) **sau khi** đã tải mất 1,5s -> **4,0s mới làm mới một vòng** qua tunnel.

**Nguyên nhân 2 — cửa sổ điều khiển mặc định mức `balanced`.** Đo chi phí 1 khung qua tunnel:

| Mức | Tham số | Qua tunnel | Nội bộ | Cỡ ảnh |
|---|---|---|---|---|
| smooth | c=0.32 z=0.55 | **483ms** | 190ms | 17 KB |
| balanced | c=0.5 z=0.72 | 966ms | 269ms | 34 KB |
| hd | c=0.82 z=1 | 913ms | — | 103 KB |

Mặc định `balanced` làm điều khiển qua tunnel **nặng gấp đôi** mà người dùng không biết vì sao.

**Cách sửa.**
1. Vòng lưới chạy nối đuôi: đích **1,2s cho mỗi vòng cả lưới**, không cộng dồn nhịp chờ lên trên thời gian tải. Lô 12 -> **8 máy** để ảnh hiện dần mượt hơn.
2. **Tự chỉnh chất lượng theo thời gian tải khung hình THẬT**: trung bình 10 khung gần nhất, >420ms thì hạ mức, <160ms mới nâng. Mặc định khởi đầu `smooth`. Người dùng tự bấm nút chất lượng thì tôn trọng, thôi tự chỉnh. Nút hiện đúng mức đang dùng.
   Với điều khiển thì **độ trễ quan trọng hơn độ nét** — ngưỡng đặt lệch về phía nhẹ.

**Đo thật.**

| | Trước | Sau |
|---|---|---|
| Lưới làm mới mỗi máy (tunnel) | 4,0s | **2,0s** |
| Điều khiển qua tunnel | balanced · 966ms/khung | **smooth · 18,2 hình/s · trễ 306ms** |
| Băng thông điều khiển (tunnel) | 786 KB/s | **339 KB/s** |
| Điều khiển trong LAN | balanced cố định | **tự nâng lên HD · 20,8 hình/s · trễ 60ms** |

Cùng một bản code: qua tunnel tự chọn `smooth` (⚡), trong LAN tự nâng lên `hd` (HD) — mỗi người được mức tốt nhất mà đường mạng của họ chịu được.

**File.** `public/static/js/admin.js`, `public/static/js/synccontrol.js`

---

### 20. Học từ STF/minicap: không gửi lại khung hình KHÔNG ĐỔI

**Nguồn tham khảo.** [openstf/minicap](https://github.com/openstf/minicap) — phần chụp màn của [STF](https://github.com/openstf/stf), dự án device farm nhiều sao nhất. Hai điểm cốt lõi:
1. Đẩy khung hình qua socket nhị phân `[4B độ dài][JPEG]`, **không request từng khung**.
2. **Chỉ gửi khi màn hình thay đổi** (Android 4.2+).

**Kiểm chứng trên dàn máy mình.** Chụp 6 lần cách 1,2s trên 5 máy: **4/5 máy cho ảnh GIỐNG HỆT TỪNG BYTE 5/5 lần** (máy đứng yên). Chỉ máy đang chạy script mới đổi.

**Cách sửa.** Áp điểm (2) vào endpoint gộp sẵn có — không cần viết lại sang WebSocket:
- Trình duyệt gửi kèm **mã ảnh đang giữ** của từng máy: `ids=40.a1b2c3d4,39.deadbeef`
- Server chụp ảnh mới, tính md5; **trùng mã cũ -> KHÔNG gửi bytes**, chỉ báo "không đổi"
- Dạng gói v2: `[4B id][1B trạng thái][4B độ dài][8B mã][JPEG]` — trạng thái 0 lỗi · 1 ảnh mới · 2 không đổi
- Giữ dạng cũ cho tab chưa tải lại (không có `&v=2` thì trả như trước)

**Đo thật (qua tunnel, 31 máy).**

| | Đầu buổi | Sau mục 19 | Sau mục 20 |
|---|---|---|---|
| Lưới làm mới mỗi máy | ~2,2s (trễ 1097ms/ảnh) | 2,0s | **0,5–1,8s** |
| Băng thông lưới | 277 KB/s | 133 KB/s | **75–88 KB/s** |
| Bấm F5 tải `admin.js` | 2150ms | ~680ms | **134ms** |
| Bấm F5 tải `/admin/` | 280ms | 190ms | **100ms** |

**File.** `controllers/gridShotController.js`, `public/static/js/admin.js`

---

### 21. Bóc tách độ trễ theo từng chặng + nhắc dùng địa chỉ LAN

**Bối cảnh.** Phone và server CÙNG MẠNG LAN, chỉ trình duyệt admin đi qua Cloudflare.

**Đo từng chặng (mức smooth, 17 KB/ảnh).**

| Chặng | Thời gian |
|---|---|
| phone → server (LAN) | **66ms** |
| tầng Express (endpoint rỗng) | **2ms** |
| 5 ảnh song song qua server | **172ms** |
| 5 ảnh song song gọi thẳng phone | 346ms (chậm hơn — server có keep-alive) |
| thêm chặng Cloudflare | **+300–450ms mỗi khung** |

=> **Server không phải nút thắt.** Toàn bộ độ trễ còn lại là chặng Cloudflare.

| Phép đo | Qua LAN | Qua tunnel |
|---|---|---|
| Tải `/admin/` | **2,8ms** | 357ms |
| Tải `admin.js` (218KB) | **7ms** | 350–1600ms |
| 1 khung điều khiển | **125ms** | 524ms |
| 1 lô lưới 8 máy | **525ms** | 1396ms |

**Cách sửa.** Thêm `GET /api/system/lan` (chỉ trả IPv4 riêng tư) + thanh nhắc ở góc dưới khi vào qua Internet: bấm là chuyển sang địa chỉ nội bộ. Có nút "Không hiện nữa".
Trang chạy HTTPS nên **không thể tự dò** địa chỉ http:// nội bộ (trình duyệt chặn nội dung hỗn hợp) — chỉ gợi ý được.

**Đo thật.** Vào qua tunnel: thanh nhắc hiện, nút `Dùng 192.168.1.251` đúng địa chỉ, bấm ẩn thì nhớ. Vào bằng IP nội bộ: không hiện. 0 lỗi JS.

**Điều khiển tự chọn mức theo đường mạng** (mục 19): qua tunnel 19,4 hình/s trễ 225ms · trong LAN 20,8 hình/s **trễ 73ms**.

**File.** `controllers/systemController.js`, `routes/api.js`, `public/static/js/admin.js`, `public/static/css/admin.css`

---

### 22. Đẩy khung hình lưới qua WebSocket (bỏ hẳn chặng "hỏi từng lượt")

**Ý tưởng lấy từ.** [openstf/minicap](https://github.com/openstf/minicap) — điểm (1) của nó: đẩy khung qua socket, KHÔNG request từng khung. Mục 20 đã áp điểm (2) là bỏ khung không đổi.

**Vì sao.** Mỗi lượt hỏi ảnh bằng HTTP tốn 300–450ms CHỈ cho chặng trình duyệt → Cloudflare → server, trong khi server lấy ảnh từ phone trong LAN chỉ 66ms. Chặng hỏi mới là phần đắt nhất.

**Cách làm.** Dùng lại Socket.IO sẵn có (đã xác thực admin bằng cookie), thêm luồng riêng:
- Trình duyệt: `grid:sub {ids, zoom, compress}`
- Server đẩy: `grid:frames` — gói nhị phân `[4B id][1B trạng thái][4B độ dài][8B mã][JPEG]`, ghép nhiều máy trong 1 lần đẩy, **chỉ kèm bytes cho máy có màn hình đổi**
- Trình duyệt vẽ xong báo `grid:ack` -> server mới đẩy vòng tiếp (**điều tiết**: mạng chậm thì tự thưa, không dồn ứ; quá 3s không thấy báo thì vẫn đi tiếp)
- Cả vòng không máy nào đổi -> **không đẩy gì cả**, chỉ nghỉ 700ms
- Không có socket -> tự quay về cách hỏi từng lượt (endpoint gộp vẫn giữ nguyên)

**LỖI GẶP PHẢI khi làm — đáng nhớ.** Trình duyệt đăng ký lại mỗi khi danh sách thẻ đổi (lọc nhóm, cuộn: 31 -> 21 thẻ). Vòng đẩy đang chạy thấy danh sách khác thì `break` -> **vòng chết hẳn, không ai bật lại** -> lưới trắng trơn 0/31 thẻ mà KHÔNG có lỗi JS nào.
Sửa: `break` -> `continue` (làm lại vòng mới), thêm tự hồi phục sau 300ms nếu vòng lỡ thoát mà vẫn còn đăng ký.
Bài học: **im lặng không có lỗi ≠ đang chạy**. Phải đo bằng biến đếm thật (số khung nhận được), không chỉ nhìn log lỗi.

**Đo thật (31 máy).**

| | Đầu buổi | Sau mục 20 | Sau mục 22 |
|---|---|---|---|
| Bấm F5 tải `admin.js` (tunnel) | 2150ms | 134ms | **78ms** |
| Bấm F5 tải `/admin/` (tunnel) | 280ms | 100ms | **72ms** |
| Request HTTP lấy ảnh | ~140/10s | 20/10s | **0** |
| Thẻ có ảnh | 31/31 | 31/31 | **29/29 và 30/30** |
| Lưu lượng HTTP còn lại | 277 KB/s | 75 KB/s | **0 KB/s** (đã chuyển hết sang WS) |

Nội bộ LAN: bấm F5 `/admin/` **5ms**, `admin.js` **9ms**.

**File.** `services/grid-stream.js` (mới), `websocket/socket.js`, `public/static/js/admin.js`

---

### 23. Máy rớt mạng nhưng lưới không báo gì

**Triệu chứng.** Máy mất kết nối mà thẻ trên lưới vẫn xanh, ảnh vẫn đứng đó — nhìn y như máy còn chạy.

**Nguyên nhân.** Thẻ chỉ được cập nhật khi **vẽ lại CẢ LƯỚI**, mà việc đó đòi: danh sách máy đổi *và* giữ nguyên 2 nhịp (8 giây), lại còn bị hoãn khi đang mở hộp thoại hoặc đang điều khiển. Trong lúc chờ, thẻ giữ nguyên ảnh cũ và vẫn mang lớp `online`.

**Cách sửa.** Đánh dấu ngay theo **2 nguồn**:
- Server báo trạng thái (`device_status`, monitor ping 5s/lần) -> chắc chắn, đánh dấu tức thì
- **Lấy ảnh hụt 3 lần liên tiếp** trong luồng WS -> nhanh hơn, bắt được lúc máy vừa mất sóng

Thẻ mất kết nối: ảnh **xám mờ**, viền đỏ, chấm đỏ, có nhãn **"Mất kết nối"** giữa ô. Máy lên lại thì tự sạch dấu và **quên mã ảnh cũ** để nạp khung mới ngay.

**Đo thật.** Báo rớt -> `dead=true, online=false`, nhãn "Mất kết nối", ảnh `grayscale`, chấm `rgb(239,68,68)`. Báo lên lại -> sạch hết. 0 lỗi JS.

**File.** `public/static/js/admin.js`, `public/static/css/admin.css`

---

### 24. "Không điều khiển được qua LINK" — KHÔNG phải lỗi code

**Kiểm tra.** Backend hoàn toàn bình thường: `navigation.home` 510ms success, chạm HTTP OK, ảnh 223ms, phone khoẻ (`deviceinfo` 379ms). Điều khiển từ giao diện admin cũng chạy — test bấm/vuốt thật, ảnh màn phone đổi sau mỗi thao tác.

**Nguyên nhân thật.** **30/33 máy đang bật chế độ "chỉ xem" (`view_only`)**. Server chủ động chặn: kênh điều khiển bị đóng ngay khi mở, và cả lệnh bật dịch vụ màn hình (`daemon_spawn`) cũng trả 403 cho khách. Chỉ 3 máy đang cho phép điều khiển.

=> Muốn khách điều khiển được thì phải **tắt "chỉ xem"** cho máy đó trong phần cài đặt thiết bị.

**Ghi chú thêm.** Cổng WS 46968 của phone chỉ mở sau khi gọi `daemon_spawn`; dịch vụ này tự tắt khi không ai xem. Trang khách có gọi `daemon_spawn` trước khi mở WS — nhưng với máy "chỉ xem" thì bị chặn ở bước đó. Đã xác minh: chạy lệnh Lua **không** giết dịch vụ màn hình, và lưới đang stream **không** làm phone quá tải (cổng vẫn mở, ảnh 62ms).

---

### 25. Máy chết kéo chậm cả lưới + gộp phần trùng lặp

**Triệu chứng.** Không ai báo, tìm ra khi rà.

**Nguyên nhân.** Mỗi vòng lấy ảnh vẫn gọi cả máy đã chết rồi **chờ hết timeout 1,5 giây**.
Đo thật: 10 máy sống = 1053ms/vòng · thêm 1 máy chết = **1502ms/vòng (+43%)**.

**Cách sửa.** Tách phần lấy ảnh ra module chung `services/shot-cache.js` (trước đây `grid-stream` và `gridShotController` mỗi bên một bản sao — sửa một chỗ quên chỗ kia), và thêm:
- **Bỏ qua máy server đã biết là offline** -> không gọi, không chờ timeout
- **Thử lại có giãn**: máy lấy hụt thì 5 giây sau mới thử lại, không thử mỗi vòng
- Máy lên lại (`monitor` báo online) -> cho thử ngay, khỏi đợi hết 5 giây

**Đo thật (chạy xen kẽ 2 lượt để loại nhiễu).** 10 sống = 1051/1136ms · 10 sống + 2 chết = 1242/1223ms -> chênh **từ +43% xuống ~+10%** (phần còn lại chỉ là tra DB).

**File.** `services/shot-cache.js` (mới), `services/grid-stream.js`, `controllers/gridShotController.js`, `services/monitor.js`

---

### 26. Loạt chạm dài bị cắt cụt -> phone có thể KẸT NGÓN

**Triệu chứng.** Không ai báo, tìm ra khi thử đầu vào xấu.

**Nguyên nhân.** `/api/device/touch` cắt lấy **60 sự kiện đầu** rồi vứt phần còn lại. Nếu sự kiện *nhả ngón* nằm ở phần bị vứt thì phone coi như ngón vẫn đang giữ màn hình.

**Cách sửa.** Nhận tới 200 sự kiện; phần *kéo* ở giữa được rút gọn còn tối đa 12 điểm (loạt nào cũng gửi nhanh), còn *chạm xuống* và *nhả ra* thì **giữ nguyên hết**.

**Đo thật.** Gửi 302 sự kiện (1 chạm + 300 kéo + 1 nhả) -> thực thi 14 lệnh = **1 chạm + 12 kéo + 1 nhả**, 1850ms. Bấm Home ngay sau đó vẫn chạy -> không kẹt ngón.

**File.** `controllers/touchController.js`

---

### 27. Đường hầm Cloudflare chập chờn — KHÔNG phải lỗi code

**Đo thật (không có trình duyệt nào mở lưới).**

| | Qua tunnel | Qua LAN |
|---|---|---|
| `/admin/` (6 KB) | 1,9–5,7s | **2,3ms** |
| `admin.js` (226 KB) | 3,3–6,4s | **3,3ms** |

Bóc tách: `time_connect` chỉ 0,03s nhưng **TLS bắt tay 1,45–2,47s**. Dùng lại kết nối (như trình duyệt) vẫn 1,0–2,5s mỗi request.

**Log tunnel.** `timeout: no recent network activity`, kết nối QUIC rớt rồi đăng ký lại liên tục, edge ở **hkg** (Hồng Kông). Thêm **1100 lỗi "Unable to reach the origin service"** — dồn đúng vào các phút em restart server để nạp code (PM2 restart 115 lần trong ngày).

=> Phần chậm còn lại **nằm ở đường mạng tới Cloudflare**, không phải ở code. Máy cùng mạng LAN thì dùng địa chỉ nội bộ nhanh hơn cả nghìn lần (đã có thanh nhắc ở mục 21).

---

### 28. "Phone bị đen màn" — là màn hình BỊ KHOÁ, không phải lỗi

**Triệu chứng.** Nhiều máy trên lưới hiện màn đen.

**Chẩn đoán.** Đo 12 máy: ảnh cỡ lưới của máy đen chỉ **2,7 KB**, máy sáng **10–15 KB**. Đọc trạng thái từng máy:

| Ảnh | is_screen_locked | Độ sáng |
|---|---|---|
| 2,7 KB | **true** | 0.0 |
| 10–15 KB | false | 0.27–0.60 |

=> **Màn đen = màn hình đang khoá.** Nguyên nhân: iOS **tự khoá** sau vài phút không ai chạm. Máy chạy script cả ngày nhưng script không chạm màn thì vẫn bị khoá.

**Cách xử lý.**
1. Thêm 2 lệnh: **"Tắt tự khoá màn"** (`device.set_autolock_time(0)`) và **"Bật lại tự khoá (2 phút)"**. Đây là cách chặn tận gốc.
2. Lưới **báo rõ "Màn đang tắt"** trên thẻ (khác hẳn nhãn đỏ "Mất kết nối"), nhận biết bằng dung lượng ảnh < 3,6 KB — ngưỡng này tách bạch rất rõ (2,7 so với 10–15 KB).
3. "Mở khoá" (`power.wake`) vẫn dùng để đánh thức ngay: đo thật 2,7 KB -> **13,6 KB**, `is_screen_locked` false.

**Đo thật.** Quét 32 máy online tìm được **15 máy đang tắt màn**; chạy "Tắt tự khoá" + "Mở khoá" -> **12/15 máy sáng lại ngay** (13–14 KB). Giao diện: 3 máy còn tối được gắn nhãn "Màn đang tắt", 1 máy gắn "Mất kết nối", 32/32 thẻ có ảnh, 0 lỗi JS.

**File.** `services/xtouch/command-registry.js`, `services/xtouch/xtouch-adapter.js`, `public/static/js/admin.js`, `public/static/css/admin.css`

---

### 29. Bấm thường không chọn máy nữa (tránh bấm nhầm)

**Yêu cầu.** Bấm phát nào là chọn máy phát đó -> rất dễ bấm nhầm rồi chạy lệnh lên máy không định chọn.

**Cách sửa.**
- **Bấm thường: KHÔNG chọn gì cả**, cũng không xoá lựa chọn đang có
- **Ctrl+bấm**: thêm/bớt từng máy · **Shift+bấm**: chọn cả dải · **Đúp**: điều khiển (giữ nguyên)
- **Điện thoại không có phím Ctrl** -> **nhấn giữ 0,5s** trên thẻ = chọn/bỏ chọn, có rung nhẹ báo. Chạm nhanh, hoặc giữ rồi di ngón (đang cuộn), thì không chọn gì.
- Tooltip trên thẻ ghi lại đúng cách dùng

**Đo thật.** PC 7/7 mục đúng · Điện thoại 5/5 đúng · Chuột phải vẫn ra menu, đúp vẫn mở điều khiển và **không bị chọn nhầm** (0 máy được chọn sau khi đúp) · 0 lỗi JS.

**File.** `public/static/js/admin.js`

---

### 30. Chuyển nút App Switcher lên ngay trên nút Home

**Yêu cầu.** Nút App Switcher (▤) đang nằm ở cột lệnh bên phải, muốn đưa sang ngay trên nút Home (⌂) trong cửa sổ điều khiển nổi.

**Cách sửa.** Bỏ `navigation.appSwitcher` khỏi danh sách cột lệnh, thêm nút vào **cột điều khiển** ngay trước Home. Nút mang cả 2 lớp `gc-fl-ctl gc-fl-cbtn` nên:
- lấy kích thước/màu của nút điều khiển (`.gc-fl-ctl` đứng sau trong CSS nên thắng)
- vẫn được bộ gắn sự kiện `.gc-fl-cbtn` xử lý, không phải viết thêm code chạy lệnh

**Đo thật.** Cột điều khiển: ⌘ · ⛶ · ⚡ · ⟳ · **▤** · **⌂**. App Switcher ở y=404, Home ở y=455 -> **nằm ngay trên**, cùng cỡ 42×42. Đã rời hẳn khỏi cột lệnh (cột lệnh còn 📷 📋 🔒 🔓 🔊 🔉 🔦 📳 ⏻ ↻). Bấm thử: nút vào trạng thái `loading` rồi tự hết khi lệnh xong. 0 lỗi JS.

> Ghi chú: em có thêm 1 quy tắc CSS ép kích thước rồi **tự gỡ** — thừa và còn sai, vì `.gc-fl-ctl` vốn đã thắng nhờ đứng sau trong file.

**File.** `public/static/js/synccontrol.js`

---

### 31. Xem qua tên miền công khai bị lag — chuyển nốt luồng điều khiển sang WebSocket

**Triệu chứng.** Xem trong mạng nội bộ mượt, qua tên miền công khai lag và chậm.

**Chẩn đoán.** Log tunnel cho thấy cửa sổ điều khiển vẫn gọi `/api/device/snapshot/:id` **cho từng khung hình** — lưới đã chuyển WebSocket ở mục 22 nhưng cửa sổ điều khiển 1 máy thì chưa. Mỗi khung phải đi trọn vòng trình duyệt -> Cloudflare -> server (300–450ms) trong khi server lấy ảnh từ phone trong LAN chỉ 66ms.

**Đã thử với tunnel (không ăn thua, đã trả lại).** Ép `protocol: http2` thay QUIC: tải file lớn nhanh hơn chút (161–293 so với 104–257 KB/s) nhưng request nhỏ dao động mạnh hơn (median 1,29s so với 0,80s) -> **trả về mặc định**, chỉ giữ phần `originRequest` keep-alive (chắc chắn có lợi, không liên quan giao thức).

**Cách sửa chính.** Thêm luồng `ctl:sub / ctl:frame / ctl:ack` trên Socket.IO sẵn có:
- Server tự lấy ảnh (4 lượt song song để giấu độ trễ chụp của phone), đẩy ngay khi có
- **Không gửi lại khung không đổi** (so md5 như lưới)
- Trình duyệt vẽ xong báo lại; tối đa 6 khung chưa xác nhận -> mạng nghẽn thì tự thưa
- Không có socket -> quay về cách hỏi từng khung như cũ
- Thêm **mức chất lượng `eco`** (zoom 0.38) dưới `smooth`, và bộ tự chỉnh đổi sang đo **số hình/giây**: dưới ~8 hình/giây thì hạ mức, trên ~16 mới nâng

**Lỗi gặp khi làm.** Bản đầu để lại `socket.on('ctl:ack')` cũ tham chiếu biến đã xoá -> luồng chết im lặng, **0 khung**. Bản thứ hai dùng chung bộ đệm 400ms của lưới -> chỉ **1,3 hình/giây**. Phải thêm `getFresh()` (bỏ đệm) cho luồng điều khiển.

**Đo thật.**

| | Trước (HTTP) | Sau (WebSocket) |
|---|---|---|
| Request HTTP lấy ảnh | mỗi khung 1 request | **0** |
| Qua tên miền công khai | 18 hình/s · **trễ 306ms/khung** | **7,4 hình/s · tự hạ xuống mức eco** |
| Trong mạng LAN | 20 hình/s · trễ 73ms | **10,2 hình/s · mức balanced** |

Ưu điểm chính không nằm ở số hình/giây mà ở **độ trễ**: khung tới trình duyệt sau MỘT chiều truyền thay vì một vòng hỏi-đáp.

**Vẫn còn giới hạn.** Băng thông qua Cloudflare đo được chỉ ~150–650 KB/s và TLS bắt tay 0,2–1,25s. Trong LAN tải `/admin/` mất **2,5ms**, qua tunnel **1,06s** — chênh ~400 lần. Máy cùng mạng thì nên dùng địa chỉ nội bộ (đã có thanh nhắc ở mục 21).

**File.** `services/grid-stream.js`, `services/shot-cache.js`, `public/static/js/synccontrol.js`, `public/static/js/admin.js`, `C:/Users/PCs/.cloudflared/config.yml`

---

### 32. Bấm Esc đóng nhanh cửa sổ điều khiển / bảng lệnh

**Yêu cầu.** Mở cửa sổ điều khiển trên PC, bấm Esc là đóng luôn.

**Phát hiện thêm.** Hộp **"Lệnh thiết bị"** cũng KHÔNG đóng được bằng Esc — đây là **tác dụng phụ của mục 11**: khi tắt bẫy focus của Bootstrap (để gõ được vào ô Bundle ID), phím Esc không còn đi qua phần tử modal nên Esc mặc định của Bootstrap mất tác dụng. Lúc đó em không phát hiện ra.

**Cách sửa.** Một chỗ xử lý Esc chung, đóng **theo thứ tự lớp trên cùng xuống dưới**:
1. Hộp Chạy Lua / nhập liệu (`.ca-modal-ov`)
2. Hộp "Lệnh thiết bị" (Bootstrap modal — gọi `hide()` bằng tay)
3. Toàn màn XTouch (`.sdc` tự lo Esc của nó)
4. Cửa sổ điều khiển nổi (`.gc-float`)
5. Menu chuột phải / thoát toàn màn lưới

**Đo thật.** Cửa sổ nổi -> Esc đóng ✅ · Hộp Lệnh thiết bị -> Esc đóng ✅ và **không đóng lây** cửa sổ nổi ✅ · Esc lần 2 mới đóng cửa sổ nổi ✅ · Hộp Chạy Lua đè lên thì Esc chỉ đóng hộp Lua ✅ · Toàn màn XTouch ✅ · Hộp xác nhận -> Esc = Huỷ ✅. 0 lỗi JS.

**File.** `public/static/js/admin.js`

---

### 33. Phím mũi tên trái/phải để lật trang màn hình phone

**Yêu cầu.** Ở giao diện điều khiển trên PC, bấm mũi tên trái/phải cho phone đổi trang màn hình.

**Cách làm.** Thêm hàm vuốt ngang vào lớp điều khiển dùng chung (`attachControl`), nên **cả cửa sổ nổi lẫn Toàn màn XTouch** đều dùng được, và **tự áp cho cả nhóm máy đã chọn** vì đi đúng đường chạm sẵn có.
- Mũi tên **phải** = ngón vuốt sang trái = **sang trang sau**
- Mũi tên **trái** = **về trang trước**
- Vuốt chậm 10 bước (22ms/bước) để iOS nhận ra là cử chỉ, không phải cú chạm
- Chặn trùng lệnh khi đang vuốt dở
- **Không cướp phím** khi đang gõ trong ô nhập, hay khi đang mở hộp thoại / Toàn màn (mỗi lớp tự lo phím của nó)

**Đo thật (ảnh chụp máy).** Về màn chính -> chấm chỉ trang **●○○**. Bấm mũi tên phải 2 lần -> **○○●** (sang trang 3). Bấm mũi tên trái -> **○●○** (về trang 2). 0 lỗi JS.

**File.** `public/static/js/synccontrol.js`

---

### 34. Nút lật trang trên giao diện (dùng được bằng điện thoại)

**Yêu cầu.** Điều khiển bằng điện thoại thì không có bàn phím, cần nút bấm thay cho phím mũi tên ở mục 33.

**Cách làm.** Thêm 2 nút **‹** và **›** ngay trước nút Home ở **cả hai** cửa sổ:
- Cửa sổ nổi: cột điều khiển thành ⌘ ⛶ ⚡ ⟳ ▤ **‹ ›** ⌂
- Toàn màn XTouch: đầu trang thành ◔ ⟳ **‹ ›** ⌂ ✕

Dùng chung hàm vuốt với phím mũi tên nên hành vi giống hệt. Trên máy cảm ứng nút rộng 40px cho dễ chạm (PC 33px).

**LỖI GẶP PHẢI.** Bấm nút **ngay sau khi mở cửa sổ thì không ăn** — kênh điều khiển chưa nối xong nên sự kiện chạm bị rơi mất. Sửa: hàm vuốt **chờ tối đa 2 giây** cho tới khi có máy sẵn sàng rồi mới vuốt.

**Đo thật (md5 ảnh máy).**

| | Trước khi sửa | Sau khi sửa |
|---|---|---|
| Cửa sổ nổi, bấm › lần đầu | **không đổi màn** ❌ | đổi ✅ |
| Bấm › lần 2 | đổi ✅ | đổi ✅ |
| Bấm ‹ | đổi ✅ | đổi ✅ |

Toàn màn XTouch: 3/3 lần bấm đều đổi màn, trên **cả PC lẫn khổ điện thoại 390×844**, nút nằm trọn trong màn. 0 lỗi JS.

**File.** `public/static/js/synccontrol.js`, `public/static/css/admin.css`

---

### 35. Điều khiển qua tên miền vẫn lag — nút thắt là ràng buộc chờ-xác-nhận

**Cách tìm ra.** Đo luồng điều khiển qua tunnel với khung nhỏ và khung to:

| Khung | Tốc độ | Băng thông |
|---|---|---|
| 13 KB | 3,4 hình/giây | 44 KB/s |
| 137 KB | 3,2 hình/giây | **433 KB/s** |

**Tốc độ khung không đổi theo kích thước** -> nghẽn theo **lượt đi–về**, KHÔNG phải băng thông (tunnel chịu được 433 KB/s).
Nguyên nhân: cơ chế "đẩy xong chờ trình duyệt báo vẽ xong" chỉ cho 2 khung chưa xác nhận, mà mỗi lượt báo qua Cloudflare mất ~250ms -> khoá cứng ở ~1 khung mỗi lượt đi-về.

**Đã loại trừ.** Socket.IO qua tunnel **có** nâng cấp lên websocket (không kẹt ở long-polling). Băng thông không phải giới hạn.

**Phát hiện phụ.** Tham số `compress` **có tác dụng thật** (cùng độ phân giải: 0,5 -> 0,2 giảm nửa dung lượng), nhưng **dưới 0,3 thì gần như không giảm thêm** — sàn do độ phân giải quyết định. Phone cũng hỗ trợ cắt vùng ảnh (`ltx/lty/rbx/rby`) nếu sau này cần gửi từng mảnh.

**Cách sửa.** Cho phép nhiều khung "đang bay" cùng lúc (2 -> **24**), vẫn giữ phanh: **không thấy báo gì trong 1,5 giây thì ngừng đẩy**, nên trình duyệt treo hay mạng đứt cũng không bị dội.

**Đo thật (trình duyệt thật, qua tên miền).**

| | Trước | Sau |
|---|---|---|
| Tốc độ | 3,4 hình/giây | **9,3 hình/giây** |
| Khoảng cách giữa 2 khung | 233ms | **87ms** |
| Băng thông dùng | 44 KB/s | 637 KB/s |
| Chất lượng tự chọn | eco (285×507) | **HD (750×1334)** |
| Request HTTP lấy ảnh | 0 | 0 |

Bấm và vuốt vẫn ăn (ảnh máy đổi sau thao tác), 0 lỗi JS.

**File.** `services/grid-stream.js`

---

### 36. Vì sao đường XTouch cũ nhanh hơn qua domain (giải thích, không phải lỗi mới)

**Câu hỏi:** "Tại sao đợt trước, chạy qua domain nhanh hơn. trước chạy qua xtouch để xem screen và điều khiển"

**Trả lời — đọc mã `public/view/xvc.html`:**
WebSocket của trang khách CHỈ chở chạm tay + nhịp tim, KHÔNG chở hình.
Hình do trình duyệt tự đi lấy, và giữ 5 ảnh đang bay liên tục:
```js
QMODES = { smooth:{c:0.32,z:0.5,n:6}, balanced:{c:0.5,z:0.7,n:5}, hd:{c:0.8,z:1,n:3} }
function pump(){ while (inflight < q.n) fetchFrame(); }
```
KHÔNG có bước báo-đã-nhận. 5 ảnh chồng nhau -> giấu được ~250ms đi-về của đường hầm.

Bản WebSocket mới lúc đầu chỉ cho 2 khung chưa xác nhận -> mỗi lượt đi-về lọt 1 khung
-> khoá ở 3,4 hình/giây. LAG QUA DOMAIN LÀ DO THAY ĐỔI NÀY, không phải mạng yếu đi.

**Bẫy đi kèm:** bộ tự chỉnh chất lượng thấy chậm nên tụt xuống `eco` (0.25/0.38).
Nhưng nút thắt là THỜI GIAN ĐI-VỀ, không phải băng thông (đo được 433 KB/s, không nghẽn).
Giảm chất lượng không nhanh thêm, chỉ mờ đi rồi tụt tiếp -> vòng xoáy tự dìm.

**Đã sửa** (`services/grid-stream.js:132`): `MAX_UNACKED` 2 -> 24, giữ phanh `ACK_STALL = 1500`.

| | Hình/giây | Cách nhau | Băng thông | Độ nét |
|---|---|---|---|---|
| Trước sửa | 3,4 | 233ms | — | eco 285x507 |
| Sau sửa | 9,3 | 87ms | 637 KB/s | HD 750x1334 |

**BÀI HỌC:** khi nút thắt là độ trễ đi-về, thứ cứu được là SỐ KHUNG BAY CÙNG LÚC,
không phải giảm chất lượng. Ack-per-frame biến băng thông thành 1 khung mỗi RTT.
Muốn vừa có phanh vừa nhanh: cho nhiều khung bay + phanh theo thời gian im lặng, không phanh theo từng khung.

**Lưu ý về đo đạc:** đường hầm dao động rất mạnh (cùng 1 ảnh: 2649ms lúc xấu, ~300ms lúc tốt).
So sánh hai lần đo ở hai thời điểm khác nhau là VÔ NGHĨA. Đã thử đo xen kẽ cùng phiên 3 lần
nhưng hỏng ở khâu dựng lưới trong Chrome ngầm -> con số "cách cũ 2,0 hình/giây" chỉ tham khảo,
KHÔNG dùng để kết luận cách mới hơn cách cũ. Phần chắc chắn là so trước/sau khi sửa (cùng điều kiện).

### 37. BẢN LỚN: điều khiển tắc nghẽn đo thật + chỉ tải máy đang thấy

**Yêu cầu:** "cho cả LAN và domain mượt nhất có thể", "các phone khác group thì không load để
giảm băng thông, các phone nào đang điều khiển hoặc đang view thì mượt nhất có thể".

#### Đo trần từng chặng trước khi sửa (máy 192.168.1.227)
| Chặng | Trần đo được |
|---|---|
| Phone -> server, 6 làn song song | **82 hình/giây** (nét 0.3) · 55,8 (nét 0.5) |
| Phone lúc màn hình ĐỘNG THẬT | 33–38 khung KHÁC NHAU/giây · cần 298–649 KB/s |
| Vòng lặp server (bản cũ, 4 làn) | ~26 hình/giây — CHÍNH LÀ TRẦN, không phải phone |
| Đường hầm Cloudflare, 1 kết nối | 48–530 KB/s, **dao động 9–16 lần trong 1 phút** |

Kết luận: phone thừa sức; nút thắt là vòng lặp server + đường hầm dao động dữ dội.

#### Ba lỗi thiết kế tìm ra
1. **Cửa sổ gửi cố định 24 khung.** Qua domain = ~1 GIÂY khung nằm xếp hàng. Nhìn thì
   "nhiều hình" nhưng bấm xong một lúc mới thấy phản hồi — đúng cảm giác "chậm" người dùng báo.
2. **Tự chỉnh chất lượng theo NHỊP KHUNG** (`synccontrol.js`). Màn hình đứng yên -> không có
   khung -> nhịp giãn -> tưởng mạng chậm -> HẠ CHẤT LƯỢNG OAN. Đây là lý do hay thấy mức thấp nhất.
3. **Lưới đăng ký MỌI thẻ** kể cả nhóm khác đang `display:none` -> tốn băng thông cho máy chẳng ai nhìn.

#### Đã làm
- Tách `services/ctl-stream.js` khỏi grid-stream (dễ đo và sửa riêng).
- **Cửa sổ gửi thăm dò** theo ngưỡng độ trễ tuyệt đối (RTT_GOOD 300ms / RTT_BAD 450ms):
  dưới 300ms thì nới +2, trên 450ms thì thu còn 70%. Ngân sách chính là độ trễ bấm–thấy.
- **Chất lượng tự chỉnh theo SỐ HÌNH/GIÂY THỰC NHẬN** (FPS_LOW 14 / FPS_HIGH 22), bậc thang 6 mức.
  Màn tĩnh (produced < 8) thì GIỮ NGUYÊN, không hạ oan.
- **Bỏ khung cũ khi hàng đợi đầy** thay vì xếp hàng — khung mới hơn tới ngay sau.
- Ack kèm **số thứ tự khung** -> đo đúng độ trễ từng khung (bản cũ không gửi vẫn chạy được).
- Server báo mức về bằng `ctl:q` -> nút chất lượng hiện đúng thực tế.
- Làn lấy ảnh 4 -> 8; bỏ truy vấn CSDL mỗi vòng lặp (nhớ tạm 2 giây).
- **Lưới chỉ đăng ký máy ĐANG THẤY**: đúng nhóm đang chọn + trong/gần khung nhìn.
  Đổi nhóm hoặc cuộn -> đăng ký lại (gộp nhịp 250ms).
- Đang mở cửa sổ điều khiển -> lưới nền tự hạ chất lượng, nhường đường cho máy đang xem.

#### Kết quả đo
| | Trước | Sau |
|---|---|---|
| LAN | 25,8 h/giây · khung 8 KB | **60–62 h/giây · khung 27 KB · trễ 6ms · tự lên bậc 5** |
| Domain (lúc hầm tốt) | 7–24 h/giây | **25,7 h/giây · 526 KB/s · khung 20,5 KB** |
| Domain (lúc hầm xấu) | đứng hình | tự tụt bậc, vẫn chạy 2–10 h/giây |
| Lưới: cuộn (32 thẻ, thấy 21) | tải 32 máy | **tải 21** |
| Lưới: chọn 1 nhóm | tải 32 máy | **tải 3** (giảm hơn 10 lần) |

#### BÀI HỌC
- **Đừng tính cửa sổ gửi từ băng thông đo được** — TỰ QUY CHIẾU: cửa sổ nhỏ -> gửi ít ->
  đo ra băng thông thấp -> cửa sổ càng nhỏ -> tự khoá ở 30 KB/s. Phải THĂM DÒ TĂNG DẦN.
- **Đừng so độ trễ với rttMin qua Cloudflare** — độ trễ nền tự nó đã nhảy loạn, lúc nào cũng
  tưởng đang nghẽn. Ngưỡng TUYỆT ĐỐI đúng hơn, mà cũng chính là thứ người dùng cảm nhận.
- **Đừng lấy "gửi hết những gì lấy được" làm căn cứ**: phone đẻ 38 khung/giây nhưng 24 đã mượt mắt;
  coi phần không gửi là "đuối" thì hạ bậc mãi rồi kẹt đáy.
- Đo qua đường hầm PHẢI lấy nhiều mẫu: cùng một phép đo cho 2,2 và 25,7 h/giây tuỳ thời điểm.

#### CÒN LẠI — vì sao vẫn chưa bằng công cụ thị trường
Ta gửi ẢNH RỜI (JPEG toàn khung). scrcpy/AnyDesk/Vysor gửi VIDEO H.264: chỉ mã hoá phần
KHÁC NHAU giữa 2 khung, nên cùng độ nét chỉ tốn 1/3–1/5 băng thông, và màn tĩnh gần như 0 byte.
Muốn tiến thêm một bậc thì phải mã hoá H.264 ở server (cần ffmpeg) rồi phát qua MSE/WebRTC.
Chưa làm vì thêm phụ thuộc hệ thống + tốn CPU mỗi luồng — cần thống nhất trước.

### 38. BẢN LỚN 2: trang khách chuyển sang H.264 (việc 1 + việc 2)

**Yêu cầu:** "Làm việc 1,2 luôn nhé. tối ưu tốt nhất" — khách xem qua domain phải mượt nhất có thể.

#### Vì sao phải làm: đo đường lên của server
| | Đo được |
|---|---|
| Đường lên server ra internet | **218 KB/s bền** (đỉnh 565) ≈ 1,7–4,5 Mbps |
| Đường hầm Cloudflare | 48–530 KB/s — NẰM GỌN trong khoảng trên |
| Một khách xem kiểu cũ (JPEG) | ~200 KB/s |

=> Cloudflare KHÔNG phải thủ phạm, **cái ống nhà chỉ có chừng đó**, và nó vừa đủ MỘT khách.
Khách thứ hai vào là cả hai cùng đứng hình, vì trang khách chạy chất lượng CỐ ĐỊNH, không biết co lại.
(Lời khuyên "đi thẳng không qua Cloudflare" ở lần trước là SAI — đã đo và nói lại.)

#### Phát hiện quan trọng: trang khách chưa từng được tối ưu
Toàn bộ phần điều tiết ở mục 37 chỉ nằm ở cửa sổ điều khiển của ADMIN.
`public/view/xvc.html` vẫn chạy cách cũ: trình duyệt tự kéo 5 ảnh song song, chất lượng cố định.

#### Ràng buộc gốc của phần cứng
Đọc `bin/open-http-router.lua` trên máy 192.168.1.227: router CHỈ có `/api/screen/snapshot`
và `/snapshot` — trả JPEG. `web-screen.lua` (cổng 46968) trong 18.746 byte mã KHÔNG có
h264/encode/video: nó chỉ chở chạm tay + nhịp tim. **XXTouch không cho luồng video.**
Nên không thể làm như scrcpy (mã hoá bằng chip ngay trên máy) — phải mã hoá ở SERVER.

#### Đã làm
- `services/h264.js` — bộ mã hoá dùng chung THEO MÁY (không phải theo người xem).
  Xác minh: 3 khách cùng xem 1 phone -> **1 tiến trình ffmpeg**, mỗi người nhận đủ 160/160/160 khung.
- `services/view-stream.js` — kênh WebSocket `/view/<slug>/xscreen-fs`, xác thực bằng đúng
  phiên khách cũ, giữ nguyên `max_viewers` và bộ đếm khách đang xem.
- `public/view/xvc.html` — giải mã bằng **WebCodecs**, có đường lui về ảnh rời cho trình duyệt cũ.
- Gói tin `[1B loại][dữ liệu]`: 0 = ảnh tĩnh (thấy hình NGAY), 1 = khung mốc, 2 = khung thường.
- Nghẽn thì KHÔNG bỏ khung tuỳ tiện (vỡ hình tới khung mốc sau) mà ngừng hẳn rồi chờ khung mốc.
- Khách mới vào -> khởi động lại bộ mã hoá để có khung mốc NGAY (đo: chờ 6,5s -> còn 0,3s).

#### Kết quả đo (máy 192.168.1.227, màn hình iOS thật)
| Kịch bản | Cách cũ (JPEG) | H.264 |
|---|---|---|
| Khách ngồi xem | ~200 KB/s | **13,3 KB/s** |
| Khách đang thao tác | ~200 KB/s | **64,6 KB/s** (có trần) |
| Qua tên miền, đo thật | — | 20,4 h/giây · 60,5 KB/s |
| 3 khách cùng 1 máy | ~600 KB/s | **127 KB/s tổng** |
| **Sức chứa trên đường lên 220 KB/s** | **1 khách** | **~4 khách đang thao tác / ~16 khách ngồi xem** |

Xác minh trên trình duyệt thật: **0 request ảnh JPEG trong 10 giây**, canvas vẫn cập nhật, không lỗi JS.

#### NĂM LỖI TỰ GÂY RA VÀ TỰ SỬA (ghi lại để không lặp)
1. **Chiều lẻ**: ảnh 525x934, H.264 bắt buộc chiều chẵn -> thêm bộ lọc căn chẵn.
2. **Đếm nhầm lát thành khung**: x264 mặc định cắt mỗi khung thành nhiều lát -> báo 153 hình/giây ảo.
   Tắt sliced-threads. NHƯNG tắt xong mà không ép `-threads 1` thì x264 quay sang chia luồng
   THEO KHUNG, phải gom ~20 khung mới nhả khung đầu -> đưa vào 15 ảnh mà KHÔNG ra khung nào.
3. **ffmpeg đệm đầu vào**: khung đầu mất 11,5 GIÂY -> thêm `-probesize 32 -analyzeduration 0 -fflags nobuffer`.
4. **Tranh chấp thời điểm**: vòng lấy ảnh có điều kiện `this.proc`, nên lúc khởi động lại bộ mã hoá
   thì vòng thoát ra ĐÚNG LÚC start() gọi lại nó -> không vòng nào chạy. Cho vòng sống độc lập.
5. **Tối ưu "bỏ qua ảnh trùng" phản tác dụng**: màn tĩnh -> bộ mã hoá chỉ nhận 1 ảnh rồi im,
   mà ffmpeg cần vài khung mới nhả khung đầu -> khách nhìn màn trống mãi. ĐÃ GỠ BỎ.

#### BÀI HỌC
- **Con số nén phụ thuộc NẶNG vào nội dung màn hình.** Lần đo đầu ra "nhỏ hơn 21 lần" là trên
  màn hình đơn giản. Khi phone lỡ vào chế độ rung icon (mọi biểu tượng lắc liên tục) thì chỉ còn
  2,5 lần. Số thật hằng ngày: **5–15 lần**. Đừng hứa con số đo được từ MỘT mẫu.
- **CRF giữ độ nét, thả nổi băng thông; khống chế bit giữ băng thông, thả nổi độ nét.**
  Đường truyền hẹp cố định thì phải dùng **CRF + TRẦN** (`-crf 28 -maxrate 560k -bufsize 900k`):
  màn tĩnh rẻ theo CRF, lúc động thì trần chặn (đo: 212 -> 64,6 KB/s).
- **Khung mốc là thứ tốn nhất**: 94–160 KB/cái, to ngang cả tấm ảnh. Để mỗi giây một cái thì
  riêng nó ngốn ~100 KB/s. Giãn ra 5 giây + phát ngay khi có khách mới vào.
- Khi nuốt hết stderr của tiến trình con thì mất luôn manh mối. Lỗi số 2 chỉ lộ ra khi bật nhật ký.

#### CÒN LẠI
- Cửa sổ điều khiển của ADMIN vẫn dùng đường JPEG có điều tiết (mục 37) — chạy tốt, nhưng
  qua domain cũng sẽ hưởng lợi lớn nếu chuyển sang H.264. Chưa làm.
- Đường lên 1,7 Mbps vẫn là trần cứng. Mọi tối ưu chỉ giúp DÙNG HẾT ống, không nới ống ra được.

### 39. Cửa sổ điều khiển admin cũng chuyển sang H.264

**Yêu cầu:** "Cứ tối ưu tốt nhất cho sever, còn mạng thì để tôi xử lý."

#### Chẩn đoán mạng (để lại đây vì đã tốn công đo)
`CF-RAY: ...-HKG` — Cloudflare phục vụ từ **Hồng Kông**. Lưu lượng khách đi
Việt Nam -> Hồng Kông -> về Việt Nam, qua cổng quốc tế HAI LẦN. Đó là lý do gói 1000 Mbps
trong nước chỉ còn ~1,7 Mbps hiệu dụng. Card mạng server 1 Gbps, không phải lỗi phần cứng.
Người dùng xác nhận: **cáp quang quốc tế của VN đang có sự cố**. Phần mạng do người dùng xử lý.

#### Đã làm
- `services/ctl-stream.js`: thêm đường H.264 song song với đường JPEG cũ.
  Trình duyệt gửi `ctl:sub {h264:true}` khi có WebCodecs -> server gắn vào **cùng bộ mã hoá
  đang phục vụ trang khách** (1 tiến trình ffmpeg cho mỗi máy, dùng chung cho tất cả người xem).
  Không có WebCodecs -> chạy đường JPEG cũ, không mất gì.
- Hai kênh mới: `ctl:poster` (ảnh tĩnh, thấy hình ngay) và `ctl:v` (khung H.264 + cờ khung mốc).
- `h264.js`: thêm `requestKey()` — xin khung mốc NGAY khi người xem bị nghẽn phải phát lại.
  Không có hàm này thì mỗi lần nghẽn phải chờ tới khung mốc kế tiếp: **tới 5 giây không thấy gì**
  (đo được tụt xuống 6,5 hình/giây). Có rồi thì lên 20,6.
- `synccontrol.js` (?v=67): bộ giải mã WebCodecs, codec `avc1.42C01F`.

#### Kết quả đo qua tên miền (cùng phone, cùng thời điểm)
| | JPEG có điều tiết | H.264 |
|---|---|---|
| Ngồi yên xem | 11,8 h/giây · 124 KB/s | **18,2 h/giây · 12,2 KB/s** |
| Đang thao tác | 11,8 h/giây · 124 KB/s | **20,6 h/giây · 63,7 KB/s** |

Nhanh gần gấp đôi, tốn một nửa lúc thao tác và **mười lần rẻ hơn** lúc ngồi xem.

#### LỖI TỰ GÂY: VÁ NHẦM HÀM TRÙNG TÊN
`synccontrol.js` có **HAI** hàm `drawFrame` giống hệt nhau — một của cửa sổ nổi (dòng 531),
một trong `mountLive` (dòng 686) dùng cho bản điều khiển đầy đủ. Bản vá "nhận thêm khung video"
rơi vào hàm ĐẦU TIÊN, tức hàm không dùng tới.
Triệu chứng đánh lừa: mọi thứ đều "xanh" — server đẩy đủ khung, bộ giải mã **giải ra đủ 183 khung**,
KHÔNG một lỗi nào — mà canvas vẫn đen nguyên và giữ kích thước mặc định 300x150.
Nguyên nhân: hàm của `mountLive` chỉ đọc `im.naturalWidth`, thứ mà VideoFrame KHÔNG có,
nên nó `return` ngay dòng đầu. Sau khi sửa: 5 -> **180 lần vẽ trong 9 giây**, canvas 338x601.

**BÀI HỌC:** khi vá bằng thay-chuỗi, PHẢI đếm số chỗ khớp trước. Một chuỗi khớp 2 nơi thì
`String.replace` chỉ sửa nơi đầu tiên và im lặng — không lỗi, không cảnh báo.
Và "giải mã ra 183 khung, không lỗi" KHÔNG có nghĩa là người dùng nhìn thấy gì:
phải đo tới tận khâu CUỐI (số lần vẽ lên canvas, kích thước canvas thật).

#### Tín hiệu nghẽn: đọc hàng đợi socket, KHÔNG đếm xác nhận
Bản đầu dùng số khung chưa được xác nhận làm tín hiệu nghẽn -> qua tên miền chỉ được
6,9 hình/giây lúc thao tác, trong khi trang khách (đọc thẳng `bufferedAmount`) được 20,2
ở CÙNG thời điểm. Lý do: xác nhận phải đi trọn vòng đi-về qua Hồng Kông (~250ms) nên báo
nghẽn quá trễ, mà mỗi lần báo nghẽn là phải phát lại từ khung mốc.
Đổi sang `socket.conn.transport.socket.bufferedAmount` -> **18,2–20,8 hình/giây, ổn định 2 lượt đo**.
Vẫn giữ cách đếm xác nhận làm dự phòng khi không đọc được hàng đợi.

#### Đã xác minh
- Trình duyệt thật: nạp 192 khung, giải ra 192, **199 lần vẽ trong 9 giây**, canvas 338x601, 0 lỗi.
- Đường lui: khai báo không có WebCodecs -> nhận 168 khung JPEG, 0 khung H.264. Trình duyệt cũ vẫn xem được.
- ffmpeg tự tắt sạch sau khi hết người xem (kiểm tra sau 20s: 0 tiến trình).

#### Hiện trạng sau bản này
| Đường | Công nghệ | Ghi chú |
|---|---|---|
| Trang khách | **H.264** | mục 38 |
| Cửa sổ điều khiển admin | **H.264** | mục này |
| Lưới Control All | JPEG + bỏ khung không đổi | CỐ Ý giữ nguyên: ô nhỏ ít đổi thì gửi 0 byte, rẻ hơn H.264 |

### 40. Soát lỗi + rò rỉ bộ nhớ sau khi thêm H.264

**Yêu cầu:** "Còn lỗi bug, và leak ram nào không"

#### Đo trước (không đoán)
| Phép đo | Kết quả |
|---|---|
| 6 vòng: 3 khách + 2 admin vào/thoát | RAM 55 -> 59 MB rồi ĐI NGANG · handle 252 -> 250 (không tăng) |
| Mỗi tiến trình ffmpeg | **đúng 18 MB**, tăng tuyến tính (8 bộ = 144 MB) |
| Node khi thêm 8 bộ mã hoá | giữ nguyên 53–54 MB (không phình) |
| Sau khi ngắt hết + chờ 22s | ffmpeg 0 · node về 54 MB |

Kết luận: **không có rò rỉ trong luồng bình thường.**

#### LỖI THẬT TÌM RA VÀ ĐÃ SỬA

**1. ffmpeg MỒ CÔI sau mỗi lần PM2 khởi động lại** — nặng nhất.
Trên Windows tiến trình con KHÔNG chết theo cha. Kiểm chứng: đang xem có 1 ffmpeg,
`pm2 restart` xong vẫn còn 1 tiến trình với cha là PID đã chết. Mỗi cái giữ 18 MB + ăn CPU MÃI MÃI.
Với chế độ theo dõi file (khởi động lại sau mỗi lần sửa mã — đã từng 134 lần) thì tích tụ rất nhanh.
Sửa: bắt `SIGINT/SIGTERM/SIGHUP/SIGBREAK` để tự dọn, CỘNG quét mồ côi lúc khởi động
(nhận dạng bằng chuỗi tham số riêng `image2pipe` + `sliced-threads=0`, không đụng ffmpeg của người dùng).
Kiểm chứng lại: đang xem 1 ffmpeg -> restart -> **0**.

**2. Không có trần số bộ mã hoá.** Mở 33 cửa sổ = 33 tiến trình ~600 MB + 3 nhân CPU.
Thêm `MAX_ENCODERS = 12`; vượt trần thì `forDevice` trả null -> người xem tự lui về đường ảnh rời,
vẫn xem được. Kiểm chứng: xin 15 -> cấp 12, từ chối 3, ffmpeg thực tế đúng 12.

**3. Máy chết bị nện 25 lần/giây.** Vòng lấy ảnh của bộ mã hoá không có cơ chế nghỉ
(tôi đã cố ý bỏ qua shot-cache để tránh cơ chế nghỉ 5 giây của nó, nhưng quên làm cơ chế thay thế).
Thêm: hụt liên tiếp 8 lần -> giãn 2 giây/lần. Đo: **19 lần gọi trong 14 giây** thay vì ~350.

**4. `this.tail` không có trần.** Nếu ffmpeg ra dữ liệu không phân tích được thì phần dư
phình mãi cho tới hết RAM. Thêm trần 4 MB -> bỏ và chờ khung mốc sau.

**5. `requestKey()` gọi mỗi khung khi nghẽn** -> mạng xấu kéo dài sẽ khởi động lại ffmpeg
liên tục. Sửa thành gọi ĐÚNG MỘT LẦN mỗi lần nghẽn.

**6. `ctl:sub` gọi dồn có thể gắn chồng bộ mã hoá.** Thêm cờ `vBusy` chặn.

#### Ghi chú kỹ thuật
- Quét mồ côi lúc đầu KHÔNG chạy vì truyền lệnh PowerShell qua shell làm dấu nháy kép lồng nhau
  cắt đứt chuỗi. Đổi sang `execFile` (truyền thẳng tham số, không qua shell) mới chạy.
- Mã hoá phần cứng KHÔNG dùng được trên máy này: card NVIDIA GT 705 quá cũ, không có NVENC;
  không có AMD/Intel QSV. Phần mềm libx264 đạt **192 hình/giây** trong khi chỉ cần 25 -> thừa sức.

#### BÀI HỌC
- **Tiến trình con là rò rỉ mà không công cụ đo RAM của Node nào thấy được.** Heap của Node
  hoàn toàn phẳng trong khi 18 MB rò ra ngoài mỗi lần khởi động lại. Phải đếm tiến trình con riêng.
- Khi CỐ Ý bỏ qua một lớp bảo vệ (ở đây là cơ chế nghỉ của shot-cache), phải làm lớp thay thế NGAY,
  đừng để "tính sau".

### 41. Đo trần mở rộng cho 100–1000 máy + sửa bộ theo dõi

**Yêu cầu:** "Nếu tôi làm cho hệ thống 100-1000 devices thì sao"

#### Chi phí ĐƠN VỊ đo được (nền để ngoại suy)
| Hạng mục | Đo thật |
|---|---|
| Ảnh thu nhỏ cho lưới | **15,8 KB/máy/vòng** |
| Dò 1 máy SỐNG | 66 ms |
| Dò 1 máy CHẾT | **2006 ms** (hết giờ chờ) |
| Bộ mã hoá H.264 (chỉ máy đang xem) | 18 MB + ~9% một nhân |
| Ghi CSDL SQLite | **27.273 lệnh/giây** · đọc 8.696 lần/giây |
| Tiến trình Node | 62 MB — PHẲNG, không theo số máy |

#### LỖI THẬT: bộ theo dõi cố định 25 luồng
`mapLimit(devices, 25, ...)` — hằng số cứng. Máy chết phải chờ hết 2 giây mới biết, nên:
| Số máy | Xấu nhất/vòng (25 luồng) | Nhịp đặt |
|---|---|---|
| 100 | **8,0 giây** | 5 giây -> VÒNG SAU CHỒNG VÒNG TRƯỚC |
| 500 | 40 giây | 5 giây |
| 1000 | **80 giây** | 5 giây |

Sửa: số luồng tự tính theo ràng buộc `số đợt × thời gian chờ ≤ nhịp`:
```js
const maxBatches = Math.max(1, Math.floor(interval / pingTimeout));
const lanes = Math.min(400, Math.max(25, Math.ceil(devices.length / maxBatches)));
```
Sau sửa: 100 máy -> 50 luồng (4,0s) · 500 máy -> 250 luồng (4,0s) · đều lọt nhịp.
1000 máy chạm trần 400 luồng (6,0s) -> phải hạ `PING_TIMEOUT` xuống 800ms
(máy LAN vốn trả lời trong 66ms) -> 167 luồng, 4,8s. Cách này gánh được tới 2000 máy.

Dò mạng là việc CHỜ chứ không tốn CPU, nên mở nhiều luồng không hại gì.

#### Ngoại suy lưới (nếu hiển thị TẤT CẢ cùng lúc)
| Số máy | LAN mỗi vòng | Băng thông | Request/giây |
|---|---|---|---|
| 100 | 1,5 MB | 10 Mbps | 83 |
| 1000 | 15,4 MB | 103 Mbps | 833 |

Nhưng mục 37 đã cho lưới CHỈ tải máy đang nhìn thấy (đúng nhóm + trong khung nhìn),
nên chi phí thật bám theo SỐ Ô TRÊN MÀN HÌNH (~21), KHÔNG theo tổng số máy.
**Đây là thiết kế khiến 1000 máy khả thi.**

#### Thứ tự các thứ sẽ gãy khi mở rộng
1. **Bộ theo dõi** — gãy ngay ở ~100 máy. ĐÃ SỬA hôm nay.
2. **Mật độ Wi-Fi** — giới hạn vật lý, ~30–50 máy/điểm phát. 1000 máy = 20–35 điểm phát.
3. **Node một luồng** — chỉ gãy nếu lưới tải hết; đã tránh bằng tải-theo-tầm-nhìn.
4. **Đường lên cho người xem** — theo SỐ NGƯỜI XEM, không theo số máy.

#### KHÔNG gãy
- SQLite: 27k lệnh ghi/giây, mà bộ theo dõi CHỈ ghi khi ĐỔI trạng thái.
- RAM Node: phẳng 62 MB dù thêm bao nhiêu bộ mã hoá (ffmpeg nằm ngoài, đã có trần 12).

#### Khuyến nghị theo quy mô
- **100 máy**: chạy được ngay sau bản sửa hôm nay. 3–4 điểm phát Wi-Fi. Xem theo nhóm.
- **500 máy**: vẫn một server. Bộ theo dõi tự lên 250 luồng. 10–17 điểm phát.
- **1000 máy**: hạ `PING_TIMEOUT` còn 800ms; 20–35 điểm phát, chia mạng con;
  cân nhắc 2–4 server cổng chia theo nhóm; đổi SQLite sang MySQL
  (`config.db.type` đã hỗ trợ sẵn qua biến `DB_TYPE`); Node chạy nhiều tiến trình hoặc viết lại bằng Go.

### 42. Có nên dựng server ở VN cho nhanh không? — ĐO RA LÀ KHÔNG

**Yêu cầu:** "có cách nào tối ưu cho domain, chạy server VN không để tối ưu tốc độ"

#### Mạng đã HỒI PHỤC — mọi số liệu cũ về đường truyền đã lỗi thời
Người dùng cho biết cáp quang quốc tế VN từng có sự cố. Nay đo lại:
| | Lúc cáp hỏng | Bây giờ |
|---|---|---|
| Đường lên server | 1,7 Mbps | **23–35 Mbps** |
| Tải về quốc tế | 2,8 Mbps | **256 Mbps** |
| Qua đường hầm, 1 luồng | 48–530 KB/s | **1035 KB/s ổn định** |
| Qua đường hầm, 8 luồng | — | **4,17 MB/s** |

**4,17 MB/s ĐÚNG BẰNG toàn bộ năng lực đường lên (4,16 MB/s) -> đường hầm KHÔNG ăn mất gì.**

#### Vì sao KHÔNG cần server VN
Đo độ trễ đi-về:
| Đích | Độ trễ |
|---|---|
| Cloudflare HKG (đang dùng) | **26 ms** |
| Máy chủ trong nước (VNExpress, Bizfly) | 17 ms |

Chênh **9 ms**. Dựng server VN chỉ tiết kiệm được chừng đó — không đáng.
Con số "250 ms" tôi trích ở các mục trước là đo ĐÚNG LÚC CÁP ĐỨT, nay không còn đúng.
Đáng chú ý: máy chủ trong nước (Bizfly) chỉ cho 21 Mbps, trong khi Cloudflare quốc tế cho 256 Mbps.

#### Đã thử đổi giao thức đường hầm — không ăn thua
| | 1 luồng | 8 luồng |
|---|---|---|
| QUIC (mặc định) | **1011 KB/s** | 2,86 MB/s |
| HTTP2 | 948 KB/s | 2,92 MB/s |

Chênh lệch nằm trong nhiễu. Giữ mặc định (QUIC) vì một luồng đơn mới là thứ khách dùng.
Đã ghi chú vào `~/.cloudflared/config.yml` để lần sau khỏi thử lại.

#### SỨC CHỨA THẬT bây giờ
Đường hầm 4,17 MB/s, kết hợp H.264 đã làm ở mục 38–39:
- **328 khách ngồi xem** cùng lúc (13 KB/giây mỗi người)
- **66 khách đang thao tác** cùng lúc (64 KB/giây mỗi người)

So với lúc cáp hỏng chỉ phục vụ nổi **1 khách**.

#### BÀI HỌC
- **Số đo về mạng có hạn sử dụng.** Toàn bộ kết luận "đường lên chỉ 1,7 Mbps, phải nâng gói"
  ở các mục trước là ĐÚNG lúc đo nhưng SAI ngay khi cáp phục hồi. Trước khi khuyên ai đầu tư
  hạ tầng, phải đo lại tại thời điểm đó.
- Đừng suy ra "gần hơn thì nhanh hơn". Cloudflare Hồng Kông (26ms, 256 Mbps) NHANH HƠN
  máy chủ đặt trong nước (17ms nhưng chỉ 21 Mbps). Vị trí địa lý không quyết định, chất lượng
  kết nối và năng lực máy chủ mới quyết định.

### 43. Giao diện khách trên điện thoại: mất nút, kẹt phóng to

**Báo lỗi:** "điều khiển qua Link của khách UI trên điện thoại đang lỗi mất các nút,
và không thể zoom to nhỏ được, click vào nút về home 2 lần nó tự phóng to" (kèm ảnh chụp).

#### MỘT lỗi gốc sinh ra CẢ BA triệu chứng
1. Thanh nút `#bar` không đặt `touch-action`, mà **iOS Safari BỎ QUA `user-scalable=no`
   từ iOS 10** — thẻ meta có sẵn nhưng vô tác dụng. Chạm 2 lần vào nút -> Safari phóng to trang.
2. Phóng to xong, `#bar` dùng `position:fixed` nên văng ra ngoài vùng nhìn -> **MẤT NÚT**.
3. Muốn thu lại phải chụm 2 ngón, nhưng chỗ duy nhất chạm tới được là canvas — vốn đặt
   `touch-action:none` để chuyển chạm sang phone, nên chặn luôn cử chỉ chụm -> **KẸT CỨNG**.

#### Đã sửa — hai lớp
- **CSS**: `touch-action:manipulation` cho `#bar` và mọi nút trong đó. Đây là cách chuẩn:
  tắt đúng cử chỉ chạm-2-lần-phóng-to, giữ nguyên chạm thường. Canvas GIỮ `touch-action:none`
  để mọi ngón chạm vẫn gửi sang phone như cũ.
- **JavaScript**: chặn thẳng — hai lần chạm cách nhau dưới 320ms trên thanh nút thì huỷ cú thứ hai.
  Lớp này không phụ thuộc việc trình duyệt có tôn trọng CSS hay không.

Kiểm chứng: cú chạm đầu không bị huỷ, cú thứ hai liền kề bị huỷ, 6/6 nút vẫn bấm bình thường,
`touch-action` = manipulation ở thanh nút và none ở canvas.

#### GIẢ THUYẾT SAI CỦA TÔI — đã đo và bác bỏ
Tôi tính rằng thanh nút cần ~566px trong khi điện thoại chỉ 390px nên nút bị đẩy ra ngoài.
Đo thật ở 320/375/390/430px thì **bản CŨ cũng hiện đủ 6 nút** — flexbox đã tự co tên máy lại
(`min-width:0` + `text-overflow`). Phép tính của tôi sai vì bỏ qua khả năng co của flex.
Phần thu gọn thanh nút cho màn hẹp vẫn giữ lại (vô hại, đỡ chật), nhưng KHÔNG phải nguyên nhân.

#### CHƯA KIỂM CHỨNG ĐƯỢC
Chrome ngầm **không mô phỏng** hành vi chạm-2-lần-phóng-to của Safari iOS: đo cả bản cũ lẫn
bản mới đều ra "không phóng to". Nên không thể tái hiện lỗi tại chỗ.
Việc xác nhận cuối cùng phải làm trên iPhone thật của người dùng.

#### BÀI HỌC
- `user-scalable=no` là **vô dụng trên iOS Safari** từ iOS 10. Muốn chặn chạm-2-lần-phóng-to
  thì phải dùng `touch-action:manipulation`, không phải thẻ meta.
- Đặt `touch-action:none` lên vùng chiếm gần hết màn hình sẽ **cướp mất lối thoát** của người
  dùng khi trang lỡ bị phóng to. Luôn chừa một vùng còn nhận được cử chỉ chụm.
- Tính tay bố cục flex rất dễ sai. Phải đo trên nhiều cỡ màn thật trước khi kết luận.

### 44. Tách đường khách khỏi đường admin + sửa tranh chấp suất xem

**Báo lỗi:** "click 2 lần đã hết, nhưng không có nút nét, và điều khiển qua link
không thấy hoạt động tốt nữa" · "Tách riêng điều khiển qua link và control all để dễ tối ưu"

#### LỖI 1 — Hai kênh của CÙNG một khách tranh nhau suất xem (do tôi gây ra)
Mọi máy đều đặt `max_viewers = 1`. Khách mở link thì trình duyệt mở **hai** kênh:
- kênh ĐIỀU KHIỂN (RC WebSocket, có sẵn từ trước)
- kênh HÌNH (`xscreen-fs`, tôi thêm ở mục 38)

Kênh hình của tôi tự đếm mình là một người xem riêng -> hai kênh của **cùng một người**
tranh đúng một suất:
- kênh hình nối trước -> kênh điều khiển vào được (nó gọi `dropSnapshotViewer` trước khi đếm)
- kênh điều khiển nối trước -> **kênh hình bị đá ra** -> mất hình

Tuỳ thời điểm mà hỏng cái này hoặc cái kia — đúng kiểu "lúc được lúc không".

**Sửa:** thêm `sessions.hasSid(sid)`; phiên đã được tính rồi thì kênh hình vào thẳng,
chỉ chặn khi đây là phiên MỚI và đã hết chỗ.

#### LỖI 2 — Mất nút "Nét" (cũng do tôi)
Ở mục 38 tôi cho ẩn hẳn khối chọn chất lượng khi H.264 chạy, vì nghĩ server tự quyết hết.
Nhưng khách vẫn cần tự chọn. **Đã bỏ dòng ẩn đó.**

#### TÁCH HAI ĐƯỜNG (theo yêu cầu)
Trước đây cả hai đường dùng CHUNG một bộ mã hoá với thiết lập cố định -> chỉnh cho khách
thì ảnh hưởng admin và ngược lại. Nay mỗi (máy + mức nét) là một bộ mã hoá riêng:

| Hồ sơ | Dùng cho | Thu nhỏ | CRF | Trần băng thông |
|---|---|---|---|---|
| `ctl` | Cửa sổ điều khiển admin | 0,55 | 28 | 560k |
| `v-muot` | Khách — mức Mượt | 0,45 | 30 | 360k |
| `v-can` | Khách — mức Cân bằng (mặc định) | 0,55 | 28 | 560k |
| `v-net` | Khách — mức Nét | 0,75 | 24 | 1100k |

Nhiều khách cùng máy CÙNG mức thì vẫn dùng chung một tiến trình ffmpeg (không phí).
Khách đổi mức khi đang xem -> server chuyển sang bộ mã hoá khác, bộ cũ hết người thì tự tắt.

#### Kiểm chứng (phiên thử tạm, đã xoá sau khi đo)
Chạy đúng thứ tự từng gây lỗi — kênh điều khiển nối TRƯỚC, kênh hình nối SAU:
```
1) khoi dong dich vu man hinh: HTTP 200
2) kenh DIEU KHIEN: KET NOI OK
3) kenh HINH (noi sau): KET NOI OK — 183 goi, 320 KB = 36 KB/giay
4) gui lenh cham qua kenh dieu khien: GUI DUOC
=> CA HAI KENH CUNG CHAY
```
Đổi sang mức Nét khi đang xem: nhận thêm 128 gói -> chuyển bộ mã hoá OK.
Nút trên điện thoại: 3 nút Mượt/CB/Nét đều hiện và bấm được, không lỗi.

#### BÀI HỌC
- **Thêm một kênh cho cùng một phiên thì ĐỪNG đếm nó như một người xem mới.**
  Với `max_viewers=1` thì lỗi này biểu hiện ngẫu nhiên theo thứ tự kết nối — rất khó lần ra.
- Khi tự động hoá một lựa chọn (ở đây là chất lượng), **đừng gỡ luôn quyền chọn tay của người dùng.**
- Test thiếu bước sẽ cho kết luận sai: lần đầu tôi đo ra "kênh điều khiển HỎNG", nhưng thật ra
  do test bỏ qua bước `POST /daemon_spawn` mà trang khách vẫn làm — cổng 46968 trên phone
  chỉ mở SAU khi khởi động dịch vụ màn hình.

### 45. Điều khiển qua link bị lag và "treo" — tách đường theo NHU CẦU

**Báo lỗi:** "điều khiển qua Link lag quá" · "Nó bị treo, không điều khiển mượt được
NHƯ TRƯỚC qua Link gửi khách"

Chữ "như trước" là manh mối: bản H.264 tôi làm đã khiến việc ĐIỀU KHIỂN kém hơn bản JPEG cũ.

#### Đo ra ba nguyên nhân cộng dồn

**1. Bộ đệm sắp thứ tự chờ vô hạn (do tôi).** Lấy ảnh 6 làn song song thì ảnh về không theo
thứ tự, mà video bắt buộc đúng thứ tự. Ảnh về sớm phải NẰM CHỜ ảnh về muộn:
| Chặng | Giữa | 90% | Tệ nhất |
|---|---|---|---|
| Lấy ảnh từ phone | 86ms | 240ms | 643ms |
| **Nằm chờ sắp thứ tự** | 0ms | 42ms | **535ms** |
Sửa: chờ CÓ HẠN 70ms, quá hạn thì bỏ khung thiếu rồi đi tiếp.

**2. "Treo" 5 giây mỗi lần nghẽn (do tôi).** Đường khách khi nghẽn thì dừng và chờ khung mốc,
mà khung mốc 5 giây mới có một cái -> màn hình đứng yên 5 giây. Đường ADMIN đã có
`requestKey()` từ mục 39 nhưng **tôi quên làm cho đường khách**. Đã thêm.
Thêm hồ sơ khung-mốc-dày (`c-*`, mỗi 1 giây) cho phiên có điều khiển.

**3. Bản chất H.264 không hợp với việc điều khiển.**
| | JPEG (cũ) | H.264 (mới) |
|---|---|---|
| Đường đi | trình duyệt hỏi -> server lấy -> trả | lấy theo nhịp -> xếp thứ tự -> mã hoá -> đẩy |
| Độ trễ | **~86ms** | ~150–250ms cộng dồn |
| Vẽ khung mới nhất ngay | có | phải đúng thứ tự, phụ thuộc khung mốc |

#### Cách xử lý: TÁCH ĐƯỜNG THEO NHU CẦU
```js
if (VIEW_ONLY) { h264Start(); }   // chỉ xem  -> H.264, ăn ít băng thông hơn 5–20 lần
else           { pump(); }        // điều khiển -> ảnh rời, bấm là thấy ngay
```
Hai việc khác nhau cần hai thứ khác nhau: khách ngồi xem lâu thì cần TIẾT KIỆM;
khách đang bấm thì cần NHẠY. Băng thông giờ đã dư (4,17 MB/giây) nên đổi băng thông
lấy độ nhạy là xứng đáng.

#### Kết quả đo
| | Trước (H.264 cho cả hai) | Sau (tách đường) |
|---|---|---|
| Phiên ĐIỀU KHIỂN | 150–250ms, có lúc treo 2,4 giây | **74ms · 36,3 hình/giây** |
| Phiên CHỈ XEM | 13–64 KB/giây | giữ nguyên H.264, 13–64 KB/giây |

Xác minh: máy chỉ-xem mở kênh H.264 (95 gói); máy cho-điều-khiển chạy ảnh rời.

#### BÀI HỌC
- **Tối ưu cho một mục đích có thể phá mục đích khác.** H.264 giảm băng thông 5–20 lần
  nhưng cộng thêm 100–150ms độ trễ — với việc xem thì đáng, với việc điều khiển thì hỏng.
  Đừng áp một giải pháp cho cả hai chỉ vì nó "tốt hơn".
- Khi người dùng nói **"không còn được như trước"**, đó là dữ kiện quan trọng nhất:
  nghĩa là bản cũ có thứ mà bản mới đánh mất. Phải tìm cho ra thứ đó thay vì tinh chỉnh bản mới.
- Thêm cơ chế bảo vệ ở một đường thì phải rà xem đường song song có cần không.
  `requestKey()` thêm cho admin ở mục 39, đường khách thiếu suốt 6 mục mới lộ ra.

### 46. Link khách ĐIỀU KHIỂN: server tự đẩy ảnh thay vì trình duyệt tự hỏi

**Yêu cầu:** "Phải tách riêng Link điều khiển qua khách với control All riêng" ·
"Giờ xử lý lại phần điều khiển qua link khách mượt hơn nữa, tối ưu nhất"

#### Vì sao vẫn lag dù đã quay về ảnh rời (mục 45)
Ảnh rời NHANH trên LAN (74ms) nhưng qua tên miền thì mỗi tấm phải đi TRỌN một vòng hỏi–đáp:
| Mức | Hình/giây | Băng thông | Độ trễ mỗi tấm |
|---|---|---|---|
| Mượt | 10,0 | 283 KB/s | **546ms** |
| Cân bằng | 7,3 | 508 KB/s | **632ms** |
| Nét | 5,1 | 969 KB/s | 539ms |

#### Cách xử lý: SERVER TỰ ĐẨY (`attachJpeg` trong view-stream.js)
Bỏ hẳn chặng hỏi — ảnh chỉ đi MỘT CHIỀU, server gửi ngay khi có. Kèm:
- **Bỏ khung không đổi** (so mã băm) -> màn tĩnh tốn 0 byte
- **Tự chỉnh độ nét** theo CẢ nhịp hình LẪN băng thông đang ngốn (thang 5 mức)
- **Điều tiết theo hàng đợi socket**, nghẽn thì bỏ tấm cũ vì tấm sau tươi hơn

#### Kết quả đo xen kẽ, qua tên miền, mức Cân bằng
| | Cũ (trình duyệt tự hỏi) | Mới (server tự đẩy) |
|---|---|---|
| Lượt 1 | 9,0 h/giây · trễ **461ms** | **17,8 h/giây · cách nhau 27ms** |
| Lượt 2 | 10,9 h/giây · trễ **366ms** | **16,5 h/giây · cách nhau 24ms** |
| Băng thông | 631–765 KB/s | 494–607 KB/s (ÍT hơn) |

**Gần gấp đôi số hình, độ trễ giảm ~15 lần, mà lại tốn ít băng thông hơn.**

#### Ba đường giờ đã tách hẳn
| Đường | Cách truyền | Vì sao |
|---|---|---|
| Khách CHỈ XEM | H.264 (`attach`) | xem lâu -> tiết kiệm băng thông 5–20 lần |
| Khách ĐIỀU KHIỂN | ảnh rời ĐẨY (`attachJpeg`) | bấm là thấy -> ưu tiên độ nhạy |
| Control All (admin) | `ctl-stream.js` riêng | không đụng gì tới hai đường trên |

Trình duyệt mở MỘT kênh duy nhất; SERVER quyết định gửi loại nào (1,2 = H.264 · 3 = ảnh rời).
Client chỉ việc vẽ thứ nhận được -> sửa một đường không ảnh hưởng đường kia.

#### LỖI TỰ GÂY, tự sửa
1. **Thiếu hàm `sleep`** trong view-stream.js -> vòng lặp ném lỗi ngay lần đầu,
   chỉ gửi được 1 khung (0,1 hình/giây). Không có lỗi hiện ra vì `.catch` nuốt mất.
2. **Ngưỡng hàng đợi 64KB nhỏ hơn một tấm ảnh 60KB** -> phanh liên tục, kẹt ở 12–13 hình/giây.
   Nới lên 220KB (đủ 3–4 tấm bay cùng lúc) -> lên 17–20.
3. **Mức khách chọn bị khoá cứng** (`manual = true` ngay từ đầu) -> mạng yếu không tự hạ được.
   Đổi thành: mức chọn chỉ là ĐIỂM KHỞI ĐẦU, chỉ khoá khi khách BẤM NÚT.

#### BÀI HỌC
- **Hỏi–đáp từng khung là thứ giết độ trễ qua đường xa.** Cùng một dữ liệu, đổi từ
  "trình duyệt hỏi" sang "server đẩy" giảm độ trễ 15 lần mà không tốn thêm gì.
- Ngưỡng điều tiết phải đặt theo CỠ DỮ LIỆU THẬT. Đặt 64KB cho tấm ảnh 60KB nghĩa là
  phanh gần như thường trực — mà nhìn mã thì không thấy gì sai.

### 47. Ba mức nét về đúng bản cũ + nút chuyển trang cho link khách

**Yêu cầu:** "các chế độ Mượt, CB, Nét vẫn chưa chuẩn như trước, tối ưu lại phần này" ·
"Thêm nút qua phải + qua trái gần nút home, có chức năng lướt chuyển tab trên phone"

#### LỖI: mức khách chọn bị hệ thống đè lên (do tôi)
Hai nguyên nhân cộng lại:
1. **Giá trị lệch bản cũ.** Bản cũ: Mượt 0.32/0.50 · CB 0.50/0.70 · Nét 0.80/1.00.
   Thang tôi làm: Mượt 0.38/0.52 · CB 0.48/0.65 · Nét 0.80/1.00 -> nhìn khác đi.
2. **Quy tắc băng thông đè lên lựa chọn.** Tôi đặt "ngốn quá 700 KB/s thì hạ bậc",
   nên khách bấm **Nét** xong bị tụt thẳng về mức 1 (đo được) — bấm Nét mà không ra Nét.

#### Sửa
- Thang 6 bậc, trong đó **ba bậc khách bấm ĐÚNG BẰNG bản cũ**, xen giữa là bậc lùi:
  `0.25/0.38 · [0.32/0.50 = MƯỢT] · 0.40/0.60 · [0.50/0.70 = CÂN BẰNG] · 0.64/0.85 · [0.80/1.00 = NÉT]`
- **Mức khách chọn là TRẦN, không phải gợi ý.** Chỉ hạ khi THẬT SỰ GIẬT (nhịp hình thấp),
  hạ tối đa 2 bậc, và tự trả về mức đã chọn ngay khi mạng khá lên.
  Bỏ hẳn quy tắc hạ-theo-băng-thông.

Kiểm chứng — cỡ ảnh nhận được so với tham chiếu lấy thẳng từ phone:
| Mức | Tham chiếu | Nhận được | Lệch |
|---|---|---|---|
| Mượt | 28 KB | 28 KB | **0%** |
| Cân bằng | 69 KB | 69 KB | **0%** |
| Nét | 189 KB | 189 KB | **0%** |

#### Nút chuyển trang (‹ ›) cạnh nút Home
Vuốt ngang giữa màn hình theo 10 chặng nhỏ — nhảy thẳng thì iOS coi là chạm-rồi-nhấc
chứ không phải vuốt, nên không đổi trang. Dùng ngón số 27 để không đụng ngón 1..26
mà tay khách đang chạm. Phím mũi tên trái/phải cũng đổi trang (tiện khi xem trên máy tính).
Chỉ hiện khi link CHO ĐIỀU KHIỂN.

Kiểm chứng: bấm qua phải -> màn đổi · bấm qua trái -> màn đổi.
Bố cục 8 nút vừa hết ở 375/390/430px, không tràn ngang.

#### BÀI HỌC
- **Đừng để cơ chế tự động ghi đè lựa chọn tường minh của người dùng.** Tự chỉnh chỉ nên
  can thiệp khi có SỰ CỐ THẬT (giật), không phải khi thấy "tốn nhiều quá".
  Người dùng bấm Nét là họ chấp nhận tốn — quyết định đó là của họ.
- Khi thay một thang giá trị người dùng đã quen mắt, phải giữ ĐÚNG các mốc cũ.
  Lệch 20% là đủ để họ nhận ra "không còn như trước".

### 48. Lag nặng qua link: bufferedAmount là tín hiệu nghẽn SAI qua đường hầm

**Báo lỗi:** "Tôi vừa test, điều khiển lag vcl luôn"

#### Lỗi gốc — tôi đọc nhầm tín hiệu nghẽn
Đường đẩy ảnh dùng `ws.bufferedAmount` để biết khi nào nên ngừng. Nhưng đó là hàng đợi
**PHÍA SERVER**: nó rót vào Cloudflare rất nhanh rồi báo "rỗng", trong khi máy khách phía sau
vẫn đang ngộp. **Qua đường hầm thì tín hiệu đó vô nghĩa.**
Hậu quả: server cứ đẩy hết tốc lực — đo được **2533 KB/giây xuống điện thoại 5G** —
khung dồn lại giữa đường, khách xem toàn hình cũ. Chính là cảm giác lag.

Lỗi này nặng thêm vì ở mục 47 tôi vừa bỏ quy tắc hạ-theo-băng-thông (để tôn trọng lựa chọn
của khách), tức bỏ luôn cái phanh cuối cùng.

#### Sửa: PHẢN HỒI THẬT TỪ MÁY KHÁCH
Gói ảnh nay là `[1B loại][2B số thứ tự][JPEG]`. Khách **vẽ xong** tấm nào thì báo lại số đó.
Server chỉ cho tối đa `win` tấm "đang bay" (2–8, tự nới/co theo độ trễ phản hồi).
Khách chậm -> tự động gửi thưa ra, không bao giờ dồn. Đây là cách đường admin đã dùng từ mục 37.

#### Sửa tiếp: căn cứ hạ mức phải là ĐỘ TRỄ, không phải nhịp hình
Lần đầu tôi lấy nhịp hình làm căn cứ (dưới 12 hình/giây thì hạ). Sai, vì **chính PHONE
giới hạn nhịp**: ở mức Nét nó chỉ đẻ được **7,1 hình/giây** (đo thật) — nên mức Nét
LÚC NÀO CŨNG bị coi là "giật" rồi bị hạ oan, đúng chuyện người dùng phàn nàn ở mục 47.
Đổi sang: hạ khi độ trễ gửi->báo-vẽ-xong > 900ms, trả về mức đã chọn khi < 350ms.

#### Kết quả (qua tên miền)
| Mức | Trước (không phanh) | Sau (có phản hồi thật) |
|---|---|---|
| Mượt | 560 KB/s | 402 KB/s |
| Cân bằng | 1169 KB/s | 993 KB/s |
| **Nét** | **2533 KB/s** | **1807 KB/s** |

Máy khách chậm (giả lập vẽ 120ms/tấm): hệ thống gửi thưa ra, **giữ nguyên mức nét khách chọn**
(chỉ số tự-chỉnh = "giữ nguyên" ở mọi phép đo).

#### BÀI HỌC
- **`bufferedAmount` chỉ đúng khi nối THẲNG.** Có proxy/đường hầm ở giữa thì nó đo hàng đợi
  của chặng đầu, không phải của người nhận. Muốn biết người nhận có theo kịp thì
  PHẢI HỎI HỌ — không có cách nào khác.
- **Giới hạn của nguồn không phải là dấu hiệu nghẽn.** Phone chỉ đẻ 7 hình/giây ở mức nét cao;
  lấy nhịp hình làm căn cứ nghẽn thì hạ nhầm mãi. Phải đo đúng thứ mình muốn biết.
- Gỡ một cơ chế bảo vệ vì nó gây tác dụng phụ thì **phải thay bằng cơ chế khác ngay**,
  đừng để trống — mục 47 gỡ phanh băng thông mà không thay gì, mục này trả giá.

### 49. Bỏ nút toàn màn hình trên iPhone (bấm không có tác dụng)

**Báo lỗi:** "Bỏ luôn nút khi điều khiển qua link đi không tác dụng" (ảnh nút ⛶).

iOS Safari KHÔNG cho phần tử thường vào toàn màn hình — chỉ video mới được.
`document.documentElement.requestFullscreen` không tồn tại trên iPhone, nên bấm nút
không có gì xảy ra, người dùng tưởng hỏng.

**Sửa:** kiểm tra trình duyệt có hỗ trợ thật không; không hỗ trợ thì `remove()` luôn nút.
Máy tính và Android vẫn giữ nút vì ở đó nó chạy được. Ẩn đi cũng rộng thêm chỗ trên thanh nút.

**BÀI HỌC:** thà bỏ hẳn một nút còn hơn để nó nằm đó mà bấm không ăn — người dùng sẽ
nghĩ cả hệ thống hỏng. Tính năng phụ thuộc API trình duyệt thì phải KIỂM TRA trước khi hiện.

### 50. Tối ưu mức Nét: nhẹ khi đang động, nét đầy đủ khi màn dừng

**Yêu cầu:** "Tối ưu Nét lại" — mức Nét ngốn 3012 KB/giây, tức 72% toàn bộ đường lên.

#### Đo trước: giảm cái gì thì đỡ mất chất lượng nhất?
Trên ảnh gốc 750x1334 của phone thật, so với chuẩn 0.9/1.0:
| Tổ hợp | KB | PSNR |
|---|---|---|
| 0.65 / **1.00** | 150 | **43,3** (rất nét) |
| 0.80 / **0.85** | 151 | **33,4** (mờ) |

**Cùng ~150 KB mà chênh 10 dB.** Kết luận đi ngược trực giác ban đầu của tôi:
**GIẢM ĐỘ PHÂN GIẢI phá chất lượng nhanh hơn GIẢM MỨC NÉN rất nhiều.**
Nên khi cần tiết kiệm thì hạ MỨC NÉN, GIỮ NGUYÊN độ phân giải.

#### Cách tối ưu: nhẹ khi động, nét khi dừng
Lúc màn hình chuyển động mắt không phân biệt được chi tiết — mà đó lại đúng lúc băng thông
vọt lên. Đổi 3 tấm liên tiếp trở lên -> coi là đang động -> hạ mức nén còn 42% (sàn 0.30);
vừa có một tấm KHÔNG ĐỔI -> trả lại độ nét đầy đủ ngay tấm kế tiếp.
Người dùng nhìn vào ảnh TĨNH là chính nên không thấy mất mát.

Đo được: lúc động tấm ảnh còn 76 KB, lúc dừng trở lại 191–192 KB.

#### Cửa sổ gửi đếm theo BYTE thay vì số tấm
Tấm chênh nhau rất xa (191 KB khi tĩnh, 76 KB khi động). Đếm theo số tấm thì 8 tấm nét
= 1,5 MB đang bay -> độ trễ vọt, cửa sổ tự co, kẹt ở 8,4 hình/giây dù phone thừa sức
đẻ 28–40 hình/giây (đo thật). Đếm theo byte thì tự hợp cho mọi cỡ tấm.

#### BA LỖI TÔI TỰ GÂY TRONG CHÍNH LẦN TỐI ƯU NÀY
1. **Lặp lại lỗi tự quy chiếu đã ghi ở mục 37.** Tôi tính `cửa sổ = tốc-độ-đo-được × thời-gian`,
   mà tốc độ lại đo từ lượng đã gửi — vốn bị cửa sổ giới hạn. Càng nhỏ càng nhỏ,
   tụt xuống **1,7 hình/giây**. Đã đổi sang thăm dò tăng dần (nới 25% khi độ trễ < 350ms,
   thu 30% khi > 700ms).
2. **`Date.now() - t` với `t` là ĐỐI TƯỢNG** -> ra NaN, mọi so sánh độ trễ sai hết,
   cửa sổ không bao giờ nới -> Nét kẹt ở 4 hình/giây. Phải là `t.at`.
3. **Dọn sổ cũ mà không trả lại byte** -> `inBytes` chỉ tăng không giảm, cửa sổ đầy
   vĩnh viễn, luồng đứng hẳn (**0,1 hình/giây**).

#### Kết quả (qua tên miền, đang vuốt liên tục)
| Mức | Trước | Sau |
|---|---|---|
| Mượt | 518 KB/s | 327–500 KB/s |
| Cân bằng | 975 KB/s | 790–1036 KB/s |
| **Nét** | **3012 KB/s** | **1516–2298 KB/s** |

Nét giảm 24–50% mà vẫn nét đầy đủ mỗi khi màn hình dừng.

#### BÀI HỌC
- **Đo trước khi đoán.** Tôi định giảm độ phân giải cho nhẹ; số liệu cho thấy làm vậy
  mất chất lượng gấp nhiều lần so với giảm mức nén ở cùng lượng byte.
- **Đọc lại nhật ký của chính mình.** Lỗi tự-quy-chiếu tôi đã ghi rõ ở mục 37 cho đường admin,
  vậy mà vẫn lặp lại y hệt ở đường khách. Nhật ký chỉ có giá trị nếu được đọc trước khi làm.
- Khi đổi kiểu dữ liệu của một biến (số -> đối tượng), phải rà MỌI chỗ dùng nó.

### 51. Làm mượt thêm: 6 làn lấy ảnh + bỏ tấm đến muộn

**Yêu cầu:** "có cách nào tối ưu điều khiển mượt hơn nữa không"

#### Đã loại trừ: phone KHÔNG tự đẩy hình được
Đọc lại `bin/web-screen.lua` (18.746 byte): toàn bộ mã chỉ xử lý `mode = 'heart'` —
không có một dòng nào chụp hay gửi màn hình. Endpoint thay thế `/api/screen/snapshot`
còn CHẬM HƠN (412ms so với 177ms). Nên phải tối ưu trong khuôn khổ `/snapshot`.

#### Tối ưu 1: sáu làn thay vì bốn
| Số làn | Hình/giây | Độ trễ 90% |
|---|---|---|
| 4 | 24,7 | 475ms |
| **6** | **51,0** | **240ms** |
| 8 | 59,1 | 236ms |

Nhiều làn thì một tấm chậm KHÔNG còn chặn các tấm khác — vừa nhanh gấp đôi vừa giảm
NỬA độ trễ đuôi, tức bớt hẳn những cú khựng thấy được. Chọn 6 (bậc 8 gần như không hơn).

#### Tối ưu 2: bỏ tấm đến muộn hơn tấm đã gửi
Lấy song song thì tấm có thể về không theo thứ tự: một tấm chụp SỚM hơn lại về SAU tấm
đã gửi. Trước đây vẫn gửi nó đi -> màn hình **giật lùi về quá khứ rồi nhảy tới**,
nhìn khó chịu mà lại tốn băng thông vô ích. Nay ghi nhớ thời điểm chụp của tấm mới nhất
đã gửi và bỏ mọi tấm cũ hơn.

#### Kết quả (qua tên miền, đang vuốt)
| Mức | Trước | Sau |
|---|---|---|
| Mượt | 11,9–18,1 h/giây · 90% 132–226ms | **18,0–30,3 · 90% 95–131ms** |
| Cân bằng | 13,8–17,9 · 90% 107–163ms | **16,9–31,2 · 90% 92–131ms** |
| Nét | 10,1–16,4 · 90% 131–216ms | **8,2–33,2 · 90% 42–249ms** |

Nhịp hình gần gấp đôi, độ trễ đuôi giảm khoảng một nửa. Biên độ dao động rộng là do
chính đường hầm — cùng một bản mã, hai lần đo cách nhau vài phút chênh nhau 4 lần.

#### THỬ NGHIỆM THẤT BẠI: trần nhịp hình
Thấy mức Nét chạy tự do lên 33 hình/giây và ngốn 2600 KB/giây (62% đường lên cho một người),
tôi chặn ở 30 hình/giây bằng cách BỎ tấm nào gửi quá dày. Kết quả ngược lại:
**tụt xuống 9–11 hình/giây.** Vì vứt một tấm là phí công lấy nó, mà tấm kế tiếp phải đợi
thêm ~80ms nữa mới có — nhịp thật rơi xuống DƯỚI cả mức trần. Đã gỡ bỏ.
Băng thông cứ để cửa sổ-theo-byte lo: mạng đông thì độ trễ tăng, cửa sổ tự thu, nhịp tự giảm.

#### BÀI HỌC
- **Thêm làn song song vừa tăng thông lượng vừa GIẢM độ trễ đuôi**, vì tấm chậm không
  còn chặn hàng. Đây là thứ hiếm khi đánh đổi.
- **Đừng chặn cứng bằng cách vứt việc đã làm xong.** Muốn giới hạn nhịp thì phải giảm
  ở khâu PHÁT LỆNH, không phải khâu gửi kết quả — vứt kết quả là phí hai lần.

### 52. TÔI ĐÃ KẾT LUẬN SAI Ở MỤC 45 — đường khách quay lại H.264

**Câu hỏi của người dùng:** "So sánh thử tại sao điều khiển 1 devices ở Control All
và 1 devices ở link khác, cái ở Control All mượt hơn là sao"

Câu hỏi này mâu thuẫn trực tiếp với kết luận của tôi ở mục 45 (H.264 kém hơn cho điều khiển).
Người dùng đúng, tôi sai.

#### Đo xen kẽ, CÙNG máy, cùng lúc, qua tên miền
| | Control All (H.264) | Link khách (ảnh rời) |
|---|---|---|
| Nhịp hình | **20,3** | 8,9 |
| Băng thông | **55 KB/s** | 576 KB/s |
| Độ trễ 90% | **127ms** | 301ms |
| Tệ nhất | **381ms** | 897–2209ms |
| Khung cách >100ms (giật thấy được) | **14–19%** | **36–39%** |

H.264 thắng ở MỌI chỉ số: gấp đôi nhịp hình, rẻ hơn 10 lần, ít giật bằng nửa.

#### Vì sao tôi kết luận sai ở mục 45
Lúc so sánh, đường H.264 CỦA KHÁCH còn ba lỗi mà chính tôi sửa SAU đó:
1. Thiếu `requestKey()` -> nghẽn là treo tới 5 giây (sửa ở mục 45, phần sau)
2. Bộ đệm sắp thứ tự chờ vô hạn, cộng tới 535ms (sửa ở mục 45)
3. Khung mốc quá thưa cho phiên điều khiển (thêm hồ sơ c-* ở mục 45)

**Tôi đã so bản HỎNG với bản LÀNH rồi kết luận về công nghệ.**
Đường admin lúc đó đã được sửa từ mục 39 nên chạy tốt — chính là thứ người dùng so sánh ra.

#### Đã sửa
Phiên khách CÓ ĐIỀU KHIỂN quay lại H.264 (hồ sơ `c-*`, khung mốc mỗi 1 giây).
Giữ `attachJpeg` trong mã làm đường lui phòng khi bộ mã hoá không chạy được.

Kết quả sau khi chuyển — hai đường ngang nhau:
| | Control All | Link khách (mới) |
|---|---|---|
| Nhịp hình | 19,0–19,3 | 19,1–19,7 |
| Băng thông | 52–53 KB/s | **60–62 KB/s** (trước 390–576) |
| Khung giật >100ms | 14–15% | **14–18%** (trước 36–39%) |

Băng thông đường khách giảm **6–9 lần**.

#### BÀI HỌC LỚN NHẤT CỦA CẢ PHIÊN
**Đừng so sánh hai công nghệ khi một bên còn lỗi chưa sửa.** Tôi đo H.264 lúc nó còn ba lỗi,
kết luận "H.264 không hợp với điều khiển", rồi xây cả một đường ảnh-rời-đẩy thay thế —
tốn nhiều công và làm băng thông xấu đi 10 lần.
Đáng lẽ phải hỏi: "bản này đã đúng chưa?" TRƯỚC khi hỏi "bản nào tốt hơn?".

**Người dùng nhìn thấy thứ mình bỏ sót.** Họ dùng cả hai đường mỗi ngày nên cảm nhận được
điều mà phép đo lệch của tôi che mất. Khi người dùng nói ngược với số liệu của mình,
phải nghi số liệu trước.

### 53. Vì sao link khách xem kém mượt hơn Control All — và một lỗi che mắt suốt nhiều mục

**Câu hỏi:** "điều khiển 1 thiết bị qua link lại không xem mượt được như ở Control All, lỗi do đâu"

Server gửi y hệt nhau (đo ở mục 52: 19,1 so với 19,3 hình/giây). Khác biệt nằm ở TRÌNH DUYỆT.

#### Nguyên nhân 1: hàm vẽ của link khách nặng hơn nhiều
| Mỗi khung hình | Control All | Link khách (cũ) |
|---|---|---|
| Đo lại bố cục (`getBoundingClientRect`) | không | **có** — ép trình duyệt tính lại layout |
| Xoá sạch canvas | không | **có** |
| Co giãn ảnh bằng CPU | không — vẽ 1:1, CSS lo | **có** — resample 750x1334 |

Ba việc đó lặp 20 lần mỗi giây trên điện thoại là đủ rớt khung.
Sửa: canvas mang ĐÚNG cỡ khung hình, vẽ 1:1 vào góc, phần phóng to cho vừa màn để CSS/GPU làm.
Chỉ tính lại KHI cỡ khung đổi. Toạ độ chạm ánh xạ thẳng theo khung canvas (bỏ biến `box`).
Gỡ luôn `fitCanvas()` cũ vì nó ghi đè kích thước mỗi lần xoay máy.

Kiểm chứng: canvas 413x734 (đúng cỡ khung) hiển thị 390x693 — tỷ lệ đúng, không méo, ảnh 97%.
Toạ độ chạm gửi đi: `x: 0.8 -> 0.2` tại `y: 0.5` — chính xác.

#### Nguyên nhân 2 (NGHIÊM TRỌNG): server phục vụ BẢN CŨ của trang khách
`viewerTemplate()` đọc `xvc.html` **MỘT LẦN rồi nhớ mãi** trong biến `_tpl`.
Phát hiện lúc kiểm tra: file nguồn có mã mới (`dimKey` xuất hiện 3 lần) nhưng nội dung
server gửi ra vẫn là mã cũ (`fitCanvas` 3 lần, `dimKey` 0 lần) — tiến trình đã chạy 33 phút
không khởi động lại.

**Nghĩa là nhiều sửa đổi của tôi vào `xvc.html` có thể CHƯA TỪNG tới tay người dùng.**
Điều này giải thích vì sao có những lần sửa xong mà họ vẫn báo lỗi y nguyên.

Sửa: kiểm tra `mtime` của file trước khi dùng bản nhớ; file đổi thì đọc lại.
`statSync` tốn vài microgiây, rẻ hơn nhiều so với việc gửi nhầm bản cũ.
Kiểm chứng: `touch xvc.html` -> server nạp lại ngay, không cần khởi động lại tiến trình.

#### BÀI HỌC
- **Nhớ nội dung file thì PHẢI kiểm tra file có đổi không.** Nhớ vĩnh viễn là cái bẫy im lặng:
  mã đúng, test đúng, mà người dùng vẫn nhận bản cũ — và mình đi tìm lỗi ở chỗ không có lỗi.
- **Cùng một luồng dữ liệu, hai cách vẽ cho trải nghiệm rất khác.** Khi người dùng nói
  "cái này mượt hơn cái kia" mà server gửi y hệt, phải soi phía trình duyệt.
- Trước khi kết luận "đã sửa xong", hãy kiểm tra thứ SERVER ĐANG PHỤC VỤ, không phải
  thứ trong file nguồn.

### 54. Link khách lag: trình duyệt không có WebCodecs bị rơi vào đường chậm

**Báo lỗi:** "điều khiển qua LINK khách đang lỗi quá rồi" — trong khi mọi phép đo của tôi đều tốt.

#### Vì sao đo thì tốt mà dùng thì lag
Tôi đo bằng Chrome ngầm — **luôn có WebCodecs** nên luôn chạy đường H.264 nhanh.
Người dùng dùng iPhone; **iOS Safari chỉ có WebCodecs từ iOS 17**. Máy cũ hơn thì
`h264Start()` thoát ngay ở dòng đầu, KHÔNG mở kênh đẩy, rơi về cách TỰ HỎI TỪNG ẢNH
(546–632ms mỗi tấm). Suốt nhiều mục tôi đo một đường còn họ dùng một đường khác.

#### Đã sửa
1. **Trang khách LUÔN mở kênh đẩy**, kèm báo khả năng: `?h264=1` hoặc `?h264=0`.
2. **Server chọn theo khả năng**: giải mã được -> gửi H.264; không -> gửi ảnh rời ĐẨY XUỐNG
   (vẫn nhanh hơn hẳn so với để trình duyệt tự hỏi).
3. **Cải thiện đường ảnh rời**: 6 làn -> 3 làn (ảnh rời nặng gấp 20 lần khung H.264, mở nhiều
   làn chỉ làm ảnh về lộn xộn rồi bị vứt); chỉ bỏ tấm cũ hơn 120ms thay vì bỏ mọi tấm đến sau.
4. **Chỉ báo trên giao diện**: chấm trạng thái có chú thích cho biết đang chạy đường nào.

| Đường | Trước | Sau |
|---|---|---|
| Có WebCodecs (H.264) | 19,5 h/giây · 61 KB/s · giật 14% | giữ nguyên (19,4–20,9 · giật 17–18%) |
| Không có (ảnh rời) | **5,9 h/giây · giật 59%** | **8,8–9,1 h/giây · giật 32–41%** |

Đường dự phòng vẫn kém hơn nhiều — ảnh rời nặng gấp 20 lần, không thể bằng được.

#### BÀI HỌC LỚN
**Đo trên môi trường của mình không thay cho môi trường người dùng.** Tôi dùng Chrome ngầm
suốt cả phiên; nó có WebCodecs nên mọi phép đo đều đẹp, trong khi người dùng có thể đang
ở nhánh mã hoàn toàn khác. Khi người dùng liên tục báo lỗi mà số liệu vẫn tốt,
phải hỏi: **họ có đang chạy CÙNG một nhánh mã với mình không?**

Cũng vì vậy mà thêm chỉ báo trên giao diện: để lần sau người dùng nói được ngay
"máy tôi đang chạy đường nào", thay vì hai bên đoán nhau.

### 55. Lua Files: tìm kiếm, sắp xếp, tên đầy đủ, gom nút

**Yêu cầu:** "Thêm lọc theo thời gian or theo name đầu để dễ tìm kiếm" · "show full name" ·
"tối ưu các nút làm 1 NÚT gọn, click vào mới xem được các nút hiện tại"

#### Vì sao tên bị cắt
Mỗi dòng thư mục có BỐN nút thao tác luôn nằm đó (file mới, tải lên, đổi tên, xoá),
chiếm hết chỗ nên tên phải cắt cụt: `FB_CO…`, `FILE_H…`.

#### Đã làm
- **Gom 4 nút vào MỘT nút ba chấm** — bấm mới hiện. Tên thư mục được trả lại chỗ,
  hiện đầy đủ và xuống dòng nếu quá dài thay vì cắt cụt.
- **Ô tìm kiếm**: gõ tới đâu lọc tới đó (chờ 120ms cho khỏi vẽ lại liên tục), lọc cả tên
  thư mục lẫn tên tệp bên trong, tự mở nhánh có kết quả. Esc để xoá nhanh.
- **Sắp xếp 4 kiểu**: A→Z, Z→A, Mới nhất, Cũ nhất. Lựa chọn được nhớ cho lần sau.
  Thư mục không có mốc thời gian riêng nên lấy theo **tệp mới nhất bên trong** (kể cả thư mục con).

#### Kiểm chứng
| Màn | Ô tìm | Tên bị cắt | Tràn ngang | Nút ba chấm |
|---|---|---|---|---|
| PC 1440 | ok | KHÔNG | không | 26px |
| Laptop 1024 | 224px | KHÔNG | không | 26px |
| iPhone 390 | 342px (xuống dòng) | KHÔNG | không | 30px |
| Phone 360 | 312px | KHÔNG | không | 30px |

Tên hiện đủ: `FB_COOKIE_XT`, `FILE_HE_THONG` (trước là `FB_CO…`, `FILE_H…`).
Tìm "AEO": 5 → 2 thư mục. Đổi Z→A và Mới nhất đều đảo đúng thứ tự. Không lỗi JS.

### 56. Lua Files: làm lại giao diện cây thư mục + đồng bộ sáng/tối

**Báo lỗi:** "Nhìn cái UI gì nản vậy, làm đẹp gọn chuyên nghiệp hơn được không" ·
"đồng bộ UI cho 2 chế độ sáng tối luôn"

#### LỖI TÔI GÂY RA Ở MỤC 55
Ảnh người dùng gửi cho thấy **tên "AEON" biến mất** khi mở nút thao tác.
Nguyên nhân: tôi cho nhóm nút `flex-basis:100%` để nó xuống hàng riêng, nhưng
`.lua-folder` KHÔNG có `flex-wrap:wrap` — nên nút không xuống hàng mà bóp tên về 0.

#### Làm lại
- Nút ⋯ nay mở **MENU THẢ XUỐNG nổi lên trên** (`position:absolute`), không chen vào hàng.
  Dòng thư mục giữ nguyên chiều cao và tên không bao giờ bị bóp.
- Menu có **chữ kèm biểu tượng** (File mới · Tải file lên · Đổi tên · Xoá thư mục)
  thay vì 4 biểu tượng trần — nhìn là hiểu, không phải rê chuột đoán.
- Mục "Xoá thư mục" tô đỏ riêng.
- Bấm ra ngoài là menu tự đóng.
- Dòng thư mục cao đều 38px (máy tính) / 44px (điện thoại), khoảng cách và cỡ chữ đồng nhất.

#### Đồng bộ sáng/tối
Điểm dễ sót: `<select>` mà không đặt `color-scheme` thì **danh sách xổ ra của trình duyệt
vẫn giữ màu hệ điều hành** — nền tối mà danh sách trắng toát, rất chỏi.
Đã đặt `color-scheme` theo từng chế độ, kèm màu mũi tên, màu `<option>`, viền khi chọn,
màu số đếm file và màu nút ⋯ cho cả hai chế độ.

#### Kiểm chứng
| | Máy tính 1440 | iPhone 390 |
|---|---|---|
| Chiều cao các dòng | 43px, đều nhau | 48px, đều nhau |
| Mở menu: tên có bị bóp | KHÔNG (159px → 159px) | KHÔNG (175px → 175px) |
| Mở menu: dòng có xô đẩy | không (43 → 43) | không (48 → 48) |
| Kích thước menu | 168×169 | 180×185 |
| Menu tràn ra ngoài | không | không |
| Lỗi JS | không | không |

Chế độ tối: chữ `rgb(226,232,240)`, `color-scheme: dark`.
Chế độ sáng: chữ `rgb(17,24,39)`, `color-scheme: light`. Số đếm và nút ⋯ đổi màu theo.

#### LỖI PHỤ: `$` thành `$$`
Khi chèn mã bằng script qua shell, `$$` bị nuốt thành `$` — thành ra gọi `querySelector`
rồi `.forEach` trên một phần tử, ném `TypeError`, menu không mở được.
**Bài học lặp lại lần thứ ba trong phiên: viết mã có `$`, backtick hay ký tự đặc biệt thì
PHẢI ghi ra tệp script rồi cho node chạy, đừng truyền chuỗi qua heredoc của shell.**

#### Ghi chú về phép đo
Phép kiểm tương phản của tôi báo "khó đọc" ở cả hai chế độ — nhưng đó là do TEST SAI:
nền dùng màu trong suốt 3–4%, nên nó so chữ với lớp trong suốt thay vì nền thật bên dưới.
Thực tế chữ sáng trên nền tối và ngược lại, tương phản bình thường.

### 57. Dòng TỆP dùng chung kiểu với dòng thư mục

**Báo lỗi:** "Rồi NÚT 3 chấm ở các file lua đâu.. làm gọn chuyên nghiệp luôn"

Mục 56 mới làm cho thư mục, còn dòng tệp vẫn bày 4 nút — trông chắp vá.
Nay tệp dùng đúng kiểu đó: một nút ⋯ mở menu thả xuống có chữ
(Sửa nội dung · Đổi tên / di chuyển · Tải xuống · Xoá tệp), mục Xoá tô đỏ.

Menu thư mục và menu tệp loại trừ lẫn nhau: mở cái này thì cái kia đóng;
bấm ra ngoài thì đóng hết.

#### Kiểm chứng
| | Máy tính 1440 | iPhone 390 |
|---|---|---|
| Nút cũ còn bày ra | 0 | 0 |
| Chiều cao dòng | 55px, đều | 55px, đều |
| Mở menu: tên bị bóp | KHÔNG (163→163px) | KHÔNG (189→189px) |
| Kích thước menu | 170×169 | 180×185 |
| Menu tràn ngang | không | không |
| Mở menu thư mục thì menu tệp đóng | CÓ | CÓ |
| Bấm ra ngoài đóng hết | CÓ | CÓ |
| Lỗi JS | không | không |

#### LỖI LẶP LẠI LẦN THỨ TƯ: `$$` bị shell nuốt thành `$`
Chèn mã bằng `node -e` trong shell làm `$$` thành `$` -> gọi `querySelector` rồi
`.forEach` -> `TypeError`, menu không đóng được.
Đã dính ở mục 49 (backtick), 55 (backtick), 56 (`$$`), và lại ở đây.

**QUY TẮC TỪ NAY — đã ghi vào docs/KIEM-THU.md:**
Mọi sửa mã có `$`, backtick, hay ký tự đặc biệt thì PHẢI ghi ra tệp `.js` rồi cho node chạy.
TUYỆT ĐỐI không truyền chuỗi mã qua `node -e` trong heredoc của shell.
Và sau mỗi lần vá: `grep` lại đúng dòng vừa sửa để xác nhận nội dung ĐÚNG NHƯ Ý,
không chỉ xem script báo "ok".

### 58. Thêm công tắc "Restore Account" ở trang Setting REG

**Yêu cầu:** "ở mục này thêm bên dưới 1 Nút bật tắt tương tự, và có api để rq là Restore Account"

Trang Setting REG trước chỉ có một công tắc lớn **Reg Account**. Nay thêm công tắc thứ hai
**Restore Account** ngay bên dưới, cùng kiểu dáng, hoạt động ĐỘC LẬP — bật/tắt cái này
không ảnh hưởng cái kia.

**Đường đi của trạng thái**

| Lớp | Tệp | Nội dung |
|---|---|---|
| Lưu | `services/reg-settings.js` | thêm khoá `restoreAccount` (mặc định `true`), `getRestore()`, `saveAll()` nhận thêm tham số |
| Xử lý | `controllers/regController.js` | `get`/`save` mang thêm trường; thêm `publicRestore` |
| Đường dẫn | `routes/api.js` | `GET /api/reg/restore` đặt ở khối **công khai** (trên `requireAdmin`), cạnh `/api/reg/methods` |
| Giao diện | `public/static/js/admin.js` | thẻ `.reg-master` thứ hai, `paintRestore()`, đổi ngay khi bấm rồi hoàn lại nếu lưu hỏng |
| Kiểu | `public/static/css/admin.css` | `.reg-master + .reg-master{margin-top:10px}` |
| Tài liệu | `docs/api-registry.js` | mục `reg_restore` (trang API Documentation tự sinh ra từ đây) |

Phone hỏi `GET /api/reg/restore` -> `{"ok":true,"enabled":true}` — không cần khoá API,
giống hệt `/api/reg/methods` và `/api/reg/account` đã có.

#### Kiểm chứng (trình duyệt thật, đo trên trang đang chạy)
| | Máy tính 1440 | iPhone 390 |
|---|---|---|
| Số thẻ công tắc | 2 | 2 |
| Nhãn thẻ 2 | "Restore Account" · ĐANG BẬT | "Restore Account" · ĐANG BẬT |
| Kích thước thẻ | 760×88 | 342×98 |
| Bấm: đổi trạng thái | BẬT -> TẮT | BẬT -> TẮT |
| Reg Account có bị đổi lây | KHÔNG | KHÔNG |
| API đọc lại có khớp | CÓ (`enabled=false`) | CÓ |
| Bấm lại: về như cũ | CÓ (`enabled=true`) | CÓ |
| Lỗi JS | không | không |

Đã tăng `admin.css?v=182 · admin.js?v=195`.

#### Một lỗi tự gây khi sửa
Bộ chọn thẻ công tắc cũ dựa vào **thứ tự phần tử**, thêm thẻ thứ hai là chọn nhầm.
Đã đổi sang chọn theo dấu riêng: `[data-master]` và `[data-restore]`, rồi lấy thẻ cha
bằng `closest('.reg-master')`.

### 59. Thêm phương thức verify **iCloud** ở Server Mail

**Yêu cầu:** "ở đoạn image này, thêm mục chọn icloud"

Khối "Server Mail — chọn phương thức verify" trước có 3 thẻ (Gmail · Hotmail · Phone).
Nay thêm thẻ thứ tư **iCloud**, key trả cho phone là `icloud`.

Giao diện đã tự sinh thẻ từ danh sách `methods` của API nên **không phải sửa `admin.js`**
— chỉ thêm vào mẫu mặc định ở `services/reg-settings.js`. Do đó cũng **không cần tăng `?v=`**.

| Tệp | Sửa gì |
|---|---|
| `services/reg-settings.js` | thêm `{ key: 'icloud', label: 'iCloud', enabled: false }` vào `DEFAULTS` |
| `docs/api-registry.js` | mô tả `reg_methods` ghi thêm `icloud` |

**Vì sao mặc định TẮT.** `normalize()` tự chèn mục nào còn thiếu vào file cài đặt đang có.
Nếu để `enabled: true` thì ngay lần đọc kế tiếp, `GET /api/reg/methods` sẽ trả thêm `icloud`
cho toàn bộ phone dù chưa ai bật — phone có thể nhảy sang luồng verify chưa sẵn sàng.
Để TẮT thì phải bấm một cái mới bật, an toàn hơn. Đã ghi chú ngay trên `DEFAULTS`
để lần sau thêm phương thức mới cũng làm vậy.

#### Kiểm chứng (trình duyệt thật)
| | Máy tính 1440 | iPhone 390 |
|---|---|---|
| Số thẻ phương thức | 4 | 4 |
| Thẻ mới | "iCloud · TẮT" | "iCloud · TẮT" |
| Kích thước thẻ | 144×86 (1 hàng) | 167×79 (2 hàng × 2) |
| Bấm → API trả về | `["mail","icloud"]` | `["mail","icloud"]` |
| Bấm lại → API trả về | `["mail"]` | `["mail"]` |
| Gmail/Hotmail/Phone bị đổi lây | KHÔNG | KHÔNG |
| Tràn ngang | không | không |

## 2026-09-06

### 60. Rà soát server: 7 chỗ sửa (bug thật + chặn event loop + tối ưu DB/streaming)

**Yêu cầu:** "Rà soát lại server, kiểm tra còn lỗi bug, ngốn RAM, tốc độ mạng… Fix 1–7, tối ưu chuẩn nhất."

Tình trạng lúc rà: 55 MB RAM, log lỗi trống, không crash. Phần streaming/proxy/session dọn tài nguyên tốt,
**không có rò rỉ RAM tích lũy**. Các chỗ sửa:

| # | Tệp | Vấn đề thật | Sửa |
|---|---|---|---|
| 1 | `services/monitor.js` | `revive(dev.id)` — biến `dev` không tồn tại (đúng là `d`), ném ReferenceError bị `try/catch` nuốt → máy online lại vẫn chờ hết 5s "phạt" của shot-cache mới có ảnh | `d.id`, và chỉ gọi khi **chuyển** offline→online |
| 2 | `services/h264.js` | `addClient` giết ffmpeg **dùng chung** mỗi khi có khách mới → mọi khách đang xem cùng nhận lại khung mốc ~119 KB; vào/ra hoặc đổi mức nét liên tục = bão khởi động lại | chỉ ép khung mốc khi **không ai khác xem** hoặc mốc tự nhiên còn xa >1,5s (`KEY_WAIT_MAX`); gần thì đợi, khách thấy poster. `requestKey()` trả boolean để hai stream không đặt cờ `asked` oan |
| 3 | `services/h264.js` | `proc.on('error')` gọi thẳng `stop()` → bộ mã hoá bị xoá vĩnh viễn trong khi khách vẫn gắn, đứng hình tới khi F5 | gom `error`+`exit` về một chỗ: lỗi thoáng qua → khởi động lại giãn cách 0,5→5s; chết sớm 5 lần liên tiếp → `stop()` và gọi `client.onStop` → `view-stream` đóng WS (trang khách tự rơi về ảnh rời rồi thử lại), `ctl-stream` rơi về đường JPEG |
| 4 | `controllers/deviceController.js`, `authController.js` | `bcrypt.hashSync` (~100ms **đồng bộ**) trong `add-bulk` tuần tự tới 512 máy → treo cả server ~50s | `await bcrypt.hash` ở 6 chỗ (+ `compare` async) — event loop không bị chặn |
| 5 | `services/lua-files.js` | `walkDisk` đọc + băm SHA-256 **toàn bộ kho** mỗi lần mở trang Lua (đồng bộ) | so `size`+`mtimeMs` với meta, khớp thì dùng lại checksum; chỉ tốn 1 `stat`/file. Lần đầu ghi mtime → `saveMeta()` không tăng version |
| 6 | `database/db.js` | better-sqlite3 không cache statement — mỗi `get/all/run` biên dịch lại SQL | cache theo chuỗi SQL (trần 300, xoá khi `exec` DDL); thêm `db.runMany(sql, [params…])` chạy N bộ tham số trong **1 transaction** (cả sqlite lẫn mysql) |
| 7 | `controllers/deviceController.js`, `database/models.js` | `connect-tokens` mỗi máy 3 câu SQL tuần tự (300 máy = 900 lượt) | `models.resolveDevices()` gom id số vào 1 `SELECT … IN (…)` (chia lô 400), 1 `DELETE … IN (…)`, N `INSERT` qua `runMany` |

**Số đo (script test riêng, sqlite):** `runMany` 2000 dòng trong 1 transaction; 5000 lượt `get` qua cache; `resolveDevices` với hỗn hợp id/slug/tên/không-tồn-tại/trùng → đúng vị trí, PASS.

Sửa `database/*.js` → phải `pm2 restart catvnc-gateway` bằng tay (đã làm).

### 61. "Chạy Lua" chọn file → tự gửi bản mới nhất rồi chạy, không cần bấm "Gửi file" trước

**Yêu cầu:** "khi tôi chọn file lua ở mục này để chạy, server tự gửi file lua đến phone rồi chạy code mới luôn… vẫn giữ gửi file mặc định khi tôi gửi mà không chạy."

**Nguyên nhân.** `script.runFile` chỉ upload khi máy trả **404** (chưa có file). Máy đã có bản cũ thì
chọn + chạy luôn bản cũ → phải bấm "Gửi file" rồi mới "Chạy".

**Cách sửa** (`services/xtouch/xtouch-adapter.js`, case `script.runFile`):
1. Tính md5 bản trên server, `GET /api/file/md5` bản trên máy. **Khác** → `PUT /api/file` (file API,
   không chiếm slot script, máy đang bận vẫn nhận), xác minh md5 lại. **Giống** → không gửi (1 GET, 0 byte).
2. `PUT /api/script/selected` + `POST /api/script/run`. Run lỗi (máy bận) → `recycle` rồi chạy lại 1 lần —
   không dừng oan script khi máy rảnh.
3. Máy đời cũ không có file API → giữ nguyên đường cũ: ghi qua `/spawn` hoặc chạy inline.

Kết quả trả thêm `synced: 'same' | 'file-api' | 'spawn'`; toast Chạy hiện "⬆ đã gửi bản mới N · đã có sẵn M".
Nút **Gửi file** (`script.pushFile`) không đổi — vẫn chỉ gửi, không chạy. `synccontrol.js` dùng chung
`script.runFile` nên cũng được hưởng.

| Tệp | Sửa gì |
|---|---|
| `services/xtouch/xtouch-adapter.js` | `script.runFile`: đồng bộ md5 trước khi chạy |
| `public/static/js/admin.js` | gợi ý + title nút Chạy + toast; `?v=196` |

### 62. Dọn nốt 7 mục mức thấp của đợt rà soát + 0 lỗ hổng npm

**Yêu cầu:** "sửa luôn các mục thấp"

| Tệp | Sửa gì |
|---|---|
| `package.json` | `overrides.qs = 6.16.0` — bản vá GHSA-x5fp-wj9c-mxmx / GHSA-4mjr-xmp4-gh2g; express 4 ghim `~6.15.1` nên `npm audit fix` không tự lên được. **Gỡ `uuid`** (không có chỗ nào `require('uuid')` trong mã — phụ thuộc thừa mang lỗ hổng). `npm audit`: 5 → **0**. |
| `middleware/auth.js` | So API key: băm SHA-256 cả hai vế rồi `timingSafeEqual` 32 byte — bỏ `a.length === b.length` vốn lộ độ dài khoá qua thời gian phản hồi. |
| `middleware/security.js` | Cookie CSRF `secure: config.https.enabled \|\| req.secure`. **Cố ý không ép theo APP_URL**: admin vẫn vào thẳng LAN `http://192.168.x.x:8000` (thấy trong log), cookie Secure sẽ không gửi → hỏng CSRF. Qua tunnel thì `req.secure` đã đúng nhờ trust proxy. |
| `services/view-stream.js`, `services/ctl-stream.js` | `lanes--` trừ đúng 1 lần: `.then(ok, err)` thay vì `.then(ok).catch(err)` — bản cũ thân `.then` ném lỗi thì trừ 2 lần → đếm âm → mở quá số làn lấy ảnh. |
| `services/session-store.js` | `unregister` xoá `Set` rỗng khỏi `byDevice`. |
| `services/xvc-proxy.js` | `ctxCache` quét entry hết hạn mỗi 30s (`unref`), thay vì chỉ dọn cơ hội khi `size > 500`. |
| `services/grid-stream.js` | `grid:sub` mới chỉ giữ mã ảnh của máy **còn trong danh sách** — máy đã bỏ không nằm lại trong Map. |

**Kiểm chứng (curl trên server thật sau restart):** LAN http → `Set-Cookie: csrf_token` **không** có `Secure`; kèm `X-Forwarded-Proto: https` → **có** `Secure`; API key đúng → 200; key sai cùng độ dài → 401; key sai khác độ dài → 401. Log lỗi trống.

## 2026-09-07

### 63. Link Khách điều khiển bị "treo" dù cùng qua domain — đường H.264 khách thiếu ack + tốn hơn Control All 46%

**Báo lỗi:** "Tối ưu điều khiển ở Link Khách mượt như ở Control All được không, tôi đã test tất cả đều qua domain, nhưng Control All lại mượt hơn, điều khiển ở link bị treo."

#### Đo trước khi sửa (máy 192.168.2.225, cùng lúc)
| | Control All `ctl` | Link Khách `c-can` |
|---|---|---|
| Nhịp hình | 23,4 h/s | 23,7 h/s |
| p90 khoảng cách khung | 47 ms | 47 ms |
| **Băng thông** | **54 KB/s** | **79 KB/s** (khung mốc mỗi 1s, gop 25) |
| Phát hiện nghẽn | `bufferedAmount` **+ ack `ctl:vack`** + treo 2,5s | chỉ `bufferedAmount` |
| Tự hạ mức khi nghẽn | 1 mức, không cần | **không có** dù có 3 mức |

Mã hoá ngang nhau → "treo" không phải do mã hoá. Đường mạng (đo RTT WS qua Cloudflare 88ms, LAN 2ms; PoP HKG cả hai phía) cũng như nhau cho cả hai đường. Khác biệt thật:
1. **Không có ack**: chính `view-stream.js` ghi ở phần ảnh rời rằng `bufferedAmount` là hàng đợi phía server rót vào cloudflared cục bộ, qua đường hầm "vô nghĩa" — đã sửa cho ảnh rời bằng ack `{a:sq}` nhưng **quên đường H.264**. Khách yếu sóng → server cứ đẩy → khung dồn giữa đường → hình ngày càng cũ → kẹt = "treo". Control All có `ctl:vack` nên không dính.
2. **Tốn 79 KB/s** vì khung mốc 1s: đường xuống của khách kham được 54 nhưng không kham được 79 thì Control All chạy còn link khách kẹt.
3. Không tự hạ mức nét khi nghẽn lặp lại.

#### Đã sửa
| Tệp | Sửa gì |
|---|---|
| `public/view/xvc.html` | Gửi `{v:n}` sau mỗi khung H.264 nhận được (gộp theo tick); `fsPending`: lúc kênh đẩy đang bắt tay chỉ kéo 1 ảnh rời thay vì 5 (~300 KB bùng nổ đúng giây đầu); `flushMoves` **hoãn** lệnh di chuyển khi `bufferedAmount > 8 KB` như Control All. Trang được phục vụ theo mtime, không cần `?v=`. |
| `services/view-stream.js` | `unacked`/`ackAt` như ctl-stream: cửa sổ 24 khung, im lặng 2s = nghẽn; `ackSeen` để trang bản cũ đang mở vẫn chạy kiểu cũ. Có ack thì `bufferedAmount` chỉ là chốt phụ (ngưỡng ×3, vì một khung mốc ~100 KB vừa ghi đã vượt 96 KB → hạ mức oan, đã dính). Nghẽn ≥300ms ×2 trong 10s → hạ 1 mức; nghẽn >3s không thoát → hạ ngay; êm 30s → trả lại mức khách chọn (`pick` là trần). Báo `{q, auto:1}` để nút hiện đúng. |
| `services/h264.js` | `c-*` gop 25 → **50**; `c-can` lấy đúng số của `ctl` (560k/900k). Hồi phục sau nghẽn đã có `requestKey()` nên không cần mốc dày. |

#### Kiểm chứng (client giả lập trang khách qua `wss://view.clonesnew.com`, 8s ack → 3s ngừng ack → ack lại)
| | Kết quả |
|---|---|
| Băng thông `c-can` | **52,7 KB/s** (trước 79) — ngang Control All |
| Ngừng ack | server ngừng đẩy sau **đúng 24 khung** (cửa sổ) |
| Ack lại | khung đầu sau **546ms** (khung mốc xin ngay), nhịp về 21,5 h/s |
| Trang bản cũ (không ack) | vẫn chạy 23,4 h/s như trước |
| Hạ mức oan sau khung mốc to | không còn (lần đầu có, đã nới ngưỡng ×3 + chỉ tính nghẽn ≥300ms) |

**Bài học:** cùng một cơ chế (ack) đã làm cho một đường mà quên đường kia; khi người dùng nói "A mượt hơn B mà cùng điều kiện", so **bảng cơ chế** của hai đường trước khi so số đo.

### 64. Đo trong Chrome THẬT qua tên miền: khung mốc "dội" gây đứng 400–700ms, và một lỗi làm khách mới vào không giải mã được

**Yêu cầu:** "Làm cách nào để tối ưu chuẩn như ở Control All."

Lần này không dùng client Node nữa mà điều khiển **Chrome ngầm qua DevTools Protocol** (không cần puppeteer), bọc `VideoDecoder`/`WebSocket` để đo đúng thứ khách nhìn thấy, và có thể **bóp băng thông** (`Network.emulateNetworkConditions`). Script ở scratchpad phiên làm việc (`browser-measure.js`).

#### Phát hiện 1: mỗi khung mốc là một khoảng đứng
Màn tĩnh chỉ ~22 KB/s, nhưng cứ 2 giây một khung mốc 37–54 KB phải "dội" qua đường lên ~220 KB/s của server rồi đường hầm. Đo 20 giây: **5/9 khung mốc gây đứng 400–700 ms**, và log ghi rõ gói đến ngay sau mỗi khoảng đứng đều là `MỐC 37.1KB`. Control All chịu y hệt (FIXLOG #52 ghi "tệ nhất 381ms").

**Sửa:** x264 **periodic intra refresh** (`intra-refresh=1`) cho các hồ sơ khách `c-*`/`v-*`: rải phần intra đều vào từng khung, không còn khung mốc định kỳ, bitrate phẳng. Hệ quả phải xử lý: chỉ có IDR lúc khởi động → khách mới vào bộ mã hoá đang chạy luôn `requestKey()` (`untilNext = Infinity`), khách giải mã lỗi gửi `{k:1}` xin mốc (`askKey`, khoá 1,5s), server `enc.requestKey()`.
Kết quả 20 giây: **1 khung mốc** thay vì 9, không còn đứng-trước-mốc.

#### Phát hiện 2 (lỗi thật, ảnh hưởng cả Control All): khách vào bộ mã hoá ĐANG CHẠY thì giải mã lỗi liên tục
Chạy 2 client cùng bộ mã hoá (Node-LAN + Chrome-domain): Chrome nhận **10–13 khung mốc / 15s, giải mã 0 khung**. Nhật ký sự kiện: `K18.2 → NEWDEC → dec(key) → dec(delta) → DECERR "Decoding error"` lặp mỗi ~1,5s.
Nguyên nhân ở `h264.js`: giết ffmpeg giữa chừng để lấy mốc thì `this.tail` còn **nửa NAL của tiến trình cũ**; luồng mới nối vào sau → `splitNals` gom SPS/PPS vào chung với mẩu rác đó (thành "khung thường"), IDR đi một mình **không có SPS/PPS** → khách mới không giải mã được → xin mốc → lại giết → vòng lặp vô hạn. Với hồ sơ có mốc định kỳ (ctl) lỗi tự lành sau ≤2s nên chỉ thấy "chờ", với intra-refresh thì kẹt hẳn.
**Sửa:** `start()` xoá `tail`; `isKey()` chỉ nhận IDR **có kèm SPS**. Đo lại: khách thứ hai giải mã ngay, khung đầu 410ms, Node bên cạnh 0 lần đứng.

#### Phát hiện 3: đường hẹp tự làm nghẹt mình lúc mở
Bóp 40 KB/s: ảnh tĩnh mở màn chỉ 10 KB mà 13–14 giây mới tới. Vòng `pump()` ảnh rời vẫn kéo 1 tấm/lần (60–90 KB) liên tục trong lúc kênh đẩy chưa có khung; ảnh tĩnh của bộ mã hoá là ảnh nguồn 60–90 KB.
**Sửa:** ảnh tĩnh mở màn lấy riêng cỡ nhỏ (`POSTER_SRC` 0.35/0.35 ≈ 10 KB); kênh đẩy còn sống thì `pump()` chỉ kéo **đúng 1** tấm (`fsPending && seq >= 1`), và hoãn 500ms — có hình rồi thì khỏi. Thêm mức nền `c-thap` (240k ≈ 30 KB/s) chỉ dành cho tự hạ vì `muot` 52 KB/s vẫn quá đường 40 KB/s; `stallOver` tính cả lần **phải xin mốc** là nghẽn thật để hạ tiếp. Ngưỡng im lặng 2s → 3s (mốc 55 KB trên đường 40 KB/s mất 1,5s mới tới), nghẽn không thoát 3s → 1,5s.

| Tệp | Sửa gì |
|---|---|
| `services/h264.js` | `ir:true` cho `c-*`/`v-*` (+`intra-refresh=1`), `c-thap`, `POSTER_SRC`, xoá `tail` khi khởi động, `isKey` đòi SPS, `addClient` ir → luôn xin mốc |
| `services/view-stream.js` | `{k:1}` → `requestKey`; `ORDER` có `thap` (không cho khách chọn); `V_STALL_MS` 3000; `STALL_LONG_MS` 1500; `stallOver` tính cả `asked` |
| `public/view/xvc.html` | `askKey()` khi giải mã lỗi / thiếu mốc; `pump()` chỉ 1 tấm khi kênh đẩy sống, hoãn 500ms |
| `services/ctl-stream.js`, `public/static/js/synccontrol.js` (`?v=69`) | Control All cũng đi intra-refresh (`ctl` ir): thêm `ctl:key` xin mốc khi giải mã lỗi (`vAskKey`, khoá 1,5s) |

#### Số đo cuối (Chrome thật, `wss://view.clonesnew.com`, máy 192.168.2.225)
| | Trước (#63) | Sau (#64) |
|---|---|---|
| Nhịp hình | 23,1 h/s | 22,8 h/s |
| Khung mốc / 20s | 7–9 | **1** |
| p90 / p99 / max khoảng cách khung | 64 / 436 / 767 ms | 87 / 171 / **373 ms** |
| **Đứng >400ms / 20s** | **3–4 lần** | **0 lần** |
| Khách thứ 2 vào bộ mã hoá đang chạy | giải mã lỗi vô hạn | khung đầu 410 ms |
| Đường 40 KB/s: khung đầu | 13,8–14,9 s | **2,8–3,0 s** |

**Bài học:** (1) client Node đo "sạch" mà Chrome thật vẫn đứng → phải đo bằng đúng thứ người dùng dùng và ghi **gói đến ngay sau** mỗi khoảng đứng, nhờ đó mới thấy chữ `MỐC`; (2) lỗi `tail` đã có từ lâu nhưng bị mốc định kỳ che ("chờ 2s" thay vì kẹt) — bỏ mốc định kỳ làm nó lộ ra, đó là điều tốt.

### 65. "Đỡ nhiều nhưng điều khiển vẫn chưa mượt lắm" — đo lúc ĐANG ĐỘNG và độ trễ chạm→thấy

Mọi phép đo ở #63–64 là màn hình **tĩnh**. Lần này Chrome thật **vuốt trang chủ** máy 225 (6 cú vuốt trái/phải xen kẽ,
rồi 12 cú dồn dập), so pixel từng khung giải mã để lấy thời điểm hình **thật sự đổi** (`measure-latency.js`).

#### Số đo ban đầu
| | LAN | qua tên miền |
|---|---|---|
| Chạm → hình đổi (trung vị) | **190 ms** | **308 ms** |
| Khoảng trống lớn nhất giữa 2 khung LÚC ĐỘNG | 50–166 ms | **150–320 ms** ← "khựng" giữa cú vuốt |
| Băng thông 1,5 s đầu cú vuốt | ~100 KB, gói to nhất 6–15 KB | như LAN |

Phone chụp cố định ~83 ms (zoom 0.45–0.75 như nhau, 0.35 còn chậm hơn) → phần 190 ms LAN gần như là trần
của cách chụp-ảnh-rồi-mã-hoá. Phần +120 ms qua tên miền = 2 lượt tunnel (RTT WS 88 ms lúc đo).

#### Đòn bẩy tìm được: cỡ khung lúc động
Mức Mượt (420k) qua tên miền: khoảng trống lúc động chỉ 116–163 ms, độ trễ không đổi → **bitrate/cỡ khung**
quyết định khựng lúc động, không phải nhịp hình.

| Sửa | Kết quả (tên miền, mức Cân bằng) |
|---|---|
| `bufsize` 900k → **560k** (= maxrate, VBV 1 giây) cho `ctl`/`c-can`; `c-net` 1400k → 1200k | khoảng trống lúc động **109–200 ms** (trước 150–320), gói to nhất 5–10 KB, nét màn tĩnh không đổi (CRF lo) |
| `view-stream.js`: **tự thích nghi theo RTT ack** (`sendTs` FIFO, rtt EWMA; >280 ms kéo dài 1,2 s → hạ 1 mức, <160 ms đủ lâu → nâng, thời gian chờ nâng nhân đôi mỗi lần lên-xuống, tối đa 5 phút) | vuốt liên tục 7,2 s: 65 KB/s, 171 khung không rớt, p90 112 ms, **max 162 ms**, không cần hạ mức. Bắt đúng trường hợp mà bộ hạ-theo-nghẽn (#63) đứng ngoài: khựng lúc động chưa bao giờ là "nghẽn" |
| `WAIT_MAX` 70 → 40 (bộ sắp thứ tự ảnh) | **tệ hơn**: LAN 195 → 227 ms, bỏ khung sinh khoảng trống 150–184 ms → **hoàn lại 70** |

#### Phần còn lại KHÔNG phải mã
Cùng thời điểm cuối phiên: LAN vẫn 195 ms, nhưng RTT WS qua Cloudflare **161 ms** (dao động 89–233; đầu buổi 88)
→ chạm→thấy qua tên miền 375 ms. Đường Cloudflare (VN ↔ HKG ↔ tunnel) thay đổi theo giờ; Control All qua tên miền
chịu y hệt. Muốn xuống ~230 ms cho người dùng trong nước thì phải **bỏ qua Cloudflare** cho họ (mở cổng/IPv6 trực
tiếp, hoặc VPS trong nước làm relay) — quyết định hạ tầng, không phải sửa mã.

### 66. Hộp chọn file Lua: gập theo THƯ MỤC, bấm tên thư mục mới xổ file ra

**Yêu cầu:** "ẩn các name file lua đi, khi muốn chọn thì click vào name folder đó sẽ show ra để chọn gọn hơn"

Trước: danh sách PHẲNG — mở hộp là đổ hết tên file, kho vài chục file phải cuộn mới thấy hết
(tiêu đề thư mục chỉ là nhãn chữ nhỏ, không bấm được).

Nay mỗi thư mục là **một dòng bấm được**: `▸ AEON · 5 file`. Bấm mới xổ danh sách file bên trong.

| Tệp | Sửa gì |
|---|---|
| `public/static/js/admin.js` | `caLuaListPaint` dựng `.ca-lf-grp` (dòng `.ca-lf-g` bấm được + `.ca-lf-fs` chứa file, `hidden` mặc định); thêm `caLuaGrpApply`; `caLuaListMark` đếm số file đang chọn trong từng thư mục để dòng thư mục **đang gập vẫn báo "· N chọn"**; `caLuaListFilter` lọc theo `.ca-lf-grp` và **tự xổ khi đang tìm**, xoá ô tìm thì gập lại |
| `public/static/css/admin.css` | `.ca-lf-g` từ nhãn chữ → nút cao 40px (bấm được trên phone), mũi tên `.ca-lf-gar` xoay 90° khi mở, `.ca-lf-gc` đếm file, `.ca-lf-gsel` badge số file đang chọn, `.ca-lf-fs` thụt lề 12px |
| `public/admin/index.html` | `admin.js?v=197`, `admin.css?v=183` |

Giữ nguyên: ô tick chọn nhiều file, bấm thân dòng = chọn 1 file rồi gập hộp, ô tìm, nút Gửi file.
Thư mục chứa file đang chọn **tự mở** khi vẽ lại danh sách (poll bản mới) → mở lại hộp là thấy ngay file đang dùng.

**Kiểm chứng (Chrome ngầm, chạy đúng `admin.js` server đang phục vụ, 17/17 ĐẠT):** mặc định 0 thư mục mở /
0 tên file hiện, cao danh sách **124px** (trước phải cuộn); bấm AEON → chỉ AEON mở, đúng 5 file; tick ô tick
KHÔNG gập hộp; gập lại → file ẩn, nhãn vẫn "· 1 chọn"; tìm "cookie" → chỉ FB_REG hiện + tự xổ, đúng 1 file;
xoá ô tìm → gập lại; vẽ lại → thư mục có file đang chọn tự mở; bấm thân dòng → chọn 1 file + gập hộp;
dòng thư mục cao 40px ở cả PC 520px lẫn phone 390px.

### 67. Hộp "Chạy Lua" to hơn trên PC

**Yêu cầu:** "Fix UI ở image trên PC to ra thêm tí được không"

Có HAI hộp Chạy Lua khác nhau — ảnh người dùng gửi là `.ca-lua-modal` (có nhãn "File trong Lua Files" /
"Mã Lua", do `caLuaRunModal` dựng), không phải hộp Control All (`caOpenScript`). Nới cả hai cho đồng bộ.

| Tệp | Sửa gì |
|---|---|
| `public/static/css/admin.css` | `.ca-lua-modal` 560 → **760px**; ô `.ca-lua-code` thêm `min-height` 250px (900px+ chiều cao: 330px), padding/line-height rộng hơn. `.ca-modal` (Control All) 700 → **860px**; `.ca-code` 300 → **380px** (màn cao: 460px), cỡ chữ .82 → .85rem. Danh sách file trong dropdown 200 → 260px, lúc mở panel `min(226px,40vh)` → `min(320px,46vh)` |
| `public/admin/index.html` | `admin.css?v=184` |

Màn hẹp giữ nguyên vì width vẫn kẹp theo `94vw`/`96vw`.

**Lỗi tự gây ra và đã sửa trong lúc làm:** đặt `min-height:250px` cho `.ca-lua-code` ở dòng ~770, tức **sau**
khối `@media (max-height:560px)` (dòng ~738) vốn hạ xuống 70px. Cùng độ ưu tiên → thứ tự nguồn thắng → phone
xoay ngang bị tràn màn. Sửa bằng cách bọc `@media (min-height:561px)` thay vì sửa `!important`.

**Kiểm chứng (Chrome ngầm, gọi đúng `caLuaRunModal`/`caOpenScript` của bản đang phục vụ):**

| Màn | `.ca-lua-modal` trước → sau | Vừa khung? |
|---|---|---|
| PC 1440×900 | 560×~430 → **760×616** (ô code 330) | còn 142px trên/dưới |
| Laptop 1280×720 | → 760×536 (ô code 250) | còn 92px |
| Phone 390×780 | → 358×555 | còn 113px |
| Phone nhỏ 375×667 | → 343×555 | còn 56px |
| Phone ngang 780×390 | → 733×378 (ô code co còn 187) | còn 6px, nút Chạy vẫn thấy |

Hộp Control All: PC 700×485 → **860×645** (ô code 300 → 460).

## Đã rà, KHÔNG cần sửa

- **Nén asset**: đã có `compression` ở Express + brotli/cache của Cloudflare (`cf-cache-status: REVALIDATED`, `max-age=14400`). `admin.js` 218KB tải qua tunnel chỉ 0.34s.
- **Keep-alive tới phone**: `xvc-proxy` đã dùng `http.Agent({keepAlive:true})`, không bắt tay TCP lại mỗi khung hình.
- **Timer nền**: dashboard 4s, Live watch 8s, Control All watch 4s — đều nhẹ, có hoãn khi đang điều khiển / mở hộp thoại.
- **Tra DB**: `grid-shot` 31 máy tổng 0.89s, phần DB không đáng kể (1 máy chỉ 82ms cả chụp ảnh).
- **Trang Live hiện 0 thẻ**: đúng thiết kế — chỉ hiện máy ĐANG CÓ KHÁCH xem.

## Còn có thể làm (chưa làm)

- **Ảnh WebP/AVIF cho lưới** — nhẹ hơn JPEG 30–50%, nhưng phone chỉ xuất JPEG nên server phải chuyển mã (cần thêm thư viện ảnh gốc như `sharp`). Đổi lại là thêm phụ thuộc nặng.
- **Gộp cả `/api/device/list`** vào chung một lượt với ảnh lưới — hiện mỗi 4–8s một lần, tải nhẹ nên chưa cần.

## Việc còn tồn

- **`gps.fake` / `gps.clear` bị firmware gỡ** — Set/Clear Location không dùng được trên TouchSprite 1.3.8. Lệnh giờ báo lỗi đúng sự thật, nhưng chưa có đường thay thế.
- **Trùng tên file Lua** — kho `lua/scripts` trên máy là **phẳng**, nên `AEON/main_2.lua` và `FB_REG/main_2.lua` ghi đè lên nhau. Áp dụng cho cả Chạy file lẫn Gửi file.
- **Máy offline**: `192.168.1.228`, `192.168.1.238` (máy tắt / app chưa chạy, không phải lỗi server).
- **Chưa test** vì sẽ đổi trạng thái máy hoặc rớt kết nối: wifi on/off, chế độ máy bay, bluetooth, restart, respring, xoá data app.
- **`navigation.appSwitcher`, `power.lock`, `power.wake`** vẫn chạy qua Lua nên phụ thuộc slot script — đã có chờ + thử lại nhưng máy đang chạy script dài thì vẫn phải dừng script trước.


### 68. Setting REG: thêm mục "Đầu Gmail — site lấy mail" (bật/tắt từng đầu mail)

**Yêu cầu:** "có nhiều đầu gmail khác nhau để dễ on off các site, ví dụ gmail94.com, checkotpgmail.live"

| Lớp | Tệp | Nội dung |
|---|---|---|
| Lưu | `services/reg-settings.js` | khoá mới `mailDomains: [{domain, enabled}]` trong `database/reg-settings.json`; `cleanDomain()` chuẩn hoá (bỏ http://, @, đường dẫn, cổng; viết thường; bỏ trùng; tối đa 200); `saveAll()` thêm tham số thứ 4 — không truyền thì GIỮ NGUYÊN |
| Xử lý | `controllers/regController.js` | `get`/`save` mang thêm `mailDomains`; thêm `publicMailDomains` |
| Đường dẫn | `routes/api.js` | `GET /api/reg/mail-domains` -> `{ok, domains:[...đang BẬT]}` — khối công khai, cạnh `/api/reg/methods` |
| Giao diện | `public/static/js/admin.js` | ô nhập + Thêm (nhiều cái cách dấu phẩy, Enter), Bật hết / Tắt hết, ô bật/tắt kiểu `.reg-tog`, nút X xoá (hỏi xác nhận); lưu hỏng thì trả lại như cũ; badge "x/y đầu mail bật" |
| Kiểu | `public/static/css/admin.css` | `.reg-dom*` (1 cột trên phone) |
| Tài liệu | `docs/api-registry.js` | mục `reg_mail_domains` |

API cũ (`/reg/account`, `/reg/methods`, `/reg/restore`, `/reg/settings`) giữ nguyên định dạng. Bản gốc: `backups/pre-reg-maildomains/`.
Tăng `admin.css?v=185 · admin.js?v=199`.

**Kiểm chứng (trang thật, Edge headless):** PC 1440 + phone 390, sáng/tối, không tràn ngang, 0 lỗi JS.
Bấm thật: thêm -> API có ngay; bấm ô -> đỏ + API bỏ ra; bấm lại -> về; X -> xoá; Tắt hết -> `[]`; viewer lưu -> 403;
Reg Account / Restore / Server Mail không bị đổi lây.

**Sự cố khi sửa:** bản vá đầu tiên của `services/reg-settings.js` mất dấu `\` trong regex (viết qua chuỗi template) -> PM2 (watch `services/`)
nạp file lỗi cú pháp, web sập ~20-30 giây (log 14:04:15) tới khi sửa. Bài học: `node --check` file ở bản nháp TRƯỚC khi ghi vào thư mục đang được watch.

### 69. Setting REG: site lấy mail / số THEO TỪNG PHƯƠNG THỨC + API `/api/reg/config`

**Yêu cầu:** "phone call lên sẽ thấy được config mail or phone nào được bật, và data các site nào được chọn để lấy mail or phone — về sau dễ tích hợp thêm nhiều site hơn"

- Lưu: `mailDomains` (mục 68) -> `sites: { mail:[{domain,enabled}], hotmail:[…], phone:[…], icloud:[…] }` trong `database/reg-settings.json`.
  Đọc file cũ tự chuyển `mailDomains` -> `sites.mail`. Phương thức thêm sau tự có danh sách site riêng.
- API mới (công khai, như các API REG khác): `GET /api/reg/config` ->
  `{ok, regAccount, restoreAccount, methods:[đang bật], config:{ <key>:{label, enabled, sites:[site ĐANG BẬT]} }}`; `?method=mail` -> 1 phương thức (404 nếu không có).
- `GET /api/reg/mail-domains` GIỮ NGUYÊN (= sites.mail đang bật). `/reg/settings` nhận `sites:{<key>:[…]}` (chỉ thay các key gửi lên) và vẫn nhận `mailDomains` cũ.
- Giao diện: mục "Site lấy mail / số — theo từng phương thức": tab phương thức (chấm xanh/đỏ = phương thức bật/tắt, số site bật/tổng),
  cảnh báo khi phương thức đang TẮT; thêm/bật/tắt/xoá/Bật hết/Tắt hết như mục 68 nhưng theo tab đang chọn (nhớ tab bằng localStorage).
- Tăng `admin.css?v=186 · admin.js?v=200`.

**Kiểm chứng:** code mới chạy thử trên BẢN SAO file cấu hình trước (đọc bản cũ, thêm site phone, phương thức mới `outlook`); `node --check` TRƯỚC khi chép vào
`services/`/`controllers/`/`routes/` -> không sập lần nào. Trang thật (Edge headless): sang tab Phone -> cảnh báo TẮT; thêm 2 site -> `/api/reg/config` có ngay,
mail không đổi; tắt 1 site -> bị bỏ khỏi API; xoá -> `[]`; về tab Gmail còn đủ 2 site. PC 1440 tối + phone 390 sáng: không tràn ngang, 0 lỗi JS.
Reg / Restore / Server Mail không đổi lây. Site test của Phone đã xoá sau khi thử.
