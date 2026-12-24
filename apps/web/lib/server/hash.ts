import { createHash } from "node:crypto";

/** JSON with sorted keys, bigint as string: stable input for hashing. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_k, v) => {
    if (typeof v === "bigint") return v.toString();
    if (v && typeof v === "object" && !Array.isArray(v) && !(v instanceof Date)) {
      return Object.fromEntries(Object.keys(v).sort().map((k) => [k, (v as Record<string, unknown>)[k]]));
    }
    return v;
  });
}

export const sha256 = (input: string) => createHash("sha256").update(input).digest("hex");
export const hashObject = (value: unknown) => sha256(canonicalJson(value));
