import { problemSpecDigest, type AllocationLpProblemSpec } from "@ai-os/or-contracts";

export interface ScenarioDiffEntry {
  input_id: string;
  base_value: number;
  scenario_value: number;
  unit: string;
  source_ref: string;
}

export interface ResolvedScenarioResult {
  scenario_id: string;
  kind: "optimistic" | "pessimistic";
  resolved_spec: AllocationLpProblemSpec;
  resolved_spec_digest: string;
  diff: ScenarioDiffEntry[];
}

export function resolveScenarioSpec(
  baseSpec: AllocationLpProblemSpec,
  scenarioId: string,
): ResolvedScenarioResult {
  const scenario = baseSpec.scenarios.find((s) => s.id === scenarioId);
  if (!scenario) {
    throw new Error(`Scenario not found: ${scenarioId}`);
  }
  const cloned = structuredClone(baseSpec) as AllocationLpProblemSpec;
  const overrideMap = new Map(scenario.overrides.map((o) => [o.input_id, o]));
  const diff: ScenarioDiffEntry[] = [];

  for (const term of cloned.model.objective.terms) {
    const ov = overrideMap.get(term.coefficient.id);
    if (ov) {
      diff.push({
        input_id: term.coefficient.id,
        base_value: term.coefficient.value,
        scenario_value: ov.value,
        unit: ov.unit,
        source_ref: ov.provenance.source_ref,
      });
      term.coefficient.value = ov.value;
    }
  }
  for (const constraint of cloned.model.constraints) {
    const ov = overrideMap.get(constraint.rhs.id);
    if (ov) {
      diff.push({
        input_id: constraint.rhs.id,
        base_value: constraint.rhs.value,
        scenario_value: ov.value,
        unit: ov.unit,
        source_ref: ov.provenance.source_ref,
      });
      constraint.rhs.value = ov.value;
    }
  }
  cloned.scenarios = [];
  return {
    scenario_id: scenario.id,
    kind: scenario.kind,
    resolved_spec: cloned,
    resolved_spec_digest: problemSpecDigest(cloned),
    diff,
  };
}

export type InputSensitivityClassification =
  | {
      input_id: string;
      decision_relevant: boolean;
      status: "unclassified";
    }
  | {
      input_id: string;
      decision_relevant: boolean;
      status: "owner_fixed_excluded";
      source: string;
      reason: string;
    }
  | {
      input_id: string;
      decision_relevant: boolean;
      status: "uncertainty_range";
      min_value: number;
      max_value: number;
      unit: string;
      max_abs_objective_delta: number;
      flip_detected: boolean;
    };

export interface Ac6SensitivityGateResult {
  ac6_satisfied: boolean;
  recommendation_allowed: boolean;
  next_question_input_id: string | null;
  analyzed_count: number;
  top_three: Array<{
    input_id: string;
    max_abs_objective_delta: number;
    flip_detected: boolean;
  }>;
  reason?: string;
}

export function evaluateAc6SensitivityGate(
  inputs: InputSensitivityClassification[],
): Ac6SensitivityGateResult {
  const unclassified = inputs.find((i) => i.decision_relevant && i.status === "unclassified");
  if (unclassified) {
    return {
      ac6_satisfied: false,
      recommendation_allowed: false,
      next_question_input_id: unclassified.input_id,
      analyzed_count: 0,
      top_three: [],
      reason: "unclassified_decision_relevant_input",
    };
  }

  const analyzed = inputs.filter(
    (i): i is Extract<InputSensitivityClassification, { status: "uncertainty_range" }> =>
      i.decision_relevant && i.status === "uncertainty_range",
  );
  const sorted = [...analyzed].sort(
    (a, b) => b.max_abs_objective_delta - a.max_abs_objective_delta,
  );
  const topThree = sorted.slice(0, 3).map((item) => ({
    input_id: item.input_id,
    max_abs_objective_delta: item.max_abs_objective_delta,
    flip_detected: item.flip_detected,
  }));

  if (analyzed.length < 3) {
    return {
      ac6_satisfied: false,
      recommendation_allowed: false,
      next_question_input_id: null,
      analyzed_count: analyzed.length,
      top_three: topThree,
      reason: "fewer_than_3_sensitivity_inputs",
    };
  }

  return {
    ac6_satisfied: true,
    recommendation_allowed: true,
    next_question_input_id: null,
    analyzed_count: analyzed.length,
    top_three: topThree,
  };
}

export interface Ac5RelaxationResult {
  ac5_satisfied: boolean;
  recommendation_allowed: boolean;
  requires_owner_approval: boolean;
  reason?: string;
}

export function evaluateAc5RelaxationGate(params: {
  eligibleConstraintCount: number;
  proposedRelaxations: Array<{ constraint_id: string; slack: number }>;
  ownerApprovedRevisedSpec: boolean;
}): Ac5RelaxationResult {
  if (params.eligibleConstraintCount === 0 || params.proposedRelaxations.length === 0) {
    return {
      ac5_satisfied: false,
      recommendation_allowed: false,
      requires_owner_approval: true,
      reason: "no_eligible_relaxation_weights",
    };
  }
  return {
    ac5_satisfied: true,
    recommendation_allowed: params.ownerApprovedRevisedSpec,
    requires_owner_approval: !params.ownerApprovedRevisedSpec,
  };
}
