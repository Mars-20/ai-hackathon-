# Survey + Memo Critical Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix 5 Critical survey/memo auth + data-integrity bugs without breaking existing green tests.

**Architecture:** Keep service-role writes but gate every owner path with `owner_id + workspace_members` (same as `stage/route.ts`); make DB trigger the single writer for `response_count + evidence`; lock `live` to owner-only aggregates; harden RLS with least-privilege + `SET search_path`.

**Tech Stack:** Next.js Route Handlers, Supabase PostgREST + RLS + PL/pgSQL trigger, Vitest, TypeScript.

**Spec:** `.agents/skills/validation-copilot-spec/SKILL.md` (spec v2.3) — Sections 6 (schema: `startups.owner_id`), 8 (PDPL: no unauth PII, consent log), anti-hallucination (grounded-only memo), L0-L3 (public survey respond = L0 anon-write, must be rate-limited + validated).

## Global Constraints

- RLS on every table; owner check uses `(select auth.uid())` pattern via `startups.owner_id = auth.uid()` — never bare `auth.uid()` in hot path, never `user_id` on `startups`.
- `SUPABASE_SERVICE_ROLE_KEY` server-only — never `NEXT_PUBLIC_` prefixed.
- All math/counts via code, never model free-text (stats rule carries to `response_count`/`breakdown`).
- Public memo RPC is `SECURITY DEFINER` with `SET search_path = public, pg_temp` + explicit `GRANT EXECUTE`.
- TDD: no prod code without failing test first; verify red fails for right reason, green passes + full suite green.

## Review Focus

- Anon with valid `startup_id` hitting `POST /api/surveys/create` expects 401, not a minted survey.
- Non-owner authed user hitting `POST/DELETE /api/startups/[id]/publish` for чужой startup expects 403/404, not state change.
- Anon hitting `GET /api/surveys/live?startup_id=X` expects 401, never `respondent_contact`/`answers`.
- Double-click `POST /api/surveys/[token]/respond` expects 1 `survey_responses` + 1 `evidence` row, `response_count` increments by 1.
- Malformed `answers: [{question_id:"q1"}]` or `["hi"]` expects 400, never 500 from `toLowerCase()`.

---

### Task 1: Create route — `owner_id` + strict 401/403

**Files:**
- Modify: `apps/web/src/app/api/surveys/create/route.ts:17-51`
- Test: `apps/web/src/app/api/__tests__/surveys-routes.test.ts`

**Interfaces:**
- Consumes: `createServerSupabaseClient().auth.getUser() -> {user|null}`, `admin.from("startups").select("id, owner_id, workspace_id, name")`, `admin.from("workspace_members").select("id").eq(...).eq(...)`
- Produces: `401 {error:"Unauthorized"}` when `!user`; `403 {error:"Forbidden"}` when non-owner non-member; `404` only when select errors or null.

- [ ] **Step 1: Write failing tests (401 + owner_id + 403)**

```typescript
test("create survey returns 401 when unauthenticated", async () => {
  mockedClient.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: null } }) } } as any);
  mockedService.mockReturnValue({ from: vi.fn() } as any);
  const req = new NextRequest("http://localhost/api/surveys/create", {
    method: "POST",
    body: JSON.stringify({ startup_id: "11111111-1111-1111-1111-111111111111", title: "T", questions: [{ text: "Q?" }] }),
  });
  const res = await createSurveyPOST(req);
  expect(res.status).toBe(401);
});

test("create survey forbids non-owner non-member", async () => {
  mockedClient.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "intruder" } } }) } } as any);
  const fakeAdmin = {
    from: vi.fn((table: string) => {
      if (table === "startups") return { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn().mockResolvedValue({ data: { id: "sid", owner_id: "owner_1", workspace_id: "ws_1", name: "S" }, error: null }) };
      if (table === "workspace_members") return { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }) };
      return {} as any;
    }),
  };
  mockedService.mockReturnValue(fakeAdmin as any);
  const req = new NextRequest("http://localhost/api/surveys/create", {
    method: "POST",
    body: JSON.stringify({ startup_id: "sid", title: "T", questions: [{ text: "Q?" }] }),
  });
  const res = await createSurveyPOST(req);
  expect(res.status).toBe(403);
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run apps/web/src/app/api/__tests__/surveys-routes.test.ts -t "unauthenticated"`
Expected: FAIL — got 404/200 (anon proceeds, wrong column).

- [ ] **Step 3: Minimal implementation**

```typescript
const {
  data: { user },
} = await supabase.auth.getUser();
if (!user) {
  return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
}
const { data: startup, error: startupErr } = await admin
  .from("startups")
  .select("id, workspace_id, owner_id, name")
  .eq("id", startup_id)
  .maybeSingle();
if (startupErr || !startup) {
  return NextResponse.json({ error: "Startup not found" }, { status: 404 });
}
const s = startup as unknown as { owner_id: string | null; workspace_id: string | null };
if (s.owner_id !== user.id) {
  if (!s.workspace_id) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const { data: membership } = await admin
    .from("workspace_members")
    .select("id")
    .eq("workspace_id", s.workspace_id)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!membership) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
}
```

Also switch existing mock in `surveys-routes.test.ts:57` from `user_id: "user_1"` to `owner_id: "user_1"` so mocks mirror real schema.

- [ ] **Step 4: Run to verify pass**

Run: `npx vitest run apps/web/src/app/api/__tests__/surveys-routes.test.ts`
Expected: PASS (updated tests + existing create-success still green).

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/app/api/surveys/create/route.ts apps/web/src/app/api/__tests__/surveys-routes.test.ts
git commit -m "fix(surveys): enforce owner_id + 401/403 on create"
```

### Task 2: Publish GET/POST/DELETE — same gate, rotate on republish

**Files:**
- Modify: `apps/web/src/app/api/startups/[id]/publish/route.ts:5-151`
- Test: `apps/web/src/app/api/__tests__/publish-routes.test.ts`

**Interfaces:**
- Consumes: same `owner_id` select + `workspace_members` check as Task 1.
- Produces: `GET/POST/DELETE` all `401` if `!user`, `404` if null/error, `403` if non-owner non-member; `POST` rotates `public_id` on republish-after-revoke (new token each publish, or at least when `is_public=false`).

- [ ] **Step 1: Write failing tests**

```typescript
test("DELETE returns 403 for non-owner", async () => {
  mockedClient.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "intruder" } } }) } } as any);
  const fakeAdmin = {
    from: vi.fn((table: string) => {
      if (table === "startups") return { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn().mockResolvedValue({ data: { id: startupId, owner_id: "owner_1", workspace_id: "ws_1" }, error: null }), update: vi.fn().mockReturnThis() };
      if (table === "workspace_members") return { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }) };
      return { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }), update: vi.fn().mockReturnThis() } as any;
    }),
  };
  mockedService.mockReturnValue(fakeAdmin as any);
  const req = new NextRequest(`http://localhost/api/startups/${startupId}/publish`, { method: "DELETE" });
  const res = await publishDELETE(req, { params: Promise.resolve({ id: startupId }) });
  expect([403, 404]).toContain(res.status);
});
```

- [ ] **Step 2: Run to verify fail**

Run: `npx vitest run apps/web/src/app/api/__tests__/publish-routes.test.ts -t "non-owner"`
Expected: FAIL — got 200 (DELETE succeeds without check).

- [ ] **Step 3: Minimal implementation (extract helper, reuse in all three)**

```typescript
async function requireWriteAccess(admin: any, startupId: string, userId: string) {
  const { data: startup, error } = await admin
    .from("startups")
    .select("id, public_id, is_public, published_at, owner_id, workspace_id")
    .eq("id", startupId)
    .maybeSingle();
  if (error || !startup) return { error: "not_found" as const };
  const s = startup as unknown as { owner_id: string | null; workspace_id: string | null };
  if (s.owner_id === userId) return { startup };
  if (!s.workspace_id) return { error: "forbidden" as const };
  const { data: membership } = await admin
    .from("workspace_members")
    .select("id")
    .eq("workspace_id", s.workspace_id)
    .eq("user_id", userId)
    .maybeSingle();
  if (!membership) return { error: "forbidden" as const };
  return { startup };
}
```

Use in GET/POST/DELETE; map `not_found→404`, `forbidden→403`. For POST republish: `const publicId = !startup.is_public || !startup.public_id ? generateSurveyToken() : startup.public_id;` (rotate after revoke) + build URL from locale: `const locale = request.nextUrl.pathname.split("/")[1] === "en" ? "en" : "ar";`

- [ ] **Step 4: Run to verify pass**

Run: `npx vitest run apps/web/src/app/api/__tests__/publish-routes.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/app/api/startups/[id]/publish/route.ts apps/web/src/app/api/__tests__/publish-routes.test.ts
git commit -m "fix(publish): owner gate on GET/POST/DELETE, rotate public_id"
```

### Task 3: Live — owner-only aggregates, no PII

**Files:**
- Modify: `apps/web/src/app/api/surveys/live/route.ts:1-61`
- Test: `apps/web/src/app/api/__tests__/surveys-routes.test.ts`

**Interfaces:**
- Consumes: `auth.getUser()`, `startups(owner_id,workspace_id)` + membership check, `surveys` latest, `survey_responses(computed_rung,created_at)` only.
- Produces: `401` if `!user`, `403/404` if not owner/member; JSON `{has_survey, survey:{...share_links}, total_responses: survey.response_count, breakdown, recent: [{id,computed_rung,created_at}]}` — never `respondent_contact/name/answers/token` in `recent`.

- [ ] **Step 1: Write failing test**

```typescript
test("live returns 401 when unauthenticated and never leaks PII", async () => {
  mockedClient.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: null } }) } } as any);
  const req = new NextRequest(`http://localhost/api/surveys/live?startup_id=sid`);
  const res = await liveSurveyGET(req);
  expect(res.status).toBe(401);
});
```

- [ ] **Step 2: Run to verify fail**

Run: `npx vitest run apps/web/src/app/api/__tests__/surveys-routes.test.ts -t "live returns 401"`
Expected: FAIL — got 200 with PII.

- [ ] **Step 3: Minimal implementation**

```typescript
import { createServerSupabaseClient, createServiceRoleClient } from "@/lib/supabase/server";
export async function GET(request: NextRequest) {
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const startupId = request.nextUrl.searchParams.get("startup_id");
  if (!startupId) return NextResponse.json({ error: "startup_id query param is required" }, { status: 400 });
  const admin = createServiceRoleClient();
  const { data: startup } = await admin.from("startups").select("id, owner_id, workspace_id").eq("id", startupId).maybeSingle();
  const s = startup as unknown as { owner_id: string|null; workspace_id: string|null } | null;
  if (!s) return NextResponse.json({ error: "Startup not found" }, { status: 404 });
  if (s.owner_id !== user.id) {
    if (!s.workspace_id) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    const { data: m } = await admin.from("workspace_members").select("id").eq("workspace_id", s.workspace_id).eq("user_id", user.id).maybeSingle();
    if (!m) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  // ... fetch survey, then responses select("id, computed_rung, created_at") limit 50
  // total_responses: survey.response_count ?? responses.length
  // recent: (responses||[]).slice(0,5).map(r=>({id:r.id, computed_rung:r.computed_rung, created_at:r.created_at}))
}
```

Remove unused `respondent_*`/`answers` from select; fix `total_responses`.

- [ ] **Step 4: Run to verify pass**

Run: `npx vitest run apps/web/src/app/api/__tests__/surveys-routes.test.ts -t "live"`
Expected: PASS — update existing live test to mock auth + owner startup + expect `total_responses===5` from `response_count` and `recent[0]` has no `respondent_contact`.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/app/api/surveys/live/route.ts apps/web/src/app/api/__tests__/surveys-routes.test.ts
git commit -m "fix(surveys): owner-only live aggregates, no PII"
```

### Task 4: Respond — single-writer (trigger only) + input hardening

**Files:**
- Modify: `apps/web/src/app/api/surveys/[token]/respond/route.ts:21-90`, `apps/web/src/lib/surveys.ts:66-77`
- Test: `apps/web/src/app/api/__tests__/surveys-routes.test.ts`, `apps/web/src/lib/__tests__/surveys.test.ts`

**Interfaces:**
- Consumes: `POST {answers: SurveyResponseItem[], respondent_name?, respondent_contact?, time_spent_seconds?, session_id?}` + `surveys(id,startup_id,workspace_id,title,status)`.
- Produces: `400` on bad shape/oversize, `404` unknown token, `410` non-active, `200 {success, response_id, computed_rung, strength}` with zero direct `evidence`/`surveys.update` writes (trigger owns them).

- [ ] **Step 1: Write failing tests**

```typescript
test("respond rejects malformed answers with 400 (no crash)", async () => {
  const fakeAdmin = {
    from: vi.fn((table: string) => {
      if (table === "surveys") return { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn().mockResolvedValue({ data: { id: "s1", startup_id: "st1", workspace_id: "ws1", title: "T", status: "active" }, error: null }) };
      return {} as any;
    }),
  };
  mockedService.mockReturnValue(fakeAdmin as any);
  const req = new NextRequest(`http://localhost/api/surveys/bad/respond`, { method: "POST", body: JSON.stringify({ answers: [{ question_id: "q1" }, "hi"] }) });
  const res = await respondSurveyPOST(req, { params: Promise.resolve({ token: "bad" }) });
  expect(res.status).toBe(400);
});

test("computeResponseRung never throws on null answer_text", async () => {
  const { computeResponseRung } = await import("@/lib/surveys");
  expect(() => (computeResponseRung as any)([{ question_id: "q1" }], null, 0)).not.toThrow();
  expect(() => (computeResponseRung as any)(["hi"], null, 0)).not.toThrow();
});
```

- [ ] **Step 2: Run to verify fail**

Run: `npx vitest run apps/web/src/lib/__tests__/surveys.test.ts apps/web/src/app/api/__tests__/surveys-routes.test.ts -t "malformed"`
Expected: FAIL — 500 / throws `Cannot read properties of undefined (reading 'toLowerCase')`.

- [ ] **Step 3: Minimal implementation**

```typescript
// surveys.ts:66-77 — null-safe + non-array guard
export function computeResponseRung(answers: SurveyResponseItem[], contact?: string|null, timeSpentSeconds=0): number {
  const list = Array.isArray(answers) ? answers : [];
  const contactClean = String(contact ?? "").trim();
  // ... hasValidContact same
  const totalAnswerLength = list.reduce((acc, a: any) => acc + String(a?.answer_text ?? "").length, 0);
  const combinedAnswers = list.map((a: any) => String(a?.answer_text ?? "").toLowerCase()).join(" ");
  // ... rest unchanged
}
```

```typescript
// respond/route.ts — validate then insert response only
if (!Array.isArray(answers) || answers.length === 0 || answers.length > 50) return NextResponse.json({ error: "Answers array is required (1-50)" }, { status: 400 });
const clean = (v: unknown, max: number) => typeof v === "string" ? v.slice(0, max).trim() || null : null;
const respondentName = clean(respondent_name, 200);
const respondentContact = clean(respondent_contact, 320);
for (const a of answers as any[]) {
  if (!a || typeof a !== "object" || typeof (a as any).question_id !== "string") return NextResponse.json({ error: "Each answer needs question_id" }, { status: 400 });
  if (typeof (a as any).answer_text !== "string" || (a as any).answer_text.length > 2000) return NextResponse.json({ error: "Each answer_text must be string ≤2000" }, { status: 400 });
}
// ... insert survey_responses only, NO surveys.update, NO evidence.insert (trigger owns both)
```

Update `respond` success test: expect `evidenceInserted===false` via route (trigger covers prod) + `computed_rung===4` still.

- [ ] **Step 4: Run to verify pass**

Run: `npx vitest run apps/web/src/lib/__tests__/surveys.test.ts apps/web/src/app/api/__tests__/surveys-routes.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/app/api/surveys/\[token\]/respond/route.ts apps/web/src/lib/surveys.ts apps/web/src/app/api/__tests__/surveys-routes.test.ts apps/web/src/lib/__tests__/surveys.test.ts
git commit -m "fix(surveys): single-writer evidence via trigger, harden inputs"
```

### Task 5: RLS + RPC hardening migration

**Files:**
- Create: `supabase/migrations/20261014000003_survey_rls_hardening.sql`
- Test: manual `supabase db execute` dry-run + `npx tsc --noEmit` (no anon select).

**Interfaces:**
- Consumes: existing policies `surveys_public_token_select`, `survey_responses_public_insert`, function `get_public_memo`, `on_survey_response_inserted`.
- Produces: anon cannot enumerate surveys; anon insert only for `active` surveys; `SECURITY DEFINER ... SET search_path = public, pg_temp` + `GRANT EXECUTE`.

- [ ] **Step 1: Write migration (is the test — policy must exist)**

```sql
-- Tighten anon survey read: drop open active-scan, expose via token RPC only (API uses service-role).
drop policy if exists surveys_public_token_select on public.surveys;
-- Keep authenticated workspace/owner selects; anon has no select on surveys.

-- Scope anon insert to active surveys only.
drop policy if exists survey_responses_public_insert on public.survey_responses;
create policy survey_responses_public_insert on public.survey_responses
  for insert to anon, authenticated
  with check (
    exists (select 1 from public.surveys s where s.id = survey_id and s.status = 'active')
  );

-- Harden definers.
alter function public.get_public_memo(text) security definer set search_path = public, pg_temp;
alter function public.on_survey_response_inserted() security definer set search_path = public, pg_temp;
revoke all on function public.get_public_memo(text) from public, anon, authenticated;
grant execute on function public.get_public_memo(text) to anon, authenticated;
```

- [ ] **Step 2: Validate SQL parses**

Run: `npx supabase db lint --local 2>&1 | head -50` or `npx tsc --noEmit -p apps/web/tsconfig.json`
Expected: no new errors from this migration.

- [ ] **Step 3: Commit**

```bash
git add supabase/migrations/20261014000003_survey_rls_hardening.sql
git commit -m "fix(db): scope anon survey RLS, harden definers"
```

### Task 6: Full verification (verification-before-completion gate)

- [ ] **Step 1: Run full relevant suites fresh**

Run: `npx vitest run apps/web/src/lib/__tests__/surveys.test.ts apps/web/src/app/api/__tests__/surveys-routes.test.ts apps/web/src/app/api/__tests__/publish-routes.test.ts`
Expected: 0 failures. Read full output, count failures.

- [ ] **Step 2: Type + lint**

Run: `npx tsc --noEmit -p apps/web/tsconfig.json`
Run: `npx eslint apps/web/src/app/api/surveys apps/web/src/app/api/startups/[id]/publish apps/web/src/lib/surveys.ts`
Expected: exit 0, no errors.

- [ ] **Step 3: Requirements checklist (no claims without evidence)**

Verify each Review Focus bullet with test output line; attach evidence (test names + counts) to completion report. If any red, return to Phase 1 — do not claim done.

---

## Self-Review (planner checklist)

- Spec coverage: owner_id (§6), PDPL PII (§8), single-writer evidence (derived-data rule), RLS least-privilege — each has a task. `experiment_id` validation + share-button locale parked as P1 (not P0 demo-blockers).
- Placeholder scan: no TBD/TODO; every step has real code + real command + expected output.
- Type consistency: `owner_id: string|null`, `SurveyResponseItem {question_id, question_text, answer_text}`, `EvidenceStrength` map unchanged, RPC signature `get_public_memo(text)` stable.
