# Free-Only Capability Expansion — Design Spec

**Date:** 2026-10-11
**Status:** Review-loop hardened v5 (4 review rounds + 2 parallel engineering reviews — adversarial + implementation-feasibility — applied; verdict FEASIBLE, zero Critical findings remaining)
**Precedent spec:** `2026-10-11-taalam-polish-design.md` (golden-path polish, merged as `7ba6a9a`)
**Source-of-truth skill:** `.agents/skills/validation-copilot-spec/SKILL.md` (spec v2.3 — §2 budget line amended by §3.4 below)

---

## 1. Intent

Feed Validation Copilot with the strongest capabilities observed in competitor
research (Buildpad, ValidatorAI, IdeaProof, PitchBob) while staying **free-only**:

- Real market figures with citations (competitors ground numbers; we must too).
- Demand sanity signals before sizing.
- Methodology depth: competitor teardown, pricing, interviews, smoke tests,
  financial model, MVP scoping.
- Lead-data hygiene via waterfall over **existing** providers.

**User constraints (explicit):** all three waves in one spec; free API tier only
(no Crunchbase/Cognism/Hunter/ZoomInfo paid keys); Approach A (deterministic
tools + playbook skills, no new tables).

## 2. Naming & Scope Boundaries

- Spec v2.3 §10 reserves P0/P1/P2 for hackathon scope freeze → this program uses
  **Wave 1 / 2 / 3**. No collision with §10 labels.
- **In scope:** 2 new tools, stats-tool extension (+5 deterministic ops), type
  union + DB CHECK widening (types + one CHECK-widening migration per §3.5),
  6 skill playbooks + stage integrations with **named persistence carriers**
  (jsonb/SSE/text — no new tables/columns), lead waterfall hardening, seeded
  re-run affordance (client-side), doc amendment (SKILL.md budget line),
  i18n, TDD tests.
- **Out of scope:** paid APIs; cron/scheduled monitoring (post-hackathon P2 per
  §10); HERMAS loop; any change to Router/Planner/Verifier structure; WhatsApp;
  Exa-organization search (does not exist — generic Exa web-search only).

## 3. Non-Negotiables (inherited, with amendments)

1. Verifier never skipped; input stays `plannerSummary + groundedEvidence`
   (new tool results enter as evidence entries — verifier code untouched).
2. All arithmetic that reaches the user goes through the `stats` tool (§5.3
   extends it with deterministic multiply/subtract/divide/growth_pct/cagr ops —
   LLM never multiplies/subtracts in free text).
3. Every factual claim carries a source URL or is labeled
   `insufficient evidence`.
4. **Budget (amended):** $0.50 / **20** tool calls / 90s per task. Amendment
   reason: current pipeline hard-counts 14 of 15 (route.ts:2507) — adding
   market_data (+1) + demand_signal (+1) would 429-abort at the memo gate.
   Same task MUST: (a) edit `BUDGET.MAX_TOOL_CALLS` 15→20 in utils.ts;
   (b) update the hardcoded `toolCalls += 4; … 3 * extractUsageCost` metering
   at route.ts:2507-2508 to count the new calls; (c) update the guard test
   `budget-metering.test.ts:20` (`isBudgetExceeded(0,15)` flips); (d) amend
   source-of-truth SKILL.md §2 line "max 15 tool calls" → "max 20 tool calls"
   (doc-only, keeps skill from contradicting code); (e) update the client
   display constant `max: 15` in the callsUsed header
   (validate/page.tsx:1066) → 20 (otherwise UI shows X/15 after the bump);
   (f) README.md:80 also says 15 calls — same doc-line fix as (d). $ and 90s
   unchanged.
5. RLS untouched; no new tables; no new columns. **One migration allowed
   (narrowed exception):** a CHECK-constraint widening on
   `evidence.source_type` (see §5.0) — constraint-list relaxation only, no
   schema surface change. All other new blocks ride existing jsonb columns,
   SSE fields, or existing text columns — carriers named per feature below.
6. New UI strings: i18n en + ar, latin digits.
7. UNTRUSTED wrap for any fetched/rendered external content.
8. Prospect research-only: Apollo/Snov/Exa stay search+enrich; no outreach.

## 4. Architecture Decision (Approach A — approved)

Deterministic tools in the executor + methodology playbooks in
`packages/skills/*/playbook.md`, wired into the **existing fixed pipeline**
(intake → mapping → icp-sizing → market-research → experiments → leads →
analyzer → memo → investor-readiness). Router intent flow unchanged (fixed
sequence; no new intents).

Free-tier sources only:

| Source | Auth | Used by |
|---|---|---|
| World Bank Indicators API | none | `market_data` |
| FRED API | free `FRED_API_KEY` (optional) | `market_data` |
| Google Trends (unofficial explore endpoint, best-effort) | none | `demand_signal` |
| Wikipedia Pageviews API (official, stable fallback) | none | `demand_signal` |
| Existing grounded_search / Apollo / Snov / Exa-web | existing keys | research, waterfall |

## 5. Wave 1 — Market Data + Competitor Teardown

### 5.0 Type union + DB CHECK widening (prerequisite task)

- `Evidence.source_type` is a closed union (`"web_search"|"interview"|"survey"|
  "preorder"|"usage_data"` — types.ts:77). Widen it to add
  `"world_bank"|"fred"|"google_trends"|"wikipedia"`.
- **DB CHECK constraint (load-bearing — evidence persistence silently drops
  rows otherwise):** `evidence.source_type` carries
  `check (source_type in ('web_search','interview','survey','preorder',
  'usage_data'))` (schema-unified.sql:107 / migration
  20240101000000:95 — no later migration relaxes it). Without a widening
  migration, the multi-row insert at route.ts:2696-2704 violates the check,
  the un-captured `{ error }` swallows the failure, and the **entire evidence
  batch is dropped** (SSE still renders live; reload/resume evidence empty).
  Same task MUST ship ONE migration: drop the old check constraint
  (`evidence_source_type_check` — Postgres auto-name for inline check) and
  re-add it with the four new values (constraint-list relaxation only — no
  new tables, no new columns, RLS policies untouched). **In-repo schema
  copies MUST be updated in the same task** (two sources of truth otherwise):
  `packages/db/schema-unified.sql:107` (README:192 names it source of truth;
  CI prints its hash) and the superseded `packages/db/schema.sql:46-47`
  (still in repo — keep consistent or annotate superseded). Also harden the
  insert site: capture `{ error }` and push a `trace` warning on failure
  (fail-soft, never throw mid-pipeline — Supabase client does not throw).
- Same task: fix grounded-count header filter `source_type === "web_search"`
  (page.tsx:1402) **and** the dormant duplicate filter
  (`research-label.ts:16` — export + tests only today) to count all grounded
  `source_type`s (new rows must not be mislabeled ungrounded).

### 5.1 New tool: `market_data`

- **File placement:** new module `packages/tools/market-data.ts`, added to the
  `packages/tools/index.ts` barrel (no tool registry exists — the pipeline
  calls tools as direct function imports; `packages/tools` has no zod, typed
  direct calls only). Wired by a new inline call inside
  `runMarketResearchSkill` (route.ts:1143+) between the grounded-search loop
  end (route.ts:1240) and synthesis start (route.ts:1242), with manual
  metering bump (see below) — this is how every "tool" in this system is
  wired (no registry/dispatch exists).

```
Input:  { indicators: string[],         // World Bank codes: ['SP.POP.TOTL',
                                        // 'NY.GDP.MKTP.CD', 'SP.POP.1564']…
          countries: string[],          // ISO2 — derived via §5.1a mapping
          years?: { from: number, to: number } }   // default last 3 years
Output: { values: [{ country, year, value, unit, indicator,
                     source_name, source_url }],
          insufficient?: boolean }
```

- Multi-indicator input in ONE executor call (keeps metering at +1; synthesis
  needs population AND GDP denominators — single `indicator: string` would
  force 2 calls and break the metering assumption).
- Single operation only (no `'series'` variant — FRED folded in as optional
  fallback for the same indicator semantics when World Bank lacks a series and
  `FRED_API_KEY` is set; if absent, skip silently).
- Rules: every value MUST carry `source_name` + `source_url` (https). API
  failure → `{ values: [], insufficient: true }` — never fabricated numbers
  (fetch_page rule).
- **§5.1a ISO2 mapping (required):** `extractGeoHint` returns free text
  ("MENA Egypt Saudi UAE" — regional.ts:6-12), NOT ISO2. Adapter owns a static
  name→ISO2 map: country names (Egypt→EG, Saudi→SA, UAE→AE, Qatar→QA,
  Kuwait→KW, Bahrain→BH, Oman→OM, Jordan→JO, Morocco→MA, Tunisia→TN,
  Algeria→DZ, Iraq→IQ, Lebanon→LB) + common city tokens (cairo→EG, riyadh→SA,
  dubai→AE) + common Arabic-script tokens (مصر→EG, السعودية→SA, الإمارات→AE);
  unmapped tokens dropped; zero countries after mapping →
  `{ insufficient: true }` (no default-country guessing).
- **Evidence shape (load-bearing):** results appended to `allResults`
  (route.ts:1163) — the array returned by `runMarketResearchSkill` that becomes
  `allEvidence` → `splitEvidenceByGrounding` (route.ts:2598) — as **full
  `Evidence` rows**, never bare `{claim, url}`: `{ evidence_type: 'secondary',
  claim: '<value+unit+year+country+indicator>', source_type: 'world_bank'|
  'fred', source_url, grounding_status: 'grounded', strength: 'opinion' }`.
  **`strength` pinned to `'opinion'`** — the secondary-evidence ceiling per
  route.ts:1213 comment, and `evidence.strength` carries its own DB CHECK
  (schema-unified.sql:110: opinion|intent|time_given|contact_shared|
  commitment) — any other tier re-introduces the silent batch-drop failure
  mode §5.0 fixes. Bare shapes fail `isGroundedEvidence`
  (skills-helpers.ts:204-211) and are silently withheld from
  verifier/memo/persistence. Field set mirrors grounded_search's
  evidence-construction pattern (route.ts:1204-1215).
- **Append position (critical — slice caps):** synthesis consumes
  `allResults.slice(0, 12)` (route.ts:1268) and the UI renders
  `secondaryEvidence.slice(0, 8)` (page.tsx:1418). Grounded-search rows
  (~6-18) would push appended market_data rows past both caps. Therefore new
  grounded rows are **prepended (unshift) to `allResults`** in the same task,
  so they occupy the first slots of both slices; cap values unchanged.
- Wired between the grounded-search loop end (route.ts:1240) and synthesis
  start (route.ts:1242); synthesis prompt gains one sentence: anchor
  population/GDP denominators on market_data values, cite source_url in
  `calculation_method`.
- Metering: the same task edits route.ts:2507-2508 hardcoded counter
  (`toolCalls += 4` → += 5 research calls incl. market_data; add its usage
  cost).

### 5.1b Synthesis `market_sizing` carrier (acceptance path)

- Synthesis `market_sizing` (incl. `calculation_method` citing World Bank
  source_url) currently rides only inside the `trace` payload of the done
  event (route.ts:1287, done event includes full trace route.ts:2767-2785)
  and feeds `marketCtx` prompt text (route.ts:2521-2523) — not a first-class
  field clients can render without parsing the trace blob. **Carrier:** new
  top-level SSE field `market_sizing` on the `done` event (same pattern as
  `leads`, route.ts:2766-2785) → lightweight `MarketSizingNote` card in
  validate page (server-safe component, ProductLinkChip precedent). Card
  rendering rule: display the **SOM** tier's `calculation_method` when
  present, else SAM, else TAM (first defined wins — tiers come from the
  synthesis `sizedProps` block, route.ts:1248; tam/sam/som literals at
  1258-1260); linkify any https URL found in the
  method text; if synthesis failed and the field is absent/empty, render
  nothing (no placeholder). i18n en+ar card chrome. This makes acceptance
  criterion 1's second clause achievable on live runs; resume shows the World
  Bank evidence citation (first clause) via EvidenceCard (note: the first-8
  guarantee holds for live SSE runs; post-reload evidence order is
  DB-dependent — acceptable, documented).

### 5.2 Skill: competitor-teardown-coach

- New `packages/skills/competitor-teardown/playbook.md`: teardown dimensions
  (positioning, pricing signals, funding signals, feature gaps, regional fit),
  each requiring a grounded_search citation or `insufficient evidence`.
  Funding signals via grounded_search only (no Crunchbase — free-only rule).
- `runMarketResearchSkill` synthesis schema change (stated explicitly):
  `competitors` moves from `string[]` (route.ts:1261-1263) to objects
  `{ name, positioning?, pricing_signal?, funding_signal?, feature_gap?,
     regional_fit? }` where each populated field carries its citation URL inline
  or is the string `insufficient evidence`. **URL-provenance rule:** only
  URLs that came from this run's grounded_search results (already in
  `allResults` with `source_type: 'web_search'`) may be cited — the synthesis
  prompt states this; LLM-invented URLs are not evidence rows and stay inside
  the competitors object (trace + SSE only), never enter `allResults`
  (no fabricated source_type: web_search rows).
- **Persistence carrier (named):** synthesis `competitors` (currently
  trace-only, route.ts:1287) surfaced as a new SSE field on the `done` event
  alongside `leads` (same pattern route.ts:2766-2785). **Plumbing mechanism
  (named):** the executor already reverse-traces `market_sizing` out of the
  skill trace at route.ts:2514-2516 — reuse the exact same pattern to extract
  `competitors` at the done-event construction site (no return-signature
  widening needed; trace payload already carries it via the existing
  route.ts:1287 push). New lightweight `CompetitorTeardown` card in validate
  page (server-safe component, ProductLinkChip precedent; client SSE cast at
  page.tsx:871-891 extended + new state/cards); i18n en+ar for card chrome.
  Competitor claims with URLs already flow as secondary evidence rows via the
  grounded_search loop that produced them (no separate append site needed —
  the evidence rows pre-exist; the competitors objects reference them).
  Resume/history: live-run card is SSE-only; reload shows the evidence
  citations (documented, acceptable). **Accepted residual risk:** the card
  can display an LLM-invented URL (guard is prompt-level only); verifier and
  evidence rows are unaffected — a card-side "URL ∈ run's grounded_search
  results" display filter is a possible later hardening, not in scope here.

### 5.3 Stats tool extension (deterministic arithmetic ops)

- `packages/tools/stats.ts` currently exports exactly 4 ops (sampleStats,
  seanEllisScore, responseRate, confidenceInterval). Wave 1 adds **5 pure
  ops** — `multiply(a, b)`, `subtract(a, b)`, `divide(a, b)` (guard
  divide-by-zero → `{ insufficient: true }`, never Infinity/NaN),
  `growth_pct(from, to)` = `(to − from) / from × 100` (from=0 →
  insufficient), `cagr(from_value, to_value, years)` = `((to_value /
  from_value) ^ (1 / years) − 1) × 100` (from_value=0 or years≤0 →
  insufficient, never NaN/Infinity) — each returning exact numbers, no
  rounding, no date logic.
- Constraint (§3.2): financial-model and pricing skills MUST route every
  number that reaches the user through these ops (the LLM must not
  multiply/subtract in free text); existing 4 ops untouched (regression test
  pins them). **Same task also extends:** the explicit re-export list at
  `utils.ts:11-16` (route.ts imports stats through this bridge) and the
  pin-list in `stats-single-source.test.ts:9-14` (asserts the 4 names by
  reference — adding ops breaks nothing, but the pin list must grow to 9).
- Consumers: financial-model-coach P&L lines (rev − cost via subtract;
  margin % via divide; growth via growth_pct/cagr) and pricing-strategy
  positioning arithmetic.

## 6. Wave 2 — Demand Signal + Three Methodology Skills

### 6.1 New tool: `demand_signal`

- **File placement:** new module `packages/tools/demand-signal.ts`, added to
  the `packages/tools/index.ts` barrel; wired as an inline call inside
  `runMarketResearchSkill` (same no-registry pattern as §5.1).

```
Input:  { query: string, geo?: string }        // topic; ISO2 via §5.1a map
Output: { trend: [{ month, value_norm }], provider: 'google_trends'|'wikipedia',
          source_url, insufficient?: boolean }
```

- Waterfall (fail-soft): Google Trends unofficial endpoint (best-effort,
  ToS-fragile → single attempt, no retry) → Wikipedia Pageviews (official) →
  `{ insufficient: true }`. Never fabricates a curve.
- **Title resolution (Wikipedia path):** Pageviews needs a page title — adapter
  resolves query→title via Wikipedia's free `action=query&list=search` API
  (one extra HTTP call inside the tool, NOT a separate executor tool call);
  no hit → skip to insufficient.
- Wired in market-research before synthesis: "demand sanity check" sentence in
  the prompt; result appended to `allResults` as a full Evidence row
  (`source_type: 'google_trends'|'wikipedia'` — union widened per §5.0,
  `evidence_type: 'secondary'`, `grounding_status: 'grounded'`,
  **`strength: 'opinion'`** — same pinned tier as §5.1, same CHECK-violation
  failure mode), **prepended like §5.1** (same slice-cap rule).
- Cache: in-memory TTL Map created **inside the per-request skill call**
  (never module scope — Next.js warm-invocation leak). Metering: +1 call in
  route.ts:2507 counter (Wave 2 task; running total research calls 6).

### 6.2 Skills (playbook + stage integration + named carriers)

**Wiring mechanism (load-bearing — playbooks are doc-only):** there is NO
runtime playbook loading (zero imports of playbook.md in code); prompts are
hardcoded in `run*Skill` functions. Every skill below therefore requires a
**prompt edit inside its named stage function** plus, for new design keys, a
**responseSchema extension** (Gemini strips undeclared props — schema at
route.ts:1432-1460) and a **construction-site extension** (route.ts:1552-1560)
and a **TS interface extension** (`ExperimentDesign`, types.ts:150-159 —
excess-property checks fail typecheck otherwise). The playbook.md is the
human-facing methodology doc; the prompt edit is the machine wiring.

| Skill | Stage function (prompt-edit site) | Adds | Carrier (no migration) |
|---|---|---|---|
| pricing-strategy-coach | `runDecisionMemoSkill` (route.ts:1693+) prompt | `pricing_note`: competitor price signals + positioning; `preliminary` label when ungrounded | **Memo `rationale` text** (decisions.rationale column persists for ALL verdicts — no scorecard dependency): prompt mandates a "Pricing:" paragraph in rationale when signals exist; pricing evidence rows (URLs) persist as citations. No jsonb key — scorecard is investor-only and gated by `shouldRunInvestorReadiness` (skills-helpers.ts:15-18), unusable for stop/test_more verdicts. (No SSE extra — rationale text + evidence citations fully cover the resume/live paths.) |
| customer-interview-coach | `runExperimentDesignerSkill` (route.ts:1419+) prompt + responseSchema (1432-1460) + construction (1552-1560) + `ExperimentDesign` type (types.ts:150-159) | interview script (Mom-Test: past-behavior only, no hypotheticals — reuses deterministic leading-question filter route.ts:1513-1545) | `experiments.design.interview_script` (design is jsonb, packages/db/schema-unified.sql:122) |
| landing-page-smoke-test | `runExperimentDesignerSkill` (route.ts:1419+) — same schema/type edits as above | 7-day smoke-test option + LP copy draft (headline/value prop/CTA, L1 draft) | Reuses existing `type: 'landing_page'` enum (types.ts:79) + `experiments.design.smoke_test` jsonb (headline, days, copy_draft). Ranking rule: playbook defines cost (setup hours) desc-tiebreak by evidence strength — no new enum values |

## 7. Wave 3 — Waterfall Hygiene + Financial Model + MVP Scope + Re-run

### 7.1 Lead waterfall (deterministic, existing providers)

- **Order: Apollo → Snov only** (Exa-organization does not exist — dropped).
  Fix zero-lead fallthrough: Apollo HTTP success with 0 regional leads currently
  returns disabled immediately (route.ts:1396-1400) — waterfall must continue
  to Snov when the result set is empty, not only on `result.error`.
- Hygiene gate appended (new): disposable-domain filter (`temp-mail-domains.ts`
  `isTempMailDomain` — exists but currently unwired in lead flow), email syntax
  check; regional post-filter `isRegionalLead` **already applied**
  (route.ts:1353,1396) — reused, not re-added.
- Trace: provider + filter outcome per lead (`tool` actor).

### 7.2 Skills

**Wiring mechanism:** same as §6.2 — prompt edit inside the named stage
function + responseSchema + construction + TS interface extension for new
jsonb keys.

| Skill | Stage function (prompt-edit site) | Adds | Carrier |
|---|---|---|---|
| financial-model-coach | `runInvestorReadinessSkill` (route.ts:1884+) prompt + responseSchema (route.ts:1896-1920) + `parseInvestorScorecard` (skills-helpers.ts:136-159 — builds a FRESH object, extra keys are DROPPED today — parser must retain `financial_sketch`) + `InvestorScorecard` TS interface | P&L sketch from TAM/ACV inputs; all math via stats §5.3 ops; assumptions labeled | `financial_sketch` key on `decisions.scorecard` jsonb via `buildDecisionInsert` (skills-helpers.ts:179). Investor stage only runs on go/iterate verdicts (`shouldRunInvestorReadiness` skills-helpers.ts:15-18) — stop/test_more runs have no persisted sketch (matches existing investor gating, documented). |
| mvp-scoper-coach | `runExperimentDesignerSkill` (route.ts:1419+) — same schema/type edits as §6.2 experiment skills | smallest-testable-MVP definition; never full build first (echoes source-of-truth playbook §4 experiment-designer rule "Never recommends a full build as the first test") | `experiments.design.mvp_scope` jsonb |

### 7.3 Seeded re-run (monitoring — minimal form; corrected)

- No cron (§10 P2). Runs are create-only (intake mints fresh id; persistence
  INSERT-only route.ts:2665-2675) — **no update/re-run server path exists and
  none is built.** The affordance is client-side: a "Re-run validation" button
  on the history card navigates to the validate form with the startup's
  **`one_liner`** as the `?idea=` query param (history API returns
  `one_liner` at history/route.ts:225; the raw original idea text is NOT
  persisted anywhere client-reachable — `one_liner` is the only faithful
  approximation available). The validate page already reads `?idea=` and
  prefills (page.tsx:661-664) — **the link MUST use `?idea=` only, never
  `?startup_id=`** (that param triggers resume mode, page.tsx:700+, which is
  a different flow). Zero server change; competitor/funding data re-fetched
  naturally by the fresh run.

## 8. Testing (TDD, RED→GREEN per task)

**Test locations & commands:** vitest include globs are
`src/lib/__tests__/**/*.test.ts` + `src/app/api/**/*.test.ts`
(apps/web/vitest.config.ts:7) — new tests MUST land inside them (packages/tools
tests are imported via relative path from apps/web tests, e.g.
stats-properties.test.ts:7). Per-task gates, run from `apps/web`:
`npm run lint`, `npm run typecheck`, `npm run test:ci`. Source-assertion
pattern precedent: budget-metering.test.ts:24-65 (readFileSync route.ts +
toMatch). i18n: add keys to BOTH messages/en.json and ar.json (parity enforced
by i18n-keys.test.ts).

- `market-data.test.ts`: contract shape (multi-indicator), full-Evidence-row
  construction (source_type + grounding_status + https source_url + strength
  present), ISO2 mapping (Egypt→EG, cairo→EG, مصر→EG; unmapped → insufficient),
  fail-soft on API error, no-fabrication.
- `demand-signal.test.ts`: waterfall order (trends→wikipedia→insufficient),
  title-resolution skip path, cache scope (no module-level Map).
- Stats extension tests: multiply/subtract/divide/growth_pct/cagr exact values;
  existing 4 ops regression.
- Source-assertion tests: prompt wiring sentences (data/demand/teardown),
  metering counter updated (route.ts source contains new counts),
  `BUDGET.MAX_TOOL_CALLS === 20` in utils.ts, SKILL.md budget line updated,
  playbook files exist with hard-rule sections, SourceType union widened
  (types.ts + DB check constraint widened in migration — assert constraint
  list contains new values).
- **Done-event carrier tests (load-bearing for AC1/AC2):** source-assert
  that the `done` SSE payload includes `market_sizing` and `competitors`
  fields alongside `leads` (route.ts:2766-2785 region), and that synthesis
  `competitors` is the object shape (§5.2), not `string[]`.
- Waterfall test: Apollo-empty→Snov fallthrough + hygiene filters + regional
  reuse; pricing (rationale path)/interview/smoke/mvp/financial carriers
  persist via jsonb/text keys.
- Related suites + `tsc --noEmit` green per task; i18n key tests for new
  strings.

## 9. Acceptance Criteria (rewritten to achievable render paths)

1. A MENA market run: at least one World Bank figure appears as a secondary
   evidence row with **clickable source_url** (EvidenceCard — prepended rows
   guaranteed inside the first-8 render slice) AND the synthesis
   `calculation_method` (citing the World Bank source_url) renders on the live
   run via the `market_sizing` SSE card (§5.1b).
2. Competitor teardown renders on the live run (SSE card) with dimensions;
   ungrounded items labeled `insufficient evidence`; reload shows citations via
   evidence rows.
3. Demand sanity check renders a labeled trend (evidence citation) or honest
   `insufficient`.
4. New skills reachable through their stages; jsonb/text carriers survive
   reload (interview_script / smoke_test / mvp_scope / financial_sketch read
   back from DB on resume; pricing paragraph persisted in decisions.rationale
   for all verdicts).
5. Leads: Apollo-empty falls through to Snov; disposable domains + syntax
   filtered; provider/filter visible in trace.
6. Zero paid keys required; budget 20-call ceiling holds with new calls
   counted (guard test updated); verifier/RLS/i18n verified by existing guard
   tests + new task tests.

## 10. Delivery

SDD per wave (fresh implementer + spec/quality review each task), ledgers under
`.superpowers/sdd/2026-10-11-free-capability/`. **Waves ship strictly
sequentially** — all three edit the same ~2824-line `route.ts`, so parallel
wave work would conflict; Wave 1 fully reviewed+merged before Wave 2 starts,
etc. Final whole-branch review before merge.
