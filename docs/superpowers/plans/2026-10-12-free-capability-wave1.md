# Free-Capability Wave 1 — Market Data + Competitor Teardown Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship Wave 1 of the free-capability expansion — World Bank market-data tool with grounded evidence rows, market-sizing + competitor-teardown SSE cards, 5 new deterministic stats ops, and the 15→20 budget amendment — without touching RLS, HERMAS structure, or adding paid keys.

**Architecture:** Deterministic tool modules in `packages/tools/` wired as inline calls inside the existing `runMarketResearchSkill` (no tool registry exists). New grounded evidence rows are prepended (unshift) to `allResults` so they occupy the first slots of the synthesis `slice(0,12)` and UI `slice(0,8)` caps. Synthesis outputs `market_sizing` and `competitors` reach the client as new top-level `done`-event SSE fields (same reverse-trace extraction pattern already used for `market_sizing` at route.ts:2514-2516), rendered by two new server-safe cards. One migration widens the `evidence.source_type` CHECK constraint (the only schema change allowed by spec §3.5).

**Tech Stack:** Next.js (App Router, RSC-safe components), TypeScript, vitest (source-assertion + unit tests), Supabase Postgres (one CHECK-widening migration), next-intl (en+ar parity enforced by `i18n-keys.test.ts`), World Bank Indicators API (no auth), FRED API (optional free `FRED_API_KEY`).

**Spec:** `docs/superpowers/specs/2026-10-11-free-capability-expansion-design.md` (v5, SAFE-TO-PLAN). The plan argues from the spec — executors read both. Wave 2/3 are OUT of scope here (strictly sequential per spec §10; Waves 2-3 get their own plans after Wave 1 merges).

## Global Constraints

- Verifier never skipped; input stays `plannerSummary + groundedEvidence`; verifier code untouched (spec §3.1).
- All arithmetic reaching the user goes through `stats` — LLM never multiplies/subtracts in free text (spec §3.2).
- Every factual claim carries a source URL or is labeled `insufficient evidence`; never fabricate numbers (spec §3.3, fetch_page rule).
- Budget: $0.50 / **20** tool calls / 90s per task (spec §3.4 amendment; Wave 1 max research calls = 5).
- RLS untouched; **exactly one migration allowed** for Wave 1: CHECK-constraint widening on `evidence.source_type` (spec §3.5). No new tables, no new columns.
- New UI strings: i18n en + ar, latin digits, keys added to BOTH `apps/web/messages/en.json` and `ar.json` (parity enforced by `i18n-keys.test.ts`).
- UNTRUSTED wrap (`toUntrusted`) for any fetched/rendered external content (spec §3.7).
- `evidence.strength` for all new secondary rows pinned to `'opinion'` (DB CHECK at schema-unified.sql:110; spec §5.1).
- Test locations: `apps/web/src/lib/__tests__/**/*.test.ts` or `apps/web/src/app/api/**/*.test.ts` (vitest.config.ts:7). Per-task gates from `apps/web`: `npm run lint`, `npm run typecheck`, `npm run test:ci`.
- No paid API keys; FRED is optional and degrades silently when `FRED_API_KEY` is absent.

## Review Focus

Five failure modes most likely to bite (each pinned to the task that owns the code):

1. **Silent whole-batch evidence drop** — if the CHECK migration misses a schema copy, or the insert site stays uncaptured, every evidence row (not just new ones) vanishes from persistence while SSE still renders. → Task 2 pins migration + both schema copies + insert error capture.
2. **429 budget abort mid-run** — if `toolCalls += 5` / search-cost count is wrong after wiring market_data, runs die at the memo gate. → Task 5 pins `toolCalls += 5` and `4 * extractUsageCost`.
3. **market_data rows invisible** — if rows are appended instead of prepended, they fall past the synthesis `slice(0,12)` and UI `slice(0,8)` caps; AC1 fails silently. → Task 5 pins `unshift`.
4. **Fabricated numbers** — if World Bank `null` values aren't skipped or API errors return partial fake rows, the verifier's grounded set contains invented figures. → Task 4 unit tests pin null-skip + fail-soft empty.
5. **i18n parity break** — new keys in only one locale file fail `i18n-keys.test.ts` and block the whole suite. → Tasks 5-6 add keys to BOTH files and run `test:ci`.

---

### Task 1: Budget amendment 15→20 (spec §3.4 a-f)

**Files:**
- Modify: `apps/web/src/lib/utils.ts:377` (`MAX_TOOL_CALLS: 15` → `20`)
- Modify: `apps/web/src/app/api/__tests__/budget-metering.test.ts:18-21`
- Modify: `.agents/skills/validation-copilot-spec/SKILL.md:48`
- Modify: `apps/web/src/app/[locale]/validate/page.tsx:1066` (`max: 15` → `20`)
- Modify: `README.md` executor table row ("Max **$0.50 / task, 15 tool calls, 90s timeout**" → 20)

**Interfaces:**
- Consumes: none.
- Produces: `BUDGET.MAX_TOOL_CALLS === 20` — Tasks 5-7 rely on the raised ceiling (market_data adds a 15th call which would 429-abort under the old constant at the memo gate).

- [ ] **Step 1: Update the failing guard test first (RED)**

In `apps/web/src/app/api/__tests__/budget-metering.test.ts`, replace the budget test body:

```ts
test("budget exceeded mid-loop blocks", () => {
  expect(isBudgetExceeded(0.51, 0)).toBe(true);
  expect(isBudgetExceeded(0, 20)).toBe(true);
  expect(isBudgetExceeded(0, 15)).toBe(false); // 15 is now legal headroom
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run (from `apps/web`): `npm run test:ci -- budget-metering`
Expected: FAIL — `isBudgetExceeded(0, 20)` returns `false` while `MAX_TOOL_CALLS` is still 15.

- [ ] **Step 3: Raise the constant and fix the four display/doc sites**

In `apps/web/src/lib/utils.ts` locate `BUDGET` and change:

```ts
MAX_TOOL_CALLS: 20,
```

In `apps/web/src/app/[locale]/validate/page.tsx:1066` change the header interpolation:

```tsx
{tVal("header.callsUsed", { used: stats.tool_calls, max: 20 })}
```

In `.agents/skills/validation-copilot-spec/SKILL.md:48` change:

```md
- Budget guard: max $0.50 per task, max 20 tool calls, 90s hard timeout
```

In `README.md` executor table cell change `15 tool calls` → `20 tool calls` (keep `$0.50 / task` and `90s timeout` unchanged).

- [ ] **Step 4: Run the test and full gates to verify they pass**

Run (from `apps/web`): `npm run test:ci -- budget-metering && npm run typecheck`
Expected: PASS — guard test flips green; no type errors (the constant is a plain number literal).

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/lib/utils.ts apps/web/src/app/api/__tests__/budget-metering.test.ts apps/web/src/app/[locale]/validate/page.tsx .agents/skills/validation-copilot-spec/SKILL.md README.md
git commit -m "feat(budget): raise MAX_TOOL_CALLS 15→20 (spec §3.4) with guard test, UI display, SKILL.md + README sync"
```

---

### Task 2: SourceType union + DB CHECK widening + insert hardening (spec §5.0)

**Files:**
- Create: `supabase/migrations/20261012000000_widen_evidence_source_type.sql`
- Modify: `packages/db/schema-unified.sql:107`
- Modify: `packages/db/schema.sql:46-47` (superseded copy — keep consistent)
- Modify: `apps/web/src/lib/types.ts:77`
- Modify: `apps/web/src/app/api/agent/route.ts:2695-2703` (insert error capture)
- Modify: `apps/web/src/lib/research-label.ts` (export grounded-type helper; fix filter at :16)
- Modify: `apps/web/src/app/[locale]/validate/page.tsx:1402` (grounded-count filter)
- Test: `apps/web/src/app/api/__tests__/source-type-widening.test.ts` (new)

**Interfaces:**
- Consumes: none.
- Produces: widened `SourceType` union (`"world_bank" | "fred" | "google_trends" | "wikipedia"` added); `isGroundedSourceType(st)` exported from `research-label.ts` (client-safe) — Tasks 5-6 construct evidence rows with the new `source_type` values and rely on this union + DB check accepting them; insert site pushes `persist_warning` trace on failure instead of swallowing.

- [ ] **Step 1: Write the failing tests**

Create `apps/web/src/app/api/__tests__/source-type-widening.test.ts`:

```ts
import { describe, test, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describeResearchCoverage, isGroundedSourceType } from "@/lib/research-label";

const root = join(__dirname, "..", "..", "..", "..", "..");

describe("source_type CHECK widening (spec §5.0)", () => {
  const migration = readFileSync(
    join(root, "supabase", "migrations", "20261012000000_widen_evidence_source_type.sql"),
    "utf8"
  );
  const schemaUnified = readFileSync(
    join(root, "packages", "db", "schema-unified.sql"),
    "utf8"
  );
  const routeSrc = readFileSync(
    join(__dirname, "..", "agent", "route.ts"),
    "utf8"
  );

  test("migration drops old constraint and re-adds with 4 new values", () => {
    expect(migration).toMatch(/drop constraint if exists evidence_source_type_check/);
    for (const v of ["world_bank", "fred", "google_trends", "wikipedia"]) {
      expect(migration).toContain(`'${v}'`);
    }
    expect(migration).toMatch(/check \(source_type in \(/i);
  });

  test("schema-unified.sql source of truth carries the same widened list", () => {
    const line = schemaUnified.split("\n").find((l) => l.includes("source_type text check"));
    expect(line).toBeDefined();
    for (const v of ["world_bank", "fred", "google_trends", "wikipedia"]) {
      expect(line).toContain(`'${v}'`);
    }
  });

  test("insert site captures the error and pushes persist_warning", () => {
    expect(routeSrc).toMatch(/evidenceInsertError/);
    expect(routeSrc).toMatch(/evidence insert failed/);
  });
});

describe("grounded source_type counts (spec §5.0)", () => {
  test("isGroundedSourceType accepts new tool-backed types", () => {
    expect(isGroundedSourceType("web_search")).toBe(true);
    expect(isGroundedSourceType("world_bank")).toBe(true);
    expect(isGroundedSourceType("google_trends")).toBe(true);
    expect(isGroundedSourceType(null)).toBe(false);
    expect(isGroundedSourceType(undefined)).toBe(false);
  });

  test("describeResearchCoverage counts a world_bank row with URL as grounded", () => {
    const label = describeResearchCoverage([
      { source_type: "world_bank", source_url: "https://api.worldbank.org/v2/x" },
      { source_type: "world_bank", source_url: "https://api.worldbank.org/v2/y" },
    ]);
    expect(label).toContain("2 grounded claims");
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run (from `apps/web`): `npm run test:ci -- source-type-widening`
Expected: FAIL — migration file missing; `isGroundedSourceType` not exported; `evidenceInsertError` absent from route.ts.

- [ ] **Step 3: Widen the TS union**

In `apps/web/src/lib/types.ts:77` replace:

```ts
export type SourceType =
  | "web_search"
  | "interview"
  | "survey"
  | "preorder"
  | "usage_data"
  | "world_bank"
  | "fred"
  | "google_trends"
  | "wikipedia";
```

- [ ] **Step 4: Write the migration**

Create `supabase/migrations/20261012000000_widen_evidence_source_type.sql`:

```sql
-- Widen evidence.source_type CHECK for free-tier data sources added by the
-- free-capability expansion (spec §5.0: world_bank/fred/google_trends/wikipedia).
-- Constraint-list relaxation only — no new tables, no new columns, RLS untouched.
-- Without this, the multi-row evidence insert silently drops the ENTIRE batch
-- (Supabase client does not throw; route.ts captures the error as of this migration).
alter table public.evidence drop constraint if exists evidence_source_type_check;
alter table public.evidence add constraint evidence_source_type_check
  check (source_type in (
    'web_search','interview','survey','preorder','usage_data',
    'world_bank','fred','google_trends','wikipedia'
  ));
```

- [ ] **Step 5: Sync both in-repo schema copies**

In `packages/db/schema-unified.sql:107` replace the check line with:

```sql
  source_type text check (source_type in ('web_search','interview','survey','preorder','usage_data','world_bank','fred','google_trends','wikipedia')),
```

In `packages/db/schema.sql` locate the same `source_type` check (≈ lines 46-47) and apply the identical widened list (keep the superseded copy consistent; do not delete it).

- [ ] **Step 6: Harden the evidence insert**

In `apps/web/src/app/api/agent/route.ts` replace the insert block (≈2695-2703):

```ts
            const { error: evidenceInsertError } = await supabase.from("evidence").insert(
              allEvidence.map((e) => ({
                id: e.id, startup_id: startup.id, workspace_id: workspaceId || null,
                assumption_id: e.assumption_id ?? null, evidence_type: e.evidence_type,
                source_type: e.source_type ?? null, source_url: e.source_url ?? null,
                grounding_status: isGroundedEvidence(e) ? "grounded" : "unverified",
                claim: e.claim, strength: e.strength, sample_size: e.sample_size ?? null,
              }))
            );
            if (evidenceInsertError) {
              trace.push(makeTrace("executor", "error", { persist_warning: `evidence insert failed: ${evidenceInsertError.message}` }));
            }
```

- [ ] **Step 7: Export the grounded-type helper and fix both filters**

In `apps/web/src/lib/research-label.ts` replace the whole file:

```ts
// Honest research header labels (client-safe: no server-only imports).
// Grounded = source_type came from a tool that returns real URLs:
// web_search (grounded_search) plus the deterministic free-tier sources
// added by the capability expansion (spec §5.0). Anything else is
// unverified model synthesis, however plausible it reads.
const GROUNDED_SOURCE_TYPES = new Set([
  "web_search", "interview", "survey", "preorder", "usage_data",
  "world_bank", "fred", "google_trends", "wikipedia",
]);

export function isGroundedSourceType(sourceType: string | null | undefined): boolean {
  return !!sourceType && GROUNDED_SOURCE_TYPES.has(sourceType);
}

interface ResearchItem {
  source_type?: string | null;
  source_url?: string | null;
}

export function describeResearchCoverage(items: ResearchItem[]): string {
  if (items.length === 0) return "Market Research";
  const grounded = items.filter((e) => isGroundedSourceType(e.source_type) && !!e.source_url).length;
  if (grounded === items.length) return `Market Research — ${items.length} grounded claims`;
  if (grounded === 0)
    return `Market Research — ${items.length} research claims (unverified synthesis)`;
  return `Market Research — ${items.length} research claims (${grounded} grounded)`;
}
```

In `apps/web/src/app/[locale]/validate/page.tsx` the grounded filter at ≈1402, replace the `source_type === "web_search"` equality with the helper (add the import next to the existing `@/lib/*` imports):

```tsx
import { isGroundedSourceType } from "@/lib/research-label";
```

```tsx
const grounded = secondaryEvidence.filter(
  (e) => isGroundedSourceType(e.source_type) && !!e.source_url && e.grounding_status !== "unverified" && e.grounding_status !== "quarantined"
).length;
```

- [ ] **Step 8: Run the tests and full gates to verify they pass**

Run (from `apps/web`): `npm run test:ci -- source-type-widening research-label && npm run typecheck && npm run lint`
Expected: PASS — all widening tests green; `research-label` suite still green (old assertions on web_search rows unchanged); tsc accepts the widened union everywhere (no exhaustive switches exist on SourceType).

- [ ] **Step 9: Commit**

```bash
git add supabase/migrations/20261012000000_widen_evidence_source_type.sql packages/db/schema-unified.sql packages/db/schema.sql apps/web/src/lib/types.ts apps/web/src/app/api/agent/route.ts apps/web/src/lib/research-label.ts "apps/web/src/app/[locale]/validate/page.tsx" apps/web/src/app/api/__tests__/source-type-widening.test.ts
git commit -m "feat(evidence): widen source_type CHECK + TS union (world_bank/fred/google_trends/wikipedia), harden insert error capture (spec §5.0)"
```

---

### Task 3: Stats extension — 5 deterministic ops (spec §5.3)

**Files:**
- Modify: `packages/tools/stats.ts` (append 5 ops)
- Modify: `apps/web/src/lib/utils.ts:11-16` (re-export list)
- Modify: `apps/web/src/lib/__tests__/stats-single-source.test.ts:9-14` (pin list → 9 names)
- Test: `apps/web/src/lib/__tests__/stats-ops.test.ts` (new)

**Interfaces:**
- Consumes: none.
- Produces: `multiply(a, b)`, `subtract(a, b)`, `divide(a, b)`, `growth_pct(from, to)`, `cagr(from_value, to_value, years)` — each returns `number | { insufficient: true }` (exact, no rounding). Wave 3 financial-model skill (out of scope here) will route P&L math through these; re-export via `@/lib/utils` keeps the single-source lock (reference identity, enforced by stats-single-source.test.ts).

- [ ] **Step 1: Write the failing unit tests**

Create `apps/web/src/lib/__tests__/stats-ops.test.ts`:

```ts
import { describe, test, expect } from "vitest";
import { multiply, subtract, divide, growth_pct, cagr } from "../../../../../packages/tools/stats";

describe("stats deterministic ops (spec §5.3)", () => {
  test("multiply exact", () => {
    expect(multiply(3, 4)).toBe(12);
    expect(multiply(0.5, 200)).toBe(100);
  });
  test("multiply non-finite refuses", () => {
    expect(multiply(NaN, 3)).toEqual({ insufficient: true });
    expect(multiply(3, Infinity)).toEqual({ insufficient: true });
  });
  test("subtract exact", () => {
    expect(subtract(10, 4)).toBe(6);
  });
  test("divide exact + divide-by-zero guard", () => {
    expect(divide(10, 4)).toBe(2.5);
    expect(divide(10, 0)).toEqual({ insufficient: true });
    expect(divide(NaN, 2)).toEqual({ insufficient: true });
  });
  test("growth_pct exact + from-zero guard", () => {
    expect(growth_pct(80, 120)).toBe(50);
    expect(growth_pct(0, 100)).toEqual({ insufficient: true });
  });
  test("cagr exact + zero-base/zero-years guards", () => {
    expect(cagr(100, 121, 2)).toBeCloseTo(10, 6);
    expect(cagr(0, 121, 2)).toEqual({ insufficient: true });
    expect(cagr(100, 121, 0)).toEqual({ insufficient: true });
    expect(cagr(100, 121, -1)).toEqual({ insufficient: true });
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run (from `apps/web`): `npm run test:ci -- stats-ops`
Expected: FAIL — named exports do not exist in `packages/tools/stats.ts`.

- [ ] **Step 3: Implement the 5 ops**

Append to `packages/tools/stats.ts`:

```ts
export type StatOpResult = number | { insufficient: true };

export function multiply(a: number, b: number): StatOpResult {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return { insufficient: true };
  return a * b;
}

export function subtract(a: number, b: number): StatOpResult {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return { insufficient: true };
  return a - b;
}

export function divide(a: number, b: number): StatOpResult {
  if (!Number.isFinite(a) || !Number.isFinite(b) || b === 0) return { insufficient: true };
  return a / b;
}

export function growth_pct(from: number, to: number): StatOpResult {
  if (!Number.isFinite(from) || !Number.isFinite(to) || from === 0) return { insufficient: true };
  return ((to - from) / from) * 100;
}

export function cagr(from_value: number, to_value: number, years: number): StatOpResult {
  if (!Number.isFinite(from_value) || !Number.isFinite(to_value) || !Number.isFinite(years)) return { insufficient: true };
  if (from_value === 0 || years <= 0) return { insufficient: true };
  return (Math.pow(to_value / from_value, 1 / years) - 1) * 100;
}
```

- [ ] **Step 4: Extend the re-export bridge and the pin list**

In `apps/web/src/lib/utils.ts` replace the re-export block (lines 11-16):

```ts
export {
  sampleStats,
  seanEllisScore,
  responseRate,
  confidenceInterval,
  multiply,
  subtract,
  divide,
  growth_pct,
  cagr,
} from "../../../../packages/tools/stats.ts";
```

In `apps/web/src/lib/__tests__/stats-single-source.test.ts` extend the pin list:

```ts
  for (const fn of [
    "sampleStats",
    "seanEllisScore",
    "responseRate",
    "confidenceInterval",
    "multiply",
    "subtract",
    "divide",
    "growth_pct",
    "cagr",
  ] as const) {
```

- [ ] **Step 5: Run the tests and full gates to verify they pass**

Run (from `apps/web`): `npm run test:ci -- stats-ops stats-single-source stats-properties && npm run typecheck`
Expected: PASS — new ops green; single-source reference identity holds for all 9; existing stats-properties regression untouched.

- [ ] **Step 6: Commit**

```bash
git add packages/tools/stats.ts apps/web/src/lib/utils.ts apps/web/src/lib/__tests__/stats-single-source.test.ts apps/web/src/lib/__tests__/stats-ops.test.ts
git commit -m "feat(stats): add multiply/subtract/divide/growth_pct/cagr deterministic ops with insufficient guards (spec §5.3)"
```

---

### Task 4: market-data tool module (spec §5.1 + §5.1a)

**Files:**
- Create: `packages/tools/market-data.ts`
- Modify: `packages/tools/index.ts` (barrel export)
- Test: `apps/web/src/lib/__tests__/market-data.test.ts` (new)

**Interfaces:**
- Consumes: global `fetch` (server-side only — never imported by client code; `packages/tools/fetch_page.ts` establishes this precedent).
- Produces (Task 5 wires these into `runMarketResearchSkill`):
  - `mapGeoHintToIso2(geoHint: string): string[]` — static name/city/Arabic-token → ISO2 map, unmapped dropped, zero → `[]`.
  - `fetchMarketData(input: { indicators: string[]; countries: string[]; years?: { from: number; to: number } }): Promise<MarketDataResult>` — one World Bank HTTP call per indicator (countries joined `;`), optional FRED fallback per indicator when WB yields nothing and `FRED_API_KEY` is set; `{ values, insufficient?: boolean }`.
  - `MarketDataValue = { country, year, value, unit, indicator, source_name, source_url }` — every value carries an https `source_url`.

- [ ] **Step 1: Write the failing tests**

Create `apps/web/src/lib/__tests__/market-data.test.ts`:

```ts
import { describe, test, expect, vi, afterEach } from "vitest";
import { fetchMarketData, mapGeoHintToIso2 } from "../../../../../packages/tools/market-data";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const wbBody = (rows: Array<Record<string, unknown>>) => [JSON.stringify({ page: 1, pages: 1, total: rows.length }), JSON.stringify(rows)];
const wbRow = (iso2: string, indicator: string, date: string, value: number | null) => ({
  indicator: { id: indicator, value: indicator },
  country: { id: iso2, value: iso2 },
  countryiso3code: iso2,
  date,
  value,
});

describe("mapGeoHintToIso2 (spec §5.1a)", () => {
  test("country names, cities, and Arabic tokens map", () => {
    expect(mapGeoHintToIso2("MENA Egypt Saudi UAE")).toEqual(expect.arrayContaining(["EG", "SA", "AE"]));
    expect(mapGeoHintToIso2("cairo startups")).toEqual(["EG"]);
    expect(mapGeoHintToIso2("السعودية")).toEqual(["SA"]);
  });
  test("unmapped text yields empty (no guessing)", () => {
    expect(mapGeoHintToIso2("MENA")).toEqual([]);
    expect(mapGeoHintToIso2("")).toEqual([]);
  });
});

describe("fetchMarketData (spec §5.1)", () => {
  test("multi-indicator contract: every value has https source_url + source_name", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      const u = String(url);
      const rows = u.includes("SP.POP.TOTL")
        ? [wbRow("EG", "SP.POP.TOTL", "2023", 112716598)]
        : [wbRow("EG", "NY.GDP.MKTP.CD", "2023", 395900000000)];
      return { ok: true, json: async () => JSON.parse(wbBody(rows).join("")) } as Response;
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await fetchMarketData({
      indicators: ["SP.POP.TOTL", "NY.GDP.MKTP.CD"],
      countries: ["EG"],
      years: { from: 2022, to: 2023 },
    });

    expect(result.insufficient).toBeUndefined();
    expect(result.values.length).toBe(2);
    for (const v of result.values) {
      expect(v.source_url).toMatch(/^https:\/\//);
      expect(v.source_name).toBe("World Bank");
      expect(typeof v.value).toBe("number");
      expect(v.country).toBe("EG");
    }
    expect(fetchMock).toHaveBeenCalledTimes(2); // one call per indicator
  });

  test("null World Bank values are skipped, never fabricated", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      json: async () => JSON.parse(wbBody([wbRow("EG", "SP.POP.TOTL", "2023", null)]).join("")),
    } as Response)));

    const result = await fetchMarketData({ indicators: ["SP.POP.TOTL"], countries: ["EG"] });
    expect(result.values).toEqual([]);
    expect(result.insufficient).toBe(true);
  });

  test("API error → insufficient, zero values (fail-soft, no fabrication)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("network down"); }));
    const result = await fetchMarketData({ indicators: ["SP.POP.TOTL"], countries: ["EG"] });
    expect(result).toEqual({ values: [], insufficient: true });
  });

  test("no countries → insufficient without any HTTP call", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const result = await fetchMarketData({ indicators: ["SP.POP.TOTL"], countries: [] });
    expect(result).toEqual({ values: [], insufficient: true });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("FRED fallback runs only when WB empty AND key set", async () => {
    vi.stubEnv("FRED_API_KEY", "test-key");
    const fetchMock = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes("worldbank")) {
        return { ok: true, json: async () => JSON.parse(wbBody([]).join("")) } as Response;
      }
      return {
        ok: true,
        json: async () => ({ observations: [{ date: "2023-01-01", value: "27360935000000" }] }),
      } as Response;
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await fetchMarketData({ indicators: ["NY.GDP.MKTP.CD"], countries: ["EG"] });
    expect(result.values.length).toBe(1);
    expect(result.values[0].source_name).toBe("FRED");
    expect(result.values[0].source_url).toContain("stlouisfed.org");
  });

  test("FRED skipped silently when key absent", async () => {
    vi.stubEnv("FRED_API_KEY", "");
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => JSON.parse(wbBody([]).join("")),
    } as Response));
    vi.stubGlobal("fetch", fetchMock);

    const result = await fetchMarketData({ indicators: ["NY.GDP.MKTP.CD"], countries: ["EG"] });
    expect(result.values).toEqual([]);
    expect(result.insufficient).toBe(true);
    const calls = fetchMock.mock.calls.map((c) => String(c[0]));
    expect(calls.every((u) => u.includes("worldbank"))).toBe(true); // no FRED hit
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run (from `apps/web`): `npm run test:ci -- market-data`
Expected: FAIL — module `packages/tools/market-data.ts` does not exist.

- [ ] **Step 3: Implement the module**

Create `packages/tools/market-data.ts`:

```ts
/**
 * market_data tool — World Bank Indicators (no auth) with optional FRED
 * fallback (free FRED_API_KEY). Server-side only (global fetch); never
 * imported by client components. Free-only rule: no paid market-data keys.
 * Every returned value carries an https source_url — never fabricate numbers.
 */

export interface MarketDataValue {
  country: string; // ISO2
  year: number;
  value: number;
  unit: string;
  indicator: string;
  source_name: string;
  source_url: string;
}

export interface MarketDataResult {
  values: MarketDataValue[];
  insufficient?: boolean;
}

// Spec §5.1a: extractGeoHint returns free text, NOT ISO2. Static map —
// country names + common MENA cities + common Arabic-script tokens.
// Unmapped tokens are dropped; zero countries → insufficient (no guessing).
const ISO2_MAP: Record<string, string> = {
  egypt: "EG", saudi: "SA", uae: "AE", emirates: "AE", qatar: "QA",
  kuwait: "KW", bahrain: "BH", oman: "OM", jordan: "JO", morocco: "MA",
  tunisia: "TN", algeria: "DZ", iraq: "IQ", lebanon: "LB",
  cairo: "EG", riyadh: "SA", dubai: "AE",
  "مصر": "EG", "السعودية": "SA", "الإمارات": "AE", "الامارات": "AE",
};

export function mapGeoHintToIso2(geoHint: string): string[] {
  const t = (geoHint ?? "").toLowerCase();
  const out = new Set<string>();
  for (const [token, iso2] of Object.entries(ISO2_MAP)) {
    if (t.includes(token)) out.add(iso2);
  }
  return [...out];
}

const FRED_SERIES_MAP: Record<string, string> = {
  "NY.GDP.MKTP.CD": "GDP",
  "SP.POP.TOTL": "POPTHM",
};

function unitFor(indicator: string): string {
  if (indicator.startsWith("SP.POP")) return "people";
  if (indicator.startsWith("NY.GDP")) return "USD";
  return "raw";
}

function defaultYears(): { from: number; to: number } {
  const y = new Date().getUTCFullYear() - 1;
  return { from: y - 2, to: y };
}

async function fetchWbIndicator(
  indicator: string,
  countries: string[],
  years: { from: number; to: number }
): Promise<MarketDataValue[]> {
  const url =
    `https://api.worldbank.org/v2/country/${countries.join(";")}/indicator/${indicator}` +
    `?date=${years.from}:${years.to}&format=json&per_page=200`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`World Bank HTTP ${res.status}`);
  const parsed = (await res.json()) as unknown;
  if (!Array.isArray(parsed) || !Array.isArray(parsed[1])) return [];
  const wanted = new Set(countries);
  const out: MarketDataValue[] = [];
  for (const row of parsed[1] as Array<Record<string, unknown>>) {
    const value = row.value;
    if (typeof value !== "number" || !Number.isFinite(value)) continue; // never fabricate nulls
    const iso2 = String(row.countryiso3code || (row.country as { id?: string } | undefined)?.id || "");
    if (!wanted.has(iso2)) continue; // skip aggregates (WLD etc.)
    const year = Number.parseInt(String(row.date), 10);
    if (!Number.isFinite(year)) continue;
    out.push({
      country: iso2,
      year,
      value,
      unit: unitFor(indicator),
      indicator,
      source_name: "World Bank",
      source_url: url,
    });
  }
  return out;
}

async function fetchFredSeries(
  seriesId: string,
  indicator: string,
  country: string,
  years: { from: number; to: number },
  apiKey: string
): Promise<MarketDataValue[]> {
  const url =
    `https://api.stlouisfed.org/fred/series/observations?series_id=${seriesId}` +
    `&api_key=${apiKey}&file_type=json&observation_start=${years.from}-01-01&observation_end=${years.to}-12-31`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`FRED HTTP ${res.status}`);
  const parsed = (await res.json()) as { observations?: Array<{ date: string; value: string }> };
  const obs = (parsed.observations ?? []).filter((o) => o.value !== "." && o.value !== undefined);
  if (obs.length === 0) return [];
  const latest = obs[obs.length - 1];
  const value = Number(latest.value);
  if (!Number.isFinite(value)) return [];
  return [{
    country,
    year: Number.parseInt(latest.date.slice(0, 4), 10),
    value,
    unit: unitFor(indicator),
    indicator,
    source_name: "FRED",
    source_url: "https://fred.stlouisfed.org/series/" + seriesId,
  }];
}

export async function fetchMarketData(input: {
  indicators: string[];
  countries: string[];
  years?: { from: number; to: number };
}): Promise<MarketDataResult> {
  const countries = input.countries.filter((c) => /^[A-Z]{2}$/.test(c));
  if (input.indicators.length === 0 || countries.length === 0) {
    return { values: [], insufficient: true };
  }
  const years = input.years ?? defaultYears();
  const values: MarketDataValue[] = [];
  const fredKey = process.env.FRED_API_KEY;
  for (const indicator of input.indicators) {
    try {
      const wb = await fetchWbIndicator(indicator, countries, years);
      if (wb.length > 0) {
        values.push(...wb);
        continue;
      }
      // Optional FRED fallback for the same indicator semantics (spec §5.1).
      if (fredKey && FRED_SERIES_MAP[indicator]) {
        const fred = await fetchFredSeries(FRED_SERIES_MAP[indicator], indicator, countries[0], years, fredKey);
        values.push(...fred);
      }
    } catch {
      // Per-indicator fail-soft: keep other indicators' honest values.
    }
  }
  if (values.length === 0) return { values: [], insufficient: true };
  return { values };
}
```

In `packages/tools/index.ts` append:

```ts
export * from "./market-data";
```

- [ ] **Step 4: Run the tests and full gates to verify they pass**

Run (from `apps/web`): `npm run test:ci -- market-data && npm run typecheck && npm run lint`
Expected: PASS — contract, ISO2, null-skip, fail-soft, FRED fallback/skip all green.

- [ ] **Step 5: Commit**

```bash
git add packages/tools/market-data.ts packages/tools/index.ts apps/web/src/lib/__tests__/market-data.test.ts
git commit -m "feat(tools): market_data — World Bank + optional FRED fallback, ISO2 mapping, no-fabrication fail-soft (spec §5.1/§5.1a)"
```

---

### Task 5: Wire market_data into runMarketResearchSkill + metering (spec §5.1)

**Files:**
- Modify: `apps/web/src/app/api/agent/route.ts` (import; inline call between :1240 and :1242; synthesis prompt sentence; metering :2507-2508)
- Test: `apps/web/src/app/api/__tests__/market-data-wiring.test.ts` (new)

**Interfaces:**
- Consumes: `fetchMarketData`, `mapGeoHintToIso2`, `MarketDataResult` (Task 4); widened `SourceType` + hardened insert (Task 2); raised `MAX_TOOL_CALLS: 20` (Task 1).
- Produces: full `Evidence` rows (`source_type: 'world_bank'|'fred'`, `evidence_type: 'secondary'`, `grounding_status: 'grounded'`, `strength: 'opinion'`, https `source_url`) prepended via `unshift` to `allResults`; synthesis prompt anchors denominators on those values; metering counts 5 research calls (`toolCalls += 5`, `4 * extractUsageCost(undefined, "search")`). Task 6-7 read `market_sizing`/`competitors` from the same trace — unchanged here.

- [ ] **Step 1: Write the failing source-assertion test**

Create `apps/web/src/app/api/__tests__/market-data-wiring.test.ts`:

```ts
import { describe, test, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const routeSrc = readFileSync(join(__dirname, "..", "agent", "route.ts"), "utf8");

describe("market_data wiring (spec §5.1)", () => {
  test("imports and calls fetchMarketData inside market research", () => {
    expect(routeSrc).toMatch(/from ["'].*packages\/tools\/market-data["']/);
    expect(routeSrc).toMatch(/fetchMarketData\(/);
    expect(routeSrc).toMatch(/mapGeoHintToIso2\(/);
  });

  test("evidence rows are full-shape with pinned opinion strength", () => {
    expect(routeSrc).toMatch(/source_type: "world_bank"/);
    expect(routeSrc).toMatch(/grounding_status: "grounded"/);
    expect(routeSrc).toMatch(/strength: "opinion"/);
    expect(routeSrc).toMatch(/evidence_type: "secondary"/);
  });

  test("rows are PREPENDED (unshift) so they win the slice caps", () => {
    expect(routeSrc).toMatch(/allResults\.unshift\(/);
  });

  test("synthesis prompt anchors denominators on market data", () => {
    expect(routeSrc).toMatch(/Anchor population\/GDP denominators/);
    expect(routeSrc).toMatch(/cite their source_url in calculation_method/);
  });

  test("metering counts 5 research calls and 4 search costs", () => {
    expect(routeSrc).toMatch(/toolCalls \+= 5; \/\/ 3 search queries \+ 1 market_data \+ 1 market-sizing synthesis/);
    expect(routeSrc).toMatch(/4 \* extractUsageCost\(undefined, "search"\)/);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run (from `apps/web`): `npm run test:ci -- market-data-wiring`
Expected: FAIL — none of the patterns exist in route.ts yet.

- [ ] **Step 3: Add the import**

At the top of `apps/web/src/app/api/agent/route.ts`, next to the existing tool imports (the file already imports stats via `@/lib/utils`; market-data is server-only like the other `packages/tools` modules), add:

```ts
import { fetchMarketData, mapGeoHintToIso2 } from "../../../../../packages/tools/market-data";
```

Note: this file is at `apps/web/src/app/api/agent/route.ts` (6 levels below repo root). If `tsc` reports module-resolution errors, count relative segments from the file and adjust — the target is `packages/tools/market-data` at the repo root. `npm run typecheck` in Step 7 is the authority.

- [ ] **Step 4: Insert the tool call + evidence rows + prompt sentence**

Inside `runMarketResearchSkill`, AFTER the grounded-search loop closing brace (the `}` at ≈1240) and BEFORE the `// Synthesis:` comment (≈1242), insert:

```ts
  // market_data tool (spec §5.1): World Bank denominators for synthesis.
  // Full Evidence rows PREPENDED so they occupy the first slots of the
  // synthesis slice(0,12) and the UI slice(0,8) caps.
  let marketDataValues: MarketDataValue[] = [];
  try {
    const marketData = await fetchMarketData({
      indicators: ["SP.POP.TOTL", "NY.GDP.MKTP.CD"],
      countries: mapGeoHintToIso2(geoHint),
    });
    marketDataValues = marketData.values;
    trace.push(
      makeTrace("tool", "tool_result", {
        tool: "market_data",
        values_count: marketData.values.length,
        insufficient: marketData.insufficient ?? false,
        countries: [...new Set(marketData.values.map((v) => v.country))],
      })
    );
  } catch (err) {
    trace.push(makeTrace("tool", "error", { tool: "market_data", error: String(err) }));
  }
  if (marketDataValues.length > 0) {
    allResults.unshift(
      ...marketDataValues.map((v) => ({
        id: crypto.randomUUID(),
        startup_id: startup.id,
        assumption_id: criticalAssumption?.id,
        evidence_type: "secondary" as const,
        source_type: (v.source_name === "FRED" ? "fred" : "world_bank") as const,
        source_url: v.source_url,
        grounding_status: "grounded" as const,
        claim: `${v.indicator}: ${v.value} (${v.unit}) in ${v.country}, ${v.year} — ${v.source_name}`,
        strength: "opinion" as const,
        collected_at: new Date().toISOString(),
      }))
    );
  }
```

Also add `MarketDataValue` to the import from Task 4 Step 3 (`import { fetchMarketData, mapGeoHintToIso2, type MarketDataValue } ...`).

Inside the synthesis `try` block, build the market-data prompt fragment and append it to `synthPrompt`. Replace the `const synthPrompt = \`...\`` literal (≈1265-1269) with:

```ts
    const marketDataPrompt = marketDataValues.length > 0
      ? `\nMARKET DATA (tool-grounded):\n${toUntrusted(
          marketDataValues.map((v) => `- ${v.indicator}: ${v.value} (${v.unit}) in ${v.country}, ${v.year} (${v.source_url})`).join("\n")
        )}\nAnchor population/GDP denominators on these values; cite their source_url in calculation_method.`
      : "";
    const synthPrompt = `Summarize the closeable market from these tool results (URLs are tool-grounded; invent none).
ICP: ${toUntrusted(icpSummary || "not specified")}
RESULTS:
${toUntrusted(allResults.slice(0, 12).map((r) => `- [${r.source_type}] ${r.claim}${r.source_url ? ` (${r.source_url})` : ""}`).join("\n"))}${marketDataPrompt}
Rules: anchor on SOM, never present TAM as the relevant market; prefer MENA/segment URLs; drop any number without a cited URL; label remainder insufficient evidence. Include acv_estimate, reachable_units, calculation_method per market-research playbook §4 (e.g. 50,000 creators in MENA × $240/yr = $12M SAM). Label preliminary when URLs are absent.`;
```

- [ ] **Step 5: Update the metering arithmetic**

In the executor at route.ts:2507-2508 replace:

```ts
      toolCalls += 5; // 3 search queries + 1 market_data + 1 market-sizing synthesis
      totalCost += costFromUsage(researchUsage, "gemini_call") + 4 * extractUsageCost(undefined, "search");
```

(3 grounded_search + 1 market_data = 4 search-class calls; synthesis stays gemini-metered.)

- [ ] **Step 6: Run the wiring test**

Run (from `apps/web`): `npm run test:ci -- market-data-wiring`
Expected: PASS — all five source-assertions green.

- [ ] **Step 7: Run the full gates**

Run (from `apps/web`): `npm run typecheck && npm run lint && npm run test:ci`
Expected: PASS — no type errors (unshift rows match the `Evidence` interface; `as const` keeps literal unions assignable); full suite green including the Task 1-4 tests and budget-metering (which asserts `toolCalls += 4` count is NOT in its scope — it only counts `assertPhaseBudget` call sites, unaffected).

- [ ] **Step 8: Commit**

```bash
git add apps/web/src/app/api/agent/route.ts apps/web/src/app/api/__tests__/market-data-wiring.test.ts
git commit -m "feat(research): wire market_data tool — prepended grounded evidence rows, synthesis denominator anchor, metering +=5 (spec §5.1)"
```

---

### Task 6: market_sizing SSE carrier + MarketSizingNote card (spec §5.1b)

**Files:**
- Modify: `apps/web/src/app/api/agent/route.ts` (done event ≈2766-2785)
- Create: `apps/web/src/lib/market-sizing.ts` (pure pick/linkify helpers)
- Create: `apps/web/src/components/MarketSizingNote.tsx` (server-safe card)
- Modify: `apps/web/src/app/[locale]/validate/page.tsx` (SSE cast ≈871-891, state, render)
- Modify: `apps/web/messages/en.json`, `apps/web/messages/ar.json`
- Test: `apps/web/src/lib/__tests__/market-sizing.test.ts` (new)
- Test: `apps/web/src/app/api/__tests__/market-sizing-carrier.test.ts` (new)

**Interfaces:**
- Consumes: `marketSizingPayload` already extracted in the executor at route.ts:2514-2516 (reverse-trace find on `payload.market_sizing`); `MarketNumbers` shape `{ tam, sam, som }` each with optional `calculation_method`.
- Produces: done-event field `market_sizing: MarketNumbers | null`; `pickCalculationMethod(sizing)` → `string | null` (SOM → SAM → TAM first-defined); `extractHttpUrls(text)` → `string[]`; card `MarketSizingNote({ sizing })` → JSX | null. Task 7 reuses the same done-event + page-state pattern for `competitors`.

- [ ] **Step 1: Write the failing tests**

Create `apps/web/src/lib/__tests__/market-sizing.test.ts`:

```ts
import { describe, test, expect } from "vitest";
import { pickCalculationMethod, extractHttpUrls } from "@/lib/market-sizing";

describe("pickCalculationMethod (spec §5.1b)", () => {
  test("SOM wins over SAM and TAM", () => {
    const sizing = {
      tam: { calculation_method: "tam method" },
      sam: { calculation_method: "sam method" },
      som: { calculation_method: "som method" },
    };
    expect(pickCalculationMethod(sizing)).toBe("som method");
  });
  test("falls back SAM then TAM", () => {
    expect(pickCalculationMethod({ sam: { calculation_method: "sam" }, tam: { calculation_method: "tam" } })).toBe("sam");
    expect(pickCalculationMethod({ tam: { calculation_method: "tam" } })).toBe("tam");
  });
  test("absent/empty → null (card renders nothing)", () => {
    expect(pickCalculationMethod(null)).toBeNull();
    expect(pickCalculationMethod({})).toBeNull();
    expect(pickCalculationMethod({ som: { calculation_method: "" } })).toBeNull();
  });
});

describe("extractHttpUrls", () => {
  test("pulls https urls, ignores bare text", () => {
    expect(extractHttpUrls("50k × $240 = $12M (https://api.worldbank.org/v2/x)")).toEqual(["https://api.worldbank.org/v2/x"]);
    expect(extractHttpUrls("no urls here")).toEqual([]);
  });
});
```

Create `apps/web/src/app/api/__tests__/market-sizing-carrier.test.ts`:

```ts
import { describe, test, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const routeSrc = readFileSync(join(__dirname, "..", "agent", "route.ts"), "utf8");
const pageSrc = readFileSync(join(__dirname, "..", "..", "..", "[locale]", "validate", "page.tsx"), "utf8");

describe("market_sizing SSE carrier (spec §5.1b)", () => {
  test("done event includes market_sizing field", () => {
    const doneBlock = routeSrc.slice(routeSrc.indexOf('type: "done"'));
    expect(doneBlock).toMatch(/market_sizing:/);
  });
  test("client cast + state + card wired", () => {
    expect(pageSrc).toMatch(/market_sizing\?:/);
    expect(pageSrc).toMatch(/setMarketSizing/);
    expect(pageSrc).toMatch(/MarketSizingNote/);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run (from `apps/web`): `npm run test:ci -- market-sizing`
Expected: FAIL — helpers/card/carrier absent.

- [ ] **Step 3: Implement the pure helpers**

Create `apps/web/src/lib/market-sizing.ts`:

```ts
// Client-safe pure helpers for the market_sizing SSE card (spec §5.1b).
export interface MarketTier {
  calculation_method?: string;
  value?: string;
  [key: string]: unknown;
}
export interface MarketSizingLike {
  tam?: MarketTier;
  sam?: MarketTier;
  som?: MarketTier;
}

export function pickCalculationMethod(sizing: MarketSizingLike | null | undefined): string | null {
  const som = sizing?.som?.calculation_method?.trim();
  if (som) return som;
  const sam = sizing?.sam?.calculation_method?.trim();
  if (sam) return sam;
  const tam = sizing?.tam?.calculation_method?.trim();
  if (tam) return tam;
  return null;
}

export function extractHttpUrls(text: string): string[] {
  return text.match(/https?:\/\/[^\s)]+/g) ?? [];
}
```

- [ ] **Step 4: Add the done-event field (server)**

In `apps/web/src/app/api/agent/route.ts`, inside the `done` send block (≈2766-2785), add after `icp_profile`:

```ts
        market_sizing: marketSizingPayload ?? null,
```

(`marketSizingPayload` is already in scope — extracted at :2514-2516 in the same try block.)

- [ ] **Step 5: Extend the client cast, add state, render the card**

In `apps/web/src/app/[locale]/validate/page.tsx`:

1. Extend the SSE data cast (≈871-891) with:

```tsx
            market_sizing?: {
              tam?: { calculation_method?: string; value?: string };
              sam?: { calculation_method?: string; value?: string };
              som?: { calculation_method?: string; value?: string };
            } | null;
```

2. In the `case "done":` branch (where `data.decision` etc. are stored — locate the existing `setDecision(data.decision ?? null)` and add next to it):

```tsx
                setMarketSizing(data.market_sizing ?? null);
```

3. Add state near the other result states (next to `const [decision, setDecision]`):

```tsx
  const [marketSizing, setMarketSizing] = useState<{
    tam?: { calculation_method?: string; value?: string };
    sam?: { calculation_method?: string; value?: string };
    som?: { calculation_method?: string; value?: string };
  } | null>(null);
```

4. Import + render the card in the results column, immediately AFTER the Secondary Evidence `</section>` close (≈1428):

```tsx
              <MarketSizingNote sizing={marketSizing} />
```

Add the import at the top with the other component imports:

```tsx
import { MarketSizingNote } from "@/components/MarketSizingNote";
```

- [ ] **Step 6: Create the server-safe card**

Create `apps/web/src/components/MarketSizingNote.tsx`:

```tsx
// Market sizing basis card (spec §5.1b). Server-safe (no hooks, no
// "use client") — ProductLinkChip precedent. Renders nothing when the
// synthesis field is absent (fail-soft, no placeholder).
import { useTranslations } from "next-intl";
import { pickCalculationMethod, extractHttpUrls } from "@/lib/market-sizing";

export function MarketSizingNote({
  sizing,
}: {
  sizing: {
    tam?: { calculation_method?: string; value?: string };
    sam?: { calculation_method?: string; value?: string };
    som?: { calculation_method?: string; value?: string };
  } | null | undefined;
}) {
  const t = useTranslations("results.marketSizing");
  const method = pickCalculationMethod(sizing);
  if (!method) return null;
  const parts = method.split(/(https?:\/\/[^\s)]+)/g);
  return (
    <section className="glass rounded-xl p-4 border border-white/5" data-testid="market-sizing-note">
      <h3 className="font-bold text-slate-200 text-sm mb-2">{t("title")}</h3>
      <p className="text-xs text-slate-400 leading-relaxed">
        {parts.map((part, i) =>
          /^https?:\/\//.test(part) ? (
            <a
              key={i}
              href={part}
              target="_blank"
              rel="noopener noreferrer"
              className="text-brand-400 hover:underline break-all"
            >
              {part.replace(/^https?:\/\//i, "").replace(/\/$/, "")}
            </a>
          ) : (
            <span key={i}>{part}</span>
          )
        )}
      </p>
    </section>
  );
}
```

Note: if the surrounding page context is a client component tree where `useTranslations` is already the established pattern (it is — `tVal` wraps it), match that pattern instead: the card may receive the pre-translated title as a prop from the page, or be rendered inside the client page with `tVal("results.marketSizing.title")` passed as children. Follow whichever compiles under `npm run typecheck`; the render-nothing-on-absent behavior is non-negotiable.

- [ ] **Step 7: Add i18n keys to BOTH locale files**

In `apps/web/messages/en.json` add inside the top-level `results` object:

```json
"marketSizing": {
  "title": "Market sizing basis"
}
```

In `apps/web/messages/ar.json` add the same key path:

```json
"marketSizing": {
  "title": "أساس تحديد حجم السوق"
}
```

(Latin digits only — no Arabic-Indic numerals in either file.)

- [ ] **Step 8: Run the tests and full gates**

Run (from `apps/web`): `npm run test:ci -- market-sizing i18n-keys && npm run typecheck && npm run lint`
Expected: PASS — carrier + helpers green; i18n parity holds; card compiles (typecheck resolves the useTranslations vs tVal pattern choice).

- [ ] **Step 9: Commit**

```bash
git add apps/web/src/app/api/agent/route.ts apps/web/src/lib/market-sizing.ts apps/web/src/components/MarketSizingNote.tsx "apps/web/src/app/[locale]/validate/page.tsx" apps/web/messages/en.json apps/web/messages/ar.json apps/web/src/lib/__tests__/market-sizing.test.ts apps/web/src/app/api/__tests__/market-sizing-carrier.test.ts
git commit -m "feat(ui): market_sizing SSE carrier + MarketSizingNote card (SOM→SAM→TAM, linkified sources, en+ar) (spec §5.1b)"
```

---

### Task 7: Competitor teardown — playbook, schema, SSE carrier, card (spec §5.2)

**Files:**
- Create: `packages/skills/competitor-teardown/playbook.md`
- Modify: `apps/web/src/app/api/agent/route.ts` (synth schema ≈1261-1263; synth prompt; parse type ≈1278; done event ≈2766-2785)
- Create: `apps/web/src/components/CompetitorTeardown.tsx` (server-safe card)
- Modify: `apps/web/src/app/[locale]/validate/page.tsx` (SSE cast, state, render)
- Modify: `apps/web/messages/en.json`, `apps/web/messages/ar.json`
- Test: `apps/web/src/app/api/__tests__/competitor-teardown.test.ts` (new)

**Interfaces:**
- Consumes: the same synthesis `trace.push(makeTrace("tool", "tool_result", { market_sizing, competitors }))` at route.ts:1287 (competitors already in the trace payload — no new push needed); Task 6's done-event + page-state pattern; Task 2's widened SourceType (competitor evidence rows already exist as `web_search` rows from the grounded-search loop — no separate append).
- Produces: synthesis `competitors` becomes `Array<{ name, positioning?, pricing_signal?, funding_signal?, feature_gap?, regional_fit? }>` (each string field carries an inline citation URL or the literal `insufficient evidence`); done-event field `competitors: unknown[]`; card `CompetitorTeardown({ competitors })`. URL-provenance rule lives in the synthesis prompt (only run-scoped grounded_search URLs may be cited; LLM-invented URLs stay in the object, never enter `allResults`).

- [ ] **Step 1: Write the failing tests**

Create `apps/web/src/app/api/__tests__/competitor-teardown.test.ts`:

```ts
import { describe, test, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const routeSrc = readFileSync(join(__dirname, "..", "agent", "route.ts"), "utf8");
const pageSrc = readFileSync(join(__dirname, "..", "..", "..", "[locale]", "validate", "page.tsx"), "utf8");
const playbook = readFileSync(
  join(__dirname, "..", "..", "..", "..", "..", "..", "packages", "skills", "competitor-teardown", "playbook.md"),
  "utf8"
);

describe("competitor teardown (spec §5.2)", () => {
  test("playbook exists with hard-rule sections", () => {
    expect(playbook).toMatch(/## Hard Rules/);
    expect(playbook).toMatch(/insufficient evidence/);
    expect(playbook).toMatch(/free-only|no Crunchbase/i);
  });

  test("synthesis schema declares competitor OBJECTS, not string[]", () => {
    const competitorsIdx = routeSrc.indexOf("competitors:");
    expect(competitorsIdx).toBeGreaterThan(-1);
    const slice = routeSrc.slice(competitorsIdx, competitorsIdx + 600);
    expect(slice).toMatch(/SchemaType\.OBJECT/);
    expect(slice).toMatch(/positioning/);
    expect(slice).toMatch(/pricing_signal/);
    expect(slice).toMatch(/funding_signal/);
  });

  test("synthesis prompt states the URL-provenance rule", () => {
    expect(routeSrc).toMatch(/only URLs returned by this run/);
  });

  test("done event includes competitors field", () => {
    const doneBlock = routeSrc.slice(routeSrc.indexOf('type: "done"'));
    expect(doneBlock).toMatch(/competitors:/);
  });

  test("client cast + state + card wired", () => {
    expect(pageSrc).toMatch(/competitors\?:/);
    expect(pageSrc).toMatch(/setCompetitors/);
    expect(pageSrc).toMatch(/CompetitorTeardown/);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run (from `apps/web`): `npm run test:ci -- competitor-teardown`
Expected: FAIL — playbook absent; schema still `items: { type: SchemaType.STRING }`.

- [ ] **Step 3: Write the playbook**

Create `packages/skills/competitor-teardown/playbook.md`:

```markdown
# Competitor Teardown Playbook

Stage: market-research (synthesis). Human-facing methodology doc — the
machine wiring is the synthesis prompt + responseSchema in
`runMarketResearchSkill` (route.ts).

## Teardown Dimensions

For each close competitor found in the run's grounded_search results,
capture (each field URL-cited or labeled insufficient):

1. **positioning** — how they frame the product (one sentence, cited).
2. **pricing_signal** — published price point/tier (cited page).
3. **funding_signal** — announced round/investors (cited page).
4. **feature_gap** — capability we could out-execute on (cited).
5. **regional_fit** — MENA/language/distribution advantages (cited).

## Hard Rules

- Every populated field MUST cite a URL that came from THIS RUN's
  grounded_search results (source_type web_search, already in allResults).
  LLM-invented URLs are not evidence — they stay inside the competitors
  object (trace + SSE only) and never enter allResults.
- Funding signals via grounded_search ONLY — free-only rule: no Crunchbase,
  no Cognism, no paid funding databases.
- Missing dimension → the literal string `insufficient evidence`.
  Never guess a price, round, or investor.
- Cap the teardown at 8 competitors (synthesis trace already slices at 8).
```

- [ ] **Step 4: Change the synthesis schema to competitor objects**

In `apps/web/src/app/api/agent/route.ts` replace the `competitors` property in `synthSchema` (≈1261-1263):

```ts
        competitors: {
          type: SchemaType.ARRAY,
          items: {
            type: SchemaType.OBJECT,
            properties: {
              name: { type: SchemaType.STRING },
              positioning: { type: SchemaType.STRING },
              pricing_signal: { type: SchemaType.STRING },
              funding_signal: { type: SchemaType.STRING },
              feature_gap: { type: SchemaType.STRING },
              regional_fit: { type: SchemaType.STRING },
            },
            required: ["name"],
          },
        },
```

- [ ] **Step 5: Add the URL-provenance rule to the synthesis prompt**

In the same `synthPrompt` template literal (the one Task 5 already extended with `${marketDataPrompt}`), append one sentence to the `Rules:` line:

```
 For competitors: each field (positioning/pricing_signal/funding_signal/feature_gap/regional_fit) must cite only URLs returned by this run's web searches or say "insufficient evidence" — invent no URLs.
```

- [ ] **Step 6: Widen the parse type + keep the trace push**

At ≈1278 replace the parse generic:

```ts
    const parsed = parseJsonSafely<(MarketNumbers & {
      competitors?: Array<{
        name: string;
        positioning?: string;
        pricing_signal?: string;
        funding_signal?: string;
        feature_gap?: string;
        regional_fit?: string;
      }>;
    }) | null>(synthText, null);
```

The existing trace push at ≈1287 (`competitors: (parsed.competitors ?? []).slice(0, 8)`) stays as-is — it already carries the new object shape into the trace.

- [ ] **Step 7: Add the done-event field (server)**

In the `done` send block, next to the `market_sizing` field from Task 6:

```ts
        competitors: (() => {
          const payload = [...trace].reverse().find(
            (t) => Array.isArray(t.payload?.competitors)
          )?.payload?.competitors;
          return Array.isArray(payload) ? payload : [];
        })(),
```

(Reverse-trace extraction — same pattern as `marketSizingPayload` at :2514-2516; no return-signature widening.)

- [ ] **Step 8: Create the server-safe card**

Create `apps/web/src/components/CompetitorTeardown.tsx`:

```tsx
// Competitor teardown card (spec §5.2). Server-safe. Renders nothing when
// the array is empty (synthesis failure → fail-soft, no placeholder).
// Accepted residual risk (spec §5.2): a field may display an LLM-invented
// URL (prompt-level guard only); verifier + evidence rows unaffected.

export interface CompetitorRow {
  name: string;
  positioning?: string;
  pricing_signal?: string;
  funding_signal?: string;
  feature_gap?: string;
  regional_fit?: string;
}

const DIMENSION_KEYS = [
  "positioning",
  "pricing_signal",
  "funding_signal",
  "feature_gap",
  "regional_fit",
] as const;

export function CompetitorTeardown({
  competitors,
  title,
  labels,
}: {
  competitors: CompetitorRow[] | null | undefined;
  title: string;
  labels: Record<(typeof DIMENSION_KEYS)[number], string>;
}) {
  if (!competitors || competitors.length === 0) return null;
  return (
    <section className="glass rounded-xl p-4 border border-white/5" data-testid="competitor-teardown">
      <h3 className="font-bold text-slate-200 text-sm mb-3">{title}</h3>
      <div className="space-y-3">
        {competitors.slice(0, 8).map((c) => (
          <div key={c.name} className="rounded-lg bg-white/5 p-3">
            <p className="text-sm font-semibold text-slate-200 mb-1">{c.name}</p>
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1">
              {DIMENSION_KEYS.map((key) =>
                c[key] ? (
                  <div key={key} className="text-xs">
                    <dt className="text-slate-500 inline">{labels[key]}: </dt>
                    <dd className="text-slate-400 inline">{c[key]}</dd>
                  </div>
                ) : null
              )}
            </dl>
          </div>
        ))}
      </div>
    </section>
  );
}
```

(Label props (not useTranslations) keep the card server-safe under every Next.js RSC boundary; the page passes `tVal`-translated strings — same pattern choice note as Task 6 Step 6.)

- [ ] **Step 9: Wire the client cast, state, render, i18n**

In `apps/web/src/app/[locale]/validate/page.tsx`:

1. Extend the SSE data cast with:

```tsx
            competitors?: Array<{
              name: string;
              positioning?: string;
              pricing_signal?: string;
              funding_signal?: string;
              feature_gap?: string;
              regional_fit?: string;
            }>;
```

2. Add state + done-handler (same spots as Task 6):

```tsx
  const [competitors, setCompetitors] = useState<
    Array<{
      name: string;
      positioning?: string;
      pricing_signal?: string;
      funding_signal?: string;
      feature_gap?: string;
      regional_fit?: string;
    }>
  >([]);
```

```tsx
                setCompetitors(Array.isArray(data.competitors) ? data.competitors : []);
```

3. Render after `<MarketSizingNote ... />`:

```tsx
              <CompetitorTeardown
                competitors={competitors}
                title={tVal("results.competitors.title")}
                labels={{
                  positioning: tVal("results.competitors.positioning"),
                  pricing_signal: tVal("results.competitors.pricing"),
                  funding_signal: tVal("results.competitors.funding"),
                  feature_gap: tVal("results.competitors.gaps"),
                  regional_fit: tVal("results.competitors.regional"),
                }}
              />
```

4. Import:

```tsx
import { CompetitorTeardown } from "@/components/CompetitorTeardown";
```

5. i18n keys — `apps/web/messages/en.json` inside `results`:

```json
"competitors": {
  "title": "Competitor teardown",
  "positioning": "Positioning",
  "pricing": "Pricing signals",
  "funding": "Funding signals",
  "gaps": "Feature gaps",
  "regional": "Regional fit"
}
```

`apps/web/messages/ar.json` same paths:

```json
"competitors": {
  "title": "تحليل المنافسين",
  "positioning": "التموضع",
  "pricing": "إشارات التسعير",
  "funding": "إشارات التمويل",
  "gaps": "الفجوات الوظيفية",
  "regional": "الملاءمة الإقليمية"
}
```

- [ ] **Step 10: Run the tests and full gates**

Run (from `apps/web`): `npm run test:ci -- competitor-teardown i18n-keys market-sizing-carrier && npm run typecheck && npm run lint`
Expected: PASS — all teardown assertions green; i18n parity holds; done-event now carries both `market_sizing` and `competitors`.

- [ ] **Step 11: Commit**

```bash
git add packages/skills/competitor-teardown/playbook.md apps/web/src/app/api/agent/route.ts apps/web/src/components/CompetitorTeardown.tsx "apps/web/src/app/[locale]/validate/page.tsx" apps/web/messages/en.json apps/web/messages/ar.json apps/web/src/app/api/__tests__/competitor-teardown.test.ts
git commit -m "feat(research): competitor teardown — object schema, URL-provenance rule, SSE carrier, card (spec §5.2)"
```

---

## Wave 1 Done Checklist (run after Task 7)

Run from `apps/web`:

```bash
npm run lint && npm run typecheck && npm run test:ci
```

Expected: all green. Then verify spec §9 AC1/AC2/AC6 mechanically:

- AC1: a MENA run's evidence list contains a `world_bank` row with https `source_url` in the first 8 rendered cards, and the done payload's `market_sizing.som.calculation_method` (or sam/tam fallback) renders in `MarketSizingNote`. (Live run or trace inspection — no paid keys needed.)
- AC2: done payload's `competitors` is an array of objects (not strings); ungrounded fields read `insufficient evidence`; the card renders on live runs.
- AC6: `BUDGET.MAX_TOOL_CALLS === 20` (utils.ts); guard test asserts `isBudgetExceeded(0, 20)`; zero new env keys required (`FRED_API_KEY` optional).

Final step per spec §10: whole-branch review, then merge Wave 1 before starting the Wave 2 plan (demand_signal + 3 skills).
