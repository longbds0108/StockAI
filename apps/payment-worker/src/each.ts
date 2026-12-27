/**
 * Runs `work` for every id. One vault or operation that fails (its data, its contract) must not stop the others: every
 * store's payments depend on this loop. When the network itself is down, `alive` throws and the whole round stops, so the
 * loop waits instead of failing once for each vault. What keeps failing is reported once an hour, not on every round.
 */
const HOUR = 3_600_000;
const reported = new Map<string, number>();
export async function forEachAlone(ids: string[], work: (id: string) => Promise<void>, opts: { alive: () => Promise<unknown>; report: (id: string, error: unknown) => void; stop?: () => boolean }) {
  for (const id of ids) {
    if (opts.stop?.()) return;
    try {
      await work(id);
      reported.delete(id);
    } catch (e) {
      await opts.alive();
      if (Date.now() - (reported.get(id) ?? 0) < HOUR) continue;
      reported.set(id, Date.now());
      opts.report(id, e);
    }
  }
}
