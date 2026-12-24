import { cached, putCached } from "../lib/cache";
import type { Stream, Subset } from "./client";
import type { Comparison } from "./comparison";

/** Final retention is not a promise NASA will never reprocess a product. */
export const imergTtlSeconds = (stream: Stream): number => stream === "final" ? 365 * 86400 : 3600;

// Late retrievedAt is the oldest contributing point retrieval, not the wrapper write time.
function remainingMs(value: Subset | Comparison): number {
  const subset = "imerg" in value ? value.imerg : value;
  const age = Date.now() - Date.parse(subset.retrievedAt);
  return subset.stream === "late" && age >= 0 ? imergTtlSeconds("late") * 1000 - age : 0;
}

export async function readWindow<T extends Subset | Comparison>(db: D1Database, key: string, stream: Stream): Promise<T | null> {
  try {
    const row = await db.prepare("SELECT value, expires_at FROM cache WHERE key = ?1").bind(key).first<{ value: string; expires_at: number }>();
    if (!row || !(row.expires_at > Date.now())) return null;
    const value = JSON.parse(row.value) as T;
    return stream === "final" || remainingMs(value) > 0 ? value : null;
  } catch { return null; }
}

export async function cachedWindow<T extends Subset | Comparison>(db: D1Database | undefined, key: string, stream: Stream, force: boolean, load: () => Promise<T>): Promise<T> {
  if (!db || (stream === "final" && !force)) return (await cached(db, key, imergTtlSeconds(stream), load)).value;
  if (!force) {
    const hit = await readWindow<T>(db, key, stream);
    if (hit) return hit;
  }
  const value = await load();
  const ttl = stream === "final" ? imergTtlSeconds(stream) : Math.floor(remainingMs(value) / 1000);
  if (!(ttl > 0)) throw new Error("Late observations expired during retrieval");
  await putCached(db, key, ttl, value);
  return value;
}
