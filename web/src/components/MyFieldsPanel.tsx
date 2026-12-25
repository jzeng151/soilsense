import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import type { FieldBoundary, FieldsStatus } from "../../../src/shared/fields";
import type { CropId } from "../../../src/shared/types";
interface AgentRun { status: "pending" | "ok" | "watch" | "dry" | "insufficient" | "inactive" | "error"; headline: string | null; completedAt: number | null }
import { cropName, useI18n, watchText } from "../i18n";
import "./myfields.css";

export interface SavedField { agentFieldId: string; name: string; fieldId: string; acres: number }
export const MY_FIELDS_KEY = "soilsense.myfields.v1";
function isCapability(value: unknown): value is string {
  return typeof value === "string" && /^u_[A-Za-z0-9_-]{32}$/.test(value);
}
function parseFields(raw: string | null): SavedField[] {
  try {
    const data: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(data) ? data.filter((f): f is SavedField => !!f && typeof f === "object" && isCapability(f.agentFieldId) && typeof f.name === "string" && typeof f.fieldId === "string" && Number.isFinite(f.acres)).slice(0, 10) : [];
  } catch { return []; }
}
export function readMyFields(): SavedField[] {
  try { return parseFields(localStorage.getItem(MY_FIELDS_KEY)); }
  catch { return []; }
}
function canAdd(fields: SavedField[], fieldId: string) {
  return fields.length < 10 && !fields.some(f => f.fieldId === fieldId);
}

// Storage events reach other tabs only. Keep same-window notifications private
// and payload-free; every subscriber reads the current value, not event.newValue.
const listeners = new Set<() => void>();
function notify() { for (const listener of listeners) listener(); }
function onStorage(event: StorageEvent) {
  if (event.key === MY_FIELDS_KEY || event.key === null) notify();
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) window.removeEventListener("storage", onStorage);
  };
}

// Keep only unsaved changes across write failures. Reapply them to fresh
// storage, never the whole stale list, when another tab edits or a write retries.
const pending = new Map<string, SavedField | null>();
function mergeFields(raw: string | null | undefined, durable: SavedField[]) {
  const saved = durable.filter(f => pending.get(f.agentFieldId) !== null);
  const unsaved: SavedField[] = [];
  const writable = [...saved];
  for (const field of pending.values()) {
    if (!field || saved.some(f => f.agentFieldId === field.agentFieldId)) continue;
    // A competing registration can prevent a retry, not erase the only handle.
    unsaved.push(field);
    if (canAdd(writable, field.fieldId)) writable.push(field);
  }
  return { raw, durable, saved, unsaved, writable, storageError: pending.size > 0 };
}
let snapshot: ReturnType<typeof mergeFields>;
function getSnapshot() {
  let raw: string | null | undefined;
  try { raw = localStorage.getItem(MY_FIELDS_KEY); } catch { raw = undefined; }
  if (snapshot && snapshot.raw === raw) return snapshot;
  snapshot = mergeFields(raw, raw === undefined ? snapshot?.durable ?? [] : parseFields(raw));
  return snapshot;
}
function retainChange(id: string, field: SavedField | null) {
  const { raw, durable } = getSnapshot();
  pending.set(id, field);
  snapshot = mergeFields(raw, durable);
  notify();
}
function persist(id: string, field: SavedField | null) {
  const { raw, durable, unsaved, writable } = getSnapshot();
  if (field && !canAdd(writable, field.fieldId)) { notify(); return false; }
  if (!field && unsaved.some(f => f.agentFieldId === id)) {
    pending.delete(id);
    snapshot = mergeFields(raw, durable);
    notify();
    return true;
  }
  const next = field ? [...writable, field] : writable.filter(f => f.agentFieldId !== id);
  try {
    if (raw === undefined) throw new Error("Storage unavailable");
    const serialized = JSON.stringify(next);
    localStorage.setItem(MY_FIELDS_KEY, serialized);
    for (const [key, change] of pending) {
      if (!change || key === id || next.some(f => f.agentFieldId === key)) pending.delete(key);
    }
    snapshot = mergeFields(serialized, next);
  } catch {
    retainChange(id, field);
    return true;
  }
  notify();
  return true;
}
async function api<T>(url: string, method = "GET", body?: unknown): Promise<T> {
  const r = await fetch(url, { method, headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error("Field request failed. Try again.");
  return r.json() as Promise<T>;
}
async function deleteRegistration(id: string) {
  const r = await fetch(`/api/fields/${id}`, { method: "DELETE", signal: AbortSignal.timeout(15_000) });
  if (r.ok) return;
  // Do not forget on flag-disabled 404: server watch would otherwise keep running.
  if (r.status === 404 && (await r.json() as { error?: string }).error === "Unknown field.") return;
  throw new Error("Field request failed. Try again.");
}
const crops: CropId[] = ["corn", "soybean", "winter_wheat", "oats", "alfalfa", "sorghum"];

/** Self-gated by the shared status endpoint; boundary selections come from the map. */
export function MyFieldsPanel({ fields }: { fields: FieldBoundary[] }) {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => { let active = true; void api<FieldsStatus>("/api/fields/status").then(s => { if (active) setEnabled(s.enabled === true); }).catch(() => {}); return () => { active = false; }; }, []);
  return enabled ? <MyFieldsContent fields={fields} /> : null;
}
export function MyFieldsContent({ fields }: { fields: FieldBoundary[] }) {
  const { t, language } = useI18n();
  const { saved, unsaved, writable, storageError } = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const [crop, setCrop] = useState<CropId>("corn");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const add = async (field: FieldBoundary) => {
    if (busy) return;
    const current = getSnapshot();
    if (!canAdd(current.writable, field.id)) { notify(); return; }
    setBusy(true); setError(false);
    try {
      // Check that durable browser storage is available before creating a capability.
      if (current.raw === undefined) throw new Error("Storage unavailable");
      const probe = `${MY_FIELDS_KEY}.probe`;
      localStorage.setItem(probe, "1");
      localStorage.removeItem(probe);
      const { agentFieldId } = await api<{ agentFieldId: unknown }>("/api/fields/register", "POST", { field, watchedCrop: crop });
      if (!isCapability(agentFieldId)) throw new Error("Invalid registration");
      const registration = { agentFieldId, name: field.name || field.id, fieldId: field.id, acres: field.areaAcres };
      if (!persist(agentFieldId, registration) && !getSnapshot().saved.some(f => f.agentFieldId === agentFieldId)) {
        // Another registration won the last slot or added this boundary. Release
        // only our unused registration; never evict an existing watch.
        try { await deleteRegistration(agentFieldId); }
        catch { retainChange(agentFieldId, registration); }
      }
    } catch { setError(true); } finally { setBusy(false); }
  };
  return <section className="my-fields" aria-labelledby="my-fields-title">
    <h2 id="my-fields-title">{t("My fields")}</h2>
    <p>{t("Saved in this browser only. Anyone with a field capability can read or change its watch. No accounts; do not use private data.")}</p>
    <p>{t("CSB outlines are synthetic crop boundaries, not ownership parcels. Neighbouring fields can share the same ~50 km POWER weather cell.")}</p>
    <p>{t("Up to 10 fields per browser (advisory). Weekly watch starts off.")}</p>
    {fields.length > 0 && <label>{t("Watched crop for new fields")} <select value={crop} onChange={e => setCrop(e.target.value as CropId)}>{crops.map(c => <option key={c} value={c}>{cropName(c, language)}</option>)}</select></label>}
    <ul className="my-fields-selected">{fields.map(f => <li key={f.id}><span>{f.name || f.id}</span><button type="button" disabled={busy || !canAdd(writable, f.id)} onClick={() => void add(f)}>{t("Add selected field")}</button></li>)}</ul>
    {fields.length === 0 && <p>{t("Select CSB fields on the map to add them here.")}</p>}
    {error && <p role="alert">{t("Field request failed. Try again.")}</p>}
    {storageError && !unsaved.length && <StorageWarning />}
    <ul className="my-fields-list">{[...saved, ...unsaved].map(f => <MyFieldRow key={f.agentFieldId} field={f} unsaved={unsaved.includes(f)} onRemove={() => persist(f.agentFieldId, null)} />)}</ul>
  </section>;
}
function StorageWarning() {
  const { t } = useI18n();
  return <p role="alert">{t("Browser storage failed. Keep this page open; your field capability may not survive reload.")}</p>;
}
function MyFieldRow({ field, unsaved, onRemove }: { field: SavedField; unsaved: boolean; onRemove: () => void }) {
  const { t, language } = useI18n();
  const [runs, setRuns] = useState<AgentRun[]>([]);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [missing, setMissing] = useState(false);
  const base = `/api/fieldwatch/agent/${field.agentFieldId}`;
  const load = useCallback(async () => {
    const [r, w] = await Promise.all([api<{ runs: AgentRun[] }>(`${base}/runs`), api<{ settings: { enabled: boolean } }>(`${base}/watch`)]);
    setRuns(r.runs); setEnabled(w.settings.enabled); setError(false);
  }, [base]);
  useEffect(() => { let active = true; const refresh = () => { if (active) void load().catch(() => { if (active) setError(true); }); }; refresh(); const timer = window.setInterval(refresh, 15_000); return () => { active = false; window.clearInterval(timer); }; }, [load]);
  const act = async (kind: "check" | "watch" | "delete") => {
    setBusy(true); setError(false);
    try {
      if (kind === "delete") {
        await deleteRegistration(field.agentFieldId);
        onRemove(); return;
      }
      if (kind === "watch" && !enabled && !readMyFields().some(f => f.agentFieldId === field.agentFieldId)) {
        notify(); return;
      }
      await api(`${base}/${kind}`, kind === "watch" ? "PUT" : "POST", kind === "watch" ? { enabled: !enabled } : { mode: "live" });
      await load();
    } catch { setError(true); } finally { setBusy(false); }
  };
  const latest = runs[0];
  return <li className="my-fields-row"><h3>{field.name}</h3><p>{field.acres.toLocaleString(language, { maximumFractionDigits: 1 })} {t("acres")}</p>
    <p role="status">{latest ? t(({ pending: "Scheduled", ok: "OK", watch: "Watch", dry: "Dry spell", insufficient: "No data", inactive: "Off season", error: "Error" } as const)[latest.status]) : t("No checks yet.")}</p>
    {latest?.headline && <p>{watchText(latest.headline, language)}</p>}
    {latest?.completedAt && <p>{new Date(latest.completedAt).toLocaleString(language)}</p>}
    {unsaved && <StorageWarning />}
    <div className="my-fields-actions"><button type="button" disabled={busy || enabled === null} onClick={() => void act("check")}>{t("Schedule field check")}</button><button type="button" aria-pressed={enabled === true} disabled={busy || enabled === null || (unsaved && !enabled)} onClick={() => void act("watch")}>{enabled ? t("Disable weekly watch") : t("Enable weekly watch")}</button><button type="button" disabled={busy} onClick={() => setMissing(true)}>{t("Remove field")}</button></div>
    {missing && <div role="group" aria-label={t("Remove field")}><p>{t("Remove this field and cancel all its checks?")}</p><button type="button" disabled={busy} onClick={() => void act("delete")}>{t("Delete and forget")}</button><button type="button" onClick={() => setMissing(false)}>{t("Keep field")}</button></div>}
    {error && <p role="alert">{t("Field request failed. Try again.")}</p>}
  </li>;
}
