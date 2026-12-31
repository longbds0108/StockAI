# Sửa lỗi bảo mật (31/12/2026)

Nhánh `fix/security-review`, tách từ `2c07bd0`. Đã chạy migration trên database thật và phát hành ngày 31/12/2026, xem phần cuối.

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
- Chưa thử với Google thật, Circle thật, R2 thật, tiện ích ví, Safari và Firefox. File CI đã ghim chưa chạy trên GitHub.

## Phần thêm sau, cùng ngày

**Địa chỉ RPC trong nhật ký** (`5bd4e76`). viem in cả địa chỉ RPC khi lỗi, nên key trong đường dẫn vào nhật ký. Giờ nhật ký chỉ giữ tên máy chủ. Các phần của `ARC_RPC_URL` có thể là key được che ở mọi vị trí. Worker thanh toán trước đây cắt thông báo rồi mới che, nên nửa key có thể lọt; giờ che trước, cắt sau. Test dùng key giả: 10 bài ở `log.test.ts` (9 hỏng trên code cũ), 2 bài ở `chain.test.ts` (cả 2 hỏng trên code cũ).

**Đổi ngôn ngữ trong Cài đặt** (`78b37d0`). CI của `2c07bd0` đỏ ở bài này. Tái hiện được: chọn ngôn ngữ khi trang đã hiện nhưng JavaScript chưa tới thì ô chọn hiện "Tiếng Việt" còn trang ở mãi tiếng Anh, vì React chưa nghe lựa chọn đó. Đây là lỗi của ứng dụng, người dùng máy chậm cũng gặp. Giờ lựa chọn được áp dụng khi React sẵn sàng. Bài mới giữ JavaScript lại rồi mới cho tới: hỏng trên code cũ với cùng thông báo như CI. Không đổi timeout, retry hay bài cũ.

**Migration trên một nhánh Neon tạm** (bản sao của production, PostgreSQL 18.7, đã xóa sau khi thử):

| Việc | Kết quả |
|---|---|
| `neon-branch-check.sh`: bản đang chạy, migration, bản đang chạy, hai bản cùng ghi, bản mới, lùi bản, lên lại | đạt cả |
| Dữ liệu cũ trước và sau migration | giống nhau ở mọi bảng |
| `stockai_web` trên `resolver_links` | SELECT, INSERT, UPDATE; DELETE và DROP bị từ chối |
| `stockai_worker`, `stockai_payments` trên `resolver_links` | không có quyền nào |
| Web `2c07bd0` với vai trò `stockai_web`, mở bằng trình duyệt: đăng nhập, tạo cửa hàng và sản phẩm, 17 trang, trang trọng tài | đạt, không có lỗi máy chủ |
| `down.sql`, khôi phục từ nhánh sao lưu, `migrate-neon.sh` | đạt |

Kịch bản diễn tập phải cập nhật trước (`092b2cd`): nó tạo cửa hàng và đơn VND qua ứng dụng, mà ứng dụng chỉ nhận USDC từ ADR-008. Dữ liệu VND cũ giờ được ghi thẳng vào database tạm; các phép so số liệu giữ nguyên. Khi thử web, tính năng Arc Testnet và email được tắt, tệp lưu trên máy.

Chạy lại trên code tại `092b2cd`: `pnpm lint`, `pnpm typecheck`, `pnpm build` đạt; `pnpm test` 735 đạt, 0 hỏng, 2 bỏ qua; `pnpm test:e2e` 115 đạt, 0 hỏng; `pnpm test:e2e:arc` (chuỗi trên máy cá nhân) 2 đạt, 0 hỏng.

## Phát hành (31/12/2026, giờ Việt Nam)

| Việc | Kết quả |
|---|---|
| CI của PR 1 tại `90dd593` | 4 bài đạt; E2E 115 đạt, thanh toán trên chuỗi thử 2 đạt |
| Nhánh sao lưu Neon `backup-20261231`, 22:04 | có, tạo trước migration |
| Migration trên database thật, 22:06 | đã áp dụng; script báo "dữ liệu khác nhau" ở `chain_vaults` và `escrow_orders` |
| Merge vào `main`, 22:11 | web, `worker`, `payment-worker` đều chạy `90dd593` |
| Theo dõi tới 22:30 | 15 lần gọi `/api/health/ready` đều đạt; không có dòng lỗi ở worker; 86 yêu cầu web, không có mã 5xx, một mã 404 (`/robots.txt`) |
| Đối soát két với Arc Testnet, phiên chỉ đọc | 3 két, 4 đơn, không chênh lệch |
| Link nhà cung cấp do STAFF tạo còn hiệu lực | không có; database thật chưa có thành viên STAFF |

**Báo động nhầm của `migrate-neon.sh`.** Worker thanh toán vẫn đọc chuỗi trong lúc migration và ghi lại đã đọc tới đâu. Số dòng của hai bảng, `audit_events` và `chain_events` giống hệt trước và sau; đổi trạng thái đơn thì luôn có thêm dòng ở `audit_events`. Kết luận này dựa trên code và bản ghi, không so từng cột trên database thật. Giờ trên production script bỏ ra đúng 5 cột: `chain_vaults.next_block`, `synced_block`, `synced_at`, `escrow_orders.block_number`, `updated_at`. Số tiền, trạng thái, hạn mức, địa chỉ vẫn được so. Trên nhánh Neon mọi cột vẫn được so.

`neon-guard-test.sh` có thêm 11 bài. PostgreSQL 16.16: 41 đạt, 0 hỏng. PostgreSQL 18.7: 40 đạt, 1 hỏng, là bài xóa cửa hàng cần sao lưu, vì `pg_dump` trên máy là bản 16. Với script cũ, bài "chỉ có cột đồng bộ thay đổi" hỏng đúng như lần chạy thật. Từ nay CI chạy bộ test này trên PostgreSQL 18 với `pg_dump` cùng bản (job "Database script safeguards").

Hạn chế: trong lúc migration, nếu có thanh toán thật hoặc đúng lúc sang ngày mới (UTC), `chain_vaults.state` đổi thật và script vẫn báo khác nhau. Khi đó cần xem lại, không bỏ qua.
