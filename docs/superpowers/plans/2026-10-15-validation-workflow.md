# Validation Workflow: Stages, Flow & Final Report

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to execute this plan task-by-task. Use superpowers:requesting-code-review after completing each task. Check off each step with `- [ ]` syntax.

## Goal

Make the Validation workflow's 10 stages visible and honest (including skipped phases), and present a complete bilingual learning report with verdict, memo, trace, and follow-up actions when a run reaches `done`.

## Architecture

The existing `SessionPhase` union and SSE `phase` events already drive `PhaseIndicator` live; we add an explicit "skipped" status computed in a pure `lib/validate-phases.ts` helper and fed by a new `phase_skipped` SSE event emitted by `route.ts` at autonomy short-circuits. The results tab already renders report sections; we add the missing final-presentation pieces (verdict/memo anchor ordering, iteration action, export action) on top of the existing `TracePanel`, `AssumptionCard`, and `EvidenceCard` building blocks. No schema changes, no CHECK migration, no happy-path i18n additions beyond one `phases.skipped` label.

## Tech Stack

Next.js App Router (`apps/web`), React 19, TypeScript strict, next-intl (`messages/en.json`, `messages/ar.json`), Tailwind, Vitest (`apps/web/src/lib/__tests__/`), existing `apps/web/src/app/api/agent/route.ts` SSE pipeline.

## Spec

Design of record = the approved draft **"Validation workflow stages + presentation"** (approved by continuation after the brainstorming round; veto anytime). There is no standalone spec file; this draft was recorded in the session conversation and is summarized by the Goal/Architecture sections above. Canonical pipeline architecture (Router/Planner/Executor/Verifier, autonomy L0-L3, tool budget) comes from `.agents/skills/validation-copilot-spec/SKILL.md` (spec v2.3).

## Global Constraints

- Budget guard: max $0.50 per task, max 20 tool calls (`BUDGET.MAX_TOOL_CALLS = 20`, `apps/web/src/lib/utils.ts:386`), 90s hard timeout (`BUDGET.HARD_TIMEOUT_MS = 90_000`); Gemini call 45s, Groq 30s.
- Verifier runs on every producing path and is never skipped; unverified output renders as `unverified`, never silently promoted to `grounded`.
- Untrusted model/search output must pass `toUntrusted(...)` before rendering; never interpolate raw LLM text into markup.
- RLS: no `service_role` in browser code; all DB writes go through service routes with user-scoped policy checks.
- No schema migration; `schema.sql` / `schema-unified.sql` CHECK lists remain untouched.
- Bilingual: every new user-facing string lives in both `messages/en.json` and `messages/ar.json` under `validate.*`.
- prospect_search is research-only; leads data never becomes a claim without evidence.
- All commands run with cwd `apps/web` (repo root has no `package.json`); invoke binaries via `npx`.
- Never start a dev server automatically; `npx next dev` manual-smoke runs happen only on explicit user request.

## Review Focus

Failure modes no task's tests exercise — each pinned to the task that must add the test:

1. **Duplicate/out-of-order `phase_skipped` events** — replayed or duplicated SSE frames must not flip a phase back from `skipped` to `active`. Test pinned to Task 5 (client SSE reducer test with duplicate frame).
2. **Resume (`?startup_id=`) with pre-existing skip set** — a resumed L0 run must restore skipped phases before the first indicator paint. Test pinned to Task 5 (restore-state test).
3. **Short-circuit must record the skip in `trace[]`** so the verifier/trace drawer can explain the absence (today: the verdict-gated `investor_readiness` bypass is the pipeline's only short-circuit — Ruling R4-1 defers the L0/L1 mapping until autonomy wiring actually exists). Test pinned to Task 4 (skip→trace emission source scan).
4. **Export while run is not `done`** (error/interrupted state) — export must be disabled or produce a partial-marked file, never a silently-complete report. Test pinned to Task 7 (guard test).
5. **Iteration reset leaving stale result state** (old `decision`/`marketSizing`/`evidence` bleeding into the next run) — `startOver` must clear every result slot the reset block owns. Test pinned to Task 6 (reset-completeness test).

---

### Task 1: Pure phase-status helper

**Files:**
- Create: `apps/web/src/lib/validate-phases.ts`
- Test: `apps/web/src/lib/__tests__/validate-phases.test.ts`

**Interfaces:**
- Consumes: `SessionPhase` from `@/lib/types` (union at `types.ts:390-403`)
- Produces: `type PhaseStatus = "done" | "active" | "skipped" | "pending"`; `type PipelinePhase = (typeof PIPELINE_PHASES)[number]`; `const PIPELINE_PHASES` (readonly 10-phase tuple); `function computePhaseStatuses(active: SessionPhase, skipped: readonly SessionPhase[]): Record<PipelinePhase, PhaseStatus>`

**Steps:**

- [ ] **Step 1: Write the failing test** — `apps/web/src/lib/__tests__/validate-phases.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { computePhaseStatuses, PIPELINE_PHASES } from "../validate-phases";

describe("PIPELINE_PHASES", () => {
  it("lists all 10 phases in workflow order", () => {
    expect(PIPELINE_PHASES).toHaveLength(10);
    expect(PIPELINE_PHASES[0]).toBe("intake");
    expect(PIPELINE_PHASES[9]).toBe("investor_readiness");
  });
});

describe("computePhaseStatuses", () => {
  it("marks phases before active as done, active as active, rest pending", () => {
    const s = computePhaseStatuses("evidence", []);
    expect(s.intake).toBe("done");
    expect(s.evidence).toBe("active");
    expect(s.investor_readiness).toBe("pending");
  });

  it("reports skipped phases regardless of position", () => {
    const s = computePhaseStatuses("evidence", ["leads", "research"]);
    expect(s.leads).toBe("skipped");
    expect(s.research).toBe("skipped");
    expect(s.mapping).toBe("done");
  });

  it("skipped wins over done for earlier phases", () => {
    const s = computePhaseStatuses("memo", ["research"]);
    expect(s.research).toBe("skipped");
  });

  it("active beats skipped if a phase is both (stale skip frame)", () => {
    const s = computePhaseStatuses("research", ["research"]);
    expect(s.research).toBe("active");
  });

  it("terminal done marks every phase done", () => {
    const s = computePhaseStatuses("done", []);
    expect(s.intake).toBe("done");
    expect(s.investor_readiness).toBe("done");
  });

  it("idle leaves every phase pending", () => {
    const s = computePhaseStatuses("idle", []);
    expect(s.intake).toBe("pending");
    expect(s.evidence).toBe("pending");
  });
});
```

- [ ] **Step 2: Run the test and confirm it fails** — `npx vitest run src/lib/__tests__/validate-phases.test.ts` → fails with `Cannot find module '../validate-phases'`.

- [ ] **Step 3: Implement** — `apps/web/src/lib/validate-phases.ts`:

```ts
import type { SessionPhase } from "./types";

export const PIPELINE_PHASES = [
  "intake", "mapping", "icp_sizing", "research", "experiment",
  "leads", "evidence", "verifying", "memo", "investor_readiness",
] as const satisfies readonly SessionPhase[];

export type PipelinePhase = (typeof PIPELINE_PHASES)[number];
export type PhaseStatus = "done" | "active" | "skipped" | "pending";

export function computePhaseStatuses(
  active: SessionPhase,
  skipped: readonly SessionPhase[],
): Record<PipelinePhase, PhaseStatus> {
  const skipSet = new Set(skipped);
  const activeIdx = PIPELINE_PHASES.indexOf(active as PipelinePhase);
  const out = {} as Record<PipelinePhase, PhaseStatus>;
  PIPELINE_PHASES.forEach((phase, i) => {
    if (phase === active) out[phase] = "active";
    else if (skipSet.has(phase)) out[phase] = "skipped";
    else if (activeIdx === -1 && (active === "done" || active === "error"))
      out[phase] = "done";
    else if (activeIdx >= 0 && i < activeIdx) out[phase] = "done";
    else out[phase] = "pending";
  });
  return out;
}
```

Semantics: `idle` (no matching pipeline phase) → every phase `pending`; terminal `done`/`error` → every phase `done`; skipped wins over done, active wins over skipped. The PhaseIndicator's `phases` array (shape `{ id: SessionPhase, ... }` at `page.tsx:73-84`) only supplies display order — the helper is index-based on `PIPELINE_PHASES`, which must match that order.

- [ ] **Step 4: Run the test and confirm it passes** — `npx vitest run src/lib/__tests__/validate-phases.test.ts` → all 7 pass.

- [ ] **Step 5: Commit** — `git add apps/web/src/lib/validate-phases.ts apps/web/src/lib/__tests__/validate-phases.test.ts && git commit -m "feat(validate): pure phase-status helper with skipped state"`

---

### Task 2: PhaseIndicator renders skipped phases

**Files:**
- Modify: `apps/web/src/app/[locale]/validate/page.tsx` (PhaseIndicator at `:71-112`, state block at `:907-940`, PhaseIndicator call site)

**Interfaces:**
- Consumes: `computePhaseStatuses`, `PhaseStatus`, `PipelinePhase` from Task 1
- Produces: page state `const [skippedPhases, setSkippedPhases] = useState<SessionPhase[]>([])`; PhaseIndicator accepts `skippedPhases?: readonly SessionPhase[]`; renders `skipped` with `text-amber-400/70` + strike-through label; status badge text from `tVal("phases.skipped")`

**Steps:**

- [ ] **Step 1: Modify PhaseIndicator** — in `page.tsx` `:71-112`, import from `@/lib/validate-phases` and replace the inline done/active/pending classification with the helper result:

```tsx
function PhaseIndicator({ phase, skippedPhases }: { phase: SessionPhase; skippedPhases?: readonly SessionPhase[] }) {
  const statuses = computePhaseStatuses(phase, skippedPhases ?? []);
  // per phase p in phases:
  // const status: PhaseStatus | undefined = (p.id as string) in statuses
  //   ? statuses[p.id as PipelinePhase] : "pending";
  // status === "done"    -> "text-green-400"
  // status === "active"  -> "bg-brand-500/20 text-brand-400 border border-brand-500/30"
  // status === "skipped" -> "text-amber-400/70 line-through decoration-amber-500/50"
  // status === "pending" -> "text-slate-500"
  // under the label when skipped: <span className="text-[10px]">{tVal("phases.skipped")}</span>
```

(The `p.id as PipelinePhase` guard handles non-pipeline ids like `idle`/`error`/`done` that may appear in the `phases` prop shape — treat them as `pending` from the helper's perspective.)

- [ ] **Step 2: Declare state and pass the prop** — add `const [skippedPhases, setSkippedPhases] = useState<SessionPhase[]>([]);` next to the `phase` state at `:928`, and pass `skippedPhases={skippedPhases}` at the PhaseIndicator call site inside `ValidateDashboard`. (Task 5 only adds the switch case / reset / resume mutations of this state — it no longer declares it.)

- [ ] **Step 3: Verify types** — `npx tsc --noEmit` → no errors. Vitest runs with `environment: "node"`, so there is no component test here; visual behavior is verified by Task 9's manual smoke.

- [ ] **Step 4: Commit** — `git add apps/web/src/app/[locale]/validate/page.tsx && git commit -m "feat(validate): PhaseIndicator renders skipped phases"`

---

### Task 3: i18n skipped label (en + ar)

**Files:**
- Modify: `apps/web/messages/en.json` (`validate.phases` block at `:475`)
- Modify: `apps/web/messages/ar.json` (`validate.phases` block at `:475`)

**Interfaces:**
- Consumes: existing `validate.phases.*` key set (10 keys)
- Produces: `validate.phases.skipped` in both locales ("Skipped for this run" / "متخطّى في هذه الجولة"); the parity test stays scoped to `validate.phases` — later tasks that add `validate.results` keys extend it with a matching results-block parity assertion (see Tasks 6/7).

**Steps:**

- [ ] **Step 1: Write the failing test** — `apps/web/src/lib/__tests__/i18n-parity.test.ts` (create if absent; follow the pattern of any existing parity test in `lib/__tests__/`, otherwise use this shape):

```ts
import { describe, it, expect } from "vitest";
import en from "../../../messages/en.json";
import ar from "../../../messages/ar.json";

const enP = (en as { validate: { phases: Record<string, string> } }).validate.phases;
const arP = (ar as { validate: { phases: Record<string, string> } }).validate.phases;

describe("validate.phases parity", () => {
  it("has identical key sets", () => {
    expect(Object.keys(arP).sort()).toEqual(Object.keys(enP).sort());
  });
  it("has the skipped label", () => {
    expect(enP.skipped).toBe("Skipped for this run");
    expect(arP.skipped).toBe("متخطّى في هذه الجولة");
  });
});
```

- [ ] **Step 2: Run and confirm failure** — `npx vitest run src/lib/__tests__/i18n-parity.test.ts` → fails on missing `skipped`.

- [ ] **Step 3: Add keys** — `"skipped": "Skipped for this run"` inside `validate.phases` in `en.json`; `"skipped": "متخطّى في هذه الجولة"` in `ar.json`.

- [ ] **Step 4: Run and confirm pass** — `npx vitest run src/lib/__tests__/i18n-parity.test.ts` → passes.

- [ ] **Step 5: Commit** — `git add apps/web/messages/en.json apps/web/messages/ar.json apps/web/src/lib/__tests__/i18n-parity.test.ts && git commit -m "feat(validate): bilingual skipped-phase label"`

---

### Task 4: Server emits `phase_skipped` at real short-circuits

**Files:**
- Modify: `apps/web/src/app/api/agent/route.ts` (verdict-gated `investor_readiness` bypass — locate via grep `shouldRunInvestorReadiness`; it is today the ONLY short-circuit in the pipeline: no autonomy wiring exists yet, `AutonomyLevel` at `types.ts:96` is referenced nowhere)
- Test: `apps/web/src/lib/__tests__/skip-emit.test.ts` (source-scan, same style as Task 8's `report-order.test.ts`)

**Interfaces:**
- Consumes: the `shouldRunInvestorReadiness` gate in `route.ts`; the sibling `send(...)`/`trace.push(...)` conventions used for `phase` events
- Produces: SSE frame `{ type: "phase_skipped", phase: SessionPhase }` + trace frame `event_type: "phase_skipped"`, `detail: { phase }` emitted at every real short-circuit. TODAY the only short-circuit is the verdict-gated `investor_readiness` bypass; when autonomy L0/L1 wiring lands later (spec v2.3), the same frame contract is reused — no speculative autonomy helper is created now (Ruling R4-1).
- Task 5 consumer contract unchanged: `{ type: "phase_skipped", phase }` (singular field).

**Steps:**

- [ ] **Step 1: Write the failing test** — `apps/web/src/lib/__tests__/skip-emit.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const src = readFileSync(
  new URL("../../app/api/agent/route.ts", import.meta.url), "utf8");

describe("phase_skipped emission (review focus 3)", () => {
  it("emits frames in the investor_readiness bypass region", () => {
    const gate = src.indexOf("shouldRunInvestorReadiness");
    expect(gate).toBeGreaterThan(0);
    const region = src.slice(gate, gate + 4000);
    expect(region).toContain('type: "phase_skipped"');
    expect(region).toContain('event_type: "phase_skipped"');
    expect(region).toContain('phase: "investor_readiness"');
  });
});
```

- [ ] **Step 2: Run and confirm failure** — `npx vitest run src/lib/__tests__/skip-emit.test.ts` → fails: `route.ts` has no `phase_skipped` today.

- [ ] **Step 3: Implement** — in `route.ts`, at the bypass branch where `shouldRunInvestorReadiness` resolves to false (the run skips `investor_readiness`), emit adjacent to the sibling `phase` event conventions:

```ts
send({ type: "phase_skipped", phase: "investor_readiness" });
trace.push({ ...baseTraceFields, event_type: "phase_skipped", detail: { phase: "investor_readiness" } });
```

Use the real local names for `send`/`trace`/the `baseTraceFields`-equivalent spread found by reading the surrounding block; keep field names and ordering identical to sibling events. If execution reveals another present-day short-circuit that silently drops a pipeline phase, emit the same frame pair there too.

- [ ] **Step 4: Run tests and confirm pass** — `npx vitest run src/lib/__tests__/skip-emit.test.ts` → passes; full `npx vitest run` → no regressions; `npx tsc --noEmit` → clean.

- [ ] **Step 5: Commit** — `git add apps/web/src/app/api/agent/route.ts apps/web/src/lib/__tests__/skip-emit.test.ts && git commit -m "feat(validate): emit phase_skipped at the investor_readiness short-circuit"`

---

### Task 5: Client handles `phase_skipped` (live + resume)

**Files:**
- Modify: `apps/web/src/app/[locale]/validate/page.tsx` (event switch at `:1185+`, state at `:928`, reset at `:1062-1084`)
- Test: `apps/web/src/lib/validate-skips.ts` + `apps/web/src/lib/__tests__/validate-skips.test.ts`

**Interfaces:**
- Consumes: `phase_skipped` frame `{ type: "phase_skipped", phase: SessionPhase }` from Task 4; `SessionState.trace[]`
- Produces: `function mergeSkips(prev: readonly SessionPhase[], incoming: SessionPhase | undefined): SessionPhase[]` (dedupe, never remove); event-switch case, reset line, and resume rebuild that mutate the `skippedPhases` state already declared and passed to PhaseIndicator in Task 2 Step 2.

**Steps:**

- [ ] **Step 1: Write the failing test** — `apps/web/src/lib/__tests__/validate-skips.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { mergeSkips } from "../validate-skips";

describe("mergeSkips", () => {
  it("appends a new skip", () => {
    expect(mergeSkips([], "leads")).toEqual(["leads"]);
  });
  it("deduplicates replayed frames", () => {
    expect(mergeSkips(["leads"], "leads")).toEqual(["leads"]);
  });
  it("ignores undefined frame payload", () => {
    expect(mergeSkips(["research"], undefined)).toEqual(["research"]);
  });
});
```

- [ ] **Step 2: Run and confirm failure** — `npx vitest run src/lib/__tests__/validate-skips.test.ts` → module not found.

- [ ] **Step 3: Implement** — `apps/web/src/lib/validate-skips.ts`:

```ts
import type { SessionPhase } from "./types";

export function mergeSkips(
  prev: readonly SessionPhase[],
  incoming: SessionPhase | undefined,
): SessionPhase[] {
  if (!incoming) return [...prev];
  return prev.includes(incoming) ? [...prev] : [...prev, incoming];
}
```

- [ ] **Step 4: Wire in page.tsx** — the `skippedPhases` state already exists from Task 2 Step 2. Add to the event switch next to `phase` handling at `:1186-1189`:

```ts
case "phase_skipped":
  setSkippedPhases((prev) => mergeSkips(prev, data.phase as SessionPhase));
  break;
```

Add `setSkippedPhases([])` to the `runAgent` reset block `:1062-1084`. In the `?startup_id=` resume loader (`:700-780`), after `trace` is restored, rebuild skips: `setSkippedPhases(loadedTrace.filter(t => t.event_type === "phase_skipped").map(t => t.detail.phase))` — read the exact restore block first and use its actual field names for `detail`.

- [ ] **Step 5: Run the Review-Focus tests** — add duplicate-frame and resume cases to `validate-skips.test.ts` (Review Focus 1 & 2):

```ts
it("replayed frame keeps single entry (review focus 1)", () => {
  expect(mergeSkips(mergeSkips([], "leads"), "leads")).toEqual(["leads"]);
});
it("resume rebuild order is stable (review focus 2)", () => {
  const trace = [{ phase: "research" }, { phase: "leads" }, { phase: "research" }];
  const restored = trace.reduce<import("../types").SessionPhase[]>(
    (acc, t) => mergeSkips(acc, t.phase as import("../types").SessionPhase), []);
  expect(restored).toEqual(["research", "leads"]);
});
```

Then `npx vitest run` → all pass.

- [ ] **Step 6: Commit** — `git add apps/web/src/lib/validate-skips.ts apps/web/src/lib/__tests__/validate-skips.test.ts apps/web/src/app/[locale]/validate/page.tsx && git commit -m "feat(validate): client tracks skipped phases from SSE and resume"`

---

### Task 6: Iteration action (start over, preserve idea)

**Files:**
- Modify: `apps/web/src/app/[locale]/validate/page.tsx` (results-tab done region `:1471+`; reset block `:1309`)
- Test: `apps/web/src/lib/validate-reset.ts` + `apps/web/src/lib/__tests__/validate-reset.test.ts`

**Interfaces:**
- Consumes: existing reset function at `page.tsx:1309` (read it first — it is the source of truth for which slots exist)
- Produces: `INITIAL_RESULT_KEYS: readonly string[]` — sorted list of every result slot the reset must clear (the test asserts list equality, making the reset's completeness checkable).

**Steps:**

- [ ] **Step 1: Write the failing test** — `apps/web/src/lib/__tests__/validate-reset.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { INITIAL_RESULT_KEYS } from "../validate-reset";

describe("INITIAL_RESULT_KEYS (review focus 5)", () => {
  it("lists exactly the 13 slots the reset must clear, sorted", () => {
    expect([...INITIAL_RESULT_KEYS].sort()).toEqual([
      "assumptions", "competitors", "decision", "evidence", "experiment",
      "icpProfile", "investorScorecard", "marketSizing", "runIdea",
      "skippedPhases", "stats", "startup", "trace",
    ]);
  });
});
```

- [ ] **Step 2: Run and confirm failure** — `npx vitest run src/lib/__tests__/validate-reset.test.ts` → module not found.

- [ ] **Step 3: Implement** — `apps/web/src/lib/validate-reset.ts` exporting `INITIAL_RESULT_KEYS` with the 13 keys above; then extend the reset at `page.tsx:1309` until every key in `INITIAL_RESULT_KEYS` has a `setX(null/[])` call (grep each setter to confirm).

- [ ] **Step 4: Add the UI action** — in the `phase === "done"` report footer (after the memo/scorecard blocks — locate by `tVal("results.memoTitle")` / `"scoreTitle"` hits), add:

```tsx
<button
  onClick={() => { resetAll(); setIdea(runIdea); setPhase("idle"); }}
  className="glass px-4 py-2 rounded-lg text-sm text-slate-300 hover:text-slate-100 transition-all"
>
  {tVal("results.startIteration")}
</button>
```

`runIdea` holds the submitted idea: add `const [runIdea, setRunIdea] = useState("")`, set inside `runAgent` alongside `setPhase("intake")` at `:1083`. `resetAll()` and `setIdea(...)` are stand-ins — read the reset function at `page.tsx:1309` and the idea-input state at execution time and use their actual names.

- [ ] **Step 5: Add i18n key** — `"startIteration": "Start next iteration"` (en) / `"ابدأ جولة تالية"` (ar) inside `validate.results`; then extend `i18n-parity.test.ts` with a `validate.results` block-parity assertion (en/ar key sets identical + both exact strings) and re-run `npx vitest run src/lib/__tests__/i18n-parity.test.ts`.

- [ ] **Step 6: Run tests and confirm pass** — `npx vitest run` → all pass.

- [ ] **Step 7: Commit** — `git add apps/web/src/app/[locale]/validate/page.tsx apps/web/src/lib/validate-reset.ts apps/web/src/lib/__tests__/validate-reset.test.ts apps/web/messages/en.json apps/web/messages/ar.json && git commit -m "feat(validate): start-iteration action with complete state reset"`

---

### Task 7: Export action (guarded by `done`)

**Files:**
- Create: `apps/web/src/lib/export-report.ts`
- Modify: `apps/web/src/app/[locale]/validate/page.tsx` (done report footer, same row as Task 6 button)
- Test: `apps/web/src/lib/__tests__/export-report.test.ts`

**Interfaces:**
- Consumes: `startup`, `decision`, `assumptions`, `evidence`, `trace` state; existing `tVal` strings
- Produces: `function buildReportMarkdown(input: ReportInput): string` (pure, testable); `function canExport(phase: SessionPhase): boolean` → `phase === "done"` (Review Focus 4).

**Steps:**

- [ ] **Step 1: Write the failing test** — `apps/web/src/lib/__tests__/export-report.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { buildReportMarkdown, canExport } from "../export-report";

describe("canExport (review focus 4)", () => {
  it("only done runs export", () => {
    expect(canExport("done")).toBe(true);
    expect(canExport("error")).toBe(false);
    expect(canExport("verifying")).toBe(false);
  });
});

describe("buildReportMarkdown", () => {
  it("includes verdict and evidence sections, wraps untrusted fields", () => {
    const md = buildReportMarkdown({
      name: "Acme", oneLiner: "<script>x</script>",
      verdict: "test_more", assumptions: [], evidence: [], trace: [],
    });
    expect(md).toContain("# Acme");
    expect(md).toContain("test_more");
    expect(md).not.toContain("<script>");
  });
});
```

- [ ] **Step 2: Run and confirm failure** — `npx vitest run src/lib/__tests__/export-report.test.ts` → module not found.

- [ ] **Step 3: Implement** — `apps/web/src/lib/export-report.ts`:

```ts
import type { SessionPhase } from "./types";

export function canExport(phase: SessionPhase): boolean {
  return phase === "done";
}

export interface ReportInput {
  name: string;
  oneLiner: string;
  verdict: string;
  assumptions: readonly { question?: string; status?: string }[];
  evidence: readonly { claim?: string; grounding_status?: string }[];
  trace: readonly { event_type?: string }[];
}

export function buildReportMarkdown(input: ReportInput): string {
  const lines = [
    `# ${input.name}`,
    "",
    input.oneLiner.replace(/</g, "&lt;"),
    "",
    `## Verdict: ${input.verdict}`,
    "",
    "## Assumptions",
    ...input.assumptions.map((a) => `- [${a.status ?? "?"}] ${a.question ?? ""}`),
    "",
    "## Evidence",
    ...input.evidence.map((e) => `- (${e.grounding_status ?? "unverified"}) ${e.claim ?? ""}`),
    "",
    `## Trace: ${input.trace.length} events`,
  ];
  return lines.join("\n");
}
```

- [ ] **Step 4: Wire the button** — next to the Task 6 button, guarded:

```tsx
{canExport(phase) && (
  <button
    onClick={() => {
      const md = buildReportMarkdown({ name: startup?.name ?? "", oneLiner: startup?.one_liner ?? "", verdict: decision?.verdict ?? "unknown", assumptions, evidence, trace });
      const url = URL.createObjectURL(new Blob([md], { type: "text/markdown" }));
      const a = document.createElement("a");
      a.href = url; a.download = "validation-report.md"; a.click();
      URL.revokeObjectURL(url);
    }}
    className="glass px-4 py-2 rounded-lg text-sm text-slate-300 hover:text-slate-100 transition-all"
  >
    {tVal("results.export")}
  </button>
)}
```

Add `"export": "Export report"` (en) / `"تصدير التقرير"` (ar) to `validate.results`; extend the `i18n-parity.test.ts` `validate.results` block-parity assertion to include `export` (T6 added the block), re-run `npx vitest run src/lib/__tests__/i18n-parity.test.ts`.

- [ ] **Step 5: Run tests and confirm pass** — `npx vitest run` → all pass.

- [ ] **Step 6: Commit** — `git add apps/web/src/lib/export-report.ts apps/web/src/lib/__tests__/export-report.test.ts apps/web/src/app/[locale]/validate/page.tsx apps/web/messages/en.json apps/web/messages/ar.json && git commit -m "feat(validate): guarded markdown report export"`

---

### Task 8: Final report anchor ordering

**Files:**
- Modify: `apps/web/src/app/[locale]/validate/page.tsx` (done-report region `:1471-1892`)
- Test: `apps/web/src/lib/__tests__/report-order.test.ts`

**Interfaces:**
- Consumes: existing sections — verdict banner (`getVerdictColor` usage), assumption map `:1675-1693`, Secondary Evidence `:1695-1723`, memo (`tVal("results.memoTitle")`), scorecard (`tVal("results.scoreTitle")`), `TracePanel` (trace tab)
- Produces: render order in the results tab = verdict banner → learning report (assumptionMap → evidence → experiment → verification) → decision memo → investor scorecard → actions row (Task 6/7 buttons).

**Steps:**

- [ ] **Step 1: Write the failing test** — `apps/web/src/lib/__tests__/report-order.test.ts` (source-order scan, same style as existing `reporting.test.ts` regex checks):

```ts
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const src = readFileSync(
  new URL("../../app/[locale]/validate/page.tsx", import.meta.url), "utf8");

describe("done report ordering", () => {
  it("memo renders before scorecard, actions render last (review focus order)", () => {
    const memo = src.indexOf('tVal("results.memoTitle")');
    const score = src.indexOf('tVal("results.scoreTitle")');
    const exportBtn = src.indexOf("buildReportMarkdown");
    expect(memo).toBeGreaterThan(0);
    expect(score).toBeGreaterThan(memo);
    expect(exportBtn).toBeGreaterThan(score);
  });
  it("verdict banner precedes memo", () => {
    const verdict = src.indexOf("getVerdictColor");
    const memo = src.indexOf('tVal("results.memoTitle")');
    expect(verdict).toBeGreaterThan(0);
    expect(verdict).toBeLessThan(memo);
  });
});
```

- [ ] **Step 2: Run and confirm failure** — `npx vitest run src/lib/__tests__/report-order.test.ts` → fails if current JSX order differs (verdict/scorecard/actions placement is unverified — the failure output tells us the actual order).

- [ ] **Step 3: Reorder JSX in the done region** — move blocks so the order matches; do not change any block's internals.

- [ ] **Step 4: Run tests and confirm pass** — `npx vitest run src/lib/__tests__/report-order.test.ts` and full `npx vitest run` → all pass.

- [ ] **Step 5: Commit** — `git add apps/web/src/app/[locale]/validate/page.tsx apps/web/src/lib/__tests__/report-order.test.ts && git commit -m "feat(validate): final report section ordering"`

---

### Task 9: Full verification

**Files:** none (verification only)

**Steps:**

- [ ] **Step 1: Full test suite** — `npx vitest run` → all green.

- [ ] **Step 2: Type check** — `npx tsc --noEmit` → no errors.

- [ ] **Step 3: Lint** — `npx next lint` → no new errors.

- [ ] **Step 4: Manual smoke** — run `npx next dev` only when the user explicitly approves a live run (never auto-start; see Global Constraints), open `/en/validate`, submit an L0 idea, confirm: PhaseIndicator shows research/leads/investor_readiness as `skipped`, results tab shows verdict → memo → scorecard → actions, export downloads `validation-report.md`, "Start next iteration" clears results and returns to intake with the idea preserved; repeat in `/ar/validate` for the Arabic labels.

- [ ] **Step 5: Commit any fixes** — `git add -A && git commit -m "fix(validate): verification fixes"`
