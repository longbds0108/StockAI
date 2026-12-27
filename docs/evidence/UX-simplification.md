# Đơn giản hóa trải nghiệm StockAI: trước và sau

- Ngày: 27/12/2026. Nhánh `feat/p0-completion`, thay đổi trên `63c9573`. Chưa merge vào `main`, chưa deploy.
- Phạm vi: giao diện, câu chữ và cách nối các chức năng đã có. Hợp đồng, worker, cơ sở dữ liệu, trạng thái thanh toán và quyền của từng vai trò **không đổi**.
- Mọi số liệu kiểm thử dưới đây là SYNTHETIC. Luồng thanh toán được thử trên chuỗi cục bộ với Circle mô phỏng, **không phải bằng chứng giao dịch trên Arc Testnet**. Không có giao dịch Arc Testnet nào được gửi trong đợt này.

## 1. Vấn đề khi đi thử với vai chủ cửa hàng

| Vấn đề | Cách sửa |
|---|---|
| Tạo cửa hàng xong gặp trang trống, không biết làm gì trước | Mở thẳng hướng dẫn 5 bước, lần sau làm tiếp từ bước còn thiếu |
| Menu 19 mục | 8 nhóm; trang liên quan nằm thành tab, địa chỉ cũ giữ nguyên |
| Trang tổng quan nhiều số nhưng không nói phải làm gì | "Việc cần làm tiếp theo", mỗi việc mở đúng nơi làm |
| Trang đơn hàng bày mọi khối và nút cùng lúc | Một thẻ "bây giờ": đến lượt ai, vì sao, một nút chính |
| Thiếu két, ví NCC hay hạn mức thì phải tự tìm trang khác | Nút sửa nằm ngay trên đơn hàng |
| Từ kỹ thuật: uỷ quyền, chuỗi, đối chiếu, khoá ký quỹ | Đổi sang từ mua bán; mã giao dịch và địa chỉ nằm trong mục đóng sẵn |

## 2. Số bước

| Việc | Trước | Sau |
|---|---|---|
| Từ gợi ý nhập hàng đến đơn đã duyệt (chủ cửa hàng) | 4 lần bấm, 3 trang | 2 lần bấm, 2 trang |
| Duyệt đơn nháp của chính mình | 2 lần bấm | 1 lần bấm |
| Vượt hạn mức khi giữ tiền | Bấm, bị từ chối, sang trang két, đổi, quay lại | Thấy lý do trước khi bấm, đổi ngay tại đơn |
| Mục trong menu chính | 19 | 8 |
| Trang đơn hàng (điện thoại, đơn có sự cố) | 7.862 điểm ảnh | 4.591 |
| Trang tạo đơn từ gợi ý (điện thoại) | 10.227 | 7.025 |
| Trang nhà cung cấp (điện thoại) | 14.687 | 3.452 |

Độ dài đo trên ảnh chụp cả trang, cùng dữ liệu, trước khi thu gọn thanh các bước trên điện thoại. Có trang dài hơn: tạo cửa hàng (thêm lựa chọn xem cửa hàng mẫu), Ngân sách và két khi chưa có két (thêm hướng dẫn), danh sách đơn (thêm "Bước tiếp theo"), và tổng quan của cửa hàng mẫu (thêm hướng dẫn thử).

**Số lần ký không giảm.** Mỗi việc liên quan đến tiền vẫn cần chủ xác nhận bằng mã email trong cửa sổ Circle. Nạp tiền vẫn là hai lần xác nhận.

## 3. Danh sách thay đổi

1. **Thiết lập 5 bước**: cửa hàng, sản phẩm, ví và két, ngân sách, bắt đầu. Bước két có thể để sau; không tạo trùng ví hay két.
2. **Tổng quan**: việc cần làm, hàng sắp hết, nên nhập gì, đơn đang mở, ngân sách còn lại.
3. **Menu 8 nhóm**, thanh dưới trên điện thoại: Tổng quan, Kho hàng, Dự báo, Đơn nhập, Menu.
4. **Đặt hàng trên một trang**: lý do, số lượng, so sánh nhà cung cấp, tổng tiền, ngân sách, hạn mức, số dư két, rồi duyệt.
5. **Tiến trình đơn 8 bước** và thẻ "bây giờ". Không hiện nút phân xử, hoàn tiền, trả tiền khi chưa đủ điều kiện.
6. **Báo cáo vấn đề**: chọn lý do, mô tả, thêm ảnh, thấy số tiền đang giữ và bước tiếp theo. Khi vấn đề còn mở, trang không có nút trả tiền và máy chủ cũng từ chối.
7. **Cửa hàng mẫu**: mỗi người một cửa hàng riêng gắn nhãn SYNTHETIC, có hàng hóa, doanh số, báo giá, dự báo, hóa đơn mẫu. Hướng dẫn ghi rõ bước nào là mô phỏng, bước nào là giao dịch thử nghiệm thật. Không tự tạo đơn, ví hay giao dịch.
8. **Tiếng Việt và tiếng Anh** được sửa cùng lúc; chỉ dùng USDC.

## 4. Kiểm thử

| Kiểm tra | Kết quả |
|---|---|
| Lint, kiểm tra kiểu, bản dựng | Đạt |
| Kiểm thử máy chủ của web | 434 qua, 0 lỗi, 2 bỏ qua (đo hiệu năng, chỉ chạy khi yêu cầu) |
| Trình duyệt, lượt chạy tổng (máy tính, điện thoại, tiếng Anh) | 65/70 qua. 5 lỗi thuộc 3 bài, đã sửa và chạy lại riêng: đều qua. Không chạy lại cả 70 bài sau khi sửa |
| Luồng thanh toán trên chuỗi cục bộ | 2/2 qua: mua hàng trọn vẹn; từ chối, giao thiếu, phân xử, đóng băng. Lần đầu 1/2, do bài thử bấm đóng nhầm một biểu mẫu |

Cả 5 lỗi của lượt tổng dừng ở chỗ bài thử tìm nội dung tại vị trí cũ. Khi sửa và chạy lại bài tài chính, nó chỉ ra **một thiếu sót thật của giao diện mới**: tổng quan mất "Giá trị tồn kho". Lúc sửa mới thấy thẻ doanh thu cũng mất nhãn báo dữ liệu chưa đủ. Cả hai đã được đưa trở lại.

Kiểm thử của các gói lõi, worker và hợp đồng không chạy lại vì không có dòng nào thay đổi ở đó.

### Bài thử đã sửa

Đổi theo tên nút và vị trí mới: đích sau khi tạo cửa hàng, các mục đóng sẵn phải mở ra, lý do được hỏi trong hộp xác nhận. Ba chỗ giao diện không còn cho bấm thì bài thử gọi thẳng máy chủ để chứng minh vẫn bị từ chối: vượt hạn mức, két đóng băng, trả đủ tiền khi đang có sự cố. Thêm 17 bài thử máy chủ (`test/guided-flow.test.ts`) và 2 bài thử trình duyệt (`e2e/guided.spec.ts`). Không bỏ hay tắt bài nào.

## 5. Giới hạn còn lại

- Chưa có người dùng thật nào thử bản này. "Dễ hiểu hơn" là đánh giá của người làm, cần cho 2 đến 3 chủ cửa hàng dùng thử.
- Ví thật và cửa sổ thật của Circle chưa được chạy lại với giao diện mới.
- Cửa hàng mẫu cần worker dự báo đang chạy thì mới có gợi ý. Bước trả tiền cần một ví thử nghiệm thứ hai để đóng vai nhà cung cấp.
- Các lần bấm trong cửa sổ Circle và phí mạng do Circle và Arc quyết định, StockAI không rút ngắn được.
- Đơn vượt trần cố định 2 USDC không trả qua két thử nghiệm được. Trang đặt hàng báo trước điều này.
- Nếu người phân xử không quyết định, tiền có thể bị giữ lâu. Đây là giới hạn đã biết của hợp đồng testnet, không đổi trong đợt này.

## 6. Đợt 2: đi trọn đường của người mới (27/12/2026)

Thay đổi trên `d6b4342`. Đi từ đăng ký đến đơn đã trả tiền, cả vai chủ cửa hàng và vai nhà cung cấp, 63 màn hình trên điện thoại và 63 trên máy tính. Dữ liệu SYNTHETIC, chuỗi cục bộ, Circle mô phỏng: **không phải bằng chứng trên Arc Testnet**, và không có giao dịch Arc Testnet nào được gửi. Gói lõi, worker, hợp đồng và cơ sở dữ liệu không đổi.

| Vấn đề khi đi thử | Cách sửa |
|---|---|
| Thiết lập xong không biết làm gì để có đơn đầu tiên | Tổng quan dẫn 4 việc: đếm hàng, ghi số bán (không bắt buộc), giá nhà cung cấp, tạo đơn |
| Nhập giá phải qua nhiều biểu mẫu | Một bảng, gõ giá, bấm "Lưu và dùng giá này" |
| Gửi liên kết cho nhà cung cấp phải tự soạn tin | Một lần bấm có sẵn tin nhắn để gửi hoặc sao chép |
| Nhà cung cấp không biết khi nào nên giao, khi nào có tiền | Thanh 4 bước, câu "chưa gửi hàng khi tiền chưa được giữ" |
| Mở liên kết trên trình duyệt không có ví thì không làm gì được | Ba bước hướng dẫn và nút sao chép liên kết |
| Lời từ chối chỉ báo lỗi | Nói rõ cần làm gì tiếp |
| Dễ nhầm cửa hàng mẫu với cửa hàng thật | Dải thông báo trên mọi trang |

Kịch bản dùng thử: [kich-ban-10-phut.md](../kich-ban-10-phut.md). Thời gian trong đó là ước lượng, chưa đo với người thật.

| Kiểm tra | Kết quả |
|---|---|
| Lint, kiểm tra kiểu, bản dựng | Đạt |
| Máy chủ của web | 435 qua, 0 lỗi, 2 bỏ qua (đo hiệu năng) |
| Gói lõi và worker | 245 qua, 0 lỗi |
| Trình duyệt, lượt chạy tổng | 66/70 qua. 4 lỗi thuộc 3 bài, đều do bài thử; đã sửa bài thử và chạy lại riêng: đều qua. Không chạy lại cả 70 bài |
| Luồng thanh toán trên chuỗi cục bộ | 2/2 qua |
| Hợp đồng (Foundry) | Không chạy lại, không có dòng nào đổi. CI của `d6b4342` đạt |

Bài thử đã sửa: đổi theo tên nút và vị trí mới; danh sách trường công khai của liên kết nhà cung cấp có thêm `holdsFirst` (chỉ cho biết cửa hàng có giữ tiền trước hay không). Thêm đường đến đơn đầu tiên ở cả máy chủ và trình duyệt. Không bỏ hay tắt bài nào.
