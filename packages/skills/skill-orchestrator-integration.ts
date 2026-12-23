/**
 * Skill Orchestrator Integration Layer
 * 
 * Bridges the new SkillOrchestrator system with existing route.ts architecture.
 * Provides drop-in replacement functions that enhance routing with context-aware skill selection.
 */

import {
  SkillOrchestrator,
  CompanyArchetype,
  JourneyStage,
  ActivationStrategy,
  SkillCapability,
  getIntentKeywordMatches,
  type SkillEntry,
} from "./skill-registry";
export interface CompanyRoutingProfile {
  domain?: string;
  stage?: string;
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// TYPES
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

export interface RoutingContext {
  /** User's raw input message */
  userIntent: string;
  
  /** Company profile from CompanyContext */
  companyContext?: CompanyRoutingProfile;
  
  /** Override archetype detection */
  archetypeOverride?: CompanyArchetype;
  
  /** Override stage detection */
  stageOverride?: JourneyStage;
  
  /** Maximum tokens for skill context */
  tokenBudget?: number;
}

function normalizeRoutingText(value: string): string {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[إأآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/\s+/g, " ")
    .trim();
}

function containsAny(text: string, phrases: readonly string[]): boolean {
  return phrases.some((phrase) => text.includes(normalizeRoutingText(phrase)));
}

export interface RoutingResult {
  /** Primary skill to invoke */
  primarySkill: SkillEntry;
  
  /** Additional relevant skills (for multi-skill flows) */
  supportingSkills: SkillEntry[];
  
  /** All skills considered relevant (for context injection) */
  allRelevantSkills: SkillEntry[];
  
  /** Detected archetype */
  detectedArchetype: CompanyArchetype;
  
  /** Detected stage */
  detectedStage: JourneyStage;
  
  /** Routing confidence (0-1) */
  confidence: number;
  
  /** Explanation of why this skill was chosen */
  reasoning: string;
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// ARCHETYPE & STAGE DETECTION
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * Detects company archetype from CompanyContext or intent keywords.
 * 
 * Pattern: HubSpot Company Properties + Salesforce Industry Field
 */
export function detectArchetype(
  context: RoutingContext
): CompanyArchetype {
  // 1. Explicit override
  if (context.archetypeOverride) {
    return context.archetypeOverride;
  }
  
  // 2. From CompanyContext (if stored)
  if (context.companyContext?.domain) {
    const domain = normalizeRoutingText(context.companyContext.domain);
    if (/[\u0600-\u06ff]/.test(domain)) {
      if (containsAny(domain, ["عقار", "عقارات", "تقييم عقاري"])) {
        return CompanyArchetype.REAL_ESTATE;
      }
      if (containsAny(domain, ["ضريب", "ضرائب", "محاسب"])) {
        return CompanyArchetype.TAX_ADVISORY;
      }
      if (containsAny(domain, ["اعلام", "شركة نشر", "دار نشر", "محتوى اعلامي", "منصة محتوى", "اخبار"])) {
        return CompanyArchetype.MEDIA_PUBLISHING;
      }
      if (containsAny(domain, ["وكالة تسويق", "وكالة رقمية", "استشارات اعمال", "خدمات مهنيه", "خدمات اعمال"])) {
        return CompanyArchetype.AGENCY_SERVICES;
      }
      if (containsAny(domain, ["سوق الكتروني", "متجر الكتروني", "تجارة الكتروني", "تجاره الكتروني", "منتج للمستهلك"])) {
        return CompanyArchetype.B2C_MARKETPLACE;
      }
      if (containsAny(domain, ["برمجيات الشركات", "برمجيات الاعمال", "شركة برمجيات للشركات", "شركة تقنية b2b", "شركة saas", "خدمة سحابية للشركات", "منصة b2b", "خدمة saas"])) {
        return CompanyArchetype.B2B_SAAS;
      }
    }
    
    if (domain.includes("b2b") || domain.includes("saas") || domain.includes("enterprise")) {
      return CompanyArchetype.B2B_SAAS;
    }
    if (domain.includes("marketplace") || domain.includes("ecommerce") || domain.includes("b2c")) {
      return CompanyArchetype.B2C_MARKETPLACE;
    }
    if (domain.includes("agency") || domain.includes("consulting") || domain.includes("services")) {
      return CompanyArchetype.AGENCY_SERVICES;
    }
    if (domain.includes("real estate") || domain.includes("property")) {
      return CompanyArchetype.REAL_ESTATE;
    }
    if (domain.includes("tax") || domain.includes("accounting")) {
      return CompanyArchetype.TAX_ADVISORY;
    }
    if (domain.includes("media") || domain.includes("publishing") || domain.includes("content")) {
      return CompanyArchetype.MEDIA_PUBLISHING;
    }
  }
  
  // 3. From intent keywords
  const intentLower = normalizeRoutingText(context.userIntent);
  if (containsAny(intentLower, ["عقار", "عقارات", "تقييم عقاري", "قيمة العقار"])) {
    return CompanyArchetype.REAL_ESTATE;
  }
  if (containsAny(intentLower, ["ضرائب", "ضريبي", "محاسبة", "اعفاء ضريبي", "تخفيض ضريبي"])) {
    return CompanyArchetype.TAX_ADVISORY;
  }
  if (containsAny(intentLower, ["اعلام", "شركة نشر", "دار نشر", "محتوى اعلامي", "صناعة المحتوى الاعلامي", "اخبار", "وسائل التواصل الاجتماعي"])) {
    return CompanyArchetype.MEDIA_PUBLISHING;
  }
  if (containsAny(intentLower, ["وكالة تسويق", "وكالة رقمية", "استشارات اعمال", "خدمات مهنية للشركات", "خدمات اعمال"])) {
    return CompanyArchetype.AGENCY_SERVICES;
  }
  if (containsAny(intentLower, ["سوق الكتروني", "متجر الكتروني", "تجارة الكترونية", "تجارة إلكترونية", "منتج للمستهلك", "منتج استهلاكي"])) {
    return CompanyArchetype.B2C_MARKETPLACE;
  }
  if (containsAny(intentLower, ["برمجيات الشركات", "برمجيات الاعمال", "شركة برمجيات للشركات", "شركة تقنية b2b", "شركة saas", "خدمة سحابية للشركات", "منصة b2b", "خدمة saas", "منتج saas"])) {
    return CompanyArchetype.B2B_SAAS;
  }
  
  if (intentLower.match(/\b(saas|b2b|enterprise|api)\b/)) {
    return CompanyArchetype.B2B_SAAS;
  }
  if (intentLower.match(/\b(marketplace|ecommerce|b2c|consumer)\b/)) {
    return CompanyArchetype.B2C_MARKETPLACE;
  }
  if (intentLower.match(/\b(agency|consulting|freelance)\b/)) {
    return CompanyArchetype.AGENCY_SERVICES;
  }
  if (intentLower.match(/\b(property|real estate|valuation|comps)\b/)) {
    return CompanyArchetype.REAL_ESTATE;
  }
  if (intentLower.match(/\b(tax|accounting|relief|incentive)\b/)) {
    return CompanyArchetype.TAX_ADVISORY;
  }
  if (intentLower.match(/\b(media|publishing|content|news)\b/)) {
    return CompanyArchetype.MEDIA_PUBLISHING;
  }
  
  // 4. Check if validation intent (default for new startups)
  if (intentLower.match(/\b(startup|validate|idea|assumption|experiment)\b/)) {
    return CompanyArchetype.STARTUP_VALIDATION;
  }
  
  // 5. Fallback
  return CompanyArchetype.GENERAL_BUSINESS;
}

/**
 * Detects journey stage from CompanyContext or intent keywords.
 * 
 * Pattern: HubSpot Lifecycle Stages
 */
export function detectStage(
  context: RoutingContext
): JourneyStage {
  // 1. Explicit override
  if (context.stageOverride) {
    return context.stageOverride;
  }
  
  // 2. From CompanyContext
  if (context.companyContext?.stage) {
    const stage = normalizeRoutingText(context.companyContext.stage);
    if (containsAny(stage, ["فكرة", "مرحلة الفكرة", "قبل المنتج"])) return JourneyStage.IDEA;
    if (containsAny(stage, ["بناء", "تطوير", "نموذج اولي"])) return JourneyStage.BUILDING;
    if (containsAny(stage, ["اطلاق", "دخول السوق"])) return JourneyStage.LAUNCHING;
    if (stage === "نمو" || containsAny(stage, ["مرحلة النمو", "نمو الشركة", "نمو المؤسسة", "توسع", "توسيع الشركة"])) return JourneyStage.GROWING;
    if (containsAny(stage, ["تشغيل", "عمليات", "مرحلة التشغيل"])) return JourneyStage.OPERATING;
    if (stage === "idea") return JourneyStage.IDEA;
    if (stage === "prototype" || stage === "building") return JourneyStage.BUILDING;
    if (stage === "live" || stage === "launching") return JourneyStage.LAUNCHING;
    if (stage === "scaling" || stage === "growing") return JourneyStage.GROWING;
    if (stage === "operating") return JourneyStage.OPERATING;
  }
  
  // 3. From intent keywords
  const intentLower = normalizeRoutingText(context.userIntent);
  if (containsAny(intentLower, ["فكرة", "مفهوم", "تحقق", "افتراض", "فرضية"])) {
    return JourneyStage.IDEA;
  }
  if (containsAny(intentLower, ["نبني", "تطوير", "نموذج اولي", "نسخة اولية", "بناء المنتج"])) {
    return JourneyStage.BUILDING;
  }
  if (containsAny(intentLower, ["اطلاق", "إطلاق", "دخول السوق", "نسخة تجريبية"])) {
    return JourneyStage.LAUNCHING;
  }
  if (containsAny(intentLower, ["توسع", "مرحلة النمو", "نمو الشركة", "توظيف", "تنمية الشركة"])) {
    return JourneyStage.GROWING;
  }
  if (containsAny(intentLower, ["تشغيل", "عمليات", "تحسين", "أتمتة", "اتمتة"])) {
    return JourneyStage.OPERATING;
  }
  
  if (intentLower.match(/\b(idea|concept|validate|assumption)\b/)) {
    return JourneyStage.IDEA;
  }
  if (intentLower.match(/\b(building|developing|prototype|mvp)\b/)) {
    return JourneyStage.BUILDING;
  }
  if (intentLower.match(/\b(launch|go to market|gtm|beta)\b/)) {
    return JourneyStage.LAUNCHING;
  }
  if (intentLower.match(/\b(scale|grow|expand|hire)\b/)) {
    return JourneyStage.GROWING;
  }
  if (intentLower.match(/\b(operations|optimize|automate|workflow)\b/)) {
    return JourneyStage.OPERATING;
  }
  
  // 4. Fallback: assume Idea for validation queries
  return JourneyStage.IDEA;
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// SMART ROUTING
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * Main routing function - replaces manual skill selection in route.ts.
 * 
 * @example
 * ```typescript
 * const result = routeToSkill({
 *   userIntent: "I need competitive analysis for my SaaS product",
 *   companyContext: { domain: "B2B SaaS", stage: "idea" },
 *   tokenBudget: 10000
 * });
 * 
 * const playbook = SkillOrchestrator.load(result.primarySkill.name);
 * ```
 */
export function routeToSkill(context: RoutingContext): RoutingResult {
  // Step 1: Detect archetype and stage
  const archetype = detectArchetype(context);
  const stage = detectStage(context);
  
  // Step 2: Discover all relevant skills
  const allRelevantSkills = SkillOrchestrator.discoverRelevantSkills({
    archetype,
    stage,
    intent: context.userIntent,
  });
  
  // Step 3: Route to primary skill
  const primarySkill = SkillOrchestrator.routeIntent({
    archetype,
    stage,
    intent: context.userIntent,
  });
  
  if (!primarySkill) {
    // Fallback: startup-intake for unknown intents
    const fallback = SkillOrchestrator.getEntry("startup-intake")!;
    return {
      primarySkill: fallback,
      supportingSkills: [],
      allRelevantSkills: [fallback],
      detectedArchetype: archetype,
      detectedStage: stage,
      confidence: 0.3,
      reasoning: "Intent unclear; routing to startup-intake for profiling.",
    };
  }
  
  // Step 4: Select supporting skills within token budget
  const tokenBudget = context.tokenBudget ?? 10000;
  if (!Number.isFinite(tokenBudget) || tokenBudget < 0) {
    throw new RangeError("tokenBudget must be a finite, non-negative number.");
  }
  if (primarySkill.estimatedTokens > tokenBudget) {
    throw new RangeError(
      `Primary skill "${primarySkill.name}" requires an estimated ` +
        `${primarySkill.estimatedTokens} tokens, exceeding the ${tokenBudget}-token budget.`
    );
  }
  const supportingSkills = SkillOrchestrator.selectSkillsWithinBudget(
    allRelevantSkills.filter((s) => s.name !== primarySkill.name),
    tokenBudget - primarySkill.estimatedTokens
  );
  
  // Step 5: Compute confidence
  const intentLower = context.userIntent.toLowerCase();
  const keywordMatches = getIntentKeywordMatches(primarySkill, context.userIntent);
  const confidence = Math.min(0.5 + (keywordMatches * 0.15), 1.0);
  
  // Step 6: Build reasoning
  const reasoning = buildReasoning(primarySkill, archetype, stage, keywordMatches);
  
  return {
    primarySkill,
    supportingSkills,
    allRelevantSkills,
    detectedArchetype: archetype,
    detectedStage: stage,
    confidence,
    reasoning,
  };
}

function buildReasoning(
  skill: SkillEntry,
  archetype: CompanyArchetype,
  stage: JourneyStage,
  keywordMatches: number
): string {
  const parts: string[] = [];
  
  parts.push(`Selected "${skill.displayName}" (${skill.name})`);
  
  if (keywordMatches > 0) {
    parts.push(`matched ${keywordMatches} trigger keywords`);
  }
  
  if (skill.activationStrategy === ActivationStrategy.ALWAYS) {
    parts.push("core validation skill (always available)");
  } else if (skill.activationStrategy === ActivationStrategy.ARCHETYPE_MATCH) {
    parts.push(`archetype-specific for ${archetype}`);
  } else if (skill.activationStrategy === ActivationStrategy.CONTEXTUAL) {
    parts.push(`contextual match for ${archetype} at ${stage} stage`);
  }
  
  return parts.join("; ") + ".";
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// MULTI-SKILL WORKFLOWS
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * Suggests next skills in a multi-step workflow.
 * 
 * Pattern: Atlassian automation rules (if-then chains)
 */
export function suggestNextSkills(
  currentSkill: string,
  _companyContext?: CompanyRoutingProfile
): SkillEntry[] {
  const current = SkillOrchestrator.getEntry(currentSkill as any);
  if (!current) return [];
  
  // Find skills that typically follow this one
  const followers = SKILL_REGISTRY.filter((s) =>
    s.typicallyFollows?.includes(currentSkill)
  );
  
  if (followers.length > 0) {
    return followers;
  }
  
  // Fallback: skills that read what current skill writes
  const writtenFields = current.writesContextFields;
  if (writtenFields.length === 0) return [];
  
  const readers = SKILL_REGISTRY.filter((s) =>
    s.readsContextFields.some((f) => writtenFields.includes(f))
  );
  
  return readers;
}

// Re-export from registry for convenience
import { SKILL_REGISTRY } from "./skill-registry";

/**
 * Returns skill playbooks optimized for context injection.
 * Loads only relevant sections based on current stage.
 */
export function getOptimizedPlaybooks(
  skills: SkillEntry[],
  stage: JourneyStage
): Map<string, string> {
  const playbooks = new Map<string, string>();
  
  for (const skill of skills) {
    const fullPlaybook = SkillOrchestrator.load(skill.name as any);
    
    // For now, return full playbook
    // TODO: Implement section-based chunking (e.g., load only §1-3 for Idea stage)
    playbooks.set(skill.name, fullPlaybook);
  }
  
  return playbooks;
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// UTILITIES
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * Formats routing result for trace logs.
 */
export function formatRoutingTrace(result: RoutingResult): string {
  return [
    `[Skill Routing]`,
    `Primary: ${result.primarySkill.displayName} (${result.confidence.toFixed(2)} confidence)`,
    `Archetype: ${result.detectedArchetype}`,
    `Stage: ${result.detectedStage}`,
    `Reasoning: ${result.reasoning}`,
    result.supportingSkills.length > 0
      ? `Supporting: ${result.supportingSkills.map((s) => s.name).join(", ")}`
      : null,
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * Returns skills grouped by their archetype relevance.
 * Useful for showing "Available Skills" in UI.
 */
export function groupSkillsByArchetype(): Record<CompanyArchetype, SkillEntry[]> {
  const grouped: Partial<Record<CompanyArchetype, SkillEntry[]>> = {};
  
  for (const archetype of Object.values(CompanyArchetype)) {
    grouped[archetype] = SKILL_REGISTRY.filter((s) =>
      s.relevantFor.includes(archetype)
    );
  }
  
  return grouped as Record<CompanyArchetype, SkillEntry[]>;
}
