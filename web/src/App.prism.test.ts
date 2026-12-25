// @vitest-environment happy-dom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { buildPlan } from "../../src/engine/plan";
import type { LatLon, PlanRequest } from "../../src/shared/types";
import { App } from "./App";
import { getLastPlan } from "./api";
import { LanguageProvider } from "./i18n";

vi.mock("./components/MapPicker", () => ({ MapPicker: () => null, DEMO_FARMS: [] }));
vi.mock("./components/FieldWatchCard", () => ({ FieldWatchCard: () => null }));

const south = { lat: 38.09999, lon: -100.706 }, north = { lat: 38.10001, lon: -100.706 };
const west = { lat: 38.1095, lon: -100.70001 }, east = { lat: 38.1095, lon: -100.69999 };
const field = {
  county: null, soil: { available: false, source: "synthetic" },
  cropHistory: { available: false, source: "synthetic", years: [] },
};
// Synthetic weather for a complete, renderable plan without provider access.
const years = Array.from({ length: 10 }, (_, i) => {
  const year = 2016 + i;
  const days = Array.from({ length: year % 4 ? 365 : 366 }, (_, d) => {
    const date = new Date(Date.UTC(year, 0, d + 1));
    return { doy: d + 1, month: date.getUTCMonth() + 1, day: date.getUTCDate(), prcp: 2, tmax: 24, tmin: 12, t2m: 18, gwetroot: 0.5 };
  });
  return { year, days };
});
const planKeyPoint = (p: LatLon) => [p.lat.toFixed(4), p.lon.toFixed(4)];

it.each([
  ["south → north", south, north], ["north → south", north, south],
  ["west → east", west, east], ["east → west", east, west],
  ["on boundary", south, { ...south, lat: 38.1 }], ["same point", north, north],
] as const)("PRISM queries the submitted point, not the cached plan (%s)", async (_, cached, picked) => {
  expect(planKeyPoint(cached)).toEqual(planKeyPoint(picked));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("navigator", { geolocation: {
    getCurrentPosition: (ok: (pos: { coords: Pick<GeolocationCoordinates, "latitude" | "longitude"> }) => void) =>
      ok({ coords: { latitude: picked.lat, longitude: picked.lon } }),
  } });
  const submissions: PlanRequest[] = [], comparisons: LatLon[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url.startsWith("/api/field?")) return Response.json(field);
    if (url === "/api/plan") {
      const request: PlanRequest = JSON.parse(String(init?.body));
      submissions.push(request);
      return Response.json(buildPlan({
        ...field, request: { ...request, ...cached }, now: new Date("2026-11-15"), planStartYear: 2027,
        climate: { firstYear: 2016, lastYear: 2025, years, gridCell: { lat: 38, lon: -100.625 } },
      }));
    }
    if (url.startsWith("/api/prism-crosscheck?")) {
      const query = new URL(url, "https://example.test").searchParams;
      comparisons.push({ lat: Number(query.get("lat")), lon: Number(query.get("lon")) });
    }
    return new Response(null, { status: 503 });
  });
  const host = document.createElement("div"), root = createRoot(host);
  const click = async (text: string) => act(async () => {
    const button = [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === text);
    if (!button) throw new Error(`Missing button: ${text}`);
    button.click();
  });
  try {
    await act(async () => root.render(h(LanguageProvider, null, h(App))));
    await click("📍 Use my location");
    await click("Yes, this is my field →");
    await click("Corn");
    await click("Show my plan →");
    expect(submissions).toMatchObject([picked]);
    expect(comparisons).toEqual([]);
    await click("Fetch source estimates");
    expect(getLastPlan()?.request).toMatchObject(cached);
    expect(getLastPlan()?.location).toMatchObject(cached);
    expect(comparisons).toEqual([picked]);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
