import { unitLabel } from "@stockai/shared";

/**
 * The forecast engine and the invoice reader store their explanations as Vietnamese sentences (M1, M2). They are not rewritten in the database:
 * another language is made here, when they are shown, from the engine's own sentence templates. A sentence that
 * matches no template is shown as stored. `test/i18n.test.ts` runs the engine and fails when a sentence is missed.
 */
type Arg = "text" | "unit" | "method" | "join" | "phrase";
type Rule = { re: RegExp; en: string; args: Arg[] };

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** "{x}" any text, "{x:unit}" a product unit, "{x:method}" a method name, "{x:join}" a list of further phrases, "{x:phrase}" one phrase, commas and all */
function rule(vi: string, en: string): Rule {
  const args: Arg[] = [];
  const re = vi.split(/(\{[^}]+\})/).map((part) => {
    const m = /^\{\w+(?::(\w+))?\}$/.exec(part);
    if (!m) return escape(part);
    args.push((m[1] ?? "text") as Arg);
    return m[1] === "method" ? "(.+)" : "(.+?)"; // a method name can itself end in "(…)"
  });
  return { re: new RegExp(`^${re.join("")}$`, "u"), en, args };
}

const METHODS: Record<string, string> = {
  "Naive (lấy số bán gần nhất)": "Naive (latest sales figure)",
  "Trung bình trượt": "Moving average",
  "Trung bình trượt có trọng số": "Weighted moving average",
  "Làm mượt mũ (SES)": "Exponential smoothing (SES)",
  "Croston (nhu cầu gián đoạn)": "Croston (intermittent demand)",
  "SBA (Croston hiệu chỉnh)": "SBA (corrected Croston)",
  "Theo thứ trong tuần": "By day of the week",
  "Trung bình suy ra từ kiểm kê": "Average inferred from stock counts",
  "Ước lượng bán/ngày bạn nhập": "Your estimate of daily sales",
  "Chưa có phương pháp": "No method yet",
};
const PHRASES: Record<string, string> = {
  ...METHODS,
  Tốt: "Good",
  "Trung bình": "Medium",
  Thấp: "Low",
  "Không có ngày bán": "No sales days",
  "Bán gián đoạn, số lượng thất thường": "Intermittent sales with irregular quantities",
  "Bán gián đoạn": "Intermittent sales",
  "Số bán biến động mạnh": "Sales vary a lot",
  "Số bán ổn định": "Sales are steady",
  "lúc kiểm kê đã hết hàng nên không biết nhu cầu thật": "the shelf was empty when counted, so real demand is unknown",
  "ngày giờ của phiếu nhập, trả hoặc hao hụt không khớp với thứ tự ghi sổ": "the time of a receipt, return or loss does not match the order of recording",
  "hai lần kiểm kê cách nhau quá xa": "the two counts are too far apart",
  "số suy ra cao bất thường, có thể kiểm kê hoặc phiếu nhập bị sai": "the inferred figure is unusually high, the count or a receipt may be wrong",
};

const RULES: Rule[] = [
  // where an invoice line was read
  rule("trang {p}, dòng {n}", "page {0}, line {1}"),
  rule("dòng {n}", "line {0}"),
  rule("nhập tay", "entered by hand"),
  rule("Dự báo trung bình {n} {u:unit}/ngày trong 30 ngày tới.", "Average forecast: {0} {1}/day for the next 30 days."),
  // sales inferred from stock counts
  rule("Dùng trung bình {n} ngày gần đây, trong đó {i} ngày là lượng bán suy ra từ kiểm kê, không phải số bán đã ghi. Độ tin cậy thấp.", "Uses the average of {0} recent days; {1} of them are sales inferred from stock counts, not recorded sales. Low confidence."),
  rule("Bạn đã nhập ước lượng {n} {u:unit}/ngày; dự báo dùng lượng bán suy ra từ kiểm kê, không dùng ước lượng này.", "You entered an estimate of {0} {1}/day; the forecast uses sales inferred from stock counts, not this estimate."),
  rule("Số bán đã ghi nhận: {n} ngày gần đây", "Recorded sales: {0} recent days"),
  rule("Lượng bán suy ra từ kiểm kê: {d} ngày, tổng {n} {u:unit}, chỉ để đối chiếu", "Sales inferred from stock counts: {0} days, {1} {2} in total, for comparison only"),
  rule("Lượng bán suy ra từ kiểm kê: {d} ngày, tổng {n} {u:unit}", "Sales inferred from stock counts: {0} days, {1} {2} in total"),
  rule("Kỳ kiểm kê {a} đến {b}: hàng còn nhiều hơn mức có thể {n} đơn vị. Kiểm tra số kiểm kê, phiếu nhập và số bán đã ghi.", "Count period {0} to {1}: {2} units more in stock than possible. Check the count, the goods received and the recorded sales."),
  rule("Kỳ kiểm kê {a} đến {b}: thiếu {n} đơn vị so với số bán đã ghi. Có thể là hao hụt hoặc bán chưa ghi, nên không tính là số bán.", "Count period {0} to {1}: {2} units are missing compared with recorded sales. It may be loss or unrecorded sales, so it is not counted as sales."),
  rule("Kỳ kiểm kê {a} đến {b} không dùng để suy ra lượng bán: {w:phrase}.", "Count period {0} to {1} is not used to infer sales: {2}."),
  rule("Bạn đã nhập ước lượng {n} {u:unit}/ngày; dự báo dùng số bán đã ghi nhận, không dùng ước lượng này.", "You entered an estimate of {0} {1}/day; the forecast uses recorded sales, not this estimate."),
  rule("Số bán đã ghi nhận: {n} ngày ({s})", "Recorded sales: {0} days ({1})"),
  rule("Chưa có ngày bán nào được ghi nhận. Dùng ước lượng {n} {u:unit}/ngày bạn nhập, độ tin cậy thấp.", "No sales days are recorded yet. Uses your estimate of {0} {1}/day, with low confidence."),
  rule("Ước lượng bán/ngày bạn nhập ở sản phẩm", "The estimate of daily sales you entered on the product"),
  rule("Chưa có số bán nào và chưa có ước lượng. Ghi số bán vài ngày hoặc nhập ước lượng bán/ngày để có dự báo.", "There are no sales and no estimate yet. Record a few days of sales or enter an estimate to get a forecast."),
  rule("{n} ngày không có số bán được ghi nhận. Các ngày này không được tính là ngày bán 0.", "{0} days have no recorded sales. They are not counted as days with zero sales."),
  rule("Ngày ghi 0 (không bán được): {n} ngày", "Days recorded as 0 (nothing sold): {0}"),
  rule("Ngày hết hàng (không dùng để dự báo): {n} ngày", "Out-of-stock days (not used for the forecast): {0}"),
  rule("Chưa có số tồn cho sản phẩm này. Hãy kiểm kê để có đề xuất nhập hàng.", "This product has no stock figure yet. Count the stock to get an order suggestion."),
  rule("Tồn kho: chưa có", "Stock: none yet"),
  rule("Tồn kho hiện tại {n} {u:unit}, chưa kiểm kê.", "Current stock {0} {1}, never counted."),
  rule("Tồn kho hiện tại {n} {u:unit}, kiểm kê cách đây {d} ngày.", "Current stock {0} {1}, counted {2} days ago."),
  rule("Tồn kho: {n} {u:unit} (kiểm kê {d})", "Stock: {0} {1} (counted {2})"),
  rule("Tồn kho: {n} {u:unit} (chưa kiểm kê)", "Stock: {0} {1} (never counted)"),
  rule("Lead time {l} ngày, chu kỳ nhập {r} ngày, tồn an toàn {n} {u:unit}, MOQ {m}", "Delivery time {0} days, order cycle {1} days, safety stock {2} {3}, minimum order {4}"),
  rule("Lead time {l} ngày, chu kỳ nhập {r} ngày, tồn an toàn {n} {u:unit}", "Delivery time {0} days, order cycle {1} days, safety stock {2} {3}"),
  rule("Điểm đặt hàng {n} {u:unit} theo mức tồn tối thiểu bạn đặt.", "Reorder point {0} {1}, from the minimum stock you set."),
  rule("Đã áp dụng mức tồn tối thiểu bạn đặt.", "Uses the minimum stock you set."),
  rule("Đã giới hạn theo mức tồn tối đa bạn đặt.", "Limited to the maximum stock you set."),
  rule("Số lượng tối thiểu hoặc quy cách đóng gói làm đơn vượt mức tồn tối đa. Hãy tự quyết định số lượng.", "The supplier's minimum or the pack size takes this order above your maximum stock. Decide the quantity yourself."),
  rule("Mức tồn tối thiểu không đặt, tối đa {m}", "Minimum stock not set, maximum {0}"),
  rule("Mức tồn tối thiểu {n}, tối đa không đặt", "Minimum stock {0}, maximum not set"),
  rule("Mức tồn tối thiểu {n}, tối đa {m}", "Minimum stock {0}, maximum {1}"),
  rule("Điểm đặt hàng {n} {u:unit} = nhu cầu trong {l} ngày giao hàng + tồn an toàn {s}.", "Reorder point {0} {1} = demand during {2} delivery days + safety stock {3}."),
  rule("Đề xuất nhập {n} {u:unit} để đạt mức {s} ({x:join}).", "Suggested order: {0} {1}, to reach a level of {2} ({3})."),
  rule("Đề xuất nhập {n} {u:unit} để đạt mức {s}.", "Suggested order: {0} {1}, to reach a level of {2}."),
  rule("đã áp dụng MOQ {m}", "minimum order {0} applied"),
  rule("làm tròn theo quy cách {p}", "rounded to packs of {0}"),
  rule("Chi phí dự kiến theo giá hóa đơn gần nhất: {n} đ.", "Expected cost at the latest invoice price: {0} VND."),
  rule("Chi phí dự kiến theo giá hóa đơn gần nhất: {n}.", "Expected cost at the latest invoice price: {0}."),
  rule("Chưa có dữ liệu đơn đang về, nên đề xuất chưa trừ hàng đã đặt.", "There is no data on incoming orders yet, so the suggestion does not subtract goods already ordered."),
  rule("Tồn kho chưa được kiểm kê gần đây.", "Stock was not counted recently."),
  rule("Chưa đủ ngày bán để ước lượng biến động; tồn an toàn chỉ theo mức bạn nhập.", "Not enough sales days to estimate variation; safety stock is only the level you entered."),
  rule("Chưa có đơn giá từ hóa đơn đã xác nhận, nên chưa tính được chi phí.", "There is no unit price from a confirmed invoice yet, so the cost cannot be calculated."),
  rule("Chưa có số tồn. Hãy kiểm kê để có đề xuất nhập hàng.", "There is no stock figure yet. Count the stock to get an order suggestion."),
  rule("Doanh số 14 ngày gần đây gấp {n} lần 28 ngày trước. Kiểm tra có nhập trùng hoặc sai số không.", "Sales of the last 14 days are {0} times the 28 days before. Check for duplicate or wrong entries."),
  rule("Doanh số 14 ngày gần đây chỉ còn {n} lần 28 ngày trước. Có thể hết hàng hoặc thiếu ghi nhận.", "Sales of the last 14 days are only {0} times the 28 days before. Stock may have run out or sales were not recorded."),
  rule("Ngày {d} ghi {n}, gấp nhiều lần mức thường ngày. Kiểm tra lại số nhập.", "{0} has {1} recorded, many times the usual level. Check the entry."),
  rule("{n} ngày liên tiếp ghi 0 trong khi vẫn còn hàng. Có thể đã hết hàng hoặc chưa ghi nhận bán.", "{0} days in a row are recorded as 0 while stock was available. Stock may have run out or sales were not recorded."),
  rule("{n} ngày hết hàng. Số bán các ngày này bị giới hạn bởi tồn kho nên không dùng để dự báo.", "{0} out-of-stock days. Sales on these days were limited by stock, so they are not used for the forecast."),
  rule("{n} ngày có hai nguồn số bán khác nhau. Đã ưu tiên Ghi tay > POS > CSV.", "{0} days have two different sales sources. Order of preference: manual > POS > CSV."),
  rule("{n} lần bán trong sổ kho không khớp số bán đã ghi. Sổ kho được giữ nguyên, số bán không bị cộng lại.", "{0} sales in the stock ledger do not match the recorded sales. The ledger is unchanged and sales are not counted twice."),
  rule("Lần kiểm kê gần nhất là {d}, đã quá {n} ngày.", "The last stock count was {0}, more than {1} days ago."),
  rule("Chưa kiểm kê lần nào. Tồn kho hiện tại chỉ là số trong sổ.", "Never counted. The current stock is only the ledger figure."),
  rule("Mới có {n} ngày có số bán, dưới {m} ngày nên chưa kiểm chứng được. Dùng trung bình {w} ngày, độ tin cậy thấp.", "Only {0} days with sales, fewer than {1}, so no backtest is possible. Uses a {2}-day average, with low confidence."),
  rule("Số lần kiểm chứng chưa đủ (cần ít nhất {f} lần và {p} ngày so sánh cho mỗi phương pháp). Dùng trung bình 7 ngày, độ tin cậy thấp.", "Not enough backtests (each method needs at least {0} runs and {1} compared days). Uses a 7-day average, with low confidence."),
  rule("Chọn {m:method} ({k}): sai số kiểm chứng thấp nhất (MAE {e} đơn vị/ngày) trong {n} phương pháp đủ điều kiện.", "Chose {0} ({1}): lowest backtest error (MAE {2} units/day) of {3} eligible methods."),
  rule("Chọn {m:method} ({k}) vì phương pháp này đơn giản nhất trong nhóm có MAE chênh không quá {p}% so với tốt nhất ({e} đơn vị/ngày).", "Chose {0} ({1}): the simplest method within {2}% of the best MAE ({3} units/day)."),
  rule("Kiểm chứng trên {f} lần dự báo quá khứ, {p} ngày so sánh. {n} phương pháp tương đương với phương pháp được chọn.", "Backtested on {0} past forecasts and {1} compared days. {2} methods perform as well as the chosen one."),
];

export function englishStoredText(text: string): string {
  const phrase = PHRASES[text] ?? PHRASES[text.replace(/\.$/, "")];
  if (phrase) return text.endsWith(".") ? `${phrase}.` : phrase;
  for (const r of RULES) {
    const m = r.re.exec(text);
    if (!m) continue;
    const args = r.args.map((kind, i) => {
      const v = m[i + 1]!;
      if (kind === "unit") return unitLabel(v, "en");
      if (kind === "method") return METHODS[v] ?? v;
      if (kind === "phrase") return englishStoredText(v);
      if (kind === "join") return v.split(", ").map(englishStoredText).join(", ");
      return v;
    });
    return r.en.replace(/\{(\d)\}/g, (_, i: string) => args[Number(i)] ?? "");
  }
  return text;
}
