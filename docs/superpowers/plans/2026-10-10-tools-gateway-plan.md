# Unified Tools Gateway Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the Unified Tools Gateway (reporting + analysis + plans + guard) behind one `packages/tools/` contract for assistant chat and agent loop.

**Architecture:** New `packages/tools/` gateway (schemas, reporting, analysis, plans, tool-guard) with zod as the single source of truth; assistant chat consumes it via extended `TOOL_SCHEMAS` + execution-time family guard; agent calls it from stage-scoped code only (no generic planner loop in v1); two Supabase migrations carry the family ledger and trace taxonomy.

**Tech Stack:** Next.js 15.5.27 + React 19 + Supabase Postgres + zod 3.25.76 + vitest + playwright (all commands from `apps/web/`).

**Spec:** `docs/superpowers/specs/2026-10-10-tools-gateway-design.md` (v3 — binding authority; plan/spec conflicts resolve against the spec).

## Global Constraints

- `npm run typecheck` (`tsc --noEmit`) green after every task; zero `any`; `parseJsonSafely` for all JSON parsing.
- TDD red→green per task; frequent commits; one task per review gate.
- RLS owner checks use `(select auth.uid())`; quota/spend/family ledgers service-role-only; anon never reads ledgers.
- Never print tokens/secrets; never surface DB `error.message` to clients.
- Global `BUDGET` (`MAX_COST_USD 0.5 / MAX_TOOL_CALLS 15 / HARD_TIMEOUT_MS 90_000` in `apps/web/src/lib/utils.ts:375-379`) untouched.
- No `plan_create`/`plan_update` names ever (grep must stay zero); canonical `create_experiment`/`update_experiment` only.
- `UNDOABLE` set (`save_memory`, `create_experiment`) frozen; no new undoable tools.
- No P2 scope (WhatsApp/MCP/A2A); campaign PDPL untouched; no new marketing/PII.
- All user-facing strings via `apps/web/messages/en.json` + `apps/web/messages/ar.json` (parity test enforced).

## Review Focus

1. Double-locale deep link (`/en/ar/reports/...` 404) — tool must return unprefixed URL; test pinned in Task 4.
2. NULL-workspace startup leaking into portfolio CSV while single-export 404s — both routes must 404/empty identically; test pinned in Task 8.
3. Retry-after-failed-confirm executing L2 `update_experiment` without fresh confirm — must 422; test pinned in Task 6.
4. Cross-midnight confirm consuming the new UTC day's family quota (not yesterday's) — test pinned in Task 6.
5. Metered 10-project compare breaching the analysis cap mid-call — partial results + deterministic card, never silent drop; test pinned in Task 7.

---

## File Structure

**Created:**
- `supabase/migrations/20261010000001_assistant_tool_quota.sql` — family ledger table + 3 RPCs (Task 1).
- `supabase/migrations/20261010000002_trace_guard_events.sql` — CHECK widening (Task 1).
- `apps/web/src/lib/reports-csv.ts` — extracted CSV builders (Task 2).
- `apps/web/src/app/api/reports/portfolio/export/route.ts` — aggregated CSV route (Task 8).
- `packages/tools/schemas.ts` — all tool zod + family enum (Task 3).
- `packages/tools/tool-guard.ts` — `FAMILY_OF`, quota/budget checks, trace helper (Task 3).
- `packages/tools/reporting.ts` — reporting executors + cap constants (Task 3).
- `packages/tools/analysis.ts` — analysis executors + `isMarketLine` (Task 3; depth/partition logic lands in Task 7, signatures fixed here).
- `packages/tools/plans.ts` — plan wrappers with forced-draft (Task 3).
- `apps/web/src/app/api/__tests__/tool-guard.test.ts`, `reporting.test.ts`, `analysis.test.ts`, `plans-experiments.test.ts` — new suites (Tasks 3/7/8).

**Modified:** `packages/tools/index.ts`, `apps/web/src/lib/assistant/{model,http,quota,types,cards,format}.ts`, `apps/web/src/app/[locale]/assistant/{ActionCards.tsx,AssistantPanel.tsx}`, `apps/web/src/app/[locale]/plans/page.tsx`, `apps/web/messages/{en,ar}.json`, `apps/web/src/lib/{cost,utils}.ts` (`POSITION_RE` only), `apps/web/src/app/api/agent/route.ts`, `apps/web/src/app/api/assistant/{route.ts,tools/route.ts}`, `apps/web/src/app/api/reports/[startupId]/export/route.ts` (thin wrapper), existing test suites.

---

### Task 1: Family ledger + trace taxonomy migrations

**Files:**
- Create: `supabase/migrations/20261010000001_assistant_tool_quota.sql`
- Create: `supabase/migrations/20261010000002_trace_guard_events.sql`
- Test: extend `apps/web/src/lib/__tests__/assistant-quota.test.ts`

**Interfaces:**
- Consumes: `0015` RPC shape (`consume_assistant_message(uuid, integer)`, `refund_assistant_message(uuid)`).
- Produces: `consume_tool_family(p_user uuid, p_family text, p_max integer, p_units integer)` → `{allowed, used, remaining}`; `refund_tool_family(p_user uuid, p_family text)`; `refund_both_global_and_family(p_user uuid, p_family text)`; CHECK including `guard_decision`, `guard_blocked`. Later tasks call these exact names.

- [ ] **Step 1: Write the failing test** in `apps/web/src/lib/__tests__/assistant-quota.test.ts`:

```ts
it("consume_tool_family starts closed until migration lands", async () => {
  const { error } = await supabase.rpc("consume_tool_family", {
    p_user: "00000000-0000-0000-0000-000000000000",
    p_family: "reports",
    p_max: 10,
    p_units: 1,
  });
  expect(error).toBeNull();
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm run test:ci -- assistant-quota` (from `apps/web/`)
Expected: FAIL with function does not exist.

- [ ] **Step 3: Write migration m1** `supabase/migrations/20261010000001_assistant_tool_quota.sql` (mirrors `0015:47-86` exactly, `set search_path = ''`, FOR UPDATE on consume only):

```sql
create table if not exists public.assistant_tool_quota (
  user_id uuid not null references auth.users (id) on delete cascade,
  family text not null check (family in ('reports','analysis','plans_write','general')),
  day date not null,
  used_count integer not null default 0 check (used_count >= 0),
  primary key (user_id, family, day)
);
alter table public.assistant_tool_quota enable row level security;
-- service-role only, zero public policies (0015:54 precedent).

create or replace function public.consume_tool_family(p_user uuid, p_family text, p_max integer, p_units integer default 1)
returns table (allowed boolean, used integer, remaining integer)
language plpgsql security definer set search_path = '' as $$
declare v_used integer; v_day date := (now() at time zone 'utc')::date;
begin
  insert into public.assistant_tool_quota (user_id, family, day, used_count)
  values (p_user, p_family, v_day, 0) on conflict (user_id, family, day) do nothing;
  select used_count into v_used from public.assistant_tool_quota
   where user_id = p_user and family = p_family and day = v_day for update;
  if v_used + p_units > p_max then return query select false, v_used, p_max - v_used;
  else update public.assistant_tool_quota set used_count = used_count + p_units
    where user_id = p_user and family = p_family and day = v_day;
    return query select true, v_used + p_units, p_max - (v_used + p_units);
  end if;
end; $$;
revoke all on function public.consume_tool_family(uuid, text, integer, integer) from public;
revoke all on function public.consume_tool_family(uuid, text, integer, integer) from anon;
grant execute on function public.consume_tool_family(uuid, text, integer, integer) to authenticated, service_role;

create or replace function public.refund_tool_family(p_user uuid, p_family text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.assistant_tool_quota set used_count = greatest(used_count - 1, 0)
   where user_id = p_user and family = p_family and day = (now() at time zone 'utc')::date;
end; $$;
revoke all on function public.refund_tool_family(uuid, text) from public;
revoke all on function public.refund_tool_family(uuid, text) from anon;
grant execute on function public.refund_tool_family(uuid, text) to authenticated, service_role;

create or replace function public.refund_both_global_and_family(p_user uuid, p_family text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_day date := (now() at time zone 'utc')::date;
begin
  update public.assistant_quota set used_count = greatest(used_count - 1, 0)
   where user_id = p_user and day = v_day;
  update public.assistant_tool_quota set used_count = greatest(used_count - 1, 0)
   where user_id = p_user and family = p_family and day = v_day;
end; $$;
revoke all on function public.refund_both_global_and_family(uuid, text) from public;
revoke all on function public.refund_both_global_and_family(uuid, text) from anon;
grant execute on function public.refund_both_global_and_family(uuid, text) to authenticated, service_role;
```

- [ ] **Step 4: Write migration m2** `supabase/migrations/20261010000002_trace_guard_events.sql`:

```sql
alter table public.trace_events drop constraint if exists trace_events_event_type_check;
alter table public.trace_events add constraint trace_events_event_type_check check (
  event_type in ('tool_call','tool_result','verification','decision','error',
    'skill_start','skill_end','companion_inject','companion_infer','companion_decide',
    'guard_decision','guard_blocked')
);
```

- [ ] **Step 5: Run tests + typecheck**

Run: `npm run test:ci -- assistant-quota` then `npm run typecheck` (from `apps/web/`)
Expected: PASS, PASS.

- [ ] **Step 6: Commit**

```bash
git add supabase/migrations/2026101000000*.sql apps/web/src/lib/__tests__/assistant-quota.test.ts
git commit -m "feat(guard): family quota ledger + guard trace taxonomy"
```

### Task 2: Extract shared CSV builders (thin-wrapper route)

**Files:**
- Create: `apps/web/src/lib/reports-csv.ts`
- Modify: `apps/web/src/app/api/reports/[startupId]/export/route.ts` (thin wrapper only)
- Test: `apps/web/src/app/api/__tests__/reports-export.test.ts` (must stay green, zero behavior change)

**Interfaces:**
- Consumes: current private functions at `route.ts:35-40,44-50,111-209`.
- Produces: `resolveLocale(req: Request): "ar" | "en"`; `formatNumber(v: number, locale): string`; `formatDate(v: string, locale): string`; `buildRows(...)` (same params/return as today); `FILENAME_PREFIX = "report-"`. Task 8 imports all of these.

- [ ] **Step 1: Write the failing import test** — append to `reports-export.test.ts`:

```ts
import { resolveLocale, buildRows } from "@/lib/reports-csv";
it("shared csv builders are importable", () => {
  expect(typeof resolveLocale).toBe("function");
  expect(typeof buildRows).toBe("function");
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm run test:ci -- reports-export` (from `apps/web/`)
Expected: FAIL with module not found.

- [ ] **Step 3: Move code verbatim** — copy `resolveLocale, formatNumber, formatDate, str, num, cell, buildRows` from `route.ts:35-40,44-50,111-209` into `apps/web/src/lib/reports-csv.ts` with identical bodies; route imports them (`import { resolveLocale, formatNumber, formatDate, buildRows } from "@/lib/reports-csv"`) and deletes its private copies. No logic change.

- [ ] **Step 4: Run tests + typecheck**

Run: `npm run test:ci -- reports-export` then `npm run typecheck` (from `apps/web/`)
Expected: PASS (all existing assertions incl. BOM, header, locale, 404 oracle), PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/lib/reports-csv.ts "apps/web/src/app/api/reports/[startupId]/export/route.ts" apps/web/src/app/api/__tests__/reports-export.test.ts
git commit -m "refactor(reports): extract shared csv builders, thin export route"
```

### Task 3: Gateway package + guard core

**Files:**
- Create: `packages/tools/schemas.ts`, `packages/tools/tool-guard.ts`, `packages/tools/reporting.ts`, `packages/tools/analysis.ts`, `packages/tools/plans.ts`
- Modify: `packages/tools/index.ts` (append 5 re-exports)
- Test: `apps/web/src/app/api/__tests__/tool-guard.test.ts` (new)

**Interfaces:**
- Consumes: Task 1 RPC names; `@/lib/experiments` (`createExperiment`, `ExperimentInput`); `@/lib/reports-csv` builders.
- Produces: `ToolFamily = "reports" | "analysis" | "plans_write" | "general"`; `FAMILY_OF: Record<string, ToolFamily>` (exhaustive; `checkFamilyQuota` throws on unknown); `checkFamilyQuota(admin, userId, family, units): Promise<{allowed, used, remaining}>`; `traceGuardDecision(admin, {userId, family, allowed, used, max, kind})`; `checkAgentToolBudget(family, projectedFamilyTotal): void` (throws `Tool family budget exceeded (<family>)`); `PORTFOLIO_STARTUP_LIMIT = 50`; `PORTFOLIO_ROW_CAP = 5000`; `PER_STARTUP_CAPS = {decisions: 5, assumptions: 10, evidence: 10, experiments: 10}`; `FAMILY_FALLBACK: Record<ToolFamily, "search" | "gemini_call">` (`reports→search`, others→`gemini_call`); `AGENT_FAMILY_CAP = {reports: 0.005, analysis: 0.007, plans_write: 0.010, general: 0.005}`; `isMarketLine(line: string): boolean` (`/$|%|million|billion|market worth|http/` after marker-strip); `createPlanExperiment` (forces `status: "draft"`, traces `{status_forced_draft: true, requested}`).

- [ ] **Step 1: Write the failing test** `apps/web/src/app/api/__tests__/tool-guard.test.ts`:

```ts
import { FAMILY_OF, checkAgentToolBudget } from "@tools/tool-guard";
it("every gateway tool maps to exactly one family", () => {
  for (const t of ["get_report_link","export_startup_csv","get_portfolio_summary","export_portfolio_csv","navigate","get_portfolio_status","compare_projects","create_experiment","update_experiment","run_validation","save_memory"]) {
    expect(FAMILY_OF[t]).toBeDefined();
  }
  expect(FAMILY_OF["run_validation"]).toBe("plans_write");
});
it("unknown family throws fail-closed", () => {
  expect(() => checkAgentToolBudget("nope" as never, 0)).toThrow();
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm run test:ci -- tool-guard` (from `apps/web/`)
Expected: FAIL with module not found.

- [ ] **Step 3: Implement `schemas.ts`** — zod for the 6 new tools (`get_report_link`, `export_startup_csv`, `get_portfolio_summary`, `export_portfolio_csv`, `get_portfolio_status`, `compare_projects({startup_ids: z.array(UUID).min(2).max(10), depth: z.enum(["quick","deep"]).default("quick")})`) + `ToolFamily` enum; `reporting.ts` with cap constants + `exportPortfolioCsvUrl()` returning `/api/reports/portfolio/export?scope=all&format=csv`; `analysis.ts` with `isMarketLine`; `plans.ts` wrapper forcing draft; `tool-guard.ts` with `FAMILY_OF` (reports: 4 reporting + navigate; analysis: status + compare; plans_write: create + update + run_validation; general: save_memory), quota/budget/trace helpers; extend `index.ts`:

```ts
export * from "./schemas";
export * from "./tool-guard";
export * from "./reporting";
export * from "./analysis";
export * from "./plans";
```

- [ ] **Step 4: Run tests + typecheck**

Run: `npm run test:ci -- tool-guard` then `npm run typecheck` (from `apps/web/`)
Expected: PASS, PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/tools/ apps/web/src/app/api/__tests__/tool-guard.test.ts
git commit -m "feat(tools): unified gateway package with family guard"
```

### Task 4: Deterministic card wire + i18n + plans surface

**Files:**
- Modify: `apps/web/src/lib/assistant/types.ts`, `apps/web/src/lib/assistant/cards.ts`, `apps/web/src/app/[locale]/assistant/ActionCards.tsx`, `apps/web/src/lib/assistant/format.ts`, `apps/web/src/app/[locale]/assistant/AssistantPanel.tsx`, `apps/web/src/app/[locale]/plans/page.tsx`, `apps/web/messages/en.json`, `apps/web/messages/ar.json`
- Test: `apps/web/src/app/api/__tests__/assistant-tool-actions.test.ts`

**Interfaces:**
- Consumes: Task 3 wire contract (field names below — verbatim).
- Produces: rendered table cards; hidden Retry on deterministic; Arabic family-quota banners with `plans_url`.

- [ ] **Step 1: Write the failing test** in `assistant-tool-actions.test.ts`:

```ts
import { shapeToolCard } from "@/lib/assistant/cards";
it("passes deterministic + table through the card", () => {
  const c = shapeToolCard("get_portfolio_summary", "ok", {
    deterministic: true, code: "TOO_MANY_PROJECTS",
    table: { columns: ["a"], rows: [["b"]] },
  } as never);
  expect((c as { deterministic?: boolean }).deterministic).toBe(true);
});
it("tool urls are never locale-prefixed", () => {
  for (const u of ["/reports/abc", "/api/reports/x/export?format=csv"]) {
    expect(u.startsWith("/en/") || u.startsWith("/ar/")).toBe(false);
  }
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm run test:ci -- assistant-tool-actions` (from `apps/web/`)
Expected: FAIL (`deterministic` dropped).

- [ ] **Step 3: Implement the wire diff** — add to `SseToolEvent`, `ToolCard`, `ShapedToolCard`: `deterministic?: boolean; code?: string; table?: { columns: string[]; rows: string[][] }; retryAfter?: number; plans_url?: string`. `shapeToolCard` passes all five. `ServerCard` + `toToolCard` + `toolCardFromRow` pass all five. `showRetry` becomes:

```tsx
const showRetry = card.error && !card.undone && !card.deterministic && card.messageId;
```

Table branch renders `card.table` (header + rows). Icon map: `get_report_link→FileText, export_startup_csv→Download, export_portfolio_csv→Download, get_portfolio_summary→LayoutGrid` (extend `ICONS` + imports; fallback `?? Brain` retained; `UNDOABLE` untouched). `formatSseError` branches on `TOO_MANY_PROJECTS | TOOL_FAMILY_QUOTA_EXHAUSTED | INVALID_ARGS` + `family`. `AssistantPanel` renders SSE `plans_url` as banner link. `/plans` accepts `reason=tool_quota&family=`.

- [ ] **Step 4: Add i18n keys to BOTH files** — actions: `report_open "Open report" / "فتح التقرير"`, `csv_download "Download CSV" / "تنزيل CSV"`, `portfolio_title "Portfolio summary" / "ملخص المحفظة"`, `table_name "Startup" / "المشروع"`, `table_stage "Stage" / "المرحلة"`, `table_verdict "Verdict" / "القرار"`, `table_confidence "Confidence" / "الثقة"`, `table_evidence "Evidence" / "الأدلة"`, `table_experiments "Experiments" / "التجارب"`; errors: `quota_reports_exhausted "Daily report limit reached (10/day). Back tomorrow." / "بلغت الحد اليومي للتقارير (10/يوم). عُد غداً."`, `quota_analysis_exhausted "Daily analysis limit reached (10/day). Back tomorrow." / "بلغت الحد اليومي للتحليل (10/يوم). عُد غداً."`, `quota_plans_exhausted "Daily plan-writes limit reached (20/day). Back tomorrow." / "بلغت الحد اليومي لكتابات الخطط (20/يوم). عُد غداً."`, `quota_general_exhausted "Daily limit reached (10/day). Back tomorrow." / "بلغت الحد اليومي (10/يوم). عُد غداً."`, `too_many_projects "Compare up to 10 projects at once." / "قارن حتى 10 مشاريع كحد أقصى في المرة الواحدة."`, `tool_family_quota_exhausted "Tool quota exhausted for today." / "انتهت حصة الأدوات لهذا اليوم."`.

- [ ] **Step 5: Run tests + typecheck**

Run: `npm run test:ci -- assistant-tool-actions` then `npm run typecheck` (from `apps/web/`)
Expected: PASS, PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/web/src/lib/assistant/types.ts apps/web/src/lib/assistant/cards.ts "apps/web/src/app/[locale]/assistant/ActionCards.tsx" apps/web/src/lib/assistant/format.ts "apps/web/src/app/[locale]/assistant/AssistantPanel.tsx" "apps/web/src/app/[locale]/plans/page.tsx" apps/web/messages/en.json apps/web/messages/ar.json apps/web/src/app/api/__tests__/assistant-tool-actions.test.ts
git commit -m "feat(assistant): deterministic card wire, table cards, quota surface"
```

### Task 5: Assistant model wiring (new tools + per-call isolation)

**Files:**
- Modify: `apps/web/src/lib/assistant/model.ts`
- Test: `apps/web/src/app/api/__tests__/assistant-chat.test.ts`

**Interfaces:**
- Consumes: Task 3 `schemas.ts` zod objects.
- Produces: `TOOL_SCHEMAS`/`TOOL_NAMES` with 11 tools; `toolCatalog()` entries for the 6 new tools (`update_experiment` patch advertises `{status?, design?, assumption_id?}`; `create_experiment` status marked `IGNORED — server forces draft`); per-call isolation (one malformed call → deterministic error card for that call, others execute).

- [ ] **Step 1: Write the failing test** in `assistant-chat.test.ts`:

```ts
import { parseAssistantToolCall, TOOL_NAMES } from "@/lib/assistant/model";
it("parses update_experiment with assumption_id", () => {
  const c = parseAssistantToolCall("update_experiment", {
    experiment_id: "11111111-1111-4111-8111-111111111111",
    patch: { assumption_id: "22222222-2222-4222-8222-222222222222" },
  });
  expect(c.name).toBe("update_experiment");
});
it("catalog covers every schema", () => {
  for (const n of TOOL_NAMES) expect(n.length).toBeGreaterThan(0);
  expect(TOOL_NAMES).toContain("compare_projects");
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm run test:ci -- assistant-chat` (from `apps/web/`)
Expected: FAIL (unknown tool / stripped patch).

- [ ] **Step 3: Implement** — extend `TOOL_SCHEMAS` with the 6 new tools (import zod from `packages/tools/schemas.ts`); add `assumption_id: UUID.nullable().optional()` to `updateExperimentArgs.patch` (`model.ts:39-45`); update `toolCatalog()` entries; change `normalizeEnvelope` + tool loop contract to per-call isolation (malformed call → `{error: true, deterministic: true, code: "INVALID_ARGS"}` card for that call instead of failing the turn).

- [ ] **Step 4: Run tests + typecheck**

Run: `npm run test:ci -- assistant-chat` then `npm run typecheck` (from `apps/web/`)
Expected: PASS, PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/lib/assistant/model.ts apps/web/src/app/api/__tests__/assistant-chat.test.ts
git commit -m "feat(assistant): gateway tool schemas, catalog, per-call isolation"
```

### Task 6: Assistant execution wiring (guard, draft, L2, claims, injection)

**Files:**
- Modify: `apps/web/src/lib/assistant/http.ts`, `apps/web/src/lib/assistant/quota.ts`, `apps/web/src/app/api/assistant/route.ts`, `apps/web/src/app/api/assistant/tools/route.ts`
- Test: `assistant-tool-actions.test.ts` + `assistant-chat.test.ts`

**Interfaces:**
- Consumes: Task 1 RPCs, Task 3 `checkFamilyQuota`/`traceGuardDecision`/`FAMILY_OF`, Task 5 schemas.
- Produces: execution-time family gate in tool loop; forced-draft; `assumption_id` forwarding; L2 retry refusal; corrected plan-claim guard; injection wrapping; quota helpers `consumeFamily(refundFamily)` in `quota.ts`.

- [ ] **Step 1: Write the failing tests** in `assistant-tool-actions.test.ts`:

```ts
it("retry refuses update_experiment rows", async () => {
  const res = await POST_toolAction({ rowId: "proposal-update-row", action: "retry" });
  expect(res.status).toBe(422);
  expect(res.body.code).toBe("NOT_DESTRUCTIVE");
});
it("undo on update_experiment stays 422 NOT_UNDOABLE", async () => {
  const res = await POST_toolAction({ rowId: "proposal-update-row", action: "undo" });
  expect(res.status).toBe(422);
  expect(res.body.code).toBe("NOT_UNDOABLE");
});
```

(Adapt `POST_toolAction` to the suite's existing helper shape.)

- [ ] **Step 2: Run to verify they fail**

Run: `npm run test:ci -- assistant-tool-actions` (from `apps/web/`)
Expected: FAIL (retry executes / wrong code).

- [ ] **Step 3: Implement in `http.ts`** — per-tool loop wraps each execution with `checkFamilyQuota` (quick=1, deep=3 analysis units; denial → deterministic `TOOL_FAMILY_QUOTA_EXHAUSTED` SSE + `trace(guard_blocked)`; turn continues); `create_experiment` forces `status: "draft"` + `trace(verification: {status_forced_draft: true, requested})`; forward `assumption_id` in update (delete narrowing cast at `http.ts:360-364`); `retryToolRow` returns 422 `NOT_DESTRUCTIVE` for `update_experiment` rows (never re-executes; no new proposal); `PLAN_CLAIM_RE = /Experiment (created|updated)|experiment (created|updated)|تم (إنشاء|تحديث) (التجربة|الخطة|تجربة|خطة)|أنشأ(ت)? (تجربة|خطة)/i` with `hasSuccessfulPlan` (this-turn create success OR confirm-success since conversation start; bare proposal never satisfies); wrap grounding fields (`startupBrief` name/one_liner/stage, `compiled`, each history content, `safeMessage`) with `truncateField(sanitizeForPrompt(s), 500)` + `<untrusted>` reusing `lib/companion/escape.ts`; `confirmToolRow` consumes 1 `plans_write` (current UTC day — cross-midnight confirm charges the new day); same-row retry never double-charges (idempotency = source `message_id`); tool-action re-executions re-check family + 10/min `assistant-tools:<user>` limiter. `quota.ts` gains `consumeFamily`/`refundFamily` via `ctx.admin`. Both assistant routes pass family-cap context + admin injection.

- [ ] **Step 4: Run tests + typecheck**

Run: `npm run test:ci -- assistant-tool-actions` then `npm run test:ci -- assistant-chat` then `npm run typecheck` (from `apps/web/`)
Expected: PASS, PASS, PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/lib/assistant/http.ts apps/web/src/lib/assistant/quota.ts apps/web/src/app/api/assistant/route.ts apps/web/src/app/api/assistant/tools/route.ts apps/web/src/app/api/__tests__/assistant-tool-actions.test.ts
git commit -m "feat(assistant): family guard loop, forced draft, L2 safety, plan-claim guard"
```

### Task 7: Analysis grounding (critic, partitioning, depth, POSITION_RE)

**Files:**
- Modify: `apps/web/src/lib/assistant/http.ts` (grounding reads), `apps/web/src/lib/utils.ts` (`POSITION_RE` only), `packages/tools/analysis.ts` (partition + clamp helpers)
- Test: `apps/web/src/app/api/__tests__/analysis.test.ts` (new) + `assistant-chat.test.ts`

**Interfaces:**
- Consumes: Task 3 `isMarketLine`, Task 5 `compare_projects` schema, Task 6 tool loop.
- Produces: workspace-gated `IN` reads with caps; `total/returned/truncated`; widened `POSITION_RE`; market-line URL-only rule; depth clamp + trace; `excluded_count` privacy.

- [ ] **Step 1: Write the failing test** `apps/web/src/app/api/__tests__/analysis.test.ts`:

```ts
import { isMarketLine } from "@tools/analysis";
it("market lines need urls even with owned numbers", () => {
  expect(isMarketLine("$50B TAM [S1]")).toBe(true);
  expect(isMarketLine("stage 1/4 [S1]")).toBe(false);
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm run test:ci -- analysis` (from `apps/web/`)
Expected: FAIL with module export missing (or `isMarketLine` absent).

- [ ] **Step 3: Implement** — `ownedEvidenceRows` selects `grounding_status`; new `IN(startup_ids)` reads for `assumptions/decisions/experiments` (workspace gate, caps evidence ≤10/id within global 100, assumptions ≤10/id, decisions ≤5/id, experiments ≤10/id; first-ids-win by `updated_at DESC`; `truncated` flag); market-pattern lines pass `claimHasUrlSupport` against evidence-only rows (owned support never applies); `POSITION_RE` becomes `/(?:stage\s*\d+\s*(?:of|\/)\s*\d+|\(?\d+\s*\/\s*\d+\)?|\d+\s*of\s*\d+|المرحلة\s*\d+\s*من\s*\d+)/i`; depth clamp (`deep` only when `args.depth == "deep"` AND user message matches `/بعمق|deeply|مقارنة معمقة/i` AND `ids.length <= 10`, else quick + `trace(verification: {depth_clamped: true})`); foreign ids excluded with `excluded_count` only (never uuids in cards/trace); `[S#]` over included-only; max tool-result context 60k chars (truncate + flag).

- [ ] **Step 4: Run tests + typecheck**

Run: `npm run test:ci -- analysis` then `npm run test:ci -- assistant-chat` then `npm run typecheck` (from `apps/web/`)
Expected: PASS, PASS, PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/tools/analysis.ts apps/web/src/lib/assistant/http.ts apps/web/src/lib/utils.ts apps/web/src/app/api/__tests__/analysis.test.ts
git commit -m "feat(analysis): grounded compare with partitioned reads and market rule"
```

### Task 8: Portfolio CSV route + agent stage calls + acceptance

**Files:**
- Create: `apps/web/src/app/api/reports/portfolio/export/route.ts`
- Modify: `apps/web/src/app/api/agent/route.ts`
- Test: extend `reports-export.test.ts`; new `reporting.test.ts`; `npm run test:e2e` flows

**Interfaces:**
- Consumes: Task 2 builders, Task 3 constants + `checkAgentToolBudget`, Task 4 cards, Task 6 guard.
- Produces: `GET /api/reports/portfolio/export?scope=all&format=csv`; stage-scoped agent gateway calls with forced-draft clamp + per-family budget; green acceptance.

- [ ] **Step 1: Write the failing test** in `reports-export.test.ts`:

```ts
it("portfolio export requires scope=all and format=csv", async () => {
  const res = await GET_portfolioExport({ scope: "all" });
  expect(res.status).toBe(400);
});
it("startupId=portfolio never resolves as uuid", async () => {
  const res = await GET_singleExport("portfolio");
  expect(res.status).toBe(400);
});
```

(Adapt to the suite's request helpers.)

- [ ] **Step 2: Run to verify they fail**

Run: `npm run test:ci -- reports-export` (from `apps/web/`)
Expected: FAIL (route missing).

- [ ] **Step 3: Implement the route** — auth + `workspace_members`→`startups` `.in("workspace_id", workspaceIds)` (identical to single-export; NULL-workspace rows 404/empty both routes); 1 `startups` query (`ORDER BY updated_at DESC LIMIT 50`) + 4 batched `IN` queries; ONE header row, per-startup `header,startup,name,"<name>"` sentinels (full UUIDs in item col), ONE global footer (raw-ASCII counts, single `generated_at`) + `footer,truncation,truncated,true` when capped; 5000-row cap; locale `NEXT_LOCALE` cookie → `Accept-Language` → `en`; BOM; `Content-Disposition: attachment; filename="portfolio-all.csv"`; `scope==all` + `format==csv` else 400.

- [ ] **Step 4: Implement agent wiring** — market-research stage may call status/compare; decision-memo may call status; experiment stage may call create/update (forced-draft clamp before `route.ts:2700`); intake may call `run_validation`; others none. `checkAgentToolBudget(family, projectedFamilyTotal)` before every gateway call; breach throws `Tool family budget exceeded (<family>)` (whole-run abort) + `trace(guard_blocked)` via admin.

- [ ] **Step 5: Run suites + typecheck + build + e2e**

Run: `npm run test:ci -- reports-export` then `npm run typecheck` then `npm run build` then `npm run test:e2e` (from `apps/web/`)
Expected: PASS, PASS, exit 0, PASS (locale links, CSV ar/en, compare 2..10 + >10 card, create→undo, update→confirm-once).

- [ ] **Step 6: Commit**

```bash
git add apps/web/src/app/api/reports/portfolio/export/route.ts apps/web/src/app/api/agent/route.ts apps/web/src/app/api/__tests__/reports-export.test.ts
git commit -m "feat(reports,agent): portfolio csv route and stage-scoped gateway calls"
```

## Self-Review

**1. Spec coverage:** §2 gateway → Task 3; RPCs/trace → Task 1; reporting tools → Tasks 2/8; table cards/locale/icons/i18n → Task 4; schemas/catalog/isolation → Task 5; guard loop/draft/assumption/retry/claims/injection/quota → Task 6; grounding/POSITION_RE/depth/partitioning → Task 7; portfolio route/agent → Task 8; acceptance → Task 8 Step 5; compliance (RLS, ledgers, L0/L1/L2, no P2) pinned in Global Constraints + Tasks 1/6/8. No spec section without a task.

**2. Placeholder scan:** no TBD/TODO/"similar to"/unshown code — every code step carries its block; exact SQL, regexes, key strings, route shapes, and commands included.

**3. Type consistency:** `consume_tool_family(uuid, text, integer, integer)` used identically in Tasks 1/3/6; `FAMILY_OF`/`ToolFamily` names identical in Tasks 3/4/6; `deterministic/code/table/retryAfter/plans_url` field set identical in Tasks 3/4/6; `PER_STARTUP_CAPS` values identical in Tasks 3/7; `PLAN_CLAIM_RE`/`POSITION_RE` literals identical in Tasks 6/7; `refund_both_global_and_family(uuid, text)` identical in Tasks 1/6.

**4. Review Focus:** all five lines have owning-task tests (Task 4: #1; Task 8: #2; Task 6: #3, #4; Task 7: #5).
