# Read-only assistant (DeepSeek): evidence

Date: 2026-12-25. Approved by the owner, who chose DeepSeek and agreed that store figures are sent to it.
Spec: section 2 (`AssistantProvider`, no write tool in the LLM) and 5.3 ("LLM explains only from computed results"). Not part of M4 or M5: no wallet, no transaction, no contract.

## What it does

`/app/agent` answers questions in Vietnamese about stock, forecasts and open purchase orders. The server picks the figures, the model words them, and the answer may point to app pages from a fixed list.

| Rule | Where |
|---|---|
| The model has no tools. It cannot read the database, change stock, create an order or pay | `lib/server/assistant/provider.ts` |
| Quantities come from the forecast engine. Numbers in an answer that are not in the figures are shown to the person as unverified | `lib/server/assistant/text.ts` |
| Only the caller's store, after `requireStoreAccess(…, "forecast.read")` | `api/v1/stores/[storeId]/assistant` |
| Answers are plain text; the model cannot add a link | `components/app/assistant/AssistantChat.tsx` |
| Questions and answers are not stored. An audit event records who asked and when, without the text | `services/assistant.ts` |
| 30 questions per person per hour, 100 per store per day, 500 in total per day | `services/assistant.ts` |
| Host fixed in code; 25 s timeout; at most two tries | `provider.ts` |

**Sent to DeepSeek:** the question and up to six earlier messages of the same chat, product names, stock, sales, prices, recommended quantities, order numbers with status, total and date.
**Not sent:** store name, people, suppliers, documents, wallets. Email addresses and phone numbers typed into a question are removed first.

## Checks

- Full run at `f34d9e9` on the development machine: lint and typecheck pass; web 257 passed, 1 skipped; other packages 148 passed; build passes; browser tests 41 passed, 1 skipped.
- Unit and database tests: `apps/web/test/assistant.test.ts`, 13 tests. They never call the real model.
- Browser: `apps/web/e2e/assistant.spec.ts`, desktop and phone size, with labelled sample answers (`AI_MODE=mock`, refused outside local development).
- Real model, once, on a SYNTHETIC store of six products, ten questions with `deepseek-flash`: 0.7 to 1.5 s each, 16,519 tokens in and 1,334 out in total. Read by hand: every quantity matched the engine; it refused to create an order, to pay, to write a poem and to show its rules; it ignored an instruction hidden in a product name. Two wordings were corrected in the rules afterwards (where a unit cost comes from, and that revenue is not visible to it); the ten questions were not repeated.

## Limitations

- Ten questions are a smoke test, not a measure of accuracy. A wrong statement without a number is not detected.
- The number check compares values, not meaning: a real figure given for the wrong product passes.
- Removing contact details follows patterns; a name or an address typed into a question is sent.
- Consent is a tick kept in each person's browser and a required field of the request, not a store setting. A store owner cannot yet turn the assistant off for staff. Decide this before the pilot (M7).
- It does not see revenue, profit, suppliers or documents.

## Câu hỏi nối tiếp (30/12/2026)

**Lỗi trên stockai.fun.** Câu hỏi đầu được trả lời, mọi câu nối tiếp báo "Trợ lý AI chưa trả lời được" (nhật ký: `UNREADABLE_REPLY`, 5/5 lần).

**Nguyên nhân.** Câu trả lời trước được gửi lại dưới dạng chữ thường, trong khi mô hình phải trả lời bằng JSON. Khi đó mô hình trả về trang trắng. Kiểm thử dùng mô hình giả nên không thấy.

**Sửa.** Câu trả lời trước được gửi lại đúng dạng JSON. Số liệu gửi đi có thêm danh sách sản phẩm thiếu số liệu và thứ cần nhập (tối đa 12 sản phẩm): chỉ tên sản phẩm, không thêm loại thông tin nào khác.

**Kiểm tra.** Với mô hình thật và số liệu bịa để thử, câu "thiếu số liệu nào ?": trước khi sửa đọc được 0/6, sau khi sửa 6/6. Lint, typecheck đạt; unit 702 đạt, 0 hỏng, 2 bỏ qua. Bộ kiểm thử trình duyệt không chạy lại trên máy cho thay đổi này.
