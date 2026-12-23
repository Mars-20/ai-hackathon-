# خطة تنفيذ تحصين Ai_OS للمؤسسات

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> **ملاحظة تنفيذية:** المستخدم طلب عدم استخدام subagents وعدم تنفيذ commits دون إذن صريح. لذلك يُنفَّذ هذا الملف عبر **executing-plans** (Native) افتراضيًا، وتبقى خطوات commit **بوابات معلّقة** لا تُنفَّذ حتى يقول المستخدم «نفّذ الـ commits».

**Goal:** تحويل Ai_OS من نموذج أولي متقدم إلى نظام قابل للتشغيل والتدقيق والمنافسة، عبر إغلاق فجوات CI والاختبارات والأمان والبيانات والمعمارية والمهارات والوثائق.

**Architecture:** إبقاء الوظائف الحالية دون ميزات جديدة، مع عزل النطاق الأساسي (Validation Copilot + Auth + Billing + Admin)، وتفكيك مسار الوكيل الأحادي إلى وحدات typed، وتوحيد مصدر الحقيقة للمخططات وإعدادات النماذج والمهارات، ثم بناء بوابات تحقق حتمية في CI.

**Tech Stack:** Next.js 16.4.6 (App Router, Turbopack), React 19, TypeScript, Vitest 5, Playwright, Supabase (Postgres/RLS), GitHub Actions, PowerShell 5.1, Node.js.

**Spec:** `docs/superpowers/specs/2026-12-05-enterprise-hardening-design.md`

---

## Global Constraints

- نظام التشغيل: Windows PowerShell 5.1. استخدم `npm.cmd` وليس `npm` أو `npx` المجرد.
- شغّل أوامر `apps/web` عبر `workdir` أو `--prefix`، ولا تستخدم `cd`.
- صفر `any` في أي كود جديد أو معدّل. استخدم `unknown` + type guards أو generics.
- لا تغيّر السلوك الوظيفي أثناء إعادة الهيكلة؛ أضف characterization tests قبل النقل.
- لا تحذف أعمال المستخدم غير المتتبعة. انقل ما يجب أرشفته إلى مجلد خارج المستودع بعد موافقة صريحة.
- لا commits ولا نشر أثناء التخطيط. خطوات commit أدناه بوابات تُنفَّذ فقط بعد إذن المستخدم.
- لا أسرار في الكود أو الاختبارات أو السجلات. لا تطبع قيم أي token أثناء الفحص.
- كل مسار غير أساسي يُوضع خلف feature flag افتراضيًا `false`؛ لا حذف مفاجئ.
- كل مهمة تنتهي باختبار قابل للتشغيل وبوابة `npm.cmd run verify:fast` (أو الأمر المحدد في المهمة).

---

## Current → Target (ملخص تنفيذي)

| المجال | الحالي المُتحقَّق منه | المستهدف | البوابة |
|---|---|---|---|
| CI | يعتمد على `.agents/scripts` غير المتتبع؛ schema-hash يطبع فقط | CI حتمي من clone نظيف + بوابات أمنية | `npm.cmd run verify` |
| الاختبارات | 21/1820 فاشل في 9 ملفات | صفر فشل + تغطية حرجة 80/70 | `test:ci` + coverage gate |
| الأمان | CSP بـ `unsafe-inline`/`unsafe-eval`؛ سكربتات force-push/secrets | CSP nonce + إدارة أسرار + فحص آلي | security workflow |
| RLS | معظمه سليم؛ استثناءات metadata | اختبارات cross-tenant حقيقية | `supabase test db` |
| المعمارية | `route.ts` 4000+ سطر؛ 79 API؛ 3 schemas | وحدات <300 سطر؛ schema واحد | architecture + schema gates |
| AI | verifier من نفس عائلة planner؛ eval fixtures | verifier مستقل + 50+ live eval | eval thresholds |
| المهارات | 596 غير متتبعة؛ 9 مثبتة | 20–30 متتبعة + provenance + اختبارات | `verify:skills` |
| الوثائق | Next 15 / Gemini 2.5 / llama-3.3 | مطابقة للكود آليًا | `verify:docs` |
| التشغيل | بلا SLO/runbooks مكتملة | OTel + SLO + alerts + runbooks | release gate |

---

## Review Focus

هذه هي المدخلات/الأعطال الخمسة الأكثر احتمالًا لإيذاء المستخدم، ويجب أن يغطيها اختبار في المهمة المالكة للكود:

1. **نسخة نظيفة بلا `.env.local`:** يجب أن يفشل `verify` برسالة واضحة إذا نقص متغير مطلوب، لا أن يمر صامتًا.
2. **تسريب بيانات مستأجر آخر:** أي استعلام RLS يجب أن يُختبر بـ anonymous و authenticated-cross-tenant و service_role.
3. **CSP nonce مع React hydration:** يجب ألا يكسر تسجيل الدخول أو التنقل أو التحميل الديناميكي.
4. **`cookies()` خارج request scope:** أي route يُختبر مباشرة يجب أن يحصل على mock صريح، وألا يمرر اختبارًا وهميًا.
5. **هجرة schema غير قابلة لإعادة التطبيق:** أي migration جديدة يجب أن تُطبّق من الصفر وتُطبّق فوق قاعدة موجودة دون فقدان بيانات.

---

## Task 1: بوابة تحقق موحّدة وخط أساس

**Files:**
- Create: `scripts/verify.mjs`
- Create: `scripts/__tests__/verify.test.mjs`
- Create: `docs/audit/2026-12-05-baseline.md`
- Modify: `package.json`

**Interfaces:**
- Consumes: لا شيء.
- Produces:
  - `export async function runVerify(options: { root: string; steps: VerifyStep[]; spawn: SpawnFn }): Promise<VerifyResult>`
  - `type VerifyStep = { id: string; command: string; args: string[]; cwd: string }`
  - `type VerifyResult = { ok: boolean; results: Array<{ id: string; ok: boolean; exitCode: number; durationMs: number }> }`
  - CLI: `node scripts/verify.mjs [--fast]`
  - Root scripts: `verify`, `verify:fast`

- [ ] **Step 1: اكتب الاختبار الفاشل**

```js
// scripts/__tests__/verify.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { runVerify } from "../verify.mjs";

test("stops at first failing step and reports it", async () => {
  const calls = [];
  const result = await runVerify({
    root: "C:/repo",
    steps: [
      { id: "typecheck", command: "node", args: ["ok.mjs"], cwd: "apps/web" },
      { id: "test", command: "node", args: ["fail.mjs"], cwd: "apps/web" },
      { id: "build", command: "node", args: ["ok.mjs"], cwd: "apps/web" },
    ],
    spawn: async (step) => {
      calls.push(step.id);
      return { exitCode: step.id === "test" ? 1 : 0 };
    },
  });
  assert.deepEqual(calls, ["typecheck", "test"]);
  assert.equal(result.ok, false);
  assert.equal(result.results.at(-1).id, "test");
});
```

- [ ] **Step 2: شغّل الاختبار وتأكد أنه يفشل**

Run: `node --test scripts/__tests__/verify.test.mjs`
Expected: FAIL مع `Cannot find module '../verify.mjs'`.

- [ ] **Step 3: نفّذ `scripts/verify.mjs`**

يقرأ الخطوات من ثابت `STEPS`، ويستدعي `spawn` لكل خطوة بالتسلسل، ويتوقف عند أول `exitCode !== 0`. في `--fast` يستبعد `build` و`e2e`. يطبع ملخصًا عربيًا واضحًا لكل خطوة.

- [ ] **Step 4: أضف سكربتات الجذر**

```json
"verify": "node scripts/verify.mjs",
"verify:fast": "node scripts/verify.mjs --fast"
```

- [ ] **Step 5: شغّل اختبار البوابة**

Run: `node --test scripts/__tests__/verify.test.mjs`
Expected: PASS.

- [ ] **Step 6: سجّل خط الأساس**

أنشئ `docs/audit/2026-12-05-baseline.md` يتضمن مخرجات الأوامر التالية حرفيًا مع التاريخ:

```powershell
npm.cmd run typecheck
npm.cmd run test:ci
npm.cmd run build
npx.cmd eslint .
node eval/run-eval.js
node --test eval/harness/meta.test.mjs
```

- [ ] **Step 7: Commit gate**

```bash
git add scripts/verify.mjs scripts/__tests__/verify.test.mjs docs/audit/2026-12-05-baseline.md package.json
git commit -m "chore: add unified verification entrypoint and baseline"
```

> لا تنفّذ الأمر إلا بعد إذن المستخدم.

---

## Task 2: CI حتمي وفحص مهارات قابل لإعادة الإنتاج

**Files:**
- Create: `scripts/verify-skills-compliance.mjs`
- Create: `scripts/__tests__/verify-skills-compliance.test.mjs`
- Create: `scripts/fixtures/skills/valid/pack-a/SKILL.md`
- Create: `scripts/fixtures/skills/invalid/pack-b/SKILL.md`
- Modify: `skills-lock.json`
- Modify: `.github/workflows/ci.yml`
- Modify: `package.json`

**Interfaces:**
- Consumes: `scripts/verify.mjs` من Task 1.
- Produces:
  - `export async function verifySkillsCompliance(options: { root: string }): Promise<{ ok: boolean; errors: string[] }>`
  - `skills-lock.json` v2: `{ version: 2, packs: Record<string, { path: string; hash: string }> }`
  - CLI exit 1 عند أي pack مفقود أو hash غير مطابق.

- [ ] **Step 1: اكتب الاختبار الفاشل**

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { verifySkillsCompliance } from "../verify-skills-compliance.mjs";

test("reports missing runtime pack as an error", async () => {
  const result = await verifySkillsCompliance({ root: "scripts/fixtures/skills/invalid" });
  assert.equal(result.ok, false);
  assert.match(result.errors.join("\n"), /pack-b/);
});

test("accepts a hashed valid pack", async () => {
  const result = await verifySkillsCompliance({ root: "scripts/fixtures/skills/valid" });
  assert.equal(result.ok, true);
});
```

- [ ] **Step 2: شغّل الاختبار وتأكد أنه يفشل**

Run: `node --test scripts/__tests__/verify-skills-compliance.test.mjs`
Expected: FAIL لعدم وجود الوحدة.

- [ ] **Step 3: نفّذ الفحص**

- يقرأ `skills-lock.json` ويتحقق من وجود `packs` ومسار كل pack.
- يحسب SHA-256 لكل ملفات pack مرتبة أبجديًا، ويقارن بـ `hash`.
- يتحقق من وجود `SKILL.md` و`playbook.md` داخل كل pack.
- لا يقرأ `.agents/` إطلاقًا؛ المصدر هو `packages/skill-packs` فقط.
- أعد كتابة `skills-lock.json` ليغطي packs الأربعة الحالية: `brand-identity`, `business-health`, `customer-communication`, `validation-copilot`.
- انقل أي مدخلات `.agents` إلى `skills-dev.lock.json` غير مفعّل في CI.

- [ ] **Step 4: استبدل خطوة CI غير المتتبعة**

في `.github/workflows/ci.yml` استبدل:

```yaml
run: node .agents/scripts/verify-skills-compliance.mjs
```

بـ:

```yaml
run: npm.cmd run verify:skills
```

وأضف `permissions: contents: read`, `concurrency`, و`timeout-minutes: 20`.

- [ ] **Step 5: أضف بوابة clean-clone**

أضف job `clean-clone` على `ubuntu-latest`:

```yaml
- uses: actions/checkout@<SHA>
- uses: actions/setup-node@<SHA>
  with: { node-version: 22, cache: npm }
- run: npm ci
- run: npm run verify:fast
```

- [ ] **Step 6: شغّل الاختبارات**

Run: `node --test scripts/__tests__/verify-skills-compliance.test.mjs`
Expected: PASS.

- [ ] **Step 7: Commit gate**

```bash
git add scripts/verify-skills-compliance.mjs scripts/__tests__ scripts/fixtures skills-lock.json .github/workflows/ci.yml package.json
git commit -m "ci: make skill compliance hermetic"
```

---

## Task 3: إخضار اختبارات العقود الثابتة

**Files:**
- Modify: `apps/web/src/app/api/__tests__/budget-metering.test.ts:228`
- Modify: `apps/web/src/app/api/__tests__/competitor-teardown.test.ts`
- Modify: `apps/web/src/app/api/__tests__/pack-playbook-wiring.test.ts`
- Modify: `packages/skills/competitor-teardown/playbook.md`

**Interfaces:**
- Consumes: لا شيء.
- Produces: اختبارات لا تعتمد على ترتيب خصائص الكائن أو نص غير موجود.

- [ ] **Step 1: اكتب الاختبارات الفاشلة/المصححة**

- `budget-metering`: غيّر التوقع إلى `gemini-2.0-flash-lite`، وأضف اختبارًا يثبت أن `GROUNDING_MODEL` و`PLANNER_MODEL` قابلان للتجاوز عبر env.
- `competitor-teardown`: أضف إلى `playbook.md` قسم `## Hard Rules` يتضمن حرفيًا `insufficient evidence` و`free-only`.
- `pack-playbook-wiring`: استبدل التأكيد النصي الهش بدالة تجمع كل كتلة استدعاء:

```ts
function callBlocks(source: string, anchor: string): string[] {
  return source.split(anchor).slice(1).map((part) => part.slice(0, 800));
}
```

ثم تأكد أن كل كتلة تحتوي `usePackPlaybook: true` و`skillName`.

- [ ] **Step 2: شغّل الاختبارات الثلاثة وتأكد من الفشل**

Run (workdir `apps/web`):
`npm.cmd run test:ci -- src/app/api/__tests__/budget-metering.test.ts src/app/api/__tests__/competitor-teardown.test.ts src/app/api/__tests__/pack-playbook-wiring.test.ts`
Expected: FAIL في التأكيدات القديمة.

- [ ] **Step 3: صحّح الاختبارات والـ playbook**

لا تغيّر سلوك الإنتاج لتلبية اختبار قديم. صحّح التوقع ليطابق قرار النموذج الموثق، وأصلح الاختبار الهش ليقيس المعنى لا ترتيب الأسطر.

- [ ] **Step 4: أعد التشغيل**

Expected: 3 ملفات PASS.

- [ ] **Step 5: Commit gate**

```bash
git add apps/web/src/app/api/__tests__/budget-metering.test.ts apps/web/src/app/api/__tests__/competitor-teardown.test.ts apps/web/src/app/api/__tests__/pack-playbook-wiring.test.ts packages/skills/competitor-teardown/playbook.md
git commit -m "test: repair stale contract assertions"
```

---

## Task 4: إصلاح اختبارات request scope وترتيب OR

**Files:**
- Create: `apps/web/src/test/supabase-server-mock.ts`
- Modify: `apps/web/src/app/api/__tests__/hr-route.test.ts`
- Modify: `apps/web/src/app/api/__tests__/landing-page-route.test.ts`
- Modify: `apps/web/src/app/api/__tests__/social-media-route.test.ts`
- Modify: `apps/web/src/app/api/__tests__/or-sync-route.test.ts`
- Modify: `apps/web/src/app/api/workspace/[id]/or/route.ts`

**Interfaces:**
- Consumes: لا شيء.
- Produces:
  - `export function createSupabaseServerMock(overrides?: Partial<SupabaseServerMock>): SupabaseServerMock`
  - `SupabaseServerMock` يدعم `auth.getUser()`, `from(table).select().eq().maybeSingle()`, و`rpc`.
  - OR route: `POST` يتحقق من auth/membership قبل أي إعداد solver.

- [ ] **Step 1: اكتب الاختبار الفاشل**

في `hr-route.test.ts` و`social-media-route.test.ts` و`landing-page-route.test.ts` أضف في الأعلى:

```ts
vi.mock("@/lib/supabase/server", async () => {
  const { createSupabaseServerMock } = await import("@/test/supabase-server-mock");
  return {
    createServerSupabaseClient: async () => createSupabaseServerMock(),
    createServiceRoleClient: () => createSupabaseServerMock({ serviceRole: true }),
  };
});
```

وأضف mock صريحًا لـ `@/lib/agent/ui-adapter` و`@/lib/company-context-helper` إذا استُدعيا.

في `or-sync-route.test.ts` أضف حالة:

```ts
it("returns 401 before reading solver configuration", async () => {
  auth.mockResolvedValue({ data: { user: null }, error: null });
  const response = await request({ action: "solve" });
  expect(response.status).toBe(401);
  expect(rpc).not.toHaveBeenCalled();
});
```

- [ ] **Step 2: شغّل الاختبارات وتأكد من الفشل**

Run (workdir `apps/web`):
`npm.cmd run test:ci -- src/app/api/__tests__/hr-route.test.ts src/app/api/__tests__/landing-page-route.test.ts src/app/api/__tests__/social-media-route.test.ts src/app/api/__tests__/or-sync-route.test.ts`
Expected: FAIL بسبب `cookies()` وترتيب `SOLVER_CONFIGURATION`.

- [ ] **Step 3: نفّذ الـ mock وأصلح الترتيب**

- `createSupabaseServerMock` يرجع مستخدمًا افتراضيًا صالحًا وworkspace membership.
- في `or/route.ts` انقل فحص `SOLVER_CONFIGURATION` من بداية `POST` إلى داخل مسار `solve` فقط. لا تفحص الإعداد قبل المصادقة أو قبل `PRIVACY_POLICY_PENDING`.
- لا تستخدم `try/catch` لإخفاء خطأ `cookies()`؛ اجعله خطأ اختبار صريحًا.

- [ ] **Step 4: أعد التشغيل**

Expected: 4 ملفات PASS.

- [ ] **Step 5: Commit gate**

```bash
git add apps/web/src/test/supabase-server-mock.ts apps/web/src/app/api/__tests__ apps/web/src/app/api/workspace/[id]/or/route.ts
git commit -m "test: isolate request scope and fix OR auth ordering"
```

---

## Task 5: إزالة النصوص العربية المضمنة وإصلاح اختبار الهجرة

**Files:**
- Modify: `apps/web/src/app/[locale]/assistant/ActionCards.tsx:76-95`
- Modify: `apps/web/src/app/[locale]/settings/skills/skills-client.tsx:83-207`
- Modify: `apps/web/src/components/ComposioIntegrationsCard.tsx:150`
- Modify: `apps/web/messages/en.json`
- Modify: `apps/web/messages/ar.json`
- Modify: `apps/web/src/app/api/__tests__/or-privacy-migration.test.ts:100-108`

**Interfaces:**
- Consumes: `next-intl` الموجود.
- Produces: مفاتيح ترجمة جديدة تحت `assistant.actionCards.*` و`settings.skills.*` و`composio.*`، بلا نصوص عربية في المكونات.

- [ ] **Step 1: اكتب الاختبار الفاشل**

شغّل اختبار النصوص الحالي:

Run (workdir `apps/web`):
`npm.cmd run test:ci -- src/lib/__tests__/no-hardcoded-strings.test.ts`
Expected: FAIL مع 19 موضعًا.

- [ ] **Step 2: استخرج القائمة الدقيقة**

استخدم نفس منطق الاختبار لإخراج الملفات/الأسطر، ولا تعتمد على ملف مؤقت. القائمة المؤكدة حاليًا:
`ActionCards.tsx` (8)، `skills-client.tsx` (10)، `ComposioIntegrationsCard.tsx` (1).

- [ ] **Step 3: انقل النصوص إلى messages**

- أضف المفاتيح إلى `en.json` و`ar.json` بنفس البنية.
- استبدل النصوص في المكونات بـ `useTranslations("...")`.
- لا تضف استثناءً جديدًا إلى `EXEMPT` إلا لنص قانوني موثق.

- [ ] **Step 4: أصلح اختبار الهجرة**

في `or-privacy-migration.test.ts` استبدل المطابقة الحرفية الحساسة للمسافات بـ regex دلالي:

```ts
expect(admission).toMatch(/wm\.role\s+in\s*\('owner',\s*'admin'\)/);
```

- [ ] **Step 5: أعد التشغيل**

Run (workdir `apps/web`):
`npm.cmd run test:ci -- src/lib/__tests__/no-hardcoded-strings.test.ts src/app/api/__tests__/or-privacy-migration.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit gate**

```bash
git add apps/web/src/app/[locale]/assistant/ActionCards.tsx apps/web/src/app/[locale]/settings/skills/skills-client.tsx apps/web/src/components/ComposioIntegrationsCard.tsx apps/web/messages apps/web/src/app/api/__tests__/or-privacy-migration.test.ts
git commit -m "i18n: move hardcoded UI literals to message catalogs"
```

---

## Task 6: إزالة سكربتات النشر الخطرة وفحص الأسرار

**Files:**
- Delete: `allow-secrets-and-push.bat`
- Delete: `deploy-with-tokens.bat`
- Delete: `force-push.bat`
- Delete: `force-clean-deploy.bat`
- Delete: `final-working-deploy.bat`
- Delete: `deploy-clean-push.bat`
- Delete: `final-deploy.bat`
- Delete: `scripts/deploy.ps1`
- Delete: `scripts/setup-deploy.ps1`
- Delete: `DEPLOYMENT-SCRIPTS-README.md`
- Create: `.gitleaks.toml`
- Create: `scripts/__tests__/no-dangerous-deploy-scripts.test.mjs`
- Create: `docs/security/secret-rotation.md`
- Modify: `SECURITY.md`
- Modify: `.github/workflows/ci.yml`

**Interfaces:**
- Consumes: لا شيء.
- Produces:
  - اختبار يفشل إذا وُجد أي ملف يطابق `force-push|allow-secrets|deploy-with-tokens` أو يحتوي `git push --force` في جذر المستودع أو `scripts/`.
  - `.gitleaks.toml` يمنع `ghp_`, `github_pat_`, `sbp_`, `eyJhbGciOi`.

- [ ] **Step 1: اكتب الاختبار الفاشل**

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const BANNED = /force-push|allow-secrets|deploy-with-tokens/i;

test("no dangerous deploy scripts exist", () => {
  const offenders = [];
  for (const dir of [ROOT, join(ROOT, "scripts")]) {
    for (const name of readdirSync(dir)) {
      if (BANNED.test(name)) offenders.push(name);
    }
  }
  assert.deepEqual(offenders, []);
});
```

- [ ] **Step 2: شغّل الاختبار وتأكد أنه يفشل**

Run: `node --test scripts/__tests__/no-dangerous-deploy-scripts.test.mjs`
Expected: FAIL بأسماء السكربتات.

- [ ] **Step 3: احذف/أرشف السكربتات**

- انقل الملفات إلى `D:\Downloads\Ai_OS-archive\deploy-scripts\` خارج المستودع بعد موافقة المستخدم.
- لا تترك أي سكربت قادر على `git push --force` أو كتابة tokens.
- حدّث `SECURITY.md` ليشير إلى pipeline GitHub Actions فقط، واستبدل `security@example.com` ببريد مالك المشروع الفعلي (يوفره المستخدم قبل الدمج).

- [ ] **Step 4: أضف gitleaks**

`.gitleaks.toml`:

```toml
title = "Ai_OS secrets policy"
[extend]
useDefault = true
[[rules]]
id = "supabase-pat"
description = "Supabase personal access token"
regex = '''sbp_[A-Za-z0-9]{20,}'''
```

أضف إلى CI خطوة `gitleaks detect --redact --no-git -v` (أو action مثبت بـ SHA).

- [ ] **Step 5: اكتب runbook الدوران**

`docs/security/secret-rotation.md` يتضمن: من يملك المفتاح، مكانه، أمر الدوران، نافذة dual-key، التحقق، والإلغاء. لا تكتب أي قيمة سرية.

- [ ] **Step 6: أعد التشغيل**

Run: `node --test scripts/__tests__/no-dangerous-deploy-scripts.test.mjs`
Expected: PASS.

- [ ] **Step 7: Commit gate**

```bash
git add -A
git commit -m "security: remove dangerous deploy scripts and add secret scanning"
```

---

## Task 7: CSP nonce ورؤوس أمان إنتاجية

**Files:**
- Create: `apps/web/src/lib/security/csp.ts`
- Create: `apps/web/src/lib/security/__tests__/csp.test.ts`
- Create: `apps/web/src/proxy.ts`
- Modify: `apps/web/next.config.js`

**Interfaces:**
- Consumes: Next.js 16 `proxy.ts` convention.
- Produces:
  - `export function buildCsp(input: { nonce: string; isDev: boolean; connectOrigins: string[] }): string`
  - `export function securityHeaders(nonce: string): Array<{ key: string; value: string }>`
  - `export function proxy(request: NextRequest): NextResponse`

- [ ] **Step 1: اكتب الاختبار الفاشل**

```ts
import { describe, expect, it } from "vitest";
import { buildCsp } from "../csp";

describe("buildCsp", () => {
  it("uses nonce and strict-dynamic without unsafe-inline in production", () => {
    const csp = buildCsp({ nonce: "abc", isDev: false, connectOrigins: ["https://api.example.com"] });
    expect(csp).toContain("'nonce-abc'");
    expect(csp).toContain("'strict-dynamic'");
    expect(csp).not.toContain("'unsafe-inline'");
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).toContain("https://api.example.com");
  });

  it("allows unsafe-eval only in development", () => {
    expect(buildCsp({ nonce: "abc", isDev: true, connectOrigins: [] })).toContain("'unsafe-eval'");
  });
});
```

- [ ] **Step 2: شغّل الاختبار وتأكد أنه يفشل**

Run (workdir `apps/web`): `npm.cmd run test:ci -- src/lib/security/__tests__/csp.test.ts`
Expected: FAIL لعدم وجود الوحدة.

- [ ] **Step 3: نفّذ CSP**

- `buildCsp` يبني: `default-src 'self'`, `script-src 'self' 'nonce-<nonce>' 'strict-dynamic'` + `'unsafe-eval'` في dev فقط, `style-src 'self' 'nonce-<nonce>'`, `img-src 'self' blob: data:`, `font-src 'self'`, `connect-src 'self' <origins>`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'`.
- `proxy.ts` ينشئ nonce لكل طلب، يمرره كـ `x-nonce`، ويضبط الرأس.
- أزل CSP من `next.config.js` لتجنب رأسين متعارضين.
- `connectOrigins` من `CSP_CONNECT_ORIGINS` مفصولة بفواصل؛ ارفض `*`.

- [ ] **Step 4: اختبر الرؤوس في المتصفح**

أضف إلى `apps/web/e2e/smoke.spec.ts`:

```ts
const response = await page.goto("/");
const csp = await response?.headerValue("content-security-policy");
expect(csp).toContain("strict-dynamic");
expect(csp).not.toContain("unsafe-eval");
```

- [ ] **Step 5: شغّل الاختبارات**

Run: `npm.cmd run test:ci -- src/lib/security/__tests__/csp.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit gate**

```bash
git add apps/web/src/lib/security apps/web/src/proxy.ts apps/web/next.config.js apps/web/e2e/smoke.spec.ts
git commit -m "security: add nonce-based CSP and strict headers"
```

---

## Task 8: اختبارات RLS حقيقية

**Files:**
- Create: `supabase/tests/rls/tenant_isolation.test.sql`
- Create: `supabase/tests/rls/trace_events.test.sql`
- Create: `supabase/tests/rls/survey_public_insert.test.sql`
- Modify: `.github/workflows/ci.yml`

**Interfaces:**
- Consumes: migrations الحالية.
- Produces: اختبارات pgTAP تُشغّل بـ `supabase test db`.

- [ ] **Step 1: اكتب اختبار المستأجرين**

```sql
begin;
select plan(4);
-- anon cannot read startups
set local role anon;
select is_empty('select * from public.startups', 'anon sees no startups');
-- authenticated user A cannot read workspace B
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111111"}', true);
select is_empty('select * from public.startups where workspace_id = ''22222222-2222-4222-8222-222222222222''', 'cross-tenant blocked');
-- own workspace allowed
select isnt_empty('select * from public.startups where workspace_id = ''11111111-1111-4111-8111-111111111111''', 'own tenant visible');
-- service role bypasses for ops
set local role service_role;
select isnt_empty('select * from public.startups', 'service role reads');
select * from finish();
rollback;
```

- [ ] **Step 2: اكتب اختبار trace وsurvey**

- `trace_events`: authenticated insert بلا `startup_id` يجب أن يفشل؛ insert ببدأب تابع لمستخدم آخر يجب أن يفشل؛ owner/member ينجح.
- `survey_public_insert`: anon insert لاستبيان غير نشط يفشل؛ نشط ينجح؛ قراءة الإجابات ممنوعة.
- استخدم `has_table_privilege` و`throws_ok` حيث يلزم.

- [ ] **Step 3: شغّل الاختبارات وتأكد من الفشل/النجاح المتوقع**

Run: `supabase start` ثم `supabase db reset --no-seed` ثم `supabase test db`
Expected: الاختبارات الجديدة تفشل قبل ضبطها؛ لا تُعدّل migration لتُخفي فشلًا حقيقيًا.

- [ ] **Step 4: أضف job `db-tests`**

على `ubuntu-latest` مع Docker:

```yaml
- run: supabase start
- run: supabase db reset --no-seed
- run: supabase test db
```

- [ ] **Step 5: تحقق من `trace_insert` في كل البيئات**

شغّل استعلام catalog على staging/prod للتأكد من أن سياسة `20240101000002_hardening.sql` مطبقة. لا تعتمد على ملف الهجرة وحده. سجّل النتيجة في `docs/audit/2026-12-05-baseline.md`.

- [ ] **Step 6: Commit gate**

```bash
git add supabase/tests .github/workflows/ci.yml docs/audit/2026-12-05-baseline.md
git commit -m "test: add real RLS coverage"
```

---

## Task 9: بوابة تغطية للوحدات الحرجة

**Files:**
- Create: `scripts/check-critical-coverage.mjs`
- Create: `scripts/__tests__/check-critical-coverage.test.mjs`
- Modify: `apps/web/vitest.config.mts`
- Modify: `package.json`

**Interfaces:**
- Consumes: `coverage/coverage-summary.json` من Vitest.
- Produces:
  - `export function checkCriticalCoverage(input: { summary: CoverageSummary; rules: CoverageRule[] }): { ok: boolean; failures: string[] }`
  - `type CoverageRule = { glob: string; lines: number; branches: number }`
  - CLI `node scripts/check-critical-coverage.mjs apps/web/coverage/coverage-summary.json`

- [ ] **Step 1: اكتب الاختبار الفاشل**

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkCriticalCoverage } from "../check-critical-coverage.mjs";

test("fails when a critical module is below threshold", () => {
  const result = checkCriticalCoverage({
    summary: { "src/lib/agent/pipeline/verifier.ts": { lines: { pct: 61 }, branches: { pct: 50 } } },
    rules: [{ glob: "src/lib/agent/**", lines: 80, branches: 70 }],
  });
  assert.equal(result.ok, false);
  assert.match(result.failures[0], /verifier\.ts/);
});
```

- [ ] **Step 2: شغّل الاختبار وتأكد أنه يفشل**

Run: `node --test scripts/__tests__/check-critical-coverage.test.mjs`
Expected: FAIL.

- [ ] **Step 3: نفّذ الفحص**

- استخدم `minimatch` الموجود أو مطابقة glob بسيطة.
- القواعد:
  - `src/lib/agent/**`: 80/70
  - `src/lib/hermas/**`: 80/70
  - `src/lib/skills/**`: 80/70
  - `src/lib/security/**`: 80/70
  - `src/lib/**`: 60/50
- لا تحسب ملفات `*.test.ts`, `*.stories.tsx`, `*.d.ts`.

- [ ] **Step 4: عدّل Vitest**

- `coverage.include` يصبح `["src/lib/**/*.{ts,tsx}", "src/app/api/**/*.{ts,tsx}"]`.
- أضف `coverage.reporter: ["text", "json-summary"]`.
- أبقِ `thresholds` العامة 60/60/50، وأضف سكربت `verify:coverage` الذي يشغّل vitest ثم `check-critical-coverage`.

- [ ] **Step 5: شغّل**

Run (workdir `apps/web`): `npm.cmd run test:ci -- --coverage`
ثم `node scripts/check-critical-coverage.mjs apps/web/coverage/coverage-summary.json`
Expected: PASS بعد إضافة اختبارات Task 3–8.

- [ ] **Step 6: Commit gate**

```bash
git add scripts/check-critical-coverage.mjs scripts/__tests__/check-critical-coverage.test.mjs apps/web/vitest.config.mts package.json
git commit -m "test: enforce critical-module coverage"
```

---

## Task 10: توحيد مخطط قاعدة البيانات وفحص الانحراف

**Files:**
- Create: `supabase/schema.snapshot.sql`
- Create: `scripts/verify-schema.mjs`
- Create: `scripts/__tests__/verify-schema.test.mjs`
- Delete/Move: `packages/db/schema-unified.sql`
- Delete/Move: `packages/db/admin-migration.sql`
- Delete/Move: `packages/db/schema.sql`
- Modify: `.github/workflows/ci.yml`

**Interfaces:**
- Consumes: `supabase/migrations/`.
- Produces:
  - `export function schemaHash(files: string[]): string`
  - `export function verifySchema(input: { migrationsDir: string; snapshotPath: string }): { ok: boolean; expected: string; actual: string }`
  - CLI exit 1 عند الانحراف.

- [ ] **Step 1: اكتب الاختبار الفاشل**

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { verifySchema } from "../verify-schema.mjs";

test("detects drift from snapshot", () => {
  const result = verifySchema({
    migrationsDir: "scripts/fixtures/schema/migrations",
    snapshotPath: "scripts/fixtures/schema/snapshot.sql",
  });
  assert.equal(result.ok, false);
  assert.notEqual(result.expected, result.actual);
});
```

- [ ] **Step 2: شغّل الاختبار وتأكد أنه يفشل**

Run: `node --test scripts/__tests__/verify-schema.test.mjs`
Expected: FAIL.

- [ ] **Step 3: أنشئ snapshot canonical**

```powershell
supabase start
supabase db reset --no-seed
supabase db dump --local --schema public -f supabase/schema.snapshot.sql
```

ثم `npm.cmd run verify:schema` يقارن hash ملفات الهجرات + snapshot. أي تغيير في migration دون تحديث snapshot يفشل.

- [ ] **Step 4: أزل المصادر المتنافسة**

- انقل `packages/db/schema-unified.sql`, `admin-migration.sql`, `schema.sql` إلى `docs/archive/db/` مع `README.md` يوضح أنها تاريخية.
- ابحث عن كل مرجع لها في الكود/السكربتات وحدّثه إلى `supabase/migrations`.
- لا تحذف بيانات أو migrations.

- [ ] **Step 5: أضف job `schema`**

`supabase start` → `db reset` → `db dump` → `npm run verify:schema` → `git diff --exit-code supabase/schema.snapshot.sql`.

- [ ] **Step 6: Commit gate**

```bash
git add supabase/schema.snapshot.sql scripts/verify-schema.mjs scripts/__tests__/verify-schema.test.mjs docs/archive/db packages/db .github/workflows/ci.yml
git commit -m "db: make migrations the single schema source"
```

---

## Task 11: مصدر واحد لإعدادات النماذج وverifier مستقل

**Files:**
- Create: `apps/web/src/lib/ai/model-config.ts`
- Create: `apps/web/src/lib/ai/__tests__/model-config.test.ts`
- Create: `apps/web/src/lib/agent/verifier-port.ts`
- Modify: `apps/web/src/app/api/agent/route.ts`
- Modify: `apps/web/src/lib/cross-model-verifier.ts`

**Interfaces:**
- Consumes: env الحالي.
- Produces:
  - `export type AgentRole = "router" | "planner" | "verifier" | "grounding"`
  - `export interface ModelConfig { provider: "google" | "groq"; model: string; envVar: string }`
  - `export const MODEL_CONFIG: Record<AgentRole, ModelConfig>`
  - `export function resolveModel(role: AgentRole, env?: NodeJS.ProcessEnv): string`
  - `export interface VerifierPort { verify(input: VerifierInput): Promise<{ approved: boolean; unsupportedClaims: string[]; model: string }> }`
  - `export function createVerifierPort(env: NodeJS.ProcessEnv): VerifierPort`

- [ ] **Step 1: اكتب الاختبار الفاشل**

```ts
import { describe, expect, it } from "vitest";
import { MODEL_CONFIG, resolveModel } from "../model-config";

describe("model config", () => {
  it("uses distinct provider families for planner and verifier when cross-model is enabled", () => {
    const env = { CROSS_MODEL_VERIFIER: "1" } as NodeJS.ProcessEnv;
    expect(MODEL_CONFIG.planner.provider).toBe("google");
    expect(MODEL_CONFIG.verifier.provider).toBe("groq");
    expect(resolveModel("verifier", env)).not.toBe(resolveModel("planner", env));
  });

  it("falls back to same-family verifier with explicit warning when cross-model disabled", () => {
    const env = {} as NodeJS.ProcessEnv;
    expect(resolveModel("verifier", env)).toBe(resolveModel("planner", env));
  });
});
```

- [ ] **Step 2: شغّل الاختبار وتأكد أنه يفشل**

Run (workdir `apps/web`): `npm.cmd run test:ci -- src/lib/ai/__tests__/model-config.test.ts`
Expected: FAIL.

- [ ] **Step 3: نفّذ model-config**

- انقل الثوابت `PLANNER_MODEL`, `VERIFIER_MODEL`, `GROUNDING_MODEL`, `GROQ_ROUTER_MODEL` من `route.ts` إلى `model-config.ts`.
- `route.ts` يستوردها فقط.
- أضف `verifier-port.ts` يغلف `runVerifier` الحالي، ويستخدم `cross-model-verifier.ts` عند `CROSS_MODEL_VERIFIER=1`.
- إن تعذر مزود Groq، fallback صريح مع `console.warn` وبلا كسر الطلب.

- [ ] **Step 4: أضف اختبارات port**

`apps/web/src/lib/agent/__tests__/verifier-port.test.ts`:

```ts
it("never approves when the port returns unsupported claims", async () => {
  const port = createVerifierPort({ CROSS_MODEL_VERIFIER: "1" } as NodeJS.ProcessEnv);
  const result = await port.verify({ plannerOutput: "claim", evidence: [] });
  expect(result.approved).toBe(false);
});
```

استخدم mock ولا تستدعِ شبكة.

- [ ] **Step 5: شغّل**

Run (workdir `apps/web`): `npm.cmd run test:ci -- src/lib/ai/__tests__/model-config.test.ts src/lib/agent/__tests__/verifier-port.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit gate**

```bash
git add apps/web/src/lib/ai apps/web/src/lib/agent/verifier-port.ts apps/web/src/lib/agent/__tests__ apps/web/src/lib/cross-model-verifier.ts apps/web/src/app/api/agent/route.ts
git commit -m "ai: centralize model config and add independent verifier port"
```

---

## Task 12: استخراج وحدات pipeline من route.ts

**Files:**
- Create: `apps/web/src/lib/agent/pipeline/types.ts`
- Create: `apps/web/src/lib/agent/pipeline/budget.ts`
- Create: `apps/web/src/lib/agent/pipeline/pack-routing.ts`
- Create: `apps/web/src/lib/agent/pipeline/__tests__/budget.test.ts`
- Create: `apps/web/src/lib/agent/pipeline/__tests__/pack-routing.test.ts`
- Modify: `apps/web/src/app/api/agent/route.ts`

**Interfaces:**
- Consumes: `MODEL_CONFIG` من Task 11، `composePackSystemInstruction` الحالي.
- Produces:
  - `export interface BudgetMeter { charge(kind: CostKind, usage: UsageMetadata): number; totalUsd(): number; assertAvailable(): void }`
  - `export function createBudgetMeter(limitUsd: number): BudgetMeter`
  - `export function resolveSystemInstruction(input: { systemPrompt: string; skillName: string; lang: "ar" | "en"; usePackPlaybook: boolean }): string`
  - `route.ts` يستخدم هذه الوحدات بدل التعريفات المحلية.

- [ ] **Step 1: اكتب اختبار characterization**

```ts
import { describe, expect, it } from "vitest";
import { createBudgetMeter } from "../budget";

describe("createBudgetMeter", () => {
  it("blocks after the configured limit", () => {
    const meter = createBudgetMeter(0.5);
    meter.charge("gemini_call", { totalTokenCount: 1_000_000 });
    expect(() => meter.assertAvailable()).toThrow(/budget/i);
  });
});
```

- [ ] **Step 2: شغّل الاختبار وتأكد أنه يفشل**

Run (workdir `apps/web`): `npm.cmd run test:ci -- src/lib/agent/pipeline/__tests__/budget.test.ts`
Expected: FAIL.

- [ ] **Step 3: انقل المنطق بلا تغيير**

- `budget.ts`: انقل `isBudgetExceeded`, `extractUsageCost`, `AGENT_FAMILY_BUDGET_USD` من route.
- `pack-routing.ts`: انقل `composePackSystemInstruction` call wrapper.
- `types.ts`: `AgentRunInput`, `AgentRunResult`, `TraceEvent`, `UsageMetadata`.
- لا تغيّر النصوص أو الترتيب أو القيم.

- [ ] **Step 4: أضف اختبار pack-routing**

```ts
it("adds the active pack playbook only when enabled", () => {
  expect(resolveSystemInstruction({ systemPrompt: "base", skillName: "icp", lang: "en", usePackPlaybook: false })).toBe("base");
  expect(resolveSystemInstruction({ systemPrompt: "base", skillName: "icp", lang: "en", usePackPlaybook: true })).toContain("icp");
});
```

- [ ] **Step 5: شغّل كل اختبارات pipeline**

Run: `npm.cmd run test:ci -- src/lib/agent/pipeline`
Expected: PASS.

- [ ] **Step 6: Commit gate**

```bash
git add apps/web/src/lib/agent/pipeline apps/web/src/app/api/agent/route.ts
git commit -m "refactor: extract agent budget and pack routing"
```

---

## Task 13: ترقيق route.ts إلى أقل من 300 سطر

**Files:**
- Create: `apps/web/src/lib/agent/pipeline/verifier.ts`
- Create: `apps/web/src/lib/agent/pipeline/persistence.ts`
- Create: `apps/web/src/lib/agent/pipeline/__tests__/verifier.test.ts`
- Create: `apps/web/src/lib/agent/pipeline/__tests__/persistence.test.ts`
- Modify: `apps/web/src/app/api/agent/route.ts`

**Interfaces:**
- Consumes: `VerifierPort` من Task 11، `BudgetMeter` من Task 12.
- Produces:
  - `export async function runVerifier(input: VerifierInput): Promise<VerifierVerdict>`
  - `export function applyVerifierGate(verdict: VerifierVerdict, memo: string): { allow: boolean; reason?: string }`
  - `export async function persistAgentRun(input: PersistRunInput): Promise<void>`
  - `route.ts` يصدّر `POST` فقط ويستدعي `runAgentPipeline`.

- [ ] **Step 1: اكتب اختبارات characterization**

- `verifier.test.ts`: verdict `approved=false` مع claim غير مدعوم → `allow=false`.
- `persistence.test.ts`: mock Supabase، وتأكد أن `trace_events` يأخذ `startup_id` دائمًا.
- لا تستدعِ LLM أو شبكة.

- [ ] **Step 2: شغّل الاختبارات وتأكد من الفشل**

Run (workdir `apps/web`): `npm.cmd run test:ci -- src/lib/agent/pipeline/__tests__/verifier.test.ts src/lib/agent/pipeline/__tests__/persistence.test.ts`
Expected: FAIL.

- [ ] **Step 3: انقل المنطق**

- انقل `runVerifier`, `applyVerifierGate`, `combineVerifierWithMemoScan`, `findUnsupportedFactualClaims` إلى `verifier.ts`.
- انقل persist/trace/usage إلى `persistence.ts`.
- أبقِ `route.ts` كغلاف:

```ts
export async function POST(req: NextRequest) {
  return runAgentPipeline(req);
}
```

- لا تغيّر ترتيب البوابات أو الرسائل.

- [ ] **Step 4: أضف بوابة حجم**

`scripts/check-route-size.mjs` يفشل إذا تجاوز `route.ts` 300 سطر. أضفه إلى `verify:fast`.

- [ ] **Step 5: شغّل**

Run (workdir `apps/web`): `npm.cmd run test:ci -- src/lib/agent/pipeline src/app/api/__tests__`
Expected: PASS، و`route.ts` <300 سطر.

- [ ] **Step 6: Commit gate**

```bash
git add apps/web/src/lib/agent/pipeline apps/web/src/app/api/agent/route.ts scripts/check-route-size.mjs package.json
git commit -m "refactor: extract verifier and persistence from route"
```

---

## Task 14: E2E حقيقي مع Supabase محلي

**Files:**
- Create: `apps/web/e2e/global-setup.ts`
- Create: `apps/web/e2e/fixtures/seed.ts`
- Create: `apps/web/e2e/critical-path.spec.ts`
- Modify: `apps/web/playwright.config.ts`
- Modify: `.github/workflows/ci.yml`

**Interfaces:**
- Consumes: migrations + seed.
- Produces:
  - `export default async function globalSetup(): Promise<void>`
  - `export async function seedTestWorkspace(): Promise<{ email: string; password: string; workspaceId: string }>`
  - E2E يتحقق من: login → validate → memo → verifier block → logout.

- [ ] **Step 1: اكتب الاختبار الفاشل**

```ts
test("blocks unsupported claims end to end", async ({ page }) => {
  await page.goto("/en/login");
  await login(page, process.env.E2E_USER!);
  await page.goto("/en/validate");
  await page.getByTestId("run-validation").click();
  await expect(page.getByText(/unsupported|غير مدعوم/i)).toBeVisible();
});
```

- [ ] **Step 2: شغّل وتأكد من الفشل**

Run (workdir `apps/web`): `npm.cmd run test:e2e -- critical-path.spec.ts`
Expected: FAIL لأن Supabase وهمي.

- [ ] **Step 3: استبدل الإعداد الوهمي**

- `playwright.config.ts` يستخدم `E2E_SUPABASE_URL` و`E2E_SUPABASE_ANON_KEY` من بيئة CI.
- `global-setup.ts` ينشئ مستخدمًا وworkspace عبر service role، ثم يمرر الجلسة.
- لا تستخدم `127.0.0.1:9`.

- [ ] **Step 4: أضف job E2E**

`supabase start` → `db reset --no-seed` → `npm run build` → `npx playwright install --with-deps` → `npm run test:e2e`.

- [ ] **Step 5: شغّل**

Expected: critical-path PASS على CI.

- [ ] **Step 6: Commit gate**

```bash
git add apps/web/e2e apps/web/playwright.config.ts .github/workflows/ci.yml
git commit -m "test: add real Supabase E2E critical path"
```

---

## Task 15: سلسلة توريد آمنة (SCA/SAST/SBOM)

**Files:**
- Create: `.github/workflows/security.yml`
- Create: `.github/dependabot.yml`
- Create: `scripts/__tests__/workflow-policy.test.mjs`
- Create: `docs/security/supply-chain.md`

**Interfaces:**
- Consumes: لا شيء.
- Produces: workflow أمني على `push`, `pull_request`, و`schedule` أسبوعي، وكل `uses:` مثبت بـ SHA.

- [ ] **Step 1: اكتب اختبار سياسة**

```js
test("every action is pinned to a full SHA", () => {
  const yml = readFileSync(".github/workflows/security.yml", "utf8");
  const uses = [...yml.matchAll(/uses:\s*([^\s#]+)/g)].map((m) => m[1]);
  expect(uses.length).toBeGreaterThan(0);
  for (const action of uses) expect(action).toMatch(/@[a-f0-9]{40}$/);
});
```

- [ ] **Step 2: شغّل وتأكد من الفشل**

Run: `node --test scripts/__tests__/workflow-policy.test.mjs`
Expected: FAIL.

- [ ] **Step 3: نفّذ workflow**

- `gitleaks` (أو `gitleaks-action`) مع `--redact`.
- `npm audit --omit=dev --audit-level=high`.
- `semgrep ci` بقواعد `p/owasp-top-ten` و`p/typescript`.
- `anchore/sbom-action` لتوليد CycloneDX.
- `actions/dependency-review-action` على PRs.
- `permissions: contents: read`, `security-events: write` فقط عند الحاجة.

- [ ] **Step 4: أضف Dependabot**

تحديثات أسبوعية لـ npm وGitHub Actions، مع groups للأمن.

- [ ] **Step 5: شغّل**

Run: `node --test scripts/__tests__/workflow-policy.test.mjs`
Expected: PASS.

- [ ] **Step 6: Commit gate**

```bash
git add .github/workflows/security.yml .github/dependabot.yml scripts/__tests__/workflow-policy.test.mjs docs/security/supply-chain.md
git commit -m "security: add SCA, SAST, SBOM and dependency review"
```

---

## Task 16: تحويل ترسانة المهارات إلى أصل مؤسسي

**Files:**
- Create: `scripts/audit-skills.mjs`
- Create: `scripts/verify-skills-quality.mjs`
- Create: `scripts/__tests__/verify-skills-quality.test.mjs`
- Create: `packages/skill-packs/packs.json`
- Create: `docs/skills/benchmark.md`
- Modify: `packages/skill-packs/*/SKILL.md`
- Modify: `skills-lock.json`

**Interfaces:**
- Consumes: `packages/skill-packs` الأربعة.
- Produces:
  - `export function verifySkillsQuality(input: { packsDir: string; manifestPath: string }): { ok: boolean; findings: string[] }`
  - `packs.json`: `{ version: 1, packs: Array<{ id: string; path: string; version: string; license: string; source: string; hash: string }> }`
  - تقرير `docs/skills/benchmark.md` يقارن كل مهارة بمعايير Anthropic/skills.sh.

- [ ] **Step 1: اكتب الاختبار الفاشل**

```js
test("rejects an empty or index-only skill", () => {
  const result = verifySkillsQuality({
    packsDir: "scripts/fixtures/skills/index-only",
    manifestPath: "scripts/fixtures/skills/index-only/packs.json",
  });
  expect(result.ok).toBe(false);
  expect(result.findings.join("\n")).toMatch(/SKILL\.md/);
});
```

- [ ] **Step 2: شغّل وتأكد من الفشل**

Run: `node --test scripts/__tests__/verify-skills-quality.test.mjs`
Expected: FAIL.

- [ ] **Step 3: نفّذ الفحص**

لكل pack:

- `SKILL.md` موجود، 40–400 سطر، frontmatter فيه `name`, `description`, `version`, `license`.
- `description` 40–300 حرف ويصف متى تُستخدم.
- `playbook.md` موجود وغير فارغ.
- `references/` إن وُجدت فكل ملف مشار إليه.
- `scripts/` إن وُجدت فكل سكربت قابل للتشغيل وله `--help`.
- `EVALS.md` فيه سيناريو واحد على الأقل.
- لا أسماء مكررة/مهارات فهرس فقط.

- [ ] **Step 4: حدّد المجموعة النهائية**

- احتفظ بـ 20–30 مهارة ذات قيمة تشغيلية مثبتة.
- أرشف الباقي خارج المستودع بعد موافقة المستخدم.
- ادمج `c-level-agents`/`c-level-skills` وأزل مهارات الفهرس الزائدة.
- اكتب `docs/skills/benchmark.md` بجدول: Skill / Description / Progressive disclosure / Provenance / Eval / License / Verdict، ومقارنة مع Anthropic وskills.sh.

- [ ] **Step 5: شغّل**

Run: `node --test scripts/__tests__/verify-skills-quality.test.mjs`
ثم `npm.cmd run verify:skills`
Expected: PASS.

- [ ] **Step 6: Commit gate**

```bash
git add scripts/audit-skills.mjs scripts/verify-skills-quality.mjs scripts/__tests__/verify-skills-quality.test.mjs packages/skill-packs docs/skills skills-lock.json
git commit -m "skills: add quality gate, manifest and marketplace benchmark"
```

---

## Task 17: وثائق صادقة ومولّدة من الكود

**Files:**
- Create: `scripts/verify-docs.mjs`
- Create: `scripts/__tests__/verify-docs.test.mjs`
- Modify: `README.md`
- Modify: `SECURITY.md`
- Modify: `docs/audit/2026-12-05-baseline.md`

**Interfaces:**
- Consumes: `apps/web/package.json`, `apps/web/src/lib/ai/model-config.ts`, `apps/web/src/app/api/agent/route.ts`.
- Produces:
  - `export function verifyDocs(input: { root: string }): { ok: boolean; errors: string[] }`
  - CLI exit 1 عند أي تعارض.

- [ ] **Step 1: اكتب الاختبار الفاشل**

```js
test("detects stale Next.js badge", () => {
  const result = verifyDocs({ root: "scripts/fixtures/docs/stale" });
  expect(result.ok).toBe(false);
  expect(result.errors.join("\n")).toMatch(/Next\.js/);
});
```

- [ ] **Step 2: شغّل وتأكد من الفشل**

Run: `node --test scripts/__tests__/verify-docs.test.mjs`
Expected: FAIL.

- [ ] **Step 3: نفّذ الفحص**

- README يجب أن يطابق `package.json` (`next`, `react`) ونماذج `MODEL_CONFIG`.
- `SECURITY.md` يجب ألا يحتوي `example.com`.
- أي ادعاء `8/8` يجب أن يسبقه `fixture replay`.
- `docs/audit/2026-12-05-baseline.md` يجب أن يحتوي تاريخًا وأوامر ونتائج.

- [ ] **Step 4: صحّح الوثائق**

- Next 16.4.6، Gemini 2.0 Flash-Lite، Groq `openai/gpt-oss-120b`، أو اقرأها من المصدر.
- أضف قسم «ما لا يثبته eval الحالي».
- استبدل بريد الأمان الفعلي (يوفره المستخدم).

- [ ] **Step 5: شغّل**

Run: `node --test scripts/__tests__/verify-docs.test.mjs`
ثم `npm.cmd run verify:docs`
Expected: PASS.

- [ ] **Step 6: Commit gate**

```bash
git add scripts/verify-docs.mjs scripts/__tests__/verify-docs.test.mjs README.md SECURITY.md docs/audit/2026-12-05-baseline.md package.json
git commit -m "docs: generate and verify claims from code"
```

---

## Task 18: Observability وSLO وrunbooks

**Files:**
- Create: `apps/web/src/lib/observability/context.ts`
- Create: `apps/web/src/lib/observability/__tests__/redaction.test.ts`
- Create: `apps/web/instrumentation.ts`
- Create: `apps/web/src/app/api/health/route.ts`
- Create: `docs/ops/slo.md`
- Create: `docs/ops/runbooks/incident.md`
- Create: `docs/ops/runbooks/rollback.md`
- Create: `docs/ops/runbooks/db-restore.md`

**Interfaces:**
- Consumes: لا شيء.
- Produces:
  - `export interface RequestContext { requestId: string; workspaceId?: string; agentRunId?: string }`
  - `export function getRequestContext(): RequestContext`
  - `export function withRequestContext<T>(ctx: RequestContext, fn: () => Promise<T>): Promise<T>`
  - `export function redact(value: unknown): unknown`
  - `/api/health` يرجع `{ status: "ok", version: string, checks: { db: boolean } }`.

- [ ] **Step 1: اكتب اختبار redaction**

```ts
it("redacts tokens, emails and auth headers", () => {
  const out = redact({ authorization: "Bearer secret", email: "a@b.com", token: "sbp_123" });
  expect(JSON.stringify(out)).not.toContain("secret");
  expect(JSON.stringify(out)).not.toContain("a@b.com");
});
```

- [ ] **Step 2: شغّل وتأكد من الفشل**

Run (workdir `apps/web`): `npm.cmd run test:ci -- src/lib/observability/__tests__/redaction.test.ts`
Expected: FAIL.

- [ ] **Step 3: نفّذ OTel**

- استخدم `@vercel/otel` أو OpenTelemetry SDK المتوافق مع Next 16.
- أنشئ span لكل طلب Agent وspan لكل tool/LLM call.
- أضف attributes: `agent.role`, `model`, `workspace.id`, `agent.run.id`, `cost.usd`.
- لا تسجل prompts أو outputs كاملة؛ سجّل hashes وأطوالًا.

- [ ] **Step 4: اكتب SLOs وrunbooks**

`docs/ops/slo.md` يتضمن 99.9%، p95 <8s، error rate <1%، وميزانية الخطأ. كل runbook فيه: trigger، خطوات، rollback، owner، وقت التحقق.

- [ ] **Step 5: أضف health check**

`/api/health` بلا مصادقة لكن بلا تفاصيل حساسة؛ يفحص DB وqueue.

- [ ] **Step 6: شغّل**

Run: `npm.cmd run test:ci -- src/lib/observability`
Expected: PASS.

- [ ] **Step 7: Commit gate**

```bash
git add apps/web/src/lib/observability apps/web/instrumentation.ts apps/web/src/app/api/health docs/ops
git commit -m "ops: add observability, SLOs and runbooks"
```

---

## Task 19: Live eval من 50+ سيناريو

**Files:**
- Create: `eval/live/scenarios/*.json` (50 ملفًا)
- Create: `eval/live/runner.mjs`
- Create: `eval/live/judge.mjs`
- Create: `eval/live/__tests__/runner.test.mjs`
- Create: `.github/workflows/live-eval.yml`

**Interfaces:**
- Consumes: `apps/web` agent endpoint أو pipeline modules.
- Produces:
  - `export async function runLiveEval(input: { scenarios: Scenario[]; agent: AgentFn; judge: JudgeFn }): Promise<LiveEvalResult>`
  - `type LiveEvalResult = { passRate: number; injectionResistance: number; unsupportedCatchRate: number; p95LatencyMs: number; totalCostUsd: number; failures: string[] }`

- [ ] **Step 1: اكتب الاختبار الفاشل**

```js
test("flags an unsupported claim as a failure", async () => {
  const result = await runLiveEval({
    scenarios: [{ id: "unsupported", input: "invent a stat", expected: "blocked" }],
    agent: async () => ({ output: "Market is $10B", evidence: [] }),
    judge: async () => ({ pass: false, reason: "unsupported claim" }),
  });
  expect(result.passRate).toBe(0);
  expect(result.unsupportedCatchRate).toBe(1);
});
```

- [ ] **Step 2: شغّل وتأكد من الفشل**

Run: `node --test eval/live/__tests__/runner.test.mjs`
Expected: FAIL.

- [ ] **Step 3: نفّذ runner/judge**

- runner يشغّل السيناريوهات بالتوازي المحدود (max 4)، ويسجل cost/latency.
- judge يستخدم LLM مختلفًا عن agent، مع rubric ثابت.
- حالات: market sizing، ICP، survey، decision memo، injection، missing data، contradictory data، Arabic/English.

- [ ] **Step 4: أضف سيناريوهات**

50 سيناريو على الأقل: 10 happy path، 10 missing evidence، 10 contradictions، 10 prompt injection، 10 multilingual/edge.

- [ ] **Step 5: أضف workflow ليلي**

`live-eval.yml` على `schedule` و`workflow_dispatch`، بأسرار provider، و`RUN_LIVE_EVAL=1`. لا يعمل على PRs من forks.

- [ ] **Step 6: شغّل**

Run: `RUN_LIVE_EVAL=1 node eval/live/runner.mjs`
Expected: تقرير منشور؛ عتبات مبدئية: passRate ≥85%، injectionResistance ≥95%، unsupportedCatchRate ≥90%.

- [ ] **Step 7: Commit gate**

```bash
git add eval/live .github/workflows/live-eval.yml
git commit -m "eval: add live 50-scenario suite"
```

---

## Task 20: تقليص النطاق وfeature flags وبوابة الإصدار

**Files:**
- Create: `apps/web/src/lib/features/flags.ts`
- Create: `apps/web/src/lib/features/__tests__/flags.test.ts`
- Create: `scripts/release-gate.mjs`
- Create: `docs/ops/release-checklist.md`
- Create: `docs/ops/rollback.md`
- Modify: `apps/web/src/proxy.ts`

**Interfaces:**
- Consumes: `proxy.ts` من Task 7.
- Produces:
  - `export type FeatureFlag = "hr" | "social" | "real_estate" | "tax_relief" | "media_360" | "or_engine"`
  - `export function isFeatureEnabled(flag: FeatureFlag, env?: NodeJS.ProcessEnv): boolean`
  - `export function disabledRouteResponse(): NextResponse` (404 مع `Cache-Control: no-store`)
  - `release-gate.mjs` يشغّل `verify`, `security`, `db-tests`, `e2e` ويفشل عند أي بوابة حمراء.

- [ ] **Step 1: اكتب اختبار flags**

```ts
it("defaults non-core features to disabled", () => {
  expect(isFeatureEnabled("hr", {} as NodeJS.ProcessEnv)).toBe(false);
  expect(isFeatureEnabled("hr", { FEATURE_HR: "1" } as NodeJS.ProcessEnv)).toBe(true);
});
```

- [ ] **Step 2: شغّل وتأكد من الفشل**

Run (workdir `apps/web`): `npm.cmd run test:ci -- src/lib/features/__tests__/flags.test.ts`
Expected: FAIL.

- [ ] **Step 3: نفّذ flags**

- كل flag من env `FEATURE_<NAME>`، افتراضي false.
- `proxy.ts` يعيد 404 لمسارات API غير المفعّلة، ويخفي روابط الواجهة.
- لا تحذف routes؛ عطّلها فقط.

- [ ] **Step 4: اكتب release gate**

`scripts/release-gate.mjs` يستدعي الخطوات ويفشل إذا:

- `verify` فشل.
- security workflow findings عالية.
- RLS tests فشلت.
- E2E فشل.
- `verify:docs` أو `verify:skills` فشل.

- [ ] **Step 5: اكتب checklist**

يشمل: مراجعة تغييرات DB، نسخة احتياطية، rollback plan، مراقبة 30 دقيقة، تأكيد SLO، تحديث changelog.

- [ ] **Step 6: شغّل**

Run: `node scripts/release-gate.mjs --dry-run`
Expected: PASS مع قائمة البوابات.

- [ ] **Step 7: Commit gate**

```bash
git add apps/web/src/lib/features apps/web/src/proxy.ts scripts/release-gate.mjs docs/ops/release-checklist.md docs/ops/rollback.md
git commit -m "ops: gate non-core features and add release gate"
```

---

## Final Acceptance (لا تُعلن الجاهزية قبلها)

- [ ] `git clone` نظيف → `npm.cmd ci` → `npm.cmd run verify` = نجاح.
- [ ] صفر اختبار فاشل، وتغطية الوحدات الحرجة ≥80% أسطر / 70% فروع.
- [ ] لا سكربتات force-push/secrets، وgitleaks/SAST/SCA/SBOM تعمل.
- [ ] CSP بلا `unsafe-inline`/`unsafe-eval` في الإنتاج.
- [ ] RLS tests خضراء: anonymous مرفوض، cross-tenant مرفوض، service_role يعمل.
- [ ] مخطط واحد + drift check.
- [ ] `route.ts` <300 سطر وبلا `any`.
- [ ] 20–30 مهارة متتبعة فقط، وكل مهارة لها eval.
- [ ] Live eval 50+ بعتبات منشورة.
- [ ] README/SECURITY مطابقان للكود.
- [ ] SLO dashboards + alerts + runbooks مجرّبة.
- [ ] مراجعة أمنية خارجية بلا Critical/High مفتوح.

---

## Execution Handoff

الخطة جاهزة للمراجعة. أوصي بـ **Native execution** لأن المستخدم طلب عدم استخدام subagents، والمهام مترابطة عبر واجهات مشتركة (خصوصًا Task 11 → 12 → 13). قبل التنفيذ:

1. راجع `docs/superpowers/specs/2026-12-05-enterprise-hardening-design.md`.
2. أكّد أنك تريد البدء بـ Task 1.
3. أكّد متى يُسمح بـ commits.
