# Hộp thoại tải hóa đơn với hiệu ứng tan rã và ghép lại (27/12/2026)

Branch `feat/upload-dissolve`, xuất phát từ `fb0daec`, chưa commit khi đo. Chạy trên máy cá nhân, dữ liệu SYNTHETIC. Chưa triển khai. API, cơ sở dữ liệu, quyền, nơi lưu file và loại file được nhận không đổi.

## Thay đổi hành vi

- Phần trăm là số byte trình duyệt đã gửi (`XMLHttpRequest`). Hình vẽ có thể chậm hơn số này, không bao giờ nhanh hơn. `apiUpload()` dùng chung cho mọi chỗ tải file, nên các chỗ khác cũng gửi bằng cách này.
- Dấu tích và nút Xong chỉ có sau khi máy chủ xác nhận.
- Trang chi tiết chứng từ mở khi bấm Xong. Trước đây trang tự chuyển. Các bài thử cũ có thêm bước bấm Xong; điều kiện kiểm tra giữ nguyên.

## Kết quả kiểm tra

| Kiểm tra | Kết quả |
|---|---|
| Lint, kiểm tra kiểu, bản dựng | Đạt |
| Bài thử đơn vị và máy chủ | 684 qua, 0 lỗi, 2 bỏ qua |
| Trình duyệt, khổ điện thoại: tải lên, chứng từ, bằng chứng giao hàng | 15/15 qua |
| Trình duyệt, khổ máy tính: tải lên | 6/6 qua |
| Trình duyệt, khổ máy tính: chứng từ | 6/6 qua, chạy trước các chỉnh sửa cuối |
| Luồng chính trên chuỗi cục bộ | Qua |
| Các bài thử trình duyệt còn lại, hợp đồng | Không chạy lại |
| 375, 768, 1440 px | Không tràn ngang |

Tốc độ khung hình, Chrome trên máy này, bản dev, file 1,4 MB ở 400 KB/giây (đo trước khi rút thời gian tối thiểu của hiệu ứng từ 1,5 xuống 1,2 giây):

| Khổ | Trung bình | Khung chậm nhất |
|---|---|---|
| 1440 px | 59 khung/giây | 83–100 ms |
| 375 px | 59 khung/giây | 100 ms |
| 375 px, CPU chậm 4 lần | 56 khung/giây | 400 ms |

Mỗi lượt chỉ có một khung trên 34 ms.

## Giới hạn

- Máy chủ chỉ nhận ảnh và PDF. Phần trích khung hình từ video đã thử với một file MP4, nhưng máy chủ từ chối file video.
- PDF hiện hình tờ giấy vẽ sẵn, không phải trang đầu của file.
- Chưa thử trên điện thoại thật, Safari hoặc Firefox. Đường gửi thẳng lên R2 (file trên 4 MB) chỉ thử được nhánh dự phòng trên máy.
