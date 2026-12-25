import type { Prisma } from "@stockai/db";

export const OCR_JOB = "OCR_EXTRACT";

/** Queue OCR for a document in the caller's transaction. `attempt` makes a manual retry a new job. */
export async function enqueueOcr(tx: Prisma.TransactionClient, input: { storeId: string; documentId: string; attempt: number }) {
  await tx.outboxJob.create({
    data: { storeId: input.storeId, type: OCR_JOB, aggregateId: input.documentId, dedupeKey: `ocr:${input.documentId}:${input.attempt}`, payload: {} },
  });
}
