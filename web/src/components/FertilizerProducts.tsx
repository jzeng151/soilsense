import { createContext, useContext, useId, useState, type ReactNode } from "react";
import type { CropYearFertilizer } from "../../../src/shared/fertilizer";
import { FERTILIZER_PRODUCTS, fertilizerCalculation, fertilizerProductOptions, fertilizerTiming, limeProductAmount, LIME_SOURCE, MF2586_URL } from "../../../src/engine/fertilizerProducts";
import { useI18n } from "../i18n";
import { fertilizerText, legumeNitrogen } from "../i18n-fertilizer";

// A translated plan replaces the result cards. Keep supplier inputs above
// that boundary, in memory only, scoped to one set of planning inputs.
const SupplierEcc = createContext<{
  values: Record<string, string>;
  update: (key: string, value: string) => void;
} | null>(null);

export function FertilizerDrafts({ children }: { children: ReactNode }) {
  const [values, setValues] = useState<Record<string, string>>({});
  const update = (key: string, value: string) => setValues(previous => ({ ...previous, [key]: value }));
  return <SupplierEcc.Provider value={{ values, update }}>{children}</SupplierEcc.Provider>;
}

export function FertilizerProducts({ year, rotationKey }: { year: CropYearFertilizer; rotationKey?: string }) {
  const { language } = useI18n();
  const tx = (s: string) => fertilizerText(s, language);
  const options = fertilizerProductOptions(year);
  const drafts = useContext(SupplierEcc);
  const [localEcc, setLocalEcc] = useState("");
  const key = rotationKey && `${rotationKey}:${year.year}:${year.crop}`;
  const ecc = drafts && key ? drafts.values[key] ?? "" : localEcc;
  const setEcc = (value: string) => drafts && key ? drafts.update(key, value) : setLocalEcc(value);
  const id = useId();
  const lime = year.recs.find(r => r.nutrient === "lime" && r.basis !== "removal" && r.basis !== "soil-test-needed");
  const validEcc = ecc.trim() !== "" && Number.isFinite(Number(ecc)) && Number(ecc) > 0 && Number(ecc) <= 100;
  const timing = fertilizerTiming(year);
  if (year.crop === "fallow") return null;
  return <details style={{ minWidth: 0, overflowWrap: "anywhere" }}>
    <summary style={{ minHeight: 44, cursor: "pointer" }}>{tx("Products & timing")}</summary>
    <p>{tx("Illustrative alternatives, not ranked. No price comparison. Check the purchased product's guaranteed analysis. Amounts are pounds of product, not pounds of nutrient; liquid products are not gallons.")}</p>
    {options.length === 0 && <p>{tx("No product rate for removal-only estimates or missing soil tests.")}</p>}
    {options.map((option, index) => <section key={option.id} aria-label={`${tx("Option")} ${index + 1}`}>
      <h4>{tx("Option")} {index + 1}</h4>
      <ul>{option.lines.map(line => <li key={line.product.id}><a href={line.product.sourceUrl}>{tx(line.product.name)} {line.product.grade}</a>: <strong>{line.lbProductPerAcre.toFixed(1)} {tx("lb product/acre")}</strong></li>)}</ul>
      {option.nCreditLbPerAcre > 0 && <p>{tx("N credit from phosphate and sulfate")}: {option.nCreditLbPerAcre.toFixed(1)} lb N/acre.</p>}
      {option.excessNLbPerAcre !== null && option.excessNLbPerAcre > 0 && <p role="note"><strong>{tx("Excess N")}: {option.excessNLbPerAcre.toFixed(1)} lb N/acre.</strong> {tx("These products supply more N than the guideline; discuss a different P/S source with your agronomist.")}</p>}
    </section>)}
    <h4>{tx("Ag lime")}</h4>
    {lime?.lbPerAcre != null && lime.lbPerAcre > 0 ? <>
      <label htmlFor={id}>{tx("Product ECC (%) from supplier label")}</label>{" "}
      <input id={id} type="number" inputMode="decimal" min="0.01" max="100" step="any" value={ecc} onChange={e => setEcc(e.target.value)} style={{ width: "6rem", maxWidth: "100%", minHeight: 44 }} aria-invalid={ecc !== "" && !validEcc} />
      <p aria-live="polite">{validEcc ? `${limeProductAmount(lime.lbPerAcre, Number(ecc)).toFixed(1)} ${tx("lb product/acre")}` : tx("Enter a valid ECC greater than 0 and at most 100%.")}</p>
    </> : <p>{tx(lime?.lbPerAcre === 0 ? "No lime application indicated by these inputs." : "Soil test and product ECC needed before calculating aglime pounds.")}</p>}
    <p><a href={LIME_SOURCE}>K-State MF1065 — ECC</a></p>
    {timing.length > 0 && <><h4>{tx("Timing & placement")}</h4><ul>{timing.map((n, i) => {
      const text = language === "es" ? n.es : tx(n.text);
      return <li key={i} lang={language !== "en" && text === n.text ? "en" : undefined}>{text} <a href={`${n.url}#page=${Number(n.page) + 2}`}>MF2586 p. {n.page}</a></li>;
    })}</ul></>}
    <details><summary style={{ minHeight: 44, cursor: "pointer" }}>{tx("How was this calculated?")}</summary>
      <p>{tx("Expected yield is the plan's expected yield for this crop-year.")} {year.expectedYield} {year.yieldUnit}.</p>
      <p>{tx("Product lb/acre = nutrient lb/acre ÷ (analysis % / 100).")}</p>
      <p>{tx("Size MAP/DAP to P2O5; credit its N and ammonium-sulfate N, then remaining N = max(0, guideline N − credits). Potash = K2O ÷ 0.60. Aglime = lb ECC ÷ (product ECC % / 100).")}</p>
      <p>{tx("Source notes and inputs (original English)")}</p>
      {year.recs.map((r, i) => {
        const calculation = fertilizerCalculation(year, r);
        const removalOnly = r.basis === "removal" || (r.lbPerAcre === null && typeof r.inputsUsed.cropRemovalLbPerAcre === "number");
        const legume = legumeNitrogen(year.crop, r, language);
        const status = legume ? legume.status
          : r.lbPerAcre === null ? tx(r.nutrient === "N" ? "Confirm with agronomist" : "Soil test needed")
          : `${r.lbPerAcre} ${r.nutrient === "lime" ? "lb ECC/acre" : "lb/acre"}`;
        return <div key={`${r.nutrient}-${i}`}>
          <strong>{r.nutrient === "lime" ? tx("Lime") : r.nutrient}: {status}</strong>
          {legume?.note && <p>{legume.note}</p>}
          {!legume && (removalOnly ? ` — ${tx("Removal only — not an application rate")}` : r.lbPerAcre !== null && ` — ${tx(r.basis)}`)}
          {calculation && <p lang="en">{calculation}</p>}
          <p>{tx("Inputs")}: <span lang="en">{Object.entries(r.inputsUsed).map(([key, value]) => `${key}=${value}`).join("; ") || "—"}</span></p>
          <ul lang="en">{r.notes.map((note, j) => <li key={j}>{note}</li>)}</ul><a lang="en" href={MF2586_URL}>MF2586 p. {r.source.page}</a>
        </div>;
      })}
      <h4>{tx("Known product analyses")}</h4>
      <ul lang="en">{Object.values(FERTILIZER_PRODUCTS).map(p => <li key={p.id}><a href={p.sourceUrl}>{p.name} {p.grade}</a> — {p.locator}</li>)}</ul>
    </details>
  </details>;
}
