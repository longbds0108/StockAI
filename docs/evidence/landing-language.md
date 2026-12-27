# Trang chủ mới và một ngôn ngữ xuyên suốt (27/12/2026)

Bản hiện tại ghép giao diện cũ (vệt sáng cam, dashboard nghiêng, khung Agent flow) với phần mới (ảnh kho, nhãn kệ, hai ngôn ngữ, bản điện thoại), theo yêu cầu của chủ dự án.

Branch `feat/landing-warehouse`, xuất phát từ `2f36b91`. Chạy trên máy cá nhân, dữ liệu SYNTHETIC. Chưa triển khai. Hợp đồng, thanh toán và cơ sở dữ liệu không đổi, không có giao dịch nào được gửi.

## Lỗi ngôn ngữ

Biểu mẫu tạo cửa hàng chỉ lưu ngôn ngữ vào cửa hàng (`stores.locale`). Màn hình lại ưu tiên cookie `stockai_lang` của trình duyệt, và biểu mẫu không cập nhật cookie này. Máy từng chọn tiếng Việt thì cửa hàng tạo bằng tiếng Anh vẫn hiện tiếng Việt. Đã tái hiện bằng bài thử trước khi sửa. Nay mọi trang đọc một nguồn: lựa chọn của người dùng, rồi ngôn ngữ đã lưu với cửa hàng, rồi tiếng Anh.

## Kết quả kiểm tra

| Kiểm tra | Kết quả |
|---|---|
| Lint, kiểm tra kiểu, bản dựng | Đạt |
| Bài thử đơn vị và máy chủ | 684 qua, 0 lỗi, 2 bỏ qua |
| Trình duyệt, lượt chạy tổng | 72/75 qua. 3 lỗi đều do bài thử (2 bài đo bề ngang khi màn hình đang co lại, 1 bài tìm thấy hai nút ngôn ngữ); đã sửa bài thử, chạy lại riêng 3 bài: đều qua. Không chạy lại cả 75 bài |
| Hai ngôn ngữ, từ trang chủ đến tổng quan | Đạt ở EN và VI: 14 trang trong ứng dụng, tải lại, đăng xuất, đăng nhập trên máy mới |
| Trang chủ ở 375, 768, 1440 px, EN và VI | Không tràn ngang, mọi nút từ 44 px; ở 375 px trang cao dưới 7.000 px |
| Tương phản chữ trên ảnh, 375 đến 1920 px | Thấp nhất 7,7:1 |
| Luồng thanh toán trên chuỗi cục bộ, hợp đồng | Không chạy lại |

## Giới hạn

- Máy mới chưa chọn ngôn ngữ thì dùng ngôn ngữ của cửa hàng, vì lựa chọn riêng của từng người chỉ lưu trên thiết bị.
- Chưa thử trên điện thoại thật.
- Chưa có nội dung Quyền riêng tư và Điều khoản, nên chưa có liên kết.
- Nguồn và giấy phép ảnh: `apps/web/public/images/warehouse/CREDITS.md`. Ảnh đếm hàng và ảnh kệ trứng còn thấy nhãn hàng nhỏ.
