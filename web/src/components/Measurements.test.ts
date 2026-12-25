// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { MeasurementPanel } from "./Measurements";
import { LanguageProvider, LANGUAGE_STORAGE_KEY } from "../i18n";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let cleanup = async () => {};
afterEach(async () => { await cleanup(); localStorage.clear(); });
it("labels optional inputs, validates them, persists by field and restores on remount", async () => {
  const onChange = vi.fn();
  const container = document.createElement("div"); document.body.append(container);
  let root = createRoot(container);
  const render = () => createElement(LanguageProvider, null, createElement(MeasurementPanel, { fieldKey: "38.1095,-100.706", soil: { available: true, source: "map", ph: 6.4 }, onChange }));
  await act(async () => root.render(render()));
  expect(container.querySelector("details")?.open).toBe(false);
  const ph = container.querySelector<HTMLInputElement>('input[name="ph"]')!;
  expect(ph).toBeTruthy();
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(ph, "5.8"); ph.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(onChange).toHaveBeenLastCalledWith({ soilTest: { ph: 5.8 } }, true);
  await act(async () => root.unmount());
  root = createRoot(container); await act(async () => root.render(render()));
  expect(container.querySelector<HTMLInputElement>('input[name="ph"]')!.value).toBe("5.8");
  expect(container.textContent).toContain("USDA soil map");
  expect(container.textContent).toContain("Your soil test");
  cleanup = async () => { await act(async () => root.unmount()); container.remove(); };
});

it("lets a returning farmer discard only incomplete numbers, preserving valid measurements", async () => {
  const onChange = vi.fn();
  const container = document.createElement("div");
  const root = createRoot(container);
  cleanup = async () => { await act(async () => root.unmount()); };
  localStorage.setItem("soilsense:measurements:v1:field-a", JSON.stringify({ ph: "5.8", organicMatterPct: null, awc: "", texture: "", rows: [], fertilizer: { mehlich3P: null, extractableK: "0" } }));
  await act(async () => root.render(createElement(LanguageProvider, null, createElement(MeasurementPanel, { fieldKey: "field-a", soil: { available: true, source: "map" }, onChange }))));
  expect(onChange).toHaveBeenLastCalledWith({}, false);
  expect(container.querySelector("summary")?.textContent).toContain("Mehlich-3 P");
  const clear = [...container.querySelectorAll("button")].find(b => b.textContent === "Clear incomplete numbers");
  await act(async () => clear!.click());
  expect(onChange).toHaveBeenLastCalledWith({ soilTest: { ph: 5.8, extractableK: 0 } }, true);
});

it("keeps each out-of-range field visible after incomplete numbers are discarded", async () => {
  const onChange = vi.fn();
  const container = document.createElement("div");
  const root = createRoot(container);
  cleanup = async () => { await act(async () => root.unmount()); };
  localStorage.setItem("soilsense:measurements:v1:field-b", JSON.stringify({
    ph: null, organicMatterPct: "101", awc: "", texture: "", rows: [],
    fertilizer: { mehlich3P: "1001", extractableK: "0", bufferPh: "5.7" },
  }));
  await act(async () => root.render(createElement(LanguageProvider, null, createElement(MeasurementPanel,
    { fieldKey: "field-b", soil: { available: true, source: "map" }, onChange }))));
  const summary = () => container.querySelector("summary")!.textContent;
  const flagged = () => [...container.querySelectorAll<HTMLInputElement>('input[aria-invalid="true"]')].map(el => el.name);
  expect(flagged()).toEqual(["ph", "organicMatterPct", "mehlich3P"]);
  expect(container.querySelector('input[name="extractableK"]')!.hasAttribute("aria-describedby")).toBe(false);
  expect(summary()).toContain("Incomplete number: pH (0–14)");
  expect(summary()).toContain("Organic matter % (0–100)");
  expect(summary()).toMatch(/Mehlich-3 P \(ppm\).*0–1000/);
  expect(summary()).not.toMatch(/Sikora|Extractable K|Available water capacity/);
  await act(async () => [...container.querySelectorAll("button")].find(b => b.textContent === "Clear incomplete numbers")!.click());
  expect(summary()).not.toContain("Incomplete number");
  expect(summary()).toContain("Organic matter % (0–100)");
  expect(onChange).toHaveBeenLastCalledWith({}, false);
  const correct = async (name: string, value: string) => act(async () => {
    const input = container.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await correct("organicMatterPct", "");
  expect(flagged()).toEqual(["mehlich3P"]);
  expect(summary()).not.toContain("Organic matter");
  expect(summary()).toContain("Mehlich-3 P");
  await correct("mehlich3P", "1000");
  expect(summary()).toBe("Add your own measurements");
  expect(onChange).toHaveBeenLastCalledWith({ soilTest: { bufferPh: 5.7, extractableK: 0, mehlich3P: 1000 } }, true);
});

it("explains incomplete and duplicate yield rows in the closed summary even alongside a soil error", async () => {
  const onChange = vi.fn();
  const container = document.createElement("div");
  const root = createRoot(container);
  cleanup = async () => { await act(async () => root.unmount()); };
  localStorage.setItem(LANGUAGE_STORAGE_KEY, "es");
  localStorage.setItem("soilsense:measurements:v1:field-c", JSON.stringify({
    ph: "15", organicMatterPct: "", awc: "", texture: "",
    rows: [{ crop: "alfalfa", year: "2024", value: "0" }, { crop: "alfalfa", year: "2024", value: "" }],
  }));
  await act(async () => root.render(createElement(LanguageProvider, null, createElement(MeasurementPanel,
    { fieldKey: "field-c", soil: { available: true, source: "map" }, onChange }))));
  const summary = container.querySelector("summary")!;
  expect(summary.textContent).toContain("pH (0–14)");
  expect(summary.textContent).toContain("completa cada fila de rendimiento");
  const toggle = () => act(async () => summary.click());
  const edit = async (input: HTMLInputElement, value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await toggle();
  expect(summary.textContent).not.toContain("completa cada fila de rendimiento");
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("completa cada fila de rendimiento");
  await edit(container.querySelector<HTMLInputElement>('[name="ph"]')!, "");
  const row = container.querySelectorAll(".measurement-row")[1]!.querySelectorAll("input");
  const flaggedRows = () => [...container.querySelectorAll<HTMLInputElement>(".measurement-row input")].map(el => el.getAttribute("aria-invalid") === "true");
  expect(flaggedRows()).toEqual([true, false, true, true]);
  await edit(row[1]!, "31");
  await toggle();
  expect(summary.textContent).toMatch(/Rendimiento.*0–30/);
  await toggle();
  await edit(row[1]!, "30");
  expect(flaggedRows()).toEqual([true, false, true, false]);
  await toggle();
  expect(summary.textContent).toContain("años anteriores distintos");
  expect(summary.textContent).not.toMatch(/Only one yield|incomplete|0–30|Check your measurements/);
  expect(onChange).toHaveBeenLastCalledWith({}, false);
  await toggle();
  await edit(row[0]!, "2023");
  expect(flaggedRows()).toEqual([false, false, false, false]);
  await toggle();
  expect(summary.textContent).toBe("Añade tus propias mediciones");
  expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ yieldRecords: expect.any(Array) }), true);
});

it("blocks invalid/incomplete records, preserves zero, isolates fields and clears saved measurements", async () => {
  const onChange = vi.fn();
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  cleanup = async () => { await act(async () => root.unmount()); container.remove(); };
  const render = (fieldKey: string) => createElement(LanguageProvider, null, createElement(MeasurementPanel, { key: fieldKey, fieldKey, soil: { available: true, source: "map" }, onChange }));
  await act(async () => root.render(render("field-a")));
  const input = async (selector: string, value: string) => { const el = container.querySelector<HTMLInputElement>(selector)!; await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value); el.dispatchEvent(new Event("input", { bubbles: true })); }); };
  const click = async (text: string) => { const el = [...container.querySelectorAll("button")].find((b) => b.textContent === text)!; await act(async () => el.click()); };
  await input('input[name="ph"]', "15");
  expect(onChange).toHaveBeenLastCalledWith({}, false);
  expect(container.querySelector('[role="alert"]')).toBeTruthy();
  await input('input[name="ph"]', "5.8");
  await click("Add a yield year · Corn");
  expect(document.activeElement).toBe(container.querySelector('.measurement-row input'));
  expect(onChange).toHaveBeenLastCalledWith({}, false);
  await input('.measurement-row input', "2025");
  await input('.measurement-row label:nth-child(2) input', "0");
  expect(onChange).toHaveBeenLastCalledWith({ soilTest: { ph: 5.8 }, yieldRecords: [{ crop: "corn", year: 2025, value: 0, unit: "bu/acre" }] }, true);
  await click("Remove yield year");
  expect(document.activeElement?.textContent).toBe("Add a yield year · Corn");
  await act(async () => root.render(render("field-b")));
  expect(onChange).toHaveBeenLastCalledWith({}, true);
  expect(container.querySelector<HTMLInputElement>('input[name="ph"]')!.value).toBe("");
  await act(async () => root.render(render("field-a")));
  expect(container.querySelector<HTMLInputElement>('input[name="ph"]')!.value).toBe("5.8");
  await click("Clear my measurements");
  expect(onChange).toHaveBeenLastCalledWith({}, true);
  expect(container.querySelector<HTMLInputElement>('input[name="ph"]')!.value).toBe("");
});
