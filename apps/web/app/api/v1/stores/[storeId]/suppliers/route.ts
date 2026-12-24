import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { objectBody } from "@/lib/server/http/body";
import { createSupplier, listSuppliers } from "@/lib/server/services/suppliers";

export const runtime = "nodejs";
type P = { storeId: string };

export const GET = apiRoute<P>(async ({ actor, params, url }) => {
  const access = await requireStoreAccess(actor, params.storeId, "supplier.read");
  const status = url.searchParams.get("status");
  return { data: await listSuppliers(access, { q: url.searchParams.get("q") ?? undefined, status: status === "ACTIVE" || status === "INACTIVE" ? status : undefined }) };
});

export const POST = apiRoute<P>(async ({ actor, params, body, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "supplier.manage");
  return { status: 201, data: await createSupplier(access, objectBody(body) as never, requestId) };
});
