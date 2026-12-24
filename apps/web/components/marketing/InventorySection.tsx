import { AlertTriangle, Check, FileText } from "lucide-react";
import { SectionHeader } from "./SectionHeader";
import { Reveal } from "./motion";

const LEDGER = [
  { time: "Mon 08:10", type: "Opening count", delta: 30, total: 30 },
  { time: "Tue 09:42", type: "Receipt · PO-1042", delta: 48, total: 78 },
  { time: "Wed 10:05", type: "Receipt · PO-1042", delta: 12, total: 90 },
  { time: "Wed 21:30", type: "Daily sales total", delta: -36, total: 54 },
  { time: "Thu 07:55", type: "Count adjustment", delta: -2, total: 52 },
];

export function InventorySection() {
  return (
    <section className="section container-page pt-0 lg:pt-0">
      <Reveal>
      <SectionHeader
        title="Intelligent Inventory Management"
        subtitle="One trusted stock ledger, filled from counts, CSV files, barcodes and invoice scans."
      />
      </Reveal>

      <div className="mt-14 grid gap-4 lg:mt-16 lg:grid-cols-12 lg:gap-5">
        {/* Ledger */}
        <Reveal className="flex lg:col-span-7">
        <article className="card-quiet w-full overflow-hidden">
          <div className="p-6 pb-0 sm:p-7 sm:pb-0">
            <h3 className="text-[1.25rem] font-[620] tracking-[-0.025em]">Every unit accounted for</h3>
            <p className="mt-2 text-[15px] leading-[1.55] text-muted">
              Stock only grows when goods physically arrive. Corrections are new entries, never edits.
            </p>
          </div>
          <div className="px-4 pt-7 pb-4 sm:px-6 sm:pb-6">
            <div className="overflow-hidden rounded-2xl border border-line-soft bg-white">
              <div className="flex items-center justify-between border-b border-line-soft px-4 py-3">
                <span className="text-[12.5px] font-[550]">Coca-Cola 330ml · Stock history</span>
                <span className="inline-flex items-center gap-1 text-[11px] text-[#12805c]">
                  <Check size={13} strokeWidth={2.4} />
                  Balanced
                </span>
              </div>
              <table className="w-full text-left text-[12px]">
                <thead className="text-[10.5px] text-subtle">
                  <tr>
                    <th className="hidden px-4 py-2 font-[500] sm:table-cell">Time</th>
                    <th className="py-2 pr-2 pl-4 font-[500] sm:pl-2">Movement</th>
                    <th className="px-2 py-2 text-right font-[500]">Change</th>
                    <th className="px-4 py-2 text-right font-[500] whitespace-nowrap">On hand</th>
                  </tr>
                </thead>
                <tbody>
                  {LEDGER.map((r) => (
                    <tr key={r.time + r.type} className="border-t border-line-soft">
                      <td className="hidden px-4 py-2.5 whitespace-nowrap text-muted sm:table-cell">{r.time}</td>
                      <td className="py-2.5 pr-2 pl-4 text-ink/85 sm:pl-2">{r.type}</td>
                      <td
                        className={`px-2 py-2.5 text-right font-[600] tabular-nums ${
                          r.delta > 0 ? "text-primary" : "text-ink/70"
                        }`}
                      >
                        {r.delta > 0 ? `+${r.delta}` : `−${Math.abs(r.delta)}`}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-ink">{r.total}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </article>
        </Reveal>

        {/* OCR draft */}
        <Reveal delay={140} className="flex lg:col-span-5">
        <article className="card-quiet w-full overflow-hidden">
          <div className="p-6 pb-0 sm:p-7 sm:pb-0">
            <h3 className="text-[1.25rem] font-[620] tracking-[-0.025em]">Invoices become drafts</h3>
            <p className="mt-2 text-[15px] leading-[1.55] text-muted">
              Snap a supplier invoice. You review the fields before anything changes.
            </p>
          </div>
          <div className="px-4 pt-7 pb-4 sm:px-6 sm:pb-6">
            <div className="rounded-2xl border border-line-soft bg-white p-4">
              <div className="flex gap-3">
                <div className="flex h-[92px] w-[70px] shrink-0 flex-col gap-1.5 rounded-lg border border-line-soft bg-surface p-2" aria-hidden>
                  <FileText size={13} className="text-subtle" />
                  <span className="h-1 w-10 rounded bg-line" />
                  <span className="h-1 w-12 rounded bg-line" />
                  <span className="h-1 w-8 rounded bg-glow" />
                  <span className="h-1 w-11 rounded bg-line" />
                  <span className="h-1 w-9 rounded bg-glow" />
                </div>
                <dl className="min-w-0 flex-1 space-y-1.5 text-[12px]">
                  {[
                    ["Supplier", "Supplier A"],
                    ["Item", "Coca-Cola 330ml"],
                    ["Quantity", "5 packs × 12"],
                    ["Unit price", "₫90,000 / pack"],
                  ].map(([k, v]) => (
                    <div key={k} className="flex justify-between gap-2">
                      <dt className="text-muted">{k}</dt>
                      <dd className="truncate text-ink/85">{v}</dd>
                    </div>
                  ))}
                </dl>
              </div>
              <div className="mt-3 space-y-1.5 border-t border-line-soft pt-3 text-[12px]">
                <div className="flex justify-between">
                  <span className="text-muted">Items + shipping</span>
                  <span className="text-ink/85">₫450,000 + ₫30,000</span>
                </div>
                <div className="flex justify-between font-[600]">
                  <span>Total</span>
                  <span>₫480,000</span>
                </div>
              </div>
              <div className="mt-3 flex items-start gap-2 rounded-xl bg-[#fff8e6] px-3 py-2 text-[11.5px] text-[#93590b]">
                <AlertTriangle size={14} className="mt-px shrink-0" />
                SKU not matched. Choose the product before confirming.
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <span className="inline-flex h-9 items-center justify-center rounded-lg bg-white text-[12px] font-[550] text-ink ring-1 ring-line">
                  Edit fields
                </span>
                <span className="inline-flex h-9 items-center justify-center rounded-lg bg-primary text-[12px] font-[550] text-white">
                  Confirm draft
                </span>
              </div>
            </div>
          </div>
        </article>
        </Reveal>
      </div>
    </section>
  );
}
