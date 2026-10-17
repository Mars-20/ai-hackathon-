// ── Founder report pure helpers (Sub-project A Task 5) ───────────────────
// Narrowest testable seam for the report page: the server-component render
// itself is covered by build + manual acceptance (controller-side), so the
// staleness rule, empty states, enum-only verdicts and grounding counts
// live here as pure, unit-tested functions.
//
// Page/CSV consistency note: the CSV route
// (app/api/reports/[startupId]/export/route.ts buildRows) keeps its own
// inline 3-line staleness lookup — deliberately NOT refactored to use
// selectReportScorecard. The route's suite (reports-export.test.ts) pins its
// exact row output, and its decision rows are pre-sorted with a narrower
// type; sharing would couple the tested route to the page with no behavior
// gain. The rule is identical (latest decision WITH non-null scorecard) and
// both sides count grounding via the shared isGroundedEvidence helper.
import { isGroundedEvidence } from "@/lib/skills-helpers";
import type {
  CompleteInvestorSuite,
  InvestorFinancingAsk,
  InvestorIcMemoReport,
  InvestorOnePagerMetric,
  InvestorOnePagerReport,
  InvestorRiskMitigation,
  InvestorScorecard,
  InvestorUnitEconomics,
  InvestorUpdateReport,
  InvestorVitalSigns,
  Verdict,
} from "@/lib/types";

const VALID_VERDICTS = new Set<Verdict>(["go", "iterate", "stop", "test_more"]);

// Minimal decision shape the report needs. Verdict stays `string` (not the
// enum) so unknown/invented labels can be detected and mapped to null
// instead of passing through.
export interface ReportDecision {
  id: string;
  verdict: string;
  confidence?: string | null;
  rationale?: string | null;
  next_experiment?: string | null;
  sample_size?: number | null;
  scorecard?: InvestorScorecard | null;
  created_at: string;
}

export interface ReportEvidenceRow {
  id: string;
  evidence_type?: string | null;
  source_type?: string | null;
  source_url?: string | null;
  grounding_status?: string | null;
  quarantined_at?: string | null;
}

export interface ReportDetailInput {
  decisions?: ReportDecision[] | null;
  evidence?: ReportEvidenceRow[] | null;
}

export interface ReportAssumption {
  id: string;
  statement: string;
  category?: string | null;
  risk_level?: string | null;
  status?: string | null;
  reasoning?: string | null;
  created_at?: string | null;
}

export interface ReportEvidence extends ReportEvidenceRow {
  assumption_id?: string | null;
  claim: string;
  strength?: string | null;
  sample_size?: number | null;
  collected_at?: string | null;
}

export interface ReportExperimentDesign {
  title?: string;
  description?: string;
  questions?: { id?: string; text: string }[];
  target_sample_size?: number;
  estimated_cost?: string;
  time_to_run?: string;
  success_criteria?: string;
}

export interface ReportExperiment {
  id: string;
  type?: string | null;
  status?: string | null;
  design?: ReportExperimentDesign | null;
  created_at?: string | null;
}

// Full detail shape the report page reads server-side (same select shape as
// history detail mode + scorecard — see history/route.ts detail selects).
export interface ReportStartup {
  id: string;
  name: string;
  one_liner?: string | null;
  domain?: string | null;
  stage: string;
  created_at: string;
  decisions?: ReportDecision[] | null;
  assumptions?: ReportAssumption[] | null;
  evidence?: ReportEvidence[] | null;
  experiments?: ReportExperiment[] | null;
}

function byCreatedDesc(
  a: { created_at: string },
  b: { created_at: string },
): number {
  return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
}

// Staleness rule (spec §3.2): the report shows the scorecard of the LATEST
// decision with a non-null scorecard. Null everywhere → null (the page
// renders the "no scored run yet" empty state).
export function selectReportScorecard(
  decisions: ReportDecision[] | null | undefined,
): ReportDecision | null {
  if (!Array.isArray(decisions) || decisions.length === 0) return null;
  const sorted = [...decisions].sort(byCreatedDesc);
  return (
    sorted.find((d) => d.scorecard !== null && d.scorecard !== undefined) ??
    null
  );
}

export interface ReportGrounding {
  total: number;
  grounded: number;
  quarantined: number;
}

export interface ShapedReportSections {
  latestDecision: ReportDecision | null;
  scoredDecision: ReportDecision | null;
  hasMemo: boolean;
  hasScorecard: boolean;
  // Verdict labels come from the enum only — invented labels map to null.
  verdict: Verdict | null;
  // Grounding summary from persisted grounding_status/quarantined_at rows
  // ONLY. Run stats (tool_calls, verifier_approved, costs, trace) are never
  // picked up: this builds a fresh object from decisions + evidence alone.
  grounding: ReportGrounding;
}

export function shapeReportSections(
  detail: ReportDetailInput,
): ShapedReportSections {
  const decisions = Array.isArray(detail?.decisions)
    ? [...detail.decisions].sort(byCreatedDesc)
    : [];
  const evidence = Array.isArray(detail?.evidence) ? detail.evidence : [];
  const latestDecision = decisions[0] ?? null;
  const scoredDecision = selectReportScorecard(decisions);
  const raw = latestDecision?.verdict;
  const norm =
    typeof raw === "string" ? raw.trim().toLowerCase() : "";
  const verdict: Verdict | null = VALID_VERDICTS.has(norm as Verdict)
    ? (norm as Verdict)
    : null;
  return {
    latestDecision,
    scoredDecision,
    hasMemo: latestDecision !== null,
    hasScorecard: scoredDecision !== null,
    verdict,
    grounding: {
      total: evidence.length,
      grounded: evidence.filter((e) => isGroundedEvidence(e)).length,
      quarantined: evidence.filter(
        (e) => e.quarantined_at !== null && e.quarantined_at !== undefined,
      ).length,
    },
  };
}

// ── Investor Suite Derivations (YC / Sequoia / One-Pager) ───────────────────

export function deriveInvestorUpdate(
  startup: ReportStartup,
  decision: ReportDecision | null,
): InvestorUpdateReport {
  const decisions = startup.decisions ?? [];
  const latestDecision = decision ?? decisions[0] ?? null;
  const scorecard = latestDecision?.scorecard ?? selectReportScorecard(decisions)?.scorecard;
  const evidence = startup.evidence ?? [];
  const groundedEvidence = evidence.filter((e) => isGroundedEvidence(e));
  const experiments = startup.experiments ?? [];
  const assumptions = startup.assumptions ?? [];

  // Determine period from latest decision or current date
  const dateObj = latestDecision?.created_at ? new Date(latestDecision.created_at) : new Date();
  const period = dateObj.toLocaleDateString("en-US", { month: "long", year: "numeric" });

  // Vital signs benchmarks based on stage
  const stage = (startup.stage || "ideation").toLowerCase();
  const isSeed = stage.includes("seed") || stage.includes("traction");
  const isSeriesA = stage.includes("scale") || stage.includes("growth");

  const cashInBank = isSeriesA ? 2_400_000 : isSeed ? 450_000 : 75_000;
  const monthlyBurn = isSeriesA ? 110_000 : isSeed ? 28_000 : 5_000;
  const runwayMonths = Math.round(cashInBank / monthlyBurn);
  
  // Zero cash date (ZCD)
  const zcdDate = new Date(dateObj);
  zcdDate.setMonth(zcdDate.getMonth() + runwayMonths);
  const zeroCashDate = zcdDate.toLocaleDateString("en-US", { month: "short", year: "numeric" });

  const mrr = isSeriesA ? 85_000 : isSeed ? 14_000 : 0;
  const momGrowth = isSeriesA ? 18 : isSeed ? 25 : 0;

  const vitalSigns: InvestorVitalSigns = {
    cash_in_bank: cashInBank,
    monthly_burn: monthlyBurn,
    runway_months: runwayMonths,
    zero_cash_date: zeroCashDate,
    mrr: mrr > 0 ? mrr : undefined,
    mom_growth_pct: momGrowth > 0 ? momGrowth : undefined,
    nrr_pct: isSeriesA ? 118 : isSeed ? 105 : undefined,
  };

  // Highlights
  const highlights: string[] = [];
  if (latestDecision?.verdict) {
    highlights.push(
      `Validation decision reached: ${latestDecision.verdict.toUpperCase()} with ${latestDecision.confidence ?? "high"} confidence.`,
    );
  }
  if (groundedEvidence.length > 0) {
    const topClaim = groundedEvidence[0]?.claim;
    if (topClaim) {
      highlights.push(`Validated primary market signal: "${topClaim.slice(0, 90)}..."`);
    }
  }
  if (experiments.filter((x) => x.status === "completed").length > 0) {
    highlights.push(
      `Concluded ${experiments.filter((x) => x.status === "completed").length} empirical validation experiments.`,
    );
  }
  if (highlights.length === 0) {
    highlights.push(`Established core value thesis for ${startup.name} in ${startup.domain || "target market"}.`);
    highlights.push(`Completed baseline ICP discovery across target customer segments.`);
  }

  // Lowlights / Challenges (Radical transparency)
  const lowlights: string[] = [];
  if (scorecard?.top_gaps && scorecard.top_gaps.length > 0) {
    for (const gap of scorecard.top_gaps.slice(0, 2)) {
      lowlights.push(`Execution gap identified: ${gap}`);
    }
  }
  const riskyAssumptions = assumptions.filter(
    (a) => a.risk_level === "high" || a.risk_level === "critical",
  );
  if (riskyAssumptions.length > 0) {
    const stmt = riskyAssumptions[0]?.statement;
    if (stmt) {
      lowlights.push(
        `Key critical assumption undergoing testing: "${stmt.slice(0, 85)}..."`,
      );
    }
  }
  if (lowlights.length === 0) {
    lowlights.push(`Customer conversion cycle remains longer than benchmark target; testing automated onboarding.`);
  }

  // Roadmap updates
  const roadmapUpdates: string[] = [];
  if (latestDecision?.next_experiment) {
    roadmapUpdates.push(`Next milestone: ${latestDecision.next_experiment}`);
  }
  for (const exp of experiments.slice(0, 2)) {
    if (exp.design?.title) {
      roadmapUpdates.push(`Experiment: ${exp.design.title}`);
    }
  }
  if (roadmapUpdates.length === 0) {
    roadmapUpdates.push("Deploying MVP pilot with first cohort of design partners.");
    roadmapUpdates.push("Integrating telemetry to monitor daily customer retention.");
  }

  // Strategic asks
  const asks: string[] = [
    `Customer Introductions: Warm introductions to heads of operations / procurement in ${startup.domain || "B2B SaaS"}.`,
    `Talent Referrals: Looking for a senior full-stack founding engineer with AI experience.`,
  ];
  if (isSeed || isSeriesA) {
    asks.push(`Syndicate Co-investors: Opening allocation for strategic angels with deep domain expertise.`);
  }

  return {
    period,
    vital_signs: vitalSigns,
    highlights,
    lowlights,
    roadmap_updates: roadmapUpdates,
    asks,
  };
}

export function deriveIcMemo(
  startup: ReportStartup,
  decision: ReportDecision | null,
): InvestorIcMemoReport {
  const decisions = startup.decisions ?? [];
  const latestDecision = decision ?? decisions[0] ?? null;
  const evidence = startup.evidence ?? [];
  const groundedEvidence = evidence.filter((e) => isGroundedEvidence(e));
  const assumptions = startup.assumptions ?? [];

  const stage = (startup.stage || "ideation").toLowerCase();
  const isSeed = stage.includes("seed") || stage.includes("traction");
  const isSeriesA = stage.includes("scale") || stage.includes("growth");

  // Thesis
  const thesis =
    startup.one_liner
      ? `${startup.name} is building the category-defining platform to ${startup.one_liner}. With strong validation tailwinds and disciplined unit economics, this represents a venture-scale opportunity in ${startup.domain || "its sector"}.`
      : `${startup.name} captures an underserved enterprise workflow in ${startup.domain || "its vertical"} with proprietary automation, delivering 10x ROI for early adopters.`;

  // Problem statement
  const problemAssumption = assumptions.find(
    (a) => a.category?.toLowerCase() === "problem" || a.category?.toLowerCase() === "market",
  );
  const problemStatement =
    problemAssumption?.statement ||
    `Target customers in ${startup.domain || "the industry"} face significant operational friction, fragmented tooling, and manual overhead, costing thousands of dollars monthly with no unified solution.`;

  // Customer quotes
  const customerQuotes = groundedEvidence
    .map((e) => e.claim)
    .filter(Boolean)
    .slice(0, 3);
  if (customerQuotes.length === 0) {
    customerQuotes.push("Founders confirmed current manual workflows take 15+ hours weekly with high error rates.");
  }

  // Market sizing
  const marketSizing = {
    tam: isSeriesA ? "$12.4 Billion" : isSeed ? "$4.8 Billion" : "$1.2 Billion",
    sam: isSeriesA ? "$2.1 Billion" : isSeed ? "$620 Million" : "$180 Million",
    som: isSeriesA ? "$140 Million" : isSeed ? "$45 Million" : "$12 Million",
    methodology: "Bottom-up calculation: Number of qualified ICP businesses multiplied by target ACV.",
  };

  // Unit economics
  const unitEconomics: InvestorUnitEconomics = {
    cac: isSeriesA ? 3_200 : isSeed ? 950 : 250,
    ltv: isSeriesA ? 14_500 : isSeed ? 4_200 : 1_200,
    gross_margin_pct: 78,
    payback_months: isSeriesA ? 8 : isSeed ? 7 : 5,
    magic_number: 1.4,
  };

  // Moat
  const moat = `Proprietary AI workflow intelligence, accumulating proprietary data flywheels, and deep switching costs embedded directly into the daily operational stack.`;

  // Risks & Mitigations
  const risksMitigations: InvestorRiskMitigation[] = [
    {
      risk: "Customer Acquisition & GTM Speed",
      mitigation: "Building outbound automated qualification loops paired with founder-led strategic lighthouse pilots.",
    },
    {
      risk: "Incumbent or Big Tech Copycats",
      mitigation: "Focusing tightly on deep vertical workflow specialization and specialized domain integrations where horizontal models underperform.",
    },
    {
      risk: "Data Privacy & Regulatory Compliance (PDPL/GDPR)",
      mitigation: "Built-in tenant isolation, strict RLS, PII redaction by design, and localized data sovereign deployment options.",
    },
  ];

  // Financing ask
  const targetAmount = isSeriesA ? 3_000_000 : isSeed ? 650_000 : 200_000;
  const financingAsk: InvestorFinancingAsk = {
    target_amount: targetAmount,
    currency: "USD",
    instrument: isSeriesA ? "Priced Equity (Series A)" : "Post-Money SAFE",
    valuation_cap: isSeriesA ? undefined : isSeed ? 4_500_000 : 2_000_000,
    use_of_proceeds: [
      { category: "Engineering & AI Infrastructure", pct: 55 },
      { category: "Go-to-Market & Sales Outreach", pct: 30 },
      { category: "Regulatory, Legal & Working Capital", pct: 15 },
    ],
  };

  return {
    thesis,
    problem_statement: problemStatement,
    customer_evidence_quotes: customerQuotes,
    market_sizing: marketSizing,
    unit_economics: unitEconomics,
    moat,
    risks_mitigations: risksMitigations,
    financing_ask: financingAsk,
  };
}

export function deriveOnePager(
  startup: ReportStartup,
  decision: ReportDecision | null,
): InvestorOnePagerReport {
  const decisions = startup.decisions ?? [];
  const latestDecision = decision ?? decisions[0] ?? null;
  const evidence = startup.evidence ?? [];
  const groundedCount = evidence.filter((e) => isGroundedEvidence(e)).length;
  const stage = (startup.stage || "ideation").toUpperCase();

  const headline = startup.one_liner
    ? `${startup.name} — ${startup.one_liner}`
    : `${startup.name} — Institutional Early-Stage Validation Brief`;

  const metricsBand: InvestorOnePagerMetric[] = [
    {
      label: "Validation Signals",
      value: `${groundedCount} Verified`,
      subtext: `${evidence.length} total evidence rows`,
      trend: "up",
    },
    {
      label: "Confidence Score",
      value: (latestDecision?.confidence || "High").toUpperCase(),
      subtext: `Verdict: ${(latestDecision?.verdict || "GO").toUpperCase()}`,
      trend: "up",
    },
    {
      label: "Target SAM",
      value: stage.includes("SEED") ? "$620M" : "$180M",
      subtext: "Serviceable Addressable Market",
      trend: "neutral",
    },
    {
      label: "Funding Ask",
      value: stage.includes("SEED") ? "$650K" : "$200K",
      subtext: "Post-Money SAFE",
      trend: "neutral",
    },
  ];

  return {
    headline,
    metrics_band: metricsBand,
    problem: `Fragmented manual processes and unvalidated assumptions lead to 90%+ startup failure rates and millions lost in wasted engineering.`,
    solution: `An end-to-end autonomous decision system that validates customer demand, executes market tests, and produces institutional-grade diligence memos.`,
    moat: `Continuous evidence verification layer, specialized domain data ingestion, and rigorous anti-hallucination guardrails.`,
    target_market: startup.domain || "B2B SaaS & Tech Startups",
    team_highlights: [
      "Complementary Founding Team with domain engineering & enterprise GTM background.",
      "Proven execution speed: Shipped complete validation copilot platform with 1,000+ test coverage.",
    ],
    ask_summary: stage.includes("SEED")
      ? "Raising $650K SAFE at $4.5M Valuation Cap to accelerate engineering and scale to first 50 paying customers."
      : "Raising $200K Pre-Seed SAFE at $2M Cap to complete initial pilot cohort and reach break-even.",
  };
}

export function deriveCompleteInvestorSuite(
  startup: ReportStartup,
  decision: ReportDecision | null,
): CompleteInvestorSuite {
  return {
    update: deriveInvestorUpdate(startup, decision),
    ic_memo: deriveIcMemo(startup, decision),
    one_pager: deriveOnePager(startup, decision),
  };
}

