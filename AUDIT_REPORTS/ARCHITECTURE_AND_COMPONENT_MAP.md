# خريطة الهندسة والمكونات — منصة AI OS Validation Copilot

## 1. المكونات والمسؤوليات

### الطبقة العلوية (Presentation Layer)

| المكون | الموقع | المسؤولية |
|---|---|---|
| واجهة المستخدم متعددة اللغات | `apps/web/src/app/[locale]/` | صفحات الويب بالعربية والإنجليزية عبر next-intl |
| مكونات الإدارة | `apps/web/src/components/admin/` | جداول إدارة، تحليلات، إجراءات المحتوى، مجموعات العمل |
| مكونات عامة | `apps/web/src/components/` | AssistantFloatProvider, CompetitorTeardown, LanguageSwitcher, إلخ |
| تخطيط عام | `apps/web/src/layout.tsx`، `globals.css` | تخطيط التطبيق والأنماط العامة |

### طبقة واجهة برمجة التطبيقات (API Layer)

| المكون | الموقع | المسؤولية |
|---|---|---|
| حلقة الوكيل الأساسية | `apps/web/src/app/api/agent/route.ts` | Router→Planner→Executor→Verifier→Output+Trace |
| مصادقة | `apps/web/src/app/auth/callback` | استدعاءات المصادقة عبر Supabase |
| إدارة | `apps/web/src/app/api/admin/` | أدوات الإدارة والإشراف |
| مرافقة | `apps/web/src/app/api/companion/` | وظيفة المرافقة الشخصية |
| جدولة | `apps/web/src/app/api/cron/` | المهام المجدولة |
| تقارير | `apps/web/src/app/api/reports/` | إنشاء وتصدير التقارير |
| بحث | `apps/web/src/app/api/search/` | البحث في البيانات |
| شركات ناشئة | `apps/web/src/app/api/startups/` | إدارة بيانات الشركات الناشئة |
| استبيانات | `apps/web/src/app/api/surveys/` | إدارة الاستبيانات |
| مساحات عمل | `apps/web/src/app/api/workspace/` | إدارة مساحات العمل والأعضاء |

### طبقة المنطق التجاري (Business Logic Layer)

| المكون | الموقع | المسؤولية |
|---|---|---|
| HERMAS Orchester | `apps/web/src/lib/hermas/orchestrator.ts` | طبقة الإشراف على المهارات (اختيارية) |
| مصنف Groq | `apps/web/src/lib/hermas/groq-classifier.ts` | تصنيف نية المستخدم |
| بوابة الموافقة | `apps/web/src/lib/hermas/approval-gate.ts` | فحص الصلاحيات L3 |
| مدير العزل | `apps/web/src/lib/registry/sandbox-manager.ts` | عزل تنفيذ المهارات |
| سجل المهارات | `apps/web/src/lib/registry/skill-pack-registry.ts` | تسجيل واكتشاف المهارات |
| المرونة | `apps/web/src/lib/hermas/resilience.ts` | circuit breaker، المهلة |
| وقت التشغيل | `apps/web/src/lib/hermas/runtime.ts` | علم تفعيل HERMAS، single tone |
| المشرف | `apps/web/src/lib/hermas/supervisor.ts` | حدود الإرسال، регистр الأحداث |
| الأنواع | `apps/web/src/lib/hermas/types.ts` | تعريف أنواع HERMAS |
| التشغيل | `apps/web/src/lib/hermas/wiring.ts` | نقاط السياق، نشر الأحداث |
| الدليل التشاركي | `apps/web/src/lib/hermas/playbook.ts` | نطاق الطلب، تجميع التعليمات |
| family ledger | `apps/web/src/lib/agent/family-ledger.ts` | تتبع تكلفة عائلة الأدوات |
| أنواع أساسية | `apps/web/src/lib/types.ts` | تعريف الأنواع الأساسية (427 سطر) |
| أدوات مساعدة | `apps/web/src/lib/utils.ts` | دوال مساعدة،统计، التحقق من الأسئلة |
| التحقق | `apps/web/src/lib/validation.ts` | схامات التحقق من المدخلات (116 سطر) |

### طبقة تكامل الأدوات (Tools Integration Layer)

| المكون | الموقع | المسؤولية |
|---|---|---|
| حارس الأدوات | `packages/tools/tool-guard.ts` | قيود الأدوات، الميزانيات، العائلات |
| خصومات | `packages/tools/adversarial.ts` | اختبار الضغط والتحليل التنافسي |
| تحليل | `packages/tools/analysis.ts` | تحليل البيانات |
| حملة | `packages/tools/campaign.ts` | إدارة الحملات |
| جلب صفحة | `packages/tools/fetch_page.ts` | جلب صفحات الويب |
| بيانات السوق | `packages/tools/market-data.ts` | بيانات السوق الخارجية |
| خطط | `packages/tools/plans.ts` | إدارة الخطط |
| بحث العملاء المحتملين | `packages/tools/prospect_search.ts` | إيجاد العملاء المحتملين |
| تقارير | `packages/tools/reporting.ts` | إنشاء التقارير |
| حفظ artefactual | `packages/tools/save_artifact.ts` | حفظ artefactual |
| مخططات | `packages/tools/schemas.ts` | مخططات زود للأدوات |
| إحصائيات | `packages/tools/stats.ts` | دوال إحصائية |
| فهرس الأدوات | `packages/tools/index.ts` | تصدير جميع الأدوات |

### طبقة حزم المهارات (Skill Packs Layer)

| المكون | الموقع | المسؤولية |
|---|---|---|
| حزم المهارات | `packages/skills/*/playbook.md` | 16 حزمة مهارة مع تعليمات لعب |
| حزم مجمعة | `packages/skill-packs/*/` | 4 حزم مجمعة مع manifest ومقاييس القبول |

### طبقة البيانات (Data Layer)

| المكون | الموقع | المسؤولية |
|---|---|---|
| مخطط موحد | `packages/db/schema-unified.sql` | مخطط Supabase مع RLS (603 سطر) |
| ترحيلات | `supabase/migrations/` | 46 ملف ترحيل من 20240101 إلى 20261021 |
| ترحيل إداري | `packages/db/admin-migration.sql` | جداول الإدارة، سجل التدقيق، الإعدادات |
| عميل Supabase | `apps/web/src/lib/supabase/` | عميل الخادم والعميل |

### طبقة المنصات (Platform Layer)

| المكون | الموقع | المسؤولية |
|---|---|---|
| واجهة الإدارة | `packages/admin/` | أدوات إدارة المنصة |
| بذرة المسؤول | `scripts/seed-platform-admin.sql` | بذرة مسؤول المنصة |
| منصة التقييم | `eval/` | المهام الذهبية، منصة التشغيل، تقارير |

## 2. مداخل تنفيذ هامة (Entry Points)

| المدخل | الموقع | النوع |
|---|---|---|
| حلقة الوكيل | `POST /api/agent` | API Route — نقطة دخولcore loop |
| استدعاء المصادقة | `/api/auth/callback` | API Route — استدعاءات المصادقة |
| إدارة 시작 | `/api/admin/*` | API Route — أدوات الإدارة |
| companion | `/api/companion/*` | API Route — وظيفة المرافقة |
| تقارير | `/api/reports/*` | API Route — إنشاء التقارير |
| بحث | `/api/search/*` | API Route — البحث |
| شركات ناشئة | `/api/startups/*` | API Route — إدارة الشركات الناشئة |
| مساحات عمل | `/api/workspace/*` | API Route — إدارة مساحات العمل |
| واجهة المستخدم | `apps/web/src/app/[locale]/` | صفحات الويب |

## 3. علاقات التبعية

```
المستخدم (واجهة المستخدم)
    ↓
Next.js API Route (/agent)
    ↓
Router (Groq) ←─── classificaiton intent
    ↓
Planner (Gemini) ←─── planning steps
    ↓
Executor (TypeScript)
    ↓
    ├─ HERMAS (اختياري) ──→ Approval Gate ──→ Sandbox ──→ Skill Packs
    ├─ tool-guard ─────────→ External Tools (Exa, World Bank, إلخ)
    └─ Supabase Client ────→ Database (RLS enforced)
    ↓
Verifier (Gemini)
    ↓
Output + Trace (SSE broadcast)
    ↓
المستخدم
```

### تبعيات الطبقات
- **واجهة المستخدم** تعتمد على **API Routes** Next.js.
- **API Routes** تعتمد على **Supabase Client** و **HERMAS Orchester** (اختياري) و **tool-guard**.
- **HERMAS** تعتمد على **Skill Registry**, **Sandbox Manager**, **Approval Gate**, **Groq Classifier**.
- **tool-guard** تعتمد على **External Tools** (Exa, Apollo, إلخ).
- **Supabase Client** تعتمد على **Database Schema** مع RLS.

## 4. مسارات التنفيذ الحيوية (Critical Execution Paths)

### مسار 1: التحقق من فكرة شركة ناشئة (مسار رئيسي)

```
المستخدم يرسل فكرة
    ↓
Router Groq يصنف النية (يفتح أسئلة توضيح إذا كانت غامضة)
    ↓
Planner Gemini يخطط خطوات التحقق
    ↓
Executor ينفذ المهارات:
    ├─ افتراضات العمل (assumption-mapping)
    ├─ حجم السوق (icp-market-sizing, market-research)
    ├─ تصميم التجارب (experiment-design)
    ├─ بحث السوق (market-research)
    └─ مذكرات القرارات (decision-memo)
    ↓
تخزين في Supabase (startups, assumptions, evidence, experiments)
    ↓
Verifier Gemini يتحقق من المخرجات
    ↓
SSE يبث التقدم والنتيجة للعميل
    ↓
trace_events تُسجل أحداث التنفيذ
```

### مسار 2: إدارة مساحات العمل

```
المستخدم ينشئ مساحة عمل
    ↓
Supabase Auth يصادق المستخدم
    ↓
handle_new_user ينشئ مساحة عمل شخصية تلقائيًا
    ↓
المستخدم يدعو أعضاء عبر workspace_invites
    ↓
RLS يفصل بيانات كل مساحة عمل
```

### مسار 3: إنشاء التقارير

```
المستخدم يطلب تقريرًا
    ↓
API Route /reports يستدعي reporting tool
    ↓
tool-guard يتحقق من quota family (reports)
    ↓
يتم إنشاء التقرير وحفظه عبر save_artifact
    ↓
يتم إرجاع رابط التقرير للعميل
```

## 5. الحالة المشتركة والاستمرارية (Shared State and Persistence)

### جداول قاعدة البيانات الرئيسية

| الجدول | الغرض | RLS | العلاقات |
|---|---|---|---|
| workspaces | مساحات العمل | نعم | تحتوي على members, invites |
| workspace_members | أعضاء مساحات العمل | نعم | تشير إلى workspaces, users |
| workspace_invites | دعوات مساحات العمل | نعم | تشير إلى workspaces |
| startups | الشركات الناشئة | نعم | تشير إلى workspaces |
| assumptions | افتراضات العمل | نعم | تشير إلى startups |
| evidence | الأدلة والدعم | نعم | تشير إلى startups |
| experiences | التجارب | نعم | تشير إلى startups |
| leads | العملاء المحتملون | نعم | تشير إلى startups |
| messages | الرسائل | نعم | تشير إلى startups, workspaces |
| decisions | القرارات | نعم | تشير إلى startups |
| trace_events | أحداث التتبع | نعم | تشير إلى startups (NOT NULL) |
| prospects | العملاء المحتملين الخارجيون | نعم | مستقلة |

### دوال خاصة (private.*)
- دوال SECURITY DEFINER مع `search_path=''` لمنع حقن SQL عبر مسار البحث.
- REVOKE EXECUTE FROM anon/authenticated، grant إلى authenticated+service_role.

## 6. التكاملات الخارجية (External Integrations)

| التكامل | الغرض | نقطة الاتصال |
|---|---|---|
| Groq | تصنيف النية (Router) | API خارجي |
| Gemini | التخطيط والتحقق (Planner, Verifier) | API خارجي |
| Exa | بحث grounded | API خارجي |
| World Bank / FRED | بيانات اقتصادية لحجم السوق | API خارجي |
| Apollo / Snov | إيجاد العملاء المحتملين | API خارجي |
| Supabase | قاعدة البيانات والمصادقة | API خارجي |
| Upstash Redis | قيود المعدل | API خارجي (fallback memory في التطوير) |
| Vercel | الاستضافة والنشر | منصة خارجية |

## 7. حدود الثقة (Trust Boundaries)

| الحد | الوصف | وسائل الحماية |
|---|---|---|
| عميل ↔ واجهة ويب | طلبات HTTP من المتصفح | next-intl، Supabase Auth |
| واجهة ويب ↔ Supabase | استعلامات قاعدة البيانات | RLS على جميع الجداول |
| وكيل ↔ نماذج LLM | طلبات مع محتوى مستخدم | `<untrusted>` tags، sanitizeForPrompt |
| وكيل ↔ أدوات خارجية | استدعاءات API خارجية | tool-guard مع حدود العائلات والميزانيات |
| وكيل ↔ قاعدة بيانات | كتابة trace_events، startups | RLS، client بديل service-role |
| HERMAS/Pack ↔ التنفيذ | استدعاء حزم المهارة | Approval Gate (L3)، Sandbox Manager |

## 8. واجهات وعقود هامة (Important Interfaces and Contracts)

### واجهة core loop
- **المدخل**: POST `/api/agent` مع فكرة شركة ناشئة (نص).
- **المخرج**: SSE Events مع التقدم والنتيجة، جدول trace_events.
- **العقد**: budget $0.50/مهمة، 20 استدعاء أداة، 90 ثانية مهلة.

### واجهة tool-guard
- **الدالة**: checkFamilyQuota(family, cost) → {allowed: boolean}
- **الدالة**: checkAgentToolBudget(family, cost) → يرفع استثناء إذا تجاوز الميزانية.
- **العقد**: fail-closed للquota، رسالة ثابتة لتجاوز الميزانية.

### واجهة HERMAS Approval Gate
- **الدالة**: executeApprovedL3Action(requested, granted, audited, workspace, pack) → النتيجة.
- **العقد**: لا تنفيذ دون منحة مدققة في audit_trail، قرار المدقق نهائي.

### واجهة Supabase RLS
- **الجدول**: جميع الجداول مفعلة بها RLS.
- **السياسات**: SELECT/INSERT/UPDATE/DELETE مقسمة للمستخدمين المصادق عليهم.
- **الدوال الخاصة**: SECURITY DEFINER مع `search_path=''`.

## 9. الاختلافات الهندسية (Architectural Discrepancies)

| الاختلاف | الوصف | التأثير |
|---|---|---|
| HERMAS غير مربوطة | طبقة الإشراف موثقة كإجبارية ولكنها غير مستخدمة في route.ts | الحزم لا تُنفذ في الإنتاج |
| تكرار枚ارات |枚ارات في validation.ts مكررة من types.ts | خطر انحراف في التحقق |
| مهارات وصفية | العديد من المهارات هي نصوص playbook.md دون كود تنفيذي | المهارات ليست قابلة للتنفيذ الموثوق |
| دور service-role يتجاوز RLS | على trace_events | خطر تزوير السجلات |
| secret مكشوف | `.playwright-mcp` يحتوي على سر عميل Google | خطر أمني جسيم |

## 10. الحدود المقترحة للهندسة المستهدفة (Suggested Target Boundaries)

1. **فصل оркеستrazione عن التنفيذ**: ربط HERMAS كطبقة orquestration واضحة في route.ts.
2. **مصدر واحد للحقيقة**: استخراج枚ارات والنماذج من ملف مشترك بين types.ts و validation.ts.
3. **إدارة أسرار مركزية**: إزالة جميع الأسرار من ملفات التكوين، استخدام environment variables sécurisée.
4. **طبقة تصفية ثانية**: إضافة تصفية لمخرجات LLM قبل إرجاعها للعميل.
5. **قائمة بيضاء لعناوين URL**: منع SSRP عبر تحديد النطاقات المسموحة للأدوات الخارجية.
6. **توقيع الحزم**: إضافة التحقق من integrity لحزم المهارة المحملة ديناميكيًا.

---

*تم إعداد هذا التقرير بلغة العربية حسب مواصفات مراجعة الوكيل الذكي (writing-block.md). جميع معرفات المصدر وأسماء الملفات محفوظة بالشكل الأصلي.*
