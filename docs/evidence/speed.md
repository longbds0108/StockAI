# Tốc độ của ứng dụng (30/12/2026)

Nằm trên branch `feat/upload-dissolve`, xuất phát từ `e0449fa`. Đo trên máy cá nhân, bản dựng production (`next build`, `next start`), dữ liệu SYNTHETIC, độ trễ 2 ms mỗi chiều tới database. Đây là số đo cục bộ, không phải số đo trên stockai.fun.

## Trước và sau

| Đo | Trước | Sau |
|---|---|---|
| Bấm sang một trang lần đầu, tới khi có nội dung | 334 ms | 178 ms; 153 ms khi chuột đã dừng 0,2 giây trên đường link |
| Mở lại một trang vừa xem | 322 và 329 ms | 30 và 35 ms |
| Mã tải về ở lần mở đầu (đã nén) | 309 KB | 236 KB |
| Yêu cầu ngầm sau khi mở trang Tổng quan | 31 | 0 |
| Trang Gợi ý nhập hàng | 217 ms, 45 lượt hỏi database | 73 ms, 30 lượt |
| Trang Dự báo | 94 ms, 20 lượt | 58 ms, 15 lượt |
| Trang Rủi ro tồn kho | 118 ms, 55 lượt | 89 ms, 43 lượt |
| Trang Tổng quan, số lượt hỏi database | 72 | 55 |
| Trung bình 26 trang, số lượt hỏi database | 19,7 | 17,3 |

Bấm chuyển trang được đo trong Chrome, CPU chậm 4 lần, mạng trễ 80 ms, trung bình 5 trang (Tồn kho, Nhà cung cấp, Đơn mua, Tài chính, Tổng quan). Các trang không có trong bảng gần như không đổi về thời gian ở máy chủ.

Trang Két USDC, bước tạo két và thẻ thanh toán của đơn hàng hiện ngay, số dư đọc từ chuỗi đến sau trong thẻ của nó.

## Đã đổi

- Trình duyệt chỉ nhận bộ chữ của ngôn ngữ đang dùng; thư viện kiểm tra dữ liệu (zod) không còn đi kèm mọi trang.
- Trang đã mở được giữ 30 giây trong trình duyệt. Mỗi thay đổi từ trình duyệt đó xóa hết phần đã giữ. Thay đổi của người khác có thể hiện chậm tối đa 30 giây khi quay lại một trang; máy chủ vẫn kiểm tra phiên bản trước mỗi lần ghi.
- Link chỉ tải trước trang mà con trỏ dừng lại. Không còn trang khung xám; thanh mảnh trên cùng cho biết trang mới đang tới.
- Một trang chỉ đọc mỗi bản ghi chung (cửa hàng, két, ví, ngân sách, lần dự báo cuối) một lần. Các phần không phụ thuộc nhau chạy cùng lúc.
- Tải hóa đơn: lượt tải không còn bị hủy khi React gỡ và gắn lại effect lúc trang khởi động. Nguyên nhân suy ra từ ghi chú lỗi của GitHub; chưa tái hiện được trên máy này.
- Một nút bấm trước khi mã của trang chạy xong không còn bị mất: cú bấm được nhớ và thực hiện khi trang sẵn sàng. Bài thử mới trong `m0.spec.ts` hỏng khi tắt bản sửa và qua khi bật.
- Xóa mã, kiểu, thư viện và hai ảnh không còn ai dùng; gộp hai thành phần tự tải lại thành một.

## Kiểm tra

| Kiểm tra | Kết quả |
|---|---|
| Lint, kiểm tra kiểu, bản dựng | Đạt |
| Bài thử đơn vị và máy chủ | 699 qua, 0 lỗi, 2 bỏ qua |
| Trình duyệt, toàn bộ | 104/104 qua |
| Thanh toán trên chuỗi cục bộ (Anvil, SYNTHETIC) | 2/2 qua |

## Còn hạn chế

- Trước lần chạy cuối, bài "thêm và sửa sản phẩm" (`m0.spec.ts`) hỏng một lần: máy chủ không có dấu vết nào của lệnh lưu. Hơn 30 lần chạy lại đều qua (máy bận, bộ đệm trống, đúng thứ tự cũ), nên chưa biết nguyên nhân.
- Bản sửa tải hóa đơn chỉ được xác nhận khi GitHub chạy lại các bài thử.
- Chưa đo trên stockai.fun và trên điện thoại thật.
