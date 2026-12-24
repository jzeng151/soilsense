import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, it, vi } from "vitest";
import { WATCHED_FIELDS } from "../src/worker/fieldwatch/run";
import { days, shift, type Stream } from "../src/worker/imerg/client";
import { imerg } from "../src/worker/imerg/routes";
import { comparisonKey, warmComparison } from "../src/worker/imerg/comparison";
import { failureKey, FINAL_DEMO_END, refreshImergEvidence } from "../src/worker/imerg/refresh";
import { clearMemoryCache } from "../src/worker/lib/cache";

// Synthetic transport and decoded points. Exercise real discovery, caching, comparison and scheduling.
vi.mock("../src/worker/imerg/dap4", () => ({
  dap4Constraint: () => "point",
  parseDap4: (data: Uint8Array, date: string, _grid: unknown, sourceUrl: string, revision: string) =>
    ({ date, mm: data[0], count: 48, sourceUrl, revision }),
}));
const field = WATCHED_FIELDS[0]!;
const now = Date.UTC(2026, 10, 16, 12);
afterEach(() => { clearMemoryCache(); vi.restoreAllMocks(); vi.useRealTimers(); });

function setup(stream: Stream, failPower = false) {
  vi.useFakeTimers({ now });
  const sql = new DatabaseSync(":memory:");
  for (const file of ["0001_init", "0004_field_watch"]) sql.exec(readFileSync(`migrations/${file}.sql`, "utf8"));
  const end = stream === "late" ? "2026-11-13" : FINAL_DEMO_END;
  if (stream === "late") sql.prepare(`INSERT INTO field_watch_runs VALUES ('run', ?, 'demo', ?, 'ok', '', '[]', '{}', '[]', 'cron', 1, 1, 1)`).run(field.id, end);
  let count = 0;
  const prepare = (query: string, args: never[] = []) => ({
    bind: (...bound: never[]) => prepare(query, bound),
    first: async () => { count++; return sql.prepare(query).get(...args) ?? null; },
    all: async () => { count++; return { results: sql.prepare(query).all(...args) }; },
    run: async () => { count++; sql.prepare(query).run(...args); return { success: true }; },
  });
  const env = { DB: { prepare } as unknown as D1Database, EARTHDATA_TOKEN: "test" };
  const network = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = new URL(String(input));
    if (url.hostname === "cmr.earthdata.nasa.gov") {
      const product = url.searchParams.get("short_name"), through = url.searchParams.get("temporal")!.split(",")[1]!.slice(0, 10);
      const entry = days(shift(through, -13), through).map(date => ({
        time_start: `${date}T00:00:00Z`, links: [{ title: "OPeNDAP", href: `https://opendap.earthdata.nasa.gov/collections/test/granules/${product}.07:3B-DAY${product === "GPM_3IMERGDL" ? "-L" : ""}.MS.MRG.3IMERG.${date.replaceAll("-", "")}-S000000-E235959.V07C.nc4` }],
      }));
      return Response.json({ feed: { entry } });
    }
    if (url.pathname.endsWith(".dmr.xml")) return new Response("fixture");
    if (url.pathname.endsWith(".dap")) return new Response(new Uint8Array([Date.now() === now ? 1 : 2]));
    if (url.hostname !== "power.larc.nasa.gov") throw new Error("Unexpected URL");
    if (failPower) return new Response(null, { status: 403 });
    return Response.json({ header: { fill_value: -999 }, parameters: { PRECTOTCORR: { units: "mm/day" } }, properties: { parameter: { PRECTOTCORR: {} } } });
  });
  return { env, sql, end, network, statements: () => count };
}

it.each(["late", "final"] as const)("cold %s cron stays within 50 D1 statements, including checkpoints", async stream => {
  const { env, sql, end, statements } = setup(stream);
  expect(await refreshImergEvidence(env)).toMatchObject({ status: "refreshed", field: field.id, stream });
  expect(sql.prepare("SELECT key FROM cache WHERE key LIKE ?").all(`imerg-day:V07:dap4-qa2:${stream}:%`)).toHaveLength(14);
  expect(sql.prepare("SELECT expires_at FROM cache WHERE key = ?").get(comparisonKey(field.id, end, stream))?.expires_at)
    .toBe(now + (stream === "late" ? 3600 : 365 * 86400) * 1000);
  expect(statements()).toBeLessThanOrEqual(50);
});

it("leaves room for durable backoff even if POWER fails after all 14 points", async () => {
  const { env, sql, end, statements } = setup("late", true);
  expect(await refreshImergEvidence(env)).toMatchObject({ status: "failed", stream: "late" });
  expect(sql.prepare("SELECT expires_at FROM cache WHERE key = ?").get(failureKey({ field, end, stream: "late" }))?.expires_at).toBe(now + 900_000);
  expect(statements()).toBeLessThanOrEqual(50);
  clearMemoryCache();
  expect(await refreshImergEvidence(env)).toMatchObject({ stream: "final" });
});

const readLate = async (env: { DB: D1Database }, end: string) =>
  imerg.request(`/comparison/${field.id}?stream=late&end=${end}`, {}, env);

it("force refresh rechecks all Late points even with a live subset and unchanged CMR names", async () => {
  const { env, end, network } = setup("late");
  await warmComparison(env, field, end, "late");
  expect(await (await readLate(env, end)).json()).toMatchObject({ imergMm: 14 });
  vi.setSystemTime(now + 35 * 60_000);
  network.mockClear();
  expect(await refreshImergEvidence(env)).toMatchObject({ status: "refreshed", stream: "late" });
  expect(network.mock.calls.filter(([url]) => String(url).includes(".dap?"))).toHaveLength(14);
  clearMemoryCache();
  vi.setSystemTime(now + 61 * 60_000);
  expect(await (await readLate(env, end)).json()).toMatchObject({ imergMm: 28 });
  vi.setSystemTime(now + 95 * 60_000);
  expect(await (await readLate(env, end)).json()).toMatchObject({ state: "unavailable" });
});

it("a manual overlapping window cannot renew reused Late days, even on a fresh isolate", async () => {
  const { env, end, sql } = setup("late");
  await warmComparison(env, field, end, "late");
  clearMemoryCache();
  vi.setSystemTime(now + 35 * 60_000);
  const next = shift(end, 1);
  await warmComparison(env, field, next, "late");
  const before = await (await readLate(env, next)).json();
  expect(before).toMatchObject({ imergMm: 15 });
  expect(sql.prepare("SELECT expires_at FROM cache WHERE key = ?").get(comparisonKey(field.id, next, "late"))?.expires_at).toBe(now + 3600_000);
  vi.setSystemTime(now + 3600_000);
  expect(await (await readLate(env, next)).json()).toMatchObject({ state: "unavailable" });
});

it("public GET rejects stale or corrupt Late evidence despite a live outer expiry, without network", async () => {
  const { env, end, network, sql } = setup("late");
  await warmComparison(env, field, end, "late");
  network.mockClear();
  vi.setSystemTime(now + 3600_000);
  const key = comparisonKey(field.id, end, "late");
  sql.prepare("UPDATE cache SET expires_at = ? WHERE key = ?").run(now + 7200_000, key);
  const expired = await readLate(env, end);
  expect(await expired.json()).toMatchObject({ state: "unavailable" });
  expect(expired.headers.get("Cache-Control")).toContain("no-store");
  sql.prepare("UPDATE cache SET value = 'bad' WHERE key = ?").run(key);
  expect(await (await readLate(env, end)).json()).toMatchObject({ state: "unavailable" });
  expect(network).not.toHaveBeenCalled();
});

it("force-refresh failure keeps the old deadline, not a fresh hour", async () => {
  const { env, end, network } = setup("late");
  await warmComparison(env, field, end, "late");
  vi.setSystemTime(now + 35 * 60_000);
  network.mockImplementation(async input => String(input).includes("power.larc")
    ? Response.json({ header: { fill_value: -999 }, parameters: { PRECTOTCORR: { units: "mm/day" } }, properties: { parameter: { PRECTOTCORR: {} } } })
    : new Response(null, { status: 403 }));
  expect(await refreshImergEvidence(env)).toMatchObject({ status: "failed", stream: "late" });
  expect(await (await readLate(env, end)).json()).toMatchObject({ imergMm: 14 });
  vi.setSystemTime(now + 3600_000);
  expect(await (await readLate(env, end)).json()).toMatchObject({ state: "unavailable" });
});
