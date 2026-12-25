import { LANGUAGE_LOCALES, type Language } from "../../../src/shared/language";
import { REPLAY_PRESETS, replayWindowMatches } from "../../../src/shared/fieldWatchReplay";
import { watchText, watchCropName, useI18n } from "../i18n";
// Scheduled check by a field's own Cloudflare Agent (Durable Object): the visitor asks for a check, the agent
// runs it about 45 s later on Cloudflare whether or not this page is open, and the result is saved there.
// Reopening the page shows the saved result without running anything again.

import { useCallback, useEffect, useRef, useState } from "react";
import type { FieldResearchNote } from "../../../src/shared/fieldResearch";
import type { DistrictOutlook as Outlook } from "../../../src/shared/districtOutlook";
import { DistrictOutlook } from "./DistrictOutlook";
import { ResearchNote } from "./ResearchNote";

type Status = "pending" | "ok" | "watch" | "dry" | "insufficient" | "inactive" | "error";
interface Reason {
  id: string;
  text: string;
  source: string;
}
interface AgentRun {
  runId: string;
  fieldId: string;
  fieldName: string;
  mode: "live" | "replay" | "weekly" | "window";
  replayId: string | null;
  status: Status;
  ruleVersion: number;
  scheduledAt: number;
  dueAt: number;
  completedAt: number | null;
  headline: string | null;
  reasons: Reason[];
  researchNote?: FieldResearchNote;
  districtOutlook?: Outlook;
  metrics: {
    rainPercentile: number | null; rootzonePercentile: number | null; rain14Mm: number | null; normalPeriod: string | null;
    windowStart?: string | null; dataThrough?: string | null;
  } | null;
  snapshot: { label: string; source: string; comparisonYears: string; windowStart: string | null; windowEnd: string | null; inputSha256: string | null } | null;
}
interface Options {
  delaySeconds: number;
  fields: { id: string; name: string }[];
  replays: { id: string; windowEnd: string; label: string }[];
  available: boolean;
  weekly?: { schedule: string; freshDays: number; crops: string[] };
}
interface WatchSettings {
  enabled: boolean;
  crop: string | null;
  nextWeeklyAt: number | null;
  nextWindow: { crop: string; from: string; to: string; at: number; source: string } | null;
}

const MODE_LABEL: Record<AgentRun["mode"], string> = { live: "Current conditions", replay: "Historical replay", weekly: "Weekly check", window: "Crop window opened" };

const LABEL: Record<Status, string> = { pending: "Scheduled", ok: "OK", watch: "Watch", dry: "Dry spell", insufficient: "No data", inactive: "Off season", error: "Error" };
const fmtDay = (t: number, language: Language) => new Date(t).toLocaleString(LANGUAGE_LOCALES[language], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
const fmtTime = (t: number, language: Language) => new Date(t).toLocaleTimeString(LANGUAGE_LOCALES[language], { hour: "numeric", minute: "2-digit", second: "2-digit" });

const unavailable = "Scheduled checks are unavailable.";
const initialHistory = { runs: null, error: null, loading: true };
const text = (value: unknown) => typeof value === "string";
const optionalText = (value: unknown) => value == null || text(value);

function checkedOptions(options: Options): Options {
  const weekly = options?.weekly;
  if (typeof options?.available !== "boolean" || !Number.isFinite(options.delaySeconds)
      || !Array.isArray(options.fields) || (options.available && !options.fields.length)
      || !options.fields.every(f => f && text(f.id) && f.id.trim() && text(f.name))
      || !Array.isArray(options.replays)
      || (weekly != null && (!text(weekly.schedule) || !Number.isFinite(weekly.freshDays)
        || !Array.isArray(weekly.crops) || !weekly.crops.every(text)))) throw new Error(unavailable);
  // Respect which presets the server offers, but never label a known window
  // with a different period from a stale or inconsistent options response.
  const replays = options.replays.map(p => {
    const preset = REPLAY_PRESETS.find(known => known.id === p?.id && known.windowEnd === p.windowEnd);
    if (!preset) throw new Error(unavailable);
    return preset;
  });
  return { ...options, replays };
}

function validNote(note: FieldResearchNote): boolean {
  return ["live", "saved", "empty", "unavailable", "skipped"].includes(note.status) && text(note.template)
    && text(note.corpusVersion) && optionalText(note.reason) && optionalText(note.retrievedAt) && optionalText(note.cropSource)
    && Array.isArray(note.tags) && note.tags.every(text) && Array.isArray(note.passages) && note.passages.every(p => p
      && [p.chunkId, p.text, p.sourceUrl, p.sourceTitle, p.applicability, p.attribution, p.license].every(text)
      && Number.isFinite(p.year) && (p.score === undefined || Number.isFinite(p.score)));
}

// Validate the whole display list, not just the first row: dropping a bad row
// could hide an outstanding check and make the farm appear safe to schedule.
function validRun(run: AgentRun, fieldId: string, presets: Options["replays"]): boolean {
  if (!run || typeof run.runId !== "string" || !run.runId.trim() || (run.fieldId !== undefined && run.fieldId !== fieldId)) return false;
  const { snapshot, metrics, researchNote: note, districtOutlook: outlook } = run;
  const replay = run.mode === "replay";
  if (replay) {
    if (!run.fieldId || !run.replayId || !presets.some(p => p.id === run.replayId)
        || !replayWindowMatches(run.replayId, snapshot?.windowStart, snapshot?.windowEnd)
        || !replayWindowMatches(run.replayId, metrics?.windowStart, metrics?.dataThrough)) return false;
  } else if (run.replayId != null || (run.fieldId && run.replayId !== null) || /^Historical replay:/i.test(run.headline ?? "")) {
    return false;
  }
  if (snapshot && snapshot.label !== (replay ? "Historical replay" : "Current conditions")) return false;
  if (run.status === "pending" && (run.headline != null || snapshot != null || metrics != null)) return false;
  if (metrics != null && (![metrics.rain14Mm, metrics.rainPercentile, metrics.rootzonePercentile].every(n => n === null || Number.isFinite(n))
      || !optionalText(metrics.normalPeriod))) return false;
  return text(run.status) && Object.hasOwn(LABEL, run.status) && text(run.mode) && Object.hasOwn(MODE_LABEL, run.mode)
    && Number.isSafeInteger(run.scheduledAt) && run.scheduledAt >= 0 && Number.isSafeInteger(run.dueAt) && run.dueAt >= run.scheduledAt
    && Number.isInteger(run.ruleVersion) && run.ruleVersion > 0 && optionalText(run.headline)
    && (run.status === "pending" ? run.completedAt == null : run.completedAt != null && Number.isSafeInteger(run.completedAt) && run.completedAt >= run.scheduledAt)
    && Array.isArray(run.reasons) && run.reasons.every(r => r && text(r.id) && text(r.text) && text(r.source))
    && (snapshot == null || (text(snapshot.comparisonYears) && text(snapshot.source) && optionalText(snapshot.inputSha256)
      && optionalText(snapshot.windowStart) && optionalText(snapshot.windowEnd)))
    && (note == null || validNote(note))
    && (outlook == null || [outlook.fips, outlook.alert, outlook.dataThrough, outlook.source?.url, outlook.source?.name,
      outlook.usdm?.validStart, outlook.usdm?.sourceUrl].every(text));
}

export function ScheduledCheck() {
  const { t: tx, text: localize, language } = useI18n();
  const [opts, setOpts] = useState<Options | null>(null);
  const [selection, setSelection] = useState(() => localStorage.getItem("fw-agent-field") ?? "finney-ks");
  const fieldId = opts?.fields.find(field => field.id === selection)?.id ?? opts?.fields[0]?.id;
  const [result, setResult] = useState<{ runs: AgentRun[] | null; error: string | null; loading: boolean }>(initialHistory);
  const { runs, error, loading } = result;
  const [note, setNote] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [watch, setWatch] = useState<WatchSettings | null>(null);
  // A response belongs to a particular request, not just a farm ID (A → B → A).
  // A write also supersedes any older watch read, even during body parsing.
  const active = useRef<AbortController | null>(null);
  const begin = useCallback((timeoutMs: number) => {
    active.current?.abort();
    const request = new AbortController();
    active.current = request;
    // Release the UI even if the transport or JSON reader ignores cancellation.
    // After an uncertain write only a history read can unlock scheduling again.
    const timer = window.setTimeout(() => {
      request.abort();
      setBusy(false);
      setResult(previous => ({ ...previous, loading: false, error: unavailable }));
    }, timeoutMs);
    const finish = () => window.clearTimeout(timer);
    request.signal.addEventListener("abort", finish, { once: true });
    return { signal: request.signal, finish };
  }, []);

  const loadOptions = useCallback(async () => {
    const { signal, finish } = begin(15_000);
    setResult(initialHistory);
    try {
      const res = await fetch("/api/fieldwatch/agent/options", { signal });
      if (!res.ok || signal.aborted) throw new Error(unavailable);
      const options = await res.json() as Options;
      if (signal.aborted) return;
      setOpts(checkedOptions(options));
    } catch {
      if (!signal.aborted) setResult({ runs: null, error: unavailable, loading: false });
    } finally {
      finish();
    }
  }, [begin]);

  useEffect(() => { void loadOptions(); }, [loadOptions]);

  const load = useCallback(async () => {
    if (!fieldId || !opts?.available) return;
    const { signal, finish } = begin(15_000);
    setResult(previous => ({ ...previous, loading: true }));
    try {
      const res = await fetch(`/api/fieldwatch/agent/${encodeURIComponent(fieldId)}/runs?limit=5`, { signal });
      const body = (await res.json().catch(() => null)) as { runs?: AgentRun[]; error?: string } | null;
      if (signal.aborted) return;
      if (!res.ok || body?.error != null || !Array.isArray(body?.runs) || !body.runs.every(r => validRun(r, fieldId, opts.replays))
          || new Set(body.runs.map(r => r.runId)).size !== body.runs.length) {
        throw new Error(typeof body?.error === "string" && body.error.trim() ? body.error : unavailable);
      }
      // Old rows without a field ID can still be read, but never authorize a new check.
      const scoped = body.runs.every(r => r.fieldId === fieldId);
      finish(); // Watch settings are optional and must not delay the next history poll.
      setResult({ runs: body.runs, error: scoped ? null : unavailable, loading: false });
      // The first successful refresh may already show a completed run.
      if (scoped) setNote(null);
      const w = await fetch(`/api/fieldwatch/agent/${encodeURIComponent(fieldId)}/watch`, { signal });
      if (w.ok) {
        const { settings } = await w.json() as { settings: WatchSettings };
        if (!signal.aborted) setWatch(settings);
      }
    } catch (e) {
      if (!signal.aborted) setResult(previous => ({ ...previous, loading: false, error: e instanceof Error && e.message ? e.message : unavailable }));
    } finally {
      finish();
    }
  }, [begin, fieldId, opts]);

  const pending = runs?.find((r) => r.status === "pending") ?? null;
  const history = error ? "error" : loading ? "loading" : pending ? "pending" : "ready";
  const waiting = !!pending;

  useEffect(() => {
    if (opts?.available) void load();
    return () => active.current?.abort();
  }, [load, opts?.available]);

  // Arm one timer after each history read. A new pending object must never
  // trigger an immediate read, and slow reads must not overlap.
  useEffect(() => {
    if (!opts?.available || result.loading || busy) return;
    const poll = window.setTimeout(() => void load(), waiting ? 5_000 : 60_000);
    return () => window.clearTimeout(poll);
  }, [load, opts?.available, result, waiting, busy]);

  useEffect(() => {
    if (!waiting) return;
    setNow(Date.now());
    const tick = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(tick);
  }, [waiting]);

  const schedule = async (mode: "live" | "replay", replayId?: string) => {
    if (!fieldId || busy || history !== "ready") return;
    const { signal, finish } = begin(90_000);
    setBusy(true);
    setNote(null);
    try {
      const res = await fetch(`/api/fieldwatch/agent/${encodeURIComponent(fieldId)}/check`, {
        signal,
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode, replayId }),
      });
      const body = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
      if (signal.aborted) return;
      if (!res.ok) throw new Error(body.error ?? `Couldn't schedule (${res.status}).`);
      setNote(body.message ?? null);
      setBusy(false);
      void load();
    } catch (e) {
      if (signal.aborted) return;
      setNote(e instanceof Error ? e.message : "Couldn't schedule the check.");
      setBusy(false);
    } finally {
      finish();
    }
  };

  const saveWatch = async (change: { enabled?: boolean; crop?: string | null }) => {
    if (!fieldId || busy || loading) return;
    const { signal, finish } = begin(90_000);
    setBusy(true);
    setSaveError(null);
    try {
      const res = await fetch(`/api/fieldwatch/agent/${encodeURIComponent(fieldId)}/watch`, {
        signal,
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(change),
      });
      const body = (await res.json().catch(() => ({}))) as { settings?: WatchSettings; error?: string };
      if (!res.ok || !body.settings) throw new Error(body.error ?? `Couldn't save (${res.status}).`);
      if (!signal.aborted) setWatch(body.settings);
    } catch (e) {
      if (!signal.aborted) setSaveError(e instanceof Error ? e.message : "Couldn't save the weekly watch.");
    } finally {
      finish();
      if (!signal.aborted) setBusy(false);
    }
  };

  if (!opts) return error ? (
    <p className="fw-empty" role="alert">{localize(error)}{" "}<button type="button" onClick={() => void loadOptions()}>{tx("Try again")}</button></p>
  ) : null;
  const replay = opts.replays[0];

  return (
    <section className="fw-agent" aria-labelledby="fw-agent-title">
      <h4 id="fw-agent-title">{tx("Ask this field's agent to check it")}</h4>
      <p className="fw-sub">{tx("Each farm has its own agent on Cloudflare (a Durable Object). It runs your check about")}{" "}{opts.delaySeconds}{" "}{tx("seconds from now and saves the result, so you can close this page and come back to it.")}</p>
      {!opts.available ? (
        <p className="fw-empty">{tx("Scheduled checks aren't enabled on this deployment yet.")}</p>
      ) : (
        <>
          <div className="fw-agent-controls" data-history={history}>
            <label>{tx("Farm")}{" "}
              <select
                value={fieldId}
                onChange={(e) => {
                  if (e.target.value === fieldId) return;
                  active.current?.abort();
                  setSelection(e.target.value);
                  setResult(initialHistory);
                  setWatch(null);
                  setSaveError(null);
                  setNote(null);
                  setBusy(false);
                  localStorage.setItem("fw-agent-field", e.target.value);
                }}
              >
                {opts.fields.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" className="fw-run" disabled={busy || history !== "ready"} onClick={() => schedule("live")}>{tx("Check current conditions")}</button>
            {replay && (
              <button type="button" className="fw-run" disabled={busy || history !== "ready"} onClick={() => schedule("replay", replay.id)}>{tx("Replay")}{" "}{localize(replay.label.split(" (")[0])}
              </button>
            )}
          </div>
          {pending && (
            <p className="fw-note" role="status">{tx("Scheduled")}{" "}{pending.mode === "replay" ? tx("historical replay") : tx("check")}{" "}{tx("runs at")}{" "}{fmtTime(pending.dueAt, language)}
              {pending.dueAt > now ? tx(" (in {seconds} s)", { seconds: Math.ceil((pending.dueAt - now) / 1000) }) : tx(" (finishing…)")}{tx(". You can close this page.")}</p>
          )}
          {note && !pending && (
            <p className="fw-note" role="status">
              {localize(note)}
            </p>
          )}
          {watch && opts.weekly && (
            <fieldset className="fw-watch-settings">
              <legend>{tx("Weekly watch for this farm")}</legend>
              {saveError && <p role="alert">{localize(saveError)}</p>}
              <label className="fw-switch">
                <input type="checkbox" checked={watch.enabled} disabled={busy || loading} onChange={(e) => saveWatch({ enabled: e.target.checked })} />{tx("Check every week (")}{localize(opts.weekly.schedule)}{tx(") using only NASA data from the last")}{" "}{opts.weekly.freshDays}{" "}{tx("days")}</label>
              <label>{tx("Crop in this field this season")}{" "}
                <select value={watch.crop ?? ""} disabled={busy || loading} onChange={(e) => saveWatch({ crop: e.target.value || null })}>
                  <option value="">{tx("Not confirmed")}</option>
                  {opts.weekly.crops.map((c) => (
                    <option key={c} value={c}>
                      {watchCropName(c, language)}
                    </option>
                  ))}
                </select>
              </label>
              <p className="fw-meta">
                {watch.enabled
                  ? <>{tx("Next weekly check:")}{" "}<b>{watch.nextWeeklyAt ? fmtDay(watch.nextWeeklyAt, language) : tx("being scheduled")}</b>.</>
                  : tx("Weekly checks are off (the default).")}
                {watch.enabled && watch.nextWindow && (
                  <>
                    {" "}{tx("Extra check when")}{" "}{watchCropName(watch.nextWindow.crop, language)}{tx("'s heat-sensitive window opens:")}{" "}<b>{fmtDay(watch.nextWindow.at, language)}</b>{" "}{tx("(window")}{" "}{watch.nextWindow.from}{" "}{tx("to")}{" "}{watch.nextWindow.to}{tx("; an estimate from crop defaults, not an observed crop stage).")}</>
                )}
              </p>
            </fieldset>
          )}
          {error && <p className="fw-empty" role="alert">{localize(error)}{" "}<button type="button" disabled={busy || loading} onClick={() => void load()}>{tx("Try again")}</button></p>}
          {history === "ready" && runs?.length === 0 && <p className="fw-empty">{tx("No scheduled checks for this farm yet.")}</p>}
          {runs && runs.length > 0 && (
            <ul className="fw-list">
              {runs.map((r) => (
                <li key={r.runId} className="fw-row">
                  <details>
                    <summary>
                      <span className={`fw-status fw-${r.status === "pending" ? "insufficient" : r.status}`}>{localize(LABEL[r.status])}</span>
                      <span className="fw-main">
                        <span className="fw-name">
                          {localize(MODE_LABEL[r.mode])}
                          {r.mode === "replay" && <span className="fw-tag">{tx("not current conditions")}</span>}
                        </span>
                        <span className="fw-headline">{r.headline ? watchText(r.headline.replace(/^Historical replay: /, ""), language) : tx("Waiting for its scheduled time…")}</span>
                      </span>
                      <span className="fw-when">
                        {r.completedAt ? tx("done {time}", { time: fmtTime(r.completedAt, language) }) : tx("due {time}", { time: fmtTime(r.dueAt, language) })}
                        {r.snapshot?.windowEnd && <small>{tx("data")}{" "}{r.snapshot.windowStart}{" "}{tx("to")}{" "}{r.snapshot.windowEnd}</small>}
                      </span>
                    </summary>
                    <div className="fw-detail">
                      <ResearchNote note={r.researchNote} />
                      {r.reasons.length > 0 && (
                        <ul className="fw-reasons">
                          {r.reasons.filter((x) => x.id !== "kansas").map((x) => (
                            <li key={x.id}>
                              {watchText(x.text, language)}
                              <small>{x.source}</small>
                            </li>
                          ))}
                        </ul>
                      )}
                      <p className="fw-meta">{tx("Run")}{" "}<code>{r.runId}</code>{" "}{tx("· rule v")}{r.ruleVersion}{" "}{tx("· scheduled")}{" "}{fmtTime(r.scheduledAt, language)}
                        {r.completedAt && <>{" "}{tx("· ran")}{" "}{fmtTime(r.completedAt, language)}{" "}{tx("on Cloudflare")}</>}
                        {r.snapshot && (
                          <>
                            {" "}{tx("· compared with")}{" "}{r.snapshot.comparisonYears} · {r.snapshot.source}
                            {r.snapshot.inputSha256 && <>{" "}{tx("· input hash")}{" "}<code>{r.snapshot.inputSha256.slice(0, 12)}</code></>}
                          </>
                        )}
                      </p>
                    </div>
                  </details>
                  <DistrictOutlook outlook={r.districtOutlook} />
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
