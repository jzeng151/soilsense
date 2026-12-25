// @vitest-environment happy-dom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ScheduledCheck } from "./ScheduledCheck";

const options = {
  available: true, delaySeconds: 45,
  fields: [{ id: "finney-ks", name: "Finney" }, { id: "story-ia", name: "Story" }],
  replays: [{ id: "jun-2022", label: "Late June 2022", windowEnd: "2022-06-27" }],
  weekly: { schedule: "Monday", freshDays: 7, crops: ["corn"] },
};
const pending = { fieldId: "finney-ks", runId: "june", status: "pending", mode: "replay", replayId: "jun-2022", scheduledAt: 1, dueAt: 2, completedAt: null, headline: null, reasons: [], ruleVersion: 2 };
const done = { ...pending, status: "dry", completedAt: 3, headline: "Previous check" };
const settings = { enabled: false, crop: null, nextWeeklyAt: null, nextWindow: null };
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
const history = (...runs: unknown[]) => json({ runs });
const requests: string[] = [];
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  requests.length = 0;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function render(...responses: (Response | Promise<Response>)[]) {
  vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => {
    if (url.endsWith("/options")) return Promise.resolve(json(options));
    requests.push(`${init?.method ?? "GET"} ${url.split("/agent/")[1]}`);
    return responses.shift() ?? new Promise<Response>(() => {});
  }));
  await act(async () => root.render(h(ScheduledCheck)));
}
const button = (text: string) => [...container.querySelectorAll("button")].find(b => b.textContent?.startsWith(text))!;
const replay = () => button("Replay");
const empty = "No scheduled checks for this farm yet.";
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const pair = ["GET finney-ks/runs?limit=5", "GET finney-ks/watch"];
const watch = () => json({ settings });
const checkbox = () => container.querySelector<HTMLInputElement>('input[type="checkbox"]');
const select = (fieldId: string) => act(async () => {
  const farm = container.querySelector("select")!;
  farm.value = fieldId;
  farm.dispatchEvent(new Event("change", { bubbles: true }));
});
function deferred() {
  let resolve!: (res: Response) => void;
  const promise = new Promise<Response>(r => { resolve = r; });
  return { promise, send: (res: Response) => act(async () => resolve(res)) };
}

it.each([
  ["an HTTP failure", () => json(options, 503)],
  ["a conflicting preset", () => json({ ...options, replays: [{ ...options.replays[0], windowEnd: "2022-07-14" }] })],
  ["a malformed weekly configuration", () => json({ ...options, weekly: { ...options.weekly, crops: null } })],
  ["a stalled options read", () => new Promise<Response>(() => {})],
] as const)("requires fresh options and history after %s", async (_, failed) => {
  const fetcher = vi.fn().mockResolvedValueOnce(failed()).mockResolvedValueOnce(json(options))
    .mockResolvedValueOnce(history(done)).mockResolvedValueOnce(watch());
  vi.stubGlobal("fetch", fetcher);
  await act(async () => root.render(h(ScheduledCheck)));
  await advance(15_000);
  expect(replay()).toBeUndefined();
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(button("Try again")).toBeDefined();
  await act(async () => button("Try again").click());
  expect(fetcher.mock.calls.map(([url]) => url.split("/agent/")[1])).toEqual(["options", "options", "finney-ks/runs?limit=5", "finney-ks/watch"]);
  expect(container.textContent).toContain("Previous check");
  expect(replay().disabled).toBe(false);
});

it("labels the offered window from its canonical ID and date rather than stale options text", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(json({ ...options, replays: [{ ...options.replays[0], label: "July 2022" }] }))
    .mockResolvedValueOnce(history()).mockResolvedValueOnce(watch());
  vi.stubGlobal("fetch", fetcher);
  await act(async () => root.render(h(ScheduledCheck)));
  expect(replay().textContent).toContain("Late June 2022");
});

it("waits five seconds between pending checks, switches to a minute on completion and stops on unmount", async () => {
  await render(history(pending), watch(), history(pending), watch(), history(done), watch(), history(done), watch());
  expect(requests).toEqual(pair);
  expect(replay().disabled).toBe(true);
  await advance(4_999);
  expect(requests).toEqual(pair);
  await advance(1);
  expect(requests).toEqual([...pair, ...pair]);
  await advance(5_000);
  expect(requests).toEqual([...pair, ...pair, ...pair]);
  expect(replay().disabled).toBe(false);
  expect(container.textContent).toContain("Previous check");
  await advance(59_999);
  expect(requests).toHaveLength(6);
  await advance(1);
  expect(requests).toHaveLength(8);
  await act(async () => root.render(null));
  await advance(60_000);
  expect(requests).toHaveLength(8);
});

it("ignores both a late success and a late error across Finney → Story → Finney", async () => {
  const first = deferred(), second = deferred();
  await render(first.promise, second.promise, history(done), watch());
  expect(replay().disabled).toBe(true);
  await select("story-ia");
  expect(replay().disabled).toBe(true);
  await select("finney-ks");
  await first.send(history());
  await second.send(json({ error: "Story error" }, 503));
  expect(container.textContent).toContain("Previous check");
  expect(container.textContent).not.toContain("Story error");
  expect(replay().disabled).toBe(false);
  expect(requests).toEqual([pair[0], "GET story-ia/runs?limit=5", ...pair]);
});

it("clears the previous farm and ignores a late watch read while the new history is unavailable", async () => {
  const stale = deferred();
  await render(history(done), watch(), history(done), stale.promise, json({ error: "Story error" }, 503));
  await advance(60_000);
  await select("story-ia");
  expect(checkbox()).toBeNull();
  await stale.send(watch());
  expect(checkbox()).toBeNull();
  expect(container.textContent).not.toContain("Previous check");
  expect(container.textContent).toContain("Story error");
  expect(replay().disabled).toBe(true);
});

it("keeps a saved watch over an older poll and pauses polling while saving", async () => {
  const stale = deferred(), save = deferred();
  await render(history(done), watch(), history(done), stale.promise, save.promise);
  await advance(60_000);
  await act(async () => checkbox()!.click());
  await advance(60_000);
  expect(requests).toEqual([...pair, ...pair, "PUT finney-ks/watch"]);
  await save.send(json({ settings: { ...settings, enabled: true } }));
  await stale.send(watch());
  expect(checkbox()?.checked).toBe(true);
});

it.each(["schedule", "save"])("does not apply a late %s after leaving and returning to the farm", async action => {
  const late = deferred();
  await render(history(), watch(), late.promise, history(), watch(), history(done), watch());
  await act(async () => (action === "save" ? checkbox()! : replay()).click());
  await select("story-ia");
  expect(replay().disabled).toBe(false);
  await select("finney-ks");
  await late.send(json({ message: "Old request", settings: { ...settings, enabled: true } }));
  expect(container.textContent).not.toContain("Old request");
  expect(container.textContent).toContain("Previous check");
  expect(checkbox()?.checked).toBe(false);
  expect(replay().disabled).toBe(false);
  expect(requests).toHaveLength(7);
});

it("does not let a slow watch read stall or overwrite the post-schedule refresh", async () => {
  const stale = deferred(), next = deferred();
  await render(history(), stale.promise, json({ message: "Check scheduled" }), history(pending), next.promise, history(done), watch());
  await act(async () => replay().click());
  expect(requests).toEqual([...pair, "POST finney-ks/check", ...pair]);
  expect(replay().disabled).toBe(true);
  await advance(5_000);
  await next.send(json({ settings: { ...settings, enabled: true } }));
  await stale.send(new Response("{"));
  expect(container.textContent).toContain("Previous check");
  expect(container.textContent).not.toContain("Check scheduled");
  expect(checkbox()?.checked).toBe(false);
  expect(replay().disabled).toBe(false);
  expect(requests).toEqual([...pair, "POST finney-ks/check", ...pair, ...pair]);
});

it("holds the last good rows through a slow, malformed refresh and polls again without overlapping", async () => {
  const slow = deferred();
  await render(history(pending), watch(), slow.promise, history(done), watch());
  await advance(5_000);
  await advance(12_000); // two pending intervals, still inside the read deadline
  expect(requests).toEqual([...pair, pair[0]]);
  await slow.send(json({}));
  expect(container.querySelector('[role="alert"]')).toBeTruthy();
  expect(container.querySelector("code")?.textContent).toBe("june");
  expect(container.textContent).not.toContain(empty);
  expect(replay().disabled).toBe(true);
  await advance(5_000);
  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect(container.textContent).toContain("Previous check");
  expect(replay().disabled).toBe(false);
});

it.each(["headers", "body"])("retains pending history during stalled %s, polls again and ignores a late response", async stage => {
  const late = deferred();
  const stalled = history();
  vi.spyOn(stalled, "json").mockImplementation(async () => (await late.promise).json());
  await render(history(pending), watch(), stage === "headers" ? late.promise : stalled, history(done), watch());
  await advance(5_000);
  const signal = vi.mocked(fetch).mock.calls.at(-1)![1]!.signal!;
  await advance(15_000);
  expect(signal.aborted).toBe(true);
  expect(requests).toEqual([...pair, pair[0]]);
  expect(container.querySelector("code")?.textContent).toBe("june");
  expect(button("Try again").disabled).toBe(false);
  expect(replay().disabled).toBe(true);
  await advance(5_000);
  await late.send(history());
  expect(requests).toEqual([...pair, pair[0], ...pair]);
  expect(container.textContent).toContain("Previous check");
  expect(replay().disabled).toBe(false);
});

it("recovers a stalled initial history read on demand, without scheduling", async () => {
  const delayed = deferred();
  await render(delayed.promise, history(), watch());
  await advance(15_000);
  expect(replay().disabled).toBe(true);
  expect(container.textContent).not.toContain(empty);
  await act(async () => button("Try again").click());
  await delayed.send(history(pending));
  expect(requests).toEqual([pair[0], ...pair]);
  expect(container.textContent).toContain(empty);
  expect(replay().disabled).toBe(false);
});

it.each(["schedule", "save"])("rechecks history after a stalled %s without repeating the write", async action => {
  const delayed = deferred();
  await render(history(), watch(), delayed.promise, history(pending), watch(), history(done), watch());
  await act(async () => (action === "save" ? checkbox()! : replay()).click());
  await advance(90_000);
  expect(replay().disabled).toBe(true);
  await act(async () => button("Try again").click());
  await delayed.send(json({ settings: { ...settings, enabled: true }, message: "Stale" }));
  expect(checkbox()?.checked).toBe(false);
  expect(container.textContent).not.toContain("Stale");
  expect(replay().disabled).toBe(true);
  await advance(5_000);
  expect(requests).toEqual([...pair, action === "save" ? "PUT finney-ks/watch" : "POST finney-ks/check", ...pair, ...pair]);
  expect(replay().disabled).toBe(false);
});

it.each(["live", "weekly", "window"])("rejects a replay presented as %s, then accepts a genuine current result", async mode => {
  const conflict = { ...done, mode, headline: "Historical replay: Stale conditions" };
  await render(history(conflict), history({ ...done, mode, replayId: null }), watch());
  expect(replay().disabled).toBe(true);
  expect(container.textContent).not.toContain("Stale conditions");
  await act(async () => button("Try again").click());
  expect(replay().disabled).toBe(false);
  expect(container.textContent).toContain("Previous check");
});

it("retries history, never the schedule, if the post-schedule refresh fails until after completion", async () => {
  await render(history(), watch(), json({ message: "Check scheduled" }), json({}), history(done), watch());
  await act(async () => replay().click());
  expect(container.textContent).toContain("Check scheduled");
  expect(container.textContent).not.toContain(empty);
  expect(replay().disabled).toBe(true);
  await act(async () => button("Try again").click());
  expect(container.textContent).toContain("Previous check");
  expect(container.textContent).not.toContain("Check scheduled");
  expect(replay().disabled).toBe(false);
  expect(requests).toEqual([...pair, "POST finney-ks/check", pair[0], ...pair]);
});

it("hides a formerly empty state after a failed refresh and recovers to pending on manual retry", async () => {
  await render(history(), watch(), new Response("{"), history(pending), watch(), history(done), watch());
  expect(container.textContent).toContain(empty);
  await advance(60_000);
  expect(container.textContent).not.toContain(empty);
  expect(replay().disabled).toBe(true);
  await act(async () => button("Try again").click());
  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect(replay().disabled).toBe(true);
  await advance(5_000);
  expect(container.textContent).toContain("Previous check");
  expect(replay().disabled).toBe(false);
});

it("locks replay when a saved selection is no longer an offered farm until the displayed farm loads", async () => {
  localStorage.setItem("fw-agent-field", "removed");
  await render(history(done), watch());
  expect(requests).toEqual(pair);
  expect(container.querySelector("select")?.value).toBe("finney-ks");
  expect(container.textContent).toContain("Previous check");
});

it("keeps a failed watch save visible while polling a pending run and clears it on a successful save", async () => {
  await render(history(pending), watch(), json({ error: "Watch failed" }, 503), history(pending), watch(), json({ settings: { ...settings, enabled: true } }));
  await act(async () => checkbox()!.click());
  expect(container.textContent).toContain("Watch failed");
  await advance(5_000);
  expect(container.textContent).toContain("Watch failed");
  await act(async () => checkbox()!.click());
  expect(container.textContent).not.toContain("Watch failed");
  expect(checkbox()?.checked).toBe(true);
});

const june = { label: "Historical replay", comparisonYears: "1991–2021", source: "POWER", windowStart: "2022-06-14", windowEnd: "2022-06-27" };
const measured = { rain14Mm: 2, rainPercentile: 3, rootzonePercentile: 4, normalPeriod: null, windowStart: june.windowStart, dataThrough: june.windowEnd };
it.each([
  ["wrong end", { snapshot: { ...june, windowEnd: "2022-07-14" } }],
  ["shifted period", { snapshot: { ...june, windowStart: "2022-07-01", windowEnd: "2022-07-14" } }],
  ["wrong start", { snapshot: { ...june, windowStart: "2022-06-15" } }],
  ["partial period", { snapshot: { ...june, windowStart: null } }],
  ["conflicting metrics", { snapshot: june, metrics: { ...measured, dataThrough: "2022-06-28" } }],
  ["conflicting metric start", { metrics: { ...measured, windowStart: "2022-06-13" } }],
] as const)("rejects a replay with %s until the correct preset period arrives", async (_, invalid) => {
  await render(history({ ...done, ...invalid }), history({ ...done, snapshot: june, metrics: measured }), watch());
  expect(replay().disabled).toBe(true);
  expect(button("Check current").disabled).toBe(true);
  expect(container.textContent).not.toContain(done.headline);
  await act(async () => button("Try again").click());
  expect(container.textContent).toContain(june.windowStart);
  expect(container.textContent).toContain(june.windowEnd);
  expect(replay().disabled).toBe(false);
  expect(requests).toEqual([pair[0], ...pair]);
});

it.each([
  ["invalid JSON", () => new Response("{")], ["missing runs", () => json({})], ["not an array", () => json({ runs: {} })],
  ["invalid row", () => history(done, null)], ["unknown status", () => history({ ...done, status: "unknown" })],
  ["wrong field", () => history({ ...done, fieldId: "story-ia" })], ["invalid reasons", () => history({ ...done, reasons: [null] })],
  ["missing replay field", () => history({ ...done, fieldId: undefined })], ["duplicate IDs", () => history(done, done)],
  ["unrecognized replay", () => history({ ...done, replayId: "unknown" })],
  ["pending with a completed headline", () => history({ ...pending, headline: "Already dry" })],
  ["invalid run times", () => history({ ...done, dueAt: -1 })],
  ["invalid metrics", () => history({ ...done, metrics: { rain14Mm: "NaN" } })],
  ["replay ID on live check", () => history({ ...done, mode: "live" })],
  ["historical headline on live check", () => history({ ...done, mode: "live", replayId: null, headline: "Historical replay: dry" })],
  ["current snapshot on replay", () => history({ ...done, snapshot: { label: "Current conditions", comparisonYears: "years", source: "source" } })],
  ["historical snapshot on weekly", () => history({ ...done, mode: "weekly", replayId: null, snapshot: { label: "Historical replay", comparisonYears: "years", source: "source" } })],
  ["invalid research", () => history({ ...done, researchNote: {} })], ["invalid outlook", () => history({ ...done, districtOutlook: {} })],
  ["invalid snapshot", () => history({ ...done, snapshot: { comparisonYears: "years", source: "source", inputSha256: {} } })],
  ["error with empty runs", () => json({ error: "Unavailable", runs: [] })],
  ["HTTP error", () => json({ runs: [], error: "Unavailable" }, 503)],
] as const)("keeps both actions locked on %s until a successful manual retry", async (_, response) => {
  await render(response(), history(), json({ settings }));
  expect(replay().disabled).toBe(true);
  expect(button("Check current").disabled).toBe(true);
  expect(container.textContent).not.toContain(empty);
  expect(container.querySelector('[role="alert"]')).toBeTruthy();
  await act(async () => button("Try again").click());
  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect(container.textContent).toContain(empty);
  expect(replay().disabled).toBe(false);
  expect(requests).toEqual(["GET finney-ks/runs?limit=5", "GET finney-ks/runs?limit=5", "GET finney-ks/watch"]);
});
