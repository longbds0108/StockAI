// Message keys for the procurement module (M3). Copy only; rules live in lib/server/procurement.

export const ORDER_STATUS_LABEL: Record<string, string> = {
  DRAFT: "common.draft",
  PENDING_APPROVAL: "orders.waitingForTheStoreOwner",
  APPROVED: "orders.approvedWaitingForTheSupplier",
  SUPPLIER_CONFIRMED: "orders.confirmedByTheSupplier",
  AWAITING_DELIVERY: "orders.waitingForDelivery",
  PARTIALLY_RECEIVED: "orders.partlyReceived",
  NEEDS_REVIEW: "orders.needsChecking",
  RECEIVED: "orders.fullyReceived",
  CLOSED: "orders.closed",
  REJECTED: "orders.declinedByTheStoreOwner",
  CANCELED: "orders.canceled",
};

export const ORDER_STATUS_TONE: Record<string, string> = {
  DRAFT: "neutral",
  PENDING_APPROVAL: "warning",
  APPROVED: "accent",
  SUPPLIER_CONFIRMED: "success",
  AWAITING_DELIVERY: "accent",
  PARTIALLY_RECEIVED: "warning",
  NEEDS_REVIEW: "danger",
  RECEIVED: "success",
  CLOSED: "neutral",
  REJECTED: "danger",
  CANCELED: "danger",
};

export const CONFIRM_SOURCE_LABEL: Record<string, string> = {
  SUPPLIER_LINK: "orders.answeredByTheSupplierThroughThe",
  OWNER_PHONE: "orders.recordedByTheStoreOwnerBy",
};

export const DISPUTE_REASON_LABEL: Record<string, string> = {
  NOT_DELIVERED: "orders.notDelivered",
  SHORT_DELIVERY: "orders.shortDelivery",
  WRONG_ITEM: "orders.wrongGoodsDelivered",
  DAMAGED: "orders.damagedGoods",
  LATE: "orders.lateDelivery",
  OTHER: "common.other",
};

export const DISPUTE_STATUS_LABEL: Record<string, string> = { OPEN: "orders.open", RESOLVED: "orders.resolved" };

export const PROOF_KIND_LABEL: Record<string, string> = {
  PHOTO: "orders.deliveryPhoto",
  TRACKING: "common.trackingNumber",
  DELIVERY_NOTE: "orders.deliveryNote",
  INVOICE: "orders.invoice",
  NOTE: "orders.recipientSNote",
};

export const TRUST_LABEL: Record<string, string> = {
  SCORED: "orders.reliabilityScore",
  INSUFFICIENT_EVIDENCE: "orders.notEnoughDataForAScore",
};

export const CHANNEL_LABEL: Record<string, string> = { PHONE: "common.phoneCall", /** any messaging app; the stored name is from when it was Zalo only */ ZALO: "common.messagingApp", EMAIL: "common.email" };

/** payments recorded by hand (spec 6.2); none of these says that a bank confirmed anything */
export const PAYMENT_STATUS_LABEL: Record<string, string> = {
  NOT_RECORDED: "orders.payStatusNotRecorded",
  MANUALLY_RECORDED: "orders.payStatusRecorded",
  RECONCILED_MANUAL: "orders.payStatusReconciled",
  NEEDS_REVIEW: "orders.payStatusReview",
};
export const PAYMENT_STATUS_TONE: Record<string, string> = { NOT_RECORDED: "neutral", MANUALLY_RECORDED: "accent", RECONCILED_MANUAL: "success", NEEDS_REVIEW: "danger" };
export const PAYMENT_METHOD_LABEL: Record<string, string> = {
  BANK_TRANSFER: "orders.payBankTransfer",
  CASH: "orders.payCash",
  E_WALLET: "orders.payEWallet",
  CARD: "orders.payCard",
  OTHER: "common.other",
};
export const PAYMENT_ENTRY_LABEL: Record<string, string> = {
  PAYMENT: "orders.payEntryPayment",
  VOID: "orders.payEntryVoid",
  CREDIT_TERMS: "orders.payEntryTerms",
  RECONCILED: "orders.payEntryCompared",
};
export const PAYMENT_BLOCK_LABEL: Record<string, string> = {
  PAYMENT_MISSING: "orders.payBlockMissing",
  CREDIT_TERMS_EXPIRED: "orders.payBlockExpired",
  PAYMENT_NEEDS_REVIEW: "orders.payBlockReview",
};
/** which field of a payment form the server refused */
export const ERROR_FIELD_LABEL: Record<string, string> = {
  amountMinor: "orders.payFieldAmount",
  paidOn: "orders.payFieldPaidOn",
  dueOn: "orders.payFieldDueOn",
  note: "orders.payFieldNote",
};

/** what happened to an order, by the action saved with the event */
export const ORDER_EVENT_LABEL: Record<string, string> = {
  create: "orders.eventCreate",
  submit: "orders.eventSubmit",
  approve: "orders.eventApprove",
  reject: "orders.eventReject",
  cancel: "orders.eventCancel",
  supplier_confirm: "orders.eventSupplierConfirm",
  supplier_reject: "orders.eventSupplierReject",
  dispatch: "orders.eventDispatch",
  receive_partial: "orders.eventReceivePartial",
  receive_full: "orders.eventReceiveFull",
  flag_review: "orders.eventFlagReview",
  resume_review: "orders.eventResumeReview",
  close: "orders.eventClose",
  revise: "order.eventRevise",
  supplier_change_request: "order.eventChange",
};

export const DISPUTE_EVENT_LABEL: Record<string, string> = { open: "dispute.eventOpen", resolve: "dispute.eventResolve", resolver_decision: "dispute.eventDecision", proof_added: "dispute.eventProof" };

/** what the message/photo reader was unsure about (domain/quote-text) */
export const QUOTE_WARNING: Record<string, string> = {
  OTHER_CURRENCY: "qread.w.otherCurrency",
  DOLLAR_MARK: "qread.w.dollar",
  PACK_PRICE: "qread.w.pack",
  PACK_PRICE_UNCLEAR: "qread.w.packUnclear",
  NO_PRICE: "qread.w.noPrice",
};
