# CSP: nonce cho script (01/01/2027)

Nhánh `fix/csp-enforce`, tách từ `main` tại `6aa663f`. Vẫn là **Report-Only**: trình duyệt chỉ báo, không chặn. Thiết kế ở [ADR-011](../decisions/ADR-011-content-security-policy.md) mục 4.

## Test

| Bài | Code cũ | Code mới |
|---|---|---|
| `test/csp.test.ts`, 7 bài | 4 hỏng | 7 đạt |
| `e2e/csp.spec.ts`: mỗi trang có nonce riêng, mọi script inline mang đúng nonce | hỏng | đạt |
| `e2e/csp.spec.ts`: script inline bị chèn thì bị báo, script của trang thì không | hỏng | đạt |
| `e2e/csp.spec.ts`: các trang, ảnh 3D, đăng nhập, tải ảnh lên không có vi phạm | đạt | đạt |

Bản cũ của `csp.test.ts` đòi `script-src` có `'unsafe-inline'`; giờ đòi nonce, tức là chặt hơn. Các phần kiểm tra khác giữ nguyên.

Bản build thật (`next start`) mở bằng Chrome: trang chủ, đăng nhập, hướng dẫn, nhà cung cấp, trọng tài, trang không tồn tại, 7 trang trong app và 5 lần bấm link trong app: không có vi phạm.

Cả bộ, trên máy cá nhân: `pnpm lint`, `pnpm typecheck`, `pnpm build` đạt; `pnpm test` 739 đạt, 0 hỏng, 2 bỏ qua (đo tốc độ); `pnpm test:e2e` 119 đạt, 0 hỏng. `pnpm test:e2e:arc` 2 đạt, 0 hỏng (chuỗi khối giả lập trên máy).

CI trên `main` ở `6aa663f` (lượt chạy 53008791011) đỏ ở `pnpm test:e2e:arc`, bước tạo két. Nhánh này không sửa việc đó, nên CI của PR cũng có thể gặp. Tái hiện được trên máy: khi trang web và worker thanh toán cùng ghi một két mới, bên ghi sau bị lỗi trùng `chain_vaults_store_id_key`, trang báo lỗi dù két đã tạo xong. Rất có thể đó là nguyên nhân của lượt đỏ, nhưng chưa xem được trace của CI để khẳng định.

## Thời gian phản hồi

Hai bản build chạy cạnh nhau trên một máy Mac, cùng database thử, 250 lần mỗi trang, xen kẽ. Số là trung vị tới byte đầu tiên, của hai lượt đo.

| Trang | Trước (ms) | Sau (ms) | Thêm (ms) |
|---|---|---|---|
| `/` | 7,53 / 7,30 | 7,71 / 7,22 | 0,17 / -0,08 |
| `/login` | 2,87 / 2,64 | 3,13 / 2,90 | 0,26 / 0,26 |
| `/docs` | 3,78 / 3,72 | 3,94 / 3,91 | 0,16 / 0,19 |
| `/supplier` | 2,25 / 2,13 | 2,45 / 2,35 | 0,20 / 0,22 |
| `/app/dashboard` | 13,51 / 13,32 | 14,36 / 13,80 | 0,85 / 0,48 |
| `/app/products` | 6,10 / 5,91 | 6,37 / 6,19 | 0,27 / 0,28 |

Mỗi trang nặng thêm khoảng 0,7 đến 1,1 KB trước khi nén. Bấm link trong app không đi qua proxy.

**Chưa đo được trên Vercel.** Ở đó proxy chạy ở một bước riêng trước trang, nên số thật có thể lớn hơn. Cần đo stockai.fun ngay trước và sau khi phát hành.

## Trang tĩnh và bộ nhớ đệm

**Không trang nào đổi từ tĩnh sang động, không trang nào mất cache.** So hai bản build: cùng danh sách đường dẫn, cùng loại. Trước đó mọi trang đã được tạo theo từng lượt xem (layout đọc cookie ngôn ngữ), và stockai.fun đã trả `cache-control: private, no-cache, no-store`, `x-vercel-cache: MISS` cho `/`, `/login`, `/docs`, `/supplier`, `/resolver`.

Chỉ hai thứ được tạo sẵn lúc build, trước và sau như nhau: `/icon.svg` và `/_global-error`, trang lỗi cuối cùng của Next. Trang lỗi này không có nonce nên script của nó sẽ bị báo.

## Các bước thử tay

Thử trên stockai.fun **sau khi** nhánh này được phát hành, trên Chrome, Safari và Firefox. Mở Console trước khi thử (Chrome, Firefox: F12; Safari: bật menu Develop trong Settings, Advanced, rồi Option+Command+C) và bật giữ nhật ký khi chuyển trang (Preserve log, Persist logs).

**Đạt** khi thao tác chạy được và Console không có dòng nào chứa `Content Security Policy`. Có dòng như vậy thì chụp lại cả dòng. Dòng có địa chỉ `chrome-extension://`, `moz-extension://` hoặc `safari-web-extension://` là của tiện ích, vẫn chụp nhưng không tính là lỗi. Không chụp mã đăng nhập, mã PIN hay cụm từ khôi phục.

| # | Dịch vụ | Làm gì | Giao dịch? |
|---|---|---|---|
| 1 | Google | Ở `/login` bấm "Tiếp tục với Google", chọn tài khoản, quay lại được app | không |
| 2 | Circle | Két: mở ví chủ cửa hàng, nhập mã trong cửa sổ của Circle, thấy số dư | không |
| 3 | Circle | Chỉ khi bạn muốn: xác nhận một thao tác nhỏ của két trong cửa sổ Circle | có, trên Arc Testnet |
| 4 | R2 | Hóa đơn: tải lên một file PDF hoặc ảnh **lớn hơn 4,5 MB**, thấy tiến trình chạy hết, mở lại xem được. Dùng file không có thông tin thật | không |
| 5 | R2 | Tải một file nhỏ hơn 4,5 MB | không |
| 6 | Ví | Mở link xác nhận ví của nhà cung cấp, kết nối ví, ký tin nhắn. Chỉ ký tin nhắn, không gửi giao dịch | không |
| 7 | Ví | Mở link của trọng tài và kết nối ví. Dừng trước khi quyết định | không |
| 8 | Mọi trang | Trang chủ (chờ nhà kho 3D chạy), Hướng dẫn, đổi ngôn ngữ, bấm qua các mục trong app, đăng xuất | không |

Ví dạng tiện ích có thể không có bản cho Safari. Khi đó ghi "không thử được", đừng ghi là đạt. Nên thử thêm mục 1, 2, 4 trên Safari của iPhone.

## Chưa làm

- Chưa bật chặn thật.
- Địa chỉ R2 vẫn là mẫu `*.r2.cloudflarestorage.com`, chờ chủ dự án chọn (ADR-011 mục 5).
- Chưa thử với Google, Circle, R2, ví thật, Safari và Firefox: các bước ở trên.
- Trang lỗi `/_global-error` của Next không có nonce.
- Trang "không tìm thấy" dưới `/api/`, `/_next/`, `/images/` không có nonce nên có báo vi phạm; chữ và link vẫn dùng được khi không có script.
