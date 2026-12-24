import { createProductSchema, paginationSchema } from "@stockai/shared";
import { z } from "zod";
import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { createProduct, listProducts } from "@/lib/server/services/products";

export const runtime = "nodejs";
type P = { storeId: string };

const listQuery = paginationSchema.extend({
  q: z.string().trim().max(120).optional(),
  active: z.enum(["true", "false"]).optional(),
});

export const GET = apiRoute<P>(async ({ actor, params, url }) => {
  const access = await requireStoreAccess(actor, params.storeId, "product.read");
  const q = listQuery.parse(Object.fromEntries(url.searchParams));
  const { items, nextCursor } = await listProducts(access, {
    limit: q.limit,
    cursor: q.cursor,
    q: q.q || undefined,
    active: q.active === undefined ? undefined : q.active === "true",
  });
  return { data: items, nextCursor };
});

export const POST = apiRoute<P>(async ({ actor, params, body, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "product.create");
  return { status: 201, data: await createProduct(access, createProductSchema.parse(body), requestId) };
});
