import { Buffer } from "node:buffer";
import Ajv, { type ErrorObject, type ValidateFunction } from "ajv";
import problemSpecSchema from "../schemas/problem-spec-v1.schema.json";
import solveRequestSchema from "../schemas/solve-request-v1.schema.json";
import serviceErrorSchema from "../schemas/service-error-v1.schema.json";
import solverResponseSchema from "../schemas/solver-response-v1.schema.json";
import { canonicalDigest, canonicalizeJson, type JsonValue } from "./jcs.ts";
import { parseUnit, productUnitMatches, unitCodesMatch } from "./units.ts";

export { canonicalDigest, canonicalizeJson };
export { parseUnit, productUnitMatches, unitCodesMatch };
export type { JsonValue };
export type { UnitSignature } from "./units.ts";

export type ProblemFamily = "allocation_lp" | "portfolio_mip" | "mcda_wsm";
export type SolverStatus =
  | "OPTIMAL"
  | "FEASIBLE"
  | "INFEASIBLE"
  | "UNBOUNDED"
  | "TIMEOUT_WITH_FEASIBLE"
  | "TIMEOUT_NO_SOLUTION"
  | "UNKNOWN"
  | "MODEL_INVALID"
  | "NUMERICAL_ERROR"
  | "CANCELLED"
  | "SERVICE_ERROR"
  | "VERIFICATION_FAILED"
  | "UNSUPPORTED_SIZE";

export interface Provenance {
  source_type: "user_confirmed" | "document_extracted" | "system_derived";
  source_ref: string;
  source_version?: string;
}

export interface Measurement {
  id: string;
  value: number;
  unit: string;
  provenance: Provenance;
}

export interface ProblemSpecBase<Family extends ProblemFamily, Model> {
  schema_version: "or.problem-spec.v1";
  problem_id: string;
  family: Family;
  horizon?: { periods: number; unit: "day" | "week" | "month" | "quarter" | "year" };
  assumptions: Array<{ id: string; code: string; provenance: Provenance }>;
  scenarios: Array<{
    id: string;
    kind: "optimistic" | "pessimistic";
    provenance: Provenance;
    overrides: Array<{ input_id: string; value: number; unit: string; provenance: Provenance }>;
  }>;
  model: Model;
}

export interface AllocationLpModel {
  objective: { sense: "maximize" | "minimize"; unit: string; terms: Array<{ variable_id: string; coefficient: Measurement }> };
  variables: Array<{ id: string; unit: string; kind: "continuous"; lower_bound?: Measurement; upper_bound?: Measurement }>;
  constraints: Array<{ id: string; sense: "le" | "ge" | "eq"; unit: string; rhs: Measurement; terms: Array<{ variable_id: string; coefficient: Measurement }>; relaxation_policy?: { max_violation: Measurement; priority_weight: Measurement } }>;
}

export interface PortfolioMipModel {
  objective_sense: "maximize" | "minimize";
  objective_unit: string;
  alternatives: Array<{ id: string; objective_contribution: Measurement; eligible: boolean; requires: string[]; resources: Array<{ resource_id: string; consumption: Measurement }> }>;
  selection: { mode: "exactly" | "at_most"; count: number };
  resource_constraints: Array<{ id: string; sense: "le" | "ge" | "eq"; unit: string; rhs: Measurement; relaxation_policy?: { max_violation: Measurement; priority_weight: Measurement } }>;
}

export interface McdaWsmModel {
  missing_value_policy: "reject" | "owner_confirmed_imputation";
  constant_criterion_policy: "equal_score" | "exclude" | "reject";
  criteria: Array<{ id: string; direction: "benefit" | "cost"; unit: string; weight: Measurement; normalization: "min_max" | "range" | "ratio"; lower_bound?: Measurement; upper_bound?: Measurement }>;
  alternatives: Array<{ id: string; scores: Array<{ criterion_id: string; input_id: string; value: number | null; unit: string; provenance: Provenance; imputation?: Measurement }> }>;
}

export type AllocationLpProblemSpec = ProblemSpecBase<"allocation_lp", AllocationLpModel>;
export type PortfolioMipProblemSpec = ProblemSpecBase<"portfolio_mip", PortfolioMipModel>;
export type McdaWsmProblemSpec = ProblemSpecBase<"mcda_wsm", McdaWsmModel>;
export type ProblemSpec = AllocationLpProblemSpec | PortfolioMipProblemSpec | McdaWsmProblemSpec;

export type ContractValidationResult<T> =
  | { success: true; data: T }
  | { success: false; errors: Array<{ path: string; code: string }> };

const ajv = new Ajv({
  allErrors: true,
  strict: true,
  strictRequired: false,
  strictNumbers: true,
  coerceTypes: false,
  removeAdditional: false,
  useDefaults: false,
});

ajv.addSchema(problemSpecSchema);

function safeErrors(validate: ValidateFunction, value: unknown): Array<{ path: string; code: string }> {
  return (validate.errors ?? []).map((error: ErrorObject) => ({
    path: error.instancePath || "/",
    code: error.keyword,
  }));
}

const validateProblemSpecSchema = ajv.compile(problemSpecSchema);
const validateSolveRequestSchema = ajv.compile(solveRequestSchema);
const validateServiceErrorSchema = ajv.compile(serviceErrorSchema);
const validateSolverResponseSchema = ajv.compile(solverResponseSchema);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isMeasurement(value: unknown): value is Measurement {
  return isRecord(value)
    && typeof value.id === "string"
    && typeof value.value === "number"
    && typeof value.unit === "string"
    && isRecord(value.provenance);
}

function addUniqueId(ids: Set<string>, id: unknown, path: string, errors: Array<{ path: string; code: string }>): void {
  if (typeof id !== "string") return;
  if (ids.has(id)) errors.push({ path, code: "duplicate_id" });
  else ids.add(id);
}

function addMeasurement(
  value: unknown,
  path: string,
  measurements: Map<string, Measurement>,
  errors: Array<{ path: string; code: string }>,
): void {
  if (!isMeasurement(value)) return;
  if (measurements.has(value.id)) errors.push({ path: `${path}/id`, code: "duplicate_measurement_id" });
  else measurements.set(value.id, value);
  if (!Number.isFinite(value.value) || Math.abs(value.value) > 1e12) {
    errors.push({ path: `${path}/value`, code: "numeric_limit" });
  }
  if (!parseUnit(value.unit)) errors.push({ path: `${path}/unit`, code: "unsupported_or_noncanonical_unit" });
}

function collectMeasurements(
  value: unknown,
  path: string,
  measurements: Map<string, Measurement>,
  errors: Array<{ path: string; code: string }>,
): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => collectMeasurements(item, `${path}/${index}`, measurements, errors));
    return;
  }
  if (!isRecord(value)) return;
  if (isMeasurement(value)) addMeasurement(value, path, measurements, errors);
  for (const [key, child] of Object.entries(value)) {
    if (key !== "provenance") collectMeasurements(child, `${path}/${key}`, measurements, errors);
  }
}

function validateScenarioReferences(
  spec: ProblemSpec,
  measurements: Map<string, Measurement>,
  errors: Array<{ path: string; code: string }>,
): void {
  const scenarioIds = new Set<string>();
  const scenarioKinds = new Set<string>();
  spec.scenarios.forEach((scenario, scenarioIndex) => {
    addUniqueId(scenarioIds, scenario.id, `/scenarios/${scenarioIndex}/id`, errors);
    if (scenarioKinds.has(scenario.kind)) errors.push({ path: `/scenarios/${scenarioIndex}/kind`, code: "duplicate_scenario_kind" });
    scenarioKinds.add(scenario.kind);
    const overrideIds = new Set<string>();
    scenario.overrides.forEach((override, overrideIndex) => {
      addUniqueId(overrideIds, override.input_id, `/scenarios/${scenarioIndex}/overrides/${overrideIndex}/input_id`, errors);
      const source = measurements.get(override.input_id);
      if (!source) errors.push({ path: `/scenarios/${scenarioIndex}/overrides/${overrideIndex}/input_id`, code: "unknown_input_reference" });
      else if (!unitCodesMatch(source.unit, override.unit)) errors.push({ path: `/scenarios/${scenarioIndex}/overrides/${overrideIndex}/unit`, code: "unit_mismatch_or_conversion_required" });
      if (!Number.isFinite(override.value) || Math.abs(override.value) > 1e12) {
        errors.push({ path: `/scenarios/${scenarioIndex}/overrides/${overrideIndex}/value`, code: "numeric_limit" });
      }
    });
  });
}

function validateAssumptions(spec: ProblemSpec, errors: Array<{ path: string; code: string }>): void {
  const ids = new Set<string>();
  spec.assumptions.forEach((assumption, index) => addUniqueId(ids, assumption.id, `/assumptions/${index}/id`, errors));
}

function validateLp(spec: AllocationLpProblemSpec, errors: Array<{ path: string; code: string }>): void {
  const model = spec.model;
  const variableIds = new Set<string>();
  const variablesById = new Map<string, AllocationLpModel["variables"][number]>();
  model.variables.forEach((variable, index) => {
    addUniqueId(variableIds, variable.id, `/model/variables/${index}/id`, errors);
    if (!parseUnit(variable.unit)) errors.push({ path: `/model/variables/${index}/unit`, code: "unsupported_or_noncanonical_unit" });
    variablesById.set(variable.id, variable);
    for (const [boundName, bound] of [["lower_bound", variable.lower_bound], ["upper_bound", variable.upper_bound]] as const) {
      if (bound && !unitCodesMatch(bound.unit, variable.unit)) errors.push({ path: `/model/variables/${index}/${boundName}/unit`, code: "unit_mismatch_or_conversion_required" });
    }
    if (variable.lower_bound && variable.upper_bound && variable.lower_bound.value > variable.upper_bound.value) {
      errors.push({ path: `/model/variables/${index}/upper_bound`, code: "contradictory_bounds" });
    }
  });
  if (!parseUnit(model.objective.unit)) errors.push({ path: "/model/objective/unit", code: "unsupported_or_noncanonical_unit" });
  const objectiveTermIds = new Set<string>();
  model.objective.terms.forEach((term, index) => {
    addUniqueId(objectiveTermIds, term.variable_id, `/model/objective/terms/${index}/variable_id`, errors);
    if (!variableIds.has(term.variable_id)) errors.push({ path: `/model/objective/terms/${index}/variable_id`, code: "unknown_variable_reference" });
    const variable = variablesById.get(term.variable_id);
    if (variable && !productUnitMatches(term.coefficient.unit, variable.unit, model.objective.unit)) {
      errors.push({ path: `/model/objective/terms/${index}/coefficient/unit`, code: "objective_term_unit_mismatch_or_conversion_required" });
    }
  });
  const constraintIds = new Set<string>();
  model.constraints.forEach((constraint, constraintIndex) => {
    addUniqueId(constraintIds, constraint.id, `/model/constraints/${constraintIndex}/id`, errors);
    if (!unitCodesMatch(constraint.rhs.unit, constraint.unit)) errors.push({ path: `/model/constraints/${constraintIndex}/rhs/unit`, code: "unit_mismatch_or_conversion_required" });
    const termIds = new Set<string>();
    constraint.terms.forEach((term, termIndex) => {
      addUniqueId(termIds, term.variable_id, `/model/constraints/${constraintIndex}/terms/${termIndex}/variable_id`, errors);
      if (!variableIds.has(term.variable_id)) errors.push({ path: `/model/constraints/${constraintIndex}/terms/${termIndex}/variable_id`, code: "unknown_variable_reference" });
      const variable = variablesById.get(term.variable_id);
      if (variable && !productUnitMatches(term.coefficient.unit, variable.unit, constraint.unit)) {
        errors.push({ path: `/model/constraints/${constraintIndex}/terms/${termIndex}/coefficient/unit`, code: "constraint_term_unit_mismatch_or_conversion_required" });
      }
    });
    if (constraint.relaxation_policy) {
      const policy = constraint.relaxation_policy;
      if (!unitCodesMatch(policy.max_violation.unit, constraint.unit) || policy.max_violation.value <= 0) errors.push({ path: `/model/constraints/${constraintIndex}/relaxation_policy/max_violation`, code: "invalid_relaxation_bound" });
      if (policy.priority_weight.unit !== "1" || policy.priority_weight.value <= 0) errors.push({ path: `/model/constraints/${constraintIndex}/relaxation_policy/priority_weight`, code: "invalid_relaxation_weight" });
    }
  });
}

function validateMip(spec: PortfolioMipProblemSpec, errors: Array<{ path: string; code: string }>): void {
  const model = spec.model;
  if (!parseUnit(model.objective_unit)) errors.push({ path: "/model/objective_unit", code: "unsupported_or_noncanonical_unit" });
  const alternativeIds = new Set<string>();
  model.alternatives.forEach((alternative, index) => {
    addUniqueId(alternativeIds, alternative.id, `/model/alternatives/${index}/id`, errors);
    if (!unitCodesMatch(alternative.objective_contribution.unit, model.objective_unit)) {
      errors.push({ path: `/model/alternatives/${index}/objective_contribution/unit`, code: "objective_unit_mismatch_or_conversion_required" });
    }
  });
  model.alternatives.forEach((alternative, index) => {
    const requiredIds = new Set<string>();
    alternative.requires.forEach((requiredId, requiredIndex) => {
      addUniqueId(requiredIds, requiredId, `/model/alternatives/${index}/requires/${requiredIndex}`, errors);
      if (!alternativeIds.has(requiredId)) errors.push({ path: `/model/alternatives/${index}/requires/${requiredIndex}`, code: "unknown_alternative_reference" });
      if (requiredId === alternative.id) errors.push({ path: `/model/alternatives/${index}/requires/${requiredIndex}`, code: "self_dependency" });
    });
    const resourceIds = new Set<string>();
    alternative.resources.forEach((resource, resourceIndex) => {
      addUniqueId(resourceIds, resource.resource_id, `/model/alternatives/${index}/resources/${resourceIndex}/resource_id`, errors);
    });
  });
  const constraints = new Map<string, (typeof model.resource_constraints)[number]>();
  model.resource_constraints.forEach((constraint, index) => {
    if (constraints.has(constraint.id)) errors.push({ path: `/model/resource_constraints/${index}/id`, code: "duplicate_id" });
    constraints.set(constraint.id, constraint);
    if (!unitCodesMatch(constraint.rhs.unit, constraint.unit)) errors.push({ path: `/model/resource_constraints/${index}/rhs/unit`, code: "unit_mismatch_or_conversion_required" });
    const policy = constraint.relaxation_policy;
    if (policy) {
      if (!unitCodesMatch(policy.max_violation.unit, constraint.unit) || policy.max_violation.value <= 0) errors.push({ path: `/model/resource_constraints/${index}/relaxation_policy/max_violation`, code: "invalid_relaxation_bound" });
      if (policy.priority_weight.unit !== "1" || policy.priority_weight.value <= 0) errors.push({ path: `/model/resource_constraints/${index}/relaxation_policy/priority_weight`, code: "invalid_relaxation_weight" });
    }
  });
  model.alternatives.forEach((alternative, index) => alternative.resources.forEach((resource, resourceIndex) => {
    const constraint = constraints.get(resource.resource_id);
    if (!constraint) errors.push({ path: `/model/alternatives/${index}/resources/${resourceIndex}/resource_id`, code: "unknown_resource_reference" });
    else if (!unitCodesMatch(resource.consumption.unit, constraint.unit)) errors.push({ path: `/model/alternatives/${index}/resources/${resourceIndex}/consumption/unit`, code: "unit_mismatch_or_conversion_required" });
  }));
  if (model.selection.count > model.alternatives.filter((alternative) => alternative.eligible).length) {
    errors.push({ path: "/model/selection/count", code: "selection_count_exceeds_eligible_alternatives" });
  }
}

function validateWsm(spec: McdaWsmProblemSpec, errors: Array<{ path: string; code: string }>): void {
  const model = spec.model;
  const criterionIds = new Set<string>();
  let weightTotal = 0;
  const criteria = new Map<string, (typeof model.criteria)[number]>();
  model.criteria.forEach((criterion, index) => {
    addUniqueId(criterionIds, criterion.id, `/model/criteria/${index}/id`, errors);
    criteria.set(criterion.id, criterion);
    if (!parseUnit(criterion.unit)) errors.push({ path: `/model/criteria/${index}/unit`, code: "unsupported_or_noncanonical_unit" });
    weightTotal += criterion.weight.value;
    if (criterion.weight.unit !== "1" || criterion.weight.value < 0 || criterion.weight.value > 1) errors.push({ path: `/model/criteria/${index}/weight`, code: "invalid_weight" });
    if (criterion.lower_bound && criterion.upper_bound) {
      if (!unitCodesMatch(criterion.lower_bound.unit, criterion.upper_bound.unit) || !unitCodesMatch(criterion.lower_bound.unit, criterion.unit)) errors.push({ path: `/model/criteria/${index}/upper_bound/unit`, code: "unit_mismatch_or_conversion_required" });
      if (criterion.lower_bound.value > criterion.upper_bound.value) errors.push({ path: `/model/criteria/${index}/upper_bound`, code: "contradictory_bounds" });
    }
    if ((criterion.normalization === "min_max" || criterion.normalization === "range") && (!criterion.lower_bound || !criterion.upper_bound)) {
      errors.push({ path: `/model/criteria/${index}`, code: "normalization_requires_bounds" });
    }
  });
  if (Math.abs(weightTotal - 1) > 1e-9) errors.push({ path: "/model/criteria", code: "weights_must_sum_to_one" });

  const alternativeIds = new Set<string>();
  model.alternatives.forEach((alternative, index) => addUniqueId(alternativeIds, alternative.id, `/model/alternatives/${index}/id`, errors));
  model.alternatives.forEach((alternative, index) => {
    const scoreIds = new Set<string>();
    const inputIds = new Set<string>();
    alternative.scores.forEach((score, scoreIndex) => {
      addUniqueId(scoreIds, score.criterion_id, `/model/alternatives/${index}/scores/${scoreIndex}/criterion_id`, errors);
      addUniqueId(inputIds, score.input_id, `/model/alternatives/${index}/scores/${scoreIndex}/input_id`, errors);
      const criterion = criteria.get(score.criterion_id);
      if (!parseUnit(score.unit)) errors.push({ path: `/model/alternatives/${index}/scores/${scoreIndex}/unit`, code: "unsupported_or_noncanonical_unit" });
      if (!criterion) errors.push({ path: `/model/alternatives/${index}/scores/${scoreIndex}/criterion_id`, code: "unknown_criterion_reference" });
      else if (!unitCodesMatch(criterion.unit, score.unit)) errors.push({ path: `/model/alternatives/${index}/scores/${scoreIndex}/unit`, code: "unit_mismatch_or_conversion_required" });
      if (score.value === null) {
        if (model.missing_value_policy === "reject") errors.push({ path: `/model/alternatives/${index}/scores/${scoreIndex}/value`, code: "missing_value_forbidden" });
        if (model.missing_value_policy === "owner_confirmed_imputation" && (!score.imputation || score.imputation.provenance.source_type !== "user_confirmed" || !unitCodesMatch(score.imputation.unit, score.unit))) {
          errors.push({ path: `/model/alternatives/${index}/scores/${scoreIndex}/imputation`, code: "confirmed_imputation_required" });
        }
      } else if (score.imputation) {
        errors.push({ path: `/model/alternatives/${index}/scores/${scoreIndex}/imputation`, code: "unexpected_imputation" });
      }
    });
    if (scoreIds.size !== criterionIds.size || [...criterionIds].some((id) => !scoreIds.has(id))) {
      errors.push({ path: `/model/alternatives/${index}/scores`, code: "criterion_coverage_mismatch" });
    }
  });
  if (model.constant_criterion_policy === "reject") {
    for (const criterion of model.criteria) {
      const values = model.alternatives.map((alternative) => alternative.scores.find((score) => score.criterion_id === criterion.id)?.value).filter((value): value is number => typeof value === "number");
      if (values.length === model.alternatives.length && values.every((value) => value === values[0])) {
        errors.push({ path: `/model/criteria/${criterion.id}`, code: "constant_criterion_rejected" });
      }
    }
  }
}

export function validateProblemSpec(value: unknown): ContractValidationResult<ProblemSpec> {
  try {
    if (Buffer.byteLength(canonicalizeJson(value), "utf8") > 1_000_000) {
      return { success: false, errors: [{ path: "/", code: "payload_too_large" }] };
    }
  } catch {
    return { success: false, errors: [{ path: "/", code: "non_json_input" }] };
  }
  if (!validateProblemSpecSchema(value)) return { success: false, errors: safeErrors(validateProblemSpecSchema, value) };
  const spec = value as ProblemSpec;
  const errors: Array<{ path: string; code: string }> = [];
  validateAssumptions(spec, errors);
  const measurements = new Map<string, Measurement>();
  collectMeasurements(spec.model, "/model", measurements, errors);
  if (spec.family === "mcda_wsm") {
    const model = spec.model as { alternatives: Array<{ scores: Array<{ input_id: string; value: number | null; unit: string; provenance: Provenance; imputation?: Measurement }> }> };
    model.alternatives.forEach((alternative, alternativeIndex) => alternative.scores.forEach((score, scoreIndex) => {
      const effectiveValue = score.value ?? score.imputation?.value;
      if (effectiveValue !== undefined) {
        addMeasurement(
          { id: score.input_id, value: effectiveValue, unit: score.unit, provenance: score.provenance },
          `/model/alternatives/${alternativeIndex}/scores/${scoreIndex}`,
          measurements,
          errors,
        );
      }
    }));
  }
  if (spec.family === "allocation_lp") validateLp(spec, errors);
  if (spec.family === "portfolio_mip") validateMip(spec, errors);
  if (spec.family === "mcda_wsm") validateWsm(spec, errors);
  validateScenarioReferences(spec, measurements, errors);
  if (errors.length) return { success: false, errors };
  return { success: true, data: spec };
}

export function validateSolveRequest(value: unknown): ContractValidationResult<Record<string, unknown>> {
  if (!validateSolveRequestSchema(value)) return { success: false, errors: safeErrors(validateSolveRequestSchema, value) };
  const request = value as Record<string, unknown>;
  const specResult = validateProblemSpec(request.problem_spec);
  if (!specResult.success) return { success: false, errors: specResult.errors };
  const errors: Array<{ path: string; code: string }> = [];
  const specDigest = problemSpecDigest(specResult.data);
  if (request.spec_digest !== specDigest) errors.push({ path: "/spec_digest", code: "spec_digest_mismatch" });
  const confirmation = request.confirmation as {
    digest: string;
    spec_version: number;
    assumption_ids: string[];
    scenario_ids: string[];
  };
  const model = request.model as { key: string; version: string };
  const specAssumptions = specResult.data.assumptions.map((assumption) => assumption.id).sort();
  const confirmedAssumptions = [...confirmation.assumption_ids].sort();
  if (JSON.stringify(specAssumptions) !== JSON.stringify(confirmedAssumptions)) {
    errors.push({ path: "/confirmation/assumption_ids", code: "assumption_confirmation_mismatch" });
  }
  const availableScenarioIds = new Set(specResult.data.scenarios.map((scenario) => scenario.id));
  if (confirmation.scenario_ids.some((scenarioId) => !availableScenarioIds.has(scenarioId))) {
    errors.push({ path: "/confirmation/scenario_ids", code: "unknown_scenario_confirmation" });
  }
  const digest = confirmationDigest({
    spec_digest: String(request.spec_digest),
    spec_version: confirmation.spec_version,
    model_key: model.key,
    model_version: model.version,
    assumption_ids: confirmation.assumption_ids,
    scenario_ids: confirmation.scenario_ids,
  });
  if (confirmation.digest !== digest) errors.push({ path: "/confirmation/digest", code: "confirmation_digest_mismatch" });
  return errors.length ? { success: false, errors } : { success: true, data: request };
}

export function validateServiceError(value: unknown): ContractValidationResult<Record<string, unknown>> {
  if (!validateServiceErrorSchema(value)) return { success: false, errors: safeErrors(validateServiceErrorSchema, value) };
  const error = value as { code: string; http_status: number };
  const statusByCode: Record<string, number> = {
    INVALID_INPUT: 400,
    UNSUPPORTED_MODEL: 400,
    CONFLICT: 409,
    QUOTA_EXCEEDED: 429,
    UNAUTHENTICATED: 401,
    FORBIDDEN: 403,
    DEADLINE_EXCEEDED: 504,
    SERVICE_UNAVAILABLE: 503,
    INTERNAL_ERROR: 500,
  };
  if (statusByCode[error.code] !== error.http_status) {
    return { success: false, errors: [{ path: "/http_status", code: "error_status_mismatch" }] };
  }
  return { success: true, data: value as Record<string, unknown> };
}

export function validateSolverResponse(value: unknown): ContractValidationResult<Record<string, unknown>> {
  if (!validateSolverResponseSchema(value)) return { success: false, errors: safeErrors(validateSolverResponseSchema, value) };
  const response = value as Record<string, unknown>;
  const status = response.status as SolverStatus;
  const solution = response.solution as Record<string, unknown> | undefined;
  const hasSolution = solution !== undefined;
  const solutionExpected = status === "OPTIMAL" || status === "FEASIBLE" || status === "TIMEOUT_WITH_FEASIBLE";
  if (hasSolution !== solutionExpected) return { success: false, errors: [{ path: "/solution", code: "status_solution_mismatch" }] };
  const family = solution?.family;
  if (family === "mcda_wsm" && (response.gap !== undefined || response.best_bound !== undefined || response.incumbent_objective !== undefined || status === "OPTIMAL" || status === "TIMEOUT_WITH_FEASIBLE")) {
    return { success: false, errors: [{ path: "/", code: "mcda_solver_fields_forbidden" }] };
  }
  if (family !== undefined && family !== "mcda_wsm" && status === "TIMEOUT_WITH_FEASIBLE" && response.incumbent_objective === undefined) {
    return { success: false, errors: [{ path: "/incumbent_objective", code: "timeout_incumbent_required" }] };
  }
  return { success: true, data: response };
}

export interface ConfirmationDigestInput {
  spec_digest: string;
  spec_version: number;
  model_key: string;
  model_version: string;
  assumption_ids: string[];
  scenario_ids: string[];
}

export function problemSpecDigest(spec: unknown): string {
  const validation = validateProblemSpec(spec);
  if (!validation.success) throw new TypeError("Cannot digest an invalid OR problem spec");
  return canonicalDigest(spec);
}

export function confirmationDigest(input: ConfirmationDigestInput): string {
  if (!/^sha256:[a-f0-9]{64}$/.test(input.spec_digest)) throw new TypeError("Invalid spec digest");
  if (!Number.isInteger(input.spec_version) || input.spec_version < 1) throw new TypeError("Invalid spec version");
  if (new Set(input.assumption_ids).size !== input.assumption_ids.length) throw new TypeError("Duplicate assumption ID");
  if (new Set(input.scenario_ids).size !== input.scenario_ids.length) throw new TypeError("Duplicate scenario ID");
  return canonicalDigest({
    schema_version: "or.confirmation.v1",
    spec_digest: input.spec_digest,
    spec_version: input.spec_version,
    model_key: input.model_key,
    model_version: input.model_version,
    assumption_ids: [...input.assumption_ids].sort(),
    scenario_ids: [...input.scenario_ids].sort(),
  } as JsonValue);
}
