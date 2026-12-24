import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import type { Map as GLMap } from "maplibre-gl";
import { ExploreRail } from "../components/explore/ExploreRail";
import { ExploreMap } from "../components/explore/ExploreMap";
import {
  locationFromHash,
  zipLocationHash,
  type ExploreLocation,
} from "../components/explore/location";
import { LogoMark } from "../components/Logo";
import { useI18n, type TranslationKey } from "../i18n";
import type { FieldBoundary } from "../../../src/shared/fields";
import { App } from "../App";
import { MyFieldsPanel } from "../components/MyFieldsPanel";
import type { PlanResponse } from "../../../src/shared/types";
import "./explore.css";
import "./field-workspace.css";
import "./explore-sky.css";
import "./explore-location-dialog.css";
// U2 owns this implementation; never duplicate the assistant here.
const Assistant = lazy(() =>
  import("../components/assistant/FieldAssistantPanel").then((m) => ({
    default: m.FieldAssistantPanel,
  })),
);
export function ExplorePage({ active = true }: { active?: boolean } = {}) {
  const { t } = useI18n();
  // Locale changes update the display, not the point, map or chat identity.
  // A place name from a ZIP or shared link is never a translation key.
  const [{ location, device }, setSelection] = useState(() => ({
    location: locationFromHash(window.location.hash), device: false,
  }));
  const locationLabel = device ? t("Your location") : location?.label;
  const [zip, setZip] = useState(""),
    [editing, setEditing] = useState(false),
    [busy, setBusy] = useState(false),
    [messageKey, setMessage] = useState<TranslationKey | "">("");
  const message = messageKey && t(messageKey);
  const [rotating, setRotating] = useState(true),
    [layers, setLayers] = useState(false),
    [imagery, setImagery] = useState<"usgs" | "modis">("usgs");
  const [fields, setFields] = useState<FieldBoundary[]>([]),
    [selected, setSelected] = useState<string[]>([]),
    [showFields, setShowFields] = useState(true),
    [showBoundary, setShowBoundary] = useState(true);
  const [boundary, setBoundary] = useState<GeoJSON.FeatureCollection | null>(
      null,
    ),
    [boundaryMissing, setBoundaryMissing] = useState(false),
    [fieldsUnavailable, setFieldsUnavailable] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(true),
    [mapFailed, setMapFailed] = useState(false);
  const [workspaceTab, setWorkspaceTab] = useState<"plan" | "chat">("plan");
  const [sharedPlan, setSharedPlan] = useState<PlanResponse | null>(null);
  const [planningFieldId, setPlanningFieldId] = useState("");
  const activeId = selected.length === 1 ? selected[0] : selected.includes(planningFieldId) ? planningFieldId : undefined;
  const activeField = fields.find(f => f.id === activeId);
  const needsPlanningField = selected.length > 0 && !activeField;
  const target = activeField ? activeField.centroid : location;
  const sessionKey = `${location?.lat}:${location?.lon}:${needsPlanningField ? "choose-field" : activeField?.id ?? "point"}`;
  useEffect(() => { setSharedPlan(null); setWorkspaceTab("plan"); }, [sessionKey]);
  const map = useRef<GLMap | null>(null),
    zipInput = useRef<HTMLInputElement>(null),
    lookup = useRef(0);
  const invalidateLookup = useCallback(() => {
    ++lookup.current;
    setBusy(false);
    setMessage("");
  }, []);
  const cancelLookup = useCallback(() => {
    invalidateLookup();
    setEditing(false);
  }, [invalidateLookup]);
  useEffect(() => {
    const f = () => {
      cancelLookup();
      if (!window.location.hash.startsWith("#/explore")) return;
      const p = locationFromHash(window.location.hash);
      // A bare Explore navigation returns to the existing field, not a blank globe.
      if (p) setSelection(previous => {
        const point = previous.location;
        return !previous.device && point?.lat === p.lat && point.lon === p.lon && point.zip === p.zip && point.label === p.label
          ? previous : { location: p, device: false };
      });
      else if (window.location.hash === "#/explore" && location?.zip)
        window.history.replaceState(window.history.state, "", zipLocationHash(location));
    };
    window.addEventListener("hashchange", f);
    return () => { ++lookup.current; window.removeEventListener("hashchange", f); };
  }, [cancelLookup, location]);
  useEffect(() => {
    if (editing) zipInput.current?.focus();
  }, [editing]);
  useEffect(() => {
    setFields([]);
    setSelected([]);
    setBoundary(null);
    setBoundaryMissing(false);
    setFieldsUnavailable(false);
    if (!location) return;
    const c = new AbortController();
    const { lat, lon } = location;
    fetch(
      `/api/fields?bbox=${lon - 0.025},${lat - 0.025},${lon + 0.025},${lat + 0.025}`,
      { signal: c.signal },
    )
      .then(async (r) => {
        if (!r.ok) throw Error();
        return r.json();
      })
      .then((d) => {
        setFields(d.fields);
        setFieldsUnavailable(!d.fields.length);
      })
      .catch(() => {
        if (!c.signal.aborted) setFieldsUnavailable(true);
      });
    if (location.zip)
      fetch(`/api/explore/boundary/${location.zip}`, { signal: c.signal })
        .then(async (r) => {
          if (!r.ok) throw Error();
          return r.json();
        })
        .then((d) => {
          if (d.features?.length) setBoundary(d);
          else setBoundaryMissing(true);
        })
        .catch(() => {
          if (!c.signal.aborted) setBoundaryMissing(true);
        });
    return () => c.abort();
  }, [location]);
  const locationDialog = useRef<HTMLDialogElement>(null);
  const locationTrigger = useRef<HTMLButtonElement>(null);
  const LocationCard = location ? "dialog" : "section";
  useEffect(() => {
    if (!editing || !locationDialog.current) return;
    const dialog = locationDialog.current;
    dialog.showModal();
    zipInput.current?.focus();
    return () => { dialog.close(); locationTrigger.current?.focus(); };
  }, [editing]);
  const chooseLocation = useCallback(() => { setEditing(true); }, []);
  function choose(p: ExploreLocation, device = false) {
    if (!window.location.hash.startsWith("#/explore")) return;
    window.history.replaceState(window.history.state, "", zipLocationHash(p));
    setSelection({ location: p, device });
    setEditing(false);
    setRotating(false);
    setMessage("");
    setAssistantOpen(true);
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!/^\d{5}$/.test(zip)) {
      setMessage("Enter a five-digit US ZIP code.");
      zipInput.current?.focus();
      return;
    }
    const request = ++lookup.current;
    setBusy(true);
    setMessage("");
    try {
      const r = await fetch(`/api/explore/zip/${zip}`);
      if (!r.ok) throw Error();
      const p = await r.json();
      if (request === lookup.current)
        choose({
          label: `${p.place}, ${p.state} · ${p.zip}`,
          lat: p.lat,
          lon: p.lon,
          zip: p.zip,
        });
    } catch {
      if (request === lookup.current) {
        setMessage("ZIP lookup unavailable. Please try again.");
        zipInput.current?.focus();
      }
    } finally {
      if (request === lookup.current) setBusy(false);
    }
  }
  function locate() {
    const request = ++lookup.current;
    setBusy(false);
    setMessage("Finding your location…");
    if (!navigator.geolocation) {
      setMessage("Location unavailable. Enter a ZIP code instead.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (p) => {
        if (request !== lookup.current) return;
        choose({
          label: "Your location",
          lat: p.coords.latitude,
          lon: p.coords.longitude,
        }, true);
      },
      (e) => {
        if (request !== lookup.current) return;
        setMessage(
          e.code === 1
            ? "Location permission denied. Enter a ZIP code instead."
            : "Location unavailable. Enter a ZIP code instead.",
        );
      },
      { timeout: 12000, maximumAge: 60000 },
    );
  }
  const zipForm = (
    <form onSubmit={submit} className="explore-zip-form">
      <label htmlFor="explore-zip">{t("US ZIP code")}</label>
      <div>
        <input
          ref={zipInput}
          id="explore-zip"
          aria-describedby={location && message ? "explore-location-status" : undefined}
          inputMode="numeric"
          autoComplete="postal-code"
          maxLength={5}
          pattern="[0-9]{5}"
          required
          value={zip}
          onChange={(e) => {
            invalidateLookup();
            setZip(e.target.value);
          }}
          placeholder="50010"
        />
        <button
          type="submit"
          disabled={busy}
          aria-label={t("Explore location")}
        >
          {busy ? "…" : "→"}
        </button>
      </div>
      {location && (
        <div id="explore-location-status" role="status">{message}</div>
      )}
      <button className="explore-locate-text" type="button" onClick={locate}>
        {t("Use my location")} <span aria-hidden="true">↗</span>
      </button>
    </form>
  );
  return (
    <main
      id={active ? "content" : undefined}
      tabIndex={-1}
      className={`explore-page ${location ? "has-location" : "is-globe"} ${assistantOpen ? "assistant-open" : ""}`}
    >
      <ExploreRail onLayers={() => setLayers((v) => !v)} />
      <div className="explore-map-area">
        <ExploreMap
          panelMode={assistantOpen ? workspaceTab : "closed"}
          location={location}
          imagery={imagery}
          fields={fields}
          selected={selected}
          showFields={showFields}
          boundary={boundary}
          showBoundary={showBoundary}
          rotating={rotating}
          onInteract={() => setRotating(false)}
          onSelect={(f) => {
            invalidateLookup();
            setSelected((v) =>
              v.includes(f.id) ? v.filter((id) => id !== f.id) : [...v, f.id],
            );
          }}
          onReady={(m) => {
            map.current = m;
          }}
          onError={() => setMapFailed(true)}
          label={t(location ? "Satellite map" : "NASA globe")}
        />
        {/* One h1 per view (WCAG 1.3.1/2.4.6): the visible intro heading disappears once a place is chosen. */}
        {location && <h1 className="sr-only">{t("Explore")}: {locationLabel}</h1>}
        {!location && (
          <div className="explore-intro">
            <span>SOIL SENSE / {t("Explore")}</span>
            <h1>{t("Find your fields. See the bigger picture.")}</h1>
          </div>
        )}
        {(!location || editing) && (
          <LocationCard
            ref={location ? locationDialog : undefined}
            className={`explore-location-card theme-canopy ${location ? "explore-location-dialog" : ""}`}
            aria-label={t("Change location")}
            onCancel={event => { event.preventDefault(); cancelLookup(); }}
            onKeyDown={event => {
              if (!location || event.key !== "Tab") return;
              const controls = [...event.currentTarget.querySelectorAll<HTMLElement>('input:not(:disabled), button:not(:disabled), select:not(:disabled), a[href], textarea:not(:disabled)')].filter(el => el.getClientRects().length > 0);
              const first = controls[0], last = controls[controls.length - 1];
              if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
              else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
            }}
          >
            <div className="explore-card-brand">
              <LogoMark size={38} /> Soil Sense
            </div>
            <h2>{t("What's your ZIP code?")}</h2>
            <p>
              {t(
                "Satellite imagery and Sprout, your AI field advisor, grounded in real data.",
              )}
            </p>
            {zipForm}
            {location && (
              <button type="button" onClick={cancelLookup}>
                {t("Cancel")}
              </button>
            )}
          </LocationCard>
        )}
        {location && (
          <button
            ref={locationTrigger}
            className="explore-location-chip theme-canopy"
            type="button"
            aria-expanded={editing}
            onClick={() => setEditing((v) => !v)}
          >
            ⌖ {locationLabel} <span aria-hidden="true">⌄</span>
          </button>
        )}
        <div className="explore-map-controls theme-canopy">
          <button
            type="button"
            aria-label={t("Zoom in")}
            onClick={() => map.current?.zoomIn({ duration: 0 })}
          >
            +
          </button>
          <button
            type="button"
            aria-label={t("Zoom out")}
            onClick={() => map.current?.zoomOut({ duration: 0 })}
          >
            −
          </button>
          <button
            type="button"
            aria-label={t("Use my location")}
            onClick={locate}
          >
            ⌖
          </button>
          {!location && (
            <button
              type="button"
              aria-label={t(
                rotating ? "Stop globe rotation" : "Start globe rotation",
              )}
              aria-pressed={rotating}
              onClick={() => setRotating((v) => !v)}
            >
              {rotating ? "Ⅱ" : "▷"}
            </button>
          )}
        </div>
        {!editing && (message || mapFailed) && (
          <p role="status" className="explore-status">
            {message ||
              t(
                "Map unavailable. ZIP lookup and Sprout still work.",
              )}
          </p>
        )}
        {location && (
          <div className="explore-map-notes">
            {boundaryMissing && (
              <p>
                {t("ZIP boundary unavailable; showing the location marker.")}
              </p>
            )}
          </div>
        )}
        <div className="explore-layers theme-canopy">
          <button
            type="button"
            aria-expanded={layers}
            aria-controls="explore-layer-menu"
            onClick={() => setLayers((v) => !v)}
          >
            ▱ {t("Layers")} {layers ? "⌄" : "⌃"}
          </button>
          {layers && (
            <section id="explore-layer-menu" aria-label={t("Layers")}>
              <label>
                <input
                  type="radio"
                  name="imagery"
                  checked={imagery === "usgs"}
                  onChange={() => setImagery("usgs")}
                />
                {t("USGS close-up")}
              </label>
              <label>
                <input
                  type="radio"
                  name="imagery"
                  checked={imagery === "modis"}
                  onChange={() => setImagery("modis")}
                />
                {t("NASA MODIS · July 29, 2025")}
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={showFields}
                  onChange={(e) => setShowFields(e.target.checked)}
                />
                {t("USDA field outlines")}
              </label>
              {fieldsUnavailable && (
                <p>{t("Field outlines unavailable here.")}</p>
              )}
              <label>
                <input
                  type="checkbox"
                  checked={showBoundary}
                  onChange={(e) => setShowBoundary(e.target.checked)}
                />
                {t("ZIP outline")}
              </label>
              {fields.length > 0 && (
                <label>
                  {t("Select a field")}
                  <select
                    value={selected[0] ?? ""}
                    onChange={(e) => {
                      invalidateLookup();
                      setSelected(e.target.value ? [e.target.value] : []);
                    }}
                  >
                    <option value="">—</option>
                    {fields.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name || f.id} · {f.areaAcres.toFixed(1)} ac
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {selected.length > 0 && (
                <p>
                  {t("Selected field")}: {selected.join(", ")}
                </p>
              )}
            </section>
          )}
        </div>
        {/* Only offered while Sprout is closed; the open panel has its own close button. */}
        {location && !assistantOpen && (
          <button
            type="button"
            className="explore-assistant-toggle theme-canopy"
            aria-expanded={false}
            onClick={() => setAssistantOpen(true)}
          >
            {t("Open Sprout")}
          </button>
        )}
      </div>
      {location && (
        <aside className={`explore-assistant explore-workspace ${workspaceTab === "plan" ? "is-planning" : ""}`} hidden={!assistantOpen} aria-label={t("Field workspace")}>
          <div className="workspace-tabs" role="group" aria-label={t("Field workspace")}>
            <button type="button" aria-pressed={workspaceTab === "plan"} onClick={() => setWorkspaceTab("plan")}>{t("Rotation options")}</button>
            <button type="button" aria-pressed={workspaceTab === "chat"} onClick={() => setWorkspaceTab("chat")}>Sprout</button>
            <button type="button" onClick={() => setAssistantOpen(false)} aria-label={t("Close assistant")}>×</button>
          </div>
          <div className="workspace-planner" hidden={workspaceTab !== "plan"}>
            {selected.length > 1 && <label className="workspace-plan-notice">{t("Field to plan")}
              <select value={activeField?.id ?? ""} onChange={e => {
                invalidateLookup();
                setPlanningFieldId(e.target.value);
              }}>
                <option value="">{t("Choose one selected field")}</option>
                {fields.filter(f => selected.includes(f.id)).map(f => <option key={f.id} value={f.id}>{f.name || f.id}</option>)}
              </select>
            </label>}
            {!needsPlanningField && <App key={sessionKey} embedded initialLocation={target ?? undefined} initialField={activeField} onPlanChange={setSharedPlan} onChooseLocation={chooseLocation} />}
            <MyFieldsPanel fields={fields.filter(f => selected.includes(f.id))} />
          </div>
          <div className="workspace-chat" hidden={workspaceTab !== "chat"}>
            {!sharedPlan && <p role="status" className="workspace-plan-notice">{t("Build a rotation in Rotation options first. Sprout will use that exact plan and your settings.")}</p>}
            <Suspense fallback={<p>{t("Sprout loading…")}</p>}>
              <Assistant key={`${sessionKey}:${sharedPlan && !needsPlanningField ? JSON.stringify([sharedPlan.generatedAt, sharedPlan.request]) : "unplanned"}`} sharedPlan={needsPlanningField ? null : sharedPlan}
                displayLabel={activeField?.name || locationLabel}
                context={{ ...location, ...(target ?? {}), label: activeField?.name || location.label, selectedFieldIds: activeField ? [activeField.id] : [] }}
              />
            </Suspense>
          </div>
        </aside>
      )}
      {!location && <p className="explore-sky-credit">
        <a href="https://www.eso.org/public/images/eso0932a/" target="_blank" rel="noreferrer">ESO/S. Brunier</a>
        {" · "}<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>
        {" · "}{t("Cropped to fit; darkened")}
      </p>}
    </main>
  );
}
