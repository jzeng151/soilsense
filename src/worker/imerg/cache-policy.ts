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

function windowTtl(value: Subset | Comparison, stream: Stream): number {
  const ttl = stream === "final" ? imergTtlSeconds(stream) : Math.floor(remainingMs(value) / 1000);
  if (!(ttl > 0)) throw new Error("Late observations expired during retrieval");
  return ttl;
}

export async function readWindow<T extends Subset | Comparison>(db: D1Database, key: string, stream: Stream): Promise<T | null> {
  try {
    const row = await db.prepare("SELECT value, expires_at FROM cache WHERE key = ?1").bind(key).first<{ value: string; expires_at: number }>();
    if (!row || !(row.expires_at > Date.now())) return null;
    const value = JSON.parse(row.value) as T;
    return stream === "final" || remainingMs(value) > 0 ? value : null;
  } catch { return null; }
}

export async function cachedSubset(db: D1Database | undefined, key: string, stream: Stream, force: boolean, load: () => Promise<Subset>): Promise<Subset> {
  if (!db || (stream === "final" && !force)) return (await cached(db, key, imergTtlSeconds(stream), load)).value;
  if (!force) {
    const hit = await readWindow<Subset>(db, key, stream);
    if (hit) return hit;
  }
  const value = await load();
  await putCached(db, key, windowTtl(value, stream), value);
  return value;
}

/** Publish unless the unexpired comparison has a day this one lacks. Returns false if that one was kept.
 *  The check is part of the write: a separate read could fail, or race another refresh. */
export async function publishComparison(db: D1Database, key: string, stream: Stream, value: Comparison): Promise<boolean> {
  const ttl = windowTtl(value, stream), now = Date.now();
  const row = await db.prepare(`INSERT INTO cache (key, value, expires_at, created_at) VALUES (?1, ?2, ?3, ?4)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at, created_at = excluded.created_at
    WHERE CASE WHEN cache.expires_at <= ?4 OR NOT json_valid(cache.value) THEN 1 ELSE
      NOT EXISTS (SELECT 1 FROM json_each(cache.value, '$.power.values') AS day
        WHERE day.type <> 'null' AND json_extract(?2, '$.power.values[' || day.key || ']') IS NULL)
      AND NOT EXISTS (SELECT 1 FROM json_each(cache.value, '$.imerg.observations') AS day
        WHERE json_extract(day.value, '$.mm') IS NOT NULL AND json_extract(?2, '$.imerg.observations[' || day.key || '].mm') IS NULL)
    END
    RETURNING key`).bind(key, JSON.stringify(value), now + ttl * 1000, now).first();
  return row !== null;
}
