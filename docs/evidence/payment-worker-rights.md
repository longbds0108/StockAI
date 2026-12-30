# Đơn đứng ở "Đang giữ tiền" trên stockai.fun (30/12/2026)

**Lỗi.** Hai đơn đã được chủ cửa hàng xác nhận trên Arc Testnet nhưng tiền không được giữ. Nhật ký của payment worker trên Railway: `permission denied for table audit_events`, sau đó `violates check constraint "outbox_jobs_attempts"`.

**Nguyên nhân.**

1. Vai trò database `stockai_payments` được ghi vào `audit_events` nhưng không được đọc. Lệnh `create` của Prisma đòi đọc lại dòng vừa ghi nên bị từ chối. Giao dịch database bị hủy trước khi có yêu cầu nào tới Circle.
2. Việc đã thử đủ số lần làm hỏng câu lệnh lấy việc, nên cả hàng đợi giữ tiền dừng lại.

**Sửa.** Ghi nhật ký bằng `createMany`, không đọc lại. Số lần thử dừng ở mức tối đa. Không đổi quyền, cấu trúc hay dữ liệu của database, không đổi contract.

**Vì sao kiểm thử trước đây không thấy.** Phần worker trong kiểm thử chạy bằng quyền chủ database. Giờ nó chạy bằng đúng quyền trong `roles-payments.sql`. Với quyền đó, mã cũ hỏng 8 bài.

**Kiểm tra** (chuỗi trên máy cá nhân, không phải Arc Testnet): lint và typecheck đạt; unit 700 đạt, 0 hỏng, 2 bỏ qua, gồm 16 bài thanh toán. Chưa chạy lại bộ kiểm thử trình duyệt cho riêng bản sửa này trước khi đưa lên.
