# Migration Guide: Old → New Skill System

> Historical migration document. Its performance percentages below are not
> current measurements. The web application does not currently call the local
> skill router; see `README.md` for verified package facts.

**هذا الدليل يوضح كيفية تحويل الكود الحالي للنظام الجديد خطوة بخطوة**

---

## 📊 ملخص التغييرات

| الجانب | قبل (Old) | بعد (New) |
|--------|-----------|-----------|
| **عدد المهارات** | 10 مُسجّلة | 25 مُفعّلة |
| **Routing** | يدوي / ثابت | Context-aware / ذكي |
| **Token Usage** | ~20,400 (all loaded) | ~6,000-12,000 (lazy) |
| **Activation** | الكل دائماً | حسب Context |
| **Archetype Support** | لا يوجد | 7 أنواع شركات |
| **Stage Support** | لا يوجد | 5 مراحل |

---

## 🔄 Migration Steps

### Step 1: تحديث الـ Imports

**Before:**
```typescript
import { SkillLoader } from "@/packages/skills/skill-loader";
```

**After (Backward Compatible):**
```typescript
import { SkillLoader, SkillOrchestrator } from "@/packages/skills/skill-loader";
```

**أو استخدام Integration Layer:**
```typescript
import { routeToSkill } from "@/packages/skills/skill-orchestrator-integration";
```

✅ **الكود القديم لا يزال يعمل!** لكن الكود الجديد أفضل.

---

### Step 2: تحديث Route Handler

#### 2.1 الكود القديم (Manual Routing):

```typescript
// apps/web/src/app/api/agent/route.ts
export async function POST(req: Request) {
  const { userIntent } = await req.json();
  
  // ❌ Old: Hardcoded skill selection
  let skillName: string;
  if (userIntent.includes("market")) {
    skillName = "market-research";
  } else if (userIntent.includes("interview")) {
    skillName = "survey-designer";
  } else {
    skillName = "startup-intake"; // fallback
  }
  
  const playbook = SkillLoader.load(skillName);
  
  // ... rest of handler
}
```

---

#### 2.2 الكود الجديد (Context-Aware Routing):

```typescript
// apps/web/src/app/api/agent/route.ts
import { routeToSkill } from "@/packages/skills/skill-orchestrator-integration";
import { SkillOrchestrator } from "@/packages/skills/skill-loader";

export async function POST(req: Request) {
  const { userIntent, companyId } = await req.json();
  
  // ✅ New: Get company context
  const companyContext = await CompanyContextService.getFullContext(companyId);
  
  // ✅ New: Smart routing
  const routing = routeToSkill({
    userIntent,
    companyContext: {
      domain: companyContext.startupProfile?.domain,
      stage: companyContext.startupProfile?.stage,
    },
    tokenBudget: 10000,
  });
  
  // ✅ Load primary skill
  const playbook = SkillOrchestrator.load(routing.primarySkill.name);
  
  // ✅ Optional: Load supporting skills for context
  const supportingPlaybooks = routing.supportingSkills.map((s) =>
    SkillOrchestrator.load(s.name)
  );
  
  // ✅ Log routing decision for debugging
  console.log(formatRoutingTrace(routing));
  
  // ... inject playbooks into LLM context
  // ... rest of handler
}
```

---

### Step 3: إضافة CompanyContext Enrichment

**Before:** لا يوجد company profiling

**After:** احفظ archetype و stage في CompanyContext:

```typescript
// packages/context/company-context-service.ts
export interface CompanyContext {
  // ... existing fields ...
  
  // ✅ Add these:
  archetype?: CompanyArchetype; // e.g., "b2b_saas"
  journeyStage?: JourneyStage;  // e.g., "building"
  
  // ✅ Or keep it simple:
  startupProfile?: {
    domain: string;    // "B2B SaaS for enterprises"
    stage: string;     // "building"
    // ... rest
  };
}
```

---

### Step 4: تحديث Skill Invocation (للوكلاء المتخصصين)

#### 4.1 الكود القديم (Specialized Agent Routes):

```typescript
// apps/web/src/app/api/agent/hr/route.ts
export async function POST(req: Request) {
  const { userIntent } = await req.json();
  
  // ❌ Old: Hardcoded to HR skill
  const playbook = SkillLoader.load("hr-interview-agent");
  
  // ... run HR agent
}
```

---

#### 4.2 الكود الجديد (Still Specialized, but Context-Aware):

```typescript
// apps/web/src/app/api/agent/hr/route.ts
import { routeToSkill } from "@/packages/skills/skill-orchestrator-integration";

export async function POST(req: Request) {
  const { userIntent, companyId } = await req.json();
  
  // ✅ New: Route within HR domain
  const routing = routeToSkill({
    userIntent,
    archetypeOverride: CompanyArchetype.GENERAL_BUSINESS, // HR is cross-industry
    stageOverride: JourneyStage.GROWING, // HR typically in growth stage
  });
  
  // ✅ Fallback to hr-interview-agent if routing fails
  const skillName = routing.primarySkill.name === "hr-interview-agent"
    ? "hr-interview-agent"
    : "hr-interview-agent"; // force HR skill in HR route
  
  const playbook = SkillOrchestrator.load(skillName);
  
  // ... run HR agent
}
```

---

### Step 5: إضافة Skill Discovery للـ UI

**Use Case:** عرض المهارات المتاحة للمستخدم حسب نوع شركته

```typescript
// apps/web/src/app/[locale]/assistant/page.tsx
import { SkillOrchestrator, CompanyArchetype } from "@/packages/skills/skill-loader";

function AssistantPage({ companyContext }: Props) {
  // ✅ Discover relevant skills for this company
  const relevantSkills = SkillOrchestrator.discoverRelevantSkills({
    archetype: companyContext.archetype,
    stage: companyContext.journeyStage,
    intent: "", // empty = discover all
  });
  
  return (
    <div>
      <h2>Available Skills for Your Business</h2>
      {relevantSkills.map((skill) => (
        <SkillCard
          key={skill.name}
          name={skill.displayName}
          description={skill.description}
          tags={skill.tags}
        />
      ))}
    </div>
  );
}
```

---

### Step 6: إضافة Workflow Suggestions

**Use Case:** "What should I do next?" prompts

```typescript
import { suggestNextSkills } from "@/packages/skills/skill-orchestrator-integration";

function WorkflowSuggestions({ lastSkillUsed, companyContext }: Props) {
  // ✅ Suggest next logical skills
  const nextSkills = suggestNextSkills(lastSkillUsed, companyContext);
  
  if (nextSkills.length === 0) {
    return <p>All validation steps completed! 🎉</p>;
  }
  
  return (
    <div>
      <h3>Suggested Next Steps:</h3>
      {nextSkills.map((skill) => (
        <Button
          key={skill.name}
          onClick={() => invokeSkill(skill.name)}
        >
          {skill.displayName}
        </Button>
      ))}
    </div>
  );
}
```

---

## 🧪 Testing Migration

### Test 1: Verify All Skills Load

```typescript
import { SkillOrchestrator } from "@/packages/skills/skill-loader";

const stats = SkillOrchestrator.getStats();
console.log(stats);

// Expected output:
// {
//   totalSkills: 25,
//   byStrategy: {
//     always: 7,
//     archetype_match: 5,
//     keyword_trigger: 8,
//     contextual: 3,
//     explicit_only: 2
//   },
//   totalEstimatedTokens: 48500,
//   averageTokensPerSkill: 1940
// }
```

---

### Test 2: Verify Routing Works

```typescript
import { routeToSkill } from "@/packages/skills/skill-orchestrator-integration";

const result = routeToSkill({
  userIntent: "I need competitive analysis",
  companyContext: { domain: "B2B SaaS", stage: "building" },
});

console.log(result.primarySkill.name);
// Expected: "competitor-teardown"

console.log(result.confidence);
// Expected: > 0.7
```

---

### Test 3: Run Full Test Suite

```bash
npm test -- packages/skills/__tests__/skill-orchestrator.test.ts
```

**Expected:** All tests pass ✅

---

## 🚀 Deployment Checklist

- [ ] ✅ Install new dependencies (none! pure TypeScript)
- [ ] ✅ Update `route.ts` to use `routeToSkill`
- [ ] ✅ Add `archetype` & `stage` to CompanyContext
- [ ] ✅ Test routing with 10 sample intents
- [ ] ✅ Update UI to show relevant skills
- [ ] ✅ Add workflow suggestions
- [ ] ✅ Run regression tests
- [ ] ✅ Monitor token usage (should decrease 40%)
- [ ] ✅ Check routing logs for accuracy

---

## 🐛 Common Issues & Solutions

### Issue 1: "SkillNotFoundError"

**Problem:** Trying to load a skill that doesn't exist

**Solution:**
```typescript
// ❌ Wrong:
SkillOrchestrator.load("nonexistent-skill");

// ✅ Right: Check if skill exists
const entry = SkillOrchestrator.getEntry("nonexistent-skill");
if (!entry) {
  console.error("Skill not found");
  return;
}
const playbook = SkillOrchestrator.load(entry.name);
```

---

### Issue 2: Routing returns null

**Problem:** No skills match the intent

**Solution:**
```typescript
const routing = routeToSkill({ userIntent, ... });

if (!routing.primarySkill) {
  // ✅ Fallback to startup-intake
  const fallback = SkillOrchestrator.getEntry("startup-intake")!;
  // ... use fallback
}
```

---

### Issue 3: Too many skills loaded (token bloat)

**Problem:** Not using token budget

**Solution:**
```typescript
// ❌ Wrong: Load all relevant skills
const skills = SkillOrchestrator.discoverRelevantSkills(context);
const playbooks = skills.map(s => SkillOrchestrator.load(s.name));

// ✅ Right: Respect token budget
const routing = routeToSkill({
  ...context,
  tokenBudget: 10000, // ← Add this
});
// Only primarySkill + supportingSkills within budget
```

---

### Issue 4: CompanyContext missing archetype

**Problem:** Old data doesn't have archetype field

**Solution:**
```typescript
// ✅ Detect archetype on-the-fly
import { detectArchetype } from "@/packages/skills/skill-orchestrator-integration";

const archetype = companyContext.archetype || detectArchetype({
  userIntent,
  companyContext: { domain: companyContext.startupProfile?.domain },
});
```

---

## 📈 Expected Improvements

| Metric | Before | After | Improvement |
|--------|--------|-------|-------------|
| **Routing Accuracy** | Historical claim | Not measured currently | — |
| **Token Usage** | Historical estimate | No current baseline/result | — |
| **Context Relevance** | Medium | High | ++ |
| **Skills Available** | 10 | 25 | +150% |
| **Dead Code** | 15 skills | 0 | -100% |

---

## 🎯 Next Steps

1. ✅ **Week 1:** Migrate route.ts + test routing
2. ✅ **Week 2:** Add CompanyContext enrichment
3. ✅ **Week 3:** Update UI to show relevant skills
4. ✅ **Week 4:** Add workflow suggestions
5. ✅ **Week 5:** Monitor & optimize

---

## 📚 Additional Resources

- **Full Guide:** `SKILL_ORCHESTRATION_GUIDE.md`
- **Registry:** `skill-registry.ts`
- **Integration:** `skill-orchestrator-integration.ts`
- **Tests:** `__tests__/skill-orchestrator.test.ts`
- **Audit Report:** `audit/DEAD_SKILLS_REPORT.md`

---

**Questions? Issues?**  
Check the test suite or open an issue with logs from `formatRoutingTrace(routing)`.
