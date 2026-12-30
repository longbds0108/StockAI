"use client";

import { useI18n } from "@/lib/i18n/client";
import { useState } from "react";
import { useRouter } from "@/lib/client/router";
import { apiWrite, useIdempotencyKey, type ApiError } from "@/lib/client/api";
import { Form } from "@/components/ui/Form";
import { useToast } from "@/components/ui/Toast";
import { ErrorBox, Labeled } from "./shared";

export type DraftLineEditable = { productId: string; productName: string; sku: string; baseUnit: string; qtyOrdered: number };

/**
 * Edit a DRAFT order: quantities and the note. Only drafts can change (the server refuses anything else). Every
 * change bumps the revision, so an approval read before the edit is refused (APPROVAL_STALE).
 */
export function DraftOrderEditForm({
  storeId,
  orderId,
  version,
  note,
  lines,
}: {
  storeId: string;
  orderId: string;
  version: number;
  note: string | null;
  lines: DraftLineEditable[];
}) {
  const { t, fmt } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const idem = useIdempotencyKey();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [qty, setQty] = useState<Record<string, string>>(() => Object.fromEntries(lines.map((l) => [l.productId, String(l.qtyOrdered)])));
  const [noteText, setNoteText] = useState(note ?? "");

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const body = {
      lines: lines.map((l) => ({ productId: l.productId, qtyOrdered: qty[l.productId]?.trim() ?? "" })),
      note: noteText.trim() || null,
    };
    setPending(true);
    setError(null);
    const r = await apiWrite("PATCH", `/api/v1/stores/${storeId}/orders/${orderId}`, body, { key: idem.keyFor(JSON.stringify(body)), ifMatch: version });
    setPending(false);
    if (!r.ok) return setError(r.error);
    idem.reset();
    toast(t("orders.draftOrderSaved"));
    router.refresh();
  }

  return (
    <Form onSubmit={onSubmit} noValidate className="space-y-4">
      <ErrorBox error={error} />
      <div className="overflow-x-auto">
        <table className="data-table is-stacked">
          <thead>
            <tr>
              <th>{t("common.products")}</th>
              <th className="text-right">{t("common.orderQuantity")}</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.productId}>
                <td>
                  {l.productName} <span className="text-subtle">· {l.sku}</span>
                </td>
                <td data-label={t("common.orderQuantity")} className="text-right">
                  <input
                    aria-label={t("common.quantityOf", { productName: l.productName })}
                    inputMode="numeric"
                    className="input w-28 text-right"
                    value={qty[l.productId] ?? ""}
                    onChange={(e) => setQty((cur) => ({ ...cur, [l.productId]: e.target.value }))}
                  />{" "}
                  <span className="text-subtle">{fmt.unit(l.baseUnit)}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Labeled id="do-note" label={t("orders.orderNote")}>
        <input id="do-note" maxLength={500} value={noteText} onChange={(e) => setNoteText(e.target.value)} className="input" />
      </Labeled>
      <button type="submit" disabled={pending} className="btn btn-ghost">
        {pending ? t("common.saving") : t("orders.saveDraftOrder")}
      </button>
    </Form>
  );
}
