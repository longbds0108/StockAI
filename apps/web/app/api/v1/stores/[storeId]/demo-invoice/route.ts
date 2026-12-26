import { fileRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { demoInvoice } from "@/lib/server/services/demo-store";

export const runtime = "nodejs";

export const GET = fileRoute<{ storeId: string }>(async ({ actor, params }) => {
  const access = await requireStoreAccess(actor, params.storeId, "document.upload");
  return { body: await demoInvoice(access), contentType: "application/pdf", fileName: "sample-invoice-SYNTHETIC.pdf" };
});
