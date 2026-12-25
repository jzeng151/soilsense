import { useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n";
import type { compareWeather, WeatherEstimate } from "../../../src/engine/weatherCrosscheck";
import type { noonTemperatureBounds } from "../../../src/engine/temperatureIntervalBounds";
import type { noonRainBounds } from "../../../src/engine/rainIntervalBounds";
type Source = { rows: WeatherEstimate[]; source: { product: string; attribution: string }; retrievedAt: string | null };
type Diagnostic = { reference: string; against: string; rows: ReturnType<typeof compareWeather> };
type ImergDay = { date: string; revision: string; acquiredAtMs?: number };
type Result = { powerTemperatureBounds: ReturnType<typeof noonTemperatureBounds> | null; sourceIndicators: { name: string; status: string; valid: number; expected: number; reason: string }[]; prism: Source | null; power: Source | null; powerUtc: Source | null; daymet: Source | null; normals: Source | null; imerg: (Source & { observations?: ImergDay[] }) | null; hourly: (Source & { coverage: { date: string; rainHours: number; temperatureHours: number; boundarySensitivityMm: number | null }[] }) | null; imergNoonBounds: (ReturnType<typeof noonRainBounds> & { prismTotalMm: number | null }) | null; powerNoonBounds: (ReturnType<typeof noonRainBounds> & { prismTotalMm: number | null }) | null; diagnostics: Diagnostic[]; imergDiagnostics: Diagnostic | null; evidenceReasons: Record<string, string> };
export function PrismCrosscheck({ lat, lon }: { lat: number; lon: number }) {
  const { language } = useI18n();
  const tr = (en: string, es: string) => language === "es" ? es : en;
  const [start, setStart] = useState("2023-05-01"), [end, setEnd] = useState("2023-05-03"), [data, setData] = useState<Result | null>(null), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const invalidate = () => { pending.current?.abort(); pending.current = null; setBusy(false); setData(null); setError(""); };
  async function load() {
    pending.current?.abort(); const controller = new AbortController(); pending.current = controller;
    setData(null); setBusy(true); setError("");
    try {
      const r = await fetch(`/api/prism-crosscheck?lat=${lat}&lon=${lon}&start=${start}&end=${end}`, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(65000)]) });
      if (!r.ok) throw new Error("unavailable");
      const result = await r.json() as Result;
      if (pending.current === controller) setData(result);
    } catch { if (pending.current === controller) setError(tr("Invalid interval, timeout or unavailable cross-check. Missing evidence is not zero.", "Intervalo no válido, tiempo agotado o comparación no disponible. La evidencia ausente no es cero.")); }
    finally { if (pending.current === controller) { setBusy(false); pending.current = null; } }
  }
  const missing = tr("missing", "sin datos");
  function acquisition(day?: ImergDay) {
    if (day?.revision === "not cached") return tr("Not cached", "No está en caché");
    const ms = day?.acquiredAtMs;
    if (typeof ms !== "number" || !Number.isSafeInteger(ms) || !Number.isFinite(new Date(ms).getTime())) {
      return tr("Not recorded", "Sin registro");
    }
    const iso = new Date(ms).toISOString();
    return <time dateTime={iso}>{iso}</time>;
  }
  const diagnostic = (d: Diagnostic) => <details key={`${d.reference}:${d.against}`}><summary>{d.reference} vs {d.against}</summary><div style={{ overflowX: "auto" }}><table><thead><tr><th>{tr("Date / variable", "Fecha / variable")}</th><th>{tr("Absolute difference (mm or °C)", "Diferencia absoluta (mm o °C)")}</th><th>{tr("Symmetric rain difference %", "Diferencia simétrica de lluvia %")}</th><th>{tr("State", "Estado")}</th></tr></thead><tbody>{d.rows.map(r => <tr key={r.date + r.variable}><td>{r.date} {r.variable}</td><td>{r.absoluteDifference?.toFixed(2) ?? missing}</td><td>{r.relativeDifferencePct?.toFixed(1) ?? "—"}</td><td>{language === "es" ? ({ descriptive: "solo descriptivo", missing: "sin datos", not_comparable: "no comparable", disagreeing: "diferencia elevada", consistent: "dentro del umbral" })[r.state] : r.state}</td></tr>)}</tbody></table></div></details>;
  return <details lang={tr("en", "es")} className="jr-more" style={{ minWidth: 0 }}><summary>{tr("PRISM / POWER / Daymet / IMERG cross-check", "Comparación PRISM / POWER / Daymet / IMERG")}{String(language) === "ko" && <span lang="ko"> (영어)</span>}</summary>
    <p>{tr("Descriptive context, not an accuracy score or a ranking input. POWER daily UTC and IMERG give lower/upper rainfall bounds for PRISM's noon-to-noon window. Hourly noon sums are conditional context only: hourly label anchoring remains unverified. Hourly mean temperature extrema are not equivalent to PRISM's native extremes. Daily POWER LST, Daymet and IMERG-vs-PRISM retain different/unverified boundaries.", "Contexto descriptivo, no una puntuación de precisión ni un factor de clasificación. POWER diario UTC e IMERG dan límites inferior y superior de lluvia para la ventana PRISM de mediodía a mediodía. Las sumas horarias son contexto condicional: no se ha verificado el anclaje de sus etiquetas. Los extremos de medias horarias no equivalen a los extremos nativos de PRISM. POWER diario LST, Daymet e IMERG frente a PRISM conservan límites diferentes o no verificados.")}</p>
    <label>{tr("Start", "Inicio")} <input type="date" value={start} onChange={e => { invalidate(); setStart(e.target.value); }} /></label><label>{tr("End", "Fin")} <input type="date" value={end} onChange={e => { invalidate(); setEnd(e.target.value); }} /></label>
    <p>{tr("Completed years only; up to 31 days. Hourly alignment starts 2001-01-02. IMERG reads only prewarmed Final V07 cache; no public Earthdata retrieval.", "Solo años completos; hasta 31 días. Alineación horaria desde 2001-01-02. IMERG solo lee la caché precargada Final V07; no inicia solicitudes públicas a Earthdata.")}</p>
    <button type="button" disabled={busy} onClick={load}>{busy ? tr("Loading…", "Cargando…") : tr("Fetch source estimates", "Consultar estimaciones")}</button>{error && <p role="status">{error}</p>}
    {data && <div>{(["prism", "hourly", "power", "powerUtc", "daymet", "imerg"] as const).map(k => {
      const source = data[k];
      return <details key={k}>
        <summary>{k}: {source?.source.product ?? tr("unavailable", "no disponible")}</summary>
        {source && <>
          <p>{source.source.attribution}; {k === "imerg"
            ? tr("Validated daily cache", "Caché diaria validada")
            : <>{tr("accessed", "consultado")} {source.retrievedAt ?? missing}</>}</p>
          <div style={{ overflowX: "auto" }}><table>
            <thead><tr>
              <th>{tr("Date", "Fecha")}</th><th>{tr("Rain mm/24h", "Lluvia mm/24h")}</th><th>Min °C</th><th>Max °C</th>
              {k === "imerg" && <th>{tr("Acquired (UTC)", "Adquisición (UTC)")}</th>}
            </tr></thead>
            <tbody>{source.rows.map(r => <tr key={r.date}>
              <td>{r.date}</td><td>{r.rain?.toFixed(2) ?? missing}</td><td>{r.tmin ?? missing}</td><td>{r.tmax ?? missing}</td>
              {k === "imerg" && <td>{acquisition(data.imerg?.observations?.find(day => day.date === r.date))}</td>}
            </tr>)}</tbody>
          </table></div>
        </>}
      </details>;
    })}
      <details><summary>{tr("Source coverage — common evidence status rules", "Cobertura de fuentes — reglas comunes de evidencia")}</summary><p>{tr("POWER daily UTC and IMERG counts include the preceding UTC day needed for the noon window.", "Los recuentos de POWER diario UTC e IMERG incluyen el día UTC anterior necesario para el intervalo de mediodía.")}</p><ul>{data.sourceIndicators.map(s => <li key={s.name}>{s.name}: {s.status}; {s.valid}/{s.expected} {tr("valid values. Coverage does not establish comparability or field applicability.", "valores válidos. La cobertura no demuestra comparabilidad ni aplicabilidad a la parcela.")}</li>)}</ul></details>
      {data.hourly && <details><summary>{tr("Hourly coverage and ±1-hour boundary sensitivity", "Cobertura horaria y sensibilidad del límite ±1 hora")}</summary><p>{tr("24 valid hours required per variable. Sensitivity is the largest change in rain sum when the entire window shifts one hour earlier/later; it is not a measurement-error bound. This explicitly tests the hourly-bin convention, not the original daily LST discrepancy.", "Se requieren 24 horas válidas por variable. La sensibilidad es el mayor cambio de lluvia al desplazar la ventana una hora antes o después; no limita el error de medición. Evalúa la convención horaria, no la discrepancia diaria LST original.")}</p><ul>{data.hourly.coverage.map(r => <li key={r.date}>{r.date}: {r.rainHours}/24 {tr("rain hours", "horas de lluvia")}; {r.temperatureHours}/24 {tr("temperature hours", "horas de temperatura")}; ±1h: {r.boundarySensitivityMm?.toFixed(2) ?? missing} mm</li>)}</ul></details>}
      {([["POWER daily UTC", data.powerNoonBounds], ["IMERG", data.imergNoonBounds]] as const).map(([label, bounds]) => bounds && <details key={label}><summary>{label}: {tr("Bounds for the PRISM noon-to-noon interval", "Límites para el intervalo PRISM de mediodía a mediodía")}</summary><p>{bounds.startInclusive} → {bounds.endExclusive}</p><p>{label}: {bounds.lowerMm == null || bounds.upperMm == null ? missing : `${bounds.lowerMm.toFixed(2)}–${bounds.upperMm.toFixed(2)} mm`}; PRISM: {bounds.prismTotalMm == null ? missing : `${bounds.prismTotalMm.toFixed(2)} mm`}.</p><p>{tr("Absolute difference range", "Rango de diferencia absoluta")}: {bounds.absoluteDifferenceRangeMm?.map(v => v.toFixed(2)).join("–") ?? missing} mm; {tr("symmetric rain difference range", "rango de diferencia simétrica de lluvia")}: {bounds.symmetricDifferenceRangePct?.map(v => v.toFixed(1)).join("–") ?? "—"}%.</p><p>{tr("Lower bound sums full UTC days inside the noon window; upper bound also includes both endpoint UTC days. Nonnegative rain only; endpoint allocation is unknown. Missing UTC days leave the bounds unknown. This is an interval-allocation bound, not a confidence interval or agreement classification; short-window bounds can be uninformatively wide.", "El límite inferior suma los días UTC completos dentro de la ventana; el superior incluye también ambos días UTC extremos. Solo lluvia no negativa; se desconoce su distribución en los extremos. Si falta algún día UTC, se desconocen los límites. Es un límite de distribución temporal, no un intervalo de confianza ni una clasificación de concordancia; las ventanas cortas pueden tener límites demasiado amplios.")}</p></details>)}
      {data.powerTemperatureBounds && <details><summary>{tr("Temperature extremes over the entire window — bounded UTC comparison", "Extremos de temperatura en toda la ventana — comparación UTC acotada")}</summary><p>{tr("These are the minimum and maximum over the whole requested window, not averages of daily extremes. Requires at least two PRISM days and complete daily UTC coverage. POWER sampling differs from native PRISM extremes; context only.", "Son el mínimo y máximo de toda la ventana solicitada, no promedios de extremos diarios. Requiere al menos dos días PRISM y cobertura diaria UTC completa. El muestreo POWER difiere de los extremos PRISM nativos; solo contexto.")}</p><ul>{data.powerTemperatureBounds.map(b => <li key={b.variable}>{b.variable}: POWER {b.lowerC ?? missing}–{b.upperC ?? missing} °C; PRISM {b.prismC ?? missing} °C; {tr("absolute difference range", "rango de diferencia absoluta")}: {b.absoluteDifferenceRangeC?.map(v => v.toFixed(2)).join("–") ?? missing} °C</li>)}</ul></details>}
      {data.diagnostics.map(diagnostic)}{data.imergDiagnostics && diagnostic(data.imergDiagnostics)}
      <p>{tr("Rain difference = 100 × |A−B| / ((|A|+|B|)/2), suppressed below 1 mm mean rain. 25% is an illustrative screen only. No relative Celsius percentages. Similarity is not independent validation; grids differ in spatial support and can share underlying information.", "Diferencia de lluvia = 100 × |A−B| / ((|A|+|B|)/2), omitida si la lluvia media es menor de 1 mm. El 25% es solo un umbral ilustrativo. Sin porcentajes relativos Celsius. La similitud no es validación independiente; las mallas difieren en soporte espacial y pueden compartir información.")}</p>
      <details><summary>{tr("PRISM 1991–2020 monthly normals (Norm91m)", "Normales mensuales PRISM 1991–2020 (Norm91m)")}</summary>{data.normals ? <ul>{data.normals.rows.map(r => <li key={r.date}>{r.date}: {r.rain ?? missing} mm/month; {r.tmin ?? missing} / {r.tmax ?? missing} °C</li>)}</ul> : <p>{missing}</p>}</details>
      <details><summary>{tr("Technical provenance and limitations (source language)", "Procedencia técnica y limitaciones (idioma de origen)")}</summary><ul>{Object.entries(data.evidenceReasons).map(([k, v]) => <li key={k}><b>{k}</b>: {v}</li>)}</ul></details>
      <p><a href="https://prism.oregonstate.edu/">PRISM Group, Oregon State University</a> · <a href="https://prism.oregonstate.edu/terms/">{tr("terms of use", "condiciones de uso")}</a>. {tr("Accessed", "Consultado")}: {data.prism?.retrievedAt ?? data.normals?.retrievedAt ?? missing}. {tr("Raw CSV and SHA-256 snapshot retained in the API. Explorer RPC is not a documented stable point API. Sources may be revised.", "CSV original y SHA-256 conservados en la API. El RPC Explorer no es una API puntual estable documentada. Las fuentes pueden revisarse.")}</p>
    </div>}
  </details>;
}