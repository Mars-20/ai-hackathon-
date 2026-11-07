# Tools Gateway — Implementation Plan v2 (READY FOR REVIEW)

**Authority:** `docs/superpowers/specs/2026-10-10-tools-gateway-design.md` (v3, 157 lines) is binding.
Where this plan and the spec disagree, **the spec wins** unless the Rulings section below says otherwise with justification.
**Impl order:** 1 → 2 → 3 → 4 → 5 → 6a → 6b → 6c → 7 → 8 → 9. No task starts until the previous task's Reviewer approves.
**TDD:** every task opens with a failing test (red), implements, then shows green. A "red" that passes on unmodified code invalidates the task.

## Global constraints (all tasks)

- Zero `any`, `parseJsonSafely` for all JSON parsing, RLS `(select auth.uid())`, ledgers service-role only.
- No `plan_create`/`plan_update` tools. `UNDOABLE` set frozen. No P2 work.
- Agent caps untouched: reports 0.005 / analysis 0.007 / plans_write 0.010 / general 0.005; BUDGET $0.50 / 20 calls / 90s.
- Verify steps run from `apps/web/`: `npm run typecheck`, target suite via `npm run test:ci -- <suite>`, `npm run lint` (repo lint is green at start; every task must keep it green — no new violations).
- No `@/` cross-imports from `packages/tools/` — pass `db`/`userId` as params.

## Review Focus (corrected pins — each has a named test)

1. **NULL-workspace analytics guard:** `collectReportEvidence` (created Task 3 in `analysis.ts`) with `startup_ids=[]` must return `{rows: [], excluded_count: 0}` WITHOUT calling `db.from("decisions")` (or assumptions/evidence).
   Test (Task 7): seed nonzero decisions, call with `[]`, assert empty result AND `db.from` never called with `"decisions"`.
2. **NULL-workspace portfolio export pin:** `GET_singleExport`/`GET_portfolioExport` with zero startups must return deterministic empty CSV.
   Test (Task 8): mirror `reports-export.test.ts:185-187` bad-startupId pattern (`exportGET(bad, { params: Promise.resolve({ startupId: "not-a-uuid" }) })`) — request with a startupId having no data, expect 200 + header-only CSV.
3. **Cross-midnight UTC windows:** `collectReportEvidence` day-bucketing must use UTC day boundaries.
   Test (Task 7): seed decision at `2026-10-09T23:59:59Z` and one at `2026-10-10T00:00:01Z`, assert they land in different UTC-day buckets.
4. **Stale-validation intake:** `run_validation` on a validation whose underlying data changed since the run must re-execute, not serve cache.
   Test (Task 8): run validation, mutate underlying assumption, re-run, assert fresh execution (new trace row) not cached result.
5. **Tool-call split-brain pin:** while `assistantLoop` streams a tool result, a concurrent `retry` on the SAME row must be serialized (second attempt waits or 409s, never double-executes).
   Test (Task 6b): open two concurrent `handleToolAction(ctx,{action:"retry",message_id})` on the same failed row; assert exactly one executor invocation (executor mock call count === 1).

## File structure (final)

- `packages/tools/schemas.ts`, `reporting.ts`, `analysis.ts`, `plans.ts`, `tool-guard.ts` (NEW — Task 3; flat beside existing 5 skill modules; `index.ts` EDITED barrel, not created) + NO `package.json`, NO `@tools/*` alias (repo convention is relative imports: `tsconfig.json:15`, `utils.ts:16`, `stats-properties.test.ts:7` — verified)
- `tsconfig.json` + `vitest.config.ts` (UNTOUCHED — no alias; Task 3 Step-0 proves relative import resolves instead)
- `supabase/migrations/20261010000001_assistant_tool_quota.sql`, `..._trace_guard_events.sql` (NEW — Task 1; single timestamp prefix `20261010` shared with the existing `20261010_decisions_scorecard.sql` — apply scorecard FIRST, then these two in name order)
- `apps/web/src/lib/assistant/quota.ts` (EDIT — `consumeFamily/refundFamily/refundBoth` wrappers; Task 1)
- `apps/web/src/lib/reports-csv.ts` (NEW — Task 2; defines row types locally; Task 3's Step-7 migrates the import to a relative `packages/tools/schemas` import per repo convention)
- `apps/web/src/lib/assistant/model.ts` (EDIT — Task 5: schemas+parse+union only)
- `apps/web/src/lib/assistant/http.ts` (EDIT — Task 4 wire; Task 6a gateway order+limbs+traceTool; Task 6b undo/artifact guards; Task 6c grounding rules)
- `apps/web/src/app/[locale]/assistant/ActionCards.tsx` (EDIT — Task 4 render)
- `apps/web/messages/en.json`, `ar.json` (EDIT — Task 4: NO `tool.*` namespace exists today; add card keys under the `assistant` namespace, `en.json:545-626` region, with strict en/ar parity)
- `apps/web/src/app/api/reports/portfolio/export/route.ts` (NEW — Task 8)
- `apps/web/src/app/api/agent/route.ts` (EDIT — Task 8 intake only)

## Suite ownership (each suite has exactly one owning task)

| Suite | Owner | Notes |
|---|---|---|
| `assistant-quota` | Task 1 | rewritten on `makeAdmin` (fake-admin has no RPC support) |
| `reports-export` | Task 2 + Task 8 | Task 2: single; Task 8: portfolio additions only |
| `tool-guard` | Task 3 | NEW file; `budget-metering` EXTENDED (exists) |
| `budget-metering` | Task 3 | EXTEND — family budget accounting on `createAgentFamilyLedger` |
| `assistant-tool-actions` | Task 6b | undo/artifact guards; uses existing `makeCtx`/`handleToolAction` |
| `rate-limit` + `secrets-guard` | Task 6a | gateway limbs |
| `companion-api` | Task 6c | grounding/quote rules |
| `plans-experiments` | Task 6b | NEW file — `update_experiment` scoping |
| `analysis` | Task 7 | NEW file — partition helper + depth clamp + UTC buckets |
| `reporting` | Task 8 | NEW file — portfolio CSV + stages |

---

## Task 1 — Quota migrations + `quota.ts` wrappers

**Goal:** `consume_tool_family`, `refund_tool_family`, `refund_both_global_and_family` RPCs + CHECK adding `guard_decision,guard_blocked` + TS wrappers.
**Files:** `supabase/migrations/20261010000001_assistant_tool_quota.sql`, `20261010000002_trace_guard_events.sql`, `apps/web/src/lib/assistant/quota.ts`.
**Steps:**
1. (RED) Rewrite `assistant-quota.test.ts` on `makeAdmin` (real-RPC-shaped fake): `makeAdmin({ rpc: async (name,args) => ... })` returning `{ok, used, max}` rows. Assert `consumeFamily(admin,uid,"reports",1)` returns `{allowed:true, used:1}` and exceeded returns `{allowed:false, retryAfterMs>0}`. Run → fails (no wrappers, no RPC types).
2. Migration 1: `CREATE TABLE tool_family_quota (user_id uuid, family text, used int, max int, PRIMARY KEY(user_id,family))`; `consume_tool_family(p_user uuid,p_family text,p_units int)` — atomic upsert+check, returns `(allowed bool, used int, max int)` with family max from server-side map; `refund_tool_family`; `refund_both_global_and_family(p_user uuid,p_family text)` — single statement refunding both ledgers. RLS: no direct table access (service-role only via RPC `SECURITY DEFINER`).
3. Migration 2: `ALTER TABLE trace_events ADD COLUMN guard_decision text, ADD COLUMN guard_blocked bool`; CHECK `guard_decision IN ('allow','deny','advisory')`. (Table name verified: `traceTool` inserts into `trace_events`, `http.ts:429`.)
4. `quota.ts`: `consumeFamily(admin,userId,family,units=1)`, `refundFamily(...)`, `refundBoth(...)` — thin wrappers over `admin.rpc`, typed returns, `parseJsonSafely` on payload.
5. Apply order note: run existing `20261010_decisions_scorecard.sql` FIRST, then `...00001`, then `...00002` (name order within same timestamp prefix).
**Reviewer:** fresh `general` subagent — verifies SQL applies cleanly on a scratch DB and wrappers typecheck.
**Verify:** `npm run test:ci -- assistant-quota` green + `npm run typecheck` + `npm run lint`.

## Task 2 — `reports-csv.ts` extraction (whole-suite red)

**Goal:** byte-identical CSV extraction; `route.ts` delegates.
**Files:** `apps/web/src/lib/reports-csv.ts` (NEW), `apps/web/src/app/api/reports/[startupId]/export/route.ts` (EDIT: delegate only).
**Steps:**
1. (RED) Break the whole `reports-export` suite red: temporarily rename the `exportGET` import in the test to `exportGET_MISSING` → suite fails to collect. Restore name. (Collection-fail red is the honest red for a pure-move refactor; a behavior test would pass pre-move and prove nothing.)
2. Move CSV shaping verbatim into `reports-csv.ts` (`buildSingleCsv(rows)`, `buildPortfolioCsv(rows)`; row types defined locally — Task 3 Step-7 migrates the import to a relative `packages/tools/schemas` import).
3. Route file keeps its tested export shape (`import { GET as exportGET }` per `reports-export.test.ts:16`, local `authedStartup` :60 + `exportReq` :149) and delegates shaping to `reports-csv.ts`.
**Reviewer:** fresh `general` subagent — diffs old vs new CSV output on fixture rows (byte equality).
**Verify:** `npm run test:ci -- reports-export` green + typecheck + lint.

## Task 3 — `packages/tools/` gateway files (repo convention: relative imports, dep-free)

**Goal:** schemas, family map, guard, executors (signatures), ledgers — beside the existing 5 skill modules, under the same invariants.
**Files:** `packages/tools/{schemas,reporting,analysis,plans,tool-guard}.ts` (NEW), `packages/tools/index.ts` (EDIT — barrel append), `apps/web/*` (UNTOUCHED configs).
**Steps:**
0. Convention probe (verified context): `packages/tools/` is consumed via RELATIVE imports (`utils.ts:16`, `stats-properties.test.ts:7`, `tsconfig.json:15` documents the re-export) and declares itself dependency-free (`campaign.ts:51`). So: NO `@tools/*` alias, NO `package.json`. Read the existing barrel + one module to confirm export style, then grep new names for collisions (`FAMILY_OF|checkFamilyQuota|createAgentFamilyLedger|GuardDb` → must be empty pre-task; verified empty).
1. (RED) `tool-guard.test.ts` (NEW file — no suite exists): `FAMILY_OF` exact-keys test — `expect(Object.keys(FAMILY_OF).sort()).toEqual([...14 tool names].sort())` (fails: no module); `checkFamilyQuota` deny/allow via `makeAdmin` rpc fake. EXTEND `budget-metering.test.ts` (exists): family spend accounted on `createAgentFamilyLedger`.
2. `schemas.ts` imports `zod` (bare specifier, resolved via `apps/web` — the ONLY third-party import in the package; existing 5 modules stay untouched). Prove with `npx tsc --noEmit -p apps/web`: if `zod` fails to resolve from `packages/tools/`, STOP and add a minimal `packages/tools/package.json` (`{dependencies:{zod}}`) — record the decision in the task log. Default: no package.json.
3. `schemas.ts`: all 14 tool zod schemas; `UUID` is module-private in `model.ts:16` (`const UUID = z.string().uuid()` — NOT exported, so the gateway defines its own one-line `UUID` in `schemas.ts`; documented duplication, no cross-import); `ToolName` local union; `ToolFamily` as const object (NOT enum — enum breaks isolatedModules); `FAMILY_OF: Record<ToolName, ToolFamily>`; NO `kind` param (rejected: kind is derivable from name; extra param = extra misuse surface).
4. `tool-guard.ts`: `FAMILY_QUOTA_MAX: Record<ToolFamily, number>` = `{reports:10, analysis:10, plans_write:20, general:10}` (global 50 stays in `quota.ts`); `checkFamilyQuota(admin,userId,family,units=1)` — reads max internally from `FAMILY_QUOTA_MAX`; `GuardDb` interface (`rpc`, `from`) so no `@/` imports; `createAgentFamilyLedger` + `projectFamilyTotal`.
5. `reporting.ts` / `analysis.ts` / `plans.ts`: pure logic fns `(db: GuardDb, userId: string, args: ParsedArgs)` — `getReportLink`, `collectReportEvidence`, `runValidation`, `createExperiment` (**name per spec** — `create_experiment` tool name maps to `createExperiment` fn; spec wins for consistency with `runValidation` camelCase). Return shapes fixed here; `http.ts` `defaultTools` branches that CALL them land in Task 6a (no wrong-card window: nothing advertises these until 6a wires them).
6. `sanitizeForPrompt` + `toUntrusted(truncateField(s))` composition: gateway exports `toUntrustedField(s: string)` = `toUntrusted(truncateField(sanitizeForPrompt(s)))` — single composition point (Task 6c enforces usage).
7. Migrate Task 2's local row types to a relative `packages/tools/schemas` import (same `../../../../packages/tools/...` form as `utils.ts:16`).
**Reviewer:** fresh `general` subagent — checks isolatedModules compliance, no `@/` imports (`grep -r "@/" packages/tools` empty), no `@tools/` imports anywhere (`grep -r "@tools/" apps/web/src packages/tools` empty — relative form per `utils.ts:16`), barrel re-exports all 5 new modules.
**Verify:** `test:ci -- tool-guard`, `test:ci -- budget-metering`, typecheck, lint.

## Task 4 — Deterministic wire (cards + i18n + payload coverage)

**Goal:** `deterministic/code/table/filename` render end-to-end. Architecture note (verified): `shapeToolCard` (`cards.ts:29`) is CLIENT-side — called once at `ActionCards.tsx:42`. The server pushes raw `{type:"tool",...}` events; the client shapes. So this task extends the shared shape + includes the payload server-side.
**Files:** `cards.ts` (shape), `http.ts` (payload), `ActionCards.tsx` (render), `en.json`/`ar.json` (new keys under `assistant`).
**Steps:**
1. (RED) Extend existing suites (no new files): `assistant-chat.test.ts` — tool result with `deterministic:{kind:"table", rows:[...]}` renders table; http-level test — `toolEvents` success push carries `deterministic` with `downloadUrl` matching `/\/api\/reports\/.+\/export/`. Fails (no `deterministic` anywhere today).
2. `cards.ts`: `ShapedToolCard` (`:11`) + `shapeToolCard` (`:29`) gain `deterministic?: {code?, table?, filename?}`; server includes `deterministic` in ALL tool payloads: main-loop pushes (`http.ts:747` proposal, `:774` success, `:796` failure) + retry/confirm `cardBody` responses (`:1078`, `:1084`, `:1114`, `:1120` — implementer first greps that `cardBody` routes through `shapeToolCard`; if not, route it through). Extend the EXISTING `@/lib/assistant/cards` import (`http.ts:41`) — do not add a second import.
3. Checkable criterion (replaces any fixed count): after edit, `grep -n 'toolEvents.push' http.ts` shows every `type:"tool"` push site carrying `deterministic?`, AND `grep -c 'cardBody(' http.ts` responses all route through `shapeToolCard`. Reviewer re-runs both greps.
4. `ActionCards.tsx`: render `code` (mono block), `table` (capped 25 rows + `tableMore` "+N more" + `tableEmpty` state), `filename` download link. Extend `ICONS` (`ActionCards.tsx:22`, used at `:132`) to cover all six statuses (`success, failed, running, pending, blocked, compare`) — `compare` reuses `LayoutGrid` (documented in code comment).
5. i18n: add `assistant.toolTableMore`, `assistant.toolTableEmpty` (+ any further card keys this task needs) to BOTH locales; reviewer asserts en/ar key parity (no magic totals). `plans/page.tsx:35` `assistant_quota` banner untouched.
6. `excluded_count` rides PROSE + TRACE ONLY — `result_summary` text ("N projects excluded") + trace payload. No new wire field (kills the B10 gap with zero schema change).
**Reviewer:** fresh `general` subagent — re-runs the two greps, checks both locales for the new keys, renders table snapshot.
**Verify:** `test:ci -- assistant-chat`, typecheck, lint.

## Task 5 — `model.ts`: schemas + parse + union (ONLY)

**Goal:** `TOOL_SCHEMAS` (14 entries), `parseAssistantToolCall`, `ToolName` union. Nothing else.
**Files:** `model.ts` (EDIT — `TOOL_SCHEMAS` at `:49-55`, `parseAssistantToolCall` at `:84-92`, `toolCatalog` at `:204`).
**Steps:**
1. (RED) Test asserts `patch` PASSTHROUGH: `parseAssistantToolCall("update_experiment", {experiment_id: UUID, patch: {status:"running", extra:"x"}})` returns patch WITH `extra` intact. Fails today (zod `z.object` strips unknown keys by default — `updateExperimentArgs.patch` at `model.ts:41-44` — so the assertion fails pre-fix, proving the test is load-bearing). Implement: `patch: z.record(z.unknown())` passthrough.
2. `TOOL_SCHEMAS` gains exactly the 14 gateway schemas (imported via the relative `packages/tools/schemas` form, re-exported for compat); `parseAssistantToolCall` dispatches on all 14; `ToolName` union exported.
3. EXPLICITLY OUT (→ Task 6a): catalog advertisement text, `defaultTools` executor branches, trailing-`else` guard. Rationale: advertising a tool whose executor isn't wired = wrong-card window.
**Reviewer:** fresh `general` subagent — asserts `TOOL_SCHEMAS` key count === 14 and no `defaultTools` diff in this task (`git diff --stat` shows model.ts only + tests).
**Verify:** `test:ci -- assistant-chat` (parse subset), typecheck, lint.

## Task 6a — Gateway order + limbs + traceTool widening

**Goal:** enforce order ownership→rate→parse→family-consume→execute; three new limbs; trace widening.
**Files:** `http.ts` (EDIT), `quota.ts` (consume call-site).
**Steps:**
1. (RED) `rate-limit.test.ts`: 11th tool call in 60s → 429 `{code, retryAfter, plans_url}` with `retryAfter` = seconds until window reset; `secrets-guard.test.ts`: tool args containing `sk-` / `BEGIN PRIVATE KEY` → denied pre-execution. Both fail (no limbs).
2. Gateway order in tool-call path: (a) ownership check, (b) rate limit `assistant-tools:<user>` 10/min (NEW limiter — create in this task), (c) `parseAssistantToolCall`, (d) `checkFamilyQuota`+`consumeFamily` (units=1), (e) execute via `defaultTools` branches (module-private `defaultTools`, `http.ts:344` — add thin delegates to the `packages/tools` fns from Task 3).
3. Denial JSON: `{code:"RATE_LIMITED"|"FAMILY_QUOTA"|"SECRET_IN_ARGS", retryAfter, plans_url:"/plans?reason=assistant_quota"}` — reuses the existing `assistant_quota` banner (`plans/page.tsx:35`); no page change.
4. `traceTool` widening (owned HERE, not Task 7): signature gains `{guard_decision, guard_blocked, family, consumed}`; assert `ctx.db` is the service-role client — add lint-assertion test: `traceTool` called with a non-service client throws (prevents RLS-silenced trace writes).
5. Quota semantics (locked): FIRST execution (confirm of proposal, or direct run) consumes 1 unit. Retries NEVER consume — advisory `checkFamilyQuota(...,0)` only (deny with deterministic card if exhausted NOW, else execute). No double-charge by construction (sequential double-retry creates two rows via `persistToolResult` but charges zero). Note `confirmToolRow` resolves in place (`http.ts:1111-1114` — double-confirm 409s, no re-execution, single consume). This closes the post-exhaustion bypass with zero double-charge.
**Reviewer:** fresh `general` subagent — replays order violation (e.g., consume-before-parse attempt) and confirms denial JSON shape.
**Verify:** `test:ci -- rate-limit`, `test:ci -- secrets-guard`, typecheck, lint.

## Task 6b — Undo / artifact guards (fixture-exact tests)

**Goal:** `update_experiment` scoping, retry/undo placement, split-brain serialization.
**Files:** `http.ts` (EDIT — undo path + `retryToolRow`), tests in `assistant-tool-actions.test.ts` (EXTEND).
**Steps:**
1. (RED — using existing fixtures at `assistant-tool-actions.test.ts:122-149` `makeCtx`, `:160-167` `failedSaveRow` shape):
   - retry refuses `update_experiment`: seed `messages:[{id:"m-fail-upd-1", conversation_id:CONV, role:"tool", content:"Action failed: boom — you can retry this action.", tool_name:"update_experiment", tool_args:{experiment_id:EXP_ID, patch:{status:"running"}}}]`, call `handleToolAction(ctx,{action:"retry",message_id:"m-fail-upd-1"})` → expect 422 `{code:"NOT_DESTRUCTIVE"}`. Fails (retry re-executes today).
   - proposal-row undo stays 422: seed `{content:"PROPOSED_ACTION: ...", tool_name:"update_experiment"}` → `handleToolAction(ctx,{action:"undo",...})` → 422 `NOT_UNDOABLE` (locks in: NO contract change for proposal rows).
   - split-brain (Review Focus 5): two concurrent retries on same failed `save_memory` row → executor mock invoked exactly once.
   All fail pre-fix.
2. Implement: refusal BEFORE the `:1062` `FAILED_PREFIX` check in `retryToolRow` (placement stated so the check order is reviewable). Rationale: destructive tools execute ONLY via the confirm path (`confirmToolRow` at `:1096` REQUIRES destructive, 422 `NOT_DESTRUCTIVE` otherwise) — the retry path refusing them is the symmetric half. Per-row mutex (in-memory `Map<message_id, Promise>` — single-instance safe; document multi-instance limitation in comment); proposal-row 422 unchanged.
3. `plans-experiments.test.ts` (owned here): `update_experiment` scoped to owned experiments only (cross-user id → 403).
**Reviewer:** fresh `general` subagent — runs the concurrency test 10× (flakiness check), verifies refusal placement by reading `retryToolRow`.
**Verify:** `test:ci -- assistant-tool-actions`, `test:ci -- plans-experiments`, typecheck, lint.

## Task 6c — Grounding / quote rules

**Goal:** quote-verbatim, grounding-status propagation, sanitizer composition enforcement.
**Files:** `http.ts` (EDIT — grounding block), `companion/escape.ts` (EDIT if needed).
**Steps:**
1. (RED) `companion-api.test.ts`: tool result containing `"a > b && c < d"` renders escaped in SSE (`&gt;`/`&lt;`/`&amp;` present, raw absent); quote path returns VERBATIM span (no truncation mid-quote). Fails (raw passthrough today).
2. `ORDER BY created_at` placement: evidence query orders by `created_at` (add `collected_at` tiebreak ONLY if column exists — probe first; if absent, `created_at` alone + code comment).
3. Enforce `toUntrustedField()` (Task 3 Step-6 composition) at all user-content→prompt insertions in the tool path; grep-verify no bare `truncateField(` remains in `http.ts` tool path.
4. `grounding_status` propagation: `unresolved` tool results surface the existing `grounding_status` value (column exists per migration `20261009_add_evidence_grounding_status.sql:6`) — no new column.
**Reviewer:** fresh `general` subagent — XSS payload round-trip, quote-verbatim check.
**Verify:** `test:ci -- companion-api`, typecheck, lint.

## Task 7 — Analysis depth + evidence partition + UTC buckets

**Goal:** `partitionRowsByStartup`, `clampDepth`, UTC-day buckets, 60k cap, NULL-workspace guard.
**Files:** `packages/tools/analysis.ts` (EDIT — created Task 3, EXTENDED here), `analysis.test.ts` (NEW).
**Steps:**
1. (RED) `analysis.test.ts` (NEW file): `partitionRowsByStartup(rows, ids)` drops rows whose startup not in `ids` (fails: helper doesn't exist); `clampDepth(args, rawMessage)` caps depth at 3 (fails); NULL-startup-ids (Review Focus 1): `collectReportEvidence(db, uid, {startup_ids: []})` → `{rows: [], excluded_count: 0}` with `db.from` never called with `"decisions"` (fails: queries today — the Task-3 version has no early return); UTC buckets (Review Focus 3): two seeds straddling midnight UTC land in different buckets (fails). `isMarketLine` regression assertion included in same file (green since Task 3 — documents gateway behavior).
2. Implement helpers in `analysis.ts`; `collectReportEvidence` early-returns `{rows: [], excluded_count: 0}` on empty ids BEFORE any query.
3. 60k cap: `ANALYSIS_CONTEXT_CAP = 60_000` const in `analysis.ts`; overflow → `result_summary` suffix `"[truncated]"` + trace `verification:{context_truncated:true}` (no wire change).
**Reviewer:** fresh `general` subagent — verifies early-return placement (no query precedes it) and UTC bucketing with DST-adjacent dates.
**Verify:** `test:ci -- analysis`, typecheck, lint.

## Task 8 — Portfolio export + agent intake (exact anchors)

**Goal:** `GET_portfolioExport`, agent four-stage clamp, intake idempotency, metered-breach test.
**Files:** `app/api/reports/portfolio/export/route.ts` (NEW), `app/api/agent/route.ts` (EDIT — intake region only), `reports-export`-adjacent tests (EXTEND).
**Steps:**
1. (RED) `reporting.test.ts` (owned here): portfolio CSV test mirroring `reports-export.test.ts:185-187` — zero-data startup → 200 header-only CSV (fails: route missing); metered-breach: agent call exceeding family cap mid-run → deterministic card + `consumed:false` trace (fails).
2. `GET_portfolioExport` + `GET_singleExport` (names locked — follow the route's tested export pattern: `import { GET as exportGET }` per `reports-export.test.ts:16` + local req builder, NOT invented helper names).
3. Agent intake (verified anchors — defs vs call-sites distinguished): skill DEFS at `route.ts:864` (intake), `:1136` (market), `~:1389` (experiment), `:1663` (memo) — reference only, DO NOT EDIT. Stage CALL-SITES in the pipeline: `:2440` (intake), `:2476` (market), `:2502` (experiment), `:2577` (memo). Add per-family accumulators + clamp at pipeline scope (~:2430, beside existing global counters); persist region `:2698-2712` (`createExperiment` import + inserts) UNTOUCHED (reviewer asserts `git diff` on that hunk is empty).
4. Intake idempotency (Review Focus 4): `run_validation` re-executes when underlying data changed — implement `validation_input_hash` comparison against the last run's hash stored in the trace payload (NO new column, NO migration); test per Review Focus 4.
5. `createExperiment` mapping (spec wins): intake `create_experiment` → `createExperiment` fn.
**Reviewer:** fresh `general` subagent — diffs agent route (intake region only, persist untouched), runs metered-breach test.
**Verify:** `test:ci -- reporting`, typecheck, lint.

## Task 9 — E2E harness (split from old Task 6)

**Goal:** Playwright e2e proving tool-call → card-render → CSV-download path.
**Files:** `apps/web/e2e/tools-gateway.spec.ts` (NEW).
**Steps:**
1. (RED) Spec file asserting: assistant tool call renders deterministic table card; CSV download returns 200 with `content-disposition: attachment`. Fails (no harness).
2. Minimal harness: reuse `playwright.config.ts` (verified present); `e2e/` has specs but NO `fixtures/` dir (verified) → inline seed in the spec file + document the seeding in a header comment. Do NOT invent a shared seed framework.
3. Keep to 3 specs max (table card, CSV download, quota-denied card) — e2e is smoke, not coverage.
**Reviewer:** fresh `general` subagent — runs `npm run test:e2e -- tools-gateway` once, verifies all 3 pass and no other e2e broke.
**Verify:** `npm run test:e2e -- tools-gateway` + typecheck + lint.

---

## Rulings (spec-vs-plan conflicts, locked)

1. **Relative imports, no alias, no package.json** (repo consistency wins): `packages/tools/` is consumed relatively (`utils.ts:16`, `tsconfig.json:15`) and declares itself dependency-free (`campaign.ts:51`). The `@tools/*` alias and `packages/tools/package.json` from plan v1 are WITHDRAWN. `zod` bare-import in the 5 new files only (resolved via `apps/web`; tsc probe in Task 3 Step-2 is the gate); existing modules untouched.
2. **No `kind` param**: `FAMILY_OF: Record<ToolName, ToolFamily>` with local `ToolName` union (no import cycle, no extra misuse surface).
3. **`createExperiment` name** (spec wins): camelCase consistent with `runValidation`.
4. **Proposal-row undo**: stays 422 `NOT_UNDOABLE` — no contract change (existing clients depend on it).
5. **`excluded_count` carrier**: prose (`result_summary`) + trace only — zero wire change.
6. **60k cap carrier**: `result_summary` `"[truncated]"` suffix + trace flag — zero wire change.
7. **Retry quota semantics**: first execution consumes 1 unit; retries NEVER consume (advisory units=0 check only) — no double-charge by construction.
8. **`ToolFamily` as const object**, not enum (isolatedModules).
9. **`UUID`**: module-private `const UUID` in `model.ts:16`; gateway defines its own one-liner (no cross-import).
10. **`plans_url` reuses `assistant_quota`** (`plans/page.tsx:35` banner as-is; no page change) — SUPERSEDES spec v3's `reason=tool_quota&family` which matches no existing code.
11. **Spec line-anchors are advisory, not gospel**: the implementer greps each spec-cited anchor before using it (several spec anchors drifted, e.g. new-file line numbers); if an anchor is stale, the implementer records the corrected anchor in the task log and the reviewer confirms. Behavior described in spec always wins over a stale number.
12. **Task 6 split into 6a/6b/6c** + e2e to Task 9: each gate independently reviewable; Task 6 as one unit was unreviewable (7 concerns, 1 gate).

## Self-review checklist (corrected — every item is mechanically checkable)

- [ ] Each task's red test FAILS on unmodified code (reviewer runs red BEFORE green).
- [ ] `git diff --stat` per task shows ONLY the task's listed files (+ its test files).
- [ ] No `@/` imports in `packages/tools` (`grep -r "@/“ packages/tools` → empty).
- [ ] Relative-import convention holds: `grep -r "@tools/" apps/web/src packages/tools` empty; new gateway imports use the `../../../../packages/tools/...` form (Task 3 reviewer).
- [ ] `shapeToolCard` criterion re-grepped green: every `type:"tool"` push in `http.ts` carries `deterministic?`, all `cardBody` responses route through `shapeToolCard` (Task 4 reviewer).
- [ ] Denial JSON contains all three keys `{code, retryAfter, plans_url}` with `plans_url="/plans?reason=assistant_quota"` (6a test asserts shape + value).
- [ ] Concurrency test run 10× green (6b reviewer).
- [ ] `npm run lint` green after every task (no new violations).
- [ ] Agent persist region `2698-2712` diff empty post-Task-8.
- [ ] en/ar locale parity for all new card keys (no invented totals).
- [ ] All 5 Review Focus pins have named tests (trace: RF1→T7, RF2→T8, RF3→T7, RF4→T8, RF5→T6b).
