import { isUniqueViolation, Prisma } from "@stockai/db";
import { AppError, LEGACY_CURRENCY, type CreateProductInput, type UpdateProductInput } from "@stockai/shared";
import { getDb } from "../db";
import { isUuid, type StoreAccess } from "../permissions/access";
import { amountOut } from "../procurement/money";
import { recordAudit } from "./audit";
import { forecastSettingsChanged, queueSettingsRefresh } from "./forecast";
import { lockStoreRow } from "./procurement-common";

export type ProductDto = {
  id: string;
  sku: string;
  barcode: string | null;
  name: string;
  baseUnit: string;
  packSize: number;
  estimatedDailySales: string | null;
  safetyStock: number;
  leadDays: number;
  minQty: number | null;
  maxQty: number | null;
  moq: number | null;
  reviewDays: number;
  priceCurrency: string;
  priceMinor: string | null;
  /** pre-ADR-005 key: null unless the price is in VND */
  priceVnd: string | null;
  active: boolean;
  version: number;
  createdAt: string;
  updatedAt: string;
};

type Row = Prisma.ProductGetPayload<object>;

const toDto = (p: Row): ProductDto => ({
  id: p.id,
  sku: p.sku,
  barcode: p.barcode,
  name: p.name,
  baseUnit: p.baseUnit,
  packSize: p.packSize,
  estimatedDailySales: p.estimatedDailySales?.toString() ?? null,
  safetyStock: p.safetyStock,
  leadDays: p.leadDays,
  minQty: p.minQty,
  maxQty: p.maxQty,
  moq: p.moq,
  reviewDays: p.reviewDays,
  priceCurrency: p.priceCurrency,
  ...amountOut("price", p.priceMinor, p.priceCurrency),
  active: p.active,
  version: p.version,
  createdAt: p.createdAt.toISOString(),
  updatedAt: p.updatedAt.toISOString(),
});

function toData(input: Partial<CreateProductInput & { active: boolean }>) {
  const data: Prisma.ProductUncheckedUpdateInput = {};
  for (const [k, v] of Object.entries(input)) {
    if (v === undefined) continue;
    if (k === "priceMinor") data.priceMinor = v === null ? null : BigInt(v as string);
    else if (k === "priceVnd") {
      data.priceMinor = v === null ? null : BigInt(v as string);
      if (v !== null) data.priceCurrency = LEGACY_CURRENCY;
    }
    else if (k === "estimatedDailySales") data.estimatedDailySales = v === null ? null : new Prisma.Decimal(v as string);
    else (data as Record<string, unknown>)[k] = v;
  }
  return data;
}

function mapUniqueError(err: unknown): never {
  if (isUniqueViolation(err, "sku")) throw new AppError("SKU_TAKEN", "Another product in this store already uses this SKU");
  if (isUniqueViolation(err, "barcode"))
    throw new AppError("BARCODE_TAKEN", "Another product in this store already uses this barcode");
  throw err;
}

export async function createProduct(access: StoreAccess, input: CreateProductInput, requestId?: string) {
  try {
    return await getDb().$transaction(async (tx) => {
      await lockStoreRow(tx, access.storeId);
      const store = await tx.store.findUniqueOrThrow({ where: { id: access.storeId }, select: { currency: true } });
      const row = await tx.product.create({
        data: { priceCurrency: store.currency, ...(toData(input) as Prisma.ProductUncheckedCreateInput), storeId: access.storeId },
      });
      const dto = toDto(row);
      await recordAudit(tx, {
        storeId: access.storeId,
        actorId: access.userId,
        action: "product.create",
        resource: "product",
        resourceId: row.id,
        after: dto,
        requestId,
      });
      // a new product may need a forecast (owner estimate, count): queue a refresh in the same transaction
      if (forecastSettingsChanged(null, dto as unknown as Record<string, unknown>)) {
        await queueSettingsRefresh(tx, access.storeId, access.userId, requestId);
      }
      return dto;
    });
  } catch (err) {
    mapUniqueError(err);
  }
}

export async function getProduct(access: StoreAccess, productId: string): Promise<ProductDto> {
  if (!isUuid(productId)) throw new AppError("NOT_FOUND", "Product not found");
  const row = await getDb().product.findFirst({ where: { id: productId, storeId: access.storeId } });
  if (!row) throw new AppError("NOT_FOUND", "Product not found");
  return toDto(row);
}

export async function listProducts(
  access: StoreAccess,
  opts: { limit: number; cursor?: string; q?: string; active?: boolean },
): Promise<{ items: ProductDto[]; nextCursor: string | null }> {
  const where: Prisma.ProductWhereInput = { storeId: access.storeId };
  if (opts.active !== undefined) where.active = opts.active;
  if (opts.q) {
    where.OR = [
      { name: { contains: opts.q, mode: "insensitive" } },
      { sku: { contains: opts.q, mode: "insensitive" } },
      { barcode: opts.q },
    ];
  }
  if (opts.cursor && !(await getDb().product.findFirst({ where: { id: opts.cursor, storeId: access.storeId }, select: { id: true } }))) {
    throw new AppError("BAD_REQUEST", "Invalid cursor");
  }
  const rows = await getDb().product.findMany({
    where,
    orderBy: [{ name: "asc" }, { id: "asc" }],
    take: opts.limit + 1,
    ...(opts.cursor ? { cursor: { id: opts.cursor }, skip: 1 } : {}),
  });
  const page = rows.slice(0, opts.limit);
  return { items: page.map(toDto), nextCursor: rows.length > opts.limit ? (page[page.length - 1]?.id ?? null) : null };
}

/** Optimistic concurrency: the caller must send the version it last read. Stock is not editable here. */
export async function updateProduct(
  access: StoreAccess,
  productId: string,
  expectedVersion: number,
  input: UpdateProductInput,
  requestId?: string,
): Promise<ProductDto> {
  if (!isUuid(productId)) throw new AppError("NOT_FOUND", "Product not found");
  try {
    return await getDb().$transaction(async (tx) => {
      const before = await tx.product.findFirst({ where: { id: productId, storeId: access.storeId } });
      if (!before) throw new AppError("NOT_FOUND", "Product not found");
      const merged = { min: input.minQty ?? before.minQty, max: input.maxQty ?? before.maxQty };
      if (merged.min != null && merged.max != null && merged.min > merged.max) {
        throw new AppError("VALIDATION_FAILED", "Min must not exceed max", [{ path: "minQty", message: "Min must not exceed max" }]);
      }
      // changing only the currency would silently turn 10,000 dong into another amount
      if (input.priceCurrency && input.priceCurrency !== before.priceCurrency && before.priceMinor !== null && input.priceMinor === undefined) {
        throw new AppError("VALIDATION_FAILED", "Send the price together with its new currency", [{ path: "priceMinor", message: "Required" }]);
      }
      if (input.priceVnd != null && input.priceCurrency && input.priceCurrency !== LEGACY_CURRENCY) {
        throw new AppError("VALIDATION_FAILED", "priceVnd is only for VND", [{ path: "priceVnd", message: "Use priceMinor" }]);
      }
      const { count } = await tx.product.updateMany({
        where: { id: productId, storeId: access.storeId, version: expectedVersion },
        data: { ...(toData(input) as Prisma.ProductUpdateManyMutationInput), version: { increment: 1 } },
      });
      if (count === 0) {
        throw new AppError("VERSION_CONFLICT", "This product was changed by someone else. Reload and try again.", {
          currentVersion: before.version,
        });
      }
      const after = await tx.product.findUniqueOrThrow({ where: { id: productId } });
      await recordAudit(tx, {
        storeId: access.storeId,
        actorId: access.userId,
        action: "product.update",
        resource: "product",
        resourceId: productId,
        before: toDto(before),
        after: toDto(after),
        requestId,
      });
      // only the settings that feed the forecast; a rename or a note does not queue a run
      if (forecastSettingsChanged(before as unknown as Record<string, unknown>, after as unknown as Record<string, unknown>)) {
        await queueSettingsRefresh(tx, access.storeId, access.userId, requestId);
      }
      return toDto(after);
    });
  } catch (err) {
    mapUniqueError(err);
  }
}
