import type { NutrientRec, PlanFertilizer } from "../../../src/shared/fertilizer";
import type { RotationPlan } from "../../../src/shared/types";
import { LANGUAGE_LOCALES } from "../../../src/shared/language";
import { cropText, useI18n } from "../i18n";
import { fertilizerText, legumeNitrogen } from "../i18n-fertilizer";
import "./fertilizer.css";
import { FertilizerProducts } from "./FertilizerProducts";
const pdf = "https://bookstore.ksre.ksu.edu/pubs/soil-test-interpretations-and-fertilizer-recommendations_MF2586.pdf";

function sourceRate(r: NutrientRec): string {
  if (r.lbPerAcre === null) return r.basis === "legume-not-needed" ? "Not needed (legume)" : "Unavailable";
  const amount = `${r.lbPerAcre} ${r.nutrient === "lime" ? "lb ECC/acre" : "lb/acre"}`;
  return r.basis === "removal" ? `${amount} — Removal only — not an application rate` : amount;
}

export function FertilizerGuide({ fertilizer, rotation }: { fertilizer?: PlanFertilizer; rotation?: RotationPlan["years"] }) {
  const { language } = useI18n();
  const t = (key: string) => fertilizerText(key, language);
  if (!fertilizer) return null;
  // Rank IDs can change, and current practice can match the recommendation.
  const rotationKey = rotation && JSON.stringify(rotation.map(({ year, crop, cover }) => [year, crop, cover]));
  const disclaimer = t(fertilizer.disclaimer);
  const recs = fertilizer.years.flatMap(y => y.recs);
  const outside = recs.flatMap(r => r.notes).find(n => n.startsWith("Kansas-specific guide withheld"));
  const fmt = new Intl.NumberFormat(LANGUAGE_LOCALES[language], { maximumFractionDigits: 1 }).format;
  const omRec = recs.find(r => typeof r.inputsUsed.organicMatterPct === "number" && r.inputsUsed.organicMatterSource);
  const omSource = omRec?.inputsUsed.organicMatterSource;
  const omLabel = omSource === "farmer soil test" ? t("Farmer soil-test organic matter")
    : omSource === "USDA SSURGO (mapped estimate, not a lab result)" || omSource === "USDA SSURGO" ? t("Mapped organic matter (USDA SSURGO)")
    : <span lang="en">{omSource}</span>;
  const cell = (crop: string, r: NutrientRec | undefined) => {
    if (!r) return t("Confirm with agronomist");
    const legume = legumeNitrogen(crop, r, language);
    if (legume) return <><strong>{legume.status}</strong>{legume.note && <small>{legume.note}</small>}</>;
    const removal = r.basis === "removal" ? r.lbPerAcre ?? r.inputsUsed.cropRemovalLbPerAcre : r.inputsUsed.cropRemovalLbPerAcre;
    const rate = r.basis === "removal" || r.basis === "soil-test-needed" ? null : r.lbPerAcre;
    return <>
      <strong>{rate !== null ? fmt(rate) : t(r.nutrient === "N" ? "Confirm with agronomist" : "Soil test needed")}</strong>
      {rate !== null && <small>{t(r.basis)}</small>}
      {rate === null && typeof removal === "number" && <small>{t("Crop removal")}: {fmt(removal)}<br />{t("Removal is not an application rate.")}</small>}
    </>;
  };
  return <details className="fertilizer-guide">
    <summary>{t("Fertilizer guide")}</summary>
    <p className="fertilizer-disclaimer" lang={disclaimer === fertilizer.disclaimer ? "en" : undefined}>{disclaimer}</p>
    {outside ? <p lang={t(outside) === outside ? "en" : undefined}>{t(outside)}</p> : <>
      <p>{t("Expected yield is the plan's expected yield for that crop-year. Display only: rankings and cost-model nitrogen are unchanged.")}</p>
      {omRec && <p>{fmt(omRec.inputsUsed.organicMatterPct as number)}% · {omLabel}</p>}
      <p>{t("Initial lab values are reused each year; retest before application. No future soil tests are simulated.")}</p>
      <p>{t("Lime assumes 6-inch incorporation (2 inches for established alfalfa); no-till needs one-third of the 6-inch rate. Confirm depth before use.")}</p>
      <div className="fertilizer-scroll" role="region" aria-label={t("Fertilizer guide")} tabIndex={0}>
        <table><caption>{t("Rates in lb nutrient/acre; lime in lb effective calcium carbonate (ECC)/acre, not product weight.")}</caption>
          <thead><tr>{["Year", "Crop", "N", "P2O5", "K2O", "Lime"].map(label => <th scope="col" key={label}>{t(label)}</th>)}</tr></thead>
          <tbody>{fertilizer.years.map(y => <tr key={y.year}><th scope="row">{y.year}</th><td>{cropText(y.crop, language)}<small>{t("Expected yield")}: {fmt(y.expectedYield)} {y.yieldUnit}</small></td>{(["N", "P2O5", "K2O", "lime"] as const).map(n => <td key={n}>{cell(y.crop, y.recs.find(r => r.nutrient === n))}</td>)}</tr>)}</tbody>
        </table>
      </div>
      {fertilizer.years.filter(y => y.crop !== "fallow").map(y => <section key={`products-${y.year}`}><h4>{y.year} · {cropText(y.crop, language)}</h4><FertilizerProducts year={y} rotationKey={rotationKey} /></section>)}
      <details><summary>{t("Source details and assumptions (original English)")}</summary>
        <div lang="en"><ul>{fertilizer.assumptions.map(a => <li key={a}>{a}</li>)}</ul>
        {fertilizer.years.map(y => <section key={y.year}><h4>{y.year} · {y.crop}</h4>{y.recs.map(r => <div key={r.nutrient} className="fertilizer-source">
          <strong>{r.nutrient}: {sourceRate(r)}</strong> · <a href={`${pdf}#page=${Number.parseInt(r.source.page, 10) + 2}`} target="_blank" rel="noreferrer">MF2586 p{r.source.page}</a>
          <ul>{r.notes.map(n => <li key={n}>{n}</li>)}</ul>
          <dl>{Object.entries(r.inputsUsed).map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
        </div>)}</section>)}</div>
      </details>
    </>}
  </details>;
}
