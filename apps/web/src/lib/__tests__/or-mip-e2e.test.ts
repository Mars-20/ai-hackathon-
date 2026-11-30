import { describe, expect, it } from "vitest";
import { confirmationDigest, problemSpecDigest } from "@ai-os/or-contracts";
import mipFixture from "@ai-os/or-contracts/fixtures/portfolio-mip.valid.json";
import { verifySolveResult, type ModelVerificationPolicy } from "@ai-os/or-engine-core";

const MIP_POLICY: ModelVerificationPolicy = {
  family: "portfolio_mip",
  modelKey: "portfolio_mip_default",
  modelVersion: "1.0.0",
  solverProfileDigest: `sha256:${"b".repeat(64)}`,
  absoluteTolerance: 1e-6,
  relativeTolerance: 1e-7,
  integralityTolerance: 1e-7,
  tieTolerance: 1e-6,
  maxMagnitude: 1_000_000_000,
  displayDecimals: 4,
  zeroObjectiveGapPolicy: "reject_nonzero_gap",
};

describe("Task 10 MIP portfolio end-to-end verification", () => {
  it("verifies valid portfolio MIP optimal solution with dependencies", () => {
    const spec = { ...mipFixture, scenarios: [] };
    const specDigest = problemSpecDigest(spec);
    const request = {
      schema_version: "or.solve-request.v1",
      request_id: "req_mip_01",
      spec_digest: specDigest,
      model: {
        key: "portfolio_mip_default",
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
          model_key: "portfolio_mip_default",
          model_version: "1.0.0",
          assumption_ids: ["assumption_set_complete"],
          scenario_ids: [],
        }),
        spec_version: 1,
        assumption_ids: ["assumption_set_complete"],
        scenario_ids: [],
      },
      problem_spec: spec,
    };

    const response = {
      schema_version: "or.solver-response.v1",
      request_id: "req_mip_01",
      model_key: "portfolio_mip_default",
      model_version: "1.0.0",
      status: "OPTIMAL",
      duration_ms: 15,
      incumbent_objective: 195,
      best_bound: 195,
      gap: 0,
      solution: {
        family: "portfolio_mip",
        objective: 195,
        selected_alternative_ids: ["project_a", "project_c"],
      },
    };

    const verified = verifySolveResult(request, response, MIP_POLICY);
    expect(verified.kind).toBe("verified");
    if (verified.kind === "verified") {
      expect(verified.solution.solverStatus).toBe("OPTIMAL");
    }
  });
});
