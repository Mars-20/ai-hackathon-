import { describe, expect, it } from "vitest";
import { recordOutcomeAndComputeDrift } from "@/lib/or/outcomes/tracking";
import { OrError } from "@/lib/or/application/protocol";

describe("Task 13 outcome tracking and drift computation", () => {
  const validInput = {
    decision_id: "11111111-1111-4111-8111-111111111111",
    metric_name: "monthly_profit",
    predicted_value: 1000,
    observed_value: 920,
    predicted_unit: "USD",
    observed_unit: "USD",
    source: "erp_ledger_2026_11",
    observed_at: "2026-11-30T00:00:00Z",
  };

  it("computes drift for owner without auto-modifying models", () => {
    const drift = recordOutcomeAndComputeDrift({ role: "owner", input: validInput });
    expect(drift.absolute_error).toBe(-80);
    expect(drift.relative_error).toBeCloseTo(0.08, 6);
    expect(drift.auto_modified_model).toBe(false);
  });

  it("rejects non-owner roles and unit mismatches", () => {
    expect(() =>
      recordOutcomeAndComputeDrift({ role: "member", input: validInput }),
    ).toThrowError(OrError);

    expect(() =>
      recordOutcomeAndComputeDrift({
        role: "owner",
        input: { ...validInput, observed_unit: "EGP" },
      }),
    ).toThrowError(OrError);
  });
});
