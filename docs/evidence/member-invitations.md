# Mời thành viên và đăng nhập Google (01/01/2027)

**Lỗi.** Chủ cửa hàng bất kỳ gõ một địa chỉ email là người đó bị đưa ngay vào cửa hàng, và tên thật của họ hiện ra. Từ lúc đó người ấy không đăng nhập bằng Google được nữa (`OAuthAccountNotLinked`). Người đăng nhập bằng mã trước cũng gặp lỗi Google này.

**Sửa.**

- Gõ email chỉ tạo **lời mời** (14 ngày). Người được mời bấm Tham gia hoặc Từ chối sau khi đăng nhập bằng đúng email đó. Chủ cửa hàng hủy được lời mời, và không biết được email đó đã có tài khoản hay chưa.
- Mỗi người mời tối đa 20 lần một ngày.
- Google vào được tài khoản đã có khi chính Google quản lý địa chỉ đó (Gmail, hoặc tên miền Google Workspace). Địa chỉ khác thì trang đăng nhập nhắc dùng mã gửi qua email. Chi tiết: ADR-009, mục 2.2 và 2.3.

**Bài thử cũ đã sửa.** Hai bài trong `rbac.test.ts` mô tả việc thêm người là vào ngay. Giờ có thêm bước người đó đồng ý; mọi điều kiện kiểm tra cũ giữ nguyên.

**Trước khi đưa lên.** Migration `20270101090000_store_invitations` phải chạy trên database thật **trước** bản web mới, vì mọi trang trong app đọc bảng này. Migration chỉ thêm một bảng.

**Còn lại.**

- Ai đã là thành viên thì vẫn là thành viên, kể cả người bị thêm mà không được hỏi.
- StockAI không gửi email mời; chủ cửa hàng tự báo cho người đó.
- Chưa thử với tài khoản Google thật. Bài thử chạy Auth.js thật và database thật trên máy; chỉ hai địa chỉ của Google là giả lập.

**Kiểm tra** (máy cá nhân, chuỗi trên máy, không phải Arc Testnet; trên `main` cũ `6aa663f`):

| Việc | Kết quả |
|---|---|
| Bài thử Google mới trên mã cũ | 6 hỏng / 7, đúng lỗi cần sửa |
| lint, typecheck, build | đạt |
| `pnpm test` | không bài nào hỏng; 26 bài bị bỏ qua vì thiếu contract đã dựng, sau đó chạy bù các tệp thanh toán: đạt |
| Diễn tập sao lưu, lùi và chạy lại migration | đạt |
| `pnpm test:e2e` | 119 đạt, 0 hỏng |
| `pnpm test:e2e:arc` | 1 đạt, **1 hỏng** |
| Cùng bộ đó, gộp thử với `fix/vault-create-race`, 3 lượt | lượt 1: 1 đạt, 1 hỏng; lượt 2 và 3: 2 đạt |

Sau các lượt trên chỉ đổi cách hiện email dài trong danh sách lời mời; chạy lại lint, typecheck và 4 bài trình duyệt về lời mời: đạt.

- Bài hỏng trên nhánh này: nạp tiền xong nhưng nút "Đặt hạn mức" không hiện. Trong database, thao tác xác nhận lúc 00:03:07,15 và số liệu két tới 00:03:08,47 mới ghi: rất có thể là lỗi đã sửa ở `fix/vault-create-race`. Trace bị lượt chạy sau ghi đè nên chưa khẳng định được.
- Bài hỏng khi gộp thử: đơn nháp đã tạo (00:10:59) nhưng trang đơn không mở trong 20 giây. Đó là lượt đầu trong thư mục mới, trang còn phải biên dịch, máy thiếu bộ nhớ.

**Chạy lại ngày 02/01/2027 trên `main` mới (`211aebe`, đã có bản sửa két):** lint, typecheck, build đạt; `pnpm test` 765 đạt, 0 hỏng, 2 bỏ qua; `pnpm test:e2e` 119 đạt, 0 hỏng; `pnpm test:e2e:arc` 2 đạt, 0 hỏng.

**Chạy lại sau khi PR 4 đã lên (`e5769a5`), cùng ngày:** lint, typecheck, build đạt; `pnpm test` 770 đạt, 0 hỏng, 2 bỏ qua; `pnpm test:e2e` 123 đạt, 0 hỏng; `pnpm test:e2e:arc` 2 đạt, 0 hỏng.
