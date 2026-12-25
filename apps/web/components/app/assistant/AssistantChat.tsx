"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { AlertTriangle, ArrowRight, Loader2, Send } from "lucide-react";
import { ASSISTANT_QUESTION_MAX, type ASSISTANT_PAGES } from "@stockai/shared";
import { apiWrite } from "@/lib/client/api";
import { fmtDate } from "@/lib/i18n/forecast";
import { errorText } from "@/lib/i18n/vi";
import type { AssistantAnswer } from "@/lib/server/services/assistant";

const PAGE: Record<(typeof ASSISTANT_PAGES)[number], { href: string; label: string }> = {
  recommendations: { href: "/app/forecast/recommendations", label: "Đề xuất nhập" },
  risk: { href: "/app/forecast/risk", label: "Rủi ro tồn kho" },
  forecast: { href: "/app/forecast", label: "Dự báo nhu cầu" },
  inventory: { href: "/app/inventory", label: "Kho hàng" },
  products: { href: "/app/products", label: "Sản phẩm" },
  sales: { href: "/app/sales", label: "Bán hàng" },
  orders: { href: "/app/orders", label: "Đơn nhập hàng" },
  incoming: { href: "/app/incoming", label: "Hàng đang về" },
  documents: { href: "/app/documents", label: "Chứng từ" },
};
const EXAMPLES = ["Hôm nay tôi nên nhập hàng gì?", "Mặt hàng nào sắp hết?", "Hàng nào bán chậm, đang tồn nhiều?", "Có đơn nhập nào đang chờ không?"];
const CONSENT_KEY = "stockai.assistant.consent";

type Turn = { role: "user"; text: string } | { role: "assistant"; text: string; info: AssistantAnswer };

/** The chat lives in this page only: nothing is saved, and leaving the page clears it. */
export function AssistantChat({ storeId, isMock }: { storeId: string; isMock: boolean }) {
  const [consent, setConsent] = useState<boolean | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage exists only in the browser
  useEffect(() => setConsent(localStorage.getItem(CONSENT_KEY) === "yes"), []);
  useEffect(() => {
    if (turns.length > 0) end.current?.scrollIntoView({ block: "nearest" });
  }, [turns, pending]);

  async function ask(text: string) {
    const question = text.trim();
    if (question.length < 2 || pending) return;
    setPending(true);
    setError(null);
    const history = turns.slice(-6).map((t) => ({ role: t.role, text: t.text.slice(0, 2000) }));
    const r = await apiWrite<AssistantAnswer>("POST", `/api/v1/stores/${storeId}/assistant`, { question, history, consent: true }, { key: crypto.randomUUID() });
    setPending(false);
    if (!r.ok) {
      setDraft(question);
      return setError(r.error.code === "RATE_LIMITED" ? "Đã hết số câu hỏi cho lúc này. Hãy thử lại sau." : errorText(r.error.code));
    }
    setDraft("");
    setTurns((t) => [...t, { role: "user", text: question }, { role: "assistant", text: r.data.answer, info: r.data }]);
  }

  if (consent === null) return <div className="app-card p-5" aria-busy />;
  if (!consent) {
    return (
      <section className="app-card p-5" aria-label="Trước khi dùng">
        <h2 className="card-title">Trước khi dùng Trợ lý AI</h2>
        <ul className="mt-3 list-disc space-y-1.5 pl-5 text-[14px] text-muted">
          <li>Câu hỏi của bạn và số liệu liên quan (tên hàng, tồn kho, số bán, giá, trạng thái đơn nhập) được gửi tới DeepSeek, một dịch vụ AI bên ngoài đặt tại Trung Quốc.</li>
          <li>StockAI không gửi tên cửa hàng, email, số điện thoại, nhà cung cấp, ảnh hóa đơn hay ví.</li>
          <li>Trợ lý chỉ đọc và giải thích. Trợ lý không sửa kho, không tạo đơn, không chi tiền.</li>
          <li>AI có thể sai. Hãy xem lại số liệu trước khi đặt hàng.</li>
        </ul>
        <button
          type="button"
          className="btn btn-primary mt-5"
          onClick={() => {
            localStorage.setItem(CONSENT_KEY, "yes");
            setConsent(true);
          }}
        >
          Tôi đồng ý, bắt đầu
        </button>
      </section>
    );
  }

  return (
    <section className="app-card p-4 sm:p-5" aria-label="Trò chuyện với Trợ lý AI">
      {isMock && (
        <p className="mb-4 flex items-center gap-2 text-[13px] text-muted">
          <span className="badge badge-neutral">DEMO</span> Câu trả lời mẫu, chưa gọi AI thật.
        </p>
      )}
      {turns.length === 0 && !pending && (
        <div>
          <p className="text-[14px] text-muted">Bạn có thể hỏi, ví dụ:</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {EXAMPLES.map((q) => (
              <button key={q} type="button" className="btn btn-ghost btn-sm" onClick={() => void ask(q)}>
                {q}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="space-y-4" role="log" aria-live="polite" aria-label="Nội dung trò chuyện">
        {turns.map((t, i) =>
          t.role === "user" ? (
            <p key={i} className="ml-auto w-fit max-w-[85%] whitespace-pre-line break-words rounded-xl bg-primary-light px-4 py-2.5 text-[14px]">
              <span className="sr-only">Bạn: </span>
              {t.text}
            </p>
          ) : (
            <div key={i} className="max-w-[95%] rounded-xl border border-line px-4 py-3 sm:max-w-[85%]">
              <span className="sr-only">Trợ lý AI: </span>
              <p className="whitespace-pre-line break-words text-[14px] leading-relaxed">{t.text}</p>
              {t.info.unverifiedNumbers.length > 0 && (
                <p className="mt-3 flex items-start gap-2 text-[13px] text-muted">
                  <AlertTriangle size={15} className="mt-0.5 shrink-0" aria-hidden />
                  <span>Không thấy số {t.info.unverifiedNumbers.slice(0, 5).join(", ")} trong số liệu cửa hàng. Hãy kiểm tra lại trước khi dùng.</span>
                </p>
              )}
              {t.info.pages.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {t.info.pages.map((p) => (
                    <Link key={p} href={PAGE[p].href} className="btn btn-quiet btn-sm">
                      {PAGE[p].label} <ArrowRight size={14} aria-hidden />
                    </Link>
                  ))}
                </div>
              )}
              <p className="mt-2 text-[12px] text-subtle">
                AI giải thích, chưa thực hiện thao tác nào.{" "}
                {t.info.asOf ? `Số liệu đến ${fmtDate(t.info.asOf)}${t.info.stale ? ", có số mới chưa tính lại" : ""}.` : "Cửa hàng chưa có kết quả dự báo."}
              </p>
            </div>
          ),
        )}
        {pending && (
          <p className="flex items-center gap-2 text-[14px] text-muted">
            <Loader2 size={16} className="animate-spin" aria-hidden /> Đang xem số liệu…
          </p>
        )}
        <div ref={end} />
      </div>
      {error && (
        <p className="alert-error mt-4" role="alert">
          {error}
        </p>
      )}
      <form
        className="mt-4 flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void ask(draft);
        }}
      >
        <div className="min-w-0 flex-1">
          <label htmlFor="assistant-question" className="sr-only">
            Câu hỏi
          </label>
          <input
            id="assistant-question"
            className="input"
            value={draft}
            maxLength={ASSISTANT_QUESTION_MAX}
            autoComplete="off"
            placeholder="Hỏi về tồn kho, bán hàng, nhập hàng…"
            onChange={(e) => setDraft(e.target.value)}
          />
        </div>
        <button type="submit" className="btn btn-primary" disabled={pending || draft.trim().length < 2}>
          <Send size={16} aria-hidden /> Gửi
        </button>
      </form>
      <p className="hint mt-3">Câu hỏi và số liệu liên quan được gửi tới DeepSeek. AI có thể sai, hãy xem lại số trước khi đặt hàng.</p>
    </section>
  );
}
