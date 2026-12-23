import { stagePosition, TRACKS } from "./tracks";

export type GateDimension = "desirability" | "feasibility" | "viability" | "resilience";

export interface GateCriterion {
  key: string;
  dimension: GateDimension;
  required: true;
  evidence_rule: "primary" | "behavior" | "commitment" | "measured";
}

export interface GateAssessment {
  criterion_key: string;
  gate_version?: number;
  status: "pending" | "testing" | "passed" | "needs_work";
  planned_experiment: string;
  due_date: string | null;
  owner_id: string | null;
  target: string;
  observed: string;
  rationale: string;
  evidence_ids: string[];
  updated_at?: string;
}

export interface GateEvidence {
  id: string;
  evidence_type: string;
  strength: string;
  source_type: string | null;
  grounding_status?: string | null;
}

export const VENTURE_JOURNEY = TRACKS.venture_journey.steps;
export const VENTURE_GATE_VERSION = 1;

/**
 * Required evidence questions, not universal numeric benchmarks. Teams set a
 * target appropriate to their customer, business model, market and risk, then
 * record the observed result and attach source evidence before passing a gate.
 */
export const VENTURE_GATES: Record<string, GateCriterion[]> = {
  problem_solution_fit: [
    { key: "customer_problem", dimension: "desirability", required: true, evidence_rule: "primary" },
    { key: "current_alternative", dimension: "desirability", required: true, evidence_rule: "primary" },
    { key: "solution_behavior", dimension: "desirability", required: true, evidence_rule: "behavior" },
    { key: "critical_risks", dimension: "feasibility", required: true, evidence_rule: "primary" },
  ],
  product_market_fit: [
    { key: "specific_segment", dimension: "desirability", required: true, evidence_rule: "primary" },
    { key: "repeat_usage", dimension: "desirability", required: true, evidence_rule: "behavior" },
    { key: "retention_cohorts", dimension: "desirability", required: true, evidence_rule: "measured" },
    { key: "pull_and_referrals", dimension: "desirability", required: true, evidence_rule: "behavior" },
  ],
  business_model_fit: [
    { key: "payer_and_price", dimension: "viability", required: true, evidence_rule: "commitment" },
    { key: "unit_economics", dimension: "viability", required: true, evidence_rule: "measured" },
    { key: "repeatable_channel", dimension: "viability", required: true, evidence_rule: "measured" },
    { key: "delivery_capacity", dimension: "feasibility", required: true, evidence_rule: "measured" },
  ],
  growth: [
    { key: "acquisition_loop", dimension: "viability", required: true, evidence_rule: "measured" },
    { key: "cohort_quality", dimension: "desirability", required: true, evidence_rule: "measured" },
    { key: "contribution_path", dimension: "viability", required: true, evidence_rule: "measured" },
    { key: "operating_capacity", dimension: "feasibility", required: true, evidence_rule: "measured" },
  ],
  scale: [
    { key: "repeatable_unit_economics", dimension: "viability", required: true, evidence_rule: "measured" },
    { key: "market_replication", dimension: "desirability", required: true, evidence_rule: "behavior" },
    { key: "reliable_operations", dimension: "feasibility", required: true, evidence_rule: "measured" },
    { key: "capital_and_risk", dimension: "resilience", required: true, evidence_rule: "measured" },
  ],
  mature: [
    { key: "durable_customer_value", dimension: "desirability", required: true, evidence_rule: "measured" },
    { key: "durable_economics", dimension: "viability", required: true, evidence_rule: "measured" },
    { key: "resilience_and_governance", dimension: "resilience", required: true, evidence_rule: "measured" },
    { key: "strategic_options", dimension: "resilience", required: true, evidence_rule: "primary" },
  ],
};

export function getVentureGate(stage: string): GateCriterion[] | null {
  return VENTURE_GATES[stage] ?? null;
}

export function evidenceMeetsGateRule(
  criterion: GateCriterion,
  evidence: GateEvidence,
): boolean {
  if (evidence.evidence_type !== "primary") return false;
  if (["unverified", "quarantined"].includes(evidence.grounding_status ?? "")) return false;
  if (criterion.evidence_rule === "primary") {
    return ["time_given", "contact_shared", "commitment"].includes(evidence.strength);
  }
  if (criterion.evidence_rule === "commitment") {
    return evidence.strength === "contact_shared" || evidence.strength === "commitment";
  }
  if (criterion.evidence_rule === "behavior") {
    return evidence.source_type === "usage_data" || evidence.source_type === "preorder" ||
      (evidence.source_type === "interview" &&
        ["time_given", "contact_shared", "commitment"].includes(evidence.strength));
  }
  return evidence.source_type === "usage_data" || evidence.source_type === "preorder";
}

export function isVentureGateComplete(
  stage: string,
  assessments: GateAssessment[],
  evidenceById: Map<string, GateEvidence>,
): boolean {
  const criteria = getVentureGate(stage);
  if (!criteria) return false;
  const byKey = new Map(assessments.map((assessment) => [assessment.criterion_key, assessment]));
  return criteria.every((criterion) => {
    if (!criterion.required) return true;
    const assessment = byKey.get(criterion.key);
    return assessment?.status === "passed" &&
      !!assessment.target.trim() &&
      !!assessment.planned_experiment.trim() &&
      !!assessment.due_date &&
      !!assessment.observed.trim() &&
      !!assessment.rationale.trim() &&
      assessment.evidence_ids.some((id) => {
        const evidence = evidenceById.get(id);
        return evidence ? evidenceMeetsGateRule(criterion, evidence) : false;
      });
  });
}

export function nextVentureStage(stage: string): string | null {
  const index = stagePosition(VENTURE_JOURNEY, stage);
  return index >= 0 ? VENTURE_JOURNEY[index + 1]?.key ?? null : null;
}
