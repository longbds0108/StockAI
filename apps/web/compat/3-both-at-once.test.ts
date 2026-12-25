import { expect, test } from "vitest";
import { access, getDb, inv, load, move } from "./common";

/**
 * The release before this one locks stock first and the store second; this one the other way round (lockStoreRow). While
 * a deployment replaces one by the other, PostgreSQL may therefore end a write with "deadlock detected" (after a second),
 * and a write that waited longer than 5 seconds expires. Nothing of it is saved, the person is asked to try again, and
 * does, as here. Every retry is counted and shown; any other error fails the step. neon-branch-check.sh then counts the
 * rows of both versions together: none lost, none twice.
 */
const TRY_AGAIN = /deadlock|40P01|expired transaction/i;

test("both releases write the same product at the same time", async () => {
  const { other: s } = load();
  let retries = 0;
  const write = async (i: number) => {
    for (let attempt = 1; ; attempt++) {
      try {
        return (await move(s, s.b, i % 2 ? "SALE" : "RECEIPT", 1)).id as string;
      } catch (e) {
        if (attempt === 10 || !TRY_AGAIN.test(String((e as Error).message))) throw e;
        retries++;
        await new Promise((r) => setTimeout(r, 200 + Math.random() * 1500)); // people do not press again in the same instant
      }
    }
  };
  const writers = Number(process.env.COMPAT_WRITERS ?? 8);
  const ids = await Promise.all(Array.from({ length: writers }, (_, i) => write(i)));
  process.stdout.write(`COMPAT_RETRIES ${retries} of ${writers}\n`);
  // each write is there exactly once, and stock equals the ledger
  expect(new Set(ids).size).toBe(writers);
  expect(await getDb().inventoryMovement.count({ where: { id: { in: ids }, storeId: s.storeId } })).toBe(writers);
  expect(await inv.reconcileStore(await access(s))).toEqual([]);
});
