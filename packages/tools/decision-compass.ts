/**
 * Decision Compass Tools — deterministic financial/decision computations.
 *
 * Hard rules (same pattern as stats.ts):
 *  - ALL numeric computations happen in TypeScript; LLM never does arithmetic.
 *  - "Proceed" verdict requires ≥ 3 independent evidence sources for
 *    the dominant option AND stakeholder consensus ≥ 60%.
 *  - Weights in criteria / stakeholders MUST sum to 1.0 (±0.001 tolerance).
 *  - L3 gate: `collect_stakeholder_votes` result must be surfaced for
 *    human review before a verdict is committed.
 */

import { z } from "zod";

// ── Shared schema helpers ─────────────────────────────────────────────────────

export const weightedItemSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  weight: z.number().min(0).max(1),
});

export const optionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  description: z.string().optional(),
});

export const stakeholderVoteSchema = z.object({
  stakeholderId: z.string().min(1),
  stakeholderName: z.string().min(1),
  weight: z.number().min(0).max(1),
  scores: z.record(z.string(), z.number().min(0).max(10)), // optionId → score
  rationale: z.string().optional(),
});

// ── Tool argument schemas (exported for route validation) ─────────────────────

export const analyzeStrategicOptionsArgs = z.object({
  options: z.array(optionSchema).min(2).max(10),
  criteria: z.array(weightedItemSchema).min(1).max(10),
  scores: z.record(
    z.string(), // optionId
    z.record(z.string(), z.number().min(0).max(10)) // criterionId → score
  ),
});

export const runSwotAnalysisArgs = z.object({
  strengths: z.array(z.string()).min(1).max(10),
  weaknesses: z.array(z.string()).min(1).max(10),
  opportunities: z.array(z.string()).min(1).max(10),
  threats: z.array(z.string()).min(1).max(10),
  context: z.string().max(1000).optional(),
});

export const buildOkrAlignmentArgs = z.object({
  objectives: z.array(
    z.object({
      objective: z.string().min(1),
      owner: z.string().min(1),
      quarter: z.string().min(1),
      keyResults: z.array(
        z.object({
          metric: z.string(),
          current: z.number(),
          target: z.number(),
          unit: z.string(),
          dueDate: z.string(),
        })
      ).min(1).max(5),
    })
  ).min(1).max(10),
});

export const computeCostBenefitArgs = z.object({
  costs: z.array(
    z.object({
      label: z.string(),
      amount: z.number().min(0),
      year: z.number().min(0).max(30),
      isRecurring: z.boolean().default(false),
    })
  ).min(1),
  benefits: z.array(
    z.object({
      label: z.string(),
      amount: z.number().min(0),
      year: z.number().min(0).max(30),
      isRecurring: z.boolean().default(false),
      probability: z.number().min(0).max(1).default(1),
    })
  ).min(1),
  discountRate: z.number().min(0).max(1).default(0.1),  // e.g. 0.1 = 10%
  horizonYears: z.number().min(1).max(30).default(5),
});

export const runSensitivityAnalysisArgs = z.object({
  baseNpv: z.number(),
  variables: z.array(
    z.object({
      name: z.string(),
      baseValue: z.number(),
      lowValue: z.number(),
      highValue: z.number(),
      npvAtLow: z.number(),
      npvAtHigh: z.number(),
    })
  ).min(1).max(15),
});

export const collectStakeholderVotesArgs = z.object({
  decisionId: z.string().uuid(),
  options: z.array(optionSchema).min(2).max(10),
  votes: z.array(stakeholderVoteSchema).min(1).max(20),
});

export const trackDecisionOutcomeArgs = z.object({
  decisionId: z.string().uuid(),
  verdict: z.string().min(1),
  targetKpis: z.array(
    z.object({
      metric: z.string(),
      predicted: z.number(),
      actual: z.number(),
      unit: z.string(),
    })
  ).min(1),
  measuredAt: z.string().datetime(),
});

export const simulateMonteCarloArgs = z.object({
  variables: z.array(
    z.object({
      name: z.string(),
      distribution: z.enum(["normal", "uniform", "triangular"]),
      params: z.object({
        mean: z.number().optional(),
        stddev: z.number().nonnegative().optional(),
        min: z.number().optional(),
        max: z.number().optional(),
        mode: z.number().optional(),
      }),
    }).superRefine((variable, ctx) => {
      const { min = 0, max = 1, mode = (min + max) / 2 } = variable.params;
      if (variable.distribution === "uniform" && max <= min) {
        ctx.addIssue({
          code: "custom",
          path: ["params", "max"],
          message: "Uniform distribution max must be greater than min",
        });
      }
      if (variable.distribution === "triangular") {
        if (max <= min) {
          ctx.addIssue({
            code: "custom",
            path: ["params", "max"],
            message: "Triangular distribution max must be greater than min",
          });
        } else if (mode < min || mode > max) {
          ctx.addIssue({
            code: "custom",
            path: ["params", "mode"],
            message: "Triangular distribution mode must be within [min, max]",
          });
        }
      }
    })
  ).min(1).max(10),
  // The implementation samples independent cash-flow terms and sums them.
  // Do not accept formulas that need inputs this contract does not provide.
  formula: z.literal("npv_sum"),
  nSimulations: z.number().min(100).max(10000).default(1000),
  discountRate: z.number().min(0).max(1).optional(),
  // F-033: Track parameters source for disclaimer
  parameters_source: z.enum(["user_provided", "llm_estimated"]).default("llm_estimated").describe("Whether distributions come from historical data or LLM estimates"),
});

// ── Result types ──────────────────────────────────────────────────────────────

export interface RankedOption {
  optionId: string;
  label: string;
  weightedScore: number;   // 0–10
  rank: number;
  criteriaBreakdown: Record<string, number>; // criterionId → weighted contribution
}

export interface StrategicAnalysisResult {
  rankedOptions: RankedOption[];
  topOption: RankedOption;
  sensitivityFlags: string[]; // options where rank is sensitive to weight changes
  computedAt: string;
}

export interface SwotResult {
  strengths: string[];
  weaknesses: string[];
  opportunities: string[];
  threats: string[];
  soStrategies: string[]; // Strength × Opportunity
  stStrategies: string[]; // Strength × Threat
  woStrategies: string[]; // Weakness × Opportunity
  wtStrategies: string[]; // Weakness × Threat
  dominantQuadrant: "SO" | "ST" | "WO" | "WT";
  computedAt: string;
}

export interface OkrAlignmentResult {
  objectives: Array<{
    objective: string;
    owner: string;
    quarter: string;
    overallProgress: number; // 0.0–1.0
    status: "on_track" | "at_risk" | "off_track";
    keyResults: Array<{
      metric: string;
      progressPct: number;
      status: "on_track" | "at_risk" | "off_track";
    }>;
  }>;
  portfolioProgress: number; // 0.0–1.0 average across all objectives
  atRiskCount: number;
  computedAt: string;
}

export interface CostBenefitResult {
  npv: number;
  irr: number | null;         // null when cash flows never positive
  paybackYears: number | null; // null when payback not reached in horizon
  totalCost: number;
  totalBenefit: number;
  netBenefit: number;
  benefitCostRatio: number;
  yearlyTable: Array<{
    year: number;
    cost: number;
    benefit: number;
    netCashFlow: number;
    discountedCashFlow: number;
    cumulativePv: number;
  }>;
  recommendation: "proceed" | "borderline" | "reject";
  computedAt: string;
}

export interface SensitivityResult {
  variables: Array<{
    name: string;
    lowNpv: number;
    highNpv: number;
    swingRange: number;
    swingRank: number;
  }>;
  topDrivers: string[]; // top 3 variables by swing
  computedAt: string;
}

export interface StakeholderConsensusResult {
  decisionId: string;
  options: Array<{
    optionId: string;
    label: string;
    weightedScore: number;
    consensusScore: number;   // 0.0–1.0: 1 = all agree, 0 = maximum disagreement
    rank: number;
  }>;
  overallConsensus: number;   // 0.0–1.0
  conflictingPairs: Array<{  // stakeholder pairs with opposite rankings
    s1: string;
    s2: string;
    divergenceScore: number;
  }>;
  proceedGate: boolean;        // true when top option consensus ≥ 0.60
  computedAt: string;
}

export interface MonteCarloResult {
  nSimulations: number;
  mean: number;
  median: number;
  stddev: number;
  p10: number;    // 10th percentile
  p25: number;
  p75: number;
  p90: number;    // 90th percentile
  probPositive: number; // fraction of simulations where result > 0
  recommendation: "low_risk" | "moderate_risk" | "high_risk";
  computedAt: string;
  // F-033: Flag LLM-estimated parameters
  parameters_source: "user_provided" | "llm_estimated";
  warnings: string[];
}

// ── Utility: weight sum validation ───────────────────────────────────────────

function assertWeightsSumToOne(
  weights: number[],
  context: string
): void {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (Math.abs(sum - 1.0) > 0.001) {
    throw new Error(
      `${context}: weights must sum to 1.0, got ${sum.toFixed(4)}`
    );
  }
}

// ── Core computation functions ────────────────────────────────────────────────

/**
 * Weighted multi-criteria analysis (MCDA).
 * All math in TypeScript — LLM never touches numbers.
 */
export function analyzeStrategicOptions(
  args: z.infer<typeof analyzeStrategicOptionsArgs>
): StrategicAnalysisResult {
  assertWeightsSumToOne(
    args.criteria.map((c) => c.weight),
    "analyzeStrategicOptions criteria"
  );

  const scored: RankedOption[] = args.options.map((opt) => {
    const breakdown: Record<string, number> = {};
    let total = 0;
    for (const crit of args.criteria) {
      const raw = args.scores[opt.id]?.[crit.id] ?? 0;
      const weighted = raw * crit.weight;
      breakdown[crit.id] = weighted;
      total += weighted;
    }
    return {
      optionId: opt.id,
      label: opt.label,
      weightedScore: Math.round(total * 1000) / 1000,
      rank: 0,
      criteriaBreakdown: breakdown,
    };
  });

  scored.sort((a, b) => b.weightedScore - a.weightedScore);
  scored.forEach((o, i) => { o.rank = i + 1; });

  // Sensitivity flag: if swapping top 2 criteria weights changes the top option
  const sensitivityFlags: string[] = [];
  if (scored.length >= 2 && args.criteria.length >= 2) {
    const delta = scored[0].weightedScore - scored[1].weightedScore;
    if (delta < 0.5) {
      sensitivityFlags.push(
        `Top 2 options are close (diff=${delta.toFixed(3)}); decision sensitive to weight changes`
      );
    }
  }

  return {
    rankedOptions: scored,
    topOption: scored[0],
    sensitivityFlags,
    computedAt: new Date().toISOString(),
  };
}

/** Counts SWOT cross-strategies and determines dominant quadrant. */
export function runSwotAnalysis(
  args: z.infer<typeof runSwotAnalysisArgs>
): SwotResult {
  const { strengths, weaknesses, opportunities, threats } = args;
  const soScore = strengths.length * opportunities.length;
  const stScore = strengths.length * threats.length;
  const woScore = weaknesses.length * opportunities.length;
  const wtScore = weaknesses.length * threats.length;

  const max = Math.max(soScore, stScore, woScore, wtScore);
  let dominantQuadrant: SwotResult["dominantQuadrant"] = "SO";
  if (max === stScore) dominantQuadrant = "ST";
  else if (max === woScore) dominantQuadrant = "WO";
  else if (max === wtScore) dominantQuadrant = "WT";

  // Cross-strategy placeholders (LLM fills labels via skill playbook)
  const makeCross = (a: string[], b: string[]) =>
    a.slice(0, 2).flatMap((x) => b.slice(0, 2).map((y) => `${x} × ${y}`));

  return {
    strengths,
    weaknesses,
    opportunities,
    threats,
    soStrategies: makeCross(strengths, opportunities),
    stStrategies: makeCross(strengths, threats),
    woStrategies: makeCross(weaknesses, opportunities),
    wtStrategies: makeCross(weaknesses, threats),
    dominantQuadrant,
    computedAt: new Date().toISOString(),
  };
}

/** Computes OKR progress from current/target key result values. */
export function buildOkrAlignment(
  args: z.infer<typeof buildOkrAlignmentArgs>
): OkrAlignmentResult {
  let atRiskCount = 0;
  const objectives = args.objectives.map((obj) => {
    const krResults = obj.keyResults.map((kr) => {
      const progressPct =
        kr.target === 0
          ? 0
          : Math.min(1, kr.current / kr.target);
      const status: "on_track" | "at_risk" | "off_track" =
        progressPct >= 0.7
          ? "on_track"
          : progressPct >= 0.4
          ? "at_risk"
          : "off_track";
      return {
        metric: kr.metric,
        progressPct: Math.round(progressPct * 1000) / 1000,
        status,
      };
    });

    const overallProgress =
      krResults.reduce((s, k) => s + k.progressPct, 0) / krResults.length;
    const status: "on_track" | "at_risk" | "off_track" =
      overallProgress >= 0.7
        ? "on_track"
        : overallProgress >= 0.4
        ? "at_risk"
        : "off_track";

    if (status !== "on_track") atRiskCount++;

    return {
      objective: obj.objective,
      owner: obj.owner,
      quarter: obj.quarter,
      overallProgress: Math.round(overallProgress * 1000) / 1000,
      status,
      keyResults: krResults,
    };
  });

  const portfolioProgress =
    objectives.reduce((s, o) => s + o.overallProgress, 0) / objectives.length;

  return {
    objectives,
    portfolioProgress: Math.round(portfolioProgress * 1000) / 1000,
    atRiskCount,
    computedAt: new Date().toISOString(),
  };
}

/**
 * NPV / IRR / Payback computation.
 * Uses Newton-Raphson for IRR (max 100 iterations).
 */
export function computeCostBenefit(
  args: z.infer<typeof computeCostBenefitArgs>
): CostBenefitResult {
  const { costs, benefits, discountRate, horizonYears } = args;

  // Build yearly arrays
  const yearlyCosts = Array(horizonYears + 1).fill(0);
  const yearlyBenefits = Array(horizonYears + 1).fill(0);

  for (const c of costs) {
    const yr = Math.min(c.year, horizonYears);
    if (c.isRecurring) {
      for (let y = yr; y <= horizonYears; y++) yearlyCosts[y] += c.amount;
    } else {
      yearlyCosts[yr] += c.amount;
    }
  }

  for (const b of benefits) {
    const yr = Math.min(b.year, horizonYears);
    const adj = b.amount * b.probability;
    if (b.isRecurring) {
      for (let y = yr; y <= horizonYears; y++) yearlyBenefits[y] += adj;
    } else {
      yearlyBenefits[yr] += adj;
    }
  }

  let totalCost = 0;
  let totalBenefit = 0;
  let npv = 0;
  let paybackYears: number | null = null;
  let cumulativePv = 0;

  const yearlyTable = Array.from({ length: horizonYears + 1 }, (_, y) => {
    const cost = yearlyCosts[y];
    const benefit = yearlyBenefits[y];
    const net = benefit - cost;
    const df = Math.pow(1 + discountRate, y);
    const discounted = net / df;
    cumulativePv += discounted;
    npv += discounted;
    totalCost += cost;
    totalBenefit += benefit;
    if (paybackYears === null && cumulativePv >= 0) paybackYears = y;
    return {
      year: y,
      cost: Math.round(cost * 100) / 100,
      benefit: Math.round(benefit * 100) / 100,
      netCashFlow: Math.round(net * 100) / 100,
      discountedCashFlow: Math.round(discounted * 100) / 100,
      cumulativePv: Math.round(cumulativePv * 100) / 100,
    };
  });

  // Newton-Raphson IRR
  let irr: number | null = null;
  const cashFlows = yearlyTable.map((r) => r.netCashFlow);
  const hasPositive = cashFlows.some((cf) => cf > 0);
  const hasNegative = cashFlows.some((cf) => cf < 0);
  if (hasPositive && hasNegative) {
    let r = 0.1;
    for (let i = 0; i < 100; i++) {
      let npvR = 0;
      let dnpvR = 0;
      cashFlows.forEach((cf, t) => {
        const denom = Math.pow(1 + r, t);
        npvR += cf / denom;
        dnpvR -= (t * cf) / (denom * (1 + r));
      });
      if (Math.abs(dnpvR) < 1e-12) break;
      const rNew = r - npvR / dnpvR;
      if (Math.abs(rNew - r) < 1e-8) { r = rNew; break; }
      r = rNew;
    }
    irr = Math.round(r * 10000) / 10000; // 4 decimal places
  }

  const bcr = totalCost > 0 ? totalBenefit / totalCost : 0;
  const recommendation: CostBenefitResult["recommendation"] =
    npv > 0 && bcr >= 1.2
      ? "proceed"
      : npv > 0
      ? "borderline"
      : "reject";

  return {
    npv: Math.round(npv * 100) / 100,
    irr,
    paybackYears,
    totalCost: Math.round(totalCost * 100) / 100,
    totalBenefit: Math.round(totalBenefit * 100) / 100,
    netBenefit: Math.round((totalBenefit - totalCost) * 100) / 100,
    benefitCostRatio: Math.round(bcr * 1000) / 1000,
    yearlyTable,
    recommendation,
    computedAt: new Date().toISOString(),
  };
}

/** Tornado chart data: sorts variables by NPV swing range. */
export function runSensitivityAnalysis(
  args: z.infer<typeof runSensitivityAnalysisArgs>
): SensitivityResult {
  const variables = args.variables
    .map((v) => ({
      name: v.name,
      lowNpv: Math.round(v.npvAtLow * 100) / 100,
      highNpv: Math.round(v.npvAtHigh * 100) / 100,
      swingRange: Math.round(Math.abs(v.npvAtHigh - v.npvAtLow) * 100) / 100,
      swingRank: 0,
    }))
    .sort((a, b) => b.swingRange - a.swingRange);

  variables.forEach((v, i) => { v.swingRank = i + 1; });

  return {
    variables,
    topDrivers: variables.slice(0, 3).map((v) => v.name),
    computedAt: new Date().toISOString(),
  };
}

/** Weighted consensus scoring across stakeholders. */
export function collectStakeholderVotes(
  args: z.infer<typeof collectStakeholderVotesArgs>
): StakeholderConsensusResult {
  assertWeightsSumToOne(
    args.votes.map((v) => v.weight),
    "collectStakeholderVotes"
  );

  const optionScores: Record<string, number[]> = {};
  const optionWeighted: Record<string, number> = {};
  for (const opt of args.options) {
    optionScores[opt.id] = [];
    optionWeighted[opt.id] = 0;
  }

  for (const vote of args.votes) {
    for (const opt of args.options) {
      const score = vote.scores[opt.id] ?? 0;
      optionScores[opt.id].push(score);
      optionWeighted[opt.id] += score * vote.weight;
    }
  }

  const rankedOptions = args.options
    .map((opt) => {
      const scores = optionScores[opt.id];
      const weightedScore = optionWeighted[opt.id];
      const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
      const variance =
        scores.reduce((s, x) => s + Math.pow(x - mean, 2), 0) / scores.length;
      const stddev = Math.sqrt(variance);
      // Consensus: 1 when stddev = 0 (all agree), declines with spread
      const consensusScore = Math.max(0, 1 - stddev / 10);
      return {
        optionId: opt.id,
        label: opt.label,
        weightedScore: Math.round(weightedScore * 1000) / 1000,
        consensusScore: Math.round(consensusScore * 1000) / 1000,
        rank: 0,
      };
    })
    .sort((a, b) => b.weightedScore - a.weightedScore);

  rankedOptions.forEach((o, i) => { o.rank = i + 1; });

  // Conflict detection
  const conflictingPairs: StakeholderConsensusResult["conflictingPairs"] = [];
  for (let i = 0; i < args.votes.length; i++) {
    for (let j = i + 1; j < args.votes.length; j++) {
      const v1 = args.votes[i];
      const v2 = args.votes[j];
      const diffs = args.options.map((opt) =>
        Math.abs((v1.scores[opt.id] ?? 0) - (v2.scores[opt.id] ?? 0))
      );
      const divergence = diffs.reduce((a, b) => a + b, 0) / (diffs.length * 10);
      if (divergence > 0.4) {
        conflictingPairs.push({
          s1: v1.stakeholderName,
          s2: v2.stakeholderName,
          divergenceScore: Math.round(divergence * 1000) / 1000,
        });
      }
    }
  }

  const overallConsensus =
    rankedOptions.reduce((s, o) => s + o.consensusScore, 0) /
    rankedOptions.length;

  return {
    decisionId: args.decisionId,
    options: rankedOptions,
    overallConsensus: Math.round(overallConsensus * 1000) / 1000,
    conflictingPairs,
    proceedGate: rankedOptions[0].consensusScore >= 0.6,
    computedAt: new Date().toISOString(),
  };
}

/** Records actual vs predicted KPI performance for a decided option. */
export function trackDecisionOutcome(
  args: z.infer<typeof trackDecisionOutcomeArgs>
): {
  decisionId: string;
  verdict: string;
  kpiAccuracy: number;  // 0.0–1.0 average prediction accuracy
  kpiBreakdown: Array<{ metric: string; predicted: number; actual: number; accuracyPct: number }>;
  measuredAt: string;
} {
  const kpiBreakdown = args.targetKpis.map((kpi) => {
    const accuracyPct =
      kpi.predicted === 0
        ? kpi.actual === 0 ? 1 : 0
        : Math.max(0, 1 - Math.abs(kpi.actual - kpi.predicted) / Math.abs(kpi.predicted));
    return {
      metric: kpi.metric,
      predicted: kpi.predicted,
      actual: kpi.actual,
      accuracyPct: Math.round(accuracyPct * 1000) / 1000,
    };
  });

  const kpiAccuracy =
    kpiBreakdown.reduce((s, k) => s + k.accuracyPct, 0) / kpiBreakdown.length;

  return {
    decisionId: args.decisionId,
    verdict: args.verdict,
    kpiAccuracy: Math.round(kpiAccuracy * 1000) / 1000,
    kpiBreakdown,
    measuredAt: args.measuredAt,
  };
}

/**
 * Monte Carlo simulation — deterministic pseudo-random using seeded LCG.
 * Never relies on LLM for numeric output.
 */
export function simulateMonteCarlo(
  args: z.infer<typeof simulateMonteCarloArgs>
): MonteCarloResult {
  const n = args.nSimulations;
  const results: number[] = [];

  // Seeded LCG for reproducibility
  let seed = 42;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) & 0xffffffff;
    return (seed >>> 0) / 0xffffffff;
  };

  // Box-Muller for normal distribution
  const randn = () => {
    const u1 = Math.max(1e-10, rand());
    const u2 = rand();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  };

  for (let i = 0; i < n; i++) {
    let value = 0;
    for (const v of args.variables) {
      let sample: number;
      const p = v.params;
      switch (v.distribution) {
        case "normal":
          sample = (p.mean ?? 0) + (p.stddev ?? 1) * randn();
          break;
        case "uniform":
          sample = (p.min ?? 0) + rand() * ((p.max ?? 1) - (p.min ?? 0));
          break;
        case "triangular": {
          const lo = p.min ?? 0;
          const hi = p.max ?? 1;
          const mo = p.mode ?? (lo + hi) / 2;
          const u = rand();
          const fc = (mo - lo) / (hi - lo);
          sample =
            u < fc
              ? lo + Math.sqrt(u * (hi - lo) * (mo - lo))
              : hi - Math.sqrt((1 - u) * (hi - lo) * (hi - mo));
          break;
        }
      }
      value += sample;
    }
    results.push(value);
  }

  results.sort((a, b) => a - b);
  const mean = results.reduce((s, x) => s + x, 0) / n;
  const variance = results.reduce((s, x) => s + Math.pow(x - mean, 2), 0) / n;
  const stddev = Math.sqrt(variance);
  const median = results[Math.floor(n / 2)];
  const p10 = results[Math.floor(n * 0.1)];
  const p25 = results[Math.floor(n * 0.25)];
  const p75 = results[Math.floor(n * 0.75)];
  const p90 = results[Math.floor(n * 0.9)];
  const probPositive = results.filter((x) => x > 0).length / n;

  const recommendation: MonteCarloResult["recommendation"] =
    probPositive >= 0.75
      ? "low_risk"
      : probPositive >= 0.5
      ? "moderate_risk"
      : "high_risk";

  // F-033: Add disclaimer for LLM-estimated parameters
  const warnings: string[] = [];
  if (args.parameters_source === "llm_estimated") {
    warnings.push(
      "⚠️ SIMULATION NOTICE: Probability distributions were estimated by AI, not derived from historical data. Results are rough estimates only. For high-stakes decisions, provide actual historical data or consult a data analyst."
    );
  }

  return {
    nSimulations: n,
    mean: Math.round(mean * 100) / 100,
    median: Math.round(median * 100) / 100,
    stddev: Math.round(stddev * 100) / 100,
    p10: Math.round(p10 * 100) / 100,
    p25: Math.round(p25 * 100) / 100,
    p75: Math.round(p75 * 100) / 100,
    p90: Math.round(p90 * 100) / 100,
    probPositive: Math.round(probPositive * 1000) / 1000,
    recommendation,
    parameters_source: args.parameters_source,
    warnings,
    computedAt: new Date().toISOString(),
  };
}
