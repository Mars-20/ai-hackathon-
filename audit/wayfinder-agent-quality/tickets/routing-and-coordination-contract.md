---
title: "تحديد عقد التوجيه والتنسيق الموحد بين الوكلاء"
labels:
  - wayfinder:grilling
status: closed
assignee: null
parent: "تدقيق منطق واتساق وجودة كل وكلاء المنصة"
blocked_by:
  - "حصر الوكلاء والقدرات الحية ومصادر الحقيقة"
---

## Question

كيف يجب أن يختار النظام الوكيل أو المهارة المناسبة، ومتى يمرر الطلب بين المسار الأساسي وHERMAS والمساعد والوكلاء المتخصصين؟ افحص المسار الحالي ومواطن التكرار أو الانقطاع، ثم ثبّت عقداً واحداً للمدخلات، السياق، ملكية المهمة، حدود التحويل، التعامل مع فشل الوكيل، وترتيب النتائج.

## Decisions

- `/api/agent` هو المسار الأساسي للتحقق من الشركات، والمساعد والواجهات
  المتخصصة أسطح مستقلة بعقودها الحالية. سجل المهارات المحلي ليس موجهاً
  إنتاجياً لأن التطبيق لا يستدعي دواله.
- HERMAS طبقة اختيارية. عند تعطيله أو عدم توفره أو فشل dispatch، يجب أن يكمل
  مسار المنصة الأساسي وفق عقده الأصلي؛ عدم توفر HERMAS وحده ليس فشلاً للخدمة.
- داخل موجه المهارات المحلي، مطابقة intent الصريحة تسبق مهارة أساسية عامة؛
  ثم عدد المطابقات وملاءمة المرحلة وأولوية الكتالوج تكسر التعادل. تم تعديل
  الترتيب في `packages/skills/skill-registry.ts`.
- أصبح اكتشاف `KEYWORD_TRIGGER` يستخدم المطابقة العربية/الإنجليزية نفسها
  المستخدمة في الترتيب، بينما لا تُكتشف `EXPLICIT_ONLY` إلا بذكر معرّف المهارة
  أو اسم العرض أو alias محلي صريح؛ كلماتها العامة لا تفعّلها.
- لا يجوز استنتاج أن طلباً شغّل Pack بعينه من مجرد وجود `pack_id` في جسم الطلب؛
  يجب أن يمرر عقد dispatch هوية Pack المطلوبة أو يرفضها بوضوح. تحقق مسار API
  الأساسي من هذا الشرط موكل للتعديل المشترك على مسار HERMAS.

## Evidence and remaining boundary

- لا يوجد استدعاء تطبيقي لـ `routeUserRequest` أو `selectSkillLegacy` خارج ملف
  التكامل نفسه؛ توثيقها كقدرة متاحة في الحزمة لا يجعلها جزءاً من مسار الإنتاج.
- مسارات الوكلاء المتخصصة لا تمر عبر موجه المهارات المحلي. كل endpoint يحتفظ
  بمصادقة/تحقق/نتيجة خاصة به إلى أن يُعتمد عقد تحويل موحد.
- OR Engine خارج عقد تنسيق HERMAS: هو solver مستقل لعائلات LP/MIP/WSM، ويجب
  أن يحترم feature flag خادمي لكل عائلة. إذا كانت العائلة متوقفة يُرفض الطلب؛
  وإذا تعذر solver أو فشل verifier يرجع خطأ موثقاً بلا نتيجة اصطناعية. لا يجوز
  تحويله تلقائياً إلى HERMAS أو نموذج لغوي لأن ذلك يغيّر دلالات الحل والتحقق.
- ملف [بطاقة تقييم جودة الوكلاء](../../../eval/agent-quality-scorecard.md)
  يحدد أسطح التنفيذ وقيود fallback. تقييمات الإنتاج نفسها لم تُشغّل في هذه
  المهمة.

## Confirmed contract finding

- HERMAS is optional. A valid no-pack-match response and a verifier rejection are meaningful HERMAS outcomes and must remain visible to the caller; delegation failure or an internal HERMAS timeout means it did not answer and should return control to the platform pipeline.
- Before this fix, the orchestrator converted failed Pack execution and its own timeout into ordinary `OrchestratorResponse` values, so the supervisor marked those as `answered: true` and the `/api/agent` fallback did not run. The response contract now includes an internal `dispatchFailed` marker only when no usable Pack result exists; the supervisor raises this inside the resilience boundary so the circuit breaker records the failure and then returns `answered: false`. Successful partial results, no-match, and verifier-rejection responses remain intact.
- The `/api/agent` seam previously opted into HERMAS whenever an arbitrary request body contained a string `pack_id`, but `UserRequest` has no `packId` and the seam did not forward that field. Since the HERMAS contract says callers do not address Packs directly, the trigger is now only the explicit `dispatch_mode: "hermas"` opt-in.
- HERMAS receives only a workspace verified by the user-scoped membership lookup; an arbitrary request workspace cannot reach the service-role continuity loader. Successful HERMAS responses mark the already scheduled Companion hook complete, matching the normal successful route path.
- Evidence: `apps/web/src/lib/hermas/types.ts`, `apps/web/src/lib/hermas/orchestrator.ts` (`_buildResponse` and `_timeoutResponse`), `apps/web/src/lib/hermas/supervisor.ts` (`dispatch`), and `apps/web/src/app/api/agent/route.ts` (the existing platform fallback seam).
- The architecture boundary is explicit: this audit does not create a unified dispatcher. The standalone skill router remains unconnected to the app, and specialized endpoints remain independently owned; any future consolidation is a separate product/architecture decision, not a claim that routing is currently unified.
