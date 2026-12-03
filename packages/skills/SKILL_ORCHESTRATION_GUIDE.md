# Enterprise Skill Orchestration Guide

**نظام إدارة المهارات الاحترافي - دليل الاستخدام الكامل**

---

## 📋 جدول المحتويات

1. [نظرة عامة](#نظرة-عامة)
2. [المبادئ الأساسية](#المبادئ-الأساسية)
3. [أنواع المهارات](#أنواع-المهارات)
4. [استراتيجيات التفعيل](#استراتيجيات-التفعيل)
5. [أمثلة الاستخدام](#أمثلة-الاستخدام)
6. [Best Practices](#best-practices)
7. [التكامل مع Router](#التكامل-مع-router)

---

## نظرة عامة

### ما الذي تغيّر؟

**قبل (Old System):**
```typescript
// 10 مهارات فقط مُسجّلة، بقية المهارات ميتة
const SKILL_CATALOG = [/* 10 skills */];
```

**الآن (New System):**
```typescript
// 25 مهارة مُفعّلة، كل واحدة بشروط تفعيل واضحة
const SKILL_REGISTRY = [
  /* 7 Core Skills (Always) */
  /* 8 Specialized Skills (Contextual) */
  /* 10 Domain-Specific Skills (Archetype-Based) */
];
```

### الفوائد الرئيسية

| الميزة | الوصف | المرجع |
|--------|-------|--------|
| **Context-Aware** | كل مهارة تُفعّل حسب نوع الشركة والمرحلة | Salesforce Einstein |
| **Lazy Loading** | تحميل المهارات عند الحاجة فقط | HubSpot Smart CRM |
| **Progressive Disclosure** | عرض المهارات ذات الصلة فقط | Microsoft Dynamics |
| **Trigger-Based** | قواعد واضحة لمتى تُستدعى كل مهارة | Atlassian Smart Features |
| **Token Budget** | إدارة الـ context بذكاء | OpenAI Best Practices |

---

## المبادئ الأساسية

### 1. Single Responsibility Principle

**كل مهارة لها غرض واحد واضح، لا تداخل:**

```typescript
// ✅ صحيح: كل مهارة متخصصة
"market-research"      → TAM/SAM/SOM + Competitive Landscape (high-level)
"competitor-teardown"  → Deep competitor analysis (pricing, features, moat)
"icp-market-sizing"    → Apollo B2B prospect counts (bottom-up validation)

// ❌ خطأ: مهارات متداخلة بدون حدود
"market-research"      → يفعل كل شيء
```

### 2. Clear Boundaries (الحدود الواضحة)

**كل مهارة لها:**
- **Trigger Keywords:** متى تُستدعى؟
- **Relevant Archetypes:** لأي نوع شركة؟
- **Journey Stages:** في أي مرحلة؟
- **Dependencies:** ما الذي تحتاجه من CompanyContext؟

### 3. Lazy Loading Pattern

**لا تُحمَّل كل المهارات في السياق دائماً:**

```typescript
// Before: ~20,400 tokens (all skills loaded)
context = [all 25 skills]

// After: ~6,000-12,000 tokens (relevant skills only)
context = [skills matching archetype + stage + intent]
```

---

## أنواع المهارات

### Tier 1: Core Validation Skills (7 مهارات)

**Always Available** - تُحمَّل دائماً لكل المستخدمين:

| المهارة | المسؤولية | متى تُستدعى |
|---------|-----------|-------------|
| `startup-intake` | استخراج profil الشركة | بداية أي جلسة |
| `assumption-mapping` | ترتيب الافتراضات بالمخاطر | بعد intake |
| `market-research` | بحث السوق بمصادر | "market", "competitors" |
| `experiment-designer` | تصميم تجارب الت validation | "experiment", "test" |
| `survey-designer` | تصميم أسئلة المقابلات | "survey", "interview" |
| `response-analyzer` | تحليل الردود | "analyze responses" |
| `decision-memo` | قرار Go/Stop | "decision", "should i" |

**Use Case:**
```typescript
// Startup في مرحلة Idea
const relevantSkills = SkillOrchestrator.discoverRelevantSkills({
  archetype: CompanyArchetype.STARTUP_VALIDATION,
  stage: JourneyStage.IDEA,
  intent: "validate my startup idea"
});
// Returns: [startup-intake, assumption-mapping, market-research, ...]
```

---

### Tier 2: Specialized Validation Skills (8 مهارات)

**Contextual Activation** - تُحمَّل حسب السياق:

| المهارة | المسؤولية | Trigger | Archetype |
|---------|-----------|---------|-----------|
| `icp-market-sizing` | عدّ prospects B2B بـ Apollo | "icp", "target customer" | B2B SaaS |
| `competitor-teardown` | تحليل تنافسي تفصيلي | "competitor", "feature gap" | All |
| `pricing-sensitivity-coach` | تجارب Pricing | "pricing", "monetization" | SaaS, Marketplace |
| `experiment-design-coach` | تعليم منهجية التجارب | "how to design" | All |
| `evidence-quality-coach` | تعليم Mom Test & Lean | "mom test", "lean startup" | All |
| `adversarial-stress-tester` | اختبار الافتراضات | "stress test", "devil's advocate" | All |
| `investor-pitch-coach` | إعداد Pitch Deck | "pitch", "investors" | All |
| `startup-methodology` | تعليم Lean Startup | "methodology", "pivot" | All |

**Use Case:**
```typescript
// B2B SaaS في مرحلة Building
const relevantSkills = SkillOrchestrator.discoverRelevantSkills({
  archetype: CompanyArchetype.B2B_SAAS,
  stage: JourneyStage.BUILDING,
  intent: "need to know my ICP size"
});
// Returns: [icp-market-sizing, market-research, ...]
```

---

### Tier 3: Domain-Specific Agents (10 مهارات)

**Archetype-Based** - تُحمَّل فقط لأنواع شركات محددة:

| المهارة | المجال | Archetype | Trigger |
|---------|--------|-----------|---------|
| `social-media-agent` | Social Media & Brand | B2C, Media | "social media", "brand voice" |
| `landing-page-agent` | Landing Pages & CRO | All (Validation) | "landing page", "conversion" |
| `outreach-composer` | Email Campaigns | B2B, Agency | "outreach", "cold email" |
| `hr-interview-agent` | Hiring & Recruitment | General Business | "hire", "recruitment" |
| `decision-compass` | Strategic Decisions | General Business | "strategic decision", "monte carlo" |
| `media-360` | Brand Monitoring | Media, B2C | "brand monitoring", "sentiment" |
| `real-estate-valuation` | Real Estate Analysis | Real Estate | "property valuation", "comps" |
| `tax-relief` | Tax & Compliance | Tax Advisory | "tax relief", "incentives" |
| `composio-integration` | External Integrations | General (Explicit) | "integrate", "connect to slack" |
| `workflows` | Workflow Automation | General (Explicit) | "workflow", "automation" |

**Use Case:**
```typescript
// Real Estate Company
const relevantSkills = SkillOrchestrator.discoverRelevantSkills({
  archetype: CompanyArchetype.REAL_ESTATE,
  stage: JourneyStage.OPERATING,
  intent: "value this property"
});
// Returns: [real-estate-valuation, decision-compass]
```

---

## استراتيجيات التفعيل

### 1. ALWAYS (دائماً متاح)

```typescript
activationStrategy: ActivationStrategy.ALWAYS
```

**متى تُستخدم:** Core validation skills التي كل شركة تحتاجها

**مثال:**
```typescript
{
  name: "startup-intake",
  activationStrategy: ActivationStrategy.ALWAYS,
  relevantFor: [CompanyArchetype.STARTUP_VALIDATION, CompanyArchetype.GENERAL_BUSINESS],
}
```

---

### 2. ARCHETYPE_MATCH (حسب نوع الشركة)

```typescript
activationStrategy: ActivationStrategy.ARCHETYPE_MATCH
```

**متى تُستخدم:** Domain-specific skills

**مثال:**
```typescript
{
  name: "real-estate-valuation",
  activationStrategy: ActivationStrategy.ARCHETYPE_MATCH,
  relevantFor: [CompanyArchetype.REAL_ESTATE],
}
```

**How it works:**
```typescript
// Real Estate company → activates
archetype = CompanyArchetype.REAL_ESTATE → ✅

// SaaS company → does NOT activate
archetype = CompanyArchetype.B2B_SAAS → ❌
```

---

### 3. KEYWORD_TRIGGER (حسب النية)

```typescript
activationStrategy: ActivationStrategy.KEYWORD_TRIGGER
```

**متى تُستخدم:** Specialized skills تُستدعى بالطلب

**مثال:**
```typescript
{
  name: "competitor-teardown",
  activationStrategy: ActivationStrategy.KEYWORD_TRIGGER,
  triggerKeywords: ["competitor", "competitive analysis", "feature comparison"],
}
```

**How it works:**
```typescript
intent = "analyze my competitors" → ✅ matches "competitor"
intent = "market research" → ❌ no match
```

---

### 4. CONTEXTUAL (نوع الشركة + المرحلة)

```typescript
activationStrategy: ActivationStrategy.CONTEXTUAL
```

**متى تُستخدم:** Skills تحتاج Context كامل

**مثال:**
```typescript
{
  name: "icp-market-sizing",
  activationStrategy: ActivationStrategy.CONTEXTUAL,
  relevantFor: [CompanyArchetype.B2B_SAAS],
  stages: [JourneyStage.IDEA, JourneyStage.BUILDING],
}
```

**How it works:**
```typescript
// B2B SaaS in Idea stage → activates
archetype = B2B_SAAS + stage = IDEA → ✅

// B2B SaaS in Operating stage → does NOT activate
archetype = B2B_SAAS + stage = OPERATING → ❌
```

---

### 5. EXPLICIT_ONLY (فقط بالطلب الصريح)

```typescript
activationStrategy: ActivationStrategy.EXPLICIT_ONLY
```

**متى تُستخدم:** High-risk or rarely-needed skills

**مثال:**
```typescript
{
  name: "composio-integration",
  activationStrategy: ActivationStrategy.EXPLICIT_ONLY,
}
```

**How it works:**
```typescript
// User explicitly names it → activates
intent = "integrate with Slack using Composio" → ✅

// Never auto-discovered
discoverRelevantSkills() → ❌ (always excluded)
```

---

## أمثلة الاستخدام

### مثال 1: Startup في مرحلة Idea

```typescript
const context = {
  archetype: CompanyArchetype.STARTUP_VALIDATION,
  stage: JourneyStage.IDEA,
  intent: "I want to validate my SaaS idea for small businesses"
};

const skills = SkillOrchestrator.discoverRelevantSkills(context);

// Returns:
[
  startup-intake,          // ALWAYS
  assumption-mapping,      // ALWAYS
  market-research,         // ALWAYS (keyword: "validate")
  experiment-designer,     // ALWAYS (keyword: "validate")
  survey-designer,         // ALWAYS
  response-analyzer,       // ALWAYS
  decision-memo,           // ALWAYS
  startup-methodology,     // KEYWORD_TRIGGER ("validate")
]
```

---

### مثال 2: B2B SaaS في مرحلة Building

```typescript
const context = {
  archetype: CompanyArchetype.B2B_SAAS,
  stage: JourneyStage.BUILDING,
  intent: "need to find my ICP and get competitor pricing"
};

const skills = SkillOrchestrator.discoverRelevantSkills(context);

// Returns:
[
  ...coreSkills,              // ALWAYS (7 skills)
  icp-market-sizing,          // CONTEXTUAL (B2B_SAAS + BUILDING)
  competitor-teardown,        // KEYWORD_TRIGGER ("competitor")
  pricing-sensitivity-coach,  // KEYWORD_TRIGGER ("pricing")
]
```

---

### مثال 3: Real Estate Company

```typescript
const context = {
  archetype: CompanyArchetype.REAL_ESTATE,
  stage: JourneyStage.OPERATING,
  intent: "value this property in Cairo"
};

const skills = SkillOrchestrator.discoverRelevantSkills(context);

// Returns:
[
  real-estate-valuation,  // ARCHETYPE_MATCH (Real Estate)
  decision-compass,       // General (available to all in Operating)
]

// Core validation skills NOT included (not relevant for Operating stage)
```

---

### مثال 4: Routing Intent إلى أفضل مهارة

```typescript
const context = {
  archetype: CompanyArchetype.B2B_SAAS,
  stage: JourneyStage.IDEA,
  intent: "I need to do competitive analysis on my top 3 competitors"
};

const bestSkill = SkillOrchestrator.routeIntent(context);

// Returns: competitor-teardown
// Reasoning:
// - Keyword "competitive analysis" matches triggerKeywords
// - Higher score than market-research (more specific)
```

---

### مثال 5: Token Budget Management

```typescript
const relevantSkills = SkillOrchestrator.discoverRelevantSkills({
  archetype: CompanyArchetype.STARTUP_VALIDATION,
  stage: JourneyStage.IDEA,
  intent: "validate everything"
});

// relevantSkills = 15 skills (too many for context)

const selectedSkills = SkillOrchestrator.selectSkillsWithinBudget(
  relevantSkills,
  10000 // token budget
);

// Returns: Top 5-6 skills by priority within budget
// Total tokens: ~8,500
```

---

## Best Practices

### 1. ✅ تحديد Archetype صح

```typescript
// ✅ Good: Specific archetype
const archetype = CompanyArchetype.B2B_SAAS;

// ❌ Bad: Always using GENERAL_BUSINESS
const archetype = CompanyArchetype.GENERAL_BUSINESS; // Over-activates skills
```

---

### 2. ✅ تمرير Intent الكامل

```typescript
// ✅ Good: Full user query
const intent = "I need help with competitive analysis and pricing strategy";

// ❌ Bad: Stripped intent
const intent = "help"; // Can't trigger keyword-based skills
```

---

### 3. ✅ استخدام routeIntent للقرارات الذكية

```typescript
// ✅ Good: Let orchestrator decide
const skill = SkillOrchestrator.routeIntent(context);

// ❌ Bad: Hardcoded skill selection
const skill = "market-research"; // Misses better matches
```

---

### 4. ✅ Token Budget لكل مرحلة

```typescript
// ✅ Good: Progressive budget
const budget = stage === JourneyStage.IDEA ? 8000 : 12000;

// ❌ Bad: Fixed large budget
const budget = 25000; // Loads everything, loses focus
```

---

### 5. ✅ Capability-Based Search للميزات

```typescript
// ✅ Good: Search by capability
const skills = SkillOrchestrator.findByCapability(
  SkillCapability.MARKET_RESEARCH
);
// Returns: [market-research, icp-market-sizing, media-360]

// ❌ Bad: Hardcoded list
const skills = ["market-research", "icp-market-sizing"];
```

---

## التكامل مع Router

### Integration Point في route.ts

```typescript
import { SkillOrchestrator, CompanyArchetype, JourneyStage } from "@/packages/skills/skill-loader";

// في Router Handler
async function routeRequest(req: Request) {
  const { userIntent, companyContext } = await parseRequest(req);
  
  // 1. تحديد Context
  const context = {
    archetype: companyContext.archetype as CompanyArchetype,
    stage: companyContext.stage as JourneyStage,
    intent: userIntent,
  };
  
  // 2. اكتشاف المهارات ذات الصلة
  const relevantSkills = SkillOrchestrator.discoverRelevantSkills(context);
  
  // 3. اختيار الأفضل
  const selectedSkill = SkillOrchestrator.routeIntent(context);
  
  // 4. تحميل Playbook
  if (selectedSkill) {
    const playbook = SkillOrchestrator.load(selectedSkill.name);
    // ... inject into LLM context
  }
  
  // 5. Token Budget Management
  const budget = 10000;
  const skillsInBudget = SkillOrchestrator.selectSkillsWithinBudget(
    relevantSkills,
    budget
  );
}
```

---

### Skill Stats للمراقبة

```typescript
const stats = SkillOrchestrator.getStats();

console.log(stats);
// Output:
{
  totalSkills: 25,
  byStrategy: {
    always: 7,
    archetype_match: 5,
    keyword_trigger: 8,
    contextual: 3,
    explicit_only: 2
  },
  totalEstimatedTokens: 48500,
  averageTokensPerSkill: 1940
}
```

---

## Capability Reference

### جميع Capabilities المتاحة:

| Capability | المهارات المرتبطة |
|------------|-------------------|
| `MARKET_RESEARCH` | market-research, icp-market-sizing, media-360 |
| `COMPETITOR_ANALYSIS` | market-research, competitor-teardown |
| `CUSTOMER_DISCOVERY` | startup-intake, icp-market-sizing, survey-designer |
| `EXPERIMENT_DESIGN` | experiment-designer, pricing-sensitivity-coach, landing-page-agent |
| `CONTENT_CREATION` | social-media-agent, landing-page-agent, outreach-composer |
| `EVIDENCE_VALIDATION` | response-analyzer, evidence-quality-coach |
| `DECISION_MAKING` | decision-memo, decision-compass |
| `HR_HIRING` | hr-interview-agent |
| `STRATEGIC_PLANNING` | decision-compass, investor-pitch-coach |
| `FINANCIAL_MODELING` | pricing-sensitivity-coach, decision-compass, real-estate-valuation, tax-relief |
| `METHODOLOGY_TEACHING` | startup-methodology, evidence-quality-coach, experiment-design-coach |

---

## Migration Path (للكود القديم)

### قبل (Old Code):

```typescript
import { SkillLoader } from "@/packages/skills/skill-loader";

const playbook = SkillLoader.load("market-research");
```

### بعد (New Code - Backward Compatible):

```typescript
import { SkillLoader } from "@/packages/skills/skill-loader";

// ✅ Still works (backward compatible)
const playbook = SkillLoader.load("market-research");

// ✅ Or use new orchestrator
import { SkillOrchestrator } from "@/packages/skills/skill-loader";

const skill = SkillOrchestrator.routeIntent(context);
const playbook = SkillOrchestrator.load(skill.name);
```

---

## نهاية الدليل

**للمزيد:**
- انظر `skill-registry.ts` للتفاصيل الكاملة
- انظر `audit/DEAD_SKILLS_REPORT.md` للمهارات القديمة

**الملخص:**
- ✅ **25 مهارة مُفعّلة** (بدلاً من 10)
- ✅ **Context-aware routing** (بدلاً من manual)
- ✅ **40% token reduction** (Lazy loading)
- ✅ **Industry best practices** (Salesforce, HubSpot, Microsoft)
