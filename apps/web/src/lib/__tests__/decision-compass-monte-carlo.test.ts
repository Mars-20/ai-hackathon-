import { describe, expect, it } from "vitest";
import {
  simulateMonteCarlo,
  simulateMonteCarloArgs,
} from "../../../../../packages/tools/decision-compass";

const baseArgs = {
  variables: [
    {
      name: "revenue",
      distribution: "uniform" as const,
      params: { min: 100, max: 200 },
    },
  ],
  formula: "npv_sum" as const,
  nSimulations: 100,
  parameters_source: "user_provided" as const,
};

describe("decision compass Monte Carlo input contract", () => {
  it("rejects a negative normal standard deviation", () => {
    const result = simulateMonteCarloArgs.safeParse({
      ...baseArgs,
      variables: [{
        name: "revenue",
        distribution: "normal",
        params: { mean: 100, stddev: -5 },
      }],
    });

    expect(result.success).toBe(false);
  });

  it("rejects uniform bounds with no positive interval", () => {
    const result = simulateMonteCarloArgs.safeParse({
      ...baseArgs,
      variables: [{
        name: "revenue",
        distribution: "uniform",
        params: { min: 200, max: 100 },
      }],
    });

    expect(result.success).toBe(false);
  });

  it("rejects a triangular mode outside its bounds", () => {
    const result = simulateMonteCarloArgs.safeParse({
      ...baseArgs,
      variables: [{
        name: "revenue",
        distribution: "triangular",
        params: { min: 10, max: 20, mode: 21 },
      }],
    });

    expect(result.success).toBe(false);
  });

  it("rejects formulas the calculator cannot evaluate", () => {
    const result = simulateMonteCarloArgs.safeParse({
      ...baseArgs,
      formula: "weighted_score",
    });

    expect(result.success).toBe(false);
  });

  it("keeps seeded simulation finite and repeatable for valid inputs", () => {
    const args = simulateMonteCarloArgs.parse(baseArgs);
    const first = simulateMonteCarlo(args);
    const second = simulateMonteCarlo(args);

    const { computedAt: _firstTimestamp, ...firstResult } = first;
    const { computedAt: _secondTimestamp, ...secondResult } = second;
    expect(firstResult).toEqual(secondResult);
    expect(Number.isFinite(first.mean)).toBe(true);
    expect(first.mean).toBe(150.65);
    expect(first.median).toBe(150.92);
    expect(first.probPositive).toBe(1);
  });
});
