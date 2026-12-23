/**
 * Enterprise Skill Registry — Professional Skill Orchestration System
 * 
 * Architecture Pattern: Context-Aware Lazy Loading (inspired by Salesforce Einstein, HubSpot Smart CRM)
 * 
 * Key Principles:
 * 1. **Single Responsibility**: Each skill has ONE clear purpose, no overlaps
 * 2. **Lazy Loading**: Skills load only when triggered (not all at once)
 * 3. **Context-Aware**: Skills activate based on company type, stage, and user intent
 * 4. **Progressive Disclosure**: Users see only relevant skills for their context
 * 5. **Trigger-Based Routing**: Explicit rules for when each skill activates
 * 
 * References:
 * - Salesforce: Modular AI with Einstein Skills
 * - HubSpot: Contextual tool suggestions
 * - Microsoft Dynamics: Adaptive forms
 * - Atlassian: Smart features based on project type
 */

import { readFileSync } from "fs";
import { join } from "path";

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// TYPES & ENUMS
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * Company archetypes - determines which skills are most relevant
 * Pattern: Salesforce Industry Clouds, HubSpot Hubs
 */
export enum CompanyArchetype {
  // Core validation journey (all companies start here)
  STARTUP_VALIDATION = "startup_validation",
  
  // Specialized domains
  B2B_SAAS = "b2b_saas",
  B2C_MARKETPLACE = "b2c_marketplace",
  AGENCY_SERVICES = "agency_services",
  REAL_ESTATE = "real_estate",
  TAX_ADVISORY = "tax_advisory",
  MEDIA_PUBLISHING = "media_publishing",
  
  // General business operations
  GENERAL_BUSINESS = "general_business",
}

/**
 * User journey stage - determines skill priority
 * Pattern: HubSpot Lifecycle Stages, Intercom Customer Journey
 */
export enum JourneyStage {
  IDEA = "idea",                    // Pre-product: validating assumptions
  BUILDING = "building",            // Product development
  LAUNCHING = "launching",          // Go-to-market
  GROWING = "growing",              // Scaling operations
  OPERATING = "operating",          // Mature operations
}

/**
 * Skill activation strategy
 */
export enum ActivationStrategy {
  /** Always available (core validation skills) */
  ALWAYS = "always",
  
  /** Load when archetype matches */
  ARCHETYPE_MATCH = "archetype_match",
  
  /** Load when user intent keywords detected */
  KEYWORD_TRIGGER = "keyword_trigger",
  
  /** Load when explicitly requested by name */
  EXPLICIT_ONLY = "explicit_only",
  
  /** Load when stage + archetype match */
  CONTEXTUAL = "contextual",
}

/**
 * Skill capability tags - for semantic search and routing
 */
export enum SkillCapability {
  // Research & Analysis
  MARKET_RESEARCH = "market_research",
  COMPETITOR_ANALYSIS = "competitor_analysis",
  CUSTOMER_DISCOVERY = "customer_discovery",
  
  // Design & Creation  
  EXPERIMENT_DESIGN = "experiment_design",
  CONTENT_CREATION = "content_creation",
  BRAND_DESIGN = "brand_design",
  
  // Validation & Quality
  EVIDENCE_VALIDATION = "evidence_validation",
  QUALITY_ASSURANCE = "quality_assurance",
  RISK_ASSESSMENT = "risk_assessment",
  
  // Decision Support
  DECISION_MAKING = "decision_making",
  STRATEGIC_PLANNING = "strategic_planning",
  FINANCIAL_MODELING = "financial_modeling",
  
  // Operations
  HR_HIRING = "hr_hiring",
  OUTREACH = "outreach",
  INTEGRATION = "integration",
  
  // Education & Coaching
  METHODOLOGY_TEACHING = "methodology_teaching",
  BEST_PRACTICES = "best_practices",
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// SKILL ENTRY SCHEMA
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

export type SkillEntry = {
  // ── Identity ────────────────────────────────────────────────────────────────
  name: string;
  displayName: string;
  description: string;
  playbookPath: string;
  
  // ── Activation Rules ────────────────────────────────────────────────────────
  activationStrategy: ActivationStrategy;
  
  /** Archetypes where this skill is most relevant */
  relevantFor: CompanyArchetype[];
  
  /** Journey stages where this skill is most useful */
  stages: JourneyStage[];
  
  /** Intent keywords that trigger this skill (NLP routing) */
  triggerKeywords: string[];
  
  /** Semantic capabilities this skill provides */
  capabilities: SkillCapability[];
  
  // ── Dependencies ────────────────────────────────────────────────────────────
  /** CompanyContext fields this skill reads */
  readsContextFields: string[];
  
  /** CompanyContext fields this skill writes */
  writesContextFields: string[];
  
  /** Other skills this skill may delegate to */
  mayDelegateTo?: string[];
  
  /** Skills that commonly precede this one in a workflow */
  typicallyFollows?: string[];
  
  // ── Ownership & Governance (F-027) ──────────────────────────────────────────
  /** Skills authorized to read this skill's context fields */
  fieldReaders?: string[];
  
  /** Write permission enforcement for context fields */
  writePermission?: "owner-only" | "shared";
  
  /** Variant configuration for lightweight versions used by other skills */
  variants?: Record<string, "lightweight" | "full">;
  
  // ── Metadata ────────────────────────────────────────────────────────────────
  /** Estimated token cost for playbook (for context budget management) */
  estimatedTokens: number;
  
  /** 
   * F-039: Priority (1=highest) when multiple skills match (lower number = higher priority)
   * Used for deterministic skill execution ordering within a stage
   */
  priority: number;
  
  /** Tags for search and filtering */
  tags: string[];
};

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// COMPREHENSIVE SKILL CATALOG
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

export const SKILL_REGISTRY: readonly SkillEntry[] = [
  
  // ═══════════════════════════════════════════════════════════════════════════
  // TIER 1: CORE VALIDATION SKILLS (Always Available)
  // ═══════════════════════════════════════════════════════════════════════════
  
  {
    name: "startup-intake",
    displayName: "Startup Intake & Profiling",
    description: "Extract structured startup profile from founder's pitch text. Identifies domain, target customer, stage, and business model.",
    playbookPath: "startup-intake/playbook.md",
    activationStrategy: ActivationStrategy.ALWAYS,
    relevantFor: [CompanyArchetype.STARTUP_VALIDATION, CompanyArchetype.GENERAL_BUSINESS],
    stages: [JourneyStage.IDEA],
    triggerKeywords: ["my startup", "my idea", "i want to build", "startup profile"],
    capabilities: [SkillCapability.CUSTOMER_DISCOVERY],
    readsContextFields: [],
    writesContextFields: ["startupProfile"],
    typicallyFollows: [],
    estimatedTokens: 1200,
    priority: 1,
    tags: ["core", "intake", "validation"],
  },
  
  {
    name: "assumption-mapping",
    displayName: "Assumption Mapping & Risk Ranking",
    description: "Identifies and risk-ranks desirability, viability, and feasibility assumptions underlying the business model.",
    playbookPath: "assumption-mapping/playbook.md",
    activationStrategy: ActivationStrategy.ALWAYS,
    relevantFor: [CompanyArchetype.STARTUP_VALIDATION, CompanyArchetype.GENERAL_BUSINESS],
    stages: [JourneyStage.IDEA, JourneyStage.BUILDING],
    triggerKeywords: ["assumptions", "risks", "what could go wrong", "validate assumptions"],
    capabilities: [SkillCapability.RISK_ASSESSMENT],
    readsContextFields: ["startupProfile"],
    writesContextFields: ["rankedAssumptions", "riskyAssumption"],
    typicallyFollows: ["startup-intake"],
    estimatedTokens: 1800,
    priority: 2,
    tags: ["core", "validation", "risk"],
  },
  
  {
    name: "market-research",
    displayName: "Market Research & Competitive Intelligence",
    description: "Grounded web research with citations. Covers market size (TAM/SAM/SOM), competitive landscape, pricing intelligence, and industry trends. All claims cited or marked insufficient evidence.",
    playbookPath: "market-research/playbook.md",
    activationStrategy: ActivationStrategy.ALWAYS,
    relevantFor: [CompanyArchetype.STARTUP_VALIDATION, CompanyArchetype.B2B_SAAS, CompanyArchetype.B2C_MARKETPLACE, CompanyArchetype.GENERAL_BUSINESS],
    stages: [JourneyStage.IDEA, JourneyStage.BUILDING, JourneyStage.LAUNCHING],
    triggerKeywords: ["market", "competitors", "tam", "market size", "competitive analysis", "pricing"],
    capabilities: [SkillCapability.MARKET_RESEARCH, SkillCapability.COMPETITOR_ANALYSIS],
    readsContextFields: ["startupProfile", "rankedAssumptions"],
    writesContextFields: [],
    mayDelegateTo: ["competitor-teardown", "icp-market-sizing"],
    typicallyFollows: ["assumption-mapping"],
    estimatedTokens: 2500,
    priority: 3,
    tags: ["core", "research", "validation"],
  },
  
  {
    name: "experiment-designer",
    displayName: "Experiment Design & Planning",
    description: "Designs the cheapest test for the riskiest assumption. Prioritizes experiments by cost vs. evidence strength. Covers interviews, surveys, landing pages, LOIs, and pilots.",
    playbookPath: "experiment-designer/playbook.md",
    activationStrategy: ActivationStrategy.ALWAYS,
    relevantFor: [CompanyArchetype.STARTUP_VALIDATION, CompanyArchetype.GENERAL_BUSINESS],
    stages: [JourneyStage.IDEA, JourneyStage.BUILDING],
    triggerKeywords: ["experiment", "test", "validate", "mvp", "pilot"],
    capabilities: [SkillCapability.EXPERIMENT_DESIGN],
    readsContextFields: ["startupProfile", "rankedAssumptions", "riskyAssumption"],
    writesContextFields: [],
    mayDelegateTo: ["survey-designer", "experiment-design-coach", "pricing-sensitivity-coach"],
    typicallyFollows: ["market-research"],
    estimatedTokens: 2200,
    priority: 4,
    tags: ["core", "validation", "experiments"],
  },
  
  {
    name: "survey-designer",
    displayName: "Survey & Interview Design",
    description: "Designs customer discovery questions with leading-question validation. Ensures questions avoid bias and test real behavior, not hypotheticals.",
    playbookPath: "survey-designer/playbook.md",
    activationStrategy: ActivationStrategy.ALWAYS,
    relevantFor: [CompanyArchetype.STARTUP_VALIDATION, CompanyArchetype.GENERAL_BUSINESS],
    stages: [JourneyStage.IDEA, JourneyStage.BUILDING],
    triggerKeywords: ["survey", "interview", "questions", "customer discovery"],
    capabilities: [SkillCapability.CUSTOMER_DISCOVERY],
    readsContextFields: ["startupProfile", "rankedAssumptions"],
    writesContextFields: [],
    typicallyFollows: ["experiment-designer"],
    estimatedTokens: 1600,
    priority: 5,
    tags: ["core", "validation", "research"],
  },
  
  {
    name: "response-analyzer",
    displayName: "Response & Evidence Analysis",
    description: "Analyzes interview notes and survey responses. Classifies evidence on the commitment ladder (Rung 1-5). Computes response rates, sample stats, and PMF signals via stats tool.",
    playbookPath: "response-analyzer/playbook.md",
    activationStrategy: ActivationStrategy.ALWAYS,
    relevantFor: [CompanyArchetype.STARTUP_VALIDATION, CompanyArchetype.GENERAL_BUSINESS],
    stages: [JourneyStage.IDEA, JourneyStage.BUILDING, JourneyStage.LAUNCHING],
    triggerKeywords: ["analyze", "responses", "results", "feedback", "interviews"],
    capabilities: [SkillCapability.EVIDENCE_VALIDATION],
    readsContextFields: ["startupProfile"],
    writesContextFields: [],
    typicallyFollows: ["survey-designer"],
    estimatedTokens: 1900,
    priority: 6,
    tags: ["core", "validation", "analysis"],
  },
  
  {
    name: "decision-memo",
    displayName: "Decision Memo & Verdict",
    description: "Produces Go/Iterate/Stop/Test More verdict with RACS score, confidence level, and next experiment recommendation. Final synthesis step.",
    playbookPath: "decision-memo/playbook.md",
    activationStrategy: ActivationStrategy.ALWAYS,
    relevantFor: [CompanyArchetype.STARTUP_VALIDATION, CompanyArchetype.GENERAL_BUSINESS],
    stages: [JourneyStage.IDEA, JourneyStage.BUILDING],
    triggerKeywords: ["decision", "verdict", "should i", "go or stop", "recommendation"],
    capabilities: [SkillCapability.DECISION_MAKING],
    readsContextFields: ["startupProfile", "rankedAssumptions"],
    writesContextFields: ["decisionMemo"],
    typicallyFollows: ["response-analyzer"],
    estimatedTokens: 2000,
    priority: 7,
    tags: ["core", "validation", "decision"],
  },
  
  // ═══════════════════════════════════════════════════════════════════════════
  // TIER 2: SPECIALIZED VALIDATION SKILLS (Contextual Activation)
  // ═══════════════════════════════════════════════════════════════════════════
  
  {
    name: "icp-market-sizing",
    displayName: "ICP Targeting & Market Sizing",
    description: "Converts target customer description into Apollo search criteria. Produces real B2B prospect counts and firmographic validation. Complements market-research with bottom-up TAM calculation.",
    playbookPath: "icp-market-sizing/playbook.md",
    activationStrategy: ActivationStrategy.CONTEXTUAL,
    relevantFor: [CompanyArchetype.B2B_SAAS, CompanyArchetype.AGENCY_SERVICES],
    stages: [JourneyStage.IDEA, JourneyStage.BUILDING],
    triggerKeywords: ["icp", "target customer", "ideal customer", "b2b prospects", "apollo", "addressable market"],
    capabilities: [SkillCapability.MARKET_RESEARCH, SkillCapability.CUSTOMER_DISCOVERY],
    readsContextFields: ["startupProfile", "rankedAssumptions"],
    writesContextFields: [],
    typicallyFollows: ["market-research"],
    estimatedTokens: 1700,
    priority: 8,
    tags: ["b2b", "validation", "market-sizing"],
  },
  
  {
    name: "competitor-teardown",
    displayName: "Competitive Teardown & Feature Gap Analysis",
    description: "Deep-dive competitor analysis: pricing teardown, feature gaps, positioning differences, and competitive moats. Extends market-research with tactical competitive intelligence.",
    playbookPath: "competitor-teardown/playbook.md",
    activationStrategy: ActivationStrategy.KEYWORD_TRIGGER,
    relevantFor: [CompanyArchetype.STARTUP_VALIDATION, CompanyArchetype.B2B_SAAS, CompanyArchetype.B2C_MARKETPLACE, CompanyArchetype.GENERAL_BUSINESS],
    stages: [JourneyStage.IDEA, JourneyStage.BUILDING, JourneyStage.LAUNCHING],
    triggerKeywords: ["competitor", "competitors", "competitive analysis", "feature comparison", "pricing comparison", "differentiation"],
    capabilities: [SkillCapability.COMPETITOR_ANALYSIS],
    readsContextFields: ["startupProfile", "rankedAssumptions"],
    writesContextFields: [],
    typicallyFollows: ["market-research"],
    estimatedTokens: 2100,
    priority: 9,
    tags: ["validation", "competitive-intelligence"],
  },
  
  {
    name: "pricing-sensitivity-coach",
    displayName: "Pricing Strategy & Sensitivity Testing",
    description: "Designs pricing experiments: Van Westendorp surveys, A/B pricing tests, LOI pilots. Advises on pricing models (subscription, usage, freemium) and anchoring strategies.",
    playbookPath: "pricing-sensitivity-coach/playbook.md",
    activationStrategy: ActivationStrategy.KEYWORD_TRIGGER,
    relevantFor: [CompanyArchetype.STARTUP_VALIDATION, CompanyArchetype.B2B_SAAS, CompanyArchetype.B2C_MARKETPLACE, CompanyArchetype.GENERAL_BUSINESS],
    stages: [JourneyStage.IDEA, JourneyStage.BUILDING, JourneyStage.LAUNCHING],
    triggerKeywords: ["pricing", "price", "monetization", "pricing model", "willingness to pay", "van westendorp"],
    capabilities: [SkillCapability.EXPERIMENT_DESIGN, SkillCapability.FINANCIAL_MODELING],
    readsContextFields: ["startupProfile", "rankedAssumptions"],
    writesContextFields: [],
    typicallyFollows: ["experiment-designer"],
    estimatedTokens: 1800,
    priority: 10,
    tags: ["validation", "pricing", "monetization"],
  },
  
  {
    name: "experiment-design-coach",
    displayName: "Experiment Design Coaching & Best Practices",
    description: "Meta-skill: teaches experiment design principles, bias checks, sample size rules, and common pitfalls. Advises on when to pivot vs. persevere based on experiment results.",
    playbookPath: "experiment-design-coach/playbook.md",
    activationStrategy: ActivationStrategy.KEYWORD_TRIGGER,
    relevantFor: [CompanyArchetype.STARTUP_VALIDATION, CompanyArchetype.GENERAL_BUSINESS],
    stages: [JourneyStage.IDEA, JourneyStage.BUILDING],
    triggerKeywords: ["how to design", "experiment best practices", "sample size", "bias", "experiment tips"],
    capabilities: [SkillCapability.METHODOLOGY_TEACHING, SkillCapability.BEST_PRACTICES],
    readsContextFields: ["rankedAssumptions"],
    writesContextFields: [],
    typicallyFollows: ["experiment-designer"],
    estimatedTokens: 1500,
    priority: 15,
    tags: ["coaching", "methodology", "education"],
  },
  
  {
    name: "evidence-quality-coach",
    displayName: "Evidence Quality & Validation Methodology",
    description: "Teaches validation frameworks: Mom Test, commitment ladder, Lean Startup principles, pivot taxonomy. Helps founders distinguish signal from noise in customer feedback.",
    playbookPath: "evidence-quality-coach/playbook.md",
    activationStrategy: ActivationStrategy.KEYWORD_TRIGGER,
    relevantFor: [CompanyArchetype.STARTUP_VALIDATION, CompanyArchetype.GENERAL_BUSINESS],
    stages: [JourneyStage.IDEA, JourneyStage.BUILDING],
    triggerKeywords: ["evidence quality", "mom test", "commitment ladder", "validation methodology", "lean startup"],
    capabilities: [SkillCapability.METHODOLOGY_TEACHING, SkillCapability.BEST_PRACTICES],
    readsContextFields: [],
    writesContextFields: [],
    typicallyFollows: ["response-analyzer"],
    estimatedTokens: 1600,
    priority: 16,
    tags: ["coaching", "methodology", "education"],
  },
  
  {
    name: "adversarial-stress-tester",
    displayName: "Adversarial Stress Testing & Devil's Advocate",
    description: "Attacks assumptions with 5 vectors: survivorship bias, selection bias, optimistic projections, unverified claims, and hidden risks. Strengthens decision-memo by exposing weaknesses.",
    playbookPath: "adversarial-stress-tester/playbook.md",
    activationStrategy: ActivationStrategy.KEYWORD_TRIGGER,
    relevantFor: [CompanyArchetype.STARTUP_VALIDATION, CompanyArchetype.GENERAL_BUSINESS],
    stages: [JourneyStage.IDEA, JourneyStage.BUILDING],
    triggerKeywords: ["stress test", "devil's advocate", "what could go wrong", "challenge assumptions", "adversarial"],
    capabilities: [SkillCapability.RISK_ASSESSMENT, SkillCapability.QUALITY_ASSURANCE],
    readsContextFields: ["startupProfile", "rankedAssumptions", "decisionMemo"],
    writesContextFields: [],
    typicallyFollows: ["decision-memo"],
    estimatedTokens: 1700,
    priority: 11,
    tags: ["validation", "risk-management", "quality"],
  },
  
  {
    name: "investor-pitch-coach",
    displayName: "Investor Pitch & Fundraising Strategy",
    description: "Coaches on pitch deck structure, RACS score computation (Risk/Assumptions/Confidence/Signal), investor objection handling, and fundraising strategy. Bridges validation to fundraising.",
    playbookPath: "investor-pitch-coach/playbook.md",
    activationStrategy: ActivationStrategy.KEYWORD_TRIGGER,
    relevantFor: [CompanyArchetype.STARTUP_VALIDATION, CompanyArchetype.GENERAL_BUSINESS],
    stages: [JourneyStage.BUILDING, JourneyStage.LAUNCHING],
    triggerKeywords: ["pitch", "investors", "fundraising", "pitch deck", "investor questions", "racs"],
    capabilities: [SkillCapability.STRATEGIC_PLANNING, SkillCapability.BEST_PRACTICES],
    readsContextFields: ["startupProfile", "rankedAssumptions", "decisionMemo"],
    writesContextFields: [],
    typicallyFollows: ["decision-memo"],
    estimatedTokens: 1900,
    priority: 12,
    tags: ["fundraising", "coaching", "pitch"],
  },
  
  {
    name: "startup-methodology",
    displayName: "Startup Methodology & Lean Principles",
    description: "Educational skill: teaches Lean Startup, Customer Development, pivot types (zoom-in, zoom-out, customer segment, etc.), Build-Measure-Learn cycles, and validation best practices.",
    playbookPath: "startup-methodology/playbook.md",
    activationStrategy: ActivationStrategy.KEYWORD_TRIGGER,
    relevantFor: [CompanyArchetype.STARTUP_VALIDATION, CompanyArchetype.GENERAL_BUSINESS],
    stages: [JourneyStage.IDEA, JourneyStage.BUILDING],
    triggerKeywords: ["lean startup", "methodology", "how to validate", "pivot", "customer development", "build measure learn"],
    capabilities: [SkillCapability.METHODOLOGY_TEACHING, SkillCapability.BEST_PRACTICES],
    readsContextFields: [],
    writesContextFields: [],
    typicallyFollows: [],
    estimatedTokens: 2200,
    priority: 20,
    tags: ["education", "methodology", "lean-startup"],
  },
  
  // ═══════════════════════════════════════════════════════════════════════════
  // TIER 3: DOMAIN-SPECIFIC AGENTS (Archetype-Based Activation)
  // ═══════════════════════════════════════════════════════════════════════════
  
  {
    name: "social-media-agent",
    displayName: "Social Media Strategy & Brand Voice",
    description: "Brand voice extraction, content calendar, engagement analysis, and auto-replies. Covers LinkedIn, Twitter, Instagram. Monitors sentiment and identifies brand ambassadors.",
    playbookPath: "social-media-agent/playbook.md",
    activationStrategy: ActivationStrategy.ARCHETYPE_MATCH,
    relevantFor: [CompanyArchetype.B2C_MARKETPLACE, CompanyArchetype.MEDIA_PUBLISHING, CompanyArchetype.AGENCY_SERVICES, CompanyArchetype.GENERAL_BUSINESS],
    stages: [JourneyStage.LAUNCHING, JourneyStage.GROWING, JourneyStage.OPERATING],
    triggerKeywords: ["social media", "brand voice", "content", "engagement", "twitter", "linkedin", "instagram"],
    capabilities: [SkillCapability.CONTENT_CREATION, SkillCapability.BRAND_DESIGN],
    readsContextFields: ["startupProfile", "decisionMemo", "brandVoice", "platformMetrics"],
    writesContextFields: ["brandVoice", "platformMetrics", "audienceInsight"],
    // F-027: Brand Voice Ownership
    fieldReaders: ["landing-page-agent", "outreach-composer"],
    writePermission: "owner-only",
    typicallyFollows: [],
    estimatedTokens: 2300,
    priority: 13,
    tags: ["social-media", "brand", "content"],
  },
  
  {
    name: "landing-page-agent",
    displayName: "Landing Page Generation & Optimization",
    description: "Generates validation landing pages, audits conversion, A/B test suggestions. Covers hero copy, CTAs, social proof, and 5-second clarity test.",
    playbookPath: "landing-page-agent/playbook.md",
    activationStrategy: ActivationStrategy.KEYWORD_TRIGGER,
    relevantFor: [CompanyArchetype.STARTUP_VALIDATION, CompanyArchetype.B2B_SAAS, CompanyArchetype.B2C_MARKETPLACE, CompanyArchetype.GENERAL_BUSINESS],
    stages: [JourneyStage.BUILDING, JourneyStage.LAUNCHING],
    triggerKeywords: ["landing page", "webpage", "conversion", "cro", "hero copy", "cta"],
    capabilities: [SkillCapability.CONTENT_CREATION, SkillCapability.EXPERIMENT_DESIGN],
    readsContextFields: ["startupProfile", "riskyAssumption", "decisionMemo", "brandVoice"],
    writesContextFields: ["publishedLandingPage", "leadPipeline", "conversionMetrics"],
    // F-027: Lead Capture Ownership
    fieldReaders: ["outreach-composer"],
    writePermission: "owner-only",
    typicallyFollows: ["experiment-designer"],
    estimatedTokens: 2000,
    priority: 14,
    tags: ["landing-page", "conversion", "experiments"],
  },
  
  {
    name: "outreach-composer",
    displayName: "Outreach & Email Campaign Design",
    description: "Drafts outbound email campaigns for customer discovery, lead generation, and partnership outreach. Ensures compliance (CAN-SPAM, consent), idempotency, and opt-out links.",
    playbookPath: "outreach-composer/playbook.md",
    activationStrategy: ActivationStrategy.KEYWORD_TRIGGER,
    relevantFor: [CompanyArchetype.STARTUP_VALIDATION, CompanyArchetype.B2B_SAAS, CompanyArchetype.AGENCY_SERVICES, CompanyArchetype.GENERAL_BUSINESS],
    stages: [JourneyStage.BUILDING, JourneyStage.LAUNCHING, JourneyStage.GROWING],
    triggerKeywords: ["outreach", "email campaign", "cold email", "lead generation", "partnership"],
    capabilities: [SkillCapability.OUTREACH, SkillCapability.CONTENT_CREATION],
    readsContextFields: ["startupProfile", "brandVoice"],
    writesContextFields: [],
    typicallyFollows: ["icp-market-sizing"],
    estimatedTokens: 1800,
    priority: 17,
    tags: ["outreach", "email", "campaigns"],
  },
  
  {
    name: "hr-interview-agent",
    displayName: "HR & Hiring Assistant",
    description: "Job descriptions, interview banks with STAR scoring rubrics, candidate evaluation, and offer letter generation. Covers technical and cultural fit assessment.",
    playbookPath: "hr-interview-agent/playbook.md",
    activationStrategy: ActivationStrategy.ARCHETYPE_MATCH,
    relevantFor: [CompanyArchetype.GENERAL_BUSINESS, CompanyArchetype.AGENCY_SERVICES],
    stages: [JourneyStage.GROWING, JourneyStage.OPERATING],
    triggerKeywords: ["hire", "hiring", "job description", "interview", "candidate", "recruitment", "hr"],
    capabilities: [SkillCapability.HR_HIRING],
    readsContextFields: ["startupProfile", "decisionMemo", "teamMembers", "openRoles"],
    writesContextFields: ["openRoles", "hiringRubrics", "candidates", "teamMembers"],
    typicallyFollows: [],
    estimatedTokens: 2100,
    priority: 18,
    tags: ["hr", "hiring", "recruitment"],
  },
  
  {
    name: "decision-compass",
    displayName: "Strategic Decision-Making Framework",
    description: "Multi-criteria decision analysis, Monte Carlo simulations, stakeholder voting, and decision trees. For complex strategic decisions beyond Go/Stop validation.",
    playbookPath: "decision-compass/playbook.md",
    activationStrategy: ActivationStrategy.KEYWORD_TRIGGER,
    relevantFor: [CompanyArchetype.GENERAL_BUSINESS],
    stages: [JourneyStage.GROWING, JourneyStage.OPERATING],
    triggerKeywords: ["strategic decision", "decision framework", "monte carlo", "decision tree", "stakeholder decision"],
    capabilities: [SkillCapability.DECISION_MAKING, SkillCapability.STRATEGIC_PLANNING, SkillCapability.FINANCIAL_MODELING],
    readsContextFields: ["startupProfile"],
    writesContextFields: [],
    // F-027: Decision Frameworks Ownership
    fieldReaders: ["hr-interview-agent"],
    writePermission: "owner-only",
    variants: {
      "hr-interview-agent": "lightweight", // Uses simplified decision rubrics
    },
    typicallyFollows: [],
    estimatedTokens: 2200,
    priority: 19,
    tags: ["decision-making", "strategy", "modeling"],
  },
  
  {
    name: "media-360",
    displayName: "Media Monitoring & Brand Sentiment",
    description: "Monitors brand mentions across web, news, and social. Sentiment analysis, competitor mention tracking, and crisis detection. Alerts on negative sentiment spikes.",
    playbookPath: "media-360/playbook.md",
    activationStrategy: ActivationStrategy.ARCHETYPE_MATCH,
    relevantFor: [CompanyArchetype.MEDIA_PUBLISHING, CompanyArchetype.B2C_MARKETPLACE, CompanyArchetype.AGENCY_SERVICES],
    stages: [JourneyStage.LAUNCHING, JourneyStage.GROWING, JourneyStage.OPERATING],
    triggerKeywords: ["brand monitoring", "media monitoring", "sentiment", "mentions", "reputation"],
    capabilities: [SkillCapability.MARKET_RESEARCH],
    readsContextFields: ["startupProfile", "brandVoice"],
    writesContextFields: ["platformMetrics"],
    typicallyFollows: [],
    estimatedTokens: 1900,
    priority: 21,
    tags: ["monitoring", "sentiment", "brand"],
  },
  
  {
    name: "real-estate-valuation",
    displayName: "Real Estate Valuation & Analysis",
    description: "Property valuation via comps, DCF, and cap rate analysis. Market rent estimates, investment property analysis, and location scoring. Egypt-focused but adaptable.",
    playbookPath: "real-estate-valuation/playbook.md",
    activationStrategy: ActivationStrategy.ARCHETYPE_MATCH,
    relevantFor: [CompanyArchetype.REAL_ESTATE],
    stages: [JourneyStage.IDEA, JourneyStage.BUILDING, JourneyStage.OPERATING],
    triggerKeywords: ["real estate", "property valuation", "comps", "cap rate", "rental yield", "dcf"],
    capabilities: [SkillCapability.FINANCIAL_MODELING],
    readsContextFields: [],
    writesContextFields: [],
    typicallyFollows: [],
    estimatedTokens: 2000,
    priority: 22,
    tags: ["real-estate", "valuation", "financial-modeling"],
  },
  
  {
    name: "tax-relief",
    displayName: "Tax Relief & Incentive Identification",
    description: "Identifies applicable tax reliefs, R&D credits, startup incentives, and regulatory compliance requirements. Egypt-focused. DISCLAIMER: Informational only, not legal/tax advice.",
    playbookPath: "tax-relief/playbook.md",
    // Tax guidance is specialist advice and should only be loaded for a tax
    // request, not injected into every general-business conversation.
    activationStrategy: ActivationStrategy.KEYWORD_TRIGGER,
    relevantFor: [CompanyArchetype.TAX_ADVISORY, CompanyArchetype.GENERAL_BUSINESS],
    stages: [JourneyStage.OPERATING],
    triggerKeywords: ["tax", "tax relief", "incentives", "r&d credit", "tax advisory", "compliance"],
    capabilities: [SkillCapability.FINANCIAL_MODELING],
    readsContextFields: ["startupProfile"],
    writesContextFields: [],
    typicallyFollows: [],
    estimatedTokens: 1800,
    priority: 23,
    tags: ["tax", "compliance", "advisory"],
  },
  
  {
    name: "composio-integration",
    displayName: "External Integration Orchestrator",
    description: "Connects to 1000+ external apps via Composio: Slack, Gmail, Notion, Airtable, etc. Executes actions and retrieves data from external tools. Use sparingly; outputs need grounding.",
    playbookPath: "composio-integration/playbook.md",
    activationStrategy: ActivationStrategy.EXPLICIT_ONLY,
    relevantFor: [CompanyArchetype.GENERAL_BUSINESS],
    stages: [JourneyStage.OPERATING],
    triggerKeywords: ["integrate", "connect to", "slack", "gmail", "notion", "airtable", "external app"],
    capabilities: [SkillCapability.INTEGRATION],
    readsContextFields: [],
    writesContextFields: [],
    typicallyFollows: [],
    estimatedTokens: 1500,
    priority: 25,
    tags: ["integration", "composio", "external-tools"],
  },
  
  {
    name: "workflows",
    displayName: "Workflow Automation & Process Design",
    description: "Designs multi-step workflows, approval chains, and automated processes. For complex operations requiring orchestration across multiple skills or external systems.",
    playbookPath: "workflows/playbook.md",
    activationStrategy: ActivationStrategy.EXPLICIT_ONLY,
    relevantFor: [CompanyArchetype.GENERAL_BUSINESS],
    stages: [JourneyStage.OPERATING],
    triggerKeywords: ["workflow", "automation", "process", "approval chain", "orchestration"],
    capabilities: [SkillCapability.INTEGRATION],
    readsContextFields: [],
    writesContextFields: [],
    typicallyFollows: [],
    estimatedTokens: 1600,
    priority: 24,
    tags: ["workflows", "automation", "orchestration"],
  },
  
] as const;

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// DERIVED TYPES
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

export type SkillName = (typeof SKILL_REGISTRY)[number]["name"];

/** Arabic intent phrases used by the local router. These are routing hints,
 * not translated descriptions; endpoint contracts still define capabilities. */
const ARABIC_TRIGGER_KEYWORDS: Partial<Record<SkillName, readonly string[]>> = {
  "startup-intake": ["فكرة مشروع", "مشروعي الناشئ", "ملف الشركة", "ملف المشروع"],
  "assumption-mapping": ["الافتراضات", "افتراض", "فرضية", "المخاطر"],
  "market-research": ["بحث السوق", "حجم السوق", "دراسة السوق", "اتجاهات السوق"],
  "experiment-designer": ["تصميم تجربة", "اختبار الفكرة", "تحقق من الفكرة", "تجربة تحقق"],
  "survey-designer": ["استبيان", "مقابلات العملاء", "أسئلة المقابلة", "اكتشاف العملاء"],
  "response-analyzer": ["تحليل الردود", "تحليل الإجابات", "تحليل الاستجابات"],
  "decision-memo": ["مذكرة القرار", "قرار الاستمرار", "توقف أو استمر", "قرار التحقق"],
  "icp-market-sizing": ["العميل المثالي", "العملاء المستهدفون", "حجم العملاء", "حجم الشريحة"],
  "competitor-teardown": ["تحليل المنافسين", "مقارنة المنافسين", "فجوات المنافسين", "مزايا المنافسين"],
  "pricing-sensitivity-coach": ["استراتيجية التسعير", "حساسية السعر", "اختبار الأسعار", "تجربة التسعير"],
  "experiment-design-coach": ["منهجية التجارب", "تصميم الاختبارات", "منهجية الاختبار"],
  "evidence-quality-coach": ["جودة الأدلة", "قوة الدليل", "تقييم الأدلة", "دليل العملاء"],
  "adversarial-stress-tester": ["اختبار الافتراضات", "تحدي الفكرة", "اختبار عدائي", "نقد الفكرة"],
  "investor-pitch-coach": ["عرض المستثمرين", "عرض استثماري", "جمع التمويل", "التحدث إلى المستثمرين"],
  "startup-methodology": ["منهجية الشركات الناشئة", "منهجية ريادة الأعمال", "تعلم ريادة الأعمال"],
  "social-media-agent": ["وسائل التواصل الاجتماعي", "التواصل الاجتماعي", "محتوى اجتماعي", "خطة محتوى لوسائل التواصل"],
  "landing-page-agent": ["صفحة الهبوط", "صفحة تسويقية", "صفحة تسجيل", "صفحة انتظار"],
  "outreach-composer": ["رسائل التواصل", "رسائل البريد", "حملة بريدية", "التواصل مع العملاء"],
  "hr-interview-agent": ["الموارد البشرية", "التوظيف", "مقابلة عمل", "وصف وظيفي"],
  "decision-compass": ["قرار استراتيجي", "إطار قرار", "تحليل القرار", "مقارنة الخيارات"],
  "media-360": ["رصد إعلامي", "رصد العلامة التجارية", "مشاعر الجمهور", "ذكر العلامة"],
  "real-estate-valuation": ["تقييم عقار", "قيمة العقار", "سعر العقار", "تحليل عقاري"],
  "tax-relief": ["الضرائب", "ضريبي", "إعفاء ضريبي", "تخفيض ضريبي", "الالتزام الضريبي"],
  "composio-integration": ["تكامل خارجي", "ربط تطبيق", "تكامل التطبيقات", "أداة خارجية"],
  workflows: ["سير العمل", "أتمتة سير العمل", "سلسلة موافقات", "تنسيق العمليات"],
};

const EXPLICIT_SKILL_NAME_ALIASES: Partial<Record<SkillName, readonly string[]>> = {
  "composio-integration": ["تكامل Composio", "تكامل الأدوات الخارجية"],
  workflows: ["أتمتة سير العمل", "تنسيق سير العمل"],
};

/** Normalizes Arabic spelling and diacritics for phrase matching. */
function normalizeIntentText(value: string): string {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[إأآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeExplicitPhrase(value: string): string {
  return normalizeIntentText(value)
    .replace(/[^a-z0-9\u0600-\u06ff]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function hasExplicitSkillNameMention(skill: SkillEntry, intent: string): boolean {
  const normalizedIntent = ` ${normalizeExplicitPhrase(intent)} `;
  const names = [
    skill.name,
    skill.displayName,
    ...(EXPLICIT_SKILL_NAME_ALIASES[skill.name as SkillName] ?? []),
  ];
  return names.some((name) => {
    const phrase = normalizeExplicitPhrase(name);
    return phrase.length > 0 && normalizedIntent.includes(` ${phrase} `);
  });
}

export function getIntentKeywordMatches(skill: SkillEntry, intent: string): number {
  const normalizedIntent = ` ${normalizeExplicitPhrase(intent)} `;
  const keywords = [
    ...skill.triggerKeywords,
    ...(ARABIC_TRIGGER_KEYWORDS[skill.name as SkillName] ?? []),
  ];
  const keywordMatches = keywords.filter((keyword) => {
    const phrase = normalizeExplicitPhrase(keyword);
    return phrase.length > 0 && normalizedIntent.includes(` ${phrase} `);
  }).length;
  return keywordMatches + Number(hasExplicitSkillNameMention(skill, intent));
}

export class SkillNotFoundError extends Error {
  constructor(name: string) {
    super(`Skill "${name}" is not registered in the skill registry.`);
    this.name = "SkillNotFoundError";
  }
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// SKILL LOADER SERVICE
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

export class SkillOrchestrator {
  private static readonly BASE_DIR = join(__dirname);
  
  // ── Core Loading ────────────────────────────────────────────────────────────
  
  /** Loads a skill's playbook by name. Throws if not found. */
  static load(name: SkillName): string {
    const entry = SKILL_REGISTRY.find((s) => s.name === name);
    if (!entry) {
      throw new SkillNotFoundError(name);
    }

    const fullPath = join(SkillOrchestrator.BASE_DIR, entry.playbookPath);
    return readFileSync(fullPath, "utf8");
  }
  
  /** Returns full entry for a skill */
  static getEntry(name: SkillName): SkillEntry | undefined {
    return SKILL_REGISTRY.find((s) => s.name === name);
  }
  
  // ── Context-Aware Discovery ─────────────────────────────────────────────────
  
  /**
   * Returns skills relevant to the given context.
   * 
   * Pattern: HubSpot Smart CRM - shows features based on user data
   */
  static discoverRelevantSkills(context: {
    archetype?: CompanyArchetype;
    stage?: JourneyStage;
    intent?: string; // User's raw input
  }): SkillEntry[] {
    const { archetype, stage, intent } = context;
    
    return SKILL_REGISTRY.filter((skill) => {
      // Always-available skills always match
      if (skill.activationStrategy === ActivationStrategy.ALWAYS) {
        return true;
      }
      
      // Archetype-match: must match archetype OR be in GENERAL_BUSINESS
      if (skill.activationStrategy === ActivationStrategy.ARCHETYPE_MATCH) {
        if (!archetype) return false;
        return skill.relevantFor.includes(archetype) || 
               skill.relevantFor.includes(CompanyArchetype.GENERAL_BUSINESS);
      }
      
      // Keyword-trigger: use the same bilingual matcher as scoring.
      if (skill.activationStrategy === ActivationStrategy.KEYWORD_TRIGGER) {
        if (!intent) return false;
        return getIntentKeywordMatches(skill, intent) > 0;
      }
      
      // Contextual: must match BOTH archetype AND stage
      if (skill.activationStrategy === ActivationStrategy.CONTEXTUAL) {
        if (!archetype || !stage) return false;
        const archetypeMatch = skill.relevantFor.includes(archetype) || 
                               skill.relevantFor.includes(CompanyArchetype.GENERAL_BUSINESS);
        const stageMatch = skill.stages.includes(stage);
        return archetypeMatch && stageMatch;
      }
      
      // Explicit-only skills require a bounded mention of their registered
      // name/display name or an explicit localized alias. Generic trigger
      // keywords must never activate these skills.
      if (skill.activationStrategy === ActivationStrategy.EXPLICIT_ONLY) {
        return Boolean(intent && hasExplicitSkillNameMention(skill, intent));
      }

      return false;
    });
  }
  
  /**
   * Routes user intent to the best-matching skill.
   * 
   * Pattern: Salesforce Einstein Next Best Action
   */
  static routeIntent(context: {
    archetype?: CompanyArchetype;
    stage?: JourneyStage;
    intent: string;
  }): SkillEntry | null {
    const relevantSkills = this.discoverRelevantSkills(context);
    
    if (relevantSkills.length === 0) {
      return null;
    }
    
    // Score each skill by:
    // 1. Keyword match strength
    // 2. Priority (lower number = higher priority)
    // 3. Stage alignment
    
    const scored = relevantSkills.map((skill) => {
      // Keyword match score (0-10)
      const keywordMatches = getIntentKeywordMatches(skill, context.intent);
      const keywordScore = Math.min(keywordMatches * 2, 10);
      
      // Stage alignment score (0-5)
      const stageScore = context.stage && skill.stages.includes(context.stage) ? 5 : 0;
      
      // Priority score (inverse: lower priority number = higher score)
      const priorityScore = 30 - skill.priority; // Max 30 skills
      
      return {
        skill,
        keywordMatches,
        specializedIntentMatch:
          keywordMatches > 0 && skill.activationStrategy !== ActivationStrategy.ALWAYS,
        stageMatched: Boolean(context.stage && skill.stages.includes(context.stage)),
        priorityScore,
        keywordScore,
        stageScore,
      };
    });
    
    // A direct intent match must outrank a generic core skill that wins only
    // because of its catalogue priority. Use the remaining signals as stable
    // tie-breakers so domain-specific requests do not route to startup-intake
    // or market-research by default.
    scored.sort(
      (a, b) =>
        Number(b.specializedIntentMatch) - Number(a.specializedIntentMatch) ||
        Number(b.keywordMatches > 0) - Number(a.keywordMatches > 0) ||
        b.keywordMatches - a.keywordMatches ||
        Number(b.stageMatched) - Number(a.stageMatched) ||
        b.keywordScore + b.stageScore + b.priorityScore -
          (a.keywordScore + a.stageScore + a.priorityScore)
    );
    return scored[0].skill;
  }
  
  // ── Context Budget Management ───────────────────────────────────────────────
  
  /**
   * Returns skills within token budget, prioritized.
   * 
   * Pattern: Progressive disclosure - load most relevant skills first
   */
  static selectSkillsWithinBudget(
    relevantSkills: SkillEntry[],
    tokenBudget: number
  ): SkillEntry[] {
    const sorted = [...relevantSkills].sort((a, b) => a.priority - b.priority);
    
    const selected: SkillEntry[] = [];
    let tokensUsed = 0;
    
    for (const skill of sorted) {
      if (tokensUsed + skill.estimatedTokens <= tokenBudget) {
        selected.push(skill);
        tokensUsed += skill.estimatedTokens;
      }
    }
    
    return selected;
  }
  
  // ── Capability-Based Search ─────────────────────────────────────────────────
  
  /**
   * Find skills by semantic capability.
   * 
   * Pattern: Semantic search over skill catalog
   */
  static findByCapability(capability: SkillCapability): SkillEntry[] {
    return SKILL_REGISTRY.filter((s) => s.capabilities.includes(capability));
  }
  
  // ── Workflow Dependencies ───────────────────────────────────────────────────
  
  /**
   * Returns skills that write to any of the given context fields.
   */
  static findWritersOf(contextField: string): SkillName[] {
    return SKILL_REGISTRY
      .filter((s) => s.writesContextFields.includes(contextField))
      .map((s) => s.name as SkillName);
  }

  /**
   * Returns skills ready to run (all dependencies satisfied).
   */
  static findReadySkills(availableContextFields: string[]): SkillName[] {
    return SKILL_REGISTRY
      .filter((s) =>
        s.readsContextFields.every((f) => availableContextFields.includes(f))
      )
      .map((s) => s.name as SkillName);
  }
  
  // ── Catalog Utilities ───────────────────────────────────────────────────────
  
  /**
   * Lists all skills with display names and descriptions.
   */
  static listAll(): ReadonlyArray<Pick<SkillEntry, "name" | "displayName" | "description">> {
    return SKILL_REGISTRY.map(({ name, displayName, description }) => ({ 
      name, 
      displayName, 
      description 
    }));
  }
  
  /**
   * Lists skills grouped by activation strategy.
   */
  static listByStrategy(): Record<ActivationStrategy, SkillEntry[]> {
    const grouped: Partial<Record<ActivationStrategy, SkillEntry[]>> = {};
    
    for (const skill of SKILL_REGISTRY) {
      if (!grouped[skill.activationStrategy]) {
        grouped[skill.activationStrategy] = [];
      }
      grouped[skill.activationStrategy]!.push(skill);
    }
    
    return grouped as Record<ActivationStrategy, SkillEntry[]>;
  }
  
  /**
   * Returns statistics about the skill catalog.
   */
  static getStats() {
    const byStrategy = this.listByStrategy();
    const totalTokens = SKILL_REGISTRY.reduce((sum, s) => sum + s.estimatedTokens, 0);
    
    return {
      totalSkills: SKILL_REGISTRY.length,
      byStrategy: Object.fromEntries(
        Object.entries(byStrategy).map(([k, v]) => [k, v.length])
      ),
      totalEstimatedTokens: totalTokens,
      averageTokensPerSkill: Math.round(totalTokens / SKILL_REGISTRY.length),
    };
  }
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// BACKWARD COMPATIBILITY (Optional)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * Legacy SkillLoader for backward compatibility.
 * Delegates to SkillOrchestrator.
 */
export class SkillLoader {
  static load(name: SkillName): string {
    return SkillOrchestrator.load(name);
  }

  static list() {
    return SkillOrchestrator.listAll();
  }

  static findWritersOf(contextField: string): SkillName[] {
    return SkillOrchestrator.findWritersOf(contextField);
  }

  static findReadySkills(availableContextFields: string[]): SkillName[] {
    return SkillOrchestrator.findReadySkills(availableContextFields);
  }
}
