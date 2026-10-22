# وثيقة التصميم التقني — Professional AI Harness

---

## Overview

## نظرة عامة

**Professional AI Harness** هو التطور المعماري لمنصة Validation Copilot من تطبيق أحادي الغرض إلى **بيئة AI احترافية موسعة** قابلة للتمديد. التصميم يبني أفقياً فوق البنية القائمة (Runtime Loop، HERMAS، Supabase، Next.js 15) دون كسر أي من مكوناتها، ويفعّل ما كان موجوداً نظرياً ليصبح نشطاً ومُشغَّلاً.

### الفلسفة التصميمية

| المبدأ | التطبيق |
|---|---|
| **لا تكسر ما يعمل** | Validation Copilot الحالية تبقى Skill Pack #1 بدون تعديل |
| **فعّل ما هو موجود** | HERMAS موجود في الكود — نُفعّله كـ active orchestrator حقيقي |
| **وسّع Schema فقط** | إضافة جداول جديدة دون تعديل الجداول القائمة |
| **نفس الـ Stack** | Next.js 15 + Supabase + Gemini + Groq + Vercel — بدون استبدال |
| **deny-by-default** | كل صلاحية غير مُصرّح بها صراحةً = محظورة |

### التسلسل الهرمي للمكونات

```mermaid
graph TB
    User[المستخدم] --> HERMAS[HERMAS — Active Orchestrator]
    HERMAS --> Registry[Skill Pack Registry]
    HERMAS --> Continuity[Continuity Layer]
    HERMAS --> ApprovalGate[L3 Approval Gate]

    Registry --> Pack1[Pack #1: Validation Copilot]
    Registry --> Pack2[Pack #2: Business Health]
    Registry --> Pack3[Pack #3: Brand & Identity]
    Registry --> Pack4[Pack #4: Customer Communication]
    Registry --> PackN[Pack #N: Custom...]

    Pack1 --> RuntimeLoop[Runtime Loop\nRouter → Planner → Executor → Verifier]
    Pack2 --> RuntimeLoop
    Pack3 --> RuntimeLoop
    Pack4 --> RuntimeLoop

    RuntimeLoop --> Supabase[(Supabase\nPostgres + RLS)]
    HERMAS --> IntegrationHarness[Integration Harness\nWebhooks + API + CRM + MCP/A2A]
    HERMAS --> SelfImprovement[Self-Improvement Pipeline]

    Continuity --> pgvector[(pgvector\nEmbeddings)]
    Continuity --> Redis[(Upstash Redis\nShort-term)]
```

---

## Architecture

## المعمارية

### طبقات النظام

```mermaid
graph LR
    subgraph "Presentation Layer"
        UI[Next.js 15 Dashboard\nAR/EN + White-Label]
        PublicAPI[Public REST API\nOpenAPI 3.0]
        WebhookListener[Webhook Endpoints]
    end

    subgraph "Orchestration Layer"
        HERMAS_Core[HERMAS Core\nRouter + Dispatcher + Health Monitor]
        PackRegistry[Skill Pack Registry\nHot-discovery 30s]
        ContinuityLayer[Continuity Layer\nShort-term + Long-term Memory]
    end

    subgraph "Execution Layer"
        RuntimeLoop_[Runtime Loop\nGroq Router → Gemini Planner → TS Executor → Gemini Verifier]
        SandboxManager[Sandbox Manager\nPack Isolation]
        ApprovalGateManager[Approval Gate\nL3 Human-in-Loop]
    end

    subgraph "Persistence Layer"
        Supabase_[Supabase Postgres\nRLS Multi-Tenant]
        pgvector_[(pgvector\nEmbeddings)]
        Redis_[Upstash Redis\nRate-limit + Short-term]
    end

    subgraph "Integration Layer"
        WebhookEngine[Webhook Engine\nat-least-once + backoff]
        CRMConnectors[CRM Connectors\nHubSpot/Salesforce/Pipedrive]
        SlackConnector[Slack Connector]
        MCPServer[MCP Server]
        A2AProtocol[A2A Protocol Handler]
    end

    UI --> HERMAS_Core
    PublicAPI --> HERMAS_Core
    HERMAS_Core --> PackRegistry
    HERMAS_Core --> ContinuityLayer
    HERMAS_Core --> RuntimeLoop_
    HERMAS_Core --> ApprovalGateManager
    RuntimeLoop_ --> SandboxManager
    HERMAS_Core --> Supabase_
    ContinuityLayer --> pgvector_
    ContinuityLayer --> Redis_
    HERMAS_Core --> WebhookEngine
    WebhookEngine --> CRMConnectors
    WebhookEngine --> SlackConnector
    PublicAPI --> MCPServer
    PublicAPI --> A2AProtocol
```

### تدفق الطلب الموحد (Unified Request Flow)

```mermaid
sequenceDiagram
    actor User
    participant HERMAS
    participant Registry
    participant Continuity
    participant Pack
    participant RuntimeLoop
    participant Verifier
    participant DB

    User->>HERMAS: طلب (AR/EN)
    HERMAS->>Continuity: تحميل 10 نقاط سياق ذات صلة
    Continuity-->>HERMAS: context points
    HERMAS->>Registry: تصنيف النية → تحديد Pack المناسبة
    Registry-->>HERMAS: Pack ID + playbook path

    alt طلب L3
        HERMAS->>User: طلب موافقة L3
        User->>HERMAS: موافقة صريحة
    end

    HERMAS->>Pack: تفويض مع context (≤2 ثانية)
    Pack->>RuntimeLoop: تشغيل باستخدام playbook الـ Pack فقط
    RuntimeLoop->>Verifier: التحقق من النتيجة
    Verifier-->>RuntimeLoop: نتيجة موثوقة
    RuntimeLoop-->>Pack: النتيجة
    Pack-->>HERMAS: الناتج الموحد
    HERMAS->>DB: تسجيل trace_event + audit_trail
    HERMAS->>Continuity: تحديث الذاكرة طويلة الأمد
    HERMAS-->>User: رد موحد
```

### استراتيجية التحول من Runtime Loop الحالي إلى HERMAS

التغيير الجوهري هو إدراج HERMAS كطبقة تنسيق بين المستخدم وـ `route.ts` الحالي، دون كسر أي وظيفة قائمة:

```
[الحالة الحالية]
POST /api/agent → route.ts → Router (Groq) → Planner (Gemini) → Executor → Verifier → Output

[الحالة الجديدة]
POST /api/agent → HERMAS Orchestrator → يُحدد Pack المناسبة → يُحمّل playbook Pack فقط
                                       → route.ts (مُعدَّل طفيف) → Router → Planner → Executor → Verifier → Output
                                       → HERMAS يجمع النتيجة → يُحدّث Continuity → يُسجّل audit_trail
```

**التعديل الوحيد على route.ts:** إضافة معامل `packPlaybookPath` لتحديد الـ playbook المراد تحميله، بدلاً من التحميل الثابت الحالي. كل الباقي يبقى كما هو.

---

## Components and Interfaces

## المكونات والواجهات

### 1. HERMAS Active Orchestrator

**الملف:** `apps/web/src/lib/hermas/orchestrator.ts`

```typescript
interface HERMASOrchestrator {
  // نقطة الدخول الوحيدة لكل التفاعلات
  dispatch(request: UserRequest): Promise<OrchestratorResponse>;

  // تفويض إلى Pack محددة خلال 2 ثانية
  delegateToPack(packId: string, context: PackContext): Promise<PackResult>;

  // تسلسل تفويضات متعددة خلال 10 ثوانٍ
  sequentialDelegate(packs: string[], context: PackContext): Promise<PackResult[]>;

  // مراقبة صحة الـ Packs (يراقب trace_events كل 60 ثانية)
  monitorHealth(): void;

  // طلب موافقة L3
  requestL3Approval(action: L3Action): Promise<ApprovalResult>;

  // تحديد أولوية رسائل متزامنة (L3 أولاً)
  prioritizeMessages(messages: PendingMessage[]): PendingMessage[];
}

interface UserRequest {
  workspaceId: string;
  userId: string;
  content: string;
  locale: 'ar' | 'en';
  sessionId: string;
  maxCostUsd?: number;   // حد الميزانية للطلب
}

interface OrchestratorResponse {
  content: string;
  packUsed: string[];
  autonomyLevel: 'L0' | 'L1' | 'L2' | 'L3';
  traceEventId: string;
  pendingApprovals?: L3ApprovalRequest[];
}

// الحدود الصارمة — invariants غير قابلة للانتهاك
const HERMAS_HARD_LIMITS = {
  DELEGATION_TIMEOUT_MS: 2000,       // تفويض Pack واحدة
  MULTI_PACK_TIMEOUT_MS: 10000,      // تفويض متعدد
  DISPATCH_FAILURE_TIMEOUT_MS: 5000, // فشل كامل
  BUDGET_WARNING_THRESHOLD: 0.80,    // 80% من الحد
  VERIFIER_REJECTION_THRESHOLD: 0.20 // 20% rejection rate
} as const;
```

### 2. Skill Pack Registry

**الملف:** `apps/web/src/lib/registry/skill-pack-registry.ts`

```typescript
interface SkillPackRegistry {
  // اكتشاف تلقائي كل 30 ثانية (fs.watch + interval fallback)
  startHotDiscovery(): void;

  // تسجيل Pack جديدة من manifest.json
  register(manifestPath: string): Promise<RegisterResult>;

  // تحميل playbook Pack محددة (isolating context — لا packs أخرى)
  loadPlaybook(packId: string): Promise<string>;

  // قائمة Packs لـ Workspace محدد
  listForWorkspace(workspaceId: string): Promise<PackSummary[]>;

  // التحقق من توافق النسخة
  validateVersion(manifest: SkillPackManifest): ValidationResult;
}

// عقد Skill Pack الموحد (Skill Pack Contract)
interface SkillPackManifest {
  id: string;                    // معرف فريد kebab-case
  name: string;                  // اسم قابل للعرض
  version: string;               // semver مثل "1.0.0"
  apiVersion: string;            // نسخة Runtime API المدعومة مثل "2.3"
  description: string;
  capabilities: string[];        // قائمة النوايا المدعومة (intent identifiers)
  requiredTools: string[];       // الأدوات الإلزامية
  autonomyLevel: 'L0'|'L1'|'L2'|'L3';
  locale: ('ar'|'en')[];
  author: string;
}

interface RegisterResult {
  success: boolean;
  packId?: string;
  error?: {
    code: 'VERSION_MISMATCH' | 'INVALID_MANIFEST' | 'MISSING_REQUIRED_FIELD' | 'DUPLICATE_ID';
    message: string;
    details: unknown;
  };
}
```

**بنية مجلد Skill Pack (Skill Pack Contract):**
```
packages/skill-packs/{pack-id}/
├── manifest.json                ← عقد Pack (SkillPackManifest) — إلزامي
├── playbooks/
│   ├── main.md                  ← Playbook الرئيسي — إلزامي
│   └── {skill-name}.md          ← Playbook لكل مهارة — اختياري
├── tools/
│   └── {tool-name}.ts           ← أدوات مخصصة للـ Pack — اختياري
├── evidence-model.json          ← نموذج الأدلة المطلوبة — إلزامي
└── acceptance-criteria.json     ← معايير القبول للتحقق الذاتي — إلزامي
```

**مثال manifest.json لـ Validation Copilot Pack:**
```json
{
  "id": "validation-copilot",
  "name": "Validation Copilot",
  "version": "1.0.0",
  "apiVersion": "2.3",
  "description": "AI co-founder for startup idea validation",
  "capabilities": [
    "startup_validation", "assumption_mapping", "market_research",
    "icp_targeting", "experiment_design", "survey_design",
    "response_analysis", "decision_memo"
  ],
  "requiredTools": ["grounded_search", "stats", "save_artifact"],
  "autonomyLevel": "L2",
  "locale": ["ar", "en"],
  "author": "Validation Copilot Core Team"
}
```

### 3. Continuity Layer

**الملف:** `apps/web/src/lib/continuity/continuity-layer.ts`

```typescript
interface ContinuityLayer {
  // ذاكرة قصيرة الأمد (Redis — نطاق الجلسة)
  sessionMemory: {
    set(sessionId: string, key: string, value: unknown): Promise<void>;
    get(sessionId: string, key: string): Promise<unknown>;
    clear(sessionId: string): Promise<void>;
  };

  // ذاكرة طويلة الأمد (pgvector — نطاق Workspace)
  workspaceMemory: {
    store(workspaceId: string, content: string, metadata: MemoryMetadata): Promise<void>;
    retrieve(workspaceId: string, query: string, limit?: number): Promise<MemoryPoint[]>;
    forget(workspaceId: string, filter: ForgetFilter): Promise<void>;
    countPoints(workspaceId: string): Promise<number>;
  };

  // تحميل 10 نقاط سياق ذات صلة عند بدء الجلسة (cosine similarity)
  loadSessionContext(workspaceId: string, intent: string): Promise<MemoryPoint[]>;
}

interface MemoryPoint {
  id: string;
  workspaceId: string;
  content: string;
  embedding: number[];            // pgvector embedding — 768 بُعداً
  metadata: MemoryMetadata;
  createdAt: Date;
  expiresAt?: Date;
}

interface MemoryMetadata {
  type: 'decision' | 'assumption' | 'experiment' | 'context' | 'summary';
  sourcePackId?: string;
  startupId?: string;
  priority: 'low' | 'medium' | 'high';
  tags: string[];
}

interface ForgetFilter {
  startupId?: string;
  tags?: string[];
  before?: Date;
  // soft delete أولاً → hard delete بعد 24 ساعة (cron job)
}
```

**قرار Embedding Model:** نستخدم `text-embedding-004` من Google (768 بُعداً) عبر Gemini SDK الموجود بالفعل. هذا يتجنب إضافة مزوّد جديد.

### 4. Professional Workspace Manager

**الملف:** `apps/web/src/lib/workspace/workspace-manager.ts`

```typescript
// مصفوفة الصلاحيات الكاملة (deny-by-default)
type WorkspaceRole = 'owner' | 'admin' | 'manager' | 'member' | 'viewer';
type WorkspaceAction =
  | 'workspace:delete' | 'workspace:billing' | 'workspace:settings'
  | 'members:manage' | 'members:invite' | 'teams:manage' | 'teams:view'
  | 'usage:limits:set' | 'usage:view'
  | 'packs:enable' | 'packs:disable' | 'packs:custom:add'
  | 'sessions:create' | 'sessions:view'
  | 'audit:view' | 'audit:export'
  | 'reports:view' | 'reports:export';

const PERMISSION_MATRIX: Record<WorkspaceRole, WorkspaceAction[]> = {
  owner: [
    'workspace:delete', 'workspace:billing', 'workspace:settings',
    'members:manage', 'members:invite', 'teams:manage', 'teams:view',
    'usage:limits:set', 'usage:view', 'packs:enable', 'packs:disable',
    'packs:custom:add', 'sessions:create', 'sessions:view',
    'audit:view', 'audit:export', 'reports:view', 'reports:export'
  ],
  admin: [
    'workspace:billing', 'workspace:settings', 'members:manage',
    'members:invite', 'teams:manage', 'teams:view', 'usage:limits:set',
    'usage:view', 'packs:enable', 'packs:disable', 'sessions:create',
    'sessions:view', 'audit:view', 'audit:export', 'reports:view', 'reports:export'
  ],
  manager: [
    'teams:manage', 'teams:view', 'usage:limits:set', 'usage:view',
    'sessions:create', 'sessions:view', 'reports:view'
  ],
  member: ['sessions:create', 'sessions:view'],
  viewer: ['sessions:view', 'reports:view'],
};

interface WorkspaceManager {
  // التحقق من الصلاحية في أقل من 100ms
  // القرار: مخزَّن في جدول workspace_permission_cache في Redis لتسريع الوصول
  checkPermission(userId: string, workspaceId: string, action: WorkspaceAction): Promise<boolean>;

  // إبطال جلسات عضو محذوف خلال 60 ثانية عبر Supabase Auth Admin API
  revokeUserSessions(userId: string, workspaceId: string): Promise<void>;

  // تقرير SLA أسبوعي
  generateSLAReport(workspaceId: string, period: DateRange): Promise<SLAReport>;

  // إحصاءات الاستخدام
  getUsageStats(workspaceId: string, period: DateRange): Promise<UsageStats>;
}

interface SLAReport {
  workspaceId: string;
  period: DateRange;
  avgAgentResponseMs: number;
  taskSuccessRate: number;         // مهام أكملت Executor + Verifier بدون خطأ
  verifierRejectionRate: number;
  totalCostUsd: number;
  packBreakdown: PackUsageSummary[];
}
```

### 5. Integration Harness

**الملف:** `apps/web/src/lib/integration/integration-harness.ts`

```typescript
interface IntegrationHarness {
  // Webhooks
  webhooks: {
    subscribe(workspaceId: string, eventType: string, endpointUrl: string): Promise<WebhookSubscription>;
    dispatch(event: HarnessEvent): Promise<void>;          // at-least-once delivery
    retryWithBackoff(deliveryId: string): Promise<void>;   // exponential backoff 5x
  };

  // Public API
  api: {
    createSession(workspaceId: string, request: SessionRequest): Promise<Session>;
    getTaskResult(sessionId: string, taskId: string): Promise<TaskResult>;
    managePacks(workspaceId: string, operation: PackOperation): Promise<void>;
  };

  // CRM Connectors (connectors جاهزة)
  crm: {
    hubspot: CRMConnector;
    salesforce: CRMConnector;
    pipedrive: CRMConnector;
  };

  // MCP Server
  mcp: MCPServer;

  // A2A Protocol
  a2a: A2AProtocolHandler;
}

interface WebhookDeliveryPolicy {
  maxRetries: 5;
  initialDelayMs: 1000;
  backoffMultiplier: 2;          // 1s → 2s → 4s → 8s → 16s
  maxWindowMs: 86400000;         // 24 ساعة
  deliveryGuarantee: 'at-least-once';
}

// أحداث Webhook المدعومة
type HarnessEventType =
  | 'decision:created'
  | 'health:alert'
  | 'experiment:completed'
  | 'l3:approval:required'
  | 'pack:error'
  | 'budget:threshold:reached'
  | 'weekly:summary:ready';
```

### 6. Self-Improvement Pipeline

**الملف:** `apps/web/src/lib/improvement/self-improvement-pipeline.ts`

```typescript
interface SelfImprovementPipeline {
  // تسجيل إشارة تفاعل (بعد كل task)
  recordSignal(signal: ImprovementSignal): Promise<void>;

  // تسجيل تقييم سلبي (👎) — بدون محتوى المحادثة
  recordNegativeFeedback(sessionId: string, context: FeedbackContext): Promise<void>;

  // تحليل أسبوعي (cron job — يوم الأحد منتصف الليل)
  runWeeklyAnalysis(workspaceId: string): Promise<WeeklyReport>;

  // مقارنة الأداء أسبوعياً (يُخطر عند انخفاض > 10%)
  comparePerformance(packId: string, currentWeek: DateRange, prevWeek: DateRange): Promise<PerformanceDiff>;

  // تطبيق تحديث تلقائي — يتحقق من acceptance-criteria.json أولاً
  applyAutoUpdate(packId: string, update: PlaybookUpdate): Promise<UpdateResult>;

  // التراجع إلى نسخة سابقة
  rollback(packId: string, targetVersion: string): Promise<void>;
}

interface ImprovementSignal {
  id: string;
  workspaceId: string;
  packId: string;
  toolName: string;
  sessionId: string;
  outcome: 'success' | 'failure' | 'partial';
  userRating?: 'positive' | 'negative';
  verifierAccepted: boolean;
  latencyMs: number;
  costUsd: number;
  createdAt: Date;
  // ملاحظة أمنية: محتوى المحادثة لا يُخزَّن — فقط البيانات الوصفية
}
```

### 7. White-Label System

**الملف:** `apps/web/src/lib/white-label/tenant-customization.ts`

```typescript
interface TenantCustomization {
  tenantId: string;              // = workspace_id
  platformName: string;
  logoUrl?: string;
  primaryColor: string;          // HEX مثل "#0F172A"
  secondaryColor: string;        // HEX
  subdomain?: string;            // مثل "acme.platform.app"
  locale: 'ar' | 'en' | 'both';
  enabledPacks: string[];        // قائمة Pack IDs المُفعَّلة
  customPacks: string[];         // Pack IDs مخصصة لهذا Tenant
  dataRetentionMonths: number;   // 6–84 (6 أشهر – 7 سنوات)
  stagingWorkspaceId?: string;
}

interface TenantManager {
  getCustomization(tenantId: string): Promise<TenantCustomization>;
  updateCustomization(tenantId: string, update: Partial<TenantCustomization>): Promise<void>;
  enablePack(tenantId: string, packId: string): Promise<void>;
  disablePack(tenantId: string, packId: string): Promise<void>;
  addCustomPack(tenantId: string, pack: CustomPackDraft): Promise<string>;
  createStagingWorkspace(tenantId: string): Promise<string>;
  // إخطار جميع المستأجرين قبل 48 ساعة من تحديث Pack أساسية
  notifyPackUpdate(packId: string, updateNote: string, effectiveAt: Date): Promise<void>;
}

---

### 8. Skill Packs 2–4

**الملفات:** `packages/skill-packs/business-health/`, `packages/skill-packs/brand-identity/`, `packages/skill-packs/customer-communication/`

كل Pack يتبع عقد Skill Pack الموحد (manifest.json + playbooks/ + tools/ + evidence-model.json + acceptance-criteria.json):

**Business Health Pack** (`business-health`):
- القدرات: `startup_health_score`, `revenue_projection`, `burn_rate_analysis`, `runway_calculation`
- الأدلة المطلوبة: `decisions`، `evidence`، `assumptions` liés بـ `startup_id`
- مستوى الاستقلالية: L2 (يُقدِّر، لا يُنفِّذ نيابة عن المؤسس)

**Brand & Identity Pack** (`brand-identity`):
- القدرات: `brand_name_suggestion`, `positioning_statement`, `visual_identity_guide`
- الأدلة المطلوبة: `grounded_search` Ergebnisse، `competitor_analysis`
- الخاصية 21: يُقدِّم 3 خيارات متمايزة على الأقل؛ الخاصية 22: كل ادعاء تنافسي مصدره URL صالح

**Customer Communication Pack** (`customer-communication`):
- القدرات: `draft_customer_reply`, `tone_adjustment`, `policy_grounded_response`
- الأدلة المطلوبة: `founder_approved_messages`، `company_facts`
- الخاصية 23: كل معلومة في المسودة موجودة في المصادر المعتمدة؛ الخاصية 24: Style Match Score في [0, 100]

---

### 9. Compliance & Privacy

**الملفات:** `apps/web/src/lib/compliance/`, `apps/web/src/lib/privacy/`

**Apollo Hard Limit** (الخاصية 18):
- الكتابة لجدول `prospects` فقط من `prospect_search`؛ أي محاولة للكتابة إلى `leads` أو `messages` تُرفَض على مستوى قاعدة البيانات عبر RLS/trigger

**Consent Gate** (الخاصية 19):
- التحقق من `consent_given=true` في جدول `leads` قبل أي رسالة خارجية؛ رفض فوري بدون consent صريح

**Right to Erasure** (الخاصية 12):
- soft delete فوري (`deleted_at = now()`) على `continuity_memory`؛ hard delete بعد 24 ساعة عبر cron؛ تسجيل في `audit_trail`

**At-Rest Encryption** (المتطلب 6):
- تشفير جداول `leads`، `messages`، `prospects`، `improvement_signals` في حالة السكون

---

### 10. Wiring & Integration

**الملفات:** `apps/web/src/lib/hermas/`, `apps/web/src/lib/approval/`, `apps/web/src/lib/cron/`, `apps/web/src/app/api/assistant/`

**HERMAS Wiring:**
- `dispatch()` في `orchestrator.ts` يربط `Skill Pack Registry` + `Continuity Layer` + `Self-Improvement Pipeline`
- `delegateToPack()` يُنفِّذ التفويض خلال 2 ثانية (hard limit)
- `sequentialDelegate()` يُنفِّذ التفويض المتعدد خلال 10 ثوانٍ (hard limit)
- L3 Approval Gate: لا تنفيذ لأي إجراء L3 قبل موافقة المستخدم الصريحة المسجَّلة

**Cron Jobs (ستة مسارات):**
1. `proactive-insights` — رؤى استباقية دورية
2. `weekly-summary` — ملخص أسبوعي لكل Workspace
3. `weekly-analysis` — تحليل الأداء الأسبوعي للـ Packs
4. `data-retention-cleanup` — تنظيف البيانات حسب سياسة الاحتفاظ
5. `hard-delete-embeddings` — حذف فعّال للتضمينات المنتهية الصلاحية
6. `erasure-completion` — إتمام طلبات Right to Forget

**كل مسار cron يتحقق من سر المصادقة قبل تنفيذ أي عمل.**

**Assistant UI:** `route.ts` يُضيف معامل `packPlaybookPath` لتحديد الـ playbook المراد تحميله.

---

### 11. Delivery & Ops Readiness

**الملفات:** `apps/web/src/lib/release/`, `.github/workflows/`, `docs/runbook/`

**Release Manifest:** توثيق إصدار كل Skill Pack ومُعرِّفات digest للعناصر المبنية في كل نشر

**CI Pipeline:** فحص عقود Skill Packs + اختبارات الخصائص + مهام التقييم الذهبية + فحص أمني للاعتماديات قبل النشر

**Delivery Pipeline:** نشر Preview لكل طلب سحب؛ نشر إنتاج خلف بوابات pre-deploy و post-deploy؛ إمكانية التراجع إلى إصدار محدد خلال 15 دقيقة

**Environment Contract:** ملف `.env.example` محدَّث + سكربت تحقّق pre-deploy يفشل عند غياب أي متغير مطلوب + الأسرار في مخزن أسرار غير متبّع

**Health & Readiness:** نقاط صحة وجاهزية تتحقق من Dependencies (DB، Memory، Providers) مع تسجيل correlation_id وتتبّع أخطاء ومقاييس وتنبيهات

**Provider Registry:** دعم إضافة مزوّد/نموذج جديد دون تعديل core، مع تدوير المفاتيح والمهلات وسلسلة fallback وخريطة توجيه لكل النماذج

**Runbooks:** محدثة للنشر والتراجع وحالات الأعطال وانقطاع المزوّدين واستعادة DB وتجاوز الميزانية

**Production Readiness Gate:** تتحقق من اكتمال البنود 12.1–12.9 ولا تسمح بإطلاق الإنتاج قبلها

---

## Data Models

## نماذج البيانات

### الجداول الجديدة في قاعدة البيانات

**قاعدة العمل:** الجداول القائمة (`workspaces`, `workspace_members`, `workspace_invites`, `startups`, `assumptions`, `evidence`, `experiments`, `leads`, `messages`, `decisions`, `trace_events`) تبقى كما هي. نضيف الجداول التالية فقط:

#### جدول skill_packs
```sql
-- تسجيل Skill Packs المثبتة وحالتها (سجل مركزي)
create table if not exists skill_packs (
  id text primary key,                     -- kebab-case ID مثل 'validation-copilot'
  name text not null,
  version text not null,                   -- semver
  api_version text not null,              -- نسخة Runtime API المدعومة
  description text,
  capabilities jsonb not null default '[]',      -- قائمة intent identifiers
  required_tools jsonb not null default '[]',
  default_autonomy_level text not null
    check (default_autonomy_level in ('L0','L1','L2','L3')),
  supported_locales jsonb not null default '["ar","en"]',
  manifest_path text not null,            -- المسار النسبي لـ manifest.json
  status text not null default 'active'
    check (status in ('active','disabled','deprecated','error')),
  installed_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
```

#### جدول workspace_pack_settings
```sql
-- إعدادات Skill Packs لكل Workspace (تفعيل/تعطيل)
create table if not exists workspace_pack_settings (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  pack_id text not null references skill_packs(id) on delete cascade,
  enabled boolean not null default true,
  config jsonb not null default '{}',      -- إعدادات مخصصة لهذا Workspace
  enabled_by uuid references auth.users(id) on delete set null,
  enabled_at timestamptz not null default now(),
  unique (workspace_id, pack_id)
);
```

#### جداول الفرق الهرمية
```sql
-- الفرق الهرمية داخل Workspace
create table if not exists workspace_teams (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  name text not null,
  description text,
  parent_team_id uuid references workspace_teams(id) on delete set null,
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists workspace_team_members (
  team_id uuid not null references workspace_teams(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('lead','member')),
  added_at timestamptz not null default now(),
  primary key (team_id, user_id)
);
```

#### جدول audit_trail
```sql
-- سجل تدقيق كامل وغير قابل للتعديل (append-only)
create table if not exists audit_trail (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  actor_id uuid not null references auth.users(id) on delete cascade,
  action_type text not null,
    -- أمثلة: 'entity:create', 'entity:update', 'entity:delete'
    --        'tool:call', 'hermas:decision', 'l3:approval:requested',
    --        'l3:approval:granted', 'l3:approval:denied',
    --        'member:revoked', 'pack:enabled', 'pack:disabled'
  entity_type text,                        -- مثل 'startup', 'assumption', 'experiment'
  entity_id uuid,
  pack_id text references skill_packs(id) on delete set null,
  payload jsonb not null default '{}',     -- تفاصيل الإجراء — بدون بيانات حساسة
  ip_address inet,
  created_at timestamptz(3) not null default now()  -- دقة المللي-ثانية
  -- لا يوجد UPDATE أو DELETE policy — append-only
);

create index if not exists idx_audit_workspace_time
  on audit_trail(workspace_id, created_at desc);
create index if not exists idx_audit_actor
  on audit_trail(actor_id);
create index if not exists idx_audit_action_type
  on audit_trail(action_type);
```

#### جدول workspace_usage_limits
```sql
-- حدود الاستخدام لكل عضو أو فريق
create table if not exists workspace_usage_limits (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  scope_type text not null check (scope_type in ('member','team')),
  scope_id uuid not null,                  -- user_id أو team_id
  daily_cost_limit_usd numeric check (daily_cost_limit_usd > 0),
  daily_sessions_limit int check (daily_sessions_limit > 0),
  allowed_pack_ids jsonb default null,     -- null = كل الـ Packs المُفعَّلة للـ Workspace
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, scope_type, scope_id)
);
```

#### جدول continuity_memory
```sql
-- الذاكرة طويلة الأمد (Embeddings) — يتطلب pgvector
create extension if not exists vector;

create table if not exists continuity_memory (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  startup_id uuid references startups(id) on delete cascade,
  content text not null,
  embedding vector(768),                   -- Gemini text-embedding-004 (768 بُعداً)
  memory_type text not null
    check (memory_type in ('decision','assumption','experiment','context','summary')),
  source_pack_id text references skill_packs(id) on delete set null,
  priority text not null default 'medium'
    check (priority in ('low','medium','high')),
  tags text[] not null default '{}',
  expires_at timestamptz,
  deleted_at timestamptz,                  -- soft delete لـ Right to Forget
  created_at timestamptz not null default now()
);

create index if not exists idx_continuity_workspace
  on continuity_memory(workspace_id)
  where deleted_at is null;
create index if not exists idx_continuity_embedding
  on continuity_memory
  using ivfflat (embedding vector_cosine_ops)
  with (lists = 100);
create index if not exists idx_continuity_deleted
  on continuity_memory(deleted_at)
  where deleted_at is null;
```

#### جداول Webhooks
```sql
-- اشتراكات Webhooks لكل Workspace
create table if not exists webhook_subscriptions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  event_type text not null,
  endpoint_url text not null,
  secret_hash text not null,               -- HMAC-SHA256 secret مُشفَّر
  is_active boolean not null default true,
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists webhook_deliveries (
  id uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references webhook_subscriptions(id) on delete cascade,
  event_payload jsonb not null,
  attempt_count int not null default 0,
  last_attempt_at timestamptz,
  next_retry_at timestamptz,
  status text not null default 'pending'
    check (status in ('pending','delivered','failed','exhausted')),
  response_status_code int,
  created_at timestamptz not null default now()
);
```

#### جداول API Keys
```sql
-- مفاتيح API للعملاء الخارجيين
create table if not exists api_keys (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  name text not null,
  key_hash text not null unique,           -- bcrypt hash للمفتاح
  key_prefix text not null,               -- أول 8 حروف للعرض فقط
  scopes text[] not null default '{}',
  rate_limit_per_minute int not null default 100,
  last_used_at timestamptz,
  expires_at timestamptz,
  is_active boolean not null default true,
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists api_access_log (
  id uuid primary key default gen_random_uuid(),
  api_key_id uuid references api_keys(id) on delete set null,
  workspace_id uuid references workspaces(id) on delete cascade,
  client_identity text,
  endpoint text not null,
  method text not null,
  request_body_hash text,                  -- hash فقط — لا نص البيانات الحساسة
  response_status int,
  latency_ms int,
  created_at timestamptz not null default now()
);
```

#### جداول Self-Improvement
```sql
-- إشارات التحسين الذاتي (metadata فقط — لا محتوى محادثات)
create table if not exists improvement_signals (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  pack_id text references skill_packs(id) on delete set null,
  tool_name text,
  session_id text,
  outcome text not null check (outcome in ('success','failure','partial')),
  user_rating text check (user_rating in ('positive','negative')),
  verifier_accepted boolean not null,
  latency_ms int,
  cost_usd numeric,
  created_at timestamptz not null default now()
);

-- نسخ Playbooks للـ rollback
create table if not exists playbook_versions (
  id uuid primary key default gen_random_uuid(),
  pack_id text not null references skill_packs(id) on delete cascade,
  version text not null,
  content text not null,                   -- محتوى الـ playbook كاملاً
  change_source text not null
    check (change_source in ('manual','auto_improvement')),
  changed_by uuid references auth.users(id) on delete set null,
  acceptance_criteria_validated boolean not null default false,
  rollback_of uuid references playbook_versions(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (pack_id, version)
);
```

#### جدول White-Label
```sql
-- إعدادات White-Label لكل Tenant (علاقة 1:1 مع workspace)
create table if not exists tenant_customizations (
  workspace_id uuid primary key references workspaces(id) on delete cascade,
  platform_name text not null default 'Validation Copilot',
  logo_url text,
  primary_color text not null default '#0F172A',
  secondary_color text not null default '#3B82F6',
  subdomain text unique,                   -- مثل "acme" → acme.platform.app
  locale_preference text not null default 'both'
    check (locale_preference in ('ar','en','both')),
  data_retention_months int not null default 24
    check (data_retention_months between 6 and 84),
  staging_workspace_id uuid references workspaces(id) on delete set null,
  updated_at timestamptz not null default now()
);
```

#### تعديلات على workspace_members (إضافة الدور manager)
```sql
-- إضافة دور 'manager' إلى الـ check constraint الموجود
-- (تعديل وحيد مسموح به على الجداول القائمة)
alter table workspace_members
  drop constraint if exists workspace_members_role_check;

alter table workspace_members
  add constraint workspace_members_role_check
  check (role in ('owner','admin','manager','member','viewer'));
```

### العلاقات والقيود الجديدة

```mermaid
erDiagram
    workspaces ||--o{ workspace_pack_settings : "enables"
    workspaces ||--o{ workspace_teams : "contains"
    workspaces ||--o{ audit_trail : "records"
    workspaces ||--o{ continuity_memory : "stores"
    workspaces ||--o{ webhook_subscriptions : "subscribes"
    workspaces ||--o{ api_keys : "owns"
    workspaces ||--o{ improvement_signals : "generates"
    workspaces ||--|| tenant_customizations : "customizes"
    workspaces ||--o{ workspace_usage_limits : "limits"

    skill_packs ||--o{ workspace_pack_settings : "used in"
    skill_packs ||--o{ playbook_versions : "versioned as"
    skill_packs ||--o{ improvement_signals : "measured by"

    workspace_teams ||--o{ workspace_team_members : "has"
    workspace_teams ||--o{ workspace_usage_limits : "limited by"

    webhook_subscriptions ||--o{ webhook_deliveries : "delivers"
    api_keys ||--o{ api_access_log : "logs"
```

---

## Technology Decisions

## قرارات تقنية مع مبررات

### Q1: لماذا نبقى على Supabase بدلاً من قاعدة بيانات منفصلة للـ Embeddings؟

**القرار:** استخدام Supabase مع امتداد `pgvector` لتخزين Embeddings.

**المبررات:**
- pgvector مدعوم رسمياً في Supabase منذ 2023 وكافٍ لـ 1M+ vector في الـ plan الحالي
- يتجنب إضافة مزوّد جديد (Pinecone، Weaviate) ويحتفظ بنفس RLS وعزل البيانات
- Cosine similarity مدعوم عبر `<=>` operator مع IVFFlat index
- التسوية: عند التوسع إلى 10M+ vector، يمكن الانتقال لـ pgvector dedicated instance بدون تغيير API

### Q2: لماذا نستخدم `text-embedding-004` من Google لتوليد Embeddings؟

**القرار:** Gemini `text-embedding-004` بدلاً من OpenAI `text-embedding-3-small`.

**المبررات:**
- Gemini SDK موجود بالفعل في المشروع — لا إضافة مزوّد
- 768 بُعداً كافٍ لأغراض البحث الدلالي في هذا السياق
- التكلفة أقل من OpenAI embeddings على المدى البعيد (consolidated billing)
- التسوية: دقة بحث أقل قليلاً من `text-embedding-3-large` (1536 بُعداً) لكن كافية

### Q3: كيف نحقق Hot-Discovery لـ Skill Packs خلال 30 ثانية بدون restart؟

**القرار:** `fs.watch()` على مجلد `packages/skill-packs/` مع fallback `setInterval(30000)`.

**المبررات:**
- `fs.watch()` يكتشف التغييرات فورياً على معظم أنظمة التشغيل
- الـ `setInterval` fallback يضمن الاكتشاف حتى في بيئات cloud التي لا تدعم file events
- لا يتطلب process restart أو hot-reload كامل
- التسوية: في بيئة Vercel (serverless)، كل function invocation تقرأ الـ manifest من الذاكرة/DB — الـ hot-discovery يعمل عبر تحديث جدول `skill_packs` في Supabase بدلاً من الـ filesystem مباشرة

### Q4: لماذا نختار `fast-check` لاختبارات الخصائص؟

**القرار:** `fast-check` (TypeScript) بدلاً من مكتبات أخرى.

**المبررات:**
- TypeScript-native — يتكامل مع Vitest الموجود بدون إعداد إضافي
- يدعم shrinking (تبسيط counterexamples عند الفشل)
- `fc.assert()` يعمل مباشرة مع `test()` من Vitest
- npm downloads: 1M+/week — مكتبة ناضجة ومُصانة
- التسوية: لا تدعم بعض ميزات QuickCheck المتقدمة، لكن كافية للاستخدام المطلوب

### Q5: كيف نحقق Permission Check في أقل من 100ms؟

**القرار:** ثلاث طبقات متدرجة:
1. **طبقة أولى:** PERMISSION_MATRIX في ذاكرة التطبيق (0ms) للتحقق البنيوي
2. **طبقة ثانية:** Redis cache لـ `(userId, workspaceId)` مع TTL 5 دقائق (< 5ms)
3. **طبقة ثالثة:** Supabase DB query (fallback — 20-50ms)

**المبررات:**
- معظم الطلبات تُحسم في الطبقة الأولى (MATRIX check) دون شبكة
- Redis موجود بالفعل (Upstash) للـ rate-limiting — نستخدمه لـ permission caching
- عند تغيير دور عضو، تُبطَل الـ cache فوراً عبر Redis DEL

### Q6: كيف نُنفّذ at-least-once delivery لـ Webhooks بدون message queue خارجي؟

**القرار:** استخدام جدول `webhook_deliveries` في Supabase كـ persistent queue مع cron job.

**المبررات:**
- لا يحتاج لإضافة RabbitMQ/SQS/Kafka (حفاظ على Stack)
- Supabase pg_cron (أو Vercel cron) يُشغّل retry worker كل دقيقة
- exponential backoff محسوب من `attempt_count` و `initial_delay_ms`
- idempotency_key في الـ payload يمنع التكرار على جانب المستقبِل
- التسوية: لا يدعم exactly-once، لكن المتطلب هو at-least-once فقط

### Q7: ما بروتوكول الاتصال بين Skill Packs وـ HERMAS؟

**القرار:** In-process function calls (TypeScript module imports) — لا microservices.

**المبررات:**
- المشروع على Vercel (serverless) — لا containers مستقلة
- في-process communication أسرع بكثير من HTTP (تفي بحد 2 ثانية)
- Sandbox isolation يتحقق عبر try/catch isolation لا process isolation
- التسوية: عند التوسع لـ pack runtime منفصل، يمكن الانتقال لـ HTTP/gRPC بتغيير `delegateToPack()` فقط

### Q8: كيف نُطبّق عزل بيانات Tenant مع pgvector؟

**القرار:** RLS policy على `continuity_memory` تتحقق من `workspace_id` مثل باقي الجداول.

```sql
-- RLS على continuity_memory
alter table continuity_memory enable row level security;

create policy "tenant_isolation_continuity"
  on continuity_memory
  for all
  to authenticated
  using (
    workspace_id in (
      select workspace_id from workspace_members
      where user_id = (select auth.uid())
    )
  );
```

**المبررات:**
- نفس نمط RLS المستخدم في باقي الجداول — لا استثناء للـ vector data
- يمنع أي استعلام عبر pg_vector من إرجاع بيانات Tenant آخر حتى لو تشابهت الـ vectors

---

### Q9: كيف نُحقّق Execution Budget per Task ($0.50، 20 Tool Call، 90s)؟

**القرار:** حدود صارمة في Executor تُطبق عبر middleware على كل طلب: تكلفة متراكمة، عداد tool calls، ومؤقت 90 ثانية. عند بلوغ أي حد يتم إيقاف التنفيذ وإرجاع استجابة parcial مع trace يوضحسبب الإيقاف.

**المبررات:**
- ي Prevent استنفاد الميزانية على طلب واحد
- العداد والموقت يُفحصان قبل كل استدعاء أداة جديد
- التسوية: قد يُقطع طلب معقد قبل اكتماله، لكن هذا أفضل من تكلفة غير محدودة

---

### Q10: كيف نُدير Key Rotation للمزوّدين (Gemini، Groq) بدون إيقاف الخدمة؟

**القرار:** قائمة مفاتيح لكل مزوّد (`GEMINI_API_KEYS`، `GROQ_API_KEYS`) مع round-robin عند استخدام المفتاح، وتتبع أخطاء 401/429 لتعطيل المفتاح مؤقتاً والانتقال للتالي. يتمتجديد المفاتيح عبر متغيرات البيئة بدون redeploy.

**المبررات:**
- لا انقطاع في الخدمة عند انتهاء صلاحية مفتاح واحد
- التوزيع التلقائي للحمل على المفاتيح المتاحة
- دعم مزودي جدد بإضافة قائمة مفاتيح جديدة في التكوين

---

### Q11: كيف نُضمن أن Self-Improvement Pipeline لا يُعدِّل playbooks بدون قبول من Acceptance Criteria؟

**القرار:** أي تحديث مقترح يُقارن مع `acceptance-criteria.json` لنفس الـ Pack قبل التطبيق. عند وجود تعارض: رفض فوري + إنشاء سجل في `playbook_versions` مع `acceptance_criteria_validated: false` + إخطار للمراجعة اليدوية.

**المبررات:**
- يمنع تدهور الجودة عبر تحديثات تلقائية غير مدروسة
- مراجعة بشرية إلزامية عند التعارض مع معايير القبول المعتمدة
- سجل كامل لكل تحديث مقترح ومُرفض

---

### Q12: كيف نُحقّق Observability לטווח طويل مع Correlation ID وتتبّع أخطاء موزّع؟

**القرار:** كل طلب يحصل على `correlation_id` فريد يُمرَّر عبر جميع الطبقات (HERMAS → Pack → Executor → Verifier → Output). تُسجَّل مقاييس، تنبيهات، وتتبّع أخطاء مرتبط بـ `correlation_id` في `trace_events` و`audit_trail`. نقاط صحة وجاهزية تتحقق من Dependencies (DB، Memory، Providers).

**المبررات:**
- تتبع طلب واحد عبر جميع المكونات لتشخيص الأخطاء بسرعة
- مقاييس संग集ة لمراقبة الأداء وتجاوز الميزانية
- تنبيهات تلقائية عند تجاوز عتبات الخطأ أو التأخير

---

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — a formal statement about what the system should always do regardless of inputs.*

*الخاصية هي سلوك يجب أن يصدق على كل حالات التنفيذ الصالحة للنظام — بيان رسمي عما يجب أن يفعله النظام دائماً بغض النظر عن المدخلات.*

---

### Property 1: عزل context الـ Playbook

*لأي* طلب تفويض من HERMAS إلى Skill Pack معينة، يجب أن سياق التنفيذ المُمرَّر إلى Runtime Loop يحتوي على playbook تلك الـ Pack **فقط** — ولا يحتوي على نص أي playbook من Packs أخرى.

**Validates: Requirements 1.3**

---

### Property 2: قبول ورفض Manifests وفق التوافق

*لأي* ملف manifest.json، إذا كانت قيمة `apiVersion` فيه متوافقة مع Runtime API الحالية فيجب أن Registry يقبله، وإذا لم تكن متوافقة فيجب رفضه وتسجيل سبب الرفض — ولا يحدث قبول صامت لـ manifest غير متوافق ولا رفض صامت لـ manifest صحيح.

**Validates: Requirements 1.1, 1.4**

---

### Property 3: L3 Approval Gate صارم

*لأي* إجراء يصدر من أي مصدر بمستوى L3، يجب أن HERMAS يعرض طلب الموافقة على المستخدم قبل التنفيذ — ولا يُنفَّذ الإجراء بأي حال قبل الحصول على موافقة صريحة مُسجَّلة.

**Validates: Requirements 2.5, 2.9, 10.3**

---

### Property 4: ثبات حد Verifier

*لأي* حالة تشغيل وأي تسلسل من الأحداث، يجب أن HERMAS لا يستطيع إلغاء رفض Verifier — يبقى رفض Verifier نهائياً بغض النظر عن أي عامل آخر.

**Validates: Requirements 2.9**

---

### Property 5: مصفوفة الصلاحيات deny-by-default

*لأي* زوج (دور مستخدم، إجراء)، يجب أن نتيجة التحقق من الصلاحية تتوافق تماماً مع PERMISSION_MATRIX المُحددة — وأي إجراء غير مُدرج صراحةً لدور معين يُرفض دائماً (deny-by-default).

**Validates: Requirements 3.1, 3.11**

---

### Property 6: اكتمال Audit Trail

*لأي* نشاط يقع في النظام (إنشاء كيان، استدعاء أداة، قرار HERMAS، طلب L3)، يجب أن يُسجَّل في جدول audit_trail مع timestamp بدقة المللي-ثانية ومعرف المستخدم المنفذ — ولا يُغفل أي نشاط ضمن أنواع action_type المُعرَّفة.

**Validates: Requirements 3.3**

---

### Property 7: إشعار عند بلوغ عتبة 80%

*لأي* قيمة استخدام (تكلفة جلسة، تكلفة Workspace) تبلغ 80% أو أكثر من الحد المحدد، يجب أن النظام يُرسل إشعاراً للمسؤول المناسب — ولا يُغفل أي تجاوز لهذه العتبة.

**Validates: Requirements 2.8, 3.7**

---

### Property 8: تسلسل Exponential Backoff لـ Webhooks

*لأي* تسلسل فشل في توصيل webhook، يجب أن التأخيرات بين المحاولات تتبع التسلسل الأسي (1000ms → 2000ms → 4000ms → 8000ms → 16000ms) بدقة، وأن عدد المحاولات لا يتجاوز 5 ولا يقل عن عدد الإخفاقات الفعلية.

**Validates: Requirements 4.2**

---

### Property 9: بوابة المصادقة لكل طلب API خارجي

*لأي* استدعاء للـ Public API، يجب التحقق من مصادقة العميل (API key أو OAuth 2.0) قبل معالجة الطلب وتطبيق rate limiting — ولا يُعالَج أي طلب بدون credentials صالحة.

**Validates: Requirements 4.8, 4.9**

---

### Property 10: تسجيل كامل لـ API calls الخارجية

*لأي* استدعاء خارجي للـ Public API، يجب تسجيل هوية العميل، الـ endpoint، زمن الاستجابة، والنتيجة في api_access_log — دون تخزين قيم البيانات الحساسة بنص صريح (يُخزَّن hash فقط).

**Validates: Requirements 4.9, 4.10**

---

### Property 11: استمرارية الذاكرة (Continuity Round-Trip)

*لأي* نقطة سياق مُخزَّنة في Continuity_Layer (الذاكرة طويلة الأمد)، يجب أن استرجاعها في جلسة مستقبلية يُعيد المحتوى الأصلي نفسه، وأن `loadSessionContext` تُعيد دائماً عدداً من النقاط لا يتجاوز min(10, N) حيث N هو إجمالي نقاط السياق المتاحة.

**Validates: Requirements 5.1, 5.2, 5.8**

---

### Property 12: تنفيذ Right to Forget

*لأي* طلب "نسيان" مشروع أو معلومة، يجب أن:
(أ) soft delete يُطبَّق فوراً على جميع Embeddings المرتبطة
(ب) الاسترجاع بعد soft delete لا يُعيد أي بيانات ذات صلة
(ج) عملية الحذف مُسجَّلة في Audit_Trail

**Validates: Requirements 5.9, 11.3**

---

### Property 13: تسجيل كل إشارات التحسين مع حماية الخصوصية

*لأي* تفاعل ينتهي في النظام، يجب أن improvement_signals يحتوي على سجل يشمل pack_id وtool_name والنتيجة وverifier_accepted — ودون تخزين محتوى المحادثة نفسها في أي حقل من الجدول.

**Validates: Requirements 6.1, 6.3**

---

### Property 14: حماية Acceptance Criteria من التحديثات التلقائية

*لأي* تحديث تلقائي مقترح على playbook Skill Pack، يجب مقارنته مع acceptance-criteria.json المعتمدة — إذا وُجد تعارض يُرفض التحديث تلقائياً ويُرسَل طلب مراجعة يدوية، وإذا لم يوجد تعارض يُقبَل.

**Validates: Requirements 6.7**

---

### Property 15: دقة Rollback إلى نسخة محددة

*لأي* عملية rollback إلى نسخة سابقة محددة من playbook، يجب أن محتوى playbook بعد الـ rollback يطابق تماماً محتوى تلك النسخة في جدول playbook_versions — دون فقدان أي حرف.

**Validates: Requirements 6.8**

---

### Property 16: عزل بيانات Tenant الكامل

*لأي* استعلام من مستخدم ينتمي لـ Workspace A، يجب أن النتيجة لا تحتوي أبداً على صفوف تنتمي لـ Workspace B — RLS يُطبَّق على كل جدول جديد وكل عملية (SELECT / INSERT / UPDATE / DELETE).

**Validates: Requirements 7.7, 11.1**

---

### Property 17: نطاق Data Retention Policy

*لأي* قيمة يُراد ضبطها لـ data_retention_months في tenant_customizations، إذا كانت القيمة في النطاق [6, 84] يجب قبولها، وإذا كانت خارج النطاق يجب رفضها مع رسالة خطأ واضحة.

**Validates: Requirements 11.2**

---

### Property 18: حد Apollo الصارم

*لأي* عملية prospect_search، يجب أن الكتابة تذهب إلى جدول prospects فقط — وأي محاولة للكتابة إلى جدولَي leads أو messages (سواء من كود التطبيق أو من أي Skill Pack) تُرفض على مستوى قاعدة البيانات.

**Validates: Requirements 11.4**

---

### Property 19: بوابة Consent قبل إرسال أي رسالة

*لأي* محاولة إرسال رسالة خارجية لـ lead، يجب التحقق من وجود consent_given=true في جدول leads — وأي محاولة إرسال لـ lead بدون consent صريح تُرفض فوراً.

**Validates: Requirements 11.5**

---

### Property 20: Business Health Pack — أرقام موثوقة فقط

*لأي* تقرير صحة أعمال يُولَّد، يجب أن كل قيمة عددية فيه تمتلك `source_reference` يُشير إلى مصدر بيانات متصل — ولا تُنتَج أرقام مُقدَّرة أو مُستنتجة بدون مصدر موثوق مرتبط.

**Validates: Requirements 8.1, 8.4**

---

### Property 21: Brand Pack — تعدد الخيارات دائماً

*لأي* طلب توصية علامة تجارية (اسم، موضع تسويقي)، يجب أن الناتج يحتوي على 3 خيارات متمايزة على الأقل كل منها بتفسير — ولا يُقدَّم خيار واحد مُغلق أبداً.

**Validates: Requirements 9.1, 9.3**

---

### Property 22: Brand Pack — مصادر مُبرهنة لكل ادعاء تنافسي

*لأي* توصية تخص التمايز عن المنافسين تُنتجها Brand Pack، يجب أن تحتوي على مصدر URL صالح من grounded_search — ولا تُقدَّم ادعاءات تنافسية بدون source_url.

**Validates: Requirements 9.2**

---

### Property 23: Customer Communication Pack — اتساق مع المصادر المعتمدة

*لأي* مسودة رد عميل تُنتجها Customer Communication Pack، يجب أن كل معلومة فيها موجودة في رسائل المؤسس المعتمدة أو الحقائق المعتمدة — وأي معلومة غير موجودة في هذه المصادر تُبرَز للمستخدم قبل الإرسال.

**Validates: Requirements 10.1, 10.2**

---

### Property 24: Style Match Score في النطاق الصحيح

*لأي* رد عميل مُنتَج بواسطة Customer Communication Pack، يجب أن Style Match Score يقع في النطاق [0, 100] — ولا تُعاد قيمة خارج هذا النطاق أبداً.

**Validates: Requirements 10.4**

---

### Property 25: أولوية الرسائل وفق مستوى الاستقلالية

*لأي* قائمة من الرسائل المتزامنة بمستويات استقلالية مختلفة، يجب أن ترتيب معالجة HERMAS يتبع L3 > L2 > L1 > L0 — ولا يُعالَج طلب ذو أولوية أدنى قبل الانتهاء من طلب ذي أولوية أعلى في نفس القائمة.

**Validates: Requirements 2.6**

---

### Property 26: تكلفة Executor capped لكل طلب

*لأي* طلب يُنفَّذه Executor، يجب ألا تتجاوز التكلفة الإجمالية `$0.50`، وعدد tool calls `20`، والمدة `90` ثانية — وإذا بلغ أي حد يُوقف التنفيذ ويُرجع استجابة parcial مع trace يوضح سبب الإيقاف، دون تجاوز أي من الحدود regardless of input.

**Validates: Requirements 2.4, 2.7**

---

### Property 27: Key Rotation للمزوّدين بدون انقطاع

*لأي* استدعاء لمزوّد LLM (Gemini، Groq)، إذا rejezt المفتاحurrent بخطأ 401 أو 429، يجب أن النظام يُعيد المحاولة تلقائياً بالمفتاح التالي في قائمة المفاتيح، دون إيقاف الخدمة وبدون كشف المفاتيح في السجلات أو الاستجابات.

**Validates: Requirements 2.4, 4.9**

---

### Property 28: Self-Improvement محمي بـ Acceptance Criteria

*لأي* تحديث تلقائي مقترح على playbook Skill Pack، يجب مقارنته مع `acceptance-criteria.json` المعتمدة — إذا وُجد تعارض يُرفض التحديث تلقائياً ويُرسَل طلب مراجعة يدوية، ولا يُنفَّذ أي تحديث يتعارض مع معايير القبول.

**Validates: Requirements 6.7**

---

### Property 29: Observability مع Correlation ID

*لأي* طلب يمر عبر نظام HERMAS، يجب أن يُرفَق بـ `correlation_id` فريد يُمرَّر عبر جميع الطبقات (Pack، Executor، Verifier، Output) ويُسجَّل في `trace_events` و`audit_trail` — ولا يُग्रह任何 طلب بدون correlation_id قابل للتتبع.

**Validates: Requirements 3.3, 4.9**

---

### Property 30: Production Readiness Gate

*لأي* نشر للإنتاج، يجب أن تتحقق Production Readiness Gate من اكتمال جميع بنود المتطلب 12 (12.1–12.10) — ولا يُسمح بإطلاق الإنتاج قبل اكتمال كل بند وتسجيل نتيجة البوابة في السجل.

**Validates: Requirements 12.10**

---

## Error Handling

## معالجة الأخطاء

### تصنيف الأخطاء وردود الفعل

| نوع الخطأ | السياق | رد فعل HERMAS | التسجيل |
|---|---|---|---|
| **فشل تفويض Pack** | لا Pack تُطابق النية | إخطار المستخدم + عرض Packs المتاحة | `trace_events` |
| **تجاوز مهلة التفويض (>5s)** | Pack لا تستجيب | إخطار + تسجيل حدث فشل | `trace_events` |
| **رفض Verifier** | مطالبة غير مدعومة | حذف المطالبة + رد منقى | `trace_events` |
| **تجاوز حد الميزانية (80%)** | تكلفة عالية | طلب موافقة المستخدم | `trace_events` + `audit_trail` |
| **فشل webhook** | endpoint خارجي لا يستجيب | exponential backoff 5x → exhausted | `webhook_deliveries` |
| **API غير مُصادق** | مفتاح مجهول | رفض 401 فوري | `api_access_log` |
| **Rate limit مُتجاوز** | > 100 req/min | رفض 429 مع Retry-After | `api_access_log` |
| **Pack version conflict** | manifest غير متوافق | رفض التسجيل + تسجيل الخطأ | سجل النظام |
| **Sandbox خطأ** | خطأ في Pack A | عزل + إخطار + Pack B تستمر | `trace_events` |
| **Auto-update يتعارض مع AC** | دورة تحسين ذاتي | رفض + طلب مراجعة يدوية | `playbook_versions` |
| **Embedding retrieval فارغ** | لا context ذو صلة | بدء الجلسة بدون context + إخطار | `trace_events` |
| **Verifier rejection rate > 20%** | نافذة 10 دقائق | تسجيل تنبيه + إخطار مستخدم الجلسة | `trace_events` |

### الحالات الحدية الحرجة

**حالة 1: HERMAS لا يستطيع التفويض**
```
النية → لا Pack مطابقة
→ HERMAS يُخطر المستخدم بالنطاق المدعوم + قائمة Packs المتاحة للتثبيت
→ لا تجاوز صامت، لا محاولة تخمين أو تعيين Pack عشوائية
→ تسجيل في trace_events: {event_type: 'hermas:no_pack_match', intent: '...'}
```

**حالة 2: Multi-Pack request يتجاوز 10 ثوانٍ**
```
Pack الأولى تكتمل (8s) → Pack الثانية تأخذ > 2s إضافية
→ HERMAS يُعيد نتيجة Pack الأولى مع تنبيه "الجزء الثاني من الطلب لم يكتمل"
→ تسجيل حدث timeout في trace_events
→ المستخدم يختار: انتظار أو إلغاء
```

**حالة 3: Verifier rejection rate > 20% في 10 دقائق**
```
HERMAS يسجل تنبيه في trace_events: {event_type: 'hermas:health_alert', pack_id, rejection_rate}
→ يُخطر مستخدم الجلسة المسؤول فوراً
→ لا إيقاف تلقائي للـ Pack (قرار المستخدم)
```

**حالة 4: طلب Right to Forget**
```
المستخدم يطلب حذف مشروع/معلومة
→ soft delete فوري: deleted_at = now() في continuity_memory
→ الاسترجاع لا يُعيد النتائج المحذوفة soft-deleted فوراً (index شرط: deleted_at is null)
→ cron job كل 24 ساعة: hard delete للصفوف التي مضى عليها > 24h من deleted_at
→ تسجيل في audit_trail: {action_type: 'data:erasure_requested', entity_type: 'continuity_memory'}
→ إرسال تأكيد خطي للمستخدم
```

**حالة 5: Auto-improvement يتعارض مع Acceptance Criteria**
```
Pipeline تقترح تحديث playbook.md
→ مقارنة التحديث مع acceptance-criteria.json لنفس الـ Pack
→ إذا وُجد تعارض: رفض فوري + إنشاء سجل في playbook_versions (change_source: 'auto_improvement', acceptance_criteria_validated: false)
→ إرسال إخطار للمسؤول لمراجعة يدوية
```

**حالة 6: Webhook endpoint لا يستجيب بعد 5 محاولات**
```
attempt 1 (0s) → fail
attempt 2 (1s) → fail
attempt 3 (3s) → fail
attempt 4 (7s) → fail
attempt 5 (15s) → fail
→ تحديث status = 'exhausted' في webhook_deliveries
→ إخطار workspace owner عبر البريد الإلكتروني
→ لا محاولات إضافية تلقائية (المستخدم يعيد تفعيل يدوياً)
```

---

## Testing Strategy

## استراتيجية الاختبار

### نهج الاختبار الثلاثي

الاستراتيجية تجمع ثلاثة أنواع تكميلية:

1. **اختبارات الخصائص (Property-Based Tests)** — للثوابت العالمية عبر آلاف المدخلات العشوائية
2. **اختبارات الأمثلة (Unit Tests)** — للسيناريوهات المحددة والحالات الحدية الحرجة
3. **اختبارات التكامل (Integration Tests)** — للمكونات الخارجية والبنية التحتية والـ timing

### إطار اختبار الخصائص

**مكتبة PBT المختارة:** [`fast-check`](https://github.com/dubzzz/fast-check) (TypeScript — متوافقة مع Vitest الموجود)

```bash
npm install --save-dev fast-check@^3.23.0
```

**مثال: الخاصية 5 — مصفوفة الصلاحيات deny-by-default**
```typescript
// Feature: professional-ai-harness, Property 5: Permission matrix deny-by-default
import * as fc from 'fast-check';
import { describe, test, expect } from 'vitest';
import { PERMISSION_MATRIX } from '@/lib/workspace/workspace-manager';
import type { WorkspaceRole, WorkspaceAction } from '@/lib/workspace/workspace-manager';

const ALL_ROLES: WorkspaceRole[] = ['owner', 'admin', 'manager', 'member', 'viewer'];
const ALL_ACTIONS: WorkspaceAction[] = [
  'workspace:delete', 'workspace:billing', 'workspace:settings',
  'members:manage', 'members:invite', 'teams:manage', 'teams:view',
  'usage:limits:set', 'usage:view', 'packs:enable', 'packs:disable',
  'packs:custom:add', 'sessions:create', 'sessions:view',
  'audit:view', 'audit:export', 'reports:view', 'reports:export'
];

describe('PERMISSION_MATRIX', () => {
  test('any (role, action) pair matches the matrix exactly', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...ALL_ROLES),
        fc.constantFrom(...ALL_ACTIONS),
        (role, action) => {
          const expected = PERMISSION_MATRIX[role].includes(action);
          const result = checkPermissionSync(role, action);
          return result === expected;
        }
      ),
      { numRuns: 500 }
    );
  });
});
```

**مثال: الخاصية 8 — تسلسل Exponential Backoff**
```typescript
// Feature: professional-ai-harness, Property 8: Exponential backoff sequence
import * as fc from 'fast-check';
import { computeRetryDelays } from '@/lib/integration/webhook-engine';

describe('Webhook Exponential Backoff', () => {
  test('retry delays follow exponential backoff pattern', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 5 }),  // عدد الإخفاقات
        (failCount) => {
          const delays = computeRetryDelays(failCount);
          const expected = [1000, 2000, 4000, 8000, 16000].slice(0, failCount);
          return JSON.stringify(delays) === JSON.stringify(expected);
        }
      ),
      { numRuns: 100 }
    );
  });
});
```

**مثال: الخاصية 17 — نطاق Data Retention**
```typescript
// Feature: professional-ai-harness, Property 17: Data retention range validation
import * as fc from 'fast-check';
import { validateRetentionMonths } from '@/lib/white-label/tenant-customization';

describe('Data Retention Policy', () => {
  test('accepts values in [6, 84] and rejects values outside', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -100, max: 200 }),
        (months) => {
          const result = validateRetentionMonths(months);
          const inRange = months >= 6 && months <= 84;
          return result.valid === inRange;
        }
      ),
      { numRuns: 300 }
    );
  });
});
```

### تكوين اختبارات الخصائص

| الخاصية | عدد التكرارات | الأولوية |
|---|---|---|
| 1 - عزل context الـ Playbook | 200 | حرجة |
| 2 - قبول/رفض Manifests | 200 | عالية |
| 3 - L3 Approval Gate | 300 | حرجة |
| 4 - ثبات Verifier | 300 | حرجة |
| 5 - مصفوفة الصلاحيات | 500 | حرجة |
| 6 - اكتمال Audit Trail | 200 | عالية |
| 7 - إشعار عتبة 80% | 200 | متوسطة |
| 8 - Webhook Backoff | 100 | متوسطة |
| 9 & 10 - API Auth + Logging | 200 | عالية |
| 11 - Continuity Round-Trip | 200 | عالية |
| 12 - Right to Forget | 100 | حرجة |
| 13 - Improvement Signals | 200 | متوسطة |
| 14 - Auto-Update Protection | 200 | عالية |
| 15 - Rollback دقة | 200 | عالية |
| 16 - Tenant Isolation | 500 | حرجة |
| 17 - Retention Range | 300 | متوسطة |
| 18 - Apollo Hard Limit | 300 | حرجة |
| 19 - Consent Gate | 300 | حرجة |
| 20 - Business Health Sourcing | 200 | عالية |
| 21 - Brand Pack Cardinality | 200 | متوسطة |
| 22 - Brand Pack Sources | 200 | متوسطة |
| 23 - CommPack Grounding | 200 | متوسطة |
| 24 - Style Score Range | 200 | متوسطة |
| 25 - Message Priority Order | 200 | عالية |

### علامة التوصيف (Tag Format)

```typescript
// Feature: professional-ai-harness, Property {N}: {نص الخاصية مختصراً}
```

### اختبارات التكامل الرئيسية

```
✓ hot-discovery: Pack جديدة تُكتشف في ≤ 30 ثانية
✓ delegation timing: single-pack في ≤ 2 ثانية
✓ multi-pack timing: في ≤ 10 ثوانٍ
✓ permission check: يكتمل في ≤ 100ms
✓ session revocation: إبطال الجلسات في ≤ 60 ثانية عند حذف عضو
✓ webhook delivery: توصيل + retry بعد فشل endpoint
✓ weekly SLA report: توليد صحيح مع جميع الحقول
✓ CRM connector (HubSpot): حفظ قرار تلقائي في CRM
✓ Slack notification: إرسال إشعار ناجح
✓ MCP tool invocation: استدعاء خارجي ناجح
✓ A2A peer handshake: تحقق هوية + صلاحيات
✓ at-rest encryption: جداول leads/messages/prospects/improvement_signals مشفرة
✓ TLS 1.3: جميع الاتصالات الخارجية
✓ pgvector cosine search: نتائج صحيحة مع RLS
✓ Right to Erasure: hard delete يكتمل خلال 24 ساعة
```

### تغطية الاختبار المستهدفة

| الطبقة | نوع الاختبار | الهدف |
|---|---|---|
| Permission Matrix | Property | 100% |
| L3 Approval Gate | Property | 100% |
| Tenant Isolation (RLS) | Property | 100% |
| Apollo Hard Limit | Property | 100% |
| Consent Gate | Property | 100% |
| HERMAS Dispatch | Property + Integration | 90% |
| Continuity Layer | Property + Integration | 90% |
| Webhook Engine | Property + Integration | 85% |
| Audit Trail | Property | 90% |
| Self-Improvement Pipeline | Property + Unit | 85% |
| White-Label System | Unit + Integration | 80% |
| Business/Brand/CommPacks | Property + Unit | 85% |
