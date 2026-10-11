# Free-Only Capability Expansion — Design Spec

**Date:** 2026-10-11
**Status:** Review-loop hardened (2 adversarial reviews applied — v2)
**Precedent spec:** `2026-10-11-taalam-polish-design.md` (golden-path polish, merged as `7ba6a9a`)
**Source-of-truth skill:** `.agents/skills/validation-copilot-spec/SKILL.md` (spec v2.3)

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
- **In scope:** 2 new tools, stats-tool extension (+3 deterministic ops), 6 skill
  playbooks + stage integrations with **named persistence carriers** (all
  jsonb/TXT — no migrations), lead waterfall hardening, seeded re-run
  affordance (client-side), i18n, TDD tests.
- **Out of scope:** paid APIs; cron/scheduled monitoring (post-hackathon P2 per
  §10); HERMAS loop; any change to Router/Planner/Verifier structure; WhatsApp;
  Exa-organization search (does not exist — generic Exa web-search only).

## 3. Non-Negotiables (inherited, with one budget amendment)

1. Verifier never skipped; input stays `plannerSummary + groundedEvidence`
   (new tool results enter as evidence entries — verifier code untouched).
2. All arithmetic that reaches the user goes through the `stats` tool (§5.3
   extends it with deterministic multiply/growth/cagr ops for the financial
   model — LLM never multiplies in free text).
3. Every factual claim carries a source URL or is labeled
   `insufficient evidence`.
4. **Budget (amended):** $0.50 / **20** tool calls / 90s per task. Amendment
   reason: current pipeline hard-counts 14 of 15 (route.ts:2507) — adding
   market_data (+1) + demand_signal (+1) would 429-abort at the memo gate.
   `BUDGET.MAX_TOOL_CALLS` raised 15→20; $ and 90s unchanged. The hardcoded
   `toolCalls += 4; … 3 * extractUsageCost` metering at route.ts:2507-2508 MUST
   be edited in the same task that wires the tools (else new calls silently
   don't count — inverse violation).
5. RLS untouched; no new tables; no migrations. New blocks ride existing
   jsonb columns (`decisions.scorecard`, `experiments.design`) or SSE fields —
   carriers named per feature below.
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

### 5.1 New tool: `market_data`

```
Input:  { indicator: string,            // World Bank code: 'SP.POP.TOTL',
                                        // 'NY.GDP.MKTP.CD', 'SP.POP.1564'…
          countries: string[],          // ISO2 — derived via §5.1a mapping
          years?: { from: number, to: number } }   // default last 3 years
Output: { values: [{ country, year, value, unit, source_name, source_url }],
          insufficient?: boolean }
```

- Single operation only (no `'series'` variant — FRED folded in as optional
  fallback for the same indicator semantics when World Bank lacks a series and
  `FRED_API_KEY` is set; if absent, skip silently).
- Rules: every value MUST carry `source_name` + `source_url` (https). API
  failure → `{ values: [], insufficient: true }` — never fabricated numbers
  (fetch_page rule).
- **§5.1a ISO2 mapping (required):** `extractGeoHint` returns free text
  ("MENA Egypt Saudi UAE" — regional.ts:6-12), NOT ISO2. Adapter owns a static
  name→ISO2 map for MENA tokens (Egypt→EG, Saudi→SA, UAE→AE, Qatar→QA,
  Kuwait→KW, Bahrain→BH, Oman→OM, Jordan→JO, Morocco→MA, Tunisia→TN,
  Algeria→DZ, Iraq→IQ, Lebanon→LB); unmapped tokens dropped; zero countries
  after mapping → `{ insufficient: true }` (no default-country guessing).
- **Evidence shape (load-bearing):** results appended to `allResults`
  (route.ts:1163) — the array returned by `runMarketResearchSkill` that becomes
  `allEvidence` → `splitEvidenceByGrounding` (route.ts:2598) — as **full
  `Evidence` rows**, never bare `{claim, url}`: `{ evidence_type: 'secondary',
  claim: '<value+unit+year+country>', source_type: 'world_bank'|'fred',
  source_url, grounding_status: 'grounded' }`. Bare shapes fail
  `isGroundedEvidence` (skills-helpers.ts:204-211) and are silently withheld
  from verifier/memo/persistence. Field set mirrors grounded_search's
  evidence-construction pattern (route.ts:1204-1215).
- Wired between the grounded-search loop end (route.ts:1240) and synthesis
  start (route.ts:1242): ≤1 consolidated `market_data` call (multiple
  indicators in one call — keeps call budget tight); synthesis prompt gains one
  sentence: anchor population/GDP denominators on market_data values, cite
  source_url in `calculation_method`.
- Metering: the same task edits route.ts:2507-2508 hardcoded counter
  (`toolCalls += 4` → += 5 research calls incl. market_data; add its usage cost).

### 5.2 Skill: competitor-teardown-coach

- New `packages/skills/competitor-teardown/playbook.md`: teardown dimensions
  (positioning, pricing signals, funding signals, feature gaps, regional fit),
  each requiring a grounded_search citation or `insufficient evidence`.
  Funding signals via grounded_search only (no Crunchbase — free-only rule).
- `runMarketResearchSkill` synthesis prompt extended: competitor array with the
  teardown dimensions per competitor.
- **Persistence carrier (named):** synthesis `competitors` (currently
  trace-only, route.ts:1287) surfaced as a new SSE field on the `done` event
  alongside `leads` (same pattern route.ts:2766-2785) → new lightweight
  `CompetitorTeardown` card in validate page (server-safe, follows
  ProductLinkChip precedent); i18n en+ar for card chrome. Competitor claims
  with URLs also flow as secondary evidence rows (existing EvidenceCard renders
  clickable source_url). Resume/history: `startups` snapshot already persists
  synthesis output region — verify in plan task; if not, the SSE card is
  live-run-only and history shows evidence citations (acceptable, documented).

### 5.3 Stats tool extension (deterministic ops)

- Add ops to `packages/tools/stats.ts`: `multiply(a, b)` → product;
  `growth_pct(from, to)` → percent change; `cagr(from, to, years)` → annualized
  rate. All pure code, no LLM. Contract unchanged otherwise (§7 rule 3 of
  source-of-truth). Tests pin op behavior + existing four ops untouched.
- Financial-model + pricing skills MUST route user-facing arithmetic through
  these ops (prompt rule + verifier already strips unmatched numbers).

## 6. Wave 2 — Demand Signal + Three Methodology Skills

### 6.1 New tool: `demand_signal`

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
  (`source_type: 'google_trends'|'wikipedia'`, `grounding_status: 'grounded'`).
- Cache: in-memory TTL Map created **inside the per-request skill call**
  (never module scope — Next.js warm-invocation leak). Metering: +1 call in
  route.ts:2507 counter (Wave 2 task).

### 6.2 Skills (playbook + stage integration + named carriers)

| Skill | Stage | Adds | Carrier (no migration) |
|---|---|---|---|
| pricing-strategy-coach | decision-memo | `pricing_note`: competitor price signals + positioning; `preliminary` label when ungrounded | `decisions.scorecard.pricing_note` (jsonb — exists via 20261010 migration); memo parser keeps the key (parse pattern per parseInvestorScorecard) |
| customer-interview-coach | experiment-designer | interview script (Mom-Test: past-behavior only, no hypotheticals — reuses deterministic leading-question filter route.ts:1513-1545) | `experiments.design.interview_script` (design is jsonb, schema_unified.sql:110) |
| landing-page-smoke-test | experiment-designer | 7-day smoke-test option + LP copy draft (headline/value prop/CTA, L1 draft) | Reuses existing `type: 'landing_page'` enum + `experiments.design.smoke_test` jsonb (headline, days, copy_draft). Ranking rule: playbook defines cost (setup hours) desc-tiebreak by evidence strength — no new enum values |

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

| Skill | Stage | Adds | Carrier |
|---|---|---|---|
| financial-model-coach | investor-readiness | P&L sketch from TAM/ACV inputs; all math via stats §5.3 ops; assumptions labeled | `financial_sketch` key kept by parseInvestorScorecard (parser change to retain; scorecard jsonb persists) |
| mvp-scoper-coach | experiment-designer | smallest-testable-MVP definition; never full build first (echoes §3 rule 2 of source-of-truth playbook §4) | `experiments.design.mvp_scope` jsonb |

### 7.3 Seeded re-run (monitoring — minimal form; corrected)

- No cron (§10 P2). Runs are create-only (intake mints fresh id; persistence
  INSERT-only route.ts:2665-2675) — **no update/re-run server path exists and
  none is built.** The affordance is client-side: a "Re-run validation" button
  on the history card prefills the original idea text into the validate form
  (navigate with query param) and the founder submits a fresh run. Zero server
  change; competitor/funding data re-fetched naturally by the new run.

## 8. Testing (TDD, RED→GREEN per task)

- `market-data.test.ts`: contract shape, full-Evidence-row construction
  (source_type + grounding_status + https source_url present), ISO2 mapping
  (Egypt→EG; unmapped → insufficient), fail-soft on API error, no-fabrication.
- `demand-signal.test.ts`: waterfall order (trends→wikipedia→insufficient),
  title-resolution skip path, cache scope (no module-level Map).
- Stats extension tests: multiply/growth/cagr exact values; existing 4 ops
  regression.
- Source-assertion tests: prompt wiring sentences (data/demand/teardown),
  metering counter updated (route.ts source contains new counts), playbook
  files exist with hard-rule sections.
- Waterfall test: Apollo-empty→Snov fallthrough + hygiene filters + regional
  reuse; pricing/interview/smoke/mvp/financial carriers persist via jsonb keys.
- Related suites + `tsc --noEmit` green per task; i18n key tests for new
  strings.

## 9. Acceptance Criteria (rewritten to achievable render paths)

1. A MENA market run: at least one World Bank figure appears as a secondary
   evidence row with **clickable source_url** (EvidenceCard) and the synthesis
   `calculation_method` text cites the same source (rendered via market ctx in
   downstream cards where calculation_method already displays — IcpProfileCard
   plain-text precedent page.tsx:487; no new math rendering required).
2. Competitor teardown renders on the live run (SSE card) with dimensions;
   ungrounded items labeled `insufficient evidence`; reload shows citations via
   evidence rows.
3. Demand sanity check renders a labeled trend (evidence citation) or honest
   `insufficient`.
4. New skills reachable through their stages; jsonb carriers survive
   reload (pricing_note / interview_script / smoke_test / financial_sketch /
   mvp_scope read back from DB on resume).
5. Leads: Apollo-empty falls through to Snov; disposable domains + syntax
   filtered; provider/filter visible in trace.
6. Zero paid keys required; budget 20-call ceiling holds with new calls
   counted (guard test updated); verifier/RLS/i18n verified by existing guard
   tests + new task tests.

## 10. Delivery

SDD per wave (fresh implementer + spec/quality review each task), ledgers under
`.superpowers/sdd/2026-10-11-free-capability/`. Wave 1 ships first; Waves 2-3
follow after wave reviews pass. Final whole-branch review before merge.
