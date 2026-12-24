import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { crc32 } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getCrosscheckImerg } from "../src/worker/data/crosscheckImerg";
import { days, type Subset } from "../src/worker/imerg/client";
import { warmComparison } from "../src/worker/imerg/comparison";
import { cached, clearMemoryCache } from "../src/worker/lib/cache";
import { prismCrosscheck } from "../src/worker/routes/prismCrosscheck";

const recorded = JSON.parse(readFileSync("test/fixtures/prism/imerg-final-20230509-20230512.json", "utf8")) as Subset;
const power = JSON.parse(readFileSync("test/fixtures/prism/power-daily-utc-20230509-20230512.json", "utf8"));
const prism = readFileSync("test/fixtures/prism/prism-20230510-20230512.csv", "utf8");
const request = "/?lat=38&lon=-101.25&start=2023-05-10&end=2023-05-12";
const prefix = "imerg-day:V07:dap4-qa2:final:1280_787:";

function storage() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync("migrations/0001_init.sql", "utf8"));
  const queries: string[] = [];
  const clock = { afterRead: () => {} };
  const DB = { prepare(sql: string) {
    return { bind(...args: (string | number)[]) {
      const statement = () => {
        queries.push(sql);
        if (queries.length > 50 || args.length > 100 || /\bLIKE\b/i.test(sql) && String(args[0]).length > 50) throw new Error("D1 limit");
        return db.prepare(sql.replace(/\?\d+/g, "?"));
      };
      return {
        first: async () => {
          const row = statement().get(...args) ?? null;
          clock.afterRead();
          return row;
        },
        all: async () => ({ success: true, results: statement().all(...args) }),
        run: async () => ({ success: true, meta: statement().run(...args) }),
      };
    } };
  } } as unknown as D1Database;
  return { db, DB, queries, clock };
}
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); clearMemoryCache(); });

describe("PRISM noon interval coverage", () => {
  it("uses the key index even when a four-digit eastern grid would exceed the 50-byte LIKE limit", async () => {
    const { db, DB, queries } = storage();
    const key = "imerg-day:V07:dap4-qa2:final:1280_1000:2023-05-10:";
    // Synthetic eastern point; don't attach the recorded Kansas cell's projection.
    const o = { ...recorded.observations[1]!, sourceUrl: recorded.observations[1]!.sourceUrl.replaceAll("%5B787%3A1%3A787%5D", "%5B1000%3A1%3A1000%5D") };
    const insert = db.prepare("INSERT INTO cache (key,value,expires_at,created_at) VALUES (?,?,?,?)");
    insert.run(key + o.revision, JSON.stringify(o), Date.now() + 60000, Date.now());
    insert.run(key + "expired", "invalid", 0, 0);
    insert.run(key.replace("_", "X") + "neighbor", "invalid", Date.now() + 90000, 0);
    const result = await getCrosscheckImerg(DB, 38, -80, [o.date, "2023-05-11"]);
    expect(result.rows.map(d => d.rain)).toEqual([0, null]);
    expect(db.prepare("EXPLAIN QUERY PLAN " + queries[0]).all().some(row => /SEARCH cache USING INDEX/.test(String(row.detail)))).toBe(true);
    db.close();
  });
  it.each([true, false])("counts both UTC edges, preceding day present: %s", async preceding => {
    const { db, DB } = storage();
    const raw = structuredClone(power);
    if (!preceding) for (const series of Object.values(raw.properties.parameter)) delete (series as Record<string, number>)["20230509"];
    for (const o of recorded.observations.slice(preceding ? 0 : 1)) {
      db.prepare("INSERT INTO cache (key,value,expires_at,created_at) VALUES (?,?,?,?)").run(prefix + o.date + ":" + o.revision, JSON.stringify(o), Date.now() + 60000, Date.now());
    }
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("rpc.php") && String(init?.body).includes("range=daily")) return Response.json({ errors: false, result: { csv: "abc/PRISM_daily.csv" } });
      if (url.endsWith("PRISM_daily.csv")) return new Response(prism);
      if (url.includes("/daily/") && url.includes("time-standard=UTC") && url.includes("start=20230509")) return Response.json(raw);
      return new Response(null, { status: 503 });
    });
    vi.stubGlobal("fetch", fetcher);
    const response = await prismCrosscheck.request(request, {}, { DB });
    expect(fetcher.mock.calls.some(([url]) => /earthdata|gesdisc/.test(url))).toBe(false);
    expect(await response.json()).toMatchObject({
      sourceIndicators: expect.arrayContaining([
        expect.objectContaining({ name: "PRISM", valid: 9, expected: 9 }),
        expect.objectContaining({ name: "POWER daily UTC", expected: 12, valid: preceding ? 12 : 9, status: preceding ? "available" : "incomplete" }),
        expect.objectContaining({ name: "IMERG Final V07", expected: 4, valid: preceding ? 4 : 3, status: preceding ? "historical-cached" : "incomplete" }),
      ]),
      imergNoonBounds: { prismTotalMm: 6.43, lowerMm: preceding ? expect.closeTo(2.67) : null },
      powerNoonBounds: { prismTotalMm: 6.43, lowerMm: preceding ? expect.closeTo(8.51) : null },
    });
    db.close();
  });
});

// Synthetic Final transport, not NASA observations. Use the recorded DAP4 wire
// layout with altered date, grid, rain, sample count and matching checksums.
const dmr = readFileSync("test/fixtures/imerg-live/late-20261113.dmr.xml", "utf8");
const template = readFileSync("test/fixtures/imerg-live/late-finney-20261113.dap");
function syntheticPoint(day: string, mm: number) {
  const bytes = Buffer.from(template);
  const start = 8 + bytes.readUIntBE(1, 3);
  const date = `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}`;
  bytes.writeDoubleLE(bytes.readDoubleLE(start) + (Date.parse(date) - Date.parse("2026-11-13")) / 86400000, start);
  bytes.writeFloatLE(-101.25, start + 12);
  bytes.writeDoubleLE(38.05, start + 20);
  bytes.writeFloatLE(mm, start + 32);
  bytes.writeInt16LE(day.endsWith("16") ? 47 : 48, start + 40);
  for (const [offset, size] of [[0, 8], [12, 4], [20, 8], [32, 4], [40, 2]] as const) {
    const at = start + offset;
    bytes.writeUInt32LE(crc32(bytes.subarray(at, at + size)), at + size);
  }
  return new Uint8Array(bytes);
}
const warmDays = days("2023-05-01", "2023-05-16");
const yearMs = 365 * 86_400_000;
const startTime = Date.parse("2026-01-01T00:00:00Z");
function setupWarm() {
  const storageForRequest = storage();
  const entries = warmDays.map(date => ({
    time_start: `${date}T00:00:00Z`,
    links: [{ title: "OPeNDAP", href: `https://opendap.earthdata.nasa.gov/collections/test/granules/GPM_3IMERGDF.07:3B-DAY.MS.MRG.3IMERG.${date.replaceAll("-", "")}-S000000-E235959.V07B.nc4` }],
  }));
  const provider = { mm: 1, onPoint: (_day: string) => {} };
  const transport = vi.fn(async (url: string) => {
    if (url.includes("power.larc.nasa.gov")) return Response.json(power);
    if (url.includes("granules.json")) return Response.json({ feed: { entry: entries } });
    if (url.endsWith(".dmr.xml")) return new Response(dmr);
    const day = url.match(/(\d{8})-S000000/)![1]!;
    provider.onPoint(day);
    return new Response(syntheticPoint(day, provider.mm));
  });
  vi.stubGlobal("fetch", transport);
  const warm = (length = 16, route = prismCrosscheck) => route.request(`/imerg-warm?lat=38&lon=-101.25&start=2023-05-01&end=${warmDays[length - 1]}`,
    { method: "POST", headers: { Authorization: "Bearer local-test" } },
    { ADMIN_TOKEN: "local-test", EARTHDATA_TOKEN: "fixture", DB: storageForRequest.DB });
  const rows = () => storageForRequest.db.prepare("SELECT key, value, expires_at FROM cache ORDER BY key").all();
  // Use the shared D1 deadline even on branches with a shorter memory-only TTL.
  const hydrateDay = async (index: number) => {
    const hit = await cached(storageForRequest.DB, String(rows()[index]!.key), 1, async () => { throw new Error("missing day"); });
    expect(hit.cache).toBe("d1");
  };
  const pointReads = () => transport.mock.calls.filter(([url]) => url.includes(".dap?")).map(([url]) => url.match(/(\d{8})-S/)![1]);
  const firstDayReads = () => pointReads().filter(day => day === "20230501").length;
  return { ...storageForRequest, warm, transport, provider, rows, hydrateDay, pointReads, firstDayReads };
}

describe("PRISM admin IMERG day publication", () => {
  it.each(["subset", "days"])("revalidates legacy %s hydrated by a demo warm without renewing other days", async mode => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(startTime);
    const { db, DB, warm, transport, queries, provider, pointReads } = setupWarm();
    const original = await warm(14);
    expect(original.status).toBe(200);
    const subset = await original.json() as Subset;
    clearMemoryCache();
    const dates = warmDays.slice(0, 14);
    const legacy = mode === "subset" ? dates : dates.slice(0, 2);
    for (const point of subset.observations) {
      if (!legacy.includes(point.date)) continue;
      Reflect.deleteProperty(point, "acquiredAtMs");
      point.mm = null;
      db.prepare("UPDATE cache SET value = ? WHERE key = ?").run(JSON.stringify(point), prefix + point.date + ":" + point.revision);
    }
    if (mode === "subset") {
      const key = `imerg:V07:dap4-qa2:final:${subset.grid.key}:${subset.start}:${subset.end}`;
      db.prepare("INSERT INTO cache(key,value,expires_at,created_at) VALUES (?,?,?,?)").run(key, JSON.stringify(subset), startTime + yearMs, startTime);
    } else {
      // The shared adapter can checkpoint *after* validating a point. Its
      // storage timestamp is not the acquisition or the hard deadline.
      db.exec("UPDATE cache SET created_at = created_at + 1, expires_at = expires_at + 1 WHERE json_type(value, '$.acquiredAtMs') IS NOT NULL");
      vi.setSystemTime(startTime + 1000);
    }
    transport.mockClear();
    queries.length = 0;
    const demo = await warmComparison({ DB, EARTHDATA_TOKEN: "fixture" }, { id: "fixture", lat: 38, lon: -101.25 }, subset.end, "final");
    expect(demo.imerg.observations).toEqual(subset.observations);
    expect((await getCrosscheckImerg(DB, 38, -101.25, legacy)).observations).toEqual(subset.observations.slice(0, legacy.length));
    expect(pointReads()).toHaveLength(0);
    provider.mm = 4;
    transport.mockClear();
    for (const attempt of ["recovery", "repeat"]) {
      queries.length = 0;
      const response = await warm(14);
      expect(response.status, attempt).toBe(200);
      expect(queries).toHaveLength(15);
      const expected = subset.observations.map(point => legacy.includes(point.date) ? { ...point, mm: 4, acquiredAtMs: Date.now() } : point);
      expect((await response.json() as Subset).observations).toEqual(expected);
      expect((await getCrosscheckImerg(DB, 38, -101.25, dates)).observations).toEqual(expected);
      expect(pointReads()).toEqual(legacy.map(d => d.replaceAll("-", "")));
      expect(db.prepare("SELECT expires_at FROM cache WHERE key >= ? AND key < ? ORDER BY key").all(prefix, prefix.slice(0, -1) + ";"))
        .toEqual(dates.map(date => ({ expires_at: (legacy.includes(date) ? Date.now() : startTime) + yearMs })));
    }
    db.close();
  });
  it("rebuilds a window whose reused day expires during assembly, without re-fetching its healthy neighbor", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(startTime);
    const { db, DB, warm, pointReads, queries, provider, hydrateDay } = setupWarm();
    expect((await warm(1)).status).toBe(200);
    const deadline = startTime + yearMs;
    clearMemoryCache();
    await hydrateDay(0);
    vi.setSystemTime(deadline - 1000);
    provider.mm = 2;
    provider.onPoint = day => {
      if (day === "20230502") vi.setSystemTime(deadline + 1000);
      if (day === "20230501") { vi.setSystemTime(deadline + 2000); provider.mm = 3; }
    };
    queries.length = 0;
    const response = await warm(2);
    expect(response.status).toBe(200);
    expect(queries).toHaveLength(3);
    const fresh = (await response.json() as Subset).observations;
    expect(fresh).toMatchObject([{ mm: 3, acquiredAtMs: deadline + 2000 }, { mm: 2, acquiredAtMs: deadline + 1000 }]);
    expect((await warm(1)).status).toBe(200);
    expect((await warm(2)).status).toBe(200);
    expect(pointReads()).toEqual(["20230501", "20230502", "20230501"]);
    const dates = warmDays.slice(0, 2);
    expect((await getCrosscheckImerg(DB, 38, -101.25, dates)).observations).toEqual(fresh);
    vi.resetModules();
    const other = await import("../src/worker/data/crosscheckImerg");
    expect((await other.getCrosscheckImerg(DB, 38, -101.25, dates)).observations).toEqual(fresh);
    db.close();
  });
  it("stops after one rebuild even if another input expires, then recovers without losing unrelated entries", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(startTime);
    const { db, warm, hydrateDay, provider, pointReads, transport, queries } = setupWarm();
    expect((await warm(2)).status).toBe(200);
    db.exec("UPDATE cache SET value=json_remove(value, '$.acquiredAtMs') WHERE instr(key, '2023-05-02:') > 0");
    clearMemoryCache();
    await hydrateDay(0);
    await hydrateDay(1);
    vi.setSystemTime(startTime + yearMs - 1000);
    await cached(undefined, "unrelated", 60, async () => 42);
    transport.mockClear(); queries.length = 0;
    provider.onPoint = () => vi.setSystemTime(startTime + yearMs);
    provider.mm = 6;
    expect((await warm(2)).status).toBe(503);
    expect(queries).toHaveLength(0);
    expect(transport.mock.calls.filter(([url]) => url.includes("granules.json"))).toHaveLength(2);
    expect(pointReads()).toEqual(["20230502"]);
    provider.mm = 7;
    const recovered = await warm(2);
    expect(recovered.status).toBe(200);
    expect((await recovered.json() as Subset).observations.map(o => o.mm)).toEqual([7, 6]);
    expect(pointReads()).toEqual(["20230502", "20230501"]);
    expect(await cached(undefined, "unrelated", 60, async () => 0)).toEqual({ cache: "memory", value: 42 });
    db.close();
  });
  it("rejects expiry in D1 read-back and recovers on the same isolate", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(startTime);
    const { db, DB, warm, clock, provider, firstDayReads, hydrateDay } = setupWarm();
    expect((await warm(1)).status).toBe(200);
    const deadline = startTime + yearMs;
    clearMemoryCache();
    await hydrateDay(0);
    vi.setSystemTime(deadline - 1);
    clock.afterRead = () => vi.setSystemTime(deadline);
    expect((await warm(1)).status).toBe(503);
    expect((await getCrosscheckImerg(DB, 38, -101.25, warmDays.slice(0, 1))).rows[0]?.rain).toBeNull();
    // An adapter write a millisecond after acquisition must not move the
    // observation's public deadline either.
    db.exec("UPDATE cache SET expires_at = expires_at + 1");
    expect((await getCrosscheckImerg(DB, 38, -101.25, warmDays.slice(0, 1))).rows[0]?.rain).toBeNull();
    provider.mm = 5;
    expect((await warm(1)).status).toBe(200);
    expect(firstDayReads()).toBe(2);
    expect((await getCrosscheckImerg(DB, 38, -101.25, warmDays.slice(0, 1))).rows[0]?.rain).toBe(5);
    db.close();
  });
  it.each([[1, 2], [2, 1]])("keeps each original deadline across %i → %i days and back", async (first, next) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(startTime);
    const { db, warm, rows, firstDayReads } = setupWarm();
    expect((await warm(first)).status).toBe(200);
    const original = rows()[0];
    expect(original?.expires_at).toBe(startTime + yearMs);
    vi.setSystemTime(startTime + 7200000);
    expect((await warm(next)).status).toBe(200);
    expect(firstDayReads()).toBe(1);
    expect(rows()[0]).toEqual(original);
    expect(rows()[1]?.expires_at).toBe(startTime + yearMs + (first === 1 ? 7200000 : 0));
    vi.setSystemTime(startTime + 10800000);
    db.exec("DELETE FROM cache WHERE instr(key, '2023-05-01:') > 0");
    expect((await warm(first)).status).toBe(200);
    expect(firstDayReads()).toBe(1);
    expect(rows()[0]).toEqual(original);
    db.close();
  });
  it("publishes a cold 16-day request within D1 limits and repairs deleted days on a memory hit", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(startTime);
    const { db, DB, queries, warm, transport } = setupWarm();
    for (const attempt of ["cold", "memory"]) {
      queries.length = 0;
      const response = await warm();
      expect(response.status).toBe(200);
      expect(queries.length).toBe(17);
      expect(queries.filter(q => /INSERT INTO cache/.test(q))).toHaveLength(1);
      expect(transport).toHaveBeenCalledTimes(33);
      const subset = await response.json() as Subset;
      const expiry = Date.parse(subset.retrievedAt) + 365 * 86_400_000;
      expect(db.prepare("SELECT DISTINCT expires_at FROM cache").all()).toEqual([{ expires_at: expiry }]);
      expect(subset.observations.map(o => o.date)).toEqual(warmDays);
      expect(subset.observations.at(-1)?.mm).toBeNull();
      if (attempt === "memory") clearMemoryCache();
      const read = await getCrosscheckImerg(DB, 38, -101.25, warmDays);
      expect(read.observations).toEqual(subset.observations);
      db.exec("DELETE FROM cache");
    }
    db.close();
  });
  it.each([1, 2])("preserves a fresher isolate's same-revision %i mm observation and deadline", async mm => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(startTime);
    const { db, DB, warm, rows, firstDayReads, provider } = setupWarm();
    expect((await warm(1)).status).toBe(200);
    const key = rows()[0]?.key;
    // Retain the original route and its memory cache while loading another isolate.
    vi.resetModules();
    const other = await import("../src/worker/routes/prismCrosscheck");
    vi.setSystemTime(startTime + 14400000);
    provider.mm = mm;
    const fresh = await warm(1, other.prismCrosscheck);
    expect(fresh.status).toBe(200);
    const observation = (await fresh.json() as Subset).observations[0];
    expect(observation?.mm).toBe(mm);
    const latest = { key, value: JSON.stringify(observation), expires_at: Date.now() + yearMs };
    expect(rows()).toEqual([latest]);
    vi.setSystemTime(startTime + 18000000);
    provider.mm = 1;
    for (const length of [1, 2]) {
      const replay = await warm(length);
      expect(firstDayReads()).toBe(2);
      expect(rows()[0]).toEqual(latest);
      expect(replay.status).toBe(503);
      expect((await getCrosscheckImerg(DB, 38, -101.25, [warmDays[0]!])).observations).toEqual([observation]);
    }
    // Truncating the newer row's TTL must not make the stale isolate its
    // replacement, even at expiry. Only an exact replay can repair it.
    for (const expires_at of [Date.now() + 1, Date.now()]) {
      db.prepare("UPDATE cache SET expires_at = ? WHERE key = ?").run(expires_at, String(key));
      expect((await warm(1)).status).toBe(503);
      expect(rows()[0]).toEqual({ ...latest, expires_at });
      expect((await warm(1, other.prismCrosscheck)).status).toBe(200);
      expect(rows()[0]).toEqual(latest);
      expect(firstDayReads()).toBe(2);
    }
    db.close();
  });
  it.each([[1, 1], [1, 2], [2, 1]])("refreshes the expired first day after warming %i then %i days", async (first, next) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(startTime);
    const { db, DB, warm, rows, firstDayReads, provider } = setupWarm();
    expect((await warm(first)).status).toBe(200);
    const key = rows()[0]?.key;
    vi.setSystemTime(startTime + 7200000);
    expect((await warm(next)).status).toBe(200);
    vi.setSystemTime(startTime + yearMs);
    expect((await getCrosscheckImerg(DB, 38, -101.25, [warmDays[0]!])).rows[0]?.rain).toBeNull();
    provider.mm = 3;
    expect((await warm(next)).status).toBe(200);
    expect(firstDayReads()).toBe(2);
    expect(rows()[0]).toMatchObject({ key, expires_at: Date.now() + yearMs });
    expect((await getCrosscheckImerg(DB, 38, -101.25, [warmDays[0]!])).rows[0]?.rain).toBe(3);
    db.close();
  });
  it.each([
    ["error", "BEFORE INSERT", "SELECT RAISE(ABORT, 'private D1 error')"],
    ["missing day", "BEFORE INSERT", "SELECT RAISE(IGNORE)"],
    ["wrong value", "AFTER INSERT", "UPDATE cache SET value = json_set(value, '$.mm', 9) WHERE key = NEW.key"],
    ["wrong source", "AFTER INSERT", "UPDATE cache SET value = json_set(value, '$.sourceUrl', json_extract(value, '$.sourceUrl') || 'other') WHERE key = NEW.key"],
    ["wrong key", "AFTER INSERT", "UPDATE cache SET key = key || 'other' WHERE key = NEW.key"],
    ["wrong acquisition", "AFTER INSERT", "UPDATE cache SET created_at = created_at - 1 WHERE key = NEW.key"],
    ["shortened future expiry", "AFTER INSERT", "UPDATE cache SET expires_at = expires_at - 1 WHERE key = NEW.key"],
    ["expired day", "AFTER INSERT", "UPDATE cache SET expires_at = 0 WHERE key = NEW.key"],
  ])("never acknowledges %s, even on a subset cache hit", async (_, when, effect) => {
    const { db, warm, queries } = setupWarm();
    db.exec(`CREATE TRIGGER failure ${when} ON cache WHEN instr(NEW.key, '${prefix}2023-05-01:') = 1 BEGIN ${effect}; END`);
    for (let i = 0; i < 2; i++) {
      // Force the same INSERT trigger on the retry, retaining isolate memory.
      db.exec("DELETE FROM cache");
      queries.length = 0;
      const response = await warm();
      expect(response.status).toBe(503);
      expect(await response.text()).not.toContain("private D1 error");
    }
    db.close();
  });
});
