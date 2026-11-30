import { describe, expect, it } from "vitest";
import { confirmationDigest, problemSpecDigest } from "@ai-os/or-contracts";
import {
  buildLpReport,
  evaluateAc5RelaxationGate,
  evaluateAc6SensitivityGate,
  renderLpReportSummary,
  verifyReportFacts,
  verifySolveResult,
  type ModelVerificationPolicy,
  type SolveRequestLike,
} from "@ai-os/or-engine-core";
import { getOrFeatureFlags, isOrFamilyEnabled } from "@/lib/or/feature-flags";
import { selectModelForFamily, type ModelRegistryEntry } from "@/lib/or/registry/models";
import { OrError } from "@/lib/or/application/protocol";
import { recordOutcomeAndComputeDrift } from "@/lib/or/outcomes/tracking";

const BASE_POLICY: ModelVerificationPolicy = {
  family: "allocation_lp",
  modelKey: "allocation_lp_default",
  modelVersion: "1.0.0",
  solverProfileDigest: `sha256:${"b".repeat(64)}`,
  absoluteTolerance: 1e-6,
  relativeTolerance: 1e-7,
  integralityTolerance: 0,
  tieTolerance: 1e-6,
  maxMagnitude: 1_000_000_000,
  displayDecimals: 4,
  zeroObjectiveGapPolicy: "reject_nonzero_gap",
};

function makeValidLpRequest(): SolveRequestLike {
  const spec = {
    schema_version: "or.problem-spec.v1",
    problem_id: "release_gate_lp_01",
    family: "allocation_lp",
    assumptions: [
      {
        id: "a_linear",
        code: "linear_relationship_assumed",
        provenance: { source_type: "user_confirmed", source_ref: "src_a1" },
      },
    ],
    scenarios: [],
    model: {
      variables: [
        {
          id: "x_1",
          kind: "continuous",
          unit: "item",
          lower_bound: {
            id: "lb_1",
            value: 0,
            unit: "item",
            provenance: { source_type: "user_confirmed", source_ref: "src_lb1" },
          },
          upper_bound: {
            id: "ub_1",
            value: 50,
            unit: "item",
            provenance: { source_type: "user_confirmed", source_ref: "src_ub1" },
          },
        },
      ],
      objective: {
        sense: "maximize",
        unit: "USD",
        terms: [
          {
            variable_id: "x_1",
            coefficient: {
              id: "c_1",
              value: 20,
              unit: "USD/item",
              provenance: { source_type: "user_confirmed", source_ref: "src_c1" },
            },
          },
        ],
      },
      constraints: [],
    },
  } as const;

  const digest = problemSpecDigest(spec);
  return {
    schema_version: "or.solve-request.v1",
    request_id: "req_release_gate_01",
    spec_digest: digest,
    model: {
      key: "allocation_lp_default",
      version: "1.0.0",
      solver_profile_digest: `sha256:${"b".repeat(64)}`,
    },
    limits: {
      deadline_ms: 5000,
      max_variables: 50,
      max_constraints: 100,
      max_magnitude: 1_000_000_000,
      seed: 7,
    },
    confirmation: {
      digest: confirmationDigest({
        spec_digest: digest,
        spec_version: 1,
        model_key: "allocation_lp_default",
        model_version: "1.0.0",
        assumption_ids: ["a_linear"],
        scenario_ids: [],
      }),
      spec_version: 1,
      assumption_ids: ["a_linear"],
      scenario_ids: [],
    },
    problem_spec: spec as unknown as SolveRequestLike["problem_spec"],
  };
}

describe("Task 14 OR release gates & canary readiness", () => {
  it("keeps all OR families disabled by default and isolates per-family gates", () => {
    const defaultFlags = getOrFeatureFlags({});
    expect(defaultFlags).toEqual({
      allocation_lp: false,
      portfolio_mip: false,
      mcda_wsm: false,
    });

    // Enabling LP does not open MIP or WSM
    const lpOnlyEnv = { OR_LP_ENABLED: "true" };
    expect(isOrFamilyEnabled("allocation_lp", lpOnlyEnv)).toBe(true);
    expect(isOrFamilyEnabled("portfolio_mip", lpOnlyEnv)).toBe(false);
    expect(isOrFamilyEnabled("mcda_wsm", lpOnlyEnv)).toBe(false);

    const entries: ModelRegistryEntry[] = [
      {
        model_key: "allocation_lp_default",
        model_version: "1.0.0",
        family: "allocation_lp",
        state: "active",
        selector_rule_version: "v1",
        golden_set_version: "golden-v1",
        golden_passed: true,
        reviewer_id: "rev-1",
        approved_by: "admin-1",
        known_restrictions: [],
      },
      {
        model_key: "portfolio_mip_default",
        model_version: "1.0.0",
        family: "portfolio_mip",
        state: "active",
        selector_rule_version: "v1",
        golden_set_version: "golden-v1",
        golden_passed: true,
        reviewer_id: "rev-1",
        approved_by: "admin-1",
        known_restrictions: [],
      },
    ];

    expect(
      selectModelForFamily({
        family: "allocation_lp",
        entries,
        flags: getOrFeatureFlags(lpOnlyEnv),
      }).model_key,
    ).toBe("allocation_lp_default");

    expect(() =>
      selectModelForFamily({
        family: "portfolio_mip",
        entries,
        flags: getOrFeatureFlags(lpOnlyEnv),
      }),
    ).toThrowError(OrError);
  });

  it("AC-2 fault injection: rejects 100% of tampered/invalid solver responses", () => {
    const req = makeValidLpRequest();

    const faults = [
      // Wrong objective value
      {
        schema_version: "or.solver-response.v1",
        request_id: req.request_id,
        model_key: "allocation_lp_default",
        model_version: "1.0.0",
        status: "OPTIMAL",
        duration_ms: 5,
        solution: {
          family: "allocation_lp",
          objective: 9999,
          variables: [{ id: "x_1", value: 50 }],
        },
      },
      // Bound violation
      {
        schema_version: "or.solver-response.v1",
        request_id: req.request_id,
        model_key: "allocation_lp_default",
        model_version: "1.0.0",
        status: "OPTIMAL",
        duration_ms: 5,
        solution: {
          family: "allocation_lp",
          objective: 1200,
          variables: [{ id: "x_1", value: 60 }],
        },
      },
      // Model version mismatch
      {
        schema_version: "or.solver-response.v1",
        request_id: req.request_id,
        model_key: "allocation_lp_default",
        model_version: "9.9.9",
        status: "OPTIMAL",
        duration_ms: 5,
        solution: {
          family: "allocation_lp",
          objective: 1000,
          variables: [{ id: "x_1", value: 50 }],
        },
      },
    ];

    for (const fault of faults) {
      expect(() => verifySolveResult(req, fault, BASE_POLICY)).toThrowError();
    }
  });

  it("AC-3 bilingual report scan: grounded numbers & units in ar/en, rejects ungrounded facts", () => {
    const req = makeValidLpRequest();
    const res = {
      schema_version: "or.solver-response.v1",
      request_id: req.request_id,
      model_key: "allocation_lp_default",
      model_version: "1.0.0",
      status: "OPTIMAL",
      duration_ms: 8,
      solution: {
        family: "allocation_lp",
        objective: 1000,
        variables: [{ id: "x_1", value: 50 }],
      },
    };
    const verified = verifySolveResult(req, res, BASE_POLICY);
    expect(verified.kind).toBe("verified");
    const report = buildLpReport(req, verified);
    expect(verifyReportFacts(report)).toEqual({ valid: true });

    const ar = renderLpReportSummary(report, "ar");
    const en = renderLpReportSummary(report, "en");
    expect(ar).toContain("1000");
    expect(ar).toContain("USD");
    expect(en).toContain("1000");
    expect(en).toContain("USD");

    const tamperedReport = {
      ...report,
      facts: [
        ...report.facts,
        {
          fact_id: "ungrounded",
          subject_id: "x_1",
          value: 424242,
          unit: "USD",
          source: "hallucinated",
          comparator: "eq" as const,
          method: "solver_output" as const,
        },
      ],
    };
    expect(verifyReportFacts(tamperedReport).valid).toBe(false);
  });

  it("enforces AC-5, AC-6, and no-auto-learning outcome invariant", () => {
    const ac6Blocked = evaluateAc6SensitivityGate([
      { input_id: "i1", decision_relevant: true, status: "unclassified" },
    ]);
    expect(ac6Blocked.recommendation_allowed).toBe(false);

    const ac5Blocked = evaluateAc5RelaxationGate({
      eligibleConstraintCount: 0,
      proposedRelaxations: [],
      ownerApprovedRevisedSpec: false,
    });
    expect(ac5Blocked.recommendation_allowed).toBe(false);

    const drift = recordOutcomeAndComputeDrift({
      role: "owner",
      input: {
        decision_id: "11111111-1111-4111-8111-111111111111",
        metric_name: "profit",
        predicted_value: 1000,
        observed_value: 950,
        predicted_unit: "USD",
        observed_unit: "USD",
        source: "erp_actuals",
        observed_at: "2026-11-30T00:00:00Z",
      },
    });
    expect(drift.auto_modified_model).toBe(false);
  });
});
