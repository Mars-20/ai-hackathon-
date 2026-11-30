import { describe, expect, it } from "vitest";
import lpFixture from "@ai-os/or-contracts/fixtures/allocation-lp.valid.json";
import type { AllocationLpProblemSpec } from "@ai-os/or-contracts";
import {
  evaluateAc5RelaxationGate,
  evaluateAc6SensitivityGate,
  resolveScenarioSpec,
} from "@ai-os/or-engine-core";

describe("Task 12 scenarios, AC-5 relaxation, and AC-6 sensitivity gates", () => {
  it("resolves optimistic scenario independently with deterministic diff and zero Monte Carlo", () => {
    const resolved = resolveScenarioSpec(
      lpFixture as unknown as AllocationLpProblemSpec,
      "scenario_optimistic",
    );
    expect(resolved.kind).toBe("optimistic");
    expect(resolved.resolved_spec.scenarios).toHaveLength(0);
    expect(resolved.diff).toEqual([
      {
        input_id: "profit_bread",
        base_value: 100,
        scenario_value: 115,
        unit: "EGP/item",
        source_ref: "src_owner_01",
      },
    ]);
  });

  it("blocks AC-6 recommendation when unclassified or fewer than 3 inputs are analyzed", () => {
    const missing = evaluateAc6SensitivityGate([
      { input_id: "c_1", decision_relevant: true, status: "unclassified" },
      {
        input_id: "c_2",
        decision_relevant: true,
        status: "uncertainty_range",
        min_value: 1,
        max_value: 5,
        unit: "USD",
        max_abs_objective_delta: 20,
        flip_detected: false,
      },
    ]);
    expect(missing.ac6_satisfied).toBe(false);
    expect(missing.recommendation_allowed).toBe(false);
    expect(missing.next_question_input_id).toBe("c_1");

    const fewerThan3 = evaluateAc6SensitivityGate([
      {
        input_id: "c_1",
        decision_relevant: true,
        status: "uncertainty_range",
        min_value: 1,
        max_value: 5,
        unit: "USD",
        max_abs_objective_delta: 10,
        flip_detected: false,
      },
      {
        input_id: "c_2",
        decision_relevant: true,
        status: "owner_fixed_excluded",
        source: "contract_v1",
        reason: "fixed price",
      },
    ]);
    expect(fewerThan3.ac6_satisfied).toBe(false);
    expect(fewerThan3.recommendation_allowed).toBe(false);
    expect(fewerThan3.reason).toBe("fewer_than_3_sensitivity_inputs");

    const full = evaluateAc6SensitivityGate([
      { input_id: "a", decision_relevant: true, status: "uncertainty_range", min_value: 1, max_value: 2, unit: "USD", max_abs_objective_delta: 5, flip_detected: false },
      { input_id: "b", decision_relevant: true, status: "uncertainty_range", min_value: 1, max_value: 2, unit: "USD", max_abs_objective_delta: 50, flip_detected: true },
      { input_id: "c", decision_relevant: true, status: "uncertainty_range", min_value: 1, max_value: 2, unit: "USD", max_abs_objective_delta: 30, flip_detected: false },
      { input_id: "d", decision_relevant: true, status: "uncertainty_range", min_value: 1, max_value: 2, unit: "USD", max_abs_objective_delta: 10, flip_detected: false },
    ]);
    expect(full.ac6_satisfied).toBe(true);
    expect(full.recommendation_allowed).toBe(true);
    expect(full.top_three.map((t) => t.input_id)).toEqual(["b", "c", "d"]);
  });

  it("blocks AC-5 when no eligible relaxation weights exist and requires owner approval", () => {
    const blocked = evaluateAc5RelaxationGate({
      eligibleConstraintCount: 0,
      proposedRelaxations: [],
      ownerApprovedRevisedSpec: false,
    });
    expect(blocked.ac5_satisfied).toBe(false);
    expect(blocked.recommendation_allowed).toBe(false);

    const pendingApproval = evaluateAc5RelaxationGate({
      eligibleConstraintCount: 1,
      proposedRelaxations: [{ constraint_id: "min_demand", slack: 5 }],
      ownerApprovedRevisedSpec: false,
    });
    expect(pendingApproval.ac5_satisfied).toBe(true);
    expect(pendingApproval.requires_owner_approval).toBe(true);
    expect(pendingApproval.recommendation_allowed).toBe(false);
  });
});
