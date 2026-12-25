/**
 * Checks a bucket and its token with the app's own storage driver, before a service depends on them:
 *   STORAGE_DRIVER=r2 STORAGE_ENDPOINT=… STORAGE_BUCKET=… STORAGE_ACCESS_KEY=… STORAGE_SECRET_KEY=… \
 *     pnpm --filter @stockai/worker storage:check
 * Exit code 1: the service cannot work. 2: only the signed upload failed, which browsers use and the worker does not.
 * Writes two tiny objects under random keys and deletes them. Settings come from the environment only.
 */
import { randomUUID } from "node:crypto";
import { createStorage, StorageError } from "@stockai/documents";
import { safeErrorMessage } from "@stockai/shared";

let failed = false;
let signedFailed = false;
async function step(name: string, run: () => Promise<boolean>, signed = false) {
  const fail = () => (signed ? (signedFailed = true) : (failed = true));
  try {
    const ok = await run();
    console.log(`${ok ? "PASS" : "FAIL"} ${name}`);
    if (!ok) fail();
  } catch (e) {
    console.log(`FAIL ${name}: ${safeErrorMessage(e, 200)}`);
    fail();
  }
}

try {
  const storage = createStorage();
  const key = `${randomUUID()}/${randomUUID()}`;
  const staged = `uploads/${randomUUID()}/${randomUUID()}`;
  const body = Buffer.from(`StockAI storage check ${key}`);
  try {
    await step("bucket reachable with this key", async () => (await storage.ping(), true));
    if (!failed) {
      await step("write", async () => (await storage.put(key, body, { contentType: "text/plain" }), true));
      await step("size and checksum kept", async () => {
        const h = await storage.head(key);
        return h?.size === body.length && h.sha256 !== null;
      });
      await step("read back the same bytes", async () => (await storage.get(key)).equals(body));
      await step("repeating the same write succeeds", async () => (await storage.put(key, body, { contentType: "text/plain" }), true));
      await step("different content under the same key is refused", async () => {
        try {
          await storage.put(key, Buffer.from("other"), { contentType: "text/plain" });
          return false;
        } catch (e) {
          return e instanceof StorageError && e.code === "CONFLICT";
        }
      });
      if (storage.signedUpload) {
        const signed = await storage.signedUpload(staged, { size: body.length, contentType: "image/png", expiresSeconds: 60 });
        const send = async (b: Buffer) => (await fetch(signed.url, { method: "PUT", headers: signed.headers, body: new Uint8Array(b) })).status;
        await step("signed upload refuses another size", async () => (await send(Buffer.concat([body, body]))) >= 400, true);
        await step("signed upload", async () => (await send(body)) === 200, true);
        await step("signed upload works only once", async () => (await send(body)) === 412, true);
      }
    }
  } finally {
    // an empty result is the proof that delete works
    await step("delete", async () => {
      await storage.delete(key);
      if (storage.signedUpload) await storage.delete(staged);
      return (await storage.head(key)) === null && (!storage.signedUpload || (await storage.head(staged)) === null);
    });
  }
} catch (e) {
  console.error(safeErrorMessage(e, 500));
  failed = true;
}
process.exitCode = failed ? 1 : signedFailed ? 2 : 0;
