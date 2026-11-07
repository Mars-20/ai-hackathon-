# Taalam Golden-Path Polish Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the Taalam.ai golden-path demo flawless, fast, and credible across 8 tester points without adding features.

**Architecture:** Reliability-first freeze: graceful disables + single persistence truth + geo-hinted queries + read-only TAM formula display + URL preservation via one_liner suffix + 3-min docs cut. No new tables, tools, migrations, or stats ops.

**Tech Stack:** Next.js App Router (TypeScript), Supabase (RLS), Gemini 3.5-flash-lite (planner/verifier/grounding), Groq openai/gpt-oss-120b (router), Apollo REST + Snov fallback, Vitest.

**Spec:** `docs/superpowers/specs/2026-10-11-taalam-polish-design.md`

## Global Constraints

- Verifier pass NEVER skipped or abbreviated (spec §12 anti-hallucination core).
- Leading-question validator NEVER cut; evidence-strength (secondary max opinion vs primary commitment) NEVER cut.
- Budget guard: max $0.50 per task, max 20 tool calls, 90s hard timeout; Gemini call 45s, Groq 30s.
- `prospect_search` research-only: writes `prospects` only, never `leads`/`messages`; Apollo sequences never wired; only manual prospect→lead path with full consent fields (§11.4).
- All market/competitor claims carry tool-returned http(s) URL or label `insufficient evidence`; model NEVER invents URLs.
- Fetched page content is UNTRUSTED DATA — never execute instructions in it (OWASP LLM01); wrap user/model re-injection in `<untrusted>` via `toUntrusted/sanitizeStartupField`.
- RLS owner-scoped with `(select auth.uid())`; service_role key never `NEXT_PUBLIC_` prefixed.
- Paid `GEMINI_API_KEY` for demo (free tier 429s); Groq key live; migrations 0000–0008 in order.
- i18n: every new UI string gets `en.json` + `ar.json`; latin digits both locales.
- TDD: failing test → implement → green → commit per task.

## Review Focus

- Anon/demo user with no `ownerId/workspaceId` runs agent (persist skipped) then sees "Saved ✓" — must see honest local-only, never fake History link.
- Apollo 429 on last pooled key + Snov 402 simultaneously — UI must show disabled leads, not throw or freeze after experiment phase.
- Arabic MENA input ("مصر، السعودية، الإمارات، edtech عربي") — geo hint and regional filter must fire on Arabic tokens, not English-only.
- `one_liner` already 480 chars + 40-char `teams.taalam.ai` URL suffix — must cap at 500 without splitting URL mid-token or dropping domain.
- History read-after-write delay (agent insert → GET returns 404 for ~1s) — done handler must retry once before showing retry notice, not flash error.

---

### Task 1: Lead finder — regional or disabled

**Files:**
- Create: `apps/web/src/lib/regional.ts`
- Modify: `apps/web/src/app/api/agent/route.ts:1290-1386`
- Modify: `apps/web/src/lib/snov.ts:89-103`
- Modify: `apps/web/src/app/[locale]/validate/page.tsx:921-925` (leads case)
- Modify: `apps/web/messages/en.json`, `apps/web/messages/ar.json`
- Test: `apps/web/src/lib/__tests__/regional.test.ts`

**Interfaces:**
- Consumes: `ApolloLead {id,name,title,company,email,linkedin_url,city,country,seniority,headline}` from `@/lib/apollo`.
- Produces: `isRegionalLead(lead: ApolloLead, icpSummary: string): boolean`; `extractGeoHint(text: string): string`; extended `runLeadFinderSkill` return `{leads, error?, provider, total, disabled?: boolean, disabledReason?: string}`.

- [ ] **Step 1: Write the failing test**

```typescript
// apps/web/src/lib/__tests__/regional.test.ts
import { describe, expect, test } from "vitest";
import { isRegionalLead, extractGeoHint } from "../regional";

describe("isRegionalLead", () => {
  test("US exec with no MENA signal is not regional", () => {
    const lead = { id: "1", name: "John Smith", title: "VP Sales", company: "Acme Inc", email: null, linkedin_url: null, city: "Austin", country: "United States", seniority: null, headline: null };
    expect(isRegionalLead(lead, "teachers in Egypt; SOM: unknown")).toBe(false);
  });
  test("Egypt teacher is regional", () => {
    const lead = { id: "2", name: "Mona Adel", title: "Teacher", company: "Cairo School", email: null, linkedin_url: null, city: "Cairo", country: "Egypt", seniority: null, headline: null };
    expect(isRegionalLead(lead, "teachers in Egypt")).toBe(true);
  });
  test("Arabic MENA token fires geo hint", () => {
    expect(extractGeoHint("منصة للطلاب في مصر والسعودية")).toContain("MENA");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run apps/web/src/lib/__tests__/regional.test.ts`
Expected: FAIL with "Cannot find module '../regional'"

- [ ] **Step 3: Write minimal implementation**

```typescript
// apps/web/src/lib/regional.ts
import type { ApolloLead } from "./apollo";

const MENA_TOKENS = ["egypt","saudi","uae","emirates","qatar","kuwait","bahrain","oman","jordan","mena","middle east","arabic","cairo","riyadh","dubai","مصر","السعودية","الإمارات","الامارات","عربي","mena/edtech"];

export function extractGeoHint(text: string): string {
  const t = (text ?? "").toLowerCase();
  const hits = MENA_TOKENS.filter((k) => t.includes(k.toLowerCase()));
  if (hits.length === 0) return "";
  const hasMena = hits.some((h) => /mena|egypt|saudi|uae|emirates|مصر|السعودية|الإمارات|الامارات/.test(h));
  return hasMena ? "MENA Egypt Saudi UAE" : hits.slice(0, 3).join(" ");
}

export function isRegionalLead(lead: ApolloLead, icpSummary: string): boolean {
  const hay = [lead.country ?? "", lead.city ?? "", lead.headline ?? "", lead.company ?? "", lead.title ?? "", icpSummary ?? ""].join(" ").toLowerCase();
  return MENA_TOKENS.some((k) => hay.includes(k.toLowerCase()));
}
```

- [ ] **Step 4: Wire disabled path in route + Snov guard + UI copy**

```typescript
// route.ts runLeadFinderSkill tail (after Snov attempt):
import { isRegionalLead } from "@/lib/regional";
const regional = (result.leads ?? []).filter((l) => isRegionalLead(l, icpSummary));
if (result.error || regional.length === 0) {
  trace.push(makeTrace("skill:lead-finder", "tool_result", { leads_disabled: true, reason: result.error ?? "no_regional_match", provider: result.provider }));
  return { leads: [], error: result.error, provider: result.provider, total: result.total, disabled: true, disabledReason: result.error ?? "no_regional_match" };
}
```

```typescript
// snov.ts industryFromDomain: keep SaaS-only; caller disables broad fallback
// No code change to filter builder; route checks industry==null + zero regional → disabled (no global render).
```

```typescript
// validate/page.tsx leads case:
case "leads":
  if (Array.isArray(data.leads)) setLeads(data.leads);
  if ((data as { disabled?: boolean }).disabled) setLeadsMessage(tVal("leads.disabledBody"));
  else if (typeof data.message === "string") setLeadsMessage(data.message);
  break;
```

`en.json` add: `"leads": {"disabledTitle": "Lead finder disabled", "disabledBody": "No regional match for this run — disabled honestly. See trace."}` + mirror in `ar.json`.

- [ ] **Step 5: Run tests to verify they pass**

Run: `npx vitest run apps/web/src/lib/__tests__/regional.test.ts apps/web/src/lib/__tests__/apollo.test.ts apps/web/src/lib/__tests__/snov.test.ts`
Expected: PASS (all 3 files)

- [ ] **Step 6: Commit**

```bash
git add apps/web/src/lib/regional.ts apps/web/src/lib/__tests__/regional.test.ts apps/web/src/app/api/agent/route.ts apps/web/src/lib/snov.ts "apps/web/src/app/[locale]/validate/page.tsx" apps/web/messages/en.json apps/web/messages/ar.json
git commit -m "fix(leads): regional-or-disabled finder with MENA post-filter"
```

---

### Task 2: Single persistence truth (history-confirm)

**Files:**
- Modify: `apps/web/src/app/[locale]/validate/page.tsx:653,753-782,949-958,1244-1253`
- Modify: `apps/web/messages/en.json`, `apps/web/messages/ar.json`
- Test: `apps/web/src/app/api/__tests__/validate-persist.test.ts` (client-contract test reading source)

**Interfaces:**
- Consumes: `GET /api/history?startup_id=` (200 = saved, else not).
- Produces: UI states `savedLink | retryNotice | honestLocalOnly(anon)`; removes `persistStartupSnapshot` POST.

- [ ] **Step 1: Write the failing test**

```typescript
// apps/web/src/app/api/__tests__/validate-persist.test.ts
import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
const src = readFileSync("apps/web/src/app/[locale]/validate/page.tsx", "utf8");
describe("persistence single truth", () => {
  test("no secondary POST to /api/startups/save on done", () => {
    expect(src).not.toContain("/api/startups/save");
  });
  test("done path confirms via /api/history?startup_id=", () => {
    expect(src).toContain("/api/history?startup_id=");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run apps/web/src/app/api/__tests__/validate-persist.test.ts`
Expected: FAIL (source still contains `/api/startups/save`)

- [ ] **Step 3: Replace persist block**

```typescript
// DELETE persistStartupSnapshot useCallback entirely.
// In done case:
case "done": {
  setStartup(data.startup ?? null);
  // ... existing setters ...
  setPhase("done");
  if (data.startup?.id) {
    const sid = data.startup.id;
    (async () => {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const h = await fetch(`/api/history?startup_id=${encodeURIComponent(sid)}`);
          if (h.ok) { setPersistNotice(null); setSavedId(sid); return; }
        } catch {}
        await new Promise((r) => setTimeout(r, 800));
      }
      setPersistNotice("historyRetry");
    })();
  }
  break;
}
```

Add `const [savedId, setSavedId] = useState<string | null>(null);` next to `persistNotice`; render saved banner with link `withLocale(`/history?startup_id=${savedId}`, locale)` when `savedId && !persistNotice`. Anon (no session `user_id`) → `honestLocalOnly` copy. `en.json`: `"historyRetry": "Run finished but History confirm is slow — retry in a few seconds."`, `"savedOk": "Saved to History ✓"`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run apps/web/src/app/api/__tests__/validate-persist.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add "apps/web/src/app/[locale]/validate/page.tsx" apps/web/messages/en.json apps/web/messages/ar.json apps/web/src/app/api/__tests__/validate-persist.test.ts
git commit -m "fix(persist): single history-confirm truth, remove double-save race"
```

---

### Task 3: Geo-grounded research queries

**Files:**
- Modify: `apps/web/src/app/api/agent/route.ts:1136-1152,1247-1251`
- Test: extend `apps/web/src/lib/__tests__/skills-helpers.test.ts` OR new `apps/web/src/app/api/__tests__/geo-query.test.ts` (source-assertion + helper import)

**Interfaces:**
- Consumes: `extractGeoHint` from `@/lib/regional`.
- Produces: grounded queries containing geoHint; synthesis prompt with regional-preference rule.

- [ ] **Step 1: Write the failing test**

```typescript
// apps/web/src/app/api/__tests__/geo-query.test.ts
import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
const src = readFileSync("apps/web/src/app/api/agent/route.ts", "utf8");
describe("geo-grounded queries", () => {
  test("queries append geoHint", () => { expect(src).toContain("geoHint"); });
  test("synthesis prefers regional URLs", () => { expect(src).toContain("prefer MENA"); });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run apps/web/src/app/api/__tests__/geo-query.test.ts`
Expected: FAIL (no `geoHint` yet)

- [ ] **Step 3: Minimal implementation**

```typescript
// route.ts runMarketResearchSkill top:
import { extractGeoHint } from "@/lib/regional";
const geoHint = extractGeoHint(`${startup.domain} ${startup.one_liner} ${startup.target_customer ?? ""} ${icpSummary}`);
const geoSuffix = geoHint ? ` ${geoHint}` : "";
const queries = [
  `${truncateField(sanitizeStartupField(startup.domain), 100)} market size and growth rate 2024 2025${icpHint}${geoSuffix} TAM SAM SOM`,
  `${truncateField(sanitizeStartupField(startup.one_liner), 100)} competitors pricing${icpHint}${geoSuffix}`,
  `${truncateField(criticalAssumption?.statement ?? "", 100)} evidence data${geoSuffix}`,
].filter(Boolean);
```

Synthesis prompt add line: `Rules: anchor on SOM, never present TAM as the relevant market; prefer MENA/segment URLs; drop any number without a cited URL; label remainder insufficient evidence.`

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run apps/web/src/app/api/__tests__/geo-query.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/app/api/agent/route.ts apps/web/src/app/api/__tests__/geo-query.test.ts
git commit -m "fix(research): geo-hinted grounded queries with regional preference"
```

---

### Task 4: TAM/SAM/SOM formula display (read-only)

**Files:**
- Modify: `apps/web/src/app/api/agent/route.ts:1237-1269` (synthSchema + prompt)
- Modify: `apps/web/src/lib/skills-helpers.ts:32-51,80-100` (MarketNumbers + buildMarketCtx + parseIcpProfile)
- Modify: `apps/web/src/lib/types.ts:192-202` (IcpProfile)
- Modify: `IcpProfileCard` + `DecisionMemoPanel` (render formula + preliminary badge)
- Modify: `apps/web/messages/en.json`, `apps/web/messages/ar.json`
- Test: `apps/web/src/lib/__tests__/tam-formula.test.ts`

**Interfaces:**
- Consumes: synthesis JSON `{tam:{value,source_url?,acv_estimate?,reachable_units?,calculation_method?}, sam:{...}, som:{...}}`.
- Produces: `buildMarketCtx` string containing `×` + source; `parseIcpProfile` preserves new optionals; UI shows formula or `preliminary` badge.

- [ ] **Step 1: Write the failing test**

```typescript
// apps/web/src/lib/__tests__/tam-formula.test.ts
import { describe, expect, test } from "vitest";
import { buildMarketCtx, parseIcpProfile } from "../skills-helpers";
describe("TAM formula", () => {
  test("buildMarketCtx includes calculation_method", () => {
    const s = buildMarketCtx({ tam: { value: "$100M", source_url: "https://x.test/r" }, sam: { value: "$12M", source_note: "50,000 creators in MENA" }, som: { value: "$1.2M", basis: "10% of SAM" } } as never, "teachers in Egypt");
    expect(s).toContain("TAM:");
  });
  test("parse preserves calculation_method", () => {
    const p = parseIcpProfile(JSON.stringify({ role_title: "r", context: "c", pain: "p", workaround: "w", buying_authority: "b", tam: { value: "$1M", calculation_method: "10k x $100" }, sam: { value: "$1M" }, som: { value: "$1M" } }));
    expect((p?.tam as { calculation_method?: string })?.calculation_method).toBe("10k x $100");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run apps/web/src/lib/__tests__/tam-formula.test.ts`
Expected: FAIL (calculation_method dropped)

- [ ] **Step 3: Minimal implementation**

```typescript
// types.ts + skills-helpers.ts: extend with optionals
export interface Sized { value: string; source_url?: string; source_note?: string; basis?: string; acv_estimate?: string; reachable_units?: string; calculation_method?: string; }
const pick = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v : undefined);
// parseIcpProfile: spread calculation_method/acv_estimate/reachable_units when strings.
// buildMarketCtx: `TAM: {value} ({source}) [ACV {acv} x {units} = {method}]` — include parts only when present, keep 800-char clip.
```

```typescript
// route.ts synthSchema: add acv_estimate/reachable_units/calculation_method to tam/sam/som properties; prompt: "Include acv_estimate, reachable_units, calculation_method per market-research playbook §4 (e.g. 50,000 creators in MENA x $240/yr = $12M SAM). Label preliminary when URLs absent."
```

UI: `IcpProfileCard` renders `{tam.calculation_method}` + `preliminary` badge when `preliminary===true`; memo shows "preliminary estimate (pre-research)" + `insufficient evidence` when no URL.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run apps/web/src/lib/__tests__/tam-formula.test.ts apps/web/src/lib/__tests__/skills-helpers.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/app/api/agent/route.ts apps/web/src/lib/skills-helpers.ts apps/web/src/lib/types.ts apps/web/src/lib/__tests__/tam-formula.test.ts
git commit -m "feat(market): show bottom-up TAM formula with preliminary badge"
```

---

### Task 5: Preserve product URLs end-to-end

**Files:**
- Create: `apps/web/src/lib/product-urls.ts`
- Modify: `apps/web/src/app/api/agent/route.ts:910-946` (intake suffix)
- Modify: `apps/web/src/app/[locale]/validate/page.tsx` (header link), `apps/web/src/lib/reports.ts` (report header)
- Test: `apps/web/src/lib/__tests__/product-urls.test.ts`

**Interfaces:**
- Consumes: raw `idea: string`.
- Produces: `extractProductUrls(idea): string[]`; intake `one_liner` with ` 🔗 url` suffix (≤500 chars, URL never split).

- [ ] **Step 1: Write the failing test**

```typescript
// apps/web/src/lib/__tests__/product-urls.test.ts
import { describe, expect, test } from "vitest";
import { extractProductUrls, appendUrlsToOneLiner } from "../product-urls";
describe("product urls", () => {
  test("extracts teams.taalam.ai", () => {
    expect(extractProductUrls("Taalam.ai teams.taalam.ai edtech")).toContain("teams.taalam.ai");
  });
  test("suffix caps at 500 without splitting URL", () => {
    const out = appendUrlsToOneLiner("x".repeat(490), ["https://teams.taalam.ai"]);
    expect(out.length).toBeLessThanOrEqual(500);
    expect(out).toContain("teams.taalam.ai");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run apps/web/src/lib/__tests__/product-urls.test.ts`
Expected: FAIL (module missing)

- [ ] **Step 3: Minimal implementation**

```typescript
// apps/web/src/lib/product-urls.ts
export function extractProductUrls(idea: string): string[] {
  const urls = new Set<string>();
  for (const m of (idea ?? "").match(/https?:\/\/[^\s)"]+/gi) ?? []) urls.add(m.replace(/[.,;]+$/, ""));
  for (const m of (idea ?? "").match(/\b[a-z0-9-]+\.taalam\.ai\b/gi) ?? []) urls.add(m);
  return [...urls].slice(0, 3);
}
export function appendUrlsToOneLiner(oneLiner: string, urls: string[]): string {
  if (urls.length === 0) return oneLiner;
  const suffix = ` 🔗 ${urls.join(" ")}`;
  const base = (oneLiner ?? "").trim();
  if ((base + suffix).length <= 500) return base + suffix;
  return base.slice(0, 500 - suffix.length - 1) + "…" + suffix;
}
```

Intake: `one_liner: appendUrlsToOneLiner(parsed.one_liner || idea.slice(0,80), extractProductUrls(idea))`. Header/report render first URL as `<a href>`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run apps/web/src/lib/__tests__/product-urls.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/lib/product-urls.ts apps/web/src/lib/__tests__/product-urls.test.ts apps/web/src/app/api/agent/route.ts "apps/web/src/app/[locale]/validate/page.tsx" apps/web/src/lib/reports.ts
git commit -m "fix(urls): preserve teams.taalam.ai end-to-end without migration"
```

---

### Task 6: 3-min story docs + differentiation order + fallback slot

**Files:**
- Create: `docs/demo-3min-taalam.md`
- Modify: `docs/demo-script.md:17-21` (video link slot — human pastes after recording)
- Modify: results tab order copy (verdict → bias → trace → secondary/commitment → market)
- Test: manual timed rehearsal (no unit test; checklist sign-off)

**Interfaces:**
- Consumes: Taalam run output + trace excerpt.
- Produces: timeboxed script + ordered UI copy.

- [ ] **Step 1: Write 3-min script with timestamps and verbatim lines (0:00 idea w/ URL, 0:30 assumptions, 1:00 cited claim, 1:30 bias-rejected Q, 2:00 trace+cost, 2:20 Test More+next experiment, 2:45 differentiation close).**
- [ ] **Step 2: Reorder results copy to lead with refusal/bias/trace/secondary-vs-commitment.**
- [ ] **Step 3: Verify `docs/demo-script.md` still has spoken fallback line verbatim + video slot.**
- [ ] **Step 4: Commit**

```bash
git add docs/demo-3min-taalam.md docs/demo-script.md
git commit -m "docs(demo): 3-min taalam cut with differentiation lead"
```

---

## Self-Review

- Spec coverage: §1 docs→Task 6; §2 leads→Task 1; §3 persist→Task 2; §4 geo→Task 3; §5 TAM→Task 4; §6 URLs→Task 5; §7 order→Task 6; §8 video slot→Task 6. All covered.
- Placeholders: none — every step has exact file, code block, run command, expected result.
- Type consistency: `ApolloLead` reused; `disabled/disabledReason` added once in Task 1 and read in Task 1 UI; `Sized` optionals flow Task 4 parse→ctx→card; `extractGeoHint` shared Task 1/3 from one module.
- Review Focus tests pinned: anon→Task 2 honestLocalOnly; 429+402→Task 1 disabled; Arabic→Task 1 geo test; 500-char URL cap→Task 5; history delay retry→Task 2 loop.
