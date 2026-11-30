# تصميم محرك بحوث العمليات والتحسين داخل HERMAS

**التاريخ:** 2026-11-29  
**الحالة:** قيد التدقيق الهندسي التكراري؛ إعادة تدقيق مستقلة مطلوبة بعد تحديث التصميم والخطة بنتائج الجولة الخامسة  
**النطاق:** تحليل وثيقة PRD/SPEC/SOP المرفقة ومطابقتها ببنية AI_OS الحالية، ثم تصميم تكامل مرحلي قابل للتنفيذ دون استبدال مسار الوكيل القائم.

## 1. النتيجة المطلوبة

إضافة محرك حسابي حتمي يدعم قرارات الشركات ذات القيود، بحيث يظل النموذج اللغوي مسؤولًا عن فهم طلب المؤسس وصياغة شرح مفهوم، ويظل حساب الحل والتحقق من صحته في كود متخصص. يحتفظ النظام الحالي بملكية الدخول والمصادقة والعضوية والحدود والتخزين وعرض القرار. لا ينفّذ المحرك قرارًا نيابة عن المؤسس.

المخرج الأول من هذه الوثيقة هو تصميم وخطة مرحلية. لا تمنح هذه الوثيقة إذنًا لتشغيل ترحيلات قاعدة بيانات أو نشر خدمات أو تعديل مسار المنتج قبل مراجعة التصميم والموافقة عليه.

## 2. ما يظهر في المشروع الحالي

- المشروع monorepo بـ npm workspaces؛ خط الأساس المتحقق في `main` عند `e1b38aa` يستخدم Next.js 16.4.6 وZod 4 وReact 19 وTypeScript وSupabase. أُدرج هذا الإصدار في الأساس الحالي؛ يبنى OR فوقه داخل worktree ولا يعيد ترقية framework أو lockfiles بلا حاجة محددة.
- أدوات الوكيل في `packages/tools`، ومنها حسابات إحصائية حتمية، وواجهات Zod/أدوات، وتقارير. لا توجد حاليًا حزمة أو خدمة OR مخصصة.
- مسار `/api/agent` يجمع ميزانية تشغيل كلية 90 ثانية وتتبعًا للمراحل؛ الكود الحالي يضم dispatch اختياريًا لـHERMAS بمهلة 20 ثانية. أكد مالك المنتج أنه لم يعمل تشغيليًا حتى الآن؛ لم تتحقق هذه الإفادة باختبار إنتاجي. وجود dispatch واختبار wiring في المستودع لا يثبت readiness أو runtime success، لذلك لا يعتمد OR V1 على HERMAS.
- هوية النطاق في قاعدة البيانات هي `workspace_id`، وسياسات RLS مرتبطة بعضوية مساحة العمل. جدول `decisions` الحالي مخصص لقرارات صلاحية الفكرة (`go/iterate/stop/test_more`) ولا يمثل سجل قرارات OR عامًا.
- النشر الموثق هو Vercel، والمهام المسجلة فيه مهام صيانة مجدولة. لا يظهر طابور عام لتشغيل مسائل التحسين.
- عند بداية التنفيذ على `e1b38aa`، أظهر `git status` وثيقتي OR untracked فقط ولا تظهر تعديلات ملفات التطبيق المحلية المذكورة في جولات سابقة؛ كما أن تحديث Next.js 16 ونقل middleware إلى proxy موجودان في خط الأساس الحالي. يبدأ التنفيذ في worktree من commit معلوم مع نسخ وثيقتي التصميم والخطة وحدهما، ثم يعاد فحص حالة المصدر قبل أي دمج.

**وثيقة المصدر:** `D:/Downloads/PRD + SPEC + SOP — محرك بحوث العمليات والتحسين (OR & Optimization Engine).md`.

## 3. مراجعة وثيقة المتطلبات

الوثيقة تحدد قيمة المنتج ومبادئ مفيدة: فصل الفهم عن الحساب، تأكيد الافتراضات الحرجة، حفظ حالة الحل والفجوة، التحقق المستقل، عزل بيانات الشركات، وعدم تنفيذ القرار تلقائيًا. لكنها ليست جاهزة للبناء دون ضبط النقاط التالية:

1. **اتساع V1:** تشمل الوثيقة تسع فئات قرار مختلفة (تخصيص موارد، محفظة، جدولة، roadmap، MCDA، تسعير، سيولة، black-box، ومخزون) وعدة عائلات رياضية. يبدأ الإطلاق بثلاثة عقود نماذج فقط، والباقي يبقى خارج التفعيل حتى يمر كل نموذج ببوابته.
2. **التعبيرات الحرة:** حقول `expression` النصية في المثال تتعارض مع حظر تنفيذ كود مولد. تستخدم المواصفة شجرة تعبيرات typed ومحدودة أو قوالب نموذج مسجلة؛ لا `eval` ولا Python/SQL يقدمهما المستخدم أو LLM.
3. **معنى الأمثلية:** `OPTIMAL` يصف حالة الحل بالنسبة إلى النموذج وبحدود الدقة العددية، ولا يثبت أن البيانات أو الافتراضات تمثل الواقع. لا يُستنتج منه وحده مستوى ثقة مرتفع في القرار.
4. **التحقق العددي:** الحلول العائمة لا تحقق دائمًا مساواة رمزية دقيقة. يعرّف كل نوع نموذج سياسة وحدات ودقة وtolerances، ويعيد Verifier حساب القيود والهدف من المواصفة الأصلية دون الاعتماد على دالة بناء نموذج الـSolver.
5. **حالات الحل:** لا تكفي الحالات الخمس المذكورة. يجب الفصل بين انتهاء المهلة مع حل feasible وبدون حل، النموذج غير الصالح، خطأ عددي، الإلغاء، فشل الخدمة، وفشل التحقق. يكون gap رقميًا فقط عندما يقدمه Solver ويكون معناه صالحًا لذلك النوع.
6. **الأرقام في التقرير:** فحص regex بعد إنشاء نص حر لا يضمن «صفر أرقام بلا مصدر». تُعرض النتائج العددية من حقول تقرير typed مولدة بالكود، ويقتصر شرح LLM على الحقول الموثقة؛ أي رقم حر لا يمر إلى النسخة النهائية.
7. **قابلية إعادة الإنتاج:** seed وحده لا يكفي. يسجل كل تشغيل hash للمواصفة والبيانات، إصدارات كود النماذج وSolver والاعتماديات، إعدادات المهلة والدقة وعدد الخيوط، وحالة الحل. تعد الحلول متكافئة إذا تحققت القيود واتفقت قيمة الهدف ضمن tolerance، حتى لو وُجد أكثر من حل أمثل.
8. **الخلط بين المستأجر ومساحة العمل:** يستخدم التصميم `workspace_id` بما يطابق المشروع، مع `requester_user_id` وسياق العضوية الذي يتحقق منه التطبيق.
9. **التخفيف من القيود:** اقتراح أقل تخفيف مسألة تحسين إضافية وليس نتيجة مجانية أو مضمونة. يُعرض بوصفه اقتراحًا منفصلًا ولا يغيّر القيود أو يعيد الحل دون موافقة المؤسس.
10. **التعلم من النتائج:** تُسجل النتائج الفعلية لاحقًا للمراجعة؛ لا تعدّل تلقائيًا افتراضات أو معاملات أو قواعد اختيار النماذج في V1.

## 4. البدائل المعمارية

### A. إبقاء كل الحسابات في TypeScript داخل Next.js

يقلل عدد الخدمات ويحافظ على نشر واحد، ويلائم الحسابات البسيطة مثل WSM أو قواعد قرار مغلقة. لكنه يجعل دعم عائلات OR المطلوبة مرهونًا بإيجاد solver مناسب وصيانته داخل بيئة Node، ويرفع مخاطر إعادة تنفيذ خوارزميات متخصصة يدويًا.

### B. خدمة Python مستقلة خلف Adapter TypeScript — المسار المختار

تبقى المنصة مسؤولة عن المستخدم ومساحة العمل والتأكيد والتقارير وSupabase. تتحقق أداة TypeScript من الطلب ثم تتصل بخدمة Python مخصصة للحل. يسمح ذلك باستخدام HiGHS لـLP/MILP وإضافة عائلات أخرى لاحقًا دون إعادة بناء الوكيل. يتطلب تشغيل خدمة إضافية وعقد HTTP مضبوطًا ومراقبة نشرها.

### C. Python ضمن نشر Vercel الحالي

الخيار قابل للتقييم بجدية: أصبح Python Runtime في Vercel متاحًا عمومًا منذ أكتوبر 2026، كما تدعم الخدمة FastAPI والحاويات والاتصال الداخلي بين الخدمات. لكن Vercel Services والحاويات ما زالت في Beta، ويجب قياس توافق HiGHS/native libraries وأمن service binding وقيود العمل الطويل والتكلفة على المشروع الفعلي قبل اعتماده. لذلك يثبت التصميم خدمة Python قابلة للنقل خلف adapter، ويبقي المضيف قرارًا مبنيًا على spike موثق؛ لا يفترض مزودًا ولا يستبعد Vercel اعتمادًا على معلومات قديمة.

**الاختيار:** اختار المستخدم خدمة Python مستقلة خلف Adapter. يظل التطبيق الحالي واجهة التحكم ومصدر الصلاحيات والبيانات. لا يفترض هذا الاختيار منصة استضافة بعينها؛ يُحسم هدف النشر في بوابة تسبق تجهيز الإنتاج بعد التحقق من توفر الحساب والمنطقة والتكلفة وإمكان المصادقة بين الخدمتين. يجب أن تكون الخدمة container-portable.

## 5. حدود المنتج

### ضمن المرحلة الأولى

- أداة واحدة موحدة لاستدعاء قرار محسوب عبر واجهة خادم في المنصة الأساسية، مع Adapter قابل لإعادة الاستخدام بواسطة HERMAS بعد اجتياز readiness gate؛ لا يعتمد V1 على تشغيل HERMAS.
- نموذج تخصيص موارد خطي LP، ونموذج اختيار محفظة محدود MIP، ومفاضلة MCDA واحدة ذات أوزان يحددها المستخدم.
- صياغة Problem Spec ومراجع البيانات والفرضيات، خطوة تأكيد قبل الحساب، حل محدود الموارد، Verifier مستقل، تقرير قرار قابل للمراجعة، وحفظ كل محاولة وقرار المؤسس.
- تحليل حساسية محلي مضبوط بتغييرات معلومة. لا يسمى تحليلًا شاملًا إن لم يكن كذلك؛ تختلف الطريقة حسب عائلة النموذج.
- مسائل S/M ترد بتقرير متحقق منه خلال ≤30 ثانية P95 من قبول طلب solve المؤكد حتى تسليم التقرير. يقاس solver compute time كجزء من هذه الرحلة لا كبديل لها. المسائل التي تتجاوز سقف sync المعلن تقبل كـasync jobs durable مع حالة queued/running/done/failed وpoll/resume؛ لا تنتظر اتصال HTTP مفتوحًا. حدود الحجم/التزامن توقف الطلب بأمان عند الوصول لسقف الموارد.

### خارج المرحلة الأولى

الجدولة/CP-SAT، التسعير غير الخطي، Monte Carlo، black-box/Optuna، EOQ والتخصيص التلقائي للافتراضات مؤجلة. async job infrastructure مطلوبة للـlarge problems وتخدم العائلات المدعومة فقط. outcome tracking والتحسين المقاس/الصيانة، وواجهة اعتماد النماذج في Admin تضاف بمرحلة تشغيل لاحقة قبل الادعاء بإكمال دورة التشغيل (انظر §12).

### نطاق إطلاق V1 المعتمد في التصميم

تشمل V1 ثلاث عائلات بعقود منفصلة: تخصيص موارد LP، اختيار محفظة MIP، وMCDA بطريقة Weighted Sum Model (WSM). هذا قرار نطاق لهذا التصميم بما يطابق محاور Roadmap ويتيح شريحة متكاملة قابلة للتحقق؛ لا تُفتح عائلة أخرى قبل إضافة نموذجها وحالاتها الذهبية ومراجعتها. ينفذ LP وMIP عبر HiGHS؛ WSM خوارزمية حتمية صغيرة. هذا لا يجيز تفعيل أي عائلة قبل بوابات القبول أدناه.

## 6. المعمارية المقترحة

```mermaid
flowchart LR
  U[المؤسس / Agent tool] --> W[Next.js: auth وworkspace وquota]
  W --> G[واجهة OR مستقلة عن HERMAS]
  G --> A[TypeScript Adapter + contract validation]
  A -->|sync within cap| P[Private Python OR Service]
  A -->|large request| Q[Supabase durable queue + leased worker]
  Q --> P
  P --> S[Family Registry + HiGHS / WSM]
  S --> R[Solver result + metadata]
  R --> V[Verifier مستقل في TypeScript]
  V -->|fenced finalization| G
  W --> D[(Supabase: workspace_id + RLS + OR records)]
  G --> X[Structured Report + founder decision]
  H[HERMAS بعد اجتياز readiness gate] -. استهلاك لاحق عبر نفس Adapter .-> G
```

- تبقى خدمة الحل عديمة الحالة ولا تتصل مباشرة بقاعدة Supabase ولا ترى مفاتيحها. في async mode تعمل عملية worker داخل service container لكنها تستلم الـnumeric payload من worker-control API الخاصة بالمنصة وتعيد النتيجة إليها؛ لا تقرأ PGMQ أو قاعدة البيانات مباشرة. queue envelope وjob ticket لا يحملان PII.
- يظل TypeScript Adapter هو الحد الوحيد بين المنصة والخدمة: endpoint خاص لا يقبل استدعاءً عامًا مجهولًا، مصادقة خدمة-إلى-خدمة قصيرة العمر audience-bound/TLS بحسب المضيف المختار، مهلة وtrace، تحقق المدخلات والمخرجات، وتصنيف للأخطاء. لا يستدعي المتصفح خدمة Python مباشرة. لا تسجل الخدمة سوى request correlation opaque وقياسات التشغيل، لا محتوى Problem Spec.
- يكرر Python validation الدلالي والحجمي للعقد قبل بناء solver ويضع حدودًا للعملية/الذاكرة؛ لا يثق بصحة Adapter وحده. لا يسجل أو يعيد نصوص prompts أو أسماء/مصادر أو معرفات workspace/user. يطبق Adapter rate/size/deadline caps ولا يعيد الطلبات تلقائيًا إلا عندما يكون solve idempotent.
- يحدد عقد HTTP versioned endpoint/payload/result/error، وrequest correlation opaque، وتصرف timeout/cancel/retry. `4xx` للطلب غير الصالح/غير المدعوم، `409` لمفتاح idempotency ذي محتوى مختلف، `429` لحصة/حد معدل مستنفد، وأخطاء الخدمة `5xx` بتصنيف غير كاشف للمدخلات. لا تخفي retry status غير حتمي للمحرك.
- worker-control API لا يقبل مستخدمًا عامًا. يتحقق من هوية خدمة worker؛ يستهلك claim request بعملية ذرية ويصدر `claim_ticket` قصير العمر single-use موقّعًا ومقيّدًا بـ`aud=or-worker-claim` وopaque `job_id/run_id` و`attempt` و`fence_generation` و`spec_digest` و`exp/jti`. عند نجاح claim تستهلك المنصة JTI وتصدر `completion_ticket` جديدًا موقّعًا ومقيدًا بـ`aud=or-worker-complete` وبنفس job/run/attempt/fence/digest مع JTI وexpiry مستقلين. تستهلك completion ذرّيًا عند callback. replay أو callback من attempt/fence قديم مرفوض. user cancellation/deletion/revocation يبطل ticketين ويمنع finalizer. لا يحتوي ticket/payload على user/workspace IDs أو PII.
- لا توضع خدمة الحساب داخل الملف الضخم `apps/web/src/app/api/agent/route.ts`. يضاف لها اتصال من طبقة application/tool واضحة مع injection للعميل في الوحدات القابلة للاختبار. يخدم Adapter واجهة الخادم الأساسية الحالية، ولا يعتمد على نجاح HERMAS.
- لا يستخدم OR مهلة HERMAS العامة الحالية ولا يرفعها. يحدد للمحرك deadline وbudget معزولان؛ وبعد أن يجتاز HERMAS اختبار الجاهزية يمكن توصيله بالأداة نفسها. عندها يجب أن يكون وقت dispatch خاصًا بقدرة OR أو مسار عمل مستقل، وألا يغير مهلة HERMAS العامة للطلبات الأخرى.
- لا يغيّر المسار الحالي افتراضيًا. لا يظهر للمستخدم خيار OR حتى يكتمل عقد الأداة والتحقق والتخزين وبوابة الإطلاق.
- أول تكامل يبقى قراءة/توصية فقط. أي تنفيذ خارجي أو داخلي ذي أثر يتبع بوابة موافقة مستقلة موجودة في المنصة.

## 7. عقد Problem Spec الآمن

مصدر العقد البنيوي الوحيد هو JSON Schema محفوظ بالإصدارات في المستودع؛ TypeScript يستخدم Ajv عند التشغيل مع typed discriminated union مفحوص باختبارات أنواع، وPython سيستخدم المخططات والfixtures ذاتها للتحقق المستقل. لا ندعي أن TypeScript types مولدة آليًا أو مساوية آليًا لكل تفصيل schema؛ أي تغيير schema يجب أن يحدّث typed projection والfixtures في التعديل نفسه ويجتاز مراجعة parity. العقد versioned وdiscriminated حسب عائلة النموذج؛ يمنع استخدام بنية LP العامة لتفسير MCDA أو العكس. يبدأ المستخدم بمسودة، ويختار التطبيق `model_key` وإصداره وسبب الاختيار حتميًا على الخادم بعد اكتمال المواصفة. لا يختار LLM أو المتصفح solver أو model version.

**العقود المشمولة في V1:**

- `allocation_lp`: متغيرات مستمرة فقط (continuous)، معرفاتها فريدة ولها حدود ووحدات، مع معاملات هدف خطية واتجاهات قيود وحدودها ومجال زمني عند انطباقه. لا يقبل integer/binary؛ القرارات المتقطعة ممثلة كبدائل في `portfolio_mip` فقط، وأي تخصيص موارد متقطع عام خارج V1. لكل قيد `relaxation_policy` اختياري يضم enabled، scale/unit-normalizer، وزن الأولوية، وmax violation، وتعرض قيمه للمؤسس قبل التأكيد. لا معاملات أو تعبيرات نصية قابلة للتنفيذ.
- `portfolio_mip`: قائمة بدائل/مشروعات بهويات فريدة، تكلفة/موارد وقيود أهلية/اعتماد محدودة ومسمّاة، واختيار ثنائي؛ يحدد العقد هل عدد المختار بالضبط أم بحد أقصى، وأفق القرار ووحدة القياس. القيود الكمية فقط قد تحمل `relaxation_policy` معلنًا؛ القيود المنطقية/الأهلية locked افتراضيًا ولا تُرخى إلا إذا عرّف لها نموذج typed مخصص ووافق عليه المؤسس. لا يفترض وجود جميع البدائل الممكنة.
- `mcda_wsm`: بدائل ومعايير وقيمها، اتجاه كل معيار، نطاق/مقياس معلوم أو قاعدة تطبيع محددة، أوزان غير سالبة مجموعها 1 بعد التطبيع، سياسة معلنة للقيم المفقودة، والمعيار الثابت، والتعادلات. يعاد اشتقاق درجات وترتيب كل البدائل من البيانات الأصلية.

كل قيمة ومدخل رقمي لها provenance ونوع مصدر ونسخة/بصمة. لا تعد قيمة صاغها LLM حقيقة حتى يؤكدها المستخدم أو يطابقها التطبيق مع مصدر موثوق. يخزن horizon عند انطباقه. لا تُقبل مراجع مصادر يرسلها العميل لإعادة استخدامها عبر workspaces؛ يحل التطبيق المراجع داخليًا ويتأكد من ملكيتها قبل الموافقة.

بعد التأكيد، يرسل Adapter إلى Python أقل حمولة عددية لازمة للحل مع معرفات opaque فقط؛ لا prompts ولا أسماء بدائل/مشروعات ولا URLs ولا user/workspace IDs. يرفض العقد الوحدات غير المتجانسة، المعرفات الناقصة/المكررة، الحدود المتناقضة، القيم غير finite، الحجوم فوق سقف family، والحمولات/المهل فوق الحدود. يثبت التطبيق `solver_limits`؛ لا يقبل خيارات Solver الخام من المستخدم.

## 8. التحقق والحالات العددية

يتحقق Verifier مستقل عن Python ومترجم Solver من نتيجة المحرك مقابل المواصفة canonical. التحقق من feasibility وصحة الهدف منفصل عن دليل الأمثلية: يحفظ النظام status الأصلي للمحرك، وincumbent، والbound، والـgap المقدم عند صلاحيته، وطريقة/وجود دليل الأمثلية، وإصدارات solver/runtime. لا يدعي تحققًا رياضيًا مستقلًا للأمثلية ما لم يوجد certificate مناسب؛ كلمة `OPTIMAL` تعرض كحالة solver المحددة في إعداداته ودقته.

قبل قبول أي نتيجة، يتحقق التطبيق أن متجه المتغيرات يحتوي بالضبط على كل المعرفات المطلوبة مرة واحدة بلا زيادة/نقص، وأن كل قيمة وسيطة ونهائية finite وضمن حد magnitude محدد، وأن الحدود والقيود مستوفاة. `allocation_lp` يسمح بالمتغيرات المستمرة فقط؛ تحقق integrality/binary يخص MIP وحده، ويتحقق من مجموعة البدائل المختارة المسموح بها. يعيد التحقق بعد quantization لأي كمية تدخل التقرير أو التوصية؛ إذا غير التقريب feasibility أو القرار، يرفض العرض أو يعرض دقة أعلى. WSM له مسار verifier خاص يعيد التطبيع، حساب كل درجة وترتيب كل البدائل ومعالجة التعادل. لا توجد حقول `gap` أو حالات `OPTIMAL` لعائلة MCDA.

**سياسة WSM المقترحة V1 (تحتاج اعتمادًا من مالك المنتج قبل فتح أي واجهة WSM):** يفسر `min_max` حدود القيم الفعلية بين البدائل مع استخدام `lower_bound`/`upper_bound` الإلزاميين في العقد كسياج مدى، ويطبق اتجاه benefit/cost؛ يفسر `range` الحدود المؤكدة مباشرة بمعادلة `(x-L)/(U-L)` للمنفعة و`(U-x)/(U-L)` للتكلفة؛ ويفسر `ratio` كـ`x/max(x)` للمنفعة و`min(x)/x` للتكلفة مع رفض أي قيمة غير موجبة. القيم خارج الحدود ترفض ولا تقص. `equal_score` يعطي 1 لكل بديل على المعيار الثابت، و`exclude` يحذف وزن المعيار الثابت ويعيد تطبيع بقية الأوزان، و`reject` يرفض. يستخدم verifier سياسة مسماة `wsm-normalization.v1` مرتبطة بإصدار النموذج، أوزانًا compensated، ترتيبًا تنازليًا، competition ranks، وترتيب معرّفات تصاعديًا داخل التعادل. ملف السياسة يثبت `absoluteTolerance=1e-8`, `relativeTolerance=1e-9`, `tieTolerance=1e-8` وست منازل عرض؛ تغيير أي منها يحتاج إصدار سياسة/نموذج جديدًا. يرفض عدم تعريف المقام أو تغيّر الترتيب بعد التقريب. هذه الصيغ اقتراح تقني للتنفيذ والاختبار وليست اعتمادًا تجاريًا؛ تظل بوابة WSM مغلقة حتى اعتمادها.

لكل `model_version` يسجل العقد الرقمي حتمًا `absolute_tolerance`, `relative_tolerance`, unit/scale conversion, و`integrality tolerance` لعائلة MIP فقط، وmax magnitude, zero-objective gap policy, rounding/quantization policy، وسياسة overflow. لا يرث نموذج حدًا افتراضيًا صامتًا. كل golden case يحتوي على expected objective/status وconstraint residual limits وaccepted solution/tie set. هذه القيم تراجع وتثبت قبل أول استدعاء Solver لذلك النموذج.

الحالات الموحدة family-aware: `OPTIMAL`, `FEASIBLE`, `INFEASIBLE`, `UNBOUNDED`, `TIMEOUT_WITH_FEASIBLE`, `TIMEOUT_NO_SOLUTION`, `UNKNOWN`, `MODEL_INVALID`, `NUMERICAL_ERROR`, `CANCELLED`, `SERVICE_ERROR`, `VERIFICATION_FAILED`, و`UNSUPPORTED_SIZE`. يحفظ status الأصلي وتفسير التحويل. `gap` وbound لا يملآن إلا عندما ينطبق معناهما ويكون مصدرهما محفوظًا؛ gap يحسب بإشارة وصفر objective بسياسة موثقة. أي mismatch أو قيمة غير صالحة يمنع إخراج توصية.

لا يدعي `INFEASIBLE` أصغر مجموعة قيود متعارضة. إن لم ينتج solver تشخيصًا، يعرض «لم يحدد solver مجموعة التعارض»، ولا يخترع قيدًا. عندما تحدد المواصفة قيودًا قابلة للتخفيف وأولويات/كلفة normalized مدخلة من المؤسس، يشغل النظام مهمة منفصلة تقلل مجموع slack الموزون لهذه القيود دون لمس القيود الثابتة، ثم يعيد التحقق من المقترح ويسجل تغييرات كل قيد. يسمى «أقل تخفيف» فقط نسبة إلى مجموعة القيود والأوزان المحددة؛ إن لم تتوفر هذه البيانات يطلبها عبر SOP أو يصرح بتعذر اقتراح تخفيف مثبت. المقترح لا يطبق ولا يعيد الحل حتى يراجعه المؤسس ويؤكد نسخة جديدة من المواصفة. أما إعادة الإنتاج فتحفظ التقرير immutable ويضمن replay له مطابقته. تكرر نفس solve بإعادة idempotent لنفس run/report. عند إنشاء run جديد لنفس المدخلات، تثبت صورة runtime وsolver وإعداداته وseed والخيوط وترتيب المعرفات؛ يثبت tie break lexicographic عبر مرحلة حل ثانية بميزانية معلنة. ينطبق اختبار المطابقة على القيمة المثلى والقيود وtie rule في بيئة ثابتة. إذا انتهى MIP بمهلة، يعرض أفضل incumbent مع gap/تحذير إذا تحققت feasibility، ويصنف كـpartial recommendation؛ لا يعتمد كقرار نهائي ولا يضمن تطابقه عند إعادة تشغيل wall-clock مختلفة.

## 9. التقرير والسيناريوهات والحساسية

التقرير النهائي سجل typed immutable بإصدار قالب ونسخة تقرير، ويربط كل claim رقمي بـ`fact_id` يضم القيمة والوحدة والمصدر والبديل والمقارن وطريقة الحساب. تُعرض الأرقام من renderer حتمي بعد التحقق، بالعربية والإنجليزية. لا يمرر نص LLM حر يحتوي ادعاءات رقمية إلى التقرير. يمكن للـLLM صياغة شرح محكوم بمعرفات حقائق مسموحة؛ أي رقم أو نسبة لا تطابق fact tuple، أو نُسبت لبديل/وحدة/مقارن غير صحيح، تمنع التقرير. يشمل التقرير الحالة وحدود solver والافتراضات والمخاطر والبدائل التي كانت فعلًا جزءًا من النموذج.

تنتج السيناريوهات الثلاثة (أساسي/متفائل/متشائم) من قيم ومديات يدخلها المستخدم أو مصدر موثوق، لا من افتراضات يولدها النظام. يوضح التقرير ما تغير في كل واحد، يعيد حل كل سيناريو كتشغيل منفصل، ويمرر كل نتيجة على Verifier الخاص بالعائلة. لا يسمى ذلك Monte Carlo أو تنبؤًا احتماليًا.

قبل ادعاء اكتمال FR-6، يسرد النظام كل parameter رقمي وكل قيد/حد قابل للتغيير من المواصفة، ويطلب من المالك range موثقًا أو تأكيدًا صريحًا أنه ثابت/مستثنى مع المصدر والسبب. لا يكتفي بغياب range للمدخلات الحرجة؛ أي مدخل decision-relevant غير مصنف يوقف التوصية المكتملة ويسأل عنه (سؤال واحد في كل دورة). بعد ذلك يمسح المحرك كل مدخل قابل للتغيير له uncertainty range مؤكد، لا top three فقط، لتحديد flips ضمن حدود النموذج. لكل مدخل يجرى تحليل family-aware كامل في مدى/دقة معلنة: LP عبر allowable dual/basis ranges وإعادة حل خارج النطاق؛ MIP عبر grid/sweep ثابت؛ WSM عبر إعادة ترتيب جميع البدائل وعتبات pairwise analytic حين تنطبق. بعد المسح يرتب المدخلات بحسب أكبر تغير مطلق في objective normalized على المدى، ويقدم أعلى ثلاثة مع إبراز أي flips أينما وجدت. يحفظ قيمة الأساس والمدى والدقة/عدد النقاط والوحدة والنتيجة والطريقة لكل input محلل. يصرح أن عدم العثور على flip يقتصر على المدى والدقة المختبرين؛ لا يدعي عتبة دقيقة إلا إذا bracketed/محسوبة بدليل. إذا كان أقل من ثلاثة inputs decision-relevant قابلًا للتحليل بعد استكمال النقص، يبين التقرير العدد والسبب ولا يصدر توصية مكتملة؛ لا يسمح تجاوز المالك بتجاوز AC-6 في V1. لا يبدأ توصية/إطلاق متأثر إلا بعد استيفاء ثلاثة inputs على الأقل أو تعديل رسمي لنطاق/AC قبل التنفيذ. إذا لم توجد بدائل مرفوضة أو مرشحة مصدرها موثق، يصرح التقرير بأنه لم يستطع ترتيبها ولا يخترع أسباب رفض.

يعرض التقرير «أدلة الثقة» لا احتمال نجاح غير معاير: مصدر كل مدخل، هل تأكد، عمر البيانات، مدى عدم اليقين، وما بقي مجهولًا، إضافة إلى حالة Solver ودليل optimality كإشارات منفصلة. لا يدعي V1 درجة احتمالية عامة لأن مقياس الاعتماد بالنتيجة يحتاج calibration وoutcome history. خطة المراقبة تحدد لكل قرار مؤشرات قابلة للرصد ومصدرها وتوقيت مراجعتها ومالكها؛ لا تدعي قياس مؤشرات ليس لها مصدر.

## 10. التخزين والعزل والتتبع

كل جدول ذي بيانات مساحة/مستخدم (requests/specs/runs/jobs/reports/decisions/outcomes/workspace fence) يستخدم `workspace_id NOT NULL` وRLS. تستخدم المفاتيح الأجنبية المركبة `(workspace_id, id)` بين أبنائه وآبائه كي لا يمكن ربط run/spec/report من مساحة عمل مختلفة حتى في المسارات ذات امتياز. `or_model_library` سجل metadata عالمي منفصل بلا `workspace_id`: بياناته غير تنفيذية، الوصول المباشر إليها مرفوض لعملاء tenant، وإدارته عبر API Admin server-only/RLS؛ له audit/version/retention موثق منفصل عن بيانات مساحة العمل. الأدوار: العضو المخول ينشئ مسودة ويقرأ التقارير؛ مالك/مدير مساحة العمل يؤكد المواصفة والافتراضات ويعتمد القرار أو يطلب إعادة الحل. كل route يعيد فحص المصادقة والعضوية والدور، لأن `proxy.ts` يستثني API routes. لا يعاد استخدام جدول `decisions` الحالي.

نواة البيانات المقترحة:

- `or_requests`: الطلب، workspace، صاحبه، وحالته.
- `or_problem_specs`: نسخ immutable من المواصفة وsnapshot/provenance المطلوبين لإعادة التحقق، وبصمة canonical.
- `or_runs`: كل محاولة وحمولة solver minimal/نتيجته الخام، وإصدارات runtime/solver والإعدادات والحالة والمدة والبصمة وبيانات verifier. لا تعاد بيانات Python كمصدر موثوق حتى يتحقق منها التطبيق.
- `or_jobs`: حالة async والـlease/attempt/fencing token ووقت الاستحقاق/الانتهاء والسبب النهائي. queue envelope يحتوي run ID opaque فقط؛ الـworker يسترجع snapshot الموافق عليه من الخادم.
- `or_reports`: JSON typed النهائي immutable مع نسخة renderer وقوالب الحقائق المعروضة.
- `or_decisions`: اعتماد/تعديل/رفض من المالك مرتبط بتقرير/تشغيل وبهوية actor وبصمة spec.
- `or_outcomes`: نتيجة فعلية لاحقة مع metric/unit/source/observed_at/owner، لا تغير النماذج تلقائيًا.
- `or_model_library`: metadata immutable لكل model key/version/schema/selector rule/limits/known restrictions/golden-set version/reviewer/approval/status؛ جدول عالمي بلا workspace ID، لا يخزن كودًا قابلًا للتشغيل، وصوله server-only/Admin. قواعد التنفيذ whitelisted في الكود وتتطابق مع metadata. يملك Admin انتقال الإصدار draft→approved→canary→active→disabled/rolled_back؛ يمنع Selector إصدارًا غير approved/active.
- `or_workspace_fences`: صف fence لكل مساحة، فيه generation/lifecycle/deletion timestamps وRLS/soft-delete. هذا السجل OR-specific مستقل عن `workspaces.status` الحالي (`active|suspended`)؛ يضمن انتقال erase atomic من دون توسيع قيد الحالة العامة. RPC طلب erase ينشئ fence بـ`INSERT ... ON CONFLICT` أو يقفل الموجود ويغيره إلى deleting/increment generation في معاملة واحدة قبل sweep. لا يعيد OR admission إنشاء fence مفقود على أنه active قبل فحص `erasure_requests`: أي طلب `requested` أو `soft_deleted` يغلق القبول؛ والطلب `completed` أو `confirmed` يُرحّل إلى admission tombstone. يطبق مسار المحو ذلك أيضًا عند إعادة طلب مفتوح موجود (الفرع الذي يعيد مبكرًا)، عبر RPC/transaction ذرية قبل return. اكتمال erasure يكتب tombstone ويحدّث حالة الطلب ذريًا في transaction/RPC واحدة قبل أي حذف workspace؛ لا FK cascade إلى workspace ولا صلاحية sweep لحذفه. OR admission ينشئ fence active فقط إذا لم يوجد سجل erasure مانع أو tombstone، ثم يقفله ويتأكد من active قبل إنشاء request/job. بذلك تُرفض إعادة فتح workspace المحذوف حتى إن أزيلت بياناته وصف fence.
- `or_workspace_admission_tombstones`: سجل منع admission دائم وصغير لمساحة انتهى محوها، بمفتاح workspace ومعرّف طلب المحو ووقت الإكمال فقط؛ لا FK cascade إلى workspace ولا صلاحية delete لمسارات OR/erasure العادية. يظل استخدامه مشروطًا باعتماد أساس الاحتفاظ/الخصوصية، ويغلق القبول افتراضيًا إذا تعذر إثبات حالة المساحة.

كل عملية solve تحفظ spec immutable؛ تأكيد المالك يربط `spec_version`, canonical digest, actor, model key/version, assumptions/scenarios المعتمدة. أي تعديل يبطل التأكيد السابق. المفتاح الفريد `(workspace_id, operation, idempotency_key)` مربوط ببصمة payload: التكرار بنفس البصمة يعيد المورد الموجود، وبصمة مختلفة ترد `409`. تنفذ قاعدة البيانات كذلك unique canonical solve key من `(workspace_id, spec_digest, model_key, model_version, solver_profile_digest, seed, run_generation)`؛ محاولة solve مطابقة تعيد run السابق (بما في ذلك queued/failed status) دون duplicate compute/charge. حجز الحصة وتغيير حالة الطلب إلى in-flight ذريان، مع استرداد الطلبات العالقة/الفاشلة بسياسة صريحة ودون تحصيل مزدوج.

**Finalization fencing إلزامي:** بعد solver response، لا يكتفي API بفحص عضوية ثم كتابة منفصلة. تستخدم معاملة/RPC واحدة تقفل سجل `or_workspace_fences` وmembership وrun بترتيب موحد، وتتحقق أن fence active، والمستخدم ما زال مخولًا، وأن run على نفس attempt/fencing token وspec digest وفي الحالة القابلة للإكمال؛ ثم تحفظ النتيجة المتحققة/التقرير وتغير الحالة كـCAS ذري. يبدأ مسار erase بإنشاء/قفل fence حتى لو لم يكن موجودًا، ثم يحوله إلى deleting/increment generation في معاملة قبل sweep؛ OR admission يستخدم upsert/lock نفسه ويتحقق من active. فتحسم الأقفال السباق: إما تثبت النتيجة قبل erase فتلتقطها عملية المحو، أو يسبق fence المحو فترفض الاستجابة المتأخرة. لا يغير هذا التصميم `workspaces.status` المقيد حاليًا إلى active/suspended. إلغاء/إعادة محاولة run يزيد fencing token؛ response من محاولة قديمة لا يمكنه إكماله. سحب عضوية actor يمنع finalization له، أما تشغيل worker الموثق فيربط إكماله بحالة workspace وrun ولا ينشئ قرار actor. خدمة Python لا تملك صلاحية Supabase أو وصولًا لمعرفات المستأجر.

قبل تخزين بيانات OR حقيقية، تضاف جميع الجداول إلى سجلي الاحتفاظ/المحو المتوازيين في TypeScript وSQL، وتوفر أعمدة `created_at` و`deleted_at` وretention period ومسار erase لكل جدول، أو توثق استثناء قانوني/منتجي معتمد بدل إدراجه آليًا. يضيف التنفيذ ترحيلًا جديدًا واختبار parity تراكميًا يقرأ تاريخ الترحيلات بالترتيب؛ لا يعدل ترحيلات تاريخية. كل FK مركب `(workspace_id, parent_id)` يتطلب unique/index مطابقًا `(workspace_id, id)` على الأب، وينبغي أن يثبت في migration لكل علاقة. يحدد تصميم المحو مصير تقارير القرار immutable مقابل طلب الحذف والاحتفاظ النظامي، ويحذف كل بيانات النتائج والتقارير وفق سياسة موحدة. سجل tombstone الأدنى استثناء موثق من sweep للبيانات التشغيلية، ولا يُعتمد تخزينه الدائم قبل اعتماد أساس الاحتفاظ/الخصوصية له؛ وحتى ذلك الاعتماد، تفشل admission مغلقًا عند غموض حالة الحذف. لا يبدأ OR ببيانات إنتاج قبل نجاح هذا العقد.

## 11. التفاعل مع المؤسس وسير الحالات

نقطة الدخول V1 هي تجربة Dashboard gated مع API مستقل تحت `/api/workspace/[id]/or/...`؛ لا route جديد داخل HERMAS ولا اعتماد على أدوات المساعد الحالية. يتطلب كل طلب `workspace_id` صريحًا ومصادقة مستخدم وفحص عضوية ودور داخل الـroute. المسار: intent routing → مسودة → تحقق اكتمال ووحدات → سؤال واحد عن أهم نقص بكل دورة محفوظة → اختيار family/model/version وشرح سبب الاختيار حتميًا → عرض المواصفة والبيانات والافتراضات والسيناريوهات والموديل المحدد → تأكيد owner/admin على بصمة immutable → حجز atomic للـquota/idempotency → حل محدود → تحقق مستقل → تقرير → اعتماد/تعديل/رفض → outcome اختياري لاحقًا. يحتفظ محرك OR بسؤال توضيح واحد في كل دورة؛ لا يعاد استخدام route التوضيح العام إلا بمحول يضمن سلوك OR المطلوب.

لا يستنتج النظام فرضية حرجة بصمت ولا يحل قبل التأكيد. التأكيد لا يثق بمراجع العميل ولا يكفيه session conversation. يحفظ التطبيق الحالة لاستئناف المسودة، وعند انقطاع الخدمة يعيد حالة مفهومة دون اعتبارها نجاحًا. لا تنفذ إعادة الحل تلقائيًا عند تغير المدخلات؛ تعرض diff وتطلب تأكيدًا جديدًا. عند سحب عضوية أو حذف workspace أثناء التشغيل، يوقف التطبيق الكتابة والاستجابة اللاحقة لذلك المستخدم.

## 12. مراحل التسليم وبوابات التوقف

1. **خط الأساس والعقد:** تثبيت commit أساس دون ضم تغييرات العمل المحلية، صياغة JSON Schema/OpenAPI family-discriminated وfixtures مشتركة، وثائق قرار الخدمة والخطأ/المهلة والحدود. لا تغيير في HERMAS.
2. **النواة العددية:** إنشاء خدمة Python/registry/حدود solver وتنفيذ LP model mapping الأساسي مع verifier مستقل وfixtures/goldens/fault tests محلية. هذه نواة رياضية فقط وليست feature/واجهة قابلة للاستخدام، ولا يخرج قرار أو تقرير للمستخدم.
3. **الأمن والتخزين:** ترحيل additive لـ`or_*` مع مفاتيح مركبة/RLS، سجلي الخصوصية والمحو، اختبارات parity/erasure/auth، idempotency والحجز الذري وworkspace/run fencing. لا بيانات حقيقية حتى تجتاز بوابة الخصوصية.
4. **application service وLP sync:** Adapter versioned، مصادقة service-to-service، route auth workspace، confirmation digest وquota/cache، ثم إكمال شريحة LP من المدخل وحتى نتيجة verified/report داخل API مع اختبار عزل. لا يستدعي HERMAS.
5. **واجهة الاستخدام الموحدة:** Dashboard gated + capability/tool API versioned تستعمل application service نفسها لأي agent مخول؛ تأكيد assumptions/scenarios، report immutable وقرارات owner/resume. تظل feature flag مغلقة حتى اكتمال LP وبوابات الأمان.
6. **مهام async للمدخلات الأكبر:** queue durable على Supabase Queues/PGMQ إذا دعم المشروع المستهدف ذلك بعد فحصه؛ transaction/RPC تضيف job وqueue envelope (run ID opaque)، وworker داخل Python service يطلب claim من worker-control API الخاصة بـNext، فتتحقق المنصة من role/state وتعيد numeric payload مع claim ticket short-lived. عند claim تنشئ المنصة completion ticket منفصلًا قصير العمر single-use ومقيدًا بنفس attempt/fence/digest؛ بعد solve يرسل worker النتيجة به، فيستهلكه finalizer ذريًا. لا يقرأ Python DB/queue. delivery على الأقل مرة واحدة؛ idempotent/fenced side effect يحمي retry. تحفظ الحالات وتدعم poll/cancel/expiry/reclaim وdead-letter/archive ومراقبة عمر أقدم رسالة. إذا لم يكن PGMQ متاحًا، تثبت بوابة queue بديل durable بنفس الضمانات؛ لا تشغيل متزامن غير محدود.
7. **الحوكمة وبوابة النماذج:** تنفيذ `or_model_library` وAdmin review/version registry وselector policy وflags مستقلة وrollback قبل أي تفعيل لعائلة؛ تبقى كل flags مغلقة افتراضيًا.
8. **MIP ثم WSM:** كل عائلة في شريحة رأسية مستقلة بعقدها وVerifier والحالات الذهبية. لا تبدأ شريحة العائلة قبل وجود بوابة اعتمادها وflag الخاص بها؛ ولا تفتح flag إلا بعد نجاح بوابتها المستقلة.
9. **سيناريوهات/حساسية والتشغيل التجريبي:** تنفيذ التغيير/الحدود المعلنة، مقاييس الحجم/التزامن/end-to-end، fault/tenant/reproducibility/load؛ مراجعة بشرية لكل golden regression وrollback. private pilot فقط حتى مراجعة آخر 50 run.
10. **Outcomes والتشغيل المستمر:** outcome recording بعد اعتماد المستخدم، مراجعة أسبوعية للانحراف، شهرية للنماذج والفشل، وربع سنوية للعزل؛ لا تعلم ذاتي. توصيل HERMAS بعد readiness منفصلة؛ solver families أخرى وOptuna لها قرار حوكمة مستقل.

كل مرحلة لا تتجاوز إلى التالية إذا أخفق عقدها أو تحققها أو عزلها. إضافة model version تتطلب 3 goldens على الأقل، مراجعة بشرية من Admin/Product Owner، تسجيل metadata/limits/known restrictions، تفعيلًا تدريجيًا بfeature flag، ومفتاح rollback يعيد آخر version compatible. لا يتغير النموذج افتراضيًا أثناء وجود runs مؤكدة على الإصدار القديم. المهاجرات تكون additive، مع مراجعة ledger وحالة قاعدة البيانات المستهدفة قبل أي تطبيق حقيقي. الانقطاع عن خدمة OR يعيد خطأً مفهومًا ويترك وظائف المنصة الحالية متاحة.

## 13. معايير قبول التصميم والإصدار

- لا تنفيذ لأي كود من المستخدم/LLM؛ رفض كل AST operation أو schema غير مسموح.
- كل حل ظاهر للمستخدم مرّ على Verifier مستقل واجتاز constraint/objective checks ضمن tolerances معروفة.
- كل رقم في التقرير له source path/unit/provenance، أو لا يظهر.
- كل حل معروض حالته وحدوده الأصلية، و`gap` هو `null` إذا لم يكن صالحًا/متاحًا.
- مفتاح idempotency المتكرر بنفس payload يعيد نفس run/report المحفوظ؛ conflict عند payload مختلف. الطلب canonical نفسه (workspace + spec digest + model version + solver profile + seed) يعيد run الموجود بدل إطلاق solver ثانٍ. الاختبارات تشغل goldens لكل status، بما فيها MIP timeout feasible، عدة مرات على image ثابت وsingle-thread/seed/work limit وتتحقق من نفس status/objective/vector أو declared tie set. timeout feasible يعرض incumbent مع تحذير/فجوة وفق SPEC، ويصبح immutable لذلك canonical request؛ لا تستخدم worker retries لتشغيل solver من جديد فوق run قائم، بل تعيد نفس الحالة/التقرير. **MIP لا يخرج من release gate إذا فشل re-solve determinism للـtimeout:** عدّل إعداد/تصميم solver وأثبت النتائج، أو أوقف تفعيل MIP حتى يُعتمد تغيير AC-4 والنطاق صراحة كقرار منتج؛ لا يوجد استثناء تشغيلي ضمن V1. cache يضمن retry للمستخدم لكنه لا يحل محل اختبار solver. أي rerun صريح له `run_generation` جديد؛ لا يدعي bitwise identity بين نسخ/منصات مختلفة.
- صفر وصول عابر لمساحات العمل باختبار RLS واختبار API، بما فيها عمليات الخدمة ذات امتياز.
- زمن الرحلة من قبول solve المؤكد حتى تسليم تقرير verified لمسائل S/M ≤30 ثانية في P95 في بيئة النشر المستهدفة، مع مجموعة قياس معلنة؛ يسجل solver compute وqueue wait منفصلين. ما يتجاوز سقف sync يتحول إلى job durable، لا اتصال HTTP طويل. تجاوز سقف الحجم/الموارد يرفض بوضوح.
- كل job async له enqueue atomic، lease/visibility deadline، at-least-once delivery مع side-effect idempotent (لا نفترض exactly-once عبر crash)، terminal failure/dead-letter/archive، cancel/expiry، fencing، واستعادة بعد worker crash؛ لا رسالة queue تحمل PII أو بيانات model. Admission policy تصنف حسب size/complexity thresholds معلنة قبل التشغيل؛ وإذا استنفد sync solver deadline يتحول الطلب إلى job جديد idempotently أو يظهر TIMEOUT بوضوح، ولا يترك HTTP مفتوحًا.
- يلزم لكل model جديد 3 golden cases على الأقل قبل إدخاله؛ ولإطلاق أي family للعامة يلزم 30 حالة ذهبية لكل family (الشرط الأشد في PRD/SPEC). لكل حالة مرجع مستقل ونتيجة متوقعة ومراجعة بشرية. يلزم أيضًا review يدوي لآخر 50 تشغيل pilot قبل توسيع الإطلاق؛ لا يوصف الإطلاق العام بالجاهز حتى تكتمل العينة.
- رفض 100% من مجموعة fault-injection المعلنة؛ صفر أرقام غير مسندة أو منسوبة للبديل/الوحدة الخطأ بعد rendering بالعربية والإنجليزية، بما فيه التقريب والتنسيق المحلي.
- سيناريوهات الثلاثة موثقة المصدر وتتحقق كل نتيجة منفردة. لا تصدر توصية مكتملة وفق AC-6 إذا لم يتوفر تحليل ثلاثة inputs على الأقل؛ استثناء AC-6 لا يجيز التوصية في V1، ويظل التقرير معلوماتيًا/غير توصياتي حتى تعديل واعتماد نطاق المنتج واكتمال المعيار.
- لا تعتبر حالة INFEASIBLE مستوفية لـAC-5 بمجرد عرض عجز عن اقتراح تخفيف. تُطلب بيانات relaxability والأوزان/الحدود المصرح بها، ويجري تحليل weighted minimum slack معتمد ويُعاد التحقق منه. إذا لم يمكن توفير مدخلات تخفيف مؤهلة، لا تصدر توصية ولا تُحسب الحالة ضمن اجتياز AC-5؛ تبقى بوابة الإطلاق العام للعائلة مغلقة إلى أن يتحقق AC-5 أو يعتمد مالك المنتج تغييرًا صريحًا لمعيار القبول/النطاق.
- Release Gate يشمل خطأ solver وخدمة متوقفة ومدخلات ناقصة/infeasible/unbounded/numerical/timeout وإعادة إرسال مكررة وقرار مؤسس معزولًا.

هذه الأهداف لا تعني ضمان صفر أخطاء في كل المدخلات الواقعية؛ تضمن آلية امتناع واضحة وقياسًا قابلًا للتدقيق عند البيانات أو الدقة غير الكافية.

## 14. المخاطر والمعالجات

| الخطر | المعالجة في التصميم |
|---|---|
| نموذج أمثل لواقع خاطئ | تأكيد مصادر وافتراضات، حساسية/سيناريو، والفصل بين حالة الحل وجودة المدخلات |
| فشل Python service أو تأخرها | مهلة متوافقة مع سقف الأداة، circuit breaker، خطأ normalized، والوظائف الحالية تظل متاحة |
| أخطاء توافق schema بين TS/Python | عقد versioned واحد وfixtures مشتركة واختبار توافق في CI |
| تسريب workspace عبر service-role | لا DB في Python service؛ تحقق workspace في التطبيق، RLS، وكتابة server-side محدودة |
| دقة عائمة/وحدات | وحدات/scale/tolerance موثقة، إعادة حساب مستقلة، وعدم التقريب قبل الحل |
| توسع النطاق والمحركات | ثلاث عائلات فقط في المرحلة الأولى، registry ثابت بالإصدار، بوابة لكل عائلة |
| إعادة تنفيذ بسبب retries | idempotency key، specs وruns غير قابلة للاستبدال |
| استنتاج أرقام/ثقة زائفة من LLM | تقرير typed، أرقام من مصدر، لا درجة ثقة عامة غير معايرة |

## 15. بوابات خارجية وقرارات تشغيل غير مانعة للنواة

1. **مضيف الخدمة:** Python Runtime في Vercel أصبح GA، بينما Services/containers في Public Beta حسب المراجعة الرسمية في 2026-11-29. يقارن spike غير إنتاجي خدمة Vercel خاصة مقابل Cloud Run، مع قياس HiGHS/native packaging، private binding، service auth، زمن/queue worker، المنطقة والتكلفة؛ لا نشر حي أو مفاتيح قبل بوابة مستقلة.
2. **نطاق V1:** LP تخصيص موارد + MIP اختيار محفظة + WSM MCDA ثابت في هذا التصميم؛ أي تعديل لهذه العائلات يغير العقد والخطة قبل التنفيذ.
3. **حدود الاستخدام والحصص:** تشتق أحجام variables/constraints/payload/timeout من contract وgolden/load benchmarks ثم تكون config limits صريحة. تسعير/حصة SaaS غير معلومين؛ يتضمن البناء usage meter وحجزًا ذريًا وحدًا تشغيليًا fail-closed للـsolver، وتظل feature مغلقة للمستخدمين الخارجيين حتى يعتمد المنتج حدود الحصة والكلفة.
4. **الاحتفاظ/الخصوصية:** عقد التخزين والمحو شرط سابق لأول بيانات OR حقيقية، أما مدد الاحتفاظ التفصيلية فتتوافق مع سياسة الخصوصية الفعلية قبل إطلاق خارجي. أي غموض في حذف تقارير القرار يمنع التخزين الحي.
5. **بوابة HERMAS:** بحسب إفادة المالك HERMAS لم يعمل في الاستخدام؛ readiness الإنتاجي غير متحقق من المستودع. لا يدخل في اعتماد OR ولا يوسع مهلة dispatch 20 ثانية. ربطه مرحلة منفصلة بعد readiness.
6. **استضافة الإنتاج:** لا استضافة/بيانات إنتاج/مفاتيح قبل التحقق من الحساب والمنطقة والتكلفة وservice-to-service auth ومراقبة الإشغال وP95 وإجراءات إيقاف الخدمة. هذا لا يوقف core وtests محليًا.

## 16. مراجع فنية أولية

- [HiGHS documentation: LP/MIP scope, interfaces and numerical tolerances](https://ergo-code.github.io/HiGHS/stable/)
- [HiGHS options: threads, seed, iteration/time/node limits](https://ergo-code.github.io/HiGHS/dev/options/definitions/)
- [HiGHS ranging and LP sensitivity limits](https://ergo-code.github.io/HiGHS/dev/terminology/)
- [OR-Tools CP-SAT: integer constraints and solver statuses](https://developers.google.com/optimization/cp/cp_solver)
- [SciPy `linprog`: LP model form and HiGHS methods](https://docs.scipy.org/doc/scipy/reference/generated/scipy.optimize.linprog.html)
- [OWASP Injection Prevention: prefer safe APIs over runtime interpreters](https://cheatsheetseries.owasp.org/cheatsheets/Injection_Prevention_Cheat_Sheet.html)
- [Vercel Python on Vercel is now generally available (2026-10)](https://vercel.com/blog/python-on-vercel-is-now-generally-available)
- [Vercel Services: service bindings and current release status](https://vercel.com/docs/services)
- [Cloud Run service-to-service authentication with IAM/OIDC](https://docs.cloud.google.com/run/docs/authenticating/service-to-service)
- [Supabase Queues: durable jobs and PGMQ](https://supabase.com/docs/guides/queues)

## 17. تتبّع PRD/SPEC/SOP وقرارات التعارض

هذه الوثيقة تحول مرفق PRD/SPEC/SOP إلى متطلبات منتج وتصميم هندسي؛ المرفق لا يمنح وحده إذنًا لتغيير قاعدة بيانات حية أو نشر خدمة أو فتح ميزة للمستخدمين. طلب المستخدم في المحادثة هو إجراء مطابقة عدائية للمشروع، وإغلاق الثغرات، ثم إعداد تنفيذ متسق باستخدام sub-agent-driven workflow. قرارات المسار المعتمدة من المستخدم: خدمة Python مستقلة خلف Adapter؛ HERMAS لا يعد مكوّنًا جاهزًا ولا يتوقف عليه V1. ما يلي يبين تغطية المتطلبات وما تغير فيها صراحة.

توضيح انحرافات V1 عن نطاق الملف المصدر: الجدولة/التسعير/السيولة/Monte Carlo/MIP CP-SAT مؤجلة بإصدارات واضحة، ولا تُعرض مدعومة في V1. الـWSM فقط من MCDA داخل V1. async queue للمدخلات الكبيرة جزء من بوابة الإطلاق المدعوم؛ outcome tracking له مرحلة تشغيل لاحقة. إذا تعذر تفسير طلب المستخدم في عائلة مدعومة، يظهر أنه خارج النطاق بدل تنفيذه كنموذج قريب دون إبلاغ. لا يعتمد V1 تخفيفًا تلقائيًا أو Monte Carlo للمدخلات غير الموثوقة؛ يعرض مسار تخفيف محسوبًا على قيود وأولويات وافق عليها المؤسس، أو يوضح أن الأدلة لا تكفي. تستلزم تغييرات النطاق والحوكمة مراجعة مالك المنتج على التصميم وخطة التنفيذ قبل بدء تنفيذ المنتج.

| متطلب الوثيقة | تغطية التصميم/قرار التنفيذ |
|---|---|
| FR-1 تصنيف الطلب | §11: Dashboard/API gated؛ طلب النموذج المؤجل/غير المصنف يبقى مسودة ويعرض عدم الدعم ولا يحول بصمت إلى solver آخر. |
| FR-2 صياغة Problem Spec | §7: عقود منفصلة typed للعائلات الثلاث، وتشمل horizon حيث ينطبق، units وprovenance. |
| FR-3 اكتشاف النقص | §11: سؤال واحد محفوظ في كل دورة واستئناف draft، لا حل قبل التأكيد. |
| FR-4 اختيار solver | §7/11: اختيار server-side حتمي بعد اكتمال spec؛ لا يختار LLM/العميل model. حفظ key/version/سبب الاختيار وربطه بالتأكيد. |
| FR-5 حل محدود | §7/8/12: limits مثبتة من الخادم، contract خدمة ووقت/حجم محدود، statuses تحفظ الأصل والتحويل، لا solver خام من المستخدم. S/M sync؛ الأكبر ضمن سقف الموارد async durable؛ فوق سقف الموارد `UNSUPPORTED_SIZE`. |
| FR-6 حساسية | §9/13: sweep لكل input عددي/قيد مؤهل في مدى uncertainty للبحث عن decision flip، ثم يعرض أفضل ثلاثة impact-ranked؛ LP dual/ranging، MIP sweep، WSM re-rank/pairwise threshold. نطاق/دقة الاستنتاج معلنان. |
| FR-7 سيناريوهات | §9/13: optimistic/base/pessimistic بقيم ومصادر مؤكدة، كل سيناريو run منفصل يعاد التحقق منه؛ ليست احتمالات أو Monte Carlo. |
| FR-8 تحقق مستقل | §8/13: verifier خاص بالعائلة مستقل عن Python/builder، يشمل المتجه الكامل، constraints، units/integers، الهدف، WSM ranking، والتقريب النهائي. |
| FR-9 التقرير | §9: structured immutable report؛ الأسباب والبدائل فقط مما توفر له دليل، مخاطر ومراقبة بمؤشرات ذات مصادر. «الثقة» تعرض كأدلة جودة/تأكيد input لا احتمال غير معاير. |
| FR-10 إعادة الحل | §10/11: spec/run immutable، أي تعديل يلغي الموافقة ويستلزم موافقة جديدة؛ إعادة الحل run جديد idempotent. |
| FR-11 الحفظ والتتبع | §10: requests/specs/runs/raw result/verifier/reports/decisions، code/model/runtime/solver versions، canonical digests وبيانات provenance اللازمة. |
| FR-12 tenant isolation | §10/13: workspace explicit، auth/roles لكل route، مركبات FK + RLS، atomic quota/idempotency، no DB access في Python، deletion race rejection. |
| FR-13 نتائج فعلية/تحسين لاحق | §10/12/15: `or_outcomes` بعد اعتماد المستخدم، بمقياس ومالك وموعد مقارنة؛ لا تعلم ذاتي. المراجعات الأسبوعية/الشهرية/الربع سنوية محددة في SOP rollout. |
| FR-14 واجهة أدوات مشتركة | §4/6/11: TypeScript adapter + versioned contract واجهة capability مستقلة يمكن للـDashboard وأي agent مخول استدعاؤها؛ HERMAS أحد المستهلكين لاحقًا بعد readiness. `simulate_scenarios` و`rank_options` عمليات آمنة لكل family في domain contract. |
| NFR الدقة والأمن والاعتمادية | §7–10/13: لا eval، تحقق عزل/رقمي، typed outputs، timeout/fail-closed، عدم وصول Python إلى DB، قياس وتعافي. |
| AC-1 الحالات الذهبية | §13: 3 على الأقل لإضافة نموذج، و30 لكل family لإطلاقها للعامة (حسم التعارض باختيار العتبة الأشد)، مع مرجع مستقل. |
| AC-2 قيود غير قابلة للتجاوز | §8/13: 100% من مجموعة fault-injection المعلنة ترفض، ويعاد التحقق بعد العرض. |
| AC-3 الأرقام المنسوبة | §9/13: صفر claims رقمية غير مسندة/خاطئة النسبة بعد render ar/en. |
| AC-4 الحتمية | §8/13: retry للمفتاح نفسه يعيد نفس run، وgolden re-solve يقارن solver output لجميع الحالات على image/config/work-limit ثابتين. يشمل MIP timeout feasible. إذا فشل، لا يتفعل MIP حتى تعدل الإعدادات وتنجح؛ أي خروج عنه يتطلب تعديلًا رسميًا معتمدًا لـAC-4 ونطاق PRD/SPEC قبل release، ولا يكفي waiver تشغيلي منفرد أو cache. |
| AC-5 infeasible/relaxation | §7/8/13: weighted minimum slack على قيود relaxable بأوزان/حدود وافق عليها المؤسس، verifier مستقل، وموافقة جديدة قبل أي إعادة حل. غياب مدخلات تخفيف مؤهلة لا يعد اجتيازًا؛ يمنع إطلاق العائلة للعامة حتى استيفاء AC-5 أو اعتماد تغيير موثق لمعيار القبول/النطاق. |
| AC-6 الحساسية | §9/13: تحليل 3 مدخلات decision-relevant على الأقل شرط للتوصية المكتملة. غيابها يمنع التوصية في V1؛ لا يوجد تجاوز مالك لهذا المعيار إلا عبر تغيير نطاق/AC موثق ومعتمد قبل إصدار عائلة متأثرة. |
| AC-7 عزل المستأجر | §10/13: تحقق كل فعل/جدول/علاقة، مع رفض الكتابات المتأخرة بعد السحب/المحو. |
| AC-8 زمن الخدمة والمهام الأكبر | §5/8/13: end-to-end من confirmed solve حتى verified report ≤30s P95 للمسائل S/M؛ الأكبر async durable؛ القياس يوضح queue/compute/verification منفصلة. |
| SOP-1 معالجة الطلب والقرار المشترك | §9/11: router، صياغة/تحقق، سؤال واحد بكل دورة، تأكيد قبل الحل، اختيار مسجل، solver/verifier/report، اعتماد/رفض/تعديل، outcome follow-up. |
| SOP-2 إضافة نموذج | §10/12/13: `or_model_library` تسجل metadata/version؛ Admin يراجع golden/property/verifier/limits، يحدث selector rule في code/config version، ثم staged feature flag/rollback. 3 goldens لإضافة إصدار و30 لكل family للإطلاق العام. لا يخزن DB كودًا منفذًا. |
| SOP-3 مراجعة ما قبل الإصدار | §12/13: كل AC ناجح، لا regression في goldens، tenant isolation ناجح، آخر 50 pilot run مراجعة بشرية، وخطة rollback؛ لا public release قبلها. |
| SOP-4 معالجة الفشل والحالات الخاصة | §8/9/11/12: infeasible مع relaxation محسوب فقط للقيود المسموح بها؛ unbounded يرجع لاستكمال spec؛ timeout يعرض incumbent/gap وحدوده؛ verifier failure يرفض التقرير ويصعد incident؛ المدخل غير الموثوق يتطلب uncertainty range مؤكدة. Monte Carlo مؤجل في V1 ولا يصدر تقرير احتمالي حتى يضاف؛ outcome drift يراجع دون تحديث تلقائي.
| قيد الموافقة من SOP-1 | §8/10/11: موافقة snapshot/model/assumptions، لا auto-relax/re-solve/execute، وقرار المالك مسجل. |
| SOP-5 الصيانة والتحسين | §12/13/15: تحديث solver يتطلب إعادة مجموعات التوافق/golden/property؛ outcome drift/retraining مؤجلان؛ security/tenant audit ومراجعة rollback داخل release gates. |
| مقاييس النجاح | §9/12/13: قياس اعتماد/تعديل المؤسس، حالة solver، end-to-end latency، إخفاقات التقرير؛ outcome error/drift يبدأ عند تشغيل FR-13 ولا يدعي دقة توقع قبل توفر بيانات موثقة. |

## 18. سجل التدقيق العدائي ودليل الجاهزية

أغلقت الجولات السابقة وأدخلت في التصميم إصلاحات: family contracts والتحقق العددي؛ موافقة digest وservice auth؛ privacy/retention وidempotency؛ worker queue؛ finalization fencing دون افتراض status غير موجود؛ السيناريوهات والحساسية الكاملة؛ relaxation metadata؛ إدارة model version/admin review؛ tool API؛ outcome runbooks؛ وتحديث حقائق الاستضافة. كشفت الجولات الثالثة إلى السادسة فجوات إضافية وعولجت: all-input sensitivity، relaxability داخل schema، global model registry منفصل عن tenant tables، fencing لحالات erasure القديمة والمكتملة مع tombstone لا تمحوه المسارات، claim/completion tickets منفصلة، MIP determinism blocker بلا waiver تشغيلي، ترتيب registry قبل MIP/WSM، ملكية ملفات الخطة/lockfiles، بوابات AC-5/AC-6 المانعة للتوصية/الإطلاق، وتطابق traceability لمحتوى SOP. تنتظر الوثيقتان مراجعة مستقلة أخيرة قبل إعلان جاهزية الخطة.

تظل الجاهزية **مشروطة بنتيجة إعادة التدقيق المستقل**. خطة المهام القابلة للتوزيع موجودة في `docs/superpowers/plans/2026-11-29-or-optimization-engine.md`، لكنها تنتظر مراجعة المستخدم قبل بدء تنفيذ الكود وفق سير Superpowers. الجاهزية التصميمية لا تعني صلاحية نشر حي: مضيف Python/region/secrets/quotas، سجل قاعدة البيانات الحية، مدد الاحتفاظ ومصير التقارير عند المحو، نجاح الـgolden/load/security suites، حتمية MIP، وتكملة 50 حالة pilot تظل بوابات تشغيل لاحقة. لا تُنشر خدمة أو تطبق migration حي أو تفتح الميزة للمستخدمين ضمن هذه الخطة.

