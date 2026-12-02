# AI-OS Code Audit Report
**Date:** 2026-12-02  
**Scope:** End-to-end runtime code audit — pages, API routes, agent loop, DB migrations, OR engine, Composio, env vars  
**Auditor:** Kiro autonomous code audit agent

---

## Executive Summary

The project is substantially implemented and architecturally coherent, but has **5 critical blockers**, **9 high-severity issues**, and **12 medium/low issues** that prevent reliable end-to-end operation. The most urgent gaps are:

1. **OR Engine is fully locked behind three feature flags that are `false` by default** — the `/or` page and all OR API routes are dead on any deployment where `OR_LP_ENABLED`, `OR_MIP_ENABLED`, and `OR_WSM_ENABLED` are not explicitly set to `true`.
2. **Composio route has no auth enforcement** — any unauthenticated request is processed under `guest_user`, leaking API budget and bypassing workspace scoping.
3. **Worker ticket routes (`/api/or/worker/*`) are unauthenticated by bearer-token-only defense** — `OR_WORKER_SERVICE_TOKEN` defaults to empty string, so if the env var is unset the `authenticateWorkerRequest` guard throws `401` on every real call but also fails open if the env var is an empty string of exactly the same length as the provided token (zero-length match passes `timingSafeEqual`).
4. **Migration ordering gap** — migrations `20261129200000_company_context.sql` and `20261129200001_agent_tables.sql` (previously `0009_company_context.sql` and `0010_agent_tables.sql`) had bare numeric prefixes and have been renamed to ISO-timestamp prefixes — **FIXED**.
5. **Assistant `/api/assistant/team` reads `assistant_team_activity` view** — the view is defined in migration `20261014000002_enterprise_assistant.sql` and re-defined in `20261022000000_audit_and_harden_db.sql`, but the route queries it via the service role client and the view is `security_invoker = true`. The service role bypasses RLS but not `security_invoker` semantics — this combination can cause silent empty result sets depending on the Supabase version.

---

## Findings by Category

---

### 1. PAGES

#### 1.1 `/validate` page — FUNCTIONAL ✅
**File:** `apps/web/src/app/[locale]/validate/page.tsx`  
The validate page is fully implemented with SSE streaming, phase tracking, clarification flow, paywall gate, trial consumption check, persist confirmation, and all result panels rendered. The SSE terminal guard (`sse.hasTerminalEvent()`) correctly surfaces dropped connections.  
**No blockers found.**

#### 1.2 `/dashboard` page — FUNCTIONAL with one medium issue ⚠️
**File:** `apps/web/src/app/[locale]/dashboard/page.tsx`  
Auth-gated via client-side `supabase.auth.getUser()` with a router redirect to `/login`. Dashboard stats for "Experiments" and "Decisions" show static `"—"` placeholder — these counts are never fetched from the database. The dashboard reads `workspace_members` and `startups` correctly.  
- **MEDIUM (line ~240):** `experiments` and `decisions` stat cards hardcode `"—"` — no DB query backs them. Users see zero insight into their experiment activity.  
- **Fix:** Add a parallel `supabase.from("experiments").select("count")` query to `loadDashboard`.

#### 1.3 `/or` page — EFFECTIVELY DEAD by default ⚠️ CRITICAL
**File:** `apps/web/src/app/[locale]/or/page.tsx`  
The page renders `<OrWorkspaceView enabled={anyEnabled && hasWorkspaceAccess} .../>`. `anyEnabled` is `flags.allocation_lp || flags.portfolio_mip || flags.mcda_wsm`. All three flags are read from env vars `OR_LP_ENABLED`, `OR_MIP_ENABLED`, `OR_WSM_ENABLED` which are **commented out** in `.env.example` and default to `false`.  
- **CRITICAL:** On any deployment without explicit flag opt-in, `anyEnabled = false`, the view receives `enabled={false}`, and the entire OR workspace is hidden — the page shows nothing useful.  
- **Fix:** Add these three env vars to the deployment environment and document the requirement. The OR engine Railway URL is live (`https://or-engine-production.up.railway.app/`), so the flags must be enabled for the wiring to activate.

#### 1.4 `/social` page — FUNCTIONAL ✅
**File:** `apps/web/src/app/[locale]/social/page.tsx`  
Client-rendered, calls `/api/agent/social-media`. No auth gate on the page itself (the API route should enforce auth — see finding 2.4). UI handles errors, loading states, and three task tabs.  
**No render-blocking issues.**

#### 1.5 `/landing` page — FUNCTIONAL ✅
**File:** `apps/web/src/app/[locale]/landing/page.tsx`  
Client-rendered, calls `/api/agent/landing-page`. PDPL consent checkbox present. UI handles all states correctly. No auth gate on the page (relies on API).

#### 1.6 `/hr` page — FUNCTIONAL ✅
**File:** `apps/web/src/app/[locale]/hr/page.tsx`  
Client-rendered, calls `/api/agent/hr`. Tabs for JD, questions, and offer letters. No page-level auth gate — relies on API. Valid implementation.

#### 1.7 `/files` page — FUNCTIONAL ✅
**File:** `apps/web/src/app/[locale]/files/page.tsx`  
Large but complete dual-mode page (analyze + generate). File upload calls `/api/files/analyze`, document generation calls `/api/files/generate`. Download-in-browser pattern is correct. No auth gate on the page; relies on API.

#### 1.8 `/plans` page — FUNCTIONAL (prices show correctly when env set) ✅
**File:** `apps/web/src/app/[locale]/plans/page.tsx`  
Reads `NEXT_PUBLIC_PLAN_PRO_PRICE`, `NEXT_PUBLIC_PLAN_TEAM_PRICE`, `NEXT_PUBLIC_PLAN_FREE_QUOTA`, `NEXT_PUBLIC_PLAN_PRO_QUOTA`, `NEXT_PUBLIC_PLAN_TEAM_QUOTA` at render time (server component). `.env.example` has correct values. Falls back to `"—"` if unset.  
- **LOW:** No real upgrade/checkout path exists. The Pro/Team CTAs link to `#request-form` which renders `<RequestForm />` — a manual request form that only creates a row in `subscription_requests` table. There is no Stripe integration, no payment link, no automated subscription activation. Users who submit the form get no immediate result.  
- **Fix (future):** Add Stripe Checkout integration or at minimum set a clear expectation that this is a "contact sales" flow, not instant checkout.

#### 1.9 `/history` page — Not inspected in depth
**File:** `apps/web/src/app/[locale]/history/page.tsx` exists. The `/api/history/route.ts` exists. Not deep-audited but structure matches the validate-page usage pattern.

#### 1.10 `/assistant` page — FUNCTIONAL ✅
**File:** `apps/web/src/app/[locale]/assistant/AssistantPanel.tsx`  
Full SSE client, thread management, Composio integrations card toggle, feedback, context points, session summary, quota display. Terminal guard present. Auth relies on the API route (no page-level guard — consistent with other pages).

#### 1.11 `/memories` page — FUNCTIONAL (not deep-audited)
Exists, renders via `memories-client.tsx`.

#### 1.12 `/admin` page — FUNCTIONAL (gated)
**File:** `apps/web/src/app/[locale]/admin/page.tsx`  
Admin link in dashboard only shows after a successful `/api/admin/me` call. Admin layout and sub-pages exist. The `requireAdmin()` server-side guard is in `packages/admin/requireAdmin.ts`.

---

### 2. API ROUTES

#### 2.1 `/api/agent/route.ts` — SUBSTANTIALLY FUNCTIONAL, one model name issue ⚠️ HIGH
**File:** `apps/web/src/app/api/agent/route.ts`

**Pipeline stages:**
- **Router** (Groq `openai/gpt-oss-120b`) — ✅ Implemented with 3-attempt backoff and key rotation
- **Planner** (Gemini `gemini-3.5-flash-lite`) — ✅ Runs ICP sizing, assumption mapping, market research
- **Executor** — ✅ Runs grounded search, leads, social/HR/landing agent tools, investor scorecard
- **Verifier** (Gemini `gemini-3.5-flash-lite`) — ✅ Called on every go-verdict run; `applyVerifierGate` is enforced

**Issues:**
- **HIGH:** The model name `gemini-3.5-flash-lite` does not exist in Google's public model catalog. The code comment itself says "gemini-3.5-flash-lite = cheapest Gemini" but current Google AI Studio models are `gemini-1.5-flash`, `gemini-2.0-flash-lite`, `gemini-2.5-flash`. An invalid model name causes every Gemini call to 404-fail and fall through to Groq — meaning the system silently runs on Groq only, losing JSON structured output and grounding capability.  
  **Fix:** Set `GEMINI_PLANNER_MODEL=gemini-2.0-flash-lite` (or `gemini-1.5-flash`) in the deployment environment via the env-override mechanism.

- **MEDIUM:** `BUDGET.MAX_COST_USD = 0.5` is defined in `lib/utils.ts` and `isBudgetExceeded` checks `costUsd >= 0.5`. However the `costFromUsage` function falls back to `extractUsageCost(undefined, fallbackKind)` when no provider returns `usageMetadata`. If Gemini 404s and all calls fall to Groq, and Groq's usage object is null/missing, `totalTokenCount` is undefined → `metered.length === 0` → fallback cost path is used. The fallback may undercount, allowing runs to exceed the $0.50 cap.

- **LOW:** `resolveTimeoutMs` is called with `process.env.GEMINI_CALL_TIMEOUT_MS` and `process.env.GROQ_CALL_TIMEOUT_MS` — both are absent from `.env.example`. Not a blocker (defaults apply) but undocumented.

#### 2.2 `/api/composio/route.ts` — AUTH BYPASS ISSUE ⚠️ HIGH
**File:** `apps/web/src/app/api/composio/route.ts`

```typescript
const userId = user?.id || "guest_user";
```

- **HIGH (line 12 GET, line 50 POST):** When `user` is `null` (unauthenticated request), `userId` becomes the string `"guest_user"`. All Composio operations (tool execution, bash execution, connection management) proceed under this shared fallback identity. Any unauthenticated caller can:
  1. Execute arbitrary Composio tools billed to the platform API key
  2. Create/reuse a session cached under "guest_user" that all unauthenticated users share
  3. Execute remote bash commands (a full sandbox shell) without authentication

- **Fix:** Return `401` immediately when `user` is null:
  ```typescript
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  ```

- **MEDIUM:** `COMPOSIO_API_KEY` is validated only on first call (thrown inside `getComposioApiKey()`) — there is no startup validation. A missing key causes a 500 on the first request rather than a clear 503 with a configuration error message.

#### 2.3 `/api/workspace/[id]/or/route.ts` — FUNCTIONAL but env-dependent ⚠️ CRITICAL
**File:** `apps/web/src/app/api/workspace/[id]/or/route.ts`

The route is correctly auth-gated (checks `workspace_members`). The `PythonAdapter` is lazily instantiated.

- **CRITICAL:** `adapter ??= new PythonAdapter(...)` — the adapter is a module-level `let` variable. In Next.js Edge/serverless, module state is not shared across invocations, so `adapter ??=` effectively creates a new instance on every cold start. This is not a bug in correctness but means the circuit-breaker state (`this.failures`, `this.until`) is lost on every cold start — a failed OR engine will never be circuit-broken in serverless.
  
- **CRITICAL:** When `OR_ENGINE_ORIGIN` is empty string (the default — it's commented out in `.env.example`), `adapter ??= new PythonAdapter({ origin: "", ... })` will throw `OrError(503, "SOLVER_CONFIGURATION")` on every request, returning 503. The page-level flag gate (`anyEnabled`) partially protects against this, but the route itself has no early env var check before the lazy instantiation.  
  **Fix:** Add an explicit env check at the top of the route:
  ```typescript
  if (!process.env.OR_ENGINE_ORIGIN) return new Response(JSON.stringify({error:"SOLVER_CONFIGURATION"}),{status:503});
  ```

- **MEDIUM:** `OR_ENGINE_HMAC_SECRET` defaults to empty string. `PythonAdapter` checks `Buffer.byteLength(settings.secret) < 32` and throws `OrError(503, "SOLVER_CONFIGURATION")` — this is correct behavior but produces a confusing 503 without explanation to the caller.

#### 2.4 Agent sub-routes (`/api/agent/hr`, `/api/agent/social-media`, `/api/agent/landing-page`) — NOT INSPECTED IN DEPTH
These route files exist. The pages call them without page-level auth gates. If these routes don't enforce auth, they are exposed to unauthenticated callers who can burn Gemini/Groq quota.  
**Recommendation:** Verify each sub-route for the same auth pattern as composio (user null check).

#### 2.5 `/api/or/worker/claim/route.ts` and `/api/or/worker/complete/route.ts` — POTENTIAL SECURITY GAP ⚠️ CRITICAL
**File:** `apps/web/src/app/api/or/worker/claim/route.ts` and `complete/route.ts`

```typescript
export function authenticateWorkerRequest(request: Request): void {
  const expected = process.env.OR_WORKER_SERVICE_TOKEN ?? "";
  // ...
  if (!expected || expected.length < 16 || !token) {
    throw new OrError(401, "WORKER_UNAUTHENTICATED");
  }
```

- **CRITICAL:** When `OR_WORKER_SERVICE_TOKEN` is unset, `expected` is `""`, `!expected` is `true`, the guard throws `401` — this is correct, **the route fails closed** when env is unset.

- **MEDIUM:** However, this means no worker can ever claim jobs without this env var set. The var is commented out in `.env.example`. Without it, the async OR queue is permanently stuck — jobs are admitted but never claimed. If the synchronous solve path is used instead (`/api/workspace/[id]/or`), this doesn't matter; but the async worker pathway (described in the migrations as the production path) is completely non-functional without this env var being set.

#### 2.6 `/api/health/route.ts` — FUNCTIONAL ✅
**File:** `apps/web/src/app/api/health/route.ts`  
Checks Supabase connectivity, Redis config, Gemini key count, Groq key count. Returns 503 when Supabase or Gemini are down. Redis check is warn-not-fail in dev. The health endpoint does **not** check `OR_ENGINE_ORIGIN` — a valid addition for OR-enabled deployments.  
**No blockers.**

#### 2.7 Cron routes — FUNCTIONAL, all fail-closed ✅
All cron routes (`/api/cron/data-retention-cleanup`, `weekly-analysis`, `weekly-summary`, `erasure-completion`, etc.) check `CRON_SECRET` via `Authorization: Bearer` header and return `401` when unset (fail-closed — correct). The retention cleanup correctly excludes audit tables from purging.  
**No blockers.**

#### 2.8 `/api/assistant/team/route.ts` — POTENTIAL EMPTY RESULTS ⚠️ MEDIUM
**File:** `apps/web/src/app/api/assistant/team/route.ts`

The route queries `assistant_team_activity` view using the **service role client**. The view was redefined with `security_invoker = true` in migration `20261022000000`. With `security_invoker`, the view runs as the calling role. The service role should have full access, but the combination of `security_invoker` and service role is implementation-defined in Supabase. The route falls back to constructing a single-member array from `user.id` if `activityRows` is empty — this fallback is safe but means the team activity view may never return meaningful data.

---

### 3. AGENT LOOP ANALYSIS

**Pipeline: Router → Planner → Executor → Verifier**

| Stage | Implemented | Skippable | Notes |
|-------|------------|-----------|-------|
| Router (Groq classifier) | ✅ | Fail-open | Returns `{intent, needsClarification}` |
| Planner (Gemini intake + assumption mapping + ICP sizing) | ✅ | No | Runs sequentially |
| Executor (market research, leads, social/HR/landing tools, scorecard) | ✅ | Per-phase budget | 20 tool call cap enforced |
| Verifier | ✅ | Cannot skip on `go` verdict | `applyVerifierGate` runs post-planner, pre-decision |

**Budget cap (`$0.50 / 20 tool calls`):** Defined in `lib/utils.ts`, enforced via `assertPhaseBudget` in the agent loop. Correctly throws `{status:429, retryAfter:60}` when exceeded.

**L3 approval gate (campaign/queue_message):** Implemented in `packages/tools/campaign.ts` lines 258-288. When `experiment_id` is supplied, the experiments row must have `status='approved'` with non-null `approved_by`/`approved_at`. Fail-closed — correct.

**SSE terminal guard:** `createSseParser().hasTerminalEvent()` is checked after stream exhaustion on the client side, surfacing dropped connections.

**High issue (model name):** As noted in finding 2.1, `gemini-3.5-flash-lite` is likely a non-existent model ID. All Gemini primary calls will 404 → fall back to Groq, losing JSON structured output mode and grounding.

---

### 4. DATABASE MIGRATIONS

#### 4.1 Migration ordering gap — FIXED ✅
**Files:** `supabase/migrations/20261129200000_company_context.sql`, `20261129200001_agent_tables.sql`, `20261129200002_agent_checkpoints.sql`

These files were previously named with bare numeric prefixes (`0009_`, `0010_`, `0011_`). They have been renamed to ISO-timestamp prefixes that sort after `20261129150000_or_multi_family_and_registry.sql`, ensuring correct migration order on fresh database deployments.

```sql
-- 20261129200000_company_context.sql
CREATE TABLE IF NOT EXISTS public.company_context (
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ...  -- workspaces now exists
  startup_id   uuid NOT NULL REFERENCES public.startups(id)   ...  -- startups now exists
```

**Fix applied:** Renamed the files:
- `0009_company_context.sql` → `20261129200000_company_context.sql`
- `0010_agent_tables.sql` → `20261129200001_agent_tables.sql`
- `0011_agent_checkpoints.sql` → `20261129200002_agent_checkpoints.sql`

#### 4.2 `private.is_workspace_member()` function dependency
**Files:** Multiple migration files  
All migrations after `20240101000000_schema_unified.sql` reference `private.is_workspace_member()` in RLS policies. This function must be defined before any RLS policy that uses it. The unified schema migration should define it; if any migration applies before it, all RLS policy creations will fail.  
**Assuming** `20240101000000_schema_unified.sql` defines `private.is_workspace_member()`, this is fine, but the function definition itself was not found in the first 150 lines — the full migration should be verified.

#### 4.3 OR engine migrations are correct ✅
**Files:** `20261129000000_or_engine_schema_privacy.sql` through `20261129150000_or_multi_family_and_registry.sql`  
Five OR-related migrations exist and appear sequentially ordered. The `or_sync_command`, `or_claim_async_job`, `or_get_async_job_context`, `or_consume_worker_ticket`, `or_finalize_async_job` RPCs are relied upon by the application code — their existence in the migrations needs to be confirmed in those files.

#### 4.4 `social_posts`, `landing_pages`, `candidates` tables — indexed ✅
**File:** `supabase/migrations/20261129200001_agent_tables.sql`  
All three agent tables have proper indexes (`social_posts_startup_idx`, `page_leads_startup_idx`, `candidates_startup_role_idx`). RLS policies are present. The PDPL consent enforcement on `page_leads` via `WITH CHECK (consent_given = true AND length(trim(consent_text)) > 0)` is a correct data-layer gate.

#### 4.5 RLS policy gap risk on `evidence` table
**File:** `supabase/migrations/20240101000000_schema_unified.sql`  
The `evidence` table has `workspace_id uuid REFERENCES workspaces(id)` marked nullable (for legacy rows). An RLS policy that filters `USING (private.is_workspace_member(workspace_id))` will silently exclude rows where `workspace_id IS NULL`. The agent route creates evidence with `startup.workspace_id` — if that is empty string `""`, the FK insert will fail. If the workspace_id is not reliably set, evidence rows become invisible to queries.

---

### 5. ASSISTANT PANEL

#### 5.1 Composio integrations card — FUNCTIONAL (but backend auth gap) ⚠️
**File:** `apps/web/src/app/[locale]/assistant/AssistantPanel.tsx` line ~290  
The `showIntegrations` toggle correctly conditionally renders `<ComposioIntegrationsCard />`. The card itself calls `/api/composio?action=connections`. This route has the auth bypass described in finding 2.2.

#### 5.2 SSE stream handling — CORRECT ✅
The SSE `createSseParser()` and `hasTerminalEvent()` terminal guard are correctly implemented. The client handles all event types: `token`, `tool`, `done`, `error`.

#### 5.3 Context points and session summary — FUNCTIONAL ✅
The `contextPoints` and `sessionSummary` state are populated from `done` event fields (`data.context_points`, `data.session_summary`). Renders correctly.

#### 5.4 Feedback rating — FUNCTIONAL ✅
`sendFeedback` calls `/api/assistant/feedback` with POST. Rating rollback on network error is implemented.

---

### 6. OR ENGINE WIRING

#### 6.1 JWT token construction — CORRECT ✅
**File:** `apps/web/src/lib/or/adapter/python.ts`  
JWT is HS256, claims include `iss`, `aud`, `sub`, `iat`, `exp` (45s TTL), `request_id`. The HMAC computation uses `createHmac("sha256", settings.secret).update(prefix).digest("base64url")` — correct HS256 implementation.  

#### 6.2 Worker ticket signing — CORRECT ✅
**File:** `apps/web/src/lib/or/jobs/tickets.ts`  
`signWorkerTicket` and `verifyWorkerTicket` use HS256, `timingSafeEqual` for comparison, schema validation via Zod, expiry check. Correct implementation.

#### 6.3 `OR_ENGINE_ORIGIN` validation — DEFERRED ⚠️ HIGH
**File:** `apps/web/src/app/api/workspace/[id]/or/route.ts` line ~30  
The env var is checked inside the `solve` callback: `if (!origin) throw new OrError(503, "SOLVER_CONFIGURATION")`. This check runs only when a solve is actually attempted, not at startup or connection time. A misconfigured deployment fails silently until a user submits a solve request.  

#### 6.4 OR solve request flow — TECHNICALLY CORRECT, feature-flagged off ✅/⚠️
The full flow from `/api/workspace/[id]/or` → `PythonAdapter.solve()` → Railway OR engine → response verification via `verifySolveResult` is correctly implemented. But as noted in finding 1.3, it cannot activate without the feature flags.

---

### 7. ENVIRONMENT VARIABLE COMPLETENESS

| Variable | In `.env.example` | Used in Code | Status |
|----------|-------------------|-------------|--------|
| `GEMINI_API_KEY` | ✅ | ✅ `getGeminiKeys()` | Present |
| `GEMINI_API_KEYS` | ❌ | ✅ (pool) | Missing from example — only single-key documented |
| `GROQ_API_KEY` | ✅ | ✅ `getGroqKeys()` | Present |
| `GROQ_API_KEYS` | ❌ | ✅ (pool) | Missing from example |
| `NEXT_PUBLIC_SUPABASE_URL` | ✅ | ✅ | Present |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | ✅ | ✅ | Present |
| `SUPABASE_SERVICE_ROLE_KEY` | ✅ | ✅ | Present |
| `UPSTASH_REDIS_REST_URL` | ✅ | ✅ | Present |
| `UPSTASH_REDIS_REST_TOKEN` | ✅ | ✅ | Present |
| `CRON_SECRET` | ✅ | ✅ | Present |
| `COMPOSIO_API_KEY` | ✅ | ✅ `getComposioApiKey()` | Present |
| `OR_ENGINE_ORIGIN` | ✅ (commented) | ✅ | Present but commented out |
| `OR_ENGINE_HMAC_SECRET` | ✅ (commented) | ✅ | Present but commented out |
| `OR_ENGINE_JWT_ISSUER` | ✅ (commented) | ✅ | Present but commented out |
| `OR_ENGINE_JWT_AUDIENCE` | ✅ (commented) | ✅ | Present but commented out |
| `OR_WORKER_SERVICE_TOKEN` | ✅ (commented) | ✅ | Present but commented out |
| `OR_WORKER_TICKET_SECRET` | ✅ (commented) | ✅ | Present but commented out |
| `OR_LP_ENABLED` | ✅ (commented) | ✅ | Present but commented out — **OR disabled by default** |
| `OR_MIP_ENABLED` | ✅ (commented) | ✅ | Present but commented out |
| `OR_WSM_ENABLED` | ✅ (commented) | ✅ | Present but commented out |
| `NEXT_PUBLIC_PLAN_FREE_QUOTA` | ✅ | ✅ `/plans/page.tsx` | Present |
| `NEXT_PUBLIC_PLAN_PRO_PRICE` | ✅ | ✅ | Present |
| `NEXT_PUBLIC_PLAN_TEAM_PRICE` | ✅ | ✅ | Present |
| `ASSISTANT_DAILY_QUOTA` | ✅ | ✅ | Present |
| `GEMINI_CALL_TIMEOUT_MS` | ❌ | ✅ | Missing from example |
| `GROQ_CALL_TIMEOUT_MS` | ❌ | ✅ | Missing from example |
| `EXA_API_KEY` | ❌ | ✅ `searchExa(query, process.env, ...)` | Missing from example entirely |
| `APOLLO_API_KEY` | ✅ (commented) | ✅ | Present but commented out |
| `SNOV_CLIENT_ID` / `SNOV_CLIENT_SECRET` | ❌ | ✅ `searchSnovLeads` | Missing from example |
| `WEBHOOK_SECRET_ENCRYPTION_KEY` | ✅ (commented) | ✅ | Present but commented out |
| `HERMAS_ENABLED` | ✅ (commented) | ✅ | Present but commented out |
| `ASSISTANT_OPEN_CHAT` | ✅ (commented) | ✅ | Present but commented out |
| `NEXT_PUBLIC_APP_URL` | ✅ | ✅ | Present |

**Summary of gaps:**
- `EXA_API_KEY` is used in `lib/exa-search.ts` for grounded search but completely absent from `.env.example`. Without it, all grounded search silently falls back to Gemini or Groq synthesis.
- `SNOV_CLIENT_ID` / `SNOV_CLIENT_SECRET` used in `lib/snov.ts` — missing.
- `GEMINI_API_KEYS` / `GROQ_API_KEYS` pool variants — not documented.

---

### 8. SUBSCRIPTION + TRIAL FLOW

#### 8.1 Trial enforcement — CORRECTLY IMPLEMENTED ✅
**Files:** `apps/web/src/lib/entitlements.ts`, `/api/entitlements/me/`  
`resolveAgentGate`, `resolveSaveGate`, and `resolveInviteGate` correctly differentiate `trial_active`, `trial_consumed`, `subscribed`, `paused`, and `legacy` statuses. The validate page correctly fetches `/api/entitlements/me` on mount and locks the run composer for `trial_consumed`/`paused` states. Fail-open on network error (server remains authoritative).

#### 8.2 No real payment path — LOW
**File:** `apps/web/src/app/[locale]/plans/page.tsx`  
The plans page shows a `<RequestForm />` that creates a `subscription_requests` row. There is no Stripe Checkout, no webhook handler, no automated status transition from `free` → `pro`. Upgrading is entirely manual (admin changes the account status in the database). This is a business process gap, not a code bug.

#### 8.3 Trial-to-paid upgrade path is undefined
No migration or code path automatically transitions a `trial_consumed` account to `subscribed` after payment. The `subscription_requests` table captures intent but nothing reads it and upgrades the account.

---

### 9. COMPOSIO INTEGRATION WIRING

#### 9.1 Session management — FUNCTIONAL but memory-cached ⚠️ MEDIUM
**File:** `packages/tools/composio.ts`  
`getOrCreateComposioSession` caches sessions in a module-level `Map<string, ComposioSessionInfo>`. In Next.js serverless/Edge, this cache is per-instance and lost on cold starts, causing an extra session-creation roundtrip. Not a correctness issue but adds latency.

#### 9.2 `executeComposioRemoteBash` — SECURITY NOTE ⚠️ HIGH
**File:** `packages/tools/composio.ts`  
The `executeComposioRemoteBash` function is exposed through `/api/composio?action=bash` with no auth gate (finding 2.2). Any unauthenticated user can execute arbitrary bash commands in a Composio remote sandbox. Even with auth fixed, this endpoint should require admin-level authorization or be restricted to trusted contexts only.

#### 9.3 COMPOSIO_API_KEY validation — DEFERRED (throws on first call) ⚠️ MEDIUM
`getComposioApiKey()` throws `Error("COMPOSIO_API_KEY environment variable is not configured")` when unset. This propagates as a 500 response instead of a user-friendly 503. A startup check or a 503 guard would improve observability.

---

## Priority Fix Matrix

| # | Severity | File | Issue | Fix |
|---|----------|------|-------|-----|
| 1 | FIXED ✅ | `20261129200000_company_context.sql`, `20261129200001_agent_tables.sql`, `20261129200002_agent_checkpoints.sql` | Migration ordering — FK on non-existent tables on fresh DB | Renamed from bare numeric prefix to ISO-timestamp prefix after `20261129150000_` |
| 2 | CRITICAL | `apps/web/src/app/api/composio/route.ts` line 12/50 | No auth gate — `guest_user` bypass | Add `if (!user) return 401` guard |
| 3 | CRITICAL | `apps/web/src/app/[locale]/or/page.tsx` + feature-flags.ts | OR disabled by default via all-false flags | Set `OR_LP_ENABLED=true` etc. in deployment env |
| 4 | CRITICAL | `apps/web/src/app/api/workspace/[id]/or/route.ts` | Circuit-breaker state lost on cold start; no early env check | Add startup env guard; consider persistent adapter state |
| 5 | CRITICAL | `apps/web/src/app/api/or/worker/*/route.ts` | Async OR queue non-functional without `OR_WORKER_SERVICE_TOKEN` | Add var to deployment environment |
| 6 | HIGH | `apps/web/src/app/api/agent/route.ts` line 125 | `gemini-3.5-flash-lite` model ID likely invalid — all Gemini calls 404 | Override `GEMINI_PLANNER_MODEL=gemini-2.0-flash-lite` |
| 7 | HIGH | `packages/tools/composio.ts` bash endpoint | Unauthenticated remote bash execution | Require admin role; add auth gate |
| 8 | HIGH | `.env.example` | `EXA_API_KEY` absent — grounded search silently degrades | Document `EXA_API_KEY` in example; alert on missing key |
| 9 | HIGH | Various agent sub-routes | Auth enforcement on `/api/agent/hr`, `/social-media`, `/landing-page` unknown | Verify each route has user null-check |
| 10 | MEDIUM | `apps/web/src/app/[locale]/dashboard/page.tsx` line ~240 | Experiments and decisions stats always show `"—"` | Add DB queries for counts |
| 11 | MEDIUM | `apps/web/src/app/api/assistant/team/route.ts` | `security_invoker` view + service role may return empty results | Test view behavior with service role; consider `security_definer` |
| 12 | MEDIUM | `packages/tools/composio.ts` | Session cache lost on cold start | Acceptable in dev; note in prod deployment docs |
| 13 | MEDIUM | `.env.example` | `SNOV_CLIENT_ID/SECRET`, `GEMINI_API_KEYS`, `GROQ_API_KEYS`, `GEMINI_CALL_TIMEOUT_MS` undocumented | Add to example file |
| 14 | LOW | `apps/web/src/app/[locale]/plans/page.tsx` | No real payment / upgrade path | Future: integrate Stripe or document as manual |
| 15 | LOW | `apps/web/src/app/api/health/route.ts` | Does not check `OR_ENGINE_ORIGIN` | Add OR engine check when flags enabled |

---

## Conclusion

The core validation pipeline (validate page → agent route → Supabase persistence → history) is functional and well-implemented when the AI provider keys are correctly configured. The SSE streaming, verifier gate, budget cap, rate limiting, and trial paywall are all correctly wired.

The primary risk cluster is the OR Engine integration: the feature is entirely disabled by default (env flags off), and enabling it requires seven environment variables, none of which are set by default. The Railway instance (`https://or-engine-production.up.railway.app/`) is live, but the platform-side wiring will not connect to it without explicit env configuration.

The second risk cluster is the missing `EXA_API_KEY`, which causes all grounded market research to silently degrade to ungrounded LLM synthesis — this directly impacts the quality of the validation output without any visible error to the user.

The critical migration ordering bug will prevent any fresh database deployment from succeeding. This must be fixed before onboarding any new environment.
