"use client";

import { Form } from "@/components/ui/Form";
import { useI18n } from "@/lib/i18n/client";
import Link from "@/components/ui/Link";
import { useEffect, useRef, useState } from "react";
import { AlertTriangle, ArrowRight, Loader2, Send } from "lucide-react";
import { ASSISTANT_QUESTION_MAX, type ASSISTANT_PAGES } from "@stockai/shared";
import { OrderProposals } from "@/components/app/procurement/OrderProposals";
import { apiWrite } from "@/lib/client/api";
import type { MessageKey } from "@/lib/i18n/core";
import { useTellCompanion } from "@/components/app/companion/context";
import { DEFAULT_QUESTIONS } from "@/components/app/companion/suggestions";
import type { AssistantAnswer } from "@/lib/server/services/assistant";

const PAGE: Record<(typeof ASSISTANT_PAGES)[number], { href: string; label: string }> = {
  recommendations: { href: "/app/forecast/recommendations", label: "common.suggestAnOrder" },
  risk: { href: "/app/forecast/risk", label: "common.stockRisk" },
  forecast: { href: "/app/forecast", label: "common.demandForecast" },
  inventory: { href: "/app/inventory", label: "common.inventory" },
  products: { href: "/app/products", label: "common.products" },
  sales: { href: "/app/sales", label: "common.sales" },
  orders: { href: "/app/orders", label: "common.purchaseOrders" },
  incoming: { href: "/app/incoming", label: "common.incomingGoods" },
  documents: { href: "/app/documents", label: "common.documents" },
};
const CONSENT_KEY = "stockai.assistant.consent";

type Turn = { role: "user"; text: string } | { role: "assistant"; text: string; info: AssistantAnswer };

type Props = { storeId: string; isMock: boolean; /** inside the companion's panel: fills it, with the question at the bottom */ panel?: boolean; examples?: MessageKey[] };

/** The chat lives in the browser's memory only: nothing is saved, and leaving the page (or the app, for the panel) clears it. */
export function AssistantChat({ storeId, isMock, panel = false, examples = DEFAULT_QUESTIONS }: Props) {
  const { t, fmt } = useI18n();
  const tell = useTellCompanion();
  const here = useRef(false);
  const fieldId = panel ? "companion-question" : "assistant-question";
  const [consent, setConsent] = useState<boolean | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage exists only in the browser
  useEffect(() => setConsent(localStorage.getItem(CONSENT_KEY) === "yes"), []);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
      // an answer that is still on its way has nowhere to go
      tell({ type: "drop" });
    };
  }, [tell]);
  useEffect(() => {
    if (turns.length > 0) end.current?.scrollIntoView({ block: "nearest" });
  }, [turns, pending]);

  async function ask(text: string) {
    const question = text.trim();
    if (question.length < 2 || pending) return;
    setPending(true);
    setError(null);
    tell({ type: "ask" });
    const history = turns.slice(-6).map((t) => ({ role: t.role, text: t.text.slice(0, 2000) }));
    const r = await apiWrite<AssistantAnswer>("POST", `/api/v1/stores/${storeId}/assistant`, { question, history, consent: true }, { key: crypto.randomUUID() });
    if (!here.current) return;
    setPending(false);
    tell(r.ok ? { type: "answer", length: r.data.answer.length } : { type: "fail" });
    if (!r.ok) {
      setDraft(question);
      return setError(r.error.code === "RATE_LIMITED" ? t("assistant.youHaveUsedAllYourQuestions") : fmt.error(r.error.code));
    }
    setDraft("");
    setTurns((t) => [...t, { role: "user", text: question }, { role: "assistant", text: r.data.answer, info: r.data }]);
  }

  if (consent === null) return <div className={panel ? "p-5" : "app-card p-5"} aria-busy />;
  if (!consent) {
    return (
      <section className={panel ? "overflow-y-auto p-5" : "app-card p-5"} aria-label={t("assistant.beforeYouStart")}>
        <h2 className="card-title">{t("assistant.beforeYouUseTheAiAssistant")}</h2>
        <ul className="mt-3 list-disc space-y-1.5 pl-5 text-[14px] text-muted">
          <li>{t("assistant.yourQuestionAndTheRelatedFigures")}</li>
          <li>{t("assistant.stockaiDoesNotSendYourStore")}</li>
          <li>{t("assistant.theAssistantOnlyReadsAndExplains")}</li>
          <li>{t("assistant.aiCanBeWrongCheckThe")}</li>
        </ul>
        <button
          type="button"
          className="btn btn-primary mt-5"
          onClick={() => {
            localStorage.setItem(CONSENT_KEY, "yes");
            setConsent(true);
          }}
        >
          {t("assistant.iAgreeStart")}
        </button>
      </section>
    );
  }

  return (
    <section className={panel ? "flex min-h-0 flex-1 flex-col" : "app-card p-4 sm:p-5"} aria-label={t("assistant.chatWithTheAiAssistant")}>
      <div className={panel ? "min-h-0 flex-1 overflow-y-auto overscroll-contain p-5" : undefined}>
      {isMock && (
        <p className="mb-4 flex items-center gap-2 text-[13px] text-muted">
          <span className="badge badge-neutral">DEMO</span>{" "}{t("assistant.sampleAnswerNoRealAiWas")}
        </p>
      )}
      {turns.length === 0 && !pending && (
        <div>
          <p className="text-[14px] text-muted">{t("assistant.youCanAskForExample")}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {examples.map((q) => (
              <button key={q} type="button" className="btn btn-ghost btn-sm" onClick={() => void ask(t(q))}>
                {t(q)}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="space-y-4" role="log" aria-live="polite" aria-label={t("assistant.conversation")}>
        {turns.map((turn, i) =>
          turn.role === "user" ? (
            <p key={i} className="ml-auto w-fit max-w-[85%] whitespace-pre-line break-words rounded-xl bg-primary-light px-4 py-2.5 text-[14px]">
              <span className="sr-only">{t("assistant.you")}{" "}</span>
              {turn.text}
            </p>
          ) : (
            <div key={i} className="max-w-[95%] rounded-xl border border-line px-4 py-3 sm:max-w-[85%]">
              <span className="sr-only">{t("assistant.aiAssistant")}{" "}</span>
              <p className="whitespace-pre-line break-words text-[14px] leading-relaxed">{turn.text}</p>
              {turn.info.unverifiedNumbers.length > 0 && (
                <p className="mt-3 flex items-start gap-2 text-[13px] text-muted">
                  <AlertTriangle size={15} className="mt-0.5 shrink-0" aria-hidden />
                  <span>{t("assistant.theNumberWasNotFoundIn", { value: turn.info.unverifiedNumbers.slice(0, 5).join(", ") })}</span>
                </p>
              )}
              {turn.info.proposals.length > 0 && (
                <div className="mt-3">
                  <p className="text-[13.5px] font-[620]">{t("proposal.title")}</p>
                  <p className="hint mb-2">{t("proposal.hint")}</p>
                  <OrderProposals items={turn.info.proposals} />
                </div>
              )}
              {turn.info.pages.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {turn.info.pages.map((p) => (
                    <Link key={p} href={PAGE[p].href} className="btn btn-quiet btn-sm">
                      {t(PAGE[p].label)} <ArrowRight size={14} aria-hidden />
                    </Link>
                  ))}
                </div>
              )}
              <p className="mt-2 text-[12px] text-subtle">
                {t("assistant.explainedByAiNoActionWas", { value: turn.info.asOf ? t("assistant.dataUpTo", { asOf: fmt.day(turn.info.asOf), value: turn.info.stale ? t("assistant.withNewerDataNotYetIncluded") : "" }) : t("assistant.thisStoreHasNoForecastResults") })}
              </p>
            </div>
          ),
        )}
        {pending && (
          <p className="flex items-center gap-2 text-[14px] text-muted">
            <Loader2 size={16} className="animate-spin" aria-hidden />{" "}{t("assistant.lookingAtTheData")}
          </p>
        )}
        <div ref={end} />
      </div>
      {error && (
        <p className="alert-error mt-4" role="alert">
          {error}
        </p>
      )}
      </div>
      <div className={panel ? "shrink-0 border-t border-line-soft px-5 pb-4" : undefined}>
      <Form
        className="mt-4 flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void ask(draft);
        }}
      >
        <div className="min-w-0 flex-1">
          <label htmlFor={fieldId} className="sr-only">
            {t("assistant.question")}
          </label>
          <input
            id={fieldId}
            className="input"
            value={draft}
            maxLength={ASSISTANT_QUESTION_MAX}
            autoComplete="off"
            placeholder={t("assistant.askAboutStockSalesPurchasing")}
            onChange={(e) => setDraft(e.target.value)}
          />
        </div>
        <button type="submit" className="btn btn-primary" disabled={pending || draft.trim().length < 2}>
          <Send size={16} aria-hidden />{" "}{t("assistant.send")}
        </button>
      </Form>
      <p className="hint mt-3">{t("assistant.yourQuestionAndTheRelatedFigures2")}</p>
      </div>
    </section>
  );
}
