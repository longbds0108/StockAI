# Sửa lỗi bảo mật (31/12/2026)

Nhánh `fix/security-review`, tách từ `2c07bd0`. Chưa push, chưa deploy, chưa chạy migration lên database thật.

| Lỗi | Commit | Test mới | Trên code cũ |
|---|---|---|---|
| Nhân viên tạo được link của nhà cung cấp | `6907b6e` | 1 bài ở `permissions.test.ts`, 3 bài ở `supplier-link-permissions.test.ts` | 2 trong 3 bài của file mới hỏng |
| Người lạ khóa được đăng nhập của người khác | `73a4a69` | `device-cookie.test.ts`, 7 bài | 6 hỏng |
| Link trọng tài không hết hạn, không thu hồi được | `44a02c8` | `resolver-link.test.ts`, 7 bài | 6 hỏng |
| Địa chỉ RPC của máy chủ lộ ra trang công khai | `1fb3be8` | 1 bài ở `chain.test.ts`, 4 địa chỉ | hỏng |
| Chưa có Content-Security-Policy | `74beb2c` | `csp.test.ts` 3 bài, `e2e/csp.spec.ts` | 2 trong 3 bài hỏng, bài e2e hỏng |
| Gói có lỗ hổng, GitHub Actions chưa ghim | `5685915` | không có, dùng `pnpm audit --prod` | 7 cảnh báo, còn 2 |

## Kết quả

| Lệnh | Kết quả |
|---|---|
| `pnpm lint`, `pnpm typecheck`, `pnpm build` | đạt, chạy tại `5685915` |
| `pnpm test`, lần 1 | 723 đạt, 1 hỏng, 2 bỏ qua |
| `pnpm test`, lần 2, sau khi sửa bài hỏng | 724 đạt, 0 hỏng, 2 bỏ qua |
| `pnpm test:e2e` | 114 đạt, 0 hỏng |
| `pnpm test:e2e:arc` (chuỗi trên máy cá nhân, không phải Arc Testnet) | 2 đạt, 0 hỏng |
| Diễn tập migration và rollback trên database tạm | đạt |

- Bài hỏng ở lần 1 là `inferred-sales.test.ts`. Các bài test dùng chung một hàng đợi, bài này chỉ xử lý 50 việc nên có thể không tới lượt cửa hàng của nó. Xếp sẵn 55 việc khác thì hỏng đúng như vậy; nâng giới hạn lên 500 như các bài khác thì đạt. Phần kiểm tra kết quả giữ nguyên. Sau đó chỉ chạy lại lint và typecheck của web cùng `pnpm test`.
- 2 bài bỏ qua là bài đo tốc độ (`finance-perf`, `contention`), chỉ chạy khi bật riêng.
- Không chạy `forge test`: contract không đổi.

## Giới hạn còn lại

- Migration `20261231090000_resolver_links` phải chạy trên database thật **trước** khi đưa bản này lên. Link trọng tài kiểu cũ ngừng hoạt động khi bản mới lên.
- Link nhà cung cấp mà nhân viên đã tạo trước đây vẫn dùng được tới khi hết hạn (tối đa 7 ngày) hoặc bị thu hồi.
- Đăng nhập: xem phần hạn chế ở ADR-009 §2.1.
- CSP mới báo, chưa chặn. Việc cần làm trước khi bật chặn ở ADR-011.
- `pnpm audit --prod` còn 2: `uuid` (moderate, trong SDK của Circle, bản sửa là major) và `@simplewebauthn/server` (low, qua Auth.js, ứng dụng không dùng passkey).
- Lỗi RPC ghi trong nhật ký máy chủ có thể chứa địa chỉ RPC. Bộ lọc nhật ký chưa chắc che được key nằm trong đường dẫn. Chưa sửa.
- Chưa thử với Google thật, Circle thật, R2 thật, tiện ích ví, Safari và Firefox. File CI đã ghim chưa chạy trên GitHub.
