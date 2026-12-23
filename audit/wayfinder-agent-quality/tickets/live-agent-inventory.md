---
title: "حصر الوكلاء والقدرات الحية ومصادر الحقيقة"
labels:
  - wayfinder:task
status: closed
assignee: null
parent: "تدقيق منطق واتساق وجودة كل وكلاء المنصة"
blocked_by: []
---

## Question

ما الوكلاء والأسطح التنفيذية الحية فعلياً اليوم، وما مصدر الحقيقة والمالك لكل قدرة؟ اربط واجهات `/api/agent/*` والمساعد وHERMAS وموجه المهارات والـ skill packs وعامل OR بمسارات الاستدعاء الفعلية، وحدد العناصر المتكررة أو غير الموصولة أو المتقادمة. أخرج جرداً مرجعياً يميز بين agent وskill وtool وworkflow ويبيّن تغطية التقييم لكل عنصر.

## Findings

### أسطح التنفيذ الموجودة في المصدر

| القدرة | النوع الفعلي | نقطة الدخول/مصدر الحقيقة | الحالة التي يثبتها المصدر |
|---|---|---|---|
| وكيل التحقق الأساسي | API agent مع خط أنابيب أدوات ونموذج | `apps/web/src/app/api/agent/route.ts` | نقطة دخول POST؛ HERMAS لا يُستدعى إلا بالاختيار الصريح `dispatch_mode=hermas`، ويعود الطلب للمسار الأساسي عندما لا يقدم HERMAS إجابة قابلة للاستخدام. |
| واجهة المساعد | conversational assistant + tools | `apps/web/src/app/api/assistant/route.ts` و`apps/web/src/lib/assistant/` | واجهة مستقلة عن `/api/agent`؛ runtime يطلب سياق HERMAS ويسجل النتائج، لكنه يملك مسار المساعد الخاص. |
| الواجهات المتخصصة | ثماني واجهات API | `apps/web/src/app/api/agent/{decision-compass,hr,landing-page,media-360,real-estate,social-media,tax-relief,workflow}/route.ts` | بعضها يستدعي نماذج/أدوات وبعضها حاسبات حتمية؛ وجود endpoint لا يعني وجود وكيل مستقل أو تشغيله في الإنتاج. واجهة real-estate تعيد `pipeline_required` لبحث المقارنات بدل تنفيذ البحث داخلها. HR/social-media تحميان startup/workspace قبل قراءة سياق الخدمة، وتتحققان من استحقاق `hr-social`. |
| HERMAS | طبقة تنسيق/إشراف | `apps/web/src/lib/hermas/{runtime,supervisor,orchestrator}.ts` | المسار مدمج اختيارياً في وكيل API والمساعد. `/api/agent` يمرر مساحة عمل موثقة بالعضوية فقط؛ فشل التحقق يرجع للمسار الأساسي. إنشاء runtime الإنتاجي لا يمرر `runPack`؛ المنفّذ الافتراضي يرمي `PackRuntimeUnavailableError`، لذا لا يثبت المصدر وجود تنفيذ Pack ناجح. |
| سجل المهارات | كتالوج skills محلي وموجّه | `packages/skills/skill-registry.ts` و`packages/skills/skill-orchestrator-integration.ts` | يوجد 25 إدخالاً. لم يظهر استدعاء تطبيقي لـ `routeUserRequest` أو `selectSkillLegacy` خارج ملف التكامل نفسه؛ لا يصح وصف هذا الموجه بأنه المسار الحي للتطبيق حالياً. تم إصلاح مطابقة intent العربية وأولوية النية الصريحة ومسار EXPLICIT_ONLY في الموجه المحلي. |
| Playbooks المحلية | تعليمات skills | مجلدات `packages/skills/*/playbook.md` | يوجد playbook لكل إدخال من 25 إدخالاً، بما فيها `workflows/playbook.md` الذي تمت إضافته. |
| Skill Packs | حزم قابلة للتثبيت ومختلفة عن skills أعلاه | `packages/skill-packs/*/manifest.json` و`apps/web/src/lib/registry/skill-pack-registry.ts` | توجد أربع حزم: validation-copilot وcustomer-communication وbusiness-health وbrand-identity. التسجيل/القراءة موجودان؛ تشغيلها غير مثبت لأن HERMAS لا يملك منفذ Pack إنتاجياً موصولاً. |
| OR Engine | خدمة تحسين/حل رياضي مستقلة، وليست محادثة agent | `apps/web/src/app/api/workspace/[id]/or/route.ts` و`services/or-engine/app/solver.py` | مسار الويب ينفذ دورة المسودة/الاعتماد ويرسل solve عبر PythonAdapter موقّع. `HighsSolver` يوجه `allocation_lp` و`portfolio_mip` و`mcda_wsm` إلى implementations منفصلة، واختبارات الخدمة تتضمن golden cases لهذه العائلات. أعلام الواجهة وأدوات OR مشتركة مع الأعلام الخادمية؛ لا يوجد اعتماد على HERMAS أو fallback إليه. لم أتحقق من حالة النشر الحية. |
| Prospect search | أداة بحث خارجية وليست endpoint مستقل | `packages/tools/prospect_search.ts` | تنفذ Apollo عند توفر المفتاح وإلا تعيد نتيجة `mock` فارغة معلّمة بوضوح. لم يظهر مستدعٍ إنتاجي لها ضمن مسارات التطبيق عند البحث؛ لا تدعم فلتر منطقة وتصرّح بذلك في metadata. لا تثبت اختبارات الأداة نشرها أو اتصالها بالتطبيق. |
| Companion | سياق/التقاط/inference مساعد | `apps/web/src/lib/companion/` | مستخدم في المسار الأساسي لإضافة سياق وما بعد الجلسة؛ لا يظهر كواجهة وكيل مستقلة. |

### التقييم الموجود

- مجموعة `eval/golden-tasks/tasks.json` فيها 8 حالات لمسار التحقق الأساسي، و`eval/report.json` يحتوي نتائج مسجلة لها. هذه نتائج محفوظة ولا تثبت الحالة الحالية أو أداء الوكلاء المتخصصين.
- توجد 6 محادثات تقييم للمساعد تحت `eval/assistant/threads/`، وحالات اختبار/خصائص عديدة في المصدر. لاحقاً شُغّلت مجموعة تحقق مركزة لمسارات الضرائب وHERMAS والمهارات والصفحة التسويقية (17 اختباراً بعد إضافة اختبار التقويم الربع سنوي)، إضافة إلى فحص الأنواع؛ هذا لا يمثل suite كاملة للمنصة.
- اختبارات routes مباشرة ظاهرة لـ HR وlanding-page وsocial-media وworkflow، لكن لا توجد ضمن golden tasks تغطية موحدة للواجهات الثماني المتخصصة أو قياس مقارن بينها.
- ادعاءات `95%` دقة توجيه و`95%+` تغطية و`Zero Dead Code` في `packages/skills/README.md` غير مدعومة ببيانات تنفيذ أو تقرير قابل للتحقق ضمن الأدلة التي عُثر عليها؛ لا تُستخدم كقياسات معتمدة.

## Conclusion

تم إغلاق جرد المصدر فقط. أبرز الفجوات المتبقية: HERMAS لا يملك منفذ Pack موصولاً في runtime الإنتاجي، وموجه skills المحلي غير مستدعى من تطبيق الويب، وبحث comparables في real-estate غير منفذ داخل endpoint. حالة النشر الفعلية لكل endpoint والخدمة غير محسومة من قراءة المصدر.
