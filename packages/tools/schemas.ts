// Unified Tools Gateway — zod contracts (single source of truth, spec v3 §2).
// Dependency-free EXCEPT the bare `zod` import (resolved via apps/web;
// tsc probe in Task 3 Step-2 gates this file). No `@/` imports: db/userId
// arrive as params at the executor layer (tool-guard/reporting/analysis/plans).
//
// UUID is shared with the assistant model layer through this package module.
// - save_memory `kind` enum mirrors memoryKindSchema's catalog shape
//   (model.ts toolCatalog at :182-213: "fact|preference|style|episode").
// - create/update experiment + navigate + run_validation shapes mirror
//   model.ts:36-39 (TOOL_SCHEMAS re-export; update_experiment's patch
//   override lives at :31-34) so gateway parse and chat parse cannot
//   drift (Task 5 re-exports these for TOOL_SCHEMAS).
import { z } from "zod";

export const UUID = z.string().uuid();

// ---- Existing chat tools (gateway-owned copies; see header) ----
const runValidationArgs = z.object({
  idea: z.string().min(1).max(2000),
  uploaded_data: z.unknown().optional(),
});

const saveMemoryArgs = z.object({
  kind: z.enum([
    "fact", "preference", "style", "episode",
    "decision",    // A major decision made during/after a session
    "insight",     // A key market or business insight to persist
    "action_item", // A pending task the user committed to
  ]),
  value: z.string().min(1).max(500),
  startup_id: UUID.optional(),
});

const experimentType = z.enum(["interview", "survey", "landing_page", "presale"]);
const experimentStatus = z.enum(["draft", "approved", "running", "completed"]);

const createExperimentArgs = z.object({
  startup_id: UUID,
  assumption_id: UUID.nullable().optional(),
  type: experimentType,
  design: z.unknown(),
  status: experimentStatus.optional(),
});

const updateExperimentArgs = z.object({
  experiment_id: UUID,
  patch: z.object({
    status: experimentStatus.optional(),
    design: z.unknown().optional(),
  }),
});

const navigateArgs = z.object({ startup_id: UUID });

// ---- A) Reporting tools (spec §3) ----
const getReportLinkArgs = z.object({ startup_id: UUID });
const exportStartupCsvArgs = z.object({ startup_id: UUID });
// No per-startup scoping: portfolio reads are workspace-gated server-side.
const getPortfolioSummaryArgs = z.object({});
const exportPortfolioCsvArgs = z.object({});

// ---- B) Analysis tools (spec §4 + AI Venture Partner tools) ----
const getPortfolioStatusArgs = z.object({});
const compareProjectsArgs = z.object({
  startup_ids: z.array(UUID).min(2).max(10),
  // Server DEFAULTS depth=quick; deep requires an explicit-ask match
  // (/بعمق|deeply|مقارنة معمقة/i) and is clamp-traced (Task 7).
  depth: z.enum(["quick", "deep"]).optional(),
});

// Adversarial VC Stress Test schema
export const attackVectorEnum = z.enum([
  "status_quo_inertia",      // Why customers prefer Excel/WhatsApp/existing habit
  "unit_economics_fragility", // CAC > LTV or payback period risk
  "distribution_bottleneck",  // Inability to acquire customers sustainably
  "regulatory_pdpl_kill",     // Regulatory/PDPL/licensing hurdles
  "big_tech_commoditization", // Incumbents or Big Tech replicating the feature
]);
export type AttackVector = z.infer<typeof attackVectorEnum>;

const stressTestThesisArgs = z.object({
  startup_id: UUID,
  attack_vectors: z.array(attackVectorEnum).optional(),
  intensity: z.enum(["rigorous", "brutal"]).optional(),
});

// Live Landing Page Teardown schema
export const landingPageFocusEnum = z.enum([
  "5_second_clarity",
  "value_prop_sharpness",
  "social_proof_audit",
  "cta_friction_check",
  "copy_credibility",
]);
export type LandingPageFocus = z.infer<typeof landingPageFocusEnum>;

const auditLandingPageArgs = z.object({
  url: z.string().url(),
  focus_elements: z.array(landingPageFocusEnum).optional(),
});

// Synthetic Customer Panel Simulation schema
export const simulationScenarioEnum = z.enum([
  "pricing_pushback",
  "switching_inertia",
  "feature_prioritization",
  "pitch_reaction",
]);
export type SimulationScenario = z.infer<typeof simulationScenarioEnum>;

const simulateCustomerPanelArgs = z.object({
  startup_id: UUID,
  panel_size: z.number().min(3).max(5).optional(),
  simulation_scenario: simulationScenarioEnum,
});

// ---- C) Enterprise Task Planner tools ----
const planTaskArgs = z.object({
  title: z.string().min(1).max(300),
  description: z.string().max(1000).optional(),
  steps: z.array(
    z.object({
      title: z.string().min(1).max(200),
      description: z.string().max(500).optional(),
    })
  ).min(1).max(10),
  startup_id: UUID.optional(),
});

const updateTaskStepArgs = z.object({
  task_id: UUID,
  step_id: z.string().min(1).max(50),
  status: z.enum(["pending", "in_progress", "completed", "failed", "skipped"]),
  result: z.string().max(500).optional(),
});

// ---- D) Composio tools (1,000+ app integrations & external actions) ----
const composioSearchToolsArgs = z.object({
  query: z.string().min(1).max(500),
});

const composioManageConnectionArgs = z.object({
  toolkits: z.array(z.string().min(1).max(100)).min(1).max(10),
});

const composioExecuteActionArgs = z.object({
  tool_slug: z.string().min(1).max(200),
  arguments: z.record(z.string(), z.unknown()).default({}),
  connected_account_id: z.string().optional(),
});

const composioListToolkitsArgs = z.object({
  category: z.string().optional(),
  search: z.string().optional(),
  limit: z.number().min(1).max(50).optional(),
});

const composioRemoteBashArgs = z.object({
  command: z.string().min(1).max(2000),
});

// Internal assistant-to-agent handoff. The receiving route applies its own
// strict action schema and signed workspace identity before executing.
const delegatePlatformAgentArgs = z.object({
  agent_id: z.enum(["decision_compass", "landing_page", "media_360", "real_estate", "social_media", "tax_relief", "hr", "workflow"]),
  action: z.string().min(1).max(80),
  payload: z.record(z.string(), z.unknown()).default({}),
});

export const TOOL_SCHEMAS = {
  run_validation: runValidationArgs,
  save_memory: saveMemoryArgs,
  create_experiment: createExperimentArgs,
  update_experiment: updateExperimentArgs,
  navigate: navigateArgs,
  get_report_link: getReportLinkArgs,
  export_startup_csv: exportStartupCsvArgs,
  get_portfolio_summary: getPortfolioSummaryArgs,
  export_portfolio_csv: exportPortfolioCsvArgs,
  get_portfolio_status: getPortfolioStatusArgs,
  compare_projects: compareProjectsArgs,
  stress_test_thesis: stressTestThesisArgs,
  audit_landing_page: auditLandingPageArgs,
  simulate_customer_panel: simulateCustomerPanelArgs,
  // Enterprise task planner
  plan_task: planTaskArgs,
  update_task_step: updateTaskStepArgs,
  // Composio integration suite
  composio_search_tools: composioSearchToolsArgs,
  composio_manage_connection: composioManageConnectionArgs,
  composio_execute_action: composioExecuteActionArgs,
  composio_list_toolkits: composioListToolkitsArgs,
  composio_remote_bash: composioRemoteBashArgs,
  delegate_platform_agent: delegatePlatformAgentArgs,
} as const;

export type ToolName = keyof typeof TOOL_SCHEMAS;

export const TOOL_NAMES: ToolName[] = [
  "run_validation",
  "save_memory",
  "create_experiment",
  "update_experiment",
  "navigate",
  "get_report_link",
  "export_startup_csv",
  "get_portfolio_summary",
  "export_portfolio_csv",
  "get_portfolio_status",
  "compare_projects",
  "stress_test_thesis",
  "audit_landing_page",
  "simulate_customer_panel",
  "plan_task",
  "update_task_step",
  "composio_search_tools",
  "composio_manage_connection",
  "composio_execute_action",
  "composio_list_toolkits",
  "composio_remote_bash",
  "delegate_platform_agent",
];

// Const object, NOT enum: enums break isolatedModules (tsconfig:20).
export const ToolFamily = {
  reports: "reports",
  analysis: "analysis",
  plans_write: "plans_write",
  general: "general",
} as const;

export type ToolFamily = (typeof ToolFamily)[keyof typeof ToolFamily];

// Exhaustive: every tool in exactly one family; unknown family throws
// fail-closed at the guard (never an unmapped-tool bypass).
export const FAMILY_OF: Record<ToolName, ToolFamily> = {
  get_report_link: "reports",
  export_startup_csv: "reports",
  get_portfolio_summary: "reports",
  export_portfolio_csv: "reports",
  navigate: "reports",
  get_portfolio_status: "analysis",
  compare_projects: "analysis",
  stress_test_thesis: "analysis",
  audit_landing_page: "analysis",
  simulate_customer_panel: "analysis",
  create_experiment: "plans_write",
  update_experiment: "plans_write",
  run_validation: "plans_write",
  save_memory: "general",
  // Enterprise task planner — treated as plans_write (quota-gated)
  plan_task: "plans_write",
  update_task_step: "general",
  // Composio tools — treated as general family (quota-guarded)
  composio_search_tools: "general",
  composio_manage_connection: "general",
  composio_execute_action: "general",
  composio_list_toolkits: "general",
  composio_remote_bash: "general",
  delegate_platform_agent: "general",
};

// ── Extended family map for agent sub-routes ──────────────────────────────────
// These tools have their own routes and bypass the core assistant quota guard.
// This map is provided for unified quota enforcement across all routes.
export const AGENT_FAMILY_OF: Record<string, ToolFamily> = {
  // HR Interview agent
  write_job_description: "general",
  build_question_bank: "general",
  validate_question: "general",
  score_response: "general",
  synthesize_feedback: "general",
  draft_offer_letter: "general",
  // Social Media agent
  extract_brand_voice: "general",
  generate_platform_post: "general",
  build_content_calendar: "general",
  analyze_engagement: "general",
  draft_auto_reply: "general",
  // Landing Page agent
  generate_landing_page: "general",
  audit_conversion: "general",
  record_lead_capture: "plans_write", // writes to lead pipeline
  generate_ab_variant: "general",
  compute_conversion_metrics: "general",
  // ── Decision Compass agent (/api/agent/decision-compass) ──────────────────
  analyze_strategic_options: "analysis",
  run_swot_analysis: "analysis",
  build_okr_alignment: "analysis",
  compute_cost_benefit: "analysis",
  run_sensitivity_analysis: "analysis",
  collect_stakeholder_votes: "plans_write", // L3 — surfaces for human review
  track_decision_outcome: "general",
  simulate_monte_carlo: "analysis",
  // ── Media 360 agent (/api/agent/media-360) ────────────────────────────────
  monitor_brand_mentions: "general",
  analyze_sentiment: "general",
  detect_crisis_signal: "analysis",
  compute_share_of_voice: "analysis",
  ingest_ads_campaign: "general",
  compute_ads_roi: "analysis",
  generate_media_report: "general",
  schedule_monitoring_job: "plans_write",
  // ── Real Estate Valuation agent (/api/agent/real-estate) ──────────────────
  find_comparables: "analysis",
  compute_cma_value: "analysis",
  compute_cap_rate_value: "analysis",
  compute_dcf_value: "analysis",
  compute_replacement_cost: "analysis",
  aggregate_valuation: "analysis",
  assess_investment_risk: "analysis",
  // ── Tax Relief agent (/api/agent/tax-relief) ──────────────────────────────
  lookup_tax_rules: "general",
  identify_applicable_reliefs: "analysis",
  compute_tax_liability: "analysis",
  parse_financial_document: "general",
  generate_compliance_calendar: "general",
  draft_relief_application: "general",
  validate_tax_calculation: "analysis",
};

// ---- Shared report row types (Task 3 Step-7 target) ----
// Moved here from apps/web/src/lib/reports-csv.ts so gateway executors
// (reporting.ts/analysis.ts) and app CSV builders share one shape. The
// scorecard mirror below duplicates @/lib/types InvestorScorecard with
// looser scalar fields (key/verdict_fit as string) because packages/tools
// cannot import from apps/web (repo layering is app→package only); app code
// casts at the boundary (the export route already casts `as StartupDetail`).
// Readers only — writers keep the strict @/lib/types shape.
export interface GatewaySignal {
  key: string;
  score_1_10: number;
  note: string;
}

export interface GatewayScorecard {
  signals: GatewaySignal[];
  overall_1_10: number;
  verdict_fit: string;
  top_gaps: string[];
}

export interface DecisionRow {
  id: string;
  verdict: string;
  confidence: string;
  rationale: string | null;
  next_experiment: string | null;
  sample_size?: number | null;
  scorecard?: GatewayScorecard | null;
  created_at: string;
}

export interface StartupAssumptionRow {
  id: string;
  statement: string;
  category: string | null;
  risk_level: string | null;
  status: string | null;
  reasoning: string | null;
}

export interface StartupEvidenceRow {
  id: string;
  assumption_id: string | null;
  evidence_type: string | null;
  source_type: string | null;
  source_url: string | null;
  claim: string;
  strength: string | null;
  sample_size?: number | null;
  collected_at: string | null;
  grounding_status?: string | null;
  quarantined_at?: string | null;
}

export interface StartupExperimentRow {
  id: string;
  type: string | null;
  status: string | null;
  design: unknown;
  created_at: string | null;
}

export interface StartupDetail {
  id: string;
  name: string;
  domain: string | null;
  one_liner?: string | null;
  stage: string;
  created_at: string;
  decisions?: DecisionRow[] | null;
  assumptions?: StartupAssumptionRow[] | null;
  evidence?: StartupEvidenceRow[] | null;
  experiments?: StartupExperimentRow[] | null;
}
