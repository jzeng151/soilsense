// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { FertilizerGuide } from "./FertilizerGuide";
import { MeasurementPanel } from "./Measurements";
import { LanguageProvider, useI18n } from "../i18n";
import { cropYearFertilizer, FERTILIZER_DISCLAIMER, planFertilizer } from "../../../src/engine/fertilizer";
import type { PlanResponse, PlanYear } from "../../../src/shared/types";
import finney from "../../../test/fixtures/plan-finney-default-full.json";
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let cleanup = async () => {};
afterEach(async () => { await cleanup(); localStorage.clear(); });
const y = { year: 2028, crop: "corn", expectedYield: 160, yieldUnit: "bu/acre", cover: "none" } as PlanYear;
const context = { stateCode: "KS", lon: -100.7, irrigated: false, organicMatterPct: 2, organicMatterSource: "farmer soil test" };
async function render(node: ReturnType<typeof createElement>, language = "en") {
  localStorage.setItem("soilsense.language", language);
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  cleanup = async () => { await act(async () => root.unmount()); container.remove(); };
  await act(async () => root.render(createElement(LanguageProvider, null, node)));
  return container;
}
it.each(["en", "es"])("renders scoped accessible headers, removal fallback and disclaimer in %s", async language => {
  const fertilizer = { planId: "test", years: [cropYearFertilizer(y, context)], assumptions: [], disclaimer: FERTILIZER_DISCLAIMER };
  const c = await render(createElement(FertilizerGuide, { fertilizer }), language);
  expect(c.querySelectorAll('thead th[scope="col"]').length).toBe(6);
  expect(c.querySelector('tbody th[scope="row"]')?.textContent).toBe("2028");
  expect(c.querySelector('[role="region"][tabindex="0"]')).toBeTruthy();
  expect(c.textContent).toContain(language === "es" ? "Guía de fertilización" : "Fertilizer guide");
  expect(c.textContent).toContain(language === "es" ? "Se necesita análisis de suelo" : "Soil test needed");
  expect(c.textContent).toContain(language === "es" ? "no son una prescripción" : "not a prescription");
  expect(c.textContent).toContain(language === "es" ? "Extracción por cosecha" : "Crop removal");
  expect(c.textContent).toContain("52.8");
});
it("switches an open Finney guide EN → ES → KO without changing rates, units or original sources", async () => {
  const plan = finney as PlanResponse;
  const fertilizer = planFertilizer(plan.plans[0]!, plan);
  function Switch() {
    const { language, setLanguage } = useI18n();
    return createElement("button", { onClick: () => setLanguage(language === "en" ? "es" : "ko") }, "switch");
  }
  const c = await render(createElement("div", null, createElement(Switch), createElement(FertilizerGuide, { fertilizer })));
  const guide = c.querySelector("details")!;
  guide.open = true;
  const change = () => act(async () => c.querySelector("button")!.click());
  const source = guide.querySelector(".fertilizer-source")!.closest('[lang="en"]')!;
  const original = source.textContent;
  expect(original).toContain(fertilizer.assumptions[0]);
  for (const [title, removal, warning, productTitle, product] of [
    ["Fertilizer guide", "Crop removal: 66.7", "Removal is not an application rate.", "Products & timing", "239.5 lb product/acre"],
    ["Guía de fertilización", "Extracción por cosecha: 66.7", "La extracción no es una dosis de aplicación.", "Productos y aplicación", "239.5 lb de producto/acre"],
    ["비료 사용 안내", "수확으로 반출되는 양: 66.7", "반출량은 시비량이 아닙니다.", "비료 제품과 시비 시기", "239.5 lb 제품/acre"],
  ] as const) {
    if (title !== "Fertilizer guide") await change();
    expect(guide.open).toBe(true);
    expect(guide.querySelector("summary")?.textContent).toBe(title);
    expect(guide.querySelector('[role="region"]')?.getAttribute("aria-label")).toBe(title);
    const corn = guide.querySelectorAll("tbody tr")[1]!;
    for (const text of ["2028", "202 bu/acre", "206.4", removal, warning, "52.5"]) expect(corn.textContent).toContain(text);
    const products = guide.querySelectorAll("section > details")[1]!;
    expect(products.querySelector("summary")?.textContent).toBe(productTitle);
    expect(products.querySelector("section")?.textContent).toContain(product);
    expect(source.isConnected).toBe(true);
    expect(source.textContent).toBe(original);
  }
  for (const text of ["K-State MF2586", "처방이 아닙니다", "토양 검사", "농업 전문가", "비용 모델", "1.6%", "지도", "USDA SSURGO", "다시 검사", "6인치", "2인치", "무경운", "1/3", "lb/acre", "ECC", "제품 무게", "필요 없음(두과작물)", "출처와 가정 (영어 원문)"]) {
    expect(guide.textContent).toContain(text);
  }
  expect([...source.querySelectorAll('dt')].find(dt => dt.textContent === "fertilizerEfficiency")?.nextElementSibling?.textContent).toBe("0.55");
});
it.each([
  ["en", "Established alfalfa assumed", "new seedings", "no soybean N rate", "nodulation", "fix nitrogen"],
  ["es", "Se supone que la alfalfa ya está establecida", "siembras nuevas", "dosis de N para la soja", "nodulación", "fija nitrógeno"],
  ["ko", "이미 정착한 알팔파로 가정", "새로 파종", "대두 질소 시비량", "뿌리혹", "질소를 고정"],
])("distinguishes established alfalfa from soybean in the N column and product calculations in %s", async (language, established, seeding, soybean, nodulation, fixation) => {
  const years = [
    cropYearFertilizer({ ...y, crop: "alfalfa", expectedYield: 5, yieldUnit: "tons/acre" }, context),
    cropYearFertilizer({ ...y, year: 2029, crop: "soybean", expectedYield: 50 }, context),
  ];
  const fertilizer = { planId: "test", years, assumptions: [], disclaimer: FERTILIZER_DISCLAIMER };
  const c = await render(createElement(FertilizerGuide, { fertilizer }), language);
  const cells = c.querySelectorAll("tbody tr td:nth-child(3)");
  const calculations = c.querySelectorAll("section > details > details > div:first-of-type");
  for (const nodes of [cells, calculations]) {
    expect(nodes).toHaveLength(2);
    const [hay, soy] = [...nodes].map(node => {
      const copy = node.cloneNode(true) as HTMLElement;
      copy.querySelectorAll('[lang="en"]').forEach(el => el.remove());
      return copy.textContent!;
    });
    for (const token of [established, "0 lb N/acre", "MF2586", "19", seeding, "20", nodulation]) expect(hay).toContain(token);
    expect(hay).not.toMatch(/soybean|soja|대두|Not needed|No necesario|필요 없음/i);
    for (const token of [soybean, "MF2586", nodulation, fixation]) expect(soy).toContain(token);
    expect(soy).not.toMatch(/alfalfa|알팔파|0 lb/i);
  }
  const sources = c.querySelectorAll('.fertilizer-guide > details [lang="en"] section');
  for (const [index, year] of years.entries()) {
    const n = year.recs.find(r => r.nutrient === "N")!;
    for (const note of n.notes) expect(sources[index]?.textContent).toContain(note);
  }
});
it.each([["en", "withheld outside Kansas"], ["es", "fuera de Kansas"], ["ko", "캔자스주 밖"]])("withholds the numerical table outside Kansas in %s", async (language, warning) => {
  const fertilizer = { planId: "test", years: [cropYearFertilizer(y, { ...context, stateCode: "IA" })], assumptions: [], disclaimer: FERTILIZER_DISCLAIMER };
  const c = await render(createElement(FertilizerGuide, { fertilizer }), language);
  expect(c.querySelector("table")).toBeNull();
  expect(c.querySelector("section")).toBeNull();
  expect(c.textContent).toContain(warning);
});
it.each(["es", "ko"])("preserves unfamiliar source text instead of calling it a map estimate in %s", async language => {
  const organicMatterSource = "Field laboratory B, plot 3";
  const disclaimer = `${FERTILIZER_DISCLAIMER} — revised by the source.`;
  const fertilizer = { planId: "test", years: [cropYearFertilizer(y, { ...context, organicMatterSource })], assumptions: [], disclaimer };
  const c = await render(createElement(FertilizerGuide, { fertilizer }), language);
  expect(c.querySelector('.fertilizer-disclaimer[lang="en"]')?.textContent).toBe(disclaimer);
  expect(c.querySelector('.fertilizer-guide > p [lang="en"]')?.textContent).toBe(organicMatterSource);
});
it("localizes fertilizer input labels without converting sampling depths or concentrations", async () => {
  const c = await render(createElement(MeasurementPanel, { fieldKey: "fertilizer-test", soil: { available: true, source: "map" }, onChange: vi.fn() }), "ko");
  const fields = c.querySelector('input[name="bufferPh"]')!.closest("fieldset")!;
  for (const text of ["비료", "질산태 질소", "lb/acre, 0–24 in", "Mehlich-3", "Sikora", "5.7–7.1", "ppm S, 0–24 in", "DTPA", "주입 또는 분할", "4년"]) expect(fields.textContent).toContain(text);
});
it("labels an explicit removal-only amount as export rather than an application", async () => {
  const oats = cropYearFertilizer({ ...y, crop: "oats", expectedYield: 80 }, context);
  const p = oats.recs.find(r => r.nutrient === "P2O5")!;
  p.basis = "removal";
  p.lbPerAcre = 20;
  const fertilizer = { planId: "test", years: [oats], assumptions: [], disclaimer: FERTILIZER_DISCLAIMER };
  const c = await render(createElement(FertilizerGuide, { fertilizer }), "ko");
  const cell = c.querySelectorAll("tbody td")[2]!;
  expect(cell.textContent).toContain("수확으로 반출되는 양: 20");
  expect(cell.textContent).toContain("반출량은 시비량이 아닙니다.");
  expect(c.querySelectorAll(".fertilizer-source strong")[1]?.textContent).toContain("20 lb/acre — Removal only — not an application rate");
  expect(c.querySelector('section[aria-label]')?.textContent).not.toContain("MAP");
});
it("round-trips lab zero, validates ranges, and persists N/P-K methods in the existing form", async () => {
  const onChange = vi.fn();
  const c = await render(createElement(MeasurementPanel, { fieldKey: "fertilizer-test", soil: { available: true, source: "map" }, onChange }));
  const input = async (name: string, value: string) => {
    const el = c.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value); el.dispatchEvent(new Event("input", { bubbles: true })); });
  };
  await input("mehlich3P", "0");
  expect(onChange).toHaveBeenLastCalledWith({ soilTest: { mehlich3P: 0 } }, true);
  await input("bufferPh", "9");
  expect(onChange).toHaveBeenLastCalledWith({}, false);
  await input("bufferPh", "6.5");
  const method = [...c.querySelectorAll("select")].find(s => s.parentElement?.textContent?.startsWith("N application method"))!;
  await act(async () => { method.value = "injected-or-split"; method.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(onChange).toHaveBeenLastCalledWith({ soilTest: { mehlich3P: 0, bufferPh: 6.5, nApplication: "injected-or-split" } }, true);
  expect(localStorage.getItem("soilsense:measurements:v1:fertilizer-test")).toContain("injected-or-split");
});
