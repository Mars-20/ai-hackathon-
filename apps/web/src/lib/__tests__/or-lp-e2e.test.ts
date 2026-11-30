import { describe, expect, it } from "vitest";
import { confirmationDigest, problemSpecDigest } from "@ai-os/or-contracts";
import {
  buildLpReport,
  renderLpReportSummary,
  verifyReportFacts,
  verifySolveResult,
  type ModelVerificationPolicy,
  type SolveRequestLike,
} from "@ai-os/or-engine-core";

const LP_POLICY: ModelVerificationPolicy = {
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

function makeLpRequest(): SolveRequestLike {
  const spec = {
    schema_version: "or.problem-spec.v1",
    problem_id: "lp_e2e_01",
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
            value: 100,
            unit: "item",
            provenance: { source_type: "user_confirmed", source_ref: "src_ub1" },
          },
        },
        {
          id: "x_2",
          kind: "continuous",
          unit: "item",
          lower_bound: {
            id: "lb_2",
            value: 0,
            unit: "item",
            provenance: { source_type: "user_confirmed", source_ref: "src_lb2" },
          },
          upper_bound: {
            id: "ub_2",
            value: 100,
            unit: "item",
            provenance: { source_type: "user_confirmed", source_ref: "src_ub2" },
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
              value: 40,
              unit: "USD/item",
              provenance: { source_type: "user_confirmed", source_ref: "src_c1" },
            },
          },
          {
            variable_id: "x_2",
            coefficient: {
              id: "c_2",
              value: 30,
              unit: "USD/item",
              provenance: { source_type: "user_confirmed", source_ref: "src_c2" },
            },
          },
        ],
      },
      constraints: [
        {
          id: "labor",
          sense: "le",
          unit: "hour",
          terms: [
            {
              variable_id: "x_1",
              coefficient: {
                id: "l_1",
                value: 2,
                unit: "hour/item",
                provenance: { source_type: "user_confirmed", source_ref: "src_l1" },
              },
            },
            {
              variable_id: "x_2",
              coefficient: {
                id: "l_2",
                value: 1,
                unit: "hour/item",
                provenance: { source_type: "user_confirmed", source_ref: "src_l2" },
              },
            },
          ],
          rhs: {
            id: "rhs_labor",
            value: 100,
            unit: "hour",
            provenance: { source_type: "user_confirmed", source_ref: "src_rhs_labor" },
          },
        },
      ],
    },
  } as const;

  return {
    schema_version: "or.solve-request.v1",
    request_id: "req_lp_e2e_01",
    spec_digest: problemSpecDigest(spec),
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
      seed: 42,
    },
    confirmation: {
      digest: confirmationDigest({
        spec_digest: problemSpecDigest(spec),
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

describe("LP end-to-end report and fact verification", () => {
  it("builds typed LP report with grounded facts and bilingual rendering", () => {
    const request = makeLpRequest();
    const response = {
      schema_version: "or.solver-response.v1",
      request_id: request.request_id,
      model_key: "allocation_lp_default",
      model_version: "1.0.0",
      status: "OPTIMAL",
      duration_ms: 12,
      solution: {
        family: "allocation_lp",
        objective: 3000,
        variables: [
          { id: "x_1", value: 0 },
          { id: "x_2", value: 100 },
        ],
      },
    };
    const verified = verifySolveResult(request, response, LP_POLICY);
    expect(verified.kind).toBe("verified");
    const report = buildLpReport(request, verified);
    expect(report.schema_version).toBe("or.lp-report.v1");
    expect(report.facts.length).toBeGreaterThanOrEqual(4);
    expect(verifyReportFacts(report)).toEqual({ valid: true });

    const ar = renderLpReportSummary(report, "ar");
    const en = renderLpReportSummary(report, "en");
    expect(ar).toContain("3000");
    expect(en).toContain("3000");
    expect(ar).toContain("USD");
  });

  it("rejects ungrounded numbers in fact verification", () => {
    const request = makeLpRequest();
    const response = {
      schema_version: "or.solver-response.v1",
      request_id: request.request_id,
      model_key: "allocation_lp_default",
      model_version: "1.0.0",
      status: "OPTIMAL",
      duration_ms: 12,
      solution: {
        family: "allocation_lp",
        objective: 3000,
        variables: [
          { id: "x_1", value: 0 },
          { id: "x_2", value: 100 },
        ],
      },
    };
    const verified = verifySolveResult(request, response, LP_POLICY);
    const report = buildLpReport(request, verified);
    const tampered = {
      ...report,
      facts: [
        ...report.facts,
        {
          fact_id: "fake_fact",
          subject_id: "x_1",
          value: 999999,
          unit: "USD",
          source: "invented",
          comparator: "eq" as const,
          method: "solver_output" as const,
        },
      ],
    };
    expect(verifyReportFacts(tampered).valid).toBe(false);
  });
});
