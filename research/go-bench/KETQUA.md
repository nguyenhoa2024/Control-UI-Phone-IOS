# Nghiên cứu: có nên chuyển sang Go không?

Đo trên dàn **32 phone thật**, chạy xen kẽ Go và Node để loại nhiễu.
Phần việc đo: lấy ảnh màn hình song song rồi băm để so đổi — đúng phần **tăng theo số máy**
trong hệ hiện tại (lưới Control All).

## Kết quả

### Tải nhẹ (32 máy)
| | Go | Node |
|---|---|---|
| Ảnh/giây | 403 | **405–418** |
| Độ trễ giữa | 56ms | 56ms |
| RAM đỉnh | **22 MB** | 66 MB |

Tốc độ **ngang nhau**, Node còn nhỉnh hơn chút. Vì đây là việc *chờ mạng*, cả hai chỉ ngồi đợi phone.

### Tải nặng (mô phỏng 256 → 768 máy)
| ~Số máy | Go | Node |
|---|---|---|
| 256 | 1395 ảnh/giây · 375ms | 1238 ảnh/giây · 394ms |
| 512 | 1328 ảnh/giây · 701ms | 1256 ảnh/giây · 792ms |
| 768 | 1282 ảnh/giây · 1055ms | 1167 ảnh/giây · 1042ms |

### CPU — con số quan trọng nhất
| | Go | Node |
|---|---|---|
| CPU tiêu tốn (cùng khối lượng việc) | 14,66 giây | **8,8 giây** |
| Ở mức 768 máy | 102% (trải nhiều nhân) | **75% của MỘT nhân** |
| RAM đỉnh | 35 MB | 106 MB |

**Tính trên mỗi tấm ảnh, Node còn tiết kiệm CPU hơn Go khoảng 35%.**
Go dùng nhiều CPU hơn nhưng trải ra nhiều nhân, nên tổng thời gian nhanh hơn 5–10%.

## Kết luận

**Cả hai đều chững lại quanh 1200–1400 ảnh/giây — nhưng đó là trần của DÀN PHONE
(32 máy × ~40 ảnh/giây), không phải trần của ngôn ngữ.** Node chưa bao giờ bão hoà:
ở mức mô phỏng 768 máy nó mới dùng 75% của một nhân.

Chiếu sang thực tế 1000 máy: lưới làm mới mỗi 1,2 giây = 833 lượt/giây, **ÍT HƠN** mức
1167 mà Node vừa gánh ở 75% một nhân. Mà lưới lại chỉ tải máy đang nhìn thấy (~21 ô),
nên tải thật còn thấp hơn nhiều nữa.

### Go hơn ở đâu
- **RAM ít hơn 3 lần** (35 MB so với 106 MB) — đáng kể nếu chạy nhiều tiến trình cổng.
- **Trải được nhiều nhân** mà không cần chia tiến trình.
- Một file chạy độc lập, không cần `node_modules` (9,8 MB).
- Nhanh hơn 5–10% khi đồng thời cao.

### Go KHÔNG giải quyết được gì
- Không phải nút thắt hiện tại. Nút thắt đo được là: **dàn phone**, **mật độ Wi-Fi**,
  và **cáp quang quốc tế** — không cái nào liên quan tới ngôn ngữ.
- Viết lại sẽ vứt bỏ 41 mục nhật ký sửa lỗi, phần lớn là bẫy chỉ lộ ra khi chạy thật
  (ffmpeg mồ côi, x264 chia luồng theo khung, cửa sổ gửi tự quy chiếu).

## Khuyến nghị

**Chưa chuyển.** Bằng chứng không ủng hộ việc viết lại: Node còn dư 25% một nhân ở mức
mô phỏng 768 máy, trong khi phần cứng đã chạm trần trước.

Nếu sau này thật sự cần nhiều nhân, có hai đường rẻ hơn viết lại:
1. **Node chạy nhiều tiến trình** (cluster) — được đa nhân ngay, giữ nguyên toàn bộ mã.
2. **Tách server cổng theo nhóm máy** — mỗi server ~200–300 phone, đã cần làm ở mốc 1000 máy.

Chỉ nên dùng Go khi dựng **thành phần MỚI** (ví dụ server cổng cho một cơ sở khác),
chứ không phải viết lại thứ đang chạy tốt.

## Cách chạy lại phép đo
```
cd research/go-bench
./run.sh 12          # so sanh co ban
./cpu.sh 12 8        # do CPU tieu ton
./gobench.exe 10 24  # ep tai (nhan 24 = ~768 may)
node nodebench.js 10 24
```
