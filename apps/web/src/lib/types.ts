// ─────────────────────────────────────────────────────────────────────────────
// Core Types — Validation Copilot (Multi-User / Multi-Workspace)
// ─────────────────────────────────────────────────────────────────────────────

// ── Auth & Identity ──────────────────────────────────────────────────────────
export interface AuthUser {
  id: string;           // Supabase auth.users.id (UUID)
  email: string;
  full_name?: string;
  avatar_url?: string;
  created_at: string;
}

// ── Workspace (multi-tenant root entity) ─────────────────────────────────────
export const MEMBER_ROLES = ["owner", "admin", "manager", "member", "viewer"] as const;
export type MemberRole = (typeof MEMBER_ROLES)[number];
export type InviteStatus = "pending" | "accepted" | "declined" | "expired" | "revoked";

export interface Workspace {
  id: string;
  name: string;
  slug: string;          // URL-friendly identifier
  owner_id: string;      // AuthUser.id
  plan: "free" | "pro" | "team"; // billing tier
  created_at: string;
  updated_at: string;
}

export interface WorkspaceMember {
  id: string;
  workspace_id: string;
  user_id: string;       // AuthUser.id
  role: MemberRole;
  invited_by?: string;   // AuthUser.id of inviter
  joined_at?: string;
  created_at: string;
}

export interface WorkspaceInvite {
  id: string;
  workspace_id: string;
  email: string;
  role: MemberRole;
  // Task 8 R1 hash-only: raw token is NEVER persisted for new rows
  // (DB `token` stays NULL). Legacy rows may still carry a raw value
  // until rotated/expired — never expose it.
  token?: string | null;
  // sha256 hex of the invite token (credential-equivalent, never
  // returned by the API). NULL only on legacy pre-0004 rows.
  token_hash?: string | null;
  status: InviteStatus;
  expires_at: string;
  invited_by: string;    // AuthUser.id
  created_at: string;
}

// Permission helper — what each role can do
export const ROLE_PERMISSIONS: Record<MemberRole, {
  canEdit: boolean;
  canInvite: boolean;
  canDelete: boolean;
  canApproveExperiments: boolean;
}> = {
  owner:  { canEdit: true,  canInvite: true,  canDelete: true,  canApproveExperiments: true  },
  admin:  { canEdit: true,  canInvite: true,  canDelete: false, canApproveExperiments: true  },
  manager: { canEdit: true,  canInvite: false, canDelete: false, canApproveExperiments: true  },
  member: { canEdit: true,  canInvite: false, canDelete: false, canApproveExperiments: false },
  viewer: { canEdit: false, canInvite: false, canDelete: false, canApproveExperiments: false },
};

// Track-aware: projects may define custom stage keys; the four legacy values
// below are the default ("general") track, not an exhaustive union.
export type Stage = string;
export const LEGACY_STAGES = ["idea", "prototype", "live", "scaling"] as const;
export type Category = "desirability" | "viability" | "feasibility";
export type RiskLevel = "critical" | "high" | "medium" | "low";
export type AssumptionStatus = "untested" | "testing" | "validated" | "invalidated";
export type EvidenceType = "secondary" | "primary";
export type SourceType =
  | "web_search"
  | "interview"
  | "survey"
  | "preorder"
  | "usage_data"
  | "world_bank"
  | "fred"
  | "google_trends"
  | "wikipedia";
export type EvidenceStrength = "opinion" | "intent" | "time_given" | "contact_shared" | "commitment";
export const EXPERIMENT_TYPES = ["interview", "survey", "landing_page", "presale"] as const;
export type ExperimentType = (typeof EXPERIMENT_TYPES)[number];

export const EXPERIMENT_STATUSES = ["draft", "approved", "running", "completed"] as const;
export type ExperimentStatus = (typeof EXPERIMENT_STATUSES)[number];

export const VERDICTS = ["go", "iterate", "stop", "test_more"] as const;
export type Verdict = (typeof VERDICTS)[number];

export const CONFIDENCES = ["low", "medium", "high"] as const;
export type Confidence = (typeof CONFIDENCES)[number];
export type Direction = "outbound" | "inbound";
export type MessageStatus = "queued" | "sent" | "delivered" | "replied" | "bounced" | "failed";

// Autonomy levels per spec Section 10
export type AutonomyLevel = "L0" | "L1" | "L2" | "L3";

// ── Startup ────────────────────────────────────────────────────────────────
import type { StageStep } from "./progress/tracks";

export interface Startup {
  id: string;
  workspace_id: string;  // ← isolates data per workspace
  owner_id: string;      // AuthUser.id of creator
  name: string;
  one_liner: string;
  domain: string;
  target_customer?: string;
  stage: Stage;
  /** Stage track template key (NULL = general legacy). Requires migration 0016. */
  stage_track?: string | null;
  /** Custom order override (NULL = template order). Requires migration 0016. */
  stage_order?: StageStep[] | null;
  business_model?: string;
  created_at: string;
  updated_at: string;
}

// ── Assumption ───────────────────────────────────────────────────────────────
export interface Assumption {
  id: string;
  startup_id: string;
  statement: string;
  category: Category;
  risk_level: RiskLevel;
  status: AssumptionStatus;
  reasoning?: string;
  created_at: string;
}

// ── Evidence ─────────────────────────────────────────────────────────────────
export interface Evidence {
  id: string;
  startup_id: string;
  assumption_id?: string;
  evidence_type: EvidenceType;
  source_type?: SourceType;
  source_url?: string;
  grounding_status?: string | null;
  claim: string;
  strength: EvidenceStrength;
  sample_size?: number;
  collected_at: string;
}

// ── Experiment ───────────────────────────────────────────────────────────────
export interface Experiment {
  id: string;
  startup_id: string;
  assumption_id?: string;
  type: ExperimentType;
  design: ExperimentDesign;
  status: ExperimentStatus;
  approved_by?: string;
  approved_at?: string;
  created_at: string;
}

export interface ExperimentDesign {
  title?: string;
  description?: string;
  questions?: SurveyQuestion[];
  script?: string;
  success_criteria?: string;
  target_sample_size?: number;
  estimated_cost?: string;
  time_to_run?: string;
}

export interface SurveyQuestion {
  id: string;
  text: string;
  type: "open" | "scale" | "yesno" | "multiple_choice";
  is_leading?: boolean;
  warning?: string;
  options?: string[];
}

// ── Decision Memo ─────────────────────────────────────────────────────────────
export interface Decision {
  id: string;
  startup_id: string;
  verdict: Verdict;
  confidence: Confidence;
  rationale: string;
  // Task 10 verifier gate (spec §4.4): unsupported claims flagged by the
  // verifier. Runtime/SSE only — not a decisions-table column.
  warnings?: string[];
  evidence_ids: string[];
  sample_size?: number;
  response_rate?: number;
  next_experiment?: string;
  // Sub-project A Task 2: persisted investor scorecard (decisions.scorecard
  // jsonb, nullable). Null = skipped (stop/test_more) or fail-soft failure —
  // renders the "no scored run yet" empty state.
  scorecard?: InvestorScorecard | null;
  created_at: string;
}

// ── ICP & market sizing (skill:icp-sizing) ──────────────────────────────
// Sized market value (Task 4 DELTA-3: read-only bottom-up formula).
// All formula fields OPTIONAL + fail-soft: missing → "" / preliminary
// badge / insufficient evidence. Read-only display only — never claims
// stats-tool computation (no new stats op).
export interface Sized {
  value: string;
  source_url?: string;
  source_note?: string;
  basis?: string;
  acv_estimate?: string;
  reachable_units?: string;
  calculation_method?: string;
}
export interface IcpProfile {
  role_title: string;
  context: string;
  pain: string;
  workaround: string;
  buying_authority: string;
  tam: Sized;
  sam: Sized;
  som: Sized;
  preliminary: boolean; // true until research synthesis confirms numbers
}

// ── Investor readiness (skill:investor-readiness) ───────────────────────
export type InvestorSignalKey =
  | "team" | "market" | "product" | "business_model"
  | "brand" | "traction" | "plan" | "persuasion";
export interface InvestorSignal {
  key: InvestorSignalKey;
  score_1_10: number;
  note: string;
}
export interface InvestorScorecard {
  signals: InvestorSignal[];
  overall_1_10: number;
  verdict_fit: "fundable" | "not_yet" | "unfit";
  top_gaps: string[];
}

// ── Global Investor Report Systems (YC / Sequoia / One-Pager Suite) ─────────
export interface InvestorVitalSigns {
  cash_in_bank?: number;
  monthly_burn?: number;
  runway_months?: number;
  zero_cash_date?: string;
  mrr?: number;
  arr?: number;
  mom_growth_pct?: number;
  nrr_pct?: number;
}

export interface InvestorUpdateReport {
  period: string;
  vital_signs: InvestorVitalSigns;
  highlights: string[];
  lowlights: string[];
  roadmap_updates: string[];
  asks: string[];
}

export interface InvestorUnitEconomics {
  cac?: number;
  ltv?: number;
  gross_margin_pct?: number;
  payback_months?: number;
  magic_number?: number;
}

export interface InvestorFinancingAsk {
  target_amount?: number;
  currency?: string;
  instrument?: string;
  valuation_cap?: number;
  use_of_proceeds?: { category: string; pct: number }[];
}

export interface InvestorRiskMitigation {
  risk: string;
  mitigation: string;
}

export interface InvestorIcMemoReport {
  thesis: string;
  problem_statement: string;
  customer_evidence_quotes: string[];
  market_sizing: {
    tam: string;
    sam: string;
    som: string;
    methodology?: string;
  };
  unit_economics: InvestorUnitEconomics;
  moat: string;
  risks_mitigations: InvestorRiskMitigation[];
  financing_ask: InvestorFinancingAsk;
}

export interface InvestorOnePagerMetric {
  label: string;
  value: string;
  subtext?: string;
  trend?: "up" | "down" | "neutral";
}

export interface InvestorOnePagerReport {
  headline: string;
  metrics_band: InvestorOnePagerMetric[];
  problem: string;
  solution: string;
  moat: string;
  target_market: string;
  team_highlights: string[];
  ask_summary: string;
}

export interface CompleteInvestorSuite {
  update: InvestorUpdateReport;
  ic_memo: InvestorIcMemoReport;
  one_pager: InvestorOnePagerReport;
}


// ── Trace Event ───────────────────────────────────────────────────────────────
export type TraceActor = "router" | "planner" | "executor" | "verifier" | "companion" | `skill:${string}` | "tool";
export type TraceEventType = "tool_call" | "tool_result" | "verification" | "decision" | "error" | "skill_start" | "skill_end" | "companion_inject" | "companion_infer" | "companion_decide" | "guard_decision" | "guard_blocked" | "hermas:no_pack_match" | "hermas:dispatch_timeout" | "hermas:health_alert";

export interface TraceEvent {
  id: string;
  startup_id?: string;
  actor: TraceActor;
  event_type: TraceEventType;
  payload: Record<string, unknown>;
  cost_usd?: number;
  latency_ms?: number;
  created_at: string;
  // client-side only
  status?: "running" | "done" | "error";
}

// ── Agent I/O ─────────────────────────────────────────────────────────────────
export interface AgentInput {
  idea: string;
  startup_id?: string;
  workspace_id?: string; // scopes the session to a workspace
  user_id?: string;      // the user submitting the request
  uploaded_data?: string; // CSV or notes pasted
  clarification_questions?: string[]; // questions shown before this resumed run
  clarification_answers?: string[]; // answers to clarification questions (resumes a paused run)
}

export interface AgentOutput {
  startup: Startup;
  assumptions: Assumption[];
  evidence: Evidence[];
  experiment?: Experiment;
  decision?: Decision;
  icp_profile: IcpProfile | null;                 // NEW
  investor_scorecard: InvestorScorecard | null;   // NEW
  trace: TraceEvent[];
  error?: string;
}

// ── Tool Schemas ─────────────────────────────────────────────────────────────
export interface GroundedSearchInput {
  query: string;
  domain_hint?: string;
}

export interface GroundedSearchResult {
  claim: string;
  url: string;
  published_at?: string;
}

export interface GroundedSearchOutput {
  results: GroundedSearchResult[];
}

export interface StatsInput {
  operation: "sample_stats" | "sean_ellis_score" | "response_rate" | "confidence_interval";
  data: number[] | Record<string, unknown>;
}

export interface StatsOutput {
  result: number | Record<string, number>;
  interpretation?: string;
}

// ── Session State (client-side) ───────────────────────────────────────────────
export type SessionPhase =
  | "idle"
  | "intake"
  | "mapping"
  | "icp_sizing"        // NEW
  | "research"
  | "experiment"
  | "leads"
  | "evidence"
  | "verifying"
  | "memo"
  | "investor_readiness" // NEW
  | "clarification_needed" // NEW: clarification phase pause (spec 2026-10-22)
  | "done"
  | "error";

export interface SessionState {
  phase: SessionPhase;
  // Multi-user context
  user?: AuthUser;
  workspace?: Workspace;
  memberRole?: MemberRole;
  // Validation session
  startup?: Startup;
  assumptions: Assumption[];
  evidence: Evidence[];
  experiment?: Experiment;
  decision?: Decision;
  icp_profile?: IcpProfile | null;                // NEW
  investor_scorecard?: InvestorScorecard | null;  // NEW
  trace: TraceEvent[];
  isLoading: boolean;
  error?: string;
  budget_used_usd: number;
  tool_calls_used: number;
}
