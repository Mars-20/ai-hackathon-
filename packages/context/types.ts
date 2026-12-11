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
  // F-028: Source Grounding for Brand Voice Extraction
  sample_posts: string[]; // URLs of 3-5 source posts from which brand voice was extracted
  extracted_at: string; // ISO timestamp of extraction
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
  status?: "draft" | "published";
  publishedAt?: ISODateString;
  activeVariant: "A" | "B";
  variantHypothesis?: string;
  variantCreatedAt?: ISODateString;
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

// ── Decision Compass slice (written by decision-compass agent) ────────────────

export type DecisionFramework =
  | "go_iterate_stop"      // startup default
  | "swot_cost_benefit"    // SME
  | "balanced_scorecard"   // enterprise
  | "crisis_response";     // < 72 hr

export type DecisionType = "strategic" | "tactical" | "operational" | "crisis";

export interface OKRKeyResult {
  metric: string;
  current: number;
  target: number;
  unit: string;
  dueDate: ISODateString;
}

export interface OKRObjective {
  id: UUID;
  objective: string;
  keyResults: OKRKeyResult[];
  owner: string;
  quarter: string; // e.g. "Q1-2027"
  status: "on_track" | "at_risk" | "off_track" | "completed";
}

export interface DecisionSession {
  id: UUID;
  title: string;
  type: DecisionType;
  framework: DecisionFramework;
  status: "open" | "decided" | "tracking" | "closed";
  verdict?: string;
  confidenceScore: number; // 0.0–1.0
  stakeholderConsensus?: number; // 0.0–1.0
  createdAt: ISODateString;
  decidedAt?: ISODateString;
}

export interface StakeholderProfile {
  name: string;
  role: string;
  weight: number; // 0.0–1.0, all weights in a decision must sum to 1.0
}

// ── Media 360 slice (written by media-360 agent) ──────────────────────────────

export type SentimentLabel = "positive" | "neutral" | "negative";

export interface MediaMentionSummary {
  totalMentions: number;
  sentimentScore: number;         // -1.0 to +1.0
  sentimentLabel: SentimentLabel;
  crisisAlert: boolean;
  crisisSeverity?: "low" | "medium" | "high";
  periodDays: number;
  lastUpdatedAt: ISODateString;
}

export interface ShareOfVoiceEntry {
  brand: string;
  share: number; // 0.0–1.0
  mentionCount: number;
}

export interface AdsCampaignSummary {
  campaignId: string;
  platform: "meta" | "google" | "tiktok" | "snapchat" | "linkedin";
  spend: number;
  revenue: number;
  roas: number;    // revenue / spend
  cpa: number;     // cost per acquisition
  impressions: number;
  clicks: number;
  status: "active" | "paused" | "completed";
}

// ── Real Estate slice (written by real-estate-valuation agent) ────────────────

export type PropertyType =
  | "residential_apartment"
  | "residential_villa"
  | "commercial_office"
  | "commercial_retail"
  | "industrial_warehouse"
  | "land";

export type PropertyPurpose = "own_use" | "investment" | "development";

export type ValuationMethod = "cma" | "income_cap_rate" | "dcf" | "cost";

export interface ValuationRange {
  low: number;
  mid: number;
  high: number;
  currency: string;
  confidence: "low" | "medium" | "high";
  primaryMethod: ValuationMethod;
  methodsAgreed: number; // how many methods agreed within 15%
  computedAt: ISODateString;
}

export interface PropertyProfile {
  id: UUID;
  name: string;
  type: PropertyType;
  purpose: PropertyPurpose;
  locationCity: string;
  locationDistrict?: string;
  jurisdiction: "EG" | "SA" | "AE" | "KW" | "OTHER";
  areaSqm: number;
  ageYears: number;
  floor?: number;
  features: string[];
  monthlyRentEGP?: number;
  purchasePriceEGP?: number;
}

// ── Tax Relief slice (written by tax-relief agent) ───────────────────────────

export type TaxJurisdiction = "EG" | "SA" | "AE" | "KW" | "OTHER";
export type TaxEntityType =
  | "individual"
  | "sole_proprietorship"
  | "llc"
  | "jsc"
  | "free_zone"
  | "multinational_branch";

export interface TaxRuleRef {
  jurisdiction: TaxJurisdiction;
  taxCategory: "CIT" | "VAT" | "WHT" | "stamp_duty" | "capital_gains" | "zakat";
  rate: number;        // e.g. 0.225 = 22.5%
  thresholdLow?: number;
  thresholdHigh?: number;
  sourceUrl: string;   // must be T1 government source
  fiscalYear: number;
  freshness: "fresh" | "stale" | "expired";
}

export interface TaxRelief {
  id: UUID;
  name: string;
  description: string;
  estimatedSavings: number;
  currency: string;
  confidence: "confirmed" | "likely" | "possible";
  sourceUrl: string;
  eligibilityCriteria: string[];
  status: "identified" | "applied" | "approved" | "rejected";
}

export interface TaxEntityProfile {
  jurisdiction: TaxJurisdiction;
  entityType: TaxEntityType;
  fiscalYear: number;
  annualRevenue: number;
  currency: string;
  registeredActivities: string[];
  hasFreezone: boolean;
  isListed: boolean;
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

  // Social Media slice (F-040: owned by social-media-agent)
  brandVoice?: BrandVoice;  // Owner: social-media-agent | Readers: landing-page-agent, outreach-composer
  platformMetrics?: PlatformMetric[];  // Owner: social-media-agent
  audienceInsight?: AudienceInsight;  // Owner: social-media-agent

  // Landing Page slice (F-040: owned by landing-page-agent)
  publishedLandingPage?: PublishedLandingPage;  // Owner: landing-page-agent
  leadPipeline?: LeadRecord[];  // Owner: landing-page-agent | Readers: outreach-composer
  conversionMetrics?: ConversionMetrics;  // Owner: landing-page-agent

  // HR / Interview slice
  teamMembers?: TeamMember[];
  openRoles?: JobRole[];
  hiringRubrics?: HiringRubric[];
  candidates?: CandidateRecord[];

  // Decision Compass slice
  decisionSessions?: DecisionSession[];        // last 10 active/recent sessions
  strategicObjectives?: OKRObjective[];        // company OKRs
  riskTolerance?: "conservative" | "moderate" | "aggressive";
  decisionMakers?: StakeholderProfile[];       // all weights must sum to 1.0

  // Media 360 slice
  mediaMentions?: MediaMentionSummary;         // last 30-day rolling summary
  shareOfVoice?: ShareOfVoiceEntry[];          // brand vs competitors
  activeCampaigns?: AdsCampaignSummary[];      // live/recent ad campaigns

  // Real Estate slice
  propertyPortfolio?: PropertyProfile[];       // tracked properties
  latestValuation?: ValuationRange;            // most recent valuation computed

  // Tax Relief slice
  taxProfile?: TaxEntityProfile;              // company tax entity details
  taxReliefs?: TaxRelief[];                   // identified reliefs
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
  | "hr-interview-agent"
  | "decision-compass"
  | "media-360"
  | "real-estate-valuation"
  | "tax-relief";

export type DecisionCompassContext = Pick<
  CompanyContext,
  | "workspaceId"
  | "startupId"
  | "startupProfile"
  | "decisionMemo"
  | "decisionSessions"
  | "strategicObjectives"
  | "riskTolerance"
  | "decisionMakers"
>;

export type Media360Context = Pick<
  CompanyContext,
  | "workspaceId"
  | "startupId"
  | "startupProfile"
  | "brandVoice"
  | "platformMetrics"
  | "audienceInsight"
  | "mediaMentions"
  | "shareOfVoice"
  | "activeCampaigns"
  | "conversionMetrics"
>;

export type RealEstateContext = Pick<
  CompanyContext,
  | "workspaceId"
  | "startupId"
  | "startupProfile"
  | "propertyPortfolio"
  | "latestValuation"
>;

export type TaxReliefContext = Pick<
  CompanyContext,
  | "workspaceId"
  | "startupId"
  | "startupProfile"
  | "taxProfile"
  | "taxReliefs"
>;

export type AgentContextMap = {
  "validation-copilot": ValidationCopilotContext;
  "social-media-agent": SocialMediaAgentContext;
  "landing-page-agent": LandingPageAgentContext;
  "hr-interview-agent": HrAgentContext;
  "decision-compass": DecisionCompassContext;
  "media-360": Media360Context;
  "real-estate-valuation": RealEstateContext;
  "tax-relief": TaxReliefContext;
};
