/**
 * Skill Orchestrator Tests
 * 
 * Validates context-aware routing, lazy loading, and skill discovery.
 */

import { describe, it, expect } from "vitest";
import {
  SkillOrchestrator,
  CompanyArchetype,
  JourneyStage,
  ActivationStrategy,
  SkillCapability,
  getIntentKeywordMatches,
} from "../skill-registry";
import {
  routeToSkill,
  detectArchetype,
  detectStage,
  suggestNextSkills,
} from "../skill-orchestrator-integration";

describe("SkillOrchestrator", () => {
  
  // ═══════════════════════════════════════════════════════════════════════════
  // DISCOVERY TESTS
  // ═══════════════════════════════════════════════════════════════════════════
  
  describe("discoverRelevantSkills", () => {
    
    it("should discover core validation skills for startup archetype", () => {
      const skills = SkillOrchestrator.discoverRelevantSkills({
        archetype: CompanyArchetype.STARTUP_VALIDATION,
        stage: JourneyStage.IDEA,
        intent: "validate my startup idea",
      });
      
      const skillNames = skills.map((s) => s.name);
      
      // Core skills should always be present
      expect(skillNames).toContain("startup-intake");
      expect(skillNames).toContain("assumption-mapping");
      expect(skillNames).toContain("market-research");
      expect(skillNames).toContain("decision-memo");
    });
    
    it("should include B2B-specific skills for B2B SaaS archetype", () => {
      const skills = SkillOrchestrator.discoverRelevantSkills({
        archetype: CompanyArchetype.B2B_SAAS,
        stage: JourneyStage.BUILDING,
        intent: "find my ICP",
      });
      
      const skillNames = skills.map((s) => s.name);
      
      // Should include ICP-market-sizing (contextual for B2B SaaS)
      expect(skillNames).toContain("icp-market-sizing");
    });
    
    it("should NOT include real estate skills for SaaS archetype", () => {
      const skills = SkillOrchestrator.discoverRelevantSkills({
        archetype: CompanyArchetype.B2B_SAAS,
        stage: JourneyStage.IDEA,
        intent: "validate my SaaS",
      });
      
      const skillNames = skills.map((s) => s.name);
      
      expect(skillNames).not.toContain("real-estate-valuation");
      expect(skillNames).not.toContain("tax-relief");
    });
    
    it("should trigger keyword-based skills", () => {
      const skills = SkillOrchestrator.discoverRelevantSkills({
        archetype: CompanyArchetype.STARTUP_VALIDATION,
        stage: JourneyStage.IDEA,
        intent: "I need competitive analysis and pricing strategy",
      });
      
      const skillNames = skills.map((s) => s.name);
      
      expect(skillNames).toContain("competitor-teardown"); // keyword: "competitive"
      expect(skillNames).toContain("pricing-sensitivity-coach"); // keyword: "pricing"
    });
    
    it("should NOT auto-discover explicit-only skills", () => {
      const skills = SkillOrchestrator.discoverRelevantSkills({
        archetype: CompanyArchetype.GENERAL_BUSINESS,
        stage: JourneyStage.OPERATING,
        intent: "help with operations",
      });
      
      const skillNames = skills.map((s) => s.name);
      
      // composio-integration is EXPLICIT_ONLY
      expect(skillNames).not.toContain("composio-integration");
    });

    it("discovers explicit-only skills only by their name or localized alias", () => {
      const byId = SkillOrchestrator.discoverRelevantSkills({
        intent: "Please use composio-integration for this request",
      });
      expect(byId.map((skill) => skill.name)).toContain("composio-integration");

      const byArabicAlias = SkillOrchestrator.discoverRelevantSkills({
        intent: "أحتاج أتمتة سير العمل",
      });
      expect(byArabicAlias.map((skill) => skill.name)).toContain("workflows");

      const byGenericTrigger = SkillOrchestrator.discoverRelevantSkills({
        intent: "Design an approval chain and automate processes",
      });
      expect(byGenericTrigger.map((skill) => skill.name)).not.toContain("workflows");
      expect(byGenericTrigger.map((skill) => skill.name)).not.toContain("composio-integration");
    });

    it("discovers keyword-triggered skills from Arabic phrases", () => {
      const skills = SkillOrchestrator.discoverRelevantSkills({
        archetype: CompanyArchetype.GENERAL_BUSINESS,
        stage: JourneyStage.IDEA,
        intent: "أحتاج تحليل المنافسين ومقارنة المنافسين",
      });
      expect(skills.map((skill) => skill.name)).toContain("competitor-teardown");
    });
    
  });
  
  // ═══════════════════════════════════════════════════════════════════════════
  // ROUTING TESTS
  // ═══════════════════════════════════════════════════════════════════════════
  
  describe("routeIntent", () => {
    
    it("should route market research intent to market-research skill", () => {
      const skill = SkillOrchestrator.routeIntent({
        archetype: CompanyArchetype.STARTUP_VALIDATION,
        stage: JourneyStage.IDEA,
        intent: "What is the market size for my SaaS product?",
      });
      
      expect(skill?.name).toBe("market-research");
    });
    
    it("should route competitor intent to competitor-teardown", () => {
      const skill = SkillOrchestrator.routeIntent({
        archetype: CompanyArchetype.B2B_SAAS,
        stage: JourneyStage.BUILDING,
        intent: "analyze my top 3 competitors pricing and features",
      });
      
      expect(skill?.name).toBe("competitor-teardown");
    });
    
    it("should route pricing intent to pricing-sensitivity-coach", () => {
      const skill = SkillOrchestrator.routeIntent({
        archetype: CompanyArchetype.STARTUP_VALIDATION,
        stage: JourneyStage.IDEA,
        intent: "help me design a pricing experiment",
      });
      
      expect(skill?.name).toBe("pricing-sensitivity-coach");
    });
    
    it("should route hiring intent to hr-interview-agent", () => {
      const skill = SkillOrchestrator.routeIntent({
        archetype: CompanyArchetype.GENERAL_BUSINESS,
        stage: JourneyStage.GROWING,
        intent: "need to hire a senior developer",
      });
      
      expect(skill?.name).toBe("hr-interview-agent");
    });
    
    it("should prioritize higher-priority skills when multiple match", () => {
      const skill = SkillOrchestrator.routeIntent({
        archetype: CompanyArchetype.STARTUP_VALIDATION,
        stage: JourneyStage.IDEA,
        intent: "validate my idea",
      });
      
      // Both startup-intake (priority 1) and assumption-mapping (priority 2) match
      // Should pick startup-intake (lower priority number = higher priority)
      expect(skill?.priority).toBeLessThanOrEqual(2);
    });
    
  });
  
  // ═══════════════════════════════════════════════════════════════════════════
  // BUDGET MANAGEMENT TESTS
  // ═══════════════════════════════════════════════════════════════════════════
  
  describe("selectSkillsWithinBudget", () => {
    
    it("should respect token budget", () => {
      const allSkills = SkillOrchestrator.discoverRelevantSkills({
        archetype: CompanyArchetype.STARTUP_VALIDATION,
        stage: JourneyStage.IDEA,
        intent: "validate everything",
      });
      
      const budget = 5000;
      const selected = SkillOrchestrator.selectSkillsWithinBudget(allSkills, budget);
      
      const totalTokens = selected.reduce((sum, s) => sum + s.estimatedTokens, 0);
      expect(totalTokens).toBeLessThanOrEqual(budget);
    });
    
    it("should prioritize skills by priority number", () => {
      const allSkills = SkillOrchestrator.discoverRelevantSkills({
        archetype: CompanyArchetype.STARTUP_VALIDATION,
        stage: JourneyStage.IDEA,
        intent: "help me validate",
      });
      
      const selected = SkillOrchestrator.selectSkillsWithinBudget(allSkills, 10000);
      
      // Check that selected skills are in priority order
      for (let i = 1; i < selected.length; i++) {
        expect(selected[i].priority).toBeGreaterThanOrEqual(selected[i - 1].priority);
      }
    });
    
  });
  
  // ═══════════════════════════════════════════════════════════════════════════
  // CAPABILITY SEARCH TESTS
  // ═══════════════════════════════════════════════════════════════════════════
  
  describe("findByCapability", () => {
    
    it("should find all market research capabilities", () => {
      const skills = SkillOrchestrator.findByCapability(SkillCapability.MARKET_RESEARCH);
      
      const skillNames = skills.map((s) => s.name);
      
      expect(skillNames).toContain("market-research");
      expect(skillNames).toContain("icp-market-sizing");
      expect(skillNames).toContain("media-360");
    });
    
    it("should find all decision-making capabilities", () => {
      const skills = SkillOrchestrator.findByCapability(SkillCapability.DECISION_MAKING);
      
      const skillNames = skills.map((s) => s.name);
      
      expect(skillNames).toContain("decision-memo");
      expect(skillNames).toContain("decision-compass");
    });
    
  });
  
  // ═══════════════════════════════════════════════════════════════════════════
  // INTEGRATION LAYER TESTS
  // ═══════════════════════════════════════════════════════════════════════════
  
  describe("detectArchetype", () => {
    
    it("should detect B2B_SAAS from domain", () => {
      const archetype = detectArchetype({
        userIntent: "help me",
        companyContext: { domain: "B2B SaaS for enterprises" },
      });
      
      expect(archetype).toBe(CompanyArchetype.B2B_SAAS);
    });
    
    it("should detect REAL_ESTATE from keywords", () => {
      const archetype = detectArchetype({
        userIntent: "value this property in Cairo",
      });
      
      expect(archetype).toBe(CompanyArchetype.REAL_ESTATE);
    });
    
    it("should detect STARTUP_VALIDATION from intent", () => {
      const archetype = detectArchetype({
        userIntent: "validate my startup idea",
      });
      
      expect(archetype).toBe(CompanyArchetype.STARTUP_VALIDATION);
    });
    
    it("should fallback to GENERAL_BUSINESS", () => {
      const archetype = detectArchetype({
        userIntent: "help with operations",
      });
      
      expect(archetype).toBe(CompanyArchetype.GENERAL_BUSINESS);
    });
    
  });
  
  describe("detectStage", () => {
    
    it("should detect IDEA stage from keywords", () => {
      const stage = detectStage({
        userIntent: "validate my startup assumption",
      });
      
      expect(stage).toBe(JourneyStage.IDEA);
    });
    
    it("should detect BUILDING stage from keywords", () => {
      const stage = detectStage({
        userIntent: "building my MVP prototype",
      });
      
      expect(stage).toBe(JourneyStage.BUILDING);
    });
    
    it("should detect GROWING stage from keywords", () => {
      const stage = detectStage({
        userIntent: "need to scale and hire more people",
      });
      
      expect(stage).toBe(JourneyStage.GROWING);
    });

    it("does not misclassify نموذج as a growth stage", () => {
      expect(detectStage({ userIntent: "", companyContext: { stage: "نموذج" } })).not.toBe(
        JourneyStage.GROWING
      );
      expect(detectStage({ userIntent: "", companyContext: { stage: "نموذج أولي" } })).toBe(
        JourneyStage.BUILDING
      );
    });
    
  });
  
  describe("routeToSkill (integration)", () => {

    it("does not match market inside marketplace", () => {
      const marketResearch = SkillOrchestrator.getEntry("market-research");
      expect(marketResearch).toBeDefined();
      expect(getIntentKeywordMatches(marketResearch!, "marketplace checkout")).toBe(0);
    });

    it("rejects a token budget smaller than its mandatory primary skill", () => {
      const intent = "I need competitive analysis for my SaaS product";
      const baseline = routeToSkill({ userIntent: intent });
      expect(() =>
        routeToSkill({
          userIntent: intent,
          tokenBudget: baseline.primarySkill.estimatedTokens - 1,
        })
      ).toThrow(RangeError);
    });

    it("routes Arabic competitor requests to the matching skill", () => {
      const result = routeToSkill({ userIntent: "أحتاج تحليل المنافسين" });
      expect(result.primarySkill.name).toBe("competitor-teardown");
    });
    
    it("should provide full routing result with confidence", () => {
      const result = routeToSkill({
        userIntent: "I need competitive analysis for my SaaS product",
        companyContext: { domain: "B2B SaaS", stage: "building" },
        tokenBudget: 10000,
      });
      
      expect(result.primarySkill.name).toBe("competitor-teardown");
      expect(result.detectedArchetype).toBe(CompanyArchetype.B2B_SAAS);
      expect(result.detectedStage).toBe(JourneyStage.BUILDING);
      expect(result.confidence).toBeGreaterThan(0.5);
      expect(result.reasoning).toContain("competitor-teardown");
    });
    
    it("should include supporting skills within budget", () => {
      const result = routeToSkill({
        userIntent: "validate my startup",
        tokenBudget: 15000,
      });
      
      expect(result.primarySkill).toBeDefined();
      expect(result.supportingSkills.length).toBeGreaterThan(0);
      
      const totalTokens =
        result.primarySkill.estimatedTokens +
        result.supportingSkills.reduce((sum, s) => sum + s.estimatedTokens, 0);
      
      expect(totalTokens).toBeLessThanOrEqual(15000);
    });
    
  });
  
  describe("suggestNextSkills", () => {
    
    it("should suggest assumption-mapping after startup-intake", () => {
      const next = suggestNextSkills("startup-intake");
      
      const skillNames = next.map((s) => s.name);
      
      expect(skillNames).toContain("assumption-mapping");
    });
    
    it("should suggest market-research after assumption-mapping", () => {
      const next = suggestNextSkills("assumption-mapping");
      
      const skillNames = next.map((s) => s.name);
      
      expect(skillNames).toContain("market-research");
    });
    
  });
  
  // ═══════════════════════════════════════════════════════════════════════════
  // STATS & UTILITIES TESTS
  // ═══════════════════════════════════════════════════════════════════════════
  
  describe("getStats", () => {
    
    it("should return accurate catalog statistics", () => {
      const stats = SkillOrchestrator.getStats();
      
      expect(stats.totalSkills).toBe(25);
      expect(stats.byStrategy.always).toBe(7);
      expect(stats.totalEstimatedTokens).toBeGreaterThan(0);
      expect(stats.averageTokensPerSkill).toBeGreaterThan(1000);
    });
    
  });
  
  describe("listByStrategy", () => {
    
    it("should group skills by activation strategy", () => {
      const grouped = SkillOrchestrator.listByStrategy();
      
      expect(grouped[ActivationStrategy.ALWAYS]).toBeDefined();
      expect(grouped[ActivationStrategy.ALWAYS].length).toBe(7);
      
      expect(grouped[ActivationStrategy.ARCHETYPE_MATCH]).toBeDefined();
      expect(grouped[ActivationStrategy.KEYWORD_TRIGGER]).toBeDefined();
      expect(grouped[ActivationStrategy.CONTEXTUAL]).toBeDefined();
      expect(grouped[ActivationStrategy.EXPLICIT_ONLY]).toBeDefined();
    });
    
  });
  
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// INTEGRATION TESTS (Real Scenarios)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

describe("Real-World Scenarios", () => {
  
  it("Scenario 1: First-time founder validating SaaS idea", () => {
    const result = routeToSkill({
      userIntent: "I have a SaaS idea for small businesses, how do I validate it?",
      tokenBudget: 12000,
    });
    
    expect(result.detectedArchetype).toBe(CompanyArchetype.B2B_SAAS);
    expect(result.detectedStage).toBe(JourneyStage.IDEA);
    expect(result.primarySkill.name).toBe("experiment-designer");
  });
  
  it("Scenario 2: B2B SaaS in building phase needs ICP validation", () => {
    const result = routeToSkill({
      userIntent: "I'm building a B2B SaaS product and need to validate my ICP with real prospect counts",
      companyContext: { domain: "B2B SaaS", stage: "building" },
    });
    
    expect(result.detectedArchetype).toBe(CompanyArchetype.B2B_SAAS);
    expect(result.primarySkill.name).toBe("icp-market-sizing");
  });
  
  it("Scenario 3: Real estate startup needs property valuation", () => {
    const result = routeToSkill({
      userIntent: "value this 3-bedroom apartment in Cairo using comps",
      companyContext: { domain: "real estate" },
    });
    
    expect(result.detectedArchetype).toBe(CompanyArchetype.REAL_ESTATE);
    expect(result.primarySkill.name).toBe("real-estate-valuation");
  });
  
  it("Scenario 4: Growing company needs to hire", () => {
    const result = routeToSkill({
      userIntent: "need to hire a senior backend engineer",
      companyContext: { stage: "scaling" },
    });
    
    expect(result.detectedStage).toBe(JourneyStage.GROWING);
    expect(result.primarySkill.name).toBe("hr-interview-agent");
  });
  
  it("Scenario 5: Marketplace launching needs social media strategy", () => {
    const result = routeToSkill({
      userIntent: "launching my marketplace soon, need social media content strategy",
      companyContext: { domain: "ecommerce marketplace", stage: "launching" },
    });
    
    expect(result.detectedArchetype).toBe(CompanyArchetype.B2C_MARKETPLACE);
    expect(result.detectedStage).toBe(JourneyStage.LAUNCHING);
    expect(result.primarySkill.name).toBe("social-media-agent");
  });
  
});
