# Giao diện mới của khu làm việc (30/12/2026)

Nằm trên branch `feat/upload-dissolve`, sau `fb4f707`. Đo trên máy cá nhân, bản dựng production, cửa hàng SYNTHETIC. Đây không phải số đo trên stockai.fun.

## Đã đổi

- Một file CSS cho khu làm việc: `apps/web/app/app/workspace.css`, chỉ áp dụng trong `.ws`. Trang chủ công khai, đăng nhập và Hướng dẫn sử dụng không tải file này. Trang chủ chỉ đổi phần nhà kho 3D, ghi ở dưới.
- Màu, logo, favicon và phông chữ giữ nguyên.
- Thanh bên nổi, thanh trên nổi, dấu chọn trượt theo trang đang mở.
- Trang Tổng quan xếp dạng bento: chỉ số chính, đề xuất nhập hàng, xu hướng doanh thu, giá vốn và lợi nhuận gộp, tình trạng tồn kho, bán chạy nhất, ngân sách. Mọi con số lấy từ các hàm máy chủ đã có.
- Chuyển động bằng CSS và React, không thêm thư viện.
- Đóng ngăn hoặc hộp thoại thì tiêu điểm bàn phím quay về nút đã mở nó. Trước đây tiêu điểm bị mất khi ngăn có ô nhập tự được chọn.
- Xe tải StockAI (`components/app/truck`), vẽ bằng SVG và CSS, dùng component logo của app. Xe hiện khi tạo đơn nhập, nhận hàng theo đơn, ghi nhập hoặc xuất kho, ghi số bán trong ngày và nhập kho từ hóa đơn. Xe chỉ rời đi khi máy chủ xác nhận, phanh lại khi có lỗi. "Thử lại" chỉ có khi gửi lại có ích và dùng cùng khóa chống trùng.
- Mở app hoặc tải lại trang: xe chạy qua màn hình 0,9 giây, trang đã sẵn sàng phía sau. Chuyển trang quá 0,6 giây: xe chạy tại chỗ cho tới khi trang mới tới.
- Không đổi file nào ở máy chủ, API, database, contract hoặc gói `packages/*`.

## Số đo

| Đo | Kết quả |
|---|---|
| Lần mở đầu tiên của trang Tổng quan | mọi phần hiện đủ sau khoảng 1,0 giây; số chính xác có sẵn trong HTML |
| Bấm sang trang khác (5 lần) | địa chỉ đổi sau 10–74 ms, một khung hình 33 ms, còn lại dưới 20 ms |
| Cuộn trang Tổng quan | trung bình 16,7 ms mỗi khung hình, không khung hình nào quá 20 ms |
| Lúc xe chạy qua màn hình | CPU bình thường: 0–1 khung hình quá 20 ms trong khoảng 80; CPU chậm 4 lần: 1–3 |
| Xê dịch bố cục (CLS) khi mở | 0 |
| Màn hình 390 px, 26 trang | không trang nào tràn ngang. Lần đo đầu cũng ghi như vậy nhưng sai cách: nó so với bề rộng cửa sổ, vốn tự nở theo trang. Bài kiểm thử trình duyệt đã phát hiện trang chi tiết dự báo tràn 238 px do biểu đồ; đã sửa và đo lại theo đúng 390 px |
| Tương phản chữ, 8 trang | không có chữ nào dưới 4,5:1 (chữ lớn 3:1) trên nền một màu; chữ trên nền chuyển màu không được đo |
| Giảm chuyển động | số và thẻ hiện ngay |

## Nhà kho 3D ở trang chủ

Lỗi: khi mở trang, nhà kho làm cả trang đứng lại. Dựng mô hình và chuẩn bị màu, bóng đổ chạy cùng luồng với cuộn và bấm.

Sửa: toàn bộ mô hình được dựng và vẽ trong một Web Worker trên OffscreenCanvas. Ảnh tĩnh nằm ở đó tới khi mô hình phủ lên. Hình dáng và màu giữ nguyên.

| Đo trên bản production, máy cá nhân | Trước | Sau |
|---|---|---|
| Thời gian trang đứng lại, CPU bình thường | 383–1167 ms | 10 lần mở: 8 lần không có khoảng nào quá 34 ms, 1 lần 83 ms, 1 lần 233 ms (lần mở đầu tiên sau khi bật máy chủ, chưa rõ nguyên nhân) |
| Thời gian trang đứng lại, CPU chậm 4 lần | tới 1500 ms | 2 lần mở: dài nhất 100 ms |

Mô hình ngừng khi cuộn khỏi màn hình và chạy tiếp khi cuộn lại; rời trang thì Worker được đóng. Máy bật giảm chuyển động hoặc không có WebGL chỉ thấy ảnh tĩnh.

## Kiểm tra

| Kiểm tra (30/12/2026, máy cá nhân) | Kết quả |
|---|---|
| `pnpm lint`, `pnpm typecheck`, `pnpm build` | đạt |
| `pnpm test` | 699 đạt, 0 hỏng, 2 bỏ qua |
| `pnpm test:e2e` (máy tính, cỡ điện thoại, tiếng Anh) | 112 đạt, 0 hỏng |
| `pnpm test:e2e:arc` (chuỗi trên máy, không phải Arc Testnet) | 2 đạt, 0 hỏng |

Lượt chạy trình duyệt trước đó có 1 bài hỏng, là lỗi tràn ngang ghi ở trên; lượt này chạy sau khi sửa. Sau đó bản này được ghép với bản sửa payment worker (`payment-worker-rights.md`).

## Giới hạn

- Trạng thái "Đã hủy" của xe tải có sẵn nhưng chưa dùng: không việc nào ở trên hủy được giữa chừng.
- Chưa thử trên điện thoại hoặc máy tính bảng thật, chưa thử Safari và Firefox.
- Không có biểu đồ lợi nhuận theo ngày: máy chủ chỉ trả doanh thu theo ngày. Lợi nhuận gộp hiện ở dạng tổng và tỷ trọng.
- Không có chuông thông báo vì hệ thống chưa có tính năng thông báo.
