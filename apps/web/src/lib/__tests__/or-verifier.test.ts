import { describe, expect, it } from "vitest";
import fc from "fast-check";
import allocationLp from "@ai-os/or-contracts/fixtures/allocation-lp.valid.json";
import mcdaWsm from "@ai-os/or-contracts/fixtures/mcda-wsm.valid.json";
import portfolioMip from "@ai-os/or-contracts/fixtures/portfolio-mip.valid.json";
import solveRequestFixture from "@ai-os/or-contracts/fixtures/solve-request.valid.json";
import solverResponseFixture from "@ai-os/or-contracts/fixtures/solver-response.valid.json";
import { confirmationDigest, problemSpecDigest } from "@/lib/or/contracts";
import {
  verifySolveResult,
  VerificationError,
  type ModelVerificationPolicy,
  type SolveRequestLike,
} from "@/lib/or/verify";

const PROFILE_DIGEST = "sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc";
const basePolicy = {
  absoluteTolerance: 1e-8,
  relativeTolerance: 1e-9,
  integralityTolerance: 1e-7,
  tieTolerance: 1e-8,
  maxMagnitude: 1e12,
  displayDecimals: 6,
  zeroObjectiveGapPolicy: "absolute",
} as const;

function makeRequest(
  spec: unknown,
  modelKey: string,
  scenarioIds?: string[],
): SolveRequestLike {
  const request = structuredClone(solveRequestFixture) as unknown as Record<string, unknown>;
  const problemSpec = structuredClone(spec) as Record<string, unknown>;
  request.problem_spec = problemSpec;
  request.spec_digest = problemSpecDigest(problemSpec);
  request.model = { key: modelKey, version: "1.0.0", solver_profile_digest: PROFILE_DIGEST };
  const assumptions = problemSpec.assumptions as Array<{ id: string }>;
  const scenarios = problemSpec.scenarios as Array<{ id: string }>;
  const confirmation = request.confirmation as Record<string, unknown>;
  confirmation.assumption_ids = assumptions.map((item) => item.id);
  confirmation.scenario_ids = scenarioIds ?? scenarios.map((item) => item.id);
  const confirmationInput = {
    spec_digest: request.spec_digest as string,
    spec_version: confirmation.spec_version as number,
    model_key: modelKey,
    model_version: "1.0.0",
    assumption_ids: confirmation.assumption_ids as string[],
    scenario_ids: confirmation.scenario_ids as string[],
  };
  confirmation.digest = confirmationDigest(confirmationInput);
  return request as unknown as SolveRequestLike;
}

function rebindRequestDigests(request: SolveRequestLike, modelKey: string): void {
  const mutable = request as unknown as Record<string, unknown>;
  mutable.spec_digest = problemSpecDigest(request.problem_spec);
  const confirmation = mutable.confirmation as Record<string, unknown>;
  confirmation.digest = confirmationDigest({
    spec_digest: mutable.spec_digest as string,
    spec_version: confirmation.spec_version as number,
    model_key: modelKey,
    model_version: request.model.version,
    assumption_ids: confirmation.assumption_ids as string[],
    scenario_ids: confirmation.scenario_ids as string[],
  });
}

function lpCase(): { request: SolveRequestLike; response: Record<string, unknown>; policy: ModelVerificationPolicy } {
  const spec = structuredClone(allocationLp) as Record<string, unknown>;
  spec.scenarios = [];
  const model = spec.model as { variables: Array<Record<string, unknown>> };
  const variable = model.variables[0]!;
  variable.lower_bound = {
    id: "bread_min",
    value: 0,
    unit: "item",
    provenance: { source_type: "user_confirmed", source_ref: "src_owner_01" },
  };
  variable.upper_bound = {
    id: "bread_max",
    value: 20,
    unit: "item",
    provenance: { source_type: "user_confirmed", source_ref: "src_owner_01" },
  };
  const request = makeRequest(spec, "allocation_lp_default");
  const response = structuredClone(solverResponseFixture) as Record<string, unknown>;
  response.request_id = request.request_id;
  response.solution = {
    family: "allocation_lp",
    objective: 1000,
    variables: [{ id: "bread", value: 10 }, { id: "cake", value: 0 }],
  };
  const policy: ModelVerificationPolicy = {
    ...basePolicy,
    family: "allocation_lp",
    modelKey: "allocation_lp_default",
    modelVersion: "1.0.0",
    solverProfileDigest: PROFILE_DIGEST,
  };
  return { request, response, policy };
}

function mipCase(): { request: SolveRequestLike; response: Record<string, unknown>; policy: ModelVerificationPolicy } {
  const request = makeRequest(portfolioMip, "portfolio_mip_default");
  const response = {
    schema_version: "or.solver-response.v1",
    request_id: request.request_id,
    model_key: "portfolio_mip_default",
    model_version: "1.0.0",
    status: "OPTIMAL",
    duration_ms: 12,
    incumbent_objective: 195,
    best_bound: 195,
    gap: 0,
    solution: {
      family: "portfolio_mip",
      objective: 195,
      selected_alternative_ids: ["project_a", "project_c"],
    },
  };
  const policy: ModelVerificationPolicy = {
    ...basePolicy,
    family: "portfolio_mip",
    modelKey: "portfolio_mip_default",
    modelVersion: "1.0.0",
    solverProfileDigest: PROFILE_DIGEST,
  };
  return { request, response, policy };
}

function wsmCase(): { request: SolveRequestLike; response: Record<string, unknown>; policy: ModelVerificationPolicy } {
  const spec = structuredClone(mcdaWsm) as Record<string, unknown>;
  spec.scenarios = [];
  const request = makeRequest(spec, "mcda_wsm_default", []);
  const response = {
    schema_version: "or.solver-response.v1",
    request_id: request.request_id,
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
  const policy: ModelVerificationPolicy = {
    ...basePolicy,
    family: "mcda_wsm",
    modelKey: "mcda_wsm_default",
    modelVersion: "1.0.0",
    solverProfileDigest: PROFILE_DIGEST,
    wsmNormalizationVersion: "wsm-normalization.v1",
  };
  return { request, response, policy };
}

describe("independent OR solution verifier", () => {
  it("recomputes LP feasibility and objective, and separates solver optimality claims", () => {
    const { request, response, policy } = lpCase();
    const result = verifySolveResult(request, response, policy);
    expect(result.kind).toBe("verified");
    if (result.kind === "verified") {
      expect(result.solution.feasibility).toBe("verified");
      expect(result.solution.optimality).toMatchObject({ statement: "solver_claim_only", relativeGap: 0 });
      expect(result.solution.display).toEqual({ objective: 1000, variables: [{ id: "bread", value: 10 }, { id: "cake", value: 0 }] });
      expect(result.solution.runScope).toEqual({ kind: "base" });
    }
  });

  it("verifies MIP selection, dependency, resource use, and objective from the spec", () => {
    const { request, response, policy } = mipCase();
    const result = verifySolveResult(request, response, policy);
    expect(result.kind).toBe("verified");
    if (result.kind === "verified") expect(result.solution.display).toEqual({ objective: 195, selected_alternative_ids: ["project_a", "project_c"] });
  });

  it("recomputes all WSM normalized scores, ranks, and stable order using the named policy", () => {
    const { request, response, policy } = wsmCase();
    const result = verifySolveResult(request, response, policy);
    expect(result.kind).toBe("verified");
    if (result.kind === "verified") {
      expect(result.solution.display).toEqual({
        ranked_alternatives: [
          { alternative_id: "vendor_b", score: 0.7, rank: 1 },
          { alternative_id: "vendor_a", score: 0.3, rank: 2 },
        ],
      });
      expect(result.solution.optimality.statement).toBe("not_applicable");
    }
  });

  it("applies the declared range and ratio normalization formulas", () => {
    const range = wsmCase();
    const rangeSpec = range.request.problem_spec as typeof mcdaWsm;
    for (const criterion of (rangeSpec.model as { criteria: Array<{ normalization: string }> }).criteria) criterion.normalization = "range";
    rebindRequestDigests(range.request, "mcda_wsm_default");
    (range.response.solution as { ranked_alternatives: unknown[] }).ranked_alternatives = [
      { alternative_id: "vendor_b", score: 0.6909090909, rank: 1 },
      { alternative_id: "vendor_a", score: 0.6545454545, rank: 2 },
    ];
    expect(verifySolveResult(range.request, range.response, range.policy).kind).toBe("verified");

    const ratio = wsmCase();
    const ratioSpec = ratio.request.problem_spec as typeof mcdaWsm;
    for (const criterion of (ratioSpec.model as { criteria: Array<{ normalization: string }> }).criteria) criterion.normalization = "ratio";
    rebindRequestDigests(ratio.request, "mcda_wsm_default");
    (ratio.response.solution as { ranked_alternatives: unknown[] }).ranked_alternatives = [
      { alternative_id: "vendor_b", score: 0.9181818182, rank: 1 },
      { alternative_id: "vendor_a", score: 0.8777777778, rank: 2 },
    ];
    expect(verifySolveResult(ratio.request, ratio.response, ratio.policy).kind).toBe("verified");
  });

  it("accepts exact WSM range endpoints and rejects a value strictly outside a declared bound", () => {
    const { request, response, policy } = wsmCase();
    const spec = request.problem_spec as typeof mcdaWsm;
    const model = spec.model as {
      constant_criterion_policy: string;
      criteria: Array<{ id: string; normalization: string }>;
      alternatives: Array<{ id: string; scores: Array<{ criterion_id: string; value: number | null }> }>;
    };
    model.constant_criterion_policy = "equal_score";
    model.criteria.find((criterion) => criterion.id === "quality")!.normalization = "range";
    for (const alternative of model.alternatives) {
      alternative.scores.find((score) => score.criterion_id === "quality")!.value = alternative.id === "vendor_a" ? 0 : 10;
      alternative.scores.find((score) => score.criterion_id === "cost")!.value = 40;
      alternative.scores.find((score) => score.criterion_id === "delivery")!.value = 4;
    }
    rebindRequestDigests(request, "mcda_wsm_default");
    (response.solution as { ranked_alternatives: unknown[] }).ranked_alternatives = [
      { alternative_id: "vendor_b", score: 1, rank: 1 },
      { alternative_id: "vendor_a", score: 0.5, rank: 2 },
    ];
    expect(verifySolveResult(request, response, policy).kind).toBe("verified");

    model.alternatives.find((alternative) => alternative.id === "vendor_a")!.scores.find((score) => score.criterion_id === "quality")!.value = -1e-12;
    rebindRequestDigests(request, "mcda_wsm_default");
    expect(() => verifySolveResult(request, response, policy)).toThrowError(/criterion_outside_bounds/);
  });

  it("returns only a typed no-solution state for valid failure statuses", () => {
    const { request, response, policy } = lpCase();
    delete response.solution;
    response.status = "UNBOUNDED";
    delete response.incumbent_objective;
    delete response.best_bound;
    delete response.gap;
    expect(verifySolveResult(request, response, policy)).toMatchObject({ kind: "no_solution", solverStatus: "UNBOUNDED" });
  });

  it("rejects incumbent and numeric gap metadata on no-solution responses", () => {
    const { request, response, policy } = lpCase();
    delete response.solution;
    response.status = "INFEASIBLE";
    response.incumbent_objective = 100;
    response.best_bound = 100;
    response.gap = 0;
    expect(() => verifySolveResult(request, response, policy)).toThrowError(/no_solution_metadata_invalid/);
  });

  it("keeps a timeout best bound explicitly solver-claimed when no incumbent exists", () => {
    const { request, response, policy } = lpCase();
    delete response.solution;
    response.status = "TIMEOUT_NO_SOLUTION";
    delete response.incumbent_objective;
    response.best_bound = 1000;
    response.gap = null;
    expect(verifySolveResult(request, response, policy)).toMatchObject({
      kind: "no_solution",
      optimality: { bestBound: 1000, statement: "solver_claim_only" },
    });
  });

  it("rejects every declared fault-injection vector", () => {
    const faults: Array<{ name: string; apply: (request: unknown, response: Record<string, unknown>) => void }> = [
      { name: "missing variable ID", apply: (_request, response) => { (response.solution as { variables: unknown[] }).variables = []; } },
      { name: "extra variable ID", apply: (_request, response) => { (response.solution as { variables: unknown[] }).variables.push({ id: "ghost", value: 0 }); } },
      { name: "duplicate variable ID", apply: (_request, response) => { (response.solution as { variables: unknown[] }).variables.push({ id: "bread", value: 10 }); } },
      { name: "NaN", apply: (_request, response) => { (response.solution as { variables: Array<{ value: number }> }).variables[0]!.value = Number.NaN; } },
      { name: "Infinity", apply: (_request, response) => { (response.solution as { variables: Array<{ value: number }> }).variables[0]!.value = Number.POSITIVE_INFINITY; } },
      { name: "magnitude overflow", apply: (_request, response) => { (response.solution as { variables: Array<{ value: number }> }).variables[0]!.value = 1e13; } },
      { name: "bound violation", apply: (_request, response) => { (response.solution as { variables: Array<{ value: number }> }).variables[0]!.value = 25; } },
      { name: "infeasible constraint", apply: (request) => {
        const typed = request as SolveRequestLike;
        const lp = typed.problem_spec as typeof allocationLp;
        (lp.model as { constraints: Array<{ rhs: { value: number } }> }).constraints[0]!.rhs.value = 1;
        rebindRequestDigests(typed, "allocation_lp_default");
      } },
      { name: "wrong objective", apply: (_request, response) => { (response.solution as { objective: number }).objective = 1001; } },
      { name: "bad bound", apply: (_request, response) => { response.best_bound = 999; } },
      { name: "bad gap", apply: (_request, response) => { response.gap = 0.2; } },
      { name: "wrong spec digest", apply: (request) => { (request as { spec_digest: string }).spec_digest = `sha256:${"0".repeat(64)}`; } },
      { name: "wrong confirmed scenario", apply: (request) => {
        const typed = request as SolveRequestLike;
        typed.confirmation.scenario_ids[0] = "scenario_forged";
        rebindRequestDigests(typed, "allocation_lp_default");
      } },
      { name: "wrong profile digest", apply: (request) => { ((request as { model: { solver_profile_digest: string } }).model).solver_profile_digest = `sha256:${"1".repeat(64)}`; } },
    ];

    for (const fault of faults) {
      const { request, response, policy } = lpCase();
      fault.apply(request, response);
      expect(() => verifySolveResult(request, response, policy), fault.name).toThrow(VerificationError);
    }

    const mip = mipCase();
    (mip.response.solution as { selected_alternative_ids: string[] }).selected_alternative_ids = ["project_a", "project_b"];
    expect(() => verifySolveResult(mip.request, mip.response, mip.policy), "binary/resource infeasibility").toThrow(VerificationError);
    (mip.response.solution as { selected_alternative_ids: string[] }).selected_alternative_ids = ["project_c"];
    expect(() => verifySolveResult(mip.request, mip.response, mip.policy), "missing required binary dependency").toThrow(VerificationError);

    const duplicateBinary = mipCase();
    (duplicateBinary.response.solution as { selected_alternative_ids: string[] }).selected_alternative_ids = ["project_a", "project_a"];
    expect(() => verifySolveResult(duplicateBinary.request, duplicateBinary.response, duplicateBinary.policy), "duplicate binary ID").toThrow(VerificationError);

    const fractionalBinary = mipCase();
    (fractionalBinary.response.solution as Record<string, unknown>).variables = [{ id: "project_a", value: 0.5 }];
    expect(() => verifySolveResult(fractionalBinary.request, fractionalBinary.response, fractionalBinary.policy), "fractional binary field").toThrow(VerificationError);

    const wsm = wsmCase();
    (wsm.response.solution as { ranked_alternatives: unknown[] }).ranked_alternatives.reverse();
    expect(() => verifySolveResult(wsm.request, wsm.response, wsm.policy), "wrong WSM order").toThrow(VerificationError);

    const looseOptimalBound = lpCase();
    looseOptimalBound.response.best_bound = 1001;
    delete looseOptimalBound.response.gap;
    expect(() => verifySolveResult(looseOptimalBound.request, looseOptimalBound.response, looseOptimalBound.policy), "OPTIMAL with a loose bound").toThrow(VerificationError);
  });

  it("rejects display rounding that would violate a variable bound", () => {
    const { request, response, policy: base } = lpCase();
    const policy: ModelVerificationPolicy = { ...base, displayDecimals: 2 };
    const lpSpec = request.problem_spec as typeof allocationLp;
    const variable = (lpSpec.model as { variables: Array<Record<string, unknown>> }).variables[0]!;
    variable.lower_bound = {
      id: "bread_min",
      value: 10.004,
      unit: "item",
      provenance: { source_type: "user_confirmed", source_ref: "src_owner_01" },
    };
    ((response.solution as { variables: Array<{ value: number }> }).variables[0]!).value = 10.004;
    (response.solution as { objective: number }).objective = 1000.4;
    rebindRequestDigests(request, "allocation_lp_default");
    expect(() => verifySolveResult(request, response, policy)).toThrowError(/rounding/);
  });

  it("rejects LP display rounding that materially changes the recomputed objective", () => {
    const { request, response, policy } = lpCase();
    const lpSpec = request.problem_spec as typeof allocationLp;
    const objective = (lpSpec.model as { objective: { terms: Array<{ variable_id: string; coefficient: { value: number } }> } }).objective;
    objective.terms.find((term) => term.variable_id === "bread")!.coefficient.value = 1e12;
    ((response.solution as { variables: Array<{ id: string; value: number }> }).variables.find((item) => item.id === "bread")!).value = 9e-9;
    (response.solution as { objective: number }).objective = 9000;
    response.incumbent_objective = 9000;
    response.best_bound = 9000;
    response.gap = 0;
    rebindRequestDigests(request, "allocation_lp_default");
    expect(() => verifySolveResult(request, response, policy)).toThrowError(/rounding_changes_objective/);
  });

  it("rejects MIP objective presentation rounding outside the trusted tolerance", () => {
    const { request, response, policy: base } = mipCase();
    const policy: ModelVerificationPolicy = { ...base, displayDecimals: 2 };
    const spec = request.problem_spec as typeof portfolioMip;
    const alternatives = (spec.model as { alternatives: Array<{ id: string; objective_contribution: { value: number } }> }).alternatives;
    alternatives.find((item) => item.id === "project_a")!.objective_contribution.value = 9e-6;
    alternatives.find((item) => item.id === "project_b")!.objective_contribution.value = 0;
    alternatives.find((item) => item.id === "project_c")!.objective_contribution.value = 0;
    (response.solution as { objective: number; selected_alternative_ids: string[] }).objective = 9e-6;
    (response.solution as { selected_alternative_ids: string[] }).selected_alternative_ids = ["project_a"];
    response.incumbent_objective = 9e-6;
    response.best_bound = 9e-6;
    response.gap = 0;
    rebindRequestDigests(request, "portfolio_mip_default");
    expect(() => verifySolveResult(request, response, policy)).toThrowError(/rounding_changes_objective/);
  });

  it("rejects WSM gap/optimal claims and unsupported or undefined normalization policies", () => {
    const { request, response, policy } = wsmCase();
    response.status = "OPTIMAL";
    expect(() => verifySolveResult(request, response, policy)).toThrow(VerificationError);

    const withGap = wsmCase();
    withGap.response.gap = 0;
    expect(() => verifySolveResult(withGap.request, withGap.response, withGap.policy)).toThrow(VerificationError);

    const unsupported = wsmCase();
    (unsupported.policy as unknown as { wsmNormalizationVersion: string }).wsmNormalizationVersion = "wsm-normalization.v2";
    expect(() => verifySolveResult(unsupported.request, unsupported.response, unsupported.policy)).toThrow(VerificationError);

    const invalidFailureStatus = wsmCase();
    invalidFailureStatus.response.status = "INFEASIBLE";
    delete invalidFailureStatus.response.solution;
    expect(() => verifySolveResult(invalidFailureStatus.request, invalidFailureStatus.response, invalidFailureStatus.policy)).toThrowError(/wsm_solver_metadata_forbidden/);

    const invalidRatio = wsmCase();
    const spec = invalidRatio.request.problem_spec as typeof mcdaWsm;
    const criterion = (spec.model as { criteria: Array<Record<string, unknown>> }).criteria[0]!;
    criterion.normalization = "ratio";
    const ratioValues = [0, 10];
    for (const [index, alternative] of (spec.model as { alternatives: Array<{ scores: Array<{ criterion_id: string; value: number | null }> }> }).alternatives.entries()) {
      const score = alternative.scores.find((item) => item.criterion_id === criterion.id)!;
      score.value = ratioValues[index]!;
    }
    rebindRequestDigests(invalidRatio.request, "mcda_wsm_default");
    expect(() => verifySolveResult(invalidRatio.request, invalidRatio.response, invalidRatio.policy)).toThrow(VerificationError);
  });

  it("fails closed when scenario overrides or scenario IDs are present without an effective-scenario protocol", () => {
    const baseline = lpCase();
    const scenarioRequest = makeRequest(allocationLp, "allocation_lp_default", []);
    expect(() => verifySolveResult(scenarioRequest, baseline.response, baseline.policy)).toThrowError(/scenario_resolution_required/);

    const selectedScenarioRequest = makeRequest(allocationLp, "allocation_lp_default", ["scenario_optimistic"]);
    expect(() => verifySolveResult(selectedScenarioRequest, baseline.response, baseline.policy)).toThrowError(/scenario_resolution_required/);
  });

  it("uses deterministic competition ranks for a WSM tie set", () => {
    const { request, response, policy } = wsmCase();
    const spec = request.problem_spec as typeof mcdaWsm;
    (spec.model as { constant_criterion_policy: string }).constant_criterion_policy = "equal_score";
    for (const alternative of (spec.model as { alternatives: Array<{ scores: Array<{ criterion_id: string; value: number | null }> }> }).alternatives) {
      for (const score of alternative.scores) {
        score.value = score.criterion_id === "quality" ? 8 : score.criterion_id === "cost" ? 40 : 4;
      }
    }
    rebindRequestDigests(request, "mcda_wsm_default");
    (response.solution as { ranked_alternatives: unknown[] }).ranked_alternatives = [
      { alternative_id: "vendor_a", score: 1, rank: 1 },
      { alternative_id: "vendor_b", score: 1, rank: 1 },
    ];
    const result = verifySolveResult(request, response, policy);
    expect(result.kind).toBe("verified");
    if (result.kind === "verified") {
      expect(result.solution.display).toEqual({ ranked_alternatives: [
        { alternative_id: "vendor_a", score: 1, rank: 1 },
        { alternative_id: "vendor_b", score: 1, rank: 1 },
      ] });
    }
  });

  it("orders unequal but tolerance-tied WSM scores by codepoint ID", () => {
    const { request, response, policy } = wsmCase();
    const spec = request.problem_spec as typeof mcdaWsm;
    const model = spec.model as {
      constant_criterion_policy: string;
      criteria: Array<{ id: string; normalization: string }>;
      alternatives: Array<{ id: string; scores: Array<{ criterion_id: string; value: number | null }> }>;
    };
    model.constant_criterion_policy = "equal_score";
    model.criteria.find((criterion) => criterion.id === "quality")!.normalization = "range";
    const a = model.alternatives.find((alternative) => alternative.id === "vendor_a")!;
    const b = model.alternatives.find((alternative) => alternative.id === "vendor_b")!;
    a.id = "vendor_A";
    b.id = "vendor_a";
    for (const [alternative, quality] of [[a, 8], [b, 8.0000001]] as const) {
      alternative.scores.find((score) => score.criterion_id === "quality")!.value = quality;
      alternative.scores.find((score) => score.criterion_id === "cost")!.value = 40;
      alternative.scores.find((score) => score.criterion_id === "delivery")!.value = 4;
    }
    rebindRequestDigests(request, "mcda_wsm_default");
    (response.solution as { ranked_alternatives: unknown[] }).ranked_alternatives = [
      { alternative_id: "vendor_A", score: 0.9, rank: 1 },
      { alternative_id: "vendor_a", score: 0.900000005, rank: 1 },
    ];
    const result = verifySolveResult(request, response, policy);
    expect(result.kind).toBe("verified");
    if (result.kind === "verified") {
      expect(result.solution.verifiedValues).toMatchObject({ ranked_alternatives: [
        { alternative_id: "vendor_A", rank: 1 },
        { alternative_id: "vendor_a", rank: 1 },
      ] });
      expect(result.solution.display).toEqual({ ranked_alternatives: [
        { alternative_id: "vendor_A", score: 0.9, rank: 1 },
        { alternative_id: "vendor_a", score: 0.9, rank: 1 },
      ] });
    }
  });

  it("rejects WSM presentation rounding that changes the ranking", () => {
    const { request, response, policy } = wsmCase();
    const spec = request.problem_spec as typeof mcdaWsm;
    const criteria = (spec.model as { criteria: Array<{ id: string; normalization: string }> }).criteria;
    criteria.find((criterion) => criterion.id === "quality")!.normalization = "range";
    (spec.model as { constant_criterion_policy: string }).constant_criterion_policy = "equal_score";
    const alternatives = (spec.model as { alternatives: Array<{ id: string; scores: Array<{ criterion_id: string; value: number | null }> }> }).alternatives;
    const vendorB = alternatives.find((alternative) => alternative.id === "vendor_b")!;
    vendorB.scores.find((score) => score.criterion_id === "quality")!.value = 8.00001;
    vendorB.scores.find((score) => score.criterion_id === "cost")!.value = 40;
    vendorB.scores.find((score) => score.criterion_id === "delivery")!.value = 4;
    rebindRequestDigests(request, "mcda_wsm_default");
    (response.solution as { ranked_alternatives: unknown[] }).ranked_alternatives = [
      { alternative_id: "vendor_b", score: 0.9000005, rank: 1 },
      { alternative_id: "vendor_a", score: 0.9, rank: 2 },
    ];
    expect(() => verifySolveResult(request, response, policy)).toThrowError(/rounding_changes_wsm_rank/);
  });

  it("does not classify a large-offset, small-span criterion as constant", () => {
    const { request, response, policy } = wsmCase();
    const spec = request.problem_spec as typeof mcdaWsm;
    const model = spec.model as {
      constant_criterion_policy: string;
      criteria: Array<{ id: string; lower_bound?: { value: number }; upper_bound?: { value: number } }>;
      alternatives: Array<{ id: string; scores: Array<{ criterion_id: string; value: number | null }> }>;
    };
    model.constant_criterion_policy = "equal_score";
    model.criteria.find((criterion) => criterion.id === "quality")!.upper_bound!.value = 2e9;
    for (const alternative of model.alternatives) {
      alternative.scores.find((score) => score.criterion_id === "quality")!.value = alternative.id === "vendor_a" ? 1e9 : 1e9 + 0.5;
      alternative.scores.find((score) => score.criterion_id === "cost")!.value = 40;
      alternative.scores.find((score) => score.criterion_id === "delivery")!.value = 4;
    }
    rebindRequestDigests(request, "mcda_wsm_default");
    (response.solution as { ranked_alternatives: unknown[] }).ranked_alternatives = [
      { alternative_id: "vendor_b", score: 1, rank: 1 },
      { alternative_id: "vendor_a", score: 0.5, rank: 2 },
    ];
    const result = verifySolveResult(request, response, policy);
    expect(result.kind).toBe("verified");
  });

  it("rejects arbitrary objective mutations beyond tolerance (property test)", () => {
    fc.assert(
      fc.property(fc.double({ min: 0.01, max: 1_000_000, noNaN: true, noDefaultInfinity: true }), (delta) => {
        const { request, response, policy } = lpCase();
        (response.solution as { objective: number }).objective = 1000 + delta;
        expect(() => verifySolveResult(request, response, policy)).toThrow(VerificationError);
      }),
      { numRuns: 100 },
    );
  });

  it("repeats all three family goldens deterministically", () => {
    for (const makeCase of [lpCase, mipCase, wsmCase]) {
      const first = makeCase();
      const expected = verifySolveResult(first.request, first.response, first.policy);
      for (let repeat = 0; repeat < 20; repeat += 1) {
        const current = makeCase();
        expect(verifySolveResult(current.request, current.response, current.policy)).toEqual(expected);
      }
    }
  });
});
