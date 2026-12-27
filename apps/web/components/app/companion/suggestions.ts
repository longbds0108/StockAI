import type { MessageKey } from "@/lib/i18n/core";

const ORDER = "assistant.whatShouldIOrderToday";
const LOW = "assistant.whichItemsAreRunningOut";
const SLOW = "assistant.whichItemsSellSlowlyAndAre";
const WAITING = "assistant.areAnyPurchaseOrdersWaiting";

/** Questions that fit the page and that the assistant can answer from the figures it gets: stock, forecast, open orders. */
const BY_PAGE: [prefix: string, questions: MessageKey[]][] = [
  ["/app/forecast/risk", [LOW, SLOW, "companion.q.why"]],
  ["/app/forecast", [ORDER, "companion.q.why", "companion.q.trust"]],
  ["/app/documents", ["companion.q.noPrice", ORDER, WAITING]],
  ["/app/inventory", [LOW, SLOW, ORDER]],
  ["/app/products", [LOW, SLOW, "companion.q.noPrice"]],
  ["/app/sales", [LOW, SLOW, ORDER]],
  ["/app/orders", [WAITING, "companion.q.arrive", ORDER]],
  ["/app/incoming", ["companion.q.arrive", WAITING, LOW]],
  ["/app/suppliers", [ORDER, WAITING, "companion.q.arrive"]],
  ["/app/quotes", [ORDER, "companion.q.noPrice", WAITING]],
];
export const DEFAULT_QUESTIONS: MessageKey[] = [ORDER, LOW, SLOW, WAITING];

export const questionsFor = (path: string) => BY_PAGE.find(([prefix]) => path === prefix || path.startsWith(`${prefix}/`))?.[1] ?? DEFAULT_QUESTIONS;
