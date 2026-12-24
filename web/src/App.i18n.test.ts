// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FieldResponse, PlanResponse } from "../../src/shared/types";
import { buildPlan } from "../../src/engine/plan";
import { withFertilizer } from "../../src/engine/fertilizer";
import { parsePower } from "../../src/engine/climate";
import { App } from "./App";
import { LanguageProvider, LANGUAGE_STORAGE_KEY } from "./i18n";
import { fetchField, fetchPlan } from "./api";

vi.mock("./components/MapPicker", () => ({
  MapPicker: () => null,
  DEMO_FARMS: [{ name: "Finney County, Kansas", lat: 38.1095, lon: -100.706, irrigated: true }],
}));
vi.mock("./components/FieldWatchCard", () => ({ FieldWatchCard: () => null }));
vi.mock("./api", async (original) => ({ ...await original<typeof import("./api")>(), fetchField: vi.fn(), fetchPlan: vi.fn(), askQuestion: vi.fn(), subscribeLastPlan: () => () => {}, getLastPlan: () => null }));

const field = {
  county: { countyName: "Finney County", stateCode: "KS" },
  soil: { available: false },
  cropHistory: { years: [{ year: 2025, crop: "corn", cdlCode: 1, cdlName: "Corn" }] },
} as FieldResponse;
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

function button(text: string): HTMLButtonElement {
  const found = [...container.querySelectorAll("button")].find((el) => el.textContent?.trim() === text);
  if (!found) throw new Error(`Button not found: ${text}`);
  return found;
}
async function click(text: string) { await act(async () => button(text).click()); }
const enter = (input: HTMLInputElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});

async function submitLimePlan() {
  await click("Kansas");
  await click("Yes, this is my field →");
  await click("Corn");
  await act(async () => container.querySelectorAll<HTMLButtonElement>('[aria-label="Water supply"] button')[1]!.click());
  await click("Most profitMoney per acre");
  for (const [name, value] of Object.entries({ ph: "5.6", organicMatterPct: "2.2", mehlich3P: "9", extractableK: "75", bufferPh: "6.3" })) {
    await enter(container.querySelector<HTMLInputElement>(`.measurements input[name="${name}"]`)!, value);
  }
  await click("Show my plan →");
}

beforeEach(async () => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 503 })));
  localStorage.clear();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  HTMLElement.prototype.scrollIntoView = vi.fn();
  vi.mocked(fetchField).mockResolvedValue(field);
  vi.mocked(fetchPlan).mockImplementation(() => new Promise<PlanResponse>(() => {}));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(createElement(LanguageProvider, { children: createElement(App) })));
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

describe("main flow language", () => {
  it("shares ECC with identical current practice and follows the rotation, not its rank", async () => {
    const captured = JSON.parse(readFileSync("test/fixtures/plan-finney-inputs.json", "utf8"));
    const climate = parsePower(JSON.parse(readFileSync("test/fixtures/power-finney-county-ks.json", "utf8")));
    vi.mocked(fetchPlan).mockImplementation(async request => {
      const result = buildPlan({ ...captured, climate, cropHistory: field.cropHistory, now: new Date(captured.now), request });
      const best = result.plans[0]!;
      // Same first crop-year, but a different later cover. Simulate a rerank
      // while the inputs are unchanged and the translated result is loading.
      const other = { ...best, years: best.years.map((y, i) => i !== 1 ? y : {
        ...y, cover: y.cover === "none" ? "cereal_rye" as const : "none" as const,
      }) };
      const ordered = request.language === "es" ? [other, best] : [best, other];
      return withFertilizer({ ...result, currentPractice: { ...best, id: "current" },
        plans: ordered.map((p, i) => ({ ...p, id: `plan-${i + 1}` })) });
    });
    await submitLimePlan();
    const top = () => container.querySelector<HTMLInputElement>(".top-plan .fertilizer-guide input")!;
    const rows = () => [...container.querySelectorAll(".plan-row")].map(row => row.querySelector<HTMLInputElement>(".fertilizer-guide input")!.value);
    await enter(top(), "80");
    expect.soft(rows()).toEqual(["80", "", "80"]);
    await click("ES");
    expect.soft(top().value).toBe("");
    expect.soft(rows()).toEqual(["", "80", "80"]);
    await enter(top(), "65");
    await click("한국어");
    expect(top().value).toBe("80");
    expect(rows()).toEqual(["80", "65", "80"]);
  });

  it("keeps supplier ECC by rotation and year through translated plans, not edited inputs", async () => {
    const captured = JSON.parse(readFileSync("test/fixtures/plan-finney-inputs.json", "utf8"));
    const climate = parsePower(JSON.parse(readFileSync("test/fixtures/power-finney-county-ks.json", "utf8")));
    // Resolve in a separate render, like a network request. An immediate mock
    // batches loading and success and never unmounts the previous calculator.
    let resolvePlan!: () => void;
    vi.mocked(fetchPlan).mockImplementation(request => new Promise(resolve => {
      resolvePlan = () => resolve(withFertilizer(buildPlan({
        ...captured, climate, cropHistory: field.cropHistory, now: new Date(captured.now), request,
      })));
    }));
    await submitLimePlan();
    await act(async () => resolvePlan());
    const inputs = (selector = ".top-plan") => [...container.querySelectorAll<HTMLInputElement>(`${selector} .fertilizer-guide input`)];
    const amount = () => inputs()[0]!.nextElementSibling!.textContent!.split(" ")[0];
    expect(inputs().length).toBeGreaterThan(0);
    await enter(inputs()[0]!, "80");
    const first = amount();
    expect(Number(first)).toBeGreaterThan(0);
    const alternative = ".plan-row:nth-of-type(2)";
    expect(inputs(alternative).length).toBeGreaterThan(0);
    await enter(inputs(alternative)[0]!, "65");
    for (const lang of ["ES", "한국어", "EN"]) {
      await click(lang);
      expect(inputs()).toHaveLength(0);
      await act(async () => resolvePlan());
      expect(inputs()[0]!.value).toBe("80");
      expect(amount()).toBe(first);
      expect(inputs().slice(1).every(input => input.value === "")).toBe(true);
      expect(inputs(alternative)[0]!.value).toBe("65");
    }
    await click("Change");
    await enter(container.querySelector<HTMLInputElement>('input[name="mehlich3P"]')!, "10");
    await click("Show my plan →");
    await act(async () => resolvePlan());
    expect(inputs()[0]!.value).toBe("");
  });

  it.each(["EN", "ES", "한국어"])("renders Finney reasons starting in %s and follows the active language and crop", async start => {
    const captured = JSON.parse(readFileSync("test/fixtures/plan-finney-inputs.json", "utf8"));
    const climate = parsePower(JSON.parse(readFileSync("test/fixtures/power-finney-county-ks.json", "utf8")));
    const cropHistory = { available: false, years: [], source: "Test: no CDL history" };
    vi.mocked(fetchField).mockResolvedValue({ ...field, soil: captured.soil, cropHistory });
    let result!: PlanResponse;
    vi.mocked(fetchPlan).mockImplementation(async request => {
      result = buildPlan({ ...captured, climate, cropHistory, now: new Date(captured.now), request });
      return result;
    });
    await click(start);
    await click("Kansas");
    await click(start === "EN" ? "Yes, this is my field →" : start === "ES" ? "Sí, esta es mi parcela →" : "네, 제 포장입니다 →");
    await click(start === "EN" ? "Oats" : start === "ES" ? "Avena" : "귀리");
    await click(start === "EN" ? "Show my plan →" : start === "ES" ? "Ver mi plan →" : "내 계획 보기 →");
    const reasons = (selector: string) => [...container.querySelectorAll(selector)].map(li => li.textContent);
    const check = (lang: string, crop: string) => {
      const top = reasons(".jr-card > .reasons > li");
      const all = reasons("details.jr-more > .reasons > li");
      expect(result.request.language).toBe(lang);
      expect(container.querySelector(".jr-card > .reasons")?.previousElementSibling?.textContent).toBe(
        lang === "en" ? "Why we suggest this" : lang === "es" ? "Por qué lo recomendamos" : "이 계획을 제안하는 이유");
      expect(top).toHaveLength(3);
      expect(all).toHaveLength(result.facts.length);
      for (const text of top) expect(all).toContain(text);
      expect(top.join(" ")).toContain(crop);
      expect(top.join(" ")).toContain("NASA");
      expect(top.join(" ")).toContain("lb/acre");
      expect(all.join(" ")).toContain("Richfield silt loam, 0 to 1 percent slopes");
      if (lang === "en") {
        expect(top[0]).toBe("Growing-season warmth (May–Sep) is rising: +67.7 heat units per decade since 1991.");
        expect(top.join(" ")).toContain("Compared with continuing the current pattern");
        expect(all.join(" ")).not.toContain("p = ");
      } else {
        expect(top[0]).toContain(lang === "es" ? "Grados-día de crecimiento" : "생육적산온도");
        expect(top[0]).toContain("+67.7 °F·days");
        expect(top[1]).toContain(lang === "es" ? "con riego" : "관개");
        if (result.request.recentCrops?.at(-1) === "oats") {
          expect(top[2]).toContain(`${crop} → ${crop} → ${crop}`);
          expect(top[2]).toContain("+$297/acre");
          expect(top[2]).toContain(lang === "es" ? "60 lb/acre menos" : "60 lb/acre 감소");
        } else {
          // With corn alone the engine assumes the common soybean/corn alternation.
          expect(top[2]).toContain(lang === "es" ? "Soja → Maíz → Soja" : "대두 → 옥수수 → 대두");
          expect(top[2]).toContain("−$7/acre");
        }
        expect(all.join(" ")).toContain(lang === "es" ? "sin cambios claros" : "뚜렷한 변화 없음");
        expect(all.join(" ")).toContain(lang === "es" ? "agrónomo" : "농학 전문가");
        expect(all.join(" ")).not.toMatch(/is (rising|falling)|no clear change|Replaying|Compared with|Ask your agronomist|Recent crops|Soil:|Winter cover crops|\d days\b/);
        for (const [i, fact] of result.facts.entries()) expect(all[i], fact.id).not.toBe(fact.text);
      }
      expect(result.facts.some(f => f.text.startsWith("Replaying "))).toBe(true);
    };
    if (start === "한국어") return check("ko", "귀리");
    if (start === "EN") {
      check("en", "Oats");
      await click("ES");
    }
    check("es", "Avena");
    if (start === "ES") return;
    await click("한국어");
    check("ko", "귀리");
    await click("변경");
    await click("옥수수");
    await click("내 계획 보기 →");
    check("ko", "옥수수");
    expect(reasons("details.jr-more > .reasons > li").join(" ")).toContain("최근 재배 작물(보고된 내용): 옥수수.");
    await click("ES");
    check("es", "Maíz");
    await click("EN");
    check("en", "Corn");
  });

  it("shows the blocking Sikora range while collapsed, after reload and across language switches", async () => {
    const start = async () => { await click("Kansas"); await click("Yes, this is my field →"); };
    const panel = () => container.querySelector<HTMLDetailsElement>(".measurements")!;
    const summary = () => panel().querySelector("summary")!;
    const buffer = () => panel().querySelector<HTMLInputElement>('input[name="bufferPh"]')!;
    await start();
    await act(async () => summary().click());
    await enter(buffer(), "7.9");
    expect(panel().open).toBe(true);
    expect(panel().querySelectorAll('[role="alert"]')).toHaveLength(1);
    expect(buffer().getAttribute("aria-describedby")).toBe(panel().querySelector('[role="alert"]')!.id);
    await act(async () => summary().click());
    expect(panel().open).toBe(false);
    expect(button("Show my plan →").disabled).toBe(true);
    expect(summary().textContent).toContain("Sikora buffer pH (5.7–7.1)");

    await act(async () => root.unmount());
    root = createRoot(container);
    await act(async () => root.render(createElement(LanguageProvider, { children: createElement(App) })));
    await start();
    expect(buffer().value).toBe("7.9");
    expect(summary().textContent).toContain("Sikora buffer pH (5.7–7.1)");
    await click("ES");
    expect(summary().textContent).toContain("pH tampón Sikora (5.7–7.1)");
    await click("한국어");
    expect(panel().open).toBe(false);
    expect(summary().textContent).toContain("Sikora 완충 pH (5.7–7.1)");
    expect(summary().textContent).not.toMatch(/bufferPh|finite number|Sikora buffer pH/);
    expect(button("내 계획 보기 →").disabled).toBe(true);
    await act(async () => summary().click());
    await enter(buffer(), "6.4");
    await act(async () => summary().click());
    expect(summary().textContent).toBe("직접 측정한 값 추가");
    expect(button("내 계획 보기 →").disabled).toBe(false);
    await click("내 계획 보기 →");
    expect(fetchPlan).toHaveBeenCalledWith(expect.objectContaining({ soilTest: { bufferPh: 6.4 } }), expect.any(AbortSignal));
  });

  it("explains collapsed price and irrigation blockers independently until both are corrected", async () => {
    await click("Kansas");
    await click("Yes, this is my field →");
    const prices = container.querySelector<HTMLDetailsElement>(".price-panel")!;
    const limits = container.querySelector<HTMLDetailsElement>(".farm-constraints")!;
    const toggle = (panel: HTMLDetailsElement) => act(async () => panel.querySelector("summary")!.click());
    const heading = (panel: HTMLDetailsElement) => panel.querySelector("summary")!.textContent;
    const corn = prices.querySelector<HTMLInputElement>('input[id$="-corn"]')!;
    const allocation = limits.querySelector<HTMLInputElement>('input[max="30"]')!;
    await toggle(prices);
    await enter(corn, "99999");
    expect(prices.querySelectorAll('[role="alert"]')).toHaveLength(1);
    expect(heading(prices)).not.toContain("Enter prices");
    await toggle(prices);
    await toggle(limits);
    await enter(allocation, "38");
    expect(limits.querySelectorAll('[role="alert"]')).toHaveLength(1);
    await toggle(limits);
    expect(prices.open || limits.open).toBe(false);
    expect(button("Show my plan →").disabled).toBe(true);
    expect.soft(heading(prices)).toContain("Enter prices from 0 to 10000; no currency symbols.");
    expect.soft(heading(limits)).toContain("Seasonal irrigation allocation (inches, 0–30)");
    await click("ES");
    expect(heading(prices)).toContain("Maíz");
    expect(heading(prices)).toContain("Introduce precios de 0 a 10000; sin símbolos de moneda.");
    expect(heading(limits)).toContain("Asignación de riego por temporada (pulgadas, 0–30)");
    await click("한국어");
    expect(heading(prices)).toContain("통화 기호 없이 0에서 10000 사이의 가격을 입력하세요.");
    expect(heading(limits)).toContain("재배기 관개 할당량(인치, 0–30)");
    await toggle(prices);
    await enter(corn, "4");
    await toggle(prices);
    expect(heading(prices)).toBe("내 작물 가격(선택 사항)");
    expect(heading(limits)).toContain("재배기 관개 할당량");
    expect(button("내 계획 보기 →").disabled).toBe(true);
    await toggle(limits);
    await enter(allocation, "5");
    await toggle(limits);
    expect(heading(limits)).toBe("내 농장의 제약 조건 (선택 사항)");
    expect(button("내 계획 보기 →").disabled).toBe(false);
    await click("내 계획 보기 →");
    expect(fetchPlan).toHaveBeenCalledWith(expect.objectContaining({ prices: { corn: 4 }, constraints: { irrigationInches: 5 } }), expect.any(AbortSignal));
  });

  it("names only the crops with invalid prices, accepting zero and optional blanks", async () => {
    await click("Kansas");
    await click("Yes, this is my field →");
    const prices = container.querySelector(".price-panel summary")!;
    const price = (crop: string, raw: string) => enter(container.querySelector<HTMLInputElement>(`.price-inputs input[id$="-${crop}"]`)!, raw);
    await price("corn", "$4");
    await price("oats", "1e2");
    expect(prices.textContent).toContain("Corn");
    expect(prices.textContent).toContain("Oats");
    await price("oats", "0");
    expect(prices.textContent).not.toContain("Oats");
    expect(prices.textContent).toContain("Corn");
    await price("corn", "");
    expect(prices.textContent).toBe("Your crop prices (optional)");
    expect(button("Show my plan →").disabled).toBe(false);
  });

  it("retains well warnings after clearing fractional corn years without flagging zero caps", async () => {
    await click("Kansas");
    await click("Yes, this is my field →");
    const limits = container.querySelector(".farm-constraints summary")!;
    const limit = (max: string, raw: string) => enter(container.querySelector<HTMLInputElement>(`.farm-constraints input[max="${max}"]`)!, raw);
    const well = [...container.querySelectorAll(".farm-constraints label")].find(el => el.textContent === "Use well capacity to cap irrigation")!.querySelector("input")!;
    await act(async () => well.click());
    await limit("3", "1.5");
    await limit("30", "0");
    expect(limits.textContent).toContain("Maximum corn years (0–3)");
    expect(limits.textContent).toContain("Well capacity");
    expect(limits.textContent).not.toContain("Seasonal irrigation allocation");
    await limit("3", "");
    await limit("100000", "0");
    await limit("1000000", "10");
    await limit("366", "20");
    await limit("24", "25");
    expect(limits.textContent).not.toMatch(/Maximum corn years|Well capacity/);
    expect(limits.textContent).toMatch(/Pumping hours per day.*0\.01–24/);
    expect(button("Show my plan →").disabled).toBe(true);
    await limit("24", "24");
    expect(limits.textContent).toBe("Your farm constraints (optional)");
    expect(button("Show my plan →").disabled).toBe(false);
  });

  it("sends browser-stored measurements for this field with the plan", async () => {
    localStorage.setItem("soilsense:measurements:v1:38.1095,-100.706", JSON.stringify({ ph: "5.8", organicMatterPct: "", awc: "", texture: "", rows: [{ crop: "corn", year: "2025", value: "70" }] }));
    await click("Kansas");
    await click("Yes, this is my field →");
    await click("Show my plan →");
    expect(fetchPlan).toHaveBeenCalledWith(expect.objectContaining({ soilTest: { ph: 5.8 }, yieldRecords: [{ crop: "corn", year: 2025, value: 70, unit: "bu/acre" }] }), expect.any(AbortSignal));
  });
  it("switches visible text, document language and persisted preference both ways", async () => {
    expect(container.querySelector("h1")?.textContent).toBe("Where is your field?");
    expect(document.documentElement.lang).toBe("en");
    await click("ES");
    expect(container.querySelector("h1")?.textContent).toBe("¿Dónde está tu parcela?");
    expect(document.documentElement.lang).toBe("es");
    expect(localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBe("es");
    expect(button("ES").getAttribute("aria-pressed")).toBe("true");
    await act(async () => root.unmount());
    root = createRoot(container);
    await act(async () => root.render(createElement(LanguageProvider, { children: createElement(App) })));
    expect(container.querySelector("h1")?.textContent).toBe("¿Dónde está tu parcela?");
    await click("EN");
    expect(document.documentElement.lang).toBe("en");
    expect(container.querySelector("h1")?.textContent).toBe("Where is your field?");
  });

  it("sends Spanish in the plan request after the Kansas field and three questions", async () => {
    await click("ES");
    await click("Kansas");
    expect(fetchField).toHaveBeenCalledWith(38.1095, -100.706, expect.any(AbortSignal));
    expect(button("Sí, esta es mi parcela →")).toBeTruthy();
    await click("Sí, esta es mi parcela →");
    expect(container.querySelector("h1")?.textContent).toBe("Tres preguntas rápidas");
    expect(container.querySelector(".measurements summary")?.textContent).toBe("Añade tus propias mediciones");
    expect(container.querySelector(".soil-comparison")?.textContent).toContain("Mapa de suelos USDA");
    expect(container.textContent).toContain("¿Cómo se abastece de agua?");
    expect(container.textContent).toContain("¿Qué es lo más importante para ti?");
    await click("Trigo de invierno");
    await click("Mayor rentabilidadGanancia por acre");
    await click("Ver mi plan →");
    expect(fetchPlan).toHaveBeenCalledWith(expect.objectContaining({ language: "es", lat: 38.1095, lon: -100.706, recentCrops: expect.arrayContaining(["winter_wheat"]), priority: "profit", water: "full" }), expect.any(AbortSignal));
    expect(container.querySelector("h1")?.textContent).toBe("Preparando tu plan…");
  });

  it("restarts a pending plan in the latest language without accepting late replies", async () => {
    const complete: (() => void)[] = [];
    vi.mocked(fetchPlan).mockImplementation(request => new Promise(resolve => {
      complete.push(() => resolve({ request, plans: [], climate: { indicators: [] } } as unknown as PlanResponse));
    }));
    await click("Kansas");
    await click("Yes, this is my field →");
    await click("Show my plan →");
    const calls = vi.mocked(fetchPlan).mock.calls;
    await click("ES");
    expect(calls[0]![1]?.aborted).toBe(true);
    expect(calls).toHaveLength(2);
    expect(calls[1]![0]).toEqual({ ...calls[0]![0], language: "es" });
    await click("EN");
    expect(calls[1]![1]?.aborted).toBe(true);
    expect(calls[2]![0]).toEqual(calls[0]![0]);
    await act(async () => complete[0]!());
    expect(container.querySelector(".jr-loading")).not.toBeNull();
    await act(async () => complete[2]!());
    await act(async () => complete[1]!());
    expect(calls).toHaveLength(3);
    expect(container.querySelector("h1")?.textContent).toBe("No feasible rotation found");
  });

  it("does not resubmit or block editing when switching language back on the questions step", async () => {
    await click("Kansas");
    await click("Yes, this is my field →");
    await click("Show my plan →");
    await act(async () => container.querySelectorAll<HTMLButtonElement>(".jr-progress button")[1]!.click());
    await click("ES");
    expect(fetchPlan).toHaveBeenCalledTimes(1);
    expect(vi.mocked(fetchPlan).mock.calls[0]![1]?.aborted).toBe(true);
    expect(button("Ver mi plan →").disabled).toBe(false);
    await click("Ver mi plan →");
    expect(fetchPlan).toHaveBeenLastCalledWith(expect.objectContaining({ language: "es" }), expect.any(AbortSignal));
  });

  it.each([
    ["corn price", '.price-inputs input[id$="-corn"]', "10001", "5.25", { prices: { corn: 5.25 } }],
    ["soil pH", 'input[name="ph"]', "99", "5.8", { soilTest: { ph: 5.8 } }],
  ] as const)("invalidating a blank %s cancels a pending plan and allows a corrected submission", async (_, selector, invalid, corrected, expected) => {
    let finish!: () => void;
    vi.mocked(fetchPlan).mockImplementationOnce(request => new Promise(resolve => {
      finish = () => resolve({ request, plans: [], climate: { indicators: [] } } as unknown as PlanResponse);
    }));
    await click("Kansas");
    await click("Yes, this is my field →");
    await click("Show my plan →");
    const progress = () => container.querySelectorAll<HTMLButtonElement>(".jr-progress button");
    await act(async () => progress()[1]!.click());
    const input = container.querySelector<HTMLInputElement>(selector)!;
    const paste = (value: string) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await paste(invalid);
    await act(async () => finish());
    expect(progress()[2]!.disabled).toBe(true);
    expect(vi.mocked(fetchPlan).mock.calls[0]![1]?.aborted).toBe(true);
    expect(button("Show my plan →").disabled).toBe(true);
    await paste(corrected);
    expect(button("Show my plan →").disabled).toBe(false);
    await click("Show my plan →");
    expect(fetchPlan).toHaveBeenLastCalledWith(expect.objectContaining(expected), expect.any(AbortSignal));
  });

  it("regenerates an existing server result when the language changes", async () => {
    vi.mocked(fetchPlan).mockImplementation(async (request) => ({ request, plans: [], climate: { indicators: [] } } as unknown as PlanResponse));
    await click("Kansas");
    await click("Yes, this is my field →");
    await click("Show my plan →");
    expect(container.querySelector("h1")?.textContent).toBe("No feasible rotation found");
    await click("ES");
    expect(fetchPlan).toHaveBeenLastCalledWith(expect.objectContaining({ language: "es" }), expect.any(AbortSignal));
    expect(container.querySelector("h1")?.textContent).toBe("No se encontró una rotación viable");
    expect(container.querySelector('[role="note"]')?.textContent).toContain("SoilSense ayuda a explorar opciones");
  });

  it("translates field errors and allows a retry", async () => {
    vi.mocked(fetchField).mockRejectedValueOnce(new Error("Network failure"));
    await click("ES");
    await click("Kansas");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("No pudimos cargar los datos de tu parcela");
    await click("Kansas");
    expect(button("Sí, esta es mi parcela →")).toBeTruthy();
  });
});
