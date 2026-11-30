# خطة تنفيذ محرك بحوث العمليات والتحسين

## الهدف

تنفيذ محرك OR متكامل ومتسق مع AI_OS: واجهة منتج وأداة agent موحدة، خدمة Python مستقلة خلف TypeScript Adapter، عقود family-specific، LP وMIP وWSM، تحقق مستقل، تقرير ثابت، تخزين Supabase مع عزل ومحو صحيحين، موافقة صريحة، مهام async للطلبات الكبيرة، وحوكمة/متابعة تشغيلية. لا يُعرض أي قرار قبل التأكيد والتحقق. المرجع المعماري هو [التصميم](../specs/2026-11-29-or-optimization-engine-design.md).

## الحقائق والقيود

- خط الأساس المتحقق عند بدء التنفيذ هو `main` عند commit `e1b38aa`، و`git status` يظهر وثيقتي OR غير المتتبعتين فقط؛ تغييرات الخصوصية والحذف وNext 16 التي ظهرت في التدقيق السابق أصبحت ضمن خط الأساس أو لم تعد تعديلات محلية. أعد فحص الحالة قبل كل مرحلة دمج، ولا تنظف أو تستبدل أي تعديل مستخدم يظهر لاحقًا.
- يبدأ التنفيذ في worktree منفصل من commit `e1b38aa`. تنسخ وثيقتا التصميم والخطة إلى worktree للمرجعية والتتبع مع إبقائهما في checkout المصدر. تبقى شجرة المصدر كما هي أثناء التنفيذ.
- خط الأساس الحالي يتضمن manifests/lockfiles المعتمدة، بما فيها Next.js 16 وZod 4. لا ينسخ التنفيذ أي lockfile من المصدر أو يحدث lockfile دون اعتماد dependency/workspace change محدد؛ عند الحاجة يستخدم أداة npm workspace في worktree، ثم يراجع diff الناتج وتوافق manifests.
- HERMAS ليس اعتمادًا تشغيليًا في V1. خدمة Python لا تتصل بقاعدة البيانات ولا تتلقى PII أو prompt أو workspace/user ID.
- لا تُطبق migrations على Production، ولا تُنشر خدمة/ميزة، ولا تُستخدم أسرار حية ضمن هذه الخطة. التحقق محلي/اختباري؛ النشر وقاعدة البيانات الحية لهما قرار إطلاق مستقل.
- العمل sub-agent-driven ومتسلسل: implementer واحد لمهمة واحدة، ينتظر إنجازها، يراجع root diff/الاختبارات، ثم reviewer مستقل جديد لنفس المهمة. لا يوجد تنفيذ متوازٍ على الملفات المشتركة. يتتبع root الـtask ledger والاعتماديات، ويكلف مهامًا ذات حدود ملفات صريحة.

## المعمارية المستهدفة

- عقود JSON Schema/OpenAPI versioned منفصلة لـ`allocation_lp` و`portfolio_mip` و`mcda_wsm` مع fixtures مشتركة بين Python وTypeScript.
- خدمة FastAPI container-portable تنفذ registry whitelisted وإصدار solver ثابت. اتصال service-to-service موثق وهوية قصيرة العمر؛ private route فقط.
- TypeScript domain/application adapter يملك auth/workspace/roles/confirmation/quota/idempotency، dispatch، verifier، report، persistence، وagent-tool interface. لا حساب/تخزين في `/api/agent` الكبير.
- API تحت `/api/workspace/[id]/or/...` مع workspace صريح. Dashboard gated وagent tools يستهلكان نفس application service.
- Supabase additive schema لـrequests/specs/runs/jobs/reports/decisions/outcomes/model registry/workspace fence/admission tombstone، مع RLS ومركبات FK وRPCs ذرية. سجلا erasure/retention وتكامل حالة الحذف يضافان دون إسقاط تعديلات المصدر.
- S/M sync ضمن 30 ثانية P95 من تأكيد solve إلى تقرير verified؛ الحجم الأكبر async durable عبر Supabase Queues/PGMQ بعد preflight. Worker يطلب claim/payload من API خاصة ولا يملك DB credentials. Delivery at-least-once وعمليات الإكمال idempotent/fenced.
- الإطلاق العام يتطلب 30 حالة ذهبية مستقلة لكل family ونجاح مراجعة آخر 50 تشغيلًا تجريبيًا؛ ما قبل ذلك private pilot فقط. HERMAS readiness، region/host/secrets، حدود الخطط، والاحتفاظ بوابات نشر مستقلة.

## تسلسل المهام

كل مهمة أدناه تكتب اختبارات/fixtures أولًا، تتحقق أنها تفشل عند غياب الميزة، ثم تنفذ أصغر تغيير يمررها، وتشغل الأوامر المذكورة. لا يبدأ implementer المهمة التالية قبل reviewer مستقل وقبول diff المهمة الحالية. إذا ظهر تغيير في نطاق/عقد، يوقف التنفيذ المتأثر ويحدث التصميم والخطة بعد مراجعتها.

### المهمة 1 — عقد API المشترك وfixtures

**الملفات:** إضافة `packages/or-contracts/package.json` و`packages/or-contracts/schemas/` و`packages/or-contracts/fixtures/` و`apps/web/src/lib/or/contracts/`. المهمة 1 تملك العقد وfixtures واختبارات TypeScript للعقد فقط؛ المهمة 2 تملك كل `services/or-engine/tests/` وتستهلك fixtures المشتركة بعقد واضح، ولا تنشئ مجلدًا متداخلًا مملوكًا للمهمتين. يحدّث worktree root `package-lock.json` الخاص به من manifest base باستخدام npm workspace tooling؛ لا يعدل `apps/web/package.json` إلا عند حاجة dependency محددة ومراجعة منفصلة. عند دمج العمل مع dirty source، يعاد توليد كل lockfile مطلوب على الـmanifests المدمجة ولا يستبدل lockfiles المستخدم.

1. أضف contract golden fixtures صالحة/غير صالحة لكل family، تشمل units/provenance/horizon، constraints، relaxation policy، limits، error/status responses، confirmation digest، والسيناريوهات.
2. عرّف `allocation_lp`, `portfolio_mip`, `mcda_wsm` كـdiscriminated schemas. لا expression/eval ولا solver option من العميل. الرفض يشمل duplicate/missing IDs، non-finite، overflow، invalid units/bounds، forbidden relaxation، وأحجام فوق السقف.
3. ثبّت canonical serialization/digest ومصفوفة توافق versions؛ contract fixtures مصدر التحقق نفسه لـPython وTypeScript.
4. تحقق: Python schema tests + TS contract tests + deterministic digest fixtures + lint/typecheck للحزم المتأثرة.

### المهمة 2 — نواة Python solver service

**الملفات:** `services/or-engine/pyproject.toml`, `services/or-engine/app/`, `services/or-engine/tests/`, `services/or-engine/Dockerfile`.

1. أضف اختبارات contract parity، limits/finite/magnitude، untrusted payload، LP model mapping/reference cases، native solver statuses، deadline/cancel، وعدم تسجيل/إرجاع PII.
2. نفذ FastAPI stateless service، validator مستقل، LP model builder أولي، model registry whitelisted في الكود، adapter HiGHS بإعدادات مقيدة، structured responses/errors، health/readiness، process/memory caps وrequest correlation opaque. تبقى هذه نواة محلية لا user-facing route.
3. أضف service authentication middleware يرفض anonymous/wrong-audience/expired identities، وDocker build reproducible بإصدارات وhashes مثبتة؛ لا DB/queue client أو Supabase secret.
4. تحقق: `python -m pytest services/or-engine/tests -q`, formatting/lint/typecheck، container build، smoke على حاوية محلية.

### المهمة 3 — TypeScript verifier المستقل

**الملفات:** إضافة `packages/or-engine-core/package.json`, `packages/or-engine-core/`, `apps/web/src/lib/or/verify/`, واختبارات verifier. لا يلمس lockfile إلا إذا أثبتت المهمة حاجة dependency جديدة؛ عندها تحدّث lockfile في تعديل متسلسل مستقل وتراجع full diff، مع بقاء lockfiles المصدر خارج الـworktree كما هي.

1. أضف fault vectors تبدأ بحلول صحيحة ثم mutate: missing/extra/duplicate variable IDs، NaN/Infinity/overflow، infeasible constraints، integer/binary violation، wrong objective، bad bound/gap، wrong scenario/model digest، ومخرجات WSM ترتيبها خاطئ.
2. اكتب verifier من canonical contract مباشرة، منفصلًا عن Python builder؛ recompute objective/constraints/units، family-specific MCDA normalization/ranks/ties، numeric tolerances/rounding post-render، solver optimality metadata منفصلًا عن feasibility.
3. لا يقبل verifier status أو model fields لم يطلبها contract؛ لا gap/OPTIMAL لـWSM. يرفض أي mismatch قبل بناء report.
4. تحقق: property/fault tests تحقق رفض 100% من المجموعة المعلنة، repeated golden runs، TypeScript typecheck/lint.

### المهمة 4 — schema/data model والخصوصية/fencing

**الملفات:** migration جديدة في `supabase/migrations/`, `apps/web/src/lib/compliance/tenant-tables.ts`, سجل الخصوصية SQL المعاصر، اختبارات compliance/parity/RLS.

1. صمم وامتحن tenant tables: `or_requests`, `or_problem_specs`, `or_runs`, `or_jobs`, `or_reports`, `or_decisions`, `or_outcomes`, `or_workspace_fences`؛ كل جدول يحدد created/deleted timestamps وretention path والاستثناءات. `or_model_library` و`or_workspace_admission_tombstones` سجلات global metadata منفصلة بلا workspace cascade؛ جدول tombstone يحوي أقل بيانات لازمة لمنع إعادة القبول بعد محو مكتمل، لا يمكن حذفه عبر OR/erasure sweep، ويحتاج أساس retention/privacy معتمدًا قبل بيانات حقيقية. direct client access مرفوض وAdmin/server-only مع retention/audit منفصل.
2. أضف لكل tenant table `workspace_id NOT NULL` وunique `(workspace_id,id)` وcomposite FKs وRLS/role policies والفهارس اللازمة؛ لا مشاركة parent-child بين workspaces. Registry العالمي لا يخزن executable code.
3. أضف RPC/transaction للاعتماد والحصة/idempotency والـcanonical solve key وإنشاء queue envelope atomic. أضف RPC finalizer تقفل fence/membership/run وترفض generation/digest/attempt قديمًا. يضمن OR admission وerase route upsert/lock للفنس حتى عند غياب الصف؛ erase يضع deleting/increment generation قبل sweep، ولا يستخدم `workspaces.status=deleting` لأن القيد الحالي لا يسمح بها.
4. قبل الترحيل، عالج كل workspace لديه `erasure_requests.status IN ('requested','soft_deleted','completed','confirmed')` أو حالة تاريخية غير محسومة: الطلب المفتوح يضع fence deleting، والطلب المكتمل/المؤكد ينشئ admission tombstone. إنشاء `or_workspace_fences` عند غيابه مشروط بفحص ذري لسجل erasure، وطلب المحو المفتوح يمنع OR admission حتى بعد اكتمال legacy sweep. كل مسار في erasure route، بما فيه إعادة الطلب المفتوح مبكرًا، يضمن fence قبل أي return عبر RPC/transaction ذرية؛ لا يكفي مسار الإنشاء الأول. يكتب إكمال erasure الـtombstone ويحدث request status ذريًا قبل أي حذف workspace، ويستثنيه من مسح سجلات الإزالة ومن workspace cascade؛ لا تعتمد الاحتفاظ الدائم به قبل اعتماد أساس الاحتفاظ والخصوصية، وحتى اعتماده تكون admission fail-closed.
5. أضف tenant OR tables إلى سجلي retention/erasure الحاليين، وglobal model registry إلى تدفق audit/retention منفصل؛ أضف soft-delete columns المطلوبة وparity test تراكميًا من migrations بالترتيب واختبارات cascade/soft-delete والنتيجة المتأخرة أثناء erase/membership revoke. مدد الاحتفاظ الدقيقة ومصير report/decision عند erase تتطلب اعتماد مالك المنتج؛ حتى ذلك، الاختبارات ببيانات اصطناعية فقط ولا تخزن بيانات workspace حقيقية.
6. قارن فرق الملفات المشتركة بتعديلات المصدر غير الملتزمة. لا تنسخ أو تدمج/تسقط تعديلات المستخدم؛ وثّق reconciliation patch فقط بعد إثباته.
7. تحقق: migration replay من clean DB ومن baseline السابقة، `compliance-privacy`/erasure/RLS/authorization tests، واختبارات legacy open erasure + completed tombstone، وألا يقبل stale finalizer نتيجة بعد fence.

### المهمة 5 — TypeScript application service وsync API

**الملفات:** `apps/web/src/lib/or/application/`, `apps/web/src/lib/or/adapter/`, `/api/workspace/[id]/or/` routes واختبارات API.

1. اختبارات session auth، explicit workspace ID، owner/admin confirmation، role checks، model unsupported, stale digest, idempotency same/mismatched payload, quota race، solver down/timeout/invalid response، cancel/delete race.
2. نفذ dependency-injected application service وPython Adapter؛ server-only audience auth، timeout/circuit breaker، no auto retry لنتيجة غير حتمية، contract/schema validation قبل وبعد الخدمة.
3. أنشئ lifecycle draft → complete → selected → confirmed → solving → verified → report → decision. التأكيد يثبت actor/spec digest/model/version/assumptions/scenarios. كل تغيير يصدر version جديدًا ويطلب تأكيدًا جديدًا.
4. نفذ canonical solve-key lookup بحيث تعيد إعادة الطلب نفس run/report. 409 لاختلاف payload، quotas حجز ذري، وfenced finalization من RPC فقط.
5. تحقق: اختبارات route وapplication، authz matrix لكل role، property tests للعزل، typecheck/lint.

### المهمة 6 — LP end-to-end (أول family قابلة للاستخدام)

**الملفات:** domain model LP، Python HiGHS mapping، TS verifier، golden LP corpus والتقرير.

1. أضف حالات للهدف/قيود متسقة/غير متسقة، bounded/unbounded، units، dual ranges، tied optimum، objective zero/gap sign، relaxation weight، التقريب.
2. نفذ LP budget/resource allocation للمتغيرات المستمرة فقط مع absolute/relative tolerances، unit scale، overflow policies وconfiguration pinned. ترفض العقدة integer/binary ضمن `allocation_lp`؛ integrality rules تخص MIP في المهمة 10. كل قيد eligible له relaxation fields يوافق عليها المالك.
3. أضف تقرير LP وحساسية كل coefficient/bound قابل للتغيير خلال range الموثق؛ اختبر التعادلات وpost-rounding verifier.
4. تحقق: Python+TS goldens، property/fault tests، repeatability في image ثابت، latency على corpus معلن.

### المهمة 7 — Dashboard وagent-tool واجهة موحدة

**الملفات:** Dashboard route/components، `apps/web/src/app/api/workspace/[id]/or/.../tools` أو واجهة tool server مناسبة للمشروع، رسائل `ar.json` و`en.json` واختبارات UI/API.

1. أضف tests على default-disabled feature flags منفصلة لكل model family، workspace switching، draft resume/question-one-at-a-time، confirmation summary/digest/model/scenarios، report/error/status, owner decision/re-solve.
2. ابنِ تجربة Dashboard gated، وبروتوكول tool داخلي موحد مستهلك عبر Dashboard وأي Agent مخول. لا تستدعِ HERMAS؛ احفظ adapter قابلاً لإعادة استخدامه بعد readiness مستقلة.
3. التقرير يعرض typed fact IDs بأرقام ar/en، بدائل مثبتة، حالة/حدود الحل، أدوات الحساسية/السيناريوهات وقرار المؤسس. لا يمرر أرقام LLM أو نص غير مربوط بدليل.
4. تحقق: component/API/i18n tests، keyboard/accessibility smoke، عدم ظهور الميزة عند إغلاق gate، وقبولها للمستخدم المخول فقط.

### المهمة 8 — queue والـworker للطلبات الكبيرة

**الملفات:** migration/RPC queue، `apps/web/src/lib/or/jobs/`, worker-control routes، Python worker loop، queue integration tests.

1. أضف اختبارات at-least-once redelivery، visibility expiry، duplicate claim/submit، worker crash/reclaim، stale fence، cancel، quota once، dead-letter/archive، no PII in envelope. يستهلك claim ticket موقّعًا single-use، ثم يصدر completion ticket مستقلًا single-use يربط audience/job/run/attempt/fence/spec digest/expiry/jti؛ يرفض replay وcallbacks القديمة، ويُبطل عند cancellation/erase/membership revocation.
2. تحقق preflight على Supabase Queues/PGMQ في البيئة المحلية/المستهدفة دون قاعدة حية. إذا تعذر، طبّق durable alternative واختبر نفس semantics قبل المتابعة.
3. نفذ admission thresholds، atomic enqueue مع run، leased worker يطلب من Next payload رقميًا وتذكرة قصيرة العمر، solve ثم callback؛ لا يقرأ Python DB أو queue مباشرة.
4. أضف poll/resume/cancel/status API وmetrics queue age/attempts. أوقف إعادة المحاولة عند user cancellation، erase fence أو terminal invalid model.
5. تحقق: queue integration/recovery tests وحالات worker shutdown/timeout وقياس P95 لنهاية المستخدم.

### المهمة 9 — Registry وإدارة النموذج وrollout

**الملفات:** model metadata/RPCs, Admin UI/workflow، selector policy config, audit tests.

1. اختبر transitions draft/approved/canary/active/disabled/rollback، admin permission، immutable version، stale approval، rollback بعد فشل golden.
2. أضف نموذج library metadata، reviewer/admin approval، selector rule version، staged flag، rollback لموديل سابق، limits/known restrictions/golden evidence.
3. لا يقبل selector إلا model code whitelisted وإصدار registry approved/active؛ لا تنفذ DB code. ابدأ بجعل flags للعائلات مغلقة افتراضيًا، ولا يُسمح بأي family implementation لاحق بتفعيلها ذاتيًا.
4. تحقق: tests للصلاحيات وrollout/rollback، عدم تأثير feature gates على المسارات القائمة.

### المهمة 10 — MIP portfolio family

**الملفات:** MIP domain/schema mapping، verifier، fixtures وreport.

1. اختبر binary/at-most-k/exactly-k، dependencies/eligibility، resource budgets، no feasible solution، incumbent/bound/gap، timeout/partial result، tie set، relaxation policy.
2. نفذ MIP بسقف ثوابت وحد nodes/threads/seed موثق، best-feasible timeout يظهر provisional مع تحذير. لا تعتمد provisional run كقرار نهائي.
3. أضف canonical tie-break second stage عند اكتمال optimality، وأعد إثبات القيود والجap/status. MIP sensitivity يمسح كل مدى مؤهل بدقة معلنة.
4. لا يبدأ تفعيل MIP إلا بعد اكتمال المهمة 9 ومرور عقده وverifier وgoldens/repeatability، ويُراجع Admin version ويُفتح flag مرحليًا مستقلًا. يلزم AC-4 solver determinism للـtimed case أو يتوقف الإصدار لحين تغيير إعدادات solver وإثباتها؛ لا يوجد waiver في V1 دون اعتماد تغيير AC/scope رسمي.
5. تحقق: MIP verifier/goldens/fault/property/repeatability على صورة runtime مثبتة، queue path عند oversize.

### المهمة 11 — WSM MCDA family

**الملفات:** WSM model implementation، schemas/fixtures، TS verifier وrenderer.

1. أضف اختبارات criterion direction/weights/scales/normalization/missing values/constant criteria/ties/duplicate alternatives/numerical bounds.
2. نفذ Weighted Sum Model فقط؛ يعيد verifier احتساب كل scores/ranks. لا solver status/gap غير منطبق.
3. sensitivity sweeps لكل criterion/alternative input وpairwise thresholds عند تحقق الشروط؛ report يصف exact range/resolution.
4. لا يبدأ تفعيل WSM إلا بعد اكتمال المهمة 9 ومرور عقد MCDA وverifier وgoldens/Arabic-English rendering، ويوافق Admin على model version والـflag المستقل.
5. تحقق: all-rank reference cases، fault injection، Arabic/English facts attribution، typecheck/lint.

### المهمة 12 — سيناريوهات، الحساسية، infeasible relaxation

**الملفات:** scenario service/API/tests، sensitivity module، relaxation LP/MIP models وreports.

1. اختبر base/optimistic/pessimistic provenance والـdiff؛ لا احتمال/Monte Carlo. كل run مستقل ويعيد verifier.
2. احصر كل parameter/قيد قابل للتغيير؛ لكل واحد إما range uncertainty موثق أو تأكيد مالك صريح أنه ثابت/مستثنى بمصدر وسبب. اطلب النواقص سؤالًا واحدًا بكل دورة، ولا تدعِ AC-6 مكتملًا مع مدخل decision-relevant غير مصنف. حلل كل range وقدم أعلى ثلاثة فقط بعد توفر ثلاثة inputs على الأقل؛ أقل من ذلك يمنع التوصية المكتملة وفق AC-6. وافحص flips المكتشفة بدقة/حدود معلنة.
3. نفذ weighted minimum-slack analysis على constraints التي أذن بها المستخدم فقط؛ مقارنة objective/slacks، verifier، approval قبل إنشاء revised spec. غياب القيود المؤهلة/الأوزان يمنع احتساب AC-5 ولا يسمح بتوصية infeasible مكتملة أو فتح بوابة العائلة العامة. لا تدعِ minimal IIS أو global least خارج الأوزان والنطاق.
4. تحقق: property/golden tests لكل family، report-number facts، scenario retry/idempotency، وحالات AC-5/AC-6 المانعة للتوصية/الإطلاق.

### المهمة 13 — Outcome tracking وrunbooks

**الملفات:** outcomes API/UI/tests، `docs/runbooks/or-operations.md`, metrics.

1. أضف owner-only outcome entry مع metric/unit/source/time/decision linkage؛ آلية مقارنة error/drift بدون تعديل تلقائي لأي افتراض أو نموذج.
2. أضف runbooks أسبوعية/شهرية/ربع سنوية، alert thresholds، privacy-safe telemetry، solver upgrade/rollback/deprecation، privacy deletion/retention checklist.
3. تحقق: tenant isolation/outcome provenance، audit trail، no auto-learning regression.

### المهمة 14 — Golden corpus وrelease gates

**الملفات:** `services/or-engine/tests/golden/`, `packages/or-engine-core/tests/golden/`, `docs/or/`.

1. أضف 30 حالة لكل family بحلول مرجعية معروفة ومصدر مستقل، و3 على الأقل لكل model جديد؛ غطّ جميع solver statuses، الحدود، ties، scenarios، units/tolerances، وsecurity/failure injection.
2. أضف reproducibility test: exact repeat للـcanonical request عبر idempotency/run cache، repeated solver calls on pinned image/config/work limit لكل status بما فيه timed-feasible MIP. **MIP release blocker:** إذا لم تثبت fixtures نفس status/objective/vector أو declared tie set للـtimeout، لا تفعّل MIP؛ غيّر إعداد/تصميم solver وأعد الاختبارات، أو أوقف تفعيله إلى أن يعتمد مالك المنتج تعديل AC-4 ونطاق PRD/SPEC/التصميم رسميًا قبل أي release. cache وحده لا يثبت solver determinism.
3. أضف AC-3 report scan بعد Arabic/English rendering (no unsupported/wrong alternative/unit attribution)، AC-2 يرفض 100% من fault set، وAC-7 workspace matrix صفر cross-tenant.
4. لكل family flag/بوابة مستقلة تمنع تفعيلها حتى تمر عقدها وverifier وfault/golden suite ومراجعة Admin؛ MIP له AC-4 gate الخاص به، وكل family لها AC-5/AC-6 gates المانعة للتوصية المكتملة والإطلاق عند عدم استيفائها. لا تكفي بوابة family أخرى لفتحها.
5. لا يُفتح public release لأي family قبل 30 golden cases مستقلة لها، ومراجعة آخر 50 pilot run يدويًا، وقياس 30-second end-to-end P95 للـS/M، queue recovery/age، security audit، rollback drill، ومضيف/منطقة/auth/quotas/retention معتمدة، واعتماد أساس الاحتفاظ بـadmission tombstones.
6. تحقق: full relevant TypeScript test suite، Python suite، lint/typecheck/build، local Supabase migration replay/RLS tests، load and outage drills. سجل نتائج كل بوابة وبيئة القياس في تقرير الإطلاق.

## مراجعة الاكتمال

بعد كل مهمة، يجري root diff review ثم reviewer مستقل غير منفذ للمهمة. بعد اكتمال التسلسل، مراجع نهائي يهاجم كامل الشجرة (security, numerical validity, tenant isolation, reports, operations); يعاد العمل حتى لا تبقى BLOCKER/IMPORTANT. لا دمج/نشر/Production migration في هذه الخطة. لا تبدأ أي مهمة قبل أن يراجع المستخدم هذه الخطة ويعتمد نطاقها، كما يطلب سير Superpowers.
