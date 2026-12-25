import type { Env } from "../env";
import { cached } from "../lib/cache";
import { imergTtlSeconds, publishComparison, readWindow } from "./cache-policy";
import { retrieveSubset, shift, days, TIME_NOTE, type Subset, type Stream } from "./client";
export interface Comparison {
  state: "available";
  start: string;
  end: string;
  imergMm: number | null;
  powerMm: number | null;
  differenceMm: number | null;
  equivalentIntervals: false;
  note: string;
  imerg: Subset;
  power: { timeStandard: "LST"; units: "mm/day"; retrievedAt: string; sourceUrl: string; values: (number | null)[] };
}
export function compare(imerg: Subset, power: Comparison["power"]): Comparison {
  const complete = (v: (number | null)[]) => v.length === 14 && v.every((x) => x !== null && Number.isFinite(x) && x >= 0) ? (v as number[]).reduce((a, b) => a + b, 0) : null;
  const imergMm = complete(imerg.observations.map((d) => d.mm)), powerMm = complete(power.values);
  return { state: "available", start: imerg.start, end: imerg.end, imergMm, powerMm, differenceMm: imergMm === null || powerMm === null ? null : imergMm - powerMm, equivalentIntervals: false, note: TIME_NOTE, imerg, power };
}
export const comparisonKey = (field: string, end: string, stream: Stream) => `imerg-comparison:V07:${stream === "late" ? "qa2" : "qa1"}:${stream}:${field}:${end}`;
/** Refresh Late from source; Final retains its historical subset and day caches. */
export async function warmComparison(env: Env, f: { id: string; lat: number; lon: number }, end: string, stream: Stream, opts: { force?: boolean } = {}): Promise<Comparison> {
  const force = opts.force === true, key = comparisonKey(f.id, end, stream);
  const load = () => computeComparison(env, f, end, stream, force && stream === "late");
  if (!env.DB) return (await cached(undefined, key, imergTtlSeconds(stream), load)).value;
  if (!force) {
    const hit = await readWindow<Comparison>(env.DB, key, stream);
    if (hit) return hit;
  }
  const value = await load();
  if (await publishComparison(env.DB, key, stream, value)) return value;
  // An overlapping refresh can publish a fuller window while a manual warm is still loading.
  const kept = force ? null : await readWindow<Comparison>(env.DB, key, stream);
  if (kept) return kept;
  throw new Error("Refresh was incomplete; kept the current comparison");
}
async function computeComparison(env: Env, f: { id: string; lat: number; lon: number }, end: string, stream: Stream, refreshPoints: boolean): Promise<Comparison> {
  const start = shift(end, -13), dates = days(start, end);
  const imerg = await retrieveSubset(env, f.lat, f.lon, start, end, stream, fetch, refreshPoints);
  const q = new URLSearchParams({ parameters: "PRECTOTCORR", community: "AG", latitude: String(f.lat), longitude: String(f.lon), start: start.replaceAll("-", ""), end: end.replaceAll("-", ""), format: "JSON", "time-standard": "LST" });
  const sourceUrl = `https://power.larc.nasa.gov/api/temporal/daily/point?${q}`;
  const response = await fetch(sourceUrl, { signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error("POWER comparison unavailable");
  const raw = await response.json() as { header?: { fill_value?: number }; parameters?: { PRECTOTCORR?: { units?: string } }; properties?: { parameter?: { PRECTOTCORR?: Record<string, number> } } };
  if (raw.parameters?.PRECTOTCORR?.units !== "mm/day" || typeof raw.header?.fill_value !== "number" || !raw.properties?.parameter?.PRECTOTCORR) throw new Error("POWER comparison metadata invalid");
  const values = dates.map((d) => { const v = raw.properties!.parameter!.PRECTOTCORR![d.replaceAll("-", "")]; return typeof v === "number" && Number.isFinite(v) && v >= 0 && v !== raw.header!.fill_value ? v : null; });
  return compare(imerg, { timeStandard: "LST", units: "mm/day", retrievedAt: new Date().toISOString(), sourceUrl, values });
}
