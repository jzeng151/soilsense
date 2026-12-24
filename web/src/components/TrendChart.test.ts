// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mannKendall, mean } from "../../../src/engine/stats";
import type { ClimateIndicator } from "../../../src/shared/types";
import { TrendChart } from "./TrendChart";
import { LanguageProvider, LANGUAGE_STORAGE_KEY } from "../i18n";

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  localStorage.removeItem(LANGUAGE_STORAGE_KEY);
  vi.unstubAllGlobals();
});

async function renderChart(values: number[], data?: Pick<ClimateIndicator, "label" | "unit">) {
  const years = values.map((_, i) => 2020 + i);
  const trend = mannKendall(years, values);
  const ind: ClimateIndicator = {
    id: "water_balance", label: "Water balance: rain minus demand (May–Sep)", unit: "in",
    description: "", source: "test", years, values, trend, mean: mean(values), changePerDecade: trend.slopePerYear * 10,
    ...data,
  };
  await act(async () => root.render(createElement(LanguageProvider, { children: createElement(TrendChart, { ind }) })));
  return container.querySelector('svg[role="img"]')!;
}

describe("TrendChart", () => {
  it.each([
    ["en", "inches", "days"], ["es", "pulgadas", "días"], ["ko", "인치", "일"],
  ])("shows measurement units in the visible %s caption even without a trend", async (lang, rain, time) => {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, lang);
    for (const [label, unit, expected] of [
      ["Growing-season rain (May–Sep)", "in", rain], ["Spring rain (Apr–May)", "in", rain], ["Frost-free season", "days", time],
    ] as const) {
      await renderChart([5, 5, 5], { label, unit });
      expect(container.querySelector("figcaption .trend-title")?.textContent).toContain(expected);
      expect(container.querySelector(".badge-flat")).not.toBeNull();
    }
  });

  it.each([
    { series: "all-negative water balance", values: [-30.5, -10.4], ticks: ["-32.9", "-8.0"] },
    { series: "mixed signs", values: [-3, 0, 2], ticks: ["-3.6", "2.6"] },
    { series: "flat negative", values: [-5, -5], ticks: ["-5.1", "-3.9"] },
    { series: "all zero", values: [0, 0], ticks: ["0.0", "1.1"] },
    { series: "nonnegative", values: [0, 10], ticks: ["0.0", "11.2"] },
    { series: "positive", values: [10, 11], ticks: ["9.9", "11.1"] },
  ])("plots $series inside the grid with larger values higher", async ({ values, ticks }) => {
    const svg = await renderChart(values);
    const grid = [...svg.querySelectorAll("line.grid")].map(line => Number(line.getAttribute("y1")));
    const ys = [...svg.querySelectorAll("circle.dot")].map(dot => Number(dot.getAttribute("cy")));
    expect(ys).toHaveLength(values.length);
    for (const y of ys) {
      expect(y).toBeGreaterThanOrEqual(Math.min(...grid));
      expect(y).toBeLessThanOrEqual(Math.max(...grid));
    }
    if (values[0] === values.at(-1)) expect(ys[0]).toBe(ys.at(-1));
    else expect(ys[0]).toBeGreaterThan(ys.at(-1)!);
    expect([...svg.querySelectorAll("g text.axis")].map(t => t.textContent)).toEqual(ticks);
    const path = svg.querySelector("path.series")!.getAttribute("d")!;
    expect([...path.matchAll(/,([^ML]+)/g)].map(m => m[1])).toEqual(ys.map(y => y.toFixed(1)));
  });

  it("describes the actual negative extremes, not the padded axis limits", async () => {
    const svg = await renderChart([-30.5, -10.4]);
    expect(svg.getAttribute("aria-label")).toContain("Lowest -30.5 in in 2020, highest -10.4 in in 2021.");
    expect([...svg.querySelectorAll("circle title")].map(title => title.textContent)).toEqual(["2020: -30.5 in", "2021: -10.4 in"]);
  });
});
