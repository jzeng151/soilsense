// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FieldWatchCard } from "./FieldWatchCard";

vi.mock("./ScheduledCheck", () => ({ ScheduledCheck: () => null }));
let root: Root | undefined;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const available = (end: string, mm: number) => Response.json({
  state: "available", start: "2026-11-01", end, imergMm: mm, powerMm: null, differenceMm: null,
  imerg: { product: { shortName: "GPM_3IMERGDL", stream: "Late" }, retrievedAt: new Date().toISOString() },
});
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const poll = () => advance(60_000);
const dashboard = (end: string | null, headline = "OK") => ({
  runs: [{ runId: `story-ia:${end}`, fieldId: "story-ia", fieldName: "Story", dataThrough: end, status: "ok", headline, reasons: [] }],
  schedule: { description: "Hourly" }, rule: "test",
});

async function renderCard(network: (url: string, init: RequestInit) => Promise<Response>) {
  vi.stubGlobal("fetch", network);
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root!.render(createElement(FieldWatchCard)));
}

it("retries on the next dashboard poll after rollover; ignores obsolete responses and cleans up", async () => {
  let end: string | null = "2026-11-13";
  const evidence = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
  let release!: (r: Response) => void;
  evidence.mockResolvedValueOnce(available(end, 1))
    .mockResolvedValueOnce(Response.json({ state: "unavailable", note: "Not warmed yet" }))
    .mockResolvedValueOnce(available("2026-11-14", 2))
    .mockImplementationOnce(() => new Promise(resolve => { release = resolve; }))
    .mockResolvedValueOnce(available("2026-11-15", 3));
  const network = vi.fn(async (url: string, init: RequestInit) => {
    if (url === "/api/fieldwatch/latest") return Response.json(dashboard(end));
    return evidence(url, init);
  });
  await renderCard(network);
  expect(document.body.textContent).toContain("IMERG 1.0 mm");
  end = "2026-11-14";
  await poll();
  expect(document.body.textContent).toContain("Not warmed yet");
  expect(document.body.textContent).not.toContain("IMERG 1.0 mm");
  await advance(30_000);
  expect(evidence).toHaveBeenCalledTimes(2);
  await advance(30_000);
  expect(evidence.mock.calls[2]?.[0]).toBe("/api/imerg/comparison/story-ia?stream=late&end=2026-11-14");
  expect(document.body.textContent).toContain("IMERG 2.0 mm");
  await poll();
  end = "2026-11-15";
  await poll();
  expect(evidence.mock.calls[3]![1].signal?.aborted).toBe(true);
  await act(async () => release(available("2026-11-14", 9)));
  expect(document.body.textContent).toContain("IMERG 3.0 mm");
  expect(document.body.textContent).not.toContain("IMERG 9.0 mm");
  end = null;
  await poll();
  expect(evidence).toHaveBeenCalledTimes(5);
  expect(document.body.textContent).toContain("until Field Watch has a data-through day");
  end = "2026-11-16";
  evidence.mockImplementationOnce(() => new Promise(() => {}));
  await poll();
  await act(async () => root!.unmount());
  root = undefined;
  expect(evidence.mock.calls[5]![1].signal?.aborted).toBe(true);
  network.mockClear();
  await poll();
  expect(network).not.toHaveBeenCalled();
});

const day = "2026-11-14";
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

async function manualCheck() {
  const latest = vi.fn(async (_init: RequestInit) => Response.json(dashboard(day)));
  const run = vi.fn<(init: RequestInit) => Promise<Response>>();
  const comparison = vi.fn(async () => available(day, 4))
    .mockResolvedValueOnce(Response.json({ state: "unavailable", note: "Not warmed yet" }));
  await renderCard(async (url, init) => {
    if (url === "/api/fieldwatch/latest") return latest(init);
    if (url === "/api/fieldwatch/run") return run(init);
    if (url === `/api/imerg/comparison/story-ia?stream=late&end=${day}`) return comparison();
    throw new Error(`Unexpected request: ${url}`);
  });
  expect(document.body.textContent).toContain("Not warmed yet");
  const button = document.querySelector<HTMLButtonElement>(".fw-run")!;
  return { latest, run, comparison, button, click: () => act(async () => button.click()) };
}

const previousDay = "2026-11-13";
function checked(end: string, checkedAt: number, headline: string) {
  const data = dashboard(end, headline);
  return { ...data, lastCheckAt: checkedAt, runs: data.runs.map(run => ({ ...run, checkedAt })) };
}

it.each([
  ["cooldown", "old poll", "Showing recent check."],
  ["old poll", "cooldown", "Showing recent check."],
  ["cooldown", "failed poll", "Showing recent check."],
  ["failed poll", "cooldown", "Showing recent check."],
  ["partial poll", "old cooldown", undefined],
  ["partial poll", "old success", undefined],
  ["partial poll", "failed manual", "Check failed. Try again."],
  ["old cooldown", "partial poll", undefined],
  ["old success", "partial poll", undefined],
  ["failed manual", "partial poll", "Check failed. Try again."],
] as const)("keeps a partial automatic check: %s then %s", async (first, last, expectedNote) => {
  const before = Date.now() - 59 * 60_000;
  const after = Date.now() + 60_000;
  const old = checked(previousDay, before, "Story old");
  const stable = { ...old.runs[0]!, fieldId: "other", fieldName: "Other", runId: `other:${previousDay}`, headline: "Other stable" };
  const initial = { ...old, lastCronAt: before, runs: [...old.runs, stable] };
  const fresh = checked(day, after, "Story new");
  const partial = { ...fresh, lastCronAt: after, runs: [...fresh.runs, stable] };
  const heldPoll = deferred<Response>();
  const heldManual = deferred<Response>();
  const latest = vi.fn(() => heldPoll.promise).mockResolvedValueOnce(Response.json(initial));
  const run = vi.fn(() => heldManual.promise);
  const comparison = vi.fn(async (url: string) => url.endsWith(day) ? available(day, 4) : available(previousDay, 1));
  await renderCard(async url => {
    if (url === "/api/fieldwatch/latest") return latest();
    if (url === "/api/fieldwatch/run") return run();
    return comparison(url);
  });
  const button = document.querySelector<HTMLButtonElement>(".fw-run")!;
  const automatic = () => document.querySelector(".fw-sub b")?.textContent;
  await poll();
  expect(latest).toHaveBeenCalledTimes(2);
  expect(automatic()).toBe("1 h ago");
  await act(async () => button.click());
  expect(run).toHaveBeenCalledOnce();
  const deliver = {
    "old poll": () => heldPoll.resolve(Response.json(initial)),
    "failed poll": () => heldPoll.resolve(Response.json({ error: "Poll failure" }, { status: 503 })),
    "partial poll": () => heldPoll.resolve(Response.json(partial)),
    cooldown: () => heldManual.resolve(Response.json({ ...partial, cooldown: true, message: "Showing recent check." })),
    "old cooldown": () => heldManual.resolve(Response.json({ ...initial, cooldown: true })),
    "old success": () => heldManual.resolve(Response.json({ ...initial, cooldown: false })),
    "failed manual": () => heldManual.resolve(Response.json({ error: "Check failed. Try again." }, { status: 503 })),
  };
  await act(async () => deliver[first]());
  expect(automatic()).toBe(first === "partial poll" || first === "cooldown" ? "just now" : "1 h ago");
  expect(document.querySelector(".fw-empty")?.textContent).toBe(first === "failed poll" ? "Poll failure" : undefined);
  expect(button.disabled).toBe(first.endsWith("poll"));
  if (first === "old cooldown" || first === "old success") expect(document.querySelector(".fw-note")).not.toBeNull();
  await advance(1_000);
  await act(async () => deliver[last]());
  expect(button.disabled).toBe(false);
  expect([...document.querySelectorAll(".fw-headline")].map(el => el.textContent)).toEqual(["Story new", "Other stable"]);
  expect(document.body.textContent).toContain("IMERG 4.0 mm");
  expect(document.querySelector(".fw-empty")).toBeNull();
  expect(document.querySelector(".fw-note")?.textContent).toBe(expectedNote);
  expect(automatic()).toBe("just now");
  const ends = comparison.mock.calls.filter(([url]) => url.includes("/story-ia?")).map(([url]) => url.split("end=")[1]);
  expect(ends).toEqual(["old poll", "old cooldown", "old success"].includes(first) ? [previousDay, previousDay, day] : [previousDay, day]);
});

it.each(["same", "older", "cron only", "summary", "farm", "added farm"])("ties the manual notice to the displayed checks: %s", async change => {
  const { latest, run, click } = await manualCheck();
  const t = Date.now() + 55_000;
  const current = checked(day, t, "Current");
  const later = checked(day, t + 5_000, "Newer");
  const notice = "Checked less than a minute ago. Showing that result.";
  await advance(55_000);
  run.mockResolvedValueOnce(Response.json({ ...current, cooldown: true, message: notice }));
  await click();
  const note = () => document.querySelector(".fw-note")?.textContent;
  expect(note()).toBe(notice);
  latest.mockResolvedValueOnce(Response.json({ ...current,
    lastCheckAt: change === "summary" ? later.lastCheckAt : t,
    lastCronAt: change === "cron only" ? t : null,
    runs: change === "farm" ? later.runs : change === "older" ? checked(day, t - 1, "Stale").runs
      : change === "added farm" ? [...current.runs, { ...later.runs[0]!, fieldId: "other", dataThrough: null }] : current.runs,
  }));
  await advance(5_000);
  expect(note()).toBe(["summary", "farm", "added farm"].includes(change) ? undefined : notice);
  await advance(55_000);
  expect(note()).toBeUndefined();
});

it("does not let a prior notice timer erase a successful retry or a manual failure", async () => {
  const { run, click } = await manualCheck();
  run.mockResolvedValueOnce(Response.json(dashboard(day)));
  await click();
  await advance(40_000);
  run.mockResolvedValueOnce(Response.json({ ...dashboard(day), cooldown: true, message: "Recent check." }));
  await click();
  await advance(21_000);
  expect(document.querySelector(".fw-note")?.textContent).toBe("Recent check.");
  run.mockResolvedValueOnce(Response.json({ error: "Try again." }, { status: 503 }));
  await click();
  await poll();
  expect(document.querySelector(".fw-note")?.textContent).toBe("Try again.");
});

it.each(["older", "missing", "equal"])("accepts a newer automatic time with %s farm rows", async rows => {
  const { latest, run, click, button, comparison } = await manualCheck();
  const now = Date.now() + 60_000;
  const current = { ...checked(day, now - 60_000, "Current check"), lastCronAt: now - 3_600_000 };
  const pending = deferred<Response>();
  run.mockReturnValueOnce(pending.promise);
  latest.mockResolvedValueOnce(Response.json(current));
  await click();
  await poll();
  expect(button.disabled).toBe(true);
  expect(document.querySelector(".fw-sub b")?.textContent).toBe("1 h ago");
  // The row query can finish before the poll reads its rows, but the MAX queries after a new cron write.
  const stale = checked(previousDay, now - 3_600_000, "Stale check");
  await act(async () => pending.resolve(Response.json({
    ...current, runs: rows === "equal" ? current.runs : rows === "older" ? stale.runs : [],
    lastCronAt: now, lastCheckAt: now, cooldown: true, message: "Recent result.",
  })));
  expect(button.disabled).toBe(false);
  expect(document.querySelector(".fw-headline")?.textContent).toBe("Current check");
  expect(document.querySelector(".fw-sub b")?.textContent).toBe("just now");
  expect(document.querySelector(".fw-note")?.textContent).toBe(rows === "equal" ? "Recent result." : undefined);
  expect(comparison).toHaveBeenCalledTimes(rows === "equal" ? 3 : 2);
  expect(document.body.textContent).toContain("IMERG 4.0 mm");
});

it("does not announce an older lastCheckAt on matching rows, but accepts a newer manual check without a cron time", async () => {
  const { latest, run, click, button } = await manualCheck();
  const now = Date.now();
  const same = { ...checked(day, now, "Same check"), lastCronAt: now - 3_600_000 };
  const pending = deferred<Response>();
  run.mockReturnValueOnce(pending.promise);
  latest.mockResolvedValueOnce(Response.json({ ...same, lastCheckAt: now + 60_000 }));
  await click();
  await poll();
  expect(button.disabled).toBe(true);
  await act(async () => pending.resolve(Response.json({ ...same, cooldown: true, message: "Older result." })));
  expect(document.querySelector(".fw-note")).toBeNull();
  expect(button.disabled).toBe(false);

  // A second stale delivery cannot claim success by comparing against the first stale timestamp.
  run.mockResolvedValueOnce(Response.json({ ...same, cooldown: false }));
  await click();
  expect(document.querySelector(".fw-note")).toBeNull();
  await advance(1_000);
  run.mockResolvedValueOnce(Response.json({ ...checked(day, Date.now(), "Retry result"), lastCronAt: null }));
  await click();
  expect(run).toHaveBeenCalledTimes(3);
  expect(document.querySelector(".fw-headline")?.textContent).toBe("Retry result");
  expect(document.querySelector(".fw-sub b")?.textContent).toBe("1 h ago");
  expect(document.querySelector(".fw-note")?.textContent).toBe("Checked all farms just now.");
});

it.each([
  ["headers", true], ["body", true], ["headers", false], ["body", false],
] as const)("keeps recovered IMERG after delayed manual %s (cooldown: %s)", async (stage, cooldown) => {
  const old = checked(previousDay, 1_000, "Previous check");
  const fresh = checked(day, 61_000, "New check");
  const latest = vi.fn(async () => Response.json(fresh)).mockResolvedValueOnce(Response.json(old));
  const headers = deferred<Response>();
  const body = deferred<unknown>();
  const result = { ...old, cooldown, message: "Showing that result." };
  const response = Response.json(result);
  const read = vi.spyOn(response, "json");
  if (stage === "body") read.mockReturnValue(body.promise);
  const comparison = vi.fn(async (_url: string) => available(day, 4))
    .mockResolvedValueOnce(available(previousDay, 1))
    .mockResolvedValueOnce(Response.json({ state: "unavailable", note: "Not warmed yet" }));
  await renderCard(async url => {
    if (url === "/api/fieldwatch/latest") return latest();
    if (url === "/api/fieldwatch/run") return headers.promise;
    return comparison(url);
  });
  const button = document.querySelector<HTMLButtonElement>(".fw-run")!;
  expect(document.body.textContent).toContain("IMERG 1.0 mm");
  await advance(55_000);
  await act(async () => button.click());
  if (stage === "body") await act(async () => headers.resolve(response));
  expect(read).toHaveBeenCalledTimes(stage === "body" ? 1 : 0);
  await advance(5_000);
  expect(document.body.textContent).toContain("Not warmed yet");
  await poll();
  expect(document.body.textContent).toContain("IMERG 4.0 mm");
  await advance(5_000);
  expect(button.disabled).toBe(true);
  await act(async () => {
    if (stage === "headers") headers.resolve(response);
    else body.resolve(result);
  });
  expect(button.disabled).toBe(false);
  expect(document.body.textContent).toContain("New check");
  expect(document.body.textContent).toContain("IMERG 4.0 mm");
  expect(document.querySelector(".fw-note")).toBeNull();
  expect(comparison.mock.calls.map(([url]) => url.split("end=")[1])).toEqual([previousDay, day, day]);
});

it.each([
  ["poll", "older"], ["poll", "empty"], ["poll", "newer"], ["poll", "failure"],
  ["manual", "older"], ["manual", "empty"], ["manual", "newer"],
] as const)("orders same-day checks when the delayed %s is %s", async (last, outcome) => {
  const { latest, run, comparison, button, click } = await manualCheck();
  const manual = deferred<Response>();
  const refresh = deferred<Response>();
  run.mockReturnValueOnce(manual.promise);
  latest.mockReturnValueOnce(refresh.promise);
  await poll();
  await click();
  const [first, second] = last === "poll" ? [manual, refresh] : [refresh, manual];
  await act(async () => first.resolve(Response.json(checked(day, 61_000, "First arrival"))));
  expect(document.body.textContent).toContain("First arrival");
  expect(document.body.textContent).toContain("IMERG 4.0 mm");
  const newer = outcome === "newer";
  const delayed = checked(day, newer ? 62_000 : 1_000, "Late arrival");
  // The max query can already see another write, even for an older set of rows.
  delayed.lastCheckAt = 99_000;
  if (outcome === "empty") delayed.runs = [];
  await act(async () => second.resolve(outcome === "failure"
    ? Response.json({ error: "Late poll failure" }, { status: 503 }) : Response.json(delayed)));
  expect(button.disabled).toBe(false);
  expect(document.querySelector(".fw-headline")?.textContent).toBe(newer ? "Late arrival" : "First arrival");
  expect(document.body.textContent).not.toContain("Late poll failure");
  expect(comparison).toHaveBeenCalledTimes(newer ? 3 : 2);
  if (last === "manual") expect(document.querySelector(".fw-note")?.textContent).toBe(newer ? "Checked all farms just now." : undefined);
});

it("keeps each farm's freshest check when the delayed dashboard advances only one farm", async () => {
  const { latest, run, click, comparison } = await manualCheck();
  const manual = deferred<Response>();
  run.mockReturnValueOnce(manual.promise);
  const refresh = checked(day, 61_000, "Story fresh");
  const delayed = checked(day, 1_000, "Story obsolete");
  const other = { ...refresh.runs[0]!, fieldId: "other", fieldName: "Other", runId: "other:insufficient", dataThrough: null };
  latest.mockResolvedValueOnce(Response.json({ ...refresh, runs: [...refresh.runs, { ...other, headline: "Other old" }] }));
  await click();
  await poll();
  expect(document.body.textContent).toContain("Other old");
  await act(async () => manual.resolve(Response.json({
    ...delayed, lastCheckAt: 65_000, runs: [{ ...other, headline: "Other fresh", checkedAt: 65_000 }, ...delayed.runs],
  })));
  expect(document.body.textContent).toContain("Story fresh");
  expect(document.body.textContent).toContain("Other fresh");
  expect(document.body.textContent).toContain("IMERG 4.0 mm");
  expect(comparison).toHaveBeenCalledTimes(2);
  expect(document.querySelector(".fw-note")).toBeNull();
});

it.each(["before", "after"])("recovers same-day IMERG when a manual check starts %s the minute poll", async order => {
  const { latest, run, comparison, button, click } = await manualCheck();
  const manual = deferred<Response>();
  const refresh = deferred<Response>();
  run.mockReturnValueOnce(manual.promise);
  latest.mockReturnValueOnce(refresh.promise);
  await advance(59_000);
  if (order === "before") await click();
  await advance(1_000);
  if (order === "after") await click();
  expect(run.mock.calls[0]![0].method).toBe("POST");
  await act(async () => refresh.resolve(Response.json(dashboard(day))));
  expect(document.body.textContent).toContain("IMERG 4.0 mm");
  expect(document.body.textContent).not.toContain("Not warmed yet");
  expect(latest).toHaveBeenCalledTimes(2);
  expect(comparison).toHaveBeenCalledTimes(2);
  expect(button.disabled).toBe(true);
  await act(async () => manual.resolve(Response.json(dashboard(day, "Manual result"))));
  expect(document.body.textContent).toContain("Manual result");
  expect(document.body.textContent).toContain("Checked all farms just now.");
  expect(button.disabled).toBe(false);
  expect(run).toHaveBeenCalledTimes(1);
});

it("does not let a delayed poll roll back a successful manual check", async () => {
  const { latest, run, comparison, click } = await manualCheck();
  const manual = deferred<Response>();
  const refresh = deferred<Response>();
  run.mockReturnValueOnce(manual.promise);
  latest.mockReturnValueOnce(refresh.promise);
  await click();
  await poll();
  expect(latest).toHaveBeenCalledTimes(2);
  await act(async () => manual.resolve(Response.json(dashboard(day, "Manual result"))));
  await act(async () => refresh.resolve(Response.json(dashboard(day, "Obsolete poll"))));
  expect(document.body.textContent).toContain("Manual result");
  expect(document.body.textContent).not.toContain("Obsolete poll");
  expect(comparison).toHaveBeenCalledTimes(2);
  await poll();
  expect(latest).toHaveBeenCalledTimes(3);
  expect(comparison).toHaveBeenCalledTimes(3);
  expect(run).toHaveBeenCalledTimes(1);
});

it.each(["headers", "body"])("times out stalled manual %s and ignores delivery during a retry", async stage => {
  const { run, comparison, button, click } = await manualCheck();
  // Neither promise honors abort. Delay headers too, so reading JSON cannot restart the deadline.
  const headers = deferred<Response>();
  const body = deferred<ReturnType<typeof dashboard>>();
  const stale = dashboard(day, "Obsolete result");
  const response = Response.json(stale);
  run.mockReturnValueOnce(headers.promise);
  await click();
  const signal = run.mock.calls[0]![0].signal!;
  await advance(30_000);
  if (stage === "body") {
    const read = vi.spyOn(response, "json").mockReturnValue(body.promise);
    await act(async () => headers.resolve(response));
    expect(read).toHaveBeenCalledOnce();
  }
  await advance(30_000);
  expect(document.body.textContent).toContain("IMERG 4.0 mm");
  await advance(29_999);
  expect(button.disabled).toBe(true);
  expect(signal.aborted).toBe(false);
  await advance(1);
  expect(button.disabled).toBe(false);
  expect(signal.aborted).toBe(true);
  expect(document.body.textContent).toContain("Check failed. Try again.");
  expect(run).toHaveBeenCalledTimes(1);

  const retry = deferred<Response>();
  run.mockReturnValueOnce(retry.promise);
  await click();
  await act(async () => {
    if (stage === "headers") headers.resolve(response);
    else body.resolve(stale);
  });
  expect(button.disabled).toBe(true);
  expect(document.body.textContent).not.toContain("Obsolete result");
  expect(document.body.textContent).toContain("IMERG 4.0 mm");
  expect(comparison).toHaveBeenCalledTimes(2);
  await act(async () => retry.resolve(Response.json({ ...dashboard(day, "Retry result"), cooldown: true, message: "Showing recent check." })));
  expect(button.disabled).toBe(false);
  expect(document.body.textContent).toContain("Retry result");
  expect(document.body.textContent).toContain("Showing recent check.");
  expect(run).toHaveBeenCalledTimes(2);
});

it("keeps the dashboard polling if the manual response body cuts out before the deadline", async () => {
  const { run, button, click } = await manualCheck();
  run.mockResolvedValueOnce(new Response('{"runs":['));
  await click();
  expect(button.disabled).toBe(false);
  expect(document.body.textContent).toContain("Check failed. Try again.");
  await poll();
  expect(document.body.textContent).toContain("IMERG 4.0 mm");
  expect(run).toHaveBeenCalledTimes(1);
});

it("cancels a pending manual check on unmount without consuming late headers or leaving timers", async () => {
  const { latest, run, comparison, click } = await manualCheck();
  const pending = deferred<Response>();
  run.mockReturnValueOnce(pending.promise);
  await click();
  await act(async () => root!.unmount());
  root = undefined;
  expect(run.mock.calls[0]![0].signal?.aborted).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
  const late = Response.json(dashboard(day));
  const read = vi.spyOn(late, "json");
  await act(async () => pending.resolve(late));
  await advance(120_000);
  expect(read).not.toHaveBeenCalled();
  expect(latest).toHaveBeenCalledTimes(1);
  expect(comparison).toHaveBeenCalledTimes(1);
  expect(run).toHaveBeenCalledTimes(1);
});
