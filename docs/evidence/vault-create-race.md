# Trang web và payment worker cùng ghi một kết quả (01/01/2027)

Tách từ `main` ở `6aa663f`. Mọi kiểm tra dưới đây chạy trên chuỗi khối ở máy cá nhân, không phải Arc Testnet. Không có migration, không đổi contract, không đổi quyền database.

## Lỗi 1: hai bên cùng ghi một két mới

CI trên `main` (lượt chạy 53008791011) đỏ ở bước tạo két. Trang và worker đều thấy chưa có két rồi cùng ghi; bên sau vướng `chain_vaults_store_id_key`, trang báo lỗi dù két đã tạo xong. Tái hiện được; trace của CI chưa đọc được (cần đăng nhập GitHub) nên đây là nguyên nhân rất có thể, chưa khẳng định cho đúng lượt đó.

Sửa: `ON CONFLICT DO NOTHING`, đọc lại trong cùng transaction, chỉ `CONFIRMED` khi khớp cả cửa hàng và địa chỉ. Trước đây cửa hàng đã có két khác vẫn được ghi `CONFIRMED`; giờ là `NEEDS_REVIEW`, két thuộc cửa hàng khác cũng vậy.

`apps/web/test/vault-race.test.ts`, 7 bài, dùng quyền thật của `stockai_web` và `stockai_payments`. Code cũ: 6 hỏng, 1 đạt. Code mới: 7 đạt.

## Lỗi 2: báo "Đã xong" nhưng trang còn cũ

Tìm ra khi chạy `pnpm test:e2e:arc` 10 lần với riêng bản sửa 1: **8 lần đạt, 2 lần hỏng** (bước cho phép ví nhà cung cấp, bước yêu cầu phân xử). Trace: máy chủ trả `CONFIRMED`, trang đọc lại một lần và nhận số liệu cũ. Worker đã xác nhận thao tác nhưng chưa chép két; trang thấy thao tác đã xong nên bỏ qua việc chép.

Sửa: xem ADR-006 mục 7. `apps/web/test/vault-copy.test.ts`, 11 bài, thứ tự "worker xác nhận, chưa chép, web hỏi lại" cố định trong code: tạo két, nạp (hai bước), rút, đổi hạn mức, cho phép ví nhà cung cấp, đóng băng và mở lại, cho phép đơn, yêu cầu phân xử; RPC lỗi; chép quá lâu; không gọi RPC khi đã đủ mới; quyền và giới hạn tần suất. Code cũ: 10 hỏng, 1 đạt (ba bài đầu hỏng trực tiếp vì két còn cũ, một phần các bài sau hỏng theo). Code mới: 11 đạt.

Trên trình duyệt (`dispute.spec.ts`): giữ khóa dòng két để không ai chép được, trang nói giao dịch đã xong và số liệu đang cập nhật, kể cả khi sang trang khác; mở khóa thì trang tự đúng, không ai tải lại.

## Kết quả

Trên `8e3f6ae`, ngày 01/01/2027, máy cá nhân:

- `pnpm test:e2e:arc` 20 lần liên tiếp: **20 đạt, 0 hỏng** (mỗi lần 2 bài, 257 đến 292 giây). Không thêm retry hay timeout.
- `pnpm test:e2e`: 115 đạt, 0 hỏng.
- `pnpm lint`, `pnpm typecheck`, `pnpm build` đạt.
- `pnpm test` lần đầu: 753 đạt, 0 hỏng, 2 bỏ qua (đo tốc độ). Chạy lại sau 20 lần trên: **4 hỏng** trong `chain.test.ts`.

Nguyên nhân 4 bài hỏng: lỗi của bài test mới, không phải của code thanh toán. `vault-copy.test.ts` để lại một việc trả tiền chưa xong trong database test, trỏ tới chuỗi khối đã tắt. Vitest đổi thứ tự tệp theo thời gian chạy lần trước; khi tệp này chạy trước, worker giả lập trong `chain.test.ts` lấy phải việc đó và hết lượt thử. Ép thứ tự này thì hỏng đúng 4 bài ấy. Giờ `vault-copy.test.ts` tự xóa việc của nó; `chain.test.ts` giữ nguyên. Ba thứ tự khác nhau của ba tệp về két: mỗi lần 36 đạt.

Sau bản sửa test đó, chạy lại: lint, typecheck, build đạt; `pnpm test` 753 đạt, 0 hỏng, 2 bỏ qua. Không chạy lại hai bộ trình duyệt vì chỉ một tệp test Vitest thay đổi.

## Giới hạn đã biết

- Hai bên là hai kết nối database trong cùng một tiến trình Node, không phải hai tiến trình của hệ điều hành. PostgreSQL xử lý như nhau.
- Người không có quyền quản lý két không thấy dòng "đang cập nhật"; trang của họ đúng khi worker chép xong và họ mở lại.
- Chưa thử trên Arc Testnet và stockai.fun.
