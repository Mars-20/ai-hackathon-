# مواصفة تصميم — تحصين Ai_OS وجعله جاهزًا للمؤسسات

> **Status:** Draft v1 — 2026-12-05  
> **Implementation plan:** `docs/superpowers/plans/2026-12-05-enterprise-hardening.md`  
> **Audit basis:** تدقيق مستقل قائم على الكود والأوامر، وليس على تقارير `audit/` أو `AUDIT_REPORTS/`.  
> **Scope:** `apps/web`, `packages/*`, `supabase/migrations`, `.github/workflows`, `eval/`, `skills-lock.json`, `.agents/`  
> **Goal:** الانتقال من نموذج أولي متقدم إلى منتج قابل للتشغيل والتدقيق والمنافسة، دون إضافة ميزات جديدة.

---

## 1. الملخص التنفيذي

المشروع يملك أساسًا هندسيًا جيدًا: TypeScript يمر، والبناء ينجح على Next.js 16.4.6، وبوابة التحقق من الادعاءات موجودة فعليًا، وRLS مطبّق على معظم جداول المستأجرين. لكنه **ليس جاهزًا للإنتاج** لأن أدلة الجودة الحالية غير حتمية أو غير مكتملة:

- CI لا ينجح على نسخة نظيفة لأن `.agents/` مستبعدة من Git.
- 21 اختبارًا من 1820 فاشلة، وملف تغطية واحد فقط يُقاس.
- E2E يعمل ضد Supabase وهمي، فلا يثبت Auth أو RLS أو التكامل.
- CSP يسمح بـ `unsafe-inline` و`unsafe-eval`، وسكربتات النشر تحتوي مسارات force-push/secrets.
- ترسانة المهارات غير قابلة لإعادة الإنتاج: 596 مجلدًا غير متتبع، و9 مهارات فقط مثبتة.
- الوثائق تصف نماذج ونسخًا لا تطابق الكود.
- 79 مسار API وملف `route.ts` بحجم 4000+ سطر يخلقان سطح هجوم وصيانة غير مقبولين.

**القرار:** تجميد الميزات الجديدة حتى إغلاق P0 وP1. أي ادعاء بـ«جاهز للإنتاج» أو «8/8» يجب أن يُقرن بوصفه: **فحص fixtures حتمي**، وليس إثباتًا لسلوك الوكيل الحي.

---

## 2. خط الأساس الحالي — أدلة مُتحقَّق منها

| البُعد | الوضع الحالي (دليل) | حكم |
|---|---|---|
| TypeScript | `npm.cmd run typecheck` داخل `apps/web` → exit 0 | جيد |
| البناء | `npm.cmd run build` → Next.js 16.4.6 (Turbopack)، 106/106 صفحة، نجاح | جيد |
| ESLint | `npx.cmd eslint .` → 0 أخطاء، 3 تحذيرات (`AssistantPanel.tsx:412`, `files/page.tsx:155`, `validate/page.tsx:531`) | مقبول مؤقتًا |
| الاختبارات | `npm.cmd run test:ci` → 9 ملفات فاشلة، 21/1820 اختبارًا فاشلًا، 183 ثانية | **غير مقبول** |
| التغطية | `vitest.config.mts` يقيس `src/lib/utils.ts` فقط (lines 80/functions 80/branches 70) | **ثقة زائفة** |
| E2E | `playwright.config.ts` يشغّل build إنتاجي على `127.0.0.1:3100`، لكن Supabase وهمي على `127.0.0.1:9` | لا يثبت التكامل |
| التقييم | `node eval/run-eval.js` → 8/8، `covered=true`، 0 دولار، بلا شبكة | يثبت الـ harness فقط |
| Eval meta | `node --test eval/harness/meta.test.mjs` → 18/18 | جيد |
| CI | `.github/workflows/ci.yml` يستدعي `.agents/scripts/verify-skills-compliance.mjs` بينما `git ls-files .agents` = 0 | **يفشل على fresh checkout** |
| RLS | 100 جدولًا، 92 RLS صريح، 8 جداول `or_*` مؤمّنة بديناميكية؛ `trace_insert` شُدِّد في `20240101000002_hardening.sql` | جيد مع فجوات |
| الأسرار | `.env` و`.env.local` غير متتبعين، لكن توجد سلاسل بشكل token في 13 ملف `ghp_` و11 ملف JWT-like و4 ملفات `sbp_` | **تحتاج تدقيقًا ودورانًا** |
| CSP | `script-src 'self' 'unsafe-inline' 'unsafe-eval'` + أصل Vercel مثبت في الكود | **ضعيف** |
| المهارات | 596 مجلدًا في `.agents/skills`، 0 متتبع، 9 مثبتة في `skills-lock.json` | **غير قابلة لإعادة الإنتاج** |
| المخططات | `packages/db/schema-unified.sql` + `admin-migration.sql` + `schema.sql` + هجرات متعددة | **مصادر حقيقة متعارضة** |
| الوثائق | README يقول Next 15 وGemini 2.5 Flash وllama-3.3-70b؛ الكود يقول Next 16.4.6 و`gemini-2.0-flash-lite` و`openai/gpt-oss-120b` | **غير صادقة ماديًا** |
| التوسع | 106 مسار/صفحة و~79 API route، بما فيها HR وsocial وreal-estate وtax-relief وmedia-360 | **تضخم نطاق** |

### 2.1 تفصيل فشل الاختبارات المعروف

| الملف | العَرَض |
|---|---|
| `apps/web/src/lib/__tests__/no-hardcoded-strings.test.ts` | نصوص عربية hardcoded |
| `apps/web/src/app/api/__tests__/budget-metering.test.ts` | يتوقع `gemini-3.5-flash-lite` والكود `gemini-2.0-flash-lite` |
| `apps/web/src/app/api/__tests__/competitor-teardown.test.ts` | نص «insufficient evidence» مفقود |
| `apps/web/src/app/api/__tests__/hr-route.test.ts` | 4× `cookies called outside a request scope` |
| `apps/web/src/app/api/__tests__/landing-page-route.test.ts` | فشل route |
| `apps/web/src/app/api/__tests__/pack-playbook-wiring.test.ts` | 2× تأكيدات نصية على كود لم يعد موجودًا |
| `apps/web/src/app/api/__tests__/social-media-route.test.ts` | 5× نفس خطأ `cookies` |

> يجب استخراج الملفين المتبقيين من تقرير JSON عند التنفيذ، ثم إصلاحهما ضمن نفس المهمة. لا يُسمح بتعطيل الاختبارات أو توسيع `exclude` لتجاوزها.

---

## 3. الحالة المستهدفة — تعريف «Enterprise-Ready»

### 3.1 بوابة «نسخة نظيفة» (Hermetic Repo)

من `git clone` جديد، وعلى Windows PowerShell 5.1 وNode المدعوم:

```powershell
npm.cmd ci
npm.cmd run verify
```

يجب أن ينجح `verify` ويشمل:

1. `typecheck`
2. `lint` بلا أخطاء
3. `test:ci` بصفر فشل
4. `build`
5. `verify:skills` — يتحقق من `skills-lock.json` و`packages/skill-packs` المتتبعة
6. `verify:schema` — يقارن hash المخطط canonical فعليًا ويفشل عند الانحراف
7. `verify:docs` — يتحقق من أن النسخ/النماذج المذكورة في README تطابق مصدر الحقيقة
8. `eval` — 8/8 الآن، ثم 50+ سيناريو حيًا في P2

**قاعدة:** لا يستدعي CI أي ملف غير متتبع في Git. لا أسرار ولا ملفات محلية مطلوبة للبوابة.

### 3.2 الاختبارات والتغطية

- صفر اختبار فاشل على `main`.
- اختبارات الوحدات والتكامل حتمية: لا شبكة، لا وقت حقيقي، لا `cookies()` خارج request scope.
- تغطية دنيا:
  - الوحدات الحرجة (pipeline, verifier, RLS helpers, auth, billing): **80% أسطر / 70% فروع**.
  - بقية `src/lib` و`src/app/api`: **60% أسطر**.
- اختبارات عقدية (contract tests) لكل API route عام.
- اختبارات RLS حقيقية على Postgres محلي/CI ephemeral: anonymous, authenticated, cross-tenant, service_role.
- E2E حقيقي بمستخدم اختباري وSupabase محلي أو مشروع اختبار معزول؛ لا `127.0.0.1:9`.
- اختبارات انحدار للأخطاء السبعة أعلاه، مع منع تكرارها عبر قواعد lint/architecture tests.

### 3.3 الأمان

- CSP إنتاجي:
  - `script-src 'self' 'nonce-<random>' 'strict-dynamic'`
  - لا `unsafe-inline` ولا `unsafe-eval` في الإنتاج.
  - `connect-src` يُبنى من متغيرات بيئة مسموحة، لا أصل مثبت في الكود.
  - `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`.
- HSTS, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, COOP.
- لا سكربتات `force-push` أو `allow-secrets` أو `deploy-with-tokens` في المستودع؛ النشر عبر pipeline موقّع ومحمي.
- إدارة أسرار عبر مزود مركزي (Vercel/Supabase/GitHub Environments)، مع دوران فوري لأي token ظهر في التاريخ أو الملفات.
- `gitleaks` إلزامي على كل push وPR، و`npm audit --omit=dev --audit-level=high`، و`semgrep`/CodeQL، وSBOM.
- RLS: كل جدول مستأجر له سياسة `select/insert/update/delete` صريحة أو تعطيل مقصود موثق؛ لا `using(true)` لغير `service_role` أو جداول مرجعية عامة معلنة.
- Rate limiting على Auth وAI endpoints ورفع الملفات.
- تدوير المفاتيح، وأقل صلاحية، وسجلات تدقيق غير قابلة للتعديل.

### 3.4 البيانات والمخططات

- `supabase/migrations/` هو المصدر الوحيد للحقيقة.
- `packages/db/schema-unified.sql` و`admin-migration.sql` و`schema.sql` تُحذف أو تصبح مخرجات مولّدة مع تعليق واضح.
- فحص انحراف آلي: `supabase db diff --linked` أو مقارنة hash مخطط قاعدة الاختبار، ويفشل CI عند الاختلاف.
- كل هجرة idempotent وقابلة للتراجع، مع اختبار تطبيق من الصفر وتطبيق الهجرات على قاعدة موجودة.
- نسخ احتياطي يومي، اختبار استعادة ربع سنوي، RTO ≤ 4 ساعات، RPO ≤ 24 ساعة (يُشدّد لاحقًا).

### 3.5 المعمارية

- `apps/web/src/app/api/agent/route.ts` يصبح غلافًا رفيعًا (<300 سطر).
- فصل pipeline إلى وحدات مستقلة تحت `apps/web/src/lib/agent/pipeline/`:
  - `planner.ts`, `executor.ts`, `verifier.ts`, `budget.ts`, `persistence.ts`, `pack-routing.ts`, `types.ts`.
- كل وحدة لها واجهة typed واختباراتها؛ لا `any`.
- إزالة الكود الميت: `cross-model-verifier.ts` (أو توصيله فعليًا)، `skill-router-integration.ts`, `packages/skills` غير الموصول.
- تقليص المسارات غير الأساسية: HR, social, real-estate, tax-relief, media-360, OR engine تُوضع خلف feature flags أو تُفصل في تطبيقات/خدمات مستقلة. النطاق الأساسي: Validation Copilot + Auth + Billing + Admin.
- حد أقصى مقترح: 25 API route أساسيًا في `apps/web`، والباقي خدمات اختيارية.

### 3.6 جودة الذكاء الاصطناعي

- مصدر واحد لإعداد النماذج: `apps/web/src/lib/ai/model-config.ts`.
- Verifier مستقل فعليًا: مزود/عائلة نموذج مختلفة عن planner، وليس مجرد اسم ملف.
- كل ادعاء في المخرجات إما:
  - مدعوم بـ evidence يحمل URL ومقطعًا مطابقًا، أو
  - موسوم صراحة كـ«غير مؤكد».
- تقييم حي (live eval) من 50+ مهمة، يشمل:
  - أسئلة مشروعة، أسئلة مضللة، أوامر حقن، ادعاءات مزروعة، وبيانات ناقصة.
  - معايير حتمية + LLM-as-judge + مراجعة بشرية لعينة.
- تتبع التكلفة والزمن وعدد الرموز لكل طلب، مع ميزانية قصوى وسلوك رفض واضح.
- اختبارات prompt-injection وdata-exfiltration ضمن CI.

### 3.7 ترسانة المهارات

- لا يُشحن 596 مجلدًا غير متتبع. تُعتمد مجموعة **20–30 مهارة** فقط، حسب قيمة التشغيل الفعلية.
- كل مهارة:
  - `SKILL.md` موجز + `description` دقيق + شروط استخدام.
  - Progressive disclosure: `references/` و`scripts/` و`assets/` عند الحاجة.
  - Provenance: source, license, commit SHA, hash.
  - اختبار/سيناريو تقييم واحد على الأقل.
  - لا تكرار: دمج `c-level-agents`/`c-level-skills`، وإزالة مهارات الفهرس الزائدة.
- `packages/skill-packs` هو مصدر التشغيل الوحيد. إما يُوصَل orchestrator الـ25 مهارة فعليًا، أو يُحذف ويُوثّق أن runtime يستخدم 4 packs.
- `skills-lock.json` يغطي كل مهارة مشحونة، و`verify:skills` يفشل عند hash/source غير مطابق.
- معيار الجودة مستوحى من Anthropic/skills.sh: وصف دقيق، محتوى مركز، أمثلة قابلة للتشغيل، اختبار على استخدام حقيقي، لا حشو.

### 3.8 Observability والعمليات

- OpenTelemetry: traces + metrics + logs مترابطة بـ `request_id`, `workspace_id`, `agent_run_id`.
- مؤشرات رئيسية: latency p50/p95/p99، error rate، verifier rejection rate، tool failure rate، cost per request، queue depth.
- SLOs:
  - توافر 99.9% شهريًا للمسار الأساسي.
  - p95 لزمن الاستجابة < 8 ثوانٍ للطلبات غير المتدفقة.
  - نسبة طلبات فاشلة < 1%.
- لوحات معلومات وتنبيهات مرتبطة بميزانية الخطأ.
- Runbooks: incident, rollback, DB restore, key rotation, provider outage.
- Postmortems بلا لوم خلال 5 أيام لأي SEV1/SEV2.

### 3.9 الوثائق

- README يُولّد جدول النسخ والنماذج من الكود أو من `package.json`/`model-config.ts`.
- `SECURITY.md` ببريد حقيقي وسياسة إفصاح وإصدارات مدعومة.
- كل ادعاء «production-ready» أو «8/8» يُرفق بوصف نطاقه.
- `docs/audit/` تحفظ الأدلة، لكنها ليست مصدر حقيقة.

---

## 4. مقارنة الوضع الحالي بالوضع الاحترافي المستهدف

| المجال | الوضع الحالي | الوضع المستهدف | بوابة القبول |
|---|---|---|---|
| CI | يعتمد على ملفات غير متتبعة؛ schema-hash يطبع فقط | CI حتمي، pinned actions، بوابات متعددة، clean-clone job | `npm run verify` ينجح من clone نظيف |
| الاختبارات | 21 فشل؛ تغطية `utils.ts` فقط | صفر فشل؛ 80% للوحدات الحرجة؛ RLS/E2E حقيقية | تقرير CI أخضر + تغطية مفروضة |
| الأمان | CSP ضعيف؛ سكربتات خطرة؛ tokens محتملة | CSP nonce، إدارة أسرار، فحص أسرار/SAST/SCA | لا finding عالٍ مفتوح |
| RLS | معظمه سليم؛ استثناءات metadata | سياسات صريحة + اختبارات cross-tenant | pgTAP/DB tests خضراء |
| المعمارية | route 4000+ سطر؛ 79 API؛ 3 schemas | وحدات <300 سطر؛ schema واحد؛ تقليص النطاق | architecture tests + diff |
| AI | verifier جيد لكن same-family؛ eval fixtures | verifier متعدد المزودين؛ 50+ live eval | عتبات دقة/أمان معلنة |
| المهارات | 596 غير متتبعة؛ 9 مثبتة؛ سطحية | 20–30 متتبعة، provenance، اختبارات | `verify:skills` + eval |
| Observability | غير مكتملة | OTel + SLO + alerts + runbooks | لوحات وتنبيهات تعمل |
| الوثائق | تناقضات Next/Gemini/Groq | مولّدة من الكود ومُختبرة | `verify:docs` |
| سلسلة التوريد | لا SCA/SAST/SBOM | audit + semgrep + SBOM + توقيع | تقرير امتثال لكل إصدار |

---

## 5. المتطلبات الوظيفية وغير الوظيفية

### 5.1 وظيفية

1. المستخدم يستطيع إنشاء حساب، تسجيل دخول، إنشاء workspace، وتشغيل Validation Copilot من البداية للنهاية.
2. كل طلب Agent يمر عبر: route → planner → tools → verifier → gate → persistence.
3. كل ادعاء غير مدعوم يُرفض أو يُوسم، ولا يمكن تجاوزه بإعداد عميل.
4. المشرف يستطيع رؤية التكلفة، الأخطاء، وسبب رفض أي تشغيل.
5. المهارات المفعّلة قابلة للتحديد والإصدار والتدقيق.
6. النشر والتراجع يتمان عبر pipeline واحد، دون سكربتات يدوية.

### 5.2 غير وظيفية

| المتطلب | الهدف |
|---|---|
| التوافر | 99.9% شهريًا للمسار الأساسي |
| زمن الاستجابة | p95 < 8s غير متدفق، < 1.5s لأول token متدفق |
| معدل الخطأ | < 1% (5xx) |
| الأمان | لا Critical/High مفتوح؛ CSP صارم؛ أسرار مُدارة |
| قابلية الاستعادة | RTO ≤ 4h، RPO ≤ 24h |
| قابلية التدقيق | كل قرار Agent له trace قابل للتتبع |
| التكلفة | سقف لكل workspace + تنبيه عند 80% |
| إمكانية الوصول | WCAG 2.2 AA للواجهات الأساسية |

---

## 6. قرارات معمارية إلزامية (ADR)

| ID | القرار | السبب |
|---|---|---|
| ADR-01 | `supabase/migrations/` مصدر الحقيقة الوحيد | إنهاء تعارض المخططات |
| ADR-02 | `packages/skill-packs` مصدر تشغيل المهارات؛ orchestrator إما موصول أو محذوف | إزالة الكود الميت |
| ADR-03 | تقليص النطاق الأساسي إلى Validation Copilot + Auth + Billing + Admin | تقليل سطح الهجوم والصيانة |
| ADR-04 | Verifier من مزود مختلف عن Planner | استقلال التحقق |
| ADR-05 | لا نشر يدوي؛ كل نشر عبر GitHub Actions محمي | منع force-push/secrets |
| ADR-06 | كل إعداد نموذج/نسخة يُقرأ من مصدر واحد | إنهاء انحراف الوثائق |
| ADR-07 | Feature flags للمسارات غير الأساسية، وليس حذفًا مفاجئًا | هجرة آمنة |

---

## 7. استراتيجية التنفيذ

### P0 — إيقاف النزيف (1–2 أسبوع)

1. CI حتمي و`verify` موحّد.
2. إصلاح 21 اختبارًا.
3. إزالة سكربتات النشر الخطرة ودوران الأسرار.
4. تشديد CSP وإعدادات الأمان.
5. إصلاح/توثيق RLS والتحقق من `trace_insert` في كل البيئات.

**Exit:** CI أخضر من clone نظيف؛ لا Critical/High أمني؛ الاختبارات خضراء.

### P1 — بناء الثقة (2–6 أسابيع)

1. تغطية حقيقية واختبارات RLS/E2E.
2. SCA/SAST/سرقة أسرار/SBOM.
3. توحيد المخططات وفحص الانحراف.
4. تفكيك `route.ts` وتقليص النطاق خلف flags.
5. توحيد إعداد النماذج وتصحيح الوثائق.
6. ترتيب المهارات: تثبيت 20–30، حذف الباقي، اختبارات.

**Exit:** تغطية ≥80% للوحدات الحرجة؛ E2E حقيقي؛ مخطط واحد؛ skills-lock مكتمل.

### P2 — التشغيل المؤسسي (6–12 أسبوع)

1. Live eval 50+ وسيناريوهات حقن.
2. Observability + SLO + runbooks + on-call.
3. Verifier متعدد المزودين.
4. خطة استعادة الكوارث واختبارها.
5. مراجعة أمنية خارجية (pen test) وإغلاق النتائج.

**Exit:** SLOs مُلتزمة لأربعة أسابيع؛ pen test بلا Critical/High؛ runbooks مجرّبة.

---

## 8. المخاطر وخطط التخفيف

| الخطر | الاحتمال | الأثر | التخفيف |
|---|---|---|---|
| تعارض الهجرات عند توحيد المخطط | مرتفع | مرتفع | snapshot + اختبار replay على قاعدة نظيفة + rollback |
| كسر مسارات غير أساسية عند تقليص النطاق | متوسط | متوسط | feature flags + إعلان + فترة سماح |
| تكلفة E2E/RLS الحقيقية | متوسط | متوسط | Supabase محلي في CI + بيانات صناعية |
| دوران الأسرار يعطل النشر | متوسط | مرتفع | dual-key rotation + نافذة تحقق |
| مقاومة الفريق لحذف المهارات | متوسط | منخفض | معايير قيمة + أرشفة بدل حذف فوري |
| Verifier متعدد المزودين يزيد التكلفة | مرتفع | متوسط | عينات + cache + حدود ميزانية |

---

## 9. معايير القبول النهائية

1. `git clone` نظيف + `npm.cmd ci` + `npm.cmd run verify` = نجاح.
2. صفر اختبار فاشل، وتغطية الوحدات الحرجة ≥80%.
3. لا ملفات `force-push`/`allow-secrets`/`deploy-with-tokens` في المستودع.
4. CSP بلا `unsafe-inline`/`unsafe-eval` في الإنتاج، وأصل Vercel غير مثبت.
5. RLS tests خضراء: anonymous مرفوض، cross-tenant مرفوض، service_role يعمل.
6. مخطط واحد، وفحص drift يفشل عند الاختلاف.
7. `route.ts` <300 سطر، والوحدات typed بلا `any`.
8. 20–30 مهارة متتبعة فقط، `verify:skills` أخضر، وكل مهارة لها اختبار.
9. Live eval 50+ مع نتائج منشورة وعتبات معلنة.
10. README/SECURITY يطابقان الكود، و`verify:docs` أخضر.
11. SLO dashboards + alerts + runbooks موجودة ومجرّبة.
12. مراجعة أمنية خارجية بلا Critical/High مفتوح.

---

## 10. خارج النطاق

- إضافة ميزات منتج جديدة أو verticals جديدة.
- إعادة تصميم الواجهة بصريًا.
- ترحيل السحابة أو تغيير مزود الاستضافة.
- تحسينات أداء غير مرتبطة بـ SLOs المعلنة.
- أي commit أو نشر أثناء مرحلة التخطيط.
