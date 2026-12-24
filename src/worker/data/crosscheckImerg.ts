import { ATTRIBUTION, gridPoint, PRODUCTS, retrieveSubset, type Observation, type Subset } from "../imerg/client";
import { DAY_SECONDS, limitMemoryExpiry, rememberMemoryIfMissing } from "../lib/cache";

const dayPrefix = (gridKey: string, date: string) => `imerg-day:V07:dap4-qa2:final:${gridKey}:${date}:`;
const retentionMs = 365 * DAY_SECONDS * 1000;

function validateDay(value: Observation, date: string) {
  if (value.date !== date || !Number.isInteger(value.count) || value.count < 0 || value.count > 48 ||
      typeof value.revision !== "string" || !value.revision.trim() || typeof value.sourceUrl !== "string" ||
      !value.sourceUrl.startsWith("https://gpm1.gesdisc.eosdis.nasa.gov/opendap/GPM_L3/GPM_3IMERGDF.07/") ||
      (value.mm !== null && (!Number.isFinite(value.mm) || value.mm < 0 || value.mm > 2000 || value.count !== 48))) {
    throw new Error("Invalid IMERG observation");
  }
}

function validAcquisition(value: Observation, now: number): number | null {
  const acquired = "acquiredAtMs" in value ? value.acquiredAtMs : undefined;
  return typeof acquired === "number" && Number.isSafeInteger(acquired) && acquired <= now && acquired + retentionMs > now
    ? acquired : null;
}

function publicationRecords(gridKey: string, dates: string[], subset: Subset) {
  // These are shared IMERG Final day keys, not 30-day PRISM CSV records.
  const now = Date.now();
  if (subset.schema !== "soilsense.imerg-point/v1" || subset.stream !== "final" || subset.product.shortName !== PRODUCTS.final.shortName ||
      subset.product.version !== PRODUCTS.final.version || subset.units !== "mm/day" || subset.timeStandard !== "UTC" ||
      subset.grid.key !== gridKey || subset.start !== dates[0] || subset.end !== dates.at(-1) ||
      subset.observations.length !== dates.length || !Number.isFinite(Date.parse(subset.retrievedAt))) {
    throw new Error("Invalid IMERG subset");
  }
  const records = [];
  for (const [i, date] of dates.entries()) {
    const value = subset.observations[i]!;
    validateDay(value, date);
    const key = dayPrefix(gridKey, date) + value.revision;
    const acquired = validAcquisition(value, now);
    if (acquired === null) {
      // A demo warm can hydrate a legacy day. Remove every unusable input
      // before the single retry, not just the first one we encounter.
      limitMemoryExpiry(key, value, 0);
      continue;
    }
    records.push({ key, value: JSON.stringify(value), expires_at: acquired + retentionMs, created_at: acquired });
  }
  // Even a newly assembled window may already contain an expired day.
  const windowKey = `imerg:V07:dap4-qa2:final:${gridKey}:${subset.start}:${subset.end}`;
  const complete = records.length === dates.length;
  limitMemoryExpiry(windowKey, subset, complete ? Math.min(...records.map(r => r.expires_at)) : 0);
  if (complete) return records;
  // The demo adapter can load only the wrapper into memory. Keep its valid
  // points available for the retry under the exact same revision and TTL.
  for (const r of records) rememberMemoryIfMissing(r.key, r.value, r.expires_at);
  return null;
}

/** Publish even memory hits: an adapter cache hit is not evidence of D1 persistence. */
export async function warmCrosscheckImerg(db: D1Database, token: string | undefined, lat: number, lon: number, dates: string[]) {
  const grid = gridPoint(lat, lon);
  // Bypass per-metadata and per-day D1 traffic (66 queries cold) on both
  // attempts. Never retry a provider error or a publication conflict here.
  const load = () => retrieveSubset({ EARTHDATA_TOKEN: token }, lat, lon, dates[0]!, dates.at(-1)!, "final");
  let subset = await load();
  let records = publicationRecords(grid.key, dates, subset);
  if (!records) {
    subset = await load();
    records = publicationRecords(grid.key, dates, subset);
    if (!records) throw new Error("Invalid or expired IMERG acquisition");
  }
  // Compare inside the write, not against a preflight read another isolate can
  // race. Compare acquisitions, not adapter write times or shortened TTLs.
  // An identical point can correct its own deadline. For unstamped legacy
  // rows require acquisition at or after the write, without reducing TTL.
  const write = await db.prepare(`INSERT INTO cache (key, value, expires_at, created_at)
    VALUES ${dates.map(() => "(?, ?, ?, ?)").join(", ")}
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at, created_at = excluded.created_at
    WHERE excluded.created_at > json_extract(cache.value, '$.acquiredAtMs')
       OR (excluded.value = cache.value AND
           (excluded.created_at <> cache.created_at OR excluded.expires_at <> cache.expires_at))
       OR (json_extract(cache.value, '$.acquiredAtMs') IS NULL AND
           excluded.created_at >= cache.created_at AND excluded.expires_at >= cache.expires_at)`)
    .bind(...records.flatMap(r => [r.key, r.value, r.expires_at, r.created_at])).run();
  if (!write.success) throw new Error("IMERG publication failed");
  const saved = await readDays(db, grid.key, dates);
  if (records.some((r, i) => {
    const row = saved[i];
    return !row || row.key !== r.key || row.value !== r.value || row.expires_at !== r.expires_at || row.created_at !== r.created_at;
  })) throw new Error("IMERG read-back mismatch");
  return subset;
}

/** Read the public winner, not just the revision the writer tried to publish. */
async function readDays(db: D1Database, gridKey: string, dates: string[]) {
  const rows = await Promise.all(dates.map(async date => {
    const prefix = dayPrefix(gridKey, date);
    // The next ASCII character after the terminal ':' is ';'. This exact
    // primary-key range avoids LIKE's '_' wildcard and D1's 50-byte limit.
    const row = await db.prepare(`SELECT key, value, expires_at, created_at FROM cache
      WHERE key >= ? AND key < ? AND expires_at > ?
      ORDER BY expires_at DESC, key DESC LIMIT 1`)
      .bind(prefix, prefix.slice(0, -1) + ";", Date.now()).first<{ key: string; value: string; expires_at: number; created_at: number }>();
    if (!row) return null;
    const value = JSON.parse(row.value) as Observation;
    validateDay(value, date);
    if (row.key !== prefix + value.revision) throw new Error("IMERG revision mismatch");
    return { ...row, observation: value };
  }));
  // D1 can return a row that was live when bound but expired in transit.
  const now = Date.now();
  return rows.map(row => {
    if (!row || row.expires_at <= now) return null;
    // Legacy observations have only the storage deadline. Stamped points
    // must also be live on their own clock, even if written to D1 later.
    if ("acquiredAtMs" in row.observation && validAcquisition(row.observation, now) === null) return null;
    return row;
  });
}

/** Reuse next's validated daily DAP4 cache, without exposing public Earthdata warming. */
export async function getCrosscheckImerg(db: D1Database | undefined, lat: number, lon: number, dates: string[]) {
  if (!db) throw new Error("IMERG cache unavailable");
  const grid = gridPoint(lat, lon);
  const saved = await readDays(db, grid.key, dates);
  const observations = saved.map((row, i) => row?.observation ?? { date: dates[i]!, mm: null, count: 0, sourceUrl: "", revision: "not cached" });
  return { id: "IMERG Final V07 (cached)", dayBoundary: "UTC midnight", rows: observations.map(d => ({ date: d.date, rain: d.mm, tmin: null, tmax: null })), observations, retrievedAt: null, source: { product: PRODUCTS.final.shortName + " V07", attribution: ATTRIBUTION, grid, units: "mm/day", provenance: "Validated IMERG DAP4 day-cache; acquisition time is per observation where recorded. Missing cache is not zero.", doi: PRODUCTS.final.doi } };
}