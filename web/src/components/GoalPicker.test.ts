// @vitest-environment happy-dom
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { GoalPicker, GoalScore } from "./GoalPicker";
import { PlanRow, TopPlan } from "./PlanCard";
import { LANGUAGE_STORAGE_KEY, LanguageProvider } from "../i18n";
import { createGoalScorer } from "../../../src/engine/goals";
import type { PlanResponse, RotationPlan } from "../../../src/shared/types";
import finney from "../../../test/fixtures/plan-finney-default-full.json";

const count = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].length;

describe("GoalPicker", () => {
  it("renders five native labeled checkboxes with an optional fieldset and limit instructions", () => {
    const html = renderToStaticMarkup(createElement(GoalPicker, { value: [], onChange: () => {}, water: "full" }));
    expect(count(html, /type="checkbox"/g)).toBe(5);
    expect(count(html, /<label/g)).toBe(5);
    expect(count(html, /disabled=""/g)).toBe(0);
    expect(html).toContain("<legend>Any other goals?");
    expect(html).toContain("Choose up to two");
    expect(html).toContain("aria-describedby=");
    expect(html).toContain("0 of 2 selected");
  });

  it("disables only the three unselected choices when two are selected", () => {
    const html = renderToStaticMarkup(createElement(GoalPicker, { value: ["water_conservation", "nitrogen_fixation"], onChange: () => {}, water: "rain" }));
    expect(count(html, /checked=""/g)).toBe(2);
    expect(count(html, /disabled=""/g)).toBe(3);
    expect(html).toContain("Uncheck a goal to choose another");
    expect(html).toContain('role="status"');
    expect(html).toContain("there is no pumping to save");
  });

  it("does not add score UI to no-goal plans", () => {
    expect(renderToStaticMarkup(createElement(GoalScore, { plan: { scores: { total: 0.7 } } as RotationPlan }))).toBe("");
  });

  it("shows the separate bonus/subtotal and the exact engine reason", () => {
    const html = renderToStaticMarkup(createElement(GoalScore, { plan: {
      scores: { total: 0.75, priorityTotal: 0.7, goalsBonus: 0.05, goals: [{ goal: "water_conservation", normalized: 0.5, bonus: 0.05, metrics: [], reason: "Model pumps 6.0 in/yr." }] },
    } as unknown as RotationPlan }));
    expect(html).toContain("Priority subtotal 0.700");
    expect(html).toContain("Goal bonus +0.0500");
    expect(html).toContain("total score 0.750");
    expect(html).toContain("Model pumps 6.0 in/yr.");
  });
});

describe("Goal bonus explanations", () => {
  afterEach(() => localStorage.removeItem(LANGUAGE_STORAGE_KEY));
  const base = (finney as PlanResponse).plans[0]!;
  const hay: RotationPlan = { ...base, waterPumpedIn: 6, waterUseIn: 14.5, totalNitrogenLbPerAcre: 0,
    years: base.years.map(y => ({ ...y, crop: "alfalfa", cover: "none" })) };
  const bare: RotationPlan = { ...base, waterPumpedIn: 12.5, waterUseIn: undefined, totalNitrogenLbPerAcre: 123.5,
    years: base.years.map((y, i) => ({ ...y, crop: i === 1 ? "corn" : "fallow", cover: "none" })) };
  const values = (s: string) => s.match(/[+-]?\d+(?:\.\d+)?%?|in\/yr|lb N\/acre/g) ?? [];
  it.each(["en", "es", "ko"] as const)("keeps each plan's metrics, caveats and a single signed bonus per goal in %s", language => {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, language);
    for (const [water, ...goals] of [["limited", "water_conservation", "nitrogen_fixation"], ["rain", "water_conservation", "forage_market"], ["full", "erosion_control", "organic_matter"]] as const) {
      const score = createGoalScorer([hay, bare], goals, water);
      const primary = score(hay), alternative = score(bare);
      const host = document.createElement("div");
      host.innerHTML = renderToStaticMarkup(createElement(LanguageProvider, { children: createElement("div", null,
        createElement(TopPlan, { plan: primary, compareTo: null }),
        createElement("ul", null, createElement(PlanRow, { plan: alternative, title: "B" }))) }));
      const items = host.querySelectorAll(".goal-score li");
      const details = [...primary.scores.goals!, ...alternative.scores.goals!];
      expect(items).toHaveLength(details.length);
      for (const [index, goal] of details.entries()) {
        const text = items[index]!.textContent!;
        expect(values(text)).toEqual([...values(goal.reason), `+${goal.bonus.toFixed(4)}`, `${(goal.normalized * 100).toFixed(0)}%`]);
        if (language === "en") expect(text).toContain(goal.reason);
        else {
          expect(text).not.toContain(goal.reason);
          const caveats = language === "es" ? {
            water_conservation: water === "rain" ? "no se ahorra bombeo" : "bombeo estimado",
            nitrogen_fixation: "no mediciones", erosion_control: "no en mediciones", organic_matter: "no en mediciones", forage_market: "comprador y maquinaria",
          } : {
            water_conservation: water === "rain" ? "양수량 절감은 없습니다" : "모델 양수량",
            nitrogen_fixation: "실측값이 아닙니다", erosion_control: "실측값이 아닙니다", organic_matter: "실측값이 아닙니다", forage_market: "구매자와 장비",
          };
          expect(text).toContain(caveats[goal.goal]);
        }
      }
    }
  });

  it("keeps an unrecognized reason in English without dropping its addendum", () => {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, "ko");
    const plan = createGoalScorer([hay, bare], ["water_conservation"], "full")(hay);
    const goal = plan.scores.goals![0]!;
    goal.reason += " Revised estimate.";
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(createElement(LanguageProvider, { children: createElement(GoalScore, { plan }) }));
    expect(host.querySelector('.goal-score li [lang="en"]')?.textContent).toBe(goal.reason);
  });
});
