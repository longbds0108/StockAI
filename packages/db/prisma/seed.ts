/**
 * Deterministic SYNTHETIC demo data (spec §12.1). Safe to re-run: every row is upserted
 * by a fixed id or natural key. No real people, customers, sales or transactions.
 * Sales history arrives with the ledger in M1.
 */
import path from "node:path";
import { config } from "dotenv";
import { createPrismaClient } from "../src/index";

config({ path: path.resolve(import.meta.dirname, "../../../.env"), quiet: true });

if (process.env.APP_ENV && process.env.APP_ENV !== "local" && process.env.SEED_ALLOW !== "true") {
  console.error("Refusing to seed outside APP_ENV=local (set SEED_ALLOW=true to override).");
  process.exit(1);
}

const db = createPrismaClient(process.env.DATABASE_URL ?? "");

const ID = {
  owner: "00000000-0000-4000-8000-000000000001",
  manager: "00000000-0000-4000-8000-000000000002",
  staff: "00000000-0000-4000-8000-000000000003",
  arcOwner: "00000000-0000-4000-8000-000000000004",
  vndStore: "00000000-0000-4000-8000-0000000000a1",
  arcStore: "00000000-0000-4000-8000-0000000000a2",
} as const;

const USERS = [
  { id: ID.owner, email: "demo.owner@stockai.local", name: "Chủ cửa hàng (demo)" },
  { id: ID.manager, email: "demo.manager@stockai.local", name: "Quản lý (demo)" },
  { id: ID.staff, email: "demo.staff@stockai.local", name: "Nhân viên (demo)" },
  { id: ID.arcOwner, email: "arc.owner@stockai.local", name: "Chủ cửa hàng Arc (demo)" },
];

// sku, name, unit, pack, est/day, safety, lead days, price VND
const VND_PRODUCTS: [string, string, string, number, string, number, number, number][] = [
  ["COCA-330", "Coca-Cola lon 330ml", "lon", 24, "15", 20, 2, 10000],
  ["PEPSI-330", "Pepsi lon 330ml", "lon", 24, "10", 12, 2, 10000],
  ["AQUA-500", "Nước suối Aquafina 500ml", "chai", 24, "18", 24, 1, 5000],
  ["LAVIE-1500", "Nước khoáng La Vie 1,5L", "chai", 12, "6", 6, 1, 10000],
  ["SUA-TUOI-1L", "Sữa tươi tiệt trùng 1L", "hộp", 12, "4", 12, 2, 32000],
  ["SUA-HOP-180", "Sữa hộp 180ml", "hộp", 48, "20", 24, 2, 8000],
  ["MI-TOM-CC", "Mì gói tôm chua cay", "gói", 30, "25", 30, 2, 4500],
  ["MI-LY-BO", "Mì ly vị bò", "ly", 24, "6", 8, 2, 12000],
  ["BANH-CUSTARD", "Bánh bông lan hộp 12", "hộp", 12, "2", 3, 3, 60000],
  ["BANH-QUY-SOCO", "Bánh quy sô-cô-la", "gói", 24, "5", 6, 3, 15000],
  ["SNACK-TOM", "Snack tôm cay", "gói", 20, "8", 10, 3, 6000],
  ["CAFE-HOA-TAN", "Cà phê hòa tan hộp 18 gói", "hộp", 24, "2", 4, 3, 55000],
  ["TRA-XANH-455", "Trà xanh đóng chai 455ml", "chai", 24, "8", 12, 2, 10000],
  ["NANG-LUONG-250", "Nước tăng lực lon 250ml", "lon", 24, "6", 12, 2, 12000],
  ["TRUNG-GA-10", "Trứng gà vỉ 10 quả", "vỉ", 1, "5", 4, 1, 35000],
  ["BANH-MI-GOI", "Bánh mì sandwich gói", "gói", 1, "4", 4, 1, 25000],
  ["DAU-AN-1L", "Dầu ăn 1L", "chai", 12, "1.5", 3, 3, 55000],
  ["NUOC-MAM-500", "Nước mắm 500ml", "chai", 12, "1", 3, 4, 40000],
  ["DUONG-1KG", "Đường trắng 1kg", "gói", 10, "1", 2, 3, 28000],
  ["GIAY-VS-10", "Giấy vệ sinh lốc 10 cuộn", "lốc", 6, "0.8", 2, 5, 70000],
];

// Arc demo store: same kind of goods, no VND prices (USDC test prices come with M4/M5).
const ARC_PRODUCTS: [string, string, string, number][] = [
  ["ARC-WATER-500", "Demo water 500ml", "bottle", 24],
  ["ARC-SODA-330", "Demo soda 330ml", "can", 24],
  ["ARC-NOODLE", "Demo instant noodles", "pack", 30],
  ["ARC-MILK-1L", "Demo milk 1L", "carton", 12],
];

async function main() {
  for (const u of USERS) {
    await db.user.upsert({ where: { id: u.id }, update: { name: u.name, email: u.email }, create: u });
  }

  const stores = [
    { id: ID.vndStore, ownerUserId: ID.owner, name: "DEMO VND STORE", category: "GROCERY" as const, mode: "WEB2_VND" as const },
    { id: ID.arcStore, ownerUserId: ID.arcOwner, name: "ARC TESTNET DEMO", category: "GROCERY" as const, mode: "ARC_TESTNET" as const },
  ];
  for (const s of stores) {
    await db.store.upsert({ where: { id: s.id }, update: { name: s.name }, create: { ...s, isSynthetic: true } });
  }

  const memberships = [
    { storeId: ID.vndStore, userId: ID.owner, role: "OWNER" as const },
    { storeId: ID.vndStore, userId: ID.manager, role: "MANAGER" as const },
    { storeId: ID.vndStore, userId: ID.staff, role: "STAFF" as const },
    { storeId: ID.arcStore, userId: ID.arcOwner, role: "OWNER" as const },
  ];
  for (const m of memberships) {
    await db.membership.upsert({
      where: { storeId_userId: { storeId: m.storeId, userId: m.userId } },
      update: { role: m.role, active: true },
      create: m,
    });
  }

  for (const [sku, name, baseUnit, packSize, eds, safetyStock, leadDays, price] of VND_PRODUCTS) {
    const data = { name, baseUnit, packSize, estimatedDailySales: eds, safetyStock, leadDays, priceMinor: BigInt(price), priceCurrency: "VND" };
    await db.product.upsert({
      where: { storeId_sku: { storeId: ID.vndStore, sku } },
      update: data,
      create: { storeId: ID.vndStore, sku, ...data },
    });
  }
  for (const [sku, name, baseUnit, packSize] of ARC_PRODUCTS) {
    await db.product.upsert({
      where: { storeId_sku: { storeId: ID.arcStore, sku } },
      update: { name, baseUnit, packSize },
      create: { storeId: ID.arcStore, sku, name, baseUnit, packSize, leadDays: 1 },
    });
  }

  const counts = {
    users: await db.user.count({ where: { id: { in: USERS.map((u) => u.id) } } }),
    stores: await db.store.count({ where: { isSynthetic: true } }),
    vndProducts: await db.product.count({ where: { storeId: ID.vndStore } }),
    arcProducts: await db.product.count({ where: { storeId: ID.arcStore } }),
  };
  console.log("Seeded synthetic demo data:", counts);
  console.log("Sign in locally with demo.owner@stockai.local (magic link is printed by `pnpm dev`).");
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
