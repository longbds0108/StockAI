# Đưa StockAI lên Arc Testnet: việc của chủ dự án

Dành cho chủ dự án. Chỉ dùng **USDC thử nghiệm**, chuỗi 5042002. Lý do kỹ thuật và cách xử lý sự cố nằm trong [deployment.md](deployment.md#5-arc-testnet-payments).

**Không gửi mật khẩu, API key, 12 từ khôi phục hay chuỗi kết nối qua chat.** Các script hỏi trực tiếp trên máy và không hiện lại.

## 1. Thông số đã xác nhận

Đọc từ mạng thật ngày 2026-12-25, chỉ đọc, không gửi giao dịch.

| Thông số | Giá trị |
|---|---|
| Mạng | Arc **Testnet**, chain ID `5042002` |
| RPC | `https://rpc.testnet.arc.io` |
| USDC | `0x3600000000000000000000000000000000000000`, 6 chữ số thập phân |
| Tài khoản deploy | `stockai-deployer`, **chưa tạo** (bước A2). Địa chỉ phải được chủ dự án xác nhận trước bước C |
| Phí deploy | Ước tính tối đa **0,58 USDC** thử nghiệm. Ví chỉ được nạp 1 USDC, nên không thể mất quá 1 |
| Hạn mức cố định của mọi két | 2 mỗi đơn, 4 mỗi ngày, 8 trong 30 ngày, khóa tối đa 4 USDC. Không sửa được sau khi deploy |

## 2. Thứ tự làm

Bốn đợt. Dấu ⛔ là chỗ dừng: chỉ làm sau khi chủ dự án duyệt riêng.

### Đợt A. Chuẩn bị, làm một lần, không cần duyệt

Không có giao dịch từ StockAI, không chạm production.

**A1. Chốt hai điều**
- **Tên miền chính thức.** Ví passkey gắn với tên miền này. Đổi về sau thì chỉ mở ví được bằng 12 từ khôi phục.
- **Tranh chấp không có quyết định** (ADR-006, N1). Nếu người phân xử không quyết và hai bên không thỏa thuận, tiền của đơn đó bị khóa mãi, tối đa 4 USDC thử nghiệm. Không sửa được sau khi deploy.

**A2. Tạo các ví.** Mỗi vai trò một ví, không dùng chung.

| Ví | Cách tạo | USDC thử nghiệm cần nạp |
|---|---|---|
| Deploy | `~/.foundry/bin/cast wallet new ~/.foundry/keystores stockai-deployer` rồi tự đặt mật khẩu | 1 |
| Thực thi | `cd ~/Downloads/StorkAi && pnpm --filter @stockai/payment-worker setup:executor` (cần `CIRCLE_API_KEY` trong `.env`) | 1 |
| Người phân xử | Một ví trình duyệt mới | 1 |
| Nhà cung cấp thử nghiệm | Một ví trình duyệt mới nữa | 1 |

Sau lệnh thứ hai, chép file khôi phục trong `.data/circle` ra nơi an toàn ngoài máy.

**A3. Nạp USDC thử nghiệm** cho cả bốn ví một lượt tại https://faucet.circle.com, chọn **Arc Testnet**.

**A4. Circle Console**, theo tên miền ở A1:
- Keys: Client Key giới hạn đúng tên miền đó.
- Modular Wallets, Configurator: đặt tên miền passkey.

**A5. Thử migration trên branch Neon.** Neon Console, Branches, New branch từ `production`, tên `mvp-check`. Nút Connect, tài khoản chủ, tắt "Connection pooling", copy chuỗi, rồi:
```bash
bash ~/Downloads/StorkAi/packages/db/scripts/neon-branch-check.sh
```
Script từ chối nếu nhầm sang production. Mọi dòng phải là `ĐẠT`. Xong thì xóa branch.

**A6. Mô phỏng deploy**, không gửi gì:
```bash
bash ~/Downloads/StorkAi/contracts/scripts/deploy-testnet.sh
```

Gửi lại cho người phát triển: tên miền, câu trả lời về tranh chấp, **ba địa chỉ `0x…`** (deploy, thực thi, người phân xử), và phần chữ in ra ở A5, A6. Không gửi mật khẩu, khóa hay chuỗi kết nối.

### Đợt B. ⛔ Production: database rồi code

```bash
bash ~/Downloads/StorkAi/packages/db/scripts/migrate-neon.sh --production
bash ~/Downloads/StorkAi/packages/db/scripts/setup-payments.sh
```
Migration chỉ thêm bảng và cột, bản đang chạy vẫn dùng được. Lệnh thứ hai tạo vai trò cho payment worker và để chuỗi kết nối vào clipboard: dán ngay vào Railway ở đợt D, hoặc chạy lại lệnh khi cần (chuỗi cũ sẽ hết hiệu lực).

Sau đó merge vào `main` bằng **một commit gộp (squash)**. Vercel tự deploy. Thanh toán vẫn tắt vì `ENABLE_ARC_TESTNET` chưa bật.

### Đợt C. ⛔ Deploy `MerchantVaultFactory`: một giao dịch thật

```bash
bash ~/Downloads/StorkAi/contracts/scripts/deploy-testnet.sh --broadcast
```
Script kiểm tra chain ID, in địa chỉ và số dư ví, rồi đợi gõ chữ `deploy`. Địa chỉ hợp đồng được ghi vào `contracts/deployments/arc-testnet.json`. `MerchantVault` không deploy riêng: mỗi cửa hàng tự tạo két từ factory.

### Đợt D. ⛔ Cấu hình, làm chung một lượt

**D1. Railway.** Tạo dịch vụ trống trước, để nó không khởi động khi còn thiếu cấu hình:
```bash
cd ~/Downloads/StorkAi && railway link --project stockai --environment production
railway add --service payment-worker
```

**D2. Điền biến** trong hai dashboard:

| Biến | Railway `payment-worker` | Vercel, Production | Lấy ở đâu | Bí mật? |
|---|---|---|---|---|
| `DATABASE_URL` | có | không đổi | `setup-payments.sh` (đợt B) | **Có** |
| `CIRCLE_API_KEY` | có | **không bao giờ** | `.env` | **Có** |
| `CIRCLE_ENTITY_SECRET` | có | **không bao giờ** | `.env` | **Có** |
| `CIRCLE_EXECUTOR_WALLET_ID` | có | không | `.env` | Không |
| `ARC_EXECUTOR_ADDRESS` | có | có | `.env` | Không |
| `ARC_FACTORY_ADDRESS` | có | có | `contracts/deployments/arc-testnet.json` | Không |
| `ARC_RESOLVER_ADDRESS` | không | có | Ví ở A2 | Không |
| `CIRCLE_CLIENT_KEY` | không | có | Circle Console | Không |
| `ENABLE_ARC_TESTNET` = `true` | đã có trong cấu hình | có | | Không |

**D3. Áp dụng.**
```bash
npm install --no-save railway@3.26.0
railway config plan      # không được có dòng xóa nào
railway config apply
```
Trên Vercel bấm Redeploy.

**D4. R2** không cần đổi. Chỉ khi đổi tên miền thì sửa `AllowedOrigins` trong CORS của bucket, và `APP_URL` trên Vercel.

**D5. Kiểm tra:** log Railway có `payments.start`; `/api/health/ready` trả về `ready`; `bash packages/db/scripts/check-production.sh` đạt.

## 3. Golden Arc Testnet Demo

Theo mục 12.1 của đặc tả. Cửa hàng mới, tên có chữ `(SYNTHETIC)`. Sau bước 1, nạp **10 USDC** thử nghiệm từ faucet vào địa chỉ ví chủ hiện trên trang (nếu faucet cho ít hơn thì xin thêm). Phí của ví này do Circle tài trợ trên testnet. ⛔ Mỗi giao dịch được chủ dự án duyệt riêng, sau khi app hiện số tiền và người nhận. "Két" là số dư khả dụng, "Khóa" là tiền đang giữ cho đơn.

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
