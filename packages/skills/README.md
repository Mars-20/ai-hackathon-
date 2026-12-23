# Skill Registry and Routing Helpers

**Skill definitions and local routing helpers for the AI-OS platform**

> **Verification status:** The source contains 25 registry definitions and 25
> corresponding playbooks. This router is not wired into the web request path.
> Routing accuracy, token savings, production readiness, and test coverage have
> not been measured by a current reproducible benchmark; older percentages are
> removed below.

---

## 🎯 Quick Start

```typescript
import { routeToSkill } from "@/packages/skills/skill-orchestrator-integration";
import { SkillOrchestrator } from "@/packages/skills/skill-loader";

// 1. Route user intent to best skill
const routing = routeToSkill({
  userIntent: "I need competitive analysis for my SaaS product",
  companyContext: { domain: "B2B SaaS", stage: "building" },
  tokenBudget: 10000,
});

// 2. Load skill playbook
const playbook = SkillOrchestrator.load(routing.primarySkill.name);

// 3. Inject into LLM context
// ... your LLM call here
```

The selected skill and loaded playbooks depend on the current registry rules.
The returned `confidence` is a routing heuristic, not a calibrated probability.

---

## 📊 What's New?

| Observable package fact | Current source |
|--------------------------|---------------|
| Registry definitions | 25 |
| Playbooks | 25 |
| Web application routing integration | Not wired through this router |
| Arabic routing inputs | Bilingual lexical hints are present; not benchmarked |
| Explicit-only skills | Require a registered name or explicit localized alias |
| Routing accuracy and token reduction | Not measured |

---

## 📁 File Structure

```
packages/skills/
├── skill-registry.ts                    ⭐ Main registry (25 skills)
├── skill-orchestrator-integration.ts    🔗 Integration layer
├── skill-loader.ts                      ♻️ Updated (backward compatible)
│
├── SKILL_ORCHESTRATION_GUIDE.md         📖 Complete guide (100+ examples)
├── MIGRATION_GUIDE.md                   🔄 Migration steps
├── IMPLEMENTATION_SUMMARY.md            📊 Summary & metrics
├── README.md                            👈 You are here
│
├── __tests__/
│   └── skill-orchestrator.test.ts       ✅ 30+ test cases
│
└── [25 skill playbook directories]/
    ├── startup-intake/
    ├── assumption-mapping/
    ├── market-research/
    ... (25 total)
```

---

## 🎓 Core Concepts

### 1. Company Archetypes (7 types)

Skills activate based on company type:

```typescript
enum CompanyArchetype {
  STARTUP_VALIDATION,  // First-time founders
  B2B_SAAS,           // B2B products
  B2C_MARKETPLACE,    // Consumer platforms
  AGENCY_SERVICES,    // Service businesses
  REAL_ESTATE,        // Property businesses
  TAX_ADVISORY,       // Tax & accounting
  MEDIA_PUBLISHING,   // Content businesses
  GENERAL_BUSINESS,   // Fallback
}
```

---

### 2. Journey Stages (5 stages)

Skills availability varies by stage:

```typescript
enum JourneyStage {
  IDEA,       // Pre-product validation
  BUILDING,   // Product development
  LAUNCHING,  // Go-to-market
  GROWING,    // Scaling operations
  OPERATING,  // Mature operations
}
```

---

### 3. Activation Strategies (5 strategies)

| Strategy | When | Example |
|----------|------|---------|
| `ALWAYS` | Always available | Core validation skills (7) |
| `ARCHETYPE_MATCH` | Matches company type | Real estate valuation |
| `KEYWORD_TRIGGER` | Intent keywords | "competitor" → competitor-teardown |
| `CONTEXTUAL` | Archetype + Stage | B2B SaaS + Building → ICP sizing |
| `EXPLICIT_ONLY` | User explicitly names it | Composio integration |

---

### 4. Lazy Loading

**Before (Old):**
```typescript
// All 25 skills loaded = 48,500 tokens
context = [all skills]
```

**After (New):**
```typescript
// Only 3-5 relevant skills = 8,000-12,000 tokens
context = [primary + supporting skills within budget]
```

---

## 🚀 Usage Examples

### Example 1: Startup Validation

```typescript
const routing = routeToSkill({
  userIntent: "validate my startup idea",
  tokenBudget: 10000,
});

// Routes to: startup-intake
// Supporting: assumption-mapping, market-research
```

---

### Example 2: B2B SaaS + ICP

```typescript
const routing = routeToSkill({
  userIntent: "need to find my ICP with real prospect counts",
  companyContext: { domain: "B2B SaaS", stage: "building" },
});

// Routes to: icp-market-sizing (B2B-specific)
// Supporting: market-research, competitor-teardown
```

---

### Example 3: Real Estate Valuation

```typescript
const routing = routeToSkill({
  userIntent: "value this property",
  companyContext: { domain: "real estate" },
});

// Routes to: real-estate-valuation (archetype-specific)
// Supporting: decision-compass
```

---

### Example 4: Workflow Suggestions

```typescript
import { suggestNextSkills } from "@/packages/skills/skill-orchestrator-integration";

// After user completes assumption-mapping
const nextSkills = suggestNextSkills("assumption-mapping");

// Returns: [market-research, experiment-designer]
```

---

## 📚 Documentation

| Document | Purpose |
|----------|---------|
| **[SKILL_ORCHESTRATION_GUIDE.md](./SKILL_ORCHESTRATION_GUIDE.md)** | Complete guide with 100+ examples |
| **[MIGRATION_GUIDE.md](./MIGRATION_GUIDE.md)** | Step-by-step migration from old system |
| **[IMPLEMENTATION_SUMMARY.md](./IMPLEMENTATION_SUMMARY.md)** | Summary, metrics, deployment checklist |
| **Visual Docs Artifact** | Mermaid diagrams of architecture |

---

## ✅ All 25 Skills

### Tier 1: Core Skills (Always Available)

1. `startup-intake` - Extract startup profile
2. `assumption-mapping` - Risk-rank assumptions
3. `market-research` - Grounded market research
4. `experiment-designer` - Design validation tests
5. `survey-designer` - Design interview questions
6. `response-analyzer` - Analyze evidence
7. `decision-memo` - Go/Stop verdict

---

### Tier 2: Specialized Skills (Contextual/Keyword)

8. `icp-market-sizing` - B2B prospect counts (Apollo)
9. `competitor-teardown` - Deep competitive analysis
10. `pricing-sensitivity-coach` - Pricing experiments
11. `experiment-design-coach` - Methodology teaching
12. `evidence-quality-coach` - Mom Test, Lean Startup
13. `adversarial-stress-tester` - Devil's advocate
14. `investor-pitch-coach` - Fundraising strategy
15. `startup-methodology` - Educational content

---

### Tier 3: Domain-Specific Skills (Archetype-Based)

16. `social-media-agent` - Social media & brand
17. `landing-page-agent` - Landing page generation
18. `outreach-composer` - Email campaigns
19. `hr-interview-agent` - Hiring & recruitment
20. `decision-compass` - Strategic decisions
21. `media-360` - Brand monitoring
22. `real-estate-valuation` - Property valuation
23. `tax-relief` - Tax incentives
24. `composio-integration` - External integrations
25. `workflows` - Workflow automation

---

## 🧪 Testing

```bash
# Run all tests
npm test -- packages/skills/__tests__/skill-orchestrator.test.ts

# Run specific test
npm test -- packages/skills/__tests__/skill-orchestrator.test.ts -t "should route market research"
```

The repository contains unit tests for registry and routing behavior. No
current coverage percentage is published because a reproducible coverage run
has not been recorded here.

---

## 🔧 Integration

### Step 1: Update route.ts

```typescript
import { routeToSkill } from "@/packages/skills/skill-orchestrator-integration";

const routing = routeToSkill({ userIntent, companyContext, tokenBudget: 10000 });
const playbook = SkillOrchestrator.load(routing.primarySkill.name);
```

### Step 2: Add CompanyContext fields

```typescript
interface CompanyContext {
  archetype?: CompanyArchetype;
  journeyStage?: JourneyStage;
}
```

### Step 3: Deploy & Monitor

Track routing accuracy and token usage in logs.

---

## 📈 Metrics

| Metric | Current evidence |
|--------|-------------------|
| Routing Accuracy | Not measured in a current representative benchmark |
| Token Reduction | Not measured against a recorded baseline |
| Registry Definitions | 25 |
| Playbook Completeness | 25 of 25 registry paths resolve in the repository |
| Test Coverage | Not measured in a current coverage report |

---

## Design references

- Modular skill definitions and token-budget-aware selection are design goals.
- These references are inspirations, not claims of equivalence, certification,
  or measured production outcomes.

---

## 🐛 Support

**Questions?** Check:
1. [SKILL_ORCHESTRATION_GUIDE.md](./SKILL_ORCHESTRATION_GUIDE.md) - Full guide
2. [__tests__/skill-orchestrator.test.ts](./__tests__/skill-orchestrator.test.ts) - Test examples
3. Routing logs with `formatRoutingTrace(routing)`

---

## 📝 License

Part of AI-OS platform. All rights reserved.

---

## 🎉 Status

**Status:** 25 registry entries and 25 playbooks are present. Integration,
production behavior, routing accuracy, token use, and coverage require current
application-level verification.
