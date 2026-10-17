// ─────────────────────────────────────────────────────────────────────────────
// Agent Decision-Making & Bayesian Governance Engine
// Enforces intellectual honesty, RACS (Risk-Adjusted Confidence Score),
// Type 1 vs Type 2 decision categorization, and anti-bias verification.
// ─────────────────────────────────────────────────────────────────────────────

import type { Verdict } from "@/lib/types";

export type EvidenceRung = 1 | 2 | 3 | 4 | 5;

export interface ScoredEvidenceSignal {
  id?: string;
  claim: string;
  rung: EvidenceRung;
  source_type: string;
  source_url?: string;
  grounded: boolean;
  sample_size?: number;
}

export interface EvaluatedAssumption {
  id: string;
  statement: string;
  risk_level: "low" | "medium" | "high" | "critical";
  status: "untested" | "testing" | "validated" | "invalidated";
  evidence_ids?: string[];
}

export type DecisionType = "type_1_irreversible" | "type_2_reversible";

export interface RacsBreakdown {
  score: number; // 0.0 to 1.0
  evidence_weight: number; // 0.0 to 1.0
  sample_coverage: number; // 0.0 to 1.0
  assumption_clearance: number; // 0.0 to 1.0
  confidence: "high" | "medium" | "low" | "insufficient";
}

export interface DecisionEvaluation {
  verdict: Verdict;
  confidence: "high" | "medium" | "low" | "insufficient";
  decision_type: DecisionType;
  requires_user_confirmation: boolean;
  racs: RacsBreakdown;
  fatal_flaws: string[];
  positive_signals: string[];
  bias_warnings: string[];
  rationale: string;
  next_experiment?: string;
}

/**
 * Classify customer evidence according to the 5-Rung Commitment Ladder:
 * Rung 1: Verbal compliments & generic opinions (No sacrifice)
 * Rung 2: Stated intent & hypothetical interest ("I would buy this")
 * Rung 3: Time & effort investment (Attending 60m workshop, workflow walkthrough)
 * Rung 4: Reputation & private data access (Letter of intent, data export, intro to boss)
 * Rung 5: Financial commitment & upfront deposit (Paid invoice, cash deposit, contract)
 */
export function classifyEvidenceRung(
  evidenceType: string,
  claimText: string,
  strength?: string | null
): EvidenceRung {
  const lower = `${evidenceType} ${claimText} ${strength ?? ""}`.toLowerCase();

  // Rung 5: Financial commitment
  if (
    lower.includes("paid") ||
    lower.includes("deposit") ||
    lower.includes("contract") ||
    lower.includes("invoice") ||
    lower.includes("credit card") ||
    lower.includes("pre-order") ||
    lower.includes("subscription started")
  ) {
    return 5;
  }

  // Rung 4: Reputation / Data / Signed LOI
  if (
    lower.includes("loi") ||
    lower.includes("letter of intent") ||
    lower.includes("shared data") ||
    lower.includes("contact shared") ||
    lower.includes("intro to decision maker") ||
    lower.includes("pilot agreement") ||
    lower.includes("nda")
  ) {
    return 4;
  }

  // Rung 3: Time / Effort / Workflow participation
  if (
    lower.includes("interview") ||
    lower.includes("time spent") ||
    lower.includes("workshop") ||
    lower.includes("demo session") ||
    lower.includes("screen share") ||
    lower.includes("tested prototype")
  ) {
    return 3;
  }

  // Rung 2: Stated intent
  if (
    lower.includes("would use") ||
    lower.includes("would buy") ||
    lower.includes("interested in") ||
    lower.includes("intent") ||
    lower.includes("survey answer")
  ) {
    return 2;
  }

  // Rung 1: Default opinion / compliment
  return 1;
}

/**
 * Compute the Risk-Adjusted Confidence Score (RACS):
 * RACS = (Evidence_Weight * 0.5) + (Sample_Coverage * 0.3) + (Assumption_Clearance * 0.2)
 */
export function calculateRacs(
  evidence: ScoredEvidenceSignal[],
  sampleSize: number,
  assumptions: EvaluatedAssumption[]
): RacsBreakdown {
  // 1. Evidence Weight: Average rung of verified grounded evidence normalized to 0-1
  const groundedSignals = evidence.filter((e) => e.grounded);
  const avgRung =
    groundedSignals.length > 0
      ? groundedSignals.reduce((acc, s) => acc + s.rung, 0) / groundedSignals.length
      : 1.0;
  const evidence_weight = Math.min(1.0, Math.max(0.0, (avgRung - 1.0) / 4.0));

  // 2. Sample Coverage: Reaches 1.0 at n >= 30 respondents
  const sample_coverage = Math.min(1.0, Math.max(0.0, sampleSize / 30));

  // 3. Assumption Risk Clearance: % of high/critical assumptions validated
  const highRiskAssumptions = assumptions.filter(
    (a) => a.risk_level === "critical" || a.risk_level === "high"
  );
  const clearedAssumptions = highRiskAssumptions.filter(
    (a) => a.status === "validated"
  );
  const assumption_clearance =
    highRiskAssumptions.length > 0
      ? clearedAssumptions.length / highRiskAssumptions.length
      : 0.5;

  const score = Number(
    (
      evidence_weight * 0.5 +
      sample_coverage * 0.3 +
      assumption_clearance * 0.2
    ).toFixed(2)
  );

  let confidence: RacsBreakdown["confidence"] = "insufficient";
  if (score >= 0.75) confidence = "high";
  else if (score >= 0.5) confidence = "medium";
  else if (score >= 0.25) confidence = "low";

  return {
    score,
    evidence_weight: Number(evidence_weight.toFixed(2)),
    sample_coverage: Number(sample_coverage.toFixed(2)),
    assumption_clearance: Number(assumption_clearance.toFixed(2)),
    confidence,
  };
}

/**
 * Detect cognitive optimism biases & vanity metrics in founder claims.
 */
export function detectFounderBias(text: string): string[] {
  const warnings: string[] = [];
  const lower = text.toLowerCase();

  if (
    lower.includes("everyone loves") ||
    lower.includes("everyone wants") ||
    lower.includes("كل الناس عاجبها") ||
    lower.includes("محدش بيرفض")
  ) {
    warnings.push(
      "Compliment Bias: Universal praise without financial or time commitment is a false positive signal (Mom Test Rule #1)."
    );
  }

  if (
    lower.includes("no competition") ||
    lower.includes("no competitors") ||
    lower.includes("مفيش منافس") ||
    lower.includes("اول واحد في العالم")
  ) {
    warnings.push(
      "Competitor Blindness: The #1 competitor is always the Status Quo (doing nothing, Excel, WhatsApp, or manual labor)."
    );
  }

  if (
    lower.includes("viral growth") ||
    lower.includes("massive market") ||
    lower.includes("سوق بمليارات")
  ) {
    warnings.push(
      "Top-Down Delusion: Top-down market sizing is irrelevant for early-stage validation. Require bottom-up ICP proof."
    );
  }

  return warnings;
}

/**
 * Master Decision Synthesis Engine:
 * Implements hard evidence gates, Type 1 vs Type 2 decisions, and actionable verdicts.
 */
export function evaluateAgentDecision(params: {
  startupName: string;
  domain?: string;
  evidence: ScoredEvidenceSignal[];
  sampleSize: number;
  assumptions: EvaluatedAssumption[];
  proposedVerdict?: Verdict;
  isIrreversiblePivotOrStop?: boolean;
}): DecisionEvaluation {
  const {
    startupName,
    evidence,
    sampleSize,
    assumptions,
    proposedVerdict = "test_more",
    isIrreversiblePivotOrStop = false,
  } = params;

  const groundedEvidence = evidence.filter((e) => e.grounded);
  const racs = calculateRacs(groundedEvidence, sampleSize, assumptions);

  const fatalFlaws: string[] = [];
  const positiveSignals: string[] = [];

  // Check Gate 2: Stop triggers (Kill-Zone violations)
  const invalidatedCritical = assumptions.filter(
    (a) => a.risk_level === "critical" && a.status === "invalidated"
  );
  if (invalidatedCritical.length > 0) {
    for (const crit of invalidatedCritical) {
      fatalFlaws.push(`Critical assumption disproven: "${crit.statement}"`);
    }
  }

  // Check primary commitments
  const strongCommitments = groundedEvidence.filter((e) => e.rung >= 4);
  if (strongCommitments.length >= 3) {
    positiveSignals.push(
      `${strongCommitments.length} verified commitment signals at Rung 4+ (LOIs / Pre-orders / Time commitments).`
    );
  }

  // Gate 1: Requirements for "GO" verdict:
  // - >= 1 primary evidence at Rung 4+
  // - Sample size >= 15
  // - Zero invalidated critical assumptions
  // - RACS >= 0.50 (Medium/High confidence)
  const canGo =
    strongCommitments.length >= 1 &&
    sampleSize >= 15 &&
    invalidatedCritical.length === 0 &&
    racs.score >= 0.5;

  let verdict: Verdict = "test_more";
  let decisionType: DecisionType = "type_2_reversible";
  let requiresUserConfirmation = false;
  let rationale = "";
  let nextExperiment: string | undefined = undefined;

  if (fatalFlaws.length > 0) {
    verdict = "stop";
    decisionType = "type_1_irreversible";
    requiresUserConfirmation = true;
    rationale = `Core foundation invalidated: ${fatalFlaws[0]}. Immediate halt recommended to prevent capital waste.`;
    nextExperiment = "Pivot teardown: Identify adjacent ICP or solve a validated high-urgency pain.";
  } else if (canGo && (proposedVerdict === "go" || racs.score >= 0.65)) {
    verdict = "go";
    decisionType = isIrreversiblePivotOrStop ? "type_1_irreversible" : "type_2_reversible";
    requiresUserConfirmation = isIrreversiblePivotOrStop;
    rationale = `Strong empirical demand validated across ${sampleSize} prospects with RACS confidence score of ${Math.round(racs.score * 100)}%. Proceed with disciplined GTM roll-out.`;
    nextExperiment = "Launch private cohort pilot with first 10 committed customers.";
  } else if (groundedEvidence.some((e) => e.rung >= 2) || sampleSize >= 5) {
    verdict = "iterate";
    decisionType = "type_2_reversible";
    requiresUserConfirmation = false;
    rationale = `Promising early signal detected, but market pricing or ICP narrowing is needed before full capital commitment (RACS: ${Math.round(racs.score * 100)}%).`;
    nextExperiment = "Run price-sensitivity experiment or interview 5 decision-makers from adjacent sub-segment.";
  } else {
    verdict = "test_more";
    decisionType = "type_2_reversible";
    requiresUserConfirmation = false;
    rationale = `Sample size (n=${sampleSize}) is too thin to make a definitive capital decision. More empirical evidence required.`;
    nextExperiment = "Conduct 10 structured customer discovery interviews using The Mom Test framework.";
  }

  // Collect bias warnings
  const allClaimsText = evidence.map((e) => e.claim).join(" ");
  const bias_warnings = detectFounderBias(allClaimsText);

  return {
    verdict,
    confidence: racs.confidence,
    decision_type: decisionType,
    requires_user_confirmation: requiresUserConfirmation,
    racs,
    fatal_flaws: fatalFlaws,
    positive_signals: positiveSignals,
    bias_warnings,
    rationale,
    next_experiment: nextExperiment,
  };
}
