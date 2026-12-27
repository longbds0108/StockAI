# Trợ lý AI đồng hành (27/12/2026)

Nằm trên branch `feat/upload-dissolve`, xuất phát từ `fb0daec`, chưa commit khi đo. Chạy trên máy cá nhân, dữ liệu SYNTHETIC. Chưa triển khai. Dùng lại trợ lý, API, bước xin đồng ý và quyền `forecast.read` đã có; máy chủ không đổi.

## Kết quả kiểm tra

| Kiểm tra | Kết quả |
|---|---|
| Lint, kiểm tra kiểu, bản dựng | Đạt |
| Bài thử đơn vị và máy chủ | 690 qua, 0 lỗi, 2 bỏ qua |
| Trình duyệt, toàn bộ (máy tính và điện thoại) | 99/99 qua, gồm cả phần tải hóa đơn trong `upload-dissolve.md` |
| Ngôn ngữ của trợ lý, sửa sau lượt chạy trên | 2/2 qua: EN sang VI và VI sang EN (lời chào, nhãn, đồng ý, gợi ý, câu trả lời mẫu). Chạy lại riêng các bài thử về trợ lý, tải hóa đơn và ngôn ngữ |
| Luồng chính trên chuỗi cục bộ | Qua |
| Hợp đồng, các bài thử còn lại trên chuỗi cục bộ | Không chạy lại, không đổi |
| Màn chào ở 1440 px, Chrome, bản dev | 60 khung/giây, khung chậm nhất 17 ms, độ xê dịch bố cục 0 |
| 375, 768, 1440 px | Đã xem bằng ảnh chụp |

## Giới hạn

- Các bài thử dùng câu trả lời mẫu, không gọi DeepSeek thật.
- Câu trả lời đến một lần, không chạy chữ dần. Trạng thái "đang nói" là chuyển động sau khi câu trả lời đã hiện.
- Hội thoại chỉ ở trong bộ nhớ trình duyệt, tải lại trang hoặc đổi ngôn ngữ là bắt đầu lại.
- Chưa đo CPU khi đứng yên. Chưa thử trên điện thoại thật, Safari hoặc Firefox.
- Ứng dụng chưa có chế độ tối.
