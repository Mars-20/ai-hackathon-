# Sub-project A — Founder Report & Personal Export: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A per-startup founder report page (decision memo + assumptions/evidence + experiments/results + investor scorecard) with print/PDF export and a detailed server-generated CSV, per the approved spec. Scorecard persistence included (migration + agent write path) because the scorecard is SSE-ephemeral today.

**Architecture:** Server-rendered report page reading the history-detail dataset server-side with the session client (no new data layer); one additive migration (`decisions.scorecard jsonb null`) + best-effort persist in the agent's decisions insert; shared CSV helper extracted from the admin precedent; greenfield print stylesheet; `reports.*` i18n namespace. No new tables, no new dependencies, no model calls, no quota consumption.

**Tech Stack:** Next.js server components + route handlers (`apps/web/src/app/[locale]/reports/`, `apps/web/src/app/api/reports/`), Supabase Postgres (SQL migration via Management API tooling), Vitest (`node node_modules/vitest/vitest.mjs run`), tsc (`node node_modules/typescript/bin/tsc --noEmit` from `apps/web`), build (`npm.cmd run build` from `apps/web`).

**Spec:** `docs/superpowers/specs/2026-10-10-founder-report-export-design.md` — binding authority. Conflicts inside this plan resolve against it. Key pinned contracts: gate mirrors `/api/history` (auth + workspace, foreign → 404); verdict enum `go | iterate | stop | test_more`; scorecard staleness rule (latest decision with non-null scorecard, date-labeled); CSV headers stable English + localized values + BOM; footer = generated-at + grounding summary only (run stats excluded); print CSS greenfield with RTL check.

## Global Constraints

- Arabic discussion, English code/prompts/UI — user-facing copy stays English (ar strings live only in `messages/ar.json`).
- TDD (RED → GREEN), DRY/YAGNI, frequent commits on `main` (main-only workflow — established team norm from the grounding plan; no feature branches, no worktrees for this plan).
- Best-effort persistence rule: DB writes never break the agent SSE stream (the scorecard persist follows the existing persist_warning pattern; new code adds no throwing path into the stream).
- Additive migration only: one nullable column, no CHECK change on existing columns; migration ships a DOWN script (comment block, single file per repo convention).
- Windows commands: Vitest via `node node_modules/vitest/vitest.mjs run <path>`; tsc via `node node_modules/typescript/bin/tsc --noEmit` with `workdir` = `apps/web`; build via `npm.cmd run build` with `workdir` = `apps/web`.
- no-hardcoded-strings guard: no Arabic-script literals in covered files — all report copy via `reports.*` keys.

## Review Focus

- Scorecard staleness: the report must show the latest decision WITH non-null scorecard (not the latest decision), date-labeled; `stop`/`test_more`/skipped runs have null → empty state, never a stale card presented as current.
- SSE-only data must not leak into the report: run stats (`tool_calls`, `verifier_approved`, `unsupported_claims`) and trace/costs are never selected or rendered.
- History list-mode select stays WITHOUT `scorecard` (only detail-mode + the report's own read select it) — list payload must not grow.
- CSV BOM present (Arabic Excel) + RFC-4180 quoting + `content-disposition: attachment`; filename `report-<first-8-of-startup-id>.csv`.
- Print: light theme, no app chrome, page-break rules, RTL correctness in Arabic.
- `Evidence`/`Decision` types: extend, never redefine (single canonical location in `lib/types.ts`).

---

## File structure

- Create: `supabase/migrations/20261010_decisions_scorecard.sql` — additive column + DOWN comment block.
- Modify: `apps/web/src/app/api/agent/route.ts` — decisions insert gains `scorecard` (best-effort).
- Modify: `apps/web/src/lib/types.ts` — `Decision` gains `scorecard?: InvestorScorecard | null`.
- Modify: `apps/web/src/app/api/history/route.ts` — detail-mode select gains `scorecard` (list-mode untouched).
- Create: `apps/web/src/lib/csv.ts` — shared `csvEscape` (+ `toCsvLine` if needed), extracted from the admin route.
- Modify: `apps/web/src/app/api/admin/analytics/experiments/route.ts` — reuse shared helper (byte-identical output).
- Test: `apps/web/src/lib/__tests__/csv.test.ts` (new).
- Create: `apps/web/src/app/api/reports/[startupId]/export/route.ts` — CSV export endpoint.
- Test: `apps/web/src/app/api/__tests__/reports-export.test.ts` (new).
- Create: `apps/web/src/app/[locale]/reports/[startupId]/page.tsx` — server-component report page.
- Create: `apps/web/src/app/[locale]/reports/ReportSections.tsx` — report-owned presentational components.
- Modify: `apps/web/messages/en.json`, `apps/web/messages/ar.json` — `reports.*` namespace.
- Modify: `apps/web/src/app/[locale]/validate/page.tsx` — entry link to the report.
- Modify: `apps/web/src/app/[locale]/history/page.tsx` — per-row entry link to the report.
- Test: `apps/web/src/app/api/__tests__/reports-page.test.ts` (new — gate/ownership/empty-state logic via extracted helpers where possible; server-component render covered by build + manual acceptance).

---

### Task 1: Migration — `decisions.scorecard`

**Files:**
- Create: `supabase/migrations/20261010_decisions_scorecard.sql`

**Interfaces:**
- Consumes: prod schema introspection (Step 1, read-only).
- Produces: migration file with UP (additive DDL) + DOWN (comment block) that the repo's migration tooling applies. Contract dependency for Tasks 2, 4, 5 (code reads the column only after this task is green).

- [ ] **Step 1: Confirm prod schema (read-only)** via Supabase Management API (`POST https://api.supabase.com/v1/projects/qgolznxdfokbggsdmxlu/database/query`, token from operator at execution time — never committed):
  1. `select column_name, data_type, is_nullable from information_schema.columns where table_schema='public' and table_name='decisions' order by ordinal_position;` — confirm NO `scorecard` column exists (expectation from code forensics; any drift → stop, update this plan).
  2. Confirm migration-file convention: mirror the header style of `supabase/migrations/20261009_add_evidence_grounding_status.sql` exactly.
- [ ] **Step 2: Write the migration file** (statements below are exact):

```sql
-- UP: expand-only. Nullable jsonb; existing rows read as NULL = no scored run.
alter table public.decisions
  add column if not exists scorecard jsonb;

-- No backfill possible: the scorecard source is SSE-ephemeral. Old rows stay NULL
-- and render the "no scored run yet" empty state by design.

-- DOWN (rollback): restores pre-migration state, no data loss.
-- alter table public.decisions drop column if exists scorecard;
```

- [ ] **Step 3: Apply via the repo's migration tooling, then verify** with:
  1. `select column_name, data_type, is_nullable from information_schema.columns where table_schema='public' and table_name='decisions' and column_name='scorecard';` — expect one row (`jsonb`, `YES`).
  2. `select count(*) from public.decisions where scorecard is not null;` — expect 0 (no silent data).
- [ ] **Step 4: Commit**

```bash
git add supabase/migrations/20261010_decisions_scorecard.sql
git commit -m "feat(db): decisions.scorecard nullable jsonb for investor scorecard persistence"
```

**Acceptance:** column present + nullable + zero non-null rows; DOWN script present; app code untouched.

---

### Task 2: Agent persists the scorecard (best-effort)

**Files:**
- Modify: `apps/web/src/app/api/agent/route.ts` (decisions insert ~`:2673`)
- Modify: `apps/web/src/lib/types.ts` (`Decision` interface ~`:171`)
- Test: `apps/web/src/app/api/__tests__/agent-scorecard-persist.test.ts` (new — follow the repo's existing route-test fake-client pattern, e.g. `assistant-chat.test.ts` FQ fake; if no harness fits the agent route's shape, test at the narrowest seam: a pure `buildDecisionInsert(decision, investorScorecard)` helper extracted for the insert row — YAGNI otherwise).

**Interfaces:**
- Consumes: `investorScorecard` variable (existing, nullable — `null` on skip/failure, `route.ts:2583-2599`); `decisions.scorecard` column (Task 1).
- Produces: insert row includes `scorecard: investorScorecard ?? null`; stream behavior unchanged on DB failure (inside the existing try/catch persist block — no new throwing path).

- [ ] **Step 1: Write the failing test** — insert-row builder returns `scorecard` payload when present, `null` when skipped (`stop`/`test_more`/provider failure), and the persist path never throws (failure → trace `persist_warning`, stream continues).
- [ ] **Step 2: Run to verify it fails** (workdir `apps/web`): `node node_modules/vitest/vitest.mjs run src/app/api/__tests__/agent-scorecard-persist.test.ts` — Expected: FAIL (no scorecard in insert).
- [ ] **Step 3: Implement** — extend the `decisions` insert object with the scorecard field; extend `Decision` with `scorecard?: InvestorScorecard | null` (reuse the existing `InvestorScorecard` type ~`types.ts:200+`, do not redefine).
- [ ] **Step 4: Verify** — new test PASS + `node node_modules/typescript/bin/tsc --noEmit` clean + related agent suites green.
- [ ] **Step 5: Commit**

```bash
git add apps/web/src/app/api/agent/route.ts apps/web/src/lib/types.ts apps/web/src/app/api/__tests__/agent-scorecard-persist.test.ts
git commit -m "feat(agent): persist investor scorecard on decisions (best-effort)"
```

**Acceptance:** scorecard stored when computed, null otherwise; stream never breaks on persist failure; battery green.

---

### Task 3: Shared CSV helper (extract from admin precedent)

**Files:**
- Create: `apps/web/src/lib/csv.ts`
- Modify: `apps/web/src/app/api/admin/analytics/experiments/route.ts` (reuse helper — byte-identical output)
- Test: `apps/web/src/lib/__tests__/csv.test.ts` (new)

**Interfaces:**
- Consumes: `csvEscape` logic currently inline at `admin/analytics/experiments/route.ts:40-46`.
- Produces: `csvEscape(value: string | number): string` + `toCsvLine(cells: (string | number)[]): string` from `lib/csv.ts`; admin route imports them (output byte-identical — prove via existing admin analytics tests).

- [ ] **Step 1: Write the failing test** — quoting of commas/quotes/newlines/CR (`"a,b"` → `"\"a,b\""`; `say "hi"` → `"say ""hi"""`; embedded `\n` quoted), plain values untouched, `toCsvLine` joins correctly.
- [ ] **Step 2: Run to verify it fails** — Expected: FAIL (module does not exist).
- [ ] **Step 3: Implement** — move (not copy) the helpers to `lib/csv.ts`; admin route imports them. No behavior change.
- [ ] **Step 4: Verify** — new test PASS + existing `admin-queries-analytics` suites PASS (byte-identical) + tsc clean.
- [ ] **Step 5: Commit**

```bash
git add apps/web/src/lib/csv.ts apps/web/src/lib/__tests__/csv.test.ts apps/web/src/app/api/admin/analytics/experiments/route.ts
git commit -m "refactor(csv): shared csvEscape helper, admin route reuses it"
```

**Acceptance:** new tests pass; admin CSV output byte-identical (existing tests green); single canonical helper.

---

### Task 4: CSV export route

**Files:**
- Create: `apps/web/src/app/api/reports/[startupId]/export/route.ts`
- Modify: `apps/web/src/app/api/history/route.ts` (detail-mode select gains `scorecard`; list-mode untouched)
- Test: `apps/web/src/app/api/__tests__/reports-export.test.ts` (new)

**Interfaces:**
- Consumes: session client + workspace-membership gate (mirror `history/route.ts:66-78`); detail dataset incl. `scorecard` (Task 2 type); `csvEscape`/`toCsvLine` (Task 3).
- Produces: `GET ?format=csv` → `text/csv; charset=utf-8` + BOM + `content-disposition: attachment; filename=report-<first8>.csv`; section-tagged rows (`section,item,field,value`); scorecard block omitted when null. Errors: 401 unauthenticated, 400 invalid `startupId`/`format`, 404 foreign-or-missing (history convention — never 403).

- [ ] **Step 1: Write the failing tests** — RED cases: stranger's startup → 404; no session → 401; bad format → 400; happy path asserts BOM bytes, `content-disposition` filename, quoting of a claim containing comma+newline, stable English headers, localized values (follow `history/page.tsx:232-246` precedent: `formatNumber`-style numbers, `ar-EG-u-nu-latn`/`en-US` dates by locale), scorecard block present when set / absent when null.
- [ ] **Step 2: Run to verify they fail** — Expected: FAIL (route does not exist).
- [ ] **Step 3: Implement** — thin route: validate params → auth → memberships → workspace-scoped detail read (same select shape as history detail + `scorecard`) → shape rows → respond. History detail select: add `scorecard` to the decisions embeds in `detailChildSelectFull`/`detailChildSelectLegacy` (both — ladder must stay consistent); list-mode select untouched.
- [ ] **Step 4: Verify** — new tests PASS + history suites PASS + tsc clean.
- [ ] **Step 5: Commit**

```bash
git add "apps/web/src/app/api/reports/[startupId]/export/route.ts" apps/web/src/app/api/__tests__/reports-export.test.ts apps/web/src/app/api/history/route.ts
git commit -m "feat(reports): per-startup CSV export with ownership gate"
```

**Acceptance:** all gate codes correct; CSV opens with correct Arabic + quoting; history list payload unchanged.

---

### Task 5: Report page + components + print + i18n + entry links

**Files:**
- Create: `apps/web/src/app/[locale]/reports/[startupId]/page.tsx`
- Create: `apps/web/src/app/[locale]/reports/ReportSections.tsx`
- Modify: `apps/web/messages/en.json`, `apps/web/messages/ar.json` (`reports.*`)
- Modify: `apps/web/src/app/[locale]/validate/page.tsx` (entry link), `apps/web/src/app/[locale]/history/page.tsx` (per-row entry link)
- Test: `apps/web/src/app/api/__tests__/reports-page.test.ts` (new — gate/ownership/empty-state/staleness-rule logic at the narrowest testable seam: extract pure `selectReportScorecard(decisions)` + `shapeReportSections(detail)` helpers and unit-test them; server-component render covered by build + manual acceptance).

**Interfaces:**
- Consumes: session client, membership gate (precedent `memories/page.tsx:70` for server-component login redirect); detail dataset incl. `scorecard` (Tasks 1-2, 4's select); `reports.*` keys; existing badge/chip classes (reuse, no new design language).
- Produces: report page with pinned section order (header → memo/verdict → assumptions/evidence with source URLs → experiments/results → scorecard (staleness rule: latest decision with non-null scorecard, date-labeled; else "no scored run yet") → footer (generated-at + grounding summary from `grounding_status`/`quarantined_at`; NO run stats)); print stylesheet (greenfield — hide chrome, light theme, page breaks, RTL check); one `window.print()` button; entry links from validate results + history rows.

- [ ] **Step 1: Write the failing tests** — `selectReportScorecard`: picks latest non-null across mixed decisions (incl. newer null), returns null when none; `shapeReportSections`: empty states for no-memo + no-scorecard, verdict labels from enum only, grounding counts from rows, run stats never selected.
- [ ] **Step 2: Run to verify they fail** — Expected: FAIL (helpers do not exist).
- [ ] **Step 3: Implement** — helpers → page (server component: redirect → ownership → 404) → `ReportSections.tsx` (fresh components; DO NOT import from the client validate page module) → print CSS → `reports.*` keys in both locales → entry links.
- [ ] **Step 4: Verify** — new tests PASS + no-hardcoded-strings suite PASS + tsc clean + `npm.cmd run build` green.
- [ ] **Step 5: Commit**

```bash
git add "apps/web/src/app/[locale]/reports" apps/web/messages/en.json apps/web/messages/ar.json "apps/web/src/app/[locale]/validate/page.tsx" "apps/web/src/app/[locale]/history/page.tsx" apps/web/src/app/api/__tests__/reports-page.test.ts
git commit -m "feat(reports): founder report page with print/PDF export"
```

**Acceptance:** page renders all available sections with correct gates; print clean ar/en; no Arabic literals outside `ar.json`; build green.

---

### Task 6: Full verification + manual acceptance

**Files:** none (verification only; record results in the final summary + commit bodies as needed).

- [ ] **Step 1: Full regression battery** — tsc clean; full Vitest run (workdir `apps/web`); `npm.cmd run build` green. Record commands + results.
- [ ] **Step 2: Manual acceptance** (prod or local with migrated DB): open report from validate + history; print/PDF clean in ar + en (no chrome, sane breaks, RTL correct); download CSV → opens in Excel with correct Arabic, quoting intact; stranger's startup URL → 404; logged-out → login redirect.
- [ ] **Step 3: Prod migration verification** (if Task 1 applied to prod): `select count(*) from public.decisions where scorecard is not null;` — expect 0 until a new Go/Iterate run lands; then one fresh run → row carries the scorecard JSON.

**Acceptance:** battery + build green; manual checklist all pass; results recorded. Plan's §Done satisfied.

---

## Rollout / rollback

- Order: Task 1 migration first (expand-only, zero code dependency), then Tasks 2-3 (independent of each other), Task 4 (needs 1+3), Task 5 (needs 1+2), Task 6 verification. Each task commits independently; any task may ship alone.
- Rollback per layer: code revert = `git revert` (additive only); DB rollback = DOWN comment in the migration file (`drop column if exists scorecard` — NULL-render paths make code safe pre/post rollback); CSV route revert = delete route dir; page revert = delete route dir (entry links 404-safe? No — entry links point at the page; reverting the page while links ship breaks navigation. Ship links IN Task 5 only, revert both together).
- Worst case (migration applied, code reverted): one unused nullable column — zero user-facing change.

## §Done (Definition of Done)

- [ ] Founder opens a per-startup report from validate + history with all four sections (or correct empty states).
- [ ] Print/PDF clean in ar/en; CSV downloads with BOM, quoting, correct gates, correct filename.
- [ ] Scorecard persists on new Go/Iterate runs and renders under the staleness rule; older rows show the empty state.
- [ ] Full battery + tsc + build green with commands + results recorded; manual acceptance recorded.
- [ ] No new tables/dependencies; exactly one migration; no-hardcoded-strings green.
