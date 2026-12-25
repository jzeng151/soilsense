import { LANGUAGE_LOCALES, type Language } from "../../../src/shared/language";
import { translate, watchText, useI18n } from "../i18n";
// Field Watch card: the latest background check for each demo farm. The checks run on Cloudflare
// every hour (Cron Trigger) whether or not anyone has this page open; results come from D1.

import { useCallback, useEffect, useRef, useState } from "react";
import "./fieldwatch.css";
import { Sprout } from "./Sprout";
import type { DistrictOutlook as Outlook } from "../../../src/shared/districtOutlook";
import { DistrictOutlook } from "./DistrictOutlook";
import { ImergNote } from "./ImergNote";
import { ScheduledCheck } from "./ScheduledCheck";

type Status = "ok" | "watch" | "dry" | "insufficient" | "error";
interface Reason {
  id: string;
  text: string;
  source: string;
}
interface Run {
  runId: string;
  fieldId: string;
  fieldName: string;
  dataThrough: string | null;
  status: Status;
  headline: string;
  reasons: Reason[];
  metrics?: { districtOutlook?: Outlook };
  sources: { name: string; url: string; detail: string }[];
  trigger: "cron" | "manual";
  checkedAt: number;
  checkCount: number;
}
interface Latest {
  runs: Run[];
  lastCronAt: number | null;
  lastCheckAt: number | null;
  rule: string;
  schedule: { cron: string; description: string };
  cooldown?: boolean;
  message?: string;
  error?: string;
}

const LABEL: Record<Status, string> = { ok: "OK", watch: "Watch", dry: "Dry spell", insufficient: "No data", error: "Error" };
const MANUAL_TIMEOUT_MS = 90_000;
const MANUAL_FAILURE = "Check failed. Try again.";

function latestTime(incoming: number | null, previous?: number | null): number | null {
  if (incoming == null) return previous ?? null;
  return previous == null ? incoming : Math.max(incoming, previous);
}

function ago(t: number | null, now: number, language: Language): string {
  if (!t) return translate(language, "never");
  const m = Math.round((now - t) / 60000);
  if (m < 1) return translate(language, "just now");
  if (m < 60) return translate(language, "{number} min ago", { number: m });
  const h = Math.round(m / 60);
  return h < 24 ? translate(language, "{number} h ago", { number: h }) : translate(language, "{number} d ago", { number: Math.round(h / 24) });
}
function shortDay(iso: string | null, language: Language): string {
  if (!iso) return "";
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString(LANGUAGE_LOCALES[language], { month: "short", day: "numeric", timeZone: "UTC" });
}

export function FieldWatchCard() {
  const { t: tx, text: localize, language } = useI18n();
  const [data, setData] = useState<Latest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ kind: "result" | "failure"; text: string } | null>(null);
  const [now, setNow] = useState(() => Date.now());

  // “Just now” and cooldown notices are temporary. A failed attempt still needs a retry.
  useEffect(() => {
    if (note?.kind !== "result") return;
    const timer = window.setTimeout(() => setNote(current => current === note ? null : current), 60_000);
    return () => window.clearTimeout(timer);
  }, [note]);

  const latest = useRef<AbortController | null>(null);
  const manual = useRef<AbortController | null>(null);
  // latestRuns reads the farms and each summary time in separate queries. Merge
  // them independently against the last delivery, even before React renders.
  const displayed = useRef<Latest | null>(null);
  const acceptDashboard = useCallback((body: Latest, latePoll = false) => {
    const previous = displayed.current;
    const runs = [...body.runs];
    let retained = 0;
    let changedCheck = false;
    for (const old of previous?.runs ?? []) {
      const index = runs.findIndex(run => run.fieldId === old.fieldId);
      const next = runs[index];
      // Equal checks refresh IMERG. An undated, already pending poll loses to a manual result.
      if (next && (next.checkedAt != null
        ? next.checkedAt >= (old.checkedAt ?? 0)
        : old.checkedAt == null && !latePoll)) {
        if (next.checkedAt !== old.checkedAt || next.runId !== old.runId || next.checkCount !== old.checkCount) changedCheck = true;
        continue;
      }
      if (next) runs[index] = old;
      else runs.push(old);
      retained++;
    }
    const lastCronAt = latestTime(body.lastCronAt, previous?.lastCronAt);
    const lastCheckAt = latestTime(body.lastCheckAt, previous?.lastCheckAt);
    if (previous && retained > 0 && retained === runs.length) {
      if (lastCronAt === previous.lastCronAt && lastCheckAt === previous.lastCheckAt) return false;
      displayed.current = { ...previous, lastCronAt, lastCheckAt };
    } else {
      displayed.current = { ...body, runs, lastCronAt, lastCheckAt };
    }
    setData(displayed.current);
    setError(null);
    // Compare the merged checks, not response identity: a poll may refresh only IMERG or cron metadata.
    if (previous && (changedCheck || runs.length !== previous.runs.length || lastCheckAt !== previous.lastCheckAt)) {
      setNote(current => current?.kind === "result" ? null : current);
    }
    // A manual note describes the latest check across all farms, not the last cron.
    return retained === 0 && lastCheckAt === (body.lastCheckAt ?? null);
  }, []);
  const load = useCallback(async () => {
    latest.current?.abort();
    const request = latest.current = new AbortController();
    const atStart = displayed.current;
    try {
      const res = await fetch("/api/fieldwatch/latest", { signal: request.signal });
      const body = (await res.json().catch(() => ({}))) as Latest;
      if (request.signal.aborted) return;
      if (!res.ok) throw new Error(body.error ?? `Field Watch is unavailable (${res.status}).`);
      acceptDashboard(body, displayed.current !== atStart);
    } catch (e) {
      if (!request.signal.aborted && displayed.current === atStart) setError(e instanceof Error ? e.message : "Field Watch is unavailable.");
    }
  }, [acceptDashboard]);

  useEffect(() => {
    void load();
    const poll = window.setInterval(() => void load(), 60_000);
    const tick = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => {
      latest.current?.abort();
      manual.current?.abort();
      manual.current = null;
      window.clearInterval(poll);
      window.clearInterval(tick);
    };
  }, [load]);

  const runNow = async () => {
    if (manual.current) return;
    const request = manual.current = new AbortController();
    setBusy(true);
    setNote(null);
    // One deadline for headers and JSON, even if the transport ignores cancellation.
    const timeout = window.setTimeout(() => request.abort(), MANUAL_TIMEOUT_MS);
    const cancelled = new Promise<never>((_, reject) => {
      request.signal.onabort = () => reject(new Error(MANUAL_FAILURE));
    });
    try {
      const post = fetch("/api/fieldwatch/run", { method: "POST", signal: request.signal });
      const res = await Promise.race([post, cancelled]);
      const body = (await Promise.race([res.json().catch(() => null), cancelled])) as Latest | null;
      if (request.signal.aborted) return;
      if (!res.ok) throw new Error(body?.error ?? `Check failed (${res.status}).`);
      if (!body || !Array.isArray(body.runs)) throw new Error(MANUAL_FAILURE);
      if (!acceptDashboard(body)) return;
      setNow(Date.now());
      setNote({ kind: "result", text: body.cooldown ? (body.message ?? "Checked less than a minute ago.") : "Checked all farms just now." });
    } catch (e) {
      if (manual.current === request) setNote({ kind: "failure", text: e instanceof Error && !request.signal.aborted ? e.message : MANUAL_FAILURE });
    } finally {
      window.clearTimeout(timeout);
      request.signal.onabort = null;
      if (manual.current === request) {
        manual.current = null;
        setBusy(false);
      }
    }
  };

  return (
    <section className="fw" aria-labelledby="fw-title">
      <header className="fw-head">
        {data && data.runs.some((r) => r.status === "dry" || r.status === "watch") && <Sprout mood="weather-alert" width={52} className="fw-sprout" />}
        <div className="fw-title-row">
          <h2 id="fw-title">Field Watch</h2>
          <span className="fw-pill" title={localize(data?.schedule.description) || tx("Runs every hour on Cloudflare")}>
            <span className="fw-pulse" aria-hidden="true" />{tx("Runs hourly on Cloudflare")}</span>
        </div>
        <p className="fw-sub">{tx("Soil Sense checks the demo farms in the background every hour, even when nobody has this page open.")}{data && <>{" "}{tx("Last automatic check:")}{" "}<b>{ago(data.lastCronAt, now, language)}</b>.</>}
        </p>
      </header>

      {error && <p className="fw-empty">{localize(error)}</p>}
      {!error && !data && <p className="fw-empty">{tx("Loading the latest checks…")}</p>}
      {data && data.runs.length === 0 && <p className="fw-empty">{tx("No checks yet. The first automatic check runs at 17 minutes past the hour, or run one now.")}</p>}

      {data && data.runs.length > 0 && (
        <ul className="fw-list">
          {data.runs.map((r) => (
            <li key={r.fieldId} className="fw-row">
              <details>
                <summary>
                  <span className={`fw-status fw-${r.status}`}>{localize(LABEL[r.status])}</span>
                  <span className="fw-main">
                    <span className="fw-name">{r.fieldName}</span>
                    <span className="fw-headline">{watchText(r.headline, language)}</span>
                  </span>
                  <span className="fw-when">
                    {ago(r.checkedAt, now, language)}
                    {r.dataThrough && <small>{tx("NASA data to")}{" "}{shortDay(r.dataThrough, language)}</small>}
                  </span>
                </summary>
                <div className="fw-detail">
                  <ul className="fw-reasons">
                    {r.reasons.filter((x) => x.id !== "kansas").map((x) => (
                      <li key={x.id}>
                        {watchText(x.text, language)}
                        <small>{x.source}</small>
                      </li>
                    ))}
                  </ul>
                  <ImergNote key={r.dataThrough} field={r.fieldId} end={r.dataThrough} snapshot={r} />
                  <p className="fw-meta">{tx("Run")}{" "}<code>{r.runId}</code> · {r.trigger === "cron" ? tx("automatic (Cron Trigger)") : tx("run by hand")}{" "}{tx("· checked")}{" "}{r.checkCount}{tx("× on this data")}</p>
                </div>
              </details>
              <DistrictOutlook outlook={r.metrics?.districtOutlook} />
            </li>
          ))}
        </ul>
      )}

      <footer className="fw-foot">
        <button type="button" className="fw-run" onClick={runNow} disabled={busy}>
          {busy ? tx("Checking…") : tx("Run check now")}
        </button>
        {note && (
          <span className="fw-note" role="status">
            {localize(note.text)}
          </span>
        )}
      </footer>
      {data && <p className="fw-rule">{watchText(data.rule, language)}</p>}
      <ScheduledCheck />
    </section>
  );
}
