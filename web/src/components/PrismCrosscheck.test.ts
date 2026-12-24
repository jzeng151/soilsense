// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { PrismCrosscheck } from "./PrismCrosscheck";

// Simulate the wider shell's language context without changing its language inventory.
vi.mock("../i18n", () => ({ useI18n: () => ({ language: document.documentElement.lang }) }));
afterEach(() => { document.documentElement.lang = "en"; vi.unstubAllGlobals(); });

it.each(["ko", "en", "es"])("marks the card language and explains UTC coverage in %s", async language => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.documentElement.lang = language;
  const host = document.createElement("div"), root = createRoot(host);
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({
    sourceIndicators: [{ name: "IMERG Final V07", status: "incomplete", valid: 3, expected: 4 }],
    imergNoonBounds: { lowerMm: null, upperMm: null, prismTotalMm: 0, state: "missing" },
    diagnostics: [], evidenceReasons: {},
  })));
  try {
    await act(async () => root.render(createElement(PrismCrosscheck, { lat: 38, lon: -101.25 })));
    expect(host.querySelector("details")?.lang).toBe(language === "es" ? "es" : "en");
    expect(host.querySelector("summary")?.textContent?.includes("영어")).toBe(language === "ko");
    await act(async () => host.querySelector("button")!.click());
    expect(host.textContent).toContain("3/4");
    expect(host.textContent).toContain(language === "es" ? "día UTC anterior" : "preceding UTC day");
    expect(host.textContent).toContain(language === "es" ? "IMERG: sin datos; PRISM: 0.00 mm" : "IMERG: missing; PRISM: 0.00 mm");
  } finally { await act(async () => root.unmount()); }
});

it.each(["en", "es", "ko"])("matches IMERG acquisition times to UTC dates, including legacy and uncached days (%s)", async language => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.documentElement.lang = language;
  const host = document.createElement("div"), root = createRoot(host);
  const first = "2026-10-10T11:12:13.014Z", second = "2026-10-11T01:02:03.456Z";
  const retrievedAt = "2026-11-15T12:00:00.000Z";
  const rows = ["2023-04-30", "2023-05-01", "2023-05-02", "2023-05-03"].map((date, i) => ({
    date, rain: i < 2 ? i : null, tmin: null, tmax: null,
  }));
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({
    sourceIndicators: [], diagnostics: [], evidenceReasons: {},
    prism: { source: { product: "AN91d", attribution: "PRISM Group" }, retrievedAt, rows: [] },
    imerg: {
      source: { product: "Final V07", attribution: "NASA" }, retrievedAt: null, rows,
      observations: [
        { date: "2023-05-02", revision: "V07B", mm: null, acquiredAtMs: Date.parse(second) },
        { date: "2023-04-30", revision: "V07B", mm: 0, acquiredAtMs: Date.parse(first) },
        { date: "2023-05-01", revision: "V07B", mm: 1 },
        { date: "2023-05-03", revision: "not cached", mm: null },
      ],
    },
  })));
  try {
    await act(async () => root.render(createElement(PrismCrosscheck, { lat: 38, lon: -101.25 })));
    await act(async () => host.querySelector("button")!.click());
    const source = (name: string) => [...host.querySelectorAll("summary")].find(s => s.textContent?.startsWith(name))!.parentElement!;
    const imerg = source("imerg:");
    expect(imerg.textContent).toContain(language === "es" ? "Adquisición (UTC)" : "Acquired (UTC)");
    expect([...imerg.querySelectorAll("tbody tr")].map(row => [row.firstElementChild?.textContent, row.lastElementChild?.textContent])).toEqual([
      ["2023-04-30", first], ["2023-05-01", language === "es" ? "Sin registro" : "Not recorded"],
      ["2023-05-02", second], ["2023-05-03", language === "es" ? "No está en caché" : "Not cached"],
    ]);
    expect(imerg.textContent).not.toMatch(/timestamp not retained|sin fecha de adquisición/);
    expect(imerg.textContent).not.toContain(retrievedAt);
    expect(source("prism:").textContent).toContain(retrievedAt);
  } finally { await act(async () => root.unmount()); }
});
