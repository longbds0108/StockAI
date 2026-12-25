/** API codes → message keys. The texts are in messages/<language>.json; screens call t() on the key. */
export const ROLE_LABEL = {
  OWNER: "common.storeOwner",
  MANAGER: "common.manager",
  STAFF: "common.staff",
  VIEWER: "common.viewOnly",
} as const;

export const CATEGORY_LABEL = {
  GROCERY: "common.groceryMiniMart",
  PHARMACY: "common.pharmacy",
  CAFE_BAKERY: "common.cafeBakery",
  BEAUTY: "common.beauty",
  STATIONERY: "common.stationery",
  HOUSEHOLD: "common.householdGoods",
  OTHER: "common.other",
} as const;

export const MODE_LABEL = {
  WEB2_VND: "common.storeNoBlockchain",
  ARC_TESTNET: "common.arcTestnetDemo",
} as const;

export const ERROR_TEXT: Record<string, string> = {
  VALIDATION_FAILED: "common.pleaseCheckTheMarkedFields",
  AMOUNT_UNCLEAR: "region.amountUnclear",
  BELOW_MOQ: "common.theQuantityIsBelowTheSupplier",
  DUPLICATE_OPEN_ORDER: "common.thisProductIsAlreadyOnAn",
  QUOTE_EXPIRED: "common.theQuoteHasExpiredEnterA",
  QUOTE_SUPERSEDED: "common.aNewerQuoteReplacedThisOne",
  QUOTE_NOT_CONFIRMED: "common.theQuoteIsNotConfirmedYet",
  APPROVAL_STALE: "common.theOrderChangedAfterYouViewed",
  INVALID_TRANSITION: "common.thisActionDoesNotApplyTo",
  ORDER_NOT_EDITABLE: "common.thisOrderCanNoLongerBe",
  CANCEL_HAS_RECEIPTS: "common.goodsWereAlreadyReceivedSoThe",
  DUPLICATE_RECEIPT: "common.thisDeliveryNoteNumberWasAlready",
  RECEIPT_EXCEEDS_OPEN: "common.theReceivedQuantityIsMoreThan",
  LINK_INVALID: "common.thisLinkIsNotValid",
  LINK_EXPIRED: "common.thisLinkHasExpiredAskThe",
  LINK_REVOKED: "common.thisLinkWasRevokedOrAlready",
  LINK_STALE: "common.theOrderChangedAfterTheLink",
  SERVICE_UNAVAILABLE: "common.theSystemIsTemporarilyUnavailableTry",
  UPLOAD_EXPIRED: "common.theUploadExpiredChooseTheFile",
  BUSY: "common.theStoreHasManyUpdatesAt",
  INVOICE_MATCHES_ORDER: "common.thisInvoiceMatchesAnOpenPurchase",
  INVOICE_SUPPLIER_MISMATCH: "common.theSupplierOnTheInvoiceDoes",
  INVOICE_ALREADY_IN_STOCK: "common.thisInvoiceAlreadyAddedTheseGoods",
  CONFIRMATION_EXISTS: "common.thisOrderAlreadyHasAnAnswer",
  DISPUTE_NOT_ALLOWED: "common.aDisputeCanBeOpenedOnly",
  DISPUTE_ALREADY_OPEN: "common.thisOrderAlreadyHasAnOpen",
  DISPUTE_NOT_OPEN: "common.thisDisputeWasAlreadyResolved",
  ESCROW_NOT_AVAILABLE: "common.onChainEscrowIsNotEnabled",
  SUPPLIER_NAME_TAKEN: "common.aSupplierWithThisNameAlready",
  GONE: "common.thisItemNoLongerExists",
  QUOTE_LINE_MISSING: "common.aQuoteLineIsNotValid",
  UNAUTHENTICATED: "common.yourSessionHasEndedPleaseSign",
  FORBIDDEN: "common.youDoNotHavePermissionTo",
  NOT_FOUND: "common.nothingWasFound",
  CSRF_REJECTED: "common.theRequestWasRefusedForSecurity",
  SKU_TAKEN: "common.thisSkuIsAlreadyUsedBy",
  BARCODE_TAKEN: "common.thisBarcodeIsAlreadyUsedBy",
  ALREADY_MEMBER: "common.thisPersonIsAlreadyAMember",
  VERSION_CONFLICT: "common.someoneElseJustChangedThisData",
  IDEMPOTENCY_CONFLICT: "common.duplicateRequestReloadThePageAnd",
  IDEMPOTENCY_IN_PROGRESS: "common.thePreviousRequestIsStillBeing",
  FEATURE_DISABLED: "common.thisFeatureIsNotEnabledOn",
  RATE_LIMITED: "common.youAreGoingTooFastPlease",
  NETWORK: "common.theServerCouldNotBeReached",
  INSUFFICIENT_STOCK: "common.notEnoughStockForThisCount",
  OPENING_EXISTS: "common.thisProductAlreadyHasAStock",
  ALREADY_CORRECTED: "common.thisMovementWasAlreadyCorrected",
  COUNTED_SINCE: "common.countedSinceThisMovement",
  IMPORT_DUPLICATE: "common.thisFileWasImportedBeforeStockai",
  IMPORT_INVALID: "common.theFileHasLinesWithErrors",
  FILE_TOO_LARGE: "common.theFileIsTooLargeAt",
  UNSUPPORTED_FILE: "common.onlyJpgPngWebpImagesOr",
  DOCUMENT_DUPLICATE: "common.thisFileWasAlreadyUploaded",
  DUPLICATE_INVOICE: "common.anInvoiceWithTheSameSupplier",
  DOCUMENT_STATE: "common.thisDocumentIsNoLongerAt",
  DAILY_SALE_EXISTS: "common.salesForThisDayWereAlready",
  ARC_ONLY: "common.walletsAreOnlyForArcTestnet",
  PASSKEY_INVALID: "common.thePasskeyCouldNotBeVerified",
  WALLET_ADDRESS_MISMATCH: "common.theWalletAddressCircleReturnedDoes",
  UPSTREAM_UNAVAILABLE: "common.anOutsideServiceCircleOrArc",
  ASSISTANT_UNAVAILABLE: "common.theAiAssistantCouldNotAnswer",
  INTERNAL: "common.somethingWentWrongPleaseTryAgain",
};

export const AUDIT_ACTION_LABEL: Record<string, string> = {
  "assistant.asked": "common.askedTheAiAssistant",
  "store.create": "common.createAStore",
  "wallet.link": "common.linkedTheOwnerWallet",
  "wallet.relink": "common.updatedTheOwnerWallet",
  "store.update": "common.editedStoreDetails",
  "member.add": "common.addedAMember",
  "member.reactivate": "common.reactivatedAMember",
  "member.update": "common.editedAMember",
  "product.create": "common.addProduct",
  "product.update": "common.editedAProduct",
  "inventory.move": "common.recordedAStockMovement",
  "inventory.count": "common.stockCount",
  "inventory.correct": "common.correctedAStockMovement",
  "import.apply": "common.importedDataFromCsv",
  "document.upload": "common.uploadedADocument",
  "document.draft_save": "common.savedADocumentDraft",
  "document.confirm": "common.confirmedADocumentIntoStock",
  "document.retry": "common.readADocumentAgain",
  "document.manual": "common.enteredADocumentByHand",
  "document.discard": "common.discardDocument",
  "sales.record": "common.recordDailySales",
  "sale.amount": "finance.auditSaleAmount",
  "sale.prices_filled": "finance.auditPricesFilled",
  "cost.set": "finance.auditCostSet",
  "cost.sync": "finance.auditCostSync",
};

export const MOVEMENT_LABEL: Record<string, string> = {
  OPENING: "common.openingStock",
  RECEIPT: "common.goodsIn",
  SALE: "common.sales",
  SHRINKAGE: "common.shrinkage",
  CUSTOMER_RETURN: "common.customerReturn",
  SUPPLIER_RETURN: "common.returnToSupplier",
  COUNT_ADJUSTMENT: "common.stockCount",
  CORRECTION: "common.correct",
};

/** where the cost of a ledger line comes from */
export const COST_BASIS_LABEL: Record<string, string> = {
  PURCHASE_ORDER: "finance.basisOrder",
  INVOICE: "finance.basisInvoice",
  ENTERED: "common.manualEntry",
  AVERAGE: "finance.averageCost",
  REVERSAL: "common.correct",
  UNKNOWN: "finance.basisUnknown",
};
export const COST_GAP_LABEL = {
  COST_MISSING: "finance.costMissing",
  MIXED_CURRENCY: "finance.costMixed",
} as const;

export const STOCK_STATUS_LABEL = {
  UNKNOWN: "common.noStockFigure",
  OUT: "common.outOfStock",
  LOW: "common.lowStock",
  OK: "common.inStock",
} as const;

export const DOCUMENT_STATUS_LABEL: Record<string, string> = {
  QUEUED: "common.waitingToBeRead",
  PROCESSING: "common.beingRead",
  NEEDS_REVIEW: "common.needsReview",
  FAILED: "common.couldNotBeRead",
  CONFIRMED: "common.addedToStock",
  DISCARDED: "common.discarded",
};

export const DOCUMENT_ERROR_LABEL: Record<string, string> = {
  PDF_NO_TEXT: "common.thisPdfIsAScanWithout",
  NO_TEXT: "common.noTextWasFoundInThe",
  TIMEOUT: "common.readingTookTooLongTryAgain",
  ENGINE_FAILED: "common.theTextReaderFailedTryAgain",
  UNSUPPORTED: "common.thisTypeOfFileCannotBe",
  STORAGE_UNAVAILABLE: "common.fileStorageIsTemporarilyUnavailableThe",
  FILE_MISSING: "common.theOriginalFileWasNotFound",
  ATTEMPTS_EXHAUSTED: "common.severalAttemptsFailedEnterItBy",
};

export const FILE_REJECT_LABEL: Record<string, string> = {
  EMPTY: "common.theFileIsEmpty",
  TOO_LARGE: "common.theFileIsTooLargeAt2",
  UNSUPPORTED_TYPE: "common.onlyJpgPngWebpImagesOr",
  HEIC_UNSUPPORTED: "common.heicImagesAreNotSupportedYet",
  CORRUPT: "common.theFileIsDamagedOrHas",
  TOO_MANY_PAGES: "common.thePdfHasTooManyPages",
  IMAGE_TOO_LARGE: "common.theImageResolutionIsTooHigh",
  ENCRYPTED_PDF: "common.thePdfHasAPasswordRemove",
};

export function confidenceTier(c: number): { label: string; tone: "success" | "warning" | "danger" } {
  if (c >= 0.85) return { label: "common.high", tone: "success" };
  if (c >= 0.6) return { label: "common.medium", tone: "warning" };
  return { label: "common.low", tone: "danger" };
}
