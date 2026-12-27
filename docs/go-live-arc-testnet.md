# Đưa StockAI lên Arc Testnet: việc của chủ dự án

Dành cho chủ dự án. Chỉ dùng **USDC thử nghiệm**, chuỗi 5042002. Lý do kỹ thuật và cách xử lý sự cố nằm trong [deployment.md](deployment.md#5-arc-testnet-payments).

**Không gửi mật khẩu, API key, mã OTP hay chuỗi kết nối qua chat.** Các script hỏi trực tiếp trên máy và không hiện lại.

## 1. Thông số đã xác nhận

Đọc từ mạng thật và từ Circle ngày 2026-12-25. Đợt 2 đã xong cùng ngày: hợp đồng gốc đã nằm trên Arc Testnet. Từ 2026-12-26, ví chủ mở bằng **mã gửi qua email**, không còn passkey và 12 từ khôi phục ([lý do và rủi ro](decisions/ADR-009-email-code-sign-in-and-wallet.md)).

| Thông số | Giá trị |
|---|---|
| Mạng | Arc **Testnet**, chain ID `5042002`, RPC `https://rpc.testnet.arc.io` |
| USDC | `0x3600000000000000000000000000000000000000`, 6 chữ số thập phân |
| Hợp đồng gốc `MerchantVaultFactory` | `0x0bd45A90a94d8D5B68cccc637E07D739571Cb2c1`, đã deploy, phí 0,469821 USDC |
| Tên miền | Demo biệt lập: `localhost`. Bản công khai: `stockai.fun` (từ 27/12/2026; địa chỉ cũ `stockai-bay.vercel.app` chuyển sang đây) |
| Tranh chấp không ai quyết | Tiền của đơn bị khóa vô thời hạn. Chủ dự án chấp nhận **chỉ cho testnet**, không chấp nhận cho mainnet hay tài sản thật |

### Hạn mức có hai lớp

| | Trần cố định | Hạn mức của chủ |
|---|---|---|
| Nằm ở đâu | Ghi cứng trong hợp đồng khi deploy (`ceiling…`, `immutable`) | Trong két (`setPolicy`), chủ đổi trên trang Két |
| Giá trị | 2 mỗi đơn, 4 mỗi ngày, 8 trong 30 ngày, khóa tối đa 4 USDC | Từ trên 0 đến đúng bằng trần. Két mới: **0**, không trả được gì |
| Ai đổi được | **Không ai**, kể cả chủ và người deploy | Chỉ chủ, mỗi lần một xác nhận với Circle |

Chủ **không thể vượt trần**. Hợp đồng từ chối (`InvalidPolicy`) dù lệnh không đi qua app. App chạy thử lệnh trên chuỗi trước khi cho ký, nên lỗi hiện ra trước chữ ký. Test `test_policyBounds` thử từng hạn mức cao hơn trần đúng một phần triệu USDC, cả bốn đều bị từ chối. Mỗi lần khóa tiền, hợp đồng kiểm tra lại hạn mức của chủ.

### Ngân sách phí mạng

Phí = gas × giá. Trong ngày đo, giá từ 20 đến khoảng 440 gwei. Cột "đắt nhất" tính với 450 gwei, cho toàn bộ demo ở mục 3. Faucet cho 20 USDC mỗi địa chỉ mỗi 2 giờ, nên **một lần xin là đủ cho mỗi ví**.

| Ví | Lệnh trong demo | Gas | Đắt nhất (USDC) | Cần có trong ví |
|---|---|---|---|---|
| Deploy | Tạo factory, 1 lần | 5,09 triệu (đã cộng 30%) | 1,02 (trần cứng) | 1,1 |
| Thực thi (Circle) | `fundOrder` × 3 | 174 nghìn mỗi lần | 0,24 | 1 |
| Nhà cung cấp | Xác nhận × 2, giao hàng × 2, từ chối × 1 | 196 nghìn | 0,09 | 1 |
| Người phân xử | Quyết định × 1 | 101 nghìn | 0,05 | 1 |
| Chủ cửa hàng | Tạo két (3,2 triệu gas) và khoảng 13 lệnh nhỏ | khoảng 8 triệu | khoảng 3,6, **ví chủ tự trả** | 10 để nạp két, thêm 4 cho phí |

- Ví chủ là ví thường nên tự trả phí. App kiểm tra số dư trước, thiếu thì báo ngay, không gửi lệnh.
- Ví thực thi hết tiền: đơn đã uỷ quyền nằm chờ, nạp thêm là chạy tiếp. Không trả hai lần.

## 2. Thứ tự làm

Demo chạy trước trong **môi trường biệt lập**: app và payment worker trên máy chủ dự án, database trên máy, còn hợp đồng, Circle và USDC là thật trên Arc Testnet. Production không bị đụng tới cho đến đợt 4. Dấu ⛔ là chỗ dừng: chỉ làm sau khi chủ dự án duyệt riêng.

**Dùng lại:** mọi thứ đã có trong `.env`, ví deploy, ví thực thi, ví nhà cung cấp, ví người phân xử và hợp đồng gốc. Ví passkey tạo ngày 2026-12-24 không dùng nữa; trong ví đó không có tiền.

### Đợt 1. Chuẩn bị

Không có giao dịch từ StockAI, không chạm production. **Các bước 1.2 đến 1.6 đã xong.**

**1.1. Nơi gửi mã OTP của ví.** Circle gửi mã qua hộp thư của chủ dự án, nên cần khai báo một lần:

1. Mở https://myaccount.google.com/apppasswords và tạo mật khẩu ứng dụng tên `StockAI`. Google cho 16 chữ cái. Trang này chỉ có khi tài khoản Google đã bật xác minh 2 bước.
2. Mở https://console.circle.com, chọn **Testnet**, rồi Wallets, User Controlled, Configurator, Authentication Methods, **Email**.
3. Điền: Host `smtp.gmail.com`, Port `587`, Username là địa chỉ Gmail, Password là 16 chữ cái ở bước 1, From là cùng địa chỉ Gmail. Bấm Save.

Mật khẩu ứng dụng chỉ gõ vào trang của Circle. Không đưa vào `.env`, không gửi qua chat.

**1.2. Ví deploy.** Tự đặt mật khẩu và ghi lại:
```bash
~/.foundry/bin/cast wallet new ~/.foundry/keystores stockai-deployer
```

**1.3. Ví thực thi.** Gõ `yes` khi được hỏi:
```bash
cd ~/Downloads/StorkAi && pnpm --filter @stockai/payment-worker setup:executor
```
Chép file trong `.data/circle` ra nơi an toàn ngoài máy.

**1.4. Ví nhà cung cấp và ví người phân xử.** Hai ví khác nhau, trong hai hồ sơ (profile) Chrome khác nhau. Dùng ví thử nghiệm có sẵn cũng được, miễn không phải ví deploy, ví thực thi hay ví chủ, và không giữ tài sản thật.

**1.5. Nạp USDC thử nghiệm** cho cả bốn ví tại https://faucet.circle.com, chọn **Arc Testnet**.

**1.6. Mô phỏng deploy**, không gửi gì:
```bash
bash ~/Downloads/StorkAi/contracts/scripts/deploy-testnet.sh
```

Gửi lại cho người phát triển: **bốn địa chỉ `0x…`** và phần chữ in ra ở 1.6. Không gửi mật khẩu, khóa hay chuỗi kết nối.

### Đợt 2. ⛔ Deploy `MerchantVaultFactory`: một giao dịch thật

```bash
bash ~/Downloads/StorkAi/contracts/scripts/deploy-testnet.sh --broadcast
```
Script kiểm tra chain ID, in địa chỉ và số dư ví, rồi đợi gõ chữ `deploy`. Địa chỉ hợp đồng được ghi vào `contracts/deployments/arc-testnet.json`. `MerchantVault` không deploy riêng: mỗi cửa hàng tự tạo két từ factory.

### Đợt 3. ⛔ Demo biệt lập trên máy

Người phát triển điền `ARC_FACTORY_ADDRESS` và `ARC_RESOLVER_ADDRESS` (công khai) vào `.env`, rồi chạy app và payment worker:
```bash
pnpm dev:web
pnpm --filter @stockai/payment-worker start
```
Chủ dự án mở `http://localhost:3000` và làm theo mục 3. Xong thì lấy bằng chứng, tắt payment worker trên máy.

**Đã xong ngày 2026-12-26:** tạo két, nạp tiền, một đơn trả đủ, một đơn vượt hạn mức bị từ chối, một đơn tranh chấp chia đôi ([bằng chứng](evidence/MVP-FINAL.md#42-on-arc-testnet-2026-12-26)). **Còn lại** trước khi bật thanh toán công khai, trên cùng két đó (đang có 14,50 USDC):

| Lệnh | ⛔ Ai ký | Phải thấy | Két | Khóa |
|---|---|---|---|---|
| Giữ tiền cho đơn này, đơn 0,25 | Chủ, rồi ví thực thi tự khóa | "Tiền đã được giữ" | 14,25 | 0,25 |
| Từ chối và trả lại tiền | NCC | "Đã trả lại vào két" | 14,50 | 0 |
| Đóng băng | Chủ | Uỷ quyền một đơn khác: app từ chối, két đang đóng băng | 14,50 | 0 |
| Rút tiền: 1 | Chủ | Rút được dù đang đóng băng | 13,50 | 0 |
| Mở đóng băng | Chủ | Két hoạt động lại | 13,50 | 0 |
| Kiểm tra thanh toán | Không ai, chỉ đọc | "Khớp hoàn toàn với số liệu trên mạng" | 13,50 | 0 |

### Đợt 4. ⛔ Production: database rồi code, thanh toán vẫn tắt

Neon Console, Branches, New branch từ `production`, tên `mvp-check`. Nút Connect, tài khoản chủ, tắt "Connection pooling", copy chuỗi, rồi thử trước:
```bash
bash ~/Downloads/StorkAi/packages/db/scripts/neon-branch-check.sh
```
Mọi dòng phải là `ĐẠT`. Xóa branch, rồi ⛔ production:
```bash
bash ~/Downloads/StorkAi/packages/db/scripts/migrate-neon.sh --production
```
Migration chỉ thêm bảng và cột, bản đang chạy vẫn dùng được. Sau đó ⛔ merge vào `main` bằng **một commit gộp (squash)**. Vercel tự deploy. Thanh toán vẫn tắt vì `ENABLE_ARC_TESTNET` chưa bật.

**Email đăng nhập, ngay sau khi merge.** Tạo thêm một mật khẩu ứng dụng Gmail riêng, tên `StockAI login`, tại https://myaccount.google.com/apppasswords. Điền vào Vercel, Production: `EMAIL_PROVIDER` = `gmail`, `GMAIL_USER`, `GMAIL_APP_PASSWORD`, rồi Redeploy. **Không thêm trước khi merge:** bản cũ không hiểu giá trị `gmail` và sẽ không khởi động nếu được deploy lại. Trong lúc chưa có email, đăng nhập bằng Google vẫn dùng được. Gmail giới hạn số thư mỗi ngày, đủ cho bản demo.

Kiểm tra: `/api/health/ready` trả về `ready`, đăng nhập được bằng cả Google và mã email, và `bash packages/db/scripts/check-production.sh` đạt.

### Đợt 5. ⛔ Bật thanh toán testnet trên bản công khai

Chỉ sau khi mọi trường hợp ở đợt 3 đạt và đợt 4 chạy ổn.

**5.1. Circle.** Không cần khai báo gì thêm cho tên miền công khai: máy chủ thư đã khai ở 1.1 dùng chung cho mọi tên miền, ví gắn với email chứ không gắn với tên miền.

**5.2. Railway.** Tạo dịch vụ trống trước, để nó không khởi động khi còn thiếu cấu hình, rồi tạo vai trò database (chuỗi kết nối vào clipboard):
```bash
cd ~/Downloads/StorkAi && railway link --project stockai --environment production
railway add --service payment-worker
bash packages/db/scripts/setup-payments.sh
```

**5.3. Điền biến** trong hai dashboard:

| Biến | Railway `payment-worker` | Vercel, Production | Lấy ở đâu | Bí mật? |
|---|---|---|---|---|
| `DATABASE_URL` | có | không đổi | Clipboard, sau `setup-payments.sh` | **Có** |
| `CIRCLE_API_KEY` | có | có | `.env` | **Có** |
| `CIRCLE_ENTITY_SECRET` | có | **không bao giờ** | `.env` | **Có** |
| `CIRCLE_EXECUTOR_WALLET_ID` | có | không | `.env` | Không |
| `ARC_EXECUTOR_ADDRESS` | có | có | `.env` | Không |
| `ARC_FACTORY_ADDRESS` | có | có | `contracts/deployments/arc-testnet.json` | Không |
| `ARC_RESOLVER_ADDRESS` | không | có | Ví ở 1.4 | Không |
| `CIRCLE_APP_ID` | không | có | `.env` | Không |
| `ENABLE_ARC_TESTNET` = `true` | đã có trong cấu hình | có, **thêm cuối cùng**, sau 5.4 | | Không |

**5.4. Áp dụng:**
```bash
npm install --no-save railway@3.26.0
railway config plan      # không được có dòng xóa nào
railway config apply
```
Log Railway phải có `payments.start` và `payments.executor_ready`. Đạt rồi mới thêm `ENABLE_ARC_TESTNET` = `true` trên Vercel và bấm Redeploy. R2 không cần đổi.

**5.5. Kiểm tra:** `/api/health/ready` trả về `ready`. Tắt payment worker trên máy. Database công khai chưa có két nào, nên tạo một cửa hàng mới `(SYNTHETIC)` trên trang công khai và chạy một đơn nhỏ; ⛔ từng giao dịch vẫn cần duyệt.

**Muốn tắt lại:** đổi `ENABLE_ARC_TESTNET` thành `false` trên Vercel, Redeploy, dừng `payment-worker`. Rút tiền khỏi két trước.

## 3. Golden Arc Testnet Demo

Theo mục 12.1 của đặc tả. Cửa hàng mới, tên có chữ `(SYNTHETIC)`. Tải lại trang thì ví đóng, và lần xác nhận sau sẽ hỏi mã mới. ⛔ Mỗi giao dịch được chủ dự án duyệt riêng, sau khi app hiện số tiền và người nhận. "Két" là số dư khả dụng, "Khóa" là tiền đang giữ cho đơn.

| # | Ai | Làm gì | Phải thấy | Két | Khóa |
|---|---|---|---|---|---|
| 1 | Chủ | Trang Ngân sách và két USDC: **Mở ví bằng mã email**, nhập 6 số Circle gửi, bấm xác nhận. Rồi xin faucet cho địa chỉ ví vừa hiện | "Đã tạo", và địa chỉ ví | – | – |
| 2 | Chủ | Tạo két | Địa chỉ két (mục "Chi tiết kỹ thuật và dừng khẩn cấp"), có liên kết explorer | 0 | 0 |
| 3 | Chủ | Nạp tiền: **10**. Xác nhận **hai lần**: cho phép đúng 10, rồi nạp 10 | "Bước 1/2", "Bước 2/2" | 10 | 0 |
| 4 | Chủ | Đặt hạn mức: thử đơn thành **2,01**: phải bị từ chối. Rồi đặt đơn **2**, ngày **4**, 30 ngày **8**, khóa **4** | Báo vượt trần cố định; sau đó hạn mức mới hiện trên trang | 10 | 0 |
| 5 | NCC, chủ | Yêu cầu ví, NCC ký tin nhắn, chủ gọi điện kiểm tra địa chỉ rồi bấm Cho phép | "Két cho phép" | 10 | 0 |
| 6 | Chủ, NCC | Đơn A: 4 sản phẩm × 0,25 = **1 USDC**. Duyệt, NCC xác nhận qua liên kết | Đơn đã thống nhất | 10 | 0 |
| 7 | Chủ | Giữ tiền cho đơn này | Đúng 1,00 USDC và đúng địa chỉ NCC | 10 | 0 |
| 8 | Ví thực thi | Tự gọi `fundOrder`, không cần bấm gì | "Tiền đã được giữ", đúng **một** lần | 9 | 1 |
| 9 | NCC | Nhận đơn và cam kết giao, Báo đã gửi hàng | "Nhà cung cấp đã gửi hàng" | 9 | 1 |
| 10 | Chủ | Ghi nhận hàng nhập: 4 | Tồn kho +4. **Chưa trả tiền** | 9 | 1 |
| 11 | Chủ | Trả tiền cho nhà cung cấp | "Đã trả nhà cung cấp". NCC +1 | 9 | 0 |
| 12 | Chủ | Kiểm tra thanh toán | "Khớp hoàn toàn với số liệu trên mạng" | 9 | 0 |

**Tình huống xấu**, cùng ngày. Tiền hoàn lại không trả lại hạn mức ngày: 1 + 0,5 + 1 = 2,5 trong 4 USDC.

| # | Làm gì | Phải thấy | Két | Khóa |
|---|---|---|---|---|
| 13 | Uỷ quyền một đơn **trên 2 USDC** | App từ chối trước khi ký: vượt hạn mức một đơn | 9 | 0 |
| 14 | Uỷ quyền đơn của NCC **chưa được cho phép** | App từ chối trước khi ký | 9 | 0 |
| 15 | Đơn B 0,5 USDC đã khóa, NCC bấm Từ chối và trả lại tiền | "Đã trả lại vào két" | 9 | 0 |
| 16 | Đơn C 1 USDC, giao thiếu 6/10: Báo cáo vấn đề, Yêu cầu phân xử, người phân xử trả NCC 0,6 | "Đã chia cho hai bên". NCC +0,6 | 8,4 | 0 |
| 17 | Đóng băng, rồi uỷ quyền đơn mới | App từ chối: két đang đóng băng | 8,4 | 0 |
| 18 | Rút tiền khi đang đóng băng | Chủ vẫn rút được | theo số rút | 0 |

**Không thử được nhanh trên mạng thật:** hoàn tiền khi quá hạn phải chờ hạn thật, ít nhất 1 giờ. Trường hợp này, gọi `fundOrder` hai lần, đơn đã thu hồi và người lạ gọi hợp đồng đã đạt trong test Foundry (chuỗi trên máy và CI). Nếu không chờ, báo cáo ghi "chưa kiểm chứng trên Arc Testnet".

**Bằng chứng:** `pnpm proof <địa chỉ két>` đọc sự kiện từ mạng công khai và ghi `docs/evidence/arc-proof.json`. Không có giao dịch thật thì không có dòng nào trong file.

## 4. Khi có gì bất thường

Dừng, không ký lại. Trang Ngân sách và két USDC, bấm Đóng băng: đơn mới không được trả, tiền vẫn rút được. Tắt dịch vụ `payment-worker` nếu nghi lộ khóa. Sau đó xem bảng "When something is wrong" trong [deployment.md](deployment.md#5-arc-testnet-payments).
