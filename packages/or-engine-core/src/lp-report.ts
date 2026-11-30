import type { AllocationLpProblemSpec, SolverStatus } from "@ai-os/or-contracts";
import type { OptimalityEvidence, SolveRequestLike, VerificationResult } from "./types.ts";

export interface LpSensitivitySweep {
  target_type: "constraint_rhs" | "objective_coefficient";
  target_id: string;
  min_value: number;
  max_value: number;
  feasible_points: number;
  max_abs_objective_delta: number;
}

export interface LpDualSummary {
  shadow_price: number;
  allowable_rhs_min: number | null;
  allowable_rhs_max: number | null;
}

export interface LpAnalysisInput {
  duals?: Record<string, LpDualSummary>;
  sweeps?: LpSensitivitySweep[];
}

export interface LpReportFact {
  fact_id: string;
  subject_id: string;
  value: number;
  unit: string;
  source: string;
  comparator: "eq" | "le" | "ge";
  method: "verifier_recomputed" | "solver_output" | "sensitivity_sweep";
}

export interface LpDecisionReport {
  schema_version: "or.lp-report.v1";
  request_id: string;
  problem_id: string;
  family: "allocation_lp";
  solver_status: SolverStatus;
  feasibility: "verified" | "none";
  optimality: OptimalityEvidence;
  objective_unit: string;
  verified_solution: {
    objective: number;
    variables: Array<{ id: string; value: number; unit: string }>;
  } | null;
  facts: LpReportFact[];
  assumptions: Array<{ id: string; code: string; source_ref: string }>;
  limits: SolveRequestLike["limits"];
}

export function buildLpReport(
  request: SolveRequestLike,
  verification: VerificationResult,
  analysis?: LpAnalysisInput,
): LpDecisionReport {
  if (request.problem_spec.family !== "allocation_lp") {
    throw new TypeError("buildLpReport requires allocation_lp problem_spec");
  }
  const spec = request.problem_spec as AllocationLpProblemSpec;
  const facts: LpReportFact[] = [];
  const assumptions = spec.assumptions.map((a) => ({
    id: a.id,
    code: a.code,
    source_ref: a.provenance.source_ref,
  }));

  if (verification.kind === "no_solution") {
    return {
      schema_version: "or.lp-report.v1",
      request_id: request.request_id,
      problem_id: spec.problem_id,
      family: "allocation_lp",
      solver_status: verification.solverStatus,
      feasibility: "none",
      optimality: verification.optimality,
      objective_unit: spec.model.objective.unit,
      verified_solution: null,
      facts,
      assumptions,
      limits: request.limits,
    };
  }

  const verifiedValues = verification.solution.verifiedValues as {
    objective: number;
    variables: Array<{ id: string; value: number }>;
  };
  const varUnits = new Map(spec.model.variables.map((v) => [v.id, v.unit]));
  const varMap = new Map(verifiedValues.variables.map((v) => [v.id, v.value]));

  facts.push({
    fact_id: "fact_objective_value",
    subject_id: spec.problem_id,
    value: verifiedValues.objective,
    unit: spec.model.objective.unit,
    source: `spec:${verification.solution.specDigest.slice(0, 12)}`,
    comparator: "eq",
    method: "verifier_recomputed",
  });

  for (const item of verifiedValues.variables) {
    const unit = varUnits.get(item.id) ?? "1";
    facts.push({
      fact_id: `fact_var_${item.id}`,
      subject_id: item.id,
      value: item.value,
      unit,
      source: `spec:${verification.solution.specDigest.slice(0, 12)}`,
      comparator: "eq",
      method: "verifier_recomputed",
    });
  }

  for (const constraint of spec.model.constraints) {
    const lhs = constraint.terms.reduce(
      (sum, term) => sum + term.coefficient.value * (varMap.get(term.variable_id) ?? 0),
      0,
    );
    facts.push({
      fact_id: `fact_constraint_lhs_${constraint.id}`,
      subject_id: constraint.id,
      value: lhs,
      unit: constraint.unit,
      source: `constraint:${constraint.id}`,
      comparator: constraint.sense,
      method: "verifier_recomputed",
    });
    const dual = analysis?.duals?.[constraint.id];
    if (dual && Number.isFinite(dual.shadow_price)) {
      facts.push({
        fact_id: `fact_dual_${constraint.id}`,
        subject_id: constraint.id,
        value: dual.shadow_price,
        unit: `${spec.model.objective.unit}/${constraint.unit}`,
        source: `solver_dual:${constraint.id}`,
        comparator: "eq",
        method: "solver_output",
      });
    }
  }

  for (const sweep of analysis?.sweeps ?? []) {
    facts.push({
      fact_id: `fact_sweep_${sweep.target_type}_${sweep.target_id}`,
      subject_id: sweep.target_id,
      value: sweep.max_abs_objective_delta,
      unit: spec.model.objective.unit,
      source: `sensitivity:${sweep.target_type}:${sweep.target_id}`,
      comparator: "le",
      method: "sensitivity_sweep",
    });
  }

  return {
    schema_version: "or.lp-report.v1",
    request_id: request.request_id,
    problem_id: spec.problem_id,
    family: "allocation_lp",
    solver_status: verification.solution.solverStatus,
    feasibility: "verified",
    optimality: verification.solution.optimality,
    objective_unit: spec.model.objective.unit,
    verified_solution: {
      objective: verifiedValues.objective,
      variables: verifiedValues.variables.map((v) => ({
        id: v.id,
        value: v.value,
        unit: varUnits.get(v.id) ?? "1",
      })),
    },
    facts,
    assumptions,
    limits: request.limits,
  };
}

export function verifyReportFacts(report: LpDecisionReport): { valid: boolean; reason?: string } {
  const seenIds = new Set<string>();
  for (const fact of report.facts) {
    if (!fact.fact_id || !fact.source || !fact.unit) {
      return { valid: false, reason: "missing_fact_metadata" };
    }
    if (seenIds.has(fact.fact_id)) {
      return { valid: false, reason: `duplicate_fact_id:${fact.fact_id}` };
    }
    seenIds.add(fact.fact_id);
    if (!Number.isFinite(fact.value)) {
      return { valid: false, reason: `non_finite_fact:${fact.fact_id}` };
    }
  }

  if (report.verified_solution) {
    const objFact = report.facts.find((f) => f.fact_id === "fact_objective_value");
    if (!objFact || objFact.value !== report.verified_solution.objective) {
      return { valid: false, reason: "objective_fact_mismatch" };
    }
    for (const v of report.verified_solution.variables) {
      const varFact = report.facts.find((f) => f.fact_id === `fact_var_${v.id}`);
      if (!varFact || varFact.value !== v.value || varFact.unit !== v.unit) {
        return { valid: false, reason: `variable_fact_mismatch:${v.id}` };
      }
    }
    const allowedSubjects = new Set<string>([
      report.problem_id,
      ...report.verified_solution.variables.map((v) => v.id),
      ...report.facts
        .filter((f) => f.source.startsWith("constraint:") || f.source.startsWith("solver_dual:") || f.source.startsWith("sensitivity:"))
        .map((f) => f.subject_id),
    ]);
    for (const fact of report.facts) {
      if (!allowedSubjects.has(fact.subject_id)) {
        return { valid: false, reason: `ungrounded_subject:${fact.fact_id}` };
      }
      const hasGroundedSource =
        fact.source.startsWith("spec:") ||
        fact.source.startsWith("constraint:") ||
        fact.source.startsWith("solver_dual:") ||
        fact.source.startsWith("sensitivity:");
      if (!hasGroundedSource) {
        return { valid: false, reason: `ungrounded_source:${fact.fact_id}` };
      }
    }
  }

  return { valid: true };
}

export function renderLpReportSummary(report: LpDecisionReport, locale: "ar" | "en"): string {
  const verification = verifyReportFacts(report);
  if (!verification.valid) {
    throw new Error(`Refusing to render unverified report: ${verification.reason}`);
  }
  if (!report.verified_solution) {
    return locale === "ar"
      ? `حالة الحل: ${report.solver_status} (لا يوجد حل متحقق منه للمسألة ${report.problem_id}).`
      : `Solver status: ${report.solver_status} (no verified solution for ${report.problem_id}).`;
  }
  const objFact = report.facts.find((f) => f.fact_id === "fact_objective_value")!;
  const varLines = report.verified_solution.variables
    .map((v) => `${v.id}=${v.value} ${v.unit}`)
    .join(", ");
  if (locale === "ar") {
    return `الحالة: ${report.solver_status} | قيمة الهدف: ${objFact.value} ${objFact.unit} | المتغيرات: ${varLines}`;
  }
  return `Status: ${report.solver_status} | Objective: ${objFact.value} ${objFact.unit} | Variables: ${varLines}`;
}
