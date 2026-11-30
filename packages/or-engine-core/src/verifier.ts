import {
  problemSpecDigest,
  validateSolveRequest,
  validateSolverResponse,
  productUnitMatches,
  unitCodesMatch,
} from "@ai-os/or-contracts";
import type {
  AllocationLpProblemSpec,
  McdaWsmProblemSpec,
  PortfolioMipProblemSpec,
  SolverStatus,
} from "@ai-os/or-contracts";
import type {
  ModelVerificationPolicy,
  OptimalityEvidence,
  SolveRequestLike,
  VerificationIssue,
  VerificationResult,
} from "./types.ts";

type Numeric = number;
type SolverSolution = Record<string, unknown>;
type SolverResponse = Record<string, unknown> & {
  request_id: string;
  model_key: string;
  model_version: string;
  status: SolverStatus;
  duration_ms: number;
  solution?: SolverSolution;
  incumbent_objective?: number;
  best_bound?: number;
  gap?: number | null;
};

const NO_SOLUTION_STATUSES = new Set<SolverStatus>([
  "INFEASIBLE",
  "UNBOUNDED",
  "TIMEOUT_NO_SOLUTION",
  "UNKNOWN",
  "MODEL_INVALID",
  "NUMERICAL_ERROR",
  "CANCELLED",
  "SERVICE_ERROR",
  "VERIFICATION_FAILED",
  "UNSUPPORTED_SIZE",
]);

export class VerificationError extends Error {
  readonly issue: VerificationIssue;

  constructor(code: string, path: string, message = code) {
    super(message);
    this.name = "VerificationError";
    this.issue = { code, path };
  }
}

function fail(code: string, path: string, message?: string): never {
  throw new VerificationError(code, path, message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finiteWithin(value: unknown, maxMagnitude: number, path: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    fail("non_finite_value", path);
  }
  if (Math.abs(value) > maxMagnitude) fail("magnitude_exceeded", path);
  return value;
}

function assertPolicy(policy: ModelVerificationPolicy, request: SolveRequestLike): void {
  if (policy.family !== request.problem_spec.family) {
    fail("family_policy_mismatch", "/problem_spec/family");
  }
  if (
    request.model.key !== policy.modelKey
    || request.model.version !== policy.modelVersion
    || request.model.solver_profile_digest !== policy.solverProfileDigest
  ) {
    fail("untrusted_model_profile", "/model");
  }
  for (const [name, value] of Object.entries({
    absoluteTolerance: policy.absoluteTolerance,
    relativeTolerance: policy.relativeTolerance,
    integralityTolerance: policy.integralityTolerance,
    tieTolerance: policy.tieTolerance,
    maxMagnitude: policy.maxMagnitude,
  })) {
    if (!Number.isFinite(value) || value < 0) fail("invalid_verifier_policy", `/policy/${name}`);
  }
  if (
    policy.absoluteTolerance === 0
    || policy.maxMagnitude === 0
    || policy.integralityTolerance >= 0.5
    || policy.relativeTolerance > 0.1
    || policy.tieTolerance > 1
    || policy.absoluteTolerance > policy.maxMagnitude
    || !Number.isInteger(policy.displayDecimals)
    || policy.displayDecimals < 0
    || policy.displayDecimals > 12
  ) {
    fail("invalid_verifier_policy", "/policy");
  }
  if (request.problem_spec.family === "mcda_wsm" && policy.wsmNormalizationVersion !== "wsm-normalization.v1") {
    fail("unsupported_wsm_policy", "/policy/wsmNormalizationVersion");
  }
  if (
    request.problem_spec.family === "mcda_wsm"
    && (
      policy.absoluteTolerance !== 1e-8
      || policy.relativeTolerance !== 1e-9
      || policy.tieTolerance !== 1e-8
      || policy.displayDecimals !== 6
    )
  ) {
    fail("wsm_policy_tolerance_mismatch", "/policy");
  }
}

function tolerance(policy: ModelVerificationPolicy, ...values: number[]): number {
  return policy.absoluteTolerance + policy.relativeTolerance * Math.max(0, ...values.map(Math.abs));
}

function nearlyEqual(left: number, right: number, policy: ModelVerificationPolicy): boolean {
  return Math.abs(left - right) <= tolerance(policy, left, right);
}

function checkedAdd(left: number, right: number, policy: ModelVerificationPolicy, path: string): number {
  const result = left + right;
  if (!Number.isFinite(result) || Math.abs(result) > policy.maxMagnitude) fail("arithmetic_overflow", path);
  return result;
}

function checkedMultiply(left: number, right: number, policy: ModelVerificationPolicy, path: string): number {
  const result = left * right;
  if (!Number.isFinite(result) || Math.abs(result) > policy.maxMagnitude) fail("arithmetic_overflow", path);
  return result;
}

function compensatedSum(values: number[], policy: ModelVerificationPolicy, path: string): number {
  let sum = 0;
  let compensation = 0;
  for (const value of values) {
    const adjusted = value - compensation;
    const next = checkedAdd(sum, adjusted, policy, path);
    compensation = (next - sum) - adjusted;
    sum = next;
  }
  return sum;
}

function rounded(value: number, policy: ModelVerificationPolicy, path: string): number {
  finiteWithin(value, policy.maxMagnitude, path);
  const displayValue = Number(value.toFixed(policy.displayDecimals));
  return finiteWithin(Object.is(displayValue, -0) ? 0 : displayValue, policy.maxMagnitude, path);
}

function validateMeasurementMagnitudes(value: unknown, policy: ModelVerificationPolicy, path: string): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => validateMeasurementMagnitudes(item, policy, `${path}/${index}`));
    return;
  }
  if (!isRecord(value)) return;
  for (const [key, item] of Object.entries(value)) {
    const childPath = `${path}/${key}`;
    if (key === "value" && typeof item === "number") finiteWithin(item, policy.maxMagnitude, childPath);
    else validateMeasurementMagnitudes(item, policy, childPath);
  }
}

function assertLPUnits(spec: AllocationLpProblemSpec): void {
  for (const [index, term] of spec.model.objective.terms.entries()) {
    const variable = spec.model.variables.find((item) => item.id === term.variable_id);
    if (!variable) fail("unknown_variable_reference", `/problem_spec/model/objective/terms/${index}`);
    if (!productUnitMatches(term.coefficient.unit, variable.unit, spec.model.objective.unit)) {
      fail("objective_unit_mismatch", `/problem_spec/model/objective/terms/${index}/coefficient/unit`);
    }
  }
  for (const [constraintIndex, constraint] of spec.model.constraints.entries()) {
    if (!unitCodesMatch(constraint.rhs.unit, constraint.unit)) {
      fail("constraint_unit_mismatch", `/problem_spec/model/constraints/${constraintIndex}/rhs/unit`);
    }
    for (const [termIndex, term] of constraint.terms.entries()) {
      const variable = spec.model.variables.find((item) => item.id === term.variable_id);
      if (!variable) fail("unknown_variable_reference", `/problem_spec/model/constraints/${constraintIndex}/terms/${termIndex}`);
      if (!productUnitMatches(term.coefficient.unit, variable.unit, constraint.unit)) {
        fail("constraint_term_unit_mismatch", `/problem_spec/model/constraints/${constraintIndex}/terms/${termIndex}/coefficient/unit`);
      }
    }
  }
}

interface LpChecked {
  objective: number;
  variables: Array<{ id: string; value: number }>;
}

function validateVariableVector(
  expectedIds: string[],
  raw: unknown,
  maxMagnitude: number,
  path: string,
): Map<string, number> {
  if (!Array.isArray(raw)) fail("variable_vector_required", path);
  const values = new Map<string, number>();
  for (const [index, item] of raw.entries()) {
    if (!isRecord(item) || typeof item.id !== "string") fail("invalid_variable_entry", `${path}/${index}`);
    if (values.has(item.id)) fail("duplicate_variable_id", `${path}/${index}/id`);
    if (!expectedIds.includes(item.id)) fail("extra_variable_id", `${path}/${index}/id`);
    values.set(item.id, finiteWithin(item.value, maxMagnitude, `${path}/${index}/value`));
  }
  for (const id of expectedIds) {
    if (!values.has(id)) fail("missing_variable_id", path);
  }
  return values;
}

function checkLp(
  spec: AllocationLpProblemSpec,
  solution: SolverSolution,
  policy: ModelVerificationPolicy,
): LpChecked {
  assertLPUnits(spec);
  if (solution.family !== "allocation_lp") fail("solution_family_mismatch", "/solution/family");
  const variables = spec.model.variables;
  const values = validateVariableVector(
    variables.map((variable) => variable.id),
    solution.variables,
    policy.maxMagnitude,
    "/solution/variables",
  );

  for (const [index, variable] of variables.entries()) {
    const value = values.get(variable.id)!;
    const lower = variable.lower_bound?.value;
    const upper = variable.upper_bound?.value;
    if (lower !== undefined) finiteWithin(lower, policy.maxMagnitude, `/problem_spec/model/variables/${index}/lower_bound/value`);
    if (upper !== undefined) finiteWithin(upper, policy.maxMagnitude, `/problem_spec/model/variables/${index}/upper_bound/value`);
    if (lower !== undefined && value < lower - tolerance(policy, value, lower)) {
      fail("lower_bound_violation", `/solution/variables/${index}/value`);
    }
    if (upper !== undefined && value > upper + tolerance(policy, value, upper)) {
      fail("upper_bound_violation", `/solution/variables/${index}/value`);
    }
  }

  for (const [index, constraint] of spec.model.constraints.entries()) {
    const terms: number[] = [];
    for (const [termIndex, term] of constraint.terms.entries()) {
      const value = values.get(term.variable_id);
      if (value === undefined) fail("unknown_variable_reference", `/problem_spec/model/constraints/${index}/terms/${termIndex}`);
      const coefficient = finiteWithin(term.coefficient.value, policy.maxMagnitude, `/problem_spec/model/constraints/${index}/terms/${termIndex}/coefficient/value`);
      terms.push(checkedMultiply(coefficient, value, policy, `/constraints/${constraint.id}`));
    }
    const lhs = compensatedSum(terms, policy, `/constraints/${constraint.id}`);
    const rhs = finiteWithin(constraint.rhs.value, policy.maxMagnitude, `/problem_spec/model/constraints/${index}/rhs/value`);
    const allowed = tolerance(policy, lhs, rhs);
    if (constraint.sense === "le" && lhs - rhs > allowed) fail("constraint_violation", `/constraints/${constraint.id}`);
    if (constraint.sense === "ge" && rhs - lhs > allowed) fail("constraint_violation", `/constraints/${constraint.id}`);
    if (constraint.sense === "eq" && Math.abs(lhs - rhs) > allowed) fail("constraint_violation", `/constraints/${constraint.id}`);
  }

  const objectiveTerms: number[] = [];
  for (const [index, term] of spec.model.objective.terms.entries()) {
    const value = values.get(term.variable_id);
    if (value === undefined) fail("unknown_variable_reference", `/problem_spec/model/objective/terms/${index}`);
    const coefficient = finiteWithin(term.coefficient.value, policy.maxMagnitude, `/problem_spec/model/objective/terms/${index}/coefficient/value`);
    objectiveTerms.push(checkedMultiply(coefficient, value, policy, "/solution/objective"));
  }
  const objective = compensatedSum(objectiveTerms, policy, "/solution/objective");
  const reported = finiteWithin(solution.objective, policy.maxMagnitude, "/solution/objective");
  if (!nearlyEqual(objective, reported, policy)) fail("objective_mismatch", "/solution/objective");
  return {
    objective,
    variables: variables.map((variable) => ({ id: variable.id, value: values.get(variable.id)! })),
  };
}

interface MipChecked {
  objective: number;
  selected: string[];
}

function checkMip(
  spec: PortfolioMipProblemSpec,
  solution: SolverSolution,
  policy: ModelVerificationPolicy,
): MipChecked {
  if (solution.family !== "portfolio_mip") fail("solution_family_mismatch", "/solution/family");
  if (!Array.isArray(solution.selected_alternative_ids)) fail("selected_ids_required", "/solution/selected_alternative_ids");
  const selected: string[] = [];
  const selectedSet = new Set<string>();
  for (const [index, id] of solution.selected_alternative_ids.entries()) {
    if (typeof id !== "string") fail("invalid_selected_id", `/solution/selected_alternative_ids/${index}`);
    if (selectedSet.has(id)) fail("duplicate_selected_id", `/solution/selected_alternative_ids/${index}`);
    selectedSet.add(id);
    const alternative = spec.model.alternatives.find((item) => item.id === id);
    if (!alternative) fail("unknown_selected_id", `/solution/selected_alternative_ids/${index}`);
    if (!alternative.eligible) fail("ineligible_alternative_selected", `/solution/selected_alternative_ids/${index}`);
    selected.push(id);
  }
  if (spec.model.selection.mode === "exactly" && selected.length !== spec.model.selection.count) {
    fail("selection_count_mismatch", "/solution/selected_alternative_ids");
  }
  if (spec.model.selection.mode === "at_most" && selected.length > spec.model.selection.count) {
    fail("selection_count_exceeded", "/solution/selected_alternative_ids");
  }
  for (const id of selected) {
    const alternative = spec.model.alternatives.find((item) => item.id === id)!;
    for (const required of alternative.requires) {
      if (!selectedSet.has(required)) fail("dependency_not_selected", `/solution/selected_alternative_ids/${id}`);
    }
  }

  const objective = compensatedSum(
    selected.map((id) => {
      const alternative = spec.model.alternatives.find((item) => item.id === id)!;
      if (!unitCodesMatch(alternative.objective_contribution.unit, spec.model.objective_unit)) {
        fail("objective_unit_mismatch", `/problem_spec/model/alternatives/${id}/objective_contribution/unit`);
      }
      return finiteWithin(alternative.objective_contribution.value, policy.maxMagnitude, `/problem_spec/model/alternatives/${id}/objective_contribution/value`);
    }),
    policy,
    "/solution/objective",
  );
  const reported = finiteWithin(solution.objective, policy.maxMagnitude, "/solution/objective");
  if (!nearlyEqual(objective, reported, policy)) fail("objective_mismatch", "/solution/objective");

  for (const [constraintIndex, constraint] of spec.model.resource_constraints.entries()) {
    if (!unitCodesMatch(constraint.rhs.unit, constraint.unit)) fail("resource_unit_mismatch", `/problem_spec/model/resource_constraints/${constraintIndex}/rhs/unit`);
    const usages: number[] = [];
    for (const id of selected) {
      const alternative = spec.model.alternatives.find((item) => item.id === id)!;
      for (const resource of alternative.resources) {
        if (resource.resource_id === constraint.id) {
          if (!unitCodesMatch(resource.consumption.unit, constraint.unit)) fail("resource_unit_mismatch", `/problem_spec/model/alternatives/${id}/resources/${constraint.id}`);
          usages.push(finiteWithin(resource.consumption.value, policy.maxMagnitude, `/problem_spec/model/alternatives/${id}/resources/${constraint.id}/value`));
        }
      }
    }
    const used = compensatedSum(usages, policy, `/resources/${constraint.id}`);
    const rhs = finiteWithin(constraint.rhs.value, policy.maxMagnitude, `/problem_spec/model/resource_constraints/${constraintIndex}/rhs/value`);
    const allowed = tolerance(policy, used, rhs);
    if (constraint.sense === "le" && used - rhs > allowed) fail("resource_constraint_violation", `/resources/${constraint.id}`);
    if (constraint.sense === "ge" && rhs - used > allowed) fail("resource_constraint_violation", `/resources/${constraint.id}`);
    if (constraint.sense === "eq" && Math.abs(used - rhs) > allowed) fail("resource_constraint_violation", `/resources/${constraint.id}`);
  }
  return { objective, selected: [...selected].sort(compareCodePoints) };
}

interface WsmChecked {
  ranked: Array<{ alternative_id: string; score: number; rank: number }>;
  display: Array<{ alternative_id: string; score: number; rank: number }>;
}

function compareCodePoints(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function rankWsmScores(
  scores: Array<{ alternative_id: string; score: number }>,
  policy: ModelVerificationPolicy,
): Array<{ alternative_id: string; score: number; rank: number }> {
  const byScore = [...scores].sort((left, right) => right.score - left.score || compareCodePoints(left.alternative_id, right.alternative_id));
  const ranked: Array<{ alternative_id: string; score: number; rank: number }> = [];
  let start = 0;
  while (start < byScore.length) {
    const anchor = byScore[start]!.score;
    let end = start + 1;
    while (
      end < byScore.length
      && Math.abs(anchor - byScore[end]!.score) <= tolerance(policy, anchor, byScore[end]!.score) + policy.tieTolerance
    ) {
      end += 1;
    }
    const rank = start + 1;
    const tieGroup = byScore.slice(start, end).sort((left, right) => compareCodePoints(left.alternative_id, right.alternative_id));
    for (const item of tieGroup) ranked.push({ ...item, rank });
    start = end;
  }
  return ranked;
}

function normalizeWsmValue(
  value: number,
  minimum: number,
  maximum: number,
  direction: "benefit" | "cost",
): number {
  return direction === "benefit"
    ? (value - minimum) / (maximum - minimum)
    : (maximum - value) / (maximum - minimum);
}

/** See WSM_NORMALIZATION_V1.md. No other interpretation is accepted. */
function checkWsm(
  spec: McdaWsmProblemSpec,
  solution: SolverSolution,
  policy: ModelVerificationPolicy,
): WsmChecked {
  if (policy.wsmNormalizationVersion !== "wsm-normalization.v1") fail("unsupported_wsm_policy", "/policy/wsmNormalizationVersion");
  if (solution.family !== "mcda_wsm") fail("solution_family_mismatch", "/solution/family");
  if (!Array.isArray(solution.ranked_alternatives)) fail("ranked_alternatives_required", "/solution/ranked_alternatives");

  const model = spec.model;
  const criteria = model.criteria;
  const alternativeIds = model.alternatives.map((alternative) => alternative.id);
  const computed = new Map<string, number>();
  const effectiveWeights = new Map<string, number>();
  const constantCriteria = new Set<string>();
  const normalizedValues = new Map<string, Map<string, number>>();

  for (const [criterionIndex, criterion] of criteria.entries()) {
    const values = new Map<string, number>();
    for (const [alternativeIndex, alternative] of model.alternatives.entries()) {
      const score = alternative.scores.find((item) => item.criterion_id === criterion.id);
      if (!score) fail("criterion_coverage_mismatch", `/problem_spec/model/alternatives/${alternativeIndex}/scores`);
      if (!unitCodesMatch(score.unit, criterion.unit)) fail("criterion_unit_mismatch", `/problem_spec/model/alternatives/${alternativeIndex}/scores/${criterion.id}/unit`);
      const raw = score.value === null ? score.imputation?.value : score.value;
      if (raw === undefined || raw === null) fail("missing_criterion_value", `/problem_spec/model/alternatives/${alternativeIndex}/scores/${criterion.id}/value`);
      const value = finiteWithin(raw, policy.maxMagnitude, `/problem_spec/model/alternatives/${alternativeIndex}/scores/${criterion.id}/value`);
      const lower = criterion.lower_bound?.value;
      const upper = criterion.upper_bound?.value;
      if (lower !== undefined && value < lower) fail("criterion_outside_bounds", `/problem_spec/model/alternatives/${alternativeIndex}/scores/${criterion.id}/value`);
      if (upper !== undefined && value > upper) fail("criterion_outside_bounds", `/problem_spec/model/alternatives/${alternativeIndex}/scores/${criterion.id}/value`);
      values.set(alternative.id, value);
    }
    const numericValues = [...values.values()];
    const minimum = Math.min(...numericValues);
    const maximum = Math.max(...numericValues);
    // Constant-criterion semantics are data equality, not score-comparison tolerance.
    // A large common offset must not erase a meaningful small range.
    const constant = numericValues.every((value) => value === numericValues[0]);
    if (constant) constantCriteria.add(criterion.id);
    if (constant && model.constant_criterion_policy === "reject") fail("constant_criterion_rejected", `/problem_spec/model/criteria/${criterionIndex}`);
    if (criterion.normalization === "range") {
      if (criterion.lower_bound === undefined || criterion.upper_bound === undefined || criterion.upper_bound.value <= criterion.lower_bound.value) {
        fail("undefined_range_normalization", `/problem_spec/model/criteria/${criterionIndex}`);
      }
    }
    if (criterion.normalization === "ratio" && numericValues.some((item) => item <= 0)) {
      fail("undefined_ratio_normalization", `/problem_spec/model/criteria/${criterionIndex}`);
    }
    if (constant) {
      normalizedValues.set(criterion.id, new Map(alternativeIds.map((id) => [id, model.constant_criterion_policy === "equal_score" ? 1 : 0])));
    } else {
      const normalized = new Map<string, number>();
      for (const [alternativeIndex, alternative] of model.alternatives.entries()) {
        const value = values.get(alternative.id)!;
        let result: number;
        if (criterion.normalization === "min_max") {
          result = normalizeWsmValue(value, minimum, maximum, criterion.direction);
        } else if (criterion.normalization === "range") {
          result = normalizeWsmValue(value, criterion.lower_bound!.value, criterion.upper_bound!.value, criterion.direction);
        } else if (criterion.direction === "benefit") {
          result = value / maximum;
        } else {
          result = minimum / value;
        }
        finiteWithin(result, 1 + tolerance(policy, result), `/wsm/normalized/${criterion.id}/${alternativeIndex}`);
        if (result < 0 || result > 1) fail("normalized_score_out_of_range", `/wsm/normalized/${criterion.id}/${alternativeIndex}`);
        normalized.set(alternative.id, result);
      }
      normalizedValues.set(criterion.id, normalized);
    }
    if (!(constant && model.constant_criterion_policy === "exclude")) {
      effectiveWeights.set(criterion.id, finiteWithin(criterion.weight.value, 1, `/problem_spec/model/criteria/${criterionIndex}/weight`));
    }
  }

  const weightSum = compensatedSum([...effectiveWeights.values()], policy, "/wsm/weights");
  if (!(weightSum > 0)) fail("no_effective_wsm_criteria", "/problem_spec/model/criteria");
  for (const alternativeId of alternativeIds) {
    const contributions = criteria
      .filter((criterion) => effectiveWeights.has(criterion.id))
      .map((criterion) => checkedMultiply(
        effectiveWeights.get(criterion.id)! / weightSum,
        normalizedValues.get(criterion.id)!.get(alternativeId)!,
        policy,
        `/wsm/scores/${alternativeId}`,
      ));
    computed.set(alternativeId, finiteWithin(compensatedSum(contributions, policy, `/wsm/scores/${alternativeId}`), 1 + tolerance(policy), `/wsm/scores/${alternativeId}`));
  }

  const expected = rankWsmScores(
    [...computed.entries()].map(([alternative_id, score]) => ({ alternative_id, score })),
    policy,
  );
  const expectedRanks = new Map(expected.map((item) => [item.alternative_id, item.rank]));

  const responseById = new Map<string, { score: number; rank: number }>();
  for (const [index, item] of solution.ranked_alternatives.entries()) {
    if (!isRecord(item) || typeof item.alternative_id !== "string") fail("invalid_ranked_alternative", `/solution/ranked_alternatives/${index}`);
    if (responseById.has(item.alternative_id)) fail("duplicate_alternative_id", `/solution/ranked_alternatives/${index}/alternative_id`);
    if (!computed.has(item.alternative_id)) fail("extra_alternative_id", `/solution/ranked_alternatives/${index}/alternative_id`);
    if (item.alternative_id !== expected[index]?.alternative_id) fail("wsm_order_mismatch", `/solution/ranked_alternatives/${index}/alternative_id`);
    const score = finiteWithin(item.score, policy.maxMagnitude, `/solution/ranked_alternatives/${index}/score`);
    if (typeof item.rank !== "number" || !Number.isInteger(item.rank) || item.rank < 1) fail("invalid_rank", `/solution/ranked_alternatives/${index}/rank`);
    if (!nearlyEqual(score, computed.get(item.alternative_id)!, policy)) fail("wsm_score_mismatch", `/solution/ranked_alternatives/${index}/score`);
    if (item.rank !== expectedRanks.get(item.alternative_id)) fail("wsm_rank_mismatch", `/solution/ranked_alternatives/${index}/rank`);
    responseById.set(item.alternative_id, { score, rank: item.rank });
  }
  for (const id of alternativeIds) if (!responseById.has(id)) fail("missing_alternative_id", "/solution/ranked_alternatives");

  const ranked = expected;
  const display = rankWsmScores(
    expected.map((item) => ({
      alternative_id: item.alternative_id,
      score: rounded(item.score, policy, `/display/${item.alternative_id}/score`),
    })),
    policy,
  );
  for (const item of display) {
    if (expectedRanks.get(item.alternative_id) !== item.rank) fail("rounding_changes_wsm_rank", `/display/${item.alternative_id}/rank`);
  }
  return { ranked, display };
}

function verifyOptimalityMetadata(
  response: SolverResponse,
  objective: number | undefined,
  objectiveSense: "maximize" | "minimize" | undefined,
  policy: ModelVerificationPolicy,
): OptimalityEvidence {
  const incumbentRaw = response.incumbent_objective ?? objective;
  const incumbent = incumbentRaw === undefined
    ? undefined
    : finiteWithin(incumbentRaw, policy.maxMagnitude, "/incumbent_objective");
  if (objective !== undefined && incumbent !== undefined && !nearlyEqual(objective, incumbent, policy)) {
    fail("incumbent_objective_mismatch", "/incumbent_objective");
  }
  const bestBound = response.best_bound === undefined
    ? undefined
    : finiteWithin(response.best_bound, policy.maxMagnitude, "/best_bound");
  if (bestBound !== undefined && incumbent !== undefined && objectiveSense) {
    const allowed = tolerance(policy, bestBound, incumbent);
    if (objectiveSense === "maximize" && incumbent - bestBound > allowed) fail("best_bound_invalid", "/best_bound");
    if (objectiveSense === "minimize" && bestBound - incumbent > allowed) fail("best_bound_invalid", "/best_bound");
    if (response.status === "OPTIMAL" && Math.abs(bestBound - incumbent) > allowed) {
      fail("optimal_status_bound_mismatch", "/best_bound");
    }
  }

  let relativeGap: number | undefined;
  if (response.gap !== undefined && response.gap !== null) {
    const supplied = finiteWithin(response.gap, policy.maxMagnitude, "/gap");
    if (supplied < 0 || incumbent === undefined || bestBound === undefined) fail("gap_without_bound_and_incumbent", "/gap");
    const absoluteGap = Math.abs(bestBound - incumbent);
    if (Math.abs(incumbent) <= policy.absoluteTolerance) {
      if (policy.zeroObjectiveGapPolicy === "reject_nonzero_gap" && absoluteGap > tolerance(policy, bestBound, incumbent)) {
        fail("zero_objective_gap_undefined", "/gap");
      }
      relativeGap = absoluteGap;
    } else {
      relativeGap = absoluteGap / Math.abs(incumbent);
    }
    if (!Number.isFinite(relativeGap) || !nearlyEqual(supplied, relativeGap, policy)) fail("gap_mismatch", "/gap");
    if (response.status === "OPTIMAL" && supplied > tolerance(policy, supplied)) fail("optimal_status_gap_mismatch", "/gap");
  }
  return {
    solverStatus: response.status,
    ...(incumbent === undefined ? {} : { incumbentObjective: incumbent }),
    ...(bestBound === undefined ? {} : { bestBound }),
    ...(relativeGap === undefined ? {} : { relativeGap }),
    statement: objectiveSense ? "solver_claim_only" : "not_applicable",
  };
}

function verifyNoSolutionMetadata(
  response: SolverResponse,
  objectiveSense: "maximize" | "minimize" | undefined,
  policy: ModelVerificationPolicy,
): OptimalityEvidence {
  if (response.incumbent_objective !== undefined || (response.gap !== undefined && response.gap !== null)) {
    fail("no_solution_metadata_invalid", "/");
  }
  const boundIsMeaningful = response.status === "TIMEOUT_NO_SOLUTION" && objectiveSense !== undefined;
  if (response.best_bound !== undefined && !boundIsMeaningful) fail("no_solution_bound_invalid", "/best_bound");
  const bestBound = response.best_bound === undefined
    ? undefined
    : finiteWithin(response.best_bound, policy.maxMagnitude, "/best_bound");
  return {
    solverStatus: response.status,
    ...(bestBound === undefined ? {} : { bestBound }),
    statement: bestBound === undefined ? "not_applicable" : "solver_claim_only",
  };
}

function roundedLp(
  spec: AllocationLpProblemSpec,
  checked: LpChecked,
  policy: ModelVerificationPolicy,
): unknown {
  const variables = checked.variables.map((item) => ({ id: item.id, value: rounded(item.value, policy, `/display/variables/${item.id}`) }));
  const roundedValues = new Map(variables.map((item) => [item.id, item.value]));
  for (const item of checked.variables) {
    if (!nearlyEqual(item.value, roundedValues.get(item.id)!, policy)) fail("rounding_changes_decision", `/display/variables/${item.id}`);
  }
  for (const [index, variable] of spec.model.variables.entries()) {
    const value = roundedValues.get(variable.id)!;
    if (variable.lower_bound && value < variable.lower_bound.value - tolerance(policy, value, variable.lower_bound.value)) fail("rounding_breaks_lower_bound", `/display/variables/${index}`);
    if (variable.upper_bound && value > variable.upper_bound.value + tolerance(policy, value, variable.upper_bound.value)) fail("rounding_breaks_upper_bound", `/display/variables/${index}`);
  }
  for (const [index, constraint] of spec.model.constraints.entries()) {
    const lhs = compensatedSum(constraint.terms.map((term) => checkedMultiply(term.coefficient.value, roundedValues.get(term.variable_id)!, policy, `/display/constraints/${index}`)), policy, `/display/constraints/${index}`);
    const rhs = constraint.rhs.value;
    const allowed = tolerance(policy, lhs, rhs);
    if ((constraint.sense === "le" && lhs - rhs > allowed) || (constraint.sense === "ge" && rhs - lhs > allowed) || (constraint.sense === "eq" && Math.abs(lhs - rhs) > allowed)) fail("rounding_breaks_constraint", `/display/constraints/${index}`);
  }
  const objective = rounded(compensatedSum(spec.model.objective.terms.map((term) => checkedMultiply(term.coefficient.value, roundedValues.get(term.variable_id)!, policy, "/display/objective")), policy, "/display/objective"), policy, "/display/objective");
  if (!nearlyEqual(objective, checked.objective, policy)) {
    fail("rounding_changes_objective", "/display/objective");
  }
  return { objective, variables };
}

function roundedMip(
  spec: PortfolioMipProblemSpec,
  checked: MipChecked,
  policy: ModelVerificationPolicy,
): unknown {
  const objective = rounded(checked.objective, policy, "/display/objective");
  if (!nearlyEqual(objective, checked.objective, policy)) {
    fail("rounding_changes_objective", "/display/objective");
  }
  const selectedSet = new Set(checked.selected);
  for (const id of checked.selected) {
    const alternative = spec.model.alternatives.find((item) => item.id === id)!;
    for (const required of alternative.requires) if (!selectedSet.has(required)) fail("rounding_breaks_mip_selection", `/display/selected_alternative_ids/${id}`);
  }
  return { objective, selected_alternative_ids: checked.selected };
}

/**
 * Validates the confirmed request, binds it to a trusted model registry policy,
 * and independently recomputes solution feasibility/objectives. A failed check
 * throws VerificationError and never returns a report-shaped object.
 */
export function verifySolveResult(
  requestValue: unknown,
  responseValue: unknown,
  policy: ModelVerificationPolicy,
): VerificationResult {
  const requestValidation = validateSolveRequest(requestValue);
  if (!requestValidation.success) {
    const first = requestValidation.errors[0];
    fail(first?.code ?? "invalid_solve_request", first?.path ?? "/");
  }
  const request = requestValidation.data as unknown as SolveRequestLike;
  assertPolicy(policy, request);
  const effectivePolicy: ModelVerificationPolicy = {
    ...policy,
    maxMagnitude: Math.min(policy.maxMagnitude, request.limits.max_magnitude),
  };
  const responseValidation = validateSolverResponse(responseValue);
  if (!responseValidation.success) {
    const first = responseValidation.errors[0];
    fail(first?.code ?? "invalid_solver_response", first?.path ?? "/");
  }
  const response = responseValidation.data as unknown as SolverResponse;
  if (response.request_id !== request.request_id) fail("request_id_mismatch", "/request_id");
  if (response.model_key !== request.model.key || response.model_key !== policy.modelKey) fail("model_key_mismatch", "/model_key");
  if (response.model_version !== request.model.version || response.model_version !== policy.modelVersion) fail("model_version_mismatch", "/model_version");
  finiteWithin(response.duration_ms, 300_000, "/duration_ms");

  const spec = request.problem_spec;
  if (
    request.confirmation.scenario_ids.length > 0
    || spec.scenarios.some((scenario) => scenario.overrides.length > 0)
  ) {
    fail("scenario_resolution_required", "/confirmation/scenario_ids");
  }
  validateMeasurementMagnitudes(spec.model, effectivePolicy, "/problem_spec/model");
  validateMeasurementMagnitudes(spec.scenarios, effectivePolicy, "/problem_spec/scenarios");
  if (
    spec.family === "mcda_wsm"
    && (response.status !== "FEASIBLE" || response.gap !== undefined || response.best_bound !== undefined || response.incumbent_objective !== undefined)
  ) {
    fail("wsm_solver_metadata_forbidden", "/");
  }
  if (spec.family === "mcda_wsm" && response.status !== "FEASIBLE") {
    fail("wsm_status_invalid", "/status");
  }
  const specDigest = problemSpecDigest(spec);
  if (specDigest !== request.spec_digest) fail("spec_digest_mismatch", "/spec_digest");
  const noSolutionObjectiveSense = spec.family === "allocation_lp"
    ? spec.model.objective.sense
    : spec.family === "portfolio_mip"
      ? spec.model.objective_sense
      : undefined;
  if (NO_SOLUTION_STATUSES.has(response.status)) {
    const optimalityForNoSolution = verifyNoSolutionMetadata(response, noSolutionObjectiveSense, effectivePolicy);
    return {
      kind: "no_solution",
      requestId: request.request_id,
      problemId: spec.problem_id,
      family: spec.family,
      solverStatus: response.status,
      optimality: optimalityForNoSolution,
    };
  }
  if (!response.solution) fail("solution_required", "/solution");

  let objective: number | undefined;
  let objectiveSense: "maximize" | "minimize" | undefined;
  let verifiedValues: unknown;
  let display: unknown;
  if (spec.family === "allocation_lp") {
    objectiveSense = spec.model.objective.sense;
    const checked = checkLp(spec, response.solution, effectivePolicy);
    objective = checked.objective;
    verifiedValues = { objective: checked.objective, variables: checked.variables };
    display = roundedLp(spec, checked, effectivePolicy);
  } else if (spec.family === "portfolio_mip") {
    objectiveSense = spec.model.objective_sense;
    const checked = checkMip(spec, response.solution, effectivePolicy);
    objective = checked.objective;
    verifiedValues = { objective: checked.objective, selected_alternative_ids: checked.selected };
    display = roundedMip(spec, checked, effectivePolicy);
  } else {
    const checked = checkWsm(spec, response.solution, effectivePolicy);
    verifiedValues = { ranked_alternatives: checked.ranked };
    display = { ranked_alternatives: checked.display };
  }
  const optimality = verifyOptimalityMetadata(response, objective, objectiveSense, effectivePolicy);
  return {
    kind: "verified",
    solution: {
      requestId: request.request_id,
      problemId: spec.problem_id,
      family: spec.family,
      specDigest,
      confirmationDigest: request.confirmation.digest,
      solverProfileDigest: request.model.solver_profile_digest,
      solverModel: { key: request.model.key, version: request.model.version },
      solverStatus: response.status,
      feasibility: "verified",
      optimality,
      verifiedValues,
      display,
      runScope: { kind: "base" },
    },
  };
}
