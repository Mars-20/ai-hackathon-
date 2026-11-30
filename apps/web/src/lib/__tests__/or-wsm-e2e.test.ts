import { describe, expect, it } from "vitest";
import { confirmationDigest, problemSpecDigest } from "@ai-os/or-contracts";
import wsmFixture from "@ai-os/or-contracts/fixtures/mcda-wsm.valid.json";
import { verifySolveResult, type ModelVerificationPolicy } from "@ai-os/or-engine-core";

const WSM_POLICY: ModelVerificationPolicy = {
  family: "mcda_wsm",
  modelKey: "mcda_wsm_default",
  modelVersion: "1.0.0",
  solverProfileDigest: `sha256:${"b".repeat(64)}`,
  absoluteTolerance: 1e-8,
  relativeTolerance: 1e-9,
  integralityTolerance: 0,
  tieTolerance: 1e-8,
  maxMagnitude: 1_000_000_000,
  displayDecimals: 6,
  zeroObjectiveGapPolicy: "reject_nonzero_gap",
  wsmNormalizationVersion: "wsm-normalization.v1",
};

describe("Task 11 WSM MCDA end-to-end verification", () => {
  it("verifies valid WSM ranking without gap or OPTIMAL status", () => {
    const spec = { ...wsmFixture, scenarios: [] };
    const specDigest = problemSpecDigest(spec);
    const request = {
      schema_version: "or.solve-request.v1",
      request_id: "req_wsm_01",
      spec_digest: specDigest,
      model: {
        key: "mcda_wsm_default",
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
          spec_digest: specDigest,
          spec_version: 1,
          model_key: "mcda_wsm_default",
          model_version: "1.0.0",
          assumption_ids: ["assumption_independence"],
          scenario_ids: [],
        }),
        spec_version: 1,
        assumption_ids: ["assumption_independence"],
        scenario_ids: [],
      },
      problem_spec: spec,
    };

    // vendor_a: quality=8(0), cost=40(1), delivery=4(0) => 0*0.5 + 1*0.3 + 0*0.2 = 0.3
    // vendor_b: quality=9(1), cost=55(0), delivery=6(1) => 1*0.5 + 0*0.3 + 1*0.2 = 0.7
    const response = {
      schema_version: "or.solver-response.v1",
      request_id: "req_wsm_01",
      model_key: "mcda_wsm_default",
      model_version: "1.0.0",
      status: "FEASIBLE",
      duration_ms: 2,
      solution: {
        family: "mcda_wsm",
        ranked_alternatives: [
          { alternative_id: "vendor_b", score: 0.7, rank: 1 },
          { alternative_id: "vendor_a", score: 0.3, rank: 2 },
        ],
      },
    };

    const verified = verifySolveResult(request, response, WSM_POLICY);
    expect(verified.kind).toBe("verified");
  });
});
