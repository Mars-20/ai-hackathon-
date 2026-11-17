/**
 * CompanyContext — the shared source of truth consumed by every agent.
 *
 * Design contract (SRP + DIP):
 *  - Each agent reads the slice it needs; it never reaches into another agent's slice.
 *  - Writers call CompanyContextService.merge(), never mutate this object directly.
 *  - All fields are optional so a freshly-created startup has a valid context.
 *
 * Extends the existing StartupProfile / RankedAssumption types from the
 * Validation Copilot without duplicating them (DRY — knowledge, not text).
 */

// ── Primitives ────────────────────────────────────────────────────────────────

export type ISODateString = string; // "YYYY-MM-DDTHH:mm:ssZ"
export type UUID = string;

// ── Validation Copilot slice (written by startup-intake + assumption-mapping) ─

export interface TargetCustomer {
  persona: string;
  context: string;
  hairOnFirePain: string;
  currentWorkaround: string;
}

export interface BusinessModel {
  archetype:
    | "vertical_saas"
    | "marketplace"
    | "devtool"
    | "service_as_software"
    | "transactional";
  revenueMechanic: string;
  pricingHypothesis: string;
}

export interface StartupProfile {
  workspaceId: UUID;
  startupId: UUID;
  name: string;
  oneLiner: string;
  domain: string;
  targetCustomer: TargetCustomer;
  stage: "idea" | "prototype" | "live" | "scaling";
  businessModel: BusinessModel;
}

export interface RankedAssumption {
  id: UUID;
  statement: string;
  category: "desirability" | "viability" | "feasibility";
  riskLevel: "critical" | "high" | "medium" | "low";
  status: "untested" | "supported" | "refuted" | "partially_supported";
}

export interface DecisionMemo {
  verdict: "go" | "iterate" | "stop" | "test_more";
  confidence: "high" | "medium" | "low" | "insufficient";
  racsScore: number; // 0.00–1.00
  validatedValueProp: string;
  createdAt: ISODateString;
}

// ── Social Media Agent slice (written by social-media-agent) ─────────────────

export interface BrandVoice {
  toneKeywords: string[]; // e.g. ["professional", "empathetic", "concise"]
  avoidKeywords: string[]; // e.g. ["revolutionary", "disrupting"]
  writingSample: string; // A representative approved post
  languagePreference: "arabic" | "english" | "bilingual";
  dialectPreference?: "formal" | "egyptian" | "gulf" | "levantine";
}

export interface PlatformMetric {
  platform: "linkedin" | "instagram" | "x" | "facebook" | "tiktok";
  topPerformingPostId?: string;
  avgEngagementRate: number; // 0.0–1.0
  audienceSize: number;
  primaryAudienceSegment: string;
  lastUpdatedAt: ISODateString;
}

export interface AudienceInsight {
  confirmedIcpMatch: boolean; // Does observed audience match declared ICP?
  topPainsMentioned: string[]; // Extracted from comments/DMs
  contentFormatsRanked: string[]; // e.g. ["carousel", "short-video", "text"]
  bestPostingWindows: string[]; // e.g. ["Sun 7-9pm EGY", "Wed 12pm EGY"]
}

// ── Landing Page Agent slice (written by landing-page-agent) ─────────────────

export interface LeadRecord {
  id: UUID;
  capturedAt: ISODateString;
  source: "landing_page" | "social_link" | "referral";
  email: string;
  fullName?: string;
  qualificationScore: number; // 0–100
  consentGiven: boolean;
  consentText: string;
  consentTimestamp: ISODateString;
}

export interface ConversionMetrics {
  pageViews: number;
  uniqueVisitors: number;
  leadsCaptured: number;
  conversionRate: number; // 0.0–1.0
  topTrafficSource: string;
  bounceRate: number; // 0.0–1.0
  avgTimeOnPageSeconds: number;
  lastComputedAt: ISODateString;
}

export interface PublishedLandingPage {
  pageId: UUID;
  url: string;
  heroHeadline: string;
  heroCta: string;
  publishedAt: ISODateString;
  activeVariant: "A" | "B";
}

// ── HR / Interview Agent slice (written by hr-interview-agent) ────────────────

export type InterviewStage =
  | "applied"
  | "screen"
  | "technical"
  | "values"
  | "offer"
  | "hired"
  | "rejected";

export interface TeamMember {
  id: UUID;
  role: string;
  joinedAt: ISODateString;
  hiringRound: number;
}

export interface JobRole {
  id: UUID;
  title: string;
  department: string;
  status: "open" | "interviewing" | "filled" | "paused";
  mustHaveSkills: string[];
  niceToHaveSkills: string[];
  openedAt: ISODateString;
}

export interface HiringRubric {
  roleId: UUID;
  evaluationDimensions: Array<{
    dimension: string;
    weight: number; // 0.0–1.0, all weights must sum to 1.0
    passCriteria: string;
  }>;
  minimumPassScore: number; // 0–100
}

export interface CandidateRecord {
  id: UUID;
  roleId: UUID;
  fullName: string;
  currentStage: InterviewStage;
  scoreHistory: Array<{
    stage: InterviewStage;
    score: number; // 0–100
    assessedAt: ISODateString;
    assessorNotes: string;
  }>;
  finalDecision?: "hired" | "rejected" | "pending";
}

// ── Root CompanyContext ───────────────────────────────────────────────────────

/**
 * Full shared context. Agents receive a typed sub-slice via
 * CompanyContextService.getForAgent(), never the raw root object.
 */
export interface CompanyContext {
  // Identity
  workspaceId: UUID;
  startupId: UUID;
  lastModifiedAt: ISODateString;

  // Validation Copilot slice
  startupProfile?: StartupProfile;
  rankedAssumptions?: RankedAssumption[];
  riskyAssumption?: RankedAssumption; // The single highest-risk assumption
  decisionMemo?: DecisionMemo;

  // Social Media slice
  brandVoice?: BrandVoice;
  platformMetrics?: PlatformMetric[];
  audienceInsight?: AudienceInsight;

  // Landing Page slice
  publishedLandingPage?: PublishedLandingPage;
  leadPipeline?: LeadRecord[];
  conversionMetrics?: ConversionMetrics;

  // HR / Interview slice
  teamMembers?: TeamMember[];
  openRoles?: JobRole[];
  hiringRubrics?: HiringRubric[];
  candidates?: CandidateRecord[];
}

// ── Agent-scoped context views (ISP — agents get only what they need) ─────────

export type ValidationCopilotContext = Pick<
  CompanyContext,
  "workspaceId" | "startupId" | "startupProfile" | "rankedAssumptions" | "riskyAssumption" | "decisionMemo"
>;

export type SocialMediaAgentContext = Pick<
  CompanyContext,
  | "workspaceId"
  | "startupId"
  | "startupProfile"
  | "decisionMemo"
  | "brandVoice"
  | "platformMetrics"
  | "audienceInsight"
  | "conversionMetrics"
>;

export type LandingPageAgentContext = Pick<
  CompanyContext,
  | "workspaceId"
  | "startupId"
  | "startupProfile"
  | "riskyAssumption"
  | "decisionMemo"
  | "brandVoice"
  | "audienceInsight"
  | "publishedLandingPage"
  | "leadPipeline"
  | "conversionMetrics"
>;

export type HrAgentContext = Pick<
  CompanyContext,
  | "workspaceId"
  | "startupId"
  | "startupProfile"
  | "decisionMemo"
  | "teamMembers"
  | "openRoles"
  | "hiringRubrics"
  | "candidates"
>;

export type AgentName =
  | "validation-copilot"
  | "social-media-agent"
  | "landing-page-agent"
  | "hr-interview-agent";

export type AgentContextMap = {
  "validation-copilot": ValidationCopilotContext;
  "social-media-agent": SocialMediaAgentContext;
  "landing-page-agent": LandingPageAgentContext;
  "hr-interview-agent": HrAgentContext;
};
