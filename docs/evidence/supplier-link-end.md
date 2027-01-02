# Link nhà cung cấp đã trả lời: có hạn và thu hồi được (01/01/2027)

**Lỗi.** Link nhà cung cấp đã dùng để trả lời thì mở được mãi. Cửa hàng bấm thu hồi cũng không đóng được, và link hiện cả đơn mà cửa hàng sửa về sau.

**Sửa.**

| Trường hợp | Trước | Giờ |
|---|---|---|
| Hết hạn | không bao giờ | 30 ngày sau hạn giao hàng; lâu hơn chỉ khi két còn giữ tiền của đúng đơn đó |
| Thu hồi, hoặc tạo link mới | link đã trả lời vẫn mở | đóng ngay |
| Cửa hàng sửa đơn | hiện đơn mới, cả bản nháp | không hiện gì, báo hỏi cửa hàng link mới |
| Gửi lại câu trả lời | trả về câu trả lời đầu | như cũ |

Nút thu hồi có ở trang đơn hàng cho mọi link đã trả lời, khi người dùng có quyền gửi link. Không đổi cấu trúc database, contract hay payment worker.

**Ảnh hưởng khi đưa lên.** Link cũ đã trả lời mà quá 30 ngày sau hạn giao hàng, và két không còn giữ tiền, sẽ đóng. Đơn đang giữ tiền không bị ảnh hưởng.

**Kiểm tra** ngày 02/01/2027, trên `main` mới (`211aebe`), máy cá nhân, chuỗi trên máy, không phải Arc Testnet:

| Việc | Kết quả |
|---|---|
| Bài thử mới trên mã cũ | 4 hỏng / 4, đúng lỗi cần sửa |
| lint, typecheck, build | đạt |
| `pnpm test` | 758 đạt, 0 hỏng, 2 bỏ qua |
| `pnpm test:e2e` | 116 đạt, 1 hỏng |
| `pnpm test:e2e:arc` | 2 đạt, 0 hỏng |

- Bài hỏng là `otp.spec.ts:85`: khi trang nhập mã được tải lại từ đầu, ô nhập mã không được chọn sẵn. Lỗi này có sẵn trên `main`: tái hiện 6/6 lần tải lại. Đã sửa ở commit sau, xem dưới.
- Lượt trước, trên `main` cũ (`6aa663f`): 740 bài unit đạt; trình duyệt 115 đạt, 2 hỏng (`csp.spec.ts:8`, `guided.spec.ts:22`, hết 90 giây khi máy chạy thêm việc khác; chạy riêng thì đạt). Lượt này cả hai đạt.

**Ô nhập mã đăng nhập** (commit riêng, cùng ngày). GitHub đỏ ở PR 4 (run 53237640548: 116 đạt, 1 hỏng, `otp.spec.ts:65`, "a refusal and a lost connection"), cùng lỗi trên. Nguyên nhân: `OtpCard` đặt con trỏ vào ô khi `Form` còn khóa ô đó. Nay nó chờ ô mở khóa. Bài thử mới tải lại trang rồi gõ mã ngay; bài cũ giữ nguyên.

| Việc | Kết quả |
|---|---|
| Bài thử mới trên mã cũ | 3 hỏng / 3 lần |
| Bài thử mới trên mã mới | 10 đạt / 10 lần (máy tính và điện thoại) |
| lint, typecheck, build | đạt |
| `pnpm test` | 758 đạt, 0 hỏng, 2 bỏ qua |
| `otp.spec.ts` | 12 đạt, 0 hỏng |
| `pnpm test:e2e:arc` | 2 đạt, 0 hỏng |

Toàn bộ `pnpm test:e2e` với commit này chưa chạy ở máy cá nhân; GitHub chạy ở PR 4.

**Còn lại.** Ai giữ link vẫn đọc được đơn đó cho tới khi link hết hạn hoặc bị thu hồi.
