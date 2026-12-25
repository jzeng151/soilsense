// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { FertilizerProducts } from "./FertilizerProducts";
import { LanguageProvider, LANGUAGE_STORAGE_KEY } from "../i18n";
import type { CropYearFertilizer } from "../../../src/shared/fertilizer";
import { cropYearFertilizer } from "../../../src/engine/fertilizer";
import { FERTILIZER_PRODUCTS, fertilizerCalculation } from "../../../src/engine/fertilizerProducts";
import type { PlanYear } from "../../../src/shared/types";
let host: HTMLDivElement, root: Root;
const year: CropYearFertilizer = { year: 2027, crop: "corn", expectedYield: 150, yieldUnit: "bu/acre", recs: [{ nutrient: "N", lbPerAcre: 150, basis: "formula", inputsUsed: { expectedYield: 150, fertilizerEfficiency: .55 }, notes: ["MF2586 formula"], source: { doc: "MF2586", page: "5" } }] };
beforeEach(() => {
  localStorage.clear();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
it("renders native keyboard disclosures, product units, formulas and source page locators", async () => {
  await act(async () => root.render(createElement(LanguageProvider, null, createElement(FertilizerProducts, { year }))));
  expect(host.querySelector("summary")?.textContent).toBe("Products & timing");
  expect(host.querySelectorAll("details > summary")).toHaveLength(2);
  expect(host.textContent).toContain("182.9 lb product/acre");
  expect(host.textContent).toContain("How was this calculated?");
  expect(host.textContent).toContain("fertilizerEfficiency=0.55");
  expect(host.textContent).toContain("MF2586 p. 5");
  expect(host.textContent).toContain("not in-furrow rates");
});
it("renders Spanish product and timing controls", async () => {
  localStorage.setItem(LANGUAGE_STORAGE_KEY, "es");
  await act(async () => root.render(createElement(LanguageProvider, null, createElement(FertilizerProducts, { year }))));
  expect(host.textContent).toContain("Productos y aplicación");
  expect(host.textContent).toContain("¿Cómo se calculó?");
  expect(host.textContent).toContain("Amoníaco anhidro");
  expect(host.textContent).toContain("eficiencia de recuperación");
});

const context = { stateCode: "KS", lon: -100.706, irrigated: false, soilPh: 5.4, organicMatterPct: 2, organicMatterSource: "farmer soil test" };
const corn = { year: 2028, crop: "corn", expectedYield: 160, yieldUnit: "bu/acre" } as PlanYear;
it.each([
  ["en", "Products & timing", "No price comparison", "not in-furrow rates", "Excess N", "lb product/acre", "from supplier label", "How was this calculated?", "original English"],
  ["es", "Productos y aplicación", "sin clasificar ni comparar precios", "no dosis dentro del surco", "N excedente", "lb de producto/acre", "etiqueta del proveedor", "¿Cómo se calculó?", "inglés original"],
  ["ko", "비료 제품과 시비 시기", "가격을 비교하지", "파종 골에 넣는 시비량이 아닙니다", "초과 질소량", "lb 제품/acre", "공급업체 라벨", "어떻게 계산했나요?", "영어 원문"],
])("keeps product safety, credits, ECC and English evidence distinct in %s", async (language, title, prices, placement, excess, unit, label, calculation, original) => {
  localStorage.setItem(LANGUAGE_STORAGE_KEY, language);
  const measured = cropYearFertilizer(corn, context, { profileNitrateLbPerAcre: 200, mehlich3P: 0, extractableK: 25, sulfatePpm: 0, bufferPh: 6.5 });
  await act(async () => root.render(createElement(LanguageProvider, null, createElement(FertilizerProducts, { year: measured }))));
  const panel = host.querySelector("details")!;
  expect(panel.querySelector("summary")?.textContent).toBe(title);
  expect(panel.querySelector("details")?.querySelector("summary")?.textContent).toBe(calculation);
  expect(panel.querySelector("label")?.textContent).toContain(label);
  expect(panel.querySelector('section:nth-of-type(2) [role="note"]')?.textContent).toContain(`${excess}: 25.7 lb N/acre`);
  const source = [...panel.querySelectorAll('[lang="en"]')].map(el => el.textContent).join(" ");
  expect(source).toContain(fertilizerCalculation(measured, measured.recs[0]!)!);
  expect(source).toContain(measured.recs[0]!.notes[0]);
  expect(source).toContain("fertilizerEfficiency=0.55");
  expect(source).toContain(FERTILIZER_PRODUCTS.map!.locator);
  const copy = panel.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('[lang="en"]').forEach(node => node.remove());
  for (const text of [prices, placement, "0.65", "0.55", "N + K2O", "DAP 18-46-0", "55.7 lb N/acre", "P/S", "0.60", "100%", "160 bu/acre", original]) {
    expect(copy.textContent).toContain(text);
  }
  if (language === "ko") {
    expect(copy.textContent).not.toMatch(/Timing|product|gallons|calculated|seed-contact|label|guideline|soil test|analysis|Inputs/);
    expect(copy.textContent).toContain("갤런이 아닙니다");
    expect(copy.textContent).toContain("보증 성분");
  }
  const input = panel.querySelector("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "60");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(panel.querySelector('[aria-live="polite"]')?.textContent).toBe(`5540.0 ${unit}`);
});
it("explains missing product rates and missing lime tests in Korean without suggesting an application", async () => {
  localStorage.setItem(LANGUAGE_STORAGE_KEY, "ko");
  const soybean = cropYearFertilizer({ ...corn, crop: "soybean", expectedYield: 50 }, context);
  await act(async () => root.render(createElement(LanguageProvider, null, createElement(FertilizerProducts, { year: soybean }))));
  expect(host.querySelector("section")).toBeNull();
  expect(host.querySelector("input")).toBeNull();
  expect(host.textContent).toContain("반출량 추정치");
  expect(host.textContent).toContain("토양 검사 결과와 제품 ECC");
  expect(host.textContent).toContain("필요 없음(두과작물)");
});
