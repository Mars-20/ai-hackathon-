import { describe, expect, it } from "vitest";
import allocationLp from "@ai-os/or-contracts/fixtures/allocation-lp.valid.json";
import canonicalDigests from "@ai-os/or-contracts/fixtures/canonical-digests-v1.json";
import invalidAllocationLp from "@ai-os/or-contracts/fixtures/allocation-lp.invalid.json";
import invalidMcdaWsm from "@ai-os/or-contracts/fixtures/mcda-wsm.invalid.json";
import invalidPortfolioMip from "@ai-os/or-contracts/fixtures/portfolio-mip.invalid.json";
import mcdaWsm from "@ai-os/or-contracts/fixtures/mcda-wsm.valid.json";
import portfolioMip from "@ai-os/or-contracts/fixtures/portfolio-mip.valid.json";
import serviceError from "@ai-os/or-contracts/fixtures/service-error.valid.json";
import solveRequest from "@ai-os/or-contracts/fixtures/solve-request.valid.json";
import solverResponse from "@ai-os/or-contracts/fixtures/solver-response.valid.json";
import timeoutWithFeasibleResponse from "@ai-os/or-contracts/fixtures/solver-response-timeout-feasible.valid.json";
import { confirmationDigest, canonicalizeJson, problemSpecDigest, validateProblemSpec, validateServiceError, validateSolveRequest, validateSolverResponse } from "@/lib/or/contracts";

describe("OR problem spec contract", () => {
  it.each([allocationLp, portfolioMip, mcdaWsm])("accepts valid family fixtures", (spec) => {
    expect(validateProblemSpec(spec).success).toBe(true);
  });

  it.each([invalidAllocationLp, invalidPortfolioMip, invalidMcdaWsm])(
    "rejects invalid family fixtures",
    (spec) => {
      expect(validateProblemSpec(spec).success).toBe(false);
    },
  );

  it("rejects duplicate IDs, missing references, malformed units, invalid bounds, and unapproved relaxations", () => {
    const duplicateIds = structuredClone(allocationLp) as Record<string, unknown>;
    const variables = (duplicateIds.model as { variables: Array<Record<string, unknown>> }).variables;
    variables[1]!.id = variables[0]!.id;
    expect(validateProblemSpec(duplicateIds).success).toBe(false);

    const missingReference = structuredClone(allocationLp) as Record<string, unknown>;
    const constraints = (missingReference.model as { constraints: Array<{ terms: Array<Record<string, unknown>> }> }).constraints;
    constraints[0]!.terms[0]!.variable_id = "unknown";
    expect(validateProblemSpec(missingReference).success).toBe(false);

    const malformedUnit = structuredClone(allocationLp) as Record<string, unknown>;
    const unit = (malformedUnit.model as { variables: Array<Record<string, unknown>> }).variables[0]!;
    unit.unit = "kg per \n item";
    expect(validateProblemSpec(malformedUnit).success).toBe(false);

    const invalidBounds = structuredClone(allocationLp) as Record<string, unknown>;
    const bounded = (invalidBounds.model as { variables: Array<Record<string, unknown>> }).variables[0]!;
    bounded.lower_bound = 9;
    bounded.upper_bound = 3;
    expect(validateProblemSpec(invalidBounds).success).toBe(false);

    const forbiddenRelaxation = structuredClone(allocationLp) as Record<string, unknown>;
    const constraint = (forbiddenRelaxation.model as { constraints: Array<Record<string, unknown>> }).constraints[0]!;
    constraint.relaxation_policy = { enabled: true, unit: "kg", max_violation: 1, priority_weight: 0 };
    expect(validateProblemSpec(forbiddenRelaxation).success).toBe(false);
  });

  it.each(["integer", "binary"])("rejects %s variables in the continuous LP family", (kind) => {
    const mixedFamily = structuredClone(allocationLp) as Record<string, unknown>;
    const variables = (mixedFamily.model as { variables: Array<Record<string, unknown>> }).variables;
    variables[0]!.kind = kind;
    expect(validateProblemSpec(mixedFamily).success).toBe(false);
  });

  it("checks dimensional equations and rejects implicit unit conversion", () => {
    const badObjective = structuredClone(allocationLp) as Record<string, unknown>;
    const objective = (badObjective.model as { objective: { terms: Array<{ coefficient: Record<string, unknown> }> } }).objective;
    objective.terms[0]!.coefficient.unit = "EGP/kg";
    expect(validateProblemSpec(badObjective).success).toBe(false);

    const badConstraint = structuredClone(allocationLp) as Record<string, unknown>;
    const constraints = (badConstraint.model as { constraints: Array<{ terms: Array<{ coefficient: Record<string, unknown> }> }> }).constraints;
    constraints[0]!.terms[0]!.coefficient.unit = "kg/hour";
    expect(validateProblemSpec(badConstraint).success).toBe(false);

    const conversionNeeded = structuredClone(allocationLp) as Record<string, unknown>;
    const variable = (conversionNeeded.model as { variables: Array<Record<string, unknown>> }).variables[0]!;
    variable.unit = "g";
    // The dimensions match, but kg and g have different exact scales and
    // the contract has no implicit conversion operation.
    (variable.lower_bound as Record<string, unknown>).unit = "kg";
    (variable.upper_bound as Record<string, unknown>).unit = "kg";
    const objectiveTerms = (conversionNeeded.model as { objective: { terms: Array<{ coefficient: Record<string, unknown> }> } }).objective.terms;
    objectiveTerms.forEach((term) => { term.coefficient.unit = "EGP/g"; });
    const conversionConstraintsForBounds = (conversionNeeded.model as { constraints: Array<{ terms: Array<{ coefficient: Record<string, unknown> }> }> }).constraints;
    conversionConstraintsForBounds.forEach((constraint) => constraint.terms.forEach((term) => { term.coefficient.unit = "kg/g"; }));
    expect(validateProblemSpec(conversionNeeded).success).toBe(false);

    const coefficientConversion = structuredClone(allocationLp) as Record<string, unknown>;
    const conversionModel = coefficientConversion.model as { variables: Array<Record<string, unknown>>; objective: { terms: Array<{ coefficient: Record<string, unknown> }> } };
    conversionModel.variables.forEach((item) => {
      item.unit = "g";
      (item.lower_bound as Record<string, unknown>).unit = "g";
      (item.upper_bound as Record<string, unknown>).unit = "g";
    });
    conversionModel.objective.terms.forEach((term) => { term.coefficient.unit = "EGP/kg"; });
    const conversionConstraints = (coefficientConversion.model as { constraints: Array<{ terms: Array<{ coefficient: Record<string, unknown> }> }> }).constraints;
    conversionConstraints.forEach((constraint) => constraint.terms.forEach((term) => { term.coefficient.unit = "kg/g"; }));
    expect(validateProblemSpec(coefficientConversion).success).toBe(false);

    const nonCanonical = structuredClone(allocationLp) as Record<string, unknown>;
    const coefficient = (nonCanonical.model as { objective: { terms: Array<{ coefficient: Record<string, unknown> }> } }).objective.terms[0]!.coefficient;
    coefficient.unit = "item*EGP";
    expect(validateProblemSpec(nonCanonical).success).toBe(false);
  });

  it("requires all MIP objective contributions to share the declared objective unit", () => {
    const mixedCurrencies = structuredClone(portfolioMip) as Record<string, unknown>;
    const alternatives = (mixedCurrencies.model as { alternatives: Array<{ objective_contribution: Record<string, unknown> }> }).alternatives;
    alternatives[1]!.objective_contribution.unit = "USD";
    expect(validateProblemSpec(mixedCurrencies).success).toBe(false);
  });

  it("requires WSM imputation to use the criterion's exact unit", () => {
    const badImputation = structuredClone(mcdaWsm) as Record<string, unknown>;
    const model = badImputation.model as { missing_value_policy: string; alternatives: Array<{ scores: Array<Record<string, unknown>> }> };
    model.missing_value_policy = "owner_confirmed_imputation";
    const score = model.alternatives[0]!.scores[0]!;
    score.value = null;
    score.imputation = { id: "quality_imputed", value: 8, unit: "hour", provenance: { source_type: "user_confirmed", source_ref: "src_owner_03" } };
    expect(validateProblemSpec(badImputation).success).toBe(false);

    score.imputation = { id: "quality_imputed", value: 8, unit: "score", provenance: { source_type: "user_confirmed", source_ref: "src_owner_03" } };
    expect(validateProblemSpec(badImputation).success).toBe(true);
  });

  it("rejects non-finite and over-magnitude numeric values", () => {
    const nonFinite = structuredClone(allocationLp) as Record<string, unknown>;
    (nonFinite.model as { variables: Array<Record<string, unknown>> }).variables[0]!.lower_bound = Number.NaN;
    expect(validateProblemSpec(nonFinite).success).toBe(false);

    const overMagnitude = structuredClone(allocationLp) as Record<string, unknown>;
    (overMagnitude.model as { variables: Array<Record<string, unknown>> }).variables[0]!.lower_bound = 1e100;
    expect(validateProblemSpec(overMagnitude).success).toBe(false);
  });

  it("rejects unknown executable fields and structural sizes over the server caps", () => {
    const clientSolverOption = structuredClone(allocationLp) as Record<string, unknown>;
    clientSolverOption.solver_options = { time_limit: 999999 };
    expect(validateProblemSpec(clientSolverOption).success).toBe(false);

    const tooLarge = structuredClone(allocationLp) as Record<string, unknown>;
    const model = tooLarge.model as { variables: Array<Record<string, unknown>> };
    model.variables = Array.from({ length: 501 }, (_, index) => ({
      ...model.variables[0],
      id: `v${index}`,
    }));
    expect(validateProblemSpec(tooLarge).success).toBe(false);
  });

  it("validates the internal solve envelope and rejects tenant identity or client solver flags", () => {
    expect(validateSolveRequest(solveRequest).success).toBe(true);

    const mismatchedSpecDigest = structuredClone(solveRequest) as Record<string, unknown>;
    mismatchedSpecDigest.spec_digest = `sha256:${"d".repeat(64)}`;
    const specDigestResult = validateSolveRequest(mismatchedSpecDigest);
    expect(specDigestResult.success).toBe(false);
    if (!specDigestResult.success) expect(specDigestResult.errors).toContainEqual({ path: "/spec_digest", code: "spec_digest_mismatch" });

    const changedProblemSpec = structuredClone(solveRequest) as Record<string, unknown>;
    const changedSpec = changedProblemSpec.problem_spec as { model: { objective: { terms: Array<{ coefficient: { value: number } }> } } };
    changedSpec.model.objective.terms[0]!.coefficient.value += 1;
    const changedSpecResult = validateSolveRequest(changedProblemSpec);
    expect(changedSpecResult.success).toBe(false);
    if (!changedSpecResult.success) expect(changedSpecResult.errors).toContainEqual({ path: "/spec_digest", code: "spec_digest_mismatch" });

    const mismatchedConfirmation = structuredClone(solveRequest) as Record<string, unknown>;
    (mismatchedConfirmation.confirmation as Record<string, unknown>).digest = `sha256:${"e".repeat(64)}`;
    const confirmationResult = validateSolveRequest(mismatchedConfirmation);
    expect(confirmationResult.success).toBe(false);
    if (!confirmationResult.success) expect(confirmationResult.errors).toContainEqual({ path: "/confirmation/digest", code: "confirmation_digest_mismatch" });

    const withTenantId = { ...solveRequest, workspace_id: "workspace-secret" };
    expect(validateSolveRequest(withTenantId).success).toBe(false);
    const withSolverOptions = { ...solveRequest, solver_options: { threads: 999 } };
    expect(validateSolveRequest(withSolverOptions).success).toBe(false);
  });

  it("validates safe error and solver status envelopes without MCDA gap fields", () => {
    expect(validateServiceError(serviceError).success).toBe(true);
    expect(validateServiceError({ ...serviceError, detail: "raw model payload" }).success).toBe(false);
    expect(validateServiceError({ ...serviceError, http_status: 400 }).success).toBe(false);
    expect(validateSolverResponse(solverResponse).success).toBe(true);
    expect(validateSolverResponse(timeoutWithFeasibleResponse).success).toBe(true);
    const timeoutWithoutIncumbent = { ...timeoutWithFeasibleResponse } as Record<string, unknown>;
    delete timeoutWithoutIncumbent.incumbent_objective;
    expect(validateSolverResponse(timeoutWithoutIncumbent).success).toBe(false);

    const wsmResponse = {
      ...solverResponse,
      status: "FEASIBLE",
      solution: { family: "mcda_wsm", ranked_alternatives: [{ alternative_id: "a", score: 1, rank: 1 }, { alternative_id: "b", score: 0, rank: 2 }] },
    } as Record<string, unknown>;
    delete wsmResponse.incumbent_objective;
    delete wsmResponse.best_bound;
    delete wsmResponse.gap;
    expect(validateSolverResponse(wsmResponse).success).toBe(true);
    expect(validateSolverResponse({ ...wsmResponse, gap: 0 }).success).toBe(false);
  });
});

describe("OR canonical serialization and digest", () => {
  it("sorts object keys recursively and preserves array order", () => {
    expect(canonicalizeJson({ z: 1, a: { y: 2, x: 3 }, list: [2, 1] })).toBe(
      '{"a":{"x":3,"y":2},"list":[2,1],"z":1}',
    );
  });

  it("produces the contract digest stored in the shared fixture", () => {
    expect(problemSpecDigest(allocationLp)).toBe(`sha256:${canonicalDigests.problem_spec.sha256}`);
  });

  it("binds confirmation digest to the approved model, spec, assumptions, and selected scenarios", () => {
    const base = canonicalDigests.confirmation.input;
    expect(confirmationDigest(base)).toBe(confirmationDigest({ ...base, scenario_ids: [...base.scenario_ids].reverse() }));
    expect(confirmationDigest(base)).toBe(`sha256:${canonicalDigests.confirmation.sha256}`);
    expect(() => confirmationDigest({ ...base, scenario_ids: ["same", "same"] })).toThrow();
  });

  it("rejects non-JSON values before digesting", () => {
    expect(() => canonicalizeJson({ value: Number.POSITIVE_INFINITY })).toThrow();
    expect(() => canonicalizeJson({ value: undefined })).toThrow();
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(() => canonicalizeJson(cyclic)).toThrow();
  });
});
