# Implementation Plan: Professional AI Harness

## Overview

يُحوّل هذا التطبيق منصة Validation Copilot إلى بيئة AI احترافية موسعة عبر عدة طبقات متسلسلة:

1. **قاعدة البيانات** — إضافة جميع الجداول الجديدة مع RLS وsecurity policies
2. **Skill Pack Architecture** — Registry + Contract + Hot-Discovery + Sandbox
3. **HERMAS Active Orchestrator** — نقطة الدخول الموحدة مع Dispatch + Continuity + L3 Gate
4. **Professional Workspace** — Permission Matrix + Audit Trail + Teams + Usage Limits
5. **Integration Harness** — Webhooks + Public API + CRM + MCP/A2A
6. **Continuity Layer** — Short-term (Redis) + Long-term (pgvector) Memory
7. **Self-Improvement Pipeline** — Signal Recording + Weekly Analysis + Rollback
8. **White-Label System** — Tenant Customization + Staging Workspace
9. **Skill Packs 2–4** — Business Health + Brand & Identity + Customer Communication
10. **Compliance & Privacy** — Apollo Limit + Consent Gate + Erasure + Encryption
11. **Wiring & Integration** — HERMAS + Approval Gate + Self-Improvement + Cron Jobs + Assistant UI
12. **Delivery & Ops Readiness** — Release Control + Harness CI + Deployment + Scheduler + Observability + Runbooks

كل مرحلة تبني على السابقة وتُوصَّل بالنهاية في مرحلة التكامل (Phase 11 — Wiring & Integration)، ثم تُراجَع جاهزيتها للنشر والتشغيل في مرحلة التسليم وجاهزية التشغيل (Phase 12 — Delivery & Ops Readiness).

---

## Tasks

---

### Phase 1 — Database Foundation

- [x] 1. إنشاء migrations قاعدة البيانات الجديدة
  - [x] 1.1 إنشاء ملف migration للجداول الأساسية للـ Skill Pack Registry
    - أنشئ `supabase/migrations/YYYYMMDD_skill_packs_registry.sql`
    - أضف جدول `skill_packs` بكل الأعمدة والـ constraints الموثقة في التصميم
    - أضف جدول `workspace_pack_settings` مع unique constraint على `(workspace_id, pack_id)`
    - طبّق `alter table workspace_members` لإضافة دور `manager` إلى الـ check constraint
    - _Requirements: 1.1, 1.6, 3.1_

  - [x] 1.2 إنشاء ملف migration لجداول الفريق والتدقيق والحدود
    - أنشئ `supabase/migrations/YYYYMMDD_teams_audit_limits.sql`
    - أضف جداول `workspace_teams` و`workspace_team_members`
    - أضف جدول `audit_trail` مع الـ indexes المطلوبة (`idx_audit_workspace_time`, `idx_audit_actor`, `idx_audit_action_type`)
    - أضف جدول `workspace_usage_limits`
    - _Requirements: 3.3, 3.4, 3.6, 3.9_

  - [x] 1.3 إنشاء ملف migration لـ Continuity Layer (pgvector)
    - أنشئ `supabase/migrations/YYYYMMDD_continuity_memory.sql`
    - فعّل extension `vector` باستخدام `create extension if not exists vector`
    - أضف جدول `continuity_memory` مع `embedding vector(768)` وجميع الـ indexes
    - أضف IVFFlat index على embedding باستخدام `vector_cosine_ops` مع `lists = 100`
    - _Requirements: 5.1, 5.8, 5.9_

  - [x] 1.4 إنشاء ملف migration لـ Webhooks وـ API Keys والـ Self-Improvement
    - أنشئ `supabase/migrations/YYYYMMDD_integrations_improvement.sql`
    - أضف جداول `webhook_subscriptions` و`webhook_deliveries`
    - أضف جداول `api_keys` و`api_access_log`
    - أضف جداول `improvement_signals` و`playbook_versions`
    - _Requirements: 4.1, 4.2, 4.8, 4.9, 6.1, 6.8_

  - [x] 1.5 إنشاء ملف migration لـ White-Label وـ Tenant Customizations
    - أنشئ `supabase/migrations/YYYYMMDD_white_label.sql`
    - أضف جدول `tenant_customizations` مع check constraints لـ `data_retention_months` والـ `locale_preference`
    - _Requirements: 7.1, 7.7, 11.2_

  - [x] 1.6 تطبيق RLS policies على جميع الجداول الجديدة
    - أنشئ `supabase/migrations/YYYYMMDD_rls_policies.sql`
    - طبّق `enable row level security` وأضف `tenant_isolation` policy لكل جدول جديد باستخدام نمط `workspace_id in (select workspace_id from workspace_members where user_id = auth.uid())`
    - أضف Apollo hard-limit policy على `prospects`: `INSERT` مسموح، `UPDATE`/`DELETE` على `leads` و`messages` من `prospect_search` context = مرفوض
    - _Requirements: 7.7, 11.1, 11.4_

  - [x]* 1.7 كتابة property test لعزل بيانات Tenant (Property 16)
    - **Property 16: Tenant data isolation — RLS prevents cross-workspace data leakage**
    - **Validates: Requirements 7.7, 11.1**
    - استخدم `fast-check` لتوليد `workspaceId` عشوائية والتحقق من أن استعلام من Workspace A لا يُعيد صفوفاً من Workspace B
    - _Requirements: 7.7, 11.1_

  - [x]* 1.8 كتابة property test لـ Data Retention Range (Property 17)
    - **Property 17: Data retention months must fall within [6, 84]**
    - **Validates: Requirements 11.2**
    - اختبر دالة `validateRetentionMonths` بقيم عشوائية في النطاق [-100, 200]
    - _Requirements: 11.2_

---

### Phase 2 — Skill Pack Architecture

- [x] 2. بناء Skill Pack Contract والـ Registry
  - [x] 2.1 تعريف TypeScript types وـ interfaces للـ Skill Pack Contract
    - أنشئ `apps/web/src/lib/registry/types.ts`
    - عرّف `SkillPackManifest`, `RegisterResult`, `PackSummary`, `ValidationResult` بالكامل حسب التصميم
    - عرّف ثوابت `SUPPORTED_API_VERSION` و`PACK_STATUS` enums
    - _Requirements: 1.1, 1.4_

  - [x] 2.2 تنفيذ `SkillPackRegistry` مع Hot-Discovery
    - أنشئ `apps/web/src/lib/registry/skill-pack-registry.ts`
    - نفّذ `register(manifestPath)` مع validation كاملة (version check + required fields)
    - نفّذ `startHotDiscovery()` باستخدام `fs.watch()` مع `setInterval(30000)` كـ fallback — في بيئة Vercel serverless استخدم Supabase `skill_packs` table كـ source of truth
    - نفّذ `loadPlaybook(packId)` بحيث تُعيد محتوى `playbooks/main.md` لتلك الـ Pack فقط
    - نفّذ `listForWorkspace(workspaceId)` وـ `validateVersion(manifest)`
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.6_

  - [x] 2.3 كتابة property test لعزل context الـ Playbook (Property 1)
    - **Property 1: Playbook context isolation — only the requested pack's playbook is loaded**
    - **Validates: Requirements 1.3**
    - استخدم `fast-check` لتوليد `packId` عشوائية والتحقق من أن `loadPlaybook` لا تحتوي نصياً على محتوى Packs أخرى
    - _Requirements: 1.3_

  - [x] 2.4 كتابة property test لقبول/رفض Manifests (Property 2)
    - **Property 2: Manifest acceptance/rejection based on apiVersion compatibility**
    - **Validates: Requirements 1.1, 1.4**
    - استخدم `fast-check` لتوليد manifests بـ `apiVersion` عشوائية، تحقق أن compatible versions مقبولة و incompatible مرفوضة بـ `VERSION_MISMATCH` code
    - _Requirements: 1.1, 1.4_

  - [x] 2.5 إنشاء Sandbox Manager لعزل أخطاء الـ Packs
    - أنشئ `apps/web/src/lib/registry/sandbox-manager.ts`
    - نفّذ `executePack(packId, fn)` يلف تنفيذ كل Pack في `try/catch` مع timeout guard
    - تأكد أن خطأ Pack A لا يُوقف تنفيذ Pack B — أرجع `{success: false, error}` بدلاً من throw
    - _Requirements: 1.5_

  - [x] 2.6 إنشاء بنية Skill Pack الأساسية لـ Validation Copilot (Pack #1)
    - أنشئ `packages/skill-packs/validation-copilot/manifest.json` بالقيم الموثقة في التصميم
    - أنشئ `packages/skill-packs/validation-copilot/evidence-model.json` وـ `acceptance-criteria.json` (placeholder)
    - تأكد أن `playbooks/main.md` موجود وهو الـ system prompt الحالي للـ Validation Copilot
    - _Requirements: 1.1, 1.8_

  - [x] 2.7 إنشاء هيكل Skill Packs الثلاثة الإضافية (Business Health, Brand, CommPack)
    - أنشئ هيكل المجلدات والـ `manifest.json` وـ `acceptance-criteria.json` لكل من:
      - `packages/skill-packs/business-health/`
      - `packages/skill-packs/brand-identity/`
      - `packages/skill-packs/customer-communication/`
    - حدد `capabilities`, `autonomyLevel`, `requiredTools` لكل واحدة حسب المتطلبات
    - _Requirements: 1.8, 8.1–8.5, 9.1–9.4, 10.1–10.4_

  - [x] 2.8 Checkpoint — التحقق من تسجيل الـ Registry
    - تأكد أن `startHotDiscovery()` تكتشف Packs جديدة خلال 30 ثانية
    - تأكد أن `loadPlaybook` لكل Pack تُعيد محتوى playbook تلك الـ Pack حصراً
    - Ensure all tests pass, ask the user if questions arise.

---

### Phase 3 — HERMAS Active Orchestrator

- [x] 3. تنفيذ HERMAS كـ Active Orchestrator
  - [x] 3.1 تعريف interfaces وـ constants الـ HERMAS
    - أنشئ `apps/web/src/lib/hermas/types.ts`
    - عرّف `UserRequest`, `OrchestratorResponse`, `PackContext`, `PackResult`, `L3Action`, `ApprovalResult`, `PendingMessage`
    - عرّف `HERMAS_HARD_LIMITS` كـ `const` object بقيم التصميم (2000ms, 10000ms, 5000ms, 0.80, 0.20)
    - _Requirements: 2.1, 2.2, 2.3, 2.8, 2.9_

  - [x] 3.2 تنفيذ `dispatch()` مع Intent Classification
    - أنشئ `apps/web/src/lib/hermas/orchestrator.ts`
    - نفّذ `dispatch(request)` كـ single entry point — يصنف النية عبر Groq ثم يُحدد Pack المناسبة عبر `PackRegistry.listForWorkspace()` ومطابقة `capabilities`
    - حد 2 ثانية لـ single-pack delegation باستخدام `Promise.race` مع timeout
    - حد 10 ثوانٍ لـ multi-pack delegation
    - عند عدم تطابق أي Pack، يُخطر المستخدم ويسجل `hermas:no_pack_match` في `trace_events`
    - عند تجاوز 5 ثوانٍ كليًا، يُخطر ويسجل `hermas:dispatch_timeout`
    - _Requirements: 2.1, 2.2, 2.3, 2.10, 2.11_

  - [x] 3.3 تنفيذ L3 Approval Gate
    - أنشئ `apps/web/src/lib/hermas/approval-gate.ts`
    - نفّذ `requestL3Approval(action)` يعرض طلب الموافقة بـ action description وـ pack name وـ autonomy level
    - لا يُنفَّذ أي إجراء L3 قبل الحصول على موافقة صريحة مُسجَّلة في `audit_trail`
    - نفّذ `prioritizeMessages(messages)` بترتيب L3 > L2 > L1 > L0
    - HERMAS لا يستطيع تجاوز L3 Gate أو إلغاء رفض Verifier — أضف guard في كل مسار تنفيذ
    - _Requirements: 2.5, 2.6, 2.9_

  - [x]* 3.4 كتابة property test لـ L3 Approval Gate (Property 3)
    - **Property 3: L3 Approval Gate is strict — no L3 action executes without explicit approval**
    - **Validates: Requirements 2.5, 2.9, 10.3**
    - استخدم `fast-check` لتوليد `L3Action` عشوائية والتحقق من أن `requestL3Approval` دائماً يُسجّل طلب الموافقة قبل أي تنفيذ
    - _Requirements: 2.5, 2.9, 10.3_

  - [x]* 3.5 كتابة property test لثبات رفض Verifier (Property 4)
    - **Property 4: Verifier rejection is final — HERMAS cannot override or bypass it**
    - **Validates: Requirements 2.9**
    - استخدم `fast-check` لتوليد سيناريوهات رفض وتأكد أن الحالة النهائية دائماً `rejected` بغض النظر عن أي حالة HERMAS
    - _Requirements: 2.9_

  - [x]* 3.6 كتابة property test لأولوية الرسائل (Property 25)
    - **Property 25: Message prioritization follows L3 > L2 > L1 > L0**
    - **Validates: Requirements 2.6**
    - استخدم `fast-check` لتوليد قوائم `PendingMessage` بمستويات استقلالية عشوائية، تحقق أن `prioritizeMessages` تُنتج ترتيباً تنازلياً بـ autonomy level دائماً
    - _Requirements: 2.6_

  - [x] 3.7 تنفيذ Health Monitor وـ Budget Alert
    - أضف `monitorHealth()` في `orchestrator.ts` — يُشغَّل كـ background interval كل 60 ثانية يراقب `trace_events` لمعدل رفض > 20% لكل Pack خلال 10 دقائق
    - نفّذ Budget Alert: عند الوصول إلى 80% من `max_cost_usd` يُخطر ويطلب موافقة
    - سجّل `hermas:health_alert` في `trace_events` عند تجاوز العتبة
    - _Requirements: 2.7, 2.8_

  - [x]* 3.8 كتابة property test لإشعار عتبة 80% (Property 7)
    - **Property 7: Budget and usage threshold alerts fire at ≥80% of limit**
    - **Validates: Requirements 2.8, 3.7**
    - استخدم `fast-check` لتوليد (current_cost, limit) values، تحقق أن alert يُرسَل عند current >= 0.8 * limit دائماً
    - _Requirements: 2.8, 3.7_

  - [x] 3.9 تعديل `route.ts` لقبول `packPlaybookPath`
    - عدّل `apps/web/src/app/api/agent/route.ts` بإضافة معامل اختياري `packPlaybookPath: string`
    - عند وجود `packPlaybookPath`، يُحمَّل هذا الـ playbook بدلاً من الـ playbook الثابت الحالي
    - تأكد من أن كل الوظائف القائمة تبقى تعمل عند غياب `packPlaybookPath`
    - _Requirements: 1.3, 2.1_

  - [x] 3.10 Checkpoint — التحقق من HERMAS Dispatch
    - تأكد أن dispatch single-pack يُكمَل في ≤ 2 ثانية
    - تأكد أن multi-pack يُكمَل في ≤ 10 ثوانٍ
    - تأكد أن L3 actions لا تُنفَّذ بدون موافقة
    - تأكد أن رفض Verifier لا يُلغى
    - Ensure all tests pass, ask the user if questions arise.

---

### Phase 4 — Professional Workspace

- [x] 4. بناء Professional Workspace Manager
  - [x] 4.1 تنفيذ Permission Matrix وـ `checkPermission`
    - أنشئ `apps/web/src/lib/workspace/workspace-manager.ts`
    - عرّف `PERMISSION_MATRIX` الكاملة كـ `Record<WorkspaceRole, WorkspaceAction[]>` حسب التصميم (5 أدوار، 18 إجراء)
    - نفّذ `checkPermission(userId, workspaceId, action)` بثلاث طبقات: in-memory MATRIX (0ms) → Redis cache بـ TTL 5 دقائق → Supabase fallback (< 100ms)
    - عند تغيير دور عضو، أبطل Redis cache فوراً عبر `DEL` command
    - _Requirements: 3.1, 3.2, 3.11_

  - [x]* 4.2 كتابة property test لمصفوفة الصلاحيات (Property 5)
    - **Property 5: Permission matrix is deny-by-default — unlisted (role, action) pairs are always denied**
    - **Validates: Requirements 3.1, 3.11**
    - استخدم `fast-check` مع `fc.constantFrom(...ALL_ROLES)` وـ `fc.constantFrom(...ALL_ACTIONS)` لـ 500 تكرار
    - تحقق أن كل زوج (role, action) يُعيد نفس قيمة `PERMISSION_MATRIX[role].includes(action)`
    - _Requirements: 3.1, 3.11_

  - [x] 4.3 تنفيذ Audit Trail Writer
    - أنشئ `apps/web/src/lib/workspace/audit-writer.ts`
    - نفّذ `writeAuditEvent(event: AuditEvent)` يكتب إلى `audit_trail` بـ timestamp بدقة المللي-ثانية
    - غطّ كل أنواع `action_type` المُعرَّفة في التصميم
    - نفّذ `queryAuditTrail(workspaceId, filters)` مع تصفية بالمستخدم والتاريخ والنوع
    - نفّذ `exportAuditTrail(workspaceId, filters, format: 'csv'|'json')`
    - تأكد من أنه لا توجد UPDATE أو DELETE operations على `audit_trail` في أي جزء من الكود
    - _Requirements: 3.3, 3.4_

  - [x]* 4.4 كتابة property test لاكتمال Audit Trail (Property 6)
    - **Property 6: All defined activity types are recorded in audit_trail with millisecond-precision timestamp**
    - **Validates: Requirements 3.3**
    - استخدم `fast-check` لتوليد `action_type` من القائمة المُعرَّفة، تحقق أن كل event يُسجَّل في `audit_trail` مع `created_at` وـ `actor_id`
    - _Requirements: 3.3_

  - [x] 4.5 تنفيذ Teams Manager وـ Usage Limits
    - أنشئ `apps/web/src/lib/workspace/teams-manager.ts`
    - نفّذ CRUD لـ `workspace_teams` و`workspace_team_members`
    - نفّذ `setUsageLimits(workspaceId, scopeType, scopeId, limits)` بـ daily cost/session limits
    - نفّذ `checkUsageLimits(workspaceId, userId)` يتحقق قبل كل جلسة من عدم تجاوز حدود العضو أو فريقه
    - _Requirements: 3.6, 3.9_

  - [x] 4.6 تنفيذ `revokeUserSessions` وـ Usage Dashboard
    - نفّذ `revokeUserSessions(userId, workspaceId)` عبر Supabase Auth Admin API — يُنجز خلال 60 ثانية
    - نفّذ `getUsageStats(workspaceId, period)` لعرض الإحصاءات المطلوبة في لوحة التحكم
    - نفّذ `generateSLAReport(workspaceId, period)` بكل حقول `SLAReport` حسب التصميم
    - _Requirements: 3.5, 3.8, 3.10_

  - [x] 4.7 Checkpoint — التحقق من Professional Workspace
    - تأكد أن Permission Check يكتمل في < 100ms
    - تأكد أن إبطال الجلسات يكتمل في ≤ 60 ثانية
    - تأكد أن Audit Trail append-only (لا UPDATE/DELETE)
    - Ensure all tests pass, ask the user if questions arise.

---

### Phase 5 — Continuity Layer

- [x] 5. بناء Continuity Layer (Short-term + Long-term Memory)
  - [x] 5.1 تنفيذ Session Memory (Redis — Short-term)
    - أنشئ `apps/web/src/lib/continuity/continuity-layer.ts`
    - نفّذ `sessionMemory.set/get/clear` عبر Upstash Redis الموجود
    - استخدم key pattern `session:{sessionId}:{key}` مع TTL مناسب
    - _Requirements: 5.7, 5.8_

  - [x] 5.2 تنفيذ Workspace Memory (pgvector — Long-term)
    - نفّذ `workspaceMemory.store(workspaceId, content, metadata)` — يولّد embedding عبر `text-embedding-004` ثم يحفظ في `continuity_memory`
    - نفّذ `workspaceMemory.retrieve(workspaceId, query, limit)` — يولّد embedding للـ query ثم يبحث بـ cosine similarity (`<=>` operator)
    - نفّذ `workspaceMemory.forget(workspaceId, filter)` — soft delete فوري (`deleted_at = now()`)
    - نفّذ `workspaceMemory.countPoints(workspaceId)`
    - _Requirements: 5.1, 5.8, 5.9_

  - [x] 5.3 تنفيذ `loadSessionContext` وـ Hard Delete Cron
    - نفّذ `loadSessionContext(workspaceId, intent)` تُعيد `min(10, N)` نقاط سياق عبر cosine similarity
    - أنشئ `apps/web/src/app/api/cron/hard-delete-embeddings/route.ts` — يُشغَّل يومياً ويُنفّذ hard delete على الصفوف التي `deleted_at` مضى عليها > 24 ساعة
    - سجّل حدث `data:erasure_requested` في `audit_trail` عند كل soft delete
    - _Requirements: 5.2, 5.9, 11.3_

  - [x]* 5.4 كتابة property test لاستمرارية الذاكرة (Property 11)
    - **Property 11: Continuity round-trip — stored content is retrievable, loadSessionContext returns ≤ min(10, N) points**
    - **Validates: Requirements 5.1, 5.2, 5.8**
    - استخدم `fast-check` لتوليد محتوى عشوائي، تحقق من استرجاع نفس المحتوى وأن `loadSessionContext` تُعيد ≤ 10 نقاط
    - _Requirements: 5.1, 5.2, 5.8_

  - [x]* 5.5 كتابة property test لـ Right to Forget (Property 12)
    - **Property 12: Right to Forget — soft delete blocks retrieval immediately, hard delete completes, erasure is audit-logged**
    - **Validates: Requirements 5.9, 11.3**
    - استخدم `fast-check` لتوليد `workspaceId`/`filter` عشوائية، تحقق من (أ) soft delete يمنع الاسترجاع فوراً (ب) السجل موجود في `audit_trail`
    - _Requirements: 5.9, 11.3_

  - [x] 5.6 Checkpoint — التحقق من Continuity Layer
    - تأكد أن `loadSessionContext` يُعيد ≤ 10 نقاط
    - تأكد أن soft delete يمنع الاسترجاع فوراً
    - تأكد أن hard delete cron يعمل وفق الجدول
    - Ensure all tests pass, ask the user if questions arise.

---

### Phase 6 — Integration Harness

- [x] 6. بناء Integration Harness (Webhooks + Public API + CRM + MCP/A2A)
  - [x] 6.1 تنفيذ Webhook Engine مع Exponential Backoff
    - أنشئ `apps/web/src/lib/integration/webhook-engine.ts`
    - نفّذ `webhooks.subscribe(workspaceId, eventType, endpointUrl)` — يحفظ في `webhook_subscriptions` مع HMAC-SHA256 secret
    - نفّذ `webhooks.dispatch(event)` — يكتب إلى `webhook_deliveries` ثم يُحاول التوصيل
    - نفّذ `computeRetryDelays(failCount)` تُعيد `[1000, 2000, 4000, 8000, 16000].slice(0, failCount)`
    - نفّذ `webhooks.retryWithBackoff(deliveryId)` عبر cron job كل دقيقة — حد 5 محاولات ثم `exhausted`
    - كل Webhooks payloads يجب نقلها عبر TLS 1.3
    - _Requirements: 4.1, 4.2, 4.10_

  - [x]* 6.2 كتابة property test لـ Exponential Backoff (Property 8)
    - **Property 8: Webhook exponential backoff follows 1000→2000→4000→8000→16000ms and max 5 retries**
    - **Validates: Requirements 4.2**
    - استخدم `fast-check` مع `fc.integer({min: 1, max: 5})` لـ 100 تكرار، تحقق من تطابق `computeRetryDelays` مع التسلسل المتوقع
    - _Requirements: 4.2_

  - [x] 6.3 تنفيذ Public API Endpoints وـ Auth Middleware
    - أنشئ `apps/web/src/app/api/public/` مع routes لـ: `sessions/`, `tasks/[taskId]/`, `packs/`, `memory/`
    - أنشئ `apps/web/src/lib/integration/api-auth-middleware.ts`
    - نفّذ authentication via API key hash comparison (bcrypt) أو OAuth 2.0
    - نفّذ rate limiting عبر Upstash Redis: 100 req/min per key بـ sliding window
    - سجّل كل استدعاء في `api_access_log` — hash للـ request body, لا نص صريح
    - _Requirements: 4.3, 4.8, 4.9_

  - [x]* 6.4 كتابة property test لبوابة المصادقة (Property 9)
    - **Property 9: Every Public API call is authenticated before processing — no unauthenticated request is processed**
    - **Validates: Requirements 4.8, 4.9**
    - استخدم `fast-check` لتوليد requests بـ valid/invalid/missing credentials، تحقق أن responses بـ invalid credentials دائماً 401
    - _Requirements: 4.8, 4.9_

  - [x]* 6.5 كتابة property test لتسجيل API Calls (Property 10)
    - **Property 10: All external API calls are logged with identity/endpoint/latency — sensitive data stored as hash only**
    - **Validates: Requirements 4.9, 4.10**
    - استخدم `fast-check` لتوليد API calls عشوائية، تحقق أن كل call يُسجَّل في `api_access_log` وأن `request_body_hash` ≠ `request_body`
    - _Requirements: 4.9, 4.10_

  - [x] 6.6 توليد OpenAPI 3.0 Documentation
    - أنشئ `apps/web/src/app/api/public/openapi.json` يوثق جميع الـ endpoints
    - غطّ: request/response schemas, authentication methods, rate limits, error codes
    - _Requirements: 4.3_

  - [x] 6.7 تنفيذ CRM Connectors (HubSpot, Salesforce, Pipedrive)
    - أنشئ `apps/web/src/lib/integration/crm/` مع ملفات `hubspot.ts`, `salesforce.ts`, `pipedrive.ts`
    - كل connector ينفّذ interface `CRMConnector` مع `saveDecision(decisionData)`, `syncContact(contact)`, `updateOpportunity(opp)`
    - استخدم الـ webhooks الموجودة لتوليد events `decision:created` التي تُرسَل تلقائياً إلى CRM المُعدّ
    - _Requirements: 4.4_

  - [x] 6.8 تنفيذ Slack Connector وـ MCP Server وـ A2A Protocol Handler
    - أنشئ `apps/web/src/lib/integration/slack-connector.ts` — يرسل إشعارات HERMAS ويتلقى أوامر بسيطة عبر slash commands
    - أنشئ `apps/web/src/lib/integration/mcp-server.ts` — يعرض أدوات المنصة كـ MCP tools موثقة حسب MCP protocol
    - أنشئ `apps/web/src/lib/integration/a2a-handler.ts` — يتحقق من هوية وصلاحيات الـ A2A peer قبل تفويض أي طلب
    - _Requirements: 4.5, 4.6, 4.7_

  - [x] 6.9 Checkpoint — التحقق من Integration Harness
    - تأكد أن webhook retries تتبع exponential backoff بدقة
    - تأكد أن unauthenticated API calls تُعاد بـ 401
    - تأكد أن rate limiting يمنع > 100 req/min
    - Ensure all tests pass, ask the user if questions arise.

---

### Phase 7 — Self-Improvement Pipeline

- [x] 7. بناء Self-Improvement Pipeline
  - [x] 7.1 تنفيذ Signal Recorder وـ Negative Feedback Logger
    - أنشئ `apps/web/src/lib/improvement/self-improvement-pipeline.ts`
    - نفّذ `recordSignal(signal)` يكتب إلى `improvement_signals` — بدون محتوى المحادثة، metadata فقط
    - نفّذ `recordNegativeFeedback(sessionId, context)` — يسجل التقييم السلبي وسياقه (pack_id, tool_name) بدون نص المحادثة
    - _Requirements: 6.1, 6.3_

  - [x]* 7.2 كتابة property test لتسجيل إشارات التحسين (Property 13)
    - **Property 13: Improvement signals contain required metadata — no conversation content is stored**
    - **Validates: Requirements 6.1, 6.3**
    - استخدم `fast-check` لتوليد `ImprovementSignal` عشوائية، تحقق أن كل سجل يحتوي على `pack_id, tool_name, outcome, verifier_accepted` وأن لا حقل يحتوي محتوى المحادثة
    - _Requirements: 6.1, 6.3_

  - [x] 7.3 تنفيذ Weekly Analysis وـ Performance Comparison
    - نفّذ `runWeeklyAnalysis(workspaceId)` — يُشغَّل عبر cron job كل يوم أحد منتصف الليل
    - نفّذ `comparePerformance(packId, currentWeek, prevWeek)` — يُخطر عند انخفاض > 10%
    - أنشئ `apps/web/src/app/api/cron/weekly-analysis/route.ts`
    - _Requirements: 6.2, 6.4_

  - [x] 7.4 تنفيذ Playbook Versioning وـ Rollback
    - نفّذ `applyAutoUpdate(packId, update)` — يقارن مع `acceptance-criteria.json` قبل التطبيق، يرفض عند التعارض
    - نفّذ `rollback(packId, targetVersion)` — يستعيد محتوى `playbook_versions.content` لتلك النسخة بدقة حرف بحرف
    - سجّل كل تغيير في `playbook_versions` مع `change_source` وـ `acceptance_criteria_validated`
    - _Requirements: 6.7, 6.8_

  - [x]* 7.5 كتابة property test لحماية Acceptance Criteria (Property 14)
    - **Property 14: Auto-updates that conflict with acceptance-criteria.json are always rejected**
    - **Validates: Requirements 6.7**
    - استخدم `fast-check` لتوليد playbook updates عشوائية مع acceptance criteria، تحقق أن conflicting updates دائماً مرفوضة
    - _Requirements: 6.7_

  - [x]* 7.6 كتابة property test لدقة Rollback (Property 15)
    - **Property 15: Rollback restores playbook content exactly to the specified version**
    - **Validates: Requirements 6.8**
    - استخدم `fast-check` لتوليد سلسلة نسخ playbook عشوائية، تحقق أن `rollback` يُعيد المحتوى مطابقاً تماماً لتلك النسخة في `playbook_versions`
    - _Requirements: 6.8_

  - [x] 7.7 إنشاء Admin Dashboard لـ Self-Improvement
    - أنشئ `apps/web/src/app/(dashboard)/admin/improvement/page.tsx`
    - اعرض اتجاهات الأداء عبر الزمن (charts) لكل Pack
    - وفّر زر تنزيل بيانات الإشارات بصيغة JSON
    - _Requirements: 6.6_

---

### Phase 8 — White-Label & Tenant Customization

- [x] 8. بناء White-Label System
  - [x] 8.1 تنفيذ TenantManager وـ Customization API
    - أنشئ `apps/web/src/lib/white-label/tenant-customization.ts`
    - نفّذ `getCustomization(tenantId)`, `updateCustomization(tenantId, update)`
    - نفّذ `enablePack/disablePack/addCustomPack`
    - نفّذ `createStagingWorkspace(tenantId)` — ينسخ إعدادات الـ tenant الكاملة
    - نفّذ `notifyPackUpdate(packId, updateNote, effectiveAt)` — يُخطر جميع المستأجرين قبل 48 ساعة
    - نفّذ `validateRetentionMonths(months)` — تُعيد `{valid: boolean, error?: string}` تقبل [6, 84] وترفض غيرها
    - _Requirements: 7.1, 7.3, 7.4, 7.8, 7.9, 11.2_

  - [x] 8.2 تطبيق White-Label UI Theme
    - أنشئ `apps/web/src/lib/white-label/theme-provider.tsx`
    - طبّق `platformName`, `logoUrl`, `primaryColor`, `secondaryColor` من `tenant_customizations` على كل الواجهات
    - دعم subdomain routing: `{subdomain}.platform.app` يُحمّل إعدادات الـ tenant المناسبة
    - _Requirements: 7.1, 7.2, 7.6_

  - [x] 8.3 تطبيق Tenant Pack Isolation
    - تأكد أن `listForWorkspace(workspaceId)` تُعيد فقط الـ Packs المُفعَّلة للـ workspace
    - عند محاولة وصول Tenant لـ Pack مُعطَّلة، اعرض رسالة واضحة مع رابط التواصل
    - _Requirements: 7.3, 7.5_

  - [x]* 8.4 كتابة property test لنطاق Data Retention (Property 17) — تحقق من integration مع `tenant_customizations`
    - **Property 17: Data retention months constraint [6, 84] is enforced at application and DB level**
    - **Validates: Requirements 11.2**
    - استخدم `fast-check` لتوليد قيم `data_retention_months` عشوائية، تحقق أن القيم خارج [6, 84] مرفوضة على مستوى `validateRetentionMonths` وعلى مستوى DB constraint
    - _Requirements: 11.2_

---

### Phase 9 — Skill Pack Logic (Business Health, Brand & Identity, Customer Communication)

- [x] 9. تنفيذ منطق Skill Packs الثلاثة الإضافية
  - [x] 9.1 تنفيذ Business Health Pack
    - أنشئ `packages/skill-packs/business-health/playbooks/main.md` مع system prompt يُطبّق قواعد المتطلبات 8.1–8.5
    - أنشئ `apps/web/src/lib/packs/business-health/health-analyzer.ts`
    - نفّذ `analyzeHealth(workspaceId)` — يقرأ فقط البيانات المتصلة ولا يُنتج أرقاماً مُقدَّرة
    - أضف `source_reference` إلى كل قيمة عددية في التقرير
    - نفّذ `schedulePeriodicReport(workspaceId, frequency: 'daily'|'weekly'|'monthly')`
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5_

  - [x]* 9.2 كتابة property test لموثوقية Business Health (Property 20)
    - **Property 20: Business Health report — every numeric value has a source_reference**
    - **Validates: Requirements 8.1, 8.4**
    - استخدم `fast-check` لتوليد health reports عشوائية، تحقق أن كل قيمة عددية تمتلك `source_reference` غير فارغ
    - _Requirements: 8.1, 8.4_

  - [x] 9.3 تنفيذ Brand & Identity Pack
    - أنشئ `packages/skill-packs/brand-identity/playbooks/main.md` مع system prompt يُطبّق قواعد المتطلبات 9.1–9.4
    - أنشئ `apps/web/src/lib/packs/brand-identity/brand-advisor.ts`
    - نفّذ `generateBrandOptions(request)` — دائماً تُعيد 3 خيارات متمايزة كحد أدنى، كل خيار بتفسير
    - نفّذ `checkTrademark(name)` عبر `grounded_search` — إذا وُجد تعارض محتمل يُذكر مع تأكيد أن التحقق القانوني خارج نطاق المنصة
    - _Requirements: 9.1, 9.2, 9.3, 9.4_

  - [x]* 9.4 كتابة property test لتعدد خيارات Brand Pack (Property 21)
    - **Property 21: Brand Pack always returns ≥3 distinct options with explanations**
    - **Validates: Requirements 9.1, 9.3**
    - استخدم `fast-check` لتوليد brand requests عشوائية، تحقق أن `generateBrandOptions` دائماً تُعيد array بطول ≥ 3
    - _Requirements: 9.1, 9.3_

  - [x]* 9.5 كتابة property test لمصادر Brand Pack التنافسية (Property 22)
    - **Property 22: Brand Pack competitive claims always include a source_url from grounded_search**
    - **Validates: Requirements 9.2**
    - استخدم `fast-check` لتوليد competitive claims، تحقق أن كل claim يحتوي على `source_url` صالح
    - _Requirements: 9.2_

  - [x] 9.6 تنفيذ Customer Communication Pack
    - أنشئ `packages/skill-packs/customer-communication/playbooks/main.md` مع system prompt يُطبّق قواعد المتطلبات 10.1–10.4
    - أنشئ `apps/web/src/lib/packs/customer-communication/comm-advisor.ts`
    - نفّذ `draftReply(request, approvedFacts, founderMessages)` — يستند فقط للمصادر المعتمدة
    - نفّذ تحديد المعلومات غير الموجودة في المصادر المعتمدة وإبرازها للمستخدم قبل الإرسال
    - نفّذ `computeStyleMatchScore(draft, founderMessages): number` — يُعيد قيمة في [0, 100]
    - تطبيق L3 Approval Gate على كل رد مخصص للإرسال للعميل عبر `approval-gate.ts`
    - _Requirements: 10.1, 10.2, 10.3, 10.4_

  - [x]* 9.7 كتابة property test لاتساق Customer Communication Pack (Property 23)
    - **Property 23: Customer Communication Pack highlights any info not in approved sources before sending**
    - **Validates: Requirements 10.1, 10.2**
    - استخدم `fast-check` لتوليد drafts مع approved facts مختلفة، تحقق أن كل معلومة غير موجودة في المصادر تُبرَز
    - _Requirements: 10.1, 10.2_

  - [x]* 9.8 كتابة property test لنطاق Style Match Score (Property 24)
    - **Property 24: Style Match Score is always in [0, 100]**
    - **Validates: Requirements 10.4**
    - استخدم `fast-check` لتوليد drafts وfounder messages عشوائية، تحقق أن `computeStyleMatchScore` دائماً تُعيد قيمة في [0, 100]
    - _Requirements: 10.4_

---

### Phase 10 — Compliance & Privacy

- [x] 10. تطبيق Compliance & Privacy
  - [x] 10.1 تطبيق Apollo Hard Limit على مستوى قاعدة البيانات
    - تحقق من وجود RLS policy الموثقة في migration 1.6 على جدول `prospects`
    - أنشئ unit tests تُثبت أن الكتابة من `prospect_search` context تذهب إلى `prospects` فقط
    - أنشئ unit tests تُثبت رفض أي write إلى `leads` أو `messages` من `prospect_search`
    - _Requirements: 11.4_

  - [x]* 10.2 كتابة property test لـ Apollo Hard Limit (Property 18)
    - **Property 18: Apollo hard limit — prospect_search writes only to prospects table, never to leads or messages**
    - **Validates: Requirements 11.4**
    - استخدم `fast-check` لتوليد prospect operations عشوائية، تحقق أن كل write operation يذهب إلى `prospects` فقط
    - _Requirements: 11.4_

  - [x] 10.3 تنفيذ Consent Gate قبل إرسال أي رسالة خارجية
    - أنشئ `apps/web/src/lib/compliance/consent-gate.ts`
    - نفّذ `checkConsent(leadId): Promise<boolean>` — يتحقق من `consent_given=true` في `leads` قبل السماح بأي إرسال
    - أي محاولة إرسال لـ lead بدون consent تُرفض فوراً مع تسجيل في `audit_trail`
    - _Requirements: 11.5_

  - [x]* 10.4 كتابة property test لبوابة Consent (Property 19)
    - **Property 19: Consent gate — any external message send to a lead without consent_given=true is rejected immediately**
    - **Validates: Requirements 11.5**
    - استخدم `fast-check` لتوليد `leadId` مع `consent_given` = true/false عشوائياً، تحقق أن الإرسال يُرفض دائماً عند `consent_given=false`
    - _Requirements: 11.5_

  - [x] 10.5 تطبيق At-Rest Encryption وـ Data Retention Enforcement
    - تحقق من تفعيل `pgsodium` أو Supabase Vault على جداول `leads`, `messages`, `prospects`, `improvement_signals`
    - أنشئ `apps/web/src/app/api/cron/data-retention-cleanup/route.ts` — يُشغَّل شهرياً ويحذف البيانات التي تجاوزت `data_retention_months` لكل tenant
    - _Requirements: 11.2, 11.6_

  - [x] 10.6 تنفيذ Right to Erasure Endpoint وـ 30-Day Confirmation
    - أنشئ `apps/web/src/app/api/workspace/[id]/erasure/route.ts`
    - يُطلق soft delete فوري على كل بيانات الـ tenant + يُدرج في cleanup queue للحذف الكامل خلال 30 يوماً
    - يُرسل تأكيداً خطياً عبر البريد الإلكتروني عند اكتمال الحذف
    - _Requirements: 11.3_

  - [x] 10.7 Checkpoint — التحقق من Compliance
    - تأكد أن Apollo limit مُطبَّق على مستوى DB
    - تأكد أن Consent Gate يرفض الإرسال بدون consent
    - تأكد أن at-rest encryption مُفعَّل على الجداول الحساسة
    - Ensure all tests pass, ask the user if questions arise.

---

### Phase 11 — Wiring & Integration

- [x] 11. ربط جميع المكونات وتكاملها
  - [x] 11.1 توصيل HERMAS بـ Registry + Continuity + Audit Trail
    - عدّل `orchestrator.ts` ليستدعي `loadSessionContext` في بداية كل `dispatch()`
    - أضف استدعاء `writeAuditEvent` في كل نقاط القرار الحرجة (L3 approval, pack delegation, health alerts)
    - تأكد أن كل Pack تقرأ وتكتب الذاكرة عبر HERMAS حصراً
    - _Requirements: 2.4, 3.3, 5.2_

  - [x] 11.2 توصيل Approval Gate بـ Customer Communication Pack
    - تأكد أن `comm-advisor.ts` يستدعي `requestL3Approval` من `approval-gate.ts` قبل كل إرسال
    - _Requirements: 10.3_

  - [x] 11.3 توصيل Self-Improvement Pipeline بـ كل Pack
    - أضف `recordSignal()` call في نهاية كل task execution في Runtime Loop
    - أضف 👎 feedback handler في `apps/web/src/app/(chat)/` يستدعي `recordNegativeFeedback`
    - _Requirements: 6.1, 6.3_

  - [x] 11.4 توصيل Integration Harness بـ HERMAS Events
    - اربط Webhook engine بـ HERMAS health alerts وـ L3 approval requests وـ budget threshold events
    - تأكد أن events `decision:created`, `health:alert`, `l3:approval:required`, `budget:threshold:reached` تُرسَل تلقائياً للـ subscribers
    - _Requirements: 4.1, 4.5_

  - [x] 11.5 إنشاء Proactive Notification Cron Jobs
    - أنشئ `apps/web/src/app/api/cron/proactive-insights/route.ts` — يُشغَّل كل 24 ساعة
    - يكتشف high-priority signals ويُرسل إشعارات خلال ساعة من الاكتشاف
    - أنشئ `apps/web/src/app/api/cron/weekly-summary/route.ts` — يُشغَّل يوم الأحد
    - ينتج Weekly Summary: ما أُنجز، ما لا يزال معلقاً، التوصية التالية
    - _Requirements: 5.3, 5.4, 5.6_

  - [x] 11.6 إنشاء Assistant Mode UI
    - عدّل `apps/web/src/app/(chat)/` لعرض Context Points المُحمَّلة في بداية كل جلسة
    - أضف عنصر "ملخص الجلسة" يعرض القرارات المتصلة في نفس الجلسة
    - _Requirements: 5.5, 5.7_

  - [x] 11.7 Final Checkpoint — اختبار الوصل الكامل
    - تأكد من أن Validation Copilot Pack تواصل عملها بدون أي تراجع في الأداء
    - تأكد من تسجيل جميع الأحداث في audit_trail
    - تأكد من صحة ترتيب أولوية الرسائل في HERMAS
    - Ensure all tests pass, ask the user if questions arise.

---

### Phase 12 — التسليم وجاهزية التشغيل (Delivery & Ops Readiness)

- [x] 12.1 إنشاء Release Manifest وإدارة إصدارات الـ Harness
  - أنشئ `apps/web/src/lib/release/manifest.ts` يبني manifest لكل نشر: إصدار كل Skill Pack، digest SHA-256 لكل م artefact مبني (Next.js build، worker images، migration pack)، commit SHA، ووقت البناء
  - أضف `apps/web/src/app/api/release/route.ts` يقرأ الـ manifest ويعرض الحالة للمشغّل (read-only)
  - أضف سكربت `apps/web/scripts/release/verify-manifest.ts` يفشل إذا كان أي artefact ناقص digest أو غير مطابق للمحتوى
  - اربط الـ manifest بصفحة الحالة في `apps/web/src/app/(chat)/` وبـ `audit_trail` event نوع `release.published`
  - _Requirements: 12.1_

  - [x] 12.2 توسيع CI بفحص Harness وفحص أمني للاعتماديات
  - أضف job جديد `harness-gate` في `.github/workflows/ci.yml` يشغّل: فاحص عقود Skill Packs، اختبارات الخصائص (`fast-check`)، ومهام التقييم الذهبية (`eval/golden-tasks`)
  - أضف job `security-scan` يفحص الاعتماديات والثغرات (SAST + dependency audit) ويفشل عند أي ثغرة حرجة عالية
  - اجعل `coverage` يرفع تغطية الـ Harness كـ artifact ويقارنها بالحد الأدنى المحدد
  - أضف `permissions:` صريحة لـ workflow وconcurrency group لمنع التزامن المفسد
  - _Requirements: 12.2_

  - [x] 12.3 بناء Delivery Pipeline بنشر Preview وProduction خلف بوابات تحقّق
  - أضف workflow `.github/workflows/deploy.yml` ينشر preview لكل طلب سحب (معرّف مستقل + رابط preview)
  - أضف بوابة `pre-deploy` تفحص: نجاح `harness-gate`، سلامة الـ release manifest، اكتمال عقد البيئة، ونتيجة eval الذهبية
  - أضف بوابة `post-deploy` تفحص: health endpoint، جاهزية readiness، ونجاح smoke tests على الإنتاج
  - أضف آلية rollback تنشر إصداراً محدداً (مرتبط بالـ manifest digest) خلال 15 دقيقة كحد أقصى
  - _Requirements: 12.3_

  - [x] 12.4 تسجيل مسارات cron الستة في Scheduler مع تحقّق من سر المصادقة
  - أنشئ `apps/web/src/lib/scheduler/registry.ts` يسجّل المسارات الستة: proactive-insights، weekly-summary، weekly-analysis، data-retention-cleanup، hard-delete-embeddings، erasure-completion مع جداولها الزمنية الموثّقة
  - أضف shared secret verification يُطبَّق على كل مسار cron قبل تنفيذ أي عمل، ويُسجَّل الرفض في `audit_trail`
  - اربط `data-retention-cleanup` و`hard-delete-embeddings` و`erasure-completion` بتنفيذ سياسات المتطلب 11 فعلياً في الإنتاج
  - أضف جدولاً في `docs/runbook-validation.md` يوثّق كل مسار cron وزمنه وlast-run وlast-success
  - _Requirements: 12.4_

  - [x] 12.5 فرض عقد البيئة وتخزين الأسرار
  - أنشئ `apps/web/src/lib/env/contract.ts` يعرّف كل متغير بيئة يُقرأ فعلياً في الكود مع categor (required / optional / secret) وdefault وقيمة demo
  - أنشئ سكربت `apps/web/scripts/verify-env.ts` يعمل pre-deploy ويفشل فوراً عند غياب أي متغير required
  - حدّث `apps/web/.env.example` ليغطي كل متغير في العقد، وأزل `NEXT_PUBLIC_APP_URL` و`RESEND_API_KEY` غير المستخدمَين
  - أضف `docs/secrets.md` يوثّق متغيرات الـ secret ومصدر كل منها (secret store) وقاعدة منع تتبّعها أو تسجيلها في السجلات
  - _Requirements: 12.5_

  - [x] 12.6 إضافة نقاط الصحة والجاهزية والمراقبة والتتبّع
  - أنشئ `apps/web/src/app/api/health/route.ts` (liveness) و`apps/web/src/app/api/ready/route.ts` (readiness: قاعدة البيانات، الذاكرة، المزوّدون)
  - أضف structured logging بمعرّف ارتباط `correlation_id` في كل نقطة دخول (agent، assistant، cron، deploy hooks)
  - أضف error tracking ومقاييس (cost per task، tool calls، verifier rejection rate، latency) وتنبيهات threshold
  - أضف distributed tracing لتفويض HERMAS والاستدعاءات الخارجية (Groq/Gemini/Supabase) وامتداده عبر `trace_events`
  - _Requirements: 12.6_

  - [x] 12.7 بناء Provider Registry ومخريطة توجيه النماذج
  - أنشئ `apps/web/src/lib/providers/registry.ts` يسجّل كل مزوّد ونماذجه وقدراته (grounding، structured output، vision) دون تعديل الـ core
  - أضف تدوير المفاتيح (rotating key pool) لكل مزوّد، ومهلات (timeout) منفصلة لكل دور Router/Planner/Verifier
  - أضف سلسلة fallback موثّقة لكل دور، ومراقبة حصة (quota) عبر rate-limit headers
  - أضف `apps/web/src/lib/providers/routing-map.ts` يصدّر خريطة توجيه تغطي كل النماذج المدعومة وقدراتها، وتستهلكها الـ API routes بدل الثوابت الموزّعة
  - _Requirements: 12.7_

  - [x] 12.8 أتمتة الترحيلات وسياسات الاحتفاظ والحذف في الإنتاج
  - أضف `apps/web/src/lib/db/migrate.ts` يطبّق الترحيلات (43 migration) بترتيب محدد مع zero-downtime (additive-first) ويسجّل كل خطوة في `audit_trail`
  - اربط `data-retention-cleanup` و`hard-delete-embeddings` و`erasure-completion` بالمهام المجدولة المسجَّلة في 12.4 بدل التشغيل اليدوي
  - أضف `apps/web/src/app/api/ops/migrations/route.ts` يعرض حالة الترحيلات المتبقية قبل أي نشر
  - _Requirements: 12.8_

  - [x] 12.9 تحديث Runbooks وتقارير SLA والتكلفة
  - حدّث `docs/runbook-validation.md` ليغطي migrations `0000-0042` بدل `0000-0005`، وأضف فصول: النشر، التراجع، حوادث الأعطال، انقطاع المزوّد، استعادة قاعدة البيانات، وتجاوز الميزانية
  - أنشئ `docs/runbook-provider-outage.md` يوثّق تبديل الـ fallback Chain يدوياً أثناء انقطاع Groq أو Gemini
  - أضف `apps/web/src/lib/reporting/sla.ts` يولّد تقرير SLA دوري، و`apps/web/src/lib/reporting/cost.ts` يقرّب التكلفة لكل مهمة ومستخدم من `trace_events`
  - اربط التقارير بـ `owner_alerts` لإشعار المسؤول
  - _Requirements: 12.9_

  - [x] 12.10 إنشاء بوابة الجاهزية الإنتاجية (Production Readiness Gate)
  - أنشئ `apps/web/src/lib/release/readiness-gate.ts` يتحقق من اكتمال البنود 12.1–12.9 (manifest، CI gate، deploy gates، cron، env contract، health/observability، provider registry، migrations، runbooks) ويعيد تقريراً مرتباً
  - اجعل بوابة `pre-deploy` في 12.3 تستهلك نتيجة الـ readiness gate وتفشل الإنتاج عند عدم اكتمال أي بند
  - أضف `apps/web/src/app/api/ops/readiness/route.ts` يعرض حالة الجاهزية والتفاصيل للمسؤول
  - _Requirements: 12.10_

  - [x] 12.11 Final Checkpoint — اختبار جاهزية التسليم والتشغيل
    - تأكد أن كل بنود المتطلب 12 (12.1–12.10) مُنفَّذة ومربوطة بمسار الإنتاج الفعلي
    - تأكد أن `harness-gate` و`security-scan` يفشلان عند كسر متعمد لاختبار إيجابي
    - تأكد أن rollback يستعيد إصداراً محدداً داخل نافذة 15 دقيقة
    - تأكد أن مسار cron واحد على الأقل ينفّذ تلقائياً في الإنتاج مع تحقّق سر المصادقة
    - Ensure all tests pass, ask the user if questions arise.

---

## Notes

- المهام المُعلَّمة بـ `*` اختيارية ويمكن تخطيها لبناء MVP أسرع
- كل مهمة تُشير إلى متطلبات محددة لضمان قابلية التتبع الكاملة
- يجب تشغيل property tests باستخدام `fast-check` مع Vitest: `npm install --save-dev fast-check@^3.23.0`
- الـ PBT tasks تُنفَّذ باستخدام Vitest runner: `vitest --run` (single execution mode)
- checkpoints موجودة في نهاية كل phase لضمان التكامل التدريجي قبل المضي قدماً
- كل Skill Pack الجديدة تبني على البنية التحتية التي أنشأتها الـ Phases السابقة
- Validation Copilot (Pack #1) تبقى تعمل طوال عملية التطوير بدون تعديل على وظائفها القائمة

## Task Dependency Graph

```json
{
  "waves": [
    {
      "id": 0,
      "tasks": ["1.1", "1.2", "1.3", "1.4", "1.5"]
    },
    {
      "id": 1,
      "tasks": ["1.6", "2.1"]
    },
    {
      "id": 2,
      "tasks": ["1.7", "1.8", "2.2", "3.1"]
    },
    {
      "id": 3,
      "tasks": ["2.3", "2.4", "2.5", "2.6", "2.7", "3.2", "4.1"]
    },
    {
      "id": 4,
      "tasks": ["2.8", "3.3", "4.2", "4.3", "5.1"]
    },
    {
      "id": 5,
      "tasks": ["3.4", "3.5", "3.6", "3.7", "4.4", "4.5", "5.2", "6.1"]
    },
    {
      "id": 6,
      "tasks": ["3.8", "3.9", "4.6", "5.3", "6.2", "6.3", "7.1"]
    },
    {
      "id": 7,
      "tasks": ["3.10", "4.7", "5.4", "5.5", "6.4", "6.5", "6.6", "7.2", "7.3"]
    },
    {
      "id": 8,
      "tasks": ["5.6", "6.7", "6.8", "7.4", "8.1"]
    },
    {
      "id": 9,
      "tasks": ["6.9", "7.5", "7.6", "7.7", "8.2", "8.3", "9.1"]
    },
    {
      "id": 10,
      "tasks": ["8.4", "9.2", "9.3", "10.1"]
    },
    {
      "id": 11,
      "tasks": ["9.4", "9.5", "9.6", "10.2", "10.3"]
    },
    {
      "id": 12,
      "tasks": ["9.7", "9.8", "10.4", "10.5", "10.6"]
    },
    {
      "id": 13,
      "tasks": ["10.7", "11.1", "11.2", "11.3", "11.4", "11.5", "11.6"]
    },
    {
      "id": 14,
      "tasks": ["12.1", "12.2", "12.3", "12.4", "12.5", "12.6", "12.7", "12.8", "12.9", "12.10"]
    },
    {
      "id": 15,
      "tasks": ["12.11"]
    }
  ]
}
```
