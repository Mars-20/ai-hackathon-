---
title: "تدقيق منطق واتساق وجودة كل وكلاء المنصة"
labels:
  - wayfinder:map
status: open
tracker: local-markdown
---

## Destination

تقرير تدقيق حديث، قائم على شواهد من التنفيذ والتقييم، يغطي كل وكيل وطبقة تنسيق مشتركة في المنصة. يحدد أين يعمل كل مكوّن، ودقة مخرجاته وحدود صلاحياته، ويصدر قرار جاهزية واضحاً مع قرارات معالجة مرتبة بالمخاطر.

## Notes

- النطاق يشمل واجهات الوكلاء، المساعد، HERMAS، موجه المهارات، المهارات المسجلة، وأي عامل مستقل يتصرف كوكيل. لا تُعامل صفحات الجرد القديمة كدليل على التنفيذ الحالي.
- لكل ادعاء عن السلوك أو الدقة يجب ربط مصدر الكود أو سجل التشغيل أو نتيجة تقييم قابلة للإعادة. توثيق الوكيل لا يثبت وحده أن المسار متصل أو يعمل.
- استشر مهارة `agent-designer` عند تحليل حدود الوكلاء والتنسيق، ومهارات المراجعة والهلاوس عند تقييم الإسناد والامتناع.
- تُستخدم تذاكر Markdown محلية لأن المشروع لا يملك tracker Wayfinder مربوطاً. العناوين هي هوية التذاكر، و`blocked_by` يعبّر عن الاعتماد بينها.
- هذه الخريطة للتدقيق والقرارات؛ المستخدم أذن بتنفيذ الإصلاحات المثبتة، وتبقى التذكرة مفتوحة حتى تكتمل شواهد قبولها لا لمجرد اكتمال تعديل المصدر.
- السوق الأساسي للمراجعة هو مصر؛ لا تُطبق قاعدة دولة أخرى إلا عند تمرير تلك الولاية القضائية صراحةً.

## Decisions so far

- [حصر الوكلاء والقدرات الحية ومصادر الحقيقة](tickets/live-agent-inventory.md): جرد التنفيذ يفرّق بين endpoints وskills وtools وworkflows، ويكشف حدود الاتصال المثبتة في المصدر.
- [تحديد عقد التوجيه والتنسيق الموحد بين الوكلاء](tickets/routing-and-coordination-contract.md): HERMAS اختياري، والموجه المحلي غير متصل بالتطبيق، والفشل لا يجوز أن يبدو نجاحاً.
- [اعتماد بطاقة تقييم سلوكية قابلة للتكرار لجميع الوكلاء](tickets/cross-agent-evaluation-scorecard.md): بوابات السلامة والعقود مطلقة، والقياسات المنشورة تحتاج حالات تشغيل قابلة لإعادة الإنتاج.
- [حسم تداخل القدرات وتعارض المخرجات بين الوكلاء](tickets/overlap-and-output-consistency.md): تبقى ملكية endpoints منفصلة وتُعلن المراحل الجزئية والتعارضات بدلاً من دمجها بصمت.
- [تدقيق حدود الأدوات والصلاحيات والموافقات عبر الوكلاء](tickets/authorization-and-data-boundaries.md): اختبارات مصادقة على قاعدة الإنتاج أثبتت عزل المستأجر، رفض الحصة، وموافقة الاقتراح الموقّع وحفظ أثره مع تنظيف بيانات الاختبار.

## Specialized remediation tickets (2026-12-23)

- [تغطية تقييم موثقة لكل مجال ووكيل](tickets/2026-12-23-domain-evaluation-coverage.md)
- [قابلية إعادة تشغيل القياس ومؤشرات التشغيل](tickets/2026-12-23-evaluation-harness-operations.md)
- [عقود الواجهات المتخصصة وعيوبها المثبتة](tickets/2026-12-23-specialist-contracts.md)
- [مرونة HERMAS الاختياري والرجوع للمسار الأساسي](tickets/2026-12-23-hermas-optional-resilience.md)
- [تكافؤ المصدر والنشر وبوابات الإصدار](tickets/2026-12-23-release-parity.md)

هذه التذاكر تعزل النواقص المتبقية عن التذاكر الأصلية المغلقة. لا تُغلق الخريطة حتى تكتمل الشواهد أو تُسجل متطلبات بيانات بشرية محددة لا يمكن استنتاجها بأمان.

## Not yet specified

- قاعدة المشروع المقصودة هي Ai_Hackathon (`qgolznxdfokbggsdmxlu`). اختبارات مصادقة مؤقتة نجحت على قاعدة الإنتاج باستخدام المصدر المحلي. نشر Vercel READY ومربوط بـ `HEAD`، لكن 188 مساراً محلياً متغيراً أو جديداً لا تدخل في ذلك النشر؛ فحص التوافق بين كل تلك التغييرات والنشر يحتاج حزمة مصدر موحدة قابلة للإصدار.
- لم تُنفذ بعد مجموعة جودة إنتاجية ممثلة لكل وكيل أو قياسات p95 والكلفة وإمكانية الوصول للواجهات المنشورة.
- قدرات خارج المسار المثبتة (مقارنات العقارات، موائمات workflow، ومنفذ Pack في HERMAS) موثقة كحدود مصدر. قرار إدخالها في الوجهة منتج/معمارية منفصل؛ لا يُعد عدم وجودها عيباً في الوكلاء المراجَعين قبل اعتماد نطاقها.

## Local verification (2026-12-22)

- npm run test:ci -- --maxWorkers=8: passed, 201 test files / 1,915 tests. This includes OR feature-flag transaction fixtures with flags explicitly enabled for success paths and the default-off behavior covered separately.
- npm run lint and npm run typecheck: passed.
- npm run build: passed; Next.js compiled and generated all 106 static pages.
- `node eval/admin-access-check.mjs`: previously passed, 93/93 checks after updating the static checker to follow route-to-DAL delegation.
- Replayed saved model fixtures: core validation 8/8 and assistant conversations 6/6. These runs use recorded outputs and do not invoke a current model or measure provider latency/cost.
- Authenticated local-source E2E against the production Supabase project: `project-progress.spec.ts` passed 6/6, including owner stage flow, evidence-gated Go, confirmation/dismissal persistence, track-switch confirmation, and foreign-tenant startup GET/PATCH denial with the database row unchanged. Test teardown checked and completed cleanup. This validates the current local source against the production database, not deployed-source parity.
- `tools-gateway.spec.ts` passed 4/4 on a fresh local server using the production Supabase project: table-card and CSV export, quota-denied on a valid signed proposal, and owner-confirmed experiment update with persisted design and resolved proposal message. Test teardown checked and completed cleanup. An earlier failure was traced to an unsigned proposal fixture; that fixture now uses the same valid signed proposal as the success case.
- OR API feature-flag regressions pass 35/35 across four focused suites. Railway's OR Engine `/health/live` and `/health/ready` returned 200; its Python solver suite now passes 153/153 using locked dependencies.
- Full Next.js production build passed and generated 106 static pages. Vercel's local preview build also completed, but CLI upload returned `login_required` for the provided token; no preview or production deployment was created. Read-only Vercel API checks still show the prior READY deployment tied to local `HEAD`, not the 193 current local changed/untracked paths.
- No live per-agent quality benchmark, calibration, or per-surface latency/cost evaluation exists.

## Live database and deployment verification (2026-12-22)

- Project Ai_Hackathon (qgolznxdfokbggsdmxlu) is ACTIVE_HEALTHY. Migration `20261221204500_protect_assistant_action_proposals.sql` is applied and recorded with its SQL; the write trigger exists and the atomic claim RPC is executable only by `service_role`.
- RLS is enabled on all 117 public tables. The live catalog contains 181 policies; the erasure visibility filters are restrictive. Broad authenticated SELECT policies are limited to metadata/catalog tables, and the anonymous survey response insert requires an active survey.
- Four service-only tables had default client grants despite having no permissive RLS policies. The migration removed anon/authenticated table grants and restricted spend, trial-consumption, audit logging, crypto, and context RPCs to service_role. Post-apply privilege checks confirmed those changes.
- New Supabase publishable/secret keys are active in Vercel. Legacy `anon` and `service_role` keys are disabled; the previously-used HS256 signing key is revoked. The old service JWT is rejected and both new keys are accepted.
- Read-only Vercel API verification reports production deployment `dpl_GVfke2pJLh16Zur7N8oBmAYMVw3i` READY at `validation-copilot-5atg3rov7-marslinomongy2020-3040s-projects.vercel.app`, tied to commit `6ec09c245aaed89cd005f728502af3982693e653`, which matches local `HEAD`. The production domain `/ar` returned 200, health returned Supabase `pass`, and anonymous `/api/assistant` returned 401. This validates the deployed commit, not uncommitted local fixes; 188 workspace paths are currently changed or untracked.
- Authenticated cross-tenant behavior is verified by the local-source E2E above. The deployed artifact still does not include the 188 local paths, so parity with the current working tree remains unverified.
- The earlier authenticated production E2E attempt stopped before creating a user because its local key was revoked. The later authorized direct Management API run used temporary accounts and checked teardown; the test suite completed its cleanup even when an assertion failed.

## Production data scope

- اختبارات E2E المصادق عليها أنشأت حسابات وبيانات مؤقتة في مشروع Ai_Hackathon ثم تحققت من ردود التنظيف؛ `project-progress` انتهى 6/6 و`tools-gateway` انتهى 4/4. لم تُغيّر بيانات المستخدمين الفعلية. طُبقت migration حماية موافقات المساعد ودُوّرت مفاتيح API القديمة وأُلغي مفتاح توقيع JWT السابق.

## Actual verification update (2026-12-23)

- Vercel Preview deployment `dpl_2WEyfq6bsAd5As2zuRFW7gLsUShu` is READY at `https://validation-copilot-ltylf3thz-marslinomongy2020-3040s-projects.vercel.app`. `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` were added as Secret variables for Preview only, using the existing Free Tier Upstash database `ai-hackthon`; no production environment variables were changed.
- Preview `vercel curl <preview>/api/health` returned `status: ok` with Supabase, Redis, Gemini, and Groq checks passing. A real anonymous `POST /api/agent` with `{}` returned the expected `401 UNAUTHENTICATED`. Source order confirms the request passed the distributed rate-limit check (Upstash Lua `EVAL`) and read-only budget check before the anonymous gate; this proves a live Redis command completed without invoking the agent or creating user data. This is a one-request connectivity smoke check, not a concurrent burst/capacity test.
- Production read-only checks: `vercel inspect https://validation-copilot.vercel.app` reports `dpl_GVfke2pJLh16Zur7N8oBmAYMVw3i` READY; `vercel curl https://validation-copilot.vercel.app/api/health` returned `status: ok` including Redis pass; `/ar` returned HTTP 200. No production deployment was made.
- Railway OR Engine read-only checks: `/health/live` returned 200 `ok`, and `/health/ready` returned 200 `ready`.
- Current local verification: `npm run typecheck` passed; `npm run lint` passed; `npm run test:ci -- --maxWorkers=2` passed 201/201 files and 1,915/1,915 tests; `npm run build` passed and generated 106 pages; `node eval/admin-access-check.mjs` passed 93/93; `node eval/run-eval.js` passed 8/8; `node eval/assistant/run.mjs` passed 6/6; OR Engine pytest passed 153/153; `ruff check app tests` passed; `mypy app` passed (9 source files).
- The first full Vitest run was launched concurrently with typecheck, lint, and the evals at `--maxWorkers=8`; one property test timed out at its 15s test limit while 1,914 other tests passed. The affected file then passed 4/4 with one worker both at the default timeout and at 60s. The complete suite passed after reducing worker concurrency; no test timeout or source change was needed.
- `domain-accuracy-and-abstention.md` remains open: the current evidence still has no representative labeled per-agent dataset or justified domain-specific accuracy/abstention thresholds. Contract/regression tests and saved model fixtures do not close this empirical quality gate. Production-source parity with the current broad, uncommitted worktree is also still unverified; the new deployment is Preview only.

## Five-ticket specialist pass (2026-12-23)

- `tickets/2026-12-23-evaluation-harness-operations.md` — closed after fixing citation denominators and adding explicit domain/locale group counts and metric denominators. Focused meta-tests passed 18/18 and the recorded replay passed 8/8. Artifact `eval/reports/20261223T120543362Z-2b8d66d9df4d.json` records 12/12 evidence items cited across seven evidence-bearing cases. Live latency/cost remain null because no provider was invoked.
- `tickets/2026-12-23-specialist-contracts.md` — closed after adding Decision Compass and Tax Relief route regressions. Combined route/HERMAS verification passed 90 tests across 12 files; route audit found no additional confirmed contract or tenant-boundary defect. Contract tests do not establish factual/legal accuracy.
- `tickets/2026-12-23-hermas-optional-resilience.md` — closed after empty or malformed successful Pack output was changed to dispatch failure and platform fallback. HERMAS remains optional. Focused suite passed 55 tests; production Pack executor remains unavailable by design and is not fabricated.
- `tickets/2026-12-23-domain-evaluation-coverage.md` — open only for external domain labels and threshold rationale. Added an 11-case, two-exclusion ledger and deterministic provenance validator/report. `node --test eval/agent-quality/validate-domain-ledger.test.mjs` passed 5/5; fixed-timestamp validation passed with zero structural/provenance errors. Quality metrics remain null until qualified Egyptian domain reviewers supply representative labels.
- `tickets/2026-12-23-release-parity.md` — open because Preview and Production both report the same HEAD SHA but `gitDirty=1`; deployment metadata cannot prove the deployed file sets match each other or the current 196-path dirty worktree. Both health checks and anonymous auth rejection passed, but they do not verify authenticated product behavior or source parity. No deploy, migration, or production write was performed for this ticket.

Final local verification after the specialist edits: `npm run test:ci -- --maxWorkers=2` passed 203/203 files and 1,928/1,928 tests; the focused 12-file route/HERMAS run passed 90/90; eval harness meta tests passed 18/18, recorded fixture replay passed 8/8, and domain ledger validator tests passed 5/5. Final `npm run build` passed, including TypeScript and 106 generated pages; final `npm run lint` passed. These remain local-source evidence. Two release gates remain open: empirical per-domain quality labels/thresholds and reproducible clean-source Preview parity. No production release is inferred from these checks.
