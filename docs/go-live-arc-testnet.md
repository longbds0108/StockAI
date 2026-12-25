# Đưa StockAI lên Arc Testnet: việc của chủ dự án

Dành cho chủ dự án. Chỉ dùng **USDC thử nghiệm**, chuỗi 5042002. Lý do kỹ thuật và cách xử lý sự cố nằm trong [deployment.md](deployment.md#5-arc-testnet-payments).

**Không gửi mật khẩu, API key, 12 từ khôi phục hay chuỗi kết nối qua chat.** Các script hỏi trực tiếp trên máy và không hiện lại.

## 1. Cần có trước

| Thứ cần có | Lấy ở đâu | Dán vào đâu | Bí mật? |
|---|---|---|---|
| Chuỗi kết nối tài khoản chủ, của **branch thử** và của production | Neon Console, nút Connect (tắt "Connection pooling") | Script hỏi trên máy | **Có** |
| Circle **API key** loại Testnet (`TEST_API_KEY:…`) | Circle Console, Keys | `.env` trên máy, sau đó Railway `payment-worker` | **Có** |
| Circle **Client Key**, giới hạn đúng tên miền | Circle Console, Keys | Vercel, Production | Không |
| Tên miền passkey | Circle Console, Modular Wallets, Configurator | Tại Circle | Không |
| Ví deploy `stockai-deployer` | Tạo bằng lệnh ở bước 4 | Ở lại trên máy, có mật khẩu | **Có** |
| Ví người phân xử | Một ví trình duyệt riêng, không phải ví của chủ, nhà cung cấp hay ví thực thi | Chỉ địa chỉ `0x…`, trên Vercel | Địa chỉ: không |
| Ví nhà cung cấp thử nghiệm | Một ví trình duyệt riêng nữa | Tự kết nối qua liên kết trong app | Địa chỉ: không |

USDC thử nghiệm lấy ở https://faucet.circle.com, chọn **Arc Testnet**:

| Ví | Cần | Để làm gì |
|---|---|---|
| Deploy | 1 | Phí của một giao dịch. Ước tính 2026-12-25: tối đa 0,58 |
| Thực thi (Circle) | 1 | Phí mỗi lần khóa tiền cho đơn |
| Chủ cửa hàng | 10 | Tiền nạp vào két. Phí của ví này do Circle tài trợ trên testnet |
| Nhà cung cấp, người phân xử | 1 mỗi ví | Phí khi họ xác nhận, giao hàng, quyết định |

## 2. Thứ tự làm

Dấu ⛔ là chỗ dừng: chỉ làm sau khi chủ dự án duyệt riêng bước đó.

1. **CI xanh** trên nhánh `feat/p0-completion`.
2. **Thử migration trên branch Neon.** Neon Console, Branches, New branch từ `production`, đặt tên `mvp-check`. Copy chuỗi kết nối của branch, rồi:
   ```bash
   bash ~/Downloads/StorkAi/packages/db/scripts/neon-branch-check.sh
   ```
   Script từ chối nếu nhầm sang production. Phải thấy mọi dòng `ĐẠT`. Xong thì xóa branch.
3. ⛔ **Migration production**, rồi tạo vai trò cho payment worker:
   ```bash
   bash ~/Downloads/StorkAi/packages/db/scripts/migrate-neon.sh --production
   bash ~/Downloads/StorkAi/packages/db/scripts/setup-payments.sh
   ```
   Migration chỉ thêm bảng và cột, bản đang chạy vẫn dùng được. Lệnh thứ hai để chuỗi kết nối vào clipboard cho bước 7.
   ⛔ Sau đó mới **merge vào `main`**: Vercel tự deploy bản mới. Thanh toán vẫn tắt vì `ENABLE_ARC_TESTNET` chưa bật.
4. **Mô phỏng deploy**, không gửi gì:
   ```bash
   ~/.foundry/bin/cast wallet new ~/.foundry/keystores stockai-deployer
   bash ~/Downloads/StorkAi/contracts/scripts/deploy-testnet.sh
   ```
5. ⛔ **Deploy `MerchantVaultFactory`**: một giao dịch thật.
   ```bash
   bash ~/Downloads/StorkAi/contracts/scripts/deploy-testnet.sh --broadcast
   ```
   Hạn mức cố định 2 / 4 / 8 / 4 USDC, không sửa được sau đó. `MerchantVault` không deploy riêng: mỗi cửa hàng tự tạo két từ factory. Địa chỉ được ghi vào `contracts/deployments/arc-testnet.json`.
6. **Tạo ví thực thi ở Circle**, không có giao dịch:
   ```bash
   cd ~/Downloads/StorkAi && pnpm --filter @stockai/payment-worker setup:executor
   ```
   Chép file khôi phục trong `.data/circle` ra nơi an toàn ngoài máy, rồi gửi 1 USDC thử nghiệm tới địa chỉ vừa in ra.
7. **Railway, dịch vụ `payment-worker`.** Tạo dịch vụ trống trước, để nó không khởi động khi còn thiếu cấu hình:
   ```bash
   railway add --service payment-worker
   ```
   Trong dashboard, điền `DATABASE_URL` (bước 3), `ARC_FACTORY_ADDRESS`, `ARC_EXECUTOR_ADDRESS`, `CIRCLE_API_KEY`, `CIRCLE_ENTITY_SECRET`, `CIRCLE_EXECUTOR_WALLET_ID` (đều nằm trong `.env` sau bước 6, trừ địa chỉ factory). Xem trước rồi ⛔ áp dụng:
   ```bash
   npm install --no-save railway@3.26.0
   railway config plan      # không được có dòng xóa nào
   railway config apply
   ```
   Log phải có `payments.start`.
8. **Vercel, Production:** `CIRCLE_CLIENT_KEY`, `ARC_FACTORY_ADDRESS`, `ARC_EXECUTOR_ADDRESS`, `ARC_RESOLVER_ADDRESS`, `ENABLE_ARC_TESTNET=true`, rồi Redeploy. **Tên miền chính thức phải được chốt trước bước này**: ví passkey gắn với `APP_URL`.
9. **R2:** không cần đổi gì. Chỉ khi đổi tên miền thì sửa `AllowedOrigins` trong CORS của bucket.
10. **Kiểm tra:** `bash packages/db/scripts/check-production.sh`, và `/api/health/ready` trả về `ready`.

## 3. Golden Arc Testnet Demo

Theo mục 12.1 của đặc tả. Cửa hàng mới, tên có chữ `(SYNTHETIC)`. ⛔ Mỗi giao dịch được chủ dự án duyệt riêng, sau khi app hiện số tiền và người nhận. "Két" là số dư khả dụng, "Khóa" là tiền đang giữ cho đơn.

| # | Ai | Làm gì | Phải thấy | Két | Khóa |
|---|---|---|---|---|---|
| 1 | Chủ | Trang Két: Tạo ví bằng passkey, ghi 12 từ, Thử khôi phục ngay | "Khôi phục hoạt động" | – | – |
| 2 | Chủ | Tạo két | Địa chỉ két, có liên kết explorer | 0 | 0 |
| 3 | Chủ | Nạp tiền: **10** | | 10 | 0 |
| 4 | Chủ | Đổi hạn mức: đơn **2**, ngày **4**, 30 ngày **8**, khóa **4** | Hạn mức mới hiện trên trang | 10 | 0 |
| 5 | NCC, chủ | Yêu cầu ví, NCC ký tin nhắn, chủ gọi điện kiểm tra địa chỉ rồi bấm Cho phép | "Két cho phép" | 10 | 0 |
| 6 | Chủ, NCC | Đơn A: 4 sản phẩm × 0,25 = **1 USDC**. Duyệt, NCC xác nhận qua liên kết | Đơn đã thống nhất | 10 | 0 |
| 7 | Chủ | Uỷ quyền trả tiền | Đúng 1,00 USDC và đúng địa chỉ NCC | 10 | 0 |
| 8 | Ví thực thi | Tự gọi `fundOrder`, không cần bấm gì | "Tiền đã khoá", đúng **một** lần | 9 | 1 |
| 9 | NCC | Xác nhận trên chuỗi, Báo đã giao đi trên chuỗi | "Đang giao" | 9 | 1 |
| 10 | Chủ | Ghi nhận hàng nhập: 4 | Tồn kho +4. **Chưa trả tiền** | 9 | 1 |
| 11 | Chủ | Nhận hàng và trả tiền | "Đã trả nhà cung cấp". NCC +1 | 9 | 0 |
| 12 | Chủ | Đối chiếu với chuỗi | "Không có khác biệt" | 9 | 0 |

**Tình huống xấu**, cùng ngày. Tiền hoàn lại không trả lại hạn mức ngày: 1 + 0,5 + 1 = 2,5 trong 4 USDC.

| # | Làm gì | Phải thấy | Két | Khóa |
|---|---|---|---|---|
| 13 | Uỷ quyền một đơn **trên 2 USDC** | App từ chối trước khi ký: vượt hạn mức một đơn | 9 | 0 |
| 14 | Uỷ quyền đơn của NCC **chưa được cho phép** | App từ chối trước khi ký | 9 | 0 |
| 15 | Đơn B 0,5 USDC đã khóa, NCC bấm Từ chối trên chuỗi | "Đã trả lại vào két" | 9 | 0 |
| 16 | Đơn C 1 USDC, giao thiếu 6/10: Mở tranh chấp, Đưa tranh chấp lên chuỗi, người phân xử trả NCC 0,6 | "Đã chia cho hai bên". NCC +0,6 | 8,4 | 0 |
| 17 | Đóng băng, rồi uỷ quyền đơn mới | App từ chối: két đang đóng băng | 8,4 | 0 |
| 18 | Rút tiền khi đang đóng băng | Chủ vẫn rút được | theo số rút | 0 |

**Không thử được nhanh trên mạng thật:** hoàn tiền khi quá hạn phải chờ hạn thật, ít nhất 1 giờ. Trường hợp này, gọi `fundOrder` hai lần, đơn đã thu hồi và người lạ gọi hợp đồng đã đạt trong test Foundry (chuỗi trên máy và CI). Nếu không chờ, báo cáo ghi "chưa kiểm chứng trên Arc Testnet".

**Bằng chứng:** `pnpm proof <địa chỉ két>` đọc sự kiện từ mạng công khai và ghi `docs/evidence/arc-proof.json`. Không có giao dịch thật thì không có dòng nào trong file.

## 4. Khi có gì bất thường

Dừng, không ký lại. Trang Két, bấm Đóng băng: đơn mới không được trả, tiền vẫn rút được. Tắt dịch vụ `payment-worker` nếu nghi lộ khóa. Sau đó xem bảng "When something is wrong" trong [deployment.md](deployment.md#5-arc-testnet-payments).
