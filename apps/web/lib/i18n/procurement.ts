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

export const CHANNEL_LABEL: Record<string, string> = { PHONE: "common.phoneCall", ZALO: "common.zalo", EMAIL: "common.email" };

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
};
